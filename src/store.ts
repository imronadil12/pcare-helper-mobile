import AsyncStorage from '@react-native-async-storage/async-storage';

import { DEFAULT_STATE, type PcareState, type StateKey } from './types';
import {
  expandDateRange,
  isValidDateKey,
  MAX_DATE_RANGE_DAYS,
} from './utils/date';

const STORAGE_KEY = '@pcare-helper/state/v1';
export const MIN_DELAY_MS = 200;

/** Formats a delay in ms as seconds for UI display (e.g. `300` -> `"0.3"`). */
export function formatDelaySeconds(ms: number): string {
  return String(Number((ms / 1000).toFixed(2)));
}

/** Parses a seconds input (accepting `.` or `,`) into ms, or NaN if empty/invalid. */
export function parseDelaySecondsToMs(raw: string): number {
  const normalized = raw.trim().replace(',', '.');
  if (!normalized || normalized === '.') return Number.NaN;
  const seconds = Number(normalized);
  return Number.isFinite(seconds) ? Math.round(seconds * 1000) : Number.NaN;
}

type Listener = () => void;

/**
 * Single source of truth shared by the React UI and the WebView-injected
 * engine. Mutations are synchronous for the UI; persistence is serialized on
 * a promise chain so a fast getState() from the engine never observes a
 * half-written snapshot.
 */
class StateStore {
  private state: PcareState = { ...DEFAULT_STATE, tanggal: [], dateGoals: {}, initialGoals: {}, skipped: [] };
  private listeners = new Set<Listener>();
  private persistChain: Promise<void> = Promise.resolve();
  private readyPromise: Promise<void> | null = null;

  /** Resolves once the persisted snapshot has been read from disk. */
  get ready(): Promise<void> {
    return this.load();
  }

  load(): Promise<void> {
    if (!this.readyPromise) {
      this.readyPromise = (async () => {
        try {
          const raw = await AsyncStorage.getItem(STORAGE_KEY);
          if (!raw) return;
          const parsed = JSON.parse(raw) as Partial<PcareState>;
          this.state = this.sanitize(parsed);
        } catch (e) {
          console.warn('[store] failed to load persisted state', e);
        } finally {
          this.notify();
        }
      })();
    }
    return this.readyPromise;
  }

  getSnapshot = (): PcareState => this.state;

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  get(): PcareState {
    return this.state;
  }

  /**
   * Bridge entry point used by the injected engine (mirrors
   * `chrome.storage.local.set({key: value})`).
   */
  async set(key: StateKey, value: string): Promise<void> {
    switch (key) {
      case 'tanggal':
        this.mutate((s) => ({ ...s, tanggal: this.readStringList(value) }));
        break;
      case 'dateGoals':
        this.mutate((s) => ({ ...s, dateGoals: this.readCountMap(value) }));
        break;
      case 'initialGoals':
        this.mutate((s) => ({ ...s, initialGoals: this.readCountMap(value) }));
        break;
      case 'paused':
        this.mutate((s) => ({ ...s, paused: value !== 'false' }));
        break;
      case 'delayMs': {
        const parsed = Math.trunc(Number(value));
        const clamped = Number.isFinite(parsed) && parsed >= MIN_DELAY_MS ? parsed : MIN_DELAY_MS;
        this.mutate((s) => ({ ...s, delayMs: clamped }));
        break;
      }
      case 'skipped':
        this.mutate((s) => ({ ...s, skipped: this.readStringList(value) }));
        break;
      default:
        break;
    }
    await this.persistChain;
  }

  /** Returns null on success, an error message otherwise (popup.js rules). */
  addDate(iso: string, qty: number): string | null {
    if (!iso.trim()) return 'Select a date first.';
    if (!isValidDateKey(iso)) return 'That date is not valid.';
    if (!Number.isInteger(qty) || qty < 1) return 'Goal must be at least 1.';
    if (this.state.tanggal.includes(iso)) return 'This date is already in the queue.';

    this.mutate((s) => ({
      ...s,
      tanggal: [...s.tanggal, iso],
      dateGoals: { ...s.dateGoals, [iso]: qty },
      initialGoals: { ...s.initialGoals, [iso]: qty },
    }));
    return null;
  }

  /** Atomically queues every date in an inclusive range (skipping duplicates). */
  addDateRange(
    startIso: string,
    endIso: string,
    qty: number,
  ): { added: number; skipped: number; error: string | null } {
    if (!startIso.trim() || !endIso.trim()) {
      return { added: 0, skipped: 0, error: 'Select both start and end dates.' };
    }
    if (!isValidDateKey(startIso) || !isValidDateKey(endIso)) {
      return { added: 0, skipped: 0, error: 'One of those dates is not valid.' };
    }
    if (endIso < startIso) {
      return { added: 0, skipped: 0, error: 'End date must be on or after start date.' };
    }
    if (!Number.isInteger(qty) || qty < 1) {
      return { added: 0, skipped: 0, error: 'Goal must be at least 1.' };
    }
    const allDates = expandDateRange(startIso, endIso, MAX_DATE_RANGE_DAYS);
    if (!allDates) {
      return {
        added: 0,
        skipped: 0,
        error: `Choose a range of at most ${MAX_DATE_RANGE_DAYS} days.`,
      };
    }
    const existing = new Set(this.state.tanggal);
    const toAdd = allDates.filter((iso) => !existing.has(iso));
    const skipped = allDates.length - toAdd.length;
    if (toAdd.length === 0) {
      return {
        added: 0,
        skipped,
        error: 'All dates in this range are already in the queue.',
      };
    }

    this.mutate((s) => {
      const dateGoals = { ...s.dateGoals };
      const initialGoals = { ...s.initialGoals };
      toAdd.forEach((iso) => {
        dateGoals[iso] = qty;
        initialGoals[iso] = qty;
      });
      return {
        ...s,
        tanggal: [...s.tanggal, ...toAdd],
        dateGoals,
        initialGoals,
      };
    });
    return { added: toAdd.length, skipped, error: null };
  }

  removeDate(date: string): void {
    if (!this.state.tanggal.includes(date)) return;
    this.mutate((s) => {
      const tanggal = s.tanggal.filter((d) => d !== date);
      const dateGoals = { ...s.dateGoals };
      const initialGoals = { ...s.initialGoals };
      delete dateGoals[date];
      delete initialGoals[date];
      return { ...s, tanggal, dateGoals, initialGoals };
    });
  }

  /** Rotates the first date to the end of the queue without deleting its progress. */
  skipDate(expectedFirst?: string): boolean {
    const [first, ...rest] = this.state.tanggal;
    if (!first || rest.length === 0) return false;
    if (expectedFirst !== undefined && first !== expectedFirst) return false;
    this.mutate((s) => ({
      ...s,
      tanggal: [...rest, first],
    }));
    return true;
  }

  setAutoLoginEnabled(enabled: boolean): void {
    const next = Boolean(enabled);
    if (this.state.autoLoginEnabled === next) return;
    this.mutate((s) => ({ ...s, autoLoginEnabled: next }));
  }

  clearSkipped(): void {
    this.mutate((s) => ({ ...s, skipped: [] }));
  }

  setDelay(ms: number): void {
    const clamped = Number.isFinite(ms) && ms >= MIN_DELAY_MS ? Math.trunc(ms) : MIN_DELAY_MS;
    this.mutate((s) => ({ ...s, delayMs: clamped }));
  }

  private mutate(produce: (state: PcareState) => PcareState): void {
    const next = produce(this.state);
    if (next === this.state) return;
    this.state = next;
    this.notify();
    this.persistChain = this.persistChain
      .then(() => AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next)))
      .catch((e) => console.warn('[store] failed to persist state', e));
  }

  private notify(): void {
    this.listeners.forEach((listener) => listener());
  }

  private readStringList(value: string): string[] {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed)
        ? parsed.filter((item): item is string => typeof item === 'string')
        : [];
    } catch {
      return [];
    }
  }

  private readCountMap(value: string): Record<string, number> {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      const out: Record<string, number> = {};
      Object.entries(parsed as Record<string, unknown>).forEach(([key, raw]) => {
        const count = Math.trunc(Number(raw));
        if (Number.isFinite(count) && count >= 0) out[key] = count;
      });
      return out;
    } catch {
      return {};
    }
  }

  private sanitize(raw: Partial<PcareState>): PcareState {
    const tanggal = Array.isArray(raw.tanggal)
      ? raw.tanggal.filter((d): d is string => typeof d === 'string' && isValidDateKey(d))
      : [];
    const goals = this.sanitizeCountMap(raw.dateGoals);
    const initials = this.sanitizeCountMap(raw.initialGoals);
    const delay = Math.trunc(Number(raw.delayMs));
    return {
      tanggal,
      dateGoals: goals,
      initialGoals: initials,
      paused: raw.paused !== false,
      delayMs: Number.isFinite(delay) && delay >= MIN_DELAY_MS ? delay : DEFAULT_STATE.delayMs,
      skipped: Array.isArray(raw.skipped)
        ? raw.skipped.filter((n): n is string => typeof n === 'string')
        : [],
      autoLoginEnabled: raw.autoLoginEnabled !== false,
    };
  }

  private sanitizeCountMap(raw: unknown): Record<string, number> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out: Record<string, number> = {};
    Object.entries(raw as Record<string, unknown>).forEach(([key, value]) => {
      const count = Math.trunc(Number(value));
      if (isValidDateKey(key) && Number.isFinite(count) && count >= 0) out[key] = count;
    });
    return out;
  }
}

export const store = new StateStore();
