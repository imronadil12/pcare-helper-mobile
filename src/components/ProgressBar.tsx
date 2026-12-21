import { StyleSheet, View } from 'react-native';

import { colors, radii } from '../theme';

type Props = {
  done: number;
  total: number;
  compact?: boolean;
};

/** Pill-capped progress bar: recessed cream track, clinical teal (or emerald when done) fill. */
export function ProgressBar({ done, total, compact = false }: Props) {
  const ratio = total > 0 ? Math.min(1, Math.max(0, done / total)) : 0;
  const complete = total > 0 && done >= total;
  return (
    <View
      style={[styles.track, compact && styles.trackCompact]}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: total, now: done }}
    >
      <View
        style={[
          styles.fill,
          complete && styles.fillComplete,
          { width: `${ratio * 100}%` },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    height: 10,
    borderRadius: radii.pill,
    backgroundColor: colors.track,
    borderWidth: 1,
    borderColor: colors.divider,
    overflow: 'hidden',
  },
  trackCompact: {
    height: 6,
    borderWidth: 0,
  },
  fill: {
    height: '100%',
    borderRadius: radii.pill,
    backgroundColor: colors.primary,
  },
  fillComplete: {
    backgroundColor: colors.success,
  },
});
