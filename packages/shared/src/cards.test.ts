import { describe, expect, it } from 'vitest';
import { CARD_PALETTE, cardColor, nextColorIndex, usageTag } from './cards';
import { cents, formatCentsCompact } from './money';

describe('cardColor', () => {
  it('maps any index into the palette', () => {
    expect(cardColor(0)).toBe(CARD_PALETTE[0]);
    expect(cardColor(CARD_PALETTE.length)).toBe(CARD_PALETTE[0]);
    expect(cardColor(-1)).toBe(CARD_PALETTE[CARD_PALETTE.length - 1]);
    expect(cardColor(1.5)).toBe(CARD_PALETTE[0]);
  });
});

describe('nextColorIndex', () => {
  it('picks the first colour no active card uses', () => {
    expect(nextColorIndex([])).toBe(0);
    expect(nextColorIndex([0, 1])).toBe(2);
    // A removed card frees its colour.
    expect(nextColorIndex([0, 2])).toBe(1);
  });

  it('wraps once every colour is taken', () => {
    const all = CARD_PALETTE.map((_, i) => i);
    expect(nextColorIndex(all)).toBe(0);
    expect(nextColorIndex([...all, 0])).toBe(1);
  });
});

describe('usageTag', () => {
  it('no tag below 90%', () => {
    expect(usageTag(656209, 1250000)).toBeNull();
    expect(usageTag(89999, 100000)).toBeNull();
  });

  it('almost maxed from exactly 90% up to the limit', () => {
    expect(usageTag(90000, 100000)).toBe('Almost maxed');
    expect(usageTag(140725, 150000)).toBe('Almost maxed');
    expect(usageTag(99253, 100000)).toBe('Almost maxed');
  });

  it('maxed out at or over the limit', () => {
    expect(usageTag(100000, 100000)).toBe('Maxed out');
    expect(usageTag(120000, 100000)).toBe('Maxed out');
    expect(usageTag(0, 0)).toBe('Maxed out');
  });
});

describe('formatCentsCompact', () => {
  it('drops .00 only when there are no cents', () => {
    expect(formatCentsCompact(cents(150000))).toBe('$1,500');
    expect(formatCentsCompact(cents(140725))).toBe('$1,407.25');
    expect(formatCentsCompact(cents(140720))).toBe('$1,407.20');
  });
});
