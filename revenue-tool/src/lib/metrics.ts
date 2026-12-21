// Revenue / occupancy / ADR / RevPAR calculations.
//
// Definitions (shown in the UI and README):
//  - 売上（予約総額）: booking price pro-rated per night into the month the night falls in,
//    plus paid cancellations (status キャンセル with price > 0) in their check-in month.
//  - 販売泊数: nights of confirmed, non-block bookings.
//  - 稼働率: 販売泊数 ÷ (販売可能泊数 − ブロック泊数). 販売可能泊数 counts each room's days in the
//    period from its start date (activeFrom, or the first night seen in data).
//  - ADR: stay revenue ÷ 販売泊数 (cancellation revenue excluded).
//  - RevPAR: stay revenue ÷ (販売可能泊数 − ブロック泊数).
import { addDays, daysInMonth, diffDays, monthEnd, monthOf, monthStart } from "./dates";
import type { Booking, Dataset, Room } from "./types";

export interface Night {
  roomId: string;
  date: string;
  revenue: number;
  fee: number;
  channel: string;
  block: boolean;
  bookingId: string;
}

/** Beds24 is the source of truth; report5 rows duplicating a Beds24 stay are dropped. */
export function mergeSources(bookings: Booking[]): Booking[] {
  const beds24Keys = new Set(
    bookings.filter((b) => b.source === "beds24").map((b) => `${b.roomId}|${b.checkIn}|${b.checkOut}`),
  );
  const seen = new Set<string>();
  return bookings.filter((b) => {
    if (b.source === "report5" && beds24Keys.has(`${b.roomId}|${b.checkIn}|${b.checkOut}`)) return false;
    const k = `${b.source}|${b.externalRef}|${b.roomId}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Expand confirmed bookings into one row per night, revenue split evenly across nights. */
export function expandNights(bookings: Booking[]): Night[] {
  const out: Night[] = [];
  for (const b of bookings) {
    if (b.status !== "confirmed") continue;
    const n = diffDays(b.checkIn, b.checkOut);
    if (n <= 0) continue;
    for (let i = 0; i < n; i++) {
      out.push({
        roomId: b.roomId,
        date: addDays(b.checkIn, i),
        revenue: b.price / n,
        fee: b.fee / n,
        channel: b.channel,
        block: b.isBlock,
        bookingId: b.id,
      });
    }
  }
  return out;
}

export interface RoomMetrics {
  roomId: string;
  label: string;
  revenue: number;
  stayRevenue: number;
  cancelRevenue: number;
  fee: number;
  soldNights: number;
  blockNights: number;
  availableNights: number;
  occupancy: number | null;
  adr: number | null;
  revpar: number | null;
  bookings: number;
}

export interface PeriodMetrics {
  from: string;
  to: string; // exclusive
  rooms: RoomMetrics[];
  total: Omit<RoomMetrics, "roomId" | "label">;
  channels: { channel: string; revenue: number; share: number }[];
}

/** First date each room counts toward capacity. */
export function roomStartDates(rooms: Room[], nights: Night[]): Map<string, string> {
  const first = new Map<string, string>();
  for (const n of nights) {
    const cur = first.get(n.roomId);
    if (!cur || n.date < cur) first.set(n.roomId, n.date);
  }
  const out = new Map<string, string>();
  for (const r of rooms) {
    const s = r.activeFrom ?? first.get(r.id);
    if (s) out.set(r.id, s);
  }
  return out;
}

function channelLabel(c: string): string {
  const s = c.toLowerCase();
  if (s.includes("airbnb")) return "Airbnb";
  if (s.includes("booking")) return "Booking.com";
  if (s.includes("expedia")) return "Expedia";
  if (s.includes("agoda")) return "Agoda";
  if (s.includes("rakuten") || s.includes("楽天")) return "楽天トラベル";
  if (s.includes("tougou") || s.includes("megumi") || s.includes("direct") || s.includes("直接") || s === "") return "直接予約";
  return "その他";
}

export function computePeriod(
  ds: Pick<Dataset, "rooms" | "bookings">,
  from: string,
  to: string,
  nightsCache?: Night[],
): PeriodMetrics {
  const bookings = mergeSources(ds.bookings);
  const nights = nightsCache ?? expandNights(bookings);
  const starts = roomStartDates(ds.rooms, nights);
  const byRoom = new Map<string, RoomMetrics>();
  for (const r of ds.rooms) {
    const start = starts.get(r.id);
    const capFrom = start && start > from ? start : from;
    const available = start ? Math.max(0, diffDays(capFrom, to)) : 0;
    byRoom.set(r.id, {
      roomId: r.id, label: r.label, revenue: 0, stayRevenue: 0, cancelRevenue: 0, fee: 0,
      soldNights: 0, blockNights: 0, availableNights: available,
      occupancy: null, adr: null, revpar: null, bookings: 0,
    });
  }
  const channelRev = new Map<string, number>();
  const bookingIds = new Map<string, Set<string>>();
  for (const n of nights) {
    if (n.date < from || n.date >= to) continue;
    const m = byRoom.get(n.roomId);
    if (!m) continue;
    if (n.block) {
      m.blockNights++;
      continue;
    }
    m.soldNights++;
    m.stayRevenue += n.revenue;
    m.fee += n.fee;
    const ch = channelLabel(n.channel);
    channelRev.set(ch, (channelRev.get(ch) ?? 0) + n.revenue);
    if (!bookingIds.has(n.roomId)) bookingIds.set(n.roomId, new Set());
    bookingIds.get(n.roomId)!.add(n.bookingId);
  }
  for (const b of bookings) {
    if (b.status === "cancelled" && b.price > 0 && b.checkIn >= from && b.checkIn < to) {
      const m = byRoom.get(b.roomId);
      if (!m) continue;
      m.cancelRevenue += b.price;
      m.fee += b.fee;
      const ch = channelLabel(b.channel);
      channelRev.set(ch, (channelRev.get(ch) ?? 0) + b.price);
    }
  }
  const rooms = [...byRoom.values()].map((m) => finalize({ ...m, bookings: bookingIds.get(m.roomId)?.size ?? 0 }));
  const total = finalize(
    rooms.reduce(
      (a, m) => ({
        ...a,
        stayRevenue: a.stayRevenue + m.stayRevenue,
        cancelRevenue: a.cancelRevenue + m.cancelRevenue,
        fee: a.fee + m.fee,
        soldNights: a.soldNights + m.soldNights,
        blockNights: a.blockNights + m.blockNights,
        availableNights: a.availableNights + m.availableNights,
        bookings: a.bookings + m.bookings,
      }),
      {
        roomId: "", label: "", revenue: 0, stayRevenue: 0, cancelRevenue: 0, fee: 0, soldNights: 0,
        blockNights: 0, availableNights: 0, occupancy: null, adr: null, revpar: null, bookings: 0,
      } as RoomMetrics,
    ),
  );
  const totalRev = [...channelRev.values()].reduce((a, b) => a + b, 0);
  const channels = [...channelRev.entries()]
    .map(([channel, revenue]) => ({ channel, revenue, share: totalRev ? revenue / totalRev : 0 }))
    .sort((a, b) => b.revenue - a.revenue);
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { roomId, label, ...t } = total;
  return { from, to, rooms: rooms.filter((r) => r.availableNights > 0 || r.revenue > 0), total: t, channels };
}

function finalize(m: RoomMetrics): RoomMetrics {
  const sellable = m.availableNights - m.blockNights;
  const revenue = m.stayRevenue + m.cancelRevenue;
  return {
    ...m,
    revenue,
    occupancy: sellable > 0 ? m.soldNights / sellable : null,
    adr: m.soldNights > 0 ? m.stayRevenue / m.soldNights : null,
    revpar: sellable > 0 ? m.stayRevenue / sellable : null,
  };
}

export function computeMonth(ds: Pick<Dataset, "rooms" | "bookings">, month: string, nights?: Night[]) {
  return computePeriod(ds, monthStart(month), monthEnd(month), nights);
}

export interface MonthPoint {
  month: string;
  revenue: number;
  occupancy: number | null;
  adr: number | null;
}

/** Company totals for a list of months (for the multi-year trend chart). */
export function monthlySeries(ds: Pick<Dataset, "rooms" | "bookings">, months: string[]): MonthPoint[] {
  const nights = expandNights(mergeSources(ds.bookings));
  return months.map((month) => {
    const p = computeMonth(ds, month, nights);
    return { month, revenue: p.total.revenue, occupancy: p.total.occupancy, adr: p.total.adr };
  });
}

export function pctChange(cur: number | null, prev: number | null): number | null {
  if (cur == null || prev == null || prev === 0) return null;
  return (cur - prev) / prev;
}

export { daysInMonth, monthOf };
