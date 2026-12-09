import { describe, expect, it } from 'vitest';
import {
  BAND_STYLE,
  type CardBalanceInput,
  bandFor,
  computeCardUsage,
  computePortfolioTotals,
  formatPortfolioSubtitle,
  resolveBankLimit,
  validateMyLimit,
} from './limits';
import { type Cents, cents, formatCents } from './money';

/** Builds input the way Plaid provides it: limit + available. */
function fromPlaid(args: {
  bankLimit: number;
  used: number;
  myLimit?: number;
}): CardBalanceInput {
  const bankLimitCents = cents(args.bankLimit);
  const usedCents = cents(args.used);
  return {
    bankLimitCents,
    limitSource: 'plaid',
    balanceCurrentCents: usedCents,
    balanceAvailableCents: cents(args.bankLimit - args.used),
    pendingSumCents: cents(0),
    myLimitCents: args.myLimit === undefined ? null : cents(args.myLimit),
  };
}

function okUsage(input: CardBalanceInput) {
  const result = computeCardUsage(input);
  if (result.status !== 'ok') throw new Error(`expected ok, got ${result.status}`);
  return result.usage;
}

describe('bandFor — exact 70% and 90% boundaries', () => {
  const limit = cents(150000); // $1,500

  it('below 70% is ok', () => {
    expect(bandFor(cents(104999), limit)).toBe('ok'); // 69.999%
  });

  it('exactly 70% is already "Close to limit"', () => {
    expect(bandFor(cents(105000), limit)).toBe('near'); // 70.000%
  });

  it('89.99% is still "Close to limit"', () => {
    expect(bandFor(cents(134999), limit)).toBe('near');
  });

  it('exactly 90% is "At limit"', () => {
    expect(bandFor(cents(135000), limit)).toBe('at'); // 90.000%
  });

  it('above 100% remains "At limit"', () => {
    expect(bandFor(cents(200000), limit)).toBe('at');
  });

  it('zero limit is treated as maxed out rather than division by zero', () => {
    expect(bandFor(cents(100), cents(0))).toBe('at');
  });

  it('each band has a text label except ok', () => {
    expect(BAND_STYLE.ok.label).toBeNull();
    expect(BAND_STYLE.near.label).toBe('Close to limit');
    expect(BAND_STYLE.at.label).toBe('At limit');
  });

  it('uses the colours from the spec', () => {
    expect(BAND_STYLE.ok.bar).toBe('#3B5BDB');
    expect(BAND_STYLE.near.bar).toBe('#E08A1E');
    expect(BAND_STYLE.near.text).toBe('#92400E');
    expect(BAND_STYLE.at.bar).toBe('#9F1239');
  });
});

describe('limit in force', () => {
  it('uses my limit when set', () => {
    const usage = okUsage(fromPlaid({ bankLimit: 500000, used: 118000, myLimit: 150000 }));
    expect(usage.effectiveLimitCents).toBe(150000);
    expect(usage.limitInForce).toBe('my_limit');
  });

  it('uses the bank limit when my limit is not set', () => {
    const usage = okUsage(fromPlaid({ bankLimit: 800000, used: 234000 }));
    expect(usage.effectiveLimitCents).toBe(800000);
    expect(usage.limitInForce).toBe('bank_limit');
  });

  it('asks for the bank limit when neither exists', () => {
    const result = computeCardUsage({
      bankLimitCents: null,
      limitSource: null,
      balanceCurrentCents: cents(118000),
      balanceAvailableCents: null,
      pendingSumCents: cents(0),
      myLimitCents: null,
    });
    expect(result.status).toBe('needs_bank_limit');
  });

  it('asks for a balance when a limit exists but Plaid gave no balance', () => {
    const result = computeCardUsage({
      bankLimitCents: cents(500000),
      limitSource: 'plaid',
      balanceCurrentCents: null,
      balanceAvailableCents: null,
      pendingSumCents: cents(0),
      myLimitCents: null,
    });
    expect(result.status).toBe('needs_balance');
  });
});

describe('used — the two formulas', () => {
  it('Plaid source: limit minus available, already including pending', () => {
    const usage = okUsage({
      bankLimitCents: cents(500000),
      limitSource: 'plaid',
      balanceCurrentCents: cents(109563), // the bank did not count pending here
      balanceAvailableCents: cents(382000),
      pendingSumCents: cents(8437),
      myLimitCents: null,
    });
    expect(usage.usedCents).toBe(118000);
  });

  it('manual source: current plus pending', () => {
    const usage = okUsage({
      bankLimitCents: cents(500000),
      limitSource: 'manual',
      balanceCurrentCents: cents(109563),
      balanceAvailableCents: null,
      pendingSumCents: cents(8437),
      myLimitCents: null,
    });
    expect(usage.usedCents).toBe(118000);
  });

  it('manual source where current already includes pending: does not double count', () => {
    const usage = okUsage({
      bankLimitCents: cents(500000),
      limitSource: 'manual',
      balanceCurrentCents: cents(118000),
      balanceAvailableCents: null,
      pendingSumCents: cents(8437),
      currentIncludesPending: true,
      myLimitCents: null,
    });
    expect(usage.usedCents).toBe(118000);
  });

  it('never lets used go negative if available exceeds the limit', () => {
    const usage = okUsage({
      bankLimitCents: cents(500000),
      limitSource: 'plaid',
      balanceCurrentCents: cents(0),
      balanceAvailableCents: cents(520000),
      pendingSumCents: cents(0),
      myLimitCents: null,
    });
    expect(usage.usedCents).toBe(0);
  });
});

describe('exceeding my limit', () => {
  const usage = okUsage(fromPlaid({ bankLimit: 500000, used: 180000, myLimit: 150000 }));

  it('"Left" never goes negative', () => {
    expect(usage.remainingCents).toBe(0);
  });

  it('exposes the excess amount explicitly', () => {
    expect(usage.overByCents).toBe(30000);
  });

  it('bar caps at 100% while the true ratio exceeds 1', () => {
    expect(usage.barRatio).toBe(1);
    expect(usage.ratio).toBeCloseTo(1.2, 10);
  });

  it('band is "At limit"', () => {
    expect(usage.band).toBe('at');
  });
});

describe('the "Personal" card detail screen from the design', () => {
  const usage = okUsage(fromPlaid({ bankLimit: 500000, used: 118000, myLimit: 150000 }));

  it('Used $1,180.00 and Left $320.00', () => {
    expect(formatCents(usage.usedCents)).toBe('$1,180.00');
    expect(formatCents(usage.remainingCents)).toBe('$320.00');
  });

  it('main bar shows 79% of my limit', () => {
    expect(Math.round(usage.barRatio * 100)).toBe(79);
  });

  it('band is "Close to limit"', () => {
    expect(usage.band).toBe('near');
    expect(BAND_STYLE[usage.band].label).toBe('Close to limit');
  });

  it('thin bank limit bar shows 23.6%', () => {
    expect(usage.bankLimitView?.usedRatioOfBank).toBeCloseTo(0.236, 10);
  });

  it('"my limit" marker sits at 30%', () => {
    expect(usage.bankLimitView?.myLimitMarkerRatio).toBeCloseTo(0.3, 10);
  });

  it('bank still allows $3,820.00', () => {
    const left = usage.bankLimitView?.bankRemainingCents;
    expect(left).toBe(382000);
    expect(formatCents(cents(left as number))).toBe('$3,820.00');
  });

  it('without my limit there is no thin bar to draw', () => {
    const noMyLimit = okUsage(fromPlaid({ bankLimit: 800000, used: 234000 }));
    expect(noMyLimit.bankLimitView).toBeNull();
  });
});

describe('the full home screen from the design — the 4 example cards', () => {
  const cards = {
    pessoal: fromPlaid({ bankLimit: 500000, used: 118000, myLimit: 150000 }),
    viagens: fromPlaid({ bankLimit: 800000, used: 234000 }),
    mercado: fromPlaid({ bankLimit: 200000, used: 57140, myLimit: 60000 }),
    assinaturas: fromPlaid({ bankLimit: 300000, used: 31290 }),
  };

  it('each "Left" amount matches the spec table', () => {
    expect(formatCents(okUsage(cards.pessoal).remainingCents)).toBe('$320.00');
    expect(formatCents(okUsage(cards.viagens).remainingCents)).toBe('$5,660.00');
    expect(formatCents(okUsage(cards.mercado).remainingCents)).toBe('$28.60');
    expect(formatCents(okUsage(cards.assinaturas).remainingCents)).toBe('$2,687.10');
  });

  it('each limit-in-force label matches', () => {
    expect(okUsage(cards.pessoal).limitInForce).toBe('my_limit');
    expect(okUsage(cards.viagens).limitInForce).toBe('bank_limit');
    expect(okUsage(cards.mercado).limitInForce).toBe('my_limit');
    expect(okUsage(cards.assinaturas).limitInForce).toBe('bank_limit');
  });

  it('colour bands match the design', () => {
    expect(okUsage(cards.pessoal).band).toBe('near'); // 78.7%
    expect(okUsage(cards.viagens).band).toBe('ok'); //  29.3%
    expect(okUsage(cards.mercado).band).toBe('at'); //  95.2%
    expect(okUsage(cards.assinaturas).band).toBe('ok'); // 10.4%
  });

  const totals = computePortfolioTotals(
    Object.values(cards).map((c) => computeCardUsage(c)),
  );

  it('dark summary card shows $4,404.30 / $13,100.00', () => {
    expect(formatCents(totals.totalUsedCents)).toBe('$4,404.30');
    expect(formatCents(totals.totalEffectiveLimitCents)).toBe('$13,100.00');
  });

  it('total limit sums my limit where set, and bank limit otherwise', () => {
    // 1500 + 8000 + 600 + 3000 — not the sum of bank limits (18,000).
    expect(totals.totalEffectiveLimitCents).toBe(1310000);
  });

  it('subtitle reads "4 cards · 2 using your own limit"', () => {
    expect(formatPortfolioSubtitle(totals)).toBe('4 cards · 2 using your own limit');
  });

  it('large widget rounds to $4,404 / $13,100', () => {
    expect(totals.totalUsedCents).toBe(440430);
    expect(totals.totalEffectiveLimitCents).toBe(1310000);
  });
});

describe('computePortfolioTotals', () => {
  it('excludes a card without a limit from the sum while counting it as needing attention', () => {
    const totals = computePortfolioTotals([
      computeCardUsage(fromPlaid({ bankLimit: 500000, used: 118000, myLimit: 150000 })),
      computeCardUsage({
        bankLimitCents: null,
        limitSource: null,
        balanceCurrentCents: cents(50000),
        balanceAvailableCents: null,
        pendingSumCents: cents(0),
        myLimitCents: null,
      }),
    ]);
    expect(totals.totalUsedCents).toBe(118000);
    expect(totals.cardCount).toBe(2);
    expect(totals.needsAttentionCount).toBe(1);
  });

  it('empty portfolio does not divide by zero', () => {
    const totals = computePortfolioTotals([]);
    expect(totals.totalUsedCents).toBe(0);
    expect(totals.ratio).toBe(0);
    expect(totals.barRatio).toBe(0);
    expect(formatPortfolioSubtitle(totals)).toBe('0 cards');
  });

  it('uses singular for one card', () => {
    const totals = computePortfolioTotals([
      computeCardUsage(fromPlaid({ bankLimit: 800000, used: 234000 })),
    ]);
    expect(formatPortfolioSubtitle(totals)).toBe('1 card');
  });
});

describe('validateMyLimit — validation table from the spec', () => {
  const bankLimit = cents(500000); // $5,000.00

  it('$0.00 → "Enter an amount greater than zero", save disabled', () => {
    const v = validateMyLimit(cents(0), bankLimit);
    expect(v.ok).toBe(false);
    expect(v.ok === false && v.message).toBe('Enter an amount greater than zero');
  });

  it('equal to the bank limit → disabled, with the amount in the message', () => {
    const v = validateMyLimit(cents(500000), bankLimit);
    expect(v.ok).toBe(false);
    expect(v.ok === false && v.message).toBe(
      'Must be less than your card limit ($5,000.00)',
    );
  });

  it('greater than the bank limit → disabled', () => {
    expect(validateMyLimit(cents(600000), bankLimit).ok).toBe(false);
  });

  it('$0.01 → enabled', () => {
    expect(validateMyLimit(cents(1), bankLimit).ok).toBe(true);
  });

  it('$4,999.99 → enabled', () => {
    expect(validateMyLimit(cents(499999), bankLimit).ok).toBe(true);
  });

  it('without a known bank limit, only the greater-than-zero rule applies', () => {
    expect(validateMyLimit(cents(0), null).ok).toBe(false);
    expect(validateMyLimit(cents(900000), null).ok).toBe(true);
  });
});

describe('resolveBankLimit', () => {
  it('prefers the limit from Plaid', () => {
    expect(
      resolveBankLimit({
        plaidLimitCents: cents(500000),
        plaidCurrentCents: cents(118000),
        plaidAvailableCents: cents(382000),
        manualLimitCents: cents(100000),
      }),
    ).toEqual({ limitCents: 500000, source: 'plaid' });
  });

  it('derives from current + available when limit is null', () => {
    expect(
      resolveBankLimit({
        plaidLimitCents: null,
        plaidCurrentCents: cents(118000),
        plaidAvailableCents: cents(382000),
        manualLimitCents: null,
      }),
    ).toEqual({ limitCents: 500000, source: 'derived' });
  });

  it('falls back to the manual value when Plaid returned nothing', () => {
    expect(
      resolveBankLimit({
        plaidLimitCents: null,
        plaidCurrentCents: null,
        plaidAvailableCents: null,
        manualLimitCents: cents(500000),
      }),
    ).toEqual({ limitCents: 500000, source: 'manual' });
  });

  it('returns null when unknown — the state that prompts for input', () => {
    expect(
      resolveBankLimit({
        plaidLimitCents: null,
        plaidCurrentCents: null,
        plaidAvailableCents: null,
        manualLimitCents: null,
      }),
    ).toBeNull();
  });

  it('zero limit does not count as a limit', () => {
    expect(
      resolveBankLimit({
        plaidLimitCents: cents(0),
        plaidCurrentCents: null,
        plaidAvailableCents: null,
        manualLimitCents: cents(500000),
      }),
    ).toEqual({ limitCents: 500000, source: 'manual' });
  });
});

describe('the Cents type prevents mixing units', () => {
  it('functions only accept constructed Cents values', () => {
    const limit: Cents = cents(150000);
    expect(okUsage({ ...fromPlaid({ bankLimit: 500000, used: 118000 }), myLimitCents: limit })
      .effectiveLimitCents).toBe(150000);
  });
});
