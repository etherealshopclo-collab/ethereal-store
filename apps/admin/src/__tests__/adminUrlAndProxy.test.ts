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

describe('Root monorepo Cloudflare Pages /api/* proxy function', () => {
  it('normalizes trailing slashes, /api suffixes, and guards against .pages.dev or invalid origins', async () => {
    const rootProxy = await import('../../../../functions/api/[[path]]');
    expect(rootProxy.normalizeUpstreamOrigin('https://ethereal-api.example.workers.dev/api///')).toBe(
      'https://ethereal-api.example.workers.dev'
    );
    expect(
      rootProxy.normalizeUpstreamOrigin('https://ethereal-admin.pages.dev/api', 'ethereal-admin.pages.dev')
    ).toBe(rootProxy.DEFAULT_UPSTREAM_ORIGIN);
    expect(
      rootProxy.normalizeUpstreamOrigin('https://ethereal-store.pages.dev/api', 'ethereal-admin.pages.dev')
    ).toBe(rootProxy.DEFAULT_UPSTREAM_ORIGIN);
    expect(rootProxy.normalizeUpstreamOrigin('not-a-valid-url')).toBe(
      rootProxy.DEFAULT_UPSTREAM_ORIGIN
    );
    expect(rootProxy.normalizeUpstreamOrigin('ftp://example.com')).toBe(
      rootProxy.DEFAULT_UPSTREAM_ORIGIN
    );
  });

  it('enforces host-aware allowlist: blocks /api/admin/* on Storefront hosts, allows on Admin hosts, and blocks private proofs/*', async () => {
    const rootProxy = await import('../../../../functions/api/[[path]]');

    expect(
      rootProxy.isAllowedRootProxyPath('/api/health', 'GET', 'ethereal-store.pages.dev')
    ).toBe(true);
    expect(
      rootProxy.isAllowedRootProxyPath('/api/storefront/bootstrap', 'GET', 'ethereal-store.pages.dev')
    ).toBe(true);
    expect(
      rootProxy.isAllowedRootProxyPath(
        '/api/media/object/seed%2Fbanner-cart.svg',
        'GET',
        'ethereal-store.pages.dev'
      )
    ).toBe(true);
    expect(
      rootProxy.isAllowedRootProxyPath(
        '/api/media/object/seed%2Fbanner-cart.svg',
        'HEAD',
        'ethereal-admin.pages.dev'
      )
    ).toBe(true);

    // Block private proofs and traversal on both hosts
    for (const p of [
      '/api/media/object/proofs/secret.png',
      '/api/media/object/%2570roofs/secret.png',
      '/api/media/object/..%2Fsecret',
    ]) {
      expect(rootProxy.isAllowedRootProxyPath(p, 'GET', 'ethereal-store.pages.dev')).toBe(false);
      expect(rootProxy.isAllowedRootProxyPath(p, 'GET', 'ethereal-admin.pages.dev')).toBe(false);
    }

    // Host-aware /api/admin/* rule
    expect(
      rootProxy.isAllowedRootProxyPath('/api/admin/auth/status', 'GET', 'ethereal-store.pages.dev')
    ).toBe(false);
    expect(
      rootProxy.isAllowedRootProxyPath('/api/admin/auth/status', 'GET', 'ethereal-admin.pages.dev')
    ).toBe(true);
    expect(
      rootProxy.isAllowedRootProxyPath('/api/admin/auth/status', 'GET', 'admin.ethereal.pk')
    ).toBe(true);
    expect(
      rootProxy.isAllowedRootProxyPath('/api/admin/auth/status', 'GET', 'localhost')
    ).toBe(true);

    const storeBlockedRes = await rootProxy.handleRootApiProxy({
      request: new Request('https://ethereal-store.pages.dev/api/admin/auth/login', {
        method: 'POST',
      }),
      env: {},
    });
    expect(storeBlockedRes.status).toBe(404);
  });

  it('forwards CF-Connecting-IP as X-Ethereal-Client-IP and preserves multiple Set-Cookie headers', async () => {
    const rootProxy = await import('../../../../functions/api/[[path]]');
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(
        `${rootProxy.DEFAULT_UPSTREAM_ORIGIN}/api/admin/auth/login`
      );
      const headers = new Headers(init?.headers);
      expect(headers.get('x-ethereal-client-ip')).toBe('203.0.113.42');
      const resHeaders = new Headers({ 'content-type': 'application/json' });
      resHeaders.append('set-cookie', 'eth_admin_session=tok1; HttpOnly; Secure; SameSite=None; Path=/');
      resHeaders.append('set-cookie', 'eth_extra=val2; Path=/');
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: resHeaders });
    });
    vi.stubGlobal('fetch', mockFetch);

    const res = await rootProxy.handleRootApiProxy({
      request: new Request('https://ethereal-admin.pages.dev/api/admin/auth/login', {
        method: 'POST',
        headers: {
          'cf-connecting-ip': '203.0.113.42',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ email: 'owner@ethereal.pk', password: 'secret' }),
      }),
      env: { API_UPSTREAM_URL: 'https://ethereal-admin.pages.dev/api' },
    });
    expect(res.status).toBe(200);
    const getSetCookie = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
    if (typeof getSetCookie === 'function') {
      expect(getSetCookie.call(res.headers)).toHaveLength(2);
    } else {
      expect(res.headers.get('set-cookie')).toContain('eth_admin_session=tok1');
    }
  });
});

describe('Admin API client normalization & automatic Worker failover', () => {
  it('normalizes missing /api suffix, unset values, /api, and accidental .pages.dev URLs', async () => {
    const api = await import('../api');
    expect(api.normalizeWorkerApiBase(undefined, 'ethereal-admin.pages.dev')).toBe(
      api.DEFAULT_WORKER_API_BASE
    );
    expect(api.normalizeWorkerApiBase('/api', 'ethereal-admin.pages.dev')).toBe(
      api.DEFAULT_WORKER_API_BASE
    );
    expect(
      api.normalizeWorkerApiBase('https://ethereal-api.ethereal-shop-clo.workers.dev', 'ethereal-admin.pages.dev')
    ).toBe('https://ethereal-api.ethereal-shop-clo.workers.dev/api');
    expect(
      api.normalizeWorkerApiBase('https://ethereal-admin.pages.dev/api', 'ethereal-admin.pages.dev')
    ).toBe(api.DEFAULT_WORKER_API_BASE);
    expect(
      api.normalizeWorkerApiBase('https://other.pages.dev/api', 'ethereal-admin.pages.dev')
    ).toBe(api.DEFAULT_WORKER_API_BASE);
  });

  it('fails over permanently from /api to DIRECT_API_BASE on 200 text/html and on 405 POST, preserving body and media URL resolution', async () => {
    vi.resetModules();
    vi.stubGlobal('window', {
      location: {
        hostname: 'ethereal-admin.pages.dev',
        origin: 'https://ethereal-admin.pages.dev',
        port: '',
      },
    });
    const api = await import('../api');
    api.resetAdminApiFallbackForTest();

    const calls: string[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(`${init?.method || 'GET'} ${url}`);
      if (url === '/api/admin/auth/status') {
        return new Response('<!doctype html><html></html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      }
      if (url === `${api.DEFAULT_WORKER_API_BASE}/admin/auth/status`) {
        return new Response(JSON.stringify({ needsOwnerSetup: false, authenticated: false }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', mockFetch);

    const status = await api.adminFetch<{ needsOwnerSetup: boolean; authenticated: boolean }>(
      '/admin/auth/status'
    );
    expect(status.needsOwnerSetup).toBe(false);
    expect(calls).toEqual([
      'GET /api/admin/auth/status',
      `GET ${api.DEFAULT_WORKER_API_BASE}/admin/auth/status`,
    ]);
    expect(api.getActiveAdminApiBase()).toBe(api.DEFAULT_WORKER_API_BASE);
    expect(api.resolveAdminMediaUrl('/api/media/object/seed%2Flogo.svg')).toBe(
      'https://ethereal-api.ethereal-shop-clo.workers.dev/api/media/object/seed%2Flogo.svg'
    );

    // Test 405 POST failover from fresh state
    api.resetAdminApiFallbackForTest();
    let seenLoginBody = '';
    mockFetch.mockImplementationOnce(async () => new Response('Method Not Allowed', { status: 405 }));
    mockFetch.mockImplementationOnce(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(`${api.DEFAULT_WORKER_API_BASE}/admin/auth/login`);
      expect(init?.method).toBe('POST');
      seenLoginBody = String(init?.body || '');
      return new Response(JSON.stringify({ token: 'tok-1', user: { id: 'u1' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    const loginRes = await api.adminFetch<{ token: string }>('/admin/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'a@b.com', password: 'password123' }),
    });
    expect(loginRes.token).toBe('tok-1');
    expect(JSON.parse(seenLoginBody)).toEqual({ email: 'a@b.com', password: 'password123' });
  });

  it('throws ApiError(502, INVALID_API_RESPONSE) when direct upstream returns 200 text/html', async () => {
    vi.resetModules();
    vi.stubGlobal('window', {
      location: {
        hostname: 'ethereal-admin.pages.dev',
        origin: 'https://ethereal-admin.pages.dev',
        port: '',
      },
    });
    const api = await import('../api');
    api.resetAdminApiFallbackForTest();

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        return new Response('<!doctype html><html><body>Fallback</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      })
    );

    await expect(api.adminFetch('/admin/auth/status')).rejects.toMatchObject({
      status: 502,
      code: 'INVALID_API_RESPONSE',
    });
  });
});
