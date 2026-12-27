interface PagesFunctionEnv {
  API_UPSTREAM_URL?: string;
  VITE_API_BASE_URL?: string;
}

interface PagesFunctionContext {
  request: Request;
  env: PagesFunctionEnv;
}

export const DEFAULT_UPSTREAM_ORIGIN = 'https://ethereal-api.ethereal-shop-clo.workers.dev';

const FORWARD_REQUEST_HEADERS = [
  'authorization',
  'cookie',
  'content-type',
  'accept',
  'if-none-match',
  'idempotency-key',
  'origin',
  'user-agent',
  'x-requested-with',
] as const;

const FORWARD_RESPONSE_HEADERS = [
  'content-type',
  'content-disposition',
  'etag',
  'cache-control',
  'location',
] as const;

export function normalizeUpstreamOrigin(raw: string | undefined, currentHost?: string): string {
  const candidate = (raw || '').trim();
  if (!candidate) return DEFAULT_UPSTREAM_ORIGIN;

  const cleaned = candidate.replace(/\/+$/, '').replace(/\/api$/i, '').replace(/\/+$/, '');
  if (!cleaned) return DEFAULT_UPSTREAM_ORIGIN;

  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    return DEFAULT_UPSTREAM_ORIGIN;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return DEFAULT_UPSTREAM_ORIGIN;
  }

  const parsedHost = parsed.hostname.toLowerCase();
  const normalizedCurrentHost = (currentHost || '').trim().toLowerCase();
  if (
    !parsedHost ||
    (normalizedCurrentHost && parsedHost === normalizedCurrentHost) ||
    parsedHost.endsWith('.pages.dev')
  ) {
    return DEFAULT_UPSTREAM_ORIGIN;
  }

  return parsed.origin;
}

export function isAdminHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase();
  return (
    host.includes('-admin.') ||
    host.startsWith('admin.') ||
    host === 'localhost' ||
    host === '127.0.0.1'
  );
}

function isUnsafeMediaKey(value: string): boolean {
  const lower = value.toLowerCase();
  return (
    lower.includes('..') ||
    lower.includes('\\') ||
    lower.includes('\0') ||
    lower.startsWith('/') ||
    lower.startsWith('proofs/') ||
    lower === 'proofs' ||
    lower.includes('/proofs/')
  );
}

function isSafeMediaObjectPath(pathname: string): boolean {
  const prefix = '/api/media/object/';
  if (!pathname.startsWith(prefix)) return false;
  const rawKey = pathname.slice(prefix.length);
  if (!rawKey) return false;

  if (isUnsafeMediaKey(rawKey)) return false;

  let current = rawKey;
  for (let i = 0; i < 3; i++) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      return false;
    }
    if (isUnsafeMediaKey(decoded)) return false;
    if (decoded === current) break;
    current = decoded;
  }

  return true;
}

export function isAllowedRootProxyPath(
  pathname: string,
  method = 'GET',
  hostname = ''
): boolean {
  if (pathname === '/api/health' || pathname.startsWith('/api/storefront/')) {
    return true;
  }

  if (pathname.startsWith('/api/admin/')) {
    return isAdminHost(hostname);
  }

  const upperMethod = method.toUpperCase();
  if (pathname.startsWith('/api/media/object/')) {
    if (upperMethod !== 'GET' && upperMethod !== 'HEAD') {
      return false;
    }
    return isSafeMediaObjectPath(pathname);
  }

  return false;
}

function jsonResponse(body: Record<string, string>, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

export async function handleRootApiProxy(context: PagesFunctionContext): Promise<Response> {
  const { request, env } = context;
  const requestUrl = new URL(request.url);

  if (!isAllowedRootProxyPath(requestUrl.pathname, request.method, requestUrl.hostname)) {
    return jsonResponse({ error: 'Not found' }, 404);
  }

  const upstreamOrigin = normalizeUpstreamOrigin(
    env.API_UPSTREAM_URL || env.VITE_API_BASE_URL,
    requestUrl.hostname
  );

  let upstreamUrl: URL;
  try {
    upstreamUrl = new URL(upstreamOrigin);
  } catch {
    return jsonResponse({ error: 'Invalid upstream API configuration' }, 502);
  }

  if (upstreamUrl.origin === requestUrl.origin) {
    return jsonResponse({ error: 'Proxy loop detected' }, 502);
  }

  const targetUrl = `${upstreamUrl.origin}${requestUrl.pathname}${requestUrl.search}`;

  const upstreamHeaders = new Headers();
  for (const name of FORWARD_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) {
      upstreamHeaders.set(name, value);
    }
  }

  const clientIp = request.headers.get('cf-connecting-ip')?.trim();
  if (clientIp) {
    upstreamHeaders.set('x-ethereal-client-ip', clientIp);
  }

  const method = request.method.toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';

  try {
    const upstreamRes = await fetch(targetUrl, {
      method,
      headers: upstreamHeaders,
      body: hasBody ? request.body : undefined,
      redirect: 'manual',
    });

    const responseHeaders = new Headers();
    for (const name of FORWARD_RESPONSE_HEADERS) {
      const value = upstreamRes.headers.get(name);
      if (value !== null) {
        responseHeaders.set(name, value);
      }
    }

    const setCookieGetter = (upstreamRes.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
    if (typeof setCookieGetter === 'function') {
      const cookies = setCookieGetter.call(upstreamRes.headers);
      for (const cookie of cookies) {
        if (cookie) responseHeaders.append('set-cookie', cookie);
      }
    } else {
      const singleCookie = upstreamRes.headers.get('set-cookie');
      if (singleCookie) {
        responseHeaders.append('set-cookie', singleCookie);
      }
    }

    responseHeaders.set('x-content-type-options', 'nosniff');

    const isNoBodyStatus = upstreamRes.status === 204 || upstreamRes.status === 304 || method === 'HEAD';
    return new Response(isNoBodyStatus ? null : upstreamRes.body, {
      status: upstreamRes.status,
      statusText: upstreamRes.statusText,
      headers: responseHeaders,
    });
  } catch {
    return jsonResponse({ error: 'Upstream API unreachable' }, 502);
  }
}

export const onRequest = handleRootApiProxy;
