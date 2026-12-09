/**
 * Money is always an integer number of cents. Never a float.
 *
 * In the database columns are BIGINT; at the repository boundary they become
 * `number`, because `JSON.stringify` does not serialize `bigint` and the API
 * is REST. The conversion is safe: `Number.MAX_SAFE_INTEGER` is 90 trillion
 * dollars in cents.
 *
 * The app targets US users and US cards, so formatting is en-US: `$1,180.00`.
 * `Intl` handles this natively — unlike the original design, which asked for
 * dollars with Brazilian punctuation that does not exist in any locale.
 */

declare const centsBrand: unique symbol;

/** Integer number of cents. Use `cents()` to construct. */
export type Cents = number & { readonly [centsBrand]: true };

/** Largest value accepted in a money field: $99,999,999.99. */
export const MAX_CENTS = 9_999_999_999;

export function isCents(value: unknown): value is Cents {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    Math.abs(value) <= MAX_CENTS
  );
}

/** Constructs `Cents` from an integer. Throws if not a valid integer. */
export function cents(value: number): Cents {
  if (!isCents(value)) {
    throw new RangeError(
      `cents must be an integer between -${MAX_CENTS} and ${MAX_CENTS}, received: ${value}`,
    );
  }
  return value;
}

export const ZERO = cents(0);

/**
 * Converts the decimal Plaid sends (`84.37`) into cents (`8437`).
 *
 * `Math.round(84.37 * 100)` is accurate because Plaid amounts have at most
 * two decimal places; the pathological rounding case (`1.005 * 100` yielding
 * `100.49999...`) would require a third decimal place, which doesn't occur here.
 */
export function centsFromPlaidAmount(amount: number): Cents {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) {
    throw new TypeError(`Plaid amount is not a finite number: ${amount}`);
  }
  return cents(Math.round(amount * 100));
}

/** Converts a database BIGINT into `Cents`. */
export function centsFromBigInt(value: bigint): Cents {
  if (value > BigInt(MAX_CENTS) || value < BigInt(-MAX_CENTS)) {
    throw new RangeError(`cents out of supported range: ${value}`);
  }
  return cents(Number(value));
}

export function centsToBigInt(value: Cents): bigint {
  return BigInt(value);
}

export function addCents(...values: readonly Cents[]): Cents {
  return cents(values.reduce<number>((sum, v) => sum + v, 0));
}

export function subCents(a: Cents, b: Cents): Cents {
  return cents(a - b);
}

/** Never negative — used for "Left", which makes no sense below zero. */
export function clampAtZero(value: Cents): Cents {
  return value < 0 ? ZERO : value;
}

/* en-US formatting. */

export const LOCALE = 'en-US';
export const CURRENCY = 'USD';

const MONEY = new Intl.NumberFormat(LOCALE, {
  style: 'currency',
  currency: CURRENCY,
});

const MONEY_WHOLE = new Intl.NumberFormat(LOCALE, {
  style: 'currency',
  currency: CURRENCY,
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const PLAIN = new Intl.NumberFormat(LOCALE, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** `118000` → `"$1,180.00"`. Negative values become `"-$1,180.00"`. */
export function formatCents(value: Cents): string {
  return MONEY.format(value / 100);
}

/**
 * `118000` → `"$1,180"`. Whole dollars, as required by the widgets.
 * Truncates rather than rounding: `$1,180.90` becomes `$1,180`, so we never
 * display an available amount higher than what is actually available.
 */
export function formatCentsWhole(value: Cents): string {
  const sign = value < 0 ? -1 : 1;
  return MONEY_WHOLE.format(sign * Math.trunc(Math.abs(value) / 100));
}

/**
 * Drops `.00` only when there are no cents: `150000` → `"$1,500"`, but
 * `140725` → `"$1,407.25"`. For limits, which are almost always whole
 * dollars, where the cents would be noise — never rounds a real amount.
 */
export function formatCentsCompact(value: Cents): string {
  return value % 100 === 0 ? MONEY_WHOLE.format(value / 100) : MONEY.format(value / 100);
}

/** Numeric part only, without currency symbol: `118000` → `"1,180.00"`. */
export function formatCentsBare(value: Cents): string {
  return PLAIN.format(value / 100);
}
