/**
 * Write plan for a `/transactions/sync` call.
 *
 * Plaid returns three lists — `added`, `modified`, `removed` — plus a new
 * cursor. Turning that into operations has two pitfalls, and both cause a
 * silent error in the one number the entire app exists to show:
 *
 *  1. When a pending transaction posts, a NEW transaction arrives in `added`
 *     with `pending_transaction_id` pointing to the old one, and the old one
 *     arrives in `removed`. If the two lists are applied in the wrong order, or
 *     if `removed` is ignored, the expense gets counted twice.
 *  2. The same `transaction_id` can appear on more than one page of the same
 *     sync. The latest version wins.
 *
 * Pure logic: takes the lists, returns the operations.
 */

import type { MappedTransaction, PlaidTransactionLike } from './transaction-mapper';
import { mapTransaction } from './transaction-mapper';

export interface SyncPage {
  readonly added: readonly PlaidTransactionLike[];
  readonly modified: readonly PlaidTransactionLike[];
  readonly removed: readonly { readonly transaction_id: string }[];
  readonly nextCursor: string;
  readonly hasMore: boolean;
}

export interface SyncPlan {
  /** Insert or update, deduplicated and in arrival order. */
  readonly upserts: readonly MappedTransaction[];
  /** Mark as removed (soft delete). */
  readonly removals: readonly string[];
  /**
   * Pending transactions superseded by a posted transaction in this same run.
   * Kept separate because soft-deleting them must happen AFTER upserting the
   * replacement — otherwise there is a moment where neither is visible and the
   * card total flickers downward.
   */
  readonly supersededPendingIds: readonly string[];
  readonly nextCursor: string;
  readonly hasMore: boolean;
}

/**
 * Builds the write plan for a single page.
 *
 * `added` and `modified` are treated identically: both become upserts keyed by
 * `transaction_id`. Plaid distinguishes them for callers that issue separate
 * insert/update statements; with upsert the distinction makes no difference,
 * and handling them together eliminates the risk of a `modified` for a
 * nonexistent row turning into an error.
 */
export function planSyncPage(page: SyncPage): SyncPlan {
  const byId = new Map<string, MappedTransaction>();

  // Order matters: later entries overwrite earlier ones, so `modified` beats
  // `added` when both carry the same id on the same page.
  for (const txn of [...page.added, ...page.modified]) {
    const mapped = mapTransaction(txn);
    byId.set(mapped.plaidTransactionId, mapped);
  }

  const upserts = [...byId.values()];

  // A pending transaction superseded in this run does not go into `removals`:
  // it is handled after upserts so its replacement is already visible.
  const superseded = new Set(
    upserts
      .map((txn) => txn.pendingTransactionId)
      .filter((id): id is string => id !== null),
  );

  const removals = page.removed
    .map((entry) => entry.transaction_id)
    .filter((id) => !superseded.has(id));

  return {
    upserts,
    removals,
    supersededPendingIds: [...superseded],
    nextCursor: page.nextCursor,
    hasMore: page.hasMore,
  };
}

/**
 * Merges the plans of multiple pages from the same sync.
 *
 * The cursor that counts is the LAST page's cursor — that is what gets stored
 * alongside the mutations, and saving an intermediate cursor would lose the
 * following pages.
 */
export function mergeSyncPlans(plans: readonly SyncPlan[]): SyncPlan {
  if (plans.length === 0) {
    return {
      upserts: [],
      removals: [],
      supersededPendingIds: [],
      nextCursor: '',
      hasMore: false,
    };
  }

  const byId = new Map<string, MappedTransaction>();
  const removals = new Set<string>();
  const superseded = new Set<string>();

  for (const plan of plans) {
    for (const txn of plan.upserts) {
      byId.set(txn.plaidTransactionId, txn);
      // An id removed on one page and returned on a later page is alive.
      removals.delete(txn.plaidTransactionId);
    }
    for (const id of plan.removals) {
      if (!byId.has(id)) removals.add(id);
    }
    for (const id of plan.supersededPendingIds) superseded.add(id);
  }

  const last = plans[plans.length - 1] as SyncPlan;

  return {
    upserts: [...byId.values()],
    removals: [...removals].filter((id) => !superseded.has(id)),
    supersededPendingIds: [...superseded],
    nextCursor: last.nextCursor,
    hasMore: last.hasMore,
  };
}

/** How many rows the plan touches. Used for logging and deciding whether to notify the app. */
export function planSize(plan: SyncPlan): number {
  return plan.upserts.length + plan.removals.length + plan.supersededPendingIds.length;
}

/** Nothing to do: Plaid notified us, but there were no changes. */
export function isEmptyPlan(plan: SyncPlan): boolean {
  return planSize(plan) === 0;
}
