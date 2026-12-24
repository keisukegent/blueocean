// Date helpers that work on plain "YYYY-MM-DD" strings in UTC to avoid timezone drift.

export function parseISO(d: string): Date {
  const [y, m, day] = d.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, day));
}

export function toISO(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(d: string, n: number): string {
  const t = parseISO(d);
  t.setUTCDate(t.getUTCDate() + n);
  return toISO(t);
}

export function diffDays(a: string, b: string): number {
  return Math.round((parseISO(b).getTime() - parseISO(a).getTime()) / 86400000);
}

/** "YYYY-MM" of a date string. */
export function monthOf(d: string): string {
  return d.slice(0, 7);
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function monthStart(month: string): string {
  return `${month}-01`;
}

/** Exclusive end: first day of the next month. */
export function monthEnd(month: string): string {
  return addDays(monthStart(month), daysInMonth(month));
}

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  return toISO(t).slice(0, 7);
}

/** 0 = Sunday … 6 = Saturday */
export function dayOfWeek(d: string): number {
  return parseISO(d).getUTCDay();
}

export const DOW_JA = ["日", "月", "火", "水", "木", "金", "土"];

/** Today's date in Japan. */
export function todayJST(now: Date = new Date()): string {
  return toISO(new Date(now.getTime() + 9 * 3600 * 1000));
}

/** Normalise many date shapes (Date, "2026/9/3", "2026-09-03 00:00", Excel serial) to ISO. */
export function normalizeDate(v: unknown): string | null {
  if (v == null || v === "") return null;
  if (v instanceof Date) {
    return isNaN(v.getTime()) ? null : toISO(v);
  }
  if (typeof v === "number") {
    // Excel serial date (days since 1899-12-30)
    const t = new Date(Date.UTC(1899, 11, 30) + v * 86400000);
    return toISO(t);
  }
  const s = String(v).trim();
  const m = s.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/);
  if (!m) return null;
  return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
}

/** The fiscal year starts in July: 2026年度 = 2026-07-01 .. 2027-06-30. */
export const FY_START_MONTH = 7;

export function fiscalYearOf(date: string): number {
  const y = Number(date.slice(0, 4));
  return Number(date.slice(5, 7)) >= FY_START_MONTH ? y : y - 1;
}

/** Date range of a fiscal year; `to` is exclusive. */
export function fiscalYearRange(fy: number): { from: string; to: string } {
  const mm = String(FY_START_MONTH).padStart(2, "0");
  return { from: `${fy}-${mm}-01`, to: `${fy + 1}-${mm}-01` };
}

export const fyLabel = (fy: number) => `${fy}年度`;

/** Same calendar day n years away (29 Feb becomes 28 Feb). */
export function shiftYears(date: string, n: number): string {
  const y = Number(date.slice(0, 4)) + n;
  let md = date.slice(4);
  if (md === "-02-29" && !(y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0))) md = "-02-28";
  return `${y}${md}`;
}
