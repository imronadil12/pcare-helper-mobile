import { type ComponentRef, memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Keyboard,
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

import {
  formatDelaySeconds,
  MIN_DELAY_MS,
  parseDelaySecondsToMs,
  store,
} from '../store';
import {
  card,
  colors,
  fonts,
  heroCard,
  quietCard,
  radii,
  spacing,
} from '../theme';
import { PcareState } from '../types';
import {
  expandDateRange,
  formatDisplayDate,
  formatShortDate,
} from '../utils/date';
import { ProgressBar } from './ProgressBar';
import { SketchButton } from './SketchButton';
import { SketchCalendarModal } from './SketchCalendarModal';

type Props = {
  state: PcareState;
  expanded: boolean;
  onToggle?: () => void;
  onSkip?: () => void;
  onEditingChange?: (editing: boolean) => void;
  onCheckRiwayat?: (isoDate?: string) => Promise<{ ok: boolean; error?: string }>;
  riwayatScan?: { done: number; total: number } | null;
  onScanLast30Days?: () => { ok: boolean; error?: string };
  onCancelRiwayatScan?: () => void;
  variant?: 'bottom' | 'side';
};

export const QueuePanel = memo(function QueuePanel({
  state,
  expanded,
  onToggle,
  onSkip,
  onEditingChange,
  onCheckRiwayat,
  riwayatScan = null,
  onScanLast30Days,
  onCancelRiwayatScan,
  variant = 'bottom',
}: Props) {
  const side = variant === 'side';
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [focusedField, setFocusedField] = useState<'qty' | 'delay' | null>(null);
  const [startDate, setStartDate] = useState<string | null>(null);
  const [endDate, setEndDate] = useState<string | null>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const lastOrientationWidthRef = useRef(windowWidth);
  const closedWindowHeightRef = useRef(windowHeight);
  const wasExpandedRef = useRef(expanded);
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const focusedFieldRef = useRef<'qty' | 'delay' | null>(null);

  if (lastOrientationWidthRef.current !== windowWidth) {
    lastOrientationWidthRef.current = windowWidth;
    closedWindowHeightRef.current = windowHeight;
  } else if (keyboardHeight === 0) {
    // Only grow the baseline height so an early adjustResize shrink never poisons it.
    closedWindowHeightRef.current = Math.max(
      closedWindowHeightRef.current,
      windowHeight,
    );
  }

  const scrollFocusedIntoView = useCallback((field: 'qty' | 'delay') => {
    if (field === 'qty') {
      scrollRef.current?.scrollTo({ y: 0, animated: true });
    } else {
      scrollRef.current?.scrollToEnd({ animated: true });
    }
  }, []);

  useEffect(() => {
    if (Platform.OS === 'web') return undefined;
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const show = Keyboard.addListener(showEvent, (event) => {
      setKeyboardHeight(event.endCoordinates?.height ?? 0);
    });
    const hide = Keyboard.addListener(hideEvent, () => {
      setKeyboardHeight(0);
      focusedFieldRef.current = null;
      setFocusedField(null);
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  useEffect(() => {
    const wasExpanded = wasExpandedRef.current;
    wasExpandedRef.current = expanded;
    if (expanded || !wasExpanded) return;
    Keyboard.dismiss();
    focusedFieldRef.current = null;
    setFocusedField(null);
    setCalendarOpen(false);
  }, [expanded]);

  const editing = calendarOpen || focusedField !== null;
  useEffect(() => {
    onEditingChange?.(editing);
  }, [editing, onEditingChange]);

  useEffect(() => {
    if (keyboardHeight <= 0 || !expanded || !focusedFieldRef.current) return undefined;
    const target = focusedFieldRef.current;
    const timer = setTimeout(() => scrollFocusedIntoView(target), 150);
    return () => clearTimeout(timer);
  }, [expanded, keyboardHeight, scrollFocusedIntoView]);

  const handleFieldFocus = useCallback(
    (field: 'qty' | 'delay') => {
      focusedFieldRef.current = field;
      setFocusedField(field);
      setTimeout(() => scrollFocusedIntoView(field), 120);
    },
    [scrollFocusedIntoView],
  );

  const handleFieldBlur = useCallback((field: 'qty' | 'delay') => {
    if (focusedFieldRef.current === field) {
      focusedFieldRef.current = null;
    }
    setFocusedField((current) => (current === field ? null : current));
  }, []);

  const handleOpenCalendar = useCallback(() => {
    Keyboard.dismiss();
    focusedFieldRef.current = null;
    setFocusedField(null);
    setCalendarOpen(true);
  }, []);

  // Guard against double-padding on Android devices where adjustResize shrinks the window.
  const windowShrunk = Math.max(0, closedWindowHeightRef.current - windowHeight);
  const rawLift =
    keyboardHeight > 0
      ? Math.max(0, keyboardHeight - windowShrunk - insets.bottom)
      : 0;
  const keyboardLift = Math.min(rawLift, Math.max(0, Math.round(windowHeight * 0.55)));
  const keyboardOpen = keyboardHeight > 0;

  const active = state.tanggal[0];
  const activeTotal = active
    ? (state.initialGoals[active] ?? state.dateGoals[active] ?? 0)
    : 0;
  const activeRemaining = active ? (state.dateGoals[active] ?? activeTotal) : 0;
  const activeDone = Math.max(0, activeTotal - activeRemaining);
  const totalRemaining = state.tanggal.reduce(
    (sum, date) => sum + (state.dateGoals[date] ?? 0),
    0,
  );

  return (
    <View
      style={[
        styles.shell,
        !side && styles.shellBottom,
        !side && expanded && styles.shellExpandedOverlay,
        !side && expanded && keyboardOpen && styles.shellKeyboard,
        expanded && keyboardLift > 0 && { paddingBottom: keyboardLift },
        side && styles.shellSide,
      ]}
    >
      {expanded ? (
        <View style={[styles.stickyHeader, side && styles.stickyHeaderSide]}>
          {!side ? (
            <View style={styles.grabberWrap} accessibilityElementsHidden>
              <View style={styles.grabber} />
            </View>
          ) : null}
          <PanelHeader
            totalRemaining={totalRemaining}
            dateCount={state.tanggal.length}
            delayMs={state.delayMs}
            keyboardOpen={keyboardOpen}
            onToggle={onToggle}
          />
        </View>
      ) : null}

      {/* Keep the ScrollView mounted while collapsed so unsaved form drafts survive. */}
      <ScrollView
        ref={scrollRef}
        style={[
          styles.scroll,
          side && styles.scrollSide,
          !expanded && styles.hidden,
        ]}
        contentContainerStyle={[styles.content, side && styles.contentSide]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <AddDateForm
          startDate={startDate}
          endDate={endDate}
          onOpenCalendar={handleOpenCalendar}
          onQtyFocus={() => handleFieldFocus('qty')}
          onQtyBlur={() => handleFieldBlur('qty')}
        />
        <QueueLedger state={state} onSkip={onSkip} />
        <InputTrackerCard
          state={state}
          selectedDate={startDate}
          onCheckRiwayat={onCheckRiwayat}
          riwayatScan={riwayatScan}
          onScanLast30Days={onScanLast30Days}
          onCancelRiwayatScan={onCancelRiwayatScan}
        />
        <PaceCard
          state={state}
          expanded={expanded}
          onDelayFocus={() => handleFieldFocus('delay')}
          onDelayBlur={() => handleFieldBlur('delay')}
        />
      </ScrollView>

      <SketchCalendarModal
        visible={calendarOpen}
        initialStart={startDate}
        initialEnd={endDate}
        queuedDates={state.tanggal}
        onConfirm={(nextStart, nextEnd) => {
          setStartDate(nextStart);
          setEndDate(nextEnd);
        }}
        onClose={() => setCalendarOpen(false)}
      />

      {!expanded ? (
        <CollapsedDock
          count={state.tanggal.length}
          active={active}
          done={activeDone}
          total={activeTotal}
          delayMs={state.delayMs}
          onToggle={onToggle}
          variant={variant}
        />
      ) : null}
    </View>
  );
});

function PanelHeader({
  totalRemaining,
  dateCount,
  delayMs,
  keyboardOpen,
  onToggle,
}: {
  totalRemaining: number;
  dateCount: number;
  delayMs: number;
  keyboardOpen: boolean;
  onToggle?: () => void;
}) {
  const delayLabel = `${formatDelaySeconds(delayMs)}s`;
  return (
    <View style={styles.headerRow}>
      <View style={styles.headerTitleGroup}>
        <Text style={styles.heading}>Queue</Text>
        {dateCount > 0 ? (
          <View style={styles.summaryPill}>
            <Text style={styles.summaryPillText}>{totalRemaining} left</Text>
          </View>
        ) : null}
        <View
          style={styles.summaryPill}
          accessibilityLabel={`Delay ${delayLabel}`}
        >
          <Text style={styles.summaryPillText}>{delayLabel}</Text>
        </View>
      </View>
      <View style={styles.headerActions}>
        {keyboardOpen ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Done editing"
            onPress={() => Keyboard.dismiss()}
            style={({ pressed }) => [
              styles.donePill,
              pressed && styles.pressedSoft,
            ]}
          >
            <Text style={styles.donePillText}>Done</Text>
          </Pressable>
        ) : null}
        {onToggle ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Hide queue panel"
            onPress={() => {
              Keyboard.dismiss();
              onToggle();
            }}
            style={({ pressed }) => [
              styles.hidePill,
              pressed && styles.pressedSoft,
            ]}
          >
            <Text style={styles.hidePillText}>Hide ▾</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function CollapsedDock({
  count,
  active,
  done,
  total,
  delayMs,
  onToggle,
  variant = 'bottom',
}: {
  count: number;
  active?: string;
  done: number;
  total: number;
  delayMs: number;
  onToggle?: () => void;
  variant?: 'bottom' | 'side';
}) {
  const side = variant === 'side';
  const more = count > 1 ? `+${count - 1}` : null;
  const delayLabel = `${formatDelaySeconds(delayMs)}s`;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Show queue panel"
      onPress={onToggle}
      style={({ pressed }) => [
        styles.dock,
        side && styles.dockSide,
        pressed && styles.pressedSoft,
      ]}
    >
      {!side ? (
        <View style={styles.grabberWrapCompact} accessibilityElementsHidden>
          <View style={styles.grabber} />
        </View>
      ) : null}

      {active ? (
        <>
          <View style={styles.dockTopRow}>
            <View style={styles.dockLeft}>
              <View style={styles.activeDot} accessibilityElementsHidden />
              <Text style={styles.dockDate} numberOfLines={1}>
                {formatDisplayDate(active)}
              </Text>
              {more ? (
                <View style={styles.moreChip}>
                  <Text style={styles.moreChipText}>{more}</Text>
                </View>
              ) : null}
            </View>
            <View style={styles.dockRight}>
              <View style={styles.moreChip}>
                <Text style={styles.moreChipText}>{delayLabel}</Text>
              </View>
              <Text style={styles.dockCounter}>
                {done}/{total}
              </Text>
            </View>
          </View>
          <ProgressBar done={done} total={total} compact />
        </>
      ) : (
        <View style={styles.dockEmptyRow}>
          <View style={styles.dockLeft}>
            <Text style={styles.dockEmptyLabel}>Queue is empty</Text>
            <View style={styles.moreChip}>
              <Text style={styles.moreChipText}>{delayLabel}</Text>
            </View>
          </View>
          <Text style={styles.dockOpenCue}>Add dates ▴</Text>
        </View>
      )}
    </Pressable>
  );
}

const DEFAULT_QTY = '1000';

function AddDateForm({
  startDate,
  endDate,
  onOpenCalendar,
  onQtyFocus,
  onQtyBlur,
}: {
  startDate: string | null;
  endDate: string | null;
  onOpenCalendar: () => void;
  onQtyFocus?: () => void;
  onQtyBlur?: () => void;
}) {
  const [qty, setQty] = useState(DEFAULT_QTY);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    setNotice(null);
  }, [startDate, endDate]);

  const rangeDates =
    startDate && endDate ? expandDateRange(startDate, endDate) : null;
  const isRange = Boolean(startDate && endDate && endDate !== startDate);

  const handleAdd = () => {
    Keyboard.dismiss();
    setNotice(null);
    if (!startDate) {
      setError('Pick a visit date or range first.');
      return;
    }
    const qtyNumber = Number(qty);
    if (!isRange) {
      const result = store.addDate(startDate, qtyNumber);
      if (result) {
        setError(result);
        return;
      }
      setQty(DEFAULT_QTY);
      setError(null);
      return;
    }

    const result = store.addDateRange(startDate, endDate!, qtyNumber);
    if (result.error) {
      setError(result.error);
      return;
    }
    setQty(DEFAULT_QTY);
    setError(null);
    setNotice(
      result.skipped > 0
        ? `Added ${result.added} ${result.added === 1 ? 'date' : 'dates'} (${result.skipped} already queued).`
        : `Added ${result.added} ${result.added === 1 ? 'date' : 'dates'} to the queue.`,
    );
  };

  const pickerLabel = !startDate
    ? 'Pick date or range…'
    : isRange
      ? `${formatShortDate(startDate)} – ${formatShortDate(endDate!)}`
      : formatDisplayDate(startDate);

  const addButtonLabel =
    isRange && rangeDates ? `Add ${rangeDates.length}` : 'Add';

  return (
    <View style={styles.composerCard}>
      <View style={styles.composerHeader}>
        <Text style={styles.cardTitle}>Add visit dates</Text>
        {isRange && rangeDates ? (
          <View style={styles.rangeBadge}>
            <Text style={styles.rangeBadgeText}>
              {rangeDates.length} days
            </Text>
          </View>
        ) : null}
      </View>

      <View style={styles.addRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Choose visit date or range"
          onPress={onOpenCalendar}
          style={({ pressed }) => [
            styles.dateButton,
            startDate && styles.dateButtonPicked,
            pressed && styles.pressedSoft,
          ]}
        >
          <Text
            style={[
              styles.dateButtonText,
              !startDate && styles.datePlaceholder,
            ]}
            numberOfLines={1}
          >
            {pickerLabel}
          </Text>
        </Pressable>

        <TextInput
          accessibilityLabel={isRange ? 'Quantity goal per date' : 'Quantity goal'}
          style={styles.qtyInput}
          value={qty}
          onFocus={onQtyFocus}
          onBlur={onQtyBlur}
          onChangeText={(text) => {
            setQty(text.replace(/[^0-9]/g, ''));
            setError(null);
          }}
          onSubmitEditing={handleAdd}
          keyboardType="number-pad"
          returnKeyType="done"
          maxLength={5}
          placeholder={DEFAULT_QTY}
          placeholderTextColor={colors.muted}
        />

        <SketchButton label={addButtonLabel} onPress={handleAdd} small quiet />
      </View>

      {error ? (
        <Text
          style={styles.error}
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
        >
          {error}
        </Text>
      ) : notice ? (
        <Text style={styles.notice} accessibilityLiveRegion="polite">
          {notice}
        </Text>
      ) : null}
    </View>
  );
}

function confirmRemoveDate(date: string) {
  const message = `${formatDisplayDate(date)} will be removed along with its progress.`;
  if (Platform.OS === 'web') {
    if (
      typeof window !== 'undefined' &&
      window.confirm(`Remove this date?\n\n${message}`)
    ) {
      store.removeDate(date);
    }
    return;
  }
  Alert.alert('Remove this date?', message, [
    { text: 'Cancel', style: 'cancel' },
    {
      text: 'Remove',
      style: 'destructive',
      onPress: () => store.removeDate(date),
    },
  ]);
}

function QueueLedger({
  state,
  onSkip,
}: {
  state: PcareState;
  onSkip?: () => void;
}) {
  if (state.tanggal.length === 0) {
    return (
      <View style={styles.emptyCard}>
        <Text style={styles.emptyTitle}>Nothing queued yet</Text>
        <Text style={styles.emptyBody}>
          Pick a visit date and target quantity above, then press Start to begin
          registrations.
        </Text>
      </View>
    );
  }

  const [activeDate, ...upcoming] = state.tanggal;
  const activeTotal =
    state.initialGoals[activeDate] ?? state.dateGoals[activeDate] ?? 0;
  const activeRemaining = state.dateGoals[activeDate] ?? activeTotal;
  const activeDone = Math.max(0, activeTotal - activeRemaining);
  const pct =
    activeTotal > 0 ? Math.min(100, Math.round((activeDone / activeTotal) * 100)) : 0;

  return (
    <View style={styles.ledgerStack}>
      {/* Active date hero card */}
      <View style={styles.activeHeroCard}>
        <View style={styles.activeHeroStrip}>
          <View style={styles.activeHeroTitleRow}>
            <View style={styles.activePill}>
              <Text style={styles.activePillText}>Active</Text>
            </View>
            <Text style={styles.activeHeroDate} numberOfLines={1}>
              {formatDisplayDate(activeDate)}
            </Text>
          </View>
          <View style={styles.activeHeroActions}>
            {onSkip ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Skip ${formatDisplayDate(activeDate)} to end of queue`}
                accessibilityHint="Jumps to the next queued date without removing progress"
                accessibilityState={{ disabled: upcoming.length === 0 }}
                disabled={upcoming.length === 0}
                onPress={onSkip}
                hitSlop={4}
                style={({ pressed }) => [
                  styles.skipPillButton,
                  upcoming.length === 0 && styles.skipPillDisabled,
                  pressed && upcoming.length > 0 && styles.pressedSoft,
                ]}
              >
                <Text style={styles.skipPillText}>Skip →</Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Remove ${formatDisplayDate(activeDate)}`}
              onPress={() => confirmRemoveDate(activeDate)}
              hitSlop={6}
              style={({ pressed }) => [
                styles.removeIconButton,
                pressed && styles.pressedSoft,
              ]}
            >
              <Text style={styles.removeIconText}>✕</Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.activeHeroBody}>
          <View style={styles.activeMetricsRow}>
            <Text style={styles.activeBigCounter}>
              {activeDone}
              <Text style={styles.activeBigTotal}> / {activeTotal}</Text>
            </Text>
            <Text style={styles.activePct}>{pct}%</Text>
          </View>
          <ProgressBar done={activeDone} total={activeTotal} />
          <Text style={styles.remainingCopy}>
            {activeRemaining > 0
              ? `${activeRemaining} ${activeRemaining === 1 ? 'entry' : 'entries'} remaining`
              : 'All entries complete'}
            {(() => {
              const rec = state.dateHistory[activeDate];
              if (!rec || rec.riwayatTotal === undefined) return '';
              if (rec.riwayatKonseling !== undefined) {
                return rec.riwayatKonseling !== rec.riwayatTotal
                  ? ` · Konseling: ${rec.riwayatKonseling} (${rec.riwayatTotal} Sehat)`
                  : ` · Konseling: ${rec.riwayatKonseling}`;
              }
              return ` · Riwayat Sehat: ${rec.riwayatTotal}`;
            })()}
          </Text>
        </View>
      </View>

      {/* Upcoming dates grouped cleanly in a single quiet ledger card */}
      {upcoming.length > 0 ? (
        <View style={styles.upcomingCard}>
          <View style={styles.upcomingHeader}>
            <Text style={styles.sectionLabel}>Up next</Text>
            <Text style={styles.sectionCount}>{upcoming.length}</Text>
          </View>
          {upcoming.map((date, idx) => {
            const total = state.initialGoals[date] ?? state.dateGoals[date] ?? 0;
            const remaining = state.dateGoals[date] ?? total;
            const done = Math.max(0, total - remaining);
            return (
              <View key={date} style={styles.upcomingRow}>
                <View style={styles.seqCircle}>
                  <Text style={styles.seqText}>{idx + 2}</Text>
                </View>
                <View style={styles.upcomingInfo}>
                  <View style={styles.upcomingTitleLine}>
                    <Text style={styles.upcomingDate} numberOfLines={1}>
                      {formatDisplayDate(date)}
                    </Text>
                    <Text style={styles.upcomingCounter}>
                      {done}/{total}
                    </Text>
                  </View>
                  <ProgressBar done={done} total={total} compact />
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${formatDisplayDate(date)}`}
                  onPress={() => confirmRemoveDate(date)}
                  hitSlop={6}
                  style={({ pressed }) => [
                    styles.removeIconButton,
                    pressed && styles.pressedSoft,
                  ]}
                >
                  <Text style={styles.removeIconText}>✕</Text>
                </Pressable>
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

function confirmClearHistory() {
  const message = 'Clears saved counts for dates that are no longer in the active queue.';
  if (Platform.OS === 'web') {
    if (
      typeof window !== 'undefined' &&
      window.confirm(`Clear completed history?\n\n${message}`)
    ) {
      store.clearCompletedHistory();
    }
    return;
  }
  Alert.alert('Clear completed history?', message, [
    { text: 'Cancel', style: 'cancel' },
    {
      text: 'Clear',
      style: 'destructive',
      onPress: () => store.clearCompletedHistory(),
    },
  ]);
}

function InputTrackerCard({
  state,
  selectedDate,
  onCheckRiwayat,
  riwayatScan,
  onScanLast30Days,
  onCancelRiwayatScan,
}: {
  state: PcareState;
  selectedDate: string | null;
  onCheckRiwayat?: (isoDate?: string) => Promise<{ ok: boolean; error?: string }>;
  riwayatScan?: { done: number; total: number } | null;
  onScanLast30Days?: () => { ok: boolean; error?: string };
  onCancelRiwayatScan?: () => void;
}) {
  const [checkingKey, setCheckingKey] = useState<string | null>(null);
  const [showZeroDays, setShowZeroDays] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const queuedSet = new Set(state.tanggal);
  const allDates = Array.from(
    new Set([...state.tanggal, ...Object.keys(state.dateHistory)]),
  ).sort((a, b) => b.localeCompare(a));

  const isNonEmpty = (date: string) => {
    if (queuedSet.has(date)) return true;
    const rec = state.dateHistory[date];
    return Boolean(rec && ((rec.riwayatKonseling ?? rec.riwayatTotal ?? 0) > 0 || rec.appSaved > 0));
  };

  const activeDates = allDates.filter(isNonEmpty);
  const zeroDatesCount = allDates.length - activeDates.length;
  const visibleDates = showZeroDays ? allDates : activeDates;
  const grandTotal = activeDates.reduce((sum, date) => {
    const rec = state.dateHistory[date];
    return sum + (rec?.riwayatKonseling ?? rec?.riwayatTotal ?? rec?.appSaved ?? 0);
  }, 0);

  const hasCompletedHistory = Object.keys(state.dateHistory).some(
    (date) => !queuedSet.has(date),
  );
  const scanning = Boolean(riwayatScan);
  const busy = checkingKey !== null || scanning;

  const runCheck = async (isoDate?: string) => {
    if (!onCheckRiwayat || busy) return;
    const key = isoDate ?? '__current__';
    setCheckingKey(key);
    setError(null);
    const res = await onCheckRiwayat(isoDate);
    setCheckingKey(null);
    if (!res.ok) {
      setError(res.error ?? 'Could not read Riwayat Pendaftaran Peserta.');
    }
  };

  const runScan30 = () => {
    if (!onScanLast30Days || busy) return;
    setError(null);
    const res = onScanLast30Days();
    if (!res.ok) {
      setError(res.error ?? 'Could not scan last 30 days.');
    }
  };

  return (
    <View style={styles.trackerCard}>
      <View style={styles.trackerHeader}>
        <View style={styles.trackerTitleGroup}>
          <Text style={styles.sectionLabel}>Input by date</Text>
          {grandTotal > 0 ? (
            <View style={styles.trackerTotalPill}>
              <Text style={styles.trackerTotalPillText}>{grandTotal}</Text>
            </View>
          ) : null}
        </View>
        <View style={styles.trackerHeaderActions}>
          {hasCompletedHistory && !scanning ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Clear completed date history"
              onPress={confirmClearHistory}
              hitSlop={4}
              style={({ pressed }) => [
                styles.trackerGhostBtn,
                pressed && styles.pressedSoft,
              ]}
            >
              <Text style={styles.trackerGhostBtnText}>Clear</Text>
            </Pressable>
          ) : null}
          {scanning ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Stop 30-day Riwayat sync"
              onPress={onCancelRiwayatScan}
              hitSlop={4}
              style={({ pressed }) => [
                styles.trackerSyncBtn,
                pressed && styles.pressedSoft,
              ]}
            >
              <Text style={styles.trackerSyncBtnText}>
                {`Sync ${riwayatScan!.done}/${riwayatScan!.total} · Stop`}
              </Text>
            </Pressable>
          ) : onScanLast30Days ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Fetch last 30 days from PCARE Riwayat"
              disabled={busy}
              onPress={runScan30}
              hitSlop={4}
              style={({ pressed }) => [
                styles.trackerSyncBtn,
                busy && styles.skipPillDisabled,
                pressed && !busy && styles.pressedSoft,
              ]}
            >
              <Text style={styles.trackerSyncBtnText}>↻ 30d</Text>
            </Pressable>
          ) : onCheckRiwayat ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Confirm Kunjungan Sehat count from PCARE Riwayat"
              disabled={busy}
              onPress={() => void runCheck(selectedDate ?? state.tanggal[0] ?? undefined)}
              hitSlop={4}
              style={({ pressed }) => [
                styles.trackerSyncBtn,
                busy && styles.skipPillDisabled,
                pressed && !busy && styles.pressedSoft,
              ]}
            >
              <Text style={styles.trackerSyncBtnText}>
                {checkingKey ? 'Checking…' : '↻ Riwayat'}
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      {error ? (
        <Text
          style={styles.trackerError}
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
        >
          {error}
        </Text>
      ) : null}

      {visibleDates.length === 0 ? (
        <Text style={styles.trackerEmpty}>
          {scanning
            ? `Checking last ${riwayatScan!.total} days from PCARE Riwayat (${riwayatScan!.done}/${riwayatScan!.total})…`
            : zeroDatesCount > 0
              ? `Checked ${zeroDatesCount} ${zeroDatesCount === 1 ? 'day' : 'days'} — no Kunjungan Sehat entries found yet.`
              : 'Automatically fetches the last 30 days once Pendaftaran Pasien opens (or tap ↻ 30d).'}
        </Text>
      ) : (
        visibleDates.map((date) => {
          const rec = state.dateHistory[date];
          const appSaved = rec?.appSaved ?? 0;
          const riwayatTotal = rec?.riwayatTotal;
          const riwayatKonseling = rec?.riwayatKonseling;
          const isConfirmed = riwayatTotal !== undefined;
          const primaryCount = riwayatKonseling ?? riwayatTotal ?? appSaved;
          const isActive = state.tanggal[0] === date;
          const isCheckingThis = checkingKey === date;

          let detail = '';
          if (isConfirmed) {
            if (riwayatKonseling !== undefined) {
              detail =
                riwayatKonseling !== riwayatTotal
                  ? `Konseling: ${riwayatKonseling} · Total Sehat: ${riwayatTotal}`
                  : `Konseling: ${riwayatKonseling}`;
            } else {
              detail = `Total Sehat: ${riwayatTotal}`;
            }
            if (appSaved > 0) detail += ` · App: ${appSaved}`;
          } else if (appSaved > 0) {
            detail = `Saved by app · tap ↻ to confirm`;
          } else {
            detail = `Queued · tap ↻ to check Riwayat`;
          }

          return (
            <View key={date} style={styles.trackerRow}>
              <View style={styles.trackerRowInfo}>
                <View style={styles.trackerDateLine}>
                  {isActive ? (
                    <View style={styles.activeDot} accessibilityElementsHidden />
                  ) : null}
                  <Text style={styles.trackerDateText} numberOfLines={1}>
                    {formatDisplayDate(date)}
                  </Text>
                </View>
                <Text style={styles.trackerDetailText} numberOfLines={2}>
                  {detail}
                </Text>
              </View>

              <View style={styles.trackerRowRight}>
                <View
                  style={[
                    styles.trackerCountBadge,
                    isConfirmed && primaryCount > 0 && styles.trackerCountBadgeConfirmed,
                  ]}
                >
                  <Text
                    style={[
                      styles.trackerCountText,
                      isConfirmed && primaryCount > 0 && styles.trackerCountTextConfirmed,
                    ]}
                  >
                    {primaryCount}
                  </Text>
                </View>
                {onCheckRiwayat ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Confirm ${formatDisplayDate(date)} from PCARE Riwayat`}
                    disabled={busy}
                    onPress={() => void runCheck(date)}
                    hitSlop={4}
                    style={({ pressed }) => [
                      styles.trackerRowSync,
                      busy && styles.skipPillDisabled,
                      pressed && !busy && styles.pressedSoft,
                    ]}
                  >
                    <Text style={styles.trackerRowSyncText}>
                      {isCheckingThis ? '…' : '↻'}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          );
        })
      )}

      {zeroDatesCount > 0 ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => setShowZeroDays((v) => !v)}
          style={({ pressed }) => [
            styles.trackerFooterToggle,
            pressed && styles.pressedSoft,
          ]}
        >
          <Text style={styles.trackerFooterToggleText}>
            {showZeroDays
              ? `Hide ${zeroDatesCount} empty ${zeroDatesCount === 1 ? 'day' : 'days'}`
              : `Show ${zeroDatesCount} empty ${zeroDatesCount === 1 ? 'day' : 'days'}`}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function PaceCard({
  state,
  expanded,
  onDelayFocus,
  onDelayBlur,
}: {
  state: PcareState;
  expanded: boolean;
  onDelayFocus?: () => void;
  onDelayBlur?: () => void;
}) {
  const [delayText, setDelayText] = useState(() =>
    formatDelaySeconds(state.delayMs),
  );
  const editingDelayRef = useRef(false);
  const delayInputRef = useRef<ComponentRef<typeof TextInput>>(null);

  useEffect(() => {
    if (!editingDelayRef.current) {
      setDelayText(formatDelaySeconds(state.delayMs));
    }
  }, [state.delayMs]);

  const commitDelay = useCallback(() => {
    editingDelayRef.current = false;
    store.setDelay(parseDelaySecondsToMs(delayText));
    setDelayText(formatDelaySeconds(store.get().delayMs));
  }, [delayText]);

  useEffect(() => {
    if (!expanded && editingDelayRef.current) {
      delayInputRef.current?.blur();
      commitDelay();
    }
  }, [commitDelay, expanded]);

  return (
    <View style={styles.paceCard}>
      <View style={styles.delayRow}>
        <View style={styles.delayLabels}>
          <Text style={styles.settingTitle}>Delay between entries</Text>
          <Text style={styles.settingHint}>
            Minimum {formatDelaySeconds(MIN_DELAY_MS)} s
          </Text>
        </View>
        <View style={styles.delayInputWrap}>
          <TextInput
            ref={delayInputRef}
            accessibilityLabel="Delay in seconds"
            style={styles.delayInput}
            value={delayText}
            onFocus={() => {
              editingDelayRef.current = true;
              onDelayFocus?.();
            }}
            onBlur={() => {
              commitDelay();
              onDelayBlur?.();
            }}
            onChangeText={(text) => {
              // Allow digits plus a single `.` or `,` decimal separator.
              const cleaned = text.replace(',', '.').replace(/[^0-9.]/g, '');
              const parts = cleaned.split('.');
              const next =
                parts.length > 2
                  ? `${parts[0]}.${parts.slice(1).join('')}`
                  : cleaned;
              setDelayText(next);
              const ms = parseDelaySecondsToMs(next);
              if (Number.isFinite(ms) && ms >= MIN_DELAY_MS) {
                store.setDelay(ms);
              }
            }}
            onEndEditing={commitDelay}
            onSubmitEditing={() => {
              commitDelay();
              Keyboard.dismiss();
            }}
            keyboardType="decimal-pad"
            returnKeyType="done"
            maxLength={6}
            placeholder="3"
            placeholderTextColor={colors.muted}
          />
          <Text style={styles.unitLabel}>s</Text>
        </View>
      </View>

      <View style={styles.rowDivider} />

      <View style={styles.skippedRow}>
        <View style={styles.skippedLabels}>
          <Text style={styles.settingTitle}>Skipped numbers</Text>
          <Text style={styles.settingHint}>
            {state.skipped.length === 0
              ? 'No blocked cards recorded'
              : `${state.skipped.length} blocked ${state.skipped.length === 1 ? 'card' : 'cards'} skipped this run`}
          </Text>
        </View>
        {state.skipped.length > 0 ? (
          <SketchButton
            label="Clear"
            variant="ghost"
            small
            quiet
            onPress={() => store.clearSkipped()}
          />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  shell: {
    backgroundColor: colors.paper,
    maxHeight: '60%',
  },
  shellBottom: {
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    borderTopWidth: 2,
    borderLeftWidth: 2,
    borderRightWidth: 2,
    borderColor: colors.ink,
    overflow: 'hidden',
  },
  shellExpandedOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 20,
    elevation: 12,
  },
  shellKeyboard: {
    maxHeight: '94%',
  },
  shellSide: {
    flex: 1,
    maxHeight: '100%',
    borderTopWidth: 2,
    borderTopColor: colors.ink,
    borderLeftWidth: 2,
    borderLeftColor: colors.ink,
  },
  grabberWrap: {
    alignItems: 'center',
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
  },
  stickyHeader: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.divider,
    backgroundColor: colors.paper,
  },
  stickyHeaderSide: {
    paddingTop: spacing.md,
  },
  grabberWrapCompact: {
    alignItems: 'center',
    paddingBottom: spacing.xs,
  },
  grabber: {
    width: 38,
    height: 4,
    borderRadius: radii.pill,
    backgroundColor: colors.divider,
  },
  scroll: {
    flexGrow: 0,
    flexShrink: 1,
  },
  scrollSide: {
    flexGrow: 1,
  },
  hidden: {
    display: 'none',
  },
  content: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.xl,
    gap: spacing.md,
  },
  contentSide: {
    paddingTop: spacing.md,
  },
  pressedSoft: {
    opacity: 0.72,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  headerTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flexShrink: 1,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  donePill: {
    minHeight: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: colors.tealDeep,
    borderWidth: 1.5,
    borderColor: colors.ink,
    justifyContent: 'center',
  },
  donePillText: {
    fontFamily: fonts.sans,
    fontSize: 13,
    fontWeight: '700',
    color: colors.surfacePure,
  },
  heading: {
    fontFamily: fonts.display,
    fontSize: 28,
    color: colors.ink,
    transform: [{ rotate: '-1deg' }],
  },
  summaryPill: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radii.pill,
    backgroundColor: colors.paperRecessed,
    borderWidth: 1,
    borderColor: colors.divider,
  },
  summaryPillText: {
    fontFamily: fonts.mono,
    fontSize: 12,
    color: colors.muted,
  },
  hidePill: {
    minHeight: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: colors.paperRecessed,
    borderWidth: 1.5,
    borderColor: colors.ink,
    justifyContent: 'center',
  },
  hidePillText: {
    fontFamily: fonts.sans,
    fontSize: 13,
    fontWeight: '700',
    color: colors.ink,
  },
  dock: {
    minHeight: 54,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
    backgroundColor: colors.surface,
    justifyContent: 'center',
    gap: spacing.sm,
  },
  dockSide: {
    borderLeftWidth: 2,
    borderLeftColor: colors.ink,
  },
  dockTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  dockLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  dockRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  activeDot: {
    width: 8,
    height: 8,
    borderRadius: radii.pill,
    backgroundColor: colors.primary,
    flexShrink: 0,
  },
  dockDate: {
    flexShrink: 1,
    fontFamily: fonts.mono,
    fontSize: 13,
    color: colors.ink,
  },
  moreChip: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radii.pill,
    backgroundColor: colors.paperRecessed,
  },
  moreChipText: {
    fontFamily: fonts.mono,
    fontSize: 11,
    color: colors.muted,
  },
  dockCounter: {
    fontFamily: fonts.mono,
    fontSize: 14,
    color: colors.tealDeep,
  },
  dockEmptyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  dockEmptyLabel: {
    fontFamily: fonts.sans,
    fontSize: 14,
    color: colors.muted,
  },
  dockOpenCue: {
    fontFamily: fonts.sans,
    fontSize: 14,
    fontWeight: '700',
    color: colors.tealDeep,
  },
  composerCard: {
    ...card,
    padding: spacing.lg,
    gap: spacing.md,
  },
  composerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  cardTitle: {
    fontFamily: fonts.display,
    fontSize: 22,
    color: colors.ink,
  },
  rangeBadge: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radii.pill,
    backgroundColor: colors.tealSoft,
    borderWidth: 1,
    borderColor: colors.primary,
  },
  rangeBadgeText: {
    fontFamily: fonts.mono,
    fontSize: 12,
    color: colors.tealDeep,
  },
  addRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
  },
  dateButton: {
    flex: 1,
    minWidth: 132,
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radii.md,
    borderWidth: 1.5,
    borderColor: colors.ink,
    backgroundColor: colors.paper,
  },
  dateButtonPicked: {
    backgroundColor: colors.tealSoft,
    borderColor: colors.tealDeep,
  },
  dateButtonText: {
    fontFamily: fonts.mono,
    fontSize: 13,
    color: colors.ink,
  },
  datePlaceholder: {
    fontFamily: fonts.sans,
    fontSize: 14,
    color: colors.muted,
  },
  qtyInput: {
    width: 76,
    flexShrink: 0,
    minHeight: 48,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.md,
    borderWidth: 1.5,
    borderColor: colors.ink,
    backgroundColor: colors.surfacePure,
    fontFamily: fonts.mono,
    fontSize: 16,
    color: colors.ink,
    textAlign: 'center',
  },
  error: {
    fontFamily: fonts.sans,
    fontSize: 13,
    fontWeight: '600',
    color: colors.dangerDeep,
  },
  notice: {
    fontFamily: fonts.sans,
    fontSize: 13,
    fontWeight: '600',
    color: colors.tealDeep,
  },
  emptyCard: {
    ...quietCard,
    padding: spacing.lg,
    gap: spacing.xs,
  },
  emptyTitle: {
    fontFamily: fonts.sans,
    fontSize: 15,
    fontWeight: '700',
    color: colors.ink,
  },
  emptyBody: {
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 19,
    color: colors.muted,
  },
  ledgerStack: {
    gap: spacing.md,
  },
  activeHeroCard: {
    ...heroCard,
    overflow: 'hidden',
  },
  activeHeroStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingLeft: spacing.lg,
    paddingRight: spacing.sm,
    paddingVertical: spacing.sm,
    backgroundColor: colors.tealSoft,
    borderBottomWidth: 1.5,
    borderBottomColor: colors.ink,
  },
  activeHeroTitleRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  activeHeroActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    flexShrink: 0,
  },
  skipPillButton: {
    minHeight: 34,
    paddingHorizontal: 10,
    borderRadius: radii.pill,
    borderWidth: 1.5,
    borderColor: colors.ink,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  skipPillDisabled: {
    opacity: 0.35,
  },
  skipPillText: {
    fontFamily: fonts.sans,
    fontSize: 12,
    fontWeight: '700',
    color: colors.ink,
  },
  activePill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: radii.pill,
    backgroundColor: colors.tealDeep,
  },
  activePillText: {
    fontFamily: fonts.sans,
    fontSize: 11,
    fontWeight: '700',
    color: colors.surfacePure,
  },
  activeHeroDate: {
    flexShrink: 1,
    fontFamily: fonts.mono,
    fontSize: 14,
    color: colors.ink,
  },
  activeHeroBody: {
    padding: spacing.lg,
    gap: spacing.sm,
  },
  activeMetricsRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  activeBigCounter: {
    fontFamily: fonts.mono,
    fontSize: 24,
    color: colors.ink,
  },
  activeBigTotal: {
    fontFamily: fonts.monoRegular,
    fontSize: 16,
    color: colors.muted,
  },
  activePct: {
    fontFamily: fonts.mono,
    fontSize: 14,
    color: colors.successDeep,
  },
  remainingCopy: {
    fontFamily: fonts.sans,
    fontSize: 13,
    color: colors.muted,
  },
  upcomingCard: {
    ...quietCard,
    overflow: 'hidden',
  },
  upcomingHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    backgroundColor: colors.paperRecessed,
  },
  sectionLabel: {
    fontFamily: fonts.sans,
    fontSize: 13,
    fontWeight: '700',
    color: colors.ink,
  },
  sectionCount: {
    fontFamily: fonts.mono,
    fontSize: 12,
    color: colors.muted,
  },
  upcomingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingLeft: spacing.lg,
    paddingRight: spacing.sm,
    paddingVertical: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.divider,
  },
  seqCircle: {
    width: 26,
    height: 26,
    borderRadius: radii.pill,
    backgroundColor: colors.paperRecessed,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  seqText: {
    fontFamily: fonts.mono,
    fontSize: 12,
    color: colors.muted,
  },
  upcomingInfo: {
    flex: 1,
    gap: 6,
  },
  upcomingTitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  upcomingDate: {
    flexShrink: 1,
    fontFamily: fonts.mono,
    fontSize: 13,
    color: colors.ink,
  },
  upcomingCounter: {
    fontFamily: fonts.mono,
    fontSize: 12,
    color: colors.muted,
  },
  removeIconButton: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  removeIconText: {
    fontFamily: fonts.mono,
    fontSize: 15,
    color: colors.dangerDeep,
  },
  paceCard: {
    ...quietCard,
    padding: spacing.lg,
    gap: spacing.md,
  },
  delayRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  delayLabels: {
    flex: 1,
    minWidth: 150,
    gap: 2,
  },
  settingTitle: {
    fontFamily: fonts.sans,
    fontSize: 14,
    fontWeight: '700',
    color: colors.ink,
  },
  settingHint: {
    fontFamily: fonts.sans,
    fontSize: 12,
    color: colors.muted,
  },
  delayInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  delayInput: {
    width: 78,
    flexShrink: 0,
    minHeight: 48,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.md,
    borderWidth: 1.5,
    borderColor: colors.ink,
    backgroundColor: colors.surfacePure,
    fontFamily: fonts.mono,
    fontSize: 16,
    color: colors.ink,
    textAlign: 'right',
  },
  unitLabel: {
    fontFamily: fonts.mono,
    fontSize: 13,
    color: colors.muted,
  },
  rowDivider: {
    height: 1,
    backgroundColor: colors.divider,
  },
  skippedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  skippedLabels: {
    flex: 1,
    gap: 2,
  },
  trackerCard: {
    ...quietCard,
    overflow: 'hidden',
  },
  trackerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    backgroundColor: colors.paperRecessed,
  },
  trackerTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  trackerTotalPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radii.pill,
    backgroundColor: colors.tealSoft,
    borderWidth: 1,
    borderColor: colors.primary,
  },
  trackerTotalPillText: {
    fontFamily: fonts.mono,
    fontSize: 11,
    color: colors.tealDeep,
  },
  trackerFooterToggle: {
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
    borderTopWidth: 1,
    borderTopColor: colors.divider,
    alignItems: 'center',
  },
  trackerFooterToggleText: {
    fontFamily: fonts.sans,
    fontSize: 12,
    fontWeight: '700',
    color: colors.muted,
  },
  trackerHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  trackerGhostBtn: {
    minHeight: 34,
    paddingHorizontal: 10,
    borderRadius: radii.pill,
    justifyContent: 'center',
  },
  trackerGhostBtnText: {
    fontFamily: fonts.sans,
    fontSize: 12,
    fontWeight: '700',
    color: colors.muted,
  },
  trackerSyncBtn: {
    minHeight: 34,
    paddingHorizontal: 11,
    borderRadius: radii.pill,
    borderWidth: 1.5,
    borderColor: colors.ink,
    backgroundColor: colors.surface,
    justifyContent: 'center',
  },
  trackerSyncBtnText: {
    fontFamily: fonts.sans,
    fontSize: 12,
    fontWeight: '700',
    color: colors.ink,
  },
  trackerError: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    fontFamily: fonts.sans,
    fontSize: 12,
    fontWeight: '600',
    color: colors.dangerDeep,
  },
  trackerEmpty: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 18,
    color: colors.muted,
  },
  trackerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingLeft: spacing.lg,
    paddingRight: spacing.sm,
    paddingVertical: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.divider,
  },
  trackerRowInfo: {
    flex: 1,
    gap: 2,
  },
  trackerDateLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  trackerDateText: {
    flexShrink: 1,
    fontFamily: fonts.mono,
    fontSize: 13,
    color: colors.ink,
  },
  trackerDetailText: {
    fontFamily: fonts.sans,
    fontSize: 12,
    color: colors.muted,
  },
  trackerRowRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    flexShrink: 0,
  },
  trackerCountBadge: {
    minWidth: 44,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.pill,
    backgroundColor: colors.paperRecessed,
    borderWidth: 1,
    borderColor: colors.divider,
    alignItems: 'center',
  },
  trackerCountBadgeConfirmed: {
    backgroundColor: colors.tealSoft,
    borderColor: colors.primary,
  },
  trackerCountText: {
    fontFamily: fonts.mono,
    fontSize: 14,
    color: colors.ink,
  },
  trackerCountTextConfirmed: {
    color: colors.tealDeep,
  },
  trackerRowSync: {
    minWidth: 40,
    minHeight: 40,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  trackerRowSyncText: {
    fontFamily: fonts.mono,
    fontSize: 17,
    color: colors.tealDeep,
  },
});
