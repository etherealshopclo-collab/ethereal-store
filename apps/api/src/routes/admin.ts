import { Hono } from 'hono';
import {
  getKarachiDateKey,
  nowUtcIso,
  type AdminRole,
  type NtfySettings,
  type OrderFulfilmentStatus,
  type PaymentStatus,
  type SiteBundle,
} from '@ethereal/shared';
import type { Env } from '../types.js';
import { listProducts } from '../services/catalog.js';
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
  deleteMediaAsset,
  findMediaUsages,
  getStorageReport,
  restoreFromBackup,
  uploadOrReplaceMedia,
} from '../services/storage-backup.js';
import { getPrivateObject } from '../services/b2-s3.js';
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

    const { results: bestsellers } = await c.env.DB.prepare(
      `SELECT * FROM product_aggregates ORDER BY units_sold DESC LIMIT 8`
    ).all<Record<string, unknown>>();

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
    const id = `prod-${randomHex(6)}`;
    const slug = slugify(body.slug || body.name);
    const sku = (body.sku || `ETH-${randomHex(3).toUpperCase()}`).trim();
    const now = nowUtcIso();
    const status = body.status || 'draft';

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
        Math.max(0, Math.round(Number(body.pricePaisa ?? 0))),
        body.salePricePaisa !== null && body.salePricePaisa !== undefined
          ? Math.max(0, Math.round(Number(body.salePricePaisa)))
          : null,
        body.costPaisa !== null && body.costPaisa !== undefined
          ? Math.max(0, Math.round(Number(body.costPaisa)))
          : null,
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
          Math.max(0, Math.round(Number(v.stock ?? 0))),
          Math.max(0, Math.round(Number(v.lowStockThreshold ?? 5))),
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
        Math.max(0, Math.round(Number(body.pricePaisa ?? 0))),
        body.salePricePaisa !== null && body.salePricePaisa !== undefined
          ? Math.max(0, Math.round(Number(body.salePricePaisa)))
          : null,
        body.costPaisa !== null && body.costPaisa !== undefined
          ? Math.max(0, Math.round(Number(body.costPaisa)))
          : null,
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
              Math.max(0, Math.round(Number(v.stock ?? 0))),
              Math.max(0, Math.round(Number(v.lowStockThreshold ?? 5))),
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
              Math.max(0, Math.round(Number(v.stock ?? 0))),
              Math.max(0, Math.round(Number(v.lowStockThreshold ?? 5))),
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

    // Archive rather than hard-delete when referenced in retained orders or aggregates
    const orderRef = await c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM order_items WHERE product_id = ?`
    )
      .bind(id)
      .first<{ cnt: number }>();

    if (Number(orderRef?.cnt ?? 0) > 0) {
      await c.env.DB.prepare(`UPDATE products SET status = 'archived', is_featured = 0, updated_at = ? WHERE id = ?`)
        .bind(nowUtcIso(), id)
        .run();
      await recordAuditLog(c.env, auth.user.id, auth.user.email, 'product_archived', 'product', id);
      return c.json({ archived: true, reason: 'Archived because historical order records reference this product.' });
    }

    await c.env.DB.prepare(`UPDATE products SET status = 'archived', is_featured = 0, updated_at = ? WHERE id = ?`)
      .bind(nowUtcIso(), id)
      .run();
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'product_archived', 'product', id);
    return c.json({ archived: true });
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
      if (!Number.isFinite(pricePkr) || pricePkr < 0) errors.push('Invalid price_pkr');
      if (sku && (skuSet.has(sku.toLowerCase()) || seenInFile.has(sku.toLowerCase()))) {
        errors.push(`Duplicate SKU "${sku}" (no silent overwrite allowed)`);
      }
      if (slug && slugSet.has(slug.toLowerCase())) {
        errors.push(`Duplicate slug "${slug}"`);
      }
      if (sku) seenInFile.add(sku.toLowerCase());
      return {
        rowIndex: idx + 1,
        name,
        sku,
        slug,
        pricePkr: Number.isFinite(pricePkr) ? pricePkr : 0,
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
      rows?: Array<{ name: string; sku: string; slug?: string; pricePkr: number; status?: 'draft' | 'published' }>;
    };
    const rows = Array.isArray(body.rows) ? body.rows : [];
    const now = nowUtcIso();
    let importedCount = 0;

    for (const row of rows) {
      if (!row.name?.trim() || !row.sku?.trim() || !Number.isFinite(row.pricePkr) || row.pricePkr < 0) continue;
      const dup = await c.env.DB.prepare(`SELECT id FROM products WHERE LOWER(sku) = LOWER(?)`)
        .bind(row.sku.trim())
        .first<{ id: string }>();
      if (dup) continue; // never silently overwrite

      const id = `prod-${randomHex(6)}`;
      const slug = slugify(row.slug || row.name);
      await c.env.DB.batch([
        c.env.DB.prepare(
          `INSERT INTO products (id, name, slug, description, price_paisa, sku, status, specs_json, created_at, updated_at)
           VALUES (?, ?, ?, '', ?, ?, ?, '["240 GSM Premium Cotton","Oversized / Boxy Fit"]', ?, ?)`
        ).bind(id, row.name.trim(), slug, Math.round(row.pricePkr * 100), row.sku.trim(), row.status || 'draft', now, now),
        c.env.DB.prepare(
          `INSERT INTO product_variants (id, product_id, size, sku, stock, low_stock_threshold, is_active)
           VALUES (?, ?, 'M', ?, 10, 5, 1)`
        ).bind(`var-${randomHex(6)}`, id, `${row.sku.trim()}-M`),
      ]);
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
    const id = `rev-${randomHex(6)}`;
    const rating = Math.min(5, Math.max(1, Math.round(Number(body.rating ?? 5))));
    await c.env.DB.prepare(
      `INSERT INTO product_reviews (id, product_id, reviewer_name, rating, comment, verified_purchase, is_approved, created_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)`
    )
      .bind(id, body.productId, body.reviewerName.trim(), rating, body.comment.trim(), body.isApproved ? 1 : 0, nowUtcIso())
      .run();
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'review_created', 'product_review', id);
    return c.json({ id }, 201);
  });

  admin.patch('/reviews/:id', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin', 'Product Manager'] });
    if (auth instanceof Response) return auth;
    const id = c.req.param('id');
    const body = (await c.req.json().catch(() => ({}))) as { isApproved?: boolean };
    await c.env.DB.prepare(`UPDATE product_reviews SET is_approved = ? WHERE id = ?`)
      .bind(body.isApproved ? 1 : 0, id)
      .run();
    return c.json({ ok: true });
  });

  admin.delete('/reviews/:id', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin', 'Product Manager'] });
    if (auth instanceof Response) return auth;
    await c.env.DB.prepare(`DELETE FROM product_reviews WHERE id = ?`).bind(c.req.param('id')).run();
    return c.json({ ok: true });
  });

  // --- Categories (Backend-Enforced Feature Flag) ---
  admin.get('/categories', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin', 'Product Manager'] });
    if (auth instanceof Response) return auth;
    const flag = await c.env.DB.prepare(`SELECT enabled FROM feature_flags WHERE key = 'categoriesEnabled'`).first<{
      enabled: number;
    }>();
    const { results } = await c.env.DB.prepare(`SELECT * FROM categories ORDER BY sort_order ASC`).all();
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
    const body = (await c.req.json().catch(() => ({}))) as { name?: string; description?: string };
    if (!body.name?.trim()) return c.json({ error: 'Category name is required.' }, 400);
    const id = `cat-${randomHex(6)}`;
    await c.env.DB.prepare(
      `INSERT INTO categories (id, name, slug, description, is_active, sort_order, created_at) VALUES (?, ?, ?, ?, 1, 0, ?)`
    )
      .bind(id, body.name.trim(), slugify(body.name), body.description ?? '', nowUtcIso())
      .run();
    return c.json({ id }, 201);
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
    const page = Math.max(1, Number(c.req.query('page') || 1));
    const pageSize = 25;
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
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';

    const countRow = await c.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM orders o ${whereSql}`)
      .bind(...params)
      .first<{ cnt: number }>();

    const { results: idRows } = await c.env.DB.prepare(
      `SELECT o.id FROM orders o ${whereSql} ORDER BY o.received_at DESC LIMIT ? OFFSET ?`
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
    const stmts: D1PreparedStatement[] = [
      c.env.DB.prepare(
        `UPDATE orders
         SET fulfilment_status = ?,
             cancellation_reason = CASE WHEN ? = 'Cancelled' THEN COALESCE(?, cancellation_reason) ELSE cancellation_reason END,
             delivered_at = CASE WHEN ? = 'Delivered' THEN COALESCE(delivered_at, ?) ELSE delivered_at END
         WHERE id = ?`
      ).bind(nextStatus, nextStatus, body.reason?.trim() || 'Cancelled by owner', nextStatus, now, id),
    ];

    if (nextStatus === 'Cancelled' && order.fulfilmentStatus !== 'Cancelled') {
      for (const item of order.items) {
        if (item.variantId && item.productId) {
          stmts.push(
            c.env.DB.prepare(
              `UPDATE product_variants SET stock = stock + ?, sold_count = MAX(0, sold_count - ?) WHERE id = ?`
            ).bind(item.quantity, item.quantity, item.variantId)
          );
          stmts.push(
            c.env.DB.prepare(
              `INSERT INTO stock_movements (id, variant_id, product_id, delta, reason, actor, reference_id, created_at)
               VALUES (?, ?, ?, ?, 'admin_cancel', ?, ?, ?)`
            ).bind(`sm-${randomHex(8)}`, item.variantId, item.productId, item.quantity, auth.user.email, id, now)
          );
        }
      }
      stmts.push(
        c.env.DB.prepare(
          `UPDATE daily_aggregates SET cancelled_count = cancelled_count + 1, updated_at = ? WHERE date_karachi = ?`
        ).bind(now, getKarachiDateKey(order.receivedAt))
      );
    }

    await c.env.DB.batch(stmts);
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
    if (deltaPaisa !== 0) {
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

  // --- Retained Customers & Newsletter ---
  admin.get('/customers', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin', 'Order Manager'] });
    if (auth instanceof Response) return auth;
    const { results } = await c.env.DB.prepare(
      `SELECT c.*, COUNT(o.id) AS active_orders_count, COALESCE(SUM(o.total_paisa), 0) AS total_spent_paisa
       FROM customers c
       LEFT JOIN orders o ON o.customer_id = c.id
       GROUP BY c.id
       ORDER BY c.updated_at DESC
       LIMIT 200`
    ).all();
    return c.json({
      customers: results,
      retentionNotice:
        'Guest checkout profiles are retained only while linked to an active order within its 30-day receipt retention window (or active hold).',
    });
  });

  admin.get('/marketing/subscribers', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin'] });
    if (auth instanceof Response) return auth;
    const { results } = await c.env.DB.prepare(
      `SELECT * FROM newsletter_subscribers ORDER BY subscribed_at DESC LIMIT 300`
    ).all();
    return c.json({ subscribers: results });
  });

  admin.post('/marketing/subscribers/:id/unsubscribe', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin'] });
    if (auth instanceof Response) return auth;
    await c.env.DB.prepare(`UPDATE newsletter_subscribers SET status = 'unsubscribed', unsubscribed_at = ? WHERE id = ?`)
      .bind(nowUtcIso(), c.req.param('id'))
      .run();
    return c.json({ ok: true });
  });

  // --- Coupons / Promotions ---
  admin.get('/coupons', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin'] });
    if (auth instanceof Response) return auth;
    const { results } = await c.env.DB.prepare(`SELECT * FROM coupons ORDER BY created_at DESC`).all();
    return c.json({ coupons: results });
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
      expiresAt?: string | null;
      isActive?: boolean;
    };
    const code = (body.code || '').trim().toUpperCase();
    if (!code) return c.json({ error: 'Coupon code is required.' }, 400);
    const discountType = body.discountType || 'percentage';
    if (!['percentage', 'fixed', 'free_shipping'].includes(discountType)) {
      return c.json({ error: 'Invalid discount type.' }, 400);
    }
    const discountValue = Math.max(0, Math.round(Number(body.discountValue ?? 0)));
    if (discountType === 'percentage' && (discountValue <= 0 || discountValue > 100)) {
      return c.json({ error: 'Percentage coupon value must be between 1 and 100.' }, 400);
    }
    if (discountType === 'fixed' && discountValue <= 0) {
      return c.json({ error: 'Fixed discount coupon amount must be positive.' }, 400);
    }
    if (body.expiresAt && Number.isNaN(Date.parse(body.expiresAt))) {
      return c.json({ error: 'Invalid coupon expiry timestamp.' }, 400);
    }

    const id = `cpn-${randomHex(6)}`;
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
          Math.max(0, Math.round(Number(body.minSpendPaisa ?? 0))),
          body.maxUses !== null && body.maxUses !== undefined ? Math.max(1, Math.round(Number(body.maxUses))) : null,
          body.expiresAt || null,
          body.isActive === false ? 0 : 1,
          nowUtcIso()
        )
        .run();
    } catch {
      return c.json({ error: 'Coupon code already exists.' }, 409);
    }
    await recordAuditLog(c.env, auth.user.id, auth.user.email, 'coupon_created', 'coupon', id, { code });
    return c.json({ id }, 201);
  });

  admin.patch('/coupons/:id', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin'] });
    if (auth instanceof Response) return auth;
    const body = (await c.req.json().catch(() => ({}))) as { isActive?: boolean };
    await c.env.DB.prepare(`UPDATE coupons SET is_active = ? WHERE id = ?`)
      .bind(body.isActive ? 1 : 0, c.req.param('id'))
      .run();
    return c.json({ ok: true });
  });

  admin.delete('/coupons/:id', async (c) => {
    const auth = await requireAdmin(c, { allowedRoles: ['Admin'] });
    if (auth instanceof Response) return auth;
    await c.env.DB.prepare(`DELETE FROM coupons WHERE id = ?`).bind(c.req.param('id')).run();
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
    const body = (await c.req.json().catch(() => null)) as { bundle?: SiteBundle; note?: string } | null;
    if (!body?.bundle) return c.json({ error: 'Site bundle payload is required.' }, 400);

    const now = nowUtcIso();
    const draftRow = await c.env.DB.prepare(
      `SELECT id, version_number FROM site_versions WHERE status = 'draft' ORDER BY version_number DESC LIMIT 1`
    ).first<{ id: string; version_number: number }>();

    const existingNtfy = body.bundle.ntfy ? undefined : await readStoredNtfySettings(c.env);
    const nextBundle: SiteBundle = {
      ...body.bundle,
      ...(body.bundle.ntfy ? {} : { ntfy: existingNtfy }),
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

    const draftBundle = JSON.parse(String(draftRow.bundle_json)) as SiteBundle;
    const pubBundle: SiteBundle = {
      ...draftBundle,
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
    return c.json({ flags, shippingZones, paymentMethods, ntfy, ntfyMeta });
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
      const minDays = Math.max(1, Math.round(Number(z.estimatedDaysMin)));
      const maxDays = Math.max(minDays, Math.round(Number(z.estimatedDaysMax)));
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
          Math.max(0, Math.round(Number(z.ratePaisa))),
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
      const validatedClick = validateNtfyClickUrl(normalized.adminOrdersUrl);
      if (!validatedClick) {
        return c.json(
          { error: 'Admin Panel Click URL must be a valid public https:// URL.' },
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
      title: 'ETHEREAL — Test Notification',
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
    const { results } = await c.env.DB.prepare(`SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 120`).all();
    return c.json({ logs: results });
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

  return admin;
}
