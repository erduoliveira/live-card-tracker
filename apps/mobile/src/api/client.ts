/**
 * The API client.
 *
 * Two responsibilities beyond fetching: persisting the session and
 * automatically refreshing the access token when it expires.
 *
 * Refreshing is designed never to fire multiple times in parallel. When a
 * screen opens, three requests go out together; if all three hit an expired
 * token and each refreshes on its own, two of them will present an already-
 * rotated refresh token — and the server treats refresh reuse as theft and
 * revokes ALL of the user's sessions. Hence there is a single in-flight
 * refresh shared by all callers.
 */

import * as SecureStore from 'expo-secure-store';

export interface Session {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly user: {
    readonly id: string;
    readonly email: string | null;
    readonly name: string | null;
    readonly timezone: string;
  };
}

const SESSION_KEY = 'session';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Stable API error code, when present — the app branches on this, not on the message text. */
    readonly kind?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Session ended: the app should return to the sign-in screen. */
export class SignedOutError extends Error {
  constructor() {
    super('Sign in again.');
    this.name = 'SignedOutError';
  }
}

export class ApiClient {
  private session: Session | null = null;
  private refreshing: Promise<Session> | null = null;
  private onSignedOut: (() => void) | null = null;

  constructor(private readonly baseUrl: string) {}

  /** Called when the session is permanently lost so navigation can react. */
  setSignedOutHandler(handler: () => void): void {
    this.onSignedOut = handler;
  }

  async restore(): Promise<Session | null> {
    try {
      const raw = await SecureStore.getItemAsync(SESSION_KEY);
      this.session = raw === null ? null : (JSON.parse(raw) as Session);
    } catch {
      // Corrupted or unavailable storage: treating as signed out is better
      // than failing to open the app.
      this.session = null;
    }
    return this.session;
  }

  async setSession(session: Session | null): Promise<void> {
    this.session = session;
    if (session === null) {
      await SecureStore.deleteItemAsync(SESSION_KEY).catch(() => undefined);
    } else {
      await SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(session)).catch(
        () => undefined,
      );
    }
  }

  get currentSession(): Session | null {
    return this.session;
  }

  /** Signs in with a Google ID token and persists the session. */
  async signInWithGoogle(idToken: string, timezone: string): Promise<Session> {
    const session = await this.request<Session>('/auth/google', {
      method: 'POST',
      body: { idToken, timezone },
      authenticated: false,
    });
    await this.setSession(session);
    return session;
  }

  async signOut(): Promise<void> {
    const refreshToken = this.session?.refreshToken;
    if (refreshToken !== undefined) {
      await this.request('/auth/sign-out', {
        method: 'POST',
        body: { refreshToken },
        authenticated: false,
      }).catch(() => undefined);
    }
    await this.setSession(null);
  }

  async get<T>(path: string): Promise<T> {
    return this.request<T>(path, { method: 'GET' });
  }

  async put<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>(path, { method: 'PUT', body });
  }

  async post<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>(path, { method: 'POST', body });
  }

  async delete<T>(path: string): Promise<T> {
    return this.request<T>(path, { method: 'DELETE' });
  }

  private async request<T>(
    path: string,
    options: {
      method: string;
      body?: unknown;
      authenticated?: boolean;
      retried?: boolean;
    },
  ): Promise<T> {
    const authenticated = options.authenticated !== false;

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authenticated && this.session !== null) {
      headers['Authorization'] = `Bearer ${this.session.accessToken}`;
    }

    const response = await fetch(`${this.baseUrl}${path}`, {
      method: options.method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });

    // Expired token: refresh once and retry. `retried` prevents a loop when
    // the refresh returns a token the server also rejects.
    if (response.status === 401 && authenticated && options.retried !== true) {
      await this.refreshSession();
      return this.request<T>(path, { ...options, retried: true });
    }

    if (response.status === 401 && authenticated) {
      await this.setSession(null);
      this.onSignedOut?.();
      throw new SignedOutError();
    }

    const text = await response.text();
    const payload: unknown = text === '' ? null : safeJson(text);

    if (!response.ok) {
      throw new ApiError(response.status, messageFrom(payload, response.status), kindFrom(payload));
    }

    return payload as T;
  }

  /**
   * One refresh at a time.
   *
   * Without this, parallel requests with an expired token would each refresh
   * independently, and the losers would present an already-rotated refresh
   * token — which the server treats as theft and answers by revoking all
   * sessions.
   */
  private async refreshSession(): Promise<Session> {
    if (this.refreshing !== null) return this.refreshing;

    const refreshToken = this.session?.refreshToken;
    if (refreshToken === undefined) {
      await this.setSession(null);
      this.onSignedOut?.();
      throw new SignedOutError();
    }

    this.refreshing = (async () => {
      try {
        const session = await this.request<Session>('/auth/refresh', {
          method: 'POST',
          body: { refreshToken },
          authenticated: false,
        });
        await this.setSession(session);
        return session;
      } catch (error) {
        await this.setSession(null);
        this.onSignedOut?.();
        throw error instanceof ApiError ? new SignedOutError() : error;
      } finally {
        this.refreshing = null;
      }
    })();

    return this.refreshing;
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return { message: text };
  }
}

function messageFrom(payload: unknown, status: number): string {
  if (typeof payload === 'object' && payload !== null) {
    const message = (payload as { message?: unknown }).message;
    if (typeof message === 'string') return message;
    if (Array.isArray(message)) return message.join(', ');
  }
  return `Request failed (${status}).`;
}

function kindFrom(payload: unknown): string | undefined {
  if (typeof payload === 'object' && payload !== null) {
    const kind = (payload as { kind?: unknown }).kind;
    if (typeof kind === 'string') return kind;
  }
  return undefined;
}
