import { describe, expect, it } from 'vitest';
import { formatCents } from '@ret/shared';
import {
  type PlaidTransactionLike,
  displayName,
  mapTransaction,
  occurredAt,
} from './transaction-mapper';

function txn(over: Partial<PlaidTransactionLike> = {}): PlaidTransactionLike {
  return {
    transaction_id: 'txn_1',
    account_id: 'acc_1',
    pending: false,
    amount: 84.37,
    iso_currency_code: 'USD',
    date: '2026-11-13',
    name: 'PUBLIX #1234 ORLANDO FL',
    merchant_name: 'Publix',
    ...over,
  };
}

describe('mapTransaction — amounts from the design', () => {
  it('converts amounts without losing a cent', () => {
    expect(mapTransaction(txn({ amount: 84.37 })).amountCents).toBe(8437);
    expect(mapTransaction(txn({ amount: 129.99 })).amountCents).toBe(12999);
    expect(mapTransaction(txn({ amount: 6.45 })).amountCents).toBe(645);
    expect(mapTransaction(txn({ amount: 212.8 })).amountCents).toBe(21280);
  });

  it('formats as shown in the design', () => {
    expect(formatCents(mapTransaction(txn()).amountCents)).toBe('$84.37');
  });

  it('preserves negative amounts (payment or refund)', () => {
    // We do not clamp: a bill payment reduces used credit and needs the sign.
    expect(mapTransaction(txn({ amount: -250 })).amountCents).toBe(-25000);
  });
});

describe('mapTransaction — dates', () => {
  it('turns a date-only string into UTC midnight without shifting by server timezone', () => {
    const mapped = mapTransaction(txn({ date: '2026-11-13' }));
    expect(mapped.date.toISOString()).toBe('2026-11-13T00:00:00.000Z');
  });

  it('does the same for authorized_date', () => {
    const mapped = mapTransaction(txn({ authorized_date: '2026-11-12' }));
    expect(mapped.authorizedDate?.toISOString()).toBe('2026-11-12T00:00:00.000Z');
  });

  it('parses datetime and authorized_datetime as instants', () => {
    const mapped = mapTransaction(
      txn({ datetime: '2026-11-13T18:42:00Z', authorized_datetime: '2026-11-13T18:40:00Z' }),
    );
    expect(mapped.datetime?.toISOString()).toBe('2026-11-13T18:42:00.000Z');
    expect(mapped.authorizedDatetime?.toISOString()).toBe('2026-11-13T18:40:00.000Z');
  });

  it('keeps missing timestamps as null — most banks do not send them', () => {
    const mapped = mapTransaction(txn());
    expect(mapped.datetime).toBeNull();
    expect(mapped.authorizedDatetime).toBeNull();
    expect(mapped.authorizedDate).toBeNull();
  });

  it('throws on an invalid date instead of storing a row that disappears from the UI', () => {
    expect(() => mapTransaction(txn({ date: '13/11/2026' }))).toThrow(TypeError);
    expect(() => mapTransaction(txn({ date: '' }))).toThrow(TypeError);
  });

  it('turns an invalid datetime into null without failing the transaction', () => {
    // Time is decorative; date is structural. Treated differently on purpose.
    expect(mapTransaction(txn({ datetime: 'not-a-date' })).datetime).toBeNull();
  });
});

describe('mapTransaction — pending and replacement', () => {
  it('marks pending transactions', () => {
    expect(mapTransaction(txn({ pending: true })).pending).toBe(true);
  });

  it('stores the id of the pending transaction this one replaces', () => {
    const mapped = mapTransaction(txn({ pending_transaction_id: 'txn_pending' }));
    expect(mapped.pendingTransactionId).toBe('txn_pending');
  });

  it('normalizes missing or empty pending_transaction_id to null', () => {
    expect(mapTransaction(txn({ pending_transaction_id: '' })).pendingTransactionId).toBeNull();
    expect(mapTransaction(txn()).pendingTransactionId).toBeNull();
  });

  it('treats missing pending as posted (false), not undefined', () => {
    const withoutPending = { ...txn() } as Record<string, unknown>;
    delete withoutPending['pending'];
    expect(mapTransaction(withoutPending as PlaidTransactionLike).pending).toBe(false);
  });
});

describe('mapTransaction — merchant', () => {
  it('keeps both the clean merchant name and the raw descriptor', () => {
    const mapped = mapTransaction(txn());
    expect(mapped.merchantName).toBe('Publix');
    expect(mapped.name).toBe('PUBLIX #1234 ORLANDO FL');
  });

  it('sets logo and website to null when missing', () => {
    const mapped = mapTransaction(txn());
    expect(mapped.logoUrl).toBeNull();
    expect(mapped.website).toBeNull();
  });

  it('stores the category as received for later categorization', () => {
    const category = { primary: 'FOOD_AND_DRINK', detailed: 'FOOD_AND_DRINK_GROCERIES' };
    expect(mapTransaction(txn({ personal_finance_category: category })).personalFinanceCategory)
      .toEqual(category);
  });

  it('sets missing category to null', () => {
    expect(mapTransaction(txn()).personalFinanceCategory).toBeNull();
  });
});

describe('mapTransaction — currency', () => {
  it('uses the official ISO currency code', () => {
    expect(mapTransaction(txn()).isoCurrencyCode).toBe('USD');
  });

  it('falls back to the unofficial currency code when the official one is missing', () => {
    const mapped = mapTransaction(
      txn({ iso_currency_code: null, unofficial_currency_code: 'CAD' }),
    );
    expect(mapped.isoCurrencyCode).toBe('CAD');
  });

  it('returns null when neither currency code is present', () => {
    expect(mapTransaction(txn({ iso_currency_code: null })).isoCurrencyCode).toBeNull();
  });
});

describe('displayName', () => {
  it('prefers the clean merchant name', () => {
    expect(displayName(mapTransaction(txn()))).toBe('Publix');
  });

  it('falls back to the raw descriptor when there is no clean name', () => {
    expect(displayName(mapTransaction(txn({ merchant_name: null })))).toBe(
      'PUBLIX #1234 ORLANDO FL',
    );
  });
});

describe('occurredAt — what the UI uses for "Today, 6:42 PM"', () => {
  it('prefers authorization time, which is when the expense actually happened', () => {
    const mapped = mapTransaction(
      txn({ datetime: '2026-11-13T20:00:00Z', authorized_datetime: '2026-11-13T18:42:00Z' }),
    );
    const { at, hasTime } = occurredAt(mapped);
    expect(at.toISOString()).toBe('2026-11-13T18:42:00.000Z');
    expect(hasTime).toBe(true);
  });

  it('uses datetime when authorization time is missing', () => {
    const mapped = mapTransaction(txn({ datetime: '2026-11-13T20:00:00Z' }));
    expect(occurredAt(mapped).at.toISOString()).toBe('2026-11-13T20:00:00.000Z');
  });

  it('signals hasTime=false when no timestamp is present so the UI does not fabricate one', () => {
    const { at, hasTime } = occurredAt(mapTransaction(txn()));
    expect(hasTime).toBe(false);
    expect(at.toISOString()).toBe('2026-11-13T00:00:00.000Z');
  });

  it('prefers authorized_date over date when only dates are present', () => {
    const mapped = mapTransaction(txn({ authorized_date: '2026-11-12' }));
    expect(occurredAt(mapped).at.toISOString()).toBe('2026-11-12T00:00:00.000Z');
  });
});
