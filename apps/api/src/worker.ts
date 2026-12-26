import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { nowUtcIso, toPublicOrderLimits } from '@ethereal/shared';
import type { Env } from './types.js';
import { ensureSeeded } from './seed.js';
import { getSiteBundle, getStorefrontBootstrapData, listProducts } from './services/catalog.js';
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

const BOOTSTRAP_EDGE_CACHE_QUERY = '?v=edge1';
const BOOTSTRAP_CACHE_CONTROL = 'public, max-age=30, s-maxage=60, stale-while-revalidate=300';

function getSafeEdgeCache(): Cache | undefined {
  try {
    return typeof caches !== 'undefined'
      ? (caches as unknown as { default?: Cache }).default
      : undefined;
  } catch {
    return undefined;
  }
}

export function getBootstrapCacheKey(requestUrl: string): Request {
  const url = new URL(requestUrl);
  return new Request(`${url.origin}/api/storefront/bootstrap${BOOTSTRAP_EDGE_CACHE_QUERY}`, {
    method: 'GET',
  });
}

export async function invalidateStorefrontBootstrapCache(requestUrl: string): Promise<void> {
  const edgeCache = getSafeEdgeCache();
  if (!edgeCache) return;
  try {
    await edgeCache.delete(getBootstrapCacheKey(requestUrl));
  } catch {
    // Non-blocking best-effort purge
  }
}

function computeWeakEtag(payload: string): string {
  let hash = 2166136261;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const unsigned = (hash >>> 0).toString(16);
  return `W/"${payload.length.toString(16)}-${unsigned}"`;
}

function ifNoneMatchMatches(headerVal: string | undefined, etag: string): boolean {
  if (!headerVal) return false;
  const trimmed = headerVal.trim();
  if (trimmed === '*') return true;
  const normalize = (tag: string) => tag.trim().replace(/^W\//i, '');
  const target = normalize(etag);
  return trimmed.split(',').some((candidate) => normalize(candidate) === target);
}

function applyPerRequestCorsHeaders(headers: Headers, env: Env, origin: string | undefined): void {
  headers.delete('Access-Control-Allow-Origin');
  headers.delete('Access-Control-Allow-Credentials');
  const allowedOrigin = resolveAllowedOrigin(env, origin);
  if (allowedOrigin) {
    headers.set('Access-Control-Allow-Origin', allowedOrigin);
    headers.set('Access-Control-Allow-Credentials', 'true');
  }
  headers.set('Vary', 'Origin');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
}

function matchesPagesPreviewSubdomain(normalizedOrigin: string, allowedEntry: string): boolean {
  let candidateUrl: URL;
  let allowedUrl: URL;
  try {
    candidateUrl = new URL(normalizedOrigin);
    allowedUrl = new URL(allowedEntry);
  } catch {
    return false;
  }
  if (candidateUrl.protocol !== 'https:' || allowedUrl.protocol !== 'https:') return false;
  if (!allowedUrl.hostname.endsWith('.pages.dev')) return false;
  const suffix = `.${allowedUrl.hostname}`;
  if (!candidateUrl.hostname.endsWith(suffix)) return false;
  const previewLabel = candidateUrl.hostname.slice(0, -suffix.length);
  return /^[a-z0-9-]+$/i.test(previewLabel) && previewLabel.length > 0;
}

export function resolveAllowedOrigin(env: Env, origin: string | undefined): string {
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
  if (allowed.some((entry) => matchesPagesPreviewSubdomain(normalized, entry))) {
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

    const requestOrigin = c.req.header('Origin');
    const ifNoneMatch = c.req.header('If-None-Match');
    const edgeCache = mode === 'published' ? getSafeEdgeCache() : undefined;
    const cacheKey = mode === 'published' ? getBootstrapCacheKey(c.req.url) : null;

    if (edgeCache && cacheKey) {
      try {
        const cached = await edgeCache.match(cacheKey);
        if (cached) {
          const cachedEtag = cached.headers.get('ETag') || '';
          if (cachedEtag && ifNoneMatchMatches(ifNoneMatch, cachedEtag)) {
            const notModHeaders = new Headers({
              ETag: cachedEtag,
              'Cache-Control': BOOTSTRAP_CACHE_CONTROL,
            });
            applyPerRequestCorsHeaders(notModHeaders, c.env, requestOrigin);
            return new Response(null, { status: 304, headers: notModHeaders });
          }
          const hitHeaders = new Headers(cached.headers);
          hitHeaders.set('Cache-Control', BOOTSTRAP_CACHE_CONTROL);
          applyPerRequestCorsHeaders(hitHeaders, c.env, requestOrigin);
          return new Response(cached.body, { status: cached.status, headers: hitHeaders });
        }
      } catch {
        // Proceed to origin D1 read on cache failure
      }
    }

    const data = await getStorefrontBootstrapData(c.env, mode);
    if (!data) {
      return c.json({ error: 'Site configuration unavailable' }, 503);
    }

    const payload = JSON.stringify({
      bundle: data.bundle,
      products: data.products,
      categories: data.categories,
      orderLimits: toPublicOrderLimits(data.orderLimits),
    });

    if (mode === 'draft') {
      const draftHeaders = new Headers({
        'content-type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      applyPerRequestCorsHeaders(draftHeaders, c.env, requestOrigin);
      return new Response(payload, { status: 200, headers: draftHeaders });
    }

    const etag = computeWeakEtag(payload);
    if (ifNoneMatchMatches(ifNoneMatch, etag)) {
      const notModHeaders = new Headers({
        ETag: etag,
        'Cache-Control': BOOTSTRAP_CACHE_CONTROL,
      });
      applyPerRequestCorsHeaders(notModHeaders, c.env, requestOrigin);
      return new Response(null, { status: 304, headers: notModHeaders });
    }

    if (edgeCache && cacheKey) {
      const cacheEntry = new Response(payload, {
        status: 200,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          ETag: etag,
          'Cache-Control': BOOTSTRAP_CACHE_CONTROL,
        },
      });
      const putPromise = edgeCache.put(cacheKey, cacheEntry).catch(() => {});
      try {
        c.executionCtx.waitUntil(putPromise);
      } catch {
        // Node dev server / Vitest has no ExecutionContext
      }
    }

    const responseHeaders = new Headers({
      'content-type': 'application/json; charset=utf-8',
      ETag: etag,
      'Cache-Control': BOOTSTRAP_CACHE_CONTROL,
    });
    applyPerRequestCorsHeaders(responseHeaders, c.env, requestOrigin);
    return new Response(payload, { status: 200, headers: responseHeaders });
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
