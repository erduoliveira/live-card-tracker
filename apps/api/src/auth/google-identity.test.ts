import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import type { JWK } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseAudiences, verifyGoogleIdToken } from './google-identity';

const OUR_CLIENT = '000000000000-abc.apps.googleusercontent.com';
const OTHER_CLIENT = '55500000000-xyz.apps.googleusercontent.com';

let googleKey: CryptoKey;
let googleJwk: JWK;
let impostorKey: CryptoKey;

beforeAll(async () => {
  const pair = await generateKeyPair('RS256', { extractable: true });
  googleKey = pair.privateKey as CryptoKey;
  googleJwk = await exportJWK(pair.publicKey);
  googleJwk.kid = 'google-1';
  googleJwk.alg = 'RS256';
  impostorKey = (await generateKeyPair('RS256', { extractable: true })).privateKey as CryptoKey;
});

/** Local JWKS, replacing Google's remote endpoint. */
function jwks() {
  return (async () => {
    const { importJWK } = await import('jose');
    return importJWK(googleJwk, 'RS256');
  }) as never;
}

async function googleToken(
  over: {
    sub?: string;
    aud?: string;
    iss?: string;
    email?: string | null;
    emailVerified?: unknown;
    name?: string;
    picture?: string;
    expiresIn?: string;
    key?: CryptoKey;
  } = {},
): Promise<string> {
  const claims: Record<string, unknown> = {
    email: over.email === undefined ? 'alex@example.com' : over.email,
    email_verified: over.emailVerified === undefined ? true : over.emailVerified,
    name: over.name ?? 'Alex Morgan',
    picture: over.picture ?? 'https://lh3.googleusercontent.com/photo',
  };
  if (over.email === null) delete claims['email'];

  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'RS256', kid: 'google-1' })
    .setIssuer(over.iss ?? 'https://accounts.google.com')
    .setAudience(over.aud ?? OUR_CLIENT)
    .setSubject(over.sub ?? '108123456789012345678')
    .setIssuedAt()
    .setExpirationTime(over.expiresIn ?? '1h')
    .sign(over.key ?? googleKey);
}

const deps = (audiences: readonly string[] = [OUR_CLIENT]) => ({
  audiences,
  jwks: jwks(),
});

describe('valid token', () => {
  it('accepts and extracts the identity', async () => {
    const result = await verifyGoogleIdToken(await googleToken(), deps());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.identity.sub).toBe('108123456789012345678');
    expect(result.identity.email).toBe('alex@example.com');
    expect(result.identity.name).toBe('Alex Morgan');
    expect(result.identity.pictureUrl).toContain('googleusercontent.com');
  });

  it('accepts the schemeless issuer that Google also uses', async () => {
    const result = await verifyGoogleIdToken(
      await googleToken({ iss: 'accounts.google.com' }),
      deps(),
    );
    expect(result.ok).toBe(true);
  });

  it('accepts any of the configured audiences', async () => {
    // Web today, Android once the keystore exists.
    const androidClient = '000000000000-android.apps.googleusercontent.com';
    const result = await verifyGoogleIdToken(
      await googleToken({ aud: androidClient }),
      deps([OUR_CLIENT, androidClient]),
    );
    expect(result.ok).toBe(true);
  });

  it('accepts email_verified as the string "true"', async () => {
    const result = await verifyGoogleIdToken(
      await googleToken({ emailVerified: 'true' }),
      deps(),
    );
    expect(result.ok).toBe(true);
  });
});

describe('audience — the most dangerous check to forget', () => {
  it('REJECTS a legitimate Google token issued for ANOTHER application', async () => {
    // Without this check, any developer with a Google app could take one of
    // their users' ID tokens and sign in as that user here.
    const result = await verifyGoogleIdToken(await googleToken({ aud: OTHER_CLIENT }), deps());
    expect(result).toEqual({ ok: false, reason: 'wrong_audience' });
  });

  it('rejects EVERYTHING when no audience is configured instead of accepting any', async () => {
    const result = await verifyGoogleIdToken(await googleToken(), deps([]));
    expect(result).toEqual({ ok: false, reason: 'wrong_audience' });
  });
});

describe('issuer', () => {
  it('rejects an issuer that is not Google', async () => {
    const result = await verifyGoogleIdToken(
      await googleToken({ iss: 'https://accounts.malicious.com' }),
      deps(),
    );
    expect(result).toEqual({ ok: false, reason: 'wrong_issuer' });
  });
});

describe('signature', () => {
  it('rejects a token signed by another key', async () => {
    const result = await verifyGoogleIdToken(await googleToken({ key: impostorKey }), deps());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('bad_signature');
  });

  it('rejects a tampered token', async () => {
    const token = await googleToken();
    const parts = token.split('.');
    const payload = JSON.parse(Buffer.from(parts[1] as string, 'base64url').toString());
    payload.sub = 'other-user';
    parts[1] = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const result = await verifyGoogleIdToken(parts.join('.'), deps());
    expect(result.ok).toBe(false);
  });
});

describe('expiration', () => {
  it('rejects an expired token', async () => {
    const result = await verifyGoogleIdToken(
      await googleToken({ expiresIn: '-1h' }),
      deps(),
    );
    expect(result).toEqual({ ok: false, reason: 'expired' });
  });
});

describe('unverified email', () => {
  it('rejects — accepting would let someone claim another person’s email', async () => {
    const result = await verifyGoogleIdToken(
      await googleToken({ emailVerified: false }),
      deps(),
    );
    expect(result).toEqual({ ok: false, reason: 'email_not_verified' });
  });

  it('accepts an account with no email — sub is what identifies the user', async () => {
    const result = await verifyGoogleIdToken(
      await googleToken({ email: null, emailVerified: undefined }),
      deps(),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.identity.email).toBeNull();
  });
});

describe('malformed input', () => {
  it('rejects empty strings and garbage', async () => {
    expect(await verifyGoogleIdToken('', deps())).toEqual({
      ok: false,
      reason: 'malformed_token',
    });
    expect(await verifyGoogleIdToken('   ', deps())).toEqual({
      ok: false,
      reason: 'malformed_token',
    });
    const result = await verifyGoogleIdToken('not.a.jwt', deps());
    expect(result.ok).toBe(false);
  });
});

describe('parseAudiences', () => {
  it('parses a comma-separated list', () => {
    expect(parseAudiences('a.apps,b.apps')).toEqual(['a.apps', 'b.apps']);
  });

  it('strips whitespace and empty entries', () => {
    expect(parseAudiences(' a.apps , , b.apps ')).toEqual(['a.apps', 'b.apps']);
  });

  it('returns an empty list when absent or blank, making the verifier reject everything', () => {
    expect(parseAudiences(undefined)).toEqual([]);
    expect(parseAudiences('')).toEqual([]);
    expect(parseAudiences('  ')).toEqual([]);
  });
});
