/**
 * Plaid transaction → `transactions` row.
 *
 * Pure: takes the object from `/transactions/sync` and returns the fields we
 * store. Lets us test the tricky edge cases — pending without a timestamp,
 * merchant without a clean name, missing currency — without Sandbox.
 */

import { type Cents, centsFromPlaidAmount } from '@ret/shared';

/** The subset of Plaid's `Transaction` that we use. */
export interface PlaidTransactionLike {
  readonly transaction_id: string;
  readonly account_id: string;
  readonly pending: boolean;
  readonly pending_transaction_id?: string | null;
  /** Positive = outflow, following Plaid's convention for credit cards. */
  readonly amount: number;
  readonly iso_currency_code?: string | null;
  readonly unofficial_currency_code?: string | null;
  readonly date: string;
  readonly authorized_date?: string | null;
  readonly datetime?: string | null;
  readonly authorized_datetime?: string | null;
  readonly name: string;
  readonly merchant_name?: string | null;
  readonly merchant_entity_id?: string | null;
  readonly logo_url?: string | null;
  readonly website?: string | null;
  readonly personal_finance_category?: unknown;
  readonly payment_channel?: string | null;
}

export interface MappedTransaction {
  readonly plaidTransactionId: string;
  readonly plaidAccountId: string;
  readonly pendingTransactionId: string | null;
  readonly pending: boolean;
  readonly amountCents: Cents;
  readonly isoCurrencyCode: string | null;
  readonly date: Date;
  readonly authorizedDate: Date | null;
  readonly datetime: Date | null;
  readonly authorizedDatetime: Date | null;
  readonly name: string;
  readonly merchantName: string | null;
  readonly merchantEntityId: string | null;
  readonly logoUrl: string | null;
  readonly website: string | null;
  readonly personalFinanceCategory: unknown;
  readonly paymentChannel: string | null;
}

/**
 * Date-only string (`YYYY-MM-DD`) becomes UTC midnight.
 *
 * `new Date('2026-11-13')` already parses as UTC, but being explicit prevents
 * someone from "fixing" it to `new Date(y, m, d)`, which uses the server's
 * timezone and shifts the day depending on where the machine runs.
 */
function parseDateOnly(value: string | null | undefined): Date | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function parseInstant(value: string | null | undefined): Date | null {
  if (typeof value !== 'string' || value === '') return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function orNull(value: string | null | undefined): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

export function mapTransaction(txn: PlaidTransactionLike): MappedTransaction {
  const date = parseDateOnly(txn.date);
  if (date === null) {
    // A transaction without a date has nowhere to be listed. Failing here is
    // better than storing a row that silently disappears from the UI.
    throw new TypeError(`transaction ${txn.transaction_id} has no valid date: ${txn.date}`);
  }

  return {
    plaidTransactionId: txn.transaction_id,
    plaidAccountId: txn.account_id,
    pendingTransactionId: orNull(txn.pending_transaction_id),
    pending: txn.pending === true,
    amountCents: centsFromPlaidAmount(txn.amount),
    isoCurrencyCode: orNull(txn.iso_currency_code) ?? orNull(txn.unofficial_currency_code),
    date,
    authorizedDate: parseDateOnly(txn.authorized_date),
    datetime: parseInstant(txn.datetime),
    authorizedDatetime: parseInstant(txn.authorized_datetime),
    name: txn.name,
    merchantName: orNull(txn.merchant_name),
    merchantEntityId: orNull(txn.merchant_entity_id),
    logoUrl: orNull(txn.logo_url),
    website: orNull(txn.website),
    personalFinanceCategory: txn.personal_finance_category ?? null,
    paymentChannel: orNull(txn.payment_channel),
  };
}

/**
 * The name shown in the UI.
 *
 * `merchant_name` is the clean name ("Publix"); `name` is the raw bank
 * descriptor ("PUBLIX #1234 ORLANDO FL"). We prefer the clean one, though it is
 * frequently null — in which case the raw descriptor is better than nothing.
 */
export function displayName(txn: Pick<MappedTransaction, 'merchantName' | 'name'>): string {
  return txn.merchantName ?? txn.name;
}

/**
 * The instant the UI uses for "Today, 6:42 PM".
 *
 * Order of preference: authorization time (when the expense actually happened),
 * then `datetime`, then the date-only value. The first two are null for most
 * banks, so the third is the common case — and then the UI shows only the day,
 * without fabricating a time.
 */
export function occurredAt(txn: MappedTransaction): { at: Date; hasTime: boolean } {
  const withTime = txn.authorizedDatetime ?? txn.datetime;
  if (withTime !== null) return { at: withTime, hasTime: true };
  return { at: txn.authorizedDate ?? txn.date, hasTime: false };
}
