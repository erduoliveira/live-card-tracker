/**
 * What the API returns for a transaction.
 *
 * Three decisions came from real data rather than the original design:
 *
 *  - **No timestamp.** All 55 transactions from the first connected bank came
 *    with a null `datetime`. The UI shows the day, and `hasTime` indicates when
 *    more detail is present — instead of fabricating "6:42 PM" as the mockup did.
 *  - **Merchant logo.** 49 of the 55 included `logo_url`. When missing, the UI
 *    falls back to the initial.
 *  - **Credits.** They exist ("CASH REWARDS STATEMENT CREDIT", -$46.77) and the
 *    original design didn't account for them. They come flagged so the UI can
 *    render them in green with the Refund label, without relying on the sign.
 */

import { type Cents, formatCents } from '@ret/shared';

export interface TransactionView {
  readonly id: string;
  /** Clean merchant name when available; otherwise the raw bank descriptor. */
  readonly name: string;
  /** Fallback initial when there is no logo. */
  readonly initial: string;
  readonly logoUrl: string | null;
  readonly amountCents: number;
  readonly display: { readonly amount: string };
  /** Negative amount: refund, statement credit, or payment. Reduces used credit. */
  readonly isCredit: boolean;
  /**
   * What a credit is, for the line under the name. Null for purchases.
   * "Payment" when Plaid categorises it as one (money sent to pay the card);
   * every other credit — refund, statement credit, cash back — is "Refund".
   */
  readonly creditLabel: 'Refund' | 'Payment' | null;
  readonly pending: boolean;
  /** `YYYY-MM-DD`, so the UI formats it in the user's timezone. */
  readonly date: string;
  /** Full ISO timestamp when the bank provided a time; rarely present. */
  readonly occurredAt: string | null;
  readonly hasTime: boolean;
}

export interface TransactionRow {
  readonly id: string;
  readonly name: string;
  readonly merchantName: string | null;
  readonly logoUrl: string | null;
  readonly amountCents: bigint;
  readonly pending: boolean;
  readonly date: Date;
  readonly datetime: Date | null;
  readonly authorizedDatetime: Date | null;
  readonly authorizedDate: Date | null;
  /** `personal_finance_category` as Plaid sent it. */
  readonly personalFinanceCategory?: unknown;
}

/** First character usable as a badge initial. Skips non-letter, non-digit characters. */
export function initialOf(name: string): string {
  for (const char of name) {
    if (/[\p{L}\p{N}]/u.test(char)) return char.toUpperCase();
  }
  return '?';
}

/**
 * Plaid's categories for paying the card off. Card payments come as
 * LOAN_PAYMENTS (detailed LOAN_PAYMENTS_CREDIT_CARD_PAYMENT); some banks
 * report the incoming side as TRANSFER_IN.
 */
const PAYMENT_CATEGORIES = new Set(['LOAN_PAYMENTS', 'TRANSFER_IN']);

export function creditLabelFor(
  amountCents: number,
  personalFinanceCategory: unknown,
): TransactionView['creditLabel'] {
  if (amountCents >= 0) return null;
  const primary =
    typeof personalFinanceCategory === 'object' && personalFinanceCategory !== null
      ? (personalFinanceCategory as Record<string, unknown>)['primary']
      : null;
  return typeof primary === 'string' && PAYMENT_CATEGORIES.has(primary) ? 'Payment' : 'Refund';
}

export function toTransactionView(row: TransactionRow): TransactionView {
  const name = row.merchantName ?? row.name;
  const amount = Number(row.amountCents);
  const withTime = row.authorizedDatetime ?? row.datetime;

  return {
    id: row.id,
    name,
    initial: initialOf(name),
    logoUrl: row.logoUrl,
    amountCents: amount,
    display: { amount: formatCents(Math.abs(amount) as Cents) },
    // Positive is outflow in Plaid's convention for credit cards, so negative
    // means money coming back.
    isCredit: amount < 0,
    creditLabel: creditLabelFor(amount, row.personalFinanceCategory),
    pending: row.pending,
    date: (row.authorizedDate ?? row.date).toISOString().slice(0, 10),
    occurredAt: withTime?.toISOString() ?? null,
    hasTime: withTime !== null,
  };
}

export interface TransactionsPage {
  readonly transactions: readonly TransactionView[];
  /** Pass back as `cursor` for the next page. Null = end of list. */
  readonly nextCursor: string | null;
}

/**
 * The cursor is the id of the last item.
 *
 * Offset pagination would break when a new transaction arrives between pages —
 * the list is ordered by descending date and receives insertions at the top
 * all the time.
 */
export function cursorFrom(rows: readonly { id: string }[], limit: number): string | null {
  return rows.length < limit ? null : (rows[rows.length - 1]?.id ?? null);
}
