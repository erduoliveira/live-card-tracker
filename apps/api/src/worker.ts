import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import type { Job, PgBoss } from 'pg-boss';
import { loadEnv } from './config/env';
import { assertEnvironment, hostOf } from './config/environment-guard';
import { prisma } from './db/prisma';
import { PrismaPlaidCallRecorder } from './plaid/plaid-call.recorder';
import { PlaidGateway } from './plaid/plaid.client';
import { PlaidItemsService } from './plaid/plaid-items.service';
import { type ItemJob, JOB_OPTIONS, QUEUES, createQueue, ensureQueues } from './queue/queue';
import { planOutbox } from './plaid/webhook-outbox';
import { TransactionsSyncService } from './transactions/transactions-sync.service';

/**
 * The worker, running in drain cycles.
 *
 * Instead of a permanent poller, it **connects, drains the queue, disconnects,
 * and sleeps**. The reason is Neon: the free tier gives 100 CU-hours per month
 * and the database only suspends after 5 minutes with no connections. A worker
 * polling the queue nonstop keeps the database awake 24/7 — about 180 CU-hours,
 * cutting off compute halfway through the month.
 *
 * The Fly machine stays up (it costs the same idle or active); what saves
 * compute is not talking to Postgres between cycles.
 *
 * The trade-off is latency: a new transaction shows up within one interval. For
 * a credit card balance app, which changes on a scale of hours, that is
 * imperceptible — and webhooks are still RECORDED immediately by the API, which
 * wakes up in under a second. Only processing waits.
 *
 * It remains a separate process from the API: an initial sync of a card with
 * years of history holds the event loop for several seconds, and in the API
 * that would delay even the health check, killing the machine mid-work.
 */

/** How many jobs to fetch at a time. */
const BATCH = 10;

/** Cap on rounds per cycle so a backlog cannot turn into an infinite loop. */
const MAX_ROUNDS = 20;

export interface DrainHandlers {
  readonly syncTransactions: (itemId: string) => Promise<void>;
  readonly syncAccounts: (itemId: string) => Promise<void>;
  readonly reconcile: () => Promise<void>;
}

export interface DrainLogger {
  log(message: string): void;
  error(message: string): void;
}

/**
 * Drains all queues and returns how many jobs ran.
 *
 * A failing job is marked failed and does NOT abort the drain: pg-boss
 * reschedules it with backoff, and letting one problematic item stall the
 * others would turn a single failure into many.
 */
export async function drain(
  boss: Pick<PgBoss, 'fetch' | 'complete' | 'fail'>,
  handlers: DrainHandlers,
  logger: DrainLogger,
): Promise<number> {
  let done = 0;

  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    let foundThisRound = 0;

    for (const queue of [QUEUES.syncTransactions, QUEUES.syncAccounts, QUEUES.reconcile]) {
      const jobs = (await boss.fetch(queue, { batchSize: BATCH })) as Job<ItemJob>[];
      if (jobs.length === 0) continue;
      foundThisRound += jobs.length;

      for (const job of jobs) {
        try {
          if (queue === QUEUES.syncTransactions) {
            await handlers.syncTransactions(job.data.itemId);
          } else if (queue === QUEUES.syncAccounts) {
            await handlers.syncAccounts(job.data.itemId);
          } else {
            await handlers.reconcile();
          }
          await boss.complete(queue, job.id);
          done += 1;
        } catch (error) {
          await boss.fail(queue, job.id, { message: String(error).slice(0, 500) });
          logger.error(`${queue} ${job.id} failed: ${String(error).slice(0, 300)}`);
        }
      }
    }

    if (foundThisRound === 0) break;
  }

  return done;
}

async function main(): Promise<void> {
  const logger = new Logger('worker');
  const env = loadEnv();

  // Before touching the database or Plaid: the environment must be coherent.
  assertEnvironment({
    appEnv: env.APP_ENV,
    plaidEnv: env.PLAID_ENV,
    databaseHost: hostOf(env.DATABASE_URL_POOLED ?? env.DATABASE_URL),
    expectedDatabaseHost: env.EXPECTED_DATABASE_HOST,
  });

  const plaid = new PlaidGateway(env, new PrismaPlaidCallRecorder(prisma));
  const transactions = new TransactionsSyncService(prisma, plaid, env);
  const items = new PlaidItemsService(prisma, plaid, env);

  let stopping = false;
  let lastReconcileAt = 0;
  let pendingRequeue: string[] = [];

  const handlers: DrainHandlers = {
    syncTransactions: async (itemId) => {
      const result = await transactions.syncItem(itemId);
      logger.log(
        `sync ${result.itemId}: ${result.pages}p, +${result.upserted} ~${result.superseded} -${result.removed}`,
      );
      // Page cap reached. Enqueuing here would require another connection, and
      // connections are exactly what we are saving — so we record it and the
      // cycle re-enqueues before disconnecting. The cursor already advanced, so
      // the continuation does not repeat anything.
      if (result.hasMore) pendingRequeue.push(itemId);

      // Balances are what the usage bar is computed from, and
      // /transactions/sync never updates them: its `accounts` field only
      // lists accounts that had transactions in that delta, so a card with no
      // new activity would keep the balance from the day it was connected.
      // /accounts/get is free and returns the balances Plaid cached on its
      // last pull — the same pull that fires the sync webhook. Runs after the
      // transactions so the pending sum and the balance come from the same
      // moment. `pages === 0` means the item is gone; nothing to refresh.
      if (result.pages > 0) await handlers.syncAccounts(itemId);
    },

    syncAccounts: async (itemId) => {
      const item = await prisma.plaidItem.findUnique({
        where: { id: itemId },
        select: { userId: true, removedAt: true },
      });
      // A card removed from the app takes its item with it; a webhook queued
      // before that has nothing left to read.
      if (item === null || item.removedAt !== null) return;
      const result = await items.syncAccounts(item.userId, itemId);
      logger.log(
        `accounts ${result.itemId}: ${result.cards.length} cards, ` +
          `${result.needingBankLimit.length} without reported limit`,
      );
    },

    /**
     * Safety net: webhooks get lost — networks drop, deploys happen mid-flight,
     * Plaid has incidents. Silence cannot mean stale data.
     */
    reconcile: async () => {
      const activeItems = await prisma.plaidItem.findMany({
        where: { status: 'active', removedAt: null },
        select: { id: true },
      });
      for (const item of activeItems) {
        await handlers.syncTransactions(item.id);
      }
      logger.log(`reconcile: ${activeItems.length} items`);
    },
  };

  /**
   * Turns pending webhook rows (and items that never synced) into jobs, then
   * marks the rows processed. Jobs first: a crash in between only repeats a
   * sync, which is harmless; the other order could drop one.
   */
  async function releaseOutbox(boss: PgBoss): Promise<number> {
    const events = await prisma.plaidWebhookEvent.findMany({
      where: { status: 'pending', itemId: { not: null } },
      select: { id: true, itemId: true, payload: true },
      orderBy: { receivedAt: 'asc' },
      take: 500,
    });
    const neverSynced = await prisma.plaidItem.findMany({
      where: { status: 'active', removedAt: null, lastSuccessfulSyncAt: null },
      select: { id: true },
    });

    const plan = planOutbox(
      events.map((event) => ({ id: event.id, itemId: event.itemId as string, payload: event.payload })),
      neverSynced.map((item) => item.id),
    );

    for (const job of plan.jobs) {
      await boss.send(job.queue, { itemId: job.itemId }, JOB_OPTIONS.perItem(job.itemId));
    }
    if (plan.eventIds.length > 0) {
      await prisma.plaidWebhookEvent.updateMany({
        where: { id: { in: [...plan.eventIds] } },
        data: { status: 'processed', processedAt: new Date() },
      });
    }
    return plan.jobs.length;
  }

  /**
   * One cycle: connect, drain, disconnect.
   *
   * Disconnecting is the whole point — it is what lets Neon suspend. That is
   * why `finally` closes everything even when something throws mid-cycle.
   */
  async function cycle(): Promise<void> {
    let boss: PgBoss | null = null;
    pendingRequeue = [];

    try {
      boss = createQueue(env.DATABASE_URL);
      boss.on('error', (error: unknown) => logger.error(`pg-boss: ${String(error)}`));
      await boss.start();
      await ensureQueues(boss);

      // Webhooks the API recorded since the last cycle become jobs here.
      const released = await releaseOutbox(boss);
      if (released > 0) logger.log(`outbox: ${released} job(s)`);

      // Reconciliation has no external scheduler: the cycle itself decides
      // when it is due.
      const now = Date.now();
      if (now - lastReconcileAt >= env.RECONCILE_INTERVAL_SECONDS * 1000) {
        lastReconcileAt = now;
        await boss.send(QUEUES.reconcile, {});
      }

      const done = await drain(boss, handlers, logger);

      for (const itemId of pendingRequeue) {
        await boss.send(QUEUES.syncTransactions, { itemId });
      }

      if (done > 0) logger.log(`cycle: ${done} job(s)`);
    } catch (error) {
      logger.error(`cycle failed: ${String(error).slice(0, 300)}`);
    } finally {
      if (boss !== null) {
        await boss.stop({ graceful: true, timeout: 20_000 }).catch(() => undefined);
      }
      // Prisma also holds a connection, and to Neon it counts just the same.
      await prisma.$disconnect().catch(() => undefined);
    }
  }

  logger.log(
    `worker up · Plaid ${env.PLAID_ENV} · cycle every ${env.WORKER_INTERVAL_SECONDS}s`,
  );

  const stop = (signal: string): void => {
    logger.log(`${signal}: stopping at the end of the cycle`);
    stopping = true;
  };
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));

  while (!stopping) {
    await cycle();
    if (stopping) break;
    await new Promise((resolve) => setTimeout(resolve, env.WORKER_INTERVAL_SECONDS * 1000));
  }

  await prisma.$disconnect().catch(() => undefined);
  process.exit(0);
}

void main().catch((error: unknown) => {
  // eslint-disable-next-line no-console
  console.error('worker failed to start:', error);
  process.exit(1);
});
