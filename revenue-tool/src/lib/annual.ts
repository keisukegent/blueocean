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
