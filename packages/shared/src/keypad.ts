/**
 * Cents-based numeric keypad, like in banking apps: the amount fills from
 * right to left. `1 2 5 0 0 0` becomes `$1,250.00`.
 *
 * Everything here is a pure function over an integer number of cents, so the
 * app can test input handling without mounting any screen.
 */

import { type Cents, MAX_CENTS, ZERO, cents } from './money';

export type KeypadKey =
  | { readonly kind: 'digit'; readonly value: number }
  | { readonly kind: 'double-zero' }
  | { readonly kind: 'backspace' }
  | { readonly kind: 'clear' };

export const DIGIT_KEYS: readonly KeypadKey[] = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((value) => ({
  kind: 'digit' as const,
  value,
}));

export function digitKey(value: number): KeypadKey {
  if (!Number.isInteger(value) || value < 0 || value > 9) {
    throw new RangeError(`digit must be 0–9, received: ${value}`);
  }
  return { kind: 'digit', value };
}

export const DOUBLE_ZERO: KeypadKey = { kind: 'double-zero' };
export const BACKSPACE: KeypadKey = { kind: 'backspace' };
export const CLEAR: KeypadKey = { kind: 'clear' };

/**
 * Applies a key press to the current amount.
 *
 * Any key that would overflow `MAX_CENTS` is ignored — the value stays as it
 * was rather than truncating to a number the user did not type.
 */
export function pressKey(current: Cents, key: KeypadKey): Cents {
  switch (key.kind) {
    case 'digit': {
      const next = current * 10 + key.value;
      return next > MAX_CENTS ? current : cents(next);
    }
    case 'double-zero': {
      const next = current * 100;
      return next > MAX_CENTS ? current : cents(next);
    }
    case 'backspace':
      return cents(Math.trunc(current / 10));
    case 'clear':
      return ZERO;
  }
}

/** Applies a sequence of keys. Useful in tests and for pasting an amount. */
export function pressKeys(current: Cents, keys: readonly KeypadKey[]): Cents {
  return keys.reduce(pressKey, current);
}

/**
 * Converts a key string into a key sequence: `"125000"` is six digits,
 * `"<"` is backspace, `"_"` is `"00"`. For tests and seeding only.
 */
export function parseKeySequence(input: string): readonly KeypadKey[] {
  return [...input].map((char) => {
    if (char >= '0' && char <= '9') return digitKey(Number(char));
    if (char === '<') return BACKSPACE;
    if (char === '_') return DOUBLE_ZERO;
    throw new SyntaxError(`unknown key: ${char}`);
  });
}
