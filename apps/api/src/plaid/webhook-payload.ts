/**
 * What to do with each incoming webhook.
 *
 * Plaid sends dozens of webhook types, most from products we do not use. The
 * job here is to separate three things: what triggers a sync, what changes item
 * state (and therefore requires user action), and what is noise.
 *
 * Misclassification is expensive in both directions: treating
 * `ITEM_LOGIN_REQUIRED` as noise leaves the card frozen without alerting
 * anyone; treating noise as a sync wastes paid Plaid API calls for nothing.
 *
 * Pure functions only.
 */

import { type ItemStatusFromError, itemStatusForError } from './plaid-error';

export interface WebhookEnvelope {
  readonly webhookType: string;
  readonly webhookCode: string;
  readonly itemId: string | null;
  /** Present on item error webhooks. */
  readonly errorCode: string | null;
  readonly errorType: string | null;
  readonly errorMessage: string | null;
  /** `NEW_ACCOUNTS_AVAILABLE` and similar events. */
  readonly environment: string | null;
}

export type WebhookAction =
  /** Run `/transactions/sync` until exhausted. */
  | { readonly kind: 'sync_transactions' }
  /** Re-fetch `/accounts/get`: new account appeared or the item recovered. */
  | { readonly kind: 'sync_accounts' }
  /** Update item status; the UI uses this to prompt reconnection. */
  | { readonly kind: 'item_status'; readonly status: ItemStatusFromError }
  /** Recognized, but nothing to do. */
  | { readonly kind: 'ignore'; readonly why: string };

function asString(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

/** Parses the raw webhook body without trusting any of its fields. */
export function parseWebhookEnvelope(payload: unknown): WebhookEnvelope | null {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return null;
  const body = payload as Record<string, unknown>;

  const webhookType = asString(body['webhook_type']);
  const webhookCode = asString(body['webhook_code']);
  if (webhookType === null || webhookCode === null) return null;

  const error =
    typeof body['error'] === 'object' && body['error'] !== null
      ? (body['error'] as Record<string, unknown>)
      : {};

  return {
    webhookType,
    webhookCode,
    itemId: asString(body['item_id']),
    errorCode: asString(error['error_code']),
    errorType: asString(error['error_type']),
    errorMessage: asString(error['error_message']),
    environment: asString(body['environment']),
  };
}

/**
 * Decides the action to take.
 *
 * EVERY transaction webhook triggers a sync, including the "legacy" ones
 * (`INITIAL_UPDATE`, `HISTORICAL_UPDATE`, `DEFAULT_UPDATE`).
 *
 * Ignoring them seemed like a saving — they belong to the old date-range flow
 * we don't use — but it created a circular deadlock found with a real bank:
 * Plaid only starts sending `SYNC_UPDATES_AVAILABLE` for an Item AFTER
 * `/transactions/sync` has been called at least once for it. By ignoring the
 * legacy webhooks, that first sync never happened, and the expected webhook
 * never arrived. The item stayed stuck forever.
 *
 * Syncing unnecessarily is cheap: when the cursor is up to date,
 * `/transactions/sync` returns three empty lists.
 */
export function actionFor(envelope: WebhookEnvelope): WebhookAction {
  const { webhookType, webhookCode } = envelope;

  if (webhookType === 'TRANSACTIONS') {
    if (
      webhookCode === 'SYNC_UPDATES_AVAILABLE' ||
      webhookCode === 'INITIAL_UPDATE' ||
      webhookCode === 'HISTORICAL_UPDATE' ||
      webhookCode === 'DEFAULT_UPDATE' ||
      webhookCode === 'TRANSACTIONS_REMOVED'
    ) {
      return { kind: 'sync_transactions' };
    }
    return { kind: 'ignore', why: `unhandled TRANSACTIONS code: ${webhookCode}` };
  }

  if (webhookType === 'ITEM') {
    if (webhookCode === 'ERROR') {
      const status = itemStatusForError(envelope.errorCode);
      return status === null
        ? { kind: 'ignore', why: `transient item error: ${envelope.errorCode ?? 'no code'}` }
        : { kind: 'item_status', status };
    }
    if (webhookCode === 'PENDING_EXPIRATION' || webhookCode === 'PENDING_DISCONNECT') {
      return { kind: 'item_status', status: 'pending_expiration' };
    }
    if (webhookCode === 'USER_PERMISSION_REVOKED' || webhookCode === 'USER_ACCOUNT_REVOKED') {
      return { kind: 'item_status', status: 'revoked' };
    }
    if (webhookCode === 'LOGIN_REPAIRED') {
      // The item recovered on its own. Re-fetching accounts confirms and clears the error state.
      return { kind: 'sync_accounts' };
    }
    if (webhookCode === 'NEW_ACCOUNTS_AVAILABLE') {
      return { kind: 'sync_accounts' };
    }
    if (webhookCode === 'WEBHOOK_UPDATE_ACKNOWLEDGED') {
      return { kind: 'ignore', why: 'webhook URL update acknowledgement' };
    }
    return { kind: 'ignore', why: `unhandled ITEM code: ${webhookCode}` };
  }

  return { kind: 'ignore', why: `unused product: ${webhookType}` };
}

/**
 * Deduplication key.
 *
 * Plaid redelivers a webhook when it does not receive a 200 in time, so the
 * same event may arrive multiple times. The key omits timestamps on purpose:
 * two deliveries of the same event must collide.
 */
export function dedupeKey(envelope: WebhookEnvelope): string {
  return [envelope.itemId ?? 'no-item', envelope.webhookType, envelope.webhookCode].join(':');
}
