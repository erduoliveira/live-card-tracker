import { describe, expect, it } from 'vitest';
import { actionFor, dedupeKey, parseWebhookEnvelope } from './webhook-payload';

function envelope(over: Record<string, unknown> = {}) {
  const parsed = parseWebhookEnvelope({
    webhook_type: 'TRANSACTIONS',
    webhook_code: 'SYNC_UPDATES_AVAILABLE',
    item_id: 'item_1',
    ...over,
  });
  if (parsed === null) throw new Error('expected valid envelope');
  return parsed;
}

describe('parseWebhookEnvelope', () => {
  it('reads the essential fields', () => {
    const parsed = envelope();
    expect(parsed.webhookType).toBe('TRANSACTIONS');
    expect(parsed.webhookCode).toBe('SYNC_UPDATES_AVAILABLE');
    expect(parsed.itemId).toBe('item_1');
  });

  it('reads the nested error on item webhooks', () => {
    const parsed = envelope({
      webhook_type: 'ITEM',
      webhook_code: 'ERROR',
      error: {
        error_code: 'ITEM_LOGIN_REQUIRED',
        error_type: 'ITEM_ERROR',
        error_message: 'login details changed',
      },
    });
    expect(parsed.errorCode).toBe('ITEM_LOGIN_REQUIRED');
    expect(parsed.errorType).toBe('ITEM_ERROR');
    expect(parsed.errorMessage).toBe('login details changed');
  });

  it('missing error does not become an empty string', () => {
    expect(envelope().errorCode).toBeNull();
  });

  it('rejects payloads without type or code — not a Plaid webhook', () => {
    expect(parseWebhookEnvelope({ webhook_type: 'ITEM' })).toBeNull();
    expect(parseWebhookEnvelope({ webhook_code: 'ERROR' })).toBeNull();
    expect(parseWebhookEnvelope({})).toBeNull();
  });

  it('rejects non-object input', () => {
    expect(parseWebhookEnvelope(null)).toBeNull();
    expect(parseWebhookEnvelope('text')).toBeNull();
    expect(parseWebhookEnvelope([1, 2])).toBeNull();
    expect(parseWebhookEnvelope(undefined)).toBeNull();
  });

  it('unexpected error shape does not break parsing', () => {
    const parsed = envelope({ webhook_type: 'ITEM', webhook_code: 'ERROR', error: 'plain text' });
    expect(parsed.errorCode).toBeNull();
  });

  it('empty item_id becomes null, not empty string', () => {
    expect(envelope({ item_id: '' }).itemId).toBeNull();
  });
});

describe('actionFor — transactions', () => {
  it('SYNC_UPDATES_AVAILABLE triggers a sync', () => {
    expect(actionFor(envelope())).toEqual({ kind: 'sync_transactions' });
  });

  it('legacy codes ALSO trigger a sync — ignoring them stalled the item', () => {
    // Found with a real bank. Plaid only starts sending
    // SYNC_UPDATES_AVAILABLE after /transactions/sync has run once for the
    // Item; ignoring legacy webhooks meant that first sync never happened and
    // the item stayed stuck forever.
    for (const code of [
      'INITIAL_UPDATE',
      'HISTORICAL_UPDATE',
      'DEFAULT_UPDATE',
      'TRANSACTIONS_REMOVED',
    ]) {
      expect(actionFor(envelope({ webhook_code: code }))).toEqual({ kind: 'sync_transactions' });
    }
  });

  it('no known TRANSACTIONS webhook is ignored', () => {
    for (const code of [
      'SYNC_UPDATES_AVAILABLE',
      'INITIAL_UPDATE',
      'HISTORICAL_UPDATE',
      'DEFAULT_UPDATE',
      'TRANSACTIONS_REMOVED',
    ]) {
      expect(actionFor(envelope({ webhook_code: code })).kind).not.toBe('ignore');
    }
  });

  it('unknown TRANSACTIONS code is ignored, naming the code', () => {
    const action = actionFor(envelope({ webhook_code: 'SOMETHING_NEW' }));
    expect(action.kind).toBe('ignore');
    expect(action.kind === 'ignore' && action.why).toContain('SOMETHING_NEW');
  });
});

describe('actionFor — item state', () => {
  function itemError(code: string) {
    return actionFor(
      envelope({ webhook_type: 'ITEM', webhook_code: 'ERROR', error: { error_code: code } }),
    );
  }

  it('ITEM_LOGIN_REQUIRED requests reconnection', () => {
    expect(itemError('ITEM_LOGIN_REQUIRED')).toEqual({
      kind: 'item_status',
      status: 'login_required',
    });
  });

  it('permission revocation marks item as revoked', () => {
    expect(itemError('USER_PERMISSION_REVOKED')).toEqual({ kind: 'item_status', status: 'revoked' });
  });

  it('invalid token marks item as removed', () => {
    expect(itemError('INVALID_ACCESS_TOKEN')).toEqual({ kind: 'item_status', status: 'removed' });
  });

  it('transient error does NOT change item state', () => {
    // Marking login_required on INSTITUTION_DOWN would ask the user to
    // reconnect for an issue that resolves on its own.
    const action = itemError('INSTITUTION_DOWN');
    expect(action.kind).toBe('ignore');
    expect(action.kind === 'ignore' && action.why).toMatch(/transient/);
  });

  it('PENDING_EXPIRATION and PENDING_DISCONNECT warn in advance', () => {
    for (const code of ['PENDING_EXPIRATION', 'PENDING_DISCONNECT']) {
      expect(actionFor(envelope({ webhook_type: 'ITEM', webhook_code: code }))).toEqual({
        kind: 'item_status',
        status: 'pending_expiration',
      });
    }
  });

  it('revocation can arrive as its own webhook code rather than inside error', () => {
    expect(
      actionFor(envelope({ webhook_type: 'ITEM', webhook_code: 'USER_PERMISSION_REVOKED' })),
    ).toEqual({ kind: 'item_status', status: 'revoked' });
  });
});

describe('actionFor — item recovered', () => {
  it('LOGIN_REPAIRED re-fetches accounts', () => {
    expect(actionFor(envelope({ webhook_type: 'ITEM', webhook_code: 'LOGIN_REPAIRED' }))).toEqual({
      kind: 'sync_accounts',
    });
  });

  it('NEW_ACCOUNTS_AVAILABLE re-fetches accounts', () => {
    expect(
      actionFor(envelope({ webhook_type: 'ITEM', webhook_code: 'NEW_ACCOUNTS_AVAILABLE' })),
    ).toEqual({ kind: 'sync_accounts' });
  });

  it('webhook update acknowledgement is a no-op', () => {
    const action = actionFor(
      envelope({ webhook_type: 'ITEM', webhook_code: 'WEBHOOK_UPDATE_ACKNOWLEDGED' }),
    );
    expect(action.kind).toBe('ignore');
  });
});

describe('actionFor — unused products', () => {
  it('ignores them, naming the product', () => {
    for (const type of ['TRANSFER', 'ASSETS', 'HOLDINGS', 'INCOME', 'LIABILITIES']) {
      const action = actionFor(envelope({ webhook_type: type, webhook_code: 'DEFAULT_UPDATE' }));
      expect(action.kind).toBe('ignore');
      expect(action.kind === 'ignore' && action.why).toContain(type);
    }
  });

  it('LIABILITIES is ignored — the product is out of scope', () => {
    const action = actionFor(envelope({ webhook_type: 'LIABILITIES', webhook_code: 'DEFAULT_UPDATE' }));
    expect(action.kind).toBe('ignore');
  });
});

describe('dedupeKey', () => {
  it('two deliveries of the same event collide', () => {
    expect(dedupeKey(envelope())).toBe(dedupeKey(envelope()));
  });

  it('different items do not collide', () => {
    expect(dedupeKey(envelope({ item_id: 'a' }))).not.toBe(dedupeKey(envelope({ item_id: 'b' })));
  });

  it('different codes do not collide', () => {
    expect(dedupeKey(envelope())).not.toBe(
      dedupeKey(envelope({ webhook_type: 'ITEM', webhook_code: 'ERROR' })),
    );
  });

  it('webhook without item still produces a stable key', () => {
    expect(dedupeKey(envelope({ item_id: null }))).toContain('no-item');
  });
});
