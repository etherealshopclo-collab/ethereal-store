import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApiApp } from '../worker.js';
import { createLocalD1Database } from '../local-d1.js';
import { ensureSeeded } from '../seed.js';
import { pbkdf2Hash, randomHex } from '../services/utils.js';
import {
  sanitizeHeaderValue,
  sendNewOrderNtfy,
  validateNtfyClickUrl,
  validateNtfyServerUrl,
  validateNtfyTopic,
} from '../services/ntfy.js';
import type { Env } from '../types.js';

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

let env: Env;
let app: ReturnType<typeof createApiApp>;
let ownerToken = '';
let adminToken = '';
let orderManagerToken = '';
let productId = '';
let variantId = '';

async function req(
  pathStr: string,
  options: RequestInit & { token?: string } = {},
  customEnv?: Env
): Promise<{ res: Response; waitUntilPromises: Promise<unknown>[] }> {
  const headers = new Headers(options.headers || {});
  if (options.token) {
    headers.set('Authorization', `Bearer ${options.token}`);
  }
  const waitUntilPromises: Promise<unknown>[] = [];
  const request = new Request(`http://localhost:3000${pathStr}`, {
    ...options,
    headers,
  });
  const res = await app.fetch(request, customEnv ?? env, {
    waitUntil: (p: Promise<unknown>) => {
      waitUntilPromises.push(p);
    },
    passThroughOnException: () => {},
  } as unknown as ExecutionContext);
  return { res, waitUntilPromises };
}

beforeAll(async () => {
  const db = createLocalD1Database(':memory:');
  await applyAllMigrations(db);

  env = {
    DB: db,
    APP_ENV: 'development',
    STORE_CURRENCY: 'PKR',
    STORE_TIMEZONE: 'Asia/Karachi',
    RETENTION_DAYS: '30',
    ALLOWED_ORIGINS: 'http://localhost:3000',
    SESSION_SECRET: 'ntfy-test-session-secret-0123456789',
    OWNER_BOOTSTRAP_SECRET: 'ntfy-bootstrap-secret',
  };

  app = createApiApp();
  await ensureSeeded(env);

  // Bootstrap Owner
  const { res: bootRes } = await req('/api/admin/auth/bootstrap', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'owner@ethereal.test',
      displayName: 'Owner',
      password: 'StrongOwnerPassword123!',
      bootstrapSecret: 'ntfy-bootstrap-secret',
    }),
  });
  expect(bootRes.status).toBe(200);
  ownerToken = ((await bootRes.json()) as { token: string }).token;

  // Seed an Admin and an Order Manager user for RBAC testing
  const now = new Date().toISOString();
  const adminCreds = await pbkdf2Hash('AdminPassword123!');
  const omCreds = await pbkdf2Hash('OrderMgrPassword123!');
  await env.DB.prepare(
    `INSERT INTO admin_users (id, email, display_name, password_hash, password_salt, role, totp_enabled, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, 1, ?, ?)`
  )
    .bind(`usr-admin-${randomHex(4)}`, 'partner@ethereal.test', 'Partner Admin', adminCreds.hash, adminCreds.salt, 'Admin', now, now)
    .run();
  await env.DB.prepare(
    `INSERT INTO admin_users (id, email, display_name, password_hash, password_salt, role, totp_enabled, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, 1, ?, ?)`
  )
    .bind(`usr-om-${randomHex(4)}`, 'packer@ethereal.test', 'Packer', omCreds.hash, omCreds.salt, 'Order Manager', now, now)
    .run();

  // Enable staffManagementEnabled so Admin & Order Manager test accounts can authenticate
  await env.DB.prepare(
    `INSERT INTO feature_flags (key, enabled, updated_at, updated_by)
     VALUES ('staffManagementEnabled', 1, ?, 'test')
     ON CONFLICT(key) DO UPDATE SET enabled = 1`
  )
    .bind(now)
    .run();

  const { res: adminLogin } = await req('/api/admin/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'partner@ethereal.test', password: 'AdminPassword123!' }),
  });
  expect(adminLogin.status).toBe(200);
  adminToken = ((await adminLogin.json()) as { token: string }).token;

  const { res: omLogin } = await req('/api/admin/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'packer@ethereal.test', password: 'OrderMgrPassword123!' }),
  });
  expect(omLogin.status).toBe(200);
  orderManagerToken = ((await omLogin.json()) as { token: string }).token;

  // Grab a published product & variant with stock
  const { res: prodRes } = await req('/api/storefront/products');
  const prodJson = (await prodRes.json()) as {
    products: Array<{ id: string; variants: Array<{ id: string; stock: number }> }>;
  };
  productId = prodJson.products[0].id;
  variantId = prodJson.products[0].variants.find((v) => v.stock >= 5)!.id;

  // Configure & enable ntfy via Admin settings endpoint
  const { res: saveRes } = await req('/api/admin/settings/ntfy', {
    method: 'PUT',
    token: ownerToken,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      enabled: true,
      serverUrl: 'https://ntfy.sh',
      topic: 'ethereal-orders-testtopic123',
      adminOrdersUrl: 'https://ethereal-admin.pages.dev',
      notifyOnNewOrder: true,
      notifyOnCustomerCancel: true,
      priority: 'high',
    }),
  });
  expect(saveRes.status).toBe(200);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ntfy push notifications', () => {
  it('validates ntfy server URLs, click URLs, and topic formats strictly', () => {
    expect(validateNtfyServerUrl('https://ntfy.sh/', true)).toBe('https://ntfy.sh');
    expect(validateNtfyServerUrl('http://ntfy.sh', true)).toBeNull();
    expect(validateNtfyServerUrl('https://169.254.169.254', true)).toBeNull();
    expect(validateNtfyServerUrl('https://10.0.0.1', true)).toBeNull();
    expect(validateNtfyServerUrl('https://192.168.1.5', true)).toBeNull();
    expect(validateNtfyServerUrl('https://user:pass@ntfy.sh', true)).toBeNull();
    expect(validateNtfyServerUrl('http://localhost:8080', false)).toBe('http://localhost:8080');

    expect(validateNtfyClickUrl('https://ethereal-admin.pages.dev')).toBe('https://ethereal-admin.pages.dev/');
    expect(validateNtfyClickUrl('javascript:alert(1)')).toBeNull();
    expect(validateNtfyClickUrl('http://ethereal-admin.pages.dev')).toBeNull();

    expect(validateNtfyTopic('/ethereal-orders-abc_123/')).toBe('ethereal-orders-abc_123');
    expect(validateNtfyTopic('bad topic!@#')).toBeNull();
    expect(validateNtfyTopic('ab')).toBeNull();
  });

  it('dispatches a PII-minimal ntfy notification on new order checkout and skips duplicate on idempotent replay', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('ok', { status: 200 }));

    const checkoutBody = {
      idempotencyKey: 'ntfy-idem-key-0001',
      firstName: 'Zain',
      lastName: 'SecretLastName',
      phone: '03001234567',
      email: 'zain-private@example.com',
      addressLine1: 'House 42 Private Street Phase 6',
      addressLine2: 'Apt 9B Confidential',
      city: 'Karachi',
      province: 'Sindh',
      paymentMethod: 'COD',
      acceptedNoReturnsPolicy: true,
      items: [{ productId, variantId, quantity: 1 }],
    };

    const { res: firstRes, waitUntilPromises: firstTasks } = await req('/api/storefront/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(checkoutBody),
    });
    expect(firstRes.status).toBe(201);
    const firstJson = (await firstRes.json()) as { order: { orderNumber: string } };
    await Promise.all(firstTasks);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchMock.mock.calls[0];
    expect(calledUrl).toBe('https://ntfy.sh/ethereal-orders-testtopic123');
    expect(calledInit?.method).toBe('POST');

    const sentHeaders = calledInit?.headers as Record<string, string>;
    expect(sentHeaders.Title).toContain('New ETHEREAL Order');
    expect(sentHeaders.Title).toContain(firstJson.order.orderNumber);
    expect(sentHeaders.Title).toContain('Rs.');
    expect(sentHeaders.Priority).toBe('high');
    expect(sentHeaders.Tags).toBe('shopping_bags,package');
    expect(sentHeaders.Click).toBe('https://ethereal-admin.pages.dev/');
    expect(sentHeaders.Actions).toContain('Open Admin Panel');
    expect(sentHeaders.Authorization).toBeUndefined();

    const bodyText = String(calledInit?.body || '');
    expect(bodyText).toContain('Zain');
    expect(bodyText).toContain('Karachi');
    expect(bodyText).toContain('COD');
    // Strict PII minimization: no street address, last name, email, or phone
    expect(bodyText).not.toContain('House 42 Private Street');
    expect(bodyText).not.toContain('Apt 9B Confidential');
    expect(bodyText).not.toContain('SecretLastName');
    expect(bodyText).not.toContain('zain-private@example.com');
    expect(bodyText).not.toContain('03001234567');

    // Replay same idempotencyKey -> MUST NOT send duplicate notification
    const { res: replayRes, waitUntilPromises: replayTasks } = await req('/api/storefront/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(checkoutBody),
    });
    expect(replayRes.status).toBe(200);
    const replayJson = (await replayRes.json()) as { idempotentReplay?: boolean };
    expect(replayJson.idempotentReplay).toBe(true);
    await Promise.all(replayTasks);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Pre-ship customer cancellation triggers warning notification once
    const { res: cancelRes, waitUntilPromises: cancelTasks } = await req('/api/storefront/orders/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderNumber: firstJson.order.orderNumber,
        phone: '03001234567',
        reason: 'Ordered wrong size',
      }),
    });
    expect(cancelRes.status).toBe(200);
    await Promise.all(cancelTasks);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const cancelHeaders = fetchMock.mock.calls[1][1]?.headers as Record<string, string>;
    expect(cancelHeaders.Title).toContain('Order Cancelled by Customer');
    expect(cancelHeaders.Priority).toBe('default');
    expect(cancelHeaders.Tags).toBe('warning');
    expect(String(fetchMock.mock.calls[1][1]?.body || '')).not.toContain('House 42 Private Street');
  });

  it('succeeds checkout with HTTP 201 and persists the order even if ntfy rejects or times out', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('ntfy.sh network down'));

    const { res, waitUntilPromises } = await req('/api/storefront/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        idempotencyKey: 'ntfy-fail-safe-0002',
        firstName: 'Ali',
        lastName: 'Raza',
        phone: '03119876543',
        addressLine1: 'Block 10 Gulshan',
        city: 'Karachi',
        province: 'Sindh',
        paymentMethod: 'COD',
        acceptedNoReturnsPolicy: true,
        items: [{ productId, variantId, quantity: 1 }],
      }),
    });
    expect(res.status).toBe(201);
    const json = (await res.json()) as { order: { id: string; orderNumber: string } };
    expect(json.order.orderNumber).toMatch(/^ETH-/);
    await Promise.all(waitUntilPromises);

    const persisted = await env.DB.prepare(`SELECT id FROM orders WHERE id = ?`)
      .bind(json.order.id)
      .first<{ id: string }>();
    expect(persisted?.id).toBe(json.order.id);
    expect(warnSpy).toHaveBeenCalled();
  });

  it('never leaks ntfy settings or topic names in public storefront endpoints', async () => {
    const { res } = await req('/api/storefront/bootstrap');
    expect(res.status).toBe(200);
    const text = await res.text();
    const json = JSON.parse(text) as { bundle: Record<string, unknown> };
    expect(json.bundle.ntfy).toBeUndefined();
    expect(text).not.toContain('ethereal-orders-testtopic123');
    expect(text).not.toContain('ntfy.sh');
  });

  it('enforces RBAC on POST /api/admin/notifications/ntfy/test and supports Worker secret overrides', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('ok', { status: 200 }));

    // Unauthenticated -> 401
    const { res: unauthRes } = await req('/api/admin/notifications/ntfy/test', {
      method: 'POST',
    });
    expect(unauthRes.status).toBe(401);

    // Order Manager -> 403
    const { res: omRes } = await req('/api/admin/notifications/ntfy/test', {
      method: 'POST',
      token: orderManagerToken,
    });
    expect(omRes.status).toBe(403);

    // Owner -> 200
    const { res: ownerRes } = await req('/api/admin/notifications/ntfy/test', {
      method: 'POST',
      token: ownerToken,
    });
    expect(ownerRes.status).toBe(200);
    expect((await ownerRes.json()) as { ok: boolean }).toEqual({ ok: true, status: 200 });

    // Partner Admin with Worker secret overrides -> 200 and Authorization Bearer sent
    const envWithSecrets: Env = {
      ...env,
      NTFY_TOPIC: 'secret-worker-topic-999',
      NTFY_TOKEN: 'tk_super_secret_token',
    };
    const { res: adminRes } = await req(
      '/api/admin/notifications/ntfy/test',
      { method: 'POST', token: adminToken },
      envWithSecrets
    );
    expect(adminRes.status).toBe(200);

    const lastCall = fetchMock.mock.calls[fetchMock.mock.calls.length - 1];
    expect(lastCall[0]).toBe('https://ntfy.sh/secret-worker-topic-999');
    const lastHeaders = lastCall[1]?.headers as Record<string, string>;
    expect(lastHeaders.Title).toBe('ETHEREAL - Test Notification');
    expect(lastHeaders.Authorization).toBe('Bearer tk_super_secret_token');

    // Admin settings metadata reports secret override without leaking secret token/topic
    const { res: settingsRes } = await req('/api/admin/settings', { token: ownerToken }, envWithSecrets);
    const settingsText = await settingsRes.text();
    const settingsJson = JSON.parse(settingsText) as {
      ntfyMeta: { managedByEnvTopic: boolean; hasEnvToken: boolean };
    };
    expect(settingsJson.ntfyMeta.managedByEnvTopic).toBe(true);
    expect(settingsJson.ntfyMeta.hasEnvToken).toBe(true);
    expect(settingsText).not.toContain('secret-worker-topic-999');
    expect(settingsText).not.toContain('tk_super_secret_token');
  });

  it('normalizes dashes/quotes/NBSP and strips non-ASCII in sanitizeHeaderValue', () => {
    const raw = 'Order\u00A0#101 \u2014 \u201CBlade\u201D \u2018Tee\u2019 \u2013 \u2212Rs.\u202F2,500 \uD83D\uDD25\r\nNext';
    const cleaned = sanitizeHeaderValue(raw);
    expect(cleaned).toBe('Order #101 - "Blade" \'Tee\' - -Rs. 2,500 Next');
    expect(/^[\x20-\x7E]*$/.test(cleaned)).toBe(true);
  });

  it('sends strictly ASCII Title on sendNewOrderNtfy, retries transient 429/502, and writes audit_logs', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('rate limited', { status: 429 }))
      .mockResolvedValueOnce(new Response('bad gateway', { status: 502 }))
      .mockResolvedValueOnce(new Response('ok', { status: 200 }));

    const sampleOrder = {
      id: 'ord-ntfy-retry-1',
      orderNumber: 'ETH-9099',
      customerId: 'cust-1',
      receivedAt: new Date().toISOString(),
      firstName: 'Zain',
      lastName: 'Khan',
      phone: '03001234567',
      email: null,
      addressLine1: '12 Street',
      addressLine2: null,
      city: 'Karachi',
      province: 'Sindh',
      country: 'Pakistan',
      postalCode: '75500',
      orderNotes: null,
      paymentMethod: 'COD' as const,
      paymentStatus: 'Unpaid' as const,
      paymentProofMediaId: null,
      paymentProofUrl: null,
      transactionReference: null,
      fulfilmentStatus: 'Confirmed' as const,
      cancellationReason: null,
      courierName: null,
      trackingNumber: null,
      duplicateWarning: null,
      subtotalPaisa: 250000,
      discountPaisa: 0,
      deliveryPaisa: 25000,
      totalPaisa: 275000,
      couponCode: null,
      policyVersionAccepted: '2026-v1',
      retentionEligibleAt: new Date().toISOString(),
      deliveredAt: null,
      items: [
        {
          id: 'oi-1',
          orderId: 'ord-ntfy-retry-1',
          productId: 'prod-1',
          variantId: 'var-1',
          productName: 'The Blade Tee',
          variantSize: 'L',
          variantColor: null,
          sku: 'BLADE-L',
          imageUrl: '',
          unitPricePaisa: 250000,
          quantity: 1,
          lineTotalPaisa: 250000,
        },
      ],
      holds: [],
    };

    const result = await sendNewOrderNtfy(env, sampleOrder);
    expect(result).toEqual({ ok: true, status: 200 });
    expect(fetchMock).toHaveBeenCalledTimes(3);

    const sentHeaders = fetchMock.mock.calls[0][1]?.headers as Record<string, string>;
    expect(/^[\x20-\x7E]+$/.test(sentHeaders.Title)).toBe(true);
    expect(sentHeaders.Title).toContain('New ETHEREAL Order #ETH-9099 - Rs. 2,750');

    const sentLog = await env.DB.prepare(
      `SELECT action, actor_email, target_id FROM audit_logs WHERE target_id = ? AND action = 'ntfy_order_alert_sent' ORDER BY created_at DESC LIMIT 1`
    )
      .bind(sampleOrder.id)
      .first<{ action: string; actor_email: string; target_id: string }>();
    expect(sentLog).toEqual({
      action: 'ntfy_order_alert_sent',
      actor_email: 'system:ntfy',
      target_id: sampleOrder.id,
    });

    // Non-retryable 403 fails immediately without retrying and logs ntfy_delivery_failed
    fetchMock.mockClear();
    fetchMock.mockResolvedValueOnce(new Response('forbidden', { status: 403 }));
    const failOrder = { ...sampleOrder, id: 'ord-ntfy-fail-1', orderNumber: 'ETH-9100' };
    const failRes = await sendNewOrderNtfy(env, failOrder);
    expect(failRes.ok).toBe(false);
    expect(failRes.status).toBe(403);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const failLog = await env.DB.prepare(
      `SELECT action, actor_email, target_id FROM audit_logs WHERE target_id = ? AND action = 'ntfy_delivery_failed' ORDER BY created_at DESC LIMIT 1`
    )
      .bind(failOrder.id)
      .first<{ action: string; actor_email: string; target_id: string }>();
    expect(failLog).toEqual({
      action: 'ntfy_delivery_failed',
      actor_email: 'system:ntfy',
      target_id: failOrder.id,
    });
  });
});
