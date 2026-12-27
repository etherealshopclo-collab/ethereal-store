export const DEFAULT_WORKER_API_BASE = 'https://ethereal-api.ethereal-shop-clo.workers.dev/api';

const RAW_VITE_API_BASE = ((import.meta.env?.VITE_API_BASE_URL as string | undefined) || '')
  .trim()
  .replace(/\/+$/, '');

export function normalizeWorkerApiBase(
  raw: string | undefined,
  currentHost?: string
): string {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed || trimmed === '/api' || trimmed.startsWith('/')) {
    return DEFAULT_WORKER_API_BASE;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return DEFAULT_WORKER_API_BASE;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return DEFAULT_WORKER_API_BASE;
  }

  const parsedHost = parsed.hostname.toLowerCase();
  const normalizedCurrentHost = (currentHost || '').trim().toLowerCase();
  if (
    !parsedHost ||
    (normalizedCurrentHost && parsedHost === normalizedCurrentHost) ||
    parsedHost.endsWith('.pages.dev')
  ) {
    return DEFAULT_WORKER_API_BASE;
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const apiPath = cleanPath.toLowerCase().endsWith('/api')
    ? cleanPath
    : `${cleanPath}/api`;

  return `${parsed.origin}${apiPath}`;
}

function isLocalHostname(hostname: string): boolean {
  const h = hostname.trim().toLowerCase();
  return h === 'localhost' || h === '127.0.0.1';
}

function getCurrentWindowHost(): string {
  return typeof window !== 'undefined' ? window.location.hostname.toLowerCase() : '';
}

const CURRENT_HOST = getCurrentWindowHost();
const IS_PAGES_PROD = CURRENT_HOST.endsWith('.pages.dev');
const IS_DEV_ENV = !IS_PAGES_PROD && (Boolean(import.meta.env?.DEV) || isLocalHostname(CURRENT_HOST));

export const INITIAL_STOREFRONT_API_BASE = IS_PAGES_PROD
  ? '/api'
  : IS_DEV_ENV
    ? RAW_VITE_API_BASE || '/api'
    : '/api';

export const API_BASE = INITIAL_STOREFRONT_API_BASE;

export const FALLBACK_ABSOLUTE_API_BASE = IS_DEV_ENV
  ? /^https?:\/\//i.test(RAW_VITE_API_BASE)
    ? normalizeWorkerApiBase(RAW_VITE_API_BASE, CURRENT_HOST)
    : DEFAULT_WORKER_API_BASE
  : normalizeWorkerApiBase(RAW_VITE_API_BASE, CURRENT_HOST);

let useDirectWorkerFallback = false;
const fallbackListeners = new Set<() => void>();

export function subscribeStorefrontFallback(listener: () => void): () => void {
  fallbackListeners.add(listener);
  return () => {
    fallbackListeners.delete(listener);
  };
}

function activateDirectWorkerFallback(): void {
  if (useDirectWorkerFallback) return;
  useDirectWorkerFallback = true;
  for (const listener of fallbackListeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function isUsingDirectWorkerFallback(): boolean {
  return useDirectWorkerFallback;
}

export function getActiveStorefrontApiBase(): string {
  return useDirectWorkerFallback ? FALLBACK_ABSOLUTE_API_BASE : INITIAL_STOREFRONT_API_BASE;
}

export function resetStorefrontApiFallbackForTest(): void {
  useDirectWorkerFallback = false;
}

export function isStaticPagesTrapResponse(res: Response, path = ''): boolean {
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (res.status === 405) return true;
  if (contentType.includes('text/html')) return true;
  if (res.status === 404) {
    if (!contentType.includes('application/json')) return true;
    if (path.startsWith('/storefront/bootstrap')) return true;
  }
  return false;
}

function canFailoverToDirectWorker(): boolean {
  return (
    !useDirectWorkerFallback &&
    getActiveStorefrontApiBase() === '/api' &&
    /^https?:\/\//i.test(FALLBACK_ABSOLUTE_API_BASE)
  );
}

export async function storefrontFetch(
  path: string,
  options: RequestInit = {}
): Promise<Response> {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;

  let res: Response;
  try {
    res = await fetch(`${getActiveStorefrontApiBase()}${normalizedPath}`, options);
  } catch (err) {
    if (canFailoverToDirectWorker()) {
      activateDirectWorkerFallback();
      return await fetch(`${FALLBACK_ABSOLUTE_API_BASE}${normalizedPath}`, options);
    }
    throw err;
  }

  if (canFailoverToDirectWorker() && isStaticPagesTrapResponse(res, normalizedPath)) {
    activateDirectWorkerFallback();
    res = await fetch(`${FALLBACK_ABSOLUTE_API_BASE}${normalizedPath}`, options);
  }

  return res;
}

export function resolveAssetUrl(url: string | null | undefined): string {
  if (!url) return '';
  const activeBase = getActiveStorefrontApiBase();
  const effectiveBase = /^https?:\/\//i.test(activeBase) ? activeBase : '';
  if (url.startsWith('/api/') && effectiveBase) {
    const apiRoot = effectiveBase.replace(/\/api$/, '');
    return `${apiRoot}${url}`;
  }
  return url;
}
