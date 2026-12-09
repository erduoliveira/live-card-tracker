import { describe, expect, it } from 'vitest';
import {
  type TransactionRow,
  creditLabelFor,
  cursorFrom,
  initialOf,
  toTransactionView,
} from './transactions-view';

function row(over: Partial<TransactionRow> = {}): TransactionRow {
  return {
    id: 'tx_1',
    name: 'PUBLIX #1234 ORLANDO FL',
    merchantName: 'Publix',
    logoUrl: 'https://plaid-merchant-logos.plaid.com/publix.png',
    amountCents: 1117n,
    pending: false,
    date: new Date('2026-10-30T00:00:00.000Z'),
    datetime: null,
    authorizedDatetime: null,
    authorizedDate: null,
    ...over,
  };
}

describe('toTransactionView — common case', () => {
  const view = toTransactionView(row());

  it('prefers the clean merchant name', () => {
    expect(view.name).toBe('Publix');
  });

  it('formats the amount', () => {
    expect(view.display.amount).toBe('$11.17');
  });

  it('is not a credit', () => {
    expect(view.isCredit).toBe(false);
  });

  it('exposes the date as a day without time', () => {
    expect(view.date).toBe('2026-10-30');
    expect(view.hasTime).toBe(false);
    expect(view.occurredAt).toBeNull();
  });
});

describe('toTransactionView — without time, which is the real-world case', () => {
  it('most banks do not send datetime', () => {
    // All 55 transactions from the first connected bank arrived without a time.
    // The UI shows the day; fabricating "6:42 PM" would be misleading.
    expect(toTransactionView(row()).hasTime).toBe(false);
  });

  it('includes and flags the timestamp when present', () => {
    const view = toTransactionView(
      row({ authorizedDatetime: new Date('2026-10-30T18:42:00.000Z') }),
    );
    expect(view.hasTime).toBe(true);
    expect(view.occurredAt).toBe('2026-10-30T18:42:00.000Z');
  });

  it('prefers authorizedDatetime over datetime', () => {
    const view = toTransactionView(
      row({
        datetime: new Date('2026-10-30T20:00:00.000Z'),
        authorizedDatetime: new Date('2026-10-30T18:42:00.000Z'),
      }),
    );
    expect(view.occurredAt).toBe('2026-10-30T18:42:00.000Z');
  });

  it('prefers authorizedDate over posted date', () => {
    const view = toTransactionView(
      row({ authorizedDate: new Date('2026-10-29T00:00:00.000Z') }),
    );
    expect(view.date).toBe('2026-10-29');
  });
});

describe('toTransactionView — credit and refund', () => {
  it('marks negative amounts as credits', () => {
    // "CASH REWARDS STATEMENT CREDIT", -$46.77 — exists in real data and was
    // not anticipated in the original design.
    const view = toTransactionView(row({ amountCents: -4677n, name: 'CASH REWARDS CREDIT' }));
    expect(view.isCredit).toBe(true);
  });

  it('formats the display amount without a sign — color and label distinguish it', () => {
    const view = toTransactionView(row({ amountCents: -4677n }));
    expect(view.display.amount).toBe('$46.77');
    expect(view.display.amount).not.toContain('-');
  });

  it('keeps the sign on raw amountCents for callers that need to sum', () => {
    expect(toTransactionView(row({ amountCents: -4677n })).amountCents).toBe(-4677);
  });

  it('does not treat zero as a credit', () => {
    expect(toTransactionView(row({ amountCents: 0n })).isCredit).toBe(false);
  });
});

describe('toTransactionView — name and logo', () => {
  it('falls back to the raw bank descriptor when merchantName is null', () => {
    const view = toTransactionView(row({ merchantName: null }));
    expect(view.name).toBe('PUBLIX #1234 ORLANDO FL');
  });

  it('includes the logo when present', () => {
    expect(toTransactionView(row()).logoUrl).toContain('publix.png');
  });

  it('provides the initial as a fallback when logoUrl is null', () => {
    const view = toTransactionView(row({ logoUrl: null }));
    expect(view.logoUrl).toBeNull();
    expect(view.initial).toBe('P');
  });
});

describe('initialOf', () => {
  it('takes the first letter uppercased', () => {
    expect(initialOf('publix')).toBe('P');
    expect(initialOf("McDonald's")).toBe('M');
  });

  it('skips leading punctuation and whitespace', () => {
    expect(initialOf('  *Amazon')).toBe('A');
    expect(initialOf('#1234 Target')).toBe('1');
  });

  it('accepts accented and non-Latin characters', () => {
    expect(initialOf('Éclair')).toBe('É');
    expect(initialOf('東京')).toBe('東');
  });

  it('falls back to a question mark when there are no letters or digits', () => {
    expect(initialOf('***')).toBe('?');
    expect(initialOf('')).toBe('?');
  });
});

describe('cursorFrom', () => {
  it('returns the last row id on a full page so pagination can continue', () => {
    const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(cursorFrom(rows, 3)).toBe('c');
  });

  it('returns null on a partial page to signal the end of the list', () => {
    expect(cursorFrom([{ id: 'a' }], 25)).toBeNull();
  });

  it('returns null for an empty list', () => {
    expect(cursorFrom([], 25)).toBeNull();
  });
});

describe('creditLabelFor', () => {
  it('purchases have no label', () => {
    expect(creditLabelFor(1280, { primary: 'GENERAL_MERCHANDISE' })).toBeNull();
    expect(creditLabelFor(0, null)).toBeNull();
  });

  it('a card payment is a Payment', () => {
    expect(
      creditLabelFor(-20000, {
        primary: 'LOAN_PAYMENTS',
        detailed: 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT',
      }),
    ).toBe('Payment');
    expect(creditLabelFor(-20000, { primary: 'TRANSFER_IN' })).toBe('Payment');
  });

  it('every other credit is a Refund, including when the category is missing', () => {
    expect(creditLabelFor(-4677, { primary: 'GENERAL_MERCHANDISE' })).toBe('Refund');
    expect(creditLabelFor(-4677, null)).toBe('Refund');
    expect(creditLabelFor(-4677, 'garbage')).toBe('Refund');
  });
});
