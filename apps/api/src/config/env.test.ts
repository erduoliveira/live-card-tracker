import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadEnv, parseEnv } from './env';

const KEY = randomBytes(32).toString('base64');

function valid(over: Record<string, string | undefined> = {}) {
  return {
    DATABASE_URL: 'postgresql://ret:ret@localhost:5433/ret',
    PLAID_CLIENT_ID: 'client-id',
    PLAID_SECRET: 'secret',
    TOKEN_ENCRYPTION_KEY: KEY,
    JWT_ACCESS_SECRET: 'j'.repeat(48),
    ...over,
  };
}

describe('parseEnv — minimum requirements', () => {
  it('accepts a complete configuration', () => {
    const result = parseEnv(valid());
    expect(result.ok).toBe(true);
  });

  it('applies defaults', () => {
    const result = parseEnv(valid());
    if (!result.ok) throw new Error('expected ok');
    expect(result.env.PLAID_ENV).toBe('sandbox');
    expect(result.env.PORT).toBe(3000);
    expect(result.env.NODE_ENV).toBe('development');
  });

  it('coerces PORT from an env string to a number', () => {
    const result = parseEnv(valid({ PORT: '8080' }));
    if (!result.ok) throw new Error('expected ok');
    expect(result.env.PORT).toBe(8080);
    expect(typeof result.env.PORT).toBe('number');
  });
});

describe('parseEnv — missing variables reported all at once', () => {
  it('reports every problem together instead of one per restart', () => {
    const result = parseEnv({});
    if (result.ok) throw new Error('expected failure');
    const paths = result.problems.map((p) => p.path);
    expect(paths).toContain('DATABASE_URL');
    expect(paths).toContain('PLAID_CLIENT_ID');
    expect(paths).toContain('PLAID_SECRET');
    expect(paths).toContain('TOKEN_ENCRYPTION_KEY');
    expect(paths).toContain('JWT_ACCESS_SECRET');
    expect(result.problems.length).toBeGreaterThanOrEqual(5);
  });

  it('treats empty string as missing', () => {
    expect(parseEnv(valid({ PLAID_CLIENT_ID: '' })).ok).toBe(false);
  });
});

describe('TOKEN_ENCRYPTION_KEY — must be AES-256', () => {
  it('accepts exactly 32 bytes in base64', () => {
    expect(parseEnv(valid({ TOKEN_ENCRYPTION_KEY: KEY })).ok).toBe(true);
  });

  it('rejects 16 bytes', () => {
    const short = randomBytes(16).toString('base64');
    const result = parseEnv(valid({ TOKEN_ENCRYPTION_KEY: short }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problems[0]?.message).toMatch(/32 bytes/);
  });

  it('rejects 64 bytes', () => {
    expect(parseEnv(valid({ TOKEN_ENCRYPTION_KEY: randomBytes(64).toString('base64') })).ok).toBe(
      false,
    );
  });

  it('rejects text that is not 32-byte base64', () => {
    expect(parseEnv(valid({ TOKEN_ENCRYPTION_KEY: 'super-secret-key' })).ok).toBe(false);
  });
});

describe('Plaid URLs must be https', () => {
  it('accepts https', () => {
    expect(
      parseEnv(valid({ PLAID_WEBHOOK_URL: 'https://api.example.com/plaid/webhook' })).ok,
    ).toBe(true);
  });

  it('rejects http — Plaid does not deliver webhooks over http', () => {
    const result = parseEnv(valid({ PLAID_WEBHOOK_URL: 'http://localhost:3000/webhook' }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problems[0]?.message).toMatch(/https/);
  });

  it('rejects an http redirect_uri', () => {
    expect(parseEnv(valid({ PLAID_REDIRECT_URI: 'http://example.com/oauth' })).ok).toBe(false);
  });

  it('allows omitted URLs — they only block OAuth and webhooks, not startup', () => {
    const result = parseEnv(valid());
    if (!result.ok) throw new Error('expected ok');
    expect(result.env.PLAID_WEBHOOK_URL).toBeUndefined();
    expect(result.env.PLAID_REDIRECT_URI).toBeUndefined();
  });
});

describe('blank key in .env means "not configured", not invalid value', () => {
  // This is how placeholders are written in .env files, including this
  // project's own .env.example. Without this handling, the API won't start.
  it('empty strings on optional keys do not block startup', () => {
    const result = parseEnv(
      valid({
        PLAID_WEBHOOK_URL: '',
        PLAID_REDIRECT_URI: '',
        PLAID_ANDROID_PACKAGE_NAME: '',
      }),
    );
    expect(result.ok).toBe(true);
  });

  it('blank values become undefined rather than empty strings', () => {
    const result = parseEnv(valid({ PLAID_WEBHOOK_URL: '', PLAID_REDIRECT_URI: '' }));
    if (!result.ok) throw new Error('expected ok');
    expect(result.env.PLAID_WEBHOOK_URL).toBeUndefined();
    expect(result.env.PLAID_REDIRECT_URI).toBeUndefined();
  });

  it('the project .env.example, as committed in the repo, is valid', () => {
    // Guards against a concrete bug: copying .env.example to .env and having
    // the API refuse to start.
    const result = parseEnv({
      DATABASE_URL: 'postgresql://ret:ret_local_dev@localhost:5433/ret?schema=public',
      PLAID_CLIENT_ID: 'some-id',
      PLAID_SECRET: 'some-secret',
      PLAID_ENV: 'sandbox',
      PLAID_WEBHOOK_URL: '',
      PLAID_REDIRECT_URI: '',
      PLAID_ANDROID_PACKAGE_NAME: '',
      TOKEN_ENCRYPTION_KEY: KEY,
      JWT_ACCESS_SECRET: 'j'.repeat(48),
      GOOGLE_CLIENT_IDS: '',
      APP_ENV: 'sandbox',
      EXPECTED_DATABASE_HOST: '',
      PORT: '3000',
      NODE_ENV: 'development',
    });
    expect(result.ok).toBe(true);
  });

  it('invalid non-empty values are still rejected', () => {
    // Blank handling must not become an excuse to accept http.
    expect(parseEnv(valid({ PLAID_WEBHOOK_URL: 'http://x.com' })).ok).toBe(false);
  });
});

describe('PLAID_ENV', () => {
  it('accepts sandbox and production', () => {
    expect(parseEnv(valid({ PLAID_ENV: 'sandbox' })).ok).toBe(true);
    expect(parseEnv(valid({ PLAID_ENV: 'production' })).ok).toBe(true);
  });

  it('rejects "development", which Plaid retired', () => {
    expect(parseEnv(valid({ PLAID_ENV: 'development' })).ok).toBe(false);
  });
});

describe('PORT', () => {
  it('rejects out-of-range and non-numeric ports', () => {
    expect(parseEnv(valid({ PORT: '0' })).ok).toBe(false);
    expect(parseEnv(valid({ PORT: '99999' })).ok).toBe(false);
    expect(parseEnv(valid({ PORT: 'abc' })).ok).toBe(false);
    expect(parseEnv(valid({ PORT: '3000.5' })).ok).toBe(false);
  });
});

describe('loadEnv', () => {
  it('returns the config when valid', () => {
    expect(loadEnv(valid()).PLAID_ENV).toBe('sandbox');
  });

  it('throws with all problems listed in the message', () => {
    let message = '';
    try {
      loadEnv({});
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toMatch(/Invalid configuration/);
    expect(message).toMatch(/DATABASE_URL/);
    expect(message).toMatch(/PLAID_SECRET/);
  });
});

describe('authentication', () => {
  it('JWT_ACCESS_SECRET is required — without it sessions cannot be signed', () => {
    const result = parseEnv({ ...valid(), JWT_ACCESS_SECRET: undefined });
    expect(result.ok).toBe(false);
  });

  it('rejects a secret too short for HS256', () => {
    expect(parseEnv(valid({ JWT_ACCESS_SECRET: 'short' })).ok).toBe(false);
  });

  it('GOOGLE_CLIENT_IDS is optional in config, while empty rejects all sign-ins', () => {
    // The env starts without it; failing closed happens in the Google verifier,
    // which rejects every audience when the list is empty.
    const result = parseEnv(valid({ GOOGLE_CLIENT_IDS: '' }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.env.GOOGLE_CLIENT_IDS).toBeUndefined();
  });

  it('accepts multiple comma-separated client IDs', () => {
    const result = parseEnv(valid({ GOOGLE_CLIENT_IDS: 'web.apps,android.apps' }));
    expect(result.ok).toBe(true);
  });
});
