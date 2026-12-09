import { describe, expect, it } from 'vitest';
import { detectCardNetwork, formatCardSubtitle, formatMask } from './card-network';

describe('detectCardNetwork — real product names', () => {
  it('finds Visa', () => {
    expect(detectCardNetwork('Chase Sapphire Preferred Visa Signature')).toBe('visa');
    expect(detectCardNetwork('VISA Platinum')).toBe('visa');
    expect(detectCardNetwork('Costco Anywhere Visa® Card by Citi')).toBe('visa');
  });

  it('finds Mastercard, together or separated', () => {
    expect(detectCardNetwork('Citi Double Cash World Elite Mastercard')).toBe('mastercard');
    expect(detectCardNetwork('MasterCard Gold')).toBe('mastercard');
    expect(detectCardNetwork('Master Card Standard')).toBe('mastercard');
  });

  it('finds Amex by either name', () => {
    expect(detectCardNetwork('American Express Blue Cash Everyday')).toBe('amex');
    expect(detectCardNetwork('Amex Platinum')).toBe('amex');
  });

  it('finds Discover', () => {
    expect(detectCardNetwork('Discover it Cash Back')).toBe('discover');
  });

  it('maps smaller networks to "other"', () => {
    expect(detectCardNetwork('Diners Club International')).toBe('other');
    expect(detectCardNetwork('JCB Gold')).toBe('other');
    expect(detectCardNetwork('UnionPay Dual Currency')).toBe('other');
  });
});

describe('detectCardNetwork — when network cannot be determined', () => {
  it('returns unknown for names without a network, which is common', () => {
    // Capital One does not include the network in the product name.
    expect(detectCardNetwork('Quicksilver Cash Rewards')).toBe('unknown');
    expect(detectCardNetwork('Venture Rewards')).toBe('unknown');
    expect(detectCardNetwork('Credit Card')).toBe('unknown');
    expect(detectCardNetwork('Plaid Credit Card')).toBe('unknown');
  });

  it('returns unknown for null, undefined, and empty strings', () => {
    expect(detectCardNetwork(null)).toBe('unknown');
    expect(detectCardNetwork(undefined)).toBe('unknown');
    expect(detectCardNetwork('')).toBe('unknown');
    expect(detectCardNetwork('   ')).toBe('unknown');
    expect(detectCardNetwork()).toBe('unknown');
  });

  it('does not match inside another word', () => {
    expect(detectCardNetwork('Visalia Community Bank Card')).toBe('unknown');
    expect(detectCardNetwork('Rediscovery Rewards')).toBe('unknown');
  });
});

describe('detectCardNetwork — candidate order', () => {
  it('official_name takes precedence over name', () => {
    expect(detectCardNetwork('Visa Signature', 'My card')).toBe('visa');
  });

  it('falls back to the second candidate when the first has no match', () => {
    expect(detectCardNetwork(null, 'Amex Gold')).toBe('amex');
    expect(detectCardNetwork('Credit Card', 'Discover it')).toBe('discover');
  });

  it('the more specific network wins within the same text', () => {
    expect(detectCardNetwork('American Express ... Visa')).toBe('amex');
    expect(detectCardNetwork('World Elite Mastercard Visa')).toBe('mastercard');
  });
});

describe('formatMask', () => {
  it('formats according to the design', () => {
    expect(formatMask('4417')).toBe('•••• 4417');
  });

  it('strips non-digit characters', () => {
    expect(formatMask('xx-4417')).toBe('•••• 4417');
  });

  it('does not invent digits when mask is missing', () => {
    expect(formatMask(null)).toBeNull();
    expect(formatMask(undefined)).toBeNull();
    expect(formatMask('')).toBeNull();
    expect(formatMask('----')).toBeNull();
  });
});

describe('formatCardSubtitle — the "Visa •••• 4417" line', () => {
  it('formats the four design cards', () => {
    expect(formatCardSubtitle('visa', '4417')).toBe('Visa •••• 4417');
    expect(formatCardSubtitle('mastercard', '2093')).toBe('Mastercard •••• 2093');
    expect(formatCardSubtitle('visa', '7731')).toBe('Visa •••• 7731');
    expect(formatCardSubtitle('amex', '1008')).toBe('Amex •••• 1008');
  });

  it('shows only the mask when the network is unknown', () => {
    expect(formatCardSubtitle('unknown', '4417')).toBe('•••• 4417');
    expect(formatCardSubtitle('other', '4417')).toBe('•••• 4417');
  });

  it('shows only the network when the mask is missing', () => {
    expect(formatCardSubtitle('visa', null)).toBe('Visa');
  });

  it('returns null when both are missing — better to hide the line than show it half-empty', () => {
    expect(formatCardSubtitle('unknown', null)).toBeNull();
  });
});
