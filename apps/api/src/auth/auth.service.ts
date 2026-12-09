import { UnauthorizedException } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '../config/env';
import {
  type GoogleIdentity,
  type JwksResolver,
  parseAudiences,
  verifyGoogleIdToken,
} from './google-identity';
import {
  ACCESS_TTL_SECONDS,
  createRefreshToken,
  hashRefreshToken,
  issueAccessToken,
  refreshExpiryFrom,
} from './tokens';

/**
 * Google Sign-In and session lifecycle.
 *
 * The refresh design is what matters here: **every refresh rotates**. The
 * spent token is revoked and a new one is issued. That gives us a property
 * worth the effort — if a spent refresh token shows up again, there are only
 * two explanations, and both require the same reaction: either it was stolen,
 * or the client is confused. In both cases we revoke ALL of the user's
 * sessions, because there is no way to tell which side is legitimate.
 */

export interface AuthSession {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresInSeconds: number;
  readonly user: {
    readonly id: string;
    readonly email: string | null;
    readonly name: string | null;
    readonly timezone: string;
  };
}

export class AuthService {
  private readonly audiences: readonly string[];

  constructor(
    private readonly prisma: PrismaClient,
    private readonly env: Env,
    private readonly jwks: JwksResolver,
  ) {
    this.audiences = parseAudiences(env.GOOGLE_CLIENT_IDS);
  }

  /** Exchanges a Google ID token for one of our sessions. */
  async signInWithGoogle(
    idToken: string,
    context: { readonly userAgent?: string | null; readonly timezone?: string | null } = {},
  ): Promise<AuthSession> {
    const verified = await verifyGoogleIdToken(idToken, {
      audiences: this.audiences,
      jwks: this.jwks,
    });

    if (!verified.ok) {
      // The message intentionally hides the reason: telling someone probing the
      // endpoint "wrong audience" reveals how the system works. Log details instead.
      throw new UnauthorizedException('Google sign-in failed.');
    }

    const user = await this.upsertUser(verified.identity, context.timezone ?? null);
    return this.startSession(user, context.userAgent ?? null);
  }

  /**
   * Refreshes the session, rotating the refresh token.
   *
   * Reusing an already-revoked token ends all sessions for that user.
   */
  async refresh(refreshToken: string, userAgent: string | null): Promise<AuthSession> {
    const hash = hashRefreshToken(refreshToken);
    const session = await this.prisma.session.findUnique({
      where: { refreshTokenHash: hash },
      include: { user: true },
    });

    if (session === null) {
      throw new UnauthorizedException('Session expired. Sign in again.');
    }

    const now = new Date();

    if (session.revokedAt !== null) {
      // A spent token reappearing: either it was stolen or the client retried.
      // We can't tell which side is legitimate, so nobody continues.
      await this.revokeAllFor(session.userId, 'refresh_reuse_detected');
      throw new UnauthorizedException('Session expired. Sign in again.');
    }

    if (session.expiresAt <= now) {
      await this.revoke(session.id, 'expired');
      throw new UnauthorizedException('Session expired. Sign in again.');
    }

    if (session.user.deletedAt !== null) {
      await this.revokeAllFor(session.userId, 'user_deleted');
      throw new UnauthorizedException('Session expired. Sign in again.');
    }

    await this.revoke(session.id, 'rotated');
    return this.startSession(session.user, userAgent);
  }

  /** Ends a single session. Idempotent: signing out twice is not an error. */
  async signOut(refreshToken: string): Promise<void> {
    const session = await this.prisma.session.findUnique({
      where: { refreshTokenHash: hashRefreshToken(refreshToken) },
      select: { id: true, revokedAt: true },
    });
    if (session === null || session.revokedAt !== null) return;
    await this.revoke(session.id, 'signed_out');
  }

  /** Ends all sessions for the user — "sign out of all devices". */
  async signOutEverywhere(userId: string): Promise<void> {
    await this.revokeAllFor(userId, 'signed_out_everywhere');
  }

  /**
   * Finds or creates the user by Google's `sub`.
   *
   * `sub` is the identity, never email: emails change owners, and matching by
   * email would let someone with a recycled address inherit the account.
   * Name and email are refreshed on every sign-in because they can change in Google.
   */
  private async upsertUser(identity: GoogleIdentity, timezone: string | null) {
    return this.prisma.user.upsert({
      where: { googleSub: identity.sub },
      create: {
        googleSub: identity.sub,
        email: identity.email,
        name: identity.name,
        ...(timezone === null ? {} : { timezone }),
      },
      update: {
        email: identity.email,
        name: identity.name,
        deletedAt: null,
      },
    });
  }

  private async startSession(
    user: { id: string; email: string | null; name: string | null; timezone: string },
    userAgent: string | null,
  ): Promise<AuthSession> {
    const { token, hash } = createRefreshToken();

    const session = await this.prisma.session.create({
      data: {
        userId: user.id,
        refreshTokenHash: hash,
        expiresAt: refreshExpiryFrom(new Date()),
        userAgent: userAgent === null ? null : userAgent.slice(0, 300),
      },
    });

    const accessToken = await issueAccessToken(
      { userId: user.id, sessionId: session.id },
      this.env.JWT_ACCESS_SECRET,
    );

    return {
      accessToken,
      refreshToken: token,
      expiresInSeconds: ACCESS_TTL_SECONDS,
      user: { id: user.id, email: user.email, name: user.name, timezone: user.timezone },
    };
  }

  private async revoke(sessionId: string, reason: string): Promise<void> {
    await this.prisma.session.update({
      where: { id: sessionId },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
  }

  private async revokeAllFor(userId: string, reason: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
  }

  /** Used by the guard: is this session still active? */
  async sessionIsLive(sessionId: string): Promise<boolean> {
    const session = await this.prisma.session.findUnique({
      where: { id: sessionId },
      select: { revokedAt: true, expiresAt: true },
    });
    return session !== null && session.revokedAt === null && session.expiresAt > new Date();
  }
}
