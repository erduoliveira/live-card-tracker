import { Link, Redirect, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Card, Portfolio } from '../src/api/cards';
import { useCards } from '../src/api/cards';
import { type ConnectState, useConnectCard } from '../src/api/connect';
import { useAuth } from '../src/api/provider';
import { Button, IconButton } from '../src/components/Button';
import { CardBlock } from '../src/components/CardBlock';
import { PlusIcon, SignOutIcon, SlidersIcon } from '../src/components/Icons';
import { Sheet } from '../src/components/Sheet';
import { colors, fonts, space, tabular, type } from '../src/theme';

/**
 * Home: how much credit is used across all cards, then one block per card.
 *
 * Adding a card and signing out live behind the menu button, as the handoff
 * has no other place for them — except on an empty home, where "Add a card"
 * is the only thing there is to do, so it's on the page.
 */
export default function Home(): React.JSX.Element {
  const { session, restoring, signOut } = useAuth();
  const insets = useSafeAreaInsets();
  const cards = useCards();
  const router = useRouter();
  const connect = useConnectCard();
  const [menuOpen, setMenuOpen] = useState(false);

  // Entering the card's limit is part of connecting, not a chore for later:
  // if the bank didn't report it, the question comes right away.
  const { reset } = connect;
  const onConnected = useCallback(
    (needingBankLimit: readonly string[]) => {
      reset();
      const first = needingBankLimit[0];
      if (first !== undefined) router.push(`/card/${first}/bank-limit`);
    },
    [reset, router],
  );

  const finished = connect.state.kind === 'done' ? connect.state.result.needingBankLimit : null;
  useEffect(() => {
    if (finished !== null) onConnected(finished);
  }, [finished, onConnected]);

  // "Don't know yet" is not "signed out": redirecting while restoring would
  // flash the sign-in screen on every launch.
  if (restoring) return <Centered><ActivityIndicator color={colors.inkDim} /></Centered>;
  if (session === null) return <Redirect href="/sign-in" />;

  if (cards.isPending) return <Centered><ActivityIndicator color={colors.inkDim} /></Centered>;

  if (cards.isError) {
    return (
      <Centered>
        <Text style={{ ...type.body, color: colors.inkDim, textAlign: 'center' }}>
          {cards.error instanceof Error ? cards.error.message : 'Could not load your cards.'}
        </Text>
        <Button label="Try again" variant="link" onPress={() => void cards.refetch()} />
      </Centered>
    );
  }

  const { cards: list, portfolio } = cards.data;

  return (
    <>
      <ScrollView
        style={{ backgroundColor: colors.ground }}
        contentContainerStyle={{
          paddingTop: insets.top + 28,
          paddingHorizontal: space.xl,
          paddingBottom: insets.bottom + space.xxl,
          gap: space.xxl,
        }}
        refreshControl={
          <RefreshControl
            refreshing={cards.isRefetching}
            onRefresh={() => void cards.refetch()}
            tintColor={colors.inkDim}
            colors={[colors.onPrimary]}
            progressBackgroundColor={colors.primary}
          />
        }
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text accessibilityRole="header" style={{ ...type.screenTitle, color: colors.ink }}>
            Live Card Tracker
          </Text>
          <IconButton label="Menu" onPress={() => setMenuOpen(true)}>
            <SlidersIcon />
          </IconButton>
        </View>

        {list.length === 0 ? (
          <Empty connect={connect.connect} busy={isBusy(connect.state)} />
        ) : (
          <>
            <Summary portfolio={portfolio} />
            <View style={{ gap: space.md }}>
              {list.map((card) => (
                <CardRow key={card.id} card={card} />
              ))}
            </View>
          </>
        )}

        <ConnectStatus state={connect.state} />
      </ScrollView>

      <Sheet visible={menuOpen} onClose={() => setMenuOpen(false)} label="Menu">
        <MenuItem
          label="Add a card"
          icon={<PlusIcon />}
          onPress={() => {
            setMenuOpen(false);
            void connect.connect();
          }}
        />
        <MenuItem
          label="Sign out"
          icon={<SignOutIcon color={colors.danger} />}
          danger
          onPress={() => {
            setMenuOpen(false);
            void signOut();
          }}
        />
      </Sheet>
    </>
  );
}

function isBusy(state: ConnectState): boolean {
  return state.kind === 'preparing' || state.kind === 'linking' || state.kind === 'importing';
}

/** Total used, the multi-colour bar, and available credit. */
function Summary({ portfolio }: { portfolio: Portfolio }): React.JSX.Element {
  const filled = portfolio.segments.reduce((sum, s) => sum + s.ratio, 0);
  const percent = Math.round(Math.min(1, filled) * 100);

  return (
    <View style={{ gap: 10 }}>
      <Text style={{ ...type.label, color: colors.inkDim }}>Credit used</Text>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: space.sm, flexWrap: 'wrap' }}>
        <Text style={{ ...type.hero, ...tabular, color: colors.ink }}>{portfolio.display.used}</Text>
        <Text style={{ ...type.body, fontSize: 14, ...tabular, color: colors.inkDim }}>
          of {portfolio.display.totalCompact}
        </Text>
      </View>

      <View
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel="Credit used across all cards"
        accessibilityValue={{ min: 0, max: 100, now: percent, text: `${percent}%` }}
        style={{ flexDirection: 'row', gap: 3, height: 10, marginTop: 6 }}
      >
        {portfolio.segments.map((segment, index) => (
          <View
            key={segment.cardId}
            style={{
              flex: segment.ratio,
              backgroundColor: segment.color,
              borderRadius: 2,
              borderTopLeftRadius: index === 0 ? 5 : 2,
              borderBottomLeftRadius: index === 0 ? 5 : 2,
            }}
          />
        ))}
        {filled < 1 ? (
          <View
            style={{
              flex: 1 - filled,
              backgroundColor: colors.track,
              borderRadius: 2,
              borderTopRightRadius: 5,
              borderBottomRightRadius: 5,
              borderTopLeftRadius: filled === 0 ? 5 : 2,
              borderBottomLeftRadius: filled === 0 ? 5 : 2,
            }}
          />
        ) : null}
      </View>

      <Text style={{ ...type.body, fontSize: 14, color: colors.inkDim }}>
        <Text style={{ fontFamily: fonts.semibold, color: colors.ink, ...tabular }}>
          {portfolio.display.remaining}
        </Text>{' '}
        available credit
      </Text>
    </View>
  );
}

function CardRow({ card }: { card: Card }): React.JSX.Element {
  // A card missing its limit opens the screen that asks for it.
  const href =
    card.status === 'needs_bank_limit' ? `/card/${card.id}/bank-limit` : `/card/${card.id}`;
  return (
    <Link href={href} asChild>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${card.name}, ${card.display.used ?? 'no data'} used`}
        style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}
      >
        <CardBlock card={card} compact />
      </Pressable>
    </Link>
  );
}

function Empty({ connect, busy }: { connect: () => void; busy: boolean }): React.JSX.Element {
  return (
    <View style={{ gap: space.lg, paddingTop: space.xxl }}>
      <Text style={{ ...type.title, color: colors.ink }}>No cards yet</Text>
      <Text style={{ ...type.body, color: colors.inkDim }}>
        Connect a credit card to see how much of it you’ve used.
      </Text>
      <Button label="Add a card" onPress={connect} busy={busy} />
    </View>
  );
}

/** Progress and failure of "Add a card", which starts from the menu. */
function ConnectStatus({ state }: { state: ConnectState }): React.JSX.Element | null {
  if (isBusy(state)) {
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm }}>
        <ActivityIndicator color={colors.inkDim} />
        <Text style={{ ...type.label, color: colors.inkDim }}>
          {state.kind === 'importing' ? 'Importing your card…' : 'Connecting…'}
        </Text>
      </View>
    );
  }
  if (state.kind === 'failed') {
    return (
      <Text style={{ ...type.label, color: colors.danger, textAlign: 'center' }}>{state.message}</Text>
    );
  }
  return null;
}

function MenuItem({
  label,
  icon,
  onPress,
  danger = false,
}: {
  label: string;
  icon: React.ReactNode;
  onPress: () => void;
  danger?: boolean;
}): React.JSX.Element {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        minHeight: 52,
        paddingHorizontal: 14,
        borderRadius: 14,
        backgroundColor: pressed ? colors.control : colors.ground,
      })}
    >
      {icon}
      <Text style={{ ...type.button, color: danger ? colors.danger : colors.ink }}>{label}</Text>
    </Pressable>
  );
}

function Centered({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <View
      style={{
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        gap: space.md,
        padding: space.xl,
        backgroundColor: colors.ground,
      }}
    >
      {children}
    </View>
  );
}
