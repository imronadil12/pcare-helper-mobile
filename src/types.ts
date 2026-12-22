/**
 * Shared state and bridge types for the PCARE Helper Android port.
 *
 * Keys map 1:1 to the Chrome extension's `chrome.storage.local` keys from
 * ANDROID_PORT.md section 4, with one deliberate change: queue dates are
 * stored as plain `YYYY-MM-DD` strings instead of full UTC timestamps so the
 * injected engine formats them identically in every timezone.
 */

export type PcareState = {
  /** ISO date queue (FIFO). `tanggal[0]` is the active date. */
  tanggal: string[];
  /** Remaining goal count per date. */
  dateGoals: Record<string, number>;
  /** Immutable original goal count per date. */
  initialGoals: Record<string, number>;
  /** Defaults to true: the bot never auto-starts. */
  paused: boolean;
  /** Inter-entry delay in ms. Minimum 200, UI default 3000 (3 s). */
  delayMs: number;
  /** Blocked card numbers, never retried for the current run. */
  skipped: string[];
  /** Whether the PCARE login page auto-fills/submits saved credentials. */
  autoLoginEnabled: boolean;
};

export type StateKey =
  | 'tanggal'
  | 'dateGoals'
  | 'initialGoals'
  | 'paused'
  | 'delayMs'
  | 'skipped';

type EngineMessageBase =
  | { type: 'getState'; id: number }
  | { type: 'setState'; id: number; key: StateKey; value: string }
  | { type: 'fetchNumber'; id: number }
  | { type: 'status'; text: string }
  | { type: 'loginStatus'; text: string }
  | { type: 'engineReady' }
  | { type: 'reload'; reason: string }
  | { type: 'log'; text: string };

/** Envelope with per-context id + sequence so duplicate deliveries can be dropped. */
export type EngineMessage = EngineMessageBase & { ctx?: string; seq?: number };

export const DEFAULT_STATE: PcareState = {
  tanggal: [],
  dateGoals: {},
  initialGoals: {},
  paused: true,
  delayMs: 3000,
  skipped: [],
  autoLoginEnabled: true,
};
