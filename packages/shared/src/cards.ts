/**
 * Card identity and the usage tag.
 *
 * Shared so the app, the API and the future widget paint a card the same
 * colour and say the same thing about it.
 */

/**
 * Fixed palette. A card's colour is identity, not status: the bar keeps its
 * card's colour whether it's at 10% or 99%, and the tag carries the warning.
 *
 * `strip` is the header band (white text sits on it); `bar` is the brighter
 * tone of the same hue, readable on the dark surface. The first three come
 * from the design; the rest follow the same recipe.
 */
export const CARD_PALETTE = [
  { strip: '#B5401A', bar: '#E2683A' },
  { strip: '#4338CA', bar: '#6A70F0' },
  { strip: '#0E6B62', bar: '#2BB5A3' },
  { strip: '#9D174D', bar: '#E2568E' },
  { strip: '#075985', bar: '#38A3DB' },
  { strip: '#8A5A0B', bar: '#D9A23A' },
] as const;

export type CardColor = (typeof CARD_PALETTE)[number];

/** Any stored index maps to a colour, even one from a longer future palette. */
export function cardColor(index: number): CardColor {
  const size = CARD_PALETTE.length;
  const safe = Number.isInteger(index) ? ((index % size) + size) % size : 0;
  return CARD_PALETTE[safe] as CardColor;
}

/**
 * The colour a new card gets: the first one no active card is using, so
 * three cards are three colours. Past the palette size it wraps.
 */
export function nextColorIndex(inUse: readonly number[]): number {
  const taken = new Set(inUse.map((i) => cardColor(i)));
  for (let i = 0; i < CARD_PALETTE.length; i += 1) {
    if (!taken.has(CARD_PALETTE[i] as CardColor)) return i;
  }
  return inUse.length % CARD_PALETTE.length;
}

/** Usage at or above this percent gets the "Almost maxed" tag. */
export const ALMOST_MAXED_PERCENT = 90;

export type UsageTag = 'Almost maxed' | 'Maxed out';

/**
 * The tag next to the amount. Integer arithmetic, like the bands: the
 * 90% edge is exactly where the tag appears.
 */
export function usageTag(usedCents: number, limitCents: number): UsageTag | null {
  if (limitCents <= 0) return 'Maxed out';
  if (usedCents >= limitCents) return 'Maxed out';
  if (usedCents * 100 >= limitCents * ALMOST_MAXED_PERCENT) return 'Almost maxed';
  return null;
}
