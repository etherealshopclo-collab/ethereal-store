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

const RAW_VITE_API_BASE = ((import.meta.env.VITE_API_BASE_URL as string | undefined) || '')
  .trim()
  .replace(/\/+$/, '');

const IS_PAGES_PROD =
  typeof window !== 'undefined' &&
  !import.meta.env.DEV &&
  window.location.hostname.endsWith('.pages.dev');

export const API_BASE = IS_PAGES_PROD ? '/api' : (RAW_VITE_API_BASE || '/api');
export const DIRECT_API_BASE = RAW_VITE_API_BASE || API_BASE;

const FALLBACK_ABSOLUTE_API_BASE = /^https?:\/\//i.test(RAW_VITE_API_BASE)
  ? RAW_VITE_API_BASE
  : '';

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

export async function adminFetch<T = unknown>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (memoryToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  if (!isFormData && options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers,
      credentials: 'include',
    });
    if (res.status === 404 && API_BASE === '/api' && FALLBACK_ABSOLUTE_API_BASE) {
      res = await fetch(`${FALLBACK_ABSOLUTE_API_BASE}${path}`, {
        ...options,
        headers,
        credentials: 'include',
      });
    }
  } catch {
    throw new ApiError(
      `Cannot reach the API server (${API_BASE}). Check that the API Worker is deployed and ALLOWED_ORIGINS includes ${typeof window !== 'undefined' ? window.location.origin : 'this admin origin'}.`,
      0,
      'NETWORK_ERROR'
    );
  }

  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    parsed = { error: text || `HTTP ${res.status}` };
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
  if (url.startsWith('/api/') && /^https?:\/\//i.test(API_BASE)) {
    const apiRoot = API_BASE.replace(/\/api$/, '');
    return `${apiRoot}${url}`;
  }
  return url;
}
