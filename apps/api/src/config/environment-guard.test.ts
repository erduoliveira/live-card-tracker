import { describe, expect, it } from 'vitest';
import {
  type EnvironmentFacts,
  assertEnvironment,
  checkEnvironment,
  hostOf,
} from './environment-guard';

function facts(over: Partial<EnvironmentFacts> = {}): EnvironmentFacts {
  return {
    appEnv: 'sandbox',
    plaidEnv: 'sandbox',
    databaseHost: 'ep-sandbox-db-abc-pooler.c-16.us-east-1.aws.neon.tech',
    expectedDatabaseHost: 'sandbox-db',
    ...over,
  };
}

describe('all consistent', () => {
  it('consistent sandbox has no problems', () => {
    expect(checkEnvironment(facts())).toEqual([]);
  });

  it('consistent production has no problems', () => {
    expect(
      checkEnvironment(
        facts({
          appEnv: 'production',
          plaidEnv: 'production',
          databaseHost: 'ep-prod-db-xyz-pooler.c-16.us-east-1.aws.neon.tech',
          expectedDatabaseHost: 'prod-db',
        }),
      ),
    ).toEqual([]);
  });
});

describe('Plaid in the wrong environment', () => {
  it('rejects sandbox with production Plaid', () => {
    // Worst case: would connect real cards thinking it is a test.
    const problems = checkEnvironment(facts({ plaidEnv: 'production' }));
    expect(problems).toHaveLength(1);
    expect(problems[0]?.kind).toBe('plaid_mismatch');
    expect(problems[0]?.message).toMatch(/real cards/);
  });

  it('rejects production with sandbox Plaid', () => {
    const problems = checkEnvironment(
      facts({ appEnv: 'production', plaidEnv: 'sandbox', expectedDatabaseHost: undefined }),
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]?.message).toMatch(/fake data/);
  });
});

describe('database from the wrong environment — the bug that actually happened', () => {
  it('rejects sandbox pointing at the production database', () => {
    const problems = checkEnvironment(
      facts({ databaseHost: 'ep-prod-db-xyz-pooler.c-16.us-east-1.aws.neon.tech' }),
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]?.kind).toBe('database_mismatch');
  });

  it('names both sides in the message so the fix is obvious', () => {
    const problems = checkEnvironment(facts({ databaseHost: 'ep-prod-db-xyz.neon.tech' }));
    expect(problems[0]?.message).toContain('sandbox-db');
    expect(problems[0]?.message).toContain('prod-db');
  });

  it('matches a substring — the host differs between pooled and direct URLs', () => {
    expect(
      checkEnvironment(facts({ databaseHost: 'ep-sandbox-db-abc.c-16.us-east-1.aws.neon.tech' })),
    ).toEqual([]);
  });

  it('skips the database check when no expectation is set', () => {
    // Local dev points at Docker Postgres, so requiring a host there would
    // only get in the way.
    expect(
      checkEnvironment(facts({ expectedDatabaseHost: undefined, databaseHost: 'localhost' })),
    ).toEqual([]);
    expect(
      checkEnvironment(facts({ expectedDatabaseHost: '', databaseHost: 'localhost' })),
    ).toEqual([]);
  });
});

describe('both problems at once', () => {
  it('reports both so we do not fix one only to discover the other on the next deploy', () => {
    const problems = checkEnvironment(
      facts({ plaidEnv: 'production', databaseHost: 'ep-prod-db.neon.tech' }),
    );
    expect(problems).toHaveLength(2);
    expect(problems.map((p) => p.kind).sort()).toEqual(['database_mismatch', 'plaid_mismatch']);
  });
});

describe('assertEnvironment', () => {
  it('passes when consistent', () => {
    expect(() => assertEnvironment(facts())).not.toThrow();
  });

  it('throws with all problems listed in the message', () => {
    let message = '';
    try {
      assertEnvironment(facts({ plaidEnv: 'production', databaseHost: 'ep-prod-db.neon.tech' }));
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toMatch(/refusing to start/);
    expect(message).toMatch(/PLAID_ENV/);
    expect(message).toMatch(/prod-db/);
  });
});

describe('hostOf', () => {
  it('returns only the host', () => {
    expect(hostOf('postgresql://u:p@ep-abc-pooler.neon.tech/neondb?sslmode=require')).toBe(
      'ep-abc-pooler.neon.tech',
    );
  });

  it('NEVER leaks username or password', () => {
    const host = hostOf('postgresql://neondb_owner:npg_secret@ep-abc.neon.tech/neondb');
    expect(host).not.toContain('npg_secret');
    expect(host).not.toContain('neondb_owner');
    expect(host).not.toContain('@');
  });

  it('does not throw on an unparseable URL', () => {
    expect(hostOf('not-a-url')).toBe('(unparseable URL)');
  });
});
