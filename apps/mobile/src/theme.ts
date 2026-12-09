/**
 * The visual system, taken from the Claude Design handoff.
 *
 * Dark, two typefaces, and colour that means one thing: which card. The bar
 * keeps its card's colour at any usage — the "Almost maxed" tag carries the
 * warning, in words, so nothing depends on telling hues apart.
 *
 * Card colours come from the API (`card.color`, from CARD_PALETTE in
 * @ret/shared), not from here: the widget will paint the same card the same.
 */

export const colors = {
  /** Page background. */
  ground: '#0B0D12',
  /** Cards, sheets, the transaction list. */
  surface: '#161A23',
  /** Icon buttons and secondary actions on the page. */
  raised: '#1A1E27',
  /** Secondary actions inside a sheet, avatars, row dividers. */
  control: '#232835',
  track: '#262B37',
  border: '#252A36',
  handle: '#3A4050',

  ink: '#F4F5F7',
  inkSoft: '#C9CED8',
  inkDim: '#A3AAB8',
  inkFaint: '#6E7686',

  /** Links and "See more". */
  accent: '#AEB8FF',
  /** Focused input border. */
  focus: '#6A70F0',

  /** Refunds and payments: money coming back. */
  credit: '#5EE08F',

  danger: '#FF9B94',
  dangerBorder: '#5C2A2E',
  dangerTint: '#3A1D20',
  dangerSolid: '#D93036',

  /** The "Almost maxed" / "Maxed out" tag. */
  tagBg: '#FFF4E5',
  tagInk: '#7A4100',

  /** Primary button: light on dark. */
  primary: '#F4F5F7',
  onPrimary: '#0B0D12',
  onStrip: '#FFFFFF',

  scrim: 'rgba(3,4,8,0.72)',
} as const;

/**
 * Font family names as registered by @expo-google-fonts. On Android a custom
 * family ignores `fontWeight`, so each weight is its own family.
 */
export const fonts = {
  display: 'SpaceGrotesk_600SemiBold',
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
} as const;

/** `letterSpacing` in RN is in points, so the design's em values are pre-multiplied. */
export const type = {
  hero: { fontFamily: fonts.display, fontSize: 44, letterSpacing: -1.3 },
  amountLarge: { fontFamily: fonts.display, fontSize: 34, letterSpacing: -0.7 },
  amount: { fontFamily: fonts.display, fontSize: 22 },
  screenTitle: { fontFamily: fonts.display, fontSize: 28, letterSpacing: -0.56 },
  title: { fontFamily: fonts.display, fontSize: 22, letterSpacing: -0.44 },
  section: { fontFamily: fonts.display, fontSize: 17 },

  body: { fontFamily: fonts.regular, fontSize: 15 },
  bodyMedium: { fontFamily: fonts.medium, fontSize: 15 },
  button: { fontFamily: fonts.semibold, fontSize: 15 },
  label: { fontFamily: fonts.medium, fontSize: 13 },
  caption: { fontFamily: fonts.regular, fontSize: 12 },
  tag: { fontFamily: fonts.semibold, fontSize: 11 },
} as const;

/** Money lines up in columns, so digits need fixed width. */
export const tabular = { fontVariant: ['tabular-nums' as const] };

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24 } as const;

export const radius = {
  card: 20,
  cardLarge: 22,
  button: 14,
  sheet: 28,
  tag: 10,
  bar: 999,
} as const;

/** Comfortable touch target, as the design uses for every icon button. */
export const TOUCH_MIN = 44;
