interface PagesFunctionEnv {
  API_UPSTREAM_URL?: string;
  VITE_API_BASE_URL?: string;
}

interface PagesFunctionContext {
  request: Request;
  env: PagesFunctionEnv;
}

const DEFAULT_UPSTREAM_ORIGIN = 'https://ethereal-api.ethereal-shop-clo.workers.dev';

const FORWARD_REQUEST_HEADERS = [
  'content-type',
  'accept',
  'if-none-match',
  'idempotency-key',
  'origin',
  'user-agent',
] as const;

const FORWARD_RESPONSE_HEADERS = [
  'content-type',
  'etag',
  'cache-control',
] as const;

export function normalizeUpstreamOrigin(raw: string | undefined): string {
  const candidate = (raw || '').trim() || DEFAULT_UPSTREAM_ORIGIN;
  const withoutTrailing = candidate.replace(/\/+$/, '').replace(/\/api$/i, '').replace(/\/+$/, '');
  return withoutTrailing || DEFAULT_UPSTREAM_ORIGIN;
}

export function isAllowedProxyPath(pathname: string): boolean {
  return pathname === '/api/health' || pathname.startsWith('/api/storefront/');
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

export async function handleApiProxy(context: PagesFunctionContext): Promise<Response> {
  const { request, env } = context;
  const requestUrl = new URL(request.url);

  if (!isAllowedProxyPath(requestUrl.pathname)) {
    return jsonResponse({ error: 'Not found' }, 404);
  }

  const upstreamBase = normalizeUpstreamOrigin(env.API_UPSTREAM_URL || env.VITE_API_BASE_URL);
  let upstreamUrl: URL;
  try {
    upstreamUrl = new URL(upstreamBase);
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

export const onRequest = handleApiProxy;
