import { createHash, timingSafeEqual } from 'node:crypto';
import { type JWK, decodeProtectedHeader, importJWK, jwtVerify } from 'jose';

/**
 * Plaid webhook verification.
 *
 * Without this, anyone who discovers the URL can inject events: claim an item
 * failed, that new transactions arrived, or that a balance changed. The
 * endpoint is public by definition — this signature is its authentication.
 *
 * Plaid signs with ES256 and sends the JWT in the `Plaid-Verification` header.
 * Verification has four parts, and skipping any of them leaves a hole:
 *
 *  1. `alg` must be ES256 — accepting `none` or HS256 using the public key as
 *     secret is the classic algorithm confusion attack;
 *  2. the key is fetched from `/webhook_verification_key/get` by header `kid`;
 *  3. `iat` must be recent, otherwise a captured webhook stays valid forever;
 *  4. the SHA-256 of the RAW BODY must match the `request_body_sha256` claim —
 *     that is what binds the signature to this exact payload and no other.
 *
 * Step 4 requires the raw bytes before any JSON parsing. Re-serializing JSON
 * changes whitespace and key order, causing the hash check to fail.
 */

export const VERIFICATION_HEADER = 'plaid-verification';

/** Validity window for `iat`. Plaid recommends 5 minutes. */
export const MAX_AGE_SECONDS = 5 * 60;

export type VerificationFailure =
  | 'missing_header'
  | 'malformed_token'
  | 'unsupported_algorithm'
  | 'missing_key_id'
  | 'key_unavailable'
  | 'bad_signature'
  | 'expired'
  | 'body_mismatch';

export type VerificationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: VerificationFailure };

/** Fetches the public key by `kid`. Injected so tests do not hit the network. */
export type KeyFetcher = (keyId: string) => Promise<JWK | null>;

export interface VerifyDeps {
  readonly fetchKey: KeyFetcher;
  /** Seconds since epoch. Injected to test the validity window. */
  readonly now?: () => number;
}

/**
 * Hash of the raw body in lowercase hex — the format Plaid uses in the claim.
 */
export function hashBody(rawBody: Buffer | string): string {
  return createHash('sha256').update(rawBody).digest('hex');
}

/** Constant-time comparison of two hex hashes. */
function hashesMatch(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

export async function verifyWebhook(
  header: string | undefined,
  rawBody: Buffer | string,
  deps: VerifyDeps,
): Promise<VerificationResult> {
  if (header === undefined || header.trim() === '') {
    return { ok: false, reason: 'missing_header' };
  }

  let protectedHeader: ReturnType<typeof decodeProtectedHeader>;
  try {
    protectedHeader = decodeProtectedHeader(header);
  } catch {
    return { ok: false, reason: 'malformed_token' };
  }

  // First and foremost: check the algorithm. Trusting whatever `alg` the token
  // asks for lets a forged `alg: none` token slip through.
  if (protectedHeader.alg !== 'ES256') {
    return { ok: false, reason: 'unsupported_algorithm' };
  }

  const keyId = protectedHeader.kid;
  if (typeof keyId !== 'string' || keyId === '') {
    return { ok: false, reason: 'missing_key_id' };
  }

  let jwk: JWK | null;
  try {
    jwk = await deps.fetchKey(keyId);
  } catch {
    return { ok: false, reason: 'key_unavailable' };
  }
  if (jwk === null) {
    return { ok: false, reason: 'key_unavailable' };
  }

  let claims: Record<string, unknown>;
  try {
    const key = await importJWK(jwk, 'ES256');
    const verified = await jwtVerify(header, key, { algorithms: ['ES256'] });
    claims = verified.payload as Record<string, unknown>;
  } catch {
    return { ok: false, reason: 'bad_signature' };
  }

  const issuedAt = claims['iat'];
  if (typeof issuedAt !== 'number') {
    return { ok: false, reason: 'expired' };
  }
  const now = deps.now?.() ?? Math.floor(Date.now() / 1000);
  // Tolerates slight clock skew ahead on Plaid's side, but rejects tokens far
  // in the future, which would be forged to stay valid indefinitely.
  if (now - issuedAt > MAX_AGE_SECONDS || issuedAt - now > MAX_AGE_SECONDS) {
    return { ok: false, reason: 'expired' };
  }

  const claimedHash = claims['request_body_sha256'];
  if (typeof claimedHash !== 'string') {
    return { ok: false, reason: 'body_mismatch' };
  }
  if (!hashesMatch(claimedHash.toLowerCase(), hashBody(rawBody))) {
    return { ok: false, reason: 'body_mismatch' };
  }

  return { ok: true };
}

/**
 * Caches verification keys by `kid`.
 *
 * Plaid rotates keys, and without a cache every webhook would trigger an API
 * call to Plaid — during a sync spike that turns into rate limiting on the
 * security validation path. Public keys are immutable per `kid`, so caching
 * hits is safe; misses are NOT cached, otherwise a transient Plaid outage
 * would poison the cache and reject legitimate webhooks.
 */
export function cachedKeyFetcher(fetchKey: KeyFetcher): KeyFetcher {
  const cache = new Map<string, JWK>();
  return async (keyId: string) => {
    const hit = cache.get(keyId);
    if (hit !== undefined) return hit;
    const fetched = await fetchKey(keyId);
    if (fetched !== null) cache.set(keyId, fetched);
    return fetched;
  };
}
