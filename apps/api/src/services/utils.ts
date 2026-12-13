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
  const digits = phone.replace(/[^0-9]/g, '');
  if (digits.startsWith('92') && digits.length === 12) {
    return `0${digits.slice(2)}`;
  }
  return digits;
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
    const head = decoder.decode(bytes.slice(0, 512)).trimStart();
    if (
      (head.startsWith('<svg') || head.startsWith('<?xml')) &&
      !head.toLowerCase().includes('<script') &&
      !head.toLowerCase().includes('onload=') &&
      !head.toLowerCase().includes('onerror=')
    ) {
      return 'image/svg+xml';
    }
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

const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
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
