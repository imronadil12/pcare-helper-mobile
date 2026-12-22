const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;
const FULL_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export const WEEKDAY_LABELS = DAYS;

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Convert a Date to a local `YYYY-MM-DD` key (no UTC shift). */
export function toDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** True when the key looks like a real calendar date. */
export function isValidDateKey(iso: string): boolean {
  if (!DATE_KEY_RE.test(iso)) return false;
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return (
    date.getFullYear() === y &&
    date.getMonth() === m - 1 &&
    date.getDate() === d
  );
}

/** `2026-03-30` -> `Mon, 30 Mar 2026`. */
export function formatDisplayDate(iso: string): string {
  const match = DATE_KEY_RE.exec(iso);
  if (!match) return iso;
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return `${DAYS[date.getDay()]}, ${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

/** `2026-08-20` -> `20 Aug`. */
export function formatShortDate(iso: string): string {
  if (!DATE_KEY_RE.test(iso)) return iso;
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return `${date.getDate()} ${MONTHS[date.getMonth()]}`;
}

/** `(2026, 7)` -> `August 2026` (month is 0-based). */
export function formatMonthYear(year: number, month: number): string {
  return `${FULL_MONTHS[month]} ${year}`;
}

/**
 * Builds a Sun–Sat month grid of `YYYY-MM-DD` keys (null for leading/trailing
 * blank cells). `month` is 0-based (0 = January).
 */
export function buildMonthGrid(year: number, month: number): Array<string | null> {
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: Array<string | null> = [];
  for (let i = 0; i < firstDay; i++) cells.push(null);
  for (let day = 1; day <= daysInMonth; day++) {
    cells.push(toDateKey(new Date(year, month, day)));
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

/**
 * Pure tap reducer for calendar range selection:
 * - First tap (or tapping after a complete range) starts a new selection.
 * - Second tap after start completes the range (swapping if earlier than start).
 */
export function selectCalendarDate(
  start: string | null,
  end: string | null,
  tapped: string,
): { start: string; end: string | null } {
  if (!start || end) {
    return { start: tapped, end: null };
  }
  if (tapped === start) {
    return { start, end: null };
  }
  if (tapped < start) {
    return { start: tapped, end: start };
  }
  return { start, end: tapped };
}

export const MAX_DATE_RANGE_DAYS = 62;

/**
 * Expands an inclusive `YYYY-MM-DD` range into calendar date keys using local
 * Y/M/D increments (immune to DST hour shifts). Returns null if invalid,
 * reversed, or longer than `maxDays`.
 */
export function expandDateRange(
  startIso: string,
  endIso: string,
  maxDays = MAX_DATE_RANGE_DAYS,
): string[] | null {
  if (!isValidDateKey(startIso) || !isValidDateKey(endIso)) return null;
  if (endIso < startIso) return null;
  const [y, m, d] = startIso.split('-').map(Number);
  const out: string[] = [];
  for (let offset = 0; offset < maxDays; offset++) {
    const key = toDateKey(new Date(y, m - 1, d + offset));
    out.push(key);
    if (key === endIso) return out;
  }
  return null;
}

/** Returns local `YYYY-MM-DD` keys for `days` days back from `from` (inclusive, newest first). */
export function getPastDateKeys(days = 30, from = new Date()): string[] {
  const count = Math.max(1, Math.trunc(days));
  const y = from.getFullYear();
  const m = from.getMonth();
  const d = from.getDate();
  const out: string[] = [];
  for (let offset = 0; offset < count; offset++) {
    out.push(toDateKey(new Date(y, m, d - offset)));
  }
  return out;
}
