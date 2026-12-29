import { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { formatDelaySeconds, store } from '../store';
import {
  colors,
  fonts,
  heroCard,
  quietCard,
  radii,
  spacing,
} from '../theme';
import { PcareState } from '../types';
import {
  formatDisplayDate,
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
  riwayatScan?: { done: number; total: number } | null;
  riwayatScanError?: string | null;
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
  riwayatScan = null,
  riwayatScanError = null,
  onScanLast30Days,
  onCancelRiwayatScan,
  variant = 'bottom',
}: Props) {
  const side = variant === 'side';
  const [lastQty, setLastQty] = useState(1000);
  const [addNotice, setAddNotice] = useState<string | null>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const wasExpandedRef = useRef(expanded);

  useEffect(() => {
    const wasExpanded = wasExpandedRef.current;
    wasExpandedRef.current = expanded;
    if (expanded || !wasExpanded) return;
    setCalendarOpen(false);
  }, [expanded]);

  useEffect(() => {
    onEditingChange?.(calendarOpen);
  }, [calendarOpen, onEditingChange]);

  const handleOpenCalendar = useCallback(() => {
    setAddNotice(null);
    setCalendarOpen(true);
  }, []);

  const handleCalendarConfirm = useCallback(
    (nextStart: string, nextEnd: string | null, qty: number): string | null => {
      setLastQty(qty);
      const isRange = Boolean(nextEnd && nextEnd !== nextStart);
      if (!isRange) {
        const err = store.addDate(nextStart, qty);
        if (err) return err;
        setAddNotice(`Added ${formatDisplayDate(nextStart)} (${qty} goal).`);
        return null;
      }
      const res = store.addDateRange(nextStart, nextEnd!, qty);
      if (res.error) return res.error;
      setAddNotice(
        res.skipped > 0
          ? `Added ${res.added} ${res.added === 1 ? 'date' : 'dates'} (${res.skipped} already queued) · ${qty} each.`
          : `Added ${res.added} ${res.added === 1 ? 'date' : 'dates'} · ${qty} each.`,
      );
      return null;
    },
    [],
  );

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
            onToggle={onToggle}
          />
        </View>
      ) : null}

      <ScrollView
        style={[
          styles.scroll,
          side && styles.scrollSide,
          !expanded && styles.hidden,
        ]}
        contentContainerStyle={[styles.content, side && styles.contentSide]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.addActionWrap}>
          <SketchButton
            label="+ Add visit dates"
            accessibilityLabel="Add visit dates"
            accessibilityHint="Opens the calendar to pick visit dates and entries goal"
            onPress={handleOpenCalendar}
          />
          {addNotice ? (
            <Text style={styles.notice} accessibilityLiveRegion="polite">
              {addNotice}
            </Text>
          ) : null}
        </View>
        <QueueLedger state={state} onSkip={onSkip} />
        <PaceCard state={state} />
      </ScrollView>

      <SketchCalendarModal
        visible={calendarOpen}
        initialStart={null}
        initialEnd={null}
        initialQty={lastQty}
        queuedDates={state.tanggal}
        dateHistory={state.dateHistory}
        riwayatScan={riwayatScan}
        riwayatScanError={riwayatScanError}
        onScanLast30Days={onScanLast30Days}
        onCancelRiwayatScan={onCancelRiwayatScan}
        onConfirm={handleCalendarConfirm}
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
  onToggle,
}: {
  totalRemaining: number;
  dateCount: number;
  delayMs: number;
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
        {onToggle ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Hide queue panel"
            onPress={onToggle}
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
              if (!rec || rec.riwayatKonseling === undefined) return '';
              return ` · Konseling: ${rec.riwayatKonseling}`;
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

const MIN_STEPPER_SEC = 1;
const MAX_STEPPER_SEC = 60;

function PaceCard({ state }: { state: PcareState }) {
  const delaySec = Math.max(MIN_STEPPER_SEC, Math.round(state.delayMs / 1000));
  const atMin = delaySec <= MIN_STEPPER_SEC;
  const atMax = delaySec >= MAX_STEPPER_SEC;

  const stepDelay = (delta: number) => {
    const next = Math.min(
      MAX_STEPPER_SEC,
      Math.max(MIN_STEPPER_SEC, delaySec + delta),
    );
    store.setDelay(next * 1000);
  };

  return (
    <View style={styles.paceCard}>
      <View style={styles.delayRow}>
        <View style={styles.delayLabels}>
          <Text style={styles.settingTitle}>Delay between entries</Text>
          <Text style={styles.settingHint}>Seconds between saves</Text>
        </View>
        <View style={styles.stepper}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Decrease delay by 1 second"
            accessibilityState={{ disabled: atMin }}
            disabled={atMin}
            onPress={() => stepDelay(-1)}
            hitSlop={4}
            style={({ pressed }) => [
              styles.stepperBtn,
              atMin && styles.stepperBtnDisabled,
              pressed && !atMin && styles.pressedSoft,
            ]}
          >
            <Text style={styles.stepperBtnText}>−</Text>
          </Pressable>
          <Text
            style={styles.stepperValue}
            accessibilityLabel={`${formatDelaySeconds(state.delayMs)} seconds`}
          >
            {`${formatDelaySeconds(state.delayMs)}s`}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Increase delay by 1 second"
            accessibilityState={{ disabled: atMax }}
            disabled={atMax}
            onPress={() => stepDelay(1)}
            hitSlop={4}
            style={({ pressed }) => [
              styles.stepperBtn,
              atMax && styles.stepperBtnDisabled,
              pressed && !atMax && styles.pressedSoft,
            ]}
          >
            <Text style={styles.stepperBtnText}>+</Text>
          </Pressable>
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
  addActionWrap: {
    gap: spacing.xs,
  },
  notice: {
    fontFamily: fonts.sans,
    fontSize: 13,
    fontWeight: '600',
    color: colors.tealDeep,
    paddingHorizontal: spacing.xs,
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
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  stepperBtn: {
    width: 44,
    height: 44,
    borderRadius: radii.pill,
    borderWidth: 1.5,
    borderColor: colors.ink,
    backgroundColor: colors.surfacePure,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperBtnDisabled: {
    opacity: 0.35,
  },
  stepperBtnText: {
    fontFamily: fonts.mono,
    fontSize: 20,
    lineHeight: 22,
    color: colors.ink,
  },
  stepperValue: {
    minWidth: 44,
    textAlign: 'center',
    fontFamily: fonts.mono,
    fontSize: 16,
    color: colors.ink,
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
});
