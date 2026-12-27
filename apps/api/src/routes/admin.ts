import { Hono, type Context } from 'hono';
import {
  getKarachiDateKey,
  normalizeOrderLimits,
  normalizePakistaniPhone,
  nowUtcIso,
  type AdminRole,
  type NtfySettings,
  type OrderFulfilmentStatus,
  type OrderLimitsSettings,
  type PaymentStatus,
  type SiteBundle,
} from '@ethereal/shared';
import type { Env } from '../types.js';
import { listProducts, readStoredOrderLimits, saveStoredOrderLimits } from '../services/catalog.js';
import {
  bootstrapOwnerHandler,
  buildCookieString,
  buildSessionCookie,
  changePasswordHandler,
  createAdminSession,
  disable2faHandler,
  enable2faHandler,
  getAuthStatusHandler,
  loginAdminHandler,
  logoutAdminHandler,
  parseCookies,
  reauthAdminHandler,
  requireAdmin,
  SESSION_TTL_HOURS,
  setup2faHandler,
} from '../services/auth.js';
import { loadOrderRecordById } from '../services/checkout.js';
import { runRetentionEngine } from '../services/retention.js';
import {
  buildSanitizedOwnerExport,
  createEncryptedBackup,
  deleteBackupRun,
  deleteMediaAsset,
  findMediaUsages,
  getStorageReport,
  restoreFromBackup,
  updateMediaMetadata,
  uploadOrReplaceMedia,
} from '../services/storage-backup.js';
import { deletePrivateObjectAllVersions, getPrivateObject } from '../services/b2-s3.js';
import {
  getNtfyAdminMeta,
  normalizeNtfySettings,
  readStoredNtfySettings,
  saveStoredNtfySettings,
  sendNtfyMessage,
  validateNtfyClickUrl,
  validateNtfyServerUrl,
  validateNtfyTopic,
} from '../services/ntfy.js';
import { constantTimeEqual, createDraftPreviewToken, pbkdf2Hash, randomHex, recordAuditLog, slugify } from '../services/utils.js';

export function createAdminRoutes() {
  const admin = new Hono<{ Bindings: Env }>();
  const OAUTH_STATE_COOKIE = 'eth_oauth_state';
  const resolveAdminRedirectBase = (c: { env: Env }) =>
    (c.env.ADMIN_APP_URL || '').trim().replace(/\/$/, '') || '/admin/';

  admin.use('*', async (c, next) => {
    await next();
    const method = c.req.method.toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return;
    if (!c.res || c.res.status >= 400) return;
    const reqPath = c.req.path;
    if (
      reqPath.includes('/auth/') ||
      reqPath.includes('/notifications/') ||
      reqPath.includes('/retention/dry-run')
    ) {
      return;
    }
    try {
      const edgeCache =
        typeof caches !== 'undefined'
          ? (caches as unknown as { default?: Cache }).default
          : undefined;
      if (!edgeCache) return;
      const url = new URL(c.req.url);
      const cacheKey = new Request(`${url.origin}/api/storefront/bootstrap?v=edge1`, {
        method: 'GET',
      });
      const purgePromise = edgeCache.delete(cacheKey).catch(() => {});
      try {
        c.executionCtx.waitUntil(purgePromise);
      } catch {
        // Node dev server / Vitest has no ExecutionContext
      }
    } catch {
      // Best-effort non-blocking invalidation
    }
  });

  // --- Auth & Owner Bootstrap Routes ---
  admin.get('/auth/status', getAuthStatusHandler);
  admin.post('/auth/bootstrap', bootstrapOwnerHandler);
  admin.post('/auth/login', loginAdminHandler);
  admin.post('/auth/logout', logoutAdminHandler);
  admin.post('/auth/reauth', reauthAdminHandler);
  admin.post('/auth/2fa/setup', setup2faHandler);
  admin.post('/auth/2fa/enable', enable2faHandler);
  admin.post('/auth/2fa/disable', disable2faHandler);
  admin.post('/auth/password', changePasswordHandler);

  // Google OAuth 2.0 start + verified-account callback (strictly active when enabled & configured)
  admin.get('/auth/google/start', async (c) => {
    const flag = await c.env.DB.prepare(
      `SELECT enabled FROM feature_flags WHERE key = 'googleLoginEnabled'`
    ).first<{ enabled: number }>();
    if (
      !flag ||
      Number(flag.enabled) !== 1 ||
      !c.env.GOOGLE_CLIENT_ID ||
      !c.env.GOOGLE_CLIENT_SECRET ||
      !c.env.GOOGLE_REDIRECT_URI
    ) {
      return c.json({ error: 'Google sign-in is disabled or not configured in environment variables.' }, 403);
    }
    const state = randomHex(24);
    const params = new URLSearchParams({
      client_id: c.env.GOOGLE_CLIENT_ID,
      redirect_uri: c.env.GOOGLE_REDIRECT_URI,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      prompt: 'select_account',
    });
    c.header('Set-Cookie', buildCookieString(OAUTH_STATE_COOKIE, state, c.req.url, 600, 'Lax'));
    return c.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
  });

  admin.get('/auth/google/callback', async (c) => {
    const adminBase = resolveAdminRedirectBase(c);
    const failRedirect = (reason: string) => {
      const sep = adminBase.includes('?') ? '&' : '?';
      c.header('Set-Cookie', buildCookieString(OAUTH_STATE_COOKIE, '', c.req.url, 0, 'Lax'));
      return c.redirect(`${adminBase}${sep}auth_error=${encodeURIComponent(reason)}`);
    };

    const flag = await c.env.DB.prepare(
      `SELECT enabled FROM feature_flags WHERE key = 'googleLoginEnabled'`
    ).first<{ enabled: number }>();
    if (
      !flag ||
      Number(flag.enabled) !== 1 ||
      !c.env.GOOGLE_CLIENT_ID ||
      !c.env.GOOGLE_CLIENT_SECRET ||
      !c.env.GOOGLE_REDIRECT_URI
    ) {
      return failRedirect('Google sign-in is disabled or not configured.');
    }

    const oauthErr = c.req.query('error');
    if (oauthErr) {
      return failRedirect('Google sign-in was cancelled.');
    }

    const code = c.req.query('code') || '';
    const state = c.req.query('state') || '';
    const cookies = parseCookies(c.req.header('Cookie'));
    const expectedState = cookies[OAUTH_STATE_COOKIE] || '';
    if (!code || !state || !expectedState || !constantTimeEqual(state, expectedState)) {
      return c.json({ error: 'Invalid or expired OAuth state parameter.' }, 400);
    }

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: c.env.GOOGLE_CLIENT_ID,
        client_secret: c.env.GOOGLE_CLIENT_SECRET,
        redirect_uri: c.env.GOOGLE_REDIRECT_URI,
        grant_type: 'authorization_code',
      }).toString(),
    });
    if (!tokenRes.ok) {
      return failRedirect('Could not verify authorization code with Google.');
    }
    const tokenJson = (await tokenRes.json().catch(() => ({}))) as { access_token?: string };
    if (!tokenJson.access_token) {
      return failRedirect('Google did not return an access token.');
    }

    const profileRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
    });
    if (!profileRes.ok) {
      return failRedirect('Unable to verify Google account profile.');
    }
    const profile = (await profileRes.json().catch(() => ({}))) as {
      sub?: string;
      email?: string;
      email_verified?: boolean;
    };
    const email = (profile.email || '').trim().toLowerCase();
    if (!profile.sub || !email || profile.email_verified !== true) {
      return failRedirect('Google account email is not verified.');
    }

    // Never auto-create admin accounts from Google OAuth; user must already exist & be active
    const userRow = await c.env.DB.prepare(`SELECT * FROM admin_users WHERE LOWER(email) = ?`)
      .bind(email)
      .first<Record<string, unknown>>();
    if (!userRow || Number(userRow.is_active) !== 1) {
      return failRedirect('This Google account is not authorized for ETHEREAL Admin.');
    }

    const role = String(userRow.role) as AdminRole;
    if (role !== 'Owner') {
      const staffFlag = await c.env.DB.prepare(
        `SELECT enabled FROM feature_flags WHERE key = 'staffManagementEnabled'`
      ).first<{ enabled: number }>();
      if (!staffFlag || Number(staffFlag.enabled) !== 1) {
        return failRedirect('Staff access is currently disabled by Owner.');
      }
    }

    const existingSub = userRow.google_sub ? String(userRow.google_sub) : null;
    if (existingSub && existingSub !== profile.sub) {
      return failRedirect('Google account identity mismatch. Contact Store Owner.');
    }
    if (!existingSub) {
      await c.env.DB.prepare(`UPDATE admin_users SET google_sub = ?, updated_at = ? WHERE id = ?`)
        .bind(profile.sub, nowUtcIso(), userRow.id)
        .run();
    }

    const { token } = await createAdminSession(
      c.env,
      String(userRow.id),
      c.req.header('User-Agent') || null,
      true
    );
    await recordAuditLog(c.env, String(userRow.id), email, 'admin_google_login', 'admin_user', String(userRow.id), {
      role,
    });

    c.header('Set-Cookie', buildCookieString(OAUTH_STATE_COOKIE, '', c.req.url, 0, 'Lax'));
    c.header('Set-Cookie', buildSessionCookie(token, c.req.url, SESSION_TTL_HOURS * 3600), { append: true });
    return c.redirect(adminBase);
  });

  // --- Protected Backblaze B2 Payment Proof Streaming ---
  admin.get('/media/proof/:id', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin', 'Order Manager'] });
    if (auth instanceof Response) return auth;
    const id = c.req.param('id');
    const row = await c.env.DB.prepare(
      `SELECT COALESCE(storage_key, r2_key) AS storage_key, mime_type FROM media_assets WHERE id = ?`
    )
      .bind(id)
      .first<{ storage_key: string; mime_type: string }>();
    if (!row || !row.storage_key.startsWith('proofs/')) {
      return c.json({ error: 'Payment proof not found' }, 404);
    }
    const obj = await getPrivateObject(c.env, row.storage_key);
    if (!obj) return c.json({ error: 'Proof file missing from private storage' }, 404);
    const headers = new Headers();
    headers.set('content-type', row.mime_type || obj.contentType || 'image/png');
    headers.set('cache-control', 'private, no-store');
    return new Response(obj.body as unknown as BodyInit, { headers });
  });

  // --- Dashboard KPIs & Overview ---
  admin.get('/dashboard', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin', 'Order Manager', 'Product Manager'] });
    if (auth instanceof Response) return auth;

    const dateFrom = c.req.query('from') || '';
    const dateTo = c.req.query('to') || '';

    const whereClauses: string[] = [];
    const params: unknown[] = [];
    if (dateFrom) {
      whereClauses.push('date_karachi >= ?');
      params.push(dateFrom);
    }
    if (dateTo) {
      whereClauses.push('date_karachi <= ?');
      params.push(dateTo);
    }
    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

    const aggRow = await c.env.DB.prepare(
      `SELECT COALESCE(SUM(orders_count), 0) AS orders_count,
              COALESCE(SUM(units_sold), 0) AS units_sold,
              COALESCE(SUM(gross_revenue_paisa), 0) AS gross_revenue_paisa,
              COALESCE(SUM(verified_receipts_paisa), 0) AS verified_receipts_paisa,
              COALESCE(SUM(estimated_cost_paisa), 0) AS estimated_cost_paisa,
              COALESCE(SUM(cancelled_count), 0) AS cancelled_count
       FROM daily_aggregates ${whereSql}`
    )
      .bind(...params)
      .first<Record<string, unknown>>();

    const { results: dailySeries } = await c.env.DB.prepare(
      `SELECT * FROM daily_aggregates ${whereSql} ORDER BY date_karachi DESC LIMIT 30`
    )
      .bind(...params)
      .all<Record<string, unknown>>();

    let bestsellers: Record<string, unknown>[];
    if (dateFrom || dateTo) {
      const oWhere: string[] = [`o.fulfilment_status != 'Cancelled'`];
      const oParams: unknown[] = [];
      if (dateFrom) {
        const fromMs = Date.parse(`${dateFrom}T00:00:00+05:00`);
        if (Number.isFinite(fromMs)) {
          oWhere.push('o.received_at >= ?');
          oParams.push(new Date(fromMs).toISOString());
        }
      }
      if (dateTo) {
        const toMs = Date.parse(`${dateTo}T23:59:59.999+05:00`);
        if (Number.isFinite(toMs)) {
          oWhere.push('o.received_at <= ?');
          oParams.push(new Date(toMs).toISOString());
        }
      }
      const res = await c.env.DB.prepare(
        `SELECT COALESCE(oi.product_id, oi.product_name) AS product_id,
                oi.product_name,
                COALESCE(SUM(oi.quantity), 0) AS units_sold,
                COALESCE(SUM(oi.line_total_paisa), 0) AS gross_revenue_paisa
         FROM order_items oi
         JOIN orders o ON o.id = oi.order_id
         WHERE ${oWhere.join(' AND ')}
         GROUP BY COALESCE(oi.product_id, oi.product_name), oi.product_name
         ORDER BY units_sold DESC
         LIMIT 8`
      )
        .bind(...oParams)
        .all<Record<string, unknown>>();
      bestsellers = res.results;
    } else {
      const res = await c.env.DB.prepare(
        `SELECT * FROM product_aggregates ORDER BY units_sold DESC LIMIT 8`
      ).all<Record<string, unknown>>();
      bestsellers = res.results;
    }

    const { results: lowStock } = await c.env.DB.prepare(
      `SELECT pv.id, pv.sku, pv.size, pv.stock, pv.low_stock_threshold, p.name AS product_name
       FROM product_variants pv
       JOIN products p ON p.id = pv.product_id
       WHERE pv.is_active = 1 AND pv.stock <= pv.low_stock_threshold
       ORDER BY pv.stock ASC LIMIT 20`
    ).all<Record<string, unknown>>();

    const retainedOrdersCount = await c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM orders`
    ).first<{ cnt: number }>();
    const pendingVerifyCount = await c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM orders WHERE payment_status = 'Pending Verification'`
    ).first<{ cnt: number }>();
    const retainedCustomersCount = await c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM customers`
    ).first<{ cnt: number }>();

    const { results: failedRetention } = await c.env.DB.prepare(
      `SELECT * FROM retention_runs WHERE status = 'failed' ORDER BY started_at DESC LIMIT 3`
    ).all<Record<string, unknown>>();

    const storage = await getStorageReport(c.env);

    const grossRevenue = Number(aggRow?.gross_revenue_paisa ?? 0);
    const verifiedReceipts = Number(aggRow?.verified_receipts_paisa ?? 0);
    const estimatedCost = Number(aggRow?.estimated_cost_paisa ?? 0);

    return c.json({
      kpis: {
        ordersCount: Number(aggRow?.orders_count ?? 0),
        unitsSold: Number(aggRow?.units_sold ?? 0),
        ordersRevenuePaisa: grossRevenue,
        verifiedReceiptsPaisa: verifiedReceipts,
        estimatedCostPaisa: estimatedCost,
        estimatedProfitPaisa: Math.max(0, grossRevenue - estimatedCost),
        cancelledCount: Number(aggRow?.cancelled_count ?? 0),
        retainedOrdersCount: Number(retainedOrdersCount?.cnt ?? 0),
        retainedCustomersCount: Number(retainedCustomersCount?.cnt ?? 0),
        pendingPaymentVerifications: Number(pendingVerifyCount?.cnt ?? 0),
      },
      profitAssumptionNote:
        'Estimated profit = Orders Revenue minus sum of configured internal product unit costs (items without internal cost set contribute 0 cost). Verified payment receipts are tracked separately.',
      retentionNotice:
        'Individual order details are automatically deleted 30 days after receipt unless a documented hold applies. Only eligible non-identifying aggregate statistics remain.',
      dailySeries,
      bestsellers,
      lowStockAlerts: lowStock,
      failedRetentionAlerts: failedRetention,
      storage,
    });
  });

  admin.post('/dashboard/recalculate', async (c) => {
    const auth = await requireAdmin(c, { ownerOnly: true });
    if (auth instanceof Response) return auth;

    const { results: orderRows } = await c.env.DB.prepare(
      `SELECT id, received_at, fulfilment_status, payment_status, total_paisa FROM orders`
    ).all<{
      id: string;
      received_at: string;
      fulfilment_status: string;
      payment_status: string;
      total_paisa: number;
    }>();

    const { results: itemRows } = await c.env.DB.prepare(
      `SELECT order_id, product_id, product_name, quantity, line_total_paisa FROM order_items`
    ).all<{
      order_id: string;
      product_id: string | null;
      product_name: string;
      quantity: number;
      line_total_paisa: number;
    }>();

    const { results: productRows } = await c.env.DB.prepare(
      `SELECT id, name, cost_paisa FROM products`
    ).all<{ id: string; name: string; cost_paisa: number | null }>();

    let purgeCount = 0;
    try {
      const purgeRow = await c.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM purge_manifest`).first<{
        cnt: number;
      }>();
      purgeCount = Number(purgeRow?.cnt ?? 0);
    } catch {
      purgeCount = 0;
    }

    const productCostMap = new Map<string, number>();
    const productNameMap = new Map<string, string>();
    for (const p of productRows) {
      productCostMap.set(p.id, Math.max(0, Number(p.cost_paisa ?? 0)));
      productNameMap.set(p.id, p.name);
    }

    const itemsByOrder = new Map<string, typeof itemRows>();
    for (const item of itemRows) {
      const list = itemsByOrder.get(item.order_id) ?? [];
      list.push(item);
      itemsByOrder.set(item.order_id, list);
    }

    interface DailyBucket {
      ordersCount: number;
      unitsSold: number;
      grossRevenuePaisa: number;
      verifiedReceiptsPaisa: number;
      estimatedCostPaisa: number;
      cancelledCount: number;
    }
    interface ProductBucket {
      productName: string;
      unitsSold: number;
      grossRevenuePaisa: number;
      estimatedCostPaisa: number;
    }

    const dailyMap = new Map<string, DailyBucket>();
    const productMap = new Map<string, ProductBucket>();
    let earliestRetainedDateKey: string | null = null;

    for (const ord of orderRows) {
      const dateKey = getKarachiDateKey(ord.received_at);
      if (!earliestRetainedDateKey || dateKey < earliestRetainedDateKey) {
        earliestRetainedDateKey = dateKey;
      }
      const bucket: DailyBucket = dailyMap.get(dateKey) ?? {
        ordersCount: 0,
        unitsSold: 0,
        grossRevenuePaisa: 0,
        verifiedReceiptsPaisa: 0,
        estimatedCostPaisa: 0,
        cancelledCount: 0,
      };

      if (ord.fulfilment_status === 'Cancelled') {
        bucket.cancelledCount += 1;
        dailyMap.set(dateKey, bucket);
        continue;
      }

      const ordItems = itemsByOrder.get(ord.id) ?? [];
      let orderUnits = 0;
      let orderCostPaisa = 0;
      for (const item of ordItems) {
        orderUnits += Number(item.quantity || 0);
        const unitCost = item.product_id ? (productCostMap.get(item.product_id) ?? 0) : 0;
        const lineCost = unitCost * Number(item.quantity || 0);
        orderCostPaisa += lineCost;

        if (item.product_id) {
          const pBucket: ProductBucket = productMap.get(item.product_id) ?? {
            productName: productNameMap.get(item.product_id) || item.product_name,
            unitsSold: 0,
            grossRevenuePaisa: 0,
            estimatedCostPaisa: 0,
          };
          pBucket.unitsSold += Number(item.quantity || 0);
          pBucket.grossRevenuePaisa += Number(item.line_total_paisa || 0);
          pBucket.estimatedCostPaisa += lineCost;
          productMap.set(item.product_id, pBucket);
        }
      }

      bucket.ordersCount += 1;
      bucket.unitsSold += orderUnits;
      bucket.grossRevenuePaisa += Number(ord.total_paisa || 0);
      if (ord.payment_status === 'Verified') {
        bucket.verifiedReceiptsPaisa += Number(ord.total_paisa || 0);
      }
      bucket.estimatedCostPaisa += orderCostPaisa;
      dailyMap.set(dateKey, bucket);
    }

    const now = nowUtcIso();
    const stmts: D1PreparedStatement[] = [];

    if (purgeCount > 0 && earliestRetainedDateKey) {
      stmts.push(
        c.env.DB.prepare(`DELETE FROM daily_aggregates WHERE date_karachi >= ?`).bind(earliestRetainedDateKey)
      );
    } else {
      stmts.push(c.env.DB.prepare(`DELETE FROM daily_aggregates`));
    }
    stmts.push(c.env.DB.prepare(`DELETE FROM product_aggregates`));

    for (const [dateKey, b] of dailyMap.entries()) {
      stmts.push(
        c.env.DB.prepare(
          `INSERT INTO daily_aggregates (date_karachi, orders_count, units_sold, gross_revenue_paisa, verified_receipts_paisa, estimated_cost_paisa, cancelled_count, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          dateKey,
          b.ordersCount,
          b.unitsSold,
          b.grossRevenuePaisa,
          b.verifiedReceiptsPaisa,
          b.estimatedCostPaisa,
          b.cancelledCount,
          now
        )
      );
    }

    for (const [productId, p] of productMap.entries()) {
      stmts.push(
        c.env.DB.prepare(
          `INSERT INTO product_aggregates (product_id, product_name, units_sold, gross_revenue_paisa, estimated_cost_paisa, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        ).bind(productId, p.productName, p.unitsSold, p.grossRevenuePaisa, p.estimatedCostPaisa, now)
      );
    }

    await c.env.DB.batch(stmts);
    const daysRebuilt = dailyMap.size;
    const productsRebuilt = productMap.size;
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'dashboard_aggregates_recalculated', 'dashboard', null, {
      daysRebuilt,
      productsRebuilt,
      purgeManifestCount: purgeCount,
    });
    return c.json({ ok: true, daysRebuilt, productsRebuilt });
  });

  // --- Products CRUD + CSV Import/Export ---
  admin.get('/products', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin', 'Product Manager'] });
    if (auth instanceof Response) return auth;
    const products = await listProducts(c.env, { includeNonPublished: true });
    return c.json({ products });
  });

  admin.post('/products', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin', 'Product Manager'] });
    if (auth instanceof Response) return auth;

    const body = (await c.req.json().catch(() => null)) as {
      name?: string;
      slug?: string;
      description?: string;
      pricePaisa?: number;
      salePricePaisa?: number | null;
      costPaisa?: number | null;
      sku?: string;
      tags?: string[];
      categoryId?: string | null;
      status?: 'draft' | 'published' | 'archived';
      isFeatured?: boolean;
      specs?: string[];
      seoTitle?: string;
      seoDescription?: string;
      variants?: Array<{ size: string; color?: string | null; sku: string; stock: number; lowStockThreshold?: number; isActive?: boolean }>;
      images?: Array<{ mediaAssetId: string; role?: string; altText?: string; focalPoint?: string }>;
    } | null;

    if (!body?.name?.trim()) return c.json({ error: 'Product name is required.' }, 400);
    const pricePaisa = Number(body.pricePaisa);
    if (!Number.isFinite(pricePaisa) || pricePaisa <= 0) {
      return c.json({ error: 'Price must be a finite number greater than 0.' }, 400);
    }
    const salePricePaisa =
      body.salePricePaisa !== null && body.salePricePaisa !== undefined
        ? Number(body.salePricePaisa)
        : null;
    if (salePricePaisa !== null) {
      if (!Number.isFinite(salePricePaisa) || salePricePaisa < 0) {
        return c.json({ error: 'Sale price must be a finite non-negative number.' }, 400);
      }
      if (salePricePaisa >= Math.round(pricePaisa)) {
        return c.json({ error: 'Sale price must be strictly lower than the regular price.' }, 400);
      }
    }
    const costPaisa =
      body.costPaisa !== null && body.costPaisa !== undefined ? Number(body.costPaisa) : null;
    if (costPaisa !== null && (!Number.isFinite(costPaisa) || costPaisa < 0)) {
      return c.json({ error: 'Cost price must be a finite non-negative number.' }, 400);
    }

    const id = `prod-${randomHex(6)}`;
    const slug = slugify(body.slug || body.name);
    const sku = (body.sku || `ETH-${randomHex(3).toUpperCase()}`).trim();
    const now = nowUtcIso();
    const status = body.status || 'draft';

    const variants =
      body.variants && body.variants.length > 0
        ? body.variants
        : ['S', 'M', 'L', 'XL'].map((size) => ({
            size,
            color: null,
            sku: `${sku}-${size}`,
            stock: 10,
            lowStockThreshold: 5,
            isActive: true,
          }));

    for (const v of variants) {
      if (!v.size?.trim() || !v.sku?.trim()) {
        return c.json({ error: 'Each variant must have a non-empty size and SKU.' }, 400);
      }
      const stock = Number(v.stock);
      if (!Number.isFinite(stock) || stock < 0) {
        return c.json({ error: `Variant "${v.size}" stock must be a finite non-negative number.` }, 400);
      }
      const threshold = v.lowStockThreshold !== undefined ? Number(v.lowStockThreshold) : 5;
      if (!Number.isFinite(threshold) || threshold < 0) {
        return c.json({ error: `Variant "${v.size}" low stock threshold must be non-negative.` }, 400);
      }
    }

    const stmts: D1PreparedStatement[] = [
      c.env.DB.prepare(
        `INSERT INTO products (
          id, name, slug, description, price_paisa, sale_price_paisa, cost_paisa, sku,
          tags_json, category_id, status, is_featured, specs_json, seo_title, seo_description, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        id,
        body.name.trim(),
        slug,
        body.description ?? '',
        Math.round(pricePaisa),
        salePricePaisa !== null ? Math.round(salePricePaisa) : null,
        costPaisa !== null ? Math.round(costPaisa) : null,
        sku,
        JSON.stringify(body.tags ?? []),
        body.categoryId || null,
        status,
        body.isFeatured ? 1 : 0,
        JSON.stringify(body.specs ?? ['240 GSM Premium Cotton', 'Oversized / Boxy Fit']),
        body.seoTitle ?? `${body.name.trim()} — ETHEREAL`,
        body.seoDescription ?? '',
        now,
        now
      ),
    ];

    for (const v of variants) {
      stmts.push(
        c.env.DB.prepare(
          `INSERT INTO product_variants (id, product_id, size, color, sku, stock, reserved_stock, sold_count, low_stock_threshold, is_active)
           VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`
        ).bind(
          `var-${randomHex(6)}`,
          id,
          v.size.trim(),
          v.color || null,
          v.sku.trim(),
          Math.round(Number(v.stock)),
          Math.round(Number(v.lowStockThreshold ?? 5)),
          v.isActive === false ? 0 : 1
        )
      );
    }

    if (body.images) {
      body.images.forEach((img, idx) => {
        stmts.push(
          c.env.DB.prepare(
            `INSERT INTO product_images (id, product_id, media_asset_id, role, sort_order, alt_text, focal_point)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            `pimg-${randomHex(6)}`,
            id,
            img.mediaAssetId,
            img.role || 'gallery',
            idx,
            img.altText || body.name || '',
            img.focalPoint || 'center center'
          )
        );
      });
    }

    try {
      await c.env.DB.batch(stmts);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Failed to create product (check duplicate SKU/slug).' }, 409);
    }

    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'product_created', 'product', id, { name: body.name });
    const products = await listProducts(c.env, { includeNonPublished: true });
    return c.json({ product: products.find((p) => p.id === id) }, 201);
  });

  admin.put('/products/:id', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin', 'Product Manager'] });
    if (auth instanceof Response) return auth;
    const id = c.req.param('id');

    const existing = await c.env.DB.prepare(`SELECT id FROM products WHERE id = ?`)
      .bind(id)
      .first<{ id: string }>();
    if (!existing) return c.json({ error: 'Product not found' }, 404);

    const body = (await c.req.json().catch(() => null)) as {
      name?: string;
      slug?: string;
      description?: string;
      pricePaisa?: number;
      salePricePaisa?: number | null;
      costPaisa?: number | null;
      sku?: string;
      tags?: string[];
      categoryId?: string | null;
      status?: 'draft' | 'published' | 'archived';
      isFeatured?: boolean;
      specs?: string[];
      seoTitle?: string;
      seoDescription?: string;
      variants?: Array<{ id?: string; size: string; color?: string | null; sku: string; stock: number; lowStockThreshold?: number; isActive?: boolean }>;
      images?: Array<{ mediaAssetId: string; role?: string; altText?: string; focalPoint?: string }>;
    } | null;

    if (!body?.name?.trim()) return c.json({ error: 'Product name is required.' }, 400);
    const pricePaisa = Number(body.pricePaisa);
    if (!Number.isFinite(pricePaisa) || pricePaisa <= 0) {
      return c.json({ error: 'Price must be a finite number greater than 0.' }, 400);
    }
    const salePricePaisa =
      body.salePricePaisa !== null && body.salePricePaisa !== undefined
        ? Number(body.salePricePaisa)
        : null;
    if (salePricePaisa !== null) {
      if (!Number.isFinite(salePricePaisa) || salePricePaisa < 0) {
        return c.json({ error: 'Sale price must be a finite non-negative number.' }, 400);
      }
      if (salePricePaisa >= Math.round(pricePaisa)) {
        return c.json({ error: 'Sale price must be strictly lower than the regular price.' }, 400);
      }
    }
    const costPaisa =
      body.costPaisa !== null && body.costPaisa !== undefined ? Number(body.costPaisa) : null;
    if (costPaisa !== null && (!Number.isFinite(costPaisa) || costPaisa < 0)) {
      return c.json({ error: 'Cost price must be a finite non-negative number.' }, 400);
    }
    if (Array.isArray(body.variants)) {
      for (const v of body.variants) {
        if (!v.size?.trim() || !v.sku?.trim()) {
          return c.json({ error: 'Each variant must have a non-empty size and SKU.' }, 400);
        }
        const stock = Number(v.stock);
        if (!Number.isFinite(stock) || stock < 0) {
          return c.json({ error: `Variant "${v.size}" stock must be a finite non-negative number.` }, 400);
        }
        const threshold = v.lowStockThreshold !== undefined ? Number(v.lowStockThreshold) : 5;
        if (!Number.isFinite(threshold) || threshold < 0) {
          return c.json({ error: `Variant "${v.size}" low stock threshold must be non-negative.` }, 400);
        }
      }
    }

    const now = nowUtcIso();

    const stmts: D1PreparedStatement[] = [
      c.env.DB.prepare(
        `UPDATE products
         SET name = ?, slug = ?, description = ?, price_paisa = ?, sale_price_paisa = ?, cost_paisa = ?,
             sku = ?, tags_json = ?, category_id = ?, status = ?, is_featured = ?, specs_json = ?,
             seo_title = ?, seo_description = ?, updated_at = ?
         WHERE id = ?`
      ).bind(
        body.name.trim(),
        slugify(body.slug || body.name),
        body.description ?? '',
        Math.round(pricePaisa),
        salePricePaisa !== null ? Math.round(salePricePaisa) : null,
        costPaisa !== null ? Math.round(costPaisa) : null,
        (body.sku || '').trim(),
        JSON.stringify(body.tags ?? []),
        body.categoryId || null,
        body.status || 'published',
        body.isFeatured ? 1 : 0,
        JSON.stringify(body.specs ?? []),
        body.seoTitle ?? '',
        body.seoDescription ?? '',
        now,
        id
      ),
    ];

    if (Array.isArray(body.variants)) {
      const keepIds = new Set(body.variants.map((v) => v.id).filter((x): x is string => Boolean(x)));
      const { results: currentVars } = await c.env.DB.prepare(
        `SELECT id FROM product_variants WHERE product_id = ?`
      )
        .bind(id)
        .all<{ id: string }>();

      for (const cur of currentVars) {
        if (!keepIds.has(cur.id)) {
          stmts.push(c.env.DB.prepare(`UPDATE product_variants SET is_active = 0 WHERE id = ?`).bind(cur.id));
        }
      }

      for (const v of body.variants) {
        if (v.id && keepIds.has(v.id)) {
          stmts.push(
            c.env.DB.prepare(
              `UPDATE product_variants SET size = ?, color = ?, sku = ?, stock = ?, low_stock_threshold = ?, is_active = ? WHERE id = ? AND product_id = ?`
            ).bind(
              v.size.trim(),
              v.color || null,
              v.sku.trim(),
              Math.round(Number(v.stock)),
              Math.round(Number(v.lowStockThreshold ?? 5)),
              v.isActive === false ? 0 : 1,
              v.id,
              id
            )
          );
        } else {
          stmts.push(
            c.env.DB.prepare(
              `INSERT INTO product_variants (id, product_id, size, color, sku, stock, reserved_stock, sold_count, low_stock_threshold, is_active)
               VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`
            ).bind(
              `var-${randomHex(6)}`,
              id,
              v.size.trim(),
              v.color || null,
              v.sku.trim(),
              Math.round(Number(v.stock)),
              Math.round(Number(v.lowStockThreshold ?? 5)),
              v.isActive === false ? 0 : 1
            )
          );
        }
      }
    }

    if (Array.isArray(body.images)) {
      stmts.push(c.env.DB.prepare(`DELETE FROM product_images WHERE product_id = ?`).bind(id));
      body.images.forEach((img, idx) => {
        stmts.push(
          c.env.DB.prepare(
            `INSERT INTO product_images (id, product_id, media_asset_id, role, sort_order, alt_text, focal_point)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            `pimg-${randomHex(6)}`,
            id,
            img.mediaAssetId,
            img.role || 'gallery',
            idx,
            img.altText || body.name || '',
            img.focalPoint || 'center center'
          )
        );
      });
    }

    try {
      await c.env.DB.batch(stmts);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Failed to update product' }, 409);
    }

    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'product_updated', 'product', id, { name: body.name });
    const products = await listProducts(c.env, { includeNonPublished: true });
    return c.json({ product: products.find((p) => p.id === id) });
  });

  admin.delete('/products/:id', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin', 'Product Manager'] });
    if (auth instanceof Response) return auth;
    const id = c.req.param('id');
    const mode = (c.req.query('mode') || 'archive').toLowerCase();
    const force = c.req.query('force') === 'true';

    const existing = await c.env.DB.prepare(`SELECT id, name, status FROM products WHERE id = ?`)
      .bind(id)
      .first<{ id: string; name: string; status: string }>();
    if (!existing) return c.json({ error: 'Product not found' }, 404);

    const orderRef = await c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM order_items WHERE product_id = ?`
    )
      .bind(id)
      .first<{ cnt: number }>();
    const orderRefCount = Number(orderRef?.cnt ?? 0);

    if (mode === 'hard') {
      if (orderRefCount > 0 && !(force && auth.user.role === 'Owner')) {
        return c.json(
          {
            error: `This product is referenced by ${orderRefCount} retained order line item(s). Archive it instead${auth.user.role === 'Owner' ? ', or confirm forced permanent deletion.' : '.'}`,
            orderRefCount,
            canForceAsOwner: auth.user.role === 'Owner',
          },
          409
        );
      }

      const stmts: D1PreparedStatement[] = [
        c.env.DB.prepare(`DELETE FROM product_images WHERE product_id = ?`).bind(id),
        c.env.DB.prepare(`DELETE FROM stock_movements WHERE product_id = ?`).bind(id),
        c.env.DB.prepare(`DELETE FROM product_reviews WHERE product_id = ?`).bind(id),
        c.env.DB.prepare(`DELETE FROM product_variants WHERE product_id = ?`).bind(id),
      ];
      if (orderRefCount === 0) {
        stmts.push(c.env.DB.prepare(`DELETE FROM product_aggregates WHERE product_id = ?`).bind(id));
      } else {
        stmts.push(c.env.DB.prepare(`UPDATE order_items SET product_id = NULL, variant_id = NULL WHERE product_id = ?`).bind(id));
      }
      stmts.push(c.env.DB.prepare(`DELETE FROM products WHERE id = ?`).bind(id));
      await c.env.DB.batch(stmts);
      await recordAuditLog(c.env, auth.user.id, auth.user.email, 'product_deleted', 'product', id, {
        name: existing.name,
        orderRefCount,
        forced: force && orderRefCount > 0,
      });
      return c.json({ deleted: true, orderRefCount });
    }

    await c.env.DB.prepare(`UPDATE products SET status = 'archived', is_featured = 0, updated_at = ? WHERE id = ?`)
      .bind(nowUtcIso(), id)
      .run();
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'product_archived', 'product', id, {
      orderRefCount,
    });
    return c.json({
      archived: true,
      orderRefCount,
      reason:
        orderRefCount > 0
          ? `Archived (${orderRefCount} historical order record(s) reference this product).`
          : 'Product archived.',
    });
  });

  admin.patch('/products/:id/restore', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin', 'Product Manager'] });
    if (auth instanceof Response) return auth;
    const id = c.req.param('id');
    const body = (await c.req.json().catch(() => ({}))) as { status?: 'draft' | 'published' };
    const nextStatus = body.status === 'published' ? 'published' : 'draft';
    const res = await c.env.DB.prepare(
      `UPDATE products SET status = ?, updated_at = ? WHERE id = ?`
    )
      .bind(nextStatus, nowUtcIso(), id)
      .run();
    if ((res.meta?.changes ?? 0) === 0) return c.json({ error: 'Product not found' }, 404);
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'product_restored', 'product', id, {
      status: nextStatus,
    });
    return c.json({ ok: true, status: nextStatus });
  });

  admin.get('/products/export', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin', 'Product Manager'] });
    if (auth instanceof Response) return auth;
    const products = await listProducts(c.env, { includeNonPublished: true });
    const header = 'sku,name,slug,price_pkr,sale_price_pkr,status,tags,sizes_stock';
    const lines = products.map((p) => {
      const sizes = p.variants.map((v) => `${v.size}:${v.stock}`).join('|');
      const escape = (s: string) => `"${s.replace(/"/g, '""')}"`;
      return [
        escape(p.sku),
        escape(p.name),
        escape(p.slug),
        Math.round(p.pricePaisa / 100),
        p.salePricePaisa !== null ? Math.round(p.salePricePaisa / 100) : '',
        p.status,
        escape(p.tags.join(',')),
        escape(sizes),
      ].join(',');
    });
    return new Response(`\uFEFF${[header, ...lines].join('\n')}`, {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="ethereal-products.csv"',
      },
    });
  });

  admin.post('/products/import-preview', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin', 'Product Manager'] });
    if (auth instanceof Response) return auth;

    const body = (await c.req.json().catch(() => ({}))) as { rows?: Array<Record<string, string>> };
    const rows = Array.isArray(body.rows) ? body.rows : [];
    const { results: existingSkus } = await c.env.DB.prepare(`SELECT sku, slug FROM products`).all<{
      sku: string;
      slug: string;
    }>();
    const skuSet = new Set(existingSkus.map((r) => r.sku.toLowerCase()));
    const slugSet = new Set(existingSkus.map((r) => r.slug.toLowerCase()));
    const seenInFile = new Set<string>();

    const preview = rows.map((row, idx) => {
      const name = (row.name || '').trim();
      const sku = (row.sku || '').trim();
      const slug = slugify(row.slug || name);
      const pricePkr = Number(row.price_pkr);
      const errors: string[] = [];
      if (!name) errors.push('Missing product name');
      if (!sku) errors.push('Missing SKU');
      if (!Number.isFinite(pricePkr) || pricePkr <= 0) errors.push('price_pkr must be greater than 0');
      if (sku && (skuSet.has(sku.toLowerCase()) || seenInFile.has(sku.toLowerCase()))) {
        errors.push(`Duplicate SKU "${sku}" (no silent overwrite allowed)`);
      }
      if (slug && slugSet.has(slug.toLowerCase())) {
        errors.push(`Duplicate slug "${slug}"`);
      }
      const saleRaw = (row.sale_price_pkr ?? '').trim();
      const salePricePkr = saleRaw ? Number(saleRaw) : null;
      if (saleRaw && (!Number.isFinite(salePricePkr) || (salePricePkr as number) < 0)) {
        errors.push('Invalid sale_price_pkr');
      } else if (
        salePricePkr !== null &&
        Number.isFinite(pricePkr) &&
        pricePkr > 0 &&
        salePricePkr >= pricePkr
      ) {
        errors.push('sale_price_pkr must be lower than price_pkr');
      }
      const tags = (row.tags || '')
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const sizesStockRaw = (row.sizes_stock || '').trim();
      if (sizesStockRaw) {
        for (const pair of sizesStockRaw.split('|')) {
          const [sz, st] = pair.split(':').map((p) => p.trim());
          const stNum = Number(st);
          if (!sz || !Number.isFinite(stNum) || !Number.isInteger(stNum) || stNum < 0) {
            errors.push(`Invalid size:stock entry "${pair}"`);
          }
        }
      }

      if (sku) seenInFile.add(sku.toLowerCase());
      return {
        rowIndex: idx + 1,
        name,
        sku,
        slug,
        pricePkr: Number.isFinite(pricePkr) ? pricePkr : 0,
        salePricePkr: salePricePkr !== null && Number.isFinite(salePricePkr) ? salePricePkr : null,
        tags,
        sizesStock: sizesStockRaw,
        status: row.status === 'published' || row.status === 'draft' ? row.status : 'draft',
        valid: errors.length === 0,
        errors,
      };
    });

    return c.json({ preview });
  });

  admin.post('/products/import-commit', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin', 'Product Manager'] });
    if (auth instanceof Response) return auth;

    const storage = await getStorageReport(c.env);
    if (storage.safeModeActive) {
      return c.json(
        { error: 'Safe Operating Mode is active due to high storage usage. Bulk CSV imports are temporarily blocked.' },
        503
      );
    }

    const body = (await c.req.json().catch(() => ({}))) as {
      rows?: Array<{
        name: string;
        sku: string;
        slug?: string;
        pricePkr: number;
        salePricePkr?: number | null;
        tags?: string[] | string;
        sizesStock?: string;
        status?: 'draft' | 'published';
      }>;
    };
    const rows = Array.isArray(body.rows) ? body.rows : [];
    const now = nowUtcIso();
    let importedCount = 0;

    for (const row of rows) {
      const pricePkr = Number(row.pricePkr);
      if (!row.name?.trim() || !row.sku?.trim() || !Number.isFinite(pricePkr) || pricePkr <= 0) {
        return c.json({ error: `Invalid row "${row.name || row.sku || 'unknown'}": name, SKU, and positive price are required.` }, 400);
      }
      if (row.salePricePkr !== null && row.salePricePkr !== undefined) {
        const sp = Number(row.salePricePkr);
        if (!Number.isFinite(sp) || sp < 0 || sp >= pricePkr) {
          return c.json({ error: `Invalid sale price on row "${row.sku}": must be non-negative and lower than regular price.` }, 400);
        }
      }
      const skuTrim = row.sku.trim();
      const dup = await c.env.DB.prepare(`SELECT id FROM products WHERE LOWER(sku) = LOWER(?)`)
        .bind(skuTrim)
        .first<{ id: string }>();
      if (dup) continue; // never silently overwrite

      const id = `prod-${randomHex(6)}`;
      const slug = slugify(row.slug || row.name);
      const salePricePaisa =
        row.salePricePkr !== null && row.salePricePkr !== undefined
          ? Math.round(Number(row.salePricePkr) * 100)
          : null;
      const tagsList = Array.isArray(row.tags)
        ? row.tags.map((t) => String(t).trim()).filter(Boolean)
        : typeof row.tags === 'string'
          ? row.tags.split(',').map((t) => t.trim()).filter(Boolean)
          : [];

      const parsedVariants: Array<{ size: string; stock: number }> = [];
      if (row.sizesStock && row.sizesStock.trim()) {
        for (const pair of row.sizesStock.split('|')) {
          const [sz, st] = pair.split(':').map((p) => p.trim());
          const stockNum = Number(st);
          if (!sz || !Number.isFinite(stockNum) || !Number.isInteger(stockNum) || stockNum < 0) {
            return c.json({ error: `Invalid size:stock entry "${pair}" on row "${skuTrim}".` }, 400);
          }
          parsedVariants.push({ size: sz, stock: stockNum });
        }
      }
      if (parsedVariants.length === 0) {
        parsedVariants.push({ size: 'M', stock: 10 });
      }

      const stmts: D1PreparedStatement[] = [
        c.env.DB.prepare(
          `INSERT INTO products (id, name, slug, description, price_paisa, sale_price_paisa, sku, tags_json, status, specs_json, created_at, updated_at)
           VALUES (?, ?, ?, '', ?, ?, ?, ?, ?, '["240 GSM Premium Cotton","Oversized / Boxy Fit"]', ?, ?)`
        ).bind(
          id,
          row.name.trim(),
          slug,
          Math.round(row.pricePkr * 100),
          salePricePaisa,
          skuTrim,
          JSON.stringify(tagsList),
          row.status || 'draft',
          now,
          now
        ),
      ];
      for (const v of parsedVariants) {
        stmts.push(
          c.env.DB.prepare(
            `INSERT INTO product_variants (id, product_id, size, sku, stock, low_stock_threshold, is_active)
             VALUES (?, ?, ?, ?, ?, 5, 1)`
          ).bind(`var-${randomHex(6)}`, id, v.size, `${skuTrim}-${v.size}`, v.stock)
        );
      }
      await c.env.DB.batch(stmts);
      importedCount += 1;
    }

    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'products_csv_imported', 'product', null, {
      importedCount,
    });
    return c.json({ importedCount });
  });

  // --- Reviews Moderation (Owner-Approved Only) ---
  admin.get('/reviews', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin', 'Product Manager'] });
    if (auth instanceof Response) return auth;
    const { results } = await c.env.DB.prepare(
      `SELECT pr.*, p.name AS product_name FROM product_reviews pr JOIN products p ON p.id = pr.product_id ORDER BY pr.created_at DESC`
    ).all<Record<string, unknown>>();
    return c.json({ reviews: results });
  });

  admin.post('/reviews', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin', 'Product Manager'] });
    if (auth instanceof Response) return auth;
    const body = (await c.req.json().catch(() => ({}))) as {
      productId?: string;
      reviewerName?: string;
      rating?: number;
      comment?: string;
      isApproved?: boolean;
    };
    if (!body.productId || !body.reviewerName?.trim() || !body.comment?.trim()) {
      return c.json({ error: 'Product, reviewer name, and comment are required.' }, 400);
    }
    const reviewerName = body.reviewerName.trim();
    const comment = body.comment.trim();
    if (reviewerName.length > 80) {
      return c.json({ error: 'Reviewer name must be 80 characters or fewer.' }, 400);
    }
    if (comment.length > 1000) {
      return c.json({ error: 'Review comment must be 1000 characters or fewer.' }, 400);
    }
    const productExists = await c.env.DB.prepare(`SELECT id FROM products WHERE id = ?`)
      .bind(body.productId)
      .first<{ id: string }>();
    if (!productExists) {
      return c.json({ error: 'Selected product was not found.' }, 404);
    }
    const rawRating = body.rating !== undefined ? Number(body.rating) : 5;
    if (!Number.isFinite(rawRating) || rawRating < 1 || rawRating > 5) {
      return c.json({ error: 'Rating must be between 1 and 5.' }, 400);
    }
    const id = `rev-${randomHex(6)}`;
    const rating = Math.round(rawRating);
    await c.env.DB.prepare(
      `INSERT INTO product_reviews (id, product_id, reviewer_name, rating, comment, verified_purchase, is_approved, created_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)`
    )
      .bind(id, body.productId, reviewerName, rating, comment, body.isApproved ? 1 : 0, nowUtcIso())
      .run();
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'review_created', 'product_review', id);
    return c.json({ id }, 201);
  });

  admin.patch('/reviews/:id', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin', 'Product Manager'] });
    if (auth instanceof Response) return auth;
    const id = c.req.param('id');
    const existing = await c.env.DB.prepare(
      `SELECT id, reviewer_name, rating, comment, is_approved FROM product_reviews WHERE id = ?`
    )
      .bind(id)
      .first<{ id: string; reviewer_name: string; rating: number; comment: string; is_approved: number }>();
    if (!existing) return c.json({ error: 'Review not found' }, 404);

    const body = (await c.req.json().catch(() => ({}))) as {
      reviewerName?: string;
      rating?: number;
      comment?: string;
      isApproved?: boolean;
    };
    const nextName =
      body.reviewerName !== undefined ? body.reviewerName.trim() || existing.reviewer_name : existing.reviewer_name;
    const nextRating =
      body.rating !== undefined ? Math.min(5, Math.max(1, Math.round(Number(body.rating)))) : existing.rating;
    const nextComment =
      body.comment !== undefined ? body.comment.trim() || existing.comment : existing.comment;
    const nextApproved =
      body.isApproved !== undefined ? (body.isApproved ? 1 : 0) : existing.is_approved;

    await c.env.DB.prepare(
      `UPDATE product_reviews SET reviewer_name = ?, rating = ?, comment = ?, is_approved = ? WHERE id = ?`
    )
      .bind(nextName, nextRating, nextComment, nextApproved, id)
      .run();
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'review_updated', 'product_review', id, {
      isApproved: nextApproved === 1,
      rating: nextRating,
    });
    return c.json({ ok: true });
  });

  admin.delete('/reviews/:id', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin', 'Product Manager'] });
    if (auth instanceof Response) return auth;
    const id = c.req.param('id');
    await c.env.DB.prepare(`DELETE FROM product_reviews WHERE id = ?`).bind(id).run();
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'review_deleted', 'product_review', id);
    return c.json({ ok: true });
  });

  // --- Categories (Backend-Enforced Feature Flag) ---
  admin.get('/categories', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin', 'Product Manager'] });
    if (auth instanceof Response) return auth;
    const flag = await c.env.DB.prepare(`SELECT enabled FROM feature_flags WHERE key = 'categoriesEnabled'`).first<{
      enabled: number;
    }>();
    const { results } = await c.env.DB.prepare(`SELECT * FROM categories ORDER BY sort_order ASC, name ASC`).all();
    return c.json({ enabled: Number(flag?.enabled ?? 0) === 1, categories: results });
  });

  admin.post('/categories', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin', 'Product Manager'] });
    if (auth instanceof Response) return auth;
    const flag = await c.env.DB.prepare(`SELECT enabled FROM feature_flags WHERE key = 'categoriesEnabled'`).first<{
      enabled: number;
    }>();
    if (!flag || Number(flag.enabled) !== 1) {
      return c.json({ error: 'Categories module is disabled in Feature Management.' }, 403);
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      name?: string;
      slug?: string;
      description?: string;
      sortOrder?: number;
      isActive?: boolean;
    };
    if (!body.name?.trim()) return c.json({ error: 'Category name is required.' }, 400);
    const id = `cat-${randomHex(6)}`;
    try {
      await c.env.DB.prepare(
        `INSERT INTO categories (id, name, slug, description, is_active, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          id,
          body.name.trim(),
          slugify(body.slug || body.name),
          body.description ?? '',
          body.isActive === false ? 0 : 1,
          Math.round(Number(body.sortOrder ?? 0)),
          nowUtcIso()
        )
        .run();
    } catch {
      return c.json({ error: 'A category with that slug already exists.' }, 409);
    }
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'category_created', 'category', id, {
      name: body.name.trim(),
    });
    return c.json({ id }, 201);
  });

  admin.patch('/categories/:id', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin', 'Product Manager'] });
    if (auth instanceof Response) return auth;
    const id = c.req.param('id');
    const existing = await c.env.DB.prepare(
      `SELECT id, name, slug, description, sort_order, is_active FROM categories WHERE id = ?`
    )
      .bind(id)
      .first<{ id: string; name: string; slug: string; description: string; sort_order: number; is_active: number }>();
    if (!existing) return c.json({ error: 'Category not found' }, 404);

    const body = (await c.req.json().catch(() => ({}))) as {
      name?: string;
      slug?: string;
      description?: string;
      sortOrder?: number;
      isActive?: boolean;
    };
    const nextName = body.name !== undefined ? body.name.trim() : existing.name;
    if (!nextName) return c.json({ error: 'Category name is required.' }, 400);
    const nextSlug = slugify(body.slug !== undefined ? body.slug : nextName);
    const nextDesc = body.description !== undefined ? body.description : existing.description;
    const nextSort = body.sortOrder !== undefined ? Math.round(Number(body.sortOrder)) : existing.sort_order;
    const nextActive = body.isActive !== undefined ? (body.isActive ? 1 : 0) : existing.is_active;

    try {
      await c.env.DB.prepare(
        `UPDATE categories SET name = ?, slug = ?, description = ?, sort_order = ?, is_active = ? WHERE id = ?`
      )
        .bind(nextName, nextSlug, nextDesc, nextSort, nextActive, id)
        .run();
    } catch {
      return c.json({ error: 'A category with that slug already exists.' }, 409);
    }
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'category_updated', 'category', id, {
      name: nextName,
      isActive: nextActive === 1,
    });
    return c.json({ ok: true });
  });

  admin.delete('/categories/:id', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin', 'Product Manager'] });
    if (auth instanceof Response) return auth;
    const id = c.req.param('id');
    await c.env.DB.batch([
      c.env.DB.prepare(`UPDATE products SET category_id = NULL WHERE category_id = ?`).bind(id),
      c.env.DB.prepare(`DELETE FROM categories WHERE id = ?`).bind(id),
    ]);
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'category_deleted', 'category', id);
    return c.json({ ok: true });
  });

  // --- Inventory & Stock Movements ---
  admin.get('/inventory', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin', 'Product Manager'] });
    if (auth instanceof Response) return auth;
    const { results: variants } = await c.env.DB.prepare(
      `SELECT pv.*, p.name AS product_name, p.status AS product_status
       FROM product_variants pv
       JOIN products p ON p.id = pv.product_id
       ORDER BY p.name ASC, pv.size ASC`
    ).all();
    const { results: movements } = await c.env.DB.prepare(
      `SELECT sm.*, p.name AS product_name, pv.size AS variant_size
       FROM stock_movements sm
       JOIN products p ON p.id = sm.product_id
       JOIN product_variants pv ON pv.id = sm.variant_id
       ORDER BY sm.created_at DESC LIMIT 60`
    ).all();
    return c.json({ variants, movements });
  });

  admin.post('/inventory/adjust', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin', 'Product Manager'] });
    if (auth instanceof Response) return auth;
    const body = (await c.req.json().catch(() => ({}))) as {
      variantId?: string;
      delta?: number;
      lowStockThreshold?: number;
      reason?: string;
    };
    const reason = (body.reason || '').trim();
    const delta = Math.round(Number(body.delta ?? 0));
    if (!body.variantId || !reason) {
      return c.json({ error: 'Variant ID and adjustment reason are required.' }, 400);
    }

    const vRow = await c.env.DB.prepare(`SELECT id, product_id, stock FROM product_variants WHERE id = ?`)
      .bind(body.variantId)
      .first<{ id: string; product_id: string; stock: number }>();
    if (!vRow) return c.json({ error: 'Variant not found.' }, 404);
    if (vRow.stock + delta < 0) {
      return c.json({ error: 'Stock cannot go negative.' }, 400);
    }

    const now = nowUtcIso();
    const stmts: D1PreparedStatement[] = [
      c.env.DB.prepare(
        `UPDATE product_variants
         SET stock = stock + ?, low_stock_threshold = COALESCE(?, low_stock_threshold)
         WHERE id = ? AND stock + ? >= 0`
      ).bind(
        delta,
        body.lowStockThreshold !== undefined ? Math.max(0, Math.round(Number(body.lowStockThreshold))) : null,
        vRow.id,
        delta
      ),
      c.env.DB.prepare(
        `INSERT INTO stock_movements (id, variant_id, product_id, delta, reason, actor, reference_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`
      ).bind(`sm-${randomHex(8)}`, vRow.id, vRow.product_id, delta, reason, auth.user.email, now),
    ];

    await c.env.DB.batch(stmts);
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'inventory_adjusted', 'product_variant', vRow.id, {
      delta,
      reason,
    });
    return c.json({ ok: true, newStock: vRow.stock + delta });
  });

  // --- Orders, Payment Verification, Holds & Corrections ---
  admin.get('/orders', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin', 'Order Manager'] });
    if (auth instanceof Response) return auth;

    const q = (c.req.query('q') || '').trim().toLowerCase();
    const status = c.req.query('status') || '';
    const paymentStatus = c.req.query('paymentStatus') || '';
    const dateFrom = c.req.query('dateFrom') || '';
    const dateTo = c.req.query('dateTo') || '';
    const sort = c.req.query('sort') || 'newest';
    const page = Math.max(1, Number(c.req.query('page') || 1));
    const pageSize = Math.min(100, Math.max(1, Number(c.req.query('pageSize') || 25)));
    const offset = (page - 1) * pageSize;

    const where: string[] = [];
    const params: unknown[] = [];
    if (q) {
      where.push(`(LOWER(o.order_number) LIKE ? OR LOWER(o.phone) LIKE ? OR LOWER(o.first_name || ' ' || o.last_name) LIKE ?)`);
      params.push(`%${q}%`, `%${q}%`, `%${q}%`);
    }
    if (status) {
      where.push(`o.fulfilment_status = ?`);
      params.push(status);
    }
    if (paymentStatus) {
      where.push(`o.payment_status = ?`);
      params.push(paymentStatus);
    }
    if (dateFrom) {
      const fromMs = Date.parse(`${dateFrom}T00:00:00+05:00`);
      if (Number.isFinite(fromMs)) {
        where.push(`o.received_at >= ?`);
        params.push(new Date(fromMs).toISOString());
      }
    }
    if (dateTo) {
      const toMs = Date.parse(`${dateTo}T23:59:59.999+05:00`);
      if (Number.isFinite(toMs)) {
        where.push(`o.received_at <= ?`);
        params.push(new Date(toMs).toISOString());
      }
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const orderBySql =
      sort === 'oldest'
        ? 'o.received_at ASC'
        : sort === 'total_desc'
          ? 'o.total_paisa DESC, o.received_at DESC'
          : sort === 'total_asc'
            ? 'o.total_paisa ASC, o.received_at DESC'
            : 'o.received_at DESC';

    const countRow = await c.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM orders o ${whereSql}`)
      .bind(...params)
      .first<{ cnt: number }>();

    const { results: idRows } = await c.env.DB.prepare(
      `SELECT o.id FROM orders o ${whereSql} ORDER BY ${orderBySql} LIMIT ? OFFSET ?`
    )
      .bind(...params, pageSize, offset)
      .all<{ id: string }>();

    const orders = (await Promise.all(idRows.map((r) => loadOrderRecordById(c.env, r.id)))).filter(Boolean);
    return c.json({
      orders,
      total: Number(countRow?.cnt ?? 0),
      page,
      pageSize,
    });
  });

  admin.get('/orders/:id', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin', 'Order Manager'] });
    if (auth instanceof Response) return auth;
    const order = await loadOrderRecordById(c.env, c.req.param('id'));
    if (!order) return c.json({ error: 'Order not found' }, 404);
    return c.json({ order });
  });

  admin.patch('/orders/:id/status', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin', 'Order Manager'] });
    if (auth instanceof Response) return auth;
    const id = c.req.param('id');
    const body = (await c.req.json().catch(() => ({}))) as {
      fulfilmentStatus?: OrderFulfilmentStatus;
      reason?: string;
    };
    const nextStatus = body.fulfilmentStatus;
    if (!nextStatus || !['Confirmed', 'Packed', 'Shipped', 'Delivered', 'Cancelled'].includes(nextStatus)) {
      return c.json({ error: 'Invalid fulfilment status.' }, 400);
    }

    const order = await loadOrderRecordById(c.env, id);
    if (!order) return c.json({ error: 'Order not found' }, 404);
    if (order.fulfilmentStatus === 'Cancelled' && nextStatus !== 'Cancelled') {
      return c.json(
        { error: 'Cancelled orders have already restored stock and cannot be re-opened.' },
        400
      );
    }

    const now = nowUtcIso();

    if (nextStatus === 'Cancelled') {
      // Atomic transition guard prevents concurrent customer/admin double-cancel stock restore
      const transitionRes = await c.env.DB.prepare(
        `UPDATE orders
         SET fulfilment_status = 'Cancelled',
             cancellation_reason = COALESCE(?, cancellation_reason)
         WHERE id = ? AND fulfilment_status != 'Cancelled'`
      )
        .bind(body.reason?.trim() || 'Cancelled by owner', id)
        .run();

      if (Number(transitionRes.meta?.changes ?? 0) !== 1) {
        return c.json({ error: 'Order is already cancelled or was modified concurrently.' }, 409);
      }

      let totalUnits = 0;
      let estimatedCostPaisa = 0;
      const itemCosts = new Map<string, number>();
      const distinctProductIds = Array.from(
        new Set(order.items.map((item) => item.productId).filter((pid): pid is string => Boolean(pid)))
      );
      const productCostMap = new Map<string, number>();
      for (const pid of distinctProductIds) {
        const prod = await c.env.DB.prepare(`SELECT cost_paisa FROM products WHERE id = ?`)
          .bind(pid)
          .first<{ cost_paisa: number | null }>();
        productCostMap.set(pid, Math.max(0, Number(prod?.cost_paisa ?? 0)));
      }

      const restoreStmts: D1PreparedStatement[] = [];
      for (const item of order.items) {
        totalUnits += item.quantity;
        const unitCost = item.productId ? (productCostMap.get(item.productId) ?? 0) : 0;
        const lineCost = unitCost * item.quantity;
        estimatedCostPaisa += lineCost;
        itemCosts.set(item.id, lineCost);

        if (item.variantId && item.productId) {
          restoreStmts.push(
            c.env.DB.prepare(
              `UPDATE product_variants SET stock = stock + ?, sold_count = MAX(0, sold_count - ?) WHERE id = ?`
            ).bind(item.quantity, item.quantity, item.variantId)
          );
          restoreStmts.push(
            c.env.DB.prepare(
              `INSERT INTO stock_movements (id, variant_id, product_id, delta, reason, actor, reference_id, created_at)
               VALUES (?, ?, ?, ?, 'admin_cancel', ?, ?, ?)`
            ).bind(`sm-${randomHex(8)}`, item.variantId, item.productId, item.quantity, auth.user.email, id, now)
          );
        }
        if (item.productId) {
          restoreStmts.push(
            c.env.DB.prepare(
              `UPDATE product_aggregates
               SET units_sold = MAX(0, units_sold - ?),
                   gross_revenue_paisa = MAX(0, gross_revenue_paisa - ?),
                   estimated_cost_paisa = MAX(0, estimated_cost_paisa - ?),
                   updated_at = ?
               WHERE product_id = ?`
            ).bind(item.quantity, item.lineTotalPaisa, itemCosts.get(item.id) ?? 0, now, item.productId)
          );
        }
      }
      restoreStmts.push(
        c.env.DB.prepare(
          `UPDATE daily_aggregates
           SET orders_count = MAX(0, orders_count - 1),
               units_sold = MAX(0, units_sold - ?),
               gross_revenue_paisa = MAX(0, gross_revenue_paisa - ?),
               verified_receipts_paisa = CASE WHEN ? = 'Verified' THEN MAX(0, verified_receipts_paisa - ?) ELSE verified_receipts_paisa END,
               estimated_cost_paisa = MAX(0, estimated_cost_paisa - ?),
               cancelled_count = cancelled_count + 1,
               updated_at = ?
           WHERE date_karachi = ?`
        ).bind(
          totalUnits,
          order.totalPaisa,
          order.paymentStatus,
          order.totalPaisa,
          estimatedCostPaisa,
          now,
          getKarachiDateKey(order.receivedAt)
        )
      );
      await c.env.DB.batch(restoreStmts);
    } else {
      const updateRes = await c.env.DB.prepare(
        `UPDATE orders
         SET fulfilment_status = ?,
             delivered_at = CASE WHEN ? = 'Delivered' THEN COALESCE(delivered_at, ?) ELSE delivered_at END
         WHERE id = ? AND fulfilment_status != 'Cancelled'`
      )
        .bind(nextStatus, nextStatus, now, id)
        .run();
      if (Number(updateRes.meta?.changes ?? 0) !== 1) {
        return c.json({ error: 'Order was cancelled concurrently and cannot be re-opened.' }, 409);
      }
    }

    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'order_status_updated', 'order', id, {
      from: order.fulfilmentStatus,
      to: nextStatus,
      reason: body.reason || null,
    });

    return c.json({ order: await loadOrderRecordById(c.env, id) });
  });

  admin.post('/orders/:id/payment-verify', async (c) => {
    const auth = await requireAdmin(c, { ownerOnly: true });
    if (auth instanceof Response) return auth;
    const id = c.req.param('id');
    const body = (await c.req.json().catch(() => ({}))) as {
      paymentStatus?: PaymentStatus;
      reason?: string;
    };

    const nextPay = body.paymentStatus;
    if (!nextPay || !['Verified', 'Rejected', 'Refunded', 'Pending Verification', 'Unpaid'].includes(nextPay)) {
      return c.json({ error: 'Invalid payment status.' }, 400);
    }
    if ((nextPay === 'Rejected' || nextPay === 'Refunded') && !body.reason?.trim()) {
      return c.json({ error: 'A clear reason is required when rejecting or refunding payment.' }, 400);
    }

    const order = await loadOrderRecordById(c.env, id);
    if (!order) return c.json({ error: 'Order not found' }, 404);
    if (order.fulfilmentStatus === 'Cancelled' && nextPay === 'Verified') {
      return c.json({ error: 'Cannot verify payment on a cancelled order.' }, 400);
    }

    const now = nowUtcIso();
    const dateKey = getKarachiDateKey(order.receivedAt);
    const stmts: D1PreparedStatement[] = [
      c.env.DB.prepare(`UPDATE orders SET payment_status = ? WHERE id = ?`).bind(nextPay, id),
    ];

    if (order.paymentStatus !== 'Verified' && nextPay === 'Verified') {
      stmts.push(
        c.env.DB.prepare(
          `UPDATE daily_aggregates SET verified_receipts_paisa = verified_receipts_paisa + ?, updated_at = ? WHERE date_karachi = ?`
        ).bind(order.totalPaisa, now, dateKey)
      );
    } else if (order.paymentStatus === 'Verified' && nextPay !== 'Verified') {
      stmts.push(
        c.env.DB.prepare(
          `UPDATE daily_aggregates SET verified_receipts_paisa = MAX(0, verified_receipts_paisa - ?), updated_at = ? WHERE date_karachi = ?`
        ).bind(order.totalPaisa, now, dateKey)
      );
    }

    await c.env.DB.batch(stmts);
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'payment_status_changed', 'order', id, {
      from: order.paymentStatus,
      to: nextPay,
      reason: body.reason?.trim() || null,
    });

    return c.json({ order: await loadOrderRecordById(c.env, id) });
  });

  admin.patch('/orders/:id/courier', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin', 'Order Manager'] });
    if (auth instanceof Response) return auth;
    const id = c.req.param('id');
    const body = (await c.req.json().catch(() => ({}))) as {
      courierName?: string;
      trackingNumber?: string;
    };
    await c.env.DB.prepare(`UPDATE orders SET courier_name = ?, tracking_number = ? WHERE id = ?`)
      .bind(body.courierName?.trim() || null, body.trackingNumber?.trim() || null, id)
      .run();
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'order_courier_updated', 'order', id, {
      courierName: body.courierName?.trim() || null,
    });
    return c.json({ order: await loadOrderRecordById(c.env, id) });
  });

  admin.post('/orders/:id/holds', async (c) => {
    const auth = await requireAdmin(c, { ownerOnly: true });
    if (auth instanceof Response) return auth;
    const id = c.req.param('id');
    const body = (await c.req.json().catch(() => ({}))) as {
      holdType?: 'pending_payment' | 'pending_refund' | 'dispute' | 'fraud_review' | 'legal_accounting';
      reason?: string;
    };
    if (!body.holdType || !body.reason?.trim()) {
      return c.json({ error: 'Hold type and documented reason are required.' }, 400);
    }
    const holdId = `hold-${randomHex(8)}`;
    await c.env.DB.prepare(
      `INSERT INTO order_holds (id, order_id, hold_type, reason, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)`
    )
      .bind(holdId, id, body.holdType, body.reason.trim(), nowUtcIso(), auth.user.email)
      .run();
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'order_hold_created', 'order', id, {
      holdId,
      holdType: body.holdType,
      reason: body.reason.trim(),
    });
    return c.json({ order: await loadOrderRecordById(c.env, id) }, 201);
  });

  admin.post('/orders/:id/holds/:holdId/resolve', async (c) => {
    const auth = await requireAdmin(c, { ownerOnly: true });
    if (auth instanceof Response) return auth;
    const { id, holdId } = c.req.param();
    const body = (await c.req.json().catch(() => ({}))) as { resolutionNotes?: string };
    await c.env.DB.prepare(
      `UPDATE order_holds SET resolved_at = ?, resolved_by = ?, resolution_notes = ? WHERE id = ? AND order_id = ?`
    )
      .bind(nowUtcIso(), auth.user.email, body.resolutionNotes?.trim() || 'Resolved by owner', holdId, id)
      .run();
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'order_hold_resolved', 'order', id, {
      holdId,
      resolutionNotes: body.resolutionNotes?.trim() || 'Resolved by owner',
    });
    return c.json({ order: await loadOrderRecordById(c.env, id) });
  });

  admin.post('/orders/:id/correction', async (c) => {
    const auth = await requireAdmin(c, { ownerOnly: true, requireReauth: true });
    if (auth instanceof Response) return auth;
    const id = c.req.param('id');
    const body = (await c.req.json().catch(() => ({}))) as {
      discountPaisa?: number;
      deliveryPaisa?: number;
      reason?: string;
    };
    const reason = (body.reason || '').trim();
    if (!reason) {
      return c.json({ error: 'Correction reason is required for audit trail.' }, 400);
    }
    const order = await loadOrderRecordById(c.env, id);
    if (!order) return c.json({ error: 'Order not found' }, 404);

    const newDiscount =
      body.discountPaisa !== undefined
        ? Math.min(order.subtotalPaisa, Math.max(0, Math.round(Number(body.discountPaisa))))
        : order.discountPaisa;
    const newDelivery =
      body.deliveryPaisa !== undefined
        ? Math.max(0, Math.round(Number(body.deliveryPaisa)))
        : order.deliveryPaisa;
    const newTotal = Math.max(0, order.subtotalPaisa - newDiscount + newDelivery);
    const deltaPaisa = newTotal - order.totalPaisa;
    const now = nowUtcIso();
    const dateKey = getKarachiDateKey(order.receivedAt);

    const stmts: D1PreparedStatement[] = [
      c.env.DB.prepare(
        `UPDATE orders SET discount_paisa = ?, delivery_paisa = ?, total_paisa = ? WHERE id = ?`
      ).bind(newDiscount, newDelivery, newTotal, id),
    ];
    if (deltaPaisa !== 0 && order.fulfilmentStatus !== 'Cancelled') {
      stmts.push(
        c.env.DB.prepare(
          `UPDATE daily_aggregates
           SET gross_revenue_paisa = MAX(0, gross_revenue_paisa + ?),
               verified_receipts_paisa = CASE
                 WHEN ? = 'Verified' THEN MAX(0, verified_receipts_paisa + ?)
                 ELSE verified_receipts_paisa
               END,
               updated_at = ?
           WHERE date_karachi = ?`
        ).bind(deltaPaisa, order.paymentStatus, deltaPaisa, now, dateKey)
      );
    }
    await c.env.DB.batch(stmts);

    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'order_total_corrected', 'order', id, {
      previousTotalPaisa: order.totalPaisa,
      newTotalPaisa: newTotal,
      previousDiscountPaisa: order.discountPaisa,
      newDiscountPaisa: newDiscount,
      previousDeliveryPaisa: order.deliveryPaisa,
      newDeliveryPaisa: newDelivery,
      reason,
    });
    return c.json({ order: await loadOrderRecordById(c.env, id) });
  });

  admin.delete('/orders/:id', async (c) => {
    const auth = await requireAdmin(c, { ownerOnly: true, requireReauth: true });
    if (auth instanceof Response) return auth;
    const id = c.req.param('id');
    const order = await loadOrderRecordById(c.env, id);
    if (!order) return c.json({ error: 'Order not found' }, 404);

    // Delete B2 payment proof object if present
    let proofDeleted = false;
    if (order.paymentProofMediaId) {
      const proofRow = await c.env.DB.prepare(
        `SELECT COALESCE(storage_key, r2_key) AS storage_key FROM media_assets WHERE id = ?`
      )
        .bind(order.paymentProofMediaId)
        .first<{ storage_key: string | null }>();
      if (proofRow?.storage_key) {
        await deletePrivateObjectAllVersions(c.env, proofRow.storage_key).catch(() => {});
        proofDeleted = true;
      }
    }

    // Calculate estimated cost for aggregate rollback
    let estimatedCostPaisa = 0;
    const itemCosts: Map<string, number> = new Map();
    for (const item of order.items) {
      if (item.productId) {
        const prod = await c.env.DB.prepare(`SELECT cost_paisa FROM products WHERE id = ?`)
          .bind(item.productId)
          .first<{ cost_paisa: number | null }>();
        const unitCost = Math.max(0, Number(prod?.cost_paisa ?? 0));
        const lineCost = unitCost * item.quantity;
        estimatedCostPaisa += lineCost;
        itemCosts.set(item.id, lineCost);
      }
    }

    const totalUnits = order.items.reduce((sum, item) => sum + item.quantity, 0);
    const now = nowUtcIso();
    const dateKey = getKarachiDateKey(order.receivedAt);
    const stmts: D1PreparedStatement[] = [];

    if (order.fulfilmentStatus === 'Cancelled') {
      // Cancelled orders already reversed stock, revenue, units, cost, and product_aggregates on cancel
      stmts.push(
        c.env.DB.prepare(
          `UPDATE daily_aggregates
           SET cancelled_count = MAX(0, cancelled_count - 1),
               updated_at = ?
           WHERE date_karachi = ?`
        ).bind(now, dateKey)
      );
    } else {
      for (const item of order.items) {
        if (item.variantId && item.productId) {
          stmts.push(
            c.env.DB.prepare(
              `UPDATE product_variants SET stock = stock + ?, sold_count = MAX(0, sold_count - ?) WHERE id = ?`
            ).bind(item.quantity, item.quantity, item.variantId)
          );
        }
      }

      stmts.push(
        c.env.DB.prepare(
          `UPDATE daily_aggregates
           SET orders_count = MAX(0, orders_count - 1),
               units_sold = MAX(0, units_sold - ?),
               gross_revenue_paisa = MAX(0, gross_revenue_paisa - ?),
               verified_receipts_paisa = CASE WHEN ? = 'Verified' THEN MAX(0, verified_receipts_paisa - ?) ELSE verified_receipts_paisa END,
               estimated_cost_paisa = MAX(0, estimated_cost_paisa - ?),
               updated_at = ?
           WHERE date_karachi = ?`
        ).bind(
          totalUnits,
          order.totalPaisa,
          order.paymentStatus,
          order.totalPaisa,
          estimatedCostPaisa,
          now,
          dateKey
        )
      );

      for (const item of order.items) {
        if (item.productId) {
          const lineCost = itemCosts.get(item.id) ?? 0;
          stmts.push(
            c.env.DB.prepare(
              `UPDATE product_aggregates
               SET units_sold = MAX(0, units_sold - ?),
                   gross_revenue_paisa = MAX(0, gross_revenue_paisa - ?),
                   estimated_cost_paisa = MAX(0, estimated_cost_paisa - ?),
                   updated_at = ?
               WHERE product_id = ?`
            ).bind(item.quantity, item.lineTotalPaisa, lineCost, now, item.productId)
          );
        }
      }
    }

    stmts.push(c.env.DB.prepare(`DELETE FROM stock_movements WHERE reference_id = ?`).bind(id));
    stmts.push(c.env.DB.prepare(`DELETE FROM order_holds WHERE order_id = ?`).bind(id));
    stmts.push(c.env.DB.prepare(`DELETE FROM order_items WHERE order_id = ?`).bind(id));
    stmts.push(c.env.DB.prepare(`DELETE FROM orders WHERE id = ?`).bind(id));
    if (order.paymentProofMediaId) {
      stmts.push(c.env.DB.prepare(`DELETE FROM media_assets WHERE id = ?`).bind(order.paymentProofMediaId));
    }

    await c.env.DB.batch(stmts);
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'order_deleted', 'order', id, {
      orderNumber: order.orderNumber,
      proofDeleted,
      stockRestored: order.fulfilmentStatus !== 'Cancelled',
    });

    return c.json({ deleted: true, orderNumber: order.orderNumber, proofDeleted });
  });

  // --- Retained Customers & Newsletter ---
  admin.get('/customers', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin', 'Order Manager'] });
    if (auth instanceof Response) return auth;
    const q = (c.req.query('q') || '').trim().toLowerCase();
    const page = Math.max(1, Number(c.req.query('page') || 1));
    const pageSize = Math.min(200, Math.max(1, Number(c.req.query('pageSize') || 50)));
    const offset = (page - 1) * pageSize;
    const whereSql = q
      ? `WHERE (LOWER(c.first_name || ' ' || c.last_name) LIKE ? OR LOWER(c.phone) LIKE ? OR LOWER(COALESCE(c.email, '')) LIKE ? OR LOWER(COALESCE(c.city, '')) LIKE ?)`
      : '';
    const params = q ? [`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`] : [];
    const countRow = await c.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM customers c ${whereSql}`)
      .bind(...params)
      .first<{ cnt: number }>();

    const { results } = await c.env.DB.prepare(
      `SELECT c.*, COUNT(o.id) AS active_orders_count, COALESCE(SUM(o.total_paisa), 0) AS total_spent_paisa
       FROM customers c
       LEFT JOIN orders o ON o.customer_id = c.id
       ${whereSql}
       GROUP BY c.id
       ORDER BY c.updated_at DESC
       LIMIT ? OFFSET ?`
    )
      .bind(...params, pageSize, offset)
      .all();
    return c.json({
      customers: results,
      total: Number(countRow?.cnt ?? 0),
      page,
      pageSize,
      retentionNotice:
        'Guest checkout profiles are retained only while linked to an active order within its 30-day receipt retention window (or active hold).',
    });
  });

  admin.delete('/customers/:id', async (c) => {
    const auth = await requireAdmin(c, { ownerOnly: true, requireReauth: true });
    if (auth instanceof Response) return auth;
    const id = c.req.param('id');
    const existing = await c.env.DB.prepare(`SELECT id FROM customers WHERE id = ?`)
      .bind(id)
      .first<{ id: string }>();
    if (!existing) return c.json({ error: 'Customer not found' }, 404);
    await c.env.DB.batch([
      c.env.DB.prepare(`UPDATE orders SET customer_id = NULL WHERE customer_id = ?`).bind(id),
      c.env.DB.prepare(`DELETE FROM customers WHERE id = ?`).bind(id),
    ]);
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'customer_deleted', 'customer', id);
    return c.json({ deleted: true });
  });

  admin.get('/marketing/subscribers', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin'] });
    if (auth instanceof Response) return auth;
    const q = (c.req.query('q') || '').trim().toLowerCase();
    const status = c.req.query('status') || '';
    const where: string[] = [];
    const params: unknown[] = [];
    if (q) {
      where.push(`LOWER(email) LIKE ?`);
      params.push(`%${q}%`);
    }
    if (status === 'subscribed' || status === 'unsubscribed') {
      where.push(`status = ?`);
      params.push(status);
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const { results } = await c.env.DB.prepare(
      `SELECT * FROM newsletter_subscribers ${whereSql} ORDER BY subscribed_at DESC LIMIT 500`
    )
      .bind(...params)
      .all();
    return c.json({ subscribers: results });
  });

  admin.post('/marketing/subscribers/:id/unsubscribe', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin'] });
    if (auth instanceof Response) return auth;
    await c.env.DB.prepare(`UPDATE newsletter_subscribers SET status = 'unsubscribed', unsubscribed_at = ? WHERE id = ?`)
      .bind(nowUtcIso(), c.req.param('id'))
      .run();
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'subscriber_unsubscribed', 'newsletter_subscriber', c.req.param('id'));
    return c.json({ ok: true });
  });

  admin.post('/marketing/subscribers/:id/resubscribe', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin'] });
    if (auth instanceof Response) return auth;
    await c.env.DB.prepare(`UPDATE newsletter_subscribers SET status = 'subscribed', unsubscribed_at = NULL WHERE id = ?`)
      .bind(c.req.param('id'))
      .run();
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'subscriber_resubscribed', 'newsletter_subscriber', c.req.param('id'));
    return c.json({ ok: true });
  });

  admin.delete('/marketing/subscribers/:id', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin'] });
    if (auth instanceof Response) return auth;
    const id = c.req.param('id');
    await c.env.DB.prepare(`DELETE FROM newsletter_subscribers WHERE id = ?`).bind(id).run();
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'subscriber_deleted', 'newsletter_subscriber', id);
    return c.json({ deleted: true });
  });

  // --- Coupons / Promotions ---
  admin.get('/coupons', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin'] });
    if (auth instanceof Response) return auth;
    try {
      const { results } = await c.env.DB.prepare(
        `SELECT c.*, COALESCE(cl.per_customer_limit, 1) AS per_customer_limit
         FROM coupons c
         LEFT JOIN coupon_limits cl ON cl.coupon_id = c.id
         ORDER BY c.created_at DESC`
      ).all();
      return c.json({ coupons: results });
    } catch {
      const { results } = await c.env.DB.prepare(
        `SELECT *, 1 AS per_customer_limit FROM coupons ORDER BY created_at DESC`
      ).all();
      return c.json({ coupons: results });
    }
  });

  admin.post('/coupons', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin'] });
    if (auth instanceof Response) return auth;
    const body = (await c.req.json().catch(() => ({}))) as {
      code?: string;
      discountType?: 'percentage' | 'fixed' | 'free_shipping';
      discountValue?: number;
      minSpendPaisa?: number;
      maxUses?: number | null;
      perCustomerLimit?: number | null;
      expiresAt?: string | null;
      isActive?: boolean;
    };
    const code = (body.code || '').trim().toUpperCase();
    if (!code || code.length > 40) return c.json({ error: 'Valid coupon code (1–40 chars) is required.' }, 400);
    const discountType = body.discountType || 'percentage';
    if (!['percentage', 'fixed', 'free_shipping'].includes(discountType)) {
      return c.json({ error: 'Invalid discount type.' }, 400);
    }
    const rawValue = body.discountValue !== undefined ? Number(body.discountValue) : 0;
    if (!Number.isFinite(rawValue) || rawValue < 0) {
      return c.json({ error: 'Coupon discount value must be a finite non-negative number.' }, 400);
    }
    const discountValue = Math.round(rawValue);
    if (discountType === 'percentage' && (discountValue <= 0 || discountValue > 100)) {
      return c.json({ error: 'Percentage coupon value must be between 1 and 100.' }, 400);
    }
    if (discountType === 'fixed' && discountValue <= 0) {
      return c.json({ error: 'Fixed discount coupon amount must be positive.' }, 400);
    }
    const rawMinSpend = body.minSpendPaisa !== undefined ? Number(body.minSpendPaisa) : 0;
    if (!Number.isFinite(rawMinSpend) || rawMinSpend < 0) {
      return c.json({ error: 'Minimum spend must be a finite non-negative number.' }, 400);
    }
    let maxUses: number | null = null;
    if (body.maxUses !== null && body.maxUses !== undefined) {
      const rawMax = Number(body.maxUses);
      if (!Number.isFinite(rawMax) || !Number.isInteger(rawMax) || rawMax < 1) {
        return c.json({ error: 'Max uses must be a whole number of at least 1.' }, 400);
      }
      maxUses = rawMax;
    }
    let perCustomerLimit = 1;
    if (body.perCustomerLimit !== null && body.perCustomerLimit !== undefined) {
      const rawPerCust = Number(body.perCustomerLimit);
      if (!Number.isFinite(rawPerCust) || !Number.isInteger(rawPerCust) || rawPerCust < 1 || rawPerCust > 50) {
        return c.json({ error: 'Per-customer limit must be a whole number between 1 and 50.' }, 400);
      }
      perCustomerLimit = rawPerCust;
    }
    if (body.expiresAt && Number.isNaN(Date.parse(body.expiresAt))) {
      return c.json({ error: 'Invalid coupon expiry timestamp.' }, 400);
    }

    const id = `cpn-${randomHex(6)}`;
    const now = nowUtcIso();
    try {
      await c.env.DB.prepare(
        `INSERT INTO coupons (id, code, discount_type, discount_value, min_spend_paisa, max_uses, used_count, expires_at, is_active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
      )
        .bind(
          id,
          code,
          discountType,
          discountValue,
          Math.round(rawMinSpend),
          maxUses,
          body.expiresAt || null,
          body.isActive === false ? 0 : 1,
          now
        )
        .run();
    } catch {
      return c.json({ error: 'Coupon code already exists.' }, 409);
    }
    try {
      await c.env.DB.prepare(
        `INSERT INTO coupon_limits (coupon_id, per_customer_limit, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(coupon_id) DO UPDATE SET per_customer_limit = excluded.per_customer_limit, updated_at = excluded.updated_at`
      )
        .bind(id, perCustomerLimit, now)
        .run();
    } catch {
      // Graceful fallback before 0003 migration is applied
    }
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'coupon_created', 'coupon', id, { code, perCustomerLimit });
    return c.json({ id }, 201);
  });

  admin.patch('/coupons/:id', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin'] });
    if (auth instanceof Response) return auth;
    const id = c.req.param('id');
    const existing = await c.env.DB.prepare(`SELECT * FROM coupons WHERE id = ?`)
      .bind(id)
      .first<Record<string, unknown>>();
    if (!existing) return c.json({ error: 'Coupon not found' }, 404);

    const body = (await c.req.json().catch(() => ({}))) as {
      code?: string;
      discountType?: 'percentage' | 'fixed' | 'free_shipping';
      discountValue?: number;
      minSpendPaisa?: number;
      maxUses?: number | null;
      perCustomerLimit?: number | null;
      expiresAt?: string | null;
      isActive?: boolean;
    };

    const nextCode = body.code !== undefined ? body.code.trim().toUpperCase() : String(existing.code);
    if (!nextCode || nextCode.length > 40) return c.json({ error: 'Valid coupon code (1–40 chars) is required.' }, 400);
    const nextType = body.discountType ?? (String(existing.discount_type) as 'percentage' | 'fixed' | 'free_shipping');
    if (!['percentage', 'fixed', 'free_shipping'].includes(nextType)) {
      return c.json({ error: 'Invalid discount type.' }, 400);
    }
    let nextValue = Number(existing.discount_value);
    if (body.discountValue !== undefined) {
      const rawVal = Number(body.discountValue);
      if (!Number.isFinite(rawVal) || rawVal < 0) {
        return c.json({ error: 'Coupon discount value must be a finite non-negative number.' }, 400);
      }
      nextValue = Math.round(rawVal);
    }
    if (nextType === 'percentage' && (nextValue <= 0 || nextValue > 100)) {
      return c.json({ error: 'Percentage coupon value must be between 1 and 100.' }, 400);
    }
    if (nextType === 'fixed' && nextValue <= 0) {
      return c.json({ error: 'Fixed discount coupon amount must be positive.' }, 400);
    }
    let nextMinSpend = Number(existing.min_spend_paisa);
    if (body.minSpendPaisa !== undefined) {
      const rawMin = Number(body.minSpendPaisa);
      if (!Number.isFinite(rawMin) || rawMin < 0) {
        return c.json({ error: 'Minimum spend must be a finite non-negative number.' }, 400);
      }
      nextMinSpend = Math.round(rawMin);
    }
    const usedCount = Number(existing.used_count ?? 0);
    let nextMaxUses: number | null =
      existing.max_uses !== null && existing.max_uses !== undefined ? Number(existing.max_uses) : null;
    if (body.maxUses !== undefined) {
      if (body.maxUses === null) {
        nextMaxUses = null;
      } else {
        const rawMax = Number(body.maxUses);
        if (!Number.isFinite(rawMax) || !Number.isInteger(rawMax) || rawMax < 1) {
          return c.json({ error: 'Max uses must be a whole number of at least 1.' }, 400);
        }
        if (rawMax < usedCount) {
          return c.json({ error: `Max uses cannot be less than current used count (${usedCount}).` }, 400);
        }
        nextMaxUses = rawMax;
      }
    }
    let nextPerCustomer: number | null = null;
    if (body.perCustomerLimit !== undefined && body.perCustomerLimit !== null) {
      const rawPerCust = Number(body.perCustomerLimit);
      if (!Number.isFinite(rawPerCust) || !Number.isInteger(rawPerCust) || rawPerCust < 1 || rawPerCust > 50) {
        return c.json({ error: 'Per-customer limit must be a whole number between 1 and 50.' }, 400);
      }
      nextPerCustomer = rawPerCust;
    }
    const nextExpiresAt =
      body.expiresAt !== undefined
        ? body.expiresAt || null
        : existing.expires_at
          ? String(existing.expires_at)
          : null;
    if (nextExpiresAt && Number.isNaN(Date.parse(nextExpiresAt))) {
      return c.json({ error: 'Invalid coupon expiry timestamp.' }, 400);
    }
    const nextActive = body.isActive !== undefined ? (body.isActive ? 1 : 0) : Number(existing.is_active);

    try {
      await c.env.DB.prepare(
        `UPDATE coupons
         SET code = ?, discount_type = ?, discount_value = ?, min_spend_paisa = ?, max_uses = ?, expires_at = ?, is_active = ?
         WHERE id = ?`
      )
        .bind(nextCode, nextType, nextValue, nextMinSpend, nextMaxUses, nextExpiresAt, nextActive, id)
        .run();
    } catch {
      return c.json({ error: 'Coupon code already exists.' }, 409);
    }
    if (nextPerCustomer !== null) {
      try {
        await c.env.DB.prepare(
          `INSERT INTO coupon_limits (coupon_id, per_customer_limit, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(coupon_id) DO UPDATE SET per_customer_limit = excluded.per_customer_limit, updated_at = excluded.updated_at`
        )
          .bind(id, nextPerCustomer, nowUtcIso())
          .run();
      } catch {
        // Graceful fallback before 0003 migration is applied
      }
    }
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'coupon_updated', 'coupon', id, {
      code: nextCode,
      isActive: nextActive === 1,
    });
    return c.json({ ok: true });
  });

  admin.delete('/coupons/:id', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin'] });
    if (auth instanceof Response) return auth;
    const id = c.req.param('id');
    await c.env.DB.prepare(`DELETE FROM coupons WHERE id = ?`).bind(id).run();
    try {
      await c.env.DB.prepare(`DELETE FROM coupon_limits WHERE coupon_id = ?`).bind(id).run();
    } catch {
      // Graceful fallback before 0003 migration is applied
    }
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'coupon_deleted', 'coupon', id);
    return c.json({ ok: true });
  });

  // --- Visual Builder, Site Draft/Publish/Rollback & Settings ---
  admin.get('/site/bundle', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin'] });
    if (auth instanceof Response) return auth;

    const draftRow = await c.env.DB.prepare(
      `SELECT * FROM site_versions WHERE status = 'draft' ORDER BY version_number DESC LIMIT 1`
    ).first<Record<string, unknown>>();
    const pubRow = await c.env.DB.prepare(
      `SELECT * FROM site_versions WHERE status = 'published' ORDER BY version_number DESC LIMIT 1`
    ).first<Record<string, unknown>>();
    const { results: history } = await c.env.DB.prepare(
      `SELECT id, version_number, status, note, created_by, created_at, published_at, published_by
       FROM site_versions ORDER BY version_number DESC LIMIT 30`
    ).all();

    const previewToken = await createDraftPreviewToken(c.env);
    return c.json({
      draft: draftRow ? (JSON.parse(String(draftRow.bundle_json)) as SiteBundle) : null,
      published: pubRow ? (JSON.parse(String(pubRow.bundle_json)) as SiteBundle) : null,
      history,
      previewToken,
    });
  });

  admin.put('/site/draft', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin'] });
    if (auth instanceof Response) return auth;
    const MAX_DRAFT_BYTES = 2 * 1024 * 1024;
    const contentLen = Number(c.req.header('content-length') || '0');
    if (Number.isFinite(contentLen) && contentLen > MAX_DRAFT_BYTES) {
      return c.json({ error: 'Site draft payload exceeds the 2 MB limit.' }, 413);
    }
    const rawText = await c.req.text();
    if (new TextEncoder().encode(rawText).byteLength > MAX_DRAFT_BYTES) {
      return c.json({ error: 'Site draft payload exceeds the 2 MB limit.' }, 413);
    }
    let body: { bundle?: SiteBundle; note?: string } | null = null;
    try {
      body = JSON.parse(rawText) as { bundle?: SiteBundle; note?: string };
    } catch {
      return c.json({ error: 'Invalid JSON payload.' }, 400);
    }
    if (!body?.bundle || typeof body.bundle !== 'object' || !Array.isArray(body.bundle.pages)) {
      return c.json({ error: 'Valid site bundle payload with a pages array is required.' }, 400);
    }

    const now = nowUtcIso();
    const draftRow = await c.env.DB.prepare(
      `SELECT id, version_number FROM site_versions WHERE status = 'draft' ORDER BY version_number DESC LIMIT 1`
    ).first<{ id: string; version_number: number }>();

    const storedNtfy = await readStoredNtfySettings(c.env);
    const storedOrderLimits = await readStoredOrderLimits(c.env);
    const nextBundle: SiteBundle = {
      ...body.bundle,
      ntfy: storedNtfy,
      orderLimits: storedOrderLimits,
      status: 'draft',
    };

    if (draftRow) {
      await c.env.DB.prepare(
        `UPDATE site_versions SET bundle_json = ?, note = ?, created_by = ?, created_at = ? WHERE id = ?`
      )
        .bind(JSON.stringify(nextBundle), body.note || 'Admin Visual Builder draft', auth.user.email, now, draftRow.id)
        .run();
    } else {
      const maxVer = await c.env.DB.prepare(`SELECT COALESCE(MAX(version_number), 0) AS v FROM site_versions`).first<{
        v: number;
      }>();
      const newVer = Number(maxVer?.v ?? 0) + 1;
      await c.env.DB.prepare(
        `INSERT INTO site_versions (id, version_number, status, bundle_json, note, created_by, created_at)
         VALUES (?, ?, 'draft', ?, ?, ?, ?)`
      )
        .bind(`sv-draft-${randomHex(6)}`, newVer, JSON.stringify(nextBundle), body.note || 'Draft', auth.user.email, now)
        .run();
    }

    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'site_draft_saved', 'site_version', draftRow?.id || null);
    return c.json({ savedAt: now });
  });

  admin.post('/site/publish', async (c) => {
    const auth = await requireAdmin(c, { ownerOnly: true });
    if (auth instanceof Response) return auth;
    const body = (await c.req.json().catch(() => ({}))) as { note?: string };

    const draftRow = await c.env.DB.prepare(
      `SELECT * FROM site_versions WHERE status = 'draft' ORDER BY version_number DESC LIMIT 1`
    ).first<Record<string, unknown>>();
    if (!draftRow) return c.json({ error: 'No draft version found to publish.' }, 404);

    const maxVerRow = await c.env.DB.prepare(
      `SELECT COALESCE(MAX(version_number), 0) AS v FROM site_versions`
    ).first<{ v: number }>();
    const pubVer = Number(maxVerRow?.v ?? 0) + 1;
    const now = nowUtcIso();
    const pubId = `sv-pub-${randomHex(6)}`;

    const storedNtfy = await readStoredNtfySettings(c.env);
    const storedOrderLimits = await readStoredOrderLimits(c.env);
    const draftBundle = JSON.parse(String(draftRow.bundle_json)) as SiteBundle;
    const pubBundle: SiteBundle = {
      ...draftBundle,
      ntfy: storedNtfy,
      orderLimits: storedOrderLimits,
      versionId: pubId,
      versionNumber: pubVer,
      status: 'published',
      publishedAt: now,
      publishedBy: auth.user.email,
    };

    await c.env.DB.batch([
      c.env.DB.prepare(`UPDATE site_versions SET status = 'archived' WHERE status = 'published'`),
      c.env.DB.prepare(
        `INSERT INTO site_versions (id, version_number, status, bundle_json, note, created_by, created_at, published_at, published_by)
         VALUES (?, ?, 'published', ?, ?, ?, ?, ?, ?)`
      ).bind(
        pubId,
        pubVer,
        JSON.stringify(pubBundle),
        body.note?.trim() || `Published by ${auth.user.email}`,
        auth.user.email,
        now,
        now,
        auth.user.email
      ),
    ]);

    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'site_published', 'site_version', pubId, {
      versionNumber: pubVer,
    });
    return c.json({ publishedId: pubId, versionNumber: pubVer, publishedAt: now });
  });

  admin.patch('/site/meta', async (c) => {
    const auth = await requireAdmin(c, { ownerOnly: true });
    if (auth instanceof Response) return auth;
    const body = (await c.req.json().catch(() => null)) as { storeMeta?: Partial<SiteBundle['storeMeta']> } | null;
    if (!body?.storeMeta || typeof body.storeMeta !== 'object') {
      return c.json({ error: 'storeMeta object is required.' }, 400);
    }

    const { results: rows } = await c.env.DB.prepare(
      `SELECT id, bundle_json FROM site_versions
       WHERE id IN (
         SELECT id FROM (
           SELECT id FROM site_versions WHERE status = 'published' ORDER BY version_number DESC LIMIT 1
         )
         UNION
         SELECT id FROM (
           SELECT id FROM site_versions WHERE status = 'draft' ORDER BY version_number DESC LIMIT 1
         )
       )`
    ).all<{ id: string; bundle_json: string }>();

    if (rows.length === 0) {
      return c.json({ error: 'No active site version found.' }, 404);
    }

    let updatedMeta: SiteBundle['storeMeta'] | null = null;
    for (const row of rows) {
      const parsed = JSON.parse(String(row.bundle_json)) as SiteBundle;
      parsed.storeMeta = {
        ...parsed.storeMeta,
        ...body.storeMeta,
      };
      updatedMeta = parsed.storeMeta;
      await c.env.DB.prepare(`UPDATE site_versions SET bundle_json = ? WHERE id = ?`)
        .bind(JSON.stringify(parsed), row.id)
        .run();
    }

    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'store_meta_updated', 'site_meta', null, {
      brandName: updatedMeta?.brandName,
    });
    return c.json({ ok: true, storeMeta: updatedMeta });
  });

  admin.post('/site/rollback', async (c) => {
    const auth = await requireAdmin(c, { ownerOnly: true, requireReauth: true });
    if (auth instanceof Response) return auth;
    const body = (await c.req.json().catch(() => ({}))) as { versionId?: string };
    if (!body.versionId) return c.json({ error: 'Target versionId is required.' }, 400);

    const target = await c.env.DB.prepare(`SELECT * FROM site_versions WHERE id = ?`)
      .bind(body.versionId)
      .first<Record<string, unknown>>();
    if (!target) return c.json({ error: 'Target version not found.' }, 404);

    const maxVerRow = await c.env.DB.prepare(
      `SELECT COALESCE(MAX(version_number), 0) AS v FROM site_versions`
    ).first<{ v: number }>();
    const nextVer = Number(maxVerRow?.v ?? 0) + 1;
    const now = nowUtcIso();
    const newPubId = `sv-pub-${randomHex(6)}`;

    const targetBundle = JSON.parse(String(target.bundle_json)) as SiteBundle;
    const restoredBundle: SiteBundle = {
      ...targetBundle,
      versionId: newPubId,
      versionNumber: nextVer,
      status: 'published',
      publishedAt: now,
      publishedBy: auth.user.email,
    };

    await c.env.DB.batch([
      c.env.DB.prepare(`UPDATE site_versions SET status = 'archived' WHERE status = 'published'`),
      c.env.DB.prepare(
        `INSERT INTO site_versions (id, version_number, status, bundle_json, note, created_by, created_at, published_at, published_by)
         VALUES (?, ?, 'published', ?, ?, ?, ?, ?, ?)`
      ).bind(
        newPubId,
        nextVer,
        JSON.stringify(restoredBundle),
        `Rollback to v${String(target.version_number)}`,
        auth.user.email,
        now,
        now,
        auth.user.email
      ),
      c.env.DB.prepare(`UPDATE site_versions SET bundle_json = ?, created_at = ? WHERE status = 'draft'`).bind(
        JSON.stringify({ ...restoredBundle, status: 'draft' }),
        now
      ),
    ]);

    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'site_rolled_back', 'site_version', newPubId, {
      fromVersionId: body.versionId,
      versionNumber: nextVer,
    });
    return c.json({ restoredId: newPubId, versionNumber: nextVer });
  });

  // --- Media Library (Cloudinary / Local Parity + D1 Metadata + Usage Checks) ---
  admin.get('/media', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin', 'Product Manager'] });
    if (auth instanceof Response) return auth;
    const { results } = await c.env.DB.prepare(
      `SELECT id, COALESCE(storage_key, r2_key) AS storage_key, storage_provider, cloudinary_public_id,
              url, mime_type, size_bytes, width, height, sha256, alt_text, focal_point, object_fit,
              mobile_r2_key, mobile_url, created_at, archived_at
       FROM media_assets
       WHERE COALESCE(storage_key, r2_key) NOT LIKE 'proofs/%' AND archived_at IS NULL
       ORDER BY created_at DESC`
    ).all<Record<string, unknown>>();
    return c.json({ assets: results });
  });

  admin.post('/media/upload', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin', 'Product Manager'] });
    if (auth instanceof Response) return auth;

    const formData = await c.req.formData().catch(() => null);
    const rawFile = formData?.get('file');
    if (!rawFile || typeof rawFile === 'string' || typeof (rawFile as unknown as Blob).arrayBuffer !== 'function') {
      return c.json({ error: 'Image file is required.' }, 400);
    }
    const file = rawFile as unknown as File;

    try {
      const asset = await uploadOrReplaceMedia(c.env, {
        file,
        altText: String(formData?.get('altText') || ''),
        focalPoint: String(formData?.get('focalPoint') || ''),
        objectFit: formData?.get('objectFit') === 'contain' ? 'contain' : 'cover',
        replaceMediaId: formData?.get('replaceMediaId') ? String(formData.get('replaceMediaId')) : undefined,
        actorUserId: auth.user.id,
        actorEmail: auth.user.email,
      });
      return c.json({ asset }, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Media upload failed' }, 400);
    }
  });

  admin.get('/media/:id/usages', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin', 'Product Manager'] });
    if (auth instanceof Response) return auth;
    const usages = await findMediaUsages(c.env, c.req.param('id'));
    return c.json({ usages });
  });

  admin.patch('/media/:id', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin', 'Product Manager'] });
    if (auth instanceof Response) return auth;
    const body = (await c.req.json().catch(() => ({}))) as {
      altText?: string;
      focalPoint?: string;
      objectFit?: 'cover' | 'contain';
    };
    try {
      const asset = await updateMediaMetadata(c.env, c.req.param('id'), body, auth.user.id, auth.user.email);
      return c.json({ asset });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Failed to update media metadata' }, 400);
    }
  });

  admin.delete('/media/:id', async (c) => {
    const auth = await requireAdmin(c, { ownerOnly: true });
    if (auth instanceof Response) return auth;
    const id = c.req.param('id');

    const usages = await findMediaUsages(c.env, id);
    if (usages.length > 0) {
      return c.json(
        {
          error: 'Cannot delete media asset still referenced by live or draft pages/products.',
          usages,
        },
        409
      );
    }

    try {
      await deleteMediaAsset(c.env, id, auth.user.id, auth.user.email);
      return c.json({ deleted: true });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Media asset not found' }, 404);
    }
  });

  // --- Feature Flags, Shipping Zones, Payment Methods & Security Logs ---
  admin.get('/settings', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin'] });
    if (auth instanceof Response) return auth;
    const { results: flags } = await c.env.DB.prepare(`SELECT * FROM feature_flags`).all();
    const { results: shippingZones } = await c.env.DB.prepare(`SELECT * FROM shipping_zones ORDER BY is_default ASC`).all();
    const { results: paymentMethods } = await c.env.DB.prepare(`SELECT * FROM payment_methods`).all();
    const ntfy = await readStoredNtfySettings(c.env);
    const ntfyMeta = getNtfyAdminMeta(c.env);
    const orderLimits = await readStoredOrderLimits(c.env);
    return c.json({ flags, shippingZones, paymentMethods, ntfy, ntfyMeta, orderLimits });
  });

  admin.put('/settings/feature-flags', async (c) => {
    const auth = await requireAdmin(c, { ownerOnly: true });
    if (auth instanceof Response) return auth;
    const body = (await c.req.json().catch(() => ({}))) as { flags?: Record<string, boolean> };
    if (!body.flags) return c.json({ error: 'Flags payload required.' }, 400);
    const now = nowUtcIso();
    for (const [key, enabled] of Object.entries(body.flags)) {
      await c.env.DB.prepare(
        `INSERT INTO feature_flags (key, enabled, updated_at, updated_by)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
      )
        .bind(key, enabled ? 1 : 0, now, auth.user.email)
        .run();
    }
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'feature_flags_updated', 'feature_flags', null, body.flags);
    return c.json({ ok: true });
  });

  admin.put('/settings/shipping', async (c) => {
    const auth = await requireAdmin(c, { ownerOnly: true });
    if (auth instanceof Response) return auth;
    const body = (await c.req.json().catch(() => ({}))) as {
      zones?: Array<{
        id: string;
        name: string;
        cityMatch: string | null;
        ratePaisa: number;
        estimatedDaysMin: number;
        estimatedDaysMax: number;
        estimateDisclaimer: string;
        isDefault: boolean;
        isActive: boolean;
      }>;
    };
    if (!Array.isArray(body.zones) || body.zones.length === 0) {
      return c.json({ error: 'At least one shipping zone is required.' }, 400);
    }

    for (const z of body.zones) {
      if (!z.name?.trim()) {
        return c.json({ error: 'Each shipping zone must have a name.' }, 400);
      }
      const ratePaisa = Number(z.ratePaisa);
      if (!Number.isFinite(ratePaisa) || ratePaisa < 0) {
        return c.json({ error: `Shipping zone "${z.name}" rate must be a finite non-negative number.` }, 400);
      }
      const rawMinDays = Number(z.estimatedDaysMin);
      const rawMaxDays = Number(z.estimatedDaysMax);
      if (!Number.isFinite(rawMinDays) || rawMinDays < 1 || !Number.isFinite(rawMaxDays) || rawMaxDays < rawMinDays) {
        return c.json({ error: `Shipping zone "${z.name}" estimated days must be valid positive numbers (max >= min).` }, 400);
      }
      const minDays = Math.round(rawMinDays);
      const maxDays = Math.round(rawMaxDays);
      await c.env.DB.prepare(
        `INSERT INTO shipping_zones (id, name, city_match, rate_paisa, estimated_days_min, estimated_days_max, estimate_disclaimer, is_default, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           city_match = excluded.city_match,
           rate_paisa = excluded.rate_paisa,
           estimated_days_min = excluded.estimated_days_min,
           estimated_days_max = excluded.estimated_days_max,
           estimate_disclaimer = excluded.estimate_disclaimer,
           is_default = excluded.is_default,
           is_active = excluded.is_active`
      )
        .bind(
          z.id || `zone-${randomHex(4)}`,
          z.name.trim(),
          z.cityMatch?.trim() || null,
          Math.round(ratePaisa),
          minDays,
          maxDays,
          z.estimateDisclaimer || 'Estimated delivery window (not guaranteed)',
          z.isDefault ? 1 : 0,
          z.isActive ? 1 : 0
        )
        .run();
    }
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'shipping_settings_updated', 'shipping_zones', null);
    return c.json({ ok: true });
  });

  admin.delete('/settings/shipping/:id', async (c) => {
    const auth = await requireAdmin(c, { ownerOnly: true });
    if (auth instanceof Response) return auth;
    const id = c.req.param('id');
    const target = await c.env.DB.prepare(`SELECT id, is_active FROM shipping_zones WHERE id = ?`)
      .bind(id)
      .first<{ id: string; is_active: number }>();
    if (!target) return c.json({ error: 'Shipping zone not found' }, 404);
    const activeCount = await c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM shipping_zones WHERE is_active = 1 AND id != ?`
    )
      .bind(id)
      .first<{ cnt: number }>();
    if (Number(target.is_active) === 1 && Number(activeCount?.cnt ?? 0) === 0) {
      return c.json({ error: 'At least one active shipping zone must remain.' }, 400);
    }
    await c.env.DB.prepare(`DELETE FROM shipping_zones WHERE id = ?`).bind(id).run();
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'shipping_zone_deleted', 'shipping_zone', id);
    return c.json({ deleted: true });
  });

  admin.put('/settings/payments', async (c) => {
    const auth = await requireAdmin(c, { ownerOnly: true });
    if (auth instanceof Response) return auth;
    const body = (await c.req.json().catch(() => ({}))) as {
      methods?: Array<{
        method: string;
        label: string;
        enabled: boolean;
        instructions: string;
        accountTitle: string;
        accountNumber: string;
        requiresProof: boolean;
      }>;
    };
    if (!Array.isArray(body.methods) || !body.methods.some((m) => m.enabled)) {
      return c.json({ error: 'At least one payment method must remain enabled.' }, 400);
    }
    for (const pm of body.methods) {
      await c.env.DB.prepare(
        `UPDATE payment_methods
         SET label = ?, enabled = ?, instructions = ?, account_title = ?, account_number = ?, requires_proof = ?
         WHERE method = ?`
      )
        .bind(pm.label, pm.enabled ? 1 : 0, pm.instructions, pm.accountTitle, pm.accountNumber, pm.requiresProof ? 1 : 0, pm.method)
        .run();
    }
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'payment_settings_updated', 'payment_methods', null);
    return c.json({ ok: true });
  });

  admin.put('/settings/ntfy', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Owner', 'Admin'] });
    if (auth instanceof Response) return auth;
    const body = (await c.req.json().catch(() => null)) as Partial<NtfySettings> | null;
    if (!body || typeof body !== 'object') {
      return c.json({ error: 'Notification settings payload required.' }, 400);
    }

    const isProd = c.env.APP_ENV === 'production';
    const meta = getNtfyAdminMeta(c.env);
    const normalized = normalizeNtfySettings(body);

    const validatedServer = validateNtfyServerUrl(normalized.serverUrl, isProd);
    if (!validatedServer) {
      return c.json(
        {
          error: isProd
            ? 'ntfy Server URL must be a valid public https:// URL.'
            : 'ntfy Server URL must be a valid http(s):// URL.',
        },
        400
      );
    }
    normalized.serverUrl = validatedServer;

    if (normalized.topic) {
      const validatedTopic = validateNtfyTopic(normalized.topic);
      if (!validatedTopic) {
        return c.json(
          { error: 'Topic must be 3-128 characters using only letters, numbers, hyphens (-), or underscores (_).' },
          400
        );
      }
      normalized.topic = validatedTopic;
    } else if (normalized.enabled && !meta.managedByEnvTopic) {
      return c.json(
        { error: 'Generate or enter a private topic name before enabling notifications.' },
        400
      );
    }

    if (normalized.adminOrdersUrl) {
      const validatedClick = validateNtfyClickUrl(normalized.adminOrdersUrl, !isProd);
      if (!validatedClick) {
        return c.json(
          {
            error: isProd
              ? 'Admin Panel Click URL must be a valid public https:// URL.'
              : 'Admin Panel Click URL must be a valid http(s):// URL.',
          },
          400
        );
      }
      normalized.adminOrdersUrl = validatedClick;
    }

    await saveStoredNtfySettings(c.env, normalized);
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'ntfy_settings_updated', 'ntfy_settings', null, {
      enabled: normalized.enabled,
      serverUrl: normalized.serverUrl,
      notifyOnNewOrder: normalized.notifyOnNewOrder,
      notifyOnCustomerCancel: normalized.notifyOnCustomerCancel,
      priority: normalized.priority,
      hasTopic: Boolean(normalized.topic),
      hasClickUrl: Boolean(normalized.adminOrdersUrl),
    });

    return c.json({ ok: true, ntfy: normalized, ntfyMeta: meta });
  });

  admin.put('/settings/order-limits', async (c) => {
    const auth = await requireAdmin(c, { ownerOnly: true });
    if (auth instanceof Response) return auth;
    const body = (await c.req.json().catch(() => null)) as Partial<OrderLimitsSettings> | null;
    if (!body || typeof body !== 'object') {
      return c.json({ error: 'Order limits payload is required.' }, 400);
    }
    const next = normalizeOrderLimits(body);
    await saveStoredOrderLimits(c.env, next);
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'order_limits_updated', 'order_limits', null, next as unknown as Record<string, unknown>);
    return c.json({ ok: true, orderLimits: next });
  });

  // --- Abuse Blocklist (Phones / IPs) ---
  admin.get('/security/blocklist', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Owner', 'Admin'] });
    if (auth instanceof Response) return auth;
    try {
      const { results } = await c.env.DB.prepare(
        `SELECT id, type, type AS kind, value, reason, created_by, created_at FROM abuse_blocklist ORDER BY created_at DESC LIMIT 200`
      ).all<Record<string, unknown>>();
      return c.json({ entries: results, tableReady: true });
    } catch {
      return c.json({ entries: [], tableReady: false });
    }
  });

  admin.post('/security/blocklist', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Owner', 'Admin'] });
    if (auth instanceof Response) return auth;
    const body = (await c.req.json().catch(() => ({}))) as {
      kind?: 'phone' | 'ip';
      type?: 'phone' | 'ip';
      phone?: string;
      ip?: string;
      value?: string;
      reason?: string;
    };
    const kind = (body.type ?? body.kind) === 'ip' ? 'ip' : 'phone';
    const rawVal = String(kind === 'ip' ? (body.ip ?? body.value ?? '') : (body.phone ?? body.value ?? '')).trim();
    if (!rawVal) {
      return c.json({ error: `Please provide a ${kind === 'ip' ? 'valid IP address' : 'Pakistani phone number'}.` }, 400);
    }
    let normalizedValue = rawVal;
    if (kind === 'phone') {
      const norm = normalizePakistaniPhone(rawVal);
      if (!/^03\d{9}$/.test(norm)) {
        return c.json({ error: 'Enter a valid Pakistani mobile number (e.g. 03XX-XXXXXXX).' }, 400);
      }
      normalizedValue = norm;
    } else {
      if (rawVal.length > 64 || !/^[0-9a-fA-F.:]+$/.test(rawVal)) {
        return c.json({ error: 'Enter a valid IPv4 or IPv6 address.' }, 400);
      }
    }
    const reason = String(body.reason || 'Blocked by store admin').trim().slice(0, 200);
    const id = `blk-${randomHex(6)}`;
    const now = nowUtcIso();
    try {
      await c.env.DB.prepare(
        `INSERT INTO abuse_blocklist (id, type, value, reason, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
        .bind(id, kind, normalizedValue, reason, auth.user.email, now)
        .run();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.toLowerCase().includes('unique')) {
        return c.json({ error: `This ${kind} is already blocked.` }, 409);
      }
      if (msg.toLowerCase().includes('no such table')) {
        return c.json({ error: 'Apply migration 0003_anti_abuse_and_limits.sql to enable the blocklist.' }, 503);
      }
      return c.json({ error: 'Could not add blocklist entry.' }, 500);
    }
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'abuse_blocklist_added', 'abuse_blocklist', id, {
      type: kind,
      value: normalizedValue,
      reason,
    });
    return c.json({ id, type: kind, kind, value: normalizedValue, reason, created_by: auth.user.email, created_at: now }, 201);
  });

  admin.delete('/security/blocklist/:id', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Owner', 'Admin'] });
    if (auth instanceof Response) return auth;
    const id = c.req.param('id');
    try {
      await c.env.DB.prepare(`DELETE FROM abuse_blocklist WHERE id = ?`).bind(id).run();
    } catch {
      return c.json({ error: 'Blocklist table is not ready yet.' }, 503);
    }
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'abuse_blocklist_removed', 'abuse_blocklist', id);
    return c.json({ deleted: true });
  });

  admin.post('/notifications/ntfy/test', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Owner', 'Admin'] });
    if (auth instanceof Response) return auth;
    const body = (await c.req.json().catch(() => ({}))) as Partial<NtfySettings>;
    const overrides: Partial<NtfySettings> = {};
    if (typeof body.serverUrl === 'string' && body.serverUrl.trim()) {
      overrides.serverUrl = body.serverUrl.trim();
    }
    if (typeof body.topic === 'string' && body.topic.trim()) {
      overrides.topic = body.topic.trim();
    }
    if (typeof body.adminOrdersUrl === 'string') {
      overrides.adminOrdersUrl = body.adminOrdersUrl.trim();
    }
    if (body.priority === 'default' || body.priority === 'high' || body.priority === 'urgent') {
      overrides.priority = body.priority;
    }

    const result = await sendNtfyMessage(c.env, {
      title: 'ETHEREAL - Test Notification',
      body: 'ntfy is connected! Order alerts will arrive here.',
      priority: overrides.priority ?? 'high',
      tags: 'white_check_mark,package',
      overrideSettings: Object.keys(overrides).length > 0 ? overrides : undefined,
    });

    if (!result.ok) {
      return c.json({ ok: false, error: result.error || 'Failed to deliver test notification.', status: result.status }, 502);
    }
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'ntfy_test_sent', 'ntfy_settings', null);
    return c.json({ ok: true, status: result.status });
  });

  admin.get('/security/audit-logs', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin'] });
    if (auth instanceof Response) return auth;
    const q = (c.req.query('q') || '').trim().toLowerCase();
    const action = (c.req.query('action') || '').trim();
    const page = Math.max(1, Number(c.req.query('page') || 1));
    const pageSize = Math.min(200, Math.max(1, Number(c.req.query('pageSize') || 50)));
    const offset = (page - 1) * pageSize;

    const where: string[] = [];
    const params: unknown[] = [];
    if (q) {
      where.push(`(LOWER(actor_email) LIKE ? OR LOWER(action) LIKE ? OR LOWER(COALESCE(target_type, '')) LIKE ? OR LOWER(COALESCE(target_id, '')) LIKE ?)`);
      params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
    }
    if (action) {
      where.push(`action = ?`);
      params.push(action);
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const countRow = await c.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM audit_logs ${whereSql}`)
      .bind(...params)
      .first<{ cnt: number }>();
    const { results } = await c.env.DB.prepare(
      `SELECT * FROM audit_logs ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`
    )
      .bind(...params, pageSize, offset)
      .all();
    const { results: actionRows } = await c.env.DB.prepare(
      `SELECT DISTINCT action FROM audit_logs ORDER BY action ASC LIMIT 200`
    ).all<{ action: string }>();

    return c.json({
      logs: results,
      total: Number(countRow?.cnt ?? 0),
      page,
      pageSize,
      actions: actionRows.map((r) => r.action),
    });
  });

  admin.get('/security/staff', async (c) => {
    const auth = await requireAdmin(c, { ownerOnly: true });
    if (auth instanceof Response) return auth;
    const flag = await c.env.DB.prepare(
      `SELECT enabled FROM feature_flags WHERE key = 'staffManagementEnabled'`
    ).first<{ enabled: number }>();
    const { results } = await c.env.DB.prepare(
      `SELECT id, email, display_name, role, totp_enabled, is_active, created_at FROM admin_users ORDER BY created_at ASC`
    ).all();
    return c.json({ enabled: Number(flag?.enabled ?? 0) === 1, users: results });
  });

  admin.post('/security/staff', async (c) => {
    const auth = await requireAdmin(c, { ownerOnly: true, requireReauth: true });
    if (auth instanceof Response) return auth;
    const flag = await c.env.DB.prepare(
      `SELECT enabled FROM feature_flags WHERE key = 'staffManagementEnabled'`
    ).first<{ enabled: number }>();
    if (!flag || Number(flag.enabled) !== 1) {
      return c.json({ error: 'Staff management is disabled. Enable staffManagementEnabled in Feature Management first.' }, 403);
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      email?: string;
      displayName?: string;
      role?: AdminRole;
      password?: string;
    };
    if (!body.email?.includes('@') || !body.password || body.password.length < 10) {
      return c.json({ error: 'Valid email and 10+ character password required.' }, 400);
    }
    const assignedRole: AdminRole =
      body.role && ['Admin', 'Product Manager', 'Order Manager'].includes(body.role)
        ? body.role
        : 'Order Manager';
    const { hash, salt } = await pbkdf2Hash(body.password);
    const id = `usr-${randomHex(6)}`;
    const now = nowUtcIso();
    try {
      await c.env.DB.prepare(
        `INSERT INTO admin_users (id, email, display_name, role, password_hash, password_salt, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
      )
        .bind(id, body.email.trim().toLowerCase(), body.displayName?.trim() || 'Staff', assignedRole, hash, salt, now, now)
        .run();
    } catch {
      return c.json({ error: 'An account with this email already exists.' }, 409);
    }
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'staff_user_created', 'admin_user', id, { role: assignedRole });
    return c.json({ id }, 201);
  });

  const handleStaffPatch = async (c: Context<{ Bindings: Env }, '/security/staff/:id' | '/staff/:id'>) => {
    const auth = await requireAdmin(c, { ownerOnly: true, requireReauth: true });
    if (auth instanceof Response) return auth;
    const id = c.req.param('id');
    const existing = await c.env.DB.prepare(
      `SELECT id, email, display_name, role, is_active FROM admin_users WHERE id = ?`
    )
      .bind(id)
      .first<{ id: string; email: string; display_name: string; role: AdminRole; is_active: number }>();
    if (!existing) return c.json({ error: 'Staff account not found' }, 404);

    const body = (await c.req.json().catch(() => ({}))) as {
      displayName?: string;
      role?: AdminRole;
      isActive?: boolean;
      password?: string;
    };

    if (existing.id === auth.user.id && body.isActive === false) {
      return c.json({ error: 'You cannot deactivate your own active Owner account.' }, 400);
    }
    if (existing.role === 'Owner' && body.role && body.role !== 'Owner') {
      return c.json({ error: 'The Owner role cannot be downgraded.' }, 400);
    }

    const nextName = body.displayName !== undefined ? body.displayName.trim() || existing.display_name : existing.display_name;
    const nextRole: AdminRole =
      existing.role === 'Owner'
        ? 'Owner'
        : body.role && ['Admin', 'Product Manager', 'Order Manager'].includes(body.role)
          ? body.role
          : existing.role;
    const nextActive = body.isActive !== undefined ? (body.isActive ? 1 : 0) : existing.is_active;
    const now = nowUtcIso();

    const stmts: D1PreparedStatement[] = [];
    if (body.password && body.password.trim().length > 0) {
      if (body.password.trim().length < 10) {
        return c.json({ error: 'Replacement password must be at least 10 characters.' }, 400);
      }
      const { hash, salt } = await pbkdf2Hash(body.password.trim());
      stmts.push(
        c.env.DB.prepare(
          `UPDATE admin_users SET display_name = ?, role = ?, is_active = ?, password_hash = ?, password_salt = ?, updated_at = ? WHERE id = ?`
        ).bind(nextName, nextRole, nextActive, hash, salt, now, id)
      );
      stmts.push(c.env.DB.prepare(`DELETE FROM admin_sessions WHERE user_id = ?`).bind(id));
    } else {
      stmts.push(
        c.env.DB.prepare(
          `UPDATE admin_users SET display_name = ?, role = ?, is_active = ?, updated_at = ? WHERE id = ?`
        ).bind(nextName, nextRole, nextActive, now, id)
      );
      if (nextActive === 0) {
        stmts.push(c.env.DB.prepare(`DELETE FROM admin_sessions WHERE user_id = ?`).bind(id));
      }
    }

    await c.env.DB.batch(stmts);
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'staff_user_updated', 'admin_user', id, {
      role: nextRole,
      isActive: nextActive === 1,
      passwordReset: Boolean(body.password && body.password.trim().length >= 10),
    });
    return c.json({ ok: true });
  };

  const handleStaffDelete = async (c: Context<{ Bindings: Env }, '/security/staff/:id' | '/staff/:id'>) => {
    const auth = await requireAdmin(c, { ownerOnly: true, requireReauth: true });
    if (auth instanceof Response) return auth;
    const id = c.req.param('id');
    if (id === auth.user.id) {
      return c.json({ error: 'You cannot delete your own account.' }, 400);
    }
    const existing = await c.env.DB.prepare(
      `SELECT id, email, role FROM admin_users WHERE id = ?`
    )
      .bind(id)
      .first<{ id: string; email: string; role: AdminRole }>();
    if (!existing) return c.json({ error: 'Staff account not found' }, 404);
    if (existing.role === 'Owner') {
      return c.json({ error: 'Owner accounts cannot be deleted.' }, 400);
    }
    await c.env.DB.batch([
      c.env.DB.prepare(`DELETE FROM admin_sessions WHERE user_id = ?`).bind(id),
      c.env.DB.prepare(`DELETE FROM admin_users WHERE id = ?`).bind(id),
    ]);
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'staff_user_deleted', 'admin_user', id, {
      email: existing.email,
      role: existing.role,
    });
    return c.json({ deleted: true });
  };

  admin.patch('/security/staff/:id', handleStaffPatch);
  admin.delete('/security/staff/:id', handleStaffDelete);
  admin.patch('/staff/:id', handleStaffPatch);
  admin.delete('/staff/:id', handleStaffDelete);

  // --- Storage, Retention Engine & Backups/Restore ---
  admin.get('/storage', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin'] });
    if (auth instanceof Response) return auth;
    const report = await getStorageReport(c.env);
    return c.json({ storage: report });
  });

  admin.get('/retention/runs', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin'] });
    if (auth instanceof Response) return auth;
    const { results: runs } = await c.env.DB.prepare(
      `SELECT * FROM retention_runs ORDER BY started_at DESC LIMIT 30`
    ).all();
    const { results: openHolds } = await c.env.DB.prepare(
      `SELECT oh.*, o.order_number, o.received_at, o.retention_eligible_at, o.payment_status
       FROM order_holds oh
       JOIN orders o ON o.id = oh.order_id
       WHERE oh.resolved_at IS NULL
       ORDER BY oh.created_at DESC`
    ).all();
    return c.json({ runs, openHolds });
  });

  admin.post('/retention/dry-run', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin'] });
    if (auth instanceof Response) return auth;
    const result = await runRetentionEngine(c.env, { dryRun: true, mode: 'dry_run' });
    return c.json({ result });
  });

  admin.post('/retention/run', async (c) => {
    const auth = await requireAdmin(c, { ownerOnly: true, requireReauth: true });
    if (auth instanceof Response) return auth;
    const result = await runRetentionEngine(c.env, { dryRun: false, mode: 'manual' });
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'retention_manual_run', 'retention_run', result.runId, {
      deletedOrdersCount: result.deletedOrdersCount,
      skippedHoldsCount: result.skippedHoldsCount,
    });
    return c.json({ result });
  });

  admin.get('/backups', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin'] });
    if (auth instanceof Response) return auth;
    const { results: backups } = await c.env.DB.prepare(
      `SELECT * FROM backup_runs ORDER BY created_at DESC LIMIT 20`
    ).all();
    return c.json({
      backups,
      policyNote:
        'Rolling backup retention is capped at 7 days for snapshots containing retained order/customer records. D1 Time Travel (provider point-in-time recovery) is separate and not a substitute for encrypted rolling backups + purge-manifest replay.',
    });
  });

  admin.post('/backups/create', async (c) => {
    const auth = await requireAdmin(c, { ownerOnly: true });
    if (auth instanceof Response) return auth;
    const backup = await createEncryptedBackup(c.env, {
      backupType: 'manual',
      createdBy: auth.user.email,
    });
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'backup_created', 'backup_run', backup.id);
    return c.json({ backup }, 201);
  });

  admin.get('/backups/export-sanitized', async (c) => {
    const auth = await requireAdmin(c, { ownerOnly: true });
    if (auth instanceof Response) return auth;
    const data = await buildSanitizedOwnerExport(c.env);
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'owner_backup_exported', 'backup', null);
    return new Response(JSON.stringify(data, null, 2), {
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'content-disposition': `attachment; filename="ethereal-owner-export-${nowUtcIso().slice(0, 10)}.json"`,
      },
    });
  });

  admin.post('/backups/:id/restore', async (c) => {
    const auth = await requireAdmin(c, { ownerOnly: true, requireReauth: true });
    if (auth instanceof Response) return auth;
    const body = (await c.req.json().catch(() => ({}))) as { confirmOverwrite?: boolean };
    if (!body.confirmOverwrite) {
      return c.json({ error: 'Explicit owner confirmation is required before restoring a backup.' }, 400);
    }
    try {
      const outcome = await restoreFromBackup(c.env, c.req.param('id'), auth.user.id, auth.user.email);
      return c.json({ outcome });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Restore failed' }, 400);
    }
  });

  admin.delete('/backups/:id', async (c) => {
    const auth = await requireAdmin(c, { ownerOnly: true, requireReauth: true });
    if (auth instanceof Response) return auth;
    try {
      await deleteBackupRun(c.env, c.req.param('id'), auth.user.id, auth.user.email);
      return c.json({ deleted: true });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Backup not found' }, 404);
    }
  });

  return admin;
}
