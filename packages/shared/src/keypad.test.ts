import { describe, expect, it } from 'vitest';
import {
  BACKSPACE,
  CLEAR,
  DOUBLE_ZERO,
  digitKey,
  parseKeySequence,
  pressKey,
  pressKeys,
} from './keypad';
import { MAX_CENTS, ZERO, cents, formatCents } from './money';

describe('the spec example', () => {
  it('1 2 5 0 0 0 becomes $1,250.00', () => {
    const value = pressKeys(ZERO, parseKeySequence('125000'));
    expect(value).toBe(125000);
    expect(formatCents(value)).toBe('$1,250.00');
  });

  it('fills from the cents upward', () => {
    const steps = ['1', '12', '125', '1250', '12500', '125000'];
    let value = ZERO;
    const seen: string[] = [];
    for (const key of parseKeySequence('125000')) {
      value = pressKey(value, key);
      seen.push(String(value));
    }
    expect(seen).toEqual(steps);
  });

  it('typing 1 5 0 0 0 0 reaches the initial $1,500.00 from the design', () => {
    expect(formatCents(pressKeys(ZERO, parseKeySequence('150000')))).toBe('$1,500.00');
  });
});

describe('a digit multiplies by 10 and adds the digit', () => {
  it('starting from zero', () => {
    expect(pressKey(ZERO, digitKey(7))).toBe(7);
  });

  it('on top of an existing value', () => {
    expect(pressKey(cents(125), digitKey(0))).toBe(1250);
    expect(pressKey(cents(125), digitKey(9))).toBe(1259);
  });

  it('leading zeros do not create value', () => {
    expect(pressKeys(ZERO, parseKeySequence('000'))).toBe(0);
  });

  it('rejects digits outside 0–9', () => {
    expect(() => digitKey(10)).toThrow(RangeError);
    expect(() => digitKey(-1)).toThrow(RangeError);
    expect(() => digitKey(1.5)).toThrow(RangeError);
  });
});

describe('"00" multiplies by 100', () => {
  it('turns cents into dollars', () => {
    expect(pressKey(cents(15), DOUBLE_ZERO)).toBe(1500);
    expect(formatCents(pressKey(cents(15), DOUBLE_ZERO))).toBe('$15.00');
  });

  it('1 then "00" gives $1.00', () => {
    expect(formatCents(pressKeys(ZERO, parseKeySequence('1_')))).toBe('$1.00');
  });

  it('1 5 then "00" gives $15.00', () => {
    expect(formatCents(pressKeys(ZERO, parseKeySequence('15_')))).toBe('$15.00');
  });

  it('on zero stays zero', () => {
    expect(pressKey(ZERO, DOUBLE_ZERO)).toBe(0);
  });
});

describe('backspace divides by 10 discarding the remainder', () => {
  it('removes the last digit', () => {
    expect(pressKey(cents(125000), BACKSPACE)).toBe(12500);
    expect(pressKey(cents(1259), BACKSPACE)).toBe(125);
  });

  it('discards the remainder rather than rounding', () => {
    expect(pressKey(cents(129), BACKSPACE)).toBe(12);
    expect(pressKey(cents(9), BACKSPACE)).toBe(0);
  });

  it('stays zero on zero without underflowing', () => {
    expect(pressKey(ZERO, BACKSPACE)).toBe(0);
  });

  it('deleting everything returns to zero', () => {
    expect(pressKeys(cents(125000), parseKeySequence('<<<<<<'))).toBe(0);
  });

  it('typing and correcting — the new digit enters in the cents place', () => {
    // $1,250.00 → backspace → $125.00 → type 5 → $1,250.05.
    // Not $1,255.00: the keypad fills from the right, so 5 lands in the cents
    // place. This matches banking apps and what the spec describes.
    const value = pressKeys(ZERO, parseKeySequence('125000<5'));
    expect(formatCents(value)).toBe('$1,250.05');
  });

  it('to reach $1,255.00 the full sequence is typed', () => {
    expect(formatCents(pressKeys(ZERO, parseKeySequence('125500')))).toBe('$1,255.00');
  });
});

describe('clear', () => {
  it('resets to zero', () => {
    expect(pressKey(cents(125000), CLEAR)).toBe(0);
  });
});

describe('ceiling', () => {
  it('ignores a key that would overflow, keeping the entered value', () => {
    const atMax = cents(MAX_CENTS);
    expect(pressKey(atMax, digitKey(9))).toBe(MAX_CENTS);
    expect(pressKey(atMax, DOUBLE_ZERO)).toBe(MAX_CENTS);
  });

  it('does not truncate to a number the user did not type', () => {
    const big = cents(999_999_999);
    const next = pressKey(big, DOUBLE_ZERO); // 99,999,999,900 > MAX
    expect(next).toBe(big);
  });

  it('allows typing up to the ceiling', () => {
    const value = pressKeys(ZERO, parseKeySequence('9999999999'));
    expect(value).toBe(MAX_CENTS);
    expect(formatCents(value)).toBe('$99,999,999.99');
  });
});

describe('parseKeySequence', () => {
  it('rejects an unknown key instead of ignoring it', () => {
    expect(() => parseKeySequence('12a')).toThrow(SyntaxError);
  });
});
