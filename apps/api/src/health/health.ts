/**
 * Two-tier health check.
 *
 * The split exists for cost reasons, not architecture. Fly polls the health
 * check every 15 seconds; if that probe touched Postgres, that would be 5,760
 * queries a day and Neon would never suspend — consuming more compute by
 * itself than the entire rest of the app combined.
 *
 *  - **shallow** (`/health`): only reports that the process is responding.
 *    This is what Fly polls, and it never touches the database.
 *  - **deep** (`/health/deep`): includes the database. For diagnostics when
 *    checking whether the database connection is up.
 *
 * The trade-off: Fly won't stop routing traffic to a machine that answers HTTP
 * but cannot reach the database. In practice that rarely happens — Prisma
 * reconnects on its own — and when it does, endpoints return errors, which is
 * enough signal.
 */

export type HealthStatus = 'ok' | 'degraded';

export interface ShallowReport {
  readonly status: 'ok';
  readonly uptimeSeconds: number;
  readonly version: string;
}

export interface DeepReport {
  readonly status: HealthStatus;
  readonly database: 'up' | 'down';
  readonly uptimeSeconds: number;
  readonly version: string;
}

export interface HealthDeps {
  /** Resolves when the database responds; rejects otherwise. */
  readonly pingDatabase: () => Promise<unknown>;
  readonly uptimeSeconds: () => number;
  readonly version: string;
}

/** Without database: confirms the process is up and responding. */
export function checkShallow(deps: Pick<HealthDeps, 'uptimeSeconds' | 'version'>): ShallowReport {
  return {
    status: 'ok',
    uptimeSeconds: Math.round(deps.uptimeSeconds()),
    version: deps.version,
  };
}

/** With database. Pure so it can be tested without booting Nest or Postgres. */
export async function checkDeep(deps: HealthDeps): Promise<DeepReport> {
  let database: 'up' | 'down' = 'down';
  try {
    await deps.pingDatabase();
    database = 'up';
  } catch {
    // Error details belong in the caller's logs, not the response:
    // health check is a public endpoint and must not leak infrastructure info.
    database = 'down';
  }

  return {
    status: database === 'up' ? 'ok' : 'degraded',
    database,
    uptimeSeconds: Math.round(deps.uptimeSeconds()),
    version: deps.version,
  };
}

/** 200 when healthy, 503 when degraded — what load balancers expect. */
export function statusCodeFor(report: { readonly status: HealthStatus }): number {
  return report.status === 'ok' ? 200 : 503;
}
