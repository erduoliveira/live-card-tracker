import { describe, expect, it } from 'vitest';
import {
  MAX_CENTS,
  addCents,
  cents,
  centsFromBigInt,
  centsFromPlaidAmount,
  centsToBigInt,
  clampAtZero,
  formatCents,
  formatCentsBare,
  formatCentsWhole,
  isCents,
  subCents,
} from './money';

describe('cents', () => {
  it('accepts integers in range', () => {
    expect(cents(118000)).toBe(118000);
    expect(cents(0)).toBe(0);
    expect(cents(-500)).toBe(-500);
  });

  it('rejects fractional numbers, infinity, and NaN', () => {
    expect(() => cents(1.5)).toThrow(RangeError);
    expect(() => cents(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => cents(Number.NaN)).toThrow(RangeError);
  });

  it('rejects values above the maximum', () => {
    expect(() => cents(MAX_CENTS + 1)).toThrow(RangeError);
  });

  it('isCents discriminates valid cents', () => {
    expect(isCents(100)).toBe(true);
    expect(isCents(1.5)).toBe(false);
    expect(isCents('100')).toBe(false);
  });
});

describe('centsFromPlaidAmount', () => {
  it('converts transaction amounts from the design without losing a cent', () => {
    expect(centsFromPlaidAmount(84.37)).toBe(8437);
    expect(centsFromPlaidAmount(46.1)).toBe(4610);
    expect(centsFromPlaidAmount(129.99)).toBe(12999);
    expect(centsFromPlaidAmount(6.45)).toBe(645);
    expect(centsFromPlaidAmount(212.8)).toBe(21280);
    expect(centsFromPlaidAmount(15.49)).toBe(1549);
  });

  it('handles values where floating-point arithmetic drifts', () => {
    // 571.4 * 100 yields 57139.99999999999 in floating point.
    expect(centsFromPlaidAmount(571.4)).toBe(57140);
    expect(centsFromPlaidAmount(0.07)).toBe(7);
    expect(centsFromPlaidAmount(1.13)).toBe(113);
    expect(centsFromPlaidAmount(4404.3)).toBe(440430);
  });

  it('rejects non-numbers', () => {
    expect(() => centsFromPlaidAmount(Number.NaN)).toThrow(TypeError);
  });
});

describe('bigint at the database boundary', () => {
  it('round-trips', () => {
    expect(centsFromBigInt(118000n)).toBe(118000);
    expect(centsToBigInt(cents(118000))).toBe(118000n);
  });

  it('rejects out-of-range bigint instead of silently truncating', () => {
    expect(() => centsFromBigInt(99_999_999_999_999n)).toThrow(RangeError);
  });
});

describe('arithmetic', () => {
  it('adds and subtracts', () => {
    expect(addCents(cents(118000), cents(234000))).toBe(352000);
    expect(subCents(cents(150000), cents(118000))).toBe(32000);
  });

  it('empty sum is zero', () => {
    expect(addCents()).toBe(0);
  });

  it('clampAtZero keeps "Left" from going negative', () => {
    expect(clampAtZero(cents(-500))).toBe(0);
    expect(clampAtZero(cents(500))).toBe(500);
  });
});

describe('en-US formatting', () => {
  it('formats as US users expect', () => {
    expect(formatCents(cents(118000))).toBe('$1,180.00');
    expect(formatCents(cents(32000))).toBe('$320.00');
    expect(formatCents(cents(440430))).toBe('$4,404.30');
    expect(formatCents(cents(1310000))).toBe('$13,100.00');
    expect(formatCents(cents(2860))).toBe('$28.60');
    expect(formatCents(cents(645))).toBe('$6.45');
    expect(formatCents(cents(0))).toBe('$0.00');
  });

  it('does NOT use the Brazilian punctuation from the original design', () => {
    // The design was written with "$1.180,00". The app targets US users and
    // US cards: comma separates thousands and period separates cents.
    const formatted = formatCents(cents(118000));
    expect(formatted).not.toBe('$1.180,00');
    expect(formatted).toBe('$1,180.00');
  });

  it('places the minus sign before the currency symbol', () => {
    expect(formatCents(cents(-118000))).toBe('-$1,180.00');
  });

  it('widget truncates to whole dollars', () => {
    expect(formatCentsWhole(cents(440430))).toBe('$4,404');
    expect(formatCentsWhole(cents(1310000))).toBe('$13,100');
    expect(formatCentsWhole(cents(32000))).toBe('$320');
    expect(formatCentsWhole(cents(150000))).toBe('$1,500');
    // Truncate, never round: never show more available credit than reality.
    expect(formatCentsWhole(cents(118090))).toBe('$1,180');
  });

  it('truncates negative amounts as well without flipping the sign', () => {
    expect(formatCentsWhole(cents(-118090))).toBe('-$1,180');
  });

  it('bare version without currency symbol', () => {
    expect(formatCentsBare(cents(118000))).toBe('1,180.00');
  });
});
