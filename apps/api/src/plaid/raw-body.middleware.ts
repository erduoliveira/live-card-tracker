import { json } from 'express';
import type { NextFunction, Request, Response } from 'express';

/**
 * Captures the raw request body before any JSON parsing.
 *
 * Webhook verification compares the SHA-256 of the exact bytes received against
 * what Plaid signed. Re-serializing the JSON changes whitespace and key order,
 * causing the hash check to fail — there is a test in
 * `webhook-verification.test.ts` proving exactly that. Hence this middleware,
 * applied only to the webhook route.
 */

interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

/** 1 MB is far larger than any Plaid webhook and limits abuse. */
const MAX_BODY = '1mb';

export function rawBodyJson() {
  const parser = json({
    limit: MAX_BODY,
    verify: (req: Request, _res: Response, buffer: Buffer) => {
      (req as RawBodyRequest).rawBody = Buffer.from(buffer);
    },
  });

  return (req: Request, res: Response, next: NextFunction): void => {
    parser(req, res, next);
  };
}
