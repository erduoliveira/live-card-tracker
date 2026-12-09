import { PgBoss } from 'pg-boss';

/**
 * Job queue backed directly by Postgres.
 *
 * No Redis: a single database for everything. pg-boss creates the `pgboss`
 * schema and handles retries with backoff, scheduling, and dead-letter queues.
 *
 * CONNECTION WARNING: pg-boss uses the DIRECT connection, never the pooler. It
 * relies on LISTEN/NOTIFY and stable sessions, and PgBouncer in transaction
 * mode breaks both — the symptom is jobs silently vanishing without error,
 * which is the worst kind of queue failure.
 */

export const QUEUES = {
  /** A webhook arrived and was verified: process it. */
  webhook: 'plaid-webhook',
  /** Run /transactions/sync for an item until all pages are drained. */
  syncTransactions: 'plaid-sync-transactions',
  /** Re-fetch /accounts/get for an item. */
  syncAccounts: 'plaid-sync-accounts',
  /** Safety net: periodically sweep all items. */
  reconcile: 'plaid-reconcile',
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

export interface WebhookJob {
  readonly eventId: string;
}

export interface ItemJob {
  readonly itemId: string;
}

/**
 * Retry policy.
 *
 * Exponential backoff to avoid hammering an institution that is already
 * struggling. Six attempts span roughly an hour, long enough for most bank
 * outages to clear; anything still failing goes to dead-letter and periodic
 * reconciliation picks it up later.
 */
const RETRY = {
  retryLimit: 6,
  retryDelay: 30,
  retryBackoff: true,
  /**
   * How long finished jobs remain in the table. Seven days is plenty of time
   * to investigate weekend failures while keeping the table small. In v12,
   * retention is a per-queue option rather than a constructor option.
   */
  retentionSeconds: 60 * 60 * 24 * 7,
} as const;

export function createQueue(connectionString: string): PgBoss {
  return new PgBoss({
    connectionString,
    // Dedicated schema name so queue tables don't mix with domain tables when
    // inspecting the database manually.
    schema: 'pgboss',
  });
}

/** Creates the queues. Idempotent: runs on every worker cycle. */
export async function ensureQueues(boss: PgBoss): Promise<void> {
  for (const name of Object.values(QUEUES)) {
    await boss.createQueue(name, {
      ...RETRY,
      // One job per item at a time. Two concurrent syncs for the same item
      // would overwrite each other's cursor and drop transactions.
      policy: 'singleton',
    });
  }
}

export const JOB_OPTIONS = {
  /**
   * Per-item singleton key: while a sync for an item is queued or running,
   * another request for the same item will not enqueue a duplicate job. This
   * stops a burst of webhooks from turning into a burst of concurrent syncs.
   */
  perItem: (itemId: string) => ({ singletonKey: itemId }),
} as const;

export { PgBoss };
