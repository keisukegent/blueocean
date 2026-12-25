import { describe, expect, it } from "vitest";
import { addDays, addMonths, monthEnd, monthStart } from "../dates";
import { demoBank, demoDataset, demoStatements } from "../demo";
import { defaultGroup, monthlyFinance, type FinanceMonth } from "../finance";
import { backtest, forecastWithCheck, forecastYear, knownAt, netAfterTax } from "../forecast";
import { computeMonth, computePeriod } from "../metrics";
import type { Statement } from "../statements";
import type { Booking, Room } from "../types";

const room = (id: string): Room => ({ id, propertyName: id, roomName: id, label: id, beds24RoomId: null, activeFrom: "2023-07-01", minPrice: null, maxPrice: null });
let n = 0;
const stay = (checkIn: string, nights: number, perNight: number, bookedAt: string | null, over: Partial<Booking> = {}): Booking => ({
  id: `b${n++}`, source: "beds24", externalRef: `r${n}`, roomId: "A", status: "confirmed", checkIn, checkOut: addDays(checkIn, nights),
  adults: 2, children: 0, price: perNight * nights, fee: 0, channel: "", bookedAt, isBlock: false, ...over,
});
/** Ten nights a month at 10,000 from July 2023 up to (not including) `until`. */
const history = (until: string, bookedAt: (month: string) => string | null) => {
  const out: Booking[] = [];
  for (let m = "2023-07"; m < until; m = addMonths(m, 1)) out.push(stay(`${m}-01`, 10, 10_000, bookedAt(m)));
  return out;
};
const bankMonth = (month: string, over: Partial<FinanceMonth["net"]> = {}, endBalance = 1_000_000): FinanceMonth => {
  const net = { revenue: 90_000, owner: -45_000, variable: -9_000, payroll: -10_000, fixed: -5_000, loan: -2_000, other: -1_000, excluded: 0, ...over };
  return { month, net, operating: net.revenue + net.owner + net.variable + net.payroll + net.fixed + net.other, endBalance, count: 1, lastDate: `${month}-28`, complete: true };
};
const bankTo = (last: string) => {
  const out: FinanceMonth[] = [];
  for (let m = "2023-07"; m <= last; m = addMonths(m, 1)) out.push(bankMonth(m));
  return out;
};
const statement = (fy: number, sales: number, op: number, retained = -5_000_000): Statement => ({
  fy, period: fy - 2014, from: `${fy}-07-01`, to: `${fy + 1}-06-30`, pl: { sales, operatingProfit: op, nonOpIncome: 0, nonOpExpense: 0, netProfit: op - 70_000 }, bs: { retainedEarnings: retained }, sga: {},
});
const today = "2026-01-01";

describe("forecastYear", () => {
  it("adds further bookings at last year's sell-through from the same point in time", () => {
    // Last year: June had 5 nights booked by 1 Jan and 10 more afterwards (25 unsold → 40% sold).
    const bookings = [...history("2025-06", (m) => `${addMonths(m, -1)}-01`),
      stay("2025-06-01", 5, 10_000, "2024-12-01"), stay("2025-06-10", 10, 20_000, "2025-03-01"),
      ...["07", "08", "09", "10", "11", "12"].map((m) => stay(`2025-${m}-01`, 10, 10_000, "2025-06-01")),
      stay("2026-06-01", 15, 10_000, "2025-12-01")];
    const f = forecastYear({ ds: { rooms: [room("A")], bookings }, bank: [], statements: [], today })!;
    const june = f.months.at(-1)!;
    expect(june).toMatchObject({ month: "2026-06", stayed: 0, onBooks: 150_000 });
    expect(f.rooms[0].basis).toBe("pace");
    expect(june.pickup).toBeCloseTo(15 * 0.4 * 20_000);
    expect(f.months[0]).toMatchObject({ stayed: 100_000, onBooks: 0, pickup: 0 });
    expect(f.bookingRevenue.low).toBeLessThan(f.bookingRevenue.mid);
    expect(f.metrics.sales).toBeNull();
  });

  it("falls back to last year's occupancy when booking dates are missing, without double counting", () => {
    const bookings = [...history("2026-01", () => null), stay("2026-03-01", 4, 10_000, "2025-12-01"), stay("2026-05-01", 20, 10_000, "2025-12-01")];
    const f = forecastYear({ ds: { rooms: [room("A")], bookings }, bank: [], statements: [], today })!;
    const by = Object.fromEntries(f.months.map((m) => [m.month, m]));
    expect(f.rooms[0].basis).toBe("lastYear");
    expect(by["2026-03"].onBooks + by["2026-03"].pickup).toBeCloseTo(100_000);
    // Already ahead of last year: nothing is taken away.
    expect(by["2026-05"]).toMatchObject({ onBooks: 200_000, pickup: 0 });
  });

  it("carries bank months forward and corrects to the 決算書", () => {
    const bookings = history("2026-01", () => null);
    const f = forecastYear({
      ds: { rooms: [room("A")], bookings }, bank: bankTo("2025-12"), today,
      statements: [statement(2023, 1_080_000, 200_000), statement(2024, 1_080_000, 200_000)],
    })!;
    expect(f).toMatchObject({ fy: 2025, period: 11, bankThrough: "2025-12" });
    expect(f.bookingRevenue.mid).toBeCloseTo(1_200_000);
    expect(f.metrics.sales!.mid).toBeCloseTo(1_080_000);
    expect(f.metrics.operating!.mid).toBeCloseTo(240_000); // 20,000 × 12
    expect(f.metrics.operatingProfit!.mid).toBeCloseTo(200_000);
    expect(f.metrics.netProfit!.mid).toBeCloseTo(130_000);
    expect(f.metrics.cash!.mid).toBeCloseTo(1_000_000 + 6 * 18_000);
    expect(f.months.map((m) => m.bankActual)).toEqual([...Array(6).fill(true), ...Array(6).fill(false)]);
    expect(f.months.at(-1)!.bank!.balance).toBeCloseTo(f.metrics.cash!.mid);
  });

  it("starts from the last bank month, even before the fiscal year, and ignores a one-off loan", () => {
    const bank = bankTo("2025-05");
    bank[bank.length - 2] = bankMonth("2025-04", { loan: 5_000_000 });
    const f = forecastYear({ ds: { rooms: [room("A")], bookings: history("2026-01", () => null) }, bank, statements: [], today })!;
    expect(f.metrics.operating!.mid).toBeCloseTo(240_000);
    expect(f.metrics.cash!.mid).toBeCloseTo(1_000_000 + 13 * 18_000);
  });

  it("returns only what the data supports", () => {
    expect(forecastYear({ ds: { rooms: [room("A")], bookings: [] }, bank: [], statements: [], today })).toBeNull();
    const f = forecastYear({ ds: { rooms: [room("A")], bookings: history("2026-01", () => null) }, bank: [], statements: [statement(2024, 1_080_000, 1)], today })!;
    expect(f.metrics).toMatchObject({ operating: null, operatingProfit: null, netProfit: null, cash: null });
    expect(f.metrics.sales).not.toBeNull();
  });
});

describe("per room", () => {
  const base = history("2026-01", (m) => `${m}-01`); // room A: 10 nights a month at 10,000
  const inRoom = (id: string, from: string, nights: number, price: number) => {
    const out: Booking[] = [];
    for (let m = from; m < "2026-01"; m = addMonths(m, 1)) out.push(stay(`${m}-01`, nights, price, `${m}-01`, { roomId: id }));
    return out;
  };
  const run = (rooms: Room[], extra: Booking[]) => forecastYear({ ds: { rooms, bookings: [...base, ...extra] }, bank: [], statements: [], today })!;
  const roomOf = (f: ReturnType<typeof run>, id: string) => f.rooms.find((r) => r.roomId === id)!;

  it("a room opened this year uses its own price and is added on top", () => {
    const f = run([room("A"), { ...room("N"), activeFrom: "2025-09-01" }], inRoom("N", "2025-09", 15, 50_000));
    const a = roomOf(f, "A"), nw = roomOf(f, "N");
    expect(nw).toMatchObject({ basis: "new", previous: null });
    // Sells better than A lately (15 vs 10 nights a month) at 50,000 a night.
    expect(nw.pickup).toBeGreaterThan(a.pickup * 5);
    expect(nw.pickup).toBeLessThan(6 * 20 * 50_000);
    expect(a.pickup).toBeCloseTo(roomOf(run([room("A")], []), "A").pickup, 0);
  });

  it("a room that has not opened yet counts only from its start date, at the average", () => {
    const f = run([room("A"), { ...room("N"), activeFrom: "2026-05-01" }], []);
    const nw = roomOf(f, "N");
    expect(nw.basis).toBe("average");
    expect(nw.pickup).toBeCloseTo(200_000, 0); // May and June at 10 nights × 10,000
    expect(f.months.find((m) => m.month === "2026-04")!.pickup).toBeCloseTo(100_000, -1);
  });

  it("an idle room expects nothing and does not drag the others down", () => {
    const f = run([room("A"), room("X")], [stay("2023-08-01", 20, 90_000, null, { roomId: "X" })]);
    expect(roomOf(f, "X")).toMatchObject({ basis: "idle", pickup: 0 });
    expect(roomOf(f, "A").pickup).toBeCloseTo(roomOf(run([room("A")], []), "A").pickup, 0);
  });

  it("rooms keep their own price and pace; totals agree with the months", () => {
    const f = run([room("A"), room("B")], inRoom("B", "2023-07", 20, 40_000));
    expect(roomOf(f, "B").pickup).toBeGreaterThan(roomOf(f, "A").pickup * 5);
    expect(f.rooms[0].roomId).toBe("B");
    const all = (l: { stayed: number; onBooks: number; pickup: number }[]) => l.reduce((t, x) => t + x.stayed + x.onBooks + x.pickup, 0);
    expect(all(f.rooms)).toBeCloseTo(all(f.months), 2);
    expect(all(f.months)).toBeCloseTo(f.bookingRevenue.mid, 2);
  });
});

describe("backtest", () => {
  it("uses only what was known on the day", () => {
    const list = [stay("2025-01-05", 2, 1, "2024-12-01"), stay("2025-02-05", 2, 1, "2025-01-20"), stay("2025-02-05", 2, 1, null), stay("2024-11-01", 2, 1, null)];
    expect(knownAt(list, "2025-01-01").map((b) => b.id)).toEqual([list[0].id, list[3].id]);
    // Changing what happened after that day changes the outcome, never the forecast.
    const base = history("2026-01", (m) => `${m}-01`);
    const input = { ds: { rooms: [room("A")], bookings: base }, bank: bankTo("2025-12"), statements: [statement(2023, 1_080_000, 200_000), statement(2024, 1_080_000, 200_000)], today };
    const a = backtest(input)!;
    const b = backtest({
      ...input,
      ds: { ...input.ds, bookings: [...base, stay("2025-03-15", 10, 99_000, "2025-02-01")] },
      bank: input.bank.map((m) => (m.month >= "2025-01" ? bankMonth(m.month, { revenue: 500_000 }) : m)),
      statements: [statement(2023, 1_080_000, 200_000), statement(2024, 9_000_000, -900_000)],
    })!;
    expect(a).toMatchObject({ fy: 2024, asOf: "2025-01-01" });
    expect(b.rows.map((r) => r.forecast)).toEqual(a.rows.map((r) => r.forecast));
    expect(b.rows.map((r) => r.actual)).not.toEqual(a.rows.map((r) => r.actual));
  });

  it("widens the range to last year's miss", () => {
    const input = { ds: { rooms: [room("A")], bookings: history("2026-01", () => null) }, bank: bankTo("2025-12"), statements: [statement(2023, 1_080_000, 200_000), statement(2024, 1_580_000, 200_000)], today };
    const { forecast, check } = forecastWithCheck(input)!;
    const miss = check!.rows.find((r) => r.key === "sales")!;
    const s = forecast.metrics.sales!;
    expect(s.mid - s.low).toBeGreaterThanOrEqual(Math.abs(miss.actual - miss.forecast.mid) - 1);
  });
});

it("tax: carried-forward losses offset profit, 均等割 is always due", () => {
  expect(netAfterTax(-100_000, 0)).toBe(-170_000);
  expect(netAfterTax(1_000_000, 5_000_000)).toBe(930_000);
  expect(netAfterTax(1_000_000, 0)).toBeCloseTo(630_000);
});

it("finished months match the figures shown elsewhere; ranges are ordered (demo data)", () => {
  const day = "2026-12-25", ds = demoDataset(day), bank = monthlyFinance(demoBank(day), defaultGroup);
  const { forecast, check } = forecastWithCheck({ ds, bank, statements: demoStatements(), today: day })!;
  for (const m of forecast.months.slice(0, 5)) expect(m.stayed).toBeCloseTo(computeMonth(ds, m.month).total.revenue, 2);
  const dec = forecast.months[5];
  expect(dec.stayed).toBeCloseTo(computePeriod(ds, monthStart("2026-12"), day).total.revenue, 2);
  expect(dec.onBooks).toBeCloseTo(computePeriod(ds, day, monthEnd("2026-12")).total.revenue, 2);
  for (const r of Object.values(forecast.metrics)) { expect(r!.low).toBeLessThanOrEqual(r!.mid); expect(r!.mid).toBeLessThanOrEqual(r!.high); }
  expect(check!.rows).toHaveLength(5);
});
