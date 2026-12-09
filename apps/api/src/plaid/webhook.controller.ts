import { Controller, Headers, HttpCode, Logger, Post, Req } from '@nestjs/common';
import { ApiExcludeEndpoint } from '@nestjs/swagger';
import type { Request } from 'express';
import { WebhookIntakeService } from './webhook-intake.service';
import { VERIFICATION_HEADER } from './webhook-verification';

/**
 * Where Plaid delivers webhooks.
 *
 * Two rules shape this endpoint:
 *
 *  1. **Raw body.** The signed hash is over the exact bytes received. If Nest
 *     parses and something re-serializes it, whitespace and key order change
 *     and verification fails on everything. That is why the middleware stores
 *     `rawBody`, which is what gets passed to verification.
 *  2. **Respond fast.** Plaid gives up if we take too long. The endpoint only
 *     records the event and answers 200; the worker queues and processes it.
 */

interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

@Controller('plaid/webhook')
export class PlaidWebhookController {
  private readonly logger = new Logger('plaid-webhook');

  constructor(private readonly intake: WebhookIntakeService) {}

  @Post()
  @HttpCode(200)
  @ApiExcludeEndpoint()
  async receive(
    @Req() request: RawBodyRequest,
    @Headers(VERIFICATION_HEADER) verification: string | undefined,
  ): Promise<{ received: true }> {
    const rawBody = request.rawBody ?? Buffer.alloc(0);

    const outcome = await this.intake.receive(rawBody, verification);

    if (outcome.kind === 'rejected') {
      // Return 200 anyway, on purpose: returning 4xx would make Plaid retry
      // with backoff an event that will never be accepted. The event is still
      // recorded with `verification_ok = false` for auditing.
      this.logger.warn(`webhook rejected: ${outcome.reason}`);
    } else if (outcome.kind === 'recorded') {
      this.logger.log(`webhook ${outcome.webhookCode} recorded (${outcome.eventId})`);
    }

    return { received: true };
  }
}
