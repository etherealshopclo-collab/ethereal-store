import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildStorefrontUrl } from '../api';
import {
  handleAdminApiProxy,
  isAllowedAdminProxyPath,
  normalizeUpstreamOrigin,
} from '../../functions/api/[[path]]';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('buildStorefrontUrl', () => {
  it('prefers explicit VITE_STOREFRONT_URL and normalizes trailing slashes & leading path slash', () => {
    expect(
      buildStorefrontUrl('/shop', { configuredUrl: 'https://shop.ethereal.pk///' })
    ).toBe('https://shop.ethereal.pk/shop');
    expect(
      buildStorefrontUrl('?preview=draft', { configuredUrl: 'https://ethereal-store.pages.dev/' })
    ).toBe('https://ethereal-store.pages.dev/?preview=draft');
  });

  it('derives Storefront Pages origin from *-admin.pages.dev and preview hash subdomains', () => {
    expect(
      buildStorefrontUrl('/', { configuredUrl: '', locationHostname: 'ethereal-admin.pages.dev' })
    ).toBe('https://ethereal-store.pages.dev/');
    expect(
      buildStorefrontUrl('/?preview=draft&previewToken=abc', {
        configuredUrl: '',
        locationHostname: 'deadbeef.ethereal-admin.pages.dev',
      })
    ).toBe('https://ethereal-store.pages.dev/?preview=draft&previewToken=abc');
    expect(
      buildStorefrontUrl('/shop', { configuredUrl: '', locationHostname: 'custom.pages.dev' })
    ).toBe('https://ethereal-store.pages.dev/shop');
  });

  it('maps localhost:3001 dev Admin to localhost:3000 Storefront', () => {
    expect(
      buildStorefrontUrl('/', {
        configuredUrl: '',
        locationHostname: 'localhost',
        locationPort: '3001',
      })
    ).toBe('http://localhost:3000/');
    expect(
      buildStorefrontUrl('/cart', {
        configuredUrl: '',
        locationHostname: '127.0.0.1',
        locationPort: '3001',
      })
    ).toBe('http://localhost:3000/cart');
  });
});

describe('Admin Cloudflare Pages /api/* proxy function', () => {
  it('normalizes upstream Worker origin safely', () => {
    expect(normalizeUpstreamOrigin('https://ethereal-api.example.workers.dev/api/')).toBe(
      'https://ethereal-api.example.workers.dev'
    );
    expect(normalizeUpstreamOrigin('')).toBe('https://ethereal-api.ethereal-shop-clo.workers.dev');
  });

  it('allows /api/admin/*, /api/storefront/*, /api/health, and safe GET/HEAD /api/media/object/* only', async () => {
    expect(isAllowedAdminProxyPath('/api/health')).toBe(true);
    expect(isAllowedAdminProxyPath('/api/admin/orders')).toBe(true);
    expect(isAllowedAdminProxyPath('/api/admin/media/proof/media-1')).toBe(true);
    expect(isAllowedAdminProxyPath('/api/storefront/bootstrap')).toBe(true);
    expect(isAllowedAdminProxyPath('/api/media/object/seed%2Fbanner-cart.svg', 'GET')).toBe(true);
    expect(isAllowedAdminProxyPath('/api/media/object/seed%2Fbanner-cart.svg', 'HEAD')).toBe(true);

    expect(isAllowedAdminProxyPath('/api/media/object/seed%2Fbanner-cart.svg', 'POST')).toBe(false);
    expect(isAllowedAdminProxyPath('/api/media/object/proofs/secret.png', 'GET')).toBe(false);
    expect(isAllowedAdminProxyPath('/api/media/object/%2570roofs/secret.png', 'GET')).toBe(false);
    expect(isAllowedAdminProxyPath('/api/media/object/..%2Fsecret', 'GET')).toBe(false);
    expect(isAllowedAdminProxyPath('/api/media/object/seed\\a.png', 'GET')).toBe(false);
    expect(isAllowedAdminProxyPath('/api/internal/debug', 'GET')).toBe(false);

    const blockedRes = await handleAdminApiProxy({
      request: new Request('https://ethereal-admin.pages.dev/api/media/object/proofs/secret.png'),
      env: { API_UPSTREAM_URL: 'https://ethereal-api.example.workers.dev' },
    });
    expect(blockedRes.status).toBe(404);
  });

  it('blocks self-origin proxy loops with HTTP 502', async () => {
    const loopRes = await handleAdminApiProxy({
      request: new Request('https://ethereal-admin.pages.dev/api/admin/auth/status'),
      env: { API_UPSTREAM_URL: 'https://ethereal-admin.pages.dev/api' },
    });
    expect(loopRes.status).toBe(502);
  });

  it('forwards auth/cookie/content-disposition headers and all Set-Cookie headers', async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://ethereal-api.example.workers.dev/api/admin/orders?page=1');
      const headers = new Headers(init?.headers);
      expect(headers.get('authorization')).toBe('Bearer tok-123');
      expect(headers.get('cookie')).toBe('eth_admin=abc');

      const resHeaders = new Headers({
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="orders.csv"',
      });
      resHeaders.append('set-cookie', 'eth_admin=new; HttpOnly; SameSite=Lax; Path=/');
      resHeaders.append('set-cookie', 'eth_csrf=xyz; SameSite=Lax; Path=/');
      return new Response('id,total\n1,100', { status: 200, headers: resHeaders });
    });
    vi.stubGlobal('fetch', mockFetch);

    const res = await handleAdminApiProxy({
      request: new Request('https://ethereal-admin.pages.dev/api/admin/orders?page=1', {
        headers: {
          Authorization: 'Bearer tok-123',
          Cookie: 'eth_admin=abc',
        },
      }),
      env: { API_UPSTREAM_URL: 'https://ethereal-api.example.workers.dev' },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="orders.csv"');
    const getSetCookie = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
    if (typeof getSetCookie === 'function') {
      expect(getSetCookie.call(res.headers)).toHaveLength(2);
    } else {
      expect(res.headers.get('set-cookie')).toContain('eth_admin=new');
    }
  });
});
