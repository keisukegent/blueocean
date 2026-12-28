// Year-end forecast (着地見込み) for the current fiscal year, from bookings, bank lines and 決算書.
//
//  Booking revenue = stays already done + nights on the books + expected further bookings.
//    Further bookings are worked out per room: the share of its still-unsold nights that got sold last
//    year from the same point in time (needs booking dates), otherwise last year's occupancy for the
//    month. One room is a small sample, so its rate is blended with the company's. Rooms without a last
//    year use the company's rate scaled by how they have sold since opening. Idle rooms expect nothing.
//  Bank months not yet imported = booking revenue × last-12-month rates (deposits, variable; owners are
//    paid OWNER_LAG_MONTHS after the stay, so from the revenue of that earlier month) and 6-month averages (payroll, fixed, other). Loan: 6-month median, so a new loan does not skew it.
//  Profit counts owner payments in the month of the stay, not of the payment: when sales grow, the
//    payments still to come after the year end would otherwise be missing from the costs.
//  決算書 figures = the above corrected by the gap measured in past years where both exist.
//  Everything takes `today`, so last year can be forecast as of the same day and compared (backtest).
import { addDays, addMonths, diffDays, fiscalYearOf, fiscalYearRange, monthEnd, monthOf, monthStart, shiftYears } from "./dates";
import type { FinanceMonth } from "./finance";
import { expandNights, mergeSources, roomStartDates, type Night } from "./metrics";
import { TAX_RATE_GUESS, type Statement } from "./statements";
import type { Booking, Dataset } from "./types";

export type Scenario = "low" | "mid" | "high";
export const SCENARIOS: Scenario[] = ["low", "mid", "high"];
export type Range = Record<Scenario, number>;
export type MetricKey = "sales" | "operating" | "operatingProfit" | "netProfit" | "cash";

/** 控えめ / 強め: further bookings 20% below / above the standard case. */
export const PICKUP_SPREAD = 0.2;
/** 決算 adjustments are never treated as known better than ±1% of sales. */
export const MIN_ADJ_SPREAD = 0.01;
/** Owners are paid two months after the stay (August stays → October). */
export const OWNER_LAG_MONTHS = 2;
/** 均等割: due even in a loss-making year. */
const MIN_TAX = 70_000;

/** Weight of the company-wide rate when blending with one room's own rate, in nights. */
const BLEND_NIGHTS = 15;
/** No stay for this long and none booked: treated as closed (or not connected). */
export const IDLE_DAYS = 90;

/** pace / lastYear: own last year. new: own record since opening. average: company average only. */
export type PickupBasis = "pace" | "lastYear" | "new" | "average" | "idle" | "none";

export interface ForecastRoom {
  roomId: string;
  label: string;
  /** First day counted. */
  start: string;
  stayed: number;
  onBooks: number;
  pickup: number;
  /** What most of the expected revenue rests on. */
  basis: PickupBasis;
  /** Last fiscal year's booking revenue; null when the room was not there for all of it. */
  previous: number | null;
}

export interface ForecastMonth {
  month: string;
  /** Booking revenue: already stayed, on the books, still expected (standard case). */
  stayed: number;
  onBooks: number;
  pickup: number;
  /** The bank columns are actual imported figures. */
  bankActual: boolean;
  bank: { revenue: number; owner: number; variable: number; payroll: number; fixed: number; other: number; loan: number; operating: number; balance: number | null } | null;
}

export interface Forecast {
  fy: number;
  period: number | null;
  asOf: string;
  months: ForecastMonth[];
  /** Largest forecast first. */
  rooms: ForecastRoom[];
  bookingRevenue: Range;
  metrics: Record<MetricKey, Range | null>;
  /** 決算書の売上高 ÷ 予約の売上, per past year; the latest is used. */
  salesRatios: { fy: number; ratio: number }[];
  /** (営業利益 − 会社の取り分 with owner payments by stay month) ÷ 売上高, per past year; the average is used. */
  adjustments: { fy: number; rate: number }[];
  /** Last bank month used as an actual. */
  bankThrough: string | null;
}

export interface ForecastInput {
  ds: Pick<Dataset, "rooms" | "bookings">;
  bank: FinanceMonth[];
  statements: Statement[];
  today: string;
}

const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);
const mean = (v: number[]) => (v.length ? sum(v) / v.length : 0);
const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b), m = s.length >> 1;
  return !s.length ? 0 : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const range = (f: (s: Scenario) => number): Range => ({ low: f("low"), mid: f("mid"), high: f("high") });

/** Bookings as they were known at `asOf`: later ones, and future stays without a booking date, are removed. */
export function knownAt(bookings: Booking[], asOf: string): Booking[] {
  return bookings.filter((b) =>
    b.checkIn < asOf || (b.status !== "cancelled" && b.bookedAt != null && b.bookedAt.slice(0, 10) <= asOf));
}

interface Span { sold: number; stay: number; cancel: number; sellable: number }
const ZERO: Span = { sold: 0, stay: 0, cancel: 0, sellable: 0 };
const add = (a: Span, b: Span): Span => ({ sold: a.sold + b.sold, stay: a.stay + b.stay, cancel: a.cancel + b.cancel, sellable: a.sellable + b.sellable });

interface RoomIndex {
  id: string;
  label: string;
  start: string;
  span: (from: string, to: string) => Span;
  /** Nights in [from,to) already booked at `asOf`; null when too many nights have no booking date. */
  bookedBy: (from: string, to: string, asOf: string) => { sold: number; stay: number } | null;
}

/** Totals per room over date ranges; same definitions as computePeriod, but cheap to call many times. */
function bookingIndex(ds: ForecastInput["ds"]) {
  const bookings = mergeSources(ds.bookings);
  const labels = new Map(ds.rooms.map((r) => [r.id, r.label]));
  const nights = expandNights(bookings).filter((n) => labels.has(n.roomId));
  const starts = roomStartDates(ds.rooms, nights);
  const bookedAt = new Map(bookings.map((b) => [b.id, b.bookedAt?.slice(0, 10) ?? null]));
  const byRoom = new Map<string, Night[]>();
  const cancels = new Map<string, { date: string; price: number }[]>();
  const push = <T>(m: Map<string, T[]>, k: string, v: T) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };
  let first: string | null = null;
  for (const n of nights) {
    push(byRoom, n.roomId, n);
    if (!n.block && (!first || n.date < first)) first = n.date;
  }
  for (const b of bookings) if (b.status === "cancelled" && b.price > 0) push(cancels, b.roomId, { date: b.checkIn, price: b.price });

  const rooms = [...labels].map(([id, label]): RoomIndex => {
    const own = byRoom.get(id) ?? [], lost = cancels.get(id) ?? [], start = starts.get(id) ?? "9999-12-31";
    return {
      id, label, start,
      span: (from, to) => {
        const out: Span = { ...ZERO, sellable: from < to && start < to ? diffDays(start > from ? start : from, to) : 0 };
        for (const n of own) {
          if (n.date < from || n.date >= to) continue;
          if (n.block) out.sellable--; else { out.sold++; out.stay += n.revenue; }
        }
        for (const c of lost) if (c.date >= from && c.date < to) out.cancel += c.price;
        return out;
      },
      bookedBy: (from, to, asOf) => {
        let sold = 0, stay = 0, dated = 0, all = 0;
        for (const n of own) {
          if (n.block || n.date < from || n.date >= to) continue;
          all++;
          const at = bookedAt.get(n.bookingId);
          if (!at) continue;
          dated++;
          if (at <= asOf) { sold++; stay += n.revenue; }
        }
        return all === 0 || dated / all >= 0.9 ? { sold, stay } : null;
      },
    };
  });
  return {
    first, rooms,
    revenue: (from: string, to: string) => sum(rooms.map((r) => { const s = r.span(from, to); return s.stay + s.cancel; })),
  };
}
type Index = ReturnType<typeof bookingIndex>;

const adrOf = (s: { sold: number; stay: number }) => (s.sold > 0 ? s.stay / s.sold : null);
const total = (rooms: RoomIndex[], from: string, to: string) => rooms.reduce((a, r) => add(a, r.span(from, to)), ZERO);
/** `own` nights sold out of `of`, blended with the company-wide rate. */
const blend = (own: number, of: number, company: number) => (own + BLEND_NIGHTS * company) / (of + BLEND_NIGHTS);

function forecastBookings(ix: Index, fy: number, today: string) {
  const { from, to } = fiscalYearRange(fy);
  const lyFyFrom = shiftYears(from, -1), lyFyTo = shiftYears(to, -1), lyToday = shiftYears(today, -1);
  const recentFrom = addDays(today, -183), lyRecentFrom = shiftYears(recentFrom, -1);
  const idleAt = (r: RoomIndex, day: string) =>
    r.start < addDays(day, -IDLE_DAYS) && r.span(addDays(day, -IDLE_DAYS), addDays(day, 730)).sold === 0;
  const open = ix.rooms.filter((r) => !idleAt(r, today));
  const lyOpen = ix.rooms.filter((r) => r.start < lyFyTo && !idleAt(r, lyToday));

  // Price level against last year, over rooms that were there both times (new rooms change the mix).
  const same = open.filter((r) => r.start <= lyRecentFrom);
  const curAdr = adrOf(total(same, recentFrom, today)), prevAdr = adrOf(total(same, lyRecentFrom, lyToday));
  const adrGrowth = curAdr && prevAdr ? clamp(curAdr / prevAdr, 0.8, 1.25) : 1;
  const recent = total(open, recentFrom, today), recentAdr = adrOf(recent);
  const lyRecentAdr = adrOf(total(lyOpen, lyRecentFrom, lyToday));

  const periods = Array.from({ length: 12 }, (_, i) => {
    const month = addMonths(monthOf(from), i), start = monthStart(month), end = monthEnd(month);
    const cut = today <= start ? start : today >= end ? end : today;
    const lyFrom = shiftYears(cut, -1), lyTo = shiftYears(end, -1);
    // Company-wide last year for the same days: sell-through from this point in time, and final occupancy.
    let after = 0, unsold = 0, ly = ZERO;
    if (cut < end) for (const r of lyOpen) {
      const s = r.span(lyFrom, lyTo), otb = r.bookedBy(lyFrom, lyTo, lyToday);
      ly = add(ly, s);
      if (otb) { after += s.sold - otb.sold; unsold += Math.max(0, s.sellable - otb.sold); }
    }
    const lyAdr = adrOf(ly);
    return {
      month, start, end, cut, lyFrom, lyTo,
      sellThrough: ly.sold > 0 && unsold > 0 ? after / unsold : null,
      occupancy: ly.sold > 0 && ly.sellable > 0 ? ly.sold / ly.sellable : null,
      season: lyAdr && lyRecentAdr ? clamp(lyAdr / lyRecentAdr, 0.6, 1.7) : 1,
    };
  });

  const rooms = ix.rooms.filter((r) => r.start < to).map((r) => {
    const idle = !open.includes(r);
    // How the room has sold lately against the others over the same days, and at what price.
    const since = r.start > recentFrom ? r.start : recentFrom;
    const own = r.span(since, today), peers = since < today ? total(open, since, today) : ZERO;
    const peerOcc = peers.sellable > 0 ? peers.sold / peers.sellable : 0;
    const strength = peerOcc > 0 ? clamp(blend(own.sold, Math.max(0, own.sellable), peerOcc) / peerOcc, 0.5, 1.6) : 1;
    const ownRecord = own.sold >= 10, ownAdr = ownRecord ? adrOf(own) : recentAdr;
    const recentOcc = recent.sellable > 0 ? recent.sold / recent.sellable : 0;

    const months = periods.map((p) => {
      const stayedSpan = r.span(p.start, p.cut), left = r.span(p.cut, p.end);
      const unsold = Math.max(0, left.sellable - left.sold);
      let nights = 0, price = 0, basis: PickupBasis = idle ? "idle" : "none";
      if (!idle && p.cut < p.end && unsold > 0) {
        const ly = lyOpen.includes(r) && r.start <= p.lyFrom ? r.span(p.lyFrom, p.lyTo) : ZERO;
        const otb = r.bookedBy(p.lyFrom, p.lyTo, lyToday);
        if (ly.sellable > 0 && ly.sold > 0 && p.occupancy != null) {
          if (otb && p.sellThrough != null) {
            const after = { sold: ly.sold - otb.sold, stay: ly.stay - otb.stay };
            nights = unsold * blend(after.sold, Math.max(0, ly.sellable - otb.sold), p.sellThrough);
            price = adrOf(after.sold >= 5 ? after : ly)! * adrGrowth;
            basis = "pace";
          } else {
            nights = blend(ly.sold, ly.sellable, p.occupancy) * left.sellable - left.sold;
            price = adrOf(ly)! * adrGrowth;
            basis = "lastYear";
          }
        } else if (ownAdr) {
          nights = p.sellThrough != null ? unsold * Math.min(1, p.sellThrough * strength)
            : (p.occupancy ?? recentOcc) * strength * left.sellable - left.sold;
          price = ownAdr * p.season;
          basis = ownRecord ? "new" : "average";
        }
      }
      return {
        stayed: stayedSpan.stay + stayedSpan.cancel, onBooks: left.stay + left.cancel, basis,
        pickup: range((s) => clamp(nights * (s === "low" ? 1 - PICKUP_SPREAD : s === "high" ? 1 + PICKUP_SPREAD : 1), 0, unsold) * price),
      };
    });
    const main = months.reduce((a, m) => (m.pickup.mid > a.pickup.mid ? m : a));
    const prevYear = r.span(lyFyFrom, lyFyTo);
    const row: ForecastRoom = {
      roomId: r.id, label: r.label, start: r.start,
      stayed: sum(months.map((m) => m.stayed)), onBooks: sum(months.map((m) => m.onBooks)), pickup: sum(months.map((m) => m.pickup.mid)),
      basis: idle ? "idle" : main.pickup.mid > 0 ? main.basis : "none",
      previous: r.start < addDays(lyFyFrom, 31) ? prevYear.stay + prevYear.cancel : null,
    };
    return { row, months };
  });
  return {
    rooms: rooms.map((r) => r.row).sort((a, b) => b.stayed + b.onBooks + b.pickup - (a.stayed + a.onBooks + a.pickup)),
    months: periods.map((p, i) => ({
      month: p.month,
      stayed: sum(rooms.map((r) => r.months[i].stayed)),
      onBooks: sum(rooms.map((r) => r.months[i].onBooks)),
      pickup: range((s) => sum(rooms.map((r) => r.months[i].pickup[s]))),
    })),
  };
}

/** Bank months that are over and fully imported, oldest first. */
export const actualMonths = (bank: FinanceMonth[], today: string) =>
  bank.filter((m) => m.complete && m.month < monthOf(today)).sort((a, b) => a.month.localeCompare(b.month));

/**
 * Owner payments (negative) for the stays of a month. Paid ones come from the bank, OWNER_LAG_MONTHS
 * later; the rest are estimated from the month's booking revenue at the rate of the last 12 bank months.
 */
export function ownerPayments(actual: FinanceMonth[], bookingRevenueOf: (month: string) => number) {
  const byMonth = new Map(actual.map((m) => [m.month, m.net.owner]));
  const last12 = actual.slice(-12);
  const stays = sum(last12.map((m) => bookingRevenueOf(addMonths(m.month, -OWNER_LAG_MONTHS))));
  const rate = stays > 0 ? sum(last12.map((m) => m.net.owner)) / stays : 0;
  return {
    rate,
    forStays: (month: string, revenue: number): { amount: number; paid: boolean } => {
      const paid = byMonth.get(addMonths(month, OWNER_LAG_MONTHS));
      return paid == null ? { amount: revenue * rate, paid: false } : { amount: paid, paid: true };
    },
  };
}

export function forecastYear({ ds, bank, statements, today }: ForecastInput): Forecast | null {
  const ix = bookingIndex(ds);
  if (!ix.first) return null;
  const fy = fiscalYearOf(today);
  const fyFrom = monthOf(fiscalYearRange(fy).from), fyLast = addMonths(fyFrom, 11);
  const { months: bk, rooms } = forecastBookings(ix, fy, today);
  const bookingRevenue = range((s) => sum(bk.map((m) => m.stayed + m.onBooks + m.pickup[s])));
  const past = statements.filter((s) => s.fy < fy).sort((a, b) => a.fy - b.fy);
  const last = past.at(-1);

  // 決算書の売上高 against booking revenue. A year the bookings only partly cover says nothing.
  const salesRatios = past.flatMap((s) => {
    const r = fiscalYearRange(s.fy);
    const rev = ix.first! < addDays(r.from, 31) ? ix.revenue(r.from, r.to) : 0;
    return rev > 0 && s.pl.sales ? [{ fy: s.fy, ratio: s.pl.sales / rev }] : [];
  });
  const ratio = salesRatios.at(-1)?.ratio ?? null;
  const sales = ratio == null ? null : range((s) => bookingRevenue[s] * ratio);

  // Bank: complete, already finished months are actuals.
  const actual = actualMonths(bank, today);
  const bankThrough = actual.at(-1)?.month ?? null;
  const byMonth = new Map(actual.map((m) => [m.month, m]));
  const last12 = actual.slice(-12), last6 = actual.slice(-6);
  const deposits = sum(last12.map((m) => m.net.revenue));
  const bookedSame = sum(last12.map((m) => ix.revenue(monthStart(m.month), monthEnd(m.month))));
  const usable = bankThrough != null && bankThrough >= addMonths(fyFrom, -6) && deposits > 0 && bookedSame > 0;

  const pastRevenue = (month: string) => ix.revenue(monthStart(month), monthEnd(month));
  const owners = ownerPayments(actual, pastRevenue);
  const bkBy = new Map(bk.map((m) => [m.month, m]));
  const revenueOf = (month: string, s: Scenario) => {
    const b = bkBy.get(month);
    return b ? b.stayed + b.onBooks + b.pickup[s] : pastRevenue(month);
  };

  const bankRows = new Map<string, ForecastMonth["bank"]>();
  let operating: Range | null = null, cash: Range | null = null;
  /** 会社の取り分 with owner payments moved to the month of the stay. */
  let earned: Range | null = null;
  if (usable) {
    const rate = { in: deposits / bookedSame, variable: sum(last12.map((m) => m.net.variable)) / deposits };
    const fixed = { payroll: mean(last6.map((m) => m.net.payroll)), fixed: mean(last6.map((m) => m.net.fixed)), other: mean(last6.map((m) => m.net.other)), loan: median(last6.map((m) => m.net.loan)) };
    const startBalance = [...actual].reverse().find((m) => m.endBalance != null)?.endBalance ?? null;
    const op = range(() => 0), paidOwners = range(() => 0), end = range(() => startBalance ?? 0);
    const first = bankThrough! < fyFrom ? addMonths(bankThrough!, 1) : fyFrom;
    for (let month = first; month <= fyLast; month = addMonths(month, 1)) {
      const a = byMonth.get(month);
      if (a) {
        for (const s of SCENARIOS) { op[s] += a.operating; paidOwners[s] += a.net.owner; }
        bankRows.set(month, { ...a.net, operating: a.operating, balance: a.endBalance });
        continue;
      }
      // A missing month before the last import is already inside the later balance.
      const inBalance = month < bankThrough!;
      for (const s of SCENARIOS) {
        const rev = revenueOf(month, s) * rate.in;
        const owner = revenueOf(addMonths(month, -OWNER_LAG_MONTHS), s) * owners.rate, variable = rev * rate.variable;
        const o = rev + owner + variable + fixed.payroll + fixed.fixed + fixed.other;
        if (month >= fyFrom) { op[s] += o; paidOwners[s] += owner; }
        if (!inBalance) end[s] += o + fixed.loan;
        if (s === "mid") bankRows.set(month, { revenue: rev, owner, variable, ...fixed, operating: o, balance: startBalance == null || inBalance ? null : end.mid });
      }
    }
    operating = op;
    earned = range((s) => op[s] - paidOwners[s] + sum(bk.map((m) => owners.forStays(m.month, revenueOf(m.month, s)).amount)));
    cash = startBalance == null ? null : end;
  }

  // 営業利益 against the same bank figure (owner payments by stay month), in years with all 12 bank months.
  const adjustments = past.flatMap((s) => {
    const ms = actual.filter((m) => fiscalYearOf(monthStart(m.month)) === s.fy);
    return ms.length === 12 && s.pl.sales && s.pl.operatingProfit != null
      ? [{ fy: s.fy, rate: (s.pl.operatingProfit - sum(ms.map((m) => m.operating - m.net.owner + owners.forStays(m.month, pastRevenue(m.month)).amount))) / s.pl.sales }] : [];
  });
  let operatingProfit: Range | null = null, netProfit: Range | null = null;
  if (earned && sales && adjustments.length) {
    const rates = adjustments.map((a) => a.rate), avg = mean(rates);
    const adj: Range = { low: Math.min(avg - MIN_ADJ_SPREAD, ...rates), mid: avg, high: Math.max(avg + MIN_ADJ_SPREAD, ...rates) };
    const opBank = earned;
    // Which end is worse can flip when extra sales cost more than they bring, so order the results.
    const v = SCENARIOS.map((s) => opBank[s] + adj[s] * sales[s]);
    operatingProfit = { low: Math.min(...v), mid: v[1], high: Math.max(...v) };
    const nonOp = mean(past.map((s) => (s.pl.nonOpIncome ?? 0) - (s.pl.nonOpExpense ?? 0)));
    const carried = Math.max(0, -(last?.bs.retainedEarnings ?? 0));
    const opP = operatingProfit;
    netProfit = range((s) => netAfterTax(opP[s] + nonOp, carried));
  }
  const ordered = (r: Range | null): Range | null => r && { low: Math.min(r.low, r.mid, r.high), mid: r.mid, high: Math.max(r.low, r.mid, r.high) };

  return {
    fy, asOf: today, bankThrough, rooms, bookingRevenue, salesRatios, adjustments,
    period: last?.period != null ? last.period + (fy - last.fy) : null,
    months: bk.map((m) => ({
      month: m.month, stayed: m.stayed, onBooks: m.onBooks, pickup: m.pickup.mid,
      bankActual: byMonth.has(m.month), bank: bankRows.get(m.month) ?? null,
    })),
    metrics: { sales, operating: ordered(operating), operatingProfit, netProfit, cash: ordered(cash) },
  };
}

/** Rough tax: past losses still on the books offset the profit; 均等割 is always due. */
export function netAfterTax(pretax: number, carriedLoss: number): number {
  return pretax - MIN_TAX - Math.max(0, pretax - carriedLoss) * TAX_RATE_GUESS;
}

export interface BacktestRow { key: MetricKey; forecast: Range; actual: number }
export interface Backtest { fy: number; asOf: string; rows: BacktestRow[]; usedBookingDates: boolean }

/** Forecast last year as of the same day, using only what was known then, and set it against the outcome. */
export function backtest({ ds, bank, statements, today }: ForecastInput): Backtest | null {
  const asOf = shiftYears(today, -1), fy = fiscalYearOf(asOf);
  const f = forecastYear({
    ds: { rooms: ds.rooms.filter((r) => !r.activeFrom || r.activeFrom <= asOf), bookings: knownAt(ds.bookings, asOf) },
    bank, today: asOf, statements,
  });
  if (!f) return null;
  const st = statements.find((s) => s.fy === fy);
  const ms = bank.filter((m) => m.complete && fiscalYearOf(monthStart(m.month)) === fy);
  const full = ms.length === 12;
  const actual: Record<MetricKey, number | null | undefined> = {
    sales: st?.pl.sales, operatingProfit: st?.pl.operatingProfit, netProfit: st?.pl.netProfit,
    operating: full ? sum(ms.map((m) => m.operating)) : null,
    cash: full ? ms.find((m) => m.month === addMonths(monthOf(fiscalYearRange(fy).from), 11))?.endBalance : null,
  };
  const rows = (Object.keys(actual) as MetricKey[]).flatMap((key) => {
    const forecast = f.metrics[key], a = actual[key];
    return forecast && a != null ? [{ key, forecast, actual: a }] : [];
  });
  if (!rows.length) return null;
  const { to } = fiscalYearRange(fy);
  const future = mergeSources(ds.bookings).filter((b) => b.status === "confirmed" && !b.isBlock && b.checkIn >= asOf && b.checkIn < to);
  return { fy, asOf, rows, usedBookingDates: future.length > 0 && future.filter((b) => b.bookedAt).length / future.length >= 0.9 };
}

/** Current-year forecast whose ranges are at least as wide as last year's miss. */
export function forecastWithCheck(input: ForecastInput): { forecast: Forecast; check: Backtest | null } | null {
  const forecast = forecastYear(input);
  if (!forecast) return null;
  const check = backtest(input);
  for (const r of check?.rows ?? []) {
    const m = forecast.metrics[r.key], miss = Math.abs(r.actual - r.forecast.mid);
    if (m) forecast.metrics[r.key] = { low: Math.min(m.low, m.mid - miss), mid: m.mid, high: Math.max(m.high, m.mid + miss) };
  }
  return { forecast, check };
}
