import { PlaidClient as PlaidSdk, PlaidEnvironment } from 'plaid';
import type { Env } from '../config/env';
import { PlaidCallError, extractRequestId, parsePlaidError } from './plaid-error';

/**
 * Wrapper around every Plaid API call.
 *
 * Its reason to exist is `request_id`: Plaid support cannot investigate
 * anything without it, and it only appears in the response — if a call goes
 * straight through the SDK, the id gets lost precisely in the cases where we
 * need it most. So every call goes through here, and every call is recorded,
 * including failed ones.
 */

export interface PlaidCallRecord {
  readonly endpoint: string;
  readonly plaidRequestId: string | null;
  readonly plaidItemId: string | null;
  readonly httpStatus: number | null;
  readonly durationMs: number;
  readonly errorCode: string | null;
  readonly errorType: string | null;
}

/** Where call records are written. Injected so tests do not need a database. */
export interface PlaidCallRecorder {
  record(entry: PlaidCallRecord): void | Promise<void>;
}

/** No-op recorder that discards entries — for tests and one-off scripts. */
export const noopRecorder: PlaidCallRecorder = { record: () => undefined };

export interface PlaidCallContext {
  /** Ties the call to an item when investigating issues. */
  readonly plaidItemId?: string | null;
}

const BASE_PATH: Readonly<Record<Env['PLAID_ENV'], string>> = {
  sandbox: PlaidEnvironment.Sandbox,
  production: PlaidEnvironment.Production,
};

export class PlaidGateway {
  private readonly sdk: PlaidSdk;

  constructor(
    env: Pick<Env, 'PLAID_CLIENT_ID' | 'PLAID_SECRET' | 'PLAID_ENV'>,
    private readonly recorder: PlaidCallRecorder = noopRecorder,
    private readonly now: () => number = () => Date.now(),
  ) {
    this.sdk = new PlaidSdk({
      clientId: env.PLAID_CLIENT_ID,
      secret: env.PLAID_SECRET,
      environment: BASE_PATH[env.PLAID_ENV],
    });
  }

  /** The underlying SDK, for callers needing an endpoint we haven't wrapped yet. */
  get raw(): PlaidSdk {
    return this.sdk;
  }

  /**
   * Executes the call, records the outcome, and normalizes failures.
   *
   * Recording never breaks the call: if persisting the log fails, that must
   * not turn a successful call into an error.
   */
  async call<T>(
    endpoint: string,
    operation: (sdk: PlaidSdk) => Promise<T>,
    context: PlaidCallContext = {},
  ): Promise<T> {
    const startedAt = this.now();

    try {
      const result = await operation(this.sdk);
      await this.safeRecord({
        endpoint,
        plaidRequestId: extractRequestId(result),
        plaidItemId: context.plaidItemId ?? null,
        httpStatus: 200,
        durationMs: this.now() - startedAt,
        errorCode: null,
        errorType: null,
      });
      return result;
    } catch (error) {
      const info = parsePlaidError(error);
      await this.safeRecord({
        endpoint,
        plaidRequestId: info?.requestId ?? null,
        plaidItemId: context.plaidItemId ?? null,
        httpStatus: info?.httpStatus ?? null,
        durationMs: this.now() - startedAt,
        errorCode: info?.errorCode ?? null,
        errorType: info?.errorType ?? null,
      });
      throw new PlaidCallError(endpoint, info, error);
    }
  }

  private async safeRecord(entry: PlaidCallRecord): Promise<void> {
    try {
      await this.recorder.record(entry);
    } catch {
      // Losing the log is bad; losing the call because of the log is worse.
    }
  }
}
