import { SignJWT, type JWK, exportJWK, generateKeyPair } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  MAX_AGE_SECONDS,
  type KeyFetcher,
  cachedKeyFetcher,
  hashBody,
  verifyWebhook,
} from './webhook-verification';

const KID = 'key-1';
const NOW = 1_700_000_000;
const BODY = JSON.stringify({ webhook_type: 'TRANSACTIONS', webhook_code: 'SYNC_UPDATES_AVAILABLE' });

let privateKey: CryptoKey;
let publicJwk: JWK;
/** A different key pair, to simulate a token signed by someone else. */
let impostorKey: CryptoKey;

beforeAll(async () => {
  const pair = await generateKeyPair('ES256', { extractable: true });
  privateKey = pair.privateKey as CryptoKey;
  publicJwk = await exportJWK(pair.publicKey);
  impostorKey = (await generateKeyPair('ES256', { extractable: true })).privateKey as CryptoKey;
});

async function sign(
  over: { body?: string; iat?: number; kid?: string; alg?: string; key?: CryptoKey } = {},
): Promise<string> {
  const body = over.body ?? BODY;
  return new SignJWT({ request_body_sha256: hashBody(body) })
    .setProtectedHeader({ alg: over.alg ?? 'ES256', kid: over.kid ?? KID })
    .setIssuedAt(over.iat ?? NOW)
    .sign(over.key ?? privateKey);
}

const deps = (fetchKey?: KeyFetcher) => ({
  fetchKey: fetchKey ?? (async () => publicJwk),
  now: () => NOW,
});

describe('verifyWebhook — happy path', () => {
  it('accepts a legitimate webhook', async () => {
    expect(await verifyWebhook(await sign(), BODY, deps())).toEqual({ ok: true });
  });

  it('accepts body as a Buffer', async () => {
    expect(await verifyWebhook(await sign(), Buffer.from(BODY), deps())).toEqual({ ok: true });
  });

  it('fetches the key by the header kid', async () => {
    const asked: string[] = [];
    await verifyWebhook(
      await sign({ kid: 'key-rotated' }),
      BODY,
      deps(async (id) => {
        asked.push(id);
        return publicJwk;
      }),
    );
    expect(asked).toEqual(['key-rotated']);
  });
});

describe('verifyWebhook — header', () => {
  it('rejects a missing header', async () => {
    expect(await verifyWebhook(undefined, BODY, deps())).toEqual({
      ok: false,
      reason: 'missing_header',
    });
  });

  it('rejects an empty or whitespace-only header', async () => {
    expect((await verifyWebhook('', BODY, deps())).ok).toBe(false);
    expect((await verifyWebhook('   ', BODY, deps())).ok).toBe(false);
  });

  it('rejects a token that is not a JWT', async () => {
    expect(await verifyWebhook('not-a-jwt', BODY, deps())).toEqual({
      ok: false,
      reason: 'malformed_token',
    });
  });
});

describe('verifyWebhook — algorithm confusion', () => {
  it('rejects alg: none, the classic attack', async () => {
    // Unsigned token with a valid payload. If the verifier trusted the token's
    // own `alg`, this would pass.
    const header = Buffer.from(JSON.stringify({ alg: 'none', kid: KID })).toString('base64url');
    const payload = Buffer.from(
      JSON.stringify({ iat: NOW, request_body_sha256: hashBody(BODY) }),
    ).toString('base64url');
    const result = await verifyWebhook(`${header}.${payload}.`, BODY, deps());
    expect(result).toEqual({ ok: false, reason: 'unsupported_algorithm' });
  });

  it('rejects HS256 even with a valid payload', async () => {
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', kid: KID })).toString('base64url');
    const payload = Buffer.from(
      JSON.stringify({ iat: NOW, request_body_sha256: hashBody(BODY) }),
    ).toString('base64url');
    const result = await verifyWebhook(`${header}.${payload}.signature`, BODY, deps());
    expect(result).toEqual({ ok: false, reason: 'unsupported_algorithm' });
  });

  it('rejects a token without kid', async () => {
    const token = await new SignJWT({ request_body_sha256: hashBody(BODY) })
      .setProtectedHeader({ alg: 'ES256' })
      .setIssuedAt(NOW)
      .sign(privateKey);
    expect(await verifyWebhook(token, BODY, deps())).toEqual({
      ok: false,
      reason: 'missing_key_id',
    });
  });
});

describe('verifyWebhook — signature', () => {
  it('rejects a token signed by another key', async () => {
    const forged = await sign({ key: impostorKey });
    expect(await verifyWebhook(forged, BODY, deps())).toEqual({
      ok: false,
      reason: 'bad_signature',
    });
  });

  it('rejects when the key does not exist', async () => {
    expect(await verifyWebhook(await sign(), BODY, deps(async () => null))).toEqual({
      ok: false,
      reason: 'key_unavailable',
    });
  });

  it('rejects when key lookup throws without letting the exception propagate', async () => {
    const result = await verifyWebhook(
      await sign(),
      BODY,
      deps(async () => {
        throw new Error('Plaid unavailable');
      }),
    );
    expect(result).toEqual({ ok: false, reason: 'key_unavailable' });
  });
});

describe('verifyWebhook — time window', () => {
  it('accepts within the validity window', async () => {
    const almostExpired = await sign({ iat: NOW - MAX_AGE_SECONDS + 10 });
    expect((await verifyWebhook(almostExpired, BODY, deps())).ok).toBe(true);
  });

  it('rejects an old token — otherwise a captured webhook stays valid forever', async () => {
    const expired = await sign({ iat: NOW - MAX_AGE_SECONDS - 1 });
    expect(await verifyWebhook(expired, BODY, deps())).toEqual({ ok: false, reason: 'expired' });
  });

  it('rejects a token far in the future', async () => {
    const future = await sign({ iat: NOW + MAX_AGE_SECONDS + 1 });
    expect(await verifyWebhook(future, BODY, deps())).toEqual({ ok: false, reason: 'expired' });
  });

  it('tolerates slight forward clock skew on Plaid side', async () => {
    expect((await verifyWebhook(await sign({ iat: NOW + 30 }), BODY, deps())).ok).toBe(true);
  });
});

describe('verifyWebhook — body', () => {
  it('rejects when the body is not what was signed', async () => {
    // The core guarantee: without this, a valid signature from an old webhook
    // could be transplanted onto a forged body.
    const token = await sign({ body: BODY });
    const otherBody = JSON.stringify({ webhook_type: 'ITEM', webhook_code: 'ERROR' });
    expect(await verifyWebhook(token, otherBody, deps())).toEqual({
      ok: false,
      reason: 'body_mismatch',
    });
  });

  it('rejects a single-byte difference', async () => {
    const token = await sign();
    expect((await verifyWebhook(token, `${BODY} `, deps())).ok).toBe(false);
  });

  it('is sensitive to JSON re-serialization', async () => {
    // This is why the endpoint must preserve the RAW body: re-serializing
    // changes whitespace and key order, causing the hash check to fail.
    const token = await sign({ body: BODY });
    const reserialized = JSON.stringify(JSON.parse(BODY), null, 2);
    expect((await verifyWebhook(token, reserialized, deps())).ok).toBe(false);
  });

  it('rejects a token missing the hash claim', async () => {
    const withoutHash = await new SignJWT({})
      .setProtectedHeader({ alg: 'ES256', kid: KID })
      .setIssuedAt(NOW)
      .sign(privateKey);
    expect(await verifyWebhook(withoutHash, BODY, deps())).toEqual({
      ok: false,
      reason: 'body_mismatch',
    });
  });

  it('accepts an uppercase hash', async () => {
    const token = await new SignJWT({ request_body_sha256: hashBody(BODY).toUpperCase() })
      .setProtectedHeader({ alg: 'ES256', kid: KID })
      .setIssuedAt(NOW)
      .sign(privateKey);
    expect((await verifyWebhook(token, BODY, deps())).ok).toBe(true);
  });
});

describe('hashBody', () => {
  it('computes SHA-256 in lowercase hex', () => {
    expect(hashBody('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(hashBody('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('Buffer and string produce the same hash', () => {
    expect(hashBody(Buffer.from(BODY))).toBe(hashBody(BODY));
  });
});

describe('cachedKeyFetcher', () => {
  it('fetches once per kid', async () => {
    let calls = 0;
    const fetcher = cachedKeyFetcher(async () => {
      calls += 1;
      return publicJwk;
    });
    await fetcher(KID);
    await fetcher(KID);
    await fetcher(KID);
    expect(calls).toBe(1);
  });

  it('fetches different kids separately', async () => {
    const requested: string[] = [];
    const fetcher = cachedKeyFetcher(async (id) => {
      requested.push(id);
      return publicJwk;
    });
    await fetcher('a');
    await fetcher('b');
    await fetcher('a');
    expect(requested).toEqual(['a', 'b']);
  });

  it('does NOT cache misses — a transient outage must not poison the cache', async () => {
    let calls = 0;
    const fetcher = cachedKeyFetcher(async () => {
      calls += 1;
      return calls === 1 ? null : publicJwk;
    });
    expect(await fetcher(KID)).toBeNull();
    expect(await fetcher(KID)).toEqual(publicJwk);
    expect(calls).toBe(2);
  });
});
