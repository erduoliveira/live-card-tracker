import { describe, expect, it } from 'vitest';
import {
  ACCESS_TTL_SECONDS,
  REFRESH_TTL_SECONDS,
  bearerFrom,
  createRefreshToken,
  hashRefreshToken,
  issueAccessToken,
  refreshExpiryFrom,
  refreshTokenMatches,
  verifyAccessToken,
} from './tokens';

const SECRET = 'a'.repeat(48);
const OTHER_SECRET = 'b'.repeat(48);
const CLAIMS = { userId: 'user-1', sessionId: 'sess-1' };
const NOW = 1_700_000_000;

describe('access token', () => {
  it('round-trips the claims', async () => {
    const token = await issueAccessToken(CLAIMS, SECRET);
    const result = await verifyAccessToken(token, SECRET);
    expect(result).toEqual({ ok: true, claims: CLAIMS });
  });

  it('rejects a token signed with a different secret', async () => {
    const token = await issueAccessToken(CLAIMS, SECRET);
    const result = await verifyAccessToken(token, OTHER_SECRET);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('bad_signature');
  });

  it('expires in 15 minutes', async () => {
    const token = await issueAccessToken(CLAIMS, SECRET, () => NOW);
    expect((await verifyAccessToken(token, SECRET, () => NOW + ACCESS_TTL_SECONDS - 10)).ok).toBe(
      true,
    );
    const after = await verifyAccessToken(token, SECRET, () => NOW + ACCESS_TTL_SECONDS + 120);
    expect(after).toEqual({ ok: false, reason: 'expired' });
  });

  it('distinguishes expired from other failures — the app should refresh, not sign out', async () => {
    const token = await issueAccessToken(CLAIMS, SECRET, () => NOW);
    const result = await verifyAccessToken(token, SECRET, () => NOW + 99999);
    expect(result.ok === false && result.reason).toBe('expired');
  });

  it('rejects garbage', async () => {
    expect(await verifyAccessToken('', SECRET)).toEqual({ ok: false, reason: 'malformed' });
    expect(await verifyAccessToken('   ', SECRET)).toEqual({ ok: false, reason: 'malformed' });
    expect((await verifyAccessToken('a.b.c', SECRET)).ok).toBe(false);
  });

  it('rejects a tampered token', async () => {
    const token = await issueAccessToken(CLAIMS, SECRET);
    const parts = token.split('.');
    const payload = JSON.parse(Buffer.from(parts[1] as string, 'base64url').toString());
    payload.sub = 'other-user';
    parts[1] = Buffer.from(JSON.stringify(payload)).toString('base64url');
    expect((await verifyAccessToken(parts.join('.'), SECRET)).ok).toBe(false);
  });

  it('rejects a JWT from another issuer, even with the right secret', async () => {
    const { SignJWT } = await import('jose');
    const foreign = await new SignJWT({ sid: 'sess-1' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('user-1')
      .setIssuer('other-system')
      .setAudience('other-app')
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode(SECRET));
    expect((await verifyAccessToken(foreign, SECRET)).ok).toBe(false);
  });
});

describe('refresh token', () => {
  it('is opaque and random — two tokens never match', () => {
    const a = createRefreshToken();
    const b = createRefreshToken();
    expect(a.token).not.toBe(b.token);
    expect(a.hash).not.toBe(b.hash);
  });

  it('has sufficient entropy', () => {
    // 32 bytes in base64url produce 43 characters.
    expect(createRefreshToken().token.length).toBeGreaterThanOrEqual(43);
  });

  it('hash does not contain the token — leaking the database does not expose sessions', () => {
    const { token, hash } = createRefreshToken();
    expect(hash).not.toContain(token);
    expect(hash).toHaveLength(64); // sha256 in hex
  });

  it('same token always yields the same hash so sessions can be looked up by equality', () => {
    const { token, hash } = createRefreshToken();
    expect(hashRefreshToken(token)).toBe(hash);
  });

  it('matches in constant time', () => {
    const { token, hash } = createRefreshToken();
    expect(refreshTokenMatches(token, hash)).toBe(true);
    expect(refreshTokenMatches('other-token', hash)).toBe(false);
  });

  it('returns false for a hash of different length without throwing', () => {
    const { token } = createRefreshToken();
    expect(refreshTokenMatches(token, 'short')).toBe(false);
  });

  it('expires in 30 days', () => {
    const now = new Date('2026-11-15T00:00:00.000Z');
    const expires = refreshExpiryFrom(now);
    expect((expires.getTime() - now.getTime()) / 1000).toBe(REFRESH_TTL_SECONDS);
    expect(expires.toISOString()).toBe('2026-12-15T00:00:00.000Z');
  });

  it('lasts much longer than the access token', () => {
    expect(REFRESH_TTL_SECONDS).toBeGreaterThan(ACCESS_TTL_SECONDS * 100);
  });
});

describe('bearerFrom', () => {
  it('reads the token', () => {
    expect(bearerFrom({ authorization: 'Bearer abc.def.ghi' })).toBe('abc.def.ghi');
  });

  it('accepts lowercase and extra whitespace', () => {
    expect(bearerFrom({ authorization: '  bearer   abc  ' })).toBe('abc');
  });

  it('rejects other schemes and missing headers', () => {
    expect(bearerFrom({ authorization: 'Basic abc' })).toBeNull();
    expect(bearerFrom({ authorization: 'abc' })).toBeNull();
    expect(bearerFrom({})).toBeNull();
    expect(bearerFrom({ authorization: ['Bearer a'] })).toBeNull();
  });
});
