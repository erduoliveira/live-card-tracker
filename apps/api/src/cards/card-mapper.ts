/**
 * The boundary between the database and the domain.
 *
 * In Postgres money is BIGINT; in the domain it is `Cents` (integer cents as
 * a `number`), because `JSON.stringify` cannot serialize `bigint` and the API
 * is REST. This is the only layer that knows both representations — past here,
 * nothing sees `bigint`.
 *
 * The bank limit is derived here, always via `resolveBankLimit` from `shared`,
 * rather than read from an "effective" limit column. We store only raw facts
 * (what Plaid returned, what the user entered) so there are never two answers
 * to the same question.
 */

import {
  type CardBalanceInput,
  type CardUsageResult,
  type Cents,
  type LimitSource,
  centsFromBigInt,
  cents,
  computeCardUsage,
  resolveBankLimit,
} from '@ret/shared';

/** The slice of `Account` needed for usage calculation. */
export interface AccountRow {
  readonly bankLimitPlaidCents: bigint | null;
  readonly bankLimitManualCents: bigint | null;
  readonly balanceCurrentCents: bigint | null;
  readonly balanceAvailableCents: bigint | null;
  readonly myLimitCents: bigint | null;
}

function toCents(value: bigint | null): Cents | null {
  return value === null ? null : centsFromBigInt(value);
}

export interface ResolvedLimit {
  readonly bankLimitCents: Cents | null;
  readonly limitSource: LimitSource | null;
}

/**
 * Precedence: what Plaid reported, then derived from current + available,
 * then what the user entered manually.
 *
 * Manual comes last on purpose. It is only recorded when Plaid reported
 * nothing; if the bank later starts reporting a limit, bank data must win —
 * otherwise a value typed months ago would freeze the bar.
 */
export function resolveLimitForRow(row: AccountRow): ResolvedLimit {
  const resolved = resolveBankLimit({
    plaidLimitCents: toCents(row.bankLimitPlaidCents),
    plaidCurrentCents: toCents(row.balanceCurrentCents),
    plaidAvailableCents: toCents(row.balanceAvailableCents),
    manualLimitCents: toCents(row.bankLimitManualCents),
  });
  return resolved === null
    ? { bankLimitCents: null, limitSource: null }
    : { bankLimitCents: resolved.limitCents, limitSource: resolved.source };
}

export function toCardBalanceInput(
  row: AccountRow,
  pendingSumCents: Cents,
  options?: { readonly currentIncludesPending?: boolean },
): CardBalanceInput {
  const { bankLimitCents, limitSource } = resolveLimitForRow(row);

  const base = {
    bankLimitCents,
    limitSource,
    balanceCurrentCents: toCents(row.balanceCurrentCents),
    balanceAvailableCents: toCents(row.balanceAvailableCents),
    pendingSumCents,
    myLimitCents: toCents(row.myLimitCents),
  };

  // `exactOptionalPropertyTypes` disallows passing the key with `undefined`.
  return options?.currentIncludesPending === undefined
    ? base
    : { ...base, currentIncludesPending: options.currentIncludesPending };
}

export function computeUsageForRow(
  row: AccountRow,
  pendingSumCents: Cents,
  options?: { readonly currentIncludesPending?: boolean },
): CardUsageResult {
  return computeCardUsage(toCardBalanceInput(row, pendingSumCents, options));
}

/** Pending transaction sum from a Prisma `aggregate`, which may be null. */
export function pendingSumFromAggregate(sum: bigint | null | undefined): Cents {
  return sum === null || sum === undefined ? cents(0) : centsFromBigInt(sum);
}
