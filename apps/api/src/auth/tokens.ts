import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';

/**
 * Our own tokens.
 *
 * Two kinds, with opposite roles:
 *
 *  - **access**: short-lived (15 min), stateless, verified solely by signature.
 *    Fast, because every request goes through it. The trade-off of being
 *    stateless is that it cannot be revoked on its own — hence the short TTL.
 *  - **refresh**: long-lived (30 days), stored in the database as a HASH. This
 *    is what can be revoked, and hashing means a database leak does not hand
 *    over active sessions.
 *
 * The refresh token is deliberately opaque (random bytes, not a JWT): it
 * carries no payload to inspect, and its sole authority is existing in the table.
 */

export const ACCESS_TTL_SECONDS = 15 * 60;
export const REFRESH_TTL_SECONDS = 30 * 24 * 60 * 60;

const ISSUER = 'live-card-tracker';
const AUDIENCE = 'live-card-tracker-app';

export interface AccessClaims {
  readonly userId: string;
  /** Session ID, tying the access token to the refresh session that issued it. */
  readonly sessionId: string;
}

export type AccessFailure = 'malformed' | 'bad_signature' | 'expired' | 'missing_claims';

export type AccessResult =
  | { readonly ok: true; readonly claims: AccessClaims }
  | { readonly ok: false; readonly reason: AccessFailure };

function secretBytes(secret: string): Uint8Array {
  return new TextEncoder().encode(secret);
}

export async function issueAccessToken(
  claims: AccessClaims,
  secret: string,
  now: () => number = () => Math.floor(Date.now() / 1000),
): Promise<string> {
  const issuedAt = now();
  return new SignJWT({ sid: claims.sessionId })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(claims.userId)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt(issuedAt)
    .setExpirationTime(issuedAt + ACCESS_TTL_SECONDS)
    .sign(secretBytes(secret));
}

export async function verifyAccessToken(
  token: string,
  secret: string,
  now?: () => number,
): Promise<AccessResult> {
  if (typeof token !== 'string' || token.trim() === '') {
    return { ok: false, reason: 'malformed' };
  }

  try {
    const { payload } = await jwtVerify(token, secretBytes(secret), {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: ['HS256'],
      ...(now === undefined ? {} : { currentDate: new Date(now() * 1000) }),
    });

    const userId = payload.sub;
    const sessionId = payload['sid'];
    if (typeof userId !== 'string' || typeof sessionId !== 'string') {
      return { ok: false, reason: 'missing_claims' };
    }
    return { ok: true, claims: { userId, sessionId } };
  } catch (error) {
    const code = (error as { code?: unknown })?.code;
    if (code === 'ERR_JWT_EXPIRED') return { ok: false, reason: 'expired' };
    if (code === 'ERR_JWT_INVALID' || code === 'ERR_JWS_INVALID') {
      return { ok: false, reason: 'malformed' };
    }
    return { ok: false, reason: 'bad_signature' };
  }
}

/**
 * A fresh refresh token: 32 bytes of cryptographic randomness.
 *
 * Returns the secret (sent to the client and never seen by us again) and the
 * hash (stored in the database). Storing the raw secret would hand over
 * everyone's sessions to anyone who reads the table.
 */
export function createRefreshToken(): { readonly token: string; readonly hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashRefreshToken(token) };
}

/**
 * Unsalted SHA-256, on purpose: the token already has 256 bits of entropy, so
 * dictionary attacks do nothing, and an unsalted hash lets us look up the
 * session by equality in the database.
 */
export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Constant-time comparison so verification does not leak via timing. */
export function refreshTokenMatches(token: string, storedHash: string): boolean {
  const computed = Buffer.from(hashRefreshToken(token), 'utf8');
  const stored = Buffer.from(storedHash, 'utf8');
  if (computed.length !== stored.length) return false;
  return timingSafeEqual(computed, stored);
}

export function refreshExpiryFrom(now: Date): Date {
  return new Date(now.getTime() + REFRESH_TTL_SECONDS * 1000);
}

/** Extracts the token from an `Authorization: Bearer …` header. */
export function bearerFrom(headers: Record<string, unknown>): string | null {
  const raw = headers['authorization'];
  if (typeof raw !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(raw.trim());
  return match === null ? null : (match[1] as string).trim();
}
