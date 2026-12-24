import { describe, expect, it } from 'vitest';
import {
  matchShippingZoneForCity,
  normalizeOrderLimits,
  normalizePakistaniPhone,
  normalizePakistanProvince,
  sanitizeSafeHref,
  toPublicOrderLimits,
  validateCity,
  validateEmail,
  validatePakistaniPhone,
  validatePersonName,
  validatePostalCode,
  validateStreetAddress,
  validateTransactionRef,
} from '../validation.js';

describe('@ethereal/shared validation helpers', () => {
  it('normalizes valid Pakistani mobile formats to 03XXXXXXXXX', () => {
    expect(normalizePakistaniPhone('+92 300 4567891')).toBe('03004567891');
    expect(normalizePakistaniPhone('0092-321-9876543')).toBe('03219876543');
    expect(normalizePakistaniPhone('923331234568')).toBe('03331234568');
    expect(normalizePakistaniPhone('3451234567')).toBe('03451234567');
    expect(normalizePakistaniPhone('0301-4582917')).toBe('03014582917');
  });

  it('rejects dummy, sequential, invalid-prefix, and non-numeric phone numbers', () => {
    expect(validatePakistaniPhone('03000000000').ok).toBe(false);
    expect(validatePakistaniPhone('03111111111').ok).toBe(false);
    expect(validatePakistaniPhone('03210000000').ok).toBe(false);
    expect(validatePakistaniPhone('03123456789').ok).toBe(false);
    expect(validatePakistaniPhone('03801234567').ok).toBe(false);
    expect(validatePakistaniPhone('abc03004567891').ok).toBe(false);
    expect(validatePakistaniPhone('12345').ok).toBe(false);
    expect(validatePakistaniPhone('+92 300 4567891').ok).toBe(true);
  });

  it('validates names, cities, provinces, addresses, postal codes, emails, and txRefs', () => {
    expect(validatePersonName('Hamza').ok).toBe(true);
    expect(validatePersonName('test').ok).toBe(false);
    expect(validatePersonName('aaaa').ok).toBe(false);
    expect(validatePersonName('<script>').ok).toBe(false);
    expect(validatePersonName('A').ok).toBe(false);

    expect(validateStreetAddress('House 14-B, Street 7, Clifton Block 4').ok).toBe(true);
    expect(validateStreetAddress('Karachi').ok).toBe(false);
    expect(validateStreetAddress('aaaaaaaaaaaa').ok).toBe(false);
    expect(validateStreetAddress('Short st').ok).toBe(false);
    expect(validateStreetAddress('House 12 <b>Block 4</b>').ok).toBe(false);

    expect(validateCity('Lahore').ok).toBe(true);
    expect(validateCity('Karachi, Sindh').ok).toBe(true);
    expect(validateCity('North Nazimabad, Karachi').ok).toBe(true);
    expect(validateCity('test').ok).toBe(false);
    expect(validateCity('12345').ok).toBe(false);

    expect(normalizePakistanProvince('Islamabad (ICT)')).toBe('Islamabad Capital Territory');
    expect(normalizePakistanProvince('Azad Kashmir')).toBe('Azad Jammu & Kashmir');
    expect(normalizePakistanProvince('KPK')).toBe('Khyber Pakhtunkhwa');
    expect(normalizePakistanProvince('GB')).toBe('Gilgit-Baltistan');
    expect(normalizePakistanProvince('Narnia')).toBeNull();

    expect(validatePostalCode('').ok).toBe(true);
    expect(validatePostalCode('75500').ok).toBe(true);
    expect(validatePostalCode('7550').ok).toBe(false);
    expect(validatePostalCode('ABCDE').ok).toBe(false);

    expect(validateEmail('buyer@example.com', true).ok).toBe(true);
    expect(validateEmail('', true).ok).toBe(false);
    expect(validateEmail('', false).ok).toBe(true);
    expect(validateEmail('bad@@domain..com', true).ok).toBe(false);

    expect(validateTransactionRef('TXN-98421023').ok).toBe(true);
    expect(validateTransactionRef('TXN#1234').ok).toBe(true);
    expect(validateTransactionRef('TID:98765').ok).toBe(true);
    expect(validateTransactionRef('ab').ok).toBe(false);
    expect(validateTransactionRef('<img src=x>').ok).toBe(false);
  });

  it('sanitizes unsafe href schemes', () => {
    expect(sanitizeSafeHref('/shop')).toBe('/shop');
    expect(sanitizeSafeHref('https://instagram.com/ethere4l.clo')).toBe('https://instagram.com/ethere4l.clo');
    expect(sanitizeSafeHref('mailto:hello@example.com')).toBe('mailto:hello@example.com');
    expect(sanitizeSafeHref('tel:+923001234567')).toBe('tel:+923001234567');
    expect(sanitizeSafeHref('javascript:alert(1)')).toBe('');
    expect(sanitizeSafeHref('data:text/html,<script>alert(1)</script>')).toBe('');
    expect(sanitizeSafeHref('//evil.example/path')).toBe('');
  });

  it('matches shipping zones strictly by exact city token (blocks substring spoofing)', () => {
    const zones = [
      {
        id: 'zone-karachi',
        name: 'Karachi Flat',
        cityMatch: 'karachi, khi',
        ratePaisa: 25000,
        estimatedDaysMin: 2,
        estimatedDaysMax: 3,
        estimateDisclaimer: 'est',
        isDefault: false,
        isActive: true,
      },
      {
        id: 'zone-nationwide',
        name: 'Nationwide',
        cityMatch: null,
        ratePaisa: 40000,
        estimatedDaysMin: 3,
        estimatedDaysMax: 6,
        estimateDisclaimer: 'est',
        isDefault: true,
        isActive: true,
      },
    ];
    expect(matchShippingZoneForCity(zones, 'Karachi')?.id).toBe('zone-karachi');
    expect(matchShippingZoneForCity(zones, ' karachi ')?.id).toBe('zone-karachi');
    expect(matchShippingZoneForCity(zones, 'Karachi, Sindh')?.id).toBe('zone-karachi');
    expect(matchShippingZoneForCity(zones, 'DHA Karachi')?.id).toBe('zone-karachi');
    expect(matchShippingZoneForCity(zones, 'Karachi South')?.id).toBe('zone-karachi');
    expect(matchShippingZoneForCity(zones, 'North Nazimabad, Karachi')?.id).toBe('zone-karachi');
    expect(matchShippingZoneForCity(zones, 'not karachi')?.id).toBe('zone-nationwide');
    expect(matchShippingZoneForCity(zones, 'outside karachi')?.id).toBe('zone-nationwide');
    expect(matchShippingZoneForCity(zones, 'Lahore Karachi')?.id).toBe('zone-nationwide');
    expect(matchShippingZoneForCity(zones, 'Islamabad, Karachi')?.id).toBe('zone-nationwide');
    expect(matchShippingZoneForCity(zones, 'Lahore')?.id).toBe('zone-nationwide');
  });

  it('normalizes order limits and omits internal fields from public limits', () => {
    const limits = normalizeOrderLimits({
      maxQtyPerVariant: 999,
      maxTotalUnitsPerOrder: 0,
      maxCodOrderPaisa: -100,
      turnstileEnabled: true,
      turnstileSiteKey: '0x4AAA',
    });
    expect(limits.maxQtyPerVariant).toBe(20);
    expect(limits.maxTotalUnitsPerOrder).toBe(1);
    expect(limits.maxCodOrderPaisa).toBe(0);
    const pub = toPublicOrderLimits(limits);
    expect(pub.turnstileEnabled).toBe(true);
    expect('maxPendingCodOrdersPerPhone' in pub).toBe(false);
    expect('repeatOrderCooldownMinutes' in pub).toBe(false);
  });
});
