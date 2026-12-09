import type { PrismaClient } from '@prisma/client';
import type { PlaidCallRecord, PlaidCallRecorder } from './plaid.client';

/**
 * Persists the call log into `plaid_api_calls`.
 *
 * Kept separate from `PlaidGateway` because the gateway is tested without a
 * database: the contract is the interface, and this is just the persistence
 * implementation.
 */
export class PrismaPlaidCallRecorder implements PlaidCallRecorder {
  constructor(private readonly prisma: PrismaClient) {}

  async record(entry: PlaidCallRecord): Promise<void> {
    await this.prisma.plaidApiCall.create({
      data: {
        endpoint: entry.endpoint,
        plaidRequestId: entry.plaidRequestId,
        plaidItemId: entry.plaidItemId,
        httpStatus: entry.httpStatus,
        durationMs: entry.durationMs,
        errorCode: entry.errorCode,
        errorType: entry.errorType,
      },
    });
  }
}
