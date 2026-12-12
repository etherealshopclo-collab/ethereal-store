import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import worker from './worker.js';
import { createLocalD1Database } from './local-d1.js';
import { createLocalR2Bucket } from './local-r2.js';
import type { Env } from './types.js';

const ROOT_DIR = path.resolve(import.meta.dirname, '../../..');
const LOCAL_DATA_DIR = path.join(ROOT_DIR, '.local-data');
const DB_PATH = path.join(LOCAL_DATA_DIR, 'ethereal-dev.sqlite');
const MEDIA_DIR = path.join(LOCAL_DATA_DIR, 'r2-media');
const BACKUP_DIR = path.join(LOCAL_DATA_DIR, 'r2-backups');

const RUNTIME_SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const RUNTIME_BACKUP_KEY = process.env.BACKUP_ENCRYPTION_KEY || crypto.randomBytes(32).toString('hex');

async function applyLocalMigrations(db: D1Database) {
  const migrationsDir = path.join(ROOT_DIR, 'apps/api/migrations');
  if (!fs.existsSync(migrationsDir)) return;
  await db.exec('CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL);');
  const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    const applied = await db.prepare('SELECT name FROM _migrations WHERE name = ?').bind(file).first<{ name: string }>();
    if (!applied) {
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf-8');
      await db.exec(sql);
      await db.prepare('INSERT INTO _migrations (name, applied_at) VALUES (?, ?)').bind(file, new Date().toISOString()).run();
    }
  }
}

async function startServer() {
  const port = Number(process.env.PORT || 3000);
  const db = createLocalD1Database(DB_PATH);
  await applyLocalMigrations(db);
  const mediaBucket = createLocalR2Bucket(MEDIA_DIR);
  const backupBucket = createLocalR2Bucket(BACKUP_DIR);

  const workerEnv: Env = {
    DB: db,
    MEDIA_BUCKET: mediaBucket,
    BACKUP_BUCKET: backupBucket,
    APP_ENV: process.env.APP_ENV || 'development',
    STORE_CURRENCY: 'PKR',
    STORE_TIMEZONE: 'Asia/Karachi',
    RETENTION_DAYS: '30',
    BACKUP_RETENTION_DAYS: '7',
    ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS || `http://localhost:${port}`,
    SESSION_SECRET: RUNTIME_SESSION_SECRET,
    BACKUP_ENCRYPTION_KEY: RUNTIME_BACKUP_KEY,
    OWNER_BOOTSTRAP_SECRET: process.env.OWNER_BOOTSTRAP_SECRET,
    GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
    GOOGLE_REDIRECT_URI: process.env.GOOGLE_REDIRECT_URI,
  };

  const app = express();
  app.set('trust proxy', true);

  // Forward /api/* directly to the Cloudflare Worker Hono fetch handler
  app.use('/api', async (req, res) => {
    try {
      const protoHeader = req.get('x-forwarded-proto');
      const protocol = (protoHeader ? protoHeader.split(',')[0].trim() : req.protocol) || 'http';
      const host = req.get('host') || `localhost:${port}`;
      const url = new URL(req.originalUrl, `${protocol}://${host}`);

      const chunks: Buffer[] = [];
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        await new Promise<void>((resolve, reject) => {
          req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
          req.on('end', () => resolve());
          req.on('error', (err) => reject(err));
        });
      }

      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (Array.isArray(value)) {
          value.forEach((v) => headers.append(key, v));
        } else if (value !== undefined) {
          headers.set(key, value);
        }
      }

      const webReq = new Request(url.toString(), {
        method: req.method,
        headers,
        body: chunks.length > 0 ? Buffer.concat(chunks) : undefined,
      });

      const webRes = await worker.fetch(webReq, workerEnv, {
        waitUntil: () => {},
        passThroughOnException: () => {},
      } as unknown as ExecutionContext);

      res.status(webRes.status);
      webRes.headers.forEach((value, key) => {
        if (key.toLowerCase() === 'set-cookie') {
          res.append(key, value);
        } else {
          res.setHeader(key, value);
        }
      });

      const bodyBuffer = Buffer.from(await webRes.arrayBuffer());
      res.send(bodyBuffer);
    } catch (err) {
      console.error('[API Proxy Error]', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.use((req, res, next) => {
    if (req.path === '/admin') {
      const qsIndex = req.originalUrl.indexOf('?');
      const qs = qsIndex >= 0 ? req.originalUrl.slice(qsIndex) : '';
      return res.redirect(302, `/admin/${qs}`);
    }
    return next();
  });

  const adminRoot = path.join(ROOT_DIR, 'apps/admin');
  const storefrontRoot = path.join(ROOT_DIR, 'apps/storefront');
  const isProdServe = process.env.NODE_ENV === 'production' && fs.existsSync(path.join(storefrontRoot, 'dist'));

  if (isProdServe) {
    const adminDist = path.join(adminRoot, 'dist');
    const storefrontDist = path.join(storefrontRoot, 'dist');
    app.use('/admin', express.static(adminDist));
    app.get('/admin/*', (_req, res) => {
      res.sendFile(path.join(adminDist, 'index.html'));
    });
    app.use(express.static(storefrontDist));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(storefrontDist, 'index.html'));
    });
  } else {
    process.env.VITE_BASE_PATH = '/admin/';
    const adminVite = await createViteServer({
      root: adminRoot,
      configFile: path.join(adminRoot, 'vite.config.ts'),
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });

    const storefrontVite = await createViteServer({
      root: storefrontRoot,
      configFile: path.join(storefrontRoot, 'vite.config.ts'),
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });

    app.use((req, res, next) => {
      if (req.originalUrl.startsWith('/admin')) {
        return adminVite.middlewares(req, res, next);
      }
      return next();
    });

    app.use(storefrontVite.middlewares);
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`ETHEREAL dev server listening on http://0.0.0.0:${port}`);
    console.log(`- Storefront: http://localhost:${port}/`);
    console.log(`- Admin:      http://localhost:${port}/admin/`);
    console.log(`- API Health: http://localhost:${port}/api/health`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start ETHEREAL dev server:', err);
  process.exit(1);
});
