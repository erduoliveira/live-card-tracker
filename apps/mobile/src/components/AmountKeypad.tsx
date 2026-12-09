import { Pressable, Text, View } from 'react-native';
import {
  BACKSPACE,
  DOUBLE_ZERO,
  type Cents,
  type KeypadKey,
  digitKey,
  pressKey,
} from '@ret/shared';
import { TOUCH_MIN, colors, fonts, radius, space } from '../theme';

/**
 * The cents keypad.
 *
 * All of the logic — which key does what to the amount — lives in `@ret/shared`
 * and is covered by tests there. This file is presentation only: the component
 * doesn't know how to do math, it just calls `pressKey`.
 *
 * The keypad is custom rather than the system keyboard because the amount
 * fills from the right like in banking apps: typing 1 2 5 0 0 0 produces
 * $1,250.00. With the system keyboard the user would have to type the decimal
 * point and think about decimal places.
 */

const KEYS: readonly (KeypadKey & { label: string })[] = [
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((value) => ({ ...digitKey(value), label: String(value) })),
  { ...DOUBLE_ZERO, label: '00' },
  { ...digitKey(0), label: '0' },
  { ...BACKSPACE, label: '⌫' },
];

export function AmountKeypad({
  value,
  onChange,
}: {
  readonly value: Cents;
  readonly onChange: (next: Cents) => void;
}): React.JSX.Element {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
      {KEYS.map((key) => (
        <Pressable
          key={key.label}
          accessibilityRole="button"
          accessibilityLabel={key.kind === 'backspace' ? 'Delete' : key.label}
          onPress={() => onChange(pressKey(value, key))}
          style={({ pressed }) => ({
            // Three columns: each key takes a third minus the gaps.
            width: `${(100 - 2 * 3) / 3}%`,
            minHeight: TOUCH_MIN + 8,
            borderRadius: radius.button,
            backgroundColor: pressed ? colors.control : colors.surface,
            alignItems: 'center',
            justifyContent: 'center',
          })}
        >
          <Text style={{ fontFamily: fonts.display, fontSize: 22, color: colors.ink }}>
            {key.label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
