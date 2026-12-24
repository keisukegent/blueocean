// Fiscal-year (July–June) totals for bookings and bank cash flow.
import { fiscalYearOf, fiscalYearRange, shiftYears } from "./dates";
import { GROUP_ORDER, type BankGroup, type FinanceMonth } from "./finance";
import { computePeriod, type Night, type PeriodMetrics } from "./metrics";
import type { Dataset } from "./types";

export interface AnnualBookingYear {
  fy: number;
  from: string;
  /** Exclusive end actually counted (today for the current year). */
  to: string;
  metrics: PeriodMetrics;
  /** The current year, counted only up to today. */
  inProgress: boolean;
  /** The year starts before the first stay in the data, so it is incomplete. */
  partial: boolean;
  /** Last year over the same span (only for the current year; otherwise the previous year's metrics). */
  prev: PeriodMetrics | null;
}

export function annualBookings(
  ds: Pick<Dataset, "rooms" | "bookings">,
  nights: Night[],
  today: string,
): AnnualBookingYear[] {
  const firstStay = nights.reduce<string | null>((a, n) => (n.block || (a && a <= n.date) ? a : n.date), null);
  if (!firstStay) return [];
  const years: AnnualBookingYear[] = [];
  const firstFy = fiscalYearOf(firstStay), lastFy = fiscalYearOf(today);
  for (let fy = firstFy; fy <= lastFy; fy++) {
    const range = fiscalYearRange(fy);
    const inProgress = fy === lastFy;
    const to = inProgress ? today : range.to;
    const metrics = computePeriod(ds, range.from, to, nights);
    years.push({ fy, from: range.from, to, metrics, inProgress, partial: fy === firstFy && firstStay.slice(0, 7) > range.from.slice(0, 7), prev: null });
  }
  for (let i = 1; i < years.length; i++) {
    const y = years[i];
    // Comparing with an incomplete first year would overstate growth.
    if (years[i - 1].partial) continue;
    y.prev = y.inProgress
      ? computePeriod(ds, shiftYears(y.from, -1), shiftYears(y.to, -1), nights)
      : years[i - 1].metrics;
  }
  return years;
}

export interface AnnualFinanceYear {
  fy: number;
  months: number;
  net: Record<BankGroup, number>;
  operating: number;
  endBalance: number | null;
}

export function annualFinance(months: FinanceMonth[]): AnnualFinanceYear[] {
  const map = new Map<number, AnnualFinanceYear>();
  for (const m of months) {
    const fy = fiscalYearOf(`${m.month}-01`);
    let y = map.get(fy);
    if (!y) map.set(fy, (y = { fy, months: 0, net: Object.fromEntries(GROUP_ORDER.map((g) => [g, 0])) as Record<BankGroup, number>, operating: 0, endBalance: null }));
    y.months++;
    for (const g of GROUP_ORDER) y.net[g] += m.net[g];
    y.operating += m.operating;
    if (m.endBalance != null) y.endBalance = m.endBalance;
  }
  return [...map.values()].sort((a, b) => a.fy - b.fy);
}

export const USAGE_PARTS = [
  { key: "owner", label: "オーナー支払い" },
  { key: "variable", label: "変動費" },
  { key: "payroll", label: "人件費" },
  { key: "fixed", label: "固定費" },
  { key: "other", label: "その他" },
  { key: "operating", label: "会社の取り分" },
] as const;
export type UsageKey = (typeof USAGE_PARTS)[number]["key"];

/**
 * Where a year's receipts went, as shares that add up to 1. Negative parts (net refunds in a
 * cost group, or a loss) count as 0; null when there were no receipts.
 */
export function usageShares(y: AnnualFinanceYear): Record<UsageKey, number> | null {
  const raw: Record<UsageKey, number> = {
    owner: -y.net.owner, variable: -y.net.variable, payroll: -y.net.payroll,
    fixed: -y.net.fixed, other: -y.net.other, operating: y.operating,
  };
  const parts = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Math.max(0, v)])) as Record<UsageKey, number>;
  const sum = Object.values(parts).reduce((a, b) => a + b, 0);
  if (y.net.revenue <= 0 || sum <= 0) return null;
  return Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, v / sum])) as Record<UsageKey, number>;
}
