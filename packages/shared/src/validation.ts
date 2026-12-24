import type { OrderLimitsSettings, PublicOrderLimits, ShippingZone } from './types.js';

export const PAKISTAN_PROVINCES = [
  'Sindh',
  'Punjab',
  'Khyber Pakhtunkhwa',
  'Balochistan',
  'Islamabad Capital Territory',
  'Azad Jammu & Kashmir',
  'Gilgit-Baltistan',
] as const;

export type PakistanProvince = (typeof PAKISTAN_PROVINCES)[number];

const PROVINCE_ALIASES: Record<string, PakistanProvince> = {
  sindh: 'Sindh',
  punjab: 'Punjab',
  'khyber pakhtunkhwa': 'Khyber Pakhtunkhwa',
  kpk: 'Khyber Pakhtunkhwa',
  'k.p.k': 'Khyber Pakhtunkhwa',
  'k.p.k.': 'Khyber Pakhtunkhwa',
  balochistan: 'Balochistan',
  baluchistan: 'Balochistan',
  'islamabad capital territory': 'Islamabad Capital Territory',
  'islamabad (ict)': 'Islamabad Capital Territory',
  islamabad: 'Islamabad Capital Territory',
  ict: 'Islamabad Capital Territory',
  'azad jammu & kashmir': 'Azad Jammu & Kashmir',
  'azad jammu and kashmir': 'Azad Jammu & Kashmir',
  'azad kashmir': 'Azad Jammu & Kashmir',
  ajk: 'Azad Jammu & Kashmir',
  'gilgit-baltistan': 'Gilgit-Baltistan',
  'gilgit baltistan': 'Gilgit-Baltistan',
  gb: 'Gilgit-Baltistan',
};

const PRANK_WORDS = new Set([
  'test',
  'testing',
  'tester',
  'asdf',
  'asdfgh',
  'qwerty',
  'fake',
  'null',
  'none',
  'nil',
  'na',
  'xxx',
  'zzz',
  'abc',
  'abcd',
  'abcde',
  'xyz',
  'demo',
  'sample',
  'prank',
  'spam',
  'dummy',
  'admin',
  'user',
  'name',
  'firstname',
  'lastname',
  'nothing',
  'whatever',
  'random',
  'lol',
  'haha',
  'hehe',
  'blah',
]);

const KNOWN_PK_CITY_TOKENS = new Set([
  'karachi',
  'lahore',
  'islamabad',
  'rawalpindi',
  'faisalabad',
  'multan',
  'peshawar',
  'quetta',
  'hyderabad',
  'gujranwala',
  'sialkot',
  'bahawalpur',
  'sargodha',
  'sukkur',
  'larkana',
  'sheikhupura',
  'abbottabad',
  'mardan',
  'gujrat',
  'sahiwal',
  'okara',
  'rahim yar khan',
  'kasur',
  'dera ghazi khan',
  'mirpur',
  'muzaffarabad',
  'gilgit',
  'skardu',
  'gwadar',
  'turbat',
  'nawabshah',
  'jacobabad',
  'jhelum',
  'sadiqabad',
  'chaman',
  'swat',
  'mingora',
  'kohat',
  'bannu',
  'attock',
  'wah',
  'taxila',
  'chakwal',
  'mianwali',
  'jhang',
  'toba tek singh',
  'vehari',
  'khanewal',
  'pakpattan',
  'hafizabad',
  'mandi bahauddin',
  'narowal',
  'khuzdar',
  'hub',
  'thatta',
  'badin',
  'mirpurkhas',
  'tando adam',
  'shikarpur',
  'khairpur',
  'dadu',
]);

export interface ValidationResult {
  ok: boolean;
  error?: string;
  normalized?: string;
}

export const DEFAULT_ORDER_LIMITS_FALLBACK: OrderLimitsSettings = {
  maxQtyPerVariant: 5,
  maxTotalUnitsPerOrder: 10,
  maxCodOrderPaisa: 1_500_000, // Rs. 15,000
  maxPendingCodOrdersPerPhone: 2,
  repeatOrderCooldownMinutes: 10,
  turnstileEnabled: false,
  turnstileSiteKey: '',
};

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

export function normalizeOrderLimits(raw?: Partial<OrderLimitsSettings> | null): OrderLimitsSettings {
  return {
    maxQtyPerVariant: clampInt(raw?.maxQtyPerVariant, 1, 20, DEFAULT_ORDER_LIMITS_FALLBACK.maxQtyPerVariant),
    maxTotalUnitsPerOrder: clampInt(
      raw?.maxTotalUnitsPerOrder,
      1,
      50,
      DEFAULT_ORDER_LIMITS_FALLBACK.maxTotalUnitsPerOrder
    ),
    maxCodOrderPaisa: clampInt(raw?.maxCodOrderPaisa, 0, 50_000_000, DEFAULT_ORDER_LIMITS_FALLBACK.maxCodOrderPaisa),
    maxPendingCodOrdersPerPhone: clampInt(
      raw?.maxPendingCodOrdersPerPhone,
      1,
      10,
      DEFAULT_ORDER_LIMITS_FALLBACK.maxPendingCodOrdersPerPhone
    ),
    repeatOrderCooldownMinutes: clampInt(
      raw?.repeatOrderCooldownMinutes,
      0,
      1440,
      DEFAULT_ORDER_LIMITS_FALLBACK.repeatOrderCooldownMinutes
    ),
    turnstileEnabled: Boolean(raw?.turnstileEnabled),
    turnstileSiteKey: typeof raw?.turnstileSiteKey === 'string' ? raw.turnstileSiteKey.trim().slice(0, 128) : '',
  };
}

export function toPublicOrderLimits(limits: OrderLimitsSettings): PublicOrderLimits {
  return {
    maxQtyPerVariant: limits.maxQtyPerVariant,
    maxTotalUnitsPerOrder: limits.maxTotalUnitsPerOrder,
    maxCodOrderPaisa: limits.maxCodOrderPaisa,
    turnstileEnabled: Boolean(limits.turnstileEnabled && limits.turnstileSiteKey),
    turnstileSiteKey: limits.turnstileEnabled ? limits.turnstileSiteKey : '',
  };
}

export function normalizePakistanProvince(raw: string): PakistanProvince | null {
  const cleaned = (raw || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return PROVINCE_ALIASES[cleaned] ?? null;
}

export function normalizePakistaniPhone(raw: string): string {
  const cleaned = (raw || '').trim().replace(/[\s\-().+]/g, '');
  const digits = cleaned.replace(/[^0-9]/g, '');
  if (digits.startsWith('0092') && digits.length === 14) {
    return `0${digits.slice(4)}`;
  }
  if (digits.startsWith('92') && digits.length === 12) {
    return `0${digits.slice(2)}`;
  }
  if (digits.length === 10 && digits.startsWith('3')) {
    return `0${digits}`;
  }
  return digits;
}

export function validatePakistaniPhone(raw: string): ValidationResult {
  const trimmed = (raw || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Phone number is required.' };
  }
  // Reject letters in raw input so "abc03001234567" cannot slip through
  if (/[a-zA-Z<>]/.test(trimmed)) {
    return { ok: false, error: 'Enter a valid Pakistani mobile number (e.g., 03XX-XXXXXXX).' };
  }
  const normalized = normalizePakistaniPhone(trimmed);
  // Valid Pakistani mobile prefixes: 030x–037x and 039x (11 digits total)
  if (!/^03[0-79]\d{8}$/.test(normalized)) {
    return {
      ok: false,
      error: 'Enter a valid 11-digit Pakistani mobile number (e.g., 0300-1234567 or +92 300 1234567).',
    };
  }
  const after03 = normalized.slice(2);
  // Reject all-same digit after 03 (e.g. 03000000000, 03111111111)
  if (/^(\d)\1{8}$/.test(after03)) {
    return { ok: false, error: 'Please enter your real Pakistani mobile number.' };
  }
  // Reject 7+ identical trailing digits (e.g. 03210000000)
  if (/(\d)\1{6,}$/.test(after03)) {
    return { ok: false, error: 'Please enter your real Pakistani mobile number.' };
  }
  // Reject obvious sequential dummies
  if (
    after03 === '123456789' ||
    after03 === '012345678' ||
    after03 === '987654321' ||
    normalized === '03123456789' ||
    normalized === '03987654321'
  ) {
    return { ok: false, error: 'Please enter your real Pakistani mobile number.' };
  }
  return { ok: true, normalized };
}

export function validatePersonName(raw: string, fieldLabel = 'Name'): ValidationResult {
  const normalized = (raw || '').trim().replace(/\s+/g, ' ');
  if (!normalized) {
    return { ok: false, error: `${fieldLabel} is required.` };
  }
  if (/[<>]/.test(normalized)) {
    return { ok: false, error: `${fieldLabel} contains invalid characters.` };
  }
  if (normalized.length < 2 || normalized.length > 50) {
    return { ok: false, error: `${fieldLabel} must be between 2 and 50 characters.` };
  }
  if (!/^[\p{L}][\p{L}\s'.-]*$/u.test(normalized)) {
    return { ok: false, error: `${fieldLabel} may only contain letters, spaces, hyphens, apostrophes, or dots.` };
  }
  // Reject 3+ identical consecutive letters (e.g. "aaa", "xxxx")
  if (/([\p{L}])\1{2,}/iu.test(normalized)) {
    return { ok: false, error: `Please enter a valid ${fieldLabel.toLowerCase()}.` };
  }
  const lower = normalized.toLowerCase().replace(/[.']/g, '');
  if (PRANK_WORDS.has(lower)) {
    return { ok: false, error: `Please enter your real ${fieldLabel.toLowerCase()}.` };
  }
  return { ok: true, normalized };
}

export function validateStreetAddress(raw: string): ValidationResult {
  const normalized = (raw || '').trim().replace(/\s+/g, ' ');
  if (!normalized) {
    return { ok: false, error: 'Street address is required.' };
  }
  if (/[<>]/.test(normalized)) {
    return { ok: false, error: 'Street address contains invalid characters.' };
  }
  if (normalized.length < 10 || normalized.length > 220) {
    return {
      ok: false,
      error: 'Please enter a complete street address (10–220 characters, including house/flat and area).',
    };
  }
  const tokens = normalized
    .split(/[\s,\/-]+/)
    .map((t) => t.replace(/[^a-zA-Z0-9\p{L}]/gu, ''))
    .filter((t) => t.length >= 2 || /\d/.test(t));
  const distinct = new Set(tokens.map((t) => t.toLowerCase()));
  if (distinct.size < 2) {
    return {
      ok: false,
      error: 'Please include your house/apartment number, street, and neighborhood in the address.',
    };
  }
  // Reject repeated-character junk (e.g. "aaaaaaaaaa" or "...........")
  if (/([\p{L}\d.])\1{5,}/iu.test(normalized)) {
    return { ok: false, error: 'Please enter a valid delivery address.' };
  }
  const lowerAlphaOnly = normalized.toLowerCase().replace(/[^a-z]/g, '');
  if (PRANK_WORDS.has(lowerAlphaOnly) || KNOWN_PK_CITY_TOKENS.has(normalized.toLowerCase())) {
    return {
      ok: false,
      error: 'Please enter your full street address, not just a city or placeholder.',
    };
  }
  return { ok: true, normalized };
}

export function validateCity(raw: string): ValidationResult {
  const normalized = (raw || '').trim().replace(/\s+/g, ' ');
  if (!normalized) {
    return { ok: false, error: 'City is required.' };
  }
  if (/[<>]/.test(normalized)) {
    return { ok: false, error: 'City contains invalid characters.' };
  }
  if (normalized.length < 2 || normalized.length > 60) {
    return { ok: false, error: 'City must be between 2 and 60 characters.' };
  }
  if (!/^[\p{L}][\p{L}\s.',-]*$/u.test(normalized)) {
    return { ok: false, error: 'City may only contain letters, spaces, commas, hyphens, or dots.' };
  }
  if (/([\p{L}])\1{3,}/iu.test(normalized)) {
    return { ok: false, error: 'Please enter a valid Pakistani city name.' };
  }
  const lower = normalized.toLowerCase().replace(/[.']/g, '');
  if (PRANK_WORDS.has(lower)) {
    return { ok: false, error: 'Please enter a valid city name.' };
  }
  return { ok: true, normalized };
}

export function validatePostalCode(raw: string | undefined | null): ValidationResult {
  const normalized = (raw || '').trim();
  if (!normalized) return { ok: true, normalized: '' };
  if (!/^\d{5}$/.test(normalized)) {
    return { ok: false, error: 'Pakistani postal code must be exactly 5 digits.' };
  }
  return { ok: true, normalized };
}

export function validateEmail(raw: string | undefined | null, required = false): ValidationResult {
  const normalized = (raw || '').trim().toLowerCase();
  if (!normalized) {
    return required ? { ok: false, error: 'Email address is required.' } : { ok: true, normalized: '' };
  }
  if (normalized.length > 160) {
    return { ok: false, error: 'Email address must be 160 characters or fewer.' };
  }
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/.test(normalized)) {
    return { ok: false, error: 'Please enter a valid email address.' };
  }
  const [localPart, domainPart] = normalized.split('@');
  if (!localPart || !domainPart || domainPart.startsWith('.') || domainPart.endsWith('.') || domainPart.includes('..')) {
    return { ok: false, error: 'Please enter a valid email address.' };
  }
  return { ok: true, normalized };
}

export function validateTransactionRef(raw: string | undefined | null): ValidationResult {
  const normalized = (raw || '').trim().replace(/\s+/g, ' ');
  if (!normalized) return { ok: true, normalized: '' };
  if (normalized.length < 4 || normalized.length > 80) {
    return { ok: false, error: 'Transaction reference must be between 4 and 80 characters.' };
  }
  if (!/^[A-Za-z0-9._\-\/#: ]+$/.test(normalized)) {
    return { ok: false, error: 'Transaction reference contains invalid characters.' };
  }
  return { ok: true, normalized };
}

export function sanitizeSafeHref(url: string | null | undefined): string {
  const trimmed = (url || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  if (/^(https?:|mailto:|tel:)/i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (
        parsed.protocol === 'https:' ||
        parsed.protocol === 'http:' ||
        parsed.protocol === 'mailto:' ||
        parsed.protocol === 'tel:'
      ) {
        return trimmed;
      }
    } catch {
      return '';
    }
  }
  return '';
}

const NEGATION_PREFIX_RE = /\b(not|non|no|outside|except|excluding|without|never|near|besides)\b/i;

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsWholeTerm(haystack: string, term: string): boolean {
  const pattern = new RegExp(`(?:^|[\\s,./\\-()])${escapeRegExp(term)}(?:$|[\\s,./\\-()])`, 'i');
  return pattern.test(haystack);
}

/**
 * Matches a shipping zone by exact city token first, then safe area/province variations
 * (e.g. "Karachi, Sindh", "DHA Karachi", "Karachi South", "North Nazimabad, Karachi").
 * Blocks spoofing such as "not karachi" (negation) or "lahore karachi" (conflicting PK city).
 */
export function matchShippingZoneForCity(
  zones: ShippingZone[],
  rawCity: string
): ShippingZone | undefined {
  const activeZones = zones.filter((z) => z.isActive);
  const normalizedCity = (rawCity || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[.,]+$/g, '');

  if (!normalizedCity) {
    return activeZones.find((z) => z.isDefault) ?? activeZones[0];
  }

  const parsedZones = activeZones.map((z) => ({
    zone: z,
    tokens: z.cityMatch
      ? z.cityMatch
          .split(',')
          .map((t) => t.trim().toLowerCase().replace(/\s+/g, ' '))
          .filter(Boolean)
      : [],
  }));

  // 1. Exact token match (fastest, highest confidence)
  const exactMatch = parsedZones.find(({ tokens }) => tokens.includes(normalizedCity));
  if (exactMatch) return exactMatch.zone;

  // 2. Safe variation match (reject explicit negations and conflicting known PK cities)
  if (!NEGATION_PREFIX_RE.test(normalizedCity)) {
    const variationMatch = parsedZones.find(({ tokens }) => {
      if (tokens.length === 0) return false;
      const matchedToken = tokens.some((token) => token.length >= 3 && containsWholeTerm(normalizedCity, token));
      if (!matchedToken) return false;
      const tokenSet = new Set(tokens);
      // Reject if input mentions any other known Pakistani city outside this zone's tokens
      for (const knownCity of KNOWN_PK_CITY_TOKENS) {
        if (tokenSet.has(knownCity)) continue;
        if (containsWholeTerm(normalizedCity, knownCity)) {
          return false;
        }
      }
      return true;
    });
    if (variationMatch) return variationMatch.zone;
  }

  return activeZones.find((z) => z.isDefault) ?? activeZones[0];
}
