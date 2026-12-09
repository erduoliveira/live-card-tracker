/**
 * Plaid errors: extraction and classification.
 *
 * In SDK v51 failures arrive as `PlaidError`, with the envelope in `error.body`
 * and status in `error.statusCode`. In webhooks the same envelope arrives raw
 * in the request body. Both shapes go through here.
 *
 * Misreading this is silent and costly: an `ITEM_LOGIN_REQUIRED` treated as a
 * generic failure keeps retrying forever, when the right move is to flag the
 * item and ask the user to reconnect.
 *
 * Everything here is a pure function over the error object — testable without
 * network access.
 */

export interface PlaidErrorInfo {
  readonly errorType: string | null;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
  /** Text Plaid already wrote to show to the end user. */
  readonly displayMessage: string | null;
  readonly requestId: string | null;
  readonly httpStatus: number | null;
}

/** The item status implied by an error code. */
export type ItemStatusFromError =
  | 'login_required'
  | 'pending_expiration'
  | 'revoked'
  | 'removed';

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Reads Plaid's error envelope, whether it comes from the SDK's `PlaidError`
 * (envelope in `body`) or raw, as received in a webhook.
 */
export function parsePlaidError(error: unknown): PlaidErrorInfo | null {
  const root = asRecord(error);
  if (root === null) return null;

  const body = asRecord(root['body']) ?? root;

  const errorType = asString(body['error_type']);
  const errorCode = asString(body['error_code']);

  // Without either of these it is not a Plaid error — it is something else
  // (network, our own bug), and calling it a Plaid error would mislead
  // diagnostics.
  if (errorType === null && errorCode === null) return null;

  return {
    errorType,
    errorCode,
    errorMessage: asString(body['error_message']),
    displayMessage: asString(body['display_message']),
    // The envelope carries request_id; PlaidError also exposes the one from
    // the `x-request-id` header, which is all we have when there is no body.
    requestId: asString(body['request_id']) ?? asString(root['requestId']),
    httpStatus: asNumber(root['statusCode']),
  };
}

/**
 * The `request_id` of a successful response. Every Plaid response carries this
 * field in its body, and it is what Plaid support uses to look up calls.
 */
export function extractRequestId(payload: unknown): string | null {
  const root = asRecord(payload);
  if (root === null) return null;
  return asString(root['request_id']);
}

const ITEM_STATUS_BY_CODE: Readonly<Record<string, ItemStatusFromError>> = {
  ITEM_LOGIN_REQUIRED: 'login_required',
  // Plaid sends these as item webhooks rather than API call errors, but the
  // mapping is the same and applies to both paths.
  PENDING_EXPIRATION: 'pending_expiration',
  PENDING_DISCONNECT: 'pending_expiration',
  USER_PERMISSION_REVOKED: 'revoked',
  USER_ACCOUNT_REVOKED: 'revoked',
  ITEM_NOT_FOUND: 'removed',
  ITEM_NOT_SUPPORTED: 'removed',
  INVALID_ACCESS_TOKEN: 'removed',
};

/**
 * Which status the item transitions to because of this error. `null` means the
 * error says nothing about item state (it was transient or our fault), so the
 * status remains unchanged.
 */
export function itemStatusForError(code: string | null): ItemStatusFromError | null {
  if (code === null) return null;
  return ITEM_STATUS_BY_CODE[code] ?? null;
}

/** Item errors require user action: no amount of retrying will fix them. */
export function needsUserReconnect(info: PlaidErrorInfo | null): boolean {
  return itemStatusForError(info?.errorCode ?? null) !== null;
}

const RETRYABLE_TYPES: readonly string[] = ['RATE_LIMIT_EXCEEDED', 'API_ERROR'];

const RETRYABLE_CODES: readonly string[] = [
  'RATE_LIMIT_EXCEEDED',
  'ADDITION_LIMIT',
  'INTERNAL_SERVER_ERROR',
  'PLANNED_MAINTENANCE',
  'INSTITUTION_DOWN',
  'INSTITUTION_NOT_RESPONDING',
  'INSTITUTION_NOT_AVAILABLE',
  'PRODUCT_NOT_READY',
];

/**
 * Is it worth retrying later?
 *
 * Errors that require user action are never retryable, even if the type looks
 * transient — this check comes first on purpose.
 */
export function isRetryable(info: PlaidErrorInfo | null): boolean {
  if (info === null) return false;
  if (needsUserReconnect(info)) return false;
  if (info.errorCode !== null && RETRYABLE_CODES.includes(info.errorCode)) return true;
  if (info.errorType !== null && RETRYABLE_TYPES.includes(info.errorType)) return true;
  // 5xx without a known code: Plaid had an issue, not us.
  return info.httpStatus !== null && info.httpStatus >= 500;
}

export function isRateLimited(info: PlaidErrorInfo | null): boolean {
  return info?.errorType === 'RATE_LIMIT_EXCEEDED' || info?.httpStatus === 429;
}

/**
 * User-facing message. Prefers Plaid's `display_message`, which is already
 * written for end users; `error_message` is for developers and must never
 * reach the UI.
 */
export function userFacingMessage(info: PlaidErrorInfo | null): string {
  if (info?.displayMessage !== null && info?.displayMessage !== undefined) {
    return info.displayMessage;
  }
  if (needsUserReconnect(info)) {
    return 'Your bank needs you to sign in again. Reconnect this card to keep it up to date.';
  }
  if (isRateLimited(info)) {
    return 'Too many refreshes in a row. Try again in a moment.';
  }
  return "We couldn't reach your bank just now. Try again in a moment.";
}

/** Pre-classified error to bubble up through the app without losing diagnostics. */
export class PlaidCallError extends Error {
  constructor(
    readonly endpoint: string,
    readonly info: PlaidErrorInfo | null,
    override readonly cause?: unknown,
  ) {
    super(
      `Plaid ${endpoint} failed: ${info?.errorCode ?? 'unknown error'}` +
        (info?.requestId === null || info?.requestId === undefined
          ? ''
          : ` (request_id ${info.requestId})`),
    );
    this.name = 'PlaidCallError';
  }

  get retryable(): boolean {
    return isRetryable(this.info);
  }

  get userMessage(): string {
    return userFacingMessage(this.info);
  }
}
