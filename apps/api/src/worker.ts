import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { nowUtcIso } from '@ethereal/shared';
import type { Env } from './types.js';
import { ensureSeeded } from './seed.js';
import { getSiteBundle, listProducts } from './services/catalog.js';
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

export function createApiApp() {
  const app = new Hono<{ Bindings: Env }>();

  app.use('*', async (c, next) => {
    const allowed = (c.env.ALLOWED_ORIGINS || 'http://localhost:3000')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const corsMiddleware = cors({
      origin: (origin) => {
        if (!origin) return allowed[0] || '';
        if (allowed.includes(origin) || origin.endsWith('.run.app') || origin.endsWith('.pages.dev')) {
          return origin;
        }
        return '';
      },
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Idempotency-Key'],
      credentials: true,
    });
    return corsMiddleware(c, next);
  });

  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    c.header('X-Frame-Options', 'SAMEORIGIN');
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

  // Public R2 media object delivery route (strictly blocks private proofs/)
  app.get('/api/media/object/*', async (c) => {
    await ensureSeeded(c.env);
    const rawKey = c.req.path.replace(/^\/api\/media\/object\//, '');
    const key = decodeURIComponent(rawKey);
    if (!key || key.includes('..') || key.startsWith('proofs/')) {
      return c.json({ error: 'Not found' }, 404);
    }

    const obj = await c.env.MEDIA_BUCKET.get(key);
    if (!obj) {
      return c.json({ error: 'Asset not found' }, 404);
    }

    const headers = new Headers();
    obj.writeHttpMetadata(headers);
    if (!headers.get('content-type')) {
      if (key.endsWith('.svg')) headers.set('content-type', 'image/svg+xml');
      else if (key.endsWith('.png')) headers.set('content-type', 'image/png');
      else if (key.endsWith('.webp')) headers.set('content-type', 'image/webp');
      else if (key.endsWith('.jpg') || key.endsWith('.jpeg')) headers.set('content-type', 'image/jpeg');
    }
    headers.set('cache-control', 'public, max-age=3600');
    return new Response(obj.body, { headers });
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
    return c.json({ bundle, products });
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

  // Public sitemap.xml and robots.txt for SEO
  app.get('/api/storefront/sitemap.xml', async (c) => {
    await ensureSeeded(c.env);
    const bundle = await getSiteBundle(c.env, 'published');
    const products = await listProducts(c.env, { includeNonPublished: false });
    const origin = c.req.query('origin') || 'https://ethereal-storefront.pages.dev';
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
${urls.map((u) => `  <url><loc>${origin}${u}</loc></url>`).join('\n')}
</urlset>`;
    return new Response(xml, { headers: { 'content-type': 'application/xml; charset=utf-8' } });
  });

  app.get('/api/storefront/robots.txt', (c) => {
    const origin = c.req.query('origin') || 'https://ethereal-storefront.pages.dev';
    const text = `User-agent: *\nAllow: /\nDisallow: /checkout\nDisallow: /order-confirmed\nSitemap: ${origin}/api/storefront/sitemap.xml\n`;
    return new Response(text, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
  });

  // Mount Admin API routes under /api/admin/*
  app.route('/api/admin', createAdminRoutes());

  return app;
}

const app = createApiApp();

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    return app.fetch(request, env, ctx);
  },
  async scheduled(_controller: ScheduledController, env: Env, _ctx: ExecutionContext) {
    // 1. Run exact 30-day retention purge from received_at (with hold exemptions)
    await runRetentionEngine(env, { dryRun: false, mode: 'scheduled' });
    // 2. Run encrypted rolling 7-day daily backup + expired snapshot cleanup
    await createEncryptedBackup(env, { backupType: 'auto', createdBy: 'cron_scheduler' });
  },
};
