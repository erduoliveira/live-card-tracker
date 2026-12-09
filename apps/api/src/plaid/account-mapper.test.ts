import { describe, expect, it } from 'vitest';
import { formatCents } from '@ret/shared';
import {
  type PlaidAccountLike,
  describeSkipReason,
  isCreditCard,
  mapCreditCard,
  selectCreditCards,
} from './account-mapper';

function account(over: Partial<PlaidAccountLike> = {}): PlaidAccountLike {
  return {
    account_id: 'acc_1',
    name: 'Platinum Card',
    official_name: 'Chase Sapphire Preferred Visa Signature',
    mask: '4417',
    type: 'credit',
    subtype: 'credit card',
    balances: {
      available: 3820,
      current: 1180,
      limit: 5000,
      iso_currency_code: 'USD',
    },
    ...over,
  };
}

describe('isCreditCard', () => {
  it('accepts a credit card', () => {
    expect(isCreditCard(account())).toBe(true);
  });

  it('rejects checking and savings accounts', () => {
    expect(isCreditCard(account({ type: 'depository', subtype: 'checking' }))).toBe(false);
    expect(isCreditCard(account({ type: 'depository', subtype: 'savings' }))).toBe(false);
  });

  it('rejects other credit subtypes — the limit bar does not apply to them', () => {
    expect(isCreditCard(account({ subtype: 'line of credit' }))).toBe(false);
    expect(isCreditCard(account({ subtype: 'paypal' }))).toBe(false);
    expect(isCreditCard(account({ subtype: 'auto' }))).toBe(false);
    expect(isCreditCard(account({ subtype: null }))).toBe(false);
  });

  it('rejects investment and loan accounts', () => {
    expect(isCreditCard(account({ type: 'investment', subtype: 'ira' }))).toBe(false);
    expect(isCreditCard(account({ type: 'loan', subtype: 'student' }))).toBe(false);
  });
});

describe('mapCreditCard — the "Personal" card from the design', () => {
  const mapped = mapCreditCard(account());

  it('converts Plaid decimals into cents', () => {
    expect(mapped.bankLimitPlaidCents).toBe(500000);
    expect(mapped.balanceCurrentCents).toBe(118000);
    expect(mapped.balanceAvailableCents).toBe(382000);
  });

  it('computes used amount as limit minus available', () => {
    const used = (mapped.bankLimitPlaidCents as number) - (mapped.balanceAvailableCents as number);
    expect(formatCents(used as never)).toBe('$1,180.00');
  });

  it('detects the card network from official_name', () => {
    expect(mapped.cardNetwork).toBe('visa');
  });

  it('sets limitSource to plaid', () => {
    expect(mapped.limitSource).toBe('plaid');
  });

  it('preserves mask and names as received', () => {
    expect(mapped.mask).toBe('4417');
    expect(mapped.name).toBe('Platinum Card');
    expect(mapped.officialName).toBe('Chase Sapphire Preferred Visa Signature');
  });
});

describe('mapCreditCard — missing limit, the case that matters', () => {
  it('null limit with available present becomes "derived"', () => {
    const mapped = mapCreditCard(
      account({ balances: { available: 3820, current: 1180, limit: null, iso_currency_code: 'USD' } }),
    );
    expect(mapped.bankLimitPlaidCents).toBeNull();
    expect(mapped.limitSource).toBe('derived');
  });

  it('null limit and null available resolve nothing — the UI will ask', () => {
    const mapped = mapCreditCard(
      account({ balances: { available: null, current: 1180, limit: null, iso_currency_code: 'USD' } }),
    );
    expect(mapped.bankLimitPlaidCents).toBeNull();
    expect(mapped.limitSource).toBeNull();
  });

  it('completely empty balances do not throw', () => {
    const mapped = mapCreditCard(account({ balances: { iso_currency_code: 'USD' } }));
    expect(mapped.balanceCurrentCents).toBeNull();
    expect(mapped.balanceAvailableCents).toBeNull();
    expect(mapped.bankLimitPlaidCents).toBeNull();
    expect(mapped.limitSource).toBeNull();
  });

  it('zero limit does not count as a limit', () => {
    const mapped = mapCreditCard(
      account({ balances: { available: null, current: null, limit: 0, iso_currency_code: 'USD' } }),
    );
    expect(mapped.limitSource).toBeNull();
  });
});

describe('mapCreditCard — optional Plaid fields', () => {
  it('missing persistent_account_id becomes null, not empty string', () => {
    expect(mapCreditCard(account()).persistentAccountId).toBeNull();
    expect(
      mapCreditCard(account({ persistent_account_id: 'pers_abc' })).persistentAccountId,
    ).toBe('pers_abc');
  });

  it('parses last_updated_datetime when provided', () => {
    const mapped = mapCreditCard(
      account({
        balances: {
          available: 3820,
          current: 1180,
          limit: 5000,
          iso_currency_code: 'USD',
          last_updated_datetime: '2026-11-13T21:42:00Z',
        },
      }),
    );
    expect(mapped.balanceLastUpdatedAt?.toISOString()).toBe('2026-11-13T21:42:00.000Z');
  });

  it('missing last_updated_datetime is null — most banks do not send it', () => {
    expect(mapCreditCard(account()).balanceLastUpdatedAt).toBeNull();
  });

  it('invalid date becomes null instead of Invalid Date', () => {
    const mapped = mapCreditCard(
      account({
        balances: { limit: 5000, iso_currency_code: 'USD', last_updated_datetime: 'not-a-date' },
      }),
    );
    expect(mapped.balanceLastUpdatedAt).toBeNull();
  });

  it('defaults to USD when currency is omitted', () => {
    const mapped = mapCreditCard(account({ balances: { limit: 5000 } }));
    expect(mapped.isoCurrencyCode).toBe('USD');
  });

  it('falls back to unofficial_currency_code when the official code is missing', () => {
    const mapped = mapCreditCard(
      account({ balances: { limit: 5000, unofficial_currency_code: 'BTC' } }),
    );
    expect(mapped.isoCurrencyCode).toBe('BTC');
  });
});

describe('selectCreditCards', () => {
  it('separates credit cards from other accounts, with skip reasons', () => {
    const result = selectCreditCards([
      account({ account_id: 'cc_1' }),
      account({ account_id: 'chk_1', name: 'Plaid Checking', type: 'depository', subtype: 'checking' }),
      account({ account_id: 'cc_2' }),
    ]);
    expect(result.cards.map((c) => c.plaidAccountId)).toEqual(['cc_1', 'cc_2']);
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0]?.plaidAccountId).toBe('chk_1');
    expect(result.skipped[0]?.reason.kind).toBe('not_credit');
  });

  it('carries type and subtype in the reason to inform the user who connected', () => {
    const result = selectCreditCards([
      account({ account_id: 'inv', type: 'investment', subtype: 'ira' }),
    ]);
    const reason = result.skipped[0]?.reason;
    expect(reason).toEqual({ kind: 'not_credit', type: 'investment', subtype: 'ira' });
  });

  it('skips cards in unsupported currencies with a dedicated reason', () => {
    const result = selectCreditCards([
      account({ account_id: 'brl', balances: { limit: 5000, iso_currency_code: 'BRL' } }),
    ]);
    expect(result.cards).toHaveLength(0);
    expect(result.skipped[0]?.reason).toEqual({
      kind: 'unsupported_currency',
      currency: 'BRL',
    });
  });

  it('includes a card with no currency specified, assuming USD', () => {
    const result = selectCreditCards([account({ balances: { limit: 5000 } })]);
    expect(result.cards).toHaveLength(1);
  });

  it('empty list returns empty results without throwing', () => {
    expect(selectCreditCards([])).toEqual({ cards: [], skipped: [] });
  });

  it('includes multiple cards from the same bank', () => {
    const result = selectCreditCards([
      account({ account_id: 'a', mask: '4417' }),
      account({ account_id: 'b', mask: '2093' }),
      account({ account_id: 'c', mask: '7731' }),
    ]);
    expect(result.cards).toHaveLength(3);
  });
});

describe('describeSkipReason', () => {
  it('explains the skip reason in plain English for the user', () => {
    expect(describeSkipReason({ kind: 'not_credit', type: 'depository', subtype: 'checking' })).toBe(
      'Only credit cards can be added.',
    );
    expect(describeSkipReason({ kind: 'unsupported_currency', currency: 'BRL' })).toBe(
      'BRL cards are not supported yet.',
    );
  });
});
