import { type ArgumentsHost, Catch, type ExceptionFilter, HttpStatus, Logger } from '@nestjs/common';
import type { Response } from 'express';
import { PlaidCallError, isRateLimited, needsUserReconnect } from './plaid-error';

/**
 * Translates `PlaidCallError` into an HTTP response.
 *
 * Without this every Plaid failure turns into "500 Internal server error", and
 * the app loses the two pieces of information it needs: whether it is worth
 * retrying, and whether the user needs to reconnect their bank. An opaque 500
 * makes the app show "unexpected error" when the right response was to open
 * the reconnection flow.
 */

/** Stable code for the app to decide what to do. Does not change with the message. */
export type PlaidErrorKind =
  | 'reconnect_required'
  | 'rate_limited'
  | 'upstream_unavailable'
  | 'upstream_error';

export interface PlaidErrorResponse {
  readonly statusCode: number;
  readonly kind: PlaidErrorKind;
  readonly message: string;
  /** Lets the app know whether to offer a "Try again" action. */
  readonly retryable: boolean;
  /** Shown on the support screen: Plaid uses this to investigate issues. */
  readonly requestId: string | null;
}

/**
 * Pure decision logic, kept separate from the filter so it can be tested
 * without booting Nest.
 *
 * Order matters: reconnection first, because it is the only case where
 * retrying never helps and user action is required.
 */
export function describePlaidFailure(error: PlaidCallError): PlaidErrorResponse {
  const { info } = error;

  if (needsUserReconnect(info)) {
    return {
      statusCode: HttpStatus.CONFLICT,
      kind: 'reconnect_required',
      message: error.userMessage,
      retryable: false,
      requestId: info?.requestId ?? null,
    };
  }

  if (isRateLimited(info)) {
    return {
      statusCode: HttpStatus.TOO_MANY_REQUESTS,
      kind: 'rate_limited',
      message: error.userMessage,
      retryable: true,
      requestId: info?.requestId ?? null,
    };
  }

  if (error.retryable) {
    return {
      statusCode: HttpStatus.SERVICE_UNAVAILABLE,
      kind: 'upstream_unavailable',
      message: error.userMessage,
      retryable: true,
      requestId: info?.requestId ?? null,
    };
  }

  // 502: the failure is upstream, but not transient. Not 500, because the
  // problem is not our server — and that distinction matters for alerting.
  return {
    statusCode: HttpStatus.BAD_GATEWAY,
    kind: 'upstream_error',
    message: error.userMessage,
    retryable: false,
    requestId: info?.requestId ?? null,
  };
}

@Catch(PlaidCallError)
export class PlaidExceptionFilter implements ExceptionFilter<PlaidCallError> {
  private readonly logger = new Logger('plaid');

  catch(error: PlaidCallError, host: ArgumentsHost): void {
    const body = describePlaidFailure(error);

    // Plaid's `error_message` is for developers and says WHICH field is wrong —
    // without it, an INVALID_FIELD becomes a guessing game. Logged only; the
    // response carries only what the user can understand.
    this.logger.error(
      `${error.endpoint} → ${body.kind} (${error.info?.errorCode ?? 'no code'}, ` +
        `request_id ${body.requestId ?? 'missing'})` +
        (error.info?.errorMessage === null || error.info?.errorMessage === undefined
          ? ''
          : `: ${error.info.errorMessage}`),
    );

    host.switchToHttp().getResponse<Response>().status(body.statusCode).json(body);
  }
}
