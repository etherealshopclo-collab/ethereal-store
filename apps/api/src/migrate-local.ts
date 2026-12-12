import fs from 'node:fs';
import path from 'node:path';
import { createLocalD1Database } from './local-d1.js';

const ROOT_DIR = path.resolve(import.meta.dirname, '../../..');
const DB_PATH = path.join(ROOT_DIR, '.local-data/ethereal-dev.sqlite');
const MIGRATIONS_DIR = path.join(ROOT_DIR, 'apps/api/migrations');

async function migrateLocal() {
  const db = createLocalD1Database(DB_PATH);
  if (!fs.existsSync(MIGRATIONS_DIR)) {
    console.log('No migrations directory yet; skipping.');
    return;
  }
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  await db.exec(
    'CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL);'
  );

  for (const file of files) {
    const applied = await db
      .prepare('SELECT name FROM _migrations WHERE name = ?')
      .bind(file)
      .first<{ name: string }>();
    if (!applied) {
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf-8');
      await db.exec(sql);
      await db
        .prepare('INSERT INTO _migrations (name, applied_at) VALUES (?, ?)')
        .bind(file, new Date().toISOString())
        .run();
      console.log(`Applied migration: ${file}`);
    }
  }
  console.log('Local D1 migrations up to date.');
}

migrateLocal().catch((err) => {
  console.error('Local migration failed:', err);
  process.exit(1);
});
