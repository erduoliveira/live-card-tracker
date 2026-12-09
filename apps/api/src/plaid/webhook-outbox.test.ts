import { describe, expect, it } from 'vitest';
import { QUEUES } from '../queue/queue';
import { planOutbox } from './webhook-outbox';

const webhook = (id: string, itemId: string, type: string, code: string) => ({
  id,
  itemId,
  payload: { webhook_type: type, webhook_code: code, item_id: `plaid-${itemId}` },
});

describe('planOutbox', () => {
  it('collapses a burst of transaction webhooks into one sync per item', () => {
    const plan = planOutbox([
      webhook('e1', 'a', 'TRANSACTIONS', 'DEFAULT_UPDATE'),
      webhook('e2', 'a', 'TRANSACTIONS', 'SYNC_UPDATES_AVAILABLE'),
      webhook('e3', 'b', 'TRANSACTIONS', 'TRANSACTIONS_REMOVED'),
    ]);

    expect(plan.jobs).toEqual([
      { queue: QUEUES.syncTransactions, itemId: 'a' },
      { queue: QUEUES.syncTransactions, itemId: 'b' },
    ]);
    expect(plan.eventIds).toEqual(['e1', 'e2', 'e3']);
  });

  it('routes account webhooks to the accounts queue', () => {
    const plan = planOutbox([webhook('e1', 'a', 'ITEM', 'NEW_ACCOUNTS_AVAILABLE')]);
    expect(plan.jobs).toEqual([{ queue: QUEUES.syncAccounts, itemId: 'a' }]);
  });

  it('marks unreadable or no-op events processed without creating jobs', () => {
    const plan = planOutbox([
      { id: 'e1', itemId: 'a', payload: {} },
      webhook('e2', 'a', 'AUTH', 'AUTOMATICALLY_VERIFIED'),
    ]);
    expect(plan.jobs).toEqual([]);
    expect(plan.eventIds).toEqual(['e1', 'e2']);
  });

  it('syncs items that never synced, merged with webhook jobs for the same item', () => {
    const plan = planOutbox([webhook('e1', 'a', 'TRANSACTIONS', 'INITIAL_UPDATE')], ['a', 'c']);
    expect(plan.jobs).toEqual([
      { queue: QUEUES.syncTransactions, itemId: 'a' },
      { queue: QUEUES.syncTransactions, itemId: 'c' },
    ]);
  });
});
