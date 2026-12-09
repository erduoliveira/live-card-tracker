import { NotFoundException } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import {
  type TransactionsPage,
  cursorFrom,
  toTransactionView,
} from './transactions-view';

/** Per-page cap so a malformed request cannot scan years of history. */
const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 25;

export class TransactionsService {
  constructor(private readonly prisma: PrismaClient) {}

  /**
   * A card's transactions, from newest to oldest.
   *
   * Removed rows are excluded: the row stays in the database as evidence that a
   * pending transaction became posted, but showing it would count the expense
   * twice.
   */
  async listForCard(
    userId: string,
    cardId: string,
    options: { readonly limit?: number; readonly cursor?: string } = {},
  ): Promise<TransactionsPage> {
    const card = await this.prisma.account.findFirst({
      where: { id: cardId, userId },
      select: { id: true },
    });
    if (card === null) {
      throw new NotFoundException('Card not found.');
    }

    const limit = Math.min(MAX_LIMIT, Math.max(1, options.limit ?? DEFAULT_LIMIT));

    const rows = await this.prisma.transaction.findMany({
      where: { accountId: card.id, removedAt: null },
      // Including id in the sort keeps the cursor stable: without it, two
      // transactions on the same day could swap order between pages and one
      // would disappear from the list.
      orderBy: [{ date: 'desc' }, { id: 'desc' }],
      take: limit,
      ...(options.cursor === undefined
        ? {}
        : { cursor: { id: options.cursor }, skip: 1 }),
      select: {
        id: true,
        name: true,
        merchantName: true,
        logoUrl: true,
        amountCents: true,
        pending: true,
        date: true,
        datetime: true,
        authorizedDatetime: true,
        authorizedDate: true,
        personalFinanceCategory: true,
      },
    });

    return {
      transactions: rows.map(toTransactionView),
      nextCursor: cursorFrom(rows, limit),
    };
  }
}
