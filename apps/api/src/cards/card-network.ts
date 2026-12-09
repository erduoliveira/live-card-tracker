/**
 * Card network detection.
 *
 * Plaid does not return this: there is no network field in `/accounts/get`.
 * What we have is `official_name`, which for many banks includes the network
 * ("Chase Sapphire Preferred Visa Signature"), and for many others includes
 * nothing ("Quicksilver"). When we can't tell, we return `unknown` and the UI
 * asks — guessing from the bank name would be wrong, since the same issuer
 * issues cards on multiple networks.
 */

export type CardNetwork = 'visa' | 'mastercard' | 'amex' | 'discover' | 'other' | 'unknown';

/**
 * Order matters: "World Elite Mastercard" contains "Mastercard", and a name
 * like "Amex ... Visa" doesn't exist in the wild, but if it did the more
 * specific network wins. `\b` avoids matching inside another word.
 */
const PATTERNS: readonly (readonly [CardNetwork, RegExp])[] = [
  ['amex', /\b(?:amex|american\s+express)\b/i],
  ['discover', /\bdiscover\b/i],
  ['mastercard', /\bmaster\s?card\b/i],
  ['visa', /\bvisa\b/i],
  // Networks that show up on store and co-branded cards.
  ['other', /\b(?:diners\s?club|jcb|unionpay|union\s+pay)\b/i],
];

/**
 * Searches for a network in the given text. Takes names in confidence order:
 * `official_name` first because it is the formal product name; `name` second
 * because it is sometimes just a nickname the user set at the bank.
 */
export function detectCardNetwork(
  ...candidates: readonly (string | null | undefined)[]
): CardNetwork {
  for (const candidate of candidates) {
    if (candidate === null || candidate === undefined || candidate.trim() === '') continue;
    for (const [network, pattern] of PATTERNS) {
      if (pattern.test(candidate)) return network;
    }
  }
  return 'unknown';
}

/** "•••• 4417" — formatted as in the design. A missing mask never invents digits. */
export function formatMask(mask: string | null | undefined): string | null {
  if (mask === null || mask === undefined) return null;
  const digits = mask.replace(/\D/g, '');
  if (digits.length === 0) return null;
  return `•••• ${digits}`;
}

const NETWORK_LABEL: Readonly<Record<CardNetwork, string | null>> = {
  visa: 'Visa',
  mastercard: 'Mastercard',
  amex: 'Amex',
  discover: 'Discover',
  other: null,
  unknown: null,
};

/**
 * "Visa •••• 4417". Without a known network, returns only the mask; without a
 * mask, returns `null` when unknown — better to hide the line than show it half-empty.
 */
export function formatCardSubtitle(
  network: CardNetwork,
  mask: string | null | undefined,
): string | null {
  const label = NETWORK_LABEL[network];
  const masked = formatMask(mask);
  if (label === null) return masked;
  if (masked === null) return label;
  return `${label} ${masked}`;
}
