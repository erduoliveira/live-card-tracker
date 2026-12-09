import { describe, expect, it } from 'vitest';
import type { PlaidTransactionLike } from './transaction-mapper';
import { type SyncPage, isEmptyPlan, mergeSyncPlans, planSize, planSyncPage } from './sync-plan';

function txn(over: Partial<PlaidTransactionLike> = {}): PlaidTransactionLike {
  return {
    transaction_id: 'txn_1',
    account_id: 'acc_1',
    pending: false,
    amount: 84.37,
    iso_currency_code: 'USD',
    date: '2026-11-13',
    name: 'PUBLIX #1234',
    merchant_name: 'Publix',
    ...over,
  };
}

function page(over: Partial<SyncPage> = {}): SyncPage {
  return {
    added: [],
    modified: [],
    removed: [],
    nextCursor: 'cursor_1',
    hasMore: false,
    ...over,
  };
}

describe('planSyncPage — basics', () => {
  it('turns added into an upsert', () => {
    const plan = planSyncPage(page({ added: [txn()] }));
    expect(plan.upserts).toHaveLength(1);
    expect(plan.upserts[0]?.plaidTransactionId).toBe('txn_1');
  });

  it('also turns modified into an upsert — with upsert the distinction makes no difference', () => {
    const plan = planSyncPage(page({ modified: [txn()] }));
    expect(plan.upserts).toHaveLength(1);
  });

  it('turns removed into a removal', () => {
    const plan = planSyncPage(page({ removed: [{ transaction_id: 'txn_old' }] }));
    expect(plan.removals).toEqual(['txn_old']);
  });

  it('carries nextCursor and hasMore forward', () => {
    const plan = planSyncPage(page({ nextCursor: 'abc', hasMore: true }));
    expect(plan.nextCursor).toBe('abc');
    expect(plan.hasMore).toBe(true);
  });

  it('produces an empty plan for an empty page', () => {
    const plan = planSyncPage(page());
    expect(isEmptyPlan(plan)).toBe(true);
    expect(planSize(plan)).toBe(0);
  });
});

describe('planSyncPage — pending becoming posted', () => {
  // The core case: the $84.37 Publix charge was pending and is now posted.
  const oldPending = 'txn_pending';
  const plan = planSyncPage(
    page({
      added: [txn({ transaction_id: 'txn_posted', pending_transaction_id: oldPending })],
      removed: [{ transaction_id: oldPending }],
    }),
  );

  it('includes the posted transaction', () => {
    expect(plan.upserts.map((t) => t.plaidTransactionId)).toEqual(['txn_posted']);
  });

  it('does NOT put the pending id in removals — puts it in supersededPendingIds', () => {
    // The difference matters because soft-deleting the pending row must happen
    // after upserting the replacement; otherwise there is a moment where neither
    // is visible and the card total flickers downward.
    expect(plan.removals).toEqual([]);
    expect(plan.supersededPendingIds).toEqual([oldPending]);
  });

  it('does not count the expense twice', () => {
    const live = plan.upserts.filter(
      (t) => !plan.supersededPendingIds.includes(t.plaidTransactionId),
    );
    expect(live).toHaveLength(1);
  });

  it('still marks the old pending id even without a matching removed entry', () => {
    // Plaid sometimes sends the posted transaction on one page and the removed entry on the next.
    const addedOnly = planSyncPage(
      page({ added: [txn({ transaction_id: 'new', pending_transaction_id: 'old' })] }),
    );
    expect(addedOnly.supersededPendingIds).toEqual(['old']);
  });
});

describe('planSyncPage — duplicate within the same page', () => {
  it('collapses the same id in added and modified into a single upsert', () => {
    const plan = planSyncPage(
      page({
        added: [txn({ transaction_id: 'txn_1', amount: 84.37 })],
        modified: [txn({ transaction_id: 'txn_1', amount: 90 })],
      }),
    );
    expect(plan.upserts).toHaveLength(1);
  });

  it('lets modified beat added — it is the newer version', () => {
    const plan = planSyncPage(
      page({
        added: [txn({ transaction_id: 'txn_1', amount: 84.37, pending: true })],
        modified: [txn({ transaction_id: 'txn_1', amount: 90, pending: false })],
      }),
    );
    expect(plan.upserts[0]?.amountCents).toBe(9000);
    expect(plan.upserts[0]?.pending).toBe(false);
  });
});

describe('mergeSyncPlans — multiple pages from the same sync', () => {
  it('merges upserts', () => {
    const merged = mergeSyncPlans([
      planSyncPage(page({ added: [txn({ transaction_id: 'a' })], nextCursor: 'c1', hasMore: true })),
      planSyncPage(page({ added: [txn({ transaction_id: 'b' })], nextCursor: 'c2' })),
    ]);
    expect(merged.upserts.map((t) => t.plaidTransactionId).sort()).toEqual(['a', 'b']);
  });

  it('uses the cursor from the LAST page', () => {
    // Saving an intermediate cursor would lose subsequent pages forever.
    const merged = mergeSyncPlans([
      planSyncPage(page({ nextCursor: 'c1', hasMore: true })),
      planSyncPage(page({ nextCursor: 'c2', hasMore: true })),
      planSyncPage(page({ nextCursor: 'c3', hasMore: false })),
    ]);
    expect(merged.nextCursor).toBe('c3');
    expect(merged.hasMore).toBe(false);
  });

  it('lets the newer version of an id win across pages', () => {
    const merged = mergeSyncPlans([
      planSyncPage(page({ added: [txn({ transaction_id: 'x', amount: 10 })] })),
      planSyncPage(page({ modified: [txn({ transaction_id: 'x', amount: 20 })] })),
    ]);
    expect(merged.upserts).toHaveLength(1);
    expect(merged.upserts[0]?.amountCents).toBe(2000);
  });

  it('keeps an id alive if removed on one page and revived on the next', () => {
    const merged = mergeSyncPlans([
      planSyncPage(page({ removed: [{ transaction_id: 'x' }] })),
      planSyncPage(page({ added: [txn({ transaction_id: 'x' })] })),
    ]);
    expect(merged.removals).toEqual([]);
    expect(merged.upserts.map((t) => t.plaidTransactionId)).toEqual(['x']);
  });

  it('handles an id added on one page and removed on a later page', () => {
    const merged = mergeSyncPlans([
      planSyncPage(page({ added: [txn({ transaction_id: 'x' })] })),
      planSyncPage(page({ removed: [{ transaction_id: 'x' }] })),
    ]);
    // The upsert remains (the row exists), and the removal is skipped because it is in byId.
    expect(merged.upserts.map((t) => t.plaidTransactionId)).toEqual(['x']);
    expect(merged.removals).toEqual([]);
  });

  it('does not include a superseded id from one page in removals from another', () => {
    const merged = mergeSyncPlans([
      planSyncPage(page({ added: [txn({ transaction_id: 'new', pending_transaction_id: 'old' })] })),
      planSyncPage(page({ removed: [{ transaction_id: 'old' }] })),
    ]);
    expect(merged.removals).toEqual([]);
    expect(merged.supersededPendingIds).toEqual(['old']);
  });

  it('returns an empty plan for an empty list without throwing', () => {
    const merged = mergeSyncPlans([]);
    expect(isEmptyPlan(merged)).toBe(true);
    expect(merged.nextCursor).toBe('');
  });

  it('handles a multi-page initial sync as one combined list', () => {
    const pages = Array.from({ length: 5 }, (_, i) =>
      planSyncPage(
        page({
          added: Array.from({ length: 100 }, (_, j) =>
            txn({ transaction_id: `p${i}_t${j}` }),
          ),
          nextCursor: `c${i}`,
          hasMore: i < 4,
        }),
      ),
    );
    const merged = mergeSyncPlans(pages);
    expect(merged.upserts).toHaveLength(500);
    expect(merged.nextCursor).toBe('c4');
    expect(merged.hasMore).toBe(false);
  });
});

describe('planSize and isEmptyPlan', () => {
  it('count all three lists', () => {
    const plan = mergeSyncPlans([
      planSyncPage(
        page({
          added: [txn({ transaction_id: 'a', pending_transaction_id: 'old' })],
          removed: [{ transaction_id: 'other' }],
        }),
      ),
    ]);
    expect(planSize(plan)).toBe(3); // 1 upsert + 1 removal + 1 superseded
    expect(isEmptyPlan(plan)).toBe(false);
  });

  it('treats a Plaid notification with no changes as an empty plan', () => {
    expect(isEmptyPlan(planSyncPage(page()))).toBe(true);
  });
});
