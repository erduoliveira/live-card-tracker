import { QUEUES, type QueueName } from '../queue/queue';
import { actionFor, parseWebhookEnvelope } from './webhook-payload';

/**
 * The webhook outbox.
 *
 * The API only records webhooks in `plaid_webhook_events`; it never talks to
 * the queue. The API machine suspends between requests, and the queue's pool
 * came back from suspend holding sockets the database had already closed: the
 * next `boss.send` hung for ~4 minutes until ETIMEDOUT, long after Plaid gave
 * up, and the event was recorded with no job behind it. Prisma (through the
 * pooler) survived the same resume, so the row is the reliable handoff.
 *
 * Each worker cycle turns `pending` rows that point at one of our items into
 * jobs. An event that was recorded can no longer be lost — at worst it waits
 * for the next cycle.
 *
 * Pure: the worker does the reading and writing.
 */

export interface PendingEvent {
  readonly id: string;
  readonly itemId: string;
  readonly payload: unknown;
}

export interface PlannedJob {
  readonly queue: QueueName;
  readonly itemId: string;
}

export interface OutboxPlan {
  /** One job per (queue, item): a burst of webhooks is one sync. */
  readonly jobs: readonly PlannedJob[];
  /** Every event in the batch, to be marked processed once the jobs exist. */
  readonly eventIds: readonly string[];
}

export function planOutbox(
  events: readonly PendingEvent[],
  neverSyncedItemIds: readonly string[] = [],
): OutboxPlan {
  const jobs = new Map<string, PlannedJob>();
  const add = (queue: QueueName, itemId: string): void => {
    jobs.set(`${queue}:${itemId}`, { queue, itemId });
  };

  for (const event of events) {
    const envelope = parseWebhookEnvelope(event.payload);
    if (envelope === null) continue;
    const action = actionFor(envelope);
    if (action.kind === 'sync_transactions') add(QUEUES.syncTransactions, event.itemId);
    else if (action.kind === 'sync_accounts') add(QUEUES.syncAccounts, event.itemId);
    // item_status and ignore are settled by the API on arrival.
  }

  // A freshly connected item: Plaid only starts sending SYNC_UPDATES_AVAILABLE
  // after the first /transactions/sync, so that first one can't wait for a
  // webhook. Retrying every cycle until it succeeds is the point.
  for (const itemId of neverSyncedItemIds) add(QUEUES.syncTransactions, itemId);

  return { jobs: [...jobs.values()], eventIds: events.map((event) => event.id) };
}
