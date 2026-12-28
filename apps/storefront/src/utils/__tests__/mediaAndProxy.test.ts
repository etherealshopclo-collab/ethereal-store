import { describe, expect, it, vi, afterEach } from 'vitest';
import { optimizeCloudinaryDeliveryUrl } from '../media';
import {
  handleApiProxy,
  isAllowedProxyPath,
  normalizeUpstreamOrigin,
} from '../../../functions/api/[[path]]';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('optimizeCloudinaryDeliveryUrl', () => {
  it('injects w_<N>,c_limit,dpr_auto even when f_auto,q_auto is already present without width', () => {
    const preOptimized =
      'https://res.cloudinary.com/cslaqsdf/image/upload/f_auto,q_auto/v1730000000/ethereal/tee.png';
    expect(optimizeCloudinaryDeliveryUrl(preOptimized, 640)).toBe(
      'https://res.cloudinary.com/cslaqsdf/image/upload/f_auto,q_auto,w_640,c_limit,dpr_auto/v1730000000/ethereal/tee.png'
    );
  });

  it('adds f_auto,q_auto,w_<N>,c_limit,dpr_auto to plain Cloudinary URLs and stays idempotent', () => {
    const plain =
      'https://res.cloudinary.com/cslaqsdf/image/upload/v1730000000/ethereal/logo.png';
    const first = optimizeCloudinaryDeliveryUrl(plain, 1200);
    expect(first).toBe(
      'https://res.cloudinary.com/cslaqsdf/image/upload/f_auto,q_auto,w_1200,c_limit,dpr_auto/v1730000000/ethereal/logo.png'
    );
    expect(optimizeCloudinaryDeliveryUrl(first, 640)).toBe(first);
  });

  it('skips SVG, data URLs, non-Cloudinary URLs, and URLs with explicit width transforms', () => {
    const svg = 'https://res.cloudinary.com/cslaqsdf/image/upload/v123/logo.svg';
    const dataUrl = 'data:image/svg+xml;utf8,%3Csvg%3E%3C/svg%3E';
    const external = 'https://example.com/images/banner.png';
    const resized =
      'https://res.cloudinary.com/cslaqsdf/image/upload/w_800,c_fill/v123/hero.jpg';

    expect(optimizeCloudinaryDeliveryUrl(svg, 1200)).toBe(svg);
    expect(optimizeCloudinaryDeliveryUrl(dataUrl, 1200)).toBe(dataUrl);
    expect(optimizeCloudinaryDeliveryUrl(external, 1200)).toBe(external);
    expect(optimizeCloudinaryDeliveryUrl(resized, 640)).toBe(resized);
  });
});

describe('Cloudflare Pages /api/* proxy function', () => {
  it('strips trailing /api and slashes cleanly from upstream env vars', () => {
    expect(normalizeUpstreamOrigin('https://ethereal-api.example.workers.dev/api/')).toBe(
      'https://ethereal-api.example.workers.dev'
    );
    expect(normalizeUpstreamOrigin('https://ethereal-api.example.workers.dev/api')).toBe(
      'https://ethereal-api.example.workers.dev'
    );
    expect(normalizeUpstreamOrigin('https://ethereal-api.example.workers.dev///')).toBe(
      'https://ethereal-api.example.workers.dev'
    );
  });

  it('allows only /api/storefront/*, /api/health, and safe GET/HEAD /api/media/object/* while rejecting /api/admin/*', async () => {
    expect(isAllowedProxyPath('/api/health')).toBe(true);
    expect(isAllowedProxyPath('/api/storefront/bootstrap')).toBe(true);
    expect(isAllowedProxyPath('/api/storefront/checkout')).toBe(true);
    expect(isAllowedProxyPath('/api/admin/products')).toBe(false);
    expect(isAllowedProxyPath('/api/media/object/x')).toBe(true);

    // Seeded public media assets allowed for GET & HEAD
    const seededPaths = [
      '/api/media/object/seed%2Fbanner-cart.svg',
      '/api/media/object/seed%2Fbanner-shop.svg',
      '/api/media/object/seed%2Fbg-pdp.svg',
      '/api/media/object/seed%2Flogo-star.svg',
    ];
    for (const p of seededPaths) {
      expect(isAllowedProxyPath(p, 'GET')).toBe(true);
      expect(isAllowedProxyPath(p, 'HEAD')).toBe(true);
    }

    // Mutating methods on media paths strictly rejected
    expect(isAllowedProxyPath('/api/media/object/seed%2Fbanner-cart.svg', 'POST')).toBe(false);
    expect(isAllowedProxyPath('/api/media/object/seed%2Fbanner-cart.svg', 'DELETE')).toBe(false);

    // Private proofs/, traversal, backslashes, malformed encoding, and empty keys strictly rejected
    const blockedMediaPaths = [
      '/api/media/object/',
      '/api/media/object/proofs/secret.png',
      '/api/media/object/PROOFS/secret.png',
      '/api/media/object/%70roofs/secret.png',
      '/api/media/object/%2570roofs/secret.png',
      '/api/media/object/seed%2F..%2Fproofs%2Fa.png',
      '/api/media/object/..%2Fsecret',
      '/api/media/object/seed\\secret.png',
      '/api/media/object/%E0%A4%A',
    ];
    for (const p of blockedMediaPaths) {
      expect(isAllowedProxyPath(p, 'GET')).toBe(false);
    }

    const adminRes = await handleApiProxy({
      request: new Request('https://ethereal-storefront.pages.dev/api/admin/products'),
      env: { VITE_API_BASE_URL: 'https://ethereal-api.example.workers.dev/api' },
    });
    expect(adminRes.status).toBe(404);

    const proofRes = await handleApiProxy({
      request: new Request('https://ethereal-storefront.pages.dev/api/media/object/%2570roofs/secret.png'),
      env: { VITE_API_BASE_URL: 'https://ethereal-api.example.workers.dev/api' },
    });
    expect(proofRes.status).toBe(404);

    const postMediaRes = await handleApiProxy({
      request: new Request('https://ethereal-storefront.pages.dev/api/media/object/seed%2Fbanner-cart.svg', {
        method: 'POST',
      }),
      env: { VITE_API_BASE_URL: 'https://ethereal-api.example.workers.dev/api' },
    });
    expect(postMediaRes.status).toBe(404);
  });

  it('blocks self-origin proxy loops with HTTP 502', async () => {
    const loopRes = await handleApiProxy({
      request: new Request('https://ethereal-storefront.pages.dev/api/storefront/bootstrap'),
      env: { API_UPSTREAM_URL: 'https://ethereal-storefront.pages.dev/api' },
    });
    expect(loopRes.status).toBe(502);
    const body = (await loopRes.json()) as { error: string };
    expect(body.error.toLowerCase()).toContain('loop');
  });

  it('forwards allowed storefront requests without duplicating /api and preserves ETag/Cache-Control', async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(
        'https://ethereal-api.example.workers.dev/api/storefront/bootstrap?foo=1'
      );
      expect(init?.method).toBe('GET');
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
          etag: 'W/"abc-123"',
          'cache-control': 'public, max-age=30, s-maxage=60',
        },
      });
    });
    vi.stubGlobal('fetch', mockFetch);

    const res = await handleApiProxy({
      request: new Request('https://ethereal-storefront.pages.dev/api/storefront/bootstrap?foo=1', {
        headers: { 'If-None-Match': 'W/"old"' },
      }),
      env: { VITE_API_BASE_URL: 'https://ethereal-api.example.workers.dev/api' },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('etag')).toBe('W/"abc-123"');
    expect(res.headers.get('cache-control')).toBe('public, max-age=30, s-maxage=60');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});

describe('Storefront apiClient normalization & automatic Worker failover', () => {
  it('normalizes missing /api suffix, unset values, /api, and .pages.dev URLs to DEFAULT_WORKER_API_BASE', async () => {
    const client = await import('../apiClient');
    expect(client.normalizeWorkerApiBase(undefined, 'ethereal-store.pages.dev')).toBe(
      client.DEFAULT_WORKER_API_BASE
    );
    expect(client.normalizeWorkerApiBase('/api', 'ethereal-store.pages.dev')).toBe(
      client.DEFAULT_WORKER_API_BASE
    );
    expect(
      client.normalizeWorkerApiBase('https://ethereal-api.ethereal-shop-clo.workers.dev', 'ethereal-store.pages.dev')
    ).toBe('https://ethereal-api.ethereal-shop-clo.workers.dev/api');
    expect(
      client.normalizeWorkerApiBase('https://ethereal-store.pages.dev/api', 'ethereal-store.pages.dev')
    ).toBe(client.DEFAULT_WORKER_API_BASE);
  });

  it('switches permanently to Worker URL on 200 text/html bootstrap, notifies subscribers, and rewrites resolveAssetUrl', async () => {
    vi.resetModules();
    vi.stubGlobal('window', {
      location: {
        hostname: 'ethereal-store.pages.dev',
        origin: 'https://ethereal-store.pages.dev',
        port: '',
      },
    });
    const client = await import('../apiClient');
    client.resetStorefrontApiFallbackForTest();

    const listener = vi.fn();
    const unsub = client.subscribeStorefrontFallback(listener);

    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        calls.push(url);
        if (url === '/api/storefront/bootstrap') {
          return new Response('<!doctype html><html></html>', {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' },
          });
        }
        return new Response(JSON.stringify({ bundle: {}, products: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      })
    );

    const res = await client.storefrontFetch('/storefront/bootstrap');
    expect(res.status).toBe(200);
    expect(calls).toEqual([
      '/api/storefront/bootstrap',
      `${client.DEFAULT_WORKER_API_BASE}/storefront/bootstrap`,
    ]);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(client.getActiveStorefrontApiBase()).toBe(client.DEFAULT_WORKER_API_BASE);
    expect(client.resolveAssetUrl('/api/media/object/seed%2Flogo.svg')).toBe(
      'https://ethereal-api.ethereal-shop-clo.workers.dev/api/media/object/seed%2Flogo.svg'
    );
    unsub();
  });

  it('retries POST /storefront/checkout against Worker URL on HTTP 405 with JSON body intact', async () => {
    vi.resetModules();
    vi.stubGlobal('window', {
      location: {
        hostname: 'ethereal-store.pages.dev',
        origin: 'https://ethereal-store.pages.dev',
        port: '',
      },
    });
    const client = await import('../apiClient');
    client.resetStorefrontApiFallbackForTest();

    const payload = JSON.stringify({ idempotencyKey: 'idem-1', paymentMethod: 'COD' });
    let capturedBody = '';
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/storefront/checkout') {
        return new Response('Method Not Allowed', { status: 405 });
      }
      expect(url).toBe(`${client.DEFAULT_WORKER_API_BASE}/storefront/checkout`);
      expect(init?.method).toBe('POST');
      capturedBody = String(init?.body || '');
      return new Response(JSON.stringify({ orderNumber: 'ETH-999' }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', mockFetch);

    const res = await client.storefrontFetch('/storefront/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
    });
    expect(res.status).toBe(201);
    expect(capturedBody).toBe(payload);
    expect(await res.json()).toEqual({ orderNumber: 'ETH-999' });
  });

  it('ships valid Cloudflare Pages _routes.json files scoped strictly to /api/* and excluding /assets/*', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const expected = {
      version: 1,
      include: ['/api/*'],
      exclude: ['/assets/*'],
    };

    for (const relPath of [
      '../../../public/_routes.json',
      '../../../../../apps/admin/public/_routes.json',
    ]) {
      const resolved = path.resolve(import.meta.dirname, relPath);
      const raw = fs.readFileSync(resolved, 'utf-8');
      expect(raw.charCodeAt(0)).not.toBe(0xfeff);
      expect(raw).not.toContain('\r');
      expect(JSON.parse(raw)).toEqual(expected);
    }
  });
});
