import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  TokenCipherError,
  decryptToken,
  encryptToken,
  redactToken,
  tokensMatch,
} from './token-cipher';

const KEY = randomBytes(32).toString('base64');
const OTHER_KEY = randomBytes(32).toString('base64');
const ITEM = 'item-abc-123';
const TOKEN = 'access-sandbox-de3ce8ef-33f8-452c-a685-8671031fc0f6';

describe('round trip', () => {
  it('decrypts what it encrypted', () => {
    expect(decryptToken(encryptToken(TOKEN, KEY, ITEM), KEY, ITEM)).toBe(TOKEN);
  });

  it('produces different ciphertext each time, even for identical input', () => {
    const a = encryptToken(TOKEN, KEY, ITEM);
    const b = encryptToken(TOKEN, KEY, ITEM);
    expect(a).not.toBe(b); // random IV
    expect(decryptToken(a, KEY, ITEM)).toBe(decryptToken(b, KEY, ITEM));
  });

  it('ciphertext does not contain the plaintext token', () => {
    expect(encryptToken(TOKEN, KEY, ITEM)).not.toContain('de3ce8ef');
  });

  it('carries a version prefix so the algorithm can be rotated later', () => {
    expect(encryptToken(TOKEN, KEY, ITEM).startsWith('v1.')).toBe(true);
  });

  it('handles unicode', () => {
    const weird = 'tóken—with·accents✓';
    expect(decryptToken(encryptToken(weird, KEY, ITEM), KEY, ITEM)).toBe(weird);
  });
});

describe('authentication (GCM)', () => {
  it('fails to decrypt with the wrong key', () => {
    const payload = encryptToken(TOKEN, KEY, ITEM);
    expect(() => decryptToken(payload, OTHER_KEY, ITEM)).toThrow(TokenCipherError);
  });

  it('fails to decrypt with a different itemId — ciphertext is bound to the item', () => {
    const payload = encryptToken(TOKEN, KEY, ITEM);
    expect(() => decryptToken(payload, KEY, 'item-other')).toThrow(TokenCipherError);
  });

  it('fails on tampered ciphertext instead of returning garbage', () => {
    const parts = encryptToken(TOKEN, KEY, ITEM).split('.');
    const ct = Buffer.from(parts[3] as string, 'base64url');
    ct[0] = (ct[0] as number) ^ 0xff;
    parts[3] = ct.toString('base64url');
    expect(() => decryptToken(parts.join('.'), KEY, ITEM)).toThrow(TokenCipherError);
  });

  it('fails on tampered tag', () => {
    const parts = encryptToken(TOKEN, KEY, ITEM).split('.');
    const tag = Buffer.from(parts[2] as string, 'base64url');
    tag[0] = (tag[0] as number) ^ 0xff;
    parts[2] = tag.toString('base64url');
    expect(() => decryptToken(parts.join('.'), KEY, ITEM)).toThrow(TokenCipherError);
  });

  it('error message does not distinguish wrong key from tampering', () => {
    // Distinguishing them would give an attacker an oracle.
    const payload = encryptToken(TOKEN, KEY, ITEM);
    const wrongKey = (() => {
      try {
        decryptToken(payload, OTHER_KEY, ITEM);
      } catch (e) {
        return (e as Error).message;
      }
      return '';
    })();
    const wrongItem = (() => {
      try {
        decryptToken(payload, KEY, 'x');
      } catch (e) {
        return (e as Error).message;
      }
      return '';
    })();
    expect(wrongKey).toBe(wrongItem);
  });
});

describe('invalid format', () => {
  it('rejects wrong number of parts', () => {
    expect(() => decryptToken('v1.aaa.bbb', KEY, ITEM)).toThrow(/format/);
    expect(() => decryptToken('', KEY, ITEM)).toThrow(/format/);
  });

  it('rejects unknown version', () => {
    const parts = encryptToken(TOKEN, KEY, ITEM).split('.');
    parts[0] = 'v2';
    expect(() => decryptToken(parts.join('.'), KEY, ITEM)).toThrow(/version/);
  });

  it('rejects wrong IV length', () => {
    const parts = encryptToken(TOKEN, KEY, ITEM).split('.');
    parts[1] = Buffer.alloc(8).toString('base64url');
    expect(() => decryptToken(parts.join('.'), KEY, ITEM)).toThrow(/IV/);
  });

  it('rejects wrong tag length', () => {
    const parts = encryptToken(TOKEN, KEY, ITEM).split('.');
    parts[2] = Buffer.alloc(4).toString('base64url');
    expect(() => decryptToken(parts.join('.'), KEY, ITEM)).toThrow(/tag/);
  });
});

describe('key', () => {
  it('rejects a short key instead of zero-padding it', () => {
    const short = randomBytes(16).toString('base64');
    expect(() => encryptToken(TOKEN, short, ITEM)).toThrow(/32 bytes/);
  });

  it('rejects a long key', () => {
    const long = randomBytes(64).toString('base64');
    expect(() => encryptToken(TOKEN, long, ITEM)).toThrow(/32 bytes/);
  });
});

describe('empty string', () => {
  it('refuses to encrypt an empty string because it would hide a missing token', () => {
    expect(() => encryptToken('', KEY, ITEM)).toThrow(TokenCipherError);
  });
});

describe('tokensMatch', () => {
  it('compares tokens', () => {
    expect(tokensMatch('abc', 'abc')).toBe(true);
    expect(tokensMatch('abc', 'abd')).toBe(false);
  });

  it('returns false for different lengths without throwing', () => {
    expect(tokensMatch('abc', 'abcd')).toBe(false);
  });
});

describe('redactToken', () => {
  it('shows only the ends', () => {
    expect(redactToken(TOKEN)).toBe('acce…c0f6');
  });

  it('hides short tokens completely', () => {
    expect(redactToken('abc')).toBe('***');
    expect(redactToken('12345678')).toBe('***');
  });
});
