/**
 * Shared state and bridge types for the PCARE Helper Android port.
 *
 * Keys map 1:1 to the Chrome extension's `chrome.storage.local` keys from
 * ANDROID_PORT.md section 4, with one deliberate change: queue dates are
 * stored as plain `YYYY-MM-DD` strings instead of full UTC timestamps so the
 * injected engine formats them identically in every timezone.
 */

export type DateRecord = {
  /** Cumulative entries saved by PCARE Helper for this date (persists after queue completes). */
  appSaved: number;
  /** Last confirmed Kunjungan Sehat total from PCARE Riwayat Pendaftaran Peserta. */
  riwayatTotal?: number;
  /** Last confirmed Konseling (Poli 021) count from Riwayat when detectable. */
  riwayatKonseling?: number;
  /** Timestamp (ms) of the last Riwayat confirmation. */
  riwayatAt?: number;
};

export type PcareState = {
  /** ISO date queue (FIFO). `tanggal[0]` is the active date. */
  tanggal: string[];
  /** Remaining goal count per date. */
  dateGoals: Record<string, number>;
  /** Immutable original goal count per date. */
  initialGoals: Record<string, number>;
  /** Defaults to true: the bot never auto-starts. */
  paused: boolean;
  /** Inter-entry delay in ms. Minimum 200, UI default 8000 (8 s). */
  delayMs: number;
  /** Blocked card numbers, never retried for the current run. */
  skipped: string[];
  /** Whether the PCARE login page auto-fills/submits saved credentials. */
  autoLoginEnabled: boolean;
  /** Persistent per-date input ledger (app saves + confirmed PCARE Riwayat counts). */
  dateHistory: Record<string, DateRecord>;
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
  | { type: 'recordSaved'; date: string }
  | { type: 'riwayatCount'; date: string; total: number; konseling: number | null }
  | {
      type: 'riwayatResult';
      id: number;
      ok: boolean;
      date?: string;
      total?: number;
      konseling?: number | null;
      error?: string;
    }
  | { type: 'riwayatScanProgress'; id: number; done: number; total: number; date: string }
  | {
      type: 'riwayatScanDone';
      id: number;
      ok: boolean;
      scanned: number;
      cancelled?: boolean;
      noSection?: boolean;
      error?: string;
    }
  | { type: 'status'; text: string }
  | { type: 'loginStatus'; text: string }
  | { type: 'loginErrorDetail'; detail: string }
  | { type: 'engineReady' }
  | { type: 'needEngine' }
  | { type: 'reload'; reason: string }
  | { type: 'log'; text: string };

/** Envelope with per-context id, sequence, and navigation generation to drop stale-page messages. */
export type EngineMessage = EngineMessageBase & {
  ctx?: string;
  seq?: number;
  navGen?: number;
};

export const DEFAULT_STATE: PcareState = {
  tanggal: [],
  dateGoals: {},
  initialGoals: {},
  paused: true,
  delayMs: 8000,
  skipped: [],
  autoLoginEnabled: true,
  dateHistory: {},
};
