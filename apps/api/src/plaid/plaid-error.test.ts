import { describe, expect, it } from 'vitest';
import {
  PlaidCallError,
  extractRequestId,
  isRateLimited,
  isRetryable,
  itemStatusForError,
  needsUserReconnect,
  parsePlaidError,
  userFacingMessage,
} from './plaid-error';

/** How errors arrive from SDK v51: PlaidError with body and statusCode. */
function plaidError(body: Record<string, unknown>, statusCode = 400) {
  return { name: 'PlaidError', body, statusCode };
}

const loginRequired = {
  error_type: 'ITEM_ERROR',
  error_code: 'ITEM_LOGIN_REQUIRED',
  error_message: 'the login details of this item have changed',
  display_message: 'Please sign in to your bank again to continue.',
  request_id: 'req_abc123',
};

describe('parsePlaidError', () => {
  it('reads the envelope inside the SDK PlaidError', () => {
    const info = parsePlaidError(plaidError(loginRequired));
    expect(info).toEqual({
      errorType: 'ITEM_ERROR',
      errorCode: 'ITEM_LOGIN_REQUIRED',
      errorMessage: 'the login details of this item have changed',
      displayMessage: 'Please sign in to your bank again to continue.',
      requestId: 'req_abc123',
      httpStatus: 400,
    });
  });

  it('reads the raw envelope as received in webhooks', () => {
    expect(parsePlaidError(loginRequired)?.errorCode).toBe('ITEM_LOGIN_REQUIRED');
  });

  it('missing fields become null, not undefined or empty string', () => {
    const info = parsePlaidError({ error_code: 'ITEM_LOGIN_REQUIRED', display_message: '' });
    expect(info?.displayMessage).toBeNull();
    expect(info?.requestId).toBeNull();
    expect(info?.httpStatus).toBeNull();
  });

  it('does not claim errors that are not from Plaid', () => {
    // Matters: calling our own bug a "Plaid error" sends diagnostics in the
    // wrong direction.
    expect(parsePlaidError(new Error('socket hang up'))).toBeNull();
    expect(parsePlaidError({ response: { status: 500, data: { message: 'nginx' } } })).toBeNull();
    expect(parsePlaidError(null)).toBeNull();
    expect(parsePlaidError(undefined)).toBeNull();
    expect(parsePlaidError('error')).toBeNull();
  });

  it('either error_type or error_code alone is enough to recognize it', () => {
    expect(parsePlaidError({ error_type: 'API_ERROR' })?.errorType).toBe('API_ERROR');
    expect(parsePlaidError({ error_code: 'INSTITUTION_DOWN' })?.errorCode).toBe('INSTITUTION_DOWN');
  });
});

describe('extractRequestId — what Plaid support asks for', () => {
  it('finds it in the response body, where Plaid always puts it', () => {
    expect(extractRequestId({ request_id: 'req_ok', accounts: [] })).toBe('req_ok');
  });

  it('returns null when absent', () => {
    expect(extractRequestId({})).toBeNull();
    expect(extractRequestId(null)).toBeNull();
    expect(extractRequestId('x')).toBeNull();
  });
});

describe('parsePlaidError — request_id from header', () => {
  it('falls back to PlaidError.requestId when the body omitted it', () => {
    // The SDK getter reads the `x-request-id` header; this is all we have when
    // Plaid responds without a usable body.
    const info = parsePlaidError({
      name: 'PlaidError',
      statusCode: 500,
      body: { error_type: 'API_ERROR' },
      requestId: 'req_from_header',
    });
    expect(info?.requestId).toBe('req_from_header');
  });

  it('body request_id takes precedence over the header', () => {
    const info = parsePlaidError({
      name: 'PlaidError',
      statusCode: 400,
      body: { error_code: 'INSTITUTION_DOWN', request_id: 'req_from_body' },
      requestId: 'req_from_header',
    });
    expect(info?.requestId).toBe('req_from_body');
  });
});

describe('itemStatusForError', () => {
  it('maps errors that change item state', () => {
    expect(itemStatusForError('ITEM_LOGIN_REQUIRED')).toBe('login_required');
    expect(itemStatusForError('PENDING_EXPIRATION')).toBe('pending_expiration');
    expect(itemStatusForError('PENDING_DISCONNECT')).toBe('pending_expiration');
    expect(itemStatusForError('USER_PERMISSION_REVOKED')).toBe('revoked');
    expect(itemStatusForError('USER_ACCOUNT_REVOKED')).toBe('revoked');
    expect(itemStatusForError('ITEM_NOT_FOUND')).toBe('removed');
    expect(itemStatusForError('INVALID_ACCESS_TOKEN')).toBe('removed');
  });

  it('transient errors do not change item status', () => {
    expect(itemStatusForError('INSTITUTION_DOWN')).toBeNull();
    expect(itemStatusForError('RATE_LIMIT_EXCEEDED')).toBeNull();
    expect(itemStatusForError('PRODUCT_NOT_READY')).toBeNull();
    expect(itemStatusForError(null)).toBeNull();
  });
});

describe('isRetryable', () => {
  it('item errors are never retryable, no matter how many times you try', () => {
    expect(isRetryable(parsePlaidError(plaidError(loginRequired)))).toBe(false);
    expect(
      isRetryable(parsePlaidError(plaidError({ error_code: 'USER_PERMISSION_REVOKED' }))),
    ).toBe(false);
  });

  it('institution outage is retryable', () => {
    expect(
      isRetryable(parsePlaidError(plaidError({ error_code: 'INSTITUTION_DOWN' }, 400))),
    ).toBe(true);
    expect(
      isRetryable(parsePlaidError(plaidError({ error_code: 'INSTITUTION_NOT_RESPONDING' }))),
    ).toBe(true);
  });

  it('rate limit is retryable', () => {
    expect(
      isRetryable(parsePlaidError(plaidError({ error_type: 'RATE_LIMIT_EXCEEDED' }, 429))),
    ).toBe(true);
  });

  it('product not ready is retryable — the first sync case', () => {
    expect(isRetryable(parsePlaidError(plaidError({ error_code: 'PRODUCT_NOT_READY' })))).toBe(
      true,
    );
  });

  it('5xx without a known code is retryable', () => {
    expect(
      isRetryable(parsePlaidError(plaidError({ error_type: 'API_ERROR' }, 503))),
    ).toBe(true);
  });

  it('our own configuration errors are not retryable', () => {
    expect(
      isRetryable(parsePlaidError(plaidError({ error_type: 'INVALID_REQUEST', error_code: 'INVALID_FIELD' }))),
    ).toBe(false);
    expect(
      isRetryable(parsePlaidError(plaidError({ error_type: 'INVALID_INPUT', error_code: 'INVALID_API_KEYS' }, 400))),
    ).toBe(false);
  });

  it('non-Plaid error is not retryable via this check', () => {
    expect(isRetryable(null)).toBe(false);
  });

  it('ITEM_LOGIN_REQUIRED with HTTP 500 is still not retryable', () => {
    // Check order matters: item status wins over HTTP status.
    expect(isRetryable(parsePlaidError(plaidError(loginRequired, 500)))).toBe(false);
  });
});

describe('isRateLimited', () => {
  it('recognizes rate limits by error_type and by HTTP status', () => {
    expect(isRateLimited(parsePlaidError(plaidError({ error_type: 'RATE_LIMIT_EXCEEDED' })))).toBe(
      true,
    );
    expect(isRateLimited(parsePlaidError(plaidError({ error_code: 'ADDITION_LIMIT' }, 429)))).toBe(
      true,
    );
    expect(isRateLimited(parsePlaidError(plaidError(loginRequired)))).toBe(false);
  });
});

describe('userFacingMessage', () => {
  it('prefers Plaid display_message, which is already written for end users', () => {
    expect(userFacingMessage(parsePlaidError(plaidError(loginRequired)))).toBe(
      'Please sign in to your bank again to continue.',
    );
  });

  it('explains reconnection in plain English when display_message is absent', () => {
    const info = parsePlaidError(plaidError({ error_code: 'ITEM_LOGIN_REQUIRED' }));
    expect(userFacingMessage(info)).toMatch(/Reconnect this card/);
  });

  it('has a dedicated message for rate limits', () => {
    const info = parsePlaidError(plaidError({ error_type: 'RATE_LIMIT_EXCEEDED' }, 429));
    expect(userFacingMessage(info)).toMatch(/Too many refreshes/);
  });

  it('never exposes the technical error_message', () => {
    const info = parsePlaidError(
      plaidError({ error_code: 'INSTITUTION_DOWN', error_message: 'upstream connect error 503' }),
    );
    expect(userFacingMessage(info)).not.toMatch(/upstream/);
  });

  it('unknown errors still have a fallback message', () => {
    expect(userFacingMessage(null)).toMatch(/Try again/);
  });
});

describe('PlaidCallError', () => {
  it('includes request_id in the message — it is what support looks up', () => {
    const err = new PlaidCallError('/accounts/get', parsePlaidError(plaidError(loginRequired)));
    expect(err.message).toContain('ITEM_LOGIN_REQUIRED');
    expect(err.message).toContain('req_abc123');
    expect(err.name).toBe('PlaidCallError');
  });

  it('exposes retryable flag and user-facing message', () => {
    const transient = new PlaidCallError(
      '/accounts/get',
      parsePlaidError(plaidError({ error_code: 'INSTITUTION_DOWN' })),
    );
    expect(transient.retryable).toBe(true);
    expect(transient.userMessage).toMatch(/Try again/);
  });

  it('error without envelope does not pretend to have an error code', () => {
    const err = new PlaidCallError('/accounts/get', null);
    expect(err.message).toContain('unknown error');
    expect(err.retryable).toBe(false);
  });

  it('is a real Error so instanceof and stack traces work', () => {
    expect(new PlaidCallError('/x', null)).toBeInstanceOf(Error);
  });
});
