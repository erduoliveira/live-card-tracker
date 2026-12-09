import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  type Cents,
  ZERO,
  cents,
  formatCents,
  validateMyLimit,
} from '@ret/shared';
import { useCard, useClearMyLimit, useSetMyLimit } from '../../../src/api/cards';
import { AmountKeypad } from '../../../src/components/AmountKeypad';
import { Button } from '../../../src/components/Button';
import { ScreenHeader } from '../../../src/components/ScreenHeader';
import { UsageBar } from '../../../src/components/UsageBar';
import { colors, space, tabular, type } from '../../../src/theme';

/**
 * Set your own limit.
 *
 * This is the only screen that computes anything locally, and for good reason:
 * the bar preview has to respond on every key press, and hitting the server on
 * every digit would be slow and pointless. Validation comes from the SAME
 * function the server uses (`validateMyLimit`, from `@ret/shared`), so the
 * preview and the saved result cannot diverge — that sharing is what makes the
 * local calculation safe here.
 */
export default function EditMyLimit(): React.JSX.Element {
  const { id } = useLocalSearchParams<{ id: string }>();
  const card = useCard(id);
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const setMyLimit = useSetMyLimit();
  const clearMyLimit = useClearMyLimit();

  const [amount, setAmount] = useState<Cents>(() =>
    card?.myLimitCents === null || card?.myLimitCents === undefined
      ? ZERO
      : cents(card.myLimitCents),
  );

  if (card === undefined) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.ground }}>
        <ActivityIndicator color={colors.inkDim} />
      </View>
    );
  }

  const bankLimit =
    card.bankLimitView?.bankLimitCents ?? card.source.plaidLimitCents ?? card.source.manualLimitCents;
  const validation = validateMyLimit(amount, bankLimit === null ? null : cents(bankLimit));

  const used = card.usedCents === null ? ZERO : cents(card.usedCents);
  const previewRatio = amount > 0 ? Math.min(1, used / amount) : 0;

  const saving = setMyLimit.isPending || clearMyLimit.isPending;

  return (
    <ScrollView
      style={{ backgroundColor: colors.ground }}
      contentContainerStyle={{
        paddingTop: insets.top + 28,
        paddingHorizontal: space.xl,
        paddingBottom: insets.bottom + space.xxl,
        gap: space.xl,
      }}
      keyboardShouldPersistTaps="handled"
    >
      <ScreenHeader title="Your limit" />

      <View style={{ gap: space.xs }}>
        <Text style={{ ...type.label, color: colors.inkDim }}>Your limit for {card.name}</Text>
        <Text
          accessibilityLiveRegion="polite"
          style={{
            ...type.amountLarge,
            ...tabular,
            fontSize: 40,
            color: validation.ok ? colors.ink : colors.danger,
          }}
        >
          {formatCents(amount)}
        </Text>
        <Text style={{ ...type.label, color: validation.ok ? colors.inkDim : colors.danger }}>
          {validation.ok ? validation.help : validation.message}
        </Text>
      </View>

      <View style={{ gap: space.sm }}>
        <UsageBar ratio={previewRatio} color={card.color.bar} height={10} label="Preview" />
        <Text style={{ ...type.label, ...tabular, color: colors.inkDim }}>
          {card.display.used} of {formatCents(amount)}
        </Text>
      </View>

      <AmountKeypad value={amount} onChange={setAmount} />

      <Button
        label="Save"
        busy={setMyLimit.isPending}
        disabled={!validation.ok || saving}
        onPress={() => {
          setMyLimit.mutate(
            { cardId: card.id, amountCents: amount },
            { onSuccess: () => router.back() },
          );
        }}
      />

      {card.myLimitCents === null ? null : (
        <Button
          variant="link"
          label="Remove my limit"
          busy={clearMyLimit.isPending}
          disabled={saving}
          onPress={() => {
            clearMyLimit.mutate({ cardId: card.id }, { onSuccess: () => router.back() });
          }}
        />
      )}

      {setMyLimit.isError || clearMyLimit.isError ? (
        <Text style={{ ...type.label, color: colors.danger }}>
          {(setMyLimit.error ?? clearMyLimit.error) instanceof Error
            ? ((setMyLimit.error ?? clearMyLimit.error) as Error).message
            : 'Could not save.'}
        </Text>
      ) : null}
    </ScrollView>
  );
}
