/**
 * Plaid account → `accounts` row.
 *
 * Pure function: takes the object returned by Plaid and outputs the fields we
 * store, without touching the database or network. This makes it possible to
 * test the mapping (including tricky cases — null limit, unexpected currency,
 * non-card account) without Sandbox.
 *
 * We only record facts: `balances.limit` as received, and `current`/`available`
 * as received. The effective limit is derived on read by `resolveBankLimit`, so
 * there are never two answers to the same question.
 */

import {
  type Cents,
  type LimitSource,
  centsFromPlaidAmount,
  resolveBankLimit,
} from '@ret/shared';
import { type CardNetwork, detectCardNetwork } from '../cards/card-network';

/** The subset of Plaid's `AccountBase` that we use. */
export interface PlaidAccountLike {
  readonly account_id: string;
  readonly persistent_account_id?: string | null;
  readonly name: string;
  readonly official_name?: string | null;
  readonly mask?: string | null;
  readonly type: string;
  readonly subtype?: string | null;
  readonly balances: {
    readonly available?: number | null;
    readonly current?: number | null;
    readonly limit?: number | null;
    readonly iso_currency_code?: string | null;
    readonly unofficial_currency_code?: string | null;
    readonly last_updated_datetime?: string | null;
  };
}

export interface MappedCreditCard {
  readonly plaidAccountId: string;
  readonly persistentAccountId: string | null;
  readonly name: string;
  readonly officialName: string | null;
  readonly mask: string | null;
  readonly subtype: string | null;
  readonly balanceCurrentCents: Cents | null;
  readonly balanceAvailableCents: Cents | null;
  /** Raw `balances.limit`. Null is the common case, not an error. */
  readonly bankLimitPlaidCents: Cents | null;
  readonly isoCurrencyCode: string;
  readonly balanceLastUpdatedAt: Date | null;
  readonly cardNetwork: CardNetwork;
  /**
   * How the limit was resolved from what Plaid provided. Null means Plaid did
   * not provide enough information and the UI will have to ask. Denormalized
   * to allow filtering "pending cards" without computing row by row; this
   * function is always the writer.
   */
  readonly limitSource: LimitSource | null;
}

/** Why an account was skipped. Shown in logs and diagnostics. */
export type SkipReason =
  | { readonly kind: 'not_credit'; readonly type: string; readonly subtype: string | null }
  | { readonly kind: 'unsupported_currency'; readonly currency: string | null };

export interface SkippedAccount {
  readonly plaidAccountId: string;
  readonly name: string;
  readonly reason: SkipReason;
}

export const SUPPORTED_CURRENCIES: readonly string[] = ['USD'];

/**
 * A credit card is `type: "credit"` with `subtype: "credit card"`. A
 * `type: "credit"` with subtype "paypal" or "line of credit" is excluded: the
 * limit bar does not make sense for them.
 */
export function isCreditCard(account: PlaidAccountLike): boolean {
  return account.type === 'credit' && account.subtype === 'credit card';
}

function currencyOf(balances: PlaidAccountLike['balances']): string | null {
  return balances.iso_currency_code ?? balances.unofficial_currency_code ?? null;
}

function toCents(amount: number | null | undefined): Cents | null {
  return amount === null || amount === undefined ? null : centsFromPlaidAmount(amount);
}

function parseTimestamp(value: string | null | undefined): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function mapCreditCard(account: PlaidAccountLike): MappedCreditCard {
  const { balances } = account;

  const bankLimitPlaidCents = toCents(balances.limit);
  const balanceCurrentCents = toCents(balances.current);
  const balanceAvailableCents = toCents(balances.available);

  const resolved = resolveBankLimit({
    plaidLimitCents: bankLimitPlaidCents,
    plaidCurrentCents: balanceCurrentCents,
    plaidAvailableCents: balanceAvailableCents,
    manualLimitCents: null,
  });

  return {
    plaidAccountId: account.account_id,
    persistentAccountId: account.persistent_account_id ?? null,
    name: account.name,
    officialName: account.official_name ?? null,
    mask: account.mask ?? null,
    subtype: account.subtype ?? null,
    balanceCurrentCents,
    balanceAvailableCents,
    bankLimitPlaidCents,
    isoCurrencyCode: currencyOf(balances) ?? 'USD',
    balanceLastUpdatedAt: parseTimestamp(balances.last_updated_datetime),
    cardNetwork: detectCardNetwork(account.official_name, account.name),
    limitSource: resolved?.source ?? null,
  };
}

export interface SelectionResult {
  readonly cards: readonly MappedCreditCard[];
  readonly skipped: readonly SkippedAccount[];
}

/**
 * Separates what is included from what is skipped, along with the reason. The
 * reason matters: a user who connected their bank and did not see their card
 * appear deserves a better answer than "it didn't show up".
 */
export function selectCreditCards(
  accounts: readonly PlaidAccountLike[],
): SelectionResult {
  const cards: MappedCreditCard[] = [];
  const skipped: SkippedAccount[] = [];

  for (const account of accounts) {
    if (!isCreditCard(account)) {
      skipped.push({
        plaidAccountId: account.account_id,
        name: account.name,
        reason: {
          kind: 'not_credit',
          type: account.type,
          subtype: account.subtype ?? null,
        },
      });
      continue;
    }

    const currency = currencyOf(account.balances);
    if (currency !== null && !SUPPORTED_CURRENCIES.includes(currency)) {
      skipped.push({
        plaidAccountId: account.account_id,
        name: account.name,
        reason: { kind: 'unsupported_currency', currency },
      });
      continue;
    }

    cards.push(mapCreditCard(account));
  }

  return { cards, skipped };
}

/** User-facing message, not for logs. */
export function describeSkipReason(reason: SkipReason): string {
  switch (reason.kind) {
    case 'not_credit':
      return 'Only credit cards can be added.';
    case 'unsupported_currency':
      return `${reason.currency ?? 'Non-USD'} cards are not supported yet.`;
  }
}
