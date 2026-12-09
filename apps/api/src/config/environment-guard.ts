/**
 * Environment guard.
 *
 * Exists because of a real incident: the sandbox app ended up pointing at the
 * wrong database branch, and nothing complained — the only way we noticed was
 * seeing a write fail to appear on the other side. Mismatched configuration
 * cannot be silent when one side holds real banking data.
 *
 * The rule: each environment declares what it is (`APP_ENV`), and everything
 * must agree. If anything diverges, the process refuses to start.
 */

export type AppEnv = 'sandbox' | 'production';

export interface EnvironmentFacts {
  /** What this deployment claims to be. */
  readonly appEnv: AppEnv;
  /** Configured Plaid environment. */
  readonly plaidEnv: 'sandbox' | 'production';
  /** Database host, without credentials. */
  readonly databaseHost: string;
  /**
   * Substring the database host MUST contain. This pins the deployment to the
   * right Neon branch — Neon's endpoint is unique per branch.
   */
  readonly expectedDatabaseHost: string | undefined;
}

export type GuardProblem =
  | { readonly kind: 'plaid_mismatch'; readonly message: string }
  | { readonly kind: 'database_mismatch'; readonly message: string };

/**
 * Checks facts and returns all problems. Pure so it is easy to test.
 *
 * Two checks, each catching a different failure mode:
 *
 *  - **Plaid vs app**: pointing production Plaid at a sandbox deployment would
 *    connect real cards while thinking it's a test.
 *  - **database vs app**: the bug that actually happened. Neon's host is
 *    unique per branch, so requiring a substring is enough to pin it.
 */
export function checkEnvironment(facts: EnvironmentFacts): readonly GuardProblem[] {
  const problems: GuardProblem[] = [];

  if (facts.plaidEnv !== facts.appEnv) {
    problems.push({
      kind: 'plaid_mismatch',
      message:
        `APP_ENV=${facts.appEnv} but PLAID_ENV=${facts.plaidEnv}. ` +
        (facts.appEnv === 'sandbox'
          ? 'A sandbox deployment with production Plaid would connect real cards thinking it is a test.'
          : 'A production deployment with sandbox Plaid would show fake data to users.'),
    });
  }

  const expected = facts.expectedDatabaseHost;
  if (expected !== undefined && expected !== '' && !facts.databaseHost.includes(expected)) {
    problems.push({
      kind: 'database_mismatch',
      message:
        `APP_ENV=${facts.appEnv} expects a database host containing "${expected}", ` +
        `but is connected to "${facts.databaseHost}". ` +
        'Mixing databases between environments is how test data leaks into production.',
    });
  }

  return problems;
}

/** Database host, without username or password. Safe for logs and error messages. */
export function hostOf(connectionString: string): string {
  try {
    const url = new URL(connectionString);
    return url.hostname;
  } catch {
    return '(unparseable URL)';
  }
}

/** Checks and throws with all problems listed at once. */
export function assertEnvironment(facts: EnvironmentFacts): void {
  const problems = checkEnvironment(facts);
  if (problems.length === 0) return;
  const lines = problems.map((p) => `  - ${p.message}`).join('\n');
  throw new Error(`Inconsistent environment, refusing to start:\n${lines}`);
}
