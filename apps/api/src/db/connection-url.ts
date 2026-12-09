/**
 * Runtime connection URL normalization.
 *
 * Prisma requires `pgbouncer=true` when connecting through PgBouncer in
 * transaction mode, which is how Neon's pooler works: without it, Prisma uses
 * prepared statements, PgBouncer does not guarantee the prepared statement
 * lands on the same backend session, and intermittent "prepared statement does
 * not exist" errors appear — the worst kind of failure, since it passes tests
 * and breaks under load.
 *
 * The string comes from `.env` written by hand, so instead of expecting it to
 * already include the right query params, we normalize it here. Pure function.
 */

/** Pooler hostnames that require PgBouncer mode. */
const POOLER_HOST = /-pooler\./;

export interface NormalizedUrl {
  readonly url: string;
  /** Parameters that were added, so startup logs can report what changed. */
  readonly added: readonly string[];
}

/**
 * Adds missing parameters while preserving anything already set.
 *
 * Only modifies pooler URLs: on a direct connection, `pgbouncer=true` would
 * disable prepared statements needlessly and hurt performance.
 */
export function normalizeRuntimeUrl(raw: string): NormalizedUrl {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    // It is not our job to declare the URL invalid — Prisma produces a better
    // error than anything we could invent here.
    return { url: raw, added: [] };
  }

  if (!POOLER_HOST.test(parsed.hostname)) {
    return { url: raw, added: [] };
  }

  const added: string[] = [];

  if (!parsed.searchParams.has('pgbouncer')) {
    parsed.searchParams.set('pgbouncer', 'true');
    added.push('pgbouncer=true');
  }

  // Without an explicit limit Prisma defaults to (cores × 2 + 1) per instance,
  // which exhausts Neon's connection cap across multiple Fly machines.
  if (!parsed.searchParams.has('connection_limit')) {
    parsed.searchParams.set('connection_limit', '10');
    added.push('connection_limit=10');
  }

  return { url: parsed.toString(), added };
}

/** Host and database name, without username or password — safe for logs. */
export function describeUrl(raw: string): string {
  try {
    const parsed = new URL(raw);
    return `${parsed.hostname}${parsed.pathname}`;
  } catch {
    return '(unparseable URL)';
  }
}
