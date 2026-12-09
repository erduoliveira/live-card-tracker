import type { PrismaClient } from '@prisma/client';
import type { JWK } from 'jose';
import type { PlaidGateway } from './plaid.client';
import { actionFor, parseWebhookEnvelope } from './webhook-payload';
import { type KeyFetcher, cachedKeyFetcher, verifyWebhook } from './webhook-verification';

/**
 * Webhook intake: verify and record.
 *
 * Nothing is processed or queued here. Plaid has a short timeout, so the
 * request path does the minimum; a `pending` row tied to one of our items is
 * the handoff, and the worker turns it into a job (see webhook-outbox.ts).
 */

export type IntakeOutcome =
  | { readonly kind: 'rejected'; readonly reason: string }
  | { readonly kind: 'ignored'; readonly why: string }
  | {
      readonly kind: 'recorded';
      readonly eventId: string;
      readonly webhookCode: string;
    };

export class WebhookIntakeService {
  private readonly fetchKey: KeyFetcher;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly plaid: PlaidGateway,
  ) {
    this.fetchKey = cachedKeyFetcher(async (keyId) => {
      const response = await this.plaid.call('/webhook_verification_key/get', (sdk) =>
        sdk.webhook.getVerificationKey({ key_id: keyId } as never),
      );
      return (response.key ?? null) as JWK | null;
    });
  }

  async receive(rawBody: Buffer, verificationHeader: string | undefined): Promise<IntakeOutcome> {
    const verification = await verifyWebhook(verificationHeader, rawBody, {
      fetchKey: this.fetchKey,
    });

    let payload: unknown = null;
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      payload = null;
    }

    const envelope = payload === null ? null : parseWebhookEnvelope(payload);

    // Even rejected requests are persisted as an audit trail of who has been
    // hitting the webhook URL.
    const event = await this.prisma.plaidWebhookEvent.create({
      data: {
        plaidItemId: envelope?.itemId ?? null,
        webhookType: envelope?.webhookType ?? 'UNKNOWN',
        webhookCode: envelope?.webhookCode ?? 'UNKNOWN',
        payload: (payload ?? {}) as object,
        verificationOk: verification.ok,
        status: verification.ok ? 'pending' : 'rejected',
      },
    });

    if (!verification.ok) {
      return { kind: 'rejected', reason: verification.reason };
    }
    if (envelope === null) {
      await this.prisma.plaidWebhookEvent.update({
        where: { id: event.id },
        data: { status: 'rejected', lastError: 'body is not a Plaid webhook' },
      });
      return { kind: 'rejected', reason: 'malformed_payload' };
    }

    const action = actionFor(envelope);
    if (action.kind === 'ignore') {
      await this.prisma.plaidWebhookEvent.update({
        where: { id: event.id },
        data: { status: 'processed', processedAt: new Date(), lastError: action.why },
      });
      return { kind: 'ignored', why: action.why };
    }

    // Links the event to our item when it belongs to us.
    const item =
      envelope.itemId === null
        ? null
        : await this.prisma.plaidItem.findUnique({
            where: { plaidItemId: envelope.itemId },
            select: { id: true },
          });

    if (item !== null) {
      await this.prisma.plaidWebhookEvent.update({
        where: { id: event.id },
        data: { itemId: item.id },
      });
    } else {
      await this.prisma.plaidWebhookEvent.update({
        where: { id: event.id },
        data: { status: 'processed', processedAt: new Date(), lastError: 'unknown item' },
      });
      return { kind: 'ignored', why: 'unknown item' };
    }

    if (action.kind === 'item_status') {
      // Item state is immediate and cheap: the user has to see "reconnect" the
      // next time they open the app, not a worker cycle later.
      await this.prisma.plaidItem.update({
        where: { id: item.id },
        data: { status: action.status },
      });
      await this.prisma.plaidWebhookEvent.update({
        where: { id: event.id },
        data: { status: 'processed', processedAt: new Date() },
      });
    }
    // Sync actions stay `pending`: the worker's outbox picks them up.

    return { kind: 'recorded', eventId: event.id, webhookCode: envelope.webhookCode };
  }
}
