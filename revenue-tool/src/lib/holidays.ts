// Japanese national holidays (incl. substitute holidays). Update once a year
// from the Cabinet Office list: https://www8.cao.go.jp/chosei/shukujitsu/gaiyou.html
import { addDays, dayOfWeek } from "./dates";

const LIST: Record<string, string[]> = {
  "2023": ["01-01", "01-02", "01-09", "02-11", "02-23", "03-21", "04-29", "05-03", "05-04", "05-05", "07-17", "08-11", "09-18", "09-23", "10-09", "11-03", "11-23"],
  "2024": ["01-01", "01-08", "02-11", "02-12", "02-23", "03-20", "04-29", "05-03", "05-04", "05-05", "05-06", "07-15", "08-11", "08-12", "09-16", "09-22", "09-23", "10-14", "11-03", "11-04", "11-23"],
  "2025": ["01-01", "01-13", "02-11", "02-23", "02-24", "03-20", "04-29", "05-03", "05-04", "05-05", "05-06", "07-21", "08-11", "09-15", "09-23", "10-13", "11-03", "11-23", "11-24"],
  "2026": ["01-01", "01-12", "02-11", "02-23", "03-20", "04-29", "05-03", "05-04", "05-05", "05-06", "07-20", "08-11", "09-21", "09-22", "09-23", "10-12", "11-03", "11-23"],
  "2027": ["01-01", "01-11", "02-11", "02-23", "03-21", "03-22", "04-29", "05-03", "05-04", "05-05", "07-19", "08-11", "09-20", "09-23", "10-11", "11-03", "11-23"],
  "2028": ["01-01", "01-10", "02-11", "02-23", "03-20", "04-29", "05-03", "05-04", "05-05", "07-17", "08-11", "09-18", "09-22", "10-09", "11-03", "11-23"],
};

const SET = new Set(Object.entries(LIST).flatMap(([y, ds]) => ds.map((d) => `${y}-${d}`)));

export function isHoliday(d: string): boolean {
  return SET.has(d);
}

/** Peak seasons in Okinawa vacation rental demand: New Year, Golden Week, Obon. */
export function isPeakSeason(d: string): boolean {
  const md = d.slice(5);
  return (
    md >= "12-29" || md <= "01-03" ||
    (md >= "04-29" && md <= "05-05") ||
    (md >= "08-10" && md <= "08-16")
  );
}

export type NightType = "weekday" | "friday" | "weekend" | "peak";

/**
 * Classify a stay night by its date (the night of `d`, checking out `d+1`).
 * A night before a holiday or Sunday counts as weekend (Saturday / 連休).
 */
export function nightType(d: string): NightType {
  if (isPeakSeason(d)) return "peak";
  const next = addDays(d, 1);
  const dow = dayOfWeek(d);
  if (dow === 6 || isHoliday(next)) return "weekend";
  if (dow === 5) return "friday";
  return "weekday";
}

export const NIGHT_TYPE_JA: Record<NightType, string> = {
  weekday: "平日",
  friday: "金曜",
  weekend: "土曜・祝前日",
  peak: "繁忙期（年末年始・GW・お盆）",
};
