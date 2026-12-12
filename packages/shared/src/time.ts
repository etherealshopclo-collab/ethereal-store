export const STORE_TIMEZONE = 'Asia/Karachi';
export const DEFAULT_RETENTION_DAYS = 30;
export const DEFAULT_BACKUP_RETENTION_DAYS = 7;

export function nowUtcIso(): string {
  return new Date().toISOString();
}

export function addDaysUtcIso(baseIso: string, days: number): string {
  const ms = Date.parse(baseIso);
  if (Number.isNaN(ms)) {
    throw new Error(`Invalid ISO timestamp: ${baseIso}`);
  }
  return new Date(ms + days * 24 * 60 * 60 * 1000).toISOString();
}

/**
 * Retention clock strictly starts at order `receivedAt` (NOT `deliveredAt`).
 */
export function computeOrderRetentionEligibleAt(receivedAtIso: string, retentionDays = DEFAULT_RETENTION_DAYS): string {
  return addDaysUtcIso(receivedAtIso, retentionDays);
}

export function isOrderRetentionExpired(receivedAtIso: string | null | undefined, nowIso: string, retentionDays = DEFAULT_RETENTION_DAYS): boolean {
  if (!receivedAtIso) return false;
  const receivedMs = Date.parse(receivedAtIso);
  const nowMs = Date.parse(nowIso);
  if (Number.isNaN(receivedMs) || Number.isNaN(nowMs)) return false;
  return nowMs - receivedMs >= retentionDays * 24 * 60 * 60 * 1000;
}

export function formatKarachiDate(utcIso: string | null | undefined): string {
  if (!utcIso) return '—';
  const date = new Date(utcIso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-PK', {
    timeZone: STORE_TIMEZONE,
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  }).format(date);
}

export function formatKarachiDateTime(utcIso: string | null | undefined): string {
  if (!utcIso) return '—';
  const date = new Date(utcIso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-PK', {
    timeZone: STORE_TIMEZONE,
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

export function getKarachiDateKey(utcIso: string): string {
  const date = new Date(utcIso);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid UTC timestamp: ${utcIso}`);
  }
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: STORE_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}
