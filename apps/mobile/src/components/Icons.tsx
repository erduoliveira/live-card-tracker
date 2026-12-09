import Svg, { Circle, Path } from 'react-native-svg';
import { colors } from '../theme';

/** The handoff's icons, as drawn there: 24×24 grid, 2px round strokes. */

interface IconProps {
  readonly size?: number;
  readonly color?: string;
}

function Stroke({
  size = 20,
  color = colors.ink,
  strokeWidth = 2,
  children,
}: IconProps & { strokeWidth?: number; children: React.ReactNode }): React.JSX.Element {
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </Svg>
  );
}

export function SlidersIcon(props: IconProps): React.JSX.Element {
  return (
    <Stroke {...props}>
      <Path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
      <Circle cx="16" cy="7" r="2" />
      <Circle cx="10" cy="17" r="2" />
    </Stroke>
  );
}

export function ChevronRightIcon(props: IconProps): React.JSX.Element {
  return (
    <Stroke {...props}>
      <Path d="M9 6l6 6-6 6" />
    </Stroke>
  );
}

export function ChevronLeftIcon(props: IconProps): React.JSX.Element {
  return (
    <Stroke {...props}>
      <Path d="M15 6l-6 6 6 6" />
    </Stroke>
  );
}

export function PencilIcon(props: IconProps): React.JSX.Element {
  return (
    <Stroke {...props}>
      <Path d="M4 20h4L19 9l-4-4L4 16v4z" />
      <Path d="M13.5 6.5l4 4" />
    </Stroke>
  );
}

export function LimitIcon(props: IconProps): React.JSX.Element {
  return (
    <Stroke {...props}>
      <Path d="M4 12h16M4 12l4-4M4 12l4 4" />
      <Path d="M20 6v12" />
    </Stroke>
  );
}

export function TrashIcon(props: IconProps): React.JSX.Element {
  return (
    <Stroke {...props}>
      <Path d="M9 7l6 0M10 4h4M5 7h14M7 7l1 13h8l1-13" />
    </Stroke>
  );
}

export function CloseIcon(props: IconProps): React.JSX.Element {
  return (
    <Stroke {...props} strokeWidth={2.5}>
      <Path d="M6 6l12 12M18 6L6 18" />
    </Stroke>
  );
}

export function PlusIcon(props: IconProps): React.JSX.Element {
  return (
    <Stroke {...props}>
      <Path d="M12 5v14M5 12h14" />
    </Stroke>
  );
}

export function SignOutIcon(props: IconProps): React.JSX.Element {
  return (
    <Stroke {...props}>
      <Path d="M15 4h3a2 2 0 012 2v12a2 2 0 01-2 2h-3" />
      <Path d="M10 16l-4-4 4-4M6 12h10" />
    </Stroke>
  );
}
