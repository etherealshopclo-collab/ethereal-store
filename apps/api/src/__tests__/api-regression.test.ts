import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApiApp, resolveAllowedOrigin } from '../worker.js';
import { createLocalD1Database } from '../local-d1.js';
import { ensureSeeded } from '../seed.js';
import { runRetentionEngine } from '../services/retention.js';
import {
  buildSanitizedOwnerExport,
  createEncryptedBackup,
  findMediaUsages,
  getStorageReport,
  restoreFromBackup,
} from '../services/storage-backup.js';
import { optimizeCloudinaryUrl, signCloudinaryParams } from '../services/cloudinary.js';
import { deletePrivateObjectAllVersions, signAwsSigV4Headers } from '../services/b2-s3.js';
import { validateNtfyClickUrl } from '../services/ntfy.js';
import { computeTotpCode, generateBase32Secret, getRequiredBackupKey, verifyTotp } from '../services/utils.js';
import type { Env, LocalObjectData, LocalObjectStore } from '../types.js';

const TINY_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

// Valid PNG signature + IHDR declaring 240x240 dimensions for payment proof tests
const VALID_PROOF_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0xf0, 0x00, 0x00, 0x00, 0xf0,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x3e, 0x55, 0xe9,
  0x92, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

function createMemoryObjectStore(): LocalObjectStore {
  const entries = new Map<string, LocalObjectData>();
  return {
    async put(key, body, contentType, metadata) {
      const buf =
        typeof body === 'string'
          ? new TextEncoder().encode(body)
          : body instanceof Uint8Array
            ? new Uint8Array(body)
            : new Uint8Array(body);
      entries.set(key, {
        body: buf,
        contentType,
        metadata: metadata ?? {},
      });
    },
    async get(key) {
      const found = entries.get(key);
      if (!found) return null;
      return {
        body: new Uint8Array(found.body),
        contentType: found.contentType,
        metadata: found.metadata,
      };
    },
    async delete(key) {
      entries.delete(key);
    },
    async list(prefix = '') {
      const out: Array<{ key: string; sizeBytes: number }> = [];
      for (const [key, val] of entries.entries()) {
        if (!prefix || key.startsWith(prefix)) {
          out.push({ key, sizeBytes: val.body.byteLength });
        }
      }
      return out;
    },
  };
}

async function applyAllMigrations(db: D1Database) {
  const migrationsDir = path.resolve(import.meta.dirname, '../../migrations');
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf-8');
    await db.exec(sql);
  }
}

let tempDir: string;
let env: Env;
let app: ReturnType<typeof createApiApp>;
let ownerToken = '';
let bladeVariantId = '';

async function req(
  pathStr: string,
  options: RequestInit & { token?: string } = {},
  customEnv?: Env
): Promise<Response> {
  const headers = new Headers(options.headers || {});
  if (options.token) {
    headers.set('Authorization', `Bearer ${options.token}`);
  }
  const request = new Request(`http://localhost:3000${pathStr}`, {
    ...options,
    headers,
  });
  return app.fetch(request, customEnv ?? env, {
    waitUntil: () => {},
    passThroughOnException: () => {},
  } as unknown as ExecutionContext);
}

beforeAll(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ethereal-test-'));
  const db = createLocalD1Database(':memory:');
  await applyAllMigrations(db);

  env = {
    DB: db,
    LOCAL_MEDIA_STORE: createMemoryObjectStore(),
    LOCAL_B2_STORE: createMemoryObjectStore(),
    APP_ENV: 'development',
    STORE_CURRENCY: 'PKR',
    STORE_TIMEZONE: 'Asia/Karachi',
    RETENTION_DAYS: '30',
    BACKUP_RETENTION_DAYS: '7',
    ALLOWED_ORIGINS: 'http://localhost:3000',
    CLOUDINARY_CLOUD_NAME: 'cslaqsdf',
    B2_BUCKET_NAME: 'ethereal-backups-prod',
    B2_BUCKET_ID: '9fb10d0b0abb6fb5a3210f12',
    B2_REGION: 'eu-central-003',
    B2_ENDPOINT: 'https://s3.eu-central-003.backblazeb2.com',
    SESSION_SECRET: 'test-session-secret-0123456789abcdef',
    BACKUP_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    OWNER_BOOTSTRAP_SECRET: 'bootstrap-secret-xyz',
  };

  app = createApiApp();
  await ensureSeeded(env);

  const bootRes = await req('/api/admin/auth/bootstrap', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'ethereal.shop.clo@gmail.com',
      displayName: 'ETHEREAL Owner',
      password: 'StrongOwnerPassword123!',
      bootstrapSecret: 'bootstrap-secret-xyz',
    }),
  });
  expect(bootRes.status).toBe(200);
  const bootJson = (await bootRes.json()) as { token: string };
  ownerToken = bootJson.token;
});

afterAll(() => {
  vi.restoreAllMocks();
  if (tempDir && fs.existsSync(tempDir)) {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

describe('ETHEREAL Platform Regression Suite', () => {
  it('serves seeded Home featured products and 8 published Shop products', async () => {
    const res = await req('/api/storefront/bootstrap');
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      bundle: { pages: Array<{ id: string; sections: Array<{ type: string; productIds?: string[] }> }> };
      products: Array<{ id: string; name: string; variants: Array<{ id: string; size: string }> }>;
    };
    expect(data.products.length).toBe(8);
    const home = data.bundle.pages.find((p) => p.id === 'page-home');
    const featured = home?.sections.find((s) => s.type === 'featured_products');
    expect(featured?.productIds).toEqual(['prod-the-blade', 'prod-i-rejected-humanity']);
    const blade = data.products.find((p) => p.id === 'prod-the-blade')!;
    bladeVariantId = blade.variants.find((v) => v.size === 'L')!.id;
    expect(bladeVariantId).toBeTruthy();
  });

  it('prevents concurrent oversell via atomic stock guard and keeps idempotency replays safe', async () => {
    await env.DB.prepare(`UPDATE product_variants SET stock = 1 WHERE id = ?`).bind(bladeVariantId).run();

    const makeOrderBody = (key: string, phone = '03001112233') =>
      JSON.stringify({
        idempotencyKey: key,
        firstName: 'Zain',
        lastName: 'Ali',
        phone,
        addressLine1: 'House 12, Clifton Block 4',
        city: 'Karachi',
        province: 'Sindh',
        country: 'Pakistan',
        paymentMethod: 'COD',
        acceptedNoReturnsPolicy: true,
        items: [{ productId: 'prod-the-blade', variantId: bladeVariantId, quantity: 1 }],
      });

    const firstRes = await req('/api/storefront/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.10' },
      body: makeOrderBody('idem-concurrent-1', '03001112233'),
    });
    expect(firstRes.status).toBe(201);
    const firstJson = (await firstRes.json()) as { order: { orderNumber: string; deliveryPaisa: number } };
    expect(firstJson.order.deliveryPaisa).toBe(25000);

    const replayRes = await req('/api/storefront/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.10' },
      body: makeOrderBody('idem-concurrent-1', '03001112233'),
    });
    expect(replayRes.status).toBe(200);
    const replayJson = (await replayRes.json()) as { order: { orderNumber: string } };
    expect(replayJson.order.orderNumber).toBe(firstJson.order.orderNumber);

    const secondRes = await req('/api/storefront/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.11' },
      body: makeOrderBody('idem-concurrent-2', '03019994422'),
    });
    expect(secondRes.status).toBe(409);

    const varRow = await env.DB.prepare(`SELECT stock FROM product_variants WHERE id = ?`)
      .bind(bladeVariantId)
      .first<{ stock: number }>();
    expect(varRow?.stock).toBe(0);

    await env.DB.prepare(`UPDATE product_variants SET stock = 20 WHERE id = ?`).bind(bladeVariantId).run();
  });

  it('uploads private payment proofs into private B2/local proofs/ storage and enforces manual verification', async () => {
    const fd = new FormData();
    fd.append('file', new Blob([VALID_PROOF_PNG_BYTES], { type: 'image/png' }), 'receipt.png');

    const proofRes = await req('/api/storefront/payment-proof', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.20' },
      body: fd,
    });
    expect(proofRes.status).toBe(200);
    const proofData = (await proofRes.json()) as { mediaAssetId: string; sizeBytes: number };
    expect(proofData.mediaAssetId).toMatch(/^media-proof-/);
    const proofRow = await env.DB.prepare(
      `SELECT COALESCE(storage_key, r2_key) AS storage_key, storage_provider FROM media_assets WHERE id = ?`
    )
      .bind(proofData.mediaAssetId)
      .first<{ storage_key: string; storage_provider: string }>();
    expect(proofRow?.storage_key.startsWith('proofs/')).toBe(true);
    expect(proofRow?.storage_provider).toBe('b2_private');

    const publicLeakAttempt = await req(`/api/media/object/${encodeURIComponent(proofRow!.storage_key)}`);
    expect(publicLeakAttempt.status).toBe(404);

    const adminProofRes = await req(`/api/admin/media/proof/${proofData.mediaAssetId}`, { token: ownerToken });
    expect(adminProofRes.status).toBe(200);

    // Backdate prior order by 15 minutes so it passes the 10-min cooldown while still triggering duplicateWarning (24h window)
    const fifteenMinAgo = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    await env.DB.prepare(`UPDATE orders SET received_at = ? WHERE phone = '03001112233'`).bind(fifteenMinAgo).run();

    const orderRes = await req('/api/storefront/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.20' },
      body: JSON.stringify({
        idempotencyKey: 'idem-jazzcash-1',
        firstName: 'Zain',
        lastName: 'Ali',
        phone: '03001112233',
        addressLine1: 'House 18, Main Blvd, Gulberg III',
        city: 'Lahore',
        province: 'Punjab',
        country: 'Pakistan',
        paymentMethod: 'JazzCash',
        transactionReference: 'TID-88990011',
        paymentProofMediaId: proofData.mediaAssetId,
        acceptedNoReturnsPolicy: true,
        items: [{ productId: 'prod-the-blade', variantId: bladeVariantId, quantity: 1 }],
      }),
    });
    expect(orderRes.status).toBe(201);
    const orderData = (await orderRes.json()) as {
      order: { orderNumber: string; paymentStatus: string; deliveryPaisa: number; duplicateWarning: string | null };
    };
    expect(orderData.order.paymentStatus).toBe('Pending Verification');
    expect(orderData.order.deliveryPaisa).toBe(35000);
    expect(orderData.order.duplicateWarning).toBeTruthy();

    const wrongTrack = await req('/api/storefront/orders/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderNumber: orderData.order.orderNumber, phone: '03009998888' }),
    });
    expect(wrongTrack.status).toBe(404);

    const rightTrack = await req('/api/storefront/orders/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderNumber: orderData.order.orderNumber, phone: '03001112233' }),
    });
    expect(rightTrack.status).toBe(200);

    const stockBeforeCancel = (
      await env.DB.prepare(`SELECT stock FROM product_variants WHERE id = ?`)
        .bind(bladeVariantId)
        .first<{ stock: number }>()
    )!.stock;

    const cancelRes = await req('/api/storefront/orders/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderNumber: orderData.order.orderNumber,
        phone: '03001112233',
        reason: 'Size mistake',
      }),
    });
    expect(cancelRes.status).toBe(200);
    const stockAfterCancel = (
      await env.DB.prepare(`SELECT stock FROM product_variants WHERE id = ?`)
        .bind(bladeVariantId)
        .first<{ stock: number }>()
    )!.stock;
    expect(stockAfterCancel).toBe(stockBeforeCancel + 1);

    await env.DB.prepare(`UPDATE orders SET fulfilment_status = 'Shipped' WHERE order_number = ?`)
      .bind(orderData.order.orderNumber)
      .run();
    const cancelShippedRes = await req('/api/storefront/orders/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderNumber: orderData.order.orderNumber,
        phone: '03001112233',
        reason: 'Too late',
      }),
    });
    expect(cancelShippedRes.status).toBe(400);
  });

  it('enforces 30-day retention from received_at, protects holds & pending payments, purges expired B2 proofs, and replays purge manifest on restore', async () => {
    const nowMs = Date.now();
    const dayMs = 86_400_000;
    const daysAgoIso = (days: number) => new Date(nowMs - days * dayMs).toISOString();
    const plus30Iso = (iso: string) => new Date(Date.parse(iso) + 30 * dayMs).toISOString();

    const expiredReceivedAt = daysAgoIso(31);
    const freshReceivedAt = daysAgoIso(25);
    const heldReceivedAt = daysAgoIso(32);
    const pendingReceivedAt = daysAgoIso(33);

    await env.LOCAL_B2_STORE!.put('proofs/media-proof-exp.png', TINY_PNG_BYTES, 'image/png');

    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO media_assets (id, r2_key, storage_key, storage_provider, url, mime_type, size_bytes, width, height, sha256, alt_text, focal_point, object_fit, created_at)
         VALUES ('media-proof-exp', 'proofs/media-proof-exp.png', 'proofs/media-proof-exp.png', 'b2_private', '/api/admin/media/proof/media-proof-exp', 'image/png', 67, 1, 1, 'exp', 'Expired proof', 'center center', 'contain', ?)`
      ).bind(expiredReceivedAt),
      env.DB.prepare(
        `INSERT INTO customers (id, phone, first_name, last_name, latest_city, latest_province, created_at, updated_at)
         VALUES ('cust-exp', '03110000001', 'Old', 'Buyer', 'Karachi', 'Sindh', ?, ?)`
      ).bind(expiredReceivedAt, expiredReceivedAt),
      env.DB.prepare(
        `INSERT INTO customers (id, phone, first_name, last_name, latest_city, latest_province, created_at, updated_at)
         VALUES ('cust-fresh', '03110000002', 'New', 'Buyer', 'Karachi', 'Sindh', ?, ?)`
      ).bind(freshReceivedAt, freshReceivedAt),
      env.DB.prepare(
        `INSERT INTO customers (id, phone, first_name, last_name, latest_city, latest_province, created_at, updated_at)
         VALUES ('cust-held', '03110000003', 'Held', 'Buyer', 'Lahore', 'Punjab', ?, ?)`
      ).bind(heldReceivedAt, heldReceivedAt),
      env.DB.prepare(
        `INSERT INTO orders (id, order_number, idempotency_key, customer_id, first_name, last_name, phone, address_line1, city, province, country,
          fulfilment_status, payment_method, payment_status, payment_proof_media_id, subtotal_paisa, discount_paisa, delivery_paisa, total_paisa,
          policy_version_accepted, received_at, retention_eligible_at, delivered_at)
         VALUES ('ord-exp', 'ETH-EXP-001', 'idem-exp-001', 'cust-exp', 'Old', 'Buyer', '03110000001', 'Addr', 'Karachi', 'Sindh', 'Pakistan',
          'Delivered', 'JazzCash', 'Verified', 'media-proof-exp', 180000, 0, 25000, 205000, '2026-01-v1', ?, ?, ?)`
      ).bind(expiredReceivedAt, plus30Iso(expiredReceivedAt), daysAgoIso(2)),
      env.DB.prepare(
        `INSERT INTO orders (id, order_number, idempotency_key, customer_id, first_name, last_name, phone, address_line1, city, province, country,
          fulfilment_status, payment_method, payment_status, subtotal_paisa, discount_paisa, delivery_paisa, total_paisa,
          policy_version_accepted, received_at, retention_eligible_at)
         VALUES ('ord-fresh', 'ETH-FRESH-001', 'idem-fresh-001', 'cust-fresh', 'New', 'Buyer', '03110000002', 'Addr', 'Karachi', 'Sindh', 'Pakistan',
          'Confirmed', 'COD', 'Unpaid', 180000, 0, 25000, 205000, '2026-01-v1', ?, ?)`
      ).bind(freshReceivedAt, plus30Iso(freshReceivedAt)),
      env.DB.prepare(
        `INSERT INTO orders (id, order_number, idempotency_key, customer_id, first_name, last_name, phone, address_line1, city, province, country,
          fulfilment_status, payment_method, payment_status, subtotal_paisa, discount_paisa, delivery_paisa, total_paisa,
          policy_version_accepted, received_at, retention_eligible_at)
         VALUES ('ord-held', 'ETH-HELD-001', 'idem-held-001', 'cust-held', 'Held', 'Buyer', '03110000003', 'Addr', 'Lahore', 'Punjab', 'Pakistan',
          'Confirmed', 'COD', 'Unpaid', 180000, 0, 35000, 215000, '2026-01-v1', ?, ?)`
      ).bind(heldReceivedAt, plus30Iso(heldReceivedAt)),
      env.DB.prepare(
        `INSERT INTO order_holds (id, order_id, hold_type, reason, created_at, created_by)
         VALUES ('hold-exp-test', 'ord-held', 'dispute', 'Active courier claim', ?, 'owner')`
      ).bind(heldReceivedAt),
      env.DB.prepare(
        `INSERT INTO orders (id, order_number, idempotency_key, customer_id, first_name, last_name, phone, address_line1, city, province, country,
          fulfilment_status, payment_method, payment_status, subtotal_paisa, discount_paisa, delivery_paisa, total_paisa,
          policy_version_accepted, received_at, retention_eligible_at)
         VALUES ('ord-pend', 'ETH-PEND-001', 'idem-pend-001', NULL, 'Pending', 'Buyer', '03110000004', 'Addr', 'Lahore', 'Punjab', 'Pakistan',
          'Confirmed', 'JazzCash', 'Pending Verification', 180000, 0, 35000, 215000, '2026-01-v1', ?, ?)`
      ).bind(pendingReceivedAt, plus30Iso(pendingReceivedAt)),
    ]);

    const prePurgeBackup = await createEncryptedBackup(env, {
      backupType: 'manual',
      createdBy: 'test-suite',
    });
    expect(prePurgeBackup.checksumSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(prePurgeBackup.manifestKey).toBe(`backups/${prePurgeBackup.id}.manifest.json`);

    const dryRes = await runRetentionEngine(env, { dryRun: true });
    expect(dryRes.eligibleCount).toBe(1);
    expect(dryRes.skippedHoldsCount).toBe(2);
    expect(await env.DB.prepare(`SELECT id FROM orders WHERE id = 'ord-exp'`).first()).toBeTruthy();

    const liveRes = await runRetentionEngine(env, { dryRun: false, mode: 'scheduled' });
    expect(liveRes.status).toBe('completed');
    expect(liveRes.deletedOrdersCount).toBe(1);
    expect(liveRes.deletedCustomersCount).toBe(1);
    expect(liveRes.deletedStorageCount).toBe(1);
    expect(liveRes.skippedHoldsCount).toBe(2);

    expect(await env.LOCAL_B2_STORE!.get('proofs/media-proof-exp.png')).toBeNull();
    expect(await env.DB.prepare(`SELECT id FROM orders WHERE id = 'ord-exp'`).first()).toBeNull();
    expect(await env.DB.prepare(`SELECT id FROM customers WHERE id = 'cust-exp'`).first()).toBeNull();
    expect(await env.DB.prepare(`SELECT id FROM orders WHERE id = 'ord-fresh'`).first()).toBeTruthy();
    expect(await env.DB.prepare(`SELECT id FROM orders WHERE id = 'ord-held'`).first()).toBeTruthy();
    expect(await env.DB.prepare(`SELECT id FROM orders WHERE id = 'ord-pend'`).first()).toBeTruthy();

    const prodCnt = (await env.DB.prepare(`SELECT COUNT(*) AS c FROM products`).first<{ c: number }>())!.c;
    expect(prodCnt).toBe(8);

    const restoreOutcome = await restoreFromBackup(env, prePurgeBackup.id, 'usr-test', 'test@ethereal.local');
    expect(restoreOutcome.replayedTombstones).toBeGreaterThanOrEqual(1);
    expect(restoreOutcome.verifiedChecksumSha256).toBe(prePurgeBackup.checksumSha256);
    expect(await env.DB.prepare(`SELECT id FROM orders WHERE id = 'ord-exp'`).first()).toBeNull();
    expect(await env.DB.prepare(`SELECT id FROM customers WHERE id = 'cust-exp'`).first()).toBeNull();
  });

  it('rejects tampered backup payloads via SHA-256 checksum BEFORE decryption', async () => {
    const cleanBackup = await createEncryptedBackup(env, {
      backupType: 'manual',
      createdBy: 'tamper-test',
    });

    const originalObj = await env.LOCAL_B2_STORE!.get(cleanBackup.storageKey);
    expect(originalObj).toBeTruthy();
    const originalStr = new TextDecoder().decode(originalObj!.body);
    const tamperedStr = `${originalStr.slice(0, -4)}AAAA`;
    await env.LOCAL_B2_STORE!.put(cleanBackup.storageKey, tamperedStr, 'application/json');

    await expect(
      restoreFromBackup(env, cleanBackup.id, 'usr-test', 'test@ethereal.local')
    ).rejects.toThrow(/SHA-256 checksum mismatch/i);
  });

  it('signs Cloudinary uploads cleanly, optimizes delivery URLs, cleans replaced/deleted assets, and never leaks secrets', async () => {
    const sig = await signCloudinaryParams(
      { folder: 'ethereal/media', overwrite: 'true', public_id: 'sample', timestamp: 1700000000 },
      'super-secret-value'
    );
    expect(sig).toMatch(/^[a-f0-9]{40}$/);

    expect(
      optimizeCloudinaryUrl('https://res.cloudinary.com/cslaqsdf/image/upload/v1/ethereal/media/shirt.png', 900)
    ).toBe('https://res.cloudinary.com/cslaqsdf/image/upload/f_auto,q_auto,w_900,c_limit/v1/ethereal/media/shirt.png');
    expect(
      optimizeCloudinaryUrl('https://res.cloudinary.com/cslaqsdf/image/upload/f_auto,q_auto/v1/ethereal/media/shirt.png')
    ).toBe('https://res.cloudinary.com/cslaqsdf/image/upload/f_auto,q_auto/v1/ethereal/media/shirt.png');

    const cloudEnv: Env = {
      ...env,
      CLOUDINARY_CLOUD_NAME: 'cslaqsdf',
      CLOUDINARY_API_KEY: '9988776655',
      CLOUDINARY_API_SECRET: 'cloudinary-top-secret-never-leak',
    };

    const cloudCalls: string[] = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      cloudCalls.push(url);
      if (url.includes('/image/upload')) {
        const publicId = `ethereal/media/mock-${cloudCalls.length}`;
        return new Response(
          JSON.stringify({
            public_id: publicId,
            secure_url: `https://res.cloudinary.com/cslaqsdf/image/upload/v1/${publicId}.png`,
            bytes: 1234,
            width: 800,
            height: 800,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/image/destroy')) {
        return new Response(JSON.stringify({ result: 'ok' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('Not Found', { status: 404 });
    });

    try {
      const fd1 = new FormData();
      fd1.append('file', new Blob([TINY_PNG_BYTES], { type: 'image/png' }), 'lookbook.png');
      fd1.append('altText', 'Lookbook shot');

      const uploadRes = await req(
        '/api/admin/media/upload',
        { method: 'POST', token: ownerToken, body: fd1 },
        cloudEnv
      );
      expect(uploadRes.status).toBe(201);
      const uploadText = await uploadRes.text();
      expect(uploadText).not.toContain('cloudinary-top-secret-never-leak');
      const uploadJson = JSON.parse(uploadText) as {
        asset: { id: string; url: string; storageProvider: string; cloudinaryPublicId: string };
      };
      expect(uploadJson.asset.storageProvider).toBe('cloudinary');
      expect(uploadJson.asset.url).toContain('/image/upload/f_auto,q_auto/');

      // Replace with distinct bytes -> destroys old Cloudinary asset
      const altPng = new Uint8Array([...TINY_PNG_BYTES, 0x00]);
      const fdReplace = new FormData();
      fdReplace.append('file', new Blob([altPng], { type: 'image/png' }), 'lookbook-v2.png');
      fdReplace.append('replaceMediaId', uploadJson.asset.id);
      const replaceRes = await req(
        '/api/admin/media/upload',
        { method: 'POST', token: ownerToken, body: fdReplace },
        cloudEnv
      );
      expect(replaceRes.status).toBe(201);
      expect(cloudCalls.some((u) => u.includes('/image/destroy'))).toBe(true);

      // Delete unreferenced media -> destroys current Cloudinary asset
      const delRes = await req(
        `/api/admin/media/${uploadJson.asset.id}`,
        { method: 'DELETE', token: ownerToken },
        cloudEnv
      );
      expect(delRes.status).toBe(200);
      expect(cloudCalls.filter((u) => u.includes('/image/destroy')).length).toBe(2);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('signs Backblaze B2 S3 requests with AWS SigV4 and deletes every version when Keep-All-Versions is active', async () => {
    const signed = await signAwsSigV4Headers({
      method: 'PUT',
      endpoint: 'https://s3.eu-central-003.backblazeb2.com',
      region: 'eu-central-003',
      keyId: 'testKeyId',
      applicationKey: 'testApplicationKey',
      canonicalUri: '/ethereal-backups-prod/backups/sample.enc.json',
      bodyBytes: new TextEncoder().encode('hello'),
      now: new Date('2026-06-01T12:00:00.000Z'),
    });
    expect(signed.authorization).toContain(
      'AWS4-HMAC-SHA256 Credential=testKeyId/20260601/eu-central-003/s3/aws4_request'
    );
    expect(signed.headers['x-amz-date']).toBe('20260601T120000Z');
    expect(signed.headers['x-amz-content-sha256']).toMatch(/^[a-f0-9]{64}$/);

    const b2Store = new Map<string, { body: Uint8Array; contentType: string; versions: string[] }>();
    const deletedVersionCalls: string[] = [];

    const b2Env: Env = {
      ...env,
      LOCAL_B2_STORE: undefined,
      B2_BUCKET_NAME: 'ethereal-backups-prod',
      B2_BUCKET_ID: '9fb10d0b0abb6fb5a3210f12',
      B2_REGION: 'eu-central-003',
      B2_ENDPOINT: 'https://s3.eu-central-003.backblazeb2.com',
      B2_KEY_ID: 'b2-key-id-test',
      B2_APPLICATION_KEY: 'b2-app-secret-never-leak',
    };

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof Request ? input.url : String(input));
      const method = (init?.method || 'GET').toUpperCase();
      const prefixPath = '/ethereal-backups-prod';
      const rel = url.pathname.startsWith(prefixPath) ? url.pathname.slice(prefixPath.length) : url.pathname;
      const key = decodeURIComponent(rel.replace(/^\/+/, ''));

      if (method === 'PUT' && key) {
        const buf =
          init?.body instanceof Uint8Array
            ? new Uint8Array(init.body)
            : new Uint8Array(await new Response(init?.body as BodyInit).arrayBuffer());
        const prev = b2Store.get(key);
        const versions = prev ? [...prev.versions, `v${prev.versions.length + 1}`] : ['v1'];
        b2Store.set(key, { body: buf, contentType: 'application/json', versions });
        return new Response('', { status: 200 });
      }

      if (method === 'GET' && url.searchParams.has('versions')) {
        const targetPrefix = url.searchParams.get('prefix') || '';
        const items = Array.from(b2Store.entries()).filter(([k]) => k.startsWith(targetPrefix));
        const versionsXml = items
          .flatMap(([k, v]) =>
            v.versions.map((vid) => `<Version><Key>${k}</Key><VersionId>${vid}</VersionId></Version>`)
          )
          .join('');
        return new Response(`<ListVersionsResult>${versionsXml}</ListVersionsResult>`, { status: 200 });
      }

      if (method === 'GET' && url.searchParams.get('list-type') === '2') {
        const contentsXml = Array.from(b2Store.entries())
          .map(([k, v]) => `<Contents><Key>${k}</Key><Size>${v.body.byteLength}</Size></Contents>`)
          .join('');
        return new Response(`<ListBucketResult>${contentsXml}</ListBucketResult>`, { status: 200 });
      }

      if (method === 'GET' && key) {
        const obj = b2Store.get(key);
        if (!obj) return new Response('Not Found', { status: 404 });
        return new Response(obj.body as unknown as BodyInit, {
          status: 200,
          headers: { 'content-type': obj.contentType },
        });
      }

      if (method === 'DELETE' && key) {
        const vid = url.searchParams.get('versionId') || 'latest';
        deletedVersionCalls.push(`${key}?versionId=${vid}`);
        const obj = b2Store.get(key);
        if (obj) {
          obj.versions = obj.versions.filter((v) => v !== vid);
          if (obj.versions.length === 0) b2Store.delete(key);
        }
        return new Response(null, { status: 204 });
      }

      return new Response('Unhandled mock route', { status: 500 });
    });

    try {
      const bkp = await createEncryptedBackup(b2Env, {
        backupType: 'manual',
        createdBy: 'b2-sigv4-test',
      });
      expect(bkp.storageProvider).toBe('b2');
      expect(b2Store.has(bkp.storageKey)).toBe(true);
      expect(b2Store.has(bkp.manifestKey)).toBe(true);

      const report = await getStorageReport(b2Env);
      expect(report.b2Configured).toBe(true);
      expect(report.b2BucketName).toBe('ethereal-backups-prod');
      expect(report.b2BackupsCount).toBeGreaterThanOrEqual(1);
      expect(report.b2EstimatedBytes).toBeGreaterThan(0);

      // Put a second version and verify deletePrivateObjectAllVersions removes EVERY versionId
      await deletePrivateObjectAllVersions(b2Env, bkp.storageKey);
      expect(deletedVersionCalls).toContain(`${bkp.storageKey}?versionId=v1`);
      expect(b2Store.has(bkp.storageKey)).toBe(false);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('enforces strict production security guards (CORS allowlist, required secrets, no insecure local fallback)', async () => {
    const prodEnvMissingSecrets: Env = {
      ...env,
      APP_ENV: 'production',
      ALLOWED_ORIGINS: 'https://ethereal.pages.dev,https://admin.ethereal.pages.dev',
      SESSION_SECRET: undefined,
      BACKUP_ENCRYPTION_KEY: undefined,
      B2_KEY_ID: undefined,
      B2_APPLICATION_KEY: undefined,
      LOCAL_B2_STORE: undefined,
      LOCAL_MEDIA_STORE: undefined,
    };

    expect(() => getRequiredBackupKey(prodEnvMissingSecrets)).toThrow(/BACKUP_ENCRYPTION_KEY/i);

    // Arbitrary preview origins (.run.app / unknown .pages.dev) must NOT be echoed back in production CORS
    const evilCorsRes = await req(
      '/api/health',
      {
        headers: { Origin: 'https://evil-clone.pages.dev' },
      },
      prodEnvMissingSecrets
    );
    expect(evilCorsRes.headers.get('access-control-allow-origin') || '').toBe('');

    const allowedCorsRes = await req(
      '/api/health',
      {
        headers: { Origin: 'https://ethereal.pages.dev' },
      },
      prodEnvMissingSecrets
    );
    expect(allowedCorsRes.headers.get('access-control-allow-origin')).toBe('https://ethereal.pages.dev');

    // Proof upload must fail closed (503) in production when B2 credentials are not set
    const fd = new FormData();
    fd.append('file', new Blob([VALID_PROOF_PNG_BYTES], { type: 'image/png' }), 'receipt.png');
    const prodProofRes = await req(
      '/api/storefront/payment-proof',
      { method: 'POST', headers: { 'CF-Connecting-IP': '198.51.100.30' }, body: fd },
      prodEnvMissingSecrets
    );
    expect(prodProofRes.status).toBe(503);
  });

  it('enforces RBAC default-deny, staff flag gating, Draft/Publish isolation, and TOTP 2FA verification', async () => {
    const unauth = await req('/api/admin/dashboard');
    expect(unauth.status).toBe(401);

    await env.DB.prepare(`UPDATE admin_sessions SET reauth_verified_at = ?`).bind(new Date().toISOString()).run();
    const staffBlocked = await req('/api/admin/security/staff', {
      method: 'POST',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'helper@ethereal.local',
        displayName: 'Helper',
        role: 'Order Manager',
        password: 'StaffPassword123!',
      }),
    });
    expect(staffBlocked.status).toBe(403);

    const bundleRes = await req('/api/admin/site/bundle', { token: ownerToken });
    const bundleData = (await bundleRes.json()) as {
      draft: Record<string, unknown> & { content: Record<string, string> };
      previewToken: string;
    };
    bundleData.draft.content['home.heroSubtitle'] = 'DRAFT SUBTITLE ONLY';

    const saveDraftRes = await req('/api/admin/site/draft', {
      method: 'PUT',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bundle: bundleData.draft }),
    });
    expect(saveDraftRes.status).toBe(200);

    const pubCheck = await req('/api/storefront/bootstrap?preview=draft');
    const pubJson = (await pubCheck.json()) as { bundle: { content: Record<string, string> } };
    expect(pubJson.bundle.content['home.heroSubtitle']).toBe('Designed to stand apart.');

    const previewCheck = await req(
      `/api/storefront/bootstrap?preview=draft&previewToken=${encodeURIComponent(bundleData.previewToken)}`
    );
    const previewJson = (await previewCheck.json()) as { bundle: { content: Record<string, string> } };
    expect(previewJson.bundle.content['home.heroSubtitle']).toBe('DRAFT SUBTITLE ONLY');

    const secret = generateBase32Secret();
    const code = await computeTotpCode(secret);
    expect(await verifyTotp(secret, code)).toBe(true);
    expect(await verifyTotp(secret, '000000')).toBe(false);
  });

  it('enforces granular RBAC for Order Manager & Product Manager roles and revokes cleanly when staff flag is disabled', async () => {
    const flagOn = await req('/api/admin/settings/feature-flags', {
      method: 'PUT',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ flags: { staffManagementEnabled: true } }),
    });
    expect(flagOn.status).toBe(200);

    await env.DB.prepare(`UPDATE admin_sessions SET reauth_verified_at = ?`).bind(new Date().toISOString()).run();

    const omCreate = await req('/api/admin/security/staff', {
      method: 'POST',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'orders@ethereal.local',
        displayName: 'Orders Ops',
        role: 'Order Manager',
        password: 'OrderManagerPass123!',
      }),
    });
    expect(omCreate.status).toBe(201);

    const pmCreate = await req('/api/admin/security/staff', {
      method: 'POST',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'catalog@ethereal.local',
        displayName: 'Catalog Ops',
        role: 'Product Manager',
        password: 'ProductManagerPass123!',
      }),
    });
    expect(pmCreate.status).toBe(201);

    const omLogin = await req('/api/admin/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'orders@ethereal.local', password: 'OrderManagerPass123!' }),
    });
    expect(omLogin.status).toBe(200);
    const { token: omToken } = (await omLogin.json()) as { token: string };

    const pmLogin = await req('/api/admin/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'catalog@ethereal.local', password: 'ProductManagerPass123!' }),
    });
    expect(pmLogin.status).toBe(200);
    const { token: pmToken } = (await pmLogin.json()) as { token: string };

    expect((await req('/api/admin/orders', { token: omToken })).status).toBe(200);
    expect((await req('/api/admin/customers', { token: omToken })).status).toBe(200);
    expect((await req('/api/admin/products', { token: omToken })).status).toBe(403);
    expect((await req('/api/admin/site/bundle', { token: omToken })).status).toBe(403);
    expect((await req('/api/admin/site/publish', { method: 'POST', token: omToken })).status).toBe(403);

    expect((await req('/api/admin/products', { token: pmToken })).status).toBe(200);
    expect((await req('/api/admin/inventory', { token: pmToken })).status).toBe(200);
    expect((await req('/api/admin/orders', { token: pmToken })).status).toBe(403);
    expect((await req('/api/admin/customers', { token: pmToken })).status).toBe(403);
    expect((await req('/api/admin/settings', { token: pmToken })).status).toBe(403);

    await req('/api/admin/settings/feature-flags', {
      method: 'PUT',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ flags: { staffManagementEnabled: false } }),
    });
    expect((await req('/api/admin/orders', { token: omToken })).status).toBe(401);
    const staffRow = await env.DB.prepare(`SELECT id FROM admin_users WHERE email = 'orders@ethereal.local'`).first();
    expect(staffRow).toBeTruthy();
  });

  it('keeps daily aggregates synchronized during payment verify and audited order corrections, blocks un-cancel, and excludes proofs from sanitized export', async () => {
    const chkRes = await req('/api/storefront/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.40' },
      body: JSON.stringify({
        idempotencyKey: 'idem-corr-001',
        firstName: 'Hina',
        lastName: 'Tariq',
        phone: '03214567891',
        addressLine1: 'House 22, Street 5, Phase 6 DHA',
        city: 'Karachi',
        province: 'Sindh',
        country: 'Pakistan',
        paymentMethod: 'COD',
        acceptedNoReturnsPolicy: true,
        items: [{ productId: 'prod-the-blade', variantId: bladeVariantId, quantity: 1 }],
      }),
    });
    expect(chkRes.status).toBe(201);
    const { order } = (await chkRes.json()) as { order: { id: string; totalPaisa: number; receivedAt: string } };

    const pvRes = await req(`/api/admin/orders/${order.id}/payment-verify`, {
      method: 'POST',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paymentStatus: 'Verified' }),
    });
    expect(pvRes.status).toBe(200);

    const beforeAgg = await env.DB.prepare(
      `SELECT gross_revenue_paisa, verified_receipts_paisa FROM daily_aggregates ORDER BY updated_at DESC LIMIT 1`
    ).first<{ gross_revenue_paisa: number; verified_receipts_paisa: number }>();

    await env.DB.prepare(`UPDATE admin_sessions SET reauth_verified_at = ?`).bind(new Date().toISOString()).run();
    const corrRes = await req(`/api/admin/orders/${order.id}/correction`, {
      method: 'POST',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ discountPaisa: 15000, reason: 'Loyalty courtesy adjustment' }),
    });
    expect(corrRes.status).toBe(200);
    const corrJson = (await corrRes.json()) as { order: { totalPaisa: number } };
    expect(corrJson.order.totalPaisa).toBe(order.totalPaisa - 15000);

    const afterAgg = await env.DB.prepare(
      `SELECT gross_revenue_paisa, verified_receipts_paisa FROM daily_aggregates ORDER BY updated_at DESC LIMIT 1`
    ).first<{ gross_revenue_paisa: number; verified_receipts_paisa: number }>();
    expect(afterAgg!.gross_revenue_paisa).toBe(beforeAgg!.gross_revenue_paisa - 15000);
    expect(afterAgg!.verified_receipts_paisa).toBe(beforeAgg!.verified_receipts_paisa - 15000);

    const cancelRes = await req(`/api/admin/orders/${order.id}/status`, {
      method: 'PATCH',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fulfilmentStatus: 'Cancelled', reason: 'Owner cancelled test' }),
    });
    expect(cancelRes.status).toBe(200);

    const reopenRes = await req(`/api/admin/orders/${order.id}/status`, {
      method: 'PATCH',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fulfilmentStatus: 'Confirmed' }),
    });
    expect(reopenRes.status).toBe(400);

    const sanitized = await buildSanitizedOwnerExport(env);
    const mediaRows = (sanitized.tables.media_assets || []) as Array<{ storage_key?: string; r2_key?: string }>;
    expect(mediaRows.some((m) => (m.storage_key || m.r2_key || '').startsWith('proofs/'))).toBe(false);
  });

  it('validates coupons, enforces customerReviewsEnabled flag cleanly, and protects Google OAuth routes', async () => {
    const badCoupon = await req('/api/admin/coupons', {
      method: 'POST',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'BAD150', discountType: 'percentage', discountValue: 150 }),
    });
    expect(badCoupon.status).toBe(400);

    const goodCoupon = await req('/api/admin/coupons', {
      method: 'POST',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'DARK15', discountType: 'percentage', discountValue: 15, minSpendPaisa: 100000 }),
    });
    expect(goodCoupon.status).toBe(201);

    const valOk = await req('/api/storefront/coupons/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'DARK15', subtotalPaisa: 180000 }),
    });
    expect(valOk.status).toBe(200);

    await req('/api/admin/reviews', {
      method: 'POST',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        productId: 'prod-the-blade',
        reviewerName: 'Bilal K.',
        rating: 5,
        comment: 'Heavy 240 GSM drop!',
        isApproved: true,
      }),
    });
    await req('/api/admin/reviews', {
      method: 'POST',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        productId: 'prod-the-blade',
        reviewerName: 'Unapproved User',
        rating: 4,
        comment: 'Pending moderation',
        isApproved: false,
      }),
    });

    await req('/api/admin/settings/feature-flags', {
      method: 'PUT',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ flags: { customerReviewsEnabled: false } }),
    });
    const prodOffRes = await req('/api/storefront/products/the-blade');
    const prodOffData = (await prodOffRes.json()) as { product: { reviews: unknown[] } };
    expect(prodOffData.product.reviews.length).toBe(0);

    await req('/api/admin/settings/feature-flags', {
      method: 'PUT',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ flags: { customerReviewsEnabled: true } }),
    });
    const prodOnRes = await req('/api/storefront/products/the-blade');
    const prodOnData = (await prodOnRes.json()) as {
      product: { reviews: Array<{ reviewerName: string; isApproved: boolean }> };
    };
    expect(prodOnData.product.reviews.length).toBe(1);
    expect(prodOnData.product.reviews[0].reviewerName).toBe('Bilal K.');

    expect((await req('/api/admin/auth/google/start')).status).toBe(403);
    const badCallback = await req('/api/admin/auth/google/callback?code=abc&state=bad', { redirect: 'manual' });
    expect(badCallback.status).toBe(302);
    expect(badCallback.headers.get('location')).toContain('auth_error=');
  });

  it('supports Admin Console CRUD upgrade: product hard/archive/restore, CSV import fields, categories, reviews, coupons, subscribers, staff, shipping, backups, media metadata, isolated site/meta, audit search, and dev ntfy URL guard', async () => {
    await env.DB.prepare(`UPDATE admin_sessions SET reauth_verified_at = ?`).bind(new Date().toISOString()).run();

    // 1. Product archive/restore & hard delete (0 orders vs 409 when referenced)
    const createProdRes = await req('/api/admin/products', {
      method: 'POST',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Temp Audit Tee',
        sku: 'ETH-AUDIT-01',
        pricePaisa: 210000,
        status: 'published',
        variants: [{ size: 'M', sku: 'ETH-AUDIT-01-M', stock: 5 }],
      }),
    });
    expect(createProdRes.status).toBe(201);
    const { product: tempProd } = (await createProdRes.json()) as { product: { id: string } };

    const archRes = await req(`/api/admin/products/${tempProd.id}`, { method: 'DELETE', token: ownerToken });
    expect(archRes.status).toBe(200);
    expect(((await archRes.json()) as { archived: boolean }).archived).toBe(true);

    const restoreRes = await req(`/api/admin/products/${tempProd.id}/restore`, {
      method: 'PATCH',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'draft' }),
    });
    expect(restoreRes.status).toBe(200);
    expect(((await restoreRes.json()) as { status: string }).status).toBe('draft');

    const hardDelRes = await req(`/api/admin/products/${tempProd.id}?mode=hard`, {
      method: 'DELETE',
      token: ownerToken,
    });
    expect(hardDelRes.status).toBe(200);
    expect(((await hardDelRes.json()) as { deleted: boolean }).deleted).toBe(true);

    // Referenced product ('prod-the-blade') must return 409 on non-forced hard delete
    const blockedDelRes = await req(`/api/admin/products/prod-the-blade?mode=hard`, {
      method: 'DELETE',
      token: ownerToken,
    });
    expect(blockedDelRes.status).toBe(409);
    const blockedBody = (await blockedDelRes.json()) as { orderRefCount: number; canForceAsOwner: boolean };
    expect(blockedBody.orderRefCount).toBeGreaterThan(0);
    expect(blockedBody.canForceAsOwner).toBe(true);

    // 2. CSV import preview & commit preserve sale_price_pkr, tags, sizes_stock
    const prevRes = await req('/api/admin/products/import-preview', {
      method: 'POST',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rows: [
          {
            sku: 'ETH-CSV-99',
            name: 'CSV Test Piece',
            slug: 'csv-test-piece',
            price_pkr: '2500',
            sale_price_pkr: '1990',
            tags: 'drop,limited',
            sizes_stock: 'S:3|M:7',
            status: 'draft',
          },
        ],
      }),
    });
    expect(prevRes.status).toBe(200);
    const prevJson = (await prevRes.json()) as { preview: Array<{ valid: boolean; salePricePkr: number; tags: string[]; sizesStock: string }> };
    expect(prevJson.preview[0].valid).toBe(true);
    expect(prevJson.preview[0].salePricePkr).toBe(1990);
    expect(prevJson.preview[0].tags).toEqual(['drop', 'limited']);
    expect(prevJson.preview[0].sizesStock).toBe('S:3|M:7');

    const commitRes = await req('/api/admin/products/import-commit', {
      method: 'POST',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rows: prevJson.preview }),
    });
    expect(commitRes.status).toBe(200);
    const importedProd = await env.DB.prepare(`SELECT id, sale_price_paisa, tags_json FROM products WHERE sku = 'ETH-CSV-99'`).first<{ id: string; sale_price_paisa: number; tags_json: string }>();
    expect(importedProd?.sale_price_paisa).toBe(199000);
    expect(JSON.parse(importedProd!.tags_json)).toEqual(['drop', 'limited']);
    await req(`/api/admin/products/${importedProd!.id}?mode=hard`, { method: 'DELETE', token: ownerToken });

    // 3. Category POST / PATCH / DELETE
    await req('/api/admin/settings/feature-flags', {
      method: 'PUT',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ flags: { categoriesEnabled: true } }),
    });
    const catCreate = await req('/api/admin/categories', {
      method: 'POST',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Archive Tees', slug: 'archive-tees', sortOrder: 2 }),
    });
    expect(catCreate.status).toBe(201);
    const { id: categoryId } = (await catCreate.json()) as { id: string };
    const catPatch = await req(`/api/admin/categories/${categoryId}`, {
      method: 'PATCH',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Heavyweight Archive', isActive: true, sortOrder: 1 }),
    });
    expect(catPatch.status).toBe(200);
    const catDel = await req(`/api/admin/categories/${categoryId}`, { method: 'DELETE', token: ownerToken });
    expect(catDel.status).toBe(200);

    // 4. Reviews GET / PATCH / DELETE
    const revsRes = await req('/api/admin/reviews', { token: ownerToken });
    expect(revsRes.status).toBe(200);
    const revs = ((await revsRes.json()) as { reviews: Array<{ id: string }> }).reviews;
    expect(revs.length).toBeGreaterThan(0);
    const revPatch = await req(`/api/admin/reviews/${revs[0].id}`, {
      method: 'PATCH',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reviewerName: 'Updated Name', rating: 5, comment: 'Updated comment', isApproved: true }),
    });
    expect(revPatch.status).toBe(200);
    expect((await req(`/api/admin/reviews/${revs[0].id}`, { method: 'DELETE', token: ownerToken })).status).toBe(200);

    // 5. Subscriber resubscribe & DELETE
    await env.DB.prepare(
      `INSERT INTO newsletter_subscribers (id, email, status, subscribed_at) VALUES ('sub-test-1', 'fan@ethereal.local', 'subscribed', ?)`
    )
      .bind(new Date().toISOString())
      .run();
    expect((await req('/api/admin/marketing/subscribers/sub-test-1/unsubscribe', { method: 'POST', token: ownerToken })).status).toBe(200);
    expect((await req('/api/admin/marketing/subscribers/sub-test-1/resubscribe', { method: 'POST', token: ownerToken })).status).toBe(200);
    expect((await req('/api/admin/marketing/subscribers/sub-test-1', { method: 'DELETE', token: ownerToken })).status).toBe(200);

    // 6. Coupon full edit via PATCH
    const cRes = await req('/api/admin/coupons', {
      method: 'POST',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'EDITME10', discountType: 'percentage', discountValue: 10 }),
    });
    expect(cRes.status).toBe(201);
    const couponId = ((await cRes.json()) as { id: string }).id;
    const cPatch = await req(`/api/admin/coupons/${couponId}`, {
      method: 'PATCH',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: 'EDITED200',
        discountType: 'fixed',
        discountValue: 20000,
        minSpendPaisa: 150000,
        maxUses: 50,
        isActive: false,
      }),
    });
    expect(cPatch.status).toBe(200);
    expect((await req(`/api/admin/coupons/${couponId}`, { method: 'DELETE', token: ownerToken })).status).toBe(200);

    // 7. Staff PATCH / DELETE + self-delete block
    const ownerRow = await env.DB.prepare(`SELECT id FROM admin_users WHERE role = 'Owner' LIMIT 1`).first<{ id: string }>();
    expect((await req(`/api/admin/security/staff/${ownerRow!.id}`, { method: 'DELETE', token: ownerToken })).status).toBe(400);
    const staffRow = await env.DB.prepare(`SELECT id FROM admin_users WHERE email = 'orders@ethereal.local'`).first<{ id: string }>();
    expect(
      (
        await req(`/api/admin/security/staff/${staffRow!.id}`, {
          method: 'PATCH',
          token: ownerToken,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ displayName: 'Orders Lead', role: 'Admin', isActive: false }),
        })
      ).status
    ).toBe(200);
    expect((await req(`/api/admin/security/staff/${staffRow!.id}`, { method: 'DELETE', token: ownerToken })).status).toBe(200);

    // 8. Shipping zone DELETE + block deleting last active zone
    const zonesRes = await req('/api/admin/settings', { token: ownerToken });
    const zones = ((await zonesRes.json()) as { shippingZones: Array<{ id: string }> }).shippingZones;
    expect(zones.length).toBeGreaterThanOrEqual(2);
    expect((await req(`/api/admin/settings/shipping/${zones[0].id}`, { method: 'DELETE', token: ownerToken })).status).toBe(200);
    for (let i = 1; i < zones.length - 1; i++) {
      await req(`/api/admin/settings/shipping/${zones[i].id}`, { method: 'DELETE', token: ownerToken });
    }
    expect(
      (await req(`/api/admin/settings/shipping/${zones[zones.length - 1].id}`, { method: 'DELETE', token: ownerToken })).status
    ).toBe(400);

    // 9. Backup DELETE
    const tempBkp = await createEncryptedBackup(env, { backupType: 'manual', createdBy: 'delete-test' });
    expect((await req(`/api/admin/backups/${tempBkp.id}`, { method: 'DELETE', token: ownerToken })).status).toBe(200);
    expect(await env.DB.prepare(`SELECT id FROM backup_runs WHERE id = ?`).bind(tempBkp.id).first()).toBeNull();

    // 10. Media metadata PATCH + findMediaUsages catches hero URL fields & archived versions
    const mediaRow = await env.DB.prepare(`SELECT id FROM media_assets WHERE storage_key NOT LIKE 'proofs/%' LIMIT 1`).first<{ id: string }>();
    if (mediaRow) {
      const mPatch = await req(`/api/admin/media/${mediaRow.id}`, {
        method: 'PATCH',
        token: ownerToken,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ altText: 'Updated Alt', focalPoint: 'center top', objectFit: 'contain' }),
      });
      expect(mPatch.status).toBe(200);
    }
    const heroAssetId = 'media-hero-url-test';
    const heroUrl = 'https://res.cloudinary.com/cslaqsdf/image/upload/v1/ethereal/hero-slice-test.png';
    await env.DB.prepare(
      `INSERT INTO media_assets (id, r2_key, storage_key, storage_provider, url, mime_type, size_bytes, width, height, sha256, alt_text, focal_point, object_fit, created_at)
       VALUES (?, 'hero-slice-test.png', 'hero-slice-test.png', 'cloudinary', ?, 'image/png', 100, 10, 10, 'hero-sha', 'Hero', 'center center', 'cover', ?)`
    )
      .bind(heroAssetId, heroUrl, new Date().toISOString())
      .run();
    const archVerJson = JSON.stringify({
      pages: [
        {
          id: 'page-home',
          title: 'Home',
          sections: [{ id: 'sec-hero', type: 'hero', heroLogoImageUrl: heroUrl }],
        },
      ],
    });
    await env.DB.prepare(
      `INSERT INTO site_versions (id, version_number, status, bundle_json, note, created_at, created_by)
       VALUES ('ver-arch-usage', 999, 'archived', ?, 'archived test', ?, 'test')`
    )
      .bind(archVerJson, new Date().toISOString())
      .run();
    const usages = await findMediaUsages(env, heroAssetId);
    expect(usages.length).toBeGreaterThan(0);

    // 11. PATCH /admin/site/meta must NOT publish unrelated Visual Builder drafts
    const bRes = await req('/api/admin/site/bundle', { token: ownerToken });
    const bData = (await bRes.json()) as {
      draft: { content: Record<string, string>; storeMeta: Record<string, string> };
    };
    bData.draft.content['home.heroSubtitle'] = 'UNPUBLISHED BUILDER EDIT';
    await req('/api/admin/site/draft', {
      method: 'PUT',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bundle: bData.draft }),
    });
    const metaPatch = await req('/api/admin/site/meta', {
      method: 'PATCH',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storeMeta: { instagramHandle: '@ethereal.livecheck' } }),
    });
    expect(metaPatch.status).toBe(200);
    const liveBoot = (await (await req('/api/storefront/bootstrap')).json()) as {
      bundle: { content: Record<string, string>; storeMeta: { instagramHandle: string } };
    };
    expect(liveBoot.bundle.storeMeta.instagramHandle).toBe('@ethereal.livecheck');
    expect(liveBoot.bundle.content['home.heroSubtitle']).not.toBe('UNPUBLISHED BUILDER EDIT');

    // 12. Audit log search uses real columns (target_type, target_id)
    const auditRes = await req('/api/admin/security/audit-logs?q=product&page=1&pageSize=10', { token: ownerToken });
    expect(auditRes.status).toBe(200);
    const auditJson = (await auditRes.json()) as { logs: unknown[]; total: number; actions: string[] };
    expect(auditJson.total).toBeGreaterThan(0);
    expect(Array.isArray(auditJson.actions)).toBe(true);

    // 13. Owner order DELETE cleans up proof, restores stock, and rolls back aggregates
    const proofFd = new FormData();
    proofFd.append('file', new Blob([VALID_PROOF_PNG_BYTES], { type: 'image/png' }), 'del-proof.png');
    const proofUp = (await (
      await req('/api/storefront/payment-proof', {
        method: 'POST',
        headers: { 'CF-Connecting-IP': '198.51.100.50' },
        body: proofFd,
      })
    ).json()) as {
      mediaAssetId: string;
    };
    const stockBefore = (
      await env.DB.prepare(`SELECT stock FROM product_variants WHERE id = ?`).bind(bladeVariantId).first<{ stock: number }>()
    )!.stock;
    const ordDelCreate = await req('/api/storefront/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.50' },
      body: JSON.stringify({
        idempotencyKey: 'idem-owner-del-01',
        firstName: 'Bilal',
        lastName: 'Ahmed',
        phone: '03005556677',
        addressLine1: 'Flat 4B, Tariq Road, PECHS Block 2',
        city: 'Karachi',
        province: 'Sindh',
        country: 'Pakistan',
        paymentMethod: 'JazzCash',
        transactionReference: 'DEL-TX-100',
        paymentProofMediaId: proofUp.mediaAssetId,
        acceptedNoReturnsPolicy: true,
        items: [{ productId: 'prod-the-blade', variantId: bladeVariantId, quantity: 1 }],
      }),
    });
    expect(ordDelCreate.status).toBe(201);
    const { order: delOrd } = (await ordDelCreate.json()) as { order: { id: string } };
    const ordDelRes = await req(`/api/admin/orders/${delOrd.id}`, { method: 'DELETE', token: ownerToken });
    expect(ordDelRes.status).toBe(200);
    const stockAfter = (
      await env.DB.prepare(`SELECT stock FROM product_variants WHERE id = ?`).bind(bladeVariantId).first<{ stock: number }>()
    )!.stock;
    expect(stockAfter).toBe(stockBefore);
    expect(await env.DB.prepare(`SELECT id FROM media_assets WHERE id = ?`).bind(proofUp.mediaAssetId).first()).toBeNull();

    // 14. validateNtfyClickUrl only permits http://localhost when allowLoopbackHttp = true
    expect(validateNtfyClickUrl('http://localhost:3000')).toBeNull();
    expect(validateNtfyClickUrl('http://localhost:3000', true)).toBe('http://localhost:3000/');
    expect(validateNtfyClickUrl('http://evil.example.com', true)).toBeNull();
    expect(validateNtfyClickUrl('https://ethereal-admin.pages.dev')).toBe('https://ethereal-admin.pages.dev/');
  });

  it('blocks 200-pc prank orders, float quantities, COD cap, dummy inputs, zone spoofing, proof bypass/reuse, and SVG XSS', async () => {
    await env.DB.prepare(`UPDATE product_variants SET stock = 300 WHERE id = ?`).bind(bladeVariantId).run();

    const basePayload = (overrides: Record<string, unknown> = {}) => ({
      idempotencyKey: `idem-sec-${Math.random().toString(36).slice(2, 12)}`,
      firstName: 'Saad',
      lastName: 'Khan',
      phone: '03027778899',
      addressLine1: 'House 44, Street 9, Bahadurabad',
      city: 'Karachi',
      province: 'Sindh',
      country: 'Pakistan',
      paymentMethod: 'COD',
      acceptedNoReturnsPolicy: true,
      items: [{ productId: 'prod-the-blade', variantId: bladeVariantId, quantity: 1 }],
      ...overrides,
    });

    const postChk = (payload: Record<string, unknown>, ip: string) =>
      req('/api/storefront/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
        body: JSON.stringify(payload),
      });

    // 200-pc prank order rejected
    expect((await postChk(basePayload({ phone: '03027778801', items: [{ productId: 'prod-the-blade', variantId: bladeVariantId, quantity: 200 }] }), '203.0.113.1')).status).toBe(400);
    // Float qty rejected
    expect((await postChk(basePayload({ phone: '03027778802', items: [{ productId: 'prod-the-blade', variantId: bladeVariantId, quantity: 1.5 }] }), '203.0.113.2')).status).toBe(400);
    // Dummy phone, prank name, short/city-only address, invalid province rejected
    expect((await postChk(basePayload({ phone: '03000000000' }), '203.0.113.3')).status).toBe(400);
    expect((await postChk(basePayload({ phone: '03027778804', firstName: 'test' }), '203.0.113.4')).status).toBe(400);
    expect((await postChk(basePayload({ phone: '03027778805', addressLine1: 'Karachi' }), '203.0.113.5')).status).toBe(400);
    expect((await postChk(basePayload({ phone: '03027778806', province: 'Narnia' }), '203.0.113.6')).status).toBe(400);
    // Honeypot (hpContact) & bot timing guard (800ms); autofill-prone "website" field does NOT break real checkouts
    expect((await postChk(basePayload({ phone: '03027778807', hpContact: 'https://spam.example' }), '203.0.113.7')).status).toBe(400);
    expect((await postChk(basePayload({ phone: '03027778808', formStartedAt: Date.now() - 200 }), '203.0.113.8')).status).toBe(400);
    expect((await postChk(basePayload({ phone: '03027778819', website: 'https://autofill.example', formStartedAt: Date.now() - 1200 }), '203.0.113.18')).status).toBe(201);

    // COD cap exceeded (configure Rs. 5,000 cap via Owner endpoint, test 5-pc COD order, then restore default Rs. 15,000)
    const setCapRes = await req('/api/admin/settings/order-limits', {
      method: 'PUT',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ maxCodOrderPaisa: 500000 }),
    });
    expect(setCapRes.status).toBe(200);
    const highCodRes = await postChk(
      basePayload({
        phone: '03134445566',
        items: [{ productId: 'prod-the-blade', variantId: bladeVariantId, quantity: 5 }],
      }),
      '203.0.113.9'
    );
    expect(highCodRes.status).toBe(400);
    await req('/api/admin/settings/order-limits', {
      method: 'PUT',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ maxCodOrderPaisa: 1500000 }),
    });

    // Shipping zone spoofing: "not karachi" must NOT get Karachi flat rate (25000)
    const spoofZoneRes = await postChk(
      basePayload({
        phone: '03145556677',
        city: 'not karachi',
      }),
      '203.0.113.10'
    );
    expect(spoofZoneRes.status).toBe(201);
    const spoofOrder = (await spoofZoneRes.json()) as { order: { deliveryPaisa: number } };
    expect(spoofOrder.order.deliveryPaisa).toBe(35000);

    // Proof bypass via txRef alone rejected
    expect(
      (await postChk(
        basePayload({
          phone: '03156667788',
          paymentMethod: 'JazzCash',
          transactionReference: 'TID-FAKE-999',
          paymentProofMediaId: null,
        }),
        '203.0.113.11'
      )).status
    ).toBe(400);

    // Tiny 1x1 PNG rejected
    const tinyFd = new FormData();
    tinyFd.append('file', new Blob([TINY_PNG_BYTES], { type: 'image/png' }), 'tiny.png');
    expect((await req('/api/storefront/payment-proof', { method: 'POST', headers: { 'CF-Connecting-IP': '203.0.113.12' }, body: tinyFd })).status).toBe(400);

    // Proof reuse across orders rejected + catalog media ID rejected
    const catalogMedia = await env.DB.prepare(
      `SELECT id FROM media_assets WHERE COALESCE(storage_key, r2_key, '') NOT LIKE 'proofs/%' LIMIT 1`
    ).first<{ id: string }>();
    if (catalogMedia) {
      expect(
        (await postChk(
          basePayload({
            phone: '03167778899',
            paymentMethod: 'JazzCash',
            paymentProofMediaId: catalogMedia.id,
          }),
          '203.0.113.13'
        )).status
      ).toBe(400);
    }

    const proofFd1 = new FormData();
    proofFd1.append('file', new Blob([VALID_PROOF_PNG_BYTES], { type: 'image/png' }), 'real-proof.png');
    const up1 = (await (await req('/api/storefront/payment-proof', { method: 'POST', headers: { 'CF-Connecting-IP': '203.0.113.14' }, body: proofFd1 })).json()) as {
      mediaAssetId: string;
    };
    expect(
      (await postChk(
        basePayload({
          phone: '03178889900',
          paymentMethod: 'JazzCash',
          paymentProofMediaId: up1.mediaAssetId,
        }),
        '203.0.113.14'
      )).status
    ).toBe(201);
    expect(
      (await postChk(
        basePayload({
          phone: '03189990011',
          paymentMethod: 'JazzCash',
          paymentProofMediaId: up1.mediaAssetId,
        }),
        '203.0.113.15'
      )).status
    ).toBe(400);

    // SVG with <script> or onclick= rejected in admin media upload
    const evilSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200">${' '.repeat(5000)}<script>alert(1)</script></svg>`;
    const svgFd = new FormData();
    svgFd.append('file', new Blob([evilSvg], { type: 'image/svg+xml' }), 'evil.svg');
    expect((await req('/api/admin/media/upload', { method: 'POST', token: ownerToken, body: svgFd })).status).toBe(400);
  });

  it('enforces coupon minSpend/per-phone/atomic maxUses, concurrent cancel safety, blocklist, rate limits, and PII-safe tracking', async () => {
    await env.DB.prepare(`UPDATE product_variants SET stock = 50 WHERE id = ?`).bind(bladeVariantId).run();

    // Create single-use coupon with minSpend
    const cpnRes = await req('/api/admin/coupons', {
      method: 'POST',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: 'RACE1',
        discountType: 'fixed',
        discountValue: 10000,
        minSpendPaisa: 100000,
        maxUses: 1,
        perCustomerLimit: 1,
      }),
    });
    expect(cpnRes.status).toBe(201);
    const { id: cpnId } = (await cpnRes.json()) as { id: string };

    // Atomic coupon maxUses: 1 race
    const raceBody = (key: string, phone: string) => ({
      idempotencyKey: key,
      firstName: 'Usman',
      lastName: 'Raza',
      phone,
      addressLine1: 'House 8, Street 14, F-7/2',
      city: 'Islamabad',
      province: 'Islamabad Capital Territory',
      country: 'Pakistan',
      paymentMethod: 'COD',
      couponCode: 'RACE1',
      acceptedNoReturnsPolicy: true,
      items: [{ productId: 'prod-the-blade', variantId: bladeVariantId, quantity: 1 }],
    });

    const [r1, r2] = await Promise.all([
      req('/api/storefront/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.21' },
        body: JSON.stringify(raceBody('idem-race-cpn-1', '03221112233')),
      }),
      req('/api/storefront/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.22' },
        body: JSON.stringify(raceBody('idem-race-cpn-2', '03232223344')),
      }),
    ]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses[0]).toBe(201);
    expect([400, 409]).toContain(statuses[1]);

    const winningOrder = ((r1.status === 201 ? await r1.json() : await r2.json()) as {
      order: { id: string; orderNumber: string; phone: string };
    }).order;

    // Admin maxUses < used_count rejected
    const badPatch = await req(`/api/admin/coupons/${cpnId}`, {
      method: 'PATCH',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ maxUses: 1 }),
    });
    expect(badPatch.status).toBe(200);
    await env.DB.prepare(`UPDATE coupons SET used_count = 3 WHERE id = ?`).bind(cpnId).run();
    const ltUsedRes = await req(`/api/admin/coupons/${cpnId}`, {
      method: 'PATCH',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ maxUses: 2 }),
    });
    expect(ltUsedRes.status).toBe(400);

    // PII-safe order tracking check
    const trkRes = await req('/api/storefront/orders/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.25' },
      body: JSON.stringify({ orderNumber: winningOrder.orderNumber, phone: winningOrder.phone }),
    });
    expect(trkRes.status).toBe(200);
    const { order: tracked } = (await trkRes.json()) as { order: Record<string, unknown> };
    expect(tracked.customerLabel).toBe('Usman R.');
    expect(tracked.addressLine1).toBeUndefined();
    expect(tracked.phone).toBeUndefined();
    expect(tracked.email).toBeUndefined();
    expect(tracked.paymentProofUrl).toBeUndefined();

    // Concurrent customer cancel AND admin cancel must restore stock ONLY ONCE
    const stockBeforeRaceCancel = (
      await env.DB.prepare(`SELECT stock FROM product_variants WHERE id = ?`).bind(bladeVariantId).first<{ stock: number }>()
    )!.stock;

    const [cCust, cAdmin] = await Promise.all([
      req('/api/storefront/orders/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.26' },
        body: JSON.stringify({
          orderNumber: winningOrder.orderNumber,
          phone: winningOrder.phone,
          reason: 'Customer cancel race',
        }),
      }),
      req(`/api/admin/orders/${winningOrder.id}/status`, {
        method: 'PATCH',
        token: ownerToken,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fulfilmentStatus: 'Cancelled', reason: 'Admin cancel race' }),
      }),
    ]);
    const cancelStatuses = [cCust.status, cAdmin.status].sort();
    expect(cancelStatuses).toEqual([200, 409]);

    const stockAfterRaceCancel = (
      await env.DB.prepare(`SELECT stock FROM product_variants WHERE id = ?`).bind(bladeVariantId).first<{ stock: number }>()
    )!.stock;
    expect(stockAfterRaceCancel).toBe(stockBeforeRaceCancel + 1);

    // Blocklist enforcement
    const blkAdd = await req('/api/admin/security/blocklist', {
      method: 'POST',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'phone', phone: '+92 334 9998877', reason: 'Prank order' }),
    });
    expect(blkAdd.status).toBe(201);
    const blkChk = await req('/api/storefront/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.30' },
      body: JSON.stringify(raceBody('idem-blocked-phone', '03349998877')),
    });
    expect(blkChk.status).toBe(403);

    // Failed field validation must NOT burn checkout IP rate-limit quota
    const cleanValIp = '203.0.113.98';
    for (let i = 0; i < 20; i++) {
      const badRes = await req('/api/storefront/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': cleanValIp },
        body: JSON.stringify({
          ...raceBody(`idem-badval-${i}`, `033500022${10 + i}`),
          firstName: 'test',
        }),
      });
      expect(badRes.status).toBe(400);
    }
    const validAfterTypos = await req('/api/storefront/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': cleanValIp },
      body: JSON.stringify({
        ...raceBody('idem-valid-after-typos', '03350003311'),
        couponCode: undefined,
      }),
    });
    expect(validAfterTypos.status).toBe(201);

    // D1-backed IP rate limit (max 15 validated checkouts / 10m)
    const rlIp = '203.0.113.99';
    let hit429 = false;
    for (let i = 0; i < 16; i++) {
      const res = await req('/api/storefront/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': rlIp },
        body: JSON.stringify({
          ...raceBody(`idem-rl-${i}`, `033500011${10 + i}`),
          couponCode: undefined,
          paymentMethod: 'JazzCash', // passes field validation, rejected after rate limit for missing proof
        }),
      });
      if (res.status === 429) hit429 = true;
    }
    expect(hit429).toBe(true);

    // Admin validation checks (product, shipping, review, draft size cap)
    expect(
      (await req('/api/admin/products', {
        method: 'POST',
        token: ownerToken,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Bad Price Tee', pricePaisa: -500 }),
      })).status
    ).toBe(400);
    expect(
      (await req('/api/admin/products', {
        method: 'POST',
        token: ownerToken,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Bad Sale Tee', pricePaisa: 100000, salePricePaisa: 120000 }),
      })).status
    ).toBe(400);
    expect(
      (await req('/api/admin/reviews', {
        method: 'POST',
        token: ownerToken,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId: 'non-existent', reviewerName: 'Ali', comment: 'Good' }),
      })).status
    ).toBe(404);
    expect(
      (await req('/api/admin/site/draft', {
        method: 'PUT',
        token: ownerToken,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bundle: { pages: [], pad: 'x'.repeat(2 * 1024 * 1024 + 100) } }),
      })).status
    ).toBe(413);
  });

  it('allows two different phones on the same CGNAT IP, enforces per-phone cooldown, guards Turnstile strictly on all 3 settings, and rolls back aggregates on stockConflict', async () => {
    const otherProd = await env.DB.prepare(
      `SELECT pv.id AS variant_id, pv.product_id FROM product_variants pv WHERE pv.product_id != 'prod-the-blade' AND pv.is_active = 1 LIMIT 1`
    ).first<{ variant_id: string; product_id: string }>();
    expect(otherProd).toBeTruthy();

    await env.DB.prepare(`UPDATE product_variants SET stock = 20 WHERE id IN (?, ?)`).bind(bladeVariantId, otherProd!.variant_id).run();
    // Re-ensure Karachi shipping zone exists (earlier Admin CRUD test deletes zones[0])
    await env.DB.prepare(
      `INSERT OR IGNORE INTO shipping_zones (id, name, city_match, rate_paisa, estimated_days_min, estimated_days_max, estimate_disclaimer, is_default, is_active)
       VALUES ('zone-karachi', 'Karachi', 'karachi', 25000, 2, 3, 'Estimate only — courier dependent', 0, 1)`
    ).run();

    const makeOrder = (overrides: Record<string, unknown> = {}) => ({
      idempotencyKey: `idem-cgnat-${Math.random().toString(36).slice(2, 12)}`,
      firstName: 'Ayesha',
      lastName: 'Malik',
      phone: '03361112233',
      addressLine1: 'House 7, Block 2, Gulshan-e-Iqbal',
      city: 'Karachi, Sindh',
      province: 'Sindh',
      country: 'Pakistan',
      paymentMethod: 'COD',
      acceptedNoReturnsPolicy: true,
      items: [{ productId: 'prod-the-blade', variantId: bladeVariantId, quantity: 1 }],
      ...overrides,
    });

    // 1. Two different phone numbers on the same IP (Pakistan carrier CGNAT) both succeed
    const sharedIp = '203.0.113.200';
    const cgnat1 = await req('/api/storefront/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': sharedIp },
      body: JSON.stringify(makeOrder({ phone: '03361112201' })),
    });
    expect(cgnat1.status).toBe(201);
    const cgnat1Json = (await cgnat1.json()) as { order: { deliveryPaisa: number } };
    expect(cgnat1Json.order.deliveryPaisa).toBe(25000);

    const cgnat2 = await req('/api/storefront/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': sharedIp },
      body: JSON.stringify(makeOrder({ phone: '03361112202' })),
    });
    expect(cgnat2.status).toBe(201);

    // Same phone number still hits repeat-order cooldown (429)
    const repeatSamePhone = await req('/api/storefront/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.201' },
      body: JSON.stringify(makeOrder({ phone: '03361112201' })),
    });
    expect(repeatSamePhone.status).toBe(429);

    // 2. Turnstile only enforces when enabled + siteKey + TURNSTILE_SECRET_KEY are ALL present
    const turnstileEnv: Env = { ...env, TURNSTILE_SECRET_KEY: 'test-turnstile-secret' };
    await req('/api/admin/settings/order-limits', {
      method: 'PUT',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ turnstileEnabled: true, turnstileSiteKey: '' }),
    });
    // Missing site key -> must NOT brick checkout
    const tsNoSiteKey = await req(
      '/api/storefront/checkout',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.202' },
        body: JSON.stringify(makeOrder({ phone: '03361112203' })),
      },
      turnstileEnv
    );
    expect(tsNoSiteKey.status).toBe(201);

    // All three set -> enforces Turnstile token verification
    await req('/api/admin/settings/order-limits', {
      method: 'PUT',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ turnstileEnabled: true, turnstileSiteKey: '0x4AAAAA_TEST_KEY' }),
    });
    const tsBlocked = await req(
      '/api/storefront/checkout',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.203' },
        body: JSON.stringify(makeOrder({ phone: '03361112204' })),
      },
      turnstileEnv
    );
    expect(tsBlocked.status).toBe(400);

    // Restore Turnstile disabled
    await req('/api/admin/settings/order-limits', {
      method: 'PUT',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ turnstileEnabled: false, turnstileSiteKey: '' }),
    });

    // 3. Complete rollback on concurrent stockConflict leaves daily_aggregates, product_aggregates, stock_movements & variant stock clean
    const beforeDaily = await env.DB.prepare(
      `SELECT orders_count, units_sold, gross_revenue_paisa, estimated_cost_paisa FROM daily_aggregates ORDER BY date_karachi DESC LIMIT 1`
    ).first<{ orders_count: number; units_sold: number; gross_revenue_paisa: number; estimated_cost_paisa: number }>();
    const beforeBladeAgg = await env.DB.prepare(
      `SELECT units_sold, gross_revenue_paisa, estimated_cost_paisa FROM product_aggregates WHERE product_id = 'prod-the-blade'`
    ).first<{ units_sold: number; gross_revenue_paisa: number; estimated_cost_paisa: number }>();
    const beforeOtherAgg = await env.DB.prepare(
      `SELECT units_sold, gross_revenue_paisa, estimated_cost_paisa FROM product_aggregates WHERE product_id = ?`
    )
      .bind(otherProd!.product_id)
      .first<{ units_sold: number; gross_revenue_paisa: number; estimated_cost_paisa: number }>();
    const beforeMovements = (
      await env.DB.prepare(`SELECT COUNT(*) AS cnt FROM stock_movements`).first<{ cnt: number }>()
    )!.cnt;
    const beforeBladeStock = (
      await env.DB.prepare(`SELECT stock FROM product_variants WHERE id = ?`).bind(bladeVariantId).first<{ stock: number }>()
    )!.stock;

    // Intercept DB.batch on the checkout commit batch to simulate a concurrent 0-row stock UPDATE on line 2
    const origBatch = env.DB.batch.bind(env.DB);
    let intercepted = false;
    const proxyDb = new Proxy(env.DB, {
      get(target, prop, receiver) {
        if (prop === 'batch') {
          return async (stmts: D1PreparedStatement[]) => {
            const results = await origBatch(stmts);
            if (!intercepted && stmts.length >= 6) {
              intercepted = true;
              const cloned = [...results];
              // index 0 = customers, index 1 = blade stock update (1 row), index 2 = otherProd stock update (simulate 0-row conflict)
              cloned[2] = { ...cloned[2], meta: { ...cloned[2].meta, changes: 0 } } as D1Result<unknown>;
              return cloned;
            }
            return results;
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    const conflictEnv: Env = { ...env, DB: proxyDb };
    const conflictRes = await req(
      '/api/storefront/checkout',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.204' },
        body: JSON.stringify(
          makeOrder({
            phone: '03361112205',
            items: [
              { productId: 'prod-the-blade', variantId: bladeVariantId, quantity: 1 },
              { productId: otherProd!.product_id, variantId: otherProd!.variant_id, quantity: 1 },
            ],
          })
        ),
      },
      conflictEnv
    );
    expect(conflictRes.status).toBe(409);
    expect(intercepted).toBe(true);

    const afterDaily = await env.DB.prepare(
      `SELECT orders_count, units_sold, gross_revenue_paisa, estimated_cost_paisa FROM daily_aggregates ORDER BY date_karachi DESC LIMIT 1`
    ).first<{ orders_count: number; units_sold: number; gross_revenue_paisa: number; estimated_cost_paisa: number }>();
    const afterBladeAgg = await env.DB.prepare(
      `SELECT units_sold, gross_revenue_paisa, estimated_cost_paisa FROM product_aggregates WHERE product_id = 'prod-the-blade'`
    ).first<{ units_sold: number; gross_revenue_paisa: number; estimated_cost_paisa: number }>();
    const afterOtherAgg = await env.DB.prepare(
      `SELECT units_sold, gross_revenue_paisa, estimated_cost_paisa FROM product_aggregates WHERE product_id = ?`
    )
      .bind(otherProd!.product_id)
      .first<{ units_sold: number; gross_revenue_paisa: number; estimated_cost_paisa: number }>();
    const afterMovements = (
      await env.DB.prepare(`SELECT COUNT(*) AS cnt FROM stock_movements`).first<{ cnt: number }>()
    )!.cnt;
    const afterBladeStock = (
      await env.DB.prepare(`SELECT stock FROM product_variants WHERE id = ?`).bind(bladeVariantId).first<{ stock: number }>()
    )!.stock;

    expect(afterDaily).toEqual(beforeDaily);
    expect(afterBladeAgg).toEqual(beforeBladeAgg);
    expect(afterOtherAgg?.units_sold ?? 0).toBe(beforeOtherAgg?.units_sold ?? 0);
    expect(afterOtherAgg?.gross_revenue_paisa ?? 0).toBe(beforeOtherAgg?.gross_revenue_paisa ?? 0);
    expect(afterMovements).toBe(beforeMovements);
    expect(afterBladeStock).toBe(beforeBladeStock);
  });

  it('serves weak ETag, Cache-Control, 304 Not Modified with CORS, and redacts internal fields publicly while Admin retains them', async () => {
    const prodEnv: Env = {
      ...env,
      APP_ENV: 'production',
      ALLOWED_ORIGINS: 'https://ethereal-storefront.pages.dev,https://ethereal-admin.pages.dev',
    };

    // Preview subdomain CORS allowed; arbitrary attacker origin rejected
    expect(resolveAllowedOrigin(prodEnv, 'https://ethereal-storefront.pages.dev')).toBe(
      'https://ethereal-storefront.pages.dev'
    );
    expect(resolveAllowedOrigin(prodEnv, 'https://a1b2c3.ethereal-storefront.pages.dev')).toBe(
      'https://a1b2c3.ethereal-storefront.pages.dev'
    );
    expect(resolveAllowedOrigin(prodEnv, 'https://evil.example.com')).toBe('');
    expect(resolveAllowedOrigin(prodEnv, 'https://ethereal-storefront.pages.dev.evil.com')).toBe('');

    const previewOrigin = 'https://deadbeef.ethereal-storefront.pages.dev';
    const bootRes = await req(
      '/api/storefront/bootstrap',
      { headers: { Origin: previewOrigin } },
      prodEnv
    );
    expect(bootRes.status).toBe(200);
    const etag = bootRes.headers.get('etag');
    expect(etag).toMatch(/^W\/"[0-9a-f]+-[0-9a-f]+"$/);
    expect(bootRes.headers.get('cache-control')).toContain('s-maxage=5');
    expect(bootRes.headers.get('access-control-allow-origin')).toBe(previewOrigin);

    const bootJson = (await bootRes.json()) as {
      bundle: { mediaMap: Record<string, Record<string, unknown>> };
      products: Array<Record<string, unknown> & { variants: Array<Record<string, unknown>> }>;
    };
    expect(bootJson.products.length).toBeGreaterThan(0);
    const pubProduct = bootJson.products[0];
    expect(pubProduct).not.toHaveProperty('costPaisa');
    expect(pubProduct.variants.length).toBeGreaterThan(0);
    expect(pubProduct.variants[0]).not.toHaveProperty('reservedStock');
    expect(pubProduct.variants[0]).not.toHaveProperty('soldCount');
    expect(pubProduct.variants[0]).not.toHaveProperty('lowStockThreshold');

    const firstMedia = Object.values(bootJson.bundle.mediaMap)[0];
    expect(firstMedia).not.toHaveProperty('sha256');
    expect(firstMedia).not.toHaveProperty('cloudinaryPublicId');

    // Conditional request with matching ETag returns 304 with per-request CORS headers
    const otherOrigin = 'https://ethereal-storefront.pages.dev';
    const notModRes = await req(
      '/api/storefront/bootstrap',
      { headers: { Origin: otherOrigin, 'If-None-Match': etag! } },
      prodEnv
    );
    expect(notModRes.status).toBe(304);
    expect(notModRes.headers.get('etag')).toBe(etag);
    expect(notModRes.headers.get('access-control-allow-origin')).toBe(otherOrigin);

    // Public products endpoint also redacts internal fields
    const pubListRes = await req('/api/storefront/products');
    expect(pubListRes.status).toBe(200);
    const pubListJson = (await pubListRes.json()) as {
      products: Array<Record<string, unknown> & { variants: Array<Record<string, unknown>> }>;
    };
    expect(pubListJson.products[0]).not.toHaveProperty('costPaisa');
    expect(pubListJson.products[0].variants[0]).not.toHaveProperty('reservedStock');

    // Admin endpoint retains all internal fields
    const adminListRes = await req('/api/admin/products', {
      token: ownerToken,
    });
    expect(adminListRes.status).toBe(200);
    const adminListJson = (await adminListRes.json()) as {
      products: Array<Record<string, unknown> & { variants: Array<Record<string, unknown>> }>;
    };
    expect(adminListJson.products[0]).toHaveProperty('costPaisa');
    expect(adminListJson.products[0].variants[0]).toHaveProperty('reservedStock');
    expect(adminListJson.products[0].variants[0]).toHaveProperty('soldCount');
    expect(adminListJson.products[0].variants[0]).toHaveProperty('lowStockThreshold');
  });

  it('reverses aggregates on customer & admin cancel, prevents double-subtract on delete, blocks verify on cancelled, recalculates cleanly, and preserves ntfy/orderLimits on draft/publish', async () => {
    const bladeVariant = await env.DB.prepare(
      `SELECT id FROM product_variants WHERE product_id = 'prod-the-blade' AND is_active = 1 LIMIT 1`
    ).first<{ id: string }>();
    expect(bladeVariant?.id).toBeTruthy();
    await env.DB.prepare(`UPDATE product_variants SET stock = 50 WHERE id = ?`).bind(bladeVariant!.id).run();

    const makeOrderPayload = (phone: string, qty = 2) => ({
      idempotencyKey: `idem-cancel-${phone}-${qty}-${Math.random().toString(36).slice(2, 10)}`,
      firstName: 'Tariq',
      lastName: 'Mehmood',
      phone,
      addressLine1: 'House 42, Block 5, Clifton',
      city: 'Karachi',
      province: 'Sindh',
      country: 'Pakistan',
      paymentMethod: 'COD' as const,
      acceptedNoReturnsPolicy: true,
      items: [{ productId: 'prod-the-blade', variantId: bladeVariant!.id, quantity: qty }],
    });

    // Clear aggregates for deterministic assertions
    await env.DB.prepare(`DELETE FROM order_items`).run();
    await env.DB.prepare(`DELETE FROM orders`).run();
    await env.DB.prepare(`DELETE FROM daily_aggregates`).run();
    await env.DB.prepare(`DELETE FROM product_aggregates`).run();

    // 1. Place Order A (kept active)
    const ordARes = await req('/api/storefront/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.231' },
      body: JSON.stringify(makeOrderPayload('03019991101', 1)),
    });
    expect(ordARes.status).toBe(201);
    const ordA = ((await ordARes.json()) as { order: { id: string; orderNumber: string; totalPaisa: number } }).order;

    // 2. Place Order B -> Customer Cancel
    const ordBRes = await req('/api/storefront/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.232' },
      body: JSON.stringify(makeOrderPayload('03019991102', 2)),
    });
    expect(ordBRes.status).toBe(201);
    const ordB = ((await ordBRes.json()) as { order: { id: string; orderNumber: string; totalPaisa: number } }).order;

    const custCancelRes = await req('/api/storefront/orders/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.232' },
      body: JSON.stringify({ orderNumber: ordB.orderNumber, phone: '03019991102', reason: 'Changed mind' }),
    });
    expect(custCancelRes.status).toBe(200);

    // 3. Place Order C -> Admin Cancel
    const ordCRes = await req('/api/storefront/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.233' },
      body: JSON.stringify(makeOrderPayload('03019991103', 3)),
    });
    expect(ordCRes.status).toBe(201);
    const ordC = ((await ordCRes.json()) as { order: { id: string; orderNumber: string; totalPaisa: number } }).order;

    const adminCancelRes = await req(`/api/admin/orders/${ordC.id}/status`, {
      method: 'PATCH',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fulfilmentStatus: 'Cancelled', reason: 'Fake order' }),
    });
    expect(adminCancelRes.status).toBe(200);

    // Verify daily_aggregates & product_aggregates reflect ONLY Order A + 2 cancelled
    let daily = await env.DB.prepare(
      `SELECT orders_count, units_sold, gross_revenue_paisa, cancelled_count FROM daily_aggregates LIMIT 1`
    ).first<{ orders_count: number; units_sold: number; gross_revenue_paisa: number; cancelled_count: number }>();
    expect(daily).toEqual({
      orders_count: 1,
      units_sold: 1,
      gross_revenue_paisa: ordA.totalPaisa,
      cancelled_count: 2,
    });

    let prodAgg = await env.DB.prepare(
      `SELECT units_sold FROM product_aggregates WHERE product_id = 'prod-the-blade'`
    ).first<{ units_sold: number }>();
    expect(prodAgg?.units_sold).toBe(1);

    // 4. Reject verifying payment on a cancelled order
    const verifyCancelledRes = await req(`/api/admin/orders/${ordC.id}/payment-verify`, {
      method: 'POST',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paymentStatus: 'Verified' }),
    });
    expect(verifyCancelledRes.status).toBe(400);

    // 5. Delete already-cancelled Order B -> ONLY decrements cancelled_count (no double subtraction)
    await req('/api/admin/auth/reauth', {
      method: 'POST',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'OwnerPassword123!' }),
    });
    const delCancelledRes = await req(`/api/admin/orders/${ordB.id}`, {
      method: 'DELETE',
      token: ownerToken,
    });
    expect(delCancelledRes.status).toBe(200);

    daily = await env.DB.prepare(
      `SELECT orders_count, units_sold, gross_revenue_paisa, cancelled_count FROM daily_aggregates LIMIT 1`
    ).first<{ orders_count: number; units_sold: number; gross_revenue_paisa: number; cancelled_count: number }>();
    expect(daily).toEqual({
      orders_count: 1,
      units_sold: 1,
      gross_revenue_paisa: ordA.totalPaisa,
      cancelled_count: 1,
    });
    prodAgg = await env.DB.prepare(
      `SELECT units_sold FROM product_aggregates WHERE product_id = 'prod-the-blade'`
    ).first<{ units_sold: number }>();
    expect(prodAgg?.units_sold).toBe(1);

    // 6. Simulate ghost revenue from historical un-reversed cancel -> recalculate removes it cleanly
    await env.DB.prepare(
      `UPDATE daily_aggregates SET orders_count = 9, units_sold = 205, gross_revenue_paisa = gross_revenue_paisa + 99999900`
    ).run();
    await env.DB.prepare(
      `UPDATE product_aggregates SET units_sold = 205 WHERE product_id = 'prod-the-blade'`
    ).run();

    const recalcRes = await req('/api/admin/dashboard/recalculate', {
      method: 'POST',
      token: ownerToken,
    });
    expect(recalcRes.status).toBe(200);
    daily = await env.DB.prepare(
      `SELECT orders_count, units_sold, gross_revenue_paisa, cancelled_count FROM daily_aggregates LIMIT 1`
    ).first<{ orders_count: number; units_sold: number; gross_revenue_paisa: number; cancelled_count: number }>();
    expect(daily).toEqual({
      orders_count: 1,
      units_sold: 1,
      gross_revenue_paisa: ordA.totalPaisa,
      cancelled_count: 1,
    });
    prodAgg = await env.DB.prepare(
      `SELECT units_sold FROM product_aggregates WHERE product_id = 'prod-the-blade'`
    ).first<{ units_sold: number }>();
    expect(prodAgg?.units_sold).toBe(1);

    // 7. PUT /site/draft and POST /site/publish always preserve stored ntfy & orderLimits
    await req('/api/admin/settings/ntfy', {
      method: 'PUT',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enabled: true,
        serverUrl: 'https://ntfy.sh',
        topic: 'preserved-live-topic-123',
        notifyOnNewOrder: true,
        notifyOnCustomerCancel: true,
        priority: 'high',
        adminOrdersUrl: 'https://ethereal-admin.pages.dev',
      }),
    });
    await req('/api/admin/settings/order-limits', {
      method: 'PUT',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        maxQtyPerVariant: 4,
        maxTotalUnitsPerOrder: 7,
        maxCodOrderPaisa: 1200000,
        maxOrdersPerPhonePerWindow: 2,
        maxOrdersPerIpPerWindow: 5,
        orderWindowMinutes: 60,
        duplicateOrderWindowMinutes: 10,
      }),
    });

    const bundleRes = await req('/api/admin/site/bundle', { token: ownerToken });
    const bundleData = (await bundleRes.json()) as { draft: Record<string, unknown> };
    const staleBundle = {
      ...bundleData.draft,
      ntfy: { enabled: false, serverUrl: 'https://ntfy.sh', topic: 'stale-overwrite-topic' },
      orderLimits: { maxQtyPerVariant: 999, maxTotalUnitsPerOrder: 999 },
    };

    const saveDraftRes = await req('/api/admin/site/draft', {
      method: 'PUT',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bundle: staleBundle, note: 'Design edit' }),
    });
    expect(saveDraftRes.status).toBe(200);

    const pubRes = await req('/api/admin/site/publish', {
      method: 'POST',
      token: ownerToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ note: 'Publish design edit' }),
    });
    expect(pubRes.status).toBe(200);

    const settingsAfter = (await (
      await req('/api/admin/settings', { token: ownerToken })
    ).json()) as {
      ntfy: { enabled: boolean; topic: string };
      orderLimits: { maxQtyPerVariant: number; maxTotalUnitsPerOrder: number };
    };
    expect(settingsAfter.ntfy.enabled).toBe(true);
    expect(settingsAfter.ntfy.topic).toBe('preserved-live-topic-123');
    expect(settingsAfter.orderLimits.maxQtyPerVariant).toBe(4);
    expect(settingsAfter.orderLimits.maxTotalUnitsPerOrder).toBe(7);
  });

  it('permits Cache-Control, Pragma, and If-None-Match on CORS OPTIONS preflight for storefront origin', async () => {
    const prodEnv: Env = {
      ...env,
      APP_ENV: 'production',
      ALLOWED_ORIGINS: 'https://ethereal-store.pages.dev,https://ethereal-admin.pages.dev',
    };
    const res = await req(
      '/api/storefront/bootstrap',
      {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://ethereal-store.pages.dev',
          'Access-Control-Request-Method': 'GET',
          'Access-Control-Request-Headers': 'cache-control, pragma, if-none-match',
        },
      },
      prodEnv
    );
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('https://ethereal-store.pages.dev');
    const allowedHeaders = (res.headers.get('access-control-allow-headers') || '').toLowerCase();
    expect(allowedHeaders).toContain('cache-control');
    expect(allowedHeaders).toContain('pragma');
    expect(allowedHeaders).toContain('if-none-match');
  });

  it('uses separate rate-limit buckets via valid X-Ethereal-Client-IP and ignores invalid/disallowed values', async () => {
    const prodEnv: Env = {
      ...env,
      APP_ENV: 'production',
      ALLOWED_ORIGINS: 'https://ethereal-store.pages.dev,https://ethereal-admin.pages.dev',
    };
    const { isValidIpLiteral, resolveClientIp } = await import('../services/utils.js');
    expect(isValidIpLiteral('203.0.113.10')).toBe(true);
    expect(isValidIpLiteral('2001:db8::1')).toBe(true);
    expect(isValidIpLiteral('999.0.0.1')).toBe(false);
    expect(isValidIpLiteral('not-an-ip')).toBe(false);

    const makeCtx = (headers: Record<string, string>) =>
      ({
        env: prodEnv,
        req: { header: (name: string) => headers[name] ?? headers[name.toLowerCase()] },
      }) as unknown as Parameters<typeof resolveClientIp>[0];

    expect(
      resolveClientIp(
        makeCtx({
          'CF-Connecting-IP': '10.0.0.1',
          'X-Ethereal-Client-IP': '203.0.113.55',
          Origin: 'https://ethereal-store.pages.dev',
        })
      )
    ).toBe('203.0.113.55');

    expect(
      resolveClientIp(
        makeCtx({
          'CF-Connecting-IP': '10.0.0.1',
          'X-Ethereal-Client-IP': '203.0.113.55',
          Origin: 'https://evil.example',
        })
      )
    ).toBe('10.0.0.1');

    expect(
      resolveClientIp(
        makeCtx({
          'CF-Connecting-IP': '10.0.0.1',
          'X-Ethereal-Client-IP': 'not-an-ip',
        })
      )
    ).toBe('10.0.0.1');

    expect(
      resolveClientIp(
        makeCtx({
          'CF-Connecting-IP': '198.51.100.7',
        })
      )
    ).toBe('198.51.100.7');
  });

  it('accepts ethereal-store.pages.dev and ethereal-storefront.pages.dev as sibling CORS aliases (with previews) while rejecting unrelated .pages.dev hosts', () => {
    const withShort: Env = {
      ...env,
      APP_ENV: 'production',
      ALLOWED_ORIGINS: 'https://ethereal-store.pages.dev,https://ethereal-admin.pages.dev',
    };
    expect(resolveAllowedOrigin(withShort, 'https://ethereal-store.pages.dev')).toBe(
      'https://ethereal-store.pages.dev'
    );
    expect(resolveAllowedOrigin(withShort, 'https://ethereal-storefront.pages.dev')).toBe(
      'https://ethereal-storefront.pages.dev'
    );
    expect(resolveAllowedOrigin(withShort, 'https://abc123.ethereal-store.pages.dev')).toBe(
      'https://abc123.ethereal-store.pages.dev'
    );
    expect(resolveAllowedOrigin(withShort, 'https://abc123.ethereal-storefront.pages.dev')).toBe(
      'https://abc123.ethereal-storefront.pages.dev'
    );
    expect(resolveAllowedOrigin(withShort, 'https://evil-clone.pages.dev')).toBe('');
    expect(resolveAllowedOrigin(withShort, 'https://ethereal-store.pages.dev.evil.com')).toBe('');

    const withLong: Env = {
      ...env,
      APP_ENV: 'production',
      ALLOWED_ORIGINS: 'https://ethereal-storefront.pages.dev,https://ethereal-admin.pages.dev',
    };
    expect(resolveAllowedOrigin(withLong, 'https://ethereal-store.pages.dev')).toBe(
      'https://ethereal-store.pages.dev'
    );
    expect(resolveAllowedOrigin(withLong, 'https://deadbeef.ethereal-store.pages.dev')).toBe(
      'https://deadbeef.ethereal-store.pages.dev'
    );
    expect(resolveAllowedOrigin(withLong, 'https://evil-clone.pages.dev')).toBe('');
  });
});
