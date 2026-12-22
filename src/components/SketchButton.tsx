import { ReactNode, useState } from 'react';
import {
  AccessibilityState,
  Pressable,
  StyleProp,
  StyleSheet,
  Text,
  View,
  ViewStyle,
} from 'react-native';

import {
  buttonShadow,
  buttonShadowPressed,
  colors,
  fonts,
  radii,
  spacing,
} from '../theme';

export type SketchButtonVariant =
  | 'primary'
  | 'pause'
  | 'ink'
  | 'danger'
  | 'ghost';

type Props = {
  label: string;
  onPress: () => void;
  variant?: SketchButtonVariant;
  icon?: ReactNode;
  disabled?: boolean;
  small?: boolean;
  /** Quiet buttons skip the chunky offset shadow so primary CTAs stand out. */
  quiet?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityState?: AccessibilityState;
  style?: StyleProp<ViewStyle>;
};

const BACKGROUNDS: Record<SketchButtonVariant, string> = {
  primary: colors.tealDeep,
  pause: colors.amberDeep,
  ink: colors.ink,
  danger: colors.dangerDeep,
  ghost: colors.surface,
};

const FOREGROUNDS: Record<SketchButtonVariant, string> = {
  primary: colors.surfacePure,
  pause: colors.surfacePure,
  ink: colors.surfacePure,
  danger: colors.surfacePure,
  ghost: colors.ink,
};

/**
 * Tactile pill button with solid ink border and optional offset shadow.
 * Primary/pause actions carry the hand-drawn display voice; quiet/small actions
 * stay crisp and legible in sans so the hierarchy stays clear.
 */
export function SketchButton({
  label,
  onPress,
  variant = 'primary',
  icon,
  disabled = false,
  small = false,
  quiet = false,
  accessibilityLabel,
  accessibilityHint,
  accessibilityState,
  style,
}: Props) {
  const [focused, setFocused] = useState(false);
  const useHeroType = !quiet && !small && (variant === 'primary' || variant === 'pause');

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled, ...accessibilityState }}
      disabled={disabled}
      hitSlop={small ? 4 : undefined}
      onPress={onPress}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={({ pressed }) => [
        styles.base,
        small && styles.small,
        quiet ? styles.quiet : styles.elevated,
        { backgroundColor: BACKGROUNDS[variant] },
        focused && styles.focused,
        pressed && !disabled && (quiet ? styles.pressedQuiet : styles.pressed),
        disabled && styles.disabled,
        style,
      ]}
    >
      <View style={styles.content}>
        {icon}
        <Text
          style={[
            useHeroType ? styles.labelHero : styles.labelSans,
            small && styles.labelSmall,
            { color: FOREGROUNDS[variant] },
          ]}
          numberOfLines={2}
        >
          {label}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: 46,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xs,
    borderRadius: radii.pill,
    borderWidth: 2,
    borderColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  elevated: {
    boxShadow: buttonShadow,
  },
  quiet: {
    borderWidth: 1.5,
  },
  small: {
    minHeight: 44,
    paddingHorizontal: spacing.md,
  },
  focused: {
    borderColor: colors.tealDeep,
    borderStyle: 'dashed',
  },
  pressed: {
    transform: [{ translateX: 2 }, { translateY: 2 }],
    boxShadow: buttonShadowPressed,
  },
  pressedQuiet: {
    opacity: 0.78,
  },
  disabled: {
    opacity: 0.42,
  },
  labelHero: {
    fontFamily: fonts.display,
    fontSize: 22,
    textAlign: 'center',
    letterSpacing: 0.4,
  },
  labelSans: {
    fontFamily: fonts.sans,
    fontSize: 14,
    fontWeight: '700',
    textAlign: 'center',
  },
  labelSmall: {
    fontSize: 13,
  },
});
