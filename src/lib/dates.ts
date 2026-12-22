// Dates are ISO strings (YYYY-MM-DD) everywhere; all math is done in UTC so
// that time zones and daylight saving never shift a day.

export type Unit = 'work' | 'calendar';

const DAY = 86400000;

export function toMs(iso: string): number {
  return Date.parse(iso + 'T00:00:00Z');
}

export function fromMs(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function today(): string {
  const d = new Date();
  return fromMs(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
}

/** 0 = Sunday ... 6 = Saturday */
export function weekday(iso: string): number {
  return new Date(toMs(iso)).getUTCDay();
}

/** Work days are Sunday to Thursday. */
export function isWorkday(iso: string): boolean {
  const d = weekday(iso);
  return d !== 5 && d !== 6;
}

export function addDays(iso: string, n: number): string {
  return fromMs(toMs(iso) + n * DAY);
}

/** n work days after iso. n = 0 returns iso unchanged, even on a weekend. */
export function addWorkDays(iso: string, n: number): string {
  let d = iso;
  let left = n;
  while (left > 0) {
    d = addDays(d, 1);
    if (isWorkday(d)) left--;
  }
  return d;
}

export function daysBetween(a: string, b: string): number {
  return Math.round((toMs(b) - toMs(a)) / DAY);
}

/** Work days from a to b; 0 when b is not after a. */
export function workDaysBetween(a: string, b: string): number {
  let n = 0;
  let d = a;
  while (d < b) {
    d = addDays(d, 1);
    if (isWorkday(d)) n++;
  }
  return n;
}

export function advance(iso: string, gap: number, unit: Unit): string {
  return unit === 'calendar' ? addDays(iso, gap) : addWorkDays(iso, gap);
}

export function gapBetween(a: string, b: string, unit: Unit): number {
  return unit === 'calendar' ? Math.max(daysBetween(a, b), 0) : workDaysBetween(a, b);
}

/** Sunday that starts the week containing iso. */
export function weekStart(iso: string): string {
  return addDays(iso, -weekday(iso));
}

// One display format for everyone, whatever the browser language: dd-mm-yy.
// Storage is always YYYY-MM-DD.
export function fmt(iso: string | null | undefined): string {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}-${m}-${y.slice(2)}`;
}

/** Day and month only (dd-mm), for tight spaces. */
export function fmtShort(iso: string | null | undefined): string {
  return iso ? fmt(iso).slice(0, 5) : '';
}

/**
 * Read a typed date as day, month, year. Accepts - / . or spaces between the
 * parts and a 2 or 4 digit year (26 means 2026). Returns null when it is not
 * a real date, so 31-02-26 is refused rather than rolled over.
 */
export function parseDate(text: string): string | null {
  const m = text.trim().match(/^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{2}|\d{4})$/);
  if (!m) return null;
  const d = Number(m[1]), mo = Number(m[2]), y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const ms = Date.parse(iso + 'T00:00:00Z');
  return !isNaN(ms) && fromMs(ms) === iso ? iso : null;
}

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
