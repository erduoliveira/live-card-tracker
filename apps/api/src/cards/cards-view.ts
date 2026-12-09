/**
 * What the API returns for a card.
 *
 * Everything derived is computed on the server — used, effective limit,
 * remaining, band — so the app and widget never diverge across code versions.
 *
 * The `source` block carries what Plaid returned verbatim. It is not
 * decoration: it is the only way to answer "why is this number what it is"
 * without opening the bank app, and it lets us see with real cards how many
 * banks report `balances.limit` — a risk the project has tracked from day one.
 */

import {
  type Band,
  type CardUsageResult,
  type Cents,
  type LimitSource,
  type CardColor,
  type UsageTag,
  BAND_STYLE,
  cardColor,
  formatCents,
  formatCentsCompact,
  usageTag,
} from '@ret/shared';
import { resolveLimitForRow } from './card-mapper';
import { type CardNetwork, formatCardSubtitle } from './card-network';

export interface CardSourceFacts {
  /** `balances.limit`, as returned. Null is the interesting case. */
  readonly plaidLimitCents: number | null;
  readonly plaidCurrentCents: number | null;
  readonly plaidAvailableCents: number | null;
  /** Entered manually because Plaid did not report it. */
  readonly manualLimitCents: number | null;
  readonly limitSource: LimitSource | null;
  readonly isoCurrencyCode: string | null;
  /** When the bank last updated the balance; null for most institutions. */
  readonly balanceLastUpdatedAt: string | null;
  /** When WE last fetched it. Fallback for the screen's "last updated" label. */
  readonly balanceFetchedAt: string | null;
}

export interface CardView {
  readonly id: string;
  /** The user's nickname if set; otherwise the bank's name. */
  readonly name: string;
  /** The bank's own name for the card, shown under the nickname and in Rename. */
  readonly bankName: string;
  /** The user has renamed it — Rename offers "Reset to bank name". */
  readonly hasNickname: boolean;
  /** Identity, not status: the strip and the bar keep this colour at any usage. */
  readonly color: CardColor;
  /** "Almost maxed" from 90%, "Maxed out" at the limit; null below. */
  readonly tag: UsageTag | null;
  readonly subtitle: string | null;
  readonly network: CardNetwork;
  readonly mask: string | null;
  readonly institutionName: string | null;

  /** `ok` | `needs_bank_limit` | `needs_balance` */
  readonly status: CardUsageResult['status'];
  /** The item needs to be reconnected before data can refresh again. */
  readonly needsReconnect: boolean;

  readonly usedCents: number | null;
  readonly effectiveLimitCents: number | null;
  readonly remainingCents: number | null;
  readonly overByCents: number | null;
  readonly barRatio: number | null;
  readonly band: Band | null;
  readonly bandLabel: string | null;
  readonly bandColor: string | null;
  readonly limitInForce: 'my_limit' | 'bank_limit' | null;
  readonly myLimitCents: number | null;

  /** The thin bar on the detail view: only present when both my limit AND bank limit exist. */
  readonly bankLimitView: {
    readonly bankLimitCents: number;
    readonly usedRatioOfBank: number;
    readonly myLimitMarkerRatio: number;
    readonly bankRemainingCents: number;
  } | null;

  /** The same numbers pre-formatted so the client doesn't reimplement formatting. */
  readonly display: {
    readonly used: string | null;
    readonly effectiveLimit: string | null;
    /** Same, without `.00` when there are no cents: "$1,500". */
    readonly effectiveLimitCompact: string | null;
    readonly remaining: string | null;
  };

  readonly source: CardSourceFacts;
}

export interface CardRow {
  readonly id: string;
  readonly nickname: string | null;
  readonly name: string;
  readonly officialName: string | null;
  readonly colorIndex: number;
  readonly mask: string | null;
  readonly cardNetwork: CardNetwork;
  readonly myLimitCents: bigint | null;
  readonly bankLimitPlaidCents: bigint | null;
  readonly bankLimitManualCents: bigint | null;
  readonly balanceCurrentCents: bigint | null;
  readonly balanceAvailableCents: bigint | null;
  readonly isoCurrencyCode: string | null;
  readonly balanceLastUpdatedAt: Date | null;
  readonly balanceFetchedAt: Date | null;
  readonly limitSource: LimitSource | null;
  readonly item: { readonly institutionName: string | null; readonly status: string };
}

const num = (value: bigint | null): number | null => (value === null ? null : Number(value));
const iso = (value: Date | null): string | null => value?.toISOString() ?? null;

/** Builds the API view for a card from its database row and computed usage. */
export function toCardView(row: CardRow, usage: CardUsageResult): CardView {
  const ok = usage.status === 'ok' ? usage.usage : null;

  return {
    id: row.id,
    name: row.nickname ?? row.name,
    bankName: row.officialName ?? row.name,
    hasNickname: row.nickname !== null,
    color: cardColor(row.colorIndex),
    tag: ok === null ? null : usageTag(ok.usedCents, ok.effectiveLimitCents),
    subtitle: formatCardSubtitle(row.cardNetwork, row.mask),
    network: row.cardNetwork,
    mask: row.mask,
    institutionName: row.item.institutionName,

    status: usage.status,
    // Only these two states freeze updates; `pending_expiration` still syncs,
    // so prompting to reconnect would be a false alarm.
    needsReconnect: row.item.status === 'login_required' || row.item.status === 'revoked',

    usedCents: ok?.usedCents ?? null,
    effectiveLimitCents: ok?.effectiveLimitCents ?? null,
    remainingCents: ok?.remainingCents ?? null,
    overByCents: ok?.overByCents ?? null,
    barRatio: ok?.barRatio ?? null,
    band: ok?.band ?? null,
    bandLabel: ok === null ? null : BAND_STYLE[ok.band].label,
    bandColor: ok === null ? null : BAND_STYLE[ok.band].bar,
    limitInForce: ok?.limitInForce ?? null,
    myLimitCents: num(row.myLimitCents),

    bankLimitView:
      ok?.bankLimitView == null
        ? null
        : {
            bankLimitCents: ok.bankLimitView.bankLimitCents,
            usedRatioOfBank: ok.bankLimitView.usedRatioOfBank,
            myLimitMarkerRatio: ok.bankLimitView.myLimitMarkerRatio,
            bankRemainingCents: ok.bankLimitView.bankRemainingCents,
          },

    display: {
      used: ok === null ? null : formatCents(ok.usedCents),
      effectiveLimit: ok === null ? null : formatCents(ok.effectiveLimitCents),
      effectiveLimitCompact: ok === null ? null : formatCentsCompact(ok.effectiveLimitCents),
      remaining: ok === null ? null : formatCents(ok.remainingCents),
    },

    source: {
      plaidLimitCents: num(row.bankLimitPlaidCents),
      plaidCurrentCents: num(row.balanceCurrentCents),
      plaidAvailableCents: num(row.balanceAvailableCents),
      manualLimitCents: num(row.bankLimitManualCents),
      // Derived, not read from the column: every /accounts/get rewrites that
      // column from Plaid's data alone, so a limit the user typed would show
      // as null after the next sync even though the bar still uses it.
      limitSource: resolveLimitForRow(row).limitSource,
      isoCurrencyCode: row.isoCurrencyCode,
      balanceLastUpdatedAt: iso(row.balanceLastUpdatedAt),
      balanceFetchedAt: iso(row.balanceFetchedAt),
    },
  };
}

export interface PortfolioView {
  readonly totalUsedCents: number;
  readonly totalEffectiveLimitCents: number;
  readonly totalRemainingCents: number;
  readonly barRatio: number;
  readonly cardCount: number;
  readonly usingMyLimitCount: number;
  /** Cards waiting for the user to enter their bank limit. */
  readonly needsAttentionCount: number;
  /**
   * The summary bar, one segment per card in its colour, each as a share of
   * the total limit. Sums to at most 1; cards without usage are left out.
   */
  readonly segments: readonly {
    readonly cardId: string;
    readonly ratio: number;
    readonly color: string;
  }[];
  readonly display: {
    readonly used: string;
    readonly total: string;
    /** "$15,000" — the "of …" next to the total. */
    readonly totalCompact: string;
    /** "$6,038.13" — the "available credit" line. */
    readonly remaining: string;
    readonly subtitle: string;
  };
}

export function toPortfolioView(
  totals: {
    totalUsedCents: Cents;
    totalEffectiveLimitCents: Cents;
    totalRemainingCents: Cents;
    barRatio: number;
    cardCount: number;
    usingMyLimitCount: number;
    needsAttentionCount: number;
  },
  subtitle: string,
  cards: readonly Pick<CardView, 'id' | 'usedCents' | 'color'>[] = [],
): PortfolioView {
  const total = totals.totalEffectiveLimitCents;
  let room = 1;
  const segments: { cardId: string; ratio: number; color: string }[] = [];
  for (const card of cards) {
    if (card.usedCents === null || card.usedCents <= 0 || total <= 0) continue;
    // Clamped so an over-limit card can't push the bar past full.
    const ratio = Math.min(room, card.usedCents / total);
    if (ratio <= 0) break;
    room -= ratio;
    segments.push({ cardId: card.id, ratio, color: card.color.bar });
  }

  return {
    totalUsedCents: totals.totalUsedCents,
    totalEffectiveLimitCents: totals.totalEffectiveLimitCents,
    totalRemainingCents: totals.totalRemainingCents,
    barRatio: totals.barRatio,
    cardCount: totals.cardCount,
    usingMyLimitCount: totals.usingMyLimitCount,
    needsAttentionCount: totals.needsAttentionCount,
    segments,
    display: {
      used: formatCents(totals.totalUsedCents),
      total: formatCents(totals.totalEffectiveLimitCents),
      totalCompact: formatCentsCompact(totals.totalEffectiveLimitCents),
      remaining: formatCents(totals.totalRemainingCents),
      subtitle,
    },
  };
}
