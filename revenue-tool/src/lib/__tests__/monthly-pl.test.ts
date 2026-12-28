import { describe, expect, it } from "vitest";
import { addDays, addMonths } from "../dates";
import type { FinanceMonth } from "../finance";
import { backtest, forecastYear, ownerPayments } from "../forecast";
import { monthlyPl, plYears } from "../monthly-pl";
import type { Statement } from "../statements";
import type { Booking, Room } from "../types";

const today = "2026-01-01";
const A: Room = { id: "A", propertyName: "A", roomName: "A", label: "A", beds24RoomId: null, activeFrom: "2023-05-01", minPrice: null, maxPrice: null };
/** Ten nights a month; `rev(month)` is the month's revenue. */
const bookings = (from: string, until: string, rev: (m: string) => number): Booking[] => {
  const out: Booking[] = [];
  for (let m = from; m < until; m = addMonths(m, 1)) out.push({
    id: m, source: "report5", externalRef: m, roomId: "A", status: "confirmed", checkIn: `${m}-01`, checkOut: addDays(`${m}-01`, 10),
    adults: 2, children: 0, price: rev(m), fee: 0, channel: "", bookedAt: null, isBlock: false,
  });
  return out;
};
/** Deposits in the month of the stay, owners get 60% two months later, 20,000 of other costs. */
const bank = (from: string, last: string, rev: (m: string) => number): FinanceMonth[] => {
  const out: FinanceMonth[] = [];
  for (let m = from; m <= last; m = addMonths(m, 1)) {
    const net = { revenue: rev(m), owner: -0.6 * rev(addMonths(m, -2)), variable: -5_000, payroll: -10_000, fixed: -5_000, loan: 0, other: 0, excluded: 0 };
    out.push({ month: m, net, operating: net.revenue + net.owner - 20_000, endBalance: 1_000_000, count: 1, lastDate: `${m}-28`, complete: true });
  }
  return out;
};
const statement = (fy: number, sales: number, op: number): Statement => ({
  fy, period: null, from: `${fy}-07-01`, to: `${fy + 1}-06-30`, bs: { retainedEarnings: -9_000_000 }, sga: {},
  pl: { sales, operatingProfit: op, nonOpIncome: 0, nonOpExpense: 0, netProfit: op - 70_000 },
});
// 100,000 a month (200,000 in August): August is a good month, October is not a loss.
const seasonal = (m: string) => (m.endsWith("-08") ? 200_000 : 100_000);
const yearSales = 1_300_000, yearOp = 0.4 * yearSales - 240_000;
const input = {
  ds: { rooms: [A], bookings: bookings("2023-05", "2026-01", seasonal) }, bank: bank("2023-07", "2025-12", seasonal),
  statements: [statement(2023, yearSales, yearOp), statement(2024, yearSales, yearOp)], today,
};
const total = (v: (number | null)[]) => v.reduce<number>((a, b) => a + b!, 0);

describe("ownerPayments", () => {
  it("takes the payment made two months later, else the usual share of the stays", () => {
    const o = ownerPayments(input.bank, seasonal);
    expect(o.rate).toBeCloseTo(-0.6);
    expect(o.forStays("2025-08", 200_000)).toEqual({ amount: -120_000, paid: true });
    expect(o.forStays("2025-11", 100_000).paid).toBe(false);
    expect(o.forStays("2025-11", 100_000).amount).toBeCloseTo(-60_000);
  });
});

describe("monthlyPl", () => {
  it("puts profit in the month of the stay and adds up to the 決算書", () => {
    const pl = monthlyPl({ ...input, forecast: null }, 2024);
    expect(pl.missing).toEqual([]);
    expect(total(pl.rows.map((r) => r.sales))).toBeCloseTo(yearSales);
    expect(total(pl.rows.map((r) => r.profit))).toBeCloseTo(yearOp - 70_000);
    expect(pl.adjustment).toBeCloseTo(-70_000);
    const by = Object.fromEntries(pl.rows.map((r) => [r.month.slice(5), r.profit!]));
    // The bank shows October 100,000 − 120,000 − 20,000 = −40,000; by stay it earns like any other month.
    expect(by["10"]).toBeCloseTo(by["09"]);
    expect(by["08"]).toBeCloseTo(60_000 - 70_000 * (200_000 / yearSales));
    expect(pl.rows.every((r) => r.status === "final" && r.estimated === null)).toBe(true);
    expect(pl.rows[0].yoy).toBeCloseTo(0);
  });

  it("this year adds up to the forecast and says what is estimated", () => {
    const forecast = forecastYear(input)!;
    const pl = monthlyPl({ ...input, forecast }, 2025);
    expect(total(pl.rows.map((r) => r.sales))).toBeCloseTo(forecast.metrics.sales!.mid);
    expect(total(pl.rows.map((r) => r.profit))).toBeCloseTo(forecast.metrics.netProfit!.mid);
    expect(pl.rows.map((r) => r.status)).toEqual([...Array(6).fill("preliminary"), ...Array(6).fill("forecast")]);
    // Payments up to December cover stays up to October.
    expect(pl.rows.slice(0, 6).map((r) => r.estimated)).toEqual([null, null, null, null, "owner", "owner"]);
    const late = monthlyPl({ ...input, bank: bank("2023-07", "2025-11", seasonal), forecast }, 2025);
    expect(late.rows[5].estimated).toBe("bank");
  });

  it("leaves blanks, with a reason, when the data is not there", () => {
    const noBank = monthlyPl({ ...input, bank: [], forecast: null }, 2024);
    expect(noBank.rows[0].sales).toBeCloseTo(100_000);
    expect(noBank.rows[0].profit).toBeNull();
    expect(noBank.total).toEqual({ sales: yearSales, profit: null });
    expect(noBank.missing).toHaveLength(1);
    const noBookings = monthlyPl({ ...input, ds: { rooms: [A], bookings: bookings("2025-01", "2026-01", seasonal) }, forecast: null }, 2024);
    expect(noBookings.rows.every((r) => r.sales === null && r.profit === null)).toBe(true);
    expect(monthlyPl({ ...input, forecast: null }, 2025).missing).toHaveLength(1);
    expect(plYears(input.statements, today)).toEqual([2025, 2024, 2023]);
  });
});

describe("forecast with owner payments by stay month", () => {
  // Sales double from July 2025: owners are still paid for last year's smaller months in July and August.
  const growing = (m: string) => (m >= "2025-07" ? 200_000 : 100_000);
  const flat = 0.4 * 1_200_000 - 240_000;
  const g = {
    ds: { rooms: [A], bookings: bookings("2023-05", "2026-01", growing) }, bank: bank("2023-07", "2025-12", growing),
    statements: [statement(2023, 1_200_000, flat), statement(2024, 1_200_000, flat)], today,
  };
  it("does not overstate profit in a growing year", () => {
    const f = forecastYear(g)!;
    const expected = f.metrics.sales!.mid * 0.4 - 240_000;
    expect(f.adjustments.every((a) => Math.abs(a.rate) < 1e-9)).toBe(true);
    expect(Math.abs(f.metrics.operatingProfit!.mid - expected)).toBeLessThan(30_000);
    // 会社の取り分 stays on a cash basis and is higher by the payments still to come.
    // May and June stays (125,000 each) are paid after the year end, last year's (100,000 each) in it.
    expect(f.metrics.operating!.mid - f.metrics.operatingProfit!.mid).toBeCloseTo(0.6 * 2 * 25_000);
    // Each estimated month pays for the stays two months before.
    expect(f.months.find((m) => m.month === "2026-01")!.bank!.owner).toBeCloseTo(-120_000);
  });
  it("the backtest does not see payments made after that day", () => {
    const later = { ...g, bank: g.bank.map((m) => (m.month >= "2025-01" ? { ...m, net: { ...m.net, owner: -999_999 } } : m)) };
    expect(backtest(later)!.rows.map((r) => r.forecast)).toEqual(backtest(g)!.rows.map((r) => r.forecast));
  });
});
