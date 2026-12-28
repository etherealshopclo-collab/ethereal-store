import type { Context } from 'hono';
import { normalizePakistaniPhone } from '@ethereal/shared';
import type { Env } from '../types.js';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export async function sha256Hex(input: string | ArrayBuffer | Uint8Array): Promise<string> {
  const bytes =
    typeof input === 'string'
      ? encoder.encode(input)
      : input instanceof Uint8Array
        ? input
        : new Uint8Array(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes as unknown as BufferSource);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function randomHex(bytesLength = 32): string {
  const bytes = new Uint8Array(bytesLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function pbkdf2Hash(password: string, existingSalt?: string): Promise<{ hash: string; salt: string }> {
  const salt = existingSalt || randomHex(16);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: encoder.encode(salt),
      iterations: 100_000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  const hash = Array.from(new Uint8Array(derived))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return { hash, salt };
}

export async function verifyPbkdf2(password: string, expectedHash: string, salt: string): Promise<boolean> {
  const { hash } = await pbkdf2Hash(password, salt);
  return constantTimeEqual(hash, expectedHash);
}

export function getRequiredBackupKey(env: Env): string {
  const key = (env.BACKUP_ENCRYPTION_KEY || '').trim();
  if (key) return key;
  if (env.APP_ENV === 'production') {
    throw new Error('BACKUP_ENCRYPTION_KEY is missing in production Worker secrets.');
  }
  return env.SESSION_SECRET || 'ethereal-dev-backup-key';
}

async function getAesGcmKey(secretMaterial: string): Promise<CryptoKey> {
  if (!secretMaterial || !secretMaterial.trim()) {
    throw new Error('Encryption key material is required.');
  }
  const raw = await crypto.subtle.digest('SHA-256', encoder.encode(secretMaterial));
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptAesGcm(plaintext: string, secretMaterial: string): Promise<string> {
  const key = await getAesGcmKey(secretMaterial);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoder.encode(plaintext)
  );
  const combined = new Uint8Array(iv.byteLength + cipher.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(cipher), iv.byteLength);
  let bin = '';
  for (let i = 0; i < combined.length; i++) {
    bin += String.fromCharCode(combined[i]);
  }
  return btoa(bin);
}

export async function decryptAesGcm(encoded: string, secretMaterial: string): Promise<string> {
  const key = await getAesGcmKey(secretMaterial);
  const bin = atob(encoded);
  const combined = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    combined[i] = bin.charCodeAt(i);
  }
  const iv = combined.slice(0, 12);
  const ciphertext = combined.slice(12);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  return decoder.decode(plain);
}

// RFC 4648 Base32 + RFC 6238 TOTP (6-digit, 30s period, HMAC-SHA1)
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function generateBase32Secret(bytesLength = 20): string {
  const bytes = new Uint8Array(bytesLength);
  crypto.getRandomValues(bytes);
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return out;
}

function decodeBase32(base32: string): Uint8Array {
  const clean = base32.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(bytes);
}

export async function computeTotpCode(secretBase32: string, timeMs = Date.now(), stepSeconds = 30): Promise<string> {
  const counter = Math.floor(timeMs / 1000 / stepSeconds);
  const msg = new Uint8Array(8);
  let c = counter;
  for (let i = 7; i >= 0; i--) {
    msg[i] = c & 0xff;
    c = Math.floor(c / 256);
  }
  const keyBytes = decodeBase32(secretBase32);
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBytes as unknown as BufferSource,
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign']
  );
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, msg));
  const offset = sig[sig.length - 1] & 0x0f;
  const codeInt =
    (((sig[offset] & 0x7f) << 24) |
      ((sig[offset + 1] & 0xff) << 16) |
      ((sig[offset + 2] & 0xff) << 8) |
      (sig[offset + 3] & 0xff)) %
    1_000_000;
  return String(codeInt).padStart(6, '0');
}

export async function verifyTotp(secretBase32: string, token: string, windowSteps = 1): Promise<boolean> {
  const clean = token.trim().replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean)) return false;
  const now = Date.now();
  for (let step = -windowSteps; step <= windowSteps; step++) {
    const expected = await computeTotpCode(secretBase32, now + step * 30_000);
    if (constantTimeEqual(expected, clean)) {
      return true;
    }
  }
  return false;
}

export function normalizePhone(phone: string): string {
  return normalizePakistaniPhone(phone);
}

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'item';
}

export function detectImageMimeFromMagicBytes(
  bytes: Uint8Array,
  allowSvg = false
): 'image/png' | 'image/jpeg' | 'image/webp' | 'image/svg+xml' | null {
  if (bytes.length >= 8) {
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    ) {
      return 'image/png';
    }
    // JPEG: FF D8 FF
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return 'image/jpeg';
    }
    // WebP: RIFF....WEBP
    if (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return 'image/webp';
    }
  }
  if (allowSvg && bytes.length > 10) {
    const fullText = decoder.decode(bytes);
    const trimmed = fullText.trimStart();
    if (trimmed.startsWith('<svg') || trimmed.startsWith('<?xml')) {
      const lower = fullText.toLowerCase();
      const hasUnsafeTag = /<\s*(script|foreignobject|iframe|embed|object|applet|base|meta|link)\b/.test(lower);
      const hasEventHandler = /\bon[a-z]+\s*=/.test(lower);
      const hasUnsafeUri = /(?:xlink:)?href\s*=\s*["']?\s*(?:javascript|data\s*:\s*text\/html|vbscript):/.test(lower);
      if (!hasUnsafeTag && !hasEventHandler && !hasUnsafeUri) {
        return 'image/svg+xml';
      }
    }
  }
  return null;
}

export function parseImageDimensions(
  bytes: Uint8Array,
  mime: 'image/png' | 'image/jpeg' | 'image/webp'
): { width: number; height: number } | null {
  try {
    if (mime === 'image/png' && bytes.length >= 24) {
      // IHDR starts at byte 12 ('IHDR'), width at 16, height at 20 (big-endian uint32)
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const width = view.getUint32(16, false);
      const height = view.getUint32(20, false);
      return width > 0 && height > 0 ? { width, height } : null;
    }

    if (mime === 'image/webp' && bytes.length >= 30) {
      const chunkTag = decoder.decode(bytes.slice(12, 16));
      if (chunkTag === 'VP8X' && bytes.length >= 30) {
        const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
        const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
        return width > 0 && height > 0 ? { width, height } : null;
      }
      if (chunkTag === 'VP8L' && bytes.length >= 25 && bytes[20] === 0x2f) {
        const b1 = bytes[21];
        const b2 = bytes[22];
        const b3 = bytes[23];
        const b4 = bytes[24];
        const width = 1 + (((b2 & 0x3f) << 8) | b1);
        const height = 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6));
        return width > 0 && height > 0 ? { width, height } : null;
      }
      if (chunkTag === 'VP8 ' && bytes.length >= 30 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const width = view.getUint16(26, true) & 0x3fff;
        const height = view.getUint16(28, true) & 0x3fff;
        return width > 0 && height > 0 ? { width, height } : null;
      }
      return null;
    }

    if (mime === 'image/jpeg' && bytes.length >= 4) {
      let offset = 2;
      while (offset + 9 < bytes.length) {
        if (bytes[offset] !== 0xff) {
          offset += 1;
          continue;
        }
        const marker = bytes[offset + 1];
        offset += 2;
        if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
          continue;
        }
        if (offset + 2 > bytes.length) break;
        const segLen = (bytes[offset] << 8) | bytes[offset + 1];
        if (segLen < 2 || offset + segLen > bytes.length) break;
        // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
        if (
          (marker >= 0xc0 && marker <= 0xc3) ||
          (marker >= 0xc5 && marker <= 0xc7) ||
          (marker >= 0xc9 && marker <= 0xcb) ||
          (marker >= 0xcd && marker <= 0xcf)
        ) {
          if (offset + 7 <= bytes.length) {
            const height = (bytes[offset + 3] << 8) | bytes[offset + 4];
            const width = (bytes[offset + 5] << 8) | bytes[offset + 6];
            return width > 0 && height > 0 ? { width, height } : null;
          }
          break;
        }
        offset += segLen;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export async function recordAuditLog(
  env: Env,
  actorUserId: string | null,
  actorEmail: string,
  action: string,
  targetType: string,
  targetId: string | null,
  details: Record<string, unknown> = {}
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO audit_logs (id, actor_user_id, actor_email, action, target_type, target_id, details_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      `aud-${randomHex(8)}`,
      actorUserId,
      actorEmail,
      action,
      targetType,
      targetId,
      JSON.stringify(details),
      new Date().toISOString()
    )
    .run();
}

const MAX_MEMORY_RATE_BUCKETS = 5000;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function pruneMemoryBuckets(now: number): void {
  if (rateBuckets.size < MAX_MEMORY_RATE_BUCKETS) return;
  for (const [k, v] of rateBuckets.entries()) {
    if (v.resetAt <= now) rateBuckets.delete(k);
  }
  if (rateBuckets.size >= MAX_MEMORY_RATE_BUCKETS) {
    const keys = Array.from(rateBuckets.keys()).slice(0, Math.floor(MAX_MEMORY_RATE_BUCKETS / 4));
    for (const k of keys) rateBuckets.delete(k);
  }
}

export function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  pruneMemoryBuckets(now);
  const entry = rateBuckets.get(key);
  if (!entry || entry.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxRequests) {
    return false;
  }
  entry.count += 1;
  return true;
}

export async function checkPersistentRateLimit(
  db: D1Database,
  key: string,
  maxRequests: number,
  windowSeconds: number
): Promise<boolean> {
  const now = Date.now();
  const windowMs = Math.max(1000, windowSeconds * 1000);
  const nextReset = now + windowMs;

  try {
    // Opportunistic low-frequency cleanup of expired buckets (~2% of writes)
    if (Math.random() < 0.02) {
      await db.prepare(`DELETE FROM rate_limits WHERE reset_at <= ?`).bind(now).run().catch(() => {});
    }

    const row = await db
      .prepare(
        `INSERT INTO rate_limits (bucket_key, count, reset_at)
         VALUES (?, 1, ?)
         ON CONFLICT(bucket_key) DO UPDATE SET
           count = CASE WHEN rate_limits.reset_at <= ? THEN 1 ELSE rate_limits.count + 1 END,
           reset_at = CASE WHEN rate_limits.reset_at <= ? THEN ? ELSE rate_limits.reset_at END
         RETURNING count, reset_at`
      )
      .bind(key, nextReset, now, now, nextReset)
      .first<{ count: number; reset_at: number }>();

    if (!row) {
      return checkRateLimit(key, maxRequests, windowMs);
    }
    return Number(row.count) <= maxRequests;
  } catch {
    // Graceful fallback while migration 0003 is not yet applied
    return checkRateLimit(key, maxRequests, windowMs);
  }
}

export async function pruneExpiredRateLimits(db: D1Database): Promise<number> {
  try {
    const res = await db.prepare(`DELETE FROM rate_limits WHERE reset_at <= ?`).bind(Date.now()).run();
    return Number(res.meta?.changes ?? 0);
  } catch {
    return 0;
  }
}

export function resetRateLimitsForTest(): void {
  rateBuckets.clear();
}

function resolvePreviewSecret(env: Env): string {
  const secret = (env.SESSION_SECRET || env.BACKUP_ENCRYPTION_KEY || '').trim();
  if (secret) return secret;
  if (env.APP_ENV === 'production') {
    throw new Error('SESSION_SECRET is required in production.');
  }
  return 'ethereal-dev-ephemeral-secret';
}

export async function createDraftPreviewToken(env: Env): Promise<string> {
  const secret = resolvePreviewSecret(env);
  const exp = Date.now() + 2 * 3600 * 1000;
  const sig = (await sha256Hex(`draft-preview:${exp}:${secret}`)).slice(0, 32);
  return `${exp}.${sig}`;
}

export async function verifyDraftPreviewToken(env: Env, token: string | undefined): Promise<boolean> {
  if (!token) return false;
  const [expStr, sig] = token.split('.');
  const exp = Number(expStr);
  if (!expStr || !sig || !Number.isFinite(exp) || exp < Date.now()) return false;
  const secret = resolvePreviewSecret(env);
  const expected = (await sha256Hex(`draft-preview:${exp}:${secret}`)).slice(0, 32);
  return constantTimeEqual(sig, expected);
}

const STOREFRONT_PAGES_ALIASES = [
  'https://ethereal-store.pages.dev',
  'https://ethereal-storefront.pages.dev',
] as const;

export function expandStorefrontAliasOrigins(allowedEntries: string[]): string[] {
  const expanded = new Set(allowedEntries.map((s) => s.trim().replace(/\/$/, '')).filter(Boolean));
  const hasStorefrontAlias = STOREFRONT_PAGES_ALIASES.some((alias) => expanded.has(alias));
  if (hasStorefrontAlias) {
    for (const alias of STOREFRONT_PAGES_ALIASES) {
      expanded.add(alias);
    }
  }
  return Array.from(expanded);
}

export function matchesPagesPreviewSubdomain(normalizedOrigin: string, allowedEntry: string): boolean {
  let candidateUrl: URL;
  let allowedUrl: URL;
  try {
    candidateUrl = new URL(normalizedOrigin);
    allowedUrl = new URL(allowedEntry);
  } catch {
    return false;
  }
  if (candidateUrl.protocol !== 'https:' || allowedUrl.protocol !== 'https:') return false;
  if (!allowedUrl.hostname.endsWith('.pages.dev')) return false;
  const suffix = `.${allowedUrl.hostname}`;
  if (!candidateUrl.hostname.endsWith(suffix)) return false;
  const previewLabel = candidateUrl.hostname.slice(0, -suffix.length);
  return /^[a-z0-9-]+$/i.test(previewLabel) && previewLabel.length > 0;
}

export function resolveAllowedOrigin(env: Env, origin: string | undefined): string {
  const rawAllowed = (env.ALLOWED_ORIGINS || 'http://localhost:3000')
    .split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean);
  const allowed = expandStorefrontAliasOrigins(rawAllowed);
  const isProd = env.APP_ENV === 'production';

  if (!origin) return rawAllowed[0] || '';
  const normalized = origin.trim().replace(/\/$/, '');
  if (allowed.includes(normalized)) {
    return origin;
  }
  if (allowed.some((entry) => matchesPagesPreviewSubdomain(normalized, entry))) {
    return origin;
  }
  // Only allow AI Studio dev preview origins in non-production environments
  if (
    !isProd &&
    (normalized.endsWith('.run.app') ||
      normalized.startsWith('http://localhost:') ||
      normalized.startsWith('http://127.0.0.1:'))
  ) {
    return origin;
  }
  return '';
}

const IPV4_LITERAL_RE = /^([0-9]{1,3}\.){3}[0-9]{1,3}$/;
const IPV6_LITERAL_RE = /^[0-9a-fA-F:]+$/;

export function isValidIpLiteral(value: string): boolean {
  const candidate = value.trim();
  if (!candidate || candidate.length > 45) return false;
  if (IPV4_LITERAL_RE.test(candidate)) {
    const octets = candidate.split('.');
    return octets.every((o) => {
      const n = Number(o);
      return Number.isInteger(n) && n >= 0 && n <= 255;
    });
  }
  if (candidate.includes(':') && IPV6_LITERAL_RE.test(candidate)) {
    return true;
  }
  return false;
}

export function resolveClientIp(c: Context<{ Bindings: Env }>): string {
  const cfIp = c.req.header('CF-Connecting-IP')?.trim();
  const forwarded = c.req.header('X-Ethereal-Client-IP')?.trim();
  const origin = c.req.header('Origin');
  const originAllowed = origin ? Boolean(resolveAllowedOrigin(c.env, origin)) : false;

  // Only trust X-Ethereal-Client-IP if it is a valid IP literal and either:
  // - Origin (if present) is an allowed origin, and the request comes via Cloudflare or an allowed Origin
  if (
    forwarded &&
    isValidIpLiteral(forwarded) &&
    (origin ? originAllowed : Boolean(cfIp))
  ) {
    return forwarded;
  }

  if (cfIp) return cfIp;
  const xff = c.req.header('X-Forwarded-For')?.split(',')[0]?.trim();
  if (xff && isValidIpLiteral(xff)) return xff;
  return 'local';
}

