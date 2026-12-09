import { describe, expect, it } from 'vitest';
import { QUEUES } from './queue/queue';
import { type DrainHandlers, type DrainLogger, drain } from './worker';

/** Fake queue: delivers scheduled jobs and records what completed. */
function fakeBoss(queued: Record<string, { id: string; data: unknown }[]>) {
  const remaining: Record<string, { id: string; data: unknown }[]> = {};
  for (const [name, jobs] of Object.entries(queued)) remaining[name] = [...jobs];

  const completed: string[] = [];
  const failed: { id: string; reason: unknown }[] = [];

  return {
    completed,
    failed,
    fetch: async (name: string) => {
      const pool = remaining[name] ?? [];
      return pool.splice(0, 10);
    },
    complete: async (_name: string, id: string | string[]) => {
      completed.push(...(Array.isArray(id) ? id : [id]));
      return {} as never;
    },
    fail: async (_name: string, id: string | string[], reason?: unknown) => {
      failed.push({ id: Array.isArray(id) ? (id[0] as string) : id, reason });
      return {} as never;
    },
  };
}

function spyHandlers(over: Partial<DrainHandlers> = {}) {
  const seen = { sync: [] as string[], accounts: [] as string[], reconcile: 0 };
  const handlers: DrainHandlers = {
    syncTransactions: async (itemId) => void seen.sync.push(itemId),
    syncAccounts: async (itemId) => void seen.accounts.push(itemId),
    reconcile: async () => void (seen.reconcile += 1),
    ...over,
  };
  return { seen, handlers };
}

const quiet: DrainLogger = { log: () => undefined, error: () => undefined };

describe('drain — normal path', () => {
  it('does nothing on an empty queue', async () => {
    const boss = fakeBoss({});
    const { seen } = spyHandlers();
    expect(await drain(boss as never, spyHandlers().handlers, quiet)).toBe(0);
    expect(seen.sync).toEqual([]);
  });

  it('processes and completes each job', async () => {
    const boss = fakeBoss({
      [QUEUES.syncTransactions]: [
        { id: 'j1', data: { itemId: 'item-a' } },
        { id: 'j2', data: { itemId: 'item-b' } },
      ],
    });
    const { seen, handlers } = spyHandlers();

    expect(await drain(boss as never, handlers, quiet)).toBe(2);
    expect(seen.sync).toEqual(['item-a', 'item-b']);
    expect(boss.completed).toEqual(['j1', 'j2']);
    expect(boss.failed).toEqual([]);
  });

  it('serves all three queues in the same cycle', async () => {
    const boss = fakeBoss({
      [QUEUES.syncTransactions]: [{ id: 'j1', data: { itemId: 'a' } }],
      [QUEUES.syncAccounts]: [{ id: 'j2', data: { itemId: 'b' } }],
      [QUEUES.reconcile]: [{ id: 'j3', data: {} }],
    });
    const { seen, handlers } = spyHandlers();

    expect(await drain(boss as never, handlers, quiet)).toBe(3);
    expect(seen.sync).toEqual(['a']);
    expect(seen.accounts).toEqual(['b']);
    expect(seen.reconcile).toBe(1);
  });

  it('truly drains: keeps fetching while jobs remain', async () => {
    // A backlog larger than one batch cannot wait for the next cycle, which
    // would not come until 15 minutes later.
    const many = Array.from({ length: 25 }, (_, i) => ({
      id: `j${i}`,
      data: { itemId: `item-${i}` },
    }));
    const boss = fakeBoss({ [QUEUES.syncTransactions]: many });
    const { seen, handlers } = spyHandlers();

    expect(await drain(boss as never, handlers, quiet)).toBe(25);
    expect(seen.sync).toHaveLength(25);
  });
});

describe('drain — when a job fails', () => {
  it('marks it failed and moves on to the rest', async () => {
    // One problematic item must not stall the others: that would turn a single
    // failure into many.
    const boss = fakeBoss({
      [QUEUES.syncTransactions]: [
        { id: 'bad', data: { itemId: 'broken' } },
        { id: 'good', data: { itemId: 'ok' } },
      ],
    });
    const { seen, handlers } = spyHandlers({
      syncTransactions: async (itemId) => {
        if (itemId === 'broken') throw new Error('institution down');
        seen.sync.push(itemId);
      },
    });

    const done = await drain(boss as never, handlers, quiet);
    expect(done).toBe(1);
    expect(boss.completed).toEqual(['good']);
    expect(boss.failed.map((f) => f.id)).toEqual(['bad']);
  });

  it('records the failure reason so it can be investigated later', async () => {
    const boss = fakeBoss({
      [QUEUES.syncTransactions]: [{ id: 'j1', data: { itemId: 'x' } }],
    });
    const { handlers } = spyHandlers({
      syncTransactions: async () => {
        throw new Error('ITEM_LOGIN_REQUIRED');
      },
    });

    await drain(boss as never, handlers, quiet);
    expect(JSON.stringify(boss.failed[0]?.reason)).toContain('ITEM_LOGIN_REQUIRED');
  });

  it('a handler error does not crash the entire drain', async () => {
    const boss = fakeBoss({
      [QUEUES.syncTransactions]: [{ id: 'j1', data: { itemId: 'x' } }],
      [QUEUES.syncAccounts]: [{ id: 'j2', data: { itemId: 'y' } }],
    });
    const { seen, handlers } = spyHandlers({
      syncTransactions: async () => {
        throw new Error('exploded');
      },
    });

    await expect(drain(boss as never, handlers, quiet)).resolves.toBe(1);
    expect(seen.accounts).toEqual(['y']);
  });

  it('truncates the failure reason so an entire stack is not stored', async () => {
    const boss = fakeBoss({
      [QUEUES.syncTransactions]: [{ id: 'j1', data: { itemId: 'x' } }],
    });
    const { handlers } = spyHandlers({
      syncTransactions: async () => {
        throw new Error('x'.repeat(5000));
      },
    });

    await drain(boss as never, handlers, quiet);
    const reason = boss.failed[0]?.reason as { message: string };
    expect(reason.message.length).toBeLessThanOrEqual(500);
  });
});

describe('drain — round cap', () => {
  it('does not turn into an infinite loop on a queue that never empties', async () => {
    // A queue that always returns work: without the cap, the cycle would never
    // finish and the worker would never disconnect — which is the whole point
    // of the design.
    const infinite = {
      fetch: async (name: string) =>
        name === QUEUES.syncTransactions ? [{ id: 'j', data: { itemId: 'a' } }] : [],
      complete: async () => ({}) as never,
      fail: async () => ({}) as never,
    };
    const { handlers } = spyHandlers();

    const done = await drain(infinite as never, handlers, quiet);
    expect(done).toBeGreaterThan(0);
    expect(done).toBeLessThanOrEqual(20);
  });
});
