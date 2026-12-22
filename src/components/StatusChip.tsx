import { StyleSheet, Text, View } from 'react-native';

import { colors, fonts, radii, spacing } from '../theme';

type Tone = {
  background: string;
  foreground: string;
  border: string;
  dot: string;
};

function toneFor(status: string): Tone {
  const upper = status.toUpperCase();
  if (
    upper.includes('FAILED') ||
    upper.includes('BAD URL') ||
    upper.includes('UNAVAILABLE')
  ) {
    return {
      background: colors.dangerSoft,
      foreground: colors.dangerDeep,
      border: colors.danger,
      dot: colors.danger,
    };
  }
  if (
    upper.includes('PAUSED') ||
    upper.includes('SOLVE THE HUMAN CHECK') ||
    upper.includes('REFRESH') ||
    upper.includes('LOGIN REQUIRED') ||
    upper.includes('OPEN PENDAFTARAN') ||
    upper.includes('WAITING')
  ) {
    return {
      background: colors.amberSoft,
      foreground: colors.amberInk,
      border: colors.amberBorder,
      dot: colors.warning,
    };
  }
  if (upper.includes('ALL DONE') || upper.includes('SAVED')) {
    return {
      background: colors.successSoft,
      foreground: colors.successDeep,
      border: colors.success,
      dot: colors.success,
    };
  }
  return {
    background: colors.tealSoft,
    foreground: colors.tealDeep,
    border: colors.primary,
    dot: colors.primary,
  };
}

/** Compact live telemetry pill: colored indicator dot + tabular status label. */
export function StatusChip({ status }: { status: string }) {
  const tone = toneFor(status);
  return (
    <View
      accessibilityLabel={`Status: ${status}`}
      accessibilityLiveRegion="polite"
      style={[
        styles.chip,
        { backgroundColor: tone.background, borderColor: tone.border },
      ]}
    >
      <View
        style={[styles.dot, { backgroundColor: tone.dot }]}
        accessibilityElementsHidden
      />
      <Text
        style={[styles.text, { color: tone.foreground }]}
        numberOfLines={2}
        ellipsizeMode="tail"
      >
        {status}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
    maxWidth: '100%',
    paddingHorizontal: spacing.md,
    paddingVertical: 5,
    borderRadius: radii.pill,
    borderWidth: 1.5,
    alignSelf: 'flex-start',
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: radii.pill,
    flexShrink: 0,
  },
  text: {
    flexShrink: 1,
    fontFamily: fonts.mono,
    fontSize: 12,
  },
});
