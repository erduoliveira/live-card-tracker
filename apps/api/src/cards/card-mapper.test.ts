import { describe, expect, it } from 'vitest';
import { cents, formatCents } from '@ret/shared';
import {
  type AccountRow,
  computeUsageForRow,
  pendingSumFromAggregate,
  resolveLimitForRow,
  toCardBalanceInput,
} from './card-mapper';

const personal: AccountRow = {
  bankLimitPlaidCents: 500000n,
  bankLimitManualCents: null,
  balanceCurrentCents: 109563n,
  balanceAvailableCents: 382000n,
  myLimitCents: 150000n,
};

describe('toCardBalanceInput', () => {
  it('converts every bigint to Cents', () => {
    const input = toCardBalanceInput(personal, cents(8437));
    expect(input.bankLimitCents).toBe(500000);
    expect(input.balanceAvailableCents).toBe(382000);
    expect(input.myLimitCents).toBe(150000);
    expect(typeof input.bankLimitCents).toBe('number');
  });

  it('keeps database nulls as null instead of turning them into zero', () => {
    const input = toCardBalanceInput(
      {
        ...personal,
        myLimitCents: null,
        bankLimitPlaidCents: null,
        balanceCurrentCents: null,
        balanceAvailableCents: null,
      },
      cents(0),
    );
    expect(input.myLimitCents).toBeNull();
    expect(input.bankLimitCents).toBeNull();
  });

  it('omits the flag when it was not provided', () => {
    expect('currentIncludesPending' in toCardBalanceInput(personal, cents(0))).toBe(false);
  });
});

describe('resolveLimitForRow — limit precedence', () => {
  it('Plaid limit wins', () => {
    expect(resolveLimitForRow(personal)).toEqual({
      bankLimitCents: 500000,
      limitSource: 'plaid',
    });
  });

  it('without a Plaid limit, derives from current + available', () => {
    expect(
      resolveLimitForRow({ ...personal, bankLimitPlaidCents: null, balanceCurrentCents: 118000n }),
    ).toEqual({ bankLimitCents: 500000, limitSource: 'derived' });
  });

  it('manual value is only used when Plaid reported nothing', () => {
    expect(
      resolveLimitForRow({
        ...personal,
        bankLimitPlaidCents: null,
        balanceCurrentCents: null,
        balanceAvailableCents: null,
        bankLimitManualCents: 300000n,
      }),
    ).toEqual({ bankLimitCents: 300000, limitSource: 'manual' });
  });

  it('bank data overrides a value typed months ago', () => {
    // If Plaid starts reporting the limit, the manual value must yield —
    // otherwise the bar stays frozen at a number the user entered once.
    expect(
      resolveLimitForRow({ ...personal, bankLimitManualCents: 100000n }),
    ).toEqual({ bankLimitCents: 500000, limitSource: 'plaid' });
  });

  it('returns null with no source — the state that prompts for input', () => {
    expect(
      resolveLimitForRow({
        bankLimitPlaidCents: null,
        bankLimitManualCents: null,
        balanceCurrentCents: null,
        balanceAvailableCents: null,
        myLimitCents: null,
      }),
    ).toEqual({ bankLimitCents: null, limitSource: null });
  });
});

describe('computeUsageForRow — "Personal" card coming from the database', () => {
  const result = computeUsageForRow(personal, cents(8437));

  it('produces the design numbers across the bigint boundary', () => {
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(formatCents(result.usage.usedCents)).toBe('$1,180.00');
    expect(formatCents(result.usage.remainingCents)).toBe('$320.00');
    expect(result.usage.band).toBe('near');
    expect(result.usage.limitInForce).toBe('my_limit');
  });

  it('manual path uses current + pending', () => {
    const manual = computeUsageForRow(
      {
        bankLimitPlaidCents: null,
        bankLimitManualCents: 500000n,
        balanceCurrentCents: 109563n,
        balanceAvailableCents: null,
        myLimitCents: 150000n,
      },
      cents(8437),
    );
    expect(manual.status).toBe('ok');
    if (manual.status !== 'ok') return;
    expect(formatCents(manual.usage.usedCents)).toBe('$1,180.00');
  });

  it('card with no limit at all asks for the bank limit', () => {
    const result = computeUsageForRow(
      {
        bankLimitPlaidCents: null,
        bankLimitManualCents: null,
        balanceCurrentCents: 50000n,
        balanceAvailableCents: null,
        myLimitCents: null,
      },
      cents(0),
    );
    expect(result.status).toBe('needs_bank_limit');
  });
});

describe('pendingSumFromAggregate', () => {
  it('empty aggregate becomes zero', () => {
    expect(pendingSumFromAggregate(null)).toBe(0);
    expect(pendingSumFromAggregate(undefined)).toBe(0);
  });

  it('converts a non-null sum', () => {
    expect(pendingSumFromAggregate(13047n)).toBe(13047);
  });
});

describe('boundary rejects values that do not fit in number', () => {
  it('huge bigint throws instead of silently truncating', () => {
    expect(() =>
      toCardBalanceInput({ ...personal, myLimitCents: 99_999_999_999_999n }, cents(0)),
    ).toThrow(RangeError);
  });
});
