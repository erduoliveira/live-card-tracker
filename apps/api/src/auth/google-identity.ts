import { type JWTPayload, createRemoteJWKSet, jwtVerify } from 'jose';

/**
 * Google ID token verification.
 *
 * The token arrives from the device, so it is untrusted input until proven
 * otherwise. Four checks, and skipping any one opens the door for someone to
 * sign in as another person:
 *
 *  1. **signature** against Google's public keys (RS256);
 *  2. **`iss`** must be Google — otherwise a token from another issuer signed
 *     by another key could pass;
 *  3. **`aud`** must be one of OUR client IDs. This is the easiest check to
 *     forget and the most dangerous: without it, a legitimate Google token
 *     issued for ANY other app would be accepted here, letting any developer
 *     sign in as any of our users;
 *  4. **`email_verified`** — Google allows accounts with unverified emails,
 *     and accepting them would let someone claim someone else's email.
 *
 * What identifies the person is `sub`, never email: email changes hands, while
 * `sub` is stable and unique per Google account.
 */

const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';

export interface GoogleIdentity {
  /** Stable account identifier. This is how the user is recognized. */
  readonly sub: string;
  readonly email: string | null;
  readonly name: string | null;
  readonly pictureUrl: string | null;
}

export type GoogleVerifyFailure =
  | 'malformed_token'
  | 'bad_signature'
  | 'wrong_issuer'
  | 'wrong_audience'
  | 'expired'
  | 'email_not_verified'
  | 'missing_subject';

export type GoogleVerifyResult =
  | { readonly ok: true; readonly identity: GoogleIdentity }
  | { readonly ok: false; readonly reason: GoogleVerifyFailure };

/** Google's public keys, with caching and rotation handled by jose. */
export type JwksResolver = ReturnType<typeof createRemoteJWKSet>;

export function googleJwks(): JwksResolver {
  return createRemoteJWKSet(new URL(GOOGLE_JWKS_URL));
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

/**
 * Maps a `jwtVerify` failure to one of our failure reasons.
 *
 * jose distinguishes causes by `code`, and the distinction matters: wrong
 * audience means an attempt to use another app's token, whereas expired just
 * means the device has a stale token — the app should refresh, not sign out.
 */
function failureFrom(error: unknown): GoogleVerifyFailure {
  const code = (error as { code?: unknown })?.code;
  if (code === 'ERR_JWT_EXPIRED') return 'expired';
  if (code === 'ERR_JWT_CLAIM_VALIDATION_FAILED') {
    const claim = (error as { claim?: unknown }).claim;
    if (claim === 'aud') return 'wrong_audience';
    if (claim === 'iss') return 'wrong_issuer';
    return 'bad_signature';
  }
  if (code === 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED') return 'bad_signature';
  if (code === 'ERR_JWT_INVALID' || code === 'ERR_JWS_INVALID') return 'malformed_token';
  return 'bad_signature';
}

export interface GoogleVerifyDeps {
  /** Accepted client IDs: web for now, Android once the keystore exists. */
  readonly audiences: readonly string[];
  readonly jwks: JwksResolver;
  /** Clock skew tolerance, in seconds. */
  readonly clockToleranceSeconds?: number;
}

export async function verifyGoogleIdToken(
  idToken: string,
  deps: GoogleVerifyDeps,
): Promise<GoogleVerifyResult> {
  if (typeof idToken !== 'string' || idToken.trim() === '') {
    return { ok: false, reason: 'malformed_token' };
  }
  if (deps.audiences.length === 0) {
    // With no audience configured, accepting any token would accept tokens
    // from any app in the world. Fail closed.
    return { ok: false, reason: 'wrong_audience' };
  }

  let payload: JWTPayload;
  try {
    const verified = await jwtVerify(idToken, deps.jwks, {
      issuer: GOOGLE_ISSUERS,
      audience: [...deps.audiences],
      algorithms: ['RS256'],
      clockTolerance: deps.clockToleranceSeconds ?? 60,
    });
    payload = verified.payload;
  } catch (error) {
    return { ok: false, reason: failureFrom(error) };
  }

  const sub = asString(payload['sub']);
  if (sub === null) return { ok: false, reason: 'missing_subject' };

  // Google sends `email_verified` as a boolean, though older tokens sometimes
  // sent it as a string. Only an actual `true` passes.
  const emailVerified = payload['email_verified'];
  const email = asString(payload['email']);
  if (email !== null && emailVerified !== true && emailVerified !== 'true') {
    return { ok: false, reason: 'email_not_verified' };
  }

  return {
    ok: true,
    identity: {
      sub,
      email,
      name: asString(payload['name']),
      pictureUrl: asString(payload['picture']),
    },
  };
}

/** Parses the comma-separated env list, dropping empty entries. */
export function parseAudiences(raw: string | undefined): readonly string[] {
  if (raw === undefined) return [];
  return raw
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value !== '');
}
