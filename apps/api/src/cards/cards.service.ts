import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import {
  type Cents,
  cents,
  computePortfolioTotals,
  formatPortfolioSubtitle,
  validateMyLimit,
} from '@ret/shared';
import { computeUsageForRow, pendingSumFromAggregate, resolveLimitForRow } from './card-mapper';
import {
  type CardRow,
  type CardView,
  type PortfolioView,
  toCardView,
  toPortfolioView,
} from './cards-view';

/**
 * The two user-defined values: the bank limit when Plaid doesn't report it,
 * and "my limit".
 *
 * The first is no longer an edge case: when Plaid omits `balances.limit`, the
 * app prompts right after connecting, within the same flow. That's why it
 * lives here instead of being buried in a settings screen.
 */

/** What fits on the card's colour strip next to the last four digits. */
export const NICKNAME_MAX_LENGTH = 24;

export class CardsService {
  constructor(private readonly prisma: PrismaClient) {}

  /**
   * The entire home screen: all cards with derived values, plus portfolio totals.
   *
   * Pending sums come from a single `groupBy` instead of one query per card —
   * with ten cards, the difference between one query and eleven is noticeable
   * on the first screen the user opens.
   */
  async list(userId: string): Promise<{
    readonly cards: readonly CardView[];
    readonly portfolio: PortfolioView;
  }> {
    const rows = await this.prisma.account.findMany({
      where: { userId, archivedAt: null },
      orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }],
      include: { item: { select: { institutionName: true, status: true } } },
    });

    const pendingByAccount = new Map<string, bigint>();
    if (rows.length > 0) {
      const sums = await this.prisma.transaction.groupBy({
        by: ['accountId'],
        where: {
          accountId: { in: rows.map((r) => r.id) },
          pending: true,
          removedAt: null,
        },
        _sum: { amountCents: true },
      });
      for (const sum of sums) {
        if (sum._sum.amountCents !== null) pendingByAccount.set(sum.accountId, sum._sum.amountCents);
      }
    }

    const results = rows.map((row) =>
      computeUsageForRow(row, pendingSumFromAggregate(pendingByAccount.get(row.id))),
    );

    const totals = computePortfolioTotals(results);

    const cards = rows.map((row, index) =>
      toCardView(row as unknown as CardRow, results[index] as never),
    );

    return {
      cards,
      portfolio: toPortfolioView(totals, formatPortfolioSubtitle(totals), cards),
    };
  }

  /**
   * Saves the manually entered bank limit.
   *
   * Only takes effect when Plaid reported nothing: `resolveLimitForRow`
   * prefers bank data, and that is intentional — if the institution starts
   * reporting a limit later, a value typed months ago must yield.
   */
  async setBankLimit(userId: string, cardId: string, valueCents: number): Promise<void> {
    const card = await this.requireCard(userId, cardId);

    if (!Number.isSafeInteger(valueCents) || valueCents <= 0) {
      throw new BadRequestException('Enter an amount greater than zero.');
    }

    await this.prisma.account.update({
      where: { id: card.id },
      data: { bankLimitManualCents: BigInt(valueCents), limitSource: 'manual' },
    });
  }

  /**
   * Sets the self-imposed limit, validating it against the bank limit.
   *
   * The audit record is written in the same transaction: users will want to
   * know why the bar changed color, and without history the only answer is a
   * shrug.
   */
  async setMyLimit(userId: string, cardId: string, valueCents: number): Promise<void> {
    const card = await this.requireCard(userId, cardId);
    const { bankLimitCents } = resolveLimitForRow(card);

    let amount: Cents;
    try {
      amount = cents(valueCents);
    } catch {
      throw new BadRequestException('Enter a valid amount.');
    }

    const validation = validateMyLimit(amount, bankLimitCents);
    if (!validation.ok) {
      throw new BadRequestException(validation.message);
    }

    await this.prisma.$transaction([
      this.prisma.myLimitChange.create({
        data: {
          userId,
          accountId: card.id,
          fromCents: card.myLimitCents,
          toCents: BigInt(amount),
        },
      }),
      this.prisma.account.update({
        where: { id: card.id },
        data: { myLimitCents: BigInt(amount) },
      }),
    ]);
  }

  /** Removes the self-imposed limit: the bar goes back to using the bank limit. */
  async clearMyLimit(userId: string, cardId: string): Promise<void> {
    const card = await this.requireCard(userId, cardId);
    if (card.myLimitCents === null) return;

    await this.prisma.$transaction([
      this.prisma.myLimitChange.create({
        data: { userId, accountId: card.id, fromCents: card.myLimitCents, toCents: null },
      }),
      this.prisma.account.update({
        where: { id: card.id },
        data: { myLimitCents: null },
      }),
    ]);
  }

  /** Card nickname — "Personal", "Travel". Plaid does not provide this. */
  async setNickname(userId: string, cardId: string, nickname: string): Promise<void> {
    const card = await this.requireCard(userId, cardId);
    const trimmed = nickname.trim();
    if (trimmed === '') {
      throw new BadRequestException('Enter a name for this card.');
    }
    await this.prisma.account.update({
      where: { id: card.id },
      data: { nickname: trimmed.slice(0, NICKNAME_MAX_LENGTH) },
    });
  }

  /** Back to the bank's name. */
  async clearNickname(userId: string, cardId: string): Promise<void> {
    const card = await this.requireCard(userId, cardId);
    await this.prisma.account.update({ where: { id: card.id }, data: { nickname: null } });
  }

  private async requireCard(userId: string, cardId: string) {
    const card = await this.prisma.account.findFirst({
      where: { id: cardId, userId, archivedAt: null },
      select: {
        id: true,
        bankLimitPlaidCents: true,
        bankLimitManualCents: true,
        balanceCurrentCents: true,
        balanceAvailableCents: true,
        myLimitCents: true,
      },
    });
    if (card === null) {
      throw new NotFoundException('Card not found.');
    }
    return card;
  }
}
