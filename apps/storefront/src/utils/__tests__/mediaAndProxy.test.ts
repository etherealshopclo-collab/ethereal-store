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

  it('allows only /api/storefront/* and /api/health and rejects /api/admin/*', async () => {
    expect(isAllowedProxyPath('/api/health')).toBe(true);
    expect(isAllowedProxyPath('/api/storefront/bootstrap')).toBe(true);
    expect(isAllowedProxyPath('/api/storefront/checkout')).toBe(true);
    expect(isAllowedProxyPath('/api/admin/products')).toBe(false);
    expect(isAllowedProxyPath('/api/media/object/x')).toBe(false);

    const adminRes = await handleApiProxy({
      request: new Request('https://ethereal-storefront.pages.dev/api/admin/products'),
      env: { VITE_API_BASE_URL: 'https://ethereal-api.example.workers.dev/api' },
    });
    expect(adminRes.status).toBe(404);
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
