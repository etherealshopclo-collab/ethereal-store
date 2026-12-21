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

export const API_BASE = ((import.meta.env.VITE_API_BASE_URL as string | undefined) || '/api').replace(/\/$/, '');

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

export function buildStorefrontUrl(pathWithQuery: string): string {
  const configured = import.meta.env.VITE_STOREFRONT_URL as string | undefined;
  if (configured) {
    return `${configured.replace(/\/$/, '')}${pathWithQuery}`;
  }
  return pathWithQuery;
}

export function resolveAdminMediaUrl(url: string | null | undefined): string {
  if (!url) return '';
  if (url.startsWith('/api/') && /^https?:\/\//i.test(API_BASE)) {
    const apiRoot = API_BASE.replace(/\/api$/, '');
    return `${apiRoot}${url}`;
  }
  return url;
}
