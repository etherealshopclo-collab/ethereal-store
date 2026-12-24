import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { nowUtcIso, toPublicOrderLimits } from '@ethereal/shared';
import type { Env } from './types.js';
import { ensureSeeded } from './seed.js';
import { getSiteBundle, listProducts, readStoredOrderLimits } from './services/catalog.js';
import { getAuthenticatedAdmin } from './services/auth.js';
import {
  cancelOrderByCustomerHandler,
  subscribeNewsletterHandler,
  submitCheckoutHandler,
  trackOrderHandler,
  unsubscribeNewsletterHandler,
  uploadPaymentProofHandler,
  validateCouponHandler,
} from './services/checkout.js';
import { verifyDraftPreviewToken } from './services/utils.js';
import { runRetentionEngine } from './services/retention.js';
import { createEncryptedBackup } from './services/storage-backup.js';
import { createAdminRoutes } from './routes/admin.js';

import { SEED_MEDIA_SPECS } from './seed-assets.js';

function resolveAllowedOrigin(env: Env, origin: string | undefined): string {
  const allowed = (env.ALLOWED_ORIGINS || 'http://localhost:3000')
    .split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean);
  const isProd = env.APP_ENV === 'production';

  if (!origin) return allowed[0] || '';
  const normalized = origin.trim().replace(/\/$/, '');
  if (allowed.includes(normalized)) {
    return origin;
  }
  // Only allow AI Studio dev preview origins in non-production environments
  if (!isProd && (normalized.endsWith('.run.app') || normalized.startsWith('http://localhost:') || normalized.startsWith('http://127.0.0.1:'))) {
    return origin;
  }
  return '';
}

export function createApiApp() {
  const app = new Hono<{ Bindings: Env }>();

  app.use('*', async (c, next) => {
    const corsMiddleware = cors({
      origin: (origin) => resolveAllowedOrigin(c.env, origin),
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Idempotency-Key'],
      credentials: true,
    });
    return corsMiddleware(c, next);
  });

  app.onError((err, c) => {
    console.error('[ethereal-api] Unhandled error:', err);
    const originHeader = resolveAllowedOrigin(c.env, c.req.header('Origin'));
    if (originHeader) {
      c.header('Access-Control-Allow-Origin', originHeader);
      c.header('Access-Control-Allow-Credentials', 'true');
      c.header('Vary', 'Origin');
    }
    const isProd = c.env.APP_ENV === 'production';
    const message = isProd ? 'Internal server error.' : err.message || 'Internal server error.';
    return c.json({ error: message }, 500);
  });

  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  });

  app.get('/api/health', async (c) => {
    let dbOk = false;
    try {
      const row = await c.env.DB.prepare('SELECT 1 AS ok').first<{ ok: number }>();
      dbOk = row?.ok === 1;
    } catch {
      dbOk = false;
    }

    return c.json({
      status: dbOk ? 'ok' : 'degraded',
      service: 'ethereal-api',
      environment: c.env.APP_ENV || 'development',
      currency: c.env.STORE_CURRENCY || 'PKR',
      timezone: c.env.STORE_TIMEZONE || 'Asia/Karachi',
      timestampUtc: nowUtcIso(),
      databaseReady: dbOk,
    });
  });

  // Local/Seed media delivery route (Cloudinary hosts production uploaded images; strictly blocks proofs/)
  app.get('/api/media/object/*', async (c) => {
    await ensureSeeded(c.env);
    const rawKey = c.req.path.replace(/^\/api\/media\/object\//, '');
    const key = decodeURIComponent(rawKey);
    if (!key || key.includes('..') || key.startsWith('proofs/')) {
      return c.json({ error: 'Not found' }, 404);
    }

    if (c.env.LOCAL_MEDIA_STORE) {
      const obj = await c.env.LOCAL_MEDIA_STORE.get(key);
      if (obj) {
        const headers = new Headers();
        headers.set('content-type', obj.contentType || 'application/octet-stream');
        headers.set('cache-control', 'public, max-age=3600');
        return new Response(obj.body as unknown as BodyInit, { headers });
      }
    }

    const seedAsset = SEED_MEDIA_SPECS.find((s) => s.r2Key === key);
    if (seedAsset) {
      return new Response(seedAsset.svg, {
        headers: {
          'content-type': 'image/svg+xml; charset=utf-8',
          'cache-control': 'public, max-age=86400',
        },
      });
    }

    return c.json({ error: 'Asset not found' }, 404);
  });

  // Public storefront bootstrap: serves published bundle unless authorized Admin/previewToken requests draft
  app.get('/api/storefront/bootstrap', async (c) => {
    await ensureSeeded(c.env);
    const wantsDraft = c.req.query('preview') === 'draft';
    let mode: 'published' | 'draft' = 'published';

    if (wantsDraft) {
      const tokenValid = await verifyDraftPreviewToken(c.env, c.req.query('previewToken'));
      const adminAuth = tokenValid ? null : await getAuthenticatedAdmin(c);
      if (tokenValid || adminAuth) {
        mode = 'draft';
      }
    }

    const bundle = await getSiteBundle(c.env, mode);
    if (!bundle) {
      return c.json({ error: 'Site configuration unavailable' }, 503);
    }
    const products = await listProducts(c.env, { includeNonPublished: false });
    const { results: categories } = await c.env.DB.prepare(
      `SELECT id, name, slug, description, sort_order FROM categories WHERE is_active = 1 ORDER BY sort_order ASC, name ASC`
    ).all();
    const orderLimits = toPublicOrderLimits(await readStoredOrderLimits(c.env));
    return c.json({ bundle, products, categories, orderLimits });
  });

  app.get('/api/storefront/products', async (c) => {
    await ensureSeeded(c.env);
    const q = (c.req.query('q') || '').trim().toLowerCase();
    const products = await listProducts(c.env, { includeNonPublished: false });
    const filtered = q
      ? products.filter(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            p.description.toLowerCase().includes(q) ||
            p.tags.some((t) => t.toLowerCase().includes(q))
        )
      : products;
    return c.json({ products: filtered });
  });

  app.get('/api/storefront/products/:slug', async (c) => {
    await ensureSeeded(c.env);
    const slug = c.req.param('slug');
    const products = await listProducts(c.env, { includeNonPublished: false });
    const product = products.find((p) => p.slug === slug || p.id === slug);
    if (!product) {
      return c.json({ error: 'Product not found' }, 404);
    }
    return c.json({ product });
  });

  // Storefront checkout, validation, proof upload, tracking & marketing routes
  app.post('/api/storefront/coupons/validate', validateCouponHandler);
  app.post('/api/storefront/payment-proof', uploadPaymentProofHandler);
  app.post('/api/storefront/checkout', submitCheckoutHandler);
  app.post('/api/storefront/orders/track', trackOrderHandler);
  app.post('/api/storefront/orders/cancel', cancelOrderByCustomerHandler);
  app.post('/api/storefront/newsletter', subscribeNewsletterHandler);
  app.post('/api/storefront/newsletter/unsubscribe', unsubscribeNewsletterHandler);

  const resolveSafePublicOrigin = (env: Env, rawOrigin: string | undefined): string => {
    const allowed = (env.ALLOWED_ORIGINS || 'https://ethereal-storefront.pages.dev')
      .split(',')
      .map((s) => s.trim().replace(/\/$/, ''))
      .filter((s) => /^https?:\/\//i.test(s));
    const fallback = allowed[0] || 'https://ethereal-storefront.pages.dev';
    if (!rawOrigin) return fallback;
    const candidate = rawOrigin.trim().replace(/\/$/, '');
    return allowed.includes(candidate) ? candidate : fallback;
  };

  const escapeXml = (s: string): string =>
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');

  // Public sitemap.xml and robots.txt for SEO
  app.get('/api/storefront/sitemap.xml', async (c) => {
    await ensureSeeded(c.env);
    const bundle = await getSiteBundle(c.env, 'published');
    const products = await listProducts(c.env, { includeNonPublished: false });
    const origin = resolveSafePublicOrigin(c.env, c.req.query('origin'));
    const urls = [
      ...(bundle?.pages.filter((p) => p.isPublished && p.slug !== '/product').map((p) => p.slug) ?? ['/']),
      '/track-order',
      '/shipping-policy',
      '/returns-policy',
      '/privacy-policy',
      '/terms',
      ...products.map((p) => `/product/${p.slug}`),
    ];
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${escapeXml(`${origin}${u}`)}</loc></url>`).join('\n')}
</urlset>`;
    return new Response(xml, { headers: { 'content-type': 'application/xml; charset=utf-8' } });
  });

  app.get('/api/storefront/robots.txt', (c) => {
    const origin = resolveSafePublicOrigin(c.env, c.req.query('origin'));
    const text = `User-agent: *\nAllow: /\nDisallow: /checkout\nDisallow: /order-confirmed\nSitemap: ${origin}/api/storefront/sitemap.xml\n`;
    return new Response(text, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
  });

  // Mount Admin API routes under /api/admin/*
  app.route('/api/admin', createAdminRoutes());

  return app;
}

const app = createApiApp();

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    try {
      return await app.fetch(request, env, ctx);
    } catch (err) {
      console.error('[ethereal-api] Fatal fetch error:', err);
      const headers = new Headers({
        'content-type': 'application/json',
        'x-content-type-options': 'nosniff',
      });
      const allowedOrigin = resolveAllowedOrigin(env, request.headers.get('Origin') ?? undefined);
      if (allowedOrigin) {
        headers.set('Access-Control-Allow-Origin', allowedOrigin);
        headers.set('Access-Control-Allow-Credentials', 'true');
        headers.set('Vary', 'Origin');
      }
      const message = env.APP_ENV === 'production' ? 'Internal server error.' : err instanceof Error ? err.message : 'Internal server error.';
      return new Response(JSON.stringify({ error: message }), { status: 500, headers });
    }
  },
  async scheduled(_controller: ScheduledController, env: Env, _ctx: ExecutionContext) {
    // 1. Run exact 30-day retention purge from received_at (with hold exemptions)
    await runRetentionEngine(env, { dryRun: false, mode: 'scheduled' });
    // 2. Run encrypted rolling 7-day daily backup + expired snapshot cleanup
    await createEncryptedBackup(env, { backupType: 'auto', createdBy: 'cron_scheduler' });
  },
};
