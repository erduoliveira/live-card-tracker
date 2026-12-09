import Constants from 'expo-constants';
import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiClient, type Session, SignedOutError } from './client';

/**
 * Provides the authenticated session and API client to the entire app.
 *
 * Authentication state has three values rather than two: in addition to
 * "signed in" and "signed out", there is "restoring" while the saved session
 * is read from secure storage. Treating the unknown state as signed out would
 * flash the sign-in screen on every launch.
 */

interface AuthValue {
  readonly client: ApiClient;
  readonly session: Session | null;
  readonly restoring: boolean;
  signIn(session: Session): Promise<void>;
  signOut(): Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);

const ENV_KEY_BY_EXTRA: Record<'apiUrl' | 'googleWebClientId', string> = {
  apiUrl: 'EXPO_PUBLIC_API_URL',
  googleWebClientId: 'EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID',
};

function configValue(key: 'apiUrl' | 'googleWebClientId'): string {
  const extra = Constants.expoConfig?.extra as Record<string, unknown> | undefined;
  const value = extra?.[key];
  if (typeof value !== 'string' || value === '') {
    throw new Error(
      `Missing mobile config extra.${key}. Set ${ENV_KEY_BY_EXTRA[key]} in apps/mobile/.env (see apps/mobile/.env.example).`,
    );
  }
  return value;
}

export const API_URL = configValue('apiUrl');
export const GOOGLE_WEB_CLIENT_ID = configValue('googleWebClientId');

/**
 * Never retry authentication failures: the API client already attempted one
 * token refresh before giving up, so retrying would only delay returning to
 * the sign-in screen.
 */
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (failureCount, error) => !(error instanceof SignedOutError) && failureCount < 2,
      staleTime: 30_000,
    },
  },
});

export function AppProviders({ children }: { children: React.ReactNode }): React.JSX.Element {
  const client = useMemo(() => new ApiClient(API_URL), []);
  const [session, setSession] = useState<Session | null>(null);
  const [restoring, setRestoring] = useState(true);

  useEffect(() => {
    let alive = true;
    client.setSignedOutHandler(() => {
      if (alive) setSession(null);
      queryClient.clear();
    });
    void client.restore().then((restored) => {
      if (!alive) return;
      setSession(restored);
      setRestoring(false);
    });
    return () => {
      alive = false;
    };
  }, [client]);

  const value = useMemo<AuthValue>(
    () => ({
      client,
      session,
      restoring,
      signIn: async (next) => {
        await client.setSession(next);
        setSession(next);
      },
      signOut: async () => {
        await client.signOut();
        setSession(null);
        queryClient.clear();
      },
    }),
    [client, session, restoring],
  );

  return (
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
    </QueryClientProvider>
  );
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (value === null) {
    throw new Error('useAuth must be used inside AppProviders');
  }
  return value;
}
