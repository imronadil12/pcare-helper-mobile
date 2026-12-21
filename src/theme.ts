import { Platform } from 'react-native';

/**
 * Evolved "Sketch" clinical-clipboard design tokens (grounded in ANDROID_PORT.md §7).
 * Reserves chunky shadows & dashed accents for high-priority elements while keeping
 * supporting chrome calm, layered, and readable.
 */

export const colors = {
  primary: '#1DAD97',
  tealDeep: '#0E7C6B',
  tealSoft: '#E3F5F1',
  paper: '#F4EDE0',
  paperRecessed: '#EAE0CE',
  divider: '#DED3BE',
  surface: '#FFFDF9',
  surfacePure: '#FFFFFF',
  ink: '#111827',
  muted: '#57534E',
  track: '#E6DCC8',
  success: '#16A34A',
  successDeep: '#15803D',
  successSoft: '#DCFCE7',
  warning: '#D97706',
  amberDeep: '#B45309',
  amberInk: '#92400E',
  amberBorder: '#F59E0B',
  amberSoft: '#FEF3C7',
  danger: '#DC2626',
  dangerDeep: '#B91C1C',
  dangerSoft: '#FEE2E2',
} as const;

export const fonts = {
  display: 'DeliciousHandrawn_400Regular',
  mono: 'JetBrainsMono_600SemiBold',
  monoRegular: 'JetBrainsMono_400Regular',
  sans: Platform.select({
    web: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    default: undefined,
  }),
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const radii = {
  sm: 10,
  md: 14,
  card: 18,
  sheet: 22,
  pill: 999,
} as const;

/** Signature chunky offset shadow reserved for hero cards & primary CTAs. */
export const cardShadow = '3px 3px 0px 0px rgba(17, 24, 39, 0.16)';

/** Primary CTA offset shadow. */
export const buttonShadow = '3px 3px 0px 0px rgba(17, 24, 39, 0.22)';

/** Flattened shadow while a button is pressed. */
export const buttonShadowPressed = '1px 1px 0px 0px rgba(17, 24, 39, 0.22)';

/** Signature dashed teal card for composer / focus surfaces. */
export const card = {
  backgroundColor: colors.surface,
  borderWidth: 2,
  borderStyle: 'dashed',
  borderColor: colors.primary,
  borderRadius: radii.card,
  boxShadow: cardShadow,
} as const;

/** Solid ink-framed hero card for the active item or primary callout. */
export const heroCard = {
  backgroundColor: colors.surface,
  borderWidth: 2,
  borderColor: colors.ink,
  borderRadius: radii.card,
  boxShadow: cardShadow,
} as const;

/** Quiet layered card for secondary lists and settings. */
export const quietCard = {
  backgroundColor: colors.surface,
  borderWidth: 1.5,
  borderColor: colors.divider,
  borderRadius: radii.card,
} as const;
