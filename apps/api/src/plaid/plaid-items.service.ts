import { NotFoundException } from '@nestjs/common';
import { nextColorIndex } from '@ret/shared';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '../config/env';
import { decryptToken, encryptToken } from '../crypto/token-cipher';
import {
  type MappedCreditCard,
  type SkippedAccount,
  selectCreditCards,
} from './account-mapper';
import { reconcileAccounts } from './account-matcher';
import { PlaidCallError, itemStatusForError } from './plaid-error';
import { planLinkToken } from './link-token';
import type { PlaidGateway } from './plaid.client';

/**
 * Connect banks and read cards.
 *
 * Decision logic lives in pure modules (`link-token`, `account-mapper`,
 * `account-matcher`); this service only handles orchestration: calling Plaid,
 * encrypting the token, and persisting to the database.
 */

export interface LinkTokenResult {
  readonly linkToken: string;
  readonly expiration: string | null;
}

export interface SyncAccountsResult {
  readonly itemId: string;
  readonly institutionName: string | null;
  readonly cards: readonly { readonly id: string; readonly isNew: boolean }[];
  readonly skipped: readonly SkippedAccount[];
  /**
   * OUR internal IDs of cards whose bank did not provide a credit limit.
   * Internal rather than Plaid IDs on purpose: the client uses them to
   * navigate to the screen that asks the user for the limit.
   */
  readonly needingBankLimit: readonly string[];
}

export class PlaidItemsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly plaid: PlaidGateway,
    private readonly env: Env,
  ) {}

  /**
   * Token for the app to open Link. Without `itemId` it is a new connection;
   * with `itemId` it is update mode, to reconnect an item that requires login
   * again.
   */
  async createLinkToken(
    userId: string,
    options: {
      readonly platform?: 'web' | 'ios' | 'android' | null;
      readonly itemId?: string | null;
    } = {},
  ): Promise<LinkTokenResult> {
    const item =
      options.itemId === null || options.itemId === undefined
        ? null
        : await this.requireItem(userId, options.itemId);

    const plan = planLinkToken(this.env, {
      userId,
      accessToken: item === null ? null : this.accessTokenOf(item),
      platform: options.platform ?? null,
    });

    const response = await this.plaid.call(
      '/link/token/create',
      (sdk) => sdk.link.createToken(plan as never),
      { plaidItemId: item?.plaidItemId ?? null },
    );

    await this.prisma.linkSession.create({
      data: {
        userId,
        requestId: response.request_id ?? null,
        mode: item === null ? 'create' : 'update',
        institutionId: item?.institutionId ?? null,
      },
    });

    return {
      linkToken: response.link_token,
      expiration: response.expiration ?? null,
    };
  }

  /**
   * Exchanges the `public_token` from `onSuccess` for an `access_token` and
   * fetches the accounts.
   *
   * The `public_token` is never persisted: it is valid for 30 minutes and only
   * used for this exchange.
   */
  async exchangePublicToken(
    userId: string,
    publicToken: string,
    meta: { readonly institutionId?: string | null; readonly linkSessionId?: string | null } = {},
  ): Promise<SyncAccountsResult> {
    const exchange = await this.plaid.call('/item/public_token/exchange', (sdk) =>
      sdk.item.exchangePublicToken({ public_token: publicToken }),
    );

    const institution =
      meta.institutionId === null || meta.institutionId === undefined
        ? null
        : await this.fetchInstitution(meta.institutionId);

    const item = await this.prisma.plaidItem.upsert({
      where: { plaidItemId: exchange.item_id },
      create: {
        userId,
        plaidItemId: exchange.item_id,
        // Ciphertext is bound to item_id, so it cannot be transplanted to another row.
        accessTokenCiphertext: encryptToken(
          exchange.access_token,
          this.env.TOKEN_ENCRYPTION_KEY,
          exchange.item_id,
        ),
        institutionId: meta.institutionId ?? 'unknown',
        institutionName: institution?.name ?? null,
        institutionLogo: institution?.logo ?? null,
        institutionColor: institution?.primaryColor ?? null,
        status: 'active',
      },
      update: {
        // Reconnection: new token, and any previous error no longer applies.
        accessTokenCiphertext: encryptToken(
          exchange.access_token,
          this.env.TOKEN_ENCRYPTION_KEY,
          exchange.item_id,
        ),
        status: 'active',
        errorCode: null,
        errorType: null,
        errorMessage: null,
        removedAt: null,
      },
    });

    if (meta.linkSessionId !== null && meta.linkSessionId !== undefined) {
      await this.prisma.linkSession.updateMany({
        where: { userId, linkSessionId: null, status: 'started' },
        data: { linkSessionId: meta.linkSessionId, status: 'completed', completedAt: new Date() },
      });
    }

    const result = await this.syncAccounts(userId, item.id);

    // The first /transactions/sync is not left to a webhook: Plaid only starts
    // sending SYNC_UPDATES_AVAILABLE after it ran once. The worker picks up
    // every active item with no successful sync yet (see webhook-outbox.ts),
    // so nothing here has to reach the queue.

    return result;
  }

  /** Re-fetches the item's accounts and saves them. Idempotent. */
  async syncAccounts(userId: string, itemId: string): Promise<SyncAccountsResult> {
    const item = await this.requireItem(userId, itemId);

    const response = await this.plaid.call(
      '/accounts/get',
      (sdk) => sdk.accounts.get({ access_token: this.accessTokenOf(item) }),
      { plaidItemId: item.plaidItemId },
    );

    const { cards, skipped } = selectCreditCards(response.accounts ?? []);

    const existing = await this.prisma.account.findMany({
      where: { itemId: item.id },
      select: {
        id: true,
        plaidAccountId: true,
        persistentAccountId: true,
        mask: true,
        subtype: true,
      },
    });

    const plan = reconcileAccounts(existing, cards);

    // Colours in use across ALL the user's active cards, not just this item:
    // a second bank shouldn't start over at the first colour.
    const colorsInUse = (
      await this.prisma.account.findMany({
        where: { userId, archivedAt: null },
        select: { colorIndex: true },
      })
    ).map((a) => a.colorIndex);

    const written: { id: string; isNew: boolean; plaidAccountId: string }[] = [];

    // Single transaction: either the entire read is saved or none of it is. A
    // partial read would leave the home screen summing one card's limit with
    // another's used amount.
    await this.prisma.$transaction(async (tx) => {
      for (const { match, incoming } of plan.updates) {
        await tx.account.update({
          where: { id: match.existing.id },
          data: this.accountData(incoming),
        });
        written.push({
          id: match.existing.id,
          isNew: false,
          plaidAccountId: incoming.plaidAccountId,
        });
      }

      for (const incoming of plan.inserts) {
        const colorIndex = nextColorIndex(colorsInUse);
        colorsInUse.push(colorIndex);
        const created = await tx.account.create({
          data: {
            ...this.accountData(incoming),
            userId,
            itemId: item.id,
            plaidAccountId: incoming.plaidAccountId,
            name: incoming.name,
            displayOrder: existing.length + written.length,
            colorIndex,
          },
        });
        written.push({
          id: created.id,
          isNew: true,
          plaidAccountId: incoming.plaidAccountId,
        });
      }

      await tx.plaidItem.update({
        where: { id: item.id },
        data: { lastSuccessfulSyncAt: new Date(), lastSyncAttemptAt: new Date() },
      });
    });

    const withoutLimit = new Set(
      cards.filter((card) => card.limitSource === null).map((card) => card.plaidAccountId),
    );

    return {
      itemId: item.id,
      institutionName: item.institutionName,
      cards: written.map(({ id, isNew }) => ({ id, isNew })),
      skipped,
      needingBankLimit: written
        .filter((w) => withoutLimit.has(w.plaidAccountId))
        .map((w) => w.id),
    };
  }

  /**
   * Removes a card from the app.
   *
   * The card is archived, not deleted: it leaves the home and the totals, and
   * its transactions stay in the database without showing anywhere. When it
   * was the item's last active card, the item itself is removed at Plaid —
   * Plaid bills per connected item per month, and an item with no card on
   * screen would be paid for and never seen. Another card on the same bank
   * login keeps the item alive.
   *
   * Plaid goes first: if /item/remove fails, nothing changes here and the user
   * can try again. If Plaid says the item is already gone, there is nothing
   * left to stop, so that counts as done.
   */
  async removeCard(userId: string, cardId: string): Promise<void> {
    const card = await this.prisma.account.findFirst({
      where: { id: cardId, userId, archivedAt: null },
      select: { id: true, itemId: true },
    });
    if (card === null) {
      throw new NotFoundException('Card not found.');
    }

    const item = await this.prisma.plaidItem.findFirst({
      where: { id: card.itemId, userId, removedAt: null },
    });
    const othersOnItem = await this.prisma.account.count({
      where: { itemId: card.itemId, archivedAt: null, id: { not: card.id } },
    });
    const removeItem = item !== null && othersOnItem === 0;

    if (removeItem) {
      try {
        await this.plaid.call(
          '/item/remove',
          (sdk) => sdk.item.remove({ access_token: this.accessTokenOf(item) }),
          { plaidItemId: item.plaidItemId },
        );
      } catch (error) {
        const alreadyGone =
          error instanceof PlaidCallError &&
          itemStatusForError(error.info?.errorCode ?? null) === 'removed';
        if (!alreadyGone) throw error;
      }
    }

    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.account.update({ where: { id: card.id }, data: { archivedAt: now } }),
      ...(removeItem
        ? [
            this.prisma.plaidItem.update({
              where: { id: card.itemId },
              data: { status: 'removed', removedAt: now },
            }),
          ]
        : []),
    ]);
  }

  /**
   * Fields coming from Plaid. Never touches nickname or "my limit" — those
   * belong to the user, and a sync must not overwrite what they chose.
   *
   * Intentionally unannotated: these are pure scalars so the same object works
   * for both `create` and `update`.
   */
  private accountData(card: MappedCreditCard) {
    return {
      persistentAccountId: card.persistentAccountId,
      officialName: card.officialName,
      mask: card.mask,
      subtype: card.subtype,
      balanceCurrentCents: card.balanceCurrentCents,
      balanceAvailableCents: card.balanceAvailableCents,
      bankLimitPlaidCents: card.bankLimitPlaidCents,
      isoCurrencyCode: card.isoCurrencyCode,
      balanceLastUpdatedAt: card.balanceLastUpdatedAt,
      balanceFetchedAt: new Date(),
      limitSource: card.limitSource,
      cardNetwork: card.cardNetwork,
    };
  }

  private async fetchInstitution(institutionId: string) {
    try {
      const response = await this.plaid.call('/institutions/get_by_id', (sdk) =>
        sdk.institutions.getById({
          institution_id: institutionId,
          country_codes: ['US'],
          options: { include_optional_metadata: true },
        } as never),
      );
      const institution = response.institution;
      return {
        name: institution.name ?? null,
        logo: institution.logo ?? null,
        primaryColor: institution.primary_color ?? null,
      };
    } catch {
      // Logo and color are decorative. Failing the card connection over them
      // would trade the essential for the cosmetic.
      return null;
    }
  }

  private async requireItem(userId: string, itemId: string) {
    const item = await this.prisma.plaidItem.findFirst({
      where: { id: itemId, userId, removedAt: null },
    });
    if (item === null) {
      // NotFound rather than Error: a non-existent id is a client error, not a
      // server error. A plain Error became a 500, making a bad itemId look like
      // a server failure and paging on-call.
      throw new NotFoundException('Card connection not found.');
    }
    return item;
  }

  private accessTokenOf(item: { plaidItemId: string; accessTokenCiphertext: string }): string {
    return decryptToken(
      item.accessTokenCiphertext,
      this.env.TOKEN_ENCRYPTION_KEY,
      item.plaidItemId,
    );
  }
}
