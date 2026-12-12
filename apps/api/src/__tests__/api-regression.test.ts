import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiApp } from '../worker.js';
import { createLocalD1Database } from '../local-d1.js';
import { createLocalR2Bucket } from '../local-r2.js';
import { ensureSeeded } from '../seed.js';
import { runRetentionEngine } from '../services/retention.js';
import { createEncryptedBackup, restoreFromBackup } from '../services/storage-backup.js';
import { computeTotpCode, generateBase32Secret, verifyTotp } from '../services/utils.js';
import type { Env } from '../types.js';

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

let tempDir: string;
let env: Env;
let app: ReturnType<typeof createApiApp>;
let ownerToken = '';
let bladeVariantId = '';

async function req(
  pathStr: string,
  options: RequestInit & { token?: string } = {}
): Promise<Response> {
  const headers = new Headers(options.headers || {});
  if (options.token) {
    headers.set('Authorization', `Bearer ${options.token}`);
  }
  const request = new Request(`http://localhost:3000${pathStr}`, {
    ...options,
    headers,
  });
  return app.fetch(request, env, {
    waitUntil: () => {},
    passThroughOnException: () => {},
  } as unknown as ExecutionContext);
}

beforeAll(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ethereal-test-'));
  const db = createLocalD1Database(':memory:');
  const migrationSql = fs.readFileSync(
    path.resolve(import.meta.dirname, '../../migrations/0001_initial.sql'),
    'utf-8'
  );
  await db.exec(migrationSql);

  env = {
    DB: db,
    MEDIA_BUCKET: createLocalR2Bucket(path.join(tempDir, 'media')),
    BACKUP_BUCKET: createLocalR2Bucket(path.join(tempDir, 'backup')),
    APP_ENV: 'development',
    STORE_CURRENCY: 'PKR',
    STORE_TIMEZONE: 'Asia/Karachi',
    RETENTION_DAYS: '30',
    BACKUP_RETENTION_DAYS: '7',
    ALLOWED_ORIGINS: 'http://localhost:3000',
    SESSION_SECRET: 'test-session-secret-0123456789abcdef',
    BACKUP_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    OWNER_BOOTSTRAP_SECRET: 'bootstrap-secret-xyz',
  };

  app = createApiApp();
  await ensureSeeded(env);

  // Bootstrap Owner account cleanly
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
    // Force exact stock = 1 on Blade L
    await env.DB.prepare(`UPDATE product_variants SET stock = 1 WHERE id = ?`).bind(bladeVariantId).run();

    const makeOrderBody = (key: string) =>
      JSON.stringify({
        idempotencyKey: key,
        firstName: 'Zain',
        lastName: 'Ali',
        phone: '03001112233',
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
      headers: { 'Content-Type': 'application/json' },
      body: makeOrderBody('idem-concurrent-1'),
    });
    expect(firstRes.status).toBe(201);
    const firstJson = (await firstRes.json()) as { order: { orderNumber: string; deliveryPaisa: number } };
    expect(firstJson.order.deliveryPaisa).toBe(25000); // Karachi Rs. 250

    // Replay same idempotency key -> returns existing order cleanly even though stock is now 0
    const replayRes = await req('/api/storefront/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: makeOrderBody('idem-concurrent-1'),
    });
    expect(replayRes.status).toBe(200);
    const replayJson = (await replayRes.json()) as { order: { orderNumber: string } };
    expect(replayJson.order.orderNumber).toBe(firstJson.order.orderNumber);

    // Different buyer competing for same depleted stock -> 409 conflict & stock remains 0
    const secondRes = await req('/api/storefront/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: makeOrderBody('idem-concurrent-2'),
    });
    expect(secondRes.status).toBe(409);

    const varRow = await env.DB.prepare(`SELECT stock FROM product_variants WHERE id = ?`)
      .bind(bladeVariantId)
      .first<{ stock: number }>();
    expect(varRow?.stock).toBe(0);

    // Restore stock for subsequent tests
    await env.DB.prepare(`UPDATE product_variants SET stock = 20 WHERE id = ?`).bind(bladeVariantId).run();
  });

  it('uploads private payment proofs into proofs/ and enforces manual Pending Verification + repeat warning', async () => {
    const fd = new FormData();
    fd.append('file', new Blob([TINY_PNG_BYTES], { type: 'image/png' }), 'receipt.png');

    const proofRes = await req('/api/storefront/payment-proof', {
      method: 'POST',
      body: fd,
    });
    expect(proofRes.status).toBe(200);
    const proofData = (await proofRes.json()) as { mediaAssetId: string; sizeBytes: number };
    expect(proofData.mediaAssetId).toMatch(/^media-proof-/);
    const proofRow = await env.DB.prepare(`SELECT r2_key FROM media_assets WHERE id = ?`)
      .bind(proofData.mediaAssetId)
      .first<{ r2_key: string }>();
    expect(proofRow?.r2_key.startsWith('proofs/')).toBe(true);

    // Public media route MUST block private proofs/ prefix
    const publicLeakAttempt = await req(`/api/media/object/${encodeURIComponent(proofRow!.r2_key)}`);
    expect(publicLeakAttempt.status).toBe(404);

    // Owner authenticated route MUST stream proof cleanly
    const adminProofRes = await req(`/api/admin/media/proof/${proofData.mediaAssetId}`, { token: ownerToken });
    expect(adminProofRes.status).toBe(200);

    // Submit repeat customer order via JazzCash outside Karachi -> allowed with duplicateWarning & Pending Verification
    const orderRes = await req('/api/storefront/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        idempotencyKey: 'idem-jazzcash-1',
        firstName: 'Zain',
        lastName: 'Ali',
        phone: '03001112233',
        addressLine1: '18 Gulberg III',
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
    expect(orderData.order.deliveryPaisa).toBe(35000); // Outside Karachi Rs. 350
    expect(orderData.order.duplicateWarning).toBeTruthy();

    // Order tracking requires matching phone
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

    // Customer cancel allowed while Confirmed (restores stock); blocked once Shipped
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

    // Also verify shipped order cannot be cancelled by customer
    await env.DB.prepare(
      `UPDATE orders SET fulfilment_status = 'Shipped' WHERE order_number = ?`
    )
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

  it('enforces 30-day retention from received_at, protects holds & pending payments, preserves aggregates & owner data, and replays purge manifest on restore', async () => {
    const nowMs = Date.now();
    const dayMs = 86_400_000;
    const daysAgoIso = (days: number) => new Date(nowMs - days * dayMs).toISOString();
    const plus30Iso = (iso: string) => new Date(Date.parse(iso) + 30 * dayMs).toISOString();

    // Create 4 test customers + orders directly with distinct timestamps
    const expiredReceivedAt = daysAgoIso(31);
    const freshReceivedAt = daysAgoIso(25);
    const heldReceivedAt = daysAgoIso(32);
    const pendingReceivedAt = daysAgoIso(33);

    await env.DB.batch([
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
      // Order A: received 31d ago, delivered only 2d ago -> MUST be deleted (anchored strictly to received_at)
      env.DB.prepare(
        `INSERT INTO orders (id, order_number, idempotency_key, customer_id, first_name, last_name, phone, address_line1, city, province, country,
          fulfilment_status, payment_method, payment_status, subtotal_paisa, discount_paisa, delivery_paisa, total_paisa,
          policy_version_accepted, received_at, retention_eligible_at, delivered_at)
         VALUES ('ord-exp', 'ETH-EXP-001', 'idem-exp-001', 'cust-exp', 'Old', 'Buyer', '03110000001', 'Addr', 'Karachi', 'Sindh', 'Pakistan',
          'Delivered', 'COD', 'Verified', 180000, 0, 25000, 205000, '2026-01-v1', ?, ?, ?)`
      ).bind(expiredReceivedAt, plus30Iso(expiredReceivedAt), daysAgoIso(2)),
      // Order B: received 25d ago -> MUST stay
      env.DB.prepare(
        `INSERT INTO orders (id, order_number, idempotency_key, customer_id, first_name, last_name, phone, address_line1, city, province, country,
          fulfilment_status, payment_method, payment_status, subtotal_paisa, discount_paisa, delivery_paisa, total_paisa,
          policy_version_accepted, received_at, retention_eligible_at)
         VALUES ('ord-fresh', 'ETH-FRESH-001', 'idem-fresh-001', 'cust-fresh', 'New', 'Buyer', '03110000002', 'Addr', 'Karachi', 'Sindh', 'Pakistan',
          'Confirmed', 'COD', 'Unpaid', 180000, 0, 25000, 205000, '2026-01-v1', ?, ?)`
      ).bind(freshReceivedAt, plus30Iso(freshReceivedAt)),
      // Order C: received 32d ago + unresolved hold -> MUST stay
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
      // Order D: received 33d ago + Pending Verification -> MUST stay
      env.DB.prepare(
        `INSERT INTO orders (id, order_number, idempotency_key, customer_id, first_name, last_name, phone, address_line1, city, province, country,
          fulfilment_status, payment_method, payment_status, subtotal_paisa, discount_paisa, delivery_paisa, total_paisa,
          policy_version_accepted, received_at, retention_eligible_at)
         VALUES ('ord-pend', 'ETH-PEND-001', 'idem-pend-001', NULL, 'Pending', 'Buyer', '03110000004', 'Addr', 'Lahore', 'Punjab', 'Pakistan',
          'Confirmed', 'JazzCash', 'Pending Verification', 180000, 0, 35000, 215000, '2026-01-v1', ?, ?)`
      ).bind(pendingReceivedAt, plus30Iso(pendingReceivedAt)),
    ]);

    // Take encrypted backup BEFORE purging ord-exp
    const prePurgeBackup = await createEncryptedBackup(env, {
      backupType: 'manual',
      createdBy: 'test-suite',
    });

    // Dry run must NOT delete anything
    const dryRes = await runRetentionEngine(env, { dryRun: true });
    expect(dryRes.eligibleCount).toBe(1);
    expect(dryRes.skippedHoldsCount).toBe(2);
    expect(
      await env.DB.prepare(`SELECT id FROM orders WHERE id = 'ord-exp'`).first()
    ).toBeTruthy();

    // Execute live retention run
    const liveRes = await runRetentionEngine(env, { dryRun: false, mode: 'scheduled' });
    expect(liveRes.status).toBe('completed');
    expect(liveRes.deletedOrdersCount).toBe(1);
    expect(liveRes.deletedCustomersCount).toBe(1);
    expect(liveRes.skippedHoldsCount).toBe(2);

    // ord-exp & cust-exp deleted; ord-fresh, ord-held, ord-pend still intact
    expect(await env.DB.prepare(`SELECT id FROM orders WHERE id = 'ord-exp'`).first()).toBeNull();
    expect(await env.DB.prepare(`SELECT id FROM customers WHERE id = 'cust-exp'`).first()).toBeNull();
    expect(await env.DB.prepare(`SELECT id FROM orders WHERE id = 'ord-fresh'`).first()).toBeTruthy();
    expect(await env.DB.prepare(`SELECT id FROM orders WHERE id = 'ord-held'`).first()).toBeTruthy();
    expect(await env.DB.prepare(`SELECT id FROM orders WHERE id = 'ord-pend'`).first()).toBeTruthy();

    // Owner business data MUST NEVER be deleted
    const prodCnt = (await env.DB.prepare(`SELECT COUNT(*) AS c FROM products`).first<{ c: number }>())!.c;
    expect(prodCnt).toBe(8);

    // Restore from pre-purge backup -> purge_manifest replay MUST ensure ord-exp stays deleted!
    const restoreOutcome = await restoreFromBackup(env, prePurgeBackup.id, 'usr-test', 'test@ethereal.local');
    expect(restoreOutcome.replayedTombstones).toBeGreaterThanOrEqual(1);
    expect(await env.DB.prepare(`SELECT id FROM orders WHERE id = 'ord-exp'`).first()).toBeNull();
    expect(await env.DB.prepare(`SELECT id FROM customers WHERE id = 'cust-exp'`).first()).toBeNull();
  });

  it('enforces RBAC default-deny, staff flag gating, Draft/Publish isolation, and TOTP 2FA verification', async () => {
    // Unauthenticated admin request -> 401
    const unauth = await req('/api/admin/dashboard');
    expect(unauth.status).toBe(401);

    // Staff invitation blocked server-side when staffManagementEnabled = false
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

    // Draft edits remain isolated from public storefront until Publish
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

    // Public ?preview=draft without token still gets Published subtitle
    const pubCheck = await req('/api/storefront/bootstrap?preview=draft');
    const pubJson = (await pubCheck.json()) as { bundle: { content: Record<string, string> } };
    expect(pubJson.bundle.content['home.heroSubtitle']).toBe('Designed to stand apart.');

    // With signed previewToken, Storefront sees Draft subtitle
    const previewCheck = await req(
      `/api/storefront/bootstrap?preview=draft&previewToken=${encodeURIComponent(bundleData.previewToken)}`
    );
    const previewJson = (await previewCheck.json()) as { bundle: { content: Record<string, string> } };
    expect(previewJson.bundle.content['home.heroSubtitle']).toBe('DRAFT SUBTITLE ONLY');

    // RFC 6238 TOTP check
    const secret = generateBase32Secret();
    const code = await computeTotpCode(secret);
    expect(await verifyTotp(secret, code)).toBe(true);
    expect(await verifyTotp(secret, '000000')).toBe(false);
  });
});
