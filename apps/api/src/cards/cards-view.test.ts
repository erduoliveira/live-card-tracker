import { CARD_PALETTE, cents, computeCardUsage } from '@ret/shared';
import { describe, expect, it } from 'vitest';
import { type CardRow, toCardView, toPortfolioView } from './cards-view';

function row(over: Partial<CardRow> = {}): CardRow {
  return {
    id: 'card-1',
    nickname: null,
    name: 'Customized Cash',
    officialName: 'Customized Cash Rewards Visa Signature',
    colorIndex: 0,
    mask: '4472',
    cardNetwork: 'visa',
    myLimitCents: null,
    bankLimitPlaidCents: 150000n,
    bankLimitManualCents: null,
    balanceCurrentCents: 140725n,
    balanceAvailableCents: 9275n,
    isoCurrencyCode: 'USD',
    balanceLastUpdatedAt: null,
    balanceFetchedAt: null,
    limitSource: 'plaid',
    item: { institutionName: 'Bank of America', status: 'active' },
    ...over,
  } as CardRow;
}

const usage = (used: number, limit: number) =>
  computeCardUsage({
    bankLimitCents: cents(limit),
    limitSource: 'plaid',
    balanceCurrentCents: cents(used),
    balanceAvailableCents: cents(limit - used),
    pendingSumCents: cents(0),
    myLimitCents: null,
  });

describe('toCardView', () => {
  it('carries the bank name, the colour and the tag', () => {
    const view = toCardView(row({ colorIndex: 2 }), usage(140725, 150000));
    expect(view.name).toBe('Customized Cash');
    expect(view.bankName).toBe('Customized Cash Rewards Visa Signature');
    expect(view.hasNickname).toBe(false);
    expect(view.color).toBe(CARD_PALETTE[2]);
    expect(view.tag).toBe('Almost maxed');
    expect(view.display.effectiveLimitCompact).toBe('$1,500');
  });

  it('a nickname replaces the name but not the bank name', () => {
    const view = toCardView(row({ nickname: 'Groceries card' }), usage(10000, 150000));
    expect(view.name).toBe('Groceries card');
    expect(view.bankName).toBe('Customized Cash Rewards Visa Signature');
    expect(view.hasNickname).toBe(true);
    expect(view.tag).toBeNull();
  });

  it('falls back to the Plaid name when there is no official name', () => {
    expect(toCardView(row({ officialName: null }), usage(0, 150000)).bankName).toBe(
      'Customized Cash',
    );
  });
});

describe('toPortfolioView segments', () => {
  const totals = (used: number, limit: number) => ({
    totalUsedCents: cents(used),
    totalEffectiveLimitCents: cents(limit),
    totalRemainingCents: cents(Math.max(0, limit - used)),
    barRatio: used / limit,
    cardCount: 2,
    usingMyLimitCount: 0,
    needsAttentionCount: 0,
  });

  it('one segment per card, as a share of the total limit', () => {
    const view = toPortfolioView(totals(30000, 100000), '', [
      { id: 'a', usedCents: 10000, color: CARD_PALETTE[0] },
      { id: 'b', usedCents: 20000, color: CARD_PALETTE[1] },
      { id: 'c', usedCents: null, color: CARD_PALETTE[2] },
    ]);
    expect(view.segments).toEqual([
      { cardId: 'a', ratio: 0.1, color: CARD_PALETTE[0].bar },
      { cardId: 'b', ratio: 0.2, color: CARD_PALETTE[1].bar },
    ]);
    expect(view.display.remaining).toBe('$700.00');
    expect(view.display.totalCompact).toBe('$1,000');
  });

  it('never fills past the whole bar', () => {
    const view = toPortfolioView(totals(150000, 100000), '', [
      { id: 'a', usedCents: 80000, color: CARD_PALETTE[0] },
      { id: 'b', usedCents: 70000, color: CARD_PALETTE[1] },
    ]);
    const sum = view.segments.reduce((s, x) => s + x.ratio, 0);
    expect(sum).toBeCloseTo(1);
  });
});
