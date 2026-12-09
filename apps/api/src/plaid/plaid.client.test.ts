import { describe, expect, it } from 'vitest';
import { PlaidCallError } from './plaid-error';
import { type PlaidCallRecord, type PlaidCallRecorder, PlaidGateway } from './plaid.client';

const ENV = {
  PLAID_CLIENT_ID: 'cid',
  PLAID_SECRET: 'secret',
  PLAID_ENV: 'sandbox' as const,
};

function recorderSpy(): PlaidCallRecorder & { entries: PlaidCallRecord[] } {
  const entries: PlaidCallRecord[] = [];
  return { entries, record: (entry) => void entries.push(entry) };
}

/** Controlled clock so call duration is deterministic. */
function fakeClock(...ticks: number[]) {
  const queue = [...ticks];
  let last = queue[0] ?? 0;
  return () => {
    const next = queue.shift();
    if (next !== undefined) last = next;
    return last;
  };
}

function client(recorder: PlaidCallRecorder, now?: () => number) {
  return new PlaidGateway(ENV, recorder, now);
}

describe('call — success path', () => {
  it('returns the response unwrapped', async () => {
    const result = await client(recorderSpy()).call('/accounts/get', async () => ({
      accounts: [{ account_id: 'a' }],
    }));
    expect(result).toEqual({ accounts: [{ account_id: 'a' }] });
  });

  it('records request_id — the reason this wrapper exists', async () => {
    const spy = recorderSpy();
    await client(spy).call('/accounts/get', async () => ({ request_id: 'req_ok_1', accounts: [] }));
    expect(spy.entries).toHaveLength(1);
    expect(spy.entries[0]?.plaidRequestId).toBe('req_ok_1');
    expect(spy.entries[0]?.endpoint).toBe('/accounts/get');
    expect(spy.entries[0]?.httpStatus).toBe(200);
    expect(spy.entries[0]?.errorCode).toBeNull();
  });

  it('measures duration', async () => {
    const spy = recorderSpy();
    await client(spy, fakeClock(1000, 1250)).call('/accounts/get', async () => ({ request_id: 'r' }));
    expect(spy.entries[0]?.durationMs).toBe(250);
  });

  it('links the call to the item when context provides one', async () => {
    const spy = recorderSpy();
    await client(spy).call('/accounts/get', async () => ({}), {
      plaidItemId: 'item_xyz',
    });
    expect(spy.entries[0]?.plaidItemId).toBe('item_xyz');
  });

  it('records plaidItemId as null rather than undefined when omitted', async () => {
    const spy = recorderSpy();
    await client(spy).call('/accounts/get', async () => ({}));
    expect(spy.entries[0]?.plaidItemId).toBeNull();
  });

  it('records null when response has no request_id instead of failing', async () => {
    const spy = recorderSpy();
    await client(spy).call('/accounts/get', async () => ({}));
    expect(spy.entries[0]?.plaidRequestId).toBeNull();
  });
});

describe('call — failure path', () => {
  const plaidFailure = {
    name: 'PlaidError',
    statusCode: 400,
    body: {
      error_type: 'ITEM_ERROR',
      error_code: 'ITEM_LOGIN_REQUIRED',
      error_message: 'login details changed',
      request_id: 'req_fail_1',
    },
  };

  it('normalizes failures into PlaidCallError', async () => {
    await expect(
      client(recorderSpy()).call('/accounts/get', async () => {
        throw plaidFailure;
      }),
    ).rejects.toBeInstanceOf(PlaidCallError);
  });

  it('records request_id on failure — precisely when it is needed', async () => {
    const spy = recorderSpy();
    await client(spy)
      .call('/accounts/get', async () => {
        throw plaidFailure;
      })
      .catch(() => undefined);
    expect(spy.entries).toHaveLength(1);
    expect(spy.entries[0]?.plaidRequestId).toBe('req_fail_1');
    expect(spy.entries[0]?.errorCode).toBe('ITEM_LOGIN_REQUIRED');
    expect(spy.entries[0]?.errorType).toBe('ITEM_ERROR');
    expect(spy.entries[0]?.httpStatus).toBe(400);
  });

  it('attaches error classification so callers can decide how to handle it', async () => {
    const err = await client(recorderSpy())
      .call('/accounts/get', async () => {
        throw plaidFailure;
      })
      .catch((e: unknown) => e as PlaidCallError);
    expect(err.retryable).toBe(false);
    expect(err.info?.errorCode).toBe('ITEM_LOGIN_REQUIRED');
    expect(err.endpoint).toBe('/accounts/get');
  });

  it('also records non-Plaid errors with null errorCode', async () => {
    const spy = recorderSpy();
    await client(spy)
      .call('/accounts/get', async () => {
        throw new Error('socket hang up');
      })
      .catch(() => undefined);
    expect(spy.entries).toHaveLength(1);
    expect(spy.entries[0]?.errorCode).toBeNull();
    expect(spy.entries[0]?.httpStatus).toBeNull();
  });

  it('preserves the original error in cause so the stack is not lost', async () => {
    const original = new Error('socket hang up');
    const err = await client(recorderSpy())
      .call('/accounts/get', async () => {
        throw original;
      })
      .catch((e: unknown) => e as PlaidCallError);
    expect(err.cause).toBe(original);
  });

  it('also measures duration on failure', async () => {
    const spy = recorderSpy();
    await client(spy, fakeClock(500, 900))
      .call('/accounts/get', async () => {
        throw plaidFailure;
      })
      .catch(() => undefined);
    expect(spy.entries[0]?.durationMs).toBe(400);
  });
});

describe('logging never breaks the call', () => {
  const brokenRecorder: PlaidCallRecorder = {
    record: () => {
      throw new Error('database unavailable');
    },
  };

  it('success stays a success even if recording fails', async () => {
    const result = await client(brokenRecorder).call('/accounts/get', async () => ({ ok: true }));
    expect(result).toEqual({ ok: true });
  });

  it('failure stays the original failure, not the recorder error', async () => {
    const err = await client(brokenRecorder)
      .call('/accounts/get', async () => {
        throw { name: 'PlaidError', statusCode: 400, body: { error_code: 'INSTITUTION_DOWN' } };
      })
      .catch((e: unknown) => e as PlaidCallError);
    expect(err).toBeInstanceOf(PlaidCallError);
    expect(err.info?.errorCode).toBe('INSTITUTION_DOWN');
  });

  it('async recorder rejection is also swallowed', async () => {
    const rejecting: PlaidCallRecorder = { record: async () => Promise.reject(new Error('x')) };
    await expect(
      client(rejecting).call('/accounts/get', async () => ({ ok: true })),
    ).resolves.toEqual({ ok: true });
  });
});

describe('configuration', () => {
  it('exposes the raw SDK for endpoints not yet wrapped', () => {
    expect(client(recorderSpy()).raw).toBeDefined();
  });

  it('accepts sandbox and production without throwing', () => {
    expect(() => new PlaidGateway({ ...ENV, PLAID_ENV: 'production' })).not.toThrow();
  });
});
