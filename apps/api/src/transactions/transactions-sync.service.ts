import type { Prisma, PrismaClient } from '@prisma/client';
import type { Env } from '../config/env';
import { decryptToken } from '../crypto/token-cipher';
import { PlaidCallError, itemStatusForError } from '../plaid/plaid-error';
import type { PlaidGateway } from '../plaid/plaid.client';
import { type SyncPlan, mergeSyncPlans, planSize, planSyncPage } from './sync-plan';
import type { MappedTransaction } from './transaction-mapper';

/**
 * End-to-end `/transactions/sync` for a single item.
 *
 * The invariant that governs everything here: **the new cursor and the
 * mutations it represents are written in the SAME database transaction**. If
 * the cursor advances and the write fails, those transactions disappear forever
 * — Plaid will never return them again. If the write succeeds and the cursor
 * does not advance, we reprocess (which is harmless because everything is an
 * upsert by id).
 *
 * Between the two possible failures, only one is recoverable. That is why the
 * cursor is written last, inside the transaction.
 */

/** Page cap per run so an item with years of history cannot hold the worker forever. */
const MAX_PAGES_PER_RUN = 50;

export interface SyncResult {
  readonly itemId: string;
  readonly pages: number;
  readonly upserted: number;
  readonly removed: number;
  readonly superseded: number;
  /** True when the page cap was reached and there is more to fetch. */
  readonly hasMore: boolean;
}

export class TransactionsSyncService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly plaid: PlaidGateway,
    private readonly env: Env,
  ) {}

  async syncItem(itemId: string): Promise<SyncResult> {
    const item = await this.prisma.plaidItem.findUnique({ where: { id: itemId } });
    if (item === null || item.removedAt !== null) {
      return { itemId, pages: 0, upserted: 0, removed: 0, superseded: 0, hasMore: false };
    }

    const accessToken = decryptToken(
      item.accessTokenCiphertext,
      this.env.TOKEN_ENCRYPTION_KEY,
      item.plaidItemId,
    );

    await this.prisma.plaidItem.update({
      where: { id: item.id },
      data: { lastSyncAttemptAt: new Date() },
    });

    // The cursor this run starts from. Null = initial sync, which fetches
    // all history Plaid has available.
    let cursor = item.transactionsCursor;
    const plans: SyncPlan[] = [];
    let pages = 0;

    try {
      for (;;) {
        const response = await this.plaid.call(
          '/transactions/sync',
          (sdk) =>
            sdk.transactions.sync({
              access_token: accessToken,
              ...(cursor === null ? {} : { cursor }),
              count: 500,
            } as never),
          { plaidItemId: item.plaidItemId },
        );

        plans.push(
          planSyncPage({
            added: response.added ?? [],
            modified: response.modified ?? [],
            removed: response.removed ?? [],
            nextCursor: response.next_cursor,
            hasMore: response.has_more === true,
          }),
        );

        pages += 1;
        cursor = response.next_cursor;

        if (response.has_more !== true || pages >= MAX_PAGES_PER_RUN) break;
      }
    } catch (error) {
      await this.recordItemError(item.id, error);
      throw error;
    }

    const plan = mergeSyncPlans(plans);
    await this.commit(item.id, item.userId, plan);

    return {
      itemId,
      pages,
      upserted: plan.upserts.length,
      removed: plan.removals.length,
      superseded: plan.supersededPendingIds.length,
      hasMore: plan.hasMore,
    };
  }

  /**
   * Writes everything at once: transactions, removals, and the cursor.
   *
   * The order inside the transaction is not cosmetic:
   *  1. upserts — the replacement for a pending transaction must exist first;
   *  2. superseded — only then does the old pending row disappear, so the card
   *     total never flickers downward;
   *  3. true removals;
   *  4. the cursor, last.
   */
  private async commit(itemId: string, userId: string, plan: SyncPlan): Promise<void> {
    if (planSize(plan) === 0 && plan.nextCursor === '') return;

    const accountIds = await this.accountIdsByPlaidId(itemId);

    await this.prisma.$transaction(
      async (tx) => {
        for (const txn of plan.upserts) {
          const accountId = accountIds.get(txn.plaidAccountId);
          // Transaction from an account we do not import (not a credit card, or
          // an unsupported currency). Skipping is right: storing it without an
          // account would leave an orphan row that never appears anywhere.
          if (accountId === undefined) continue;
          await tx.transaction.upsert({
            where: { plaidTransactionId: txn.plaidTransactionId },
            create: { ...this.rowFor(txn), userId, accountId },
            update: { ...this.rowFor(txn), removedAt: null },
          });
        }

        const now = new Date();

        if (plan.supersededPendingIds.length > 0) {
          await tx.transaction.updateMany({
            where: { plaidTransactionId: { in: [...plan.supersededPendingIds] } },
            data: { removedAt: now },
          });
        }

        if (plan.removals.length > 0) {
          await tx.transaction.updateMany({
            where: { plaidTransactionId: { in: [...plan.removals] } },
            data: { removedAt: now },
          });
        }

        // Last, and only if everything above succeeded.
        await tx.plaidItem.update({
          where: { id: itemId },
          data: {
            transactionsCursor: plan.nextCursor,
            lastSuccessfulSyncAt: now,
            status: 'active',
            errorCode: null,
            errorType: null,
            errorMessage: null,
          },
        });
      },
      // Initial sync of a card with years of history exceeds Prisma's default
      // 5-second timeout.
      { timeout: 120_000, maxWait: 10_000 },
    );
  }

  /** No explicit return type: pure scalars, so it works for both create and update. */
  private rowFor(txn: MappedTransaction) {
    return {
      plaidTransactionId: txn.plaidTransactionId,
      pendingTransactionId: txn.pendingTransactionId,
      pending: txn.pending,
      amountCents: BigInt(txn.amountCents),
      isoCurrencyCode: txn.isoCurrencyCode,
      date: txn.date,
      authorizedDate: txn.authorizedDate,
      datetime: txn.datetime,
      authorizedDatetime: txn.authorizedDatetime,
      name: txn.name,
      merchantName: txn.merchantName,
      merchantEntityId: txn.merchantEntityId,
      logoUrl: txn.logoUrl,
      website: txn.website,
      personalFinanceCategory: (txn.personalFinanceCategory ?? null) as Prisma.InputJsonValue,
      paymentChannel: txn.paymentChannel,
    };
  }

  private async accountIdsByPlaidId(itemId: string): Promise<Map<string, string>> {
    const accounts = await this.prisma.account.findMany({
      where: { itemId },
      select: { id: true, plaidAccountId: true },
    });
    return new Map(accounts.map((a) => [a.plaidAccountId, a.id]));
  }

  /**
   * Records the error on the item when it indicates an item-level problem.
   *
   * Transient errors do not touch the status: setting `login_required` on an
   * `INSTITUTION_DOWN` would ask the user to reconnect for a problem that
   * resolves on its own.
   */
  private async recordItemError(itemId: string, error: unknown): Promise<void> {
    const info = error instanceof PlaidCallError ? error.info : null;
    const status = itemStatusForError(info?.errorCode ?? null);
    if (status === null) return;

    await this.prisma.plaidItem.update({
      where: { id: itemId },
      data: {
        status,
        errorCode: info?.errorCode ?? null,
        errorType: info?.errorType ?? null,
        errorMessage: info?.errorMessage ?? null,
      },
    });
  }
}
