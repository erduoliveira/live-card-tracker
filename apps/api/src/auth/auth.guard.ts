import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
  createParamDecorator,
} from '@nestjs/common';
import type { Request } from 'express';
import type { Env } from '../config/env';
import { ENV } from '../config/env.token';
import { AuthService } from './auth.service';
import { bearerFrom, verifyAccessToken } from './tokens';

/**
 * The auth guard.
 *
 * Two checks, and the second is what makes revocation meaningful: the access
 * token signature proves it is ours and unexpired, but an access token issued
 * minutes before sign-out would otherwise remain valid until expiry. Checking
 * that the session is still live closes that window.
 *
 * The cost is one lookup per request. Worth it: a 15-minute window for a
 * stolen token is exactly what nobody wants to explain later.
 */

export interface AuthenticatedRequest extends Request {
  auth?: { readonly userId: string; readonly sessionId: string };
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly auth: AuthService,
    // Inject by token, not by type: `Env` is an interface and disappears at runtime.
    @Inject(ENV) private readonly env: Env,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();

    const token = bearerFrom(request.headers as Record<string, unknown>);
    if (token === null) {
      throw new UnauthorizedException('Sign in to continue.');
    }

    const verified = await verifyAccessToken(token, this.env.JWT_ACCESS_SECRET);
    if (!verified.ok) {
      // `expired` is the only case where the app should refresh instead of
      // making the user sign in again, so it is distinguished in the message.
      throw new UnauthorizedException(
        verified.reason === 'expired' ? 'Access token expired.' : 'Sign in to continue.',
      );
    }

    if (!(await this.auth.sessionIsLive(verified.claims.sessionId))) {
      throw new UnauthorizedException('Sign in to continue.');
    }

    request.auth = verified.claims;
    return true;
  }
}

/** The authenticated user, attached to the request by the guard. */
export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext) => {
  const request = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
  if (request.auth === undefined) {
    // Reaching here means a route is missing the guard. That's our bug, not a
    // client error — staying silent would leave an unowned route.
    throw new UnauthorizedException('Sign in to continue.');
  }
  return request.auth.userId;
});
