import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Band, CardColor, LimitSource, UsageTag } from '@ret/shared';
import { useAuth } from './provider';

/**
 * Card data.
 *
 * Types mirror what the API returns, and everything derived — used amount,
 * limit in force, remaining, band — comes precomputed from there. The app
 * deliberately never recalculates any of this: if it did, two versions of the
 * app could display different numbers for the same card.
 */

export interface CardSource {
  readonly plaidLimitCents: number | null;
  readonly plaidCurrentCents: number | null;
  readonly plaidAvailableCents: number | null;
  readonly manualLimitCents: number | null;
  readonly limitSource: LimitSource | null;
  readonly isoCurrencyCode: string | null;
  readonly balanceLastUpdatedAt: string | null;
  readonly balanceFetchedAt: string | null;
}

export interface Card {
  readonly id: string;
  readonly name: string;
  /** The bank's own name; differs from `name` once the user renames. */
  readonly bankName: string;
  readonly hasNickname: boolean;
  /** "Visa •••• 4472". */
  readonly subtitle: string | null;
  readonly color: CardColor;
  readonly tag: UsageTag | null;
  readonly mask: string | null;
  readonly institutionName: string | null;
  readonly status: 'ok' | 'needs_bank_limit' | 'needs_balance';
  readonly needsReconnect: boolean;
  readonly usedCents: number | null;
  readonly effectiveLimitCents: number | null;
  readonly remainingCents: number | null;
  readonly overByCents: number | null;
  readonly barRatio: number | null;
  readonly band: Band | null;
  readonly bandLabel: string | null;
  readonly limitInForce: 'my_limit' | 'bank_limit' | null;
  readonly myLimitCents: number | null;
  readonly bankLimitView: {
    readonly bankLimitCents: number;
    readonly usedRatioOfBank: number;
    readonly myLimitMarkerRatio: number;
    readonly bankRemainingCents: number;
  } | null;
  readonly display: {
    readonly used: string | null;
    readonly effectiveLimit: string | null;
    readonly effectiveLimitCompact: string | null;
    readonly remaining: string | null;
  };
  readonly source: CardSource;
}

export interface Portfolio {
  readonly totalUsedCents: number;
  readonly totalEffectiveLimitCents: number;
  readonly barRatio: number;
  readonly cardCount: number;
  readonly usingMyLimitCount: number;
  readonly needsAttentionCount: number;
  readonly segments: readonly {
    readonly cardId: string;
    readonly ratio: number;
    readonly color: string;
  }[];
  readonly display: {
    readonly used: string;
    readonly total: string;
    readonly totalCompact: string;
    readonly remaining: string;
    readonly subtitle: string;
  };
}

export interface CardsResponse {
  readonly cards: readonly Card[];
  readonly portfolio: Portfolio;
}

export const cardsKey = ['cards'] as const;

export function useCards() {
  const { client, session } = useAuth();
  return useQuery({
    queryKey: cardsKey,
    queryFn: () => client.get<CardsResponse>('/cards'),
    enabled: session !== null,
  });
}

/** One card from the already-loaded list. Avoids a second request on the detail screen. */
export function useCard(cardId: string): Card | undefined {
  const { data } = useCards();
  return data?.cards.find((card) => card.id === cardId);
}

/**
 * Every mutation invalidates the whole list instead of patching the cache.
 *
 * Changing "my limit" affects the used amount, band, remaining credit, and
 * home totals — patching by hand would mean recalculating on the client
 * exactly what the server already computes, which is how the two drift apart.
 */
function useCardMutation<T>(run: (client: ReturnType<typeof useAuth>['client'], input: T) => Promise<unknown>) {
  const { client } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: T) => run(client, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: cardsKey }),
  });
}

export function useSetMyLimit() {
  return useCardMutation<{ cardId: string; amountCents: number }>((client, { cardId, amountCents }) =>
    client.put(`/cards/${cardId}/my-limit`, { amountCents }),
  );
}

export function useClearMyLimit() {
  return useCardMutation<{ cardId: string }>((client, { cardId }) =>
    client.delete(`/cards/${cardId}/my-limit`),
  );
}

export function useSetBankLimit() {
  return useCardMutation<{ cardId: string; amountCents: number }>((client, { cardId, amountCents }) =>
    client.put(`/cards/${cardId}/bank-limit`, { amountCents }),
  );
}

export function useSetNickname() {
  return useCardMutation<{ cardId: string; nickname: string }>((client, { cardId, nickname }) =>
    client.put(`/cards/${cardId}/nickname`, { nickname }),
  );
}

export function useClearNickname() {
  return useCardMutation<{ cardId: string }>((client, { cardId }) =>
    client.delete(`/cards/${cardId}/nickname`),
  );
}

/** Archives the card; the last card of a bank connection also ends it at Plaid. */
export function useRemoveCard() {
  return useCardMutation<{ cardId: string }>((client, { cardId }) =>
    client.delete(`/cards/${cardId}`),
  );
}
