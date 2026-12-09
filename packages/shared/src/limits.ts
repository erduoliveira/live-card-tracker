import {
  type Cents,
  ZERO,
  addCents,
  cents,
  clampAtZero,
  formatCents,
  subCents,
} from './money';

/** Where the bank limit came from. */
export type LimitSource =
  /** `balances.limit` from Plaid. */
  | 'plaid'
  /** Derived from `current + available` when `limit` came back null. */
  | 'derived'
  /** Entered by the user because Plaid did not report it. */
  | 'manual';

/** Usage band. The label exists so status does not rely on colour alone. */
export type Band = 'ok' | 'near' | 'at';

export const BAND_NEAR_PERCENT = 70;
export const BAND_AT_PERCENT = 90;

export const BAND_STYLE: Readonly<
  Record<Band, { readonly bar: string; readonly text: string | null; readonly label: string | null }>
> = {
  ok: { bar: '#3B5BDB', text: null, label: null },
  near: { bar: '#E08A1E', text: '#92400E', label: 'Close to limit' },
  at: { bar: '#9F1239', text: '#9F1239', label: 'At limit' },
};

export interface CardBalanceInput {
  /** Bank limit from any source. Null = not known yet. */
  readonly bankLimitCents: Cents | null;
  readonly limitSource: LimitSource | null;
  /** `balances.current` — reported balance owed. */
  readonly balanceCurrentCents: Cents | null;
  /** `balances.available` — reported available credit. */
  readonly balanceAvailableCents: Cents | null;
  /** Sum of transactions with `pending = true` in our database. */
  readonly pendingSumCents: Cents;
  /**
   * Some banks already include pending authorizations in `current`, others
   * do not, and Plaid doesn't say which is which. While the source uses
   * `limit − available` this doesn't matter; on the manual path it does, and
   * adding pending twice would inflate the used amount. Defaults to `false`,
   * and the flag exists so it can be tuned per institution once there is real
   * data to compare.
   */
  readonly currentIncludesPending?: boolean;
  /** Self-imposed limit. Null = uses the bank's limit. */
  readonly myLimitCents: Cents | null;
}

export interface BankLimitView {
  readonly bankLimitCents: Cents;
  /** Fraction of the bank limit already used — the thin bar on the detail screen. */
  readonly usedRatioOfBank: number;
  /** Where to place the "my limit" marker on the thin bar. */
  readonly myLimitMarkerRatio: number;
  /** How much credit the bank still allows, ignoring my limit. */
  readonly bankRemainingCents: Cents;
}

export interface CardUsage {
  readonly usedCents: Cents;
  /** Effective limit: my limit when set, otherwise the bank's limit. */
  readonly effectiveLimitCents: Cents;
  readonly remainingCents: Cents;
  /** Unclamped — drives the band, and may exceed 1. */
  readonly ratio: number;
  /** Clamped to [0, 1] — drives the rendered bar width. */
  readonly barRatio: number;
  readonly band: Band;
  readonly limitInForce: 'my_limit' | 'bank_limit';
  /** Amount over the limit in force. Zero when not exceeded. */
  readonly overByCents: Cents;
  /** Present only when both my limit AND the bank limit exist. */
  readonly bankLimitView: BankLimitView | null;
}

export type CardUsageResult =
  | { readonly status: 'ok'; readonly usage: CardUsage }
  /** `balances.limit` came back null and the user hasn't provided it yet. */
  | { readonly status: 'needs_bank_limit' }
  /** We have a limit, but Plaid did not return enough balance data to compute usage. */
  | { readonly status: 'needs_balance' };

/**
 * The band is decided using integer arithmetic on purpose: `1050/1500 >= 0.7`
 * depends on floating-point rounding, whereas `1050 * 100 >= 1500 * 70` is exact.
 * The 70% and 90% boundaries are precisely where the colour changes.
 */
export function bandFor(usedCents: Cents, effectiveLimitCents: Cents): Band {
  if (effectiveLimitCents <= 0) return 'at';
  if (usedCents * 100 >= effectiveLimitCents * BAND_AT_PERCENT) return 'at';
  if (usedCents * 100 >= effectiveLimitCents * BAND_NEAR_PERCENT) return 'near';
  return 'ok';
}

/**
 * How much of the card has been used.
 *
 * With a limit from Plaid: `limit − available`, which includes pending
 * authorizations — this is the number that answers "how much can I still spend".
 *
 * With a user-entered limit: `current + pending`. Mixing a user-entered limit
 * with the bank's `available` would produce nonsense, since the two don't refer
 * to the same total.
 */
function computeUsed(input: CardBalanceInput): Cents | null {
  const { bankLimitCents, limitSource, balanceCurrentCents, balanceAvailableCents } = input;

  if (
    (limitSource === 'plaid' || limitSource === 'derived') &&
    bankLimitCents !== null &&
    balanceAvailableCents !== null
  ) {
    return clampAtZero(subCents(bankLimitCents, balanceAvailableCents));
  }

  if (balanceCurrentCents !== null) {
    const pending = input.currentIncludesPending === true ? ZERO : input.pendingSumCents;
    return clampAtZero(addCents(balanceCurrentCents, pending));
  }

  return null;
}

export function computeCardUsage(input: CardBalanceInput): CardUsageResult {
  const { bankLimitCents, myLimitCents } = input;

  if (bankLimitCents === null && myLimitCents === null) {
    return { status: 'needs_bank_limit' };
  }

  const usedCents = computeUsed(input);
  if (usedCents === null) {
    return { status: 'needs_balance' };
  }

  const usesMyLimit = myLimitCents !== null;
  const effectiveLimitCents = myLimitCents ?? bankLimitCents;
  if (effectiveLimitCents === null) {
    return { status: 'needs_bank_limit' };
  }

  const ratio = effectiveLimitCents > 0 ? usedCents / effectiveLimitCents : 1;

  return {
    status: 'ok',
    usage: {
      usedCents,
      effectiveLimitCents,
      remainingCents: clampAtZero(subCents(effectiveLimitCents, usedCents)),
      ratio,
      barRatio: Math.min(1, Math.max(0, ratio)),
      band: bandFor(usedCents, effectiveLimitCents),
      limitInForce: usesMyLimit ? 'my_limit' : 'bank_limit',
      overByCents: clampAtZero(subCents(usedCents, effectiveLimitCents)),
      bankLimitView:
        usesMyLimit && bankLimitCents !== null && bankLimitCents > 0
          ? {
              bankLimitCents,
              usedRatioOfBank: Math.min(1, usedCents / bankLimitCents),
              myLimitMarkerRatio: Math.min(1, myLimitCents / bankLimitCents),
              bankRemainingCents: clampAtZero(subCents(bankLimitCents, usedCents)),
            }
          : null,
    },
  };
}

/*
 * Validation for the "Edit my limit" screen, matching the spec table.
 */

export type MyLimitValidation =
  | { readonly ok: true; readonly help: string }
  | { readonly ok: false; readonly message: string };

export const MY_LIMIT_HELP = 'Type the amount starting from the cents';

export function validateMyLimit(
  valueCents: Cents,
  bankLimitCents: Cents | null,
): MyLimitValidation {
  if (valueCents <= 0) {
    return { ok: false, message: 'Enter an amount greater than zero' };
  }
  if (bankLimitCents !== null && valueCents >= bankLimitCents) {
    return {
      ok: false,
      message: `Must be less than your card limit (${formatCents(bankLimitCents)})`,
    };
  }
  return { ok: true, help: MY_LIMIT_HELP };
}

/**
 * Resolves the bank limit from what Plaid returned.
 * Uses `limit` when present; otherwise `current + available`, which adds up on
 * banks that report both; otherwise the value the user entered manually.
 */
export function resolveBankLimit(args: {
  readonly plaidLimitCents: Cents | null;
  readonly plaidCurrentCents: Cents | null;
  readonly plaidAvailableCents: Cents | null;
  readonly manualLimitCents: Cents | null;
}): { readonly limitCents: Cents; readonly source: LimitSource } | null {
  if (args.plaidLimitCents !== null && args.plaidLimitCents > 0) {
    return { limitCents: args.plaidLimitCents, source: 'plaid' };
  }
  if (args.plaidCurrentCents !== null && args.plaidAvailableCents !== null) {
    const derived = addCents(args.plaidCurrentCents, args.plaidAvailableCents);
    if (derived > 0) return { limitCents: derived, source: 'derived' };
  }
  if (args.manualLimitCents !== null && args.manualLimitCents > 0) {
    return { limitCents: args.manualLimitCents, source: 'manual' };
  }
  return null;
}

/** Portfolio totals — the dark summary card at the top of home. */
export interface PortfolioTotals {
  readonly totalUsedCents: Cents;
  readonly totalEffectiveLimitCents: Cents;
  readonly totalRemainingCents: Cents;
  readonly ratio: number;
  readonly barRatio: number;
  readonly cardCount: number;
  /** "2 using your own limit" */
  readonly usingMyLimitCount: number;
  /** Cards excluded from totals because their bank limit is missing. */
  readonly needsAttentionCount: number;
}

export function computePortfolioTotals(
  results: readonly CardUsageResult[],
): PortfolioTotals {
  const ok = results.filter(
    (r): r is Extract<CardUsageResult, { status: 'ok' }> => r.status === 'ok',
  );

  const totalUsedCents = addCents(...ok.map((r) => r.usage.usedCents));
  const totalEffectiveLimitCents = addCents(...ok.map((r) => r.usage.effectiveLimitCents));
  const ratio = totalEffectiveLimitCents > 0 ? totalUsedCents / totalEffectiveLimitCents : 0;

  return {
    totalUsedCents,
    totalEffectiveLimitCents,
    totalRemainingCents: clampAtZero(subCents(totalEffectiveLimitCents, totalUsedCents)),
    ratio,
    barRatio: Math.min(1, Math.max(0, ratio)),
    cardCount: results.length,
    usingMyLimitCount: ok.filter((r) => r.usage.limitInForce === 'my_limit').length,
    needsAttentionCount: results.length - ok.length,
  };
}

/** "4 cards · 2 using your own limit" */
export function formatPortfolioSubtitle(totals: PortfolioTotals): string {
  const cards = `${totals.cardCount} ${totals.cardCount === 1 ? 'card' : 'cards'}`;
  if (totals.usingMyLimitCount === 0) return cards;
  return `${cards} · ${totals.usingMyLimitCount} using your own limit`;
}

export { cents, type Cents };
