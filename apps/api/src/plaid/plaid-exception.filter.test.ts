import { describe, expect, it } from 'vitest';
import { PlaidCallError, parsePlaidError } from './plaid-error';
import { describePlaidFailure } from './plaid-exception.filter';

function failure(body: Record<string, unknown>, statusCode = 400): PlaidCallError {
  return new PlaidCallError(
    '/accounts/get',
    parsePlaidError({ name: 'PlaidError', statusCode, body }),
  );
}

describe('describePlaidFailure — reconnection', () => {
  const described = describePlaidFailure(
    failure({
      error_type: 'ITEM_ERROR',
      error_code: 'ITEM_LOGIN_REQUIRED',
      display_message: 'Please sign in to your bank again.',
      request_id: 'req_1',
    }),
  );

  it('returns 409, not 500 — the app needs to distinguish this to open reconnection', () => {
    expect(described.statusCode).toBe(409);
  });

  it('includes a stable kind code for the app to route on', () => {
    expect(described.kind).toBe('reconnect_required');
  });

  it('does not offer "try again", because retrying will not fix it', () => {
    expect(described.retryable).toBe(false);
  });

  it('carries the user-facing message and request_id', () => {
    expect(described.message).toBe('Please sign in to your bank again.');
    expect(described.requestId).toBe('req_1');
  });
});

describe('describePlaidFailure — rate limit', () => {
  const described = describePlaidFailure(
    failure({ error_type: 'RATE_LIMIT_EXCEEDED', request_id: 'req_2' }, 429),
  );

  it('returns 429', () => {
    expect(described.statusCode).toBe(429);
    expect(described.kind).toBe('rate_limited');
  });

  it('is retryable', () => {
    expect(described.retryable).toBe(true);
  });
});

describe('describePlaidFailure — institution outage', () => {
  const described = describePlaidFailure(failure({ error_code: 'INSTITUTION_DOWN' }));

  it('returns 503, so the app knows to try again later', () => {
    expect(described.statusCode).toBe(503);
    expect(described.kind).toBe('upstream_unavailable');
    expect(described.retryable).toBe(true);
  });
});

describe('describePlaidFailure — non-transient upstream error', () => {
  const described = describePlaidFailure(
    failure({ error_type: 'INVALID_REQUEST', error_code: 'INVALID_FIELD', request_id: 'req_3' }),
  );

  it('returns 502 and not 500 — the failure is not on our server', () => {
    // The distinction matters for alerting: 500 pages on-call, 502 does not.
    expect(described.statusCode).toBe(502);
    expect(described.kind).toBe('upstream_error');
    expect(described.retryable).toBe(false);
  });

  it('still carries request_id — it is what Plaid support asks for', () => {
    expect(described.requestId).toBe('req_3');
  });
});

describe('describePlaidFailure — precedence', () => {
  it('reconnection wins over rate limit', () => {
    const described = describePlaidFailure(
      failure({ error_type: 'RATE_LIMIT_EXCEEDED', error_code: 'ITEM_LOGIN_REQUIRED' }, 429),
    );
    expect(described.kind).toBe('reconnect_required');
  });

  it('reconnection wins over 5xx', () => {
    const described = describePlaidFailure(failure({ error_code: 'ITEM_LOGIN_REQUIRED' }, 503));
    expect(described.kind).toBe('reconnect_required');
    expect(described.retryable).toBe(false);
  });
});

describe('describePlaidFailure — error without envelope', () => {
  const described = describePlaidFailure(new PlaidCallError('/accounts/get', null));

  it('does not pretend to have a request_id', () => {
    expect(described.requestId).toBeNull();
  });

  it('still returns a useful message and status', () => {
    expect(described.statusCode).toBe(502);
    expect(described.message).toMatch(/Try again/);
  });
});

describe('response never leaks technical details', () => {
  it('developer error_message never reaches the response body', () => {
    const described = describePlaidFailure(
      failure({
        error_code: 'INSTITUTION_DOWN',
        error_message: 'upstream connect error: connection refused at 10.0.0.1:443',
      }),
    );
    expect(described.message).not.toMatch(/upstream|10\.0\.0\.1/);
  });

  it('response body has only the expected fields, with no extras', () => {
    const described = describePlaidFailure(failure({ error_code: 'INSTITUTION_DOWN' }));
    expect(Object.keys(described).sort()).toEqual([
      'kind',
      'message',
      'requestId',
      'retryable',
      'statusCode',
    ]);
  });
});
