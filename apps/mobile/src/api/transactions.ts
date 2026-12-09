import { useInfiniteQuery } from '@tanstack/react-query';
import { useAuth } from './provider';

export interface Transaction {
  readonly id: string;
  readonly name: string;
  readonly initial: string;
  readonly logoUrl: string | null;
  readonly amountCents: number;
  readonly display: { readonly amount: string };
  readonly isCredit: boolean;
  /** Null for purchases. Older servers don't send it. */
  readonly creditLabel?: 'Refund' | 'Payment' | null;
  readonly pending: boolean;
  readonly date: string;
  readonly occurredAt: string | null;
  readonly hasTime: boolean;
}

export interface TransactionsPage {
  readonly transactions: readonly Transaction[];
  readonly nextCursor: string | null;
}

export function useTransactions(cardId: string, limit = 25) {
  const { client, session } = useAuth();

  return useInfiniteQuery({
    queryKey: ['transactions', cardId, limit] as const,
    enabled: session !== null,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => {
      const query = new URLSearchParams({ limit: String(limit) });
      if (pageParam !== undefined) query.set('cursor', pageParam);
      return client.get<TransactionsPage>(`/cards/${cardId}/transactions?${query.toString()}`);
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

/**
 * "Today", "Yesterday", or the short date in the device's time zone.
 *
 * Does not show time: the first connected bank returned a null `datetime` on
 * every transaction, and fabricating a time would be lying. When the bank
 * provides one, `hasTime` enables the exception.
 */
export function describeWhen(transaction: Transaction): string {
  const day = new Date(`${transaction.date}T12:00:00`);
  const today = new Date();
  const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((dayStart(today) - dayStart(day)) / 86_400_000);

  const label =
    diffDays === 0 ? 'Today' : diffDays === 1 ? 'Yesterday' : formatShortDate(day, today);

  if (!transaction.hasTime || transaction.occurredAt === null) return label;

  const time = new Date(transaction.occurredAt).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
  return `${label}, ${time}`;
}

function formatShortDate(day: Date, today: Date): string {
  const sameYear = day.getFullYear() === today.getFullYear();
  return day.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}
