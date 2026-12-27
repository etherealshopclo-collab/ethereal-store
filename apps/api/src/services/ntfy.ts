import type { Context } from 'hono';
import {
  DEFAULT_NTFY_SETTINGS,
  formatKarachiDateTime,
  formatPKR,
  type NtfyPriority,
  type NtfySettings,
  type OrderRecord,
  type PaymentMethodType,
  type SiteBundle,
} from '@ethereal/shared';
import type { Env } from '../types.js';
import { recordAuditLog } from './utils.js';

const NTFY_TIMEOUT_MS = 7000;
const NTFY_RETRY_BACKOFFS_MS = [500, 1200] as const;
const TOPIC_PATTERN = /^[A-Za-z0-9_-]{3,128}$/;

export interface NtfyDispatchResult {
  ok: boolean;
  skipped?: boolean;
  status?: number;
  error?: string;
}

export interface NtfyAdminMeta {
  managedByEnvTopic: boolean;
  hasEnvToken: boolean;
  hasEnvServerUrl: boolean;
}

export function sanitizeHeaderValue(value: string): string {
  return value
    .replace(/[\u2014\u2013\u2212]/g, '-')
    .replace(/[\u00A0\u202F]/g, ' ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\r\n\u0000-\u001f\u007f]+/g, ' ')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/ {2,}/g, ' ')
    .trim();
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

function isRetryableNetworkError(err: unknown): boolean {
  if (err instanceof TypeError) return true;
  if (err instanceof Error && err.name === 'AbortError') return true;
  if (err && typeof err === 'object' && 'name' in err && (err as { name?: string }).name === 'AbortError') {
    return true;
  }
  return false;
}

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isLoopbackHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.startsWith('127.') ||
    host.endsWith('.localhost')
  );
}

function isBlockedHostname(hostname: string, allowLoopbackHttp: boolean): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;

  // Always block cloud metadata link-local addresses
  if (host === '169.254.169.254' || host.startsWith('169.254.') || host === 'metadata.google.internal') {
    return true;
  }

  if (isLoopbackHostname(host)) {
    return !allowLoopbackHttp;
  }

  if (allowLoopbackHttp) return false;

  // Block private RFC1918 IPv4 and internal/local domains in production
  if (host.endsWith('.local') || host.endsWith('.internal')) return true;
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  // Block IPv6 link-local (fe80::/10) and unique local (fc00::/7)
  if (/^(fe[89ab]|fc|fd)[0-9a-f]*:/i.test(host)) return true;

  return false;
}

export function validateNtfyServerUrl(raw: string, isProduction: boolean): string | null {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    return null;
  }
  if (isProduction) {
    if (parsed.protocol !== 'https:') return null;
  } else if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }
  if (isBlockedHostname(parsed.hostname, !isProduction)) {
    return null;
  }
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
}

export function validateNtfyClickUrl(raw: string, allowLoopbackHttp = false): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }
  if (parsed.protocol === 'http:') {
    if (!allowLoopbackHttp || !isLoopbackHostname(parsed.hostname)) return null;
  } else if (parsed.protocol !== 'https:') {
    return null;
  }
  if (isBlockedHostname(parsed.hostname, allowLoopbackHttp)) {
    return null;
  }
  return parsed.toString();
}

export function validateNtfyTopic(raw: string): string | null {
  const cleaned = (raw || '').trim().replace(/^\/+|\/+$/g, '');
  if (!TOPIC_PATTERN.test(cleaned)) return null;
  return cleaned;
}

export function normalizeNtfySettings(raw: Partial<NtfySettings> | null | undefined): NtfySettings {
  const priority: NtfyPriority =
    raw?.priority === 'default' || raw?.priority === 'high' || raw?.priority === 'urgent'
      ? raw.priority
      : DEFAULT_NTFY_SETTINGS.priority;
  return {
    enabled: Boolean(raw?.enabled),
    serverUrl: typeof raw?.serverUrl === 'string' && raw.serverUrl.trim() ? raw.serverUrl.trim().replace(/\/+$/, '') : DEFAULT_NTFY_SETTINGS.serverUrl,
    topic: typeof raw?.topic === 'string' ? raw.topic.trim().replace(/^\/+|\/+$/g, '') : '',
    adminOrdersUrl: typeof raw?.adminOrdersUrl === 'string' ? raw.adminOrdersUrl.trim() : '',
    notifyOnNewOrder: raw?.notifyOnNewOrder !== false,
    notifyOnCustomerCancel: raw?.notifyOnCustomerCancel !== false,
    priority,
  };
}

export function getNtfyAdminMeta(env: Env): NtfyAdminMeta {
  return {
    managedByEnvTopic: Boolean((env.NTFY_TOPIC || '').trim()),
    hasEnvToken: Boolean((env.NTFY_TOKEN || '').trim()),
    hasEnvServerUrl: Boolean((env.NTFY_SERVER_URL || '').trim()),
  };
}

export async function readStoredNtfySettings(env: Env): Promise<NtfySettings> {
  try {
    const row = await env.DB.prepare(
      `SELECT bundle_json FROM site_versions
       WHERE status IN ('published', 'draft')
       ORDER BY CASE status WHEN 'published' THEN 0 ELSE 1 END, version_number DESC
       LIMIT 1`
    ).first<{ bundle_json: string }>();
    if (!row?.bundle_json) return { ...DEFAULT_NTFY_SETTINGS };
    const parsed = JSON.parse(String(row.bundle_json)) as Partial<SiteBundle>;
    return normalizeNtfySettings(parsed.ntfy);
  } catch (err) {
    console.warn('[ntfy] Failed to read stored settings:', err instanceof Error ? err.message : String(err));
    return { ...DEFAULT_NTFY_SETTINGS };
  }
}

export async function saveStoredNtfySettings(env: Env, next: NtfySettings): Promise<void> {
  const { results: rows } = await env.DB.prepare(
    `SELECT id, bundle_json FROM site_versions
     WHERE id IN (
       SELECT id FROM (
         SELECT id FROM site_versions WHERE status = 'published' ORDER BY version_number DESC LIMIT 1
       )
       UNION
       SELECT id FROM (
         SELECT id FROM site_versions WHERE status = 'draft' ORDER BY version_number DESC LIMIT 1
       )
     )`
  ).all<{ id: string; bundle_json: string }>();

  for (const row of rows) {
    const parsed = JSON.parse(String(row.bundle_json)) as SiteBundle;
    parsed.ntfy = next;
    await env.DB.prepare(`UPDATE site_versions SET bundle_json = ? WHERE id = ?`)
      .bind(JSON.stringify(parsed), row.id)
      .run();
  }
}

function formatPaymentLabel(method: PaymentMethodType): string {
  if (method === 'BankTransfer') return 'Bank Transfer';
  return method;
}

function formatProofStatus(order: OrderRecord): string {
  if (order.paymentMethod === 'COD') return 'COD';
  if (order.paymentProofMediaId) return 'Proof uploaded — verify in Admin';
  if (order.transactionReference) return 'Tx ref submitted — verify in Admin';
  return 'Pending verification';
}

function formatItemsSummary(order: OrderRecord): string {
  if (!order.items || order.items.length === 0) return 'No items';
  const summary = order.items
    .map((item) => `${item.quantity}x ${item.productName} (${item.variantSize})`)
    .join(', ');
  return summary.length > 260 ? `${summary.slice(0, 257)}...` : summary;
}

function priorityHeaderValue(priority: NtfyPriority): string {
  if (priority === 'urgent') return 'urgent';
  if (priority === 'high') return 'high';
  return 'default';
}

export async function resolveEffectiveNtfyConfig(env: Env): Promise<{
  settings: NtfySettings;
  serverUrl: string | null;
  topic: string | null;
  token: string | null;
  clickUrl: string | null;
}> {
  const settings = await readStoredNtfySettings(env);
  const isProd = env.APP_ENV === 'production';

  const rawServer = (env.NTFY_SERVER_URL || '').trim() || settings.serverUrl || DEFAULT_NTFY_SETTINGS.serverUrl;
  const rawTopic = (env.NTFY_TOPIC || '').trim() || settings.topic;
  const token = (env.NTFY_TOKEN || '').trim() || null;
  const rawClick = settings.adminOrdersUrl || (env.ADMIN_APP_URL || '').trim();

  return {
    settings,
    serverUrl: validateNtfyServerUrl(rawServer, isProd),
    topic: validateNtfyTopic(rawTopic),
    token,
    clickUrl: validateNtfyClickUrl(rawClick, !isProd),
  };
}

export async function sendNtfyMessage(
  env: Env,
  payload: {
    title: string;
    body: string;
    priority: NtfyPriority;
    tags: string;
    overrideSettings?: Partial<NtfySettings>;
  }
): Promise<NtfyDispatchResult> {
  const isProd = env.APP_ENV === 'production';
  const stored = await readStoredNtfySettings(env);
  const effective = normalizeNtfySettings(
    payload.overrideSettings ? { ...stored, ...payload.overrideSettings } : stored
  );

  const rawServer = (env.NTFY_SERVER_URL || '').trim() || effective.serverUrl || DEFAULT_NTFY_SETTINGS.serverUrl;
  const rawTopic = (env.NTFY_TOPIC || '').trim() || effective.topic;
  const token = (env.NTFY_TOKEN || '').trim() || null;
  const rawClick = effective.adminOrdersUrl || (env.ADMIN_APP_URL || '').trim();

  const serverUrl = validateNtfyServerUrl(rawServer, isProd);
  if (!serverUrl) {
    return { ok: false, error: isProd ? 'Invalid ntfy server URL (must be a public https:// URL).' : 'Invalid ntfy server URL.' };
  }

  const topic = validateNtfyTopic(rawTopic);
  if (!topic) {
    return { ok: false, error: 'Invalid or missing ntfy topic (use 3-128 letters, numbers, hyphens, or underscores).' };
  }

  const clickUrl = validateNtfyClickUrl(rawClick, !isProd);
  const headers: Record<string, string> = {
    Title: sanitizeHeaderValue(payload.title),
    Priority: priorityHeaderValue(payload.priority),
    Tags: sanitizeHeaderValue(payload.tags),
    'Content-Type': 'text/plain; charset=utf-8',
  };

  if (clickUrl) {
    const safeClick = sanitizeHeaderValue(clickUrl);
    if (safeClick) {
      headers.Click = safeClick;
      headers.Actions = sanitizeHeaderValue(`view, Open Admin Panel, ${safeClick}`);
    }
  }

  if (token) {
    headers.Authorization = `Bearer ${sanitizeHeaderValue(token)}`;
  }

  const endpoint = `${serverUrl}/${encodeURIComponent(topic)}`;
  let lastResult: NtfyDispatchResult = { ok: false, error: 'Unknown ntfy delivery error' };

  for (let attempt = 0; attempt <= NTFY_RETRY_BACKOFFS_MS.length; attempt++) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), NTFY_TIMEOUT_MS);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: payload.body,
        signal: controller.signal,
      });

      if (res.ok) {
        return { ok: true, status: res.status };
      }

      lastResult = { ok: false, status: res.status, error: `ntfy server returned HTTP ${res.status}` };
      console.warn(`[ntfy] Delivery attempt ${attempt + 1} returned HTTP ${res.status}`);

      if (!isRetryableStatus(res.status) || attempt >= NTFY_RETRY_BACKOFFS_MS.length) {
        return lastResult;
      }
    } catch (err) {
      const reason =
        err instanceof Error && err.name === 'AbortError'
          ? `ntfy request timed out after ${NTFY_TIMEOUT_MS}ms`
          : err instanceof Error
            ? err.message
            : 'Unknown ntfy delivery error';
      lastResult = { ok: false, error: reason };
      console.warn(`[ntfy] Delivery attempt ${attempt + 1} failed: ${reason}`);

      if (!isRetryableNetworkError(err) || attempt >= NTFY_RETRY_BACKOFFS_MS.length) {
        return lastResult;
      }
    } finally {
      clearTimeout(timeoutId);
    }

    await delayMs(NTFY_RETRY_BACKOFFS_MS[attempt]);
  }

  return lastResult;
}

export async function sendNewOrderNtfy(env: Env, order: OrderRecord): Promise<NtfyDispatchResult> {
  try {
    const settings = await readStoredNtfySettings(env);
    if (!settings.enabled || !settings.notifyOnNewOrder) {
      return { ok: false, skipped: true };
    }

    const totalFormatted = formatPKR(order.totalPaisa);
    const itemCount = order.items.reduce((sum, item) => sum + item.quantity, 0);
    const title = `New ETHEREAL Order #${order.orderNumber} - ${totalFormatted}`;
    const body = [
      `Order: #${order.orderNumber}`,
      `Time: ${formatKarachiDateTime(order.receivedAt)}`,
      `Total: ${totalFormatted} (${itemCount} ${itemCount === 1 ? 'item' : 'items'})`,
      `Payment: ${formatPaymentLabel(order.paymentMethod)} · ${formatProofStatus(order)}`,
      `Customer: ${order.firstName} · ${order.city}`,
      `Items: ${formatItemsSummary(order)}`,
    ].join('\n');

    const result = await sendNtfyMessage(env, {
      title,
      body,
      priority: settings.priority,
      tags: 'shopping_bags,package',
    });

    if (!result.skipped) {
      if (result.ok) {
        await recordAuditLog(env, null, 'system:ntfy', 'ntfy_order_alert_sent', 'order', order.id, {
          orderNumber: order.orderNumber,
          status: result.status ?? 200,
        }).catch(() => {});
      } else {
        await recordAuditLog(env, null, 'system:ntfy', 'ntfy_delivery_failed', 'order', order.id, {
          orderNumber: order.orderNumber,
          status: result.status ?? null,
          error: result.error ?? 'Unknown error',
        }).catch(() => {});
      }
    }

    return result;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn('[ntfy] Unexpected new order notification error:', message);
    await recordAuditLog(env, null, 'system:ntfy', 'ntfy_delivery_failed', 'order', order.id, {
      orderNumber: order.orderNumber,
      status: null,
      error: message,
    }).catch(() => {});
    return { ok: false, error: 'Notification failed' };
  }
}

export async function sendCustomerCancelNtfy(
  env: Env,
  order: OrderRecord,
  reason: string
): Promise<NtfyDispatchResult> {
  try {
    const settings = await readStoredNtfySettings(env);
    if (!settings.enabled || !settings.notifyOnCustomerCancel) {
      return { ok: false, skipped: true };
    }

    const totalFormatted = formatPKR(order.totalPaisa);
    const safeReason = reason.trim().slice(0, 140) || 'Customer requested cancellation';
    const title = `Order Cancelled by Customer #${order.orderNumber}`;
    const body = [
      `Order: #${order.orderNumber}`,
      `Time: ${formatKarachiDateTime(new Date().toISOString())}`,
      `Total: ${totalFormatted}`,
      `Customer: ${order.firstName} · ${order.city}`,
      `Reason: ${safeReason}`,
      `Items: ${formatItemsSummary(order)}`,
    ].join('\n');

    const result = await sendNtfyMessage(env, {
      title,
      body,
      priority: 'default',
      tags: 'warning',
    });

    if (!result.skipped) {
      if (result.ok) {
        await recordAuditLog(env, null, 'system:ntfy', 'ntfy_order_alert_sent', 'order', order.id, {
          orderNumber: order.orderNumber,
          status: result.status ?? 200,
        }).catch(() => {});
      } else {
        await recordAuditLog(env, null, 'system:ntfy', 'ntfy_delivery_failed', 'order', order.id, {
          orderNumber: order.orderNumber,
          status: result.status ?? null,
          error: result.error ?? 'Unknown error',
        }).catch(() => {});
      }
    }

    return result;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn('[ntfy] Unexpected cancellation notification error:', message);
    await recordAuditLog(env, null, 'system:ntfy', 'ntfy_delivery_failed', 'order', order.id, {
      orderNumber: order.orderNumber,
      status: null,
      error: message,
    }).catch(() => {});
    return { ok: false, error: 'Notification failed' };
  }
}

export function scheduleBackgroundTask(
  c: Context<{ Bindings: Env }>,
  task: Promise<unknown>
): void {
  const safeTask = task.catch((err) => {
    console.warn('[ntfy] Background task error:', err instanceof Error ? err.message : String(err));
  });
  try {
    const ctx = c.executionCtx;
    if (ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(safeTask);
      return;
    }
  } catch {
    // Hono throws when accessing executionCtx outside Cloudflare Workers (e.g. local Node dev/tests)
  }
  void safeTask;
}
