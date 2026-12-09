import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Encryption at rest for Plaid `access_token` values.
 *
 * AES-256-GCM authenticates in addition to encrypting: tampered ciphertext
 * fails tag verification instead of returning plausible bytes. That matters
 * because a silently corrupted access_token would turn into a Plaid call using
 * broken or wrong credentials.
 *
 * The format includes a version prefix so the algorithm can be rotated later
 * without ambiguity about what is stored.
 */

const VERSION = 'v1';
const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12; // 96 bits, the recommended size for GCM
const KEY_BYTES = 32;
const TAG_BYTES = 16;

export class TokenCipherError extends Error {}

function keyFrom(base64Key: string): Buffer {
  let key: Buffer;
  try {
    key = Buffer.from(base64Key, 'base64');
  } catch {
    throw new TokenCipherError('cipher key is not valid base64');
  }
  if (key.length !== KEY_BYTES) {
    throw new TokenCipherError(
      `cipher key must be ${KEY_BYTES} bytes, got ${key.length}`,
    );
  }
  return key;
}

/**
 * `"v1.<iv>.<tag>.<ciphertext>"`, each segment in base64url.
 *
 * `itemId` is passed as additional authenticated data: the ciphertext is bound
 * to its item, so moving a ciphertext from one database row to another makes
 * decryption fail. Without it, swapping two rows would succeed silently.
 */
export function encryptToken(plaintext: string, base64Key: string, itemId: string): string {
  if (plaintext.length === 0) {
    throw new TokenCipherError('refusing to encrypt empty string — that would hide a missing token');
  }
  const key = keyFrom(base64Key);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  cipher.setAAD(Buffer.from(itemId, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    VERSION,
    iv.toString('base64url'),
    tag.toString('base64url'),
    ciphertext.toString('base64url'),
  ].join('.');
}

export function decryptToken(payload: string, base64Key: string, itemId: string): string {
  const parts = payload.split('.');
  if (parts.length !== 4) {
    throw new TokenCipherError('invalid encrypted token format');
  }
  const [version, ivPart, tagPart, ctPart] = parts as [string, string, string, string];
  if (version !== VERSION) {
    throw new TokenCipherError(`unknown cipher version: ${version}`);
  }

  const iv = Buffer.from(ivPart, 'base64url');
  const tag = Buffer.from(tagPart, 'base64url');
  const ciphertext = Buffer.from(ctPart, 'base64url');

  if (iv.length !== IV_BYTES) throw new TokenCipherError('invalid IV length');
  if (tag.length !== TAG_BYTES) throw new TokenCipherError('invalid tag length');

  const decipher = createDecipheriv(ALGORITHM, keyFrom(base64Key), iv);
  decipher.setAAD(Buffer.from(itemId, 'utf8'));
  decipher.setAuthTag(tag);

  try {
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    // Deliberately vague: distinguishing "wrong key" from "tampered" would
    // give an attacker an oracle.
    throw new TokenCipherError('could not decrypt token');
  }
}

/** Constant-time comparison to avoid leaking prefixes via timing. */
export function tokensMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/** For logs and error messages: never print the full token. */
export function redactToken(token: string): string {
  if (token.length <= 8) return '***';
  return `${token.slice(0, 4)}…${token.slice(-4)}`;
}
