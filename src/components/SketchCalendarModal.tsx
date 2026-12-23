import { type ComponentRef, useEffect, useMemo, useRef, useState } from 'react';
import {
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, fonts, heroCard, radii, spacing } from '../theme';
import type { DateRecord } from '../types';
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

export const GOAL_PRESETS = [10, 50, 100, 300, 600, 1000] as const;

type Props = {
  visible: boolean;
  initialStart: string | null;
  initialEnd: string | null;
  initialQty: number;
  queuedDates: string[];
  dateHistory: Record<string, DateRecord>;
  riwayatScan?: { done: number; total: number } | null;
  onScanLast30Days?: () => { ok: boolean; error?: string };
  onCancelRiwayatScan?: () => void;
  /** Returns an error string to keep the modal open, or null on success. */
  onConfirm: (start: string, end: string | null, qty: number) => string | null;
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

function isPresetQty(n: number): boolean {
  return (GOAL_PRESETS as readonly number[]).includes(n);
}

function konselingCountFor(rec?: DateRecord): number | undefined {
  if (!rec) return undefined;
  if (rec.riwayatKonseling !== undefined) return rec.riwayatKonseling;
  return rec.appSaved > 0 ? rec.appSaved : undefined;
}

export function SketchCalendarModal({
  visible,
  initialStart,
  initialEnd,
  initialQty,
  queuedDates,
  dateHistory,
  riwayatScan = null,
  onScanLast30Days,
  onCancelRiwayatScan,
  onConfirm,
  onClose,
}: Props) {
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const [start, setStart] = useState<string | null>(initialStart);
  const [end, setEnd] = useState<string | null>(initialEnd);
  const [cursor, setCursor] = useState(() => monthFromKey(initialStart));
  const [customMode, setCustomMode] = useState(() => !isPresetQty(initialQty));
  const [qtyText, setQtyText] = useState(() => String(initialQty));
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const lastOrientationWidthRef = useRef(windowWidth);
  const closedWindowHeightRef = useRef(windowHeight);
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const customInputRef = useRef<ComponentRef<typeof TextInput>>(null);

  if (lastOrientationWidthRef.current !== windowWidth) {
    lastOrientationWidthRef.current = windowWidth;
    closedWindowHeightRef.current = windowHeight;
  } else if (keyboardHeight === 0) {
    closedWindowHeightRef.current = Math.max(
      closedWindowHeightRef.current,
      windowHeight,
    );
  }

  useEffect(() => {
    if (!visible) return;
    setStart(initialStart);
    setEnd(initialEnd);
    setCursor(monthFromKey(initialStart));
    setCustomMode(!isPresetQty(initialQty));
    setQtyText(String(initialQty));
    setSubmitError(null);
  }, [visible, initialStart, initialEnd, initialQty]);

  useEffect(() => {
    if (!visible || Platform.OS === 'web') {
      setKeyboardHeight(0);
      return undefined;
    }
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const show = Keyboard.addListener(showEvent, (event) => {
      setKeyboardHeight(event.endCoordinates?.height ?? 0);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 100);
    });
    const hide = Keyboard.addListener(hideEvent, () => setKeyboardHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, [visible]);

  const windowShrunk = Math.max(0, closedWindowHeightRef.current - windowHeight);
  const rawLift =
    keyboardHeight > 0
      ? Math.max(0, keyboardHeight - windowShrunk - insets.bottom)
      : 0;
  const keyboardLift = Math.min(rawLift, Math.max(0, Math.round(windowHeight * 0.52)));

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
  const parsedQty = Number(qtyText);
  const validQty = Number.isInteger(parsedQty) && parsedQty >= 1;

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
    setSubmitError(null);
    const next = selectCalendarDate(start, end, iso);
    setStart(next.start);
    setEnd(next.end);
  };

  const handlePickPreset = (preset: number) => {
    Keyboard.dismiss();
    setCustomMode(false);
    setQtyText(String(preset));
    setSubmitError(null);
  };

  const handlePickCustom = () => {
    setCustomMode(true);
    setSubmitError(null);
    setTimeout(() => {
      scrollRef.current?.scrollToEnd({ animated: true });
      customInputRef.current?.focus();
    }, 80);
  };

  const handleApply = () => {
    if (!start || rangeTooLong || !validQty) return;
    Keyboard.dismiss();
    const err = onConfirm(start, end, parsedQty);
    if (err) {
      setSubmitError(err);
      return;
    }
    onClose();
  };

  const handleClear = () => {
    setStart(null);
    setEnd(null);
    setSubmitError(null);
  };

  const handleSync30Days = () => {
    if (!onScanLast30Days) return;
    setSubmitError(null);
    const res = onScanLast30Days();
    if (!res.ok) {
      setSubmitError(res.error ?? 'Could not scan last 30 days.');
    }
  };

  const selectedKonselingSummary = useMemo(() => {
    if (!expanded || expanded.length === 0) return '';
    if (expanded.length === 1) {
      const count = konselingCountFor(dateHistory[expanded[0]]);
      return count !== undefined ? ` · ${count} Konseling` : '';
    }
    let known = 0;
    let sum = 0;
    expanded.forEach((iso) => {
      const c = konselingCountFor(dateHistory[iso]);
      if (c !== undefined) {
        known += 1;
        sum += c;
      }
    });
    return known > 0 ? ` · ${sum} Konseling` : '';
  }, [dateHistory, expanded]);

  const hasError = Boolean(submitError) || rangeTooLong;
  const summaryText = submitError
    ? submitError
    : !start
      ? 'Tap a date — tap a second date to pick a range.'
      : end
        ? rangeTooLong
          ? `Range exceeds ${MAX_DATE_RANGE_DAYS} days. Pick a shorter span.`
          : `${formatShortDate(start)} – ${formatDisplayDate(end)} (${dayCount} days${selectedKonselingSummary})`
        : `${formatDisplayDate(start)}${selectedKonselingSummary}`;

  const applyLabel = !start
    ? 'Add to queue'
    : !validQty
      ? 'Enter goal'
      : end && dayCount > 1
        ? `Add ${dayCount} days · ${parsedQty}`
        : `Add · ${parsedQty}`;

  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      animationType="fade"
      transparent
      statusBarTranslucent
      onRequestClose={() => {
        Keyboard.dismiss();
        onClose();
      }}
    >
      <View
        style={[
          styles.backdrop,
          {
            paddingTop: insets.top + spacing.md,
            paddingBottom: insets.bottom + spacing.md + keyboardLift,
            paddingLeft: insets.left + spacing.md,
            paddingRight: insets.right + spacing.md,
          },
        ]}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityLabel="Close calendar"
          onPress={() => {
            Keyboard.dismiss();
            onClose();
          }}
        />

        <View style={styles.dialog}>
          <View style={styles.topBar}>
            <Text style={styles.dialogTitle}>Pick visit dates</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close calendar"
              onPress={() => {
                Keyboard.dismiss();
                onClose();
              }}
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
            ref={scrollRef}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.dialogBody}
          >
            {/* Selection summary */}
            <View
              style={[
                styles.summaryStrip,
                hasError && styles.summaryStripError,
              ]}
            >
              <Text
                style={[
                  styles.summaryText,
                  hasError && styles.summaryTextError,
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
                    const konseling = konselingCountFor(dateHistory[iso]);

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
                          accessibilityLabel={`${formatDisplayDate(iso)}${konseling !== undefined ? `, ${konseling} Konseling` : ''}${isQueued ? ', already in queue' : ''}`}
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
                          {konseling !== undefined ? (
                            <Text
                              style={[
                                styles.dayCount,
                                konseling === 0 && styles.dayCountZero,
                                isEndpoint && styles.dayCountEndpoint,
                              ]}
                              numberOfLines={1}
                            >
                              {konseling}
                            </Text>
                          ) : null}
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

            {/* Legend + 30d sync */}
            <View style={styles.legendRow}>
              <View style={styles.legendLeft}>
                <View style={styles.legendItem}>
                  <Text style={styles.legendCountSample}>515</Text>
                  <Text style={styles.legendText}>Konseling</Text>
                </View>
                {queuedDates.length > 0 ? (
                  <View style={styles.legendItem}>
                    <View style={styles.legendDot} accessibilityElementsHidden />
                    <Text style={styles.legendText}>In queue</Text>
                  </View>
                ) : null}
              </View>
              {riwayatScan ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Stop 30-day Konseling sync"
                  disabled={!onCancelRiwayatScan}
                  onPress={onCancelRiwayatScan}
                  hitSlop={6}
                  style={({ pressed }) => [
                    styles.syncPill,
                    pressed && onCancelRiwayatScan && styles.pressedSoft,
                  ]}
                >
                  <Text style={styles.syncPillText}>
                    {onCancelRiwayatScan
                      ? `Sync ${riwayatScan.done}/${riwayatScan.total} · Stop`
                      : `Sync ${riwayatScan.done}/${riwayatScan.total}…`}
                  </Text>
                </Pressable>
              ) : onScanLast30Days ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Refresh last 30 days Konseling counts from PCARE"
                  onPress={handleSync30Days}
                  hitSlop={6}
                  style={({ pressed }) => [
                    styles.syncPill,
                    pressed && styles.pressedSoft,
                  ]}
                >
                  <Text style={styles.syncPillText}>↻ 30d</Text>
                </Pressable>
              ) : null}
            </View>

            {/* Entries goal presets + Custom */}
            <View style={styles.goalCard}>
              <View style={styles.goalHeader}>
                <Text style={styles.goalLabel}>Entries goal per date</Text>
                {validQty ? (
                  <Text style={styles.goalPreview}>{`${parsedQty} / day`}</Text>
                ) : null}
              </View>

              <View style={styles.presetGrid}>
                {GOAL_PRESETS.map((preset) => {
                  const active = !customMode && parsedQty === preset;
                  return (
                    <Pressable
                      key={preset}
                      accessibilityRole="button"
                      accessibilityLabel={`Set goal to ${preset} entries`}
                      accessibilityState={{ selected: active }}
                      onPress={() => handlePickPreset(preset)}
                      style={({ pressed }) => [
                        styles.presetChip,
                        active && styles.presetChipActive,
                        pressed && styles.pressedSoft,
                      ]}
                    >
                      <Text
                        style={[
                          styles.presetChipText,
                          active && styles.presetChipTextActive,
                        ]}
                      >
                        {preset}
                      </Text>
                    </Pressable>
                  );
                })}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Enter custom entries goal"
                  accessibilityState={{ selected: customMode }}
                  onPress={handlePickCustom}
                  style={({ pressed }) => [
                    styles.presetChip,
                    styles.presetChipCustom,
                    customMode && styles.presetChipActive,
                    pressed && styles.pressedSoft,
                  ]}
                >
                  <Text
                    style={[
                      styles.presetChipText,
                      customMode && styles.presetChipTextActive,
                    ]}
                  >
                    Custom
                  </Text>
                </Pressable>
              </View>

              {customMode ? (
                <View style={styles.customRow}>
                  <TextInput
                    ref={customInputRef}
                    accessibilityLabel="Custom entries goal"
                    style={styles.customInput}
                    value={qtyText}
                    onChangeText={(text) => {
                      setQtyText(text.replace(/[^0-9]/g, ''));
                      setSubmitError(null);
                    }}
                    onFocus={() =>
                      setTimeout(
                        () => scrollRef.current?.scrollToEnd({ animated: true }),
                        120,
                      )
                    }
                    onSubmitEditing={() => Keyboard.dismiss()}
                    keyboardType="number-pad"
                    returnKeyType="done"
                    maxLength={5}
                    placeholder="Enter goal (e.g. 250)"
                    placeholderTextColor={colors.muted}
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Done typing custom goal"
                    onPress={() => Keyboard.dismiss()}
                    style={({ pressed }) => [
                      styles.customDoneBtn,
                      pressed && styles.pressedSoft,
                    ]}
                  >
                    <Text style={styles.customDoneText}>Done</Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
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
              disabled={!start || rangeTooLong || !validQty}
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
    paddingVertical: spacing.xs,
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
    padding: spacing.md,
    gap: spacing.sm,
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
    minWidth: 42,
    minHeight: 42,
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
    gap: 3,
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
    gap: 3,
    padding: spacing.xs,
    borderRadius: radii.card,
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.divider,
  },
  daySlot: {
    flex: 1,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  rangeBand: {
    position: 'absolute',
    top: 3,
    bottom: 3,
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
    width: 42,
    height: 44,
    borderRadius: radii.sm,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1,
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
    lineHeight: 15,
    color: colors.ink,
  },
  dayTextToday: {
    color: colors.tealDeep,
  },
  dayTextEndpoint: {
    color: colors.surfacePure,
  },
  dayCount: {
    fontFamily: fonts.mono,
    fontSize: 9.5,
    lineHeight: 11,
    color: colors.tealDeep,
  },
  dayCountZero: {
    color: colors.muted,
    opacity: 0.65,
  },
  dayCountEndpoint: {
    color: colors.tealSoft,
    opacity: 1,
  },
  queuedDot: {
    position: 'absolute',
    top: 3,
    right: 4,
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
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.xs,
  },
  legendLeft: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legendCountSample: {
    fontFamily: fonts.mono,
    fontSize: 10,
    color: colors.tealDeep,
    backgroundColor: colors.tealSoft,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: radii.pill,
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
  syncPill: {
    minHeight: 30,
    paddingHorizontal: 10,
    borderRadius: radii.pill,
    borderWidth: 1.5,
    borderColor: colors.ink,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  syncPillText: {
    fontFamily: fonts.sans,
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.ink,
  },
  goalCard: {
    padding: spacing.md,
    borderRadius: radii.card,
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.divider,
    gap: spacing.sm,
  },
  goalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  goalLabel: {
    fontFamily: fonts.sans,
    fontSize: 13,
    fontWeight: '700',
    color: colors.ink,
  },
  goalPreview: {
    fontFamily: fonts.mono,
    fontSize: 12,
    color: colors.tealDeep,
  },
  presetGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  presetChip: {
    minWidth: 54,
    minHeight: 38,
    paddingHorizontal: 11,
    borderRadius: radii.pill,
    borderWidth: 1.5,
    borderColor: colors.divider,
    backgroundColor: colors.paper,
    alignItems: 'center',
    justifyContent: 'center',
  },
  presetChipCustom: {
    paddingHorizontal: 13,
  },
  presetChipActive: {
    backgroundColor: colors.ink,
    borderColor: colors.ink,
  },
  presetChipText: {
    fontFamily: fonts.mono,
    fontSize: 13,
    color: colors.ink,
  },
  presetChipTextActive: {
    color: colors.surfacePure,
  },
  customRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginTop: 2,
  },
  customInput: {
    flex: 1,
    minHeight: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1.5,
    borderColor: colors.ink,
    backgroundColor: colors.surfacePure,
    fontFamily: fonts.mono,
    fontSize: 15,
    color: colors.ink,
  },
  customDoneBtn: {
    minHeight: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1.5,
    borderColor: colors.ink,
    backgroundColor: colors.tealDeep,
    alignItems: 'center',
    justifyContent: 'center',
  },
  customDoneText: {
    fontFamily: fonts.sans,
    fontSize: 13,
    fontWeight: '700',
    color: colors.surfacePure,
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
