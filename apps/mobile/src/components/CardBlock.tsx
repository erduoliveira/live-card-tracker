import { Text, View } from 'react-native';
import { cents, formatCentsCompact } from '@ret/shared';
import type { Card } from '../api/cards';
import { colors, fonts, radius, space, tabular, type } from '../theme';
import { ChevronRightIcon } from './Icons';
import { UsageBar, UsageTagChip } from './UsageBar';

/**
 * A card as the handoff draws it: a colour strip with the name and last four
 * digits, then the amount used, the tag, the bar, and what's left.
 *
 * `compact` is the home list; the full size is the top of the detail screen,
 * which adds the bank's name under the nickname and drops the chevron.
 */
export function CardBlock({
  card,
  compact = false,
}: {
  readonly card: Card;
  readonly compact?: boolean;
}): React.JSX.Element {
  return (
    <View
      style={{
        backgroundColor: colors.surface,
        borderRadius: compact ? radius.card : radius.cardLarge,
        overflow: 'hidden',
      }}
    >
      <CardStrip card={card} compact={compact} />
      <View style={{ padding: compact ? 16 : 18, paddingTop: compact ? 14 : 18, gap: compact ? 10 : 12 }}>
        <CardBody card={card} compact={compact} />
      </View>
    </View>
  );
}

function CardStrip({ card, compact }: { card: Card; compact: boolean }): React.JSX.Element {
  const circle = compact ? 120 : 150;
  const showBankName = !compact && card.bankName !== card.name;

  return (
    <View
      style={{
        backgroundColor: card.color.strip,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingVertical: compact ? 12 : 16,
        paddingLeft: compact ? 16 : 18,
        paddingRight: 16,
        overflow: 'hidden',
      }}
    >
      {/* The soft circle in the strip's corner, as in the handoff. */}
      <View
        style={{
          position: 'absolute',
          right: compact ? 30 : 40,
          top: compact ? -50 : -60,
          width: circle,
          height: circle,
          borderRadius: circle / 2,
          backgroundColor: 'rgba(255,255,255,0.08)',
        }}
      />
      <View style={{ flex: 1 }}>
        <Text
          numberOfLines={1}
          style={{ fontFamily: fonts.semibold, fontSize: compact ? 15 : 16, color: colors.onStrip }}
        >
          {card.name}
        </Text>
        {showBankName ? (
          <Text style={{ ...type.caption, color: colors.onStrip, opacity: 0.9, marginTop: 2 }}>
            {card.bankName}
          </Text>
        ) : null}
      </View>
      {card.mask === null ? null : (
        <Text
          style={{
            fontFamily: fonts.regular,
            fontSize: compact ? 12 : 13,
            letterSpacing: 1,
            color: colors.onStrip,
          }}
        >
          •••• {card.mask}
        </Text>
      )}
      {compact ? <ChevronRightIcon size={18} color={colors.onStrip} /> : null}
    </View>
  );
}

function CardBody({ card, compact }: { card: Card; compact: boolean }): React.JSX.Element {
  if (card.status === 'needs_bank_limit') {
    return (
      <Notice
        title="Add this card’s limit"
        body="Your bank doesn’t report it, so we can’t show how much you’ve used."
      />
    );
  }
  if (card.status === 'needs_balance') {
    return (
      <Notice
        title="Waiting for your bank"
        body="It hasn’t reported a balance for this card yet."
      />
    );
  }

  const caption = { ...type.caption, ...tabular, fontSize: compact ? 12 : 13, color: colors.inkDim };
  const limitLabel = card.limitInForce === 'my_limit' ? 'Your limit' : 'Limit';
  const limitValue = compact ? card.display.effectiveLimitCompact : card.display.effectiveLimit;

  return (
    <>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm }}>
        <Text style={{ flexShrink: 1 }}>
          <Text style={{ ...(compact ? type.amount : type.amountLarge), ...tabular, color: colors.ink }}>
            {card.display.used}
          </Text>
          <Text style={{ fontFamily: fonts.medium, fontSize: compact ? 13 : 14, color: colors.inkDim }}>
            {' '}used
          </Text>
        </Text>
        <UsageTagChip tag={card.tag} />
      </View>

      <UsageBar
        ratio={card.barRatio ?? 0}
        color={card.color.bar}
        height={compact ? 8 : 10}
        label={`${card.name} limit used`}
      />

      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.sm }}>
        <Text style={caption}>{card.display.remaining} left</Text>
        <Text style={caption}>
          {limitLabel} {limitValue}
        </Text>
      </View>

      {!compact && card.bankLimitView !== null ? (
        <Text style={{ ...type.caption, color: colors.inkDim }}>
          Card limit {formatCentsCompact(cents(card.bankLimitView.bankLimitCents))} · your bank
          still allows {formatCentsCompact(cents(card.bankLimitView.bankRemainingCents))}
        </Text>
      ) : null}

      {card.needsReconnect ? (
        <Text style={{ ...type.label, color: colors.danger }}>
          Reconnect this card to keep it up to date
        </Text>
      ) : null}
    </>
  );
}

function Notice({ title, body }: { title: string; body: string }): React.JSX.Element {
  return (
    <View style={{ gap: 4 }}>
      <Text style={{ ...type.bodyMedium, color: colors.ink }}>{title}</Text>
      <Text style={{ ...type.label, fontFamily: fonts.regular, color: colors.inkDim }}>{body}</Text>
    </View>
  );
}
