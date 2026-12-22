import { useEffect, useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, fonts, heroCard, radii, spacing } from '../theme';
import {
  buildMonthGrid,
  expandDateRange,
  formatDisplayDate,
  formatMonthYear,
  formatShortDate,
  MAX_DATE_RANGE_DAYS,
  selectCalendarDate,
  toDateKey,
  WEEKDAY_LABELS,
} from '../utils/date';
import { SketchButton } from './SketchButton';

type Props = {
  visible: boolean;
  initialStart: string | null;
  initialEnd: string | null;
  queuedDates: string[];
  onConfirm: (start: string | null, end: string | null) => void;
  onClose: () => void;
};

function monthFromKey(iso: string | null): { year: number; month: number } {
  if (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const [y, m] = iso.split('-').map(Number);
    return { year: y, month: m - 1 };
  }
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() };
}

export function SketchCalendarModal({
  visible,
  initialStart,
  initialEnd,
  queuedDates,
  onConfirm,
  onClose,
}: Props) {
  const insets = useSafeAreaInsets();
  const [start, setStart] = useState<string | null>(initialStart);
  const [end, setEnd] = useState<string | null>(initialEnd);
  const [cursor, setCursor] = useState(() => monthFromKey(initialStart));

  useEffect(() => {
    if (!visible) return;
    setStart(initialStart);
    setEnd(initialEnd);
    setCursor(monthFromKey(initialStart));
  }, [visible, initialStart, initialEnd]);

  const todayKey = toDateKey(new Date());
  const queuedSet = useMemo(() => new Set(queuedDates), [queuedDates]);
  const cells = useMemo(
    () => buildMonthGrid(cursor.year, cursor.month),
    [cursor.year, cursor.month],
  );
  const weeks = useMemo(() => {
    const rows: Array<Array<string | null>> = [];
    for (let i = 0; i < cells.length; i += 7) {
      rows.push(cells.slice(i, i + 7));
    }
    return rows;
  }, [cells]);

  const effectiveEnd = end ?? start;
  const expanded =
    start && effectiveEnd ? expandDateRange(start, effectiveEnd) : null;
  const rangeTooLong = Boolean(start && end && !expanded);
  const dayCount = expanded?.length ?? 0;

  const shiftMonth = (delta: number) => {
    setCursor(({ year, month }) => {
      const next = new Date(year, month + delta, 1);
      return { year: next.getFullYear(), month: next.getMonth() };
    });
  };

  const jumpToToday = () => {
    const now = new Date();
    setCursor({ year: now.getFullYear(), month: now.getMonth() });
  };

  const handleTapDay = (iso: string) => {
    const next = selectCalendarDate(start, end, iso);
    setStart(next.start);
    setEnd(next.end);
  };

  const handleApply = () => {
    if (!start || rangeTooLong) return;
    onConfirm(start, end);
    onClose();
  };

  const handleClear = () => {
    setStart(null);
    setEnd(null);
  };

  const summaryText = !start
    ? 'Tap a date — tap a second date to pick a range.'
    : end
      ? rangeTooLong
        ? `Range exceeds ${MAX_DATE_RANGE_DAYS} days. Pick a shorter span.`
        : `${formatShortDate(start)} – ${formatDisplayDate(end)} (${dayCount} days)`
      : `${formatDisplayDate(start)} — tap another date for a range, or Apply.`;

  const applyLabel = !start
    ? 'Apply'
    : end && dayCount > 1
      ? `Use ${dayCount} days`
      : 'Use date';

  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      animationType="fade"
      transparent
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View
        style={[
          styles.backdrop,
          {
            paddingTop: insets.top + spacing.lg,
            paddingBottom: insets.bottom + spacing.lg,
            paddingLeft: insets.left + spacing.lg,
            paddingRight: insets.right + spacing.lg,
          },
        ]}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityLabel="Close calendar"
          onPress={onClose}
        />

        <View style={styles.dialog}>
          <View style={styles.topBar}>
            <Text style={styles.dialogTitle}>Pick visit dates</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close calendar"
              onPress={onClose}
              hitSlop={6}
              style={({ pressed }) => [
                styles.closeButton,
                pressed && styles.pressedSoft,
              ]}
            >
              <Text style={styles.closeButtonText}>✕</Text>
            </Pressable>
          </View>

          <ScrollView
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.dialogBody}
          >
            {/* Selection summary */}
            <View
              style={[
                styles.summaryStrip,
                rangeTooLong && styles.summaryStripError,
              ]}
            >
              <Text
                style={[
                  styles.summaryText,
                  rangeTooLong && styles.summaryTextError,
                ]}
                accessibilityLiveRegion="polite"
              >
                {summaryText}
              </Text>
            </View>

            {/* Month navigation */}
            <View style={styles.monthNav}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Previous month"
                onPress={() => shiftMonth(-1)}
                style={({ pressed }) => [
                  styles.monthArrow,
                  pressed && styles.pressedSoft,
                ]}
              >
                <Text style={styles.monthArrowText}>‹</Text>
              </Pressable>

              <View style={styles.monthCenter}>
                <Text style={styles.monthTitle}>
                  {formatMonthYear(cursor.year, cursor.month)}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Jump to current month"
                  onPress={jumpToToday}
                  hitSlop={6}
                  style={({ pressed }) => [
                    styles.todayPill,
                    pressed && styles.pressedSoft,
                  ]}
                >
                  <Text style={styles.todayPillText}>Today</Text>
                </Pressable>
              </View>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Next month"
                onPress={() => shiftMonth(1)}
                style={({ pressed }) => [
                  styles.monthArrow,
                  pressed && styles.pressedSoft,
                ]}
              >
                <Text style={styles.monthArrowText}>›</Text>
              </Pressable>
            </View>

            {/* Weekday header */}
            <View style={styles.weekRow}>
              {WEEKDAY_LABELS.map((day) => (
                <View key={day} style={styles.weekdayCell}>
                  <Text style={styles.weekdayText}>{day}</Text>
                </View>
              ))}
            </View>

            {/* Calendar month grid */}
            <View style={styles.grid}>
              {weeks.map((week, rowIdx) => (
                <View key={rowIdx} style={styles.weekRow}>
                  {week.map((iso, colIdx) => {
                    if (!iso) {
                      return <View key={colIdx} style={styles.daySlot} />;
                    }
                    const dayNum = Number(iso.slice(8, 10));
                    const isStart = iso === start;
                    const isEnd = iso === end;
                    const isEndpoint = isStart || isEnd;
                    const isInRange = Boolean(
                      start && end && iso > start && iso < end,
                    );
                    const isToday = iso === todayKey;
                    const isQueued = queuedSet.has(iso);
                    const hasRange = Boolean(start && end && start !== end);

                    return (
                      <View key={iso} style={styles.daySlot}>
                        {/* Range highlight band behind start/middle/end */}
                        {hasRange && (isInRange || isStart || isEnd) ? (
                          <View
                            pointerEvents="none"
                            style={[
                              styles.rangeBand,
                              isStart && styles.rangeBandStart,
                              isEnd && styles.rangeBandEnd,
                            ]}
                          />
                        ) : null}

                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`${formatDisplayDate(iso)}${isQueued ? ', already in queue' : ''}`}
                          accessibilityState={{ selected: isEndpoint || isInRange }}
                          onPress={() => handleTapDay(iso)}
                          style={({ pressed }) => [
                            styles.dayButton,
                            isToday && !isEndpoint && styles.dayToday,
                            isEndpoint && styles.dayEndpoint,
                            pressed && styles.pressedSoft,
                          ]}
                        >
                          <Text
                            style={[
                              styles.dayText,
                              isToday && !isEndpoint && styles.dayTextToday,
                              isEndpoint && styles.dayTextEndpoint,
                            ]}
                          >
                            {dayNum}
                          </Text>
                          {isQueued ? (
                            <View
                              style={[
                                styles.queuedDot,
                                isEndpoint && styles.queuedDotOnDark,
                              ]}
                              accessibilityElementsHidden
                            />
                          ) : null}
                        </Pressable>
                      </View>
                    );
                  })}
                </View>
              ))}
            </View>

            {queuedDates.length > 0 ? (
              <View style={styles.legendRow}>
                <View style={styles.legendDot} accessibilityElementsHidden />
                <Text style={styles.legendText}>Already in queue</Text>
              </View>
            ) : null}
          </ScrollView>

          <View style={styles.footer}>
            <SketchButton
              label="Clear"
              variant="ghost"
              small
              quiet
              disabled={!start}
              onPress={handleClear}
            />
            <SketchButton
              label={applyLabel}
              disabled={!start || rangeTooLong}
              onPress={handleApply}
              style={styles.applyButton}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(17, 24, 39, 0.48)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dialog: {
    ...heroCard,
    backgroundColor: colors.paper,
    width: '100%',
    maxWidth: 400,
    maxHeight: '100%',
    overflow: 'hidden',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: spacing.lg,
    paddingRight: spacing.sm,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1.5,
    borderBottomColor: colors.ink,
    backgroundColor: colors.surface,
  },
  dialogTitle: {
    fontFamily: fonts.display,
    fontSize: 26,
    color: colors.ink,
    transform: [{ rotate: '-1deg' }],
  },
  closeButton: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeButtonText: {
    fontFamily: fonts.mono,
    fontSize: 16,
    color: colors.ink,
  },
  pressedSoft: {
    opacity: 0.7,
  },
  dialogBody: {
    padding: spacing.lg,
    gap: spacing.md,
  },
  summaryStrip: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.md,
    backgroundColor: colors.tealSoft,
    borderWidth: 1.5,
    borderColor: colors.primary,
  },
  summaryStripError: {
    backgroundColor: colors.dangerSoft,
    borderColor: colors.danger,
  },
  summaryText: {
    fontFamily: fonts.sans,
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 18,
    color: colors.ink,
  },
  summaryTextError: {
    color: colors.dangerDeep,
  },
  monthNav: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  monthArrow: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: radii.pill,
    borderWidth: 1.5,
    borderColor: colors.ink,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  monthArrowText: {
    fontFamily: fonts.mono,
    fontSize: 20,
    color: colors.ink,
  },
  monthCenter: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
  },
  monthTitle: {
    fontFamily: fonts.sans,
    fontSize: 16,
    fontWeight: '700',
    color: colors.ink,
  },
  todayPill: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radii.pill,
    backgroundColor: colors.paperRecessed,
    borderWidth: 1,
    borderColor: colors.divider,
  },
  todayPillText: {
    fontFamily: fonts.sans,
    fontSize: 11,
    fontWeight: '700',
    color: colors.tealDeep,
  },
  weekRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  weekdayCell: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 2,
  },
  weekdayText: {
    fontFamily: fonts.sans,
    fontSize: 12,
    fontWeight: '700',
    color: colors.muted,
  },
  grid: {
    gap: 4,
    padding: spacing.xs,
    borderRadius: radii.card,
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.divider,
  },
  daySlot: {
    flex: 1,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  rangeBand: {
    position: 'absolute',
    top: 4,
    bottom: 4,
    left: 0,
    right: 0,
    backgroundColor: colors.tealSoft,
  },
  rangeBandStart: {
    left: '50%',
  },
  rangeBandEnd: {
    right: '50%',
  },
  dayButton: {
    width: 38,
    height: 38,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayToday: {
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.primary,
  },
  dayEndpoint: {
    backgroundColor: colors.tealDeep,
    borderWidth: 2,
    borderColor: colors.ink,
  },
  dayText: {
    fontFamily: fonts.mono,
    fontSize: 13,
    color: colors.ink,
  },
  dayTextToday: {
    color: colors.tealDeep,
  },
  dayTextEndpoint: {
    color: colors.surfacePure,
  },
  queuedDot: {
    position: 'absolute',
    bottom: 3,
    width: 5,
    height: 5,
    borderRadius: radii.pill,
    backgroundColor: colors.warning,
  },
  queuedDotOnDark: {
    backgroundColor: colors.amberSoft,
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.xs,
  },
  legendDot: {
    width: 6,
    height: 6,
    borderRadius: radii.pill,
    backgroundColor: colors.warning,
  },
  legendText: {
    fontFamily: fonts.sans,
    fontSize: 12,
    color: colors.muted,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
    borderTopWidth: 1.5,
    borderTopColor: colors.divider,
    backgroundColor: colors.surface,
  },
  applyButton: {
    flex: 1,
  },
});
