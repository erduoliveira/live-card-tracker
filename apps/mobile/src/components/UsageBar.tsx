import { Text, View } from 'react-native';
import { colors, radius, type } from '../theme';

/**
 * The usage bar — the centre of the app.
 *
 * It is painted in the card's colour and does not change colour with usage:
 * the colour says which card, the length says how much, and the tag next to
 * the amount says when it's close. `accessibilityValue` announces the
 * percentage, so the reading never depends on seeing the bar.
 */

export interface UsageBarProps {
  /** Share used, 0 to 1. Comes clamped from the server. */
  readonly ratio: number;
  readonly color: string;
  readonly height?: number;
  /** Vertical marker: where "your limit" falls within the bank's limit. */
  readonly markerRatio?: number | null;
  readonly label?: string;
}

export function UsageBar({
  ratio,
  color,
  height = 8,
  markerRatio = null,
  label,
}: UsageBarProps): React.JSX.Element {
  const safe = Math.min(1, Math.max(0, Number.isFinite(ratio) ? ratio : 0));
  const percent = Math.round(safe * 100);

  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label ?? 'Limit used'}
      accessibilityValue={{ min: 0, max: 100, now: percent, text: `${percent}%` }}
      style={{
        height,
        borderRadius: radius.bar,
        backgroundColor: colors.track,
        overflow: 'hidden',
      }}
    >
      <View
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          bottom: 0,
          // Zero width disappears; a sliver shows there's something, but little.
          width: safe === 0 ? 0 : `${Math.max(1.5, safe * 100)}%`,
          backgroundColor: color,
          borderRadius: radius.bar,
        }}
      />

      {markerRatio === null || markerRatio === undefined ? null : (
        <View
          style={{
            position: 'absolute',
            left: `${Math.min(100, Math.max(0, markerRatio * 100))}%`,
            top: 0,
            bottom: 0,
            width: 2,
            backgroundColor: colors.ink,
          }}
        />
      )}
    </View>
  );
}

/** "Almost maxed" / "Maxed out". Words, so the warning never rests on colour. */
export function UsageTagChip({ tag }: { readonly tag: string | null }): React.JSX.Element | null {
  if (tag === null) return null;
  return (
    <View
      style={{
        backgroundColor: colors.tagBg,
        borderRadius: radius.tag,
        paddingHorizontal: 8,
        paddingVertical: 3,
      }}
    >
      <Text style={{ ...type.tag, color: colors.tagInk }}>{tag}</Text>
    </View>
  );
}
