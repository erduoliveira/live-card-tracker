import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { TOUCH_MIN, colors, radius, type } from '../theme';

/**
 * The handoff's buttons. Variants by role, not by colour, so a screen says
 * what the action is and the theme decides how it looks.
 */
export type ButtonVariant =
  /** Light on dark: the one action the screen is for. */
  | 'primary'
  /** On the page background (Rename, Set your limit). */
  | 'secondary'
  /** Inside a sheet, next to a primary (Cancel). */
  | 'quiet'
  /** Solid red: confirms something that can't be undone from here. */
  | 'destructive'
  /** Red outline: starts a destructive flow, which a sheet then confirms. */
  | 'destructiveOutline'
  /** Text only, in the accent colour (See more). */
  | 'link';

const LOOK: Record<
  ButtonVariant,
  { background: string; ink: string; border?: string; height: number }
> = {
  primary: { background: colors.primary, ink: colors.onPrimary, height: 52 },
  secondary: { background: colors.raised, ink: colors.ink, height: 48 },
  quiet: { background: colors.control, ink: colors.ink, height: 52 },
  destructive: { background: colors.dangerSolid, ink: '#FFFFFF', height: 52 },
  destructiveOutline: {
    background: 'transparent',
    ink: colors.danger,
    border: colors.dangerBorder,
    height: 52,
  },
  link: { background: 'transparent', ink: colors.accent, height: 48 },
};

export function Button({
  label,
  onPress,
  variant = 'primary',
  icon,
  busy = false,
  disabled = false,
  flex,
}: {
  readonly label: string;
  readonly onPress: () => void;
  readonly variant?: ButtonVariant;
  /** Rendered left of the label; receives the label colour. */
  readonly icon?: (color: string) => React.ReactNode;
  readonly busy?: boolean;
  readonly disabled?: boolean;
  readonly flex?: number;
}): React.JSX.Element {
  const look = LOOK[variant];
  const inactive = disabled || busy;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: inactive, busy }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => ({
        flex,
        minHeight: Math.max(TOUCH_MIN, look.height),
        borderRadius: radius.button,
        backgroundColor: look.background,
        borderWidth: look.border === undefined ? 0 : 1,
        borderColor: look.border,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 16,
        opacity: disabled ? 0.4 : pressed ? 0.8 : 1,
      })}
    >
      {busy ? (
        <ActivityIndicator color={look.ink} />
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {icon?.(look.ink)}
          <Text style={{ ...type.button, color: look.ink }}>{label}</Text>
        </View>
      )}
    </Pressable>
  );
}

/** The 44×44 rounded-square button the handoff uses for back and menu. */
export function IconButton({
  label,
  onPress,
  children,
}: {
  readonly label: string;
  readonly onPress: () => void;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => ({
        width: TOUCH_MIN,
        height: TOUCH_MIN,
        borderRadius: radius.button,
        backgroundColor: colors.raised,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.7 : 1,
      })}
    >
      {children}
    </Pressable>
  );
}
