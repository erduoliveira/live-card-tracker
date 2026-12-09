import { Link, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  type Card,
  useCard,
  useCards,
  useClearNickname,
  useRemoveCard,
  useSetNickname,
} from '../../../src/api/cards';
import { type Transaction, describeWhen, useTransactions } from '../../../src/api/transactions';
import { Button } from '../../../src/components/Button';
import { CardBlock } from '../../../src/components/CardBlock';
import { CloseIcon, LimitIcon, PencilIcon, TrashIcon } from '../../../src/components/Icons';
import { ScreenHeader } from '../../../src/components/ScreenHeader';
import { Sheet } from '../../../src/components/Sheet';
import { colors, fonts, radius, space, tabular, type } from '../../../src/theme';

/** Must match NICKNAME_MAX_LENGTH in the API. */
const NICKNAME_MAX = 24;

/**
 * The card's detail: the card, two actions, recent activity, and removal at
 * the very end — where it's findable but never in the way.
 */
export default function CardDetail(): React.JSX.Element {
  const { id } = useLocalSearchParams<{ id: string }>();
  const card = useCard(id);
  const cards = useCards();
  const transactions = useTransactions(id);
  const insets = useSafeAreaInsets();
  const [sheet, setSheet] = useState<'rename' | 'remove' | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  if (card === undefined) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.ground }}>
        <ActivityIndicator color={colors.inkDim} />
      </View>
    );
  }

  const rows = transactions.data?.pages.flatMap((page) => page.transactions) ?? [];

  // Both: the balance lives in the card list, the activity in its own query.
  const refresh = async (): Promise<void> => {
    setRefreshing(true);
    try {
      await Promise.all([cards.refetch(), transactions.refetch()]);
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <>
      <ScrollView
        style={{ backgroundColor: colors.ground }}
        contentContainerStyle={{
          paddingTop: insets.top + 28,
          paddingHorizontal: space.xl,
          paddingBottom: insets.bottom + 40,
          gap: space.xl,
        }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refresh()}
            tintColor={colors.inkDim}
            colors={[colors.onPrimary]}
            progressBackgroundColor={colors.primary}
          />
        }
      >
        <ScreenHeader title={card.name} />

        <CardBlock card={card} />

        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Button
            flex={1}
            variant="secondary"
            label="Rename"
            icon={(color) => <PencilIcon size={18} color={color} />}
            onPress={() => setSheet('rename')}
          />
          <Link
            href={
              card.status === 'needs_bank_limit' ? `/card/${card.id}/bank-limit` : `/card/${card.id}/limit`
            }
            asChild
          >
            <Button
              flex={1}
              variant="secondary"
              label={card.status === 'needs_bank_limit' ? 'Add card limit' : 'Set your limit'}
              icon={(color) => <LimitIcon size={18} color={color} />}
              onPress={() => undefined}
            />
          </Link>
        </View>

        <View style={{ gap: 10 }}>
          <Text accessibilityRole="header" style={{ ...type.section, color: colors.ink }}>
            Recent activity
          </Text>

          {transactions.isPending ? (
            <ActivityIndicator color={colors.inkDim} />
          ) : rows.length === 0 ? (
            <Text style={{ ...type.body, color: colors.inkDim }}>Nothing yet.</Text>
          ) : (
            <View style={{ backgroundColor: colors.surface, borderRadius: radius.card, paddingVertical: 4, paddingHorizontal: 16 }}>
              {rows.map((transaction, index) => (
                <Row key={transaction.id} transaction={transaction} last={index === rows.length - 1} />
              ))}
            </View>
          )}

          {transactions.hasNextPage ? (
            <Button
              variant="link"
              label={transactions.isFetchingNextPage ? 'Loading…' : 'See more'}
              onPress={() => void transactions.fetchNextPage()}
            />
          ) : null}
        </View>

        <View style={{ gap: space.sm, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: space.xl }}>
          <Button
            variant="destructiveOutline"
            label="Remove card from app"
            icon={(color) => <TrashIcon size={18} color={color} />}
            onPress={() => setSheet('remove')}
          />
          <Text style={{ ...type.caption, color: colors.inkDim, textAlign: 'center' }}>
            Disconnects this card from the app. Your bank account isn’t affected.
          </Text>
        </View>
      </ScrollView>

      <RenameSheet card={card} visible={sheet === 'rename'} onClose={() => setSheet(null)} />
      <RemoveSheet card={card} visible={sheet === 'remove'} onClose={() => setSheet(null)} />
    </>
  );
}

/**
 * One transaction. The merchant's logo when Plaid has one, else the initial.
 * Credits are green with no sign: the colour and the word under the name
 * already say money came back, and a "+" would be noise.
 */
function Row({ transaction, last }: { transaction: Transaction; last: boolean }): React.JSX.Element {
  const label = transaction.isCredit ? (transaction.creditLabel ?? 'Refund') : null;
  const meta = [describeWhen(transaction), transaction.pending ? 'Pending' : null, label]
    .filter((part) => part !== null)
    .join(' · ');

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        minHeight: 64,
        paddingVertical: 10,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: colors.control,
      }}
    >
      {transaction.logoUrl === null ? (
        <View
          style={{
            width: 40,
            height: 40,
            borderRadius: 20,
            backgroundColor: colors.control,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text style={{ fontFamily: fonts.semibold, fontSize: 15, color: colors.inkSoft }}>
            {transaction.initial}
          </Text>
        </View>
      ) : (
        <Image
          source={{ uri: transaction.logoUrl }}
          accessibilityIgnoresInvertColors
          style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: colors.control }}
        />
      )}

      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ ...type.bodyMedium, color: colors.ink }}>
          {transaction.name}
        </Text>
        <Text style={{ ...type.caption, color: colors.inkDim, marginTop: 2 }}>{meta}</Text>
      </View>

      <Text
        style={{
          ...type.button,
          ...tabular,
          color: transaction.isCredit ? colors.credit : colors.ink,
        }}
      >
        {transaction.display.amount}
      </Text>
    </View>
  );
}

function RenameSheet({
  card,
  visible,
  onClose,
}: {
  card: Card;
  visible: boolean;
  onClose: () => void;
}): React.JSX.Element {
  const [name, setName] = useState(card.name);
  const [focused, setFocused] = useState(false);
  const setNickname = useSetNickname();
  const clearNickname = useClearNickname();
  const busy = setNickname.isPending || clearNickname.isPending;
  const trimmed = name.trim();
  const error = setNickname.error ?? clearNickname.error;

  // Every opening starts from the name on screen, not from a draft that was cancelled.
  const close = (): void => {
    setName(card.name);
    setNickname.reset();
    clearNickname.reset();
    onClose();
  };

  return (
    <Sheet visible={visible} onClose={close} label="Rename card">
      <View>
        <Text accessibilityRole="header" style={{ ...type.title, color: colors.ink }}>
          Rename card
        </Text>
        <Text style={{ ...type.body, fontSize: 14, color: colors.inkDim, marginTop: 6 }}>
          Only you see this name. It doesn’t change anything at your bank.
        </Text>
      </View>

      <View style={{ gap: space.sm }}>
        <Text style={{ fontFamily: fonts.semibold, fontSize: 13, color: colors.inkSoft }}>Card name</Text>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            height: 54,
            borderRadius: 14,
            backgroundColor: colors.ground,
            borderWidth: 2,
            borderColor: focused ? colors.focus : colors.border,
            paddingHorizontal: 14,
          }}
        >
          <View style={{ width: 28, height: 20, borderRadius: 5, backgroundColor: card.color.strip }} />
          <TextInput
            accessibilityLabel="Card name"
            value={name}
            onChangeText={setName}
            maxLength={NICKNAME_MAX}
            autoFocus
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            returnKeyType="done"
            selectionColor={colors.focus}
            placeholder={card.bankName}
            placeholderTextColor={colors.inkFaint}
            style={{ flex: 1, minWidth: 0, color: colors.ink, fontFamily: fonts.medium, fontSize: 16, padding: 0 }}
          />
          {name.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Clear name"
              onPress={() => setName('')}
              hitSlop={6}
              style={{
                width: 32,
                height: 32,
                borderRadius: 16,
                backgroundColor: colors.control,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <CloseIcon size={14} color={colors.inkSoft} />
            </Pressable>
          ) : null}
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.md }}>
          <Text style={{ ...type.caption, color: colors.inkDim, flexShrink: 1 }}>
            Bank name: {card.bankName}
          </Text>
          <Text style={{ ...type.caption, ...tabular, color: colors.inkDim }}>
            {name.length}/{NICKNAME_MAX}
          </Text>
        </View>
        {card.hasNickname ? (
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => clearNickname.mutate({ cardId: card.id }, { onSuccess: close })}
            style={{ alignSelf: 'flex-start', paddingVertical: 6 }}
          >
            <Text style={{ fontFamily: fonts.semibold, fontSize: 13, color: colors.accent }}>
              Reset to bank name
            </Text>
          </Pressable>
        ) : null}
      </View>

      {error instanceof Error ? (
        <Text style={{ ...type.label, color: colors.danger }}>{error.message}</Text>
      ) : null}

      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Button flex={1} variant="quiet" label="Cancel" onPress={close} />
        <Button
          flex={1}
          label="Save"
          busy={setNickname.isPending}
          disabled={trimmed === '' || trimmed === card.name || busy}
          onPress={() =>
            setNickname.mutate({ cardId: card.id, nickname: trimmed }, { onSuccess: close })
          }
        />
      </View>
    </Sheet>
  );
}

function RemoveSheet({
  card,
  visible,
  onClose,
}: {
  card: Card;
  visible: boolean;
  onClose: () => void;
}): React.JSX.Element {
  const remove = useRemoveCard();
  const router = useRouter();

  const close = (): void => {
    remove.reset();
    onClose();
  };

  return (
    <Sheet visible={visible} onClose={close} label="Remove card">
      <View
        style={{
          width: 56,
          height: 56,
          borderRadius: 28,
          backgroundColor: colors.dangerTint,
          alignItems: 'center',
          justifyContent: 'center',
          alignSelf: 'center',
          marginTop: 4,
        }}
      >
        <TrashIcon size={26} color={colors.danger} />
      </View>

      <View style={{ alignItems: 'center' }}>
        <Text accessibilityRole="header" style={{ ...type.title, color: colors.ink, textAlign: 'center' }}>
          Remove this card?
        </Text>
        <Text style={{ ...type.body, fontSize: 14, lineHeight: 21, color: colors.inkDim, textAlign: 'center', marginTop: 8 }}>
          It will be disconnected from the app and its activity won’t show here anymore. Your
          card and bank account aren’t affected — you can add it again anytime.
        </Text>
      </View>

      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: space.md,
          backgroundColor: colors.ground,
          borderRadius: 14,
          paddingVertical: 12,
          paddingHorizontal: 14,
        }}
      >
        <View style={{ width: 40, height: 28, borderRadius: 6, backgroundColor: card.color.strip }} />
        <View style={{ flex: 1 }}>
          <Text style={{ ...type.button, color: colors.ink }}>{card.name}</Text>
          {card.subtitle === null ? null : (
            <Text style={{ ...type.caption, color: colors.inkDim, marginTop: 1 }}>{card.subtitle}</Text>
          )}
        </View>
      </View>

      {remove.error instanceof Error ? (
        <Text style={{ ...type.label, color: colors.danger, textAlign: 'center' }}>
          {remove.error.message}
        </Text>
      ) : null}

      <View style={{ gap: 10 }}>
        <Button
          variant="destructive"
          label="Remove card"
          busy={remove.isPending}
          onPress={() =>
            remove.mutate(
              { cardId: card.id },
              {
                onSuccess: () => {
                  onClose();
                  router.back();
                },
              },
            )
          }
        />
        <Button variant="quiet" label="Cancel" onPress={close} disabled={remove.isPending} />
      </View>
    </Sheet>
  );
}
