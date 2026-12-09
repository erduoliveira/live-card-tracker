import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { createPlaidLinkSession } from 'react-native-plaid-link-sdk';
import type { LinkExit, LinkSuccess } from 'react-native-plaid-link-sdk';
import { cardsKey } from './cards';
import { useAuth } from './provider';

/**
 * Connect a card.
 *
 * Three steps, and the server handles the heavy lifting in each: it creates
 * the link_token (which carries the credit-card filter, webhook, and OAuth
 * config), and exchanges the public_token while importing the accounts. The
 * app only opens the Plaid screen and forwards the result.
 *
 * The `public_token` is never stored here: it lasts thirty minutes and is
 * used only for this exchange.
 */

export interface ConnectResult {
  /** Cards without a bank-reported limit: the UI prompts for them next. */
  readonly needingBankLimit: readonly string[];
  readonly importedCount: number;
  readonly skippedCount: number;
}

export type ConnectState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'preparing' }
  | { readonly kind: 'linking' }
  | { readonly kind: 'importing' }
  | { readonly kind: 'done'; readonly result: ConnectResult }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'failed'; readonly message: string };

interface ExchangeResponse {
  readonly itemId: string;
  readonly cards: readonly { readonly id: string }[];
  readonly skipped: readonly unknown[];
  readonly needingBankLimit: readonly string[];
}

export function useConnectCard() {
  const { client } = useAuth();
  const queryClient = useQueryClient();
  const [state, setState] = useState<ConnectState>({ kind: 'idle' });

  const connect = useCallback(async (): Promise<void> => {
    setState({ kind: 'preparing' });

    let linkToken: string;
    try {
      const response = await client.post<{ linkToken: string }>('/plaid/link-token', {
        platform: 'android',
      });
      linkToken = response.linkToken;
    } catch (error) {
      setState({ kind: 'failed', message: describe(error) });
      return;
    }

    try {
      // In v13 callbacks are passed when creating the session, and `open` only displays it.
      const session = await createPlaidLinkSession({
        token: linkToken,
        onEvent: () => undefined,

        onSuccess: (success: LinkSuccess) => {
          setState({ kind: 'importing' });
          void client
            .post<ExchangeResponse>('/plaid/exchange', {
              publicToken: success.publicToken,
              institutionId: success.metadata.institution?.id,
              linkSessionId: success.metadata.linkSessionId,
            })
            .then(async (imported) => {
              // Invalidate the whole list: a new card changes the home totals,
              // not just its own row.
              await queryClient.invalidateQueries({ queryKey: cardsKey });
              setState({
                kind: 'done',
                result: {
                  needingBankLimit: imported.needingBankLimit,
                  importedCount: imported.cards.length,
                  skippedCount: imported.skipped.length,
                },
              });
            })
            .catch((error: unknown) => {
              setState({ kind: 'failed', message: describe(error) });
            });
        },

        onExit: (exit: LinkExit) => {
          // Exiting without an error is cancellation, not failure: showing an
          // error message to someone who simply changed their mind would be noise.
          if (exit.error === null || exit.error === undefined) {
            setState({ kind: 'cancelled' });
            return;
          }
          setState({
            kind: 'failed',
            message:
              exit.error.displayMessage ??
              exit.error.errorMessage ??
              'Could not connect that bank.',
          });
        },
      });

      setState({ kind: 'linking' });
      await session.open();
    } catch (error) {
      setState({ kind: 'failed', message: describe(error) });
    }
  }, [client, queryClient]);

  const reset = useCallback(() => setState({ kind: 'idle' }), []);

  return { state, connect, reset };
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Could not connect that bank.';
}
