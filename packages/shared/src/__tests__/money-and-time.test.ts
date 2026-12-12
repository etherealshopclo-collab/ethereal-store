import { describe, expect, it } from 'vitest';
import {
  calculateOrderTotals,
  computeOrderRetentionEligibleAt,
  formatKarachiDate,
  formatPKR,
  getKarachiDateKey,
  isOrderRetentionExpired,
  pkrToPaisa,
} from '../index.js';

describe('PKR Money & Paisa Arithmetic', () => {
  it('converts PKR to integer paisa and formats PKR cleanly', () => {
    expect(pkrToPaisa(1800)).toBe(180000);
    expect(formatPKR(180000)).toBe('Rs. 1,800');
    expect(formatPKR(385000)).toBe('Rs. 3,850');
  });

  it('prevents negative totals and clamps fixed discounts to subtotal', () => {
    const result = calculateOrderTotals({
      subtotalPaisa: 180000,
      deliveryPaisa: 25000,
      discountType: 'fixed',
      discountValue: 500000,
    });
    expect(result.discountPaisa).toBe(180000);
    expect(result.totalPaisa).toBe(25000);
  });

  it('supports free_shipping coupon cleanly', () => {
    const result = calculateOrderTotals({
      subtotalPaisa: 360000,
      deliveryPaisa: 25000,
      discountType: 'free_shipping',
      minSpendPaisa: 300000,
    });
    expect(result.deliveryPaisa).toBe(0);
    expect(result.totalPaisa).toBe(360000);
  });
});

describe('Asia/Karachi Timezone & Strict 30-Day Retention Clock', () => {
  it('converts UTC timestamp to Asia/Karachi (+05:00) business date', () => {
    // 2026-12-11T21:00:00.000Z is 2026-12-12 02:00 AM in Karachi
    expect(getKarachiDateKey('2026-12-11T21:00:00.000Z')).toBe('2026-12-12');
    expect(formatKarachiDate('2026-12-11T21:00:00.000Z')).toContain('12');
  });

  it('computes 30-day eligibility strictly from receivedAt timestamp', () => {
    const receivedAt = '2026-01-01T10:00:00.000Z';
    const eligibleAt = computeOrderRetentionEligibleAt(receivedAt);
    expect(eligibleAt).toBe('2026-01-31T10:00:00.000Z');
    expect(isOrderRetentionExpired(receivedAt, '2026-01-31T09:59:59.000Z')).toBe(false);
    expect(isOrderRetentionExpired(receivedAt, '2026-01-31T10:00:00.000Z')).toBe(true);
  });
});
