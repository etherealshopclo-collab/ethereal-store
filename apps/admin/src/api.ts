import type { AdminRole } from '@ethereal/shared';

export interface AdminUser {
  id: string;
  email: string;
  displayName: string;
  role: AdminRole;
  totpEnabled: boolean;
  hasGoogle: boolean;
  isActive: boolean;
  reauthVerifiedAt: string | null;
}

export const DEFAULT_WORKER_API_BASE = 'https://ethereal-api.ethereal-shop-clo.workers.dev/api';

const RAW_VITE_API_BASE = ((import.meta.env.VITE_API_BASE_URL as string | undefined) || '')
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
const IS_DEV_ENV = !IS_PAGES_PROD && (Boolean(import.meta.env.DEV) || isLocalHostname(CURRENT_HOST));

const INITIAL_API_BASE = IS_PAGES_PROD
  ? '/api'
  : IS_DEV_ENV
    ? RAW_VITE_API_BASE || '/api'
    : '/api';

export const API_BASE = INITIAL_API_BASE;

export const DIRECT_API_BASE = IS_DEV_ENV
  ? /^https?:\/\//i.test(RAW_VITE_API_BASE)
    ? normalizeWorkerApiBase(RAW_VITE_API_BASE, CURRENT_HOST)
    : RAW_VITE_API_BASE || '/api'
  : normalizeWorkerApiBase(RAW_VITE_API_BASE, CURRENT_HOST);

let useDirectWorkerFallback = false;

export function getActiveAdminApiBase(): string {
  return useDirectWorkerFallback ? DIRECT_API_BASE : INITIAL_API_BASE;
}

export function resetAdminApiFallbackForTest(): void {
  useDirectWorkerFallback = false;
}

function isStaticPagesTrapResponse(res: Response, path: string): boolean {
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (res.status === 405) return true;
  if (contentType.includes('text/html')) return true;
  if (res.status === 404) {
    if (!contentType.includes('application/json')) return true;
    if (path.startsWith('/admin/auth/')) return true;
  }
  return false;
}

function canFailoverToDirectWorker(): boolean {
  return (
    !useDirectWorkerFallback &&
    getActiveAdminApiBase() === '/api' &&
    /^https?:\/\//i.test(DIRECT_API_BASE)
  );
}

// Held strictly in JS memory (never localStorage/sessionStorage) alongside HttpOnly cookie
let memoryToken: string | null = null;

export function setMemorySessionToken(token: string | null) {
  memoryToken = token;
}

export function getMemorySessionToken(): string | null {
  return memoryToken;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  data?: unknown;
  constructor(message: string, status: number, code?: string, data?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

export async function adminRawFetch(
  path: string,
  options: RequestInit = {}
): Promise<Response> {
  const headers = new Headers(options.headers || {});
  if (memoryToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  if (!isFormData && options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const reqInit: RequestInit = {
    ...options,
    headers,
    credentials: 'include',
  };

  let res: Response;
  try {
    res = await fetch(`${getActiveAdminApiBase()}${normalizedPath}`, reqInit);
  } catch (err) {
    if (canFailoverToDirectWorker()) {
      useDirectWorkerFallback = true;
      try {
        return await fetch(`${DIRECT_API_BASE}${normalizedPath}`, reqInit);
      } catch {
        throw new ApiError(
          `Cannot reach the API server (${DIRECT_API_BASE}). Check that the API Worker is deployed and ALLOWED_ORIGINS includes ${typeof window !== 'undefined' ? window.location.origin : 'this admin origin'}.`,
          0,
          'NETWORK_ERROR'
        );
      }
    }
    throw new ApiError(
      `Cannot reach the API server (${getActiveAdminApiBase()}). Check that the API Worker is deployed and ALLOWED_ORIGINS includes ${typeof window !== 'undefined' ? window.location.origin : 'this admin origin'}.`,
      0,
      'NETWORK_ERROR',
      err
    );
  }

  if (canFailoverToDirectWorker() && isStaticPagesTrapResponse(res, normalizedPath)) {
    useDirectWorkerFallback = true;
    try {
      res = await fetch(`${DIRECT_API_BASE}${normalizedPath}`, reqInit);
    } catch {
      throw new ApiError(
        `Cannot reach the API server (${DIRECT_API_BASE}). Check that the API Worker is deployed and ALLOWED_ORIGINS includes ${typeof window !== 'undefined' ? window.location.origin : 'this admin origin'}.`,
        0,
        'NETWORK_ERROR'
      );
    }
  }

  return res;
}

export async function adminFetch<T = unknown>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const res = await adminRawFetch(path, options);
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const text = await res.text();

  if (contentType.includes('text/html')) {
    throw new ApiError(
      'Invalid non-JSON API response received.',
      502,
      'INVALID_API_RESPONSE'
    );
  }

  let parsed: Record<string, unknown> = {};
  if (text.trim().length > 0) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      if (res.ok) {
        throw new ApiError(
          'Invalid non-JSON API response received.',
          502,
          'INVALID_API_RESPONSE'
        );
      }
      parsed = { error: text || `HTTP ${res.status}` };
    }
  }

  if (!res.ok) {
    throw new ApiError(
      String(parsed.error || `Request failed (${res.status})`),
      res.status,
      parsed.code ? String(parsed.code) : undefined,
      parsed
    );
  }

  return parsed as T;
}

export function buildStorefrontUrl(
  pathWithQuery: string,
  options?: { configuredUrl?: string; locationHostname?: string; locationPort?: string }
): string {
  const normalizedPath = pathWithQuery.startsWith('/') ? pathWithQuery : `/${pathWithQuery}`;
  const configured = (
    options?.configuredUrl !== undefined
      ? options.configuredUrl
      : (import.meta.env.VITE_STOREFRONT_URL as string | undefined)
  )?.trim();

  if (configured) {
    return `${configured.replace(/\/+$/, '')}${normalizedPath}`;
  }

  const hostname =
    options?.locationHostname !== undefined
      ? options.locationHostname.trim().toLowerCase()
      : typeof window !== 'undefined'
        ? window.location.hostname.toLowerCase()
        : '';
  const port =
    options?.locationPort !== undefined
      ? options.locationPort.trim()
      : typeof window !== 'undefined'
        ? window.location.port
        : '';

  if (hostname.endsWith('.pages.dev')) {
    const labels = hostname.split('.');
    // Strip any Pages preview hash prefix (e.g. abc123.ethereal-admin.pages.dev -> ethereal-admin.pages.dev)
    const baseHost = labels.length > 3 ? labels.slice(-3).join('.') : hostname;
    if (baseHost.endsWith('-admin.pages.dev')) {
      return `https://${baseHost.replace(/-admin\.pages\.dev$/, '-store.pages.dev')}${normalizedPath}`;
    }
    return `https://ethereal-store.pages.dev${normalizedPath}`;
  }

  if ((hostname === 'localhost' || hostname === '127.0.0.1') && port === '3001') {
    return `http://localhost:3000${normalizedPath}`;
  }

  return normalizedPath;
}

export function resolveAdminMediaUrl(url: string | null | undefined): string {
  if (!url) return '';
  const activeBase = getActiveAdminApiBase();
  if (url.startsWith('/api/') && /^https?:\/\//i.test(activeBase)) {
    const apiRoot = activeBase.replace(/\/api$/, '');
    return `${apiRoot}${url}`;
  }
  return url;
}
