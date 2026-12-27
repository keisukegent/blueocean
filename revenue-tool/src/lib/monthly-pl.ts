// 毎月の収支: sales and final profit per month of one fiscal year, by month of stay.
//
//  Sales  = the month's booking revenue × (the year's 売上高 ÷ the year's booking revenue).
//  Profit = sales − owner payments for the month's stays − the month's other bank costs + adjustment.
//  The adjustment spreads what is left against the year's 当期純利益 (depreciation, tax, closing
//  entries) by sales, so the 12 months always add up to the 決算書, or to the forecast for this year.
import { addDays, addMonths, fiscalYearOf, fiscalYearRange, monthOf } from "./dates";
import type { FinanceMonth } from "./finance";
import { actualMonths, ownerPayments, type Forecast } from "./forecast";
import { computeMonth, expandNights, mergeSources, pctChange, type Night } from "./metrics";
import type { Statement } from "./statements";
import type { Dataset } from "./types";

/** final: 決算書 exists. preliminary: this year's finished month. forecast: this month and later. */
export type PlStatus = "final" | "preliminary" | "forecast";

export interface MonthlyPlRow {
  month: string;
  sales: number | null;
  /** Booking revenue against the same month last year. */
  yoy: number | null;
  profit: number | null;
  status: PlStatus;
  /** Part of a finished month's costs that is still an estimate. */
  estimated: "bank" | "owner" | null;
}

export interface MonthlyPl {
  fy: number;
  rows: MonthlyPlRow[];
  total: { sales: number | null; profit: number | null };
  /** Spread over the months to match the year's 当期純利益. */
  adjustment: number | null;
  /** Why a column is empty. */
  missing: string[];
}

export interface MonthlyPlInput {
  ds: Pick<Dataset, "rooms" | "bookings">;
  bank: FinanceMonth[];
  statements: Statement[];
  today: string;
  /** This year's forecast (forecastYear). */
  forecast: Forecast | null;
  nights?: Night[];
}

export const PL_STATUS_LABEL: Record<PlStatus, string> = { final: "確定", preliminary: "速報", forecast: "見込み" };
export const plNote = (r: MonthlyPlRow): string =>
  r.estimated === "bank" ? "銀行データ未取り込みのため経費は見込み" : r.estimated === "owner" ? "オーナー支払いは見込み" : "";

const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);

/** Years that can be shown, newest first: this one and every year with a 決算書. */
export function plYears(statements: Statement[], today: string): number[] {
  const now = fiscalYearOf(today);
  return [now, ...statements.map((s) => s.fy).filter((fy) => fy < now).sort((a, b) => b - a)];
}

export function monthlyPl({ ds, bank, statements, today, forecast, nights = expandNights(mergeSources(ds.bookings)) }: MonthlyPlInput, fy: number): MonthlyPl {
  const range = fiscalYearRange(fy), thisMonth = monthOf(today), current = fy === fiscalYearOf(today);
  const cache = new Map<string, number>();
  const booked = (month: string) => {
    let v = cache.get(month);
    if (v == null) cache.set(month, (v = computeMonth(ds, month, nights).total.revenue));
    return v;
  };
  const first = nights.reduce<string | null>((a, n) => (n.block || (a && a <= n.date) ? a : n.date), null);
  const statement = statements.find((s) => s.fy === fy) ?? null;
  const fc = current && forecast?.fy === fy ? forecast : null;
  const fcBy = new Map(fc?.months.map((m) => [m.month, m]));
  const months = Array.from({ length: 12 }, (_, i) => addMonths(monthOf(range.from), i));
  const revenue = new Map(months.map((m) => {
    const f = fcBy.get(m);
    return [m, f ? f.stayed + f.onBooks + f.pickup : booked(m)];
  }));
  const yearRevenue = sum([...revenue.values()]);
  const covered = first != null && first < addDays(range.from, 31) && yearRevenue > 0;

  const annual = current
    ? { sales: fc?.metrics.sales?.mid || null, net: fc?.metrics.netProfit?.mid ?? null }
    : { sales: statement?.pl.sales || null, net: statement?.pl.netProfit ?? null };
  const ratio = covered && annual.sales != null ? annual.sales / yearRevenue : null;

  const actual = actualMonths(bank, today), byMonth = new Map(actual.map((m) => [m.month, m.net]));
  const owners = ownerPayments(actual, booked);
  const parts = months.map((month) => {
    const rev = revenue.get(month)!;
    const net = byMonth.get(month) ?? fcBy.get(month)?.bank ?? null;
    const owner = owners.forStays(month, rev);
    return { month, sales: ratio == null ? null : rev * ratio, costs: net && net.variable + net.payroll + net.fixed + net.other + owner.amount, paid: owner.paid };
  });
  const complete = ratio != null && annual.net != null && parts.every((p) => p.costs != null);
  const adjustment = complete ? annual.net! - sum(parts.map((p) => p.sales! + p.costs!)) : null;

  const missing: string[] = [];
  if (!covered) missing.push("この年度の予約データが1年分そろっていないため、売上と利益を月に分けられません。");
  else if (annual.sales == null) missing.push(current ? "予約と決算書が重なる年度がないため、売上を決算書に合わせられません。" : "決算書に売上高がありません。");
  else if (annual.net == null) missing.push(current ? "着地見込みの当期純利益が出せないため、最終利益は出せません。" : "決算書に当期純利益がありません。");
  else if (!complete) missing.push("銀行データのない月があるため、最終利益は出せません。");

  return {
    fy, adjustment, missing,
    rows: parts.map((p) => {
      const ly = addMonths(p.month, -12);
      const status: PlStatus = !current ? "final" : p.month < thisMonth ? "preliminary" : "forecast";
      return {
        month: p.month, sales: p.sales, status,
        yoy: first != null && ly > monthOf(first) ? pctChange(revenue.get(p.month)!, booked(ly)) : null,
        profit: adjustment == null ? null : p.sales! + p.costs! + adjustment * (p.sales! / annual.sales!),
        estimated: status !== "preliminary" ? null : !byMonth.has(p.month) ? "bank" : p.paid ? null : "owner",
      };
    }),
    total: { sales: ratio == null ? null : annual.sales, profit: adjustment == null ? null : annual.net },
  };
}
