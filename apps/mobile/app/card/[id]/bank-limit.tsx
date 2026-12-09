import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { type Cents, ZERO, formatCents } from '@ret/shared';
import { useCard, useSetBankLimit } from '../../../src/api/cards';
import { AmountKeypad } from '../../../src/components/AmountKeypad';
import { Button } from '../../../src/components/Button';
import { ScreenHeader } from '../../../src/components/ScreenHeader';
import { colors, space, tabular, type } from '../../../src/theme';

/**
 * Enter the card's limit when the bank does not report it.
 *
 * This is not a hidden settings screen: it is part of the connection flow.
 * Without this number there is no bar, and without a bar the app has nothing
 * to show — which is why the card appears on home asking for exactly this.
 *
 * The value yields as soon as the bank starts reporting its own:
 * `resolveBankLimit` prefers the institution's data so a number typed months
 * ago never freezes the bar.
 */
export default function SetBankLimit(): React.JSX.Element {
  const { id } = useLocalSearchParams<{ id: string }>();
  const card = useCard(id);
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const setBankLimit = useSetBankLimit();

  const [amount, setAmount] = useState<Cents>(ZERO);

  if (card === undefined) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.ground }}>
        <ActivityIndicator color={colors.inkDim} />
      </View>
    );
  }

  const valid = amount > 0;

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
      <ScreenHeader title="Card limit" />

      <Text style={{ ...type.body, color: colors.inkDim }}>
        {card.institutionName ?? 'Your bank'} doesn’t report the limit of {card.name}, so we
        can’t work out how much you’ve used. You can find it on your statement.
      </Text>

      <View style={{ gap: space.xs }}>
        <Text style={{ ...type.label, color: colors.inkDim }}>Card limit</Text>
        <Text
          accessibilityLiveRegion="polite"
          style={{ ...type.amountLarge, ...tabular, fontSize: 40, color: colors.ink }}
        >
          {formatCents(amount)}
        </Text>
        <Text style={{ ...type.label, color: colors.inkDim }}>
          {valid ? 'Type the amount starting from the cents' : 'Enter an amount greater than zero'}
        </Text>
      </View>

      <AmountKeypad value={amount} onChange={setAmount} />

      <Button
        label="Save"
        busy={setBankLimit.isPending}
        disabled={!valid}
        onPress={() => {
          setBankLimit.mutate(
            { cardId: card.id, amountCents: amount },
            { onSuccess: () => router.back() },
          );
        }}
      />

      {setBankLimit.isError ? (
        <Text style={{ ...type.label, color: colors.danger }}>
          {setBankLimit.error instanceof Error ? setBankLimit.error.message : 'Could not save.'}
        </Text>
      ) : null}
    </ScrollView>
  );
}
