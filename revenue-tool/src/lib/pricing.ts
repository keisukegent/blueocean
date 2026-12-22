// Daily price recommendation.
//
// recommended = base × night-type factor × demand factor × pace factor × last-minute factor,
// rounded to ¥100 and clipped to the room's min/max.
//
//  base       : weighted ADR of the same calendar month over the last 3 years
//               (most recent year weighted 3, then 2, then 1).
//  night type : the room's own ADR for 平日 / 金曜 / 土曜・祝前日 / 繁忙期 relative to its mean,
//               shrunk toward 1 when there is little data.
//  demand     : that month's historical occupancy (>85% → +5%, <50% → −5%).
//  pace       : nights already booked in the next 28+ days vs the same lead time last year
//               (needs booking dates, i.e. Beds24 data).
//  last-minute: unsold nights close to the date are discounted (≤3日 −12%, ≤7日 −7%, ≤14日 −3%).
//  guard rail : one review never moves a price more than ±15% from the current Beds24 price.
import { addDays, diffDays, monthOf } from "./dates";
import { NIGHT_TYPE_JA, nightType, type NightType } from "./holidays";
import { expandNights, mergeSources, type Night } from "./metrics";
import type { Booking, Dataset } from "./types";

export interface Factor {
  label: string;
  value: number;
}

export interface PriceCell {
  roomId: string;
  date: string;
  booked: boolean;
  blocked: boolean;
  current: number | null;
  recommended: number | null;
  change: number | null; // recommended vs current, ratio-1
  base: number | null;
  factors: Factor[];
  note: string | null;
}

export interface PricingOptions {
  start: string;
  days: number;
  today: string;
  /** Max change vs the current price in one review (default 0.15 = ±15%). */
  maxStep?: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round100 = (v: number) => Math.round(v / 100) * 100;

interface RoomHistory {
  /** month-of-year "01".."12" -> weighted ADR */
  monthAdr: Map<string, number>;
  monthOcc: Map<string, number>;
  typeFactor: Map<NightType, { f: number; n: number }>;
  meanAdr: number | null;
}

function buildHistory(nights: Night[], roomId: string, today: string, starts: string | undefined): RoomHistory {
  const from = addDays(today, -365 * 3);
  const own = nights.filter((n) => n.roomId === roomId && !n.block && n.date < today && n.date >= from);
  const bucket = new Map<string, { rev: number; n: number; w: number }>(); // key mo
  const occ = new Map<string, { sold: number; days: number }>();
  const byType = new Map<NightType, { rev: number; n: number }>();
  let totRev = 0;
  for (const n of own) {
    const yearsBack = Math.floor(diffDays(n.date, today) / 365);
    const w = 3 - Math.min(2, yearsBack);
    const mo = n.date.slice(5, 7);
    const b = bucket.get(mo) ?? { rev: 0, n: 0, w: 0 };
    b.rev += n.revenue * w;
    b.w += w;
    b.n++;
    bucket.set(mo, b);
    const t = nightType(n.date);
    const bt = byType.get(t) ?? { rev: 0, n: 0 };
    bt.rev += n.revenue;
    bt.n++;
    byType.set(t, bt);
    totRev += n.revenue;
  }
  const monthAdr = new Map<string, number>();
  for (const [mo, b] of bucket) if (b.w > 0) monthAdr.set(mo, b.rev / b.w);

  // Historical occupancy by month-of-year (sold nights / days since the room started).
  if (starts) {
    const soldByMo = new Map<string, number>();
    for (const n of own) soldByMo.set(n.date.slice(5, 7), (soldByMo.get(n.date.slice(5, 7)) ?? 0) + 1);
    const daysByMo = new Map<string, number>();
    for (let d = starts > from ? starts : from; d < today; d = addDays(d, 1)) {
      const mo = d.slice(5, 7);
      daysByMo.set(mo, (daysByMo.get(mo) ?? 0) + 1);
    }
    for (const [mo, days] of daysByMo) {
      if (days >= 20) occ.set(mo, { sold: soldByMo.get(mo) ?? 0, days });
    }
  }
  const monthOcc = new Map<string, number>();
  for (const [mo, o] of occ) monthOcc.set(mo, o.sold / o.days);

  const meanAdr = own.length ? totRev / own.length : null;
  const typeFactor = new Map<NightType, { f: number; n: number }>();
  for (const [t, b] of byType) {
    if (!meanAdr) continue;
    const ratio = b.rev / b.n / meanAdr;
    const shrink = b.n / (b.n + 30);
    typeFactor.set(t, { f: 1 + (ratio - 1) * shrink, n: b.n });
  }
  return { monthAdr, monthOcc, typeFactor, meanAdr };
}

const DEFAULT_TYPE_FACTOR: Record<NightType, number> = { weekday: 0.92, friday: 1.0, weekend: 1.12, peak: 1.2 };

function coveredDates(bookings: Booking[]): Map<string, { block: boolean }> {
  const m = new Map<string, { block: boolean }>();
  for (const b of bookings) {
    if (b.status !== "confirmed") continue;
    for (let d = b.checkIn; d < b.checkOut; d = addDays(d, 1)) m.set(`${b.roomId}|${d}`, { block: b.isBlock });
  }
  return m;
}

/** Nights booked in [start,end) as known at `asOf` (bookedAt <= asOf). null when booking dates are unknown. */
function onTheBooks(bookings: Booking[], roomId: string, start: string, end: string, asOf: string): number | null {
  let known = false;
  let count = 0;
  for (const b of bookings) {
    if (b.roomId !== roomId || b.status !== "confirmed" || b.isBlock) continue;
    if (b.checkOut <= start || b.checkIn >= end) continue;
    if (!b.bookedAt) continue;
    known = true;
    if (b.bookedAt.slice(0, 10) > asOf) continue;
    const s = b.checkIn > start ? b.checkIn : start;
    const e = b.checkOut < end ? b.checkOut : end;
    count += diffDays(s, e);
  }
  return known ? count : null;
}

export function recommendPrices(ds: Pick<Dataset, "rooms" | "bookings" | "prices">, opts: PricingOptions): PriceCell[] {
  const bookings = mergeSources(ds.bookings);
  const nights = expandNights(bookings);
  const firstNight = new Map<string, string>();
  for (const n of nights) {
    const c = firstNight.get(n.roomId);
    if (!c || n.date < c) firstNight.set(n.roomId, n.date);
  }
  const covered = coveredDates(bookings);
  const priceMap = new Map(ds.prices.map((p) => [`${p.roomId}|${p.date}`, p]));
  const maxStep = opts.maxStep ?? 0.15;
  const paceDays = Math.max(opts.days, 28);
  const end = addDays(opts.start, paceDays);
  const lyStart = addDays(opts.start, -364); // same weekday last year
  const lyEnd = addDays(end, -364);
  const lyToday = addDays(opts.today, -364);
  const cells: PriceCell[] = [];

  for (const room of ds.rooms) {
    const hist = buildHistory(nights, room.id, opts.today, room.activeFrom ?? firstNight.get(room.id));
    const otbNow = onTheBooks(bookings, room.id, opts.start, end, opts.today);
    const otbLy = onTheBooks(bookings, room.id, lyStart, lyEnd, lyToday);
    let pace: Factor | null = null;
    if (otbNow != null && otbLy != null) {
      const diff = (otbNow - otbLy) / paceDays;
      const v = clamp(1 + 0.4 * diff, 0.92, 1.1);
      pace = { label: `予約ペース（前年同時点比 ${diff >= 0 ? "+" : ""}${Math.round(diff * 100)}pt）`, value: v };
    }

    for (let i = 0; i < opts.days; i++) {
      const date = addDays(opts.start, i);
      const cov = covered.get(`${room.id}|${date}`);
      const p = priceMap.get(`${room.id}|${date}`);
      const current = p?.price ?? null;
      const cell: PriceCell = {
        roomId: room.id, date, booked: !!cov && !cov.block, blocked: !!cov?.block, current,
        recommended: null, change: null, base: null, factors: [], note: null,
      };
      if (cov || date < opts.today) {
        cells.push(cell);
        continue;
      }
      const mo = monthOf(date).slice(5);
      let base = hist.monthAdr.get(mo) ?? null;
      let baseLabel = `基準価格（${Number(mo)}月の過去3年ADR）`;
      if (base == null && hist.meanAdr != null) {
        base = hist.meanAdr;
        baseLabel = "基準価格（全期間ADR・同月実績なし）";
      }
      if (base == null && current != null) {
        base = current;
        baseLabel = "基準価格（実績なし・現在価格）";
      }
      if (base == null) {
        cell.note = "実績データがありません";
        cells.push(cell);
        continue;
      }
      const factors: Factor[] = [];
      const t = nightType(date);
      factors.push({ label: NIGHT_TYPE_JA[t], value: hist.typeFactor.get(t)?.f ?? DEFAULT_TYPE_FACTOR[t] });
      const occ = hist.monthOcc.get(mo);
      if (occ != null && occ > 0.85) factors.push({ label: `需要（${Number(mo)}月の稼働率 ${Math.round(occ * 100)}%）`, value: 1.05 });
      if (occ != null && occ < 0.5) factors.push({ label: `需要（${Number(mo)}月の稼働率 ${Math.round(occ * 100)}%）`, value: 0.95 });
      if (pace) factors.push(pace);
      const lead = diffDays(opts.today, date);
      if (lead <= 3) factors.push({ label: `直前（${lead}日前・空室）`, value: 0.88 });
      else if (lead <= 7) factors.push({ label: `直前（${lead}日前・空室）`, value: 0.93 });
      else if (lead <= 14) factors.push({ label: `直前（${lead}日前・空室）`, value: 0.97 });

      const raw = factors.reduce((a, f) => a * f.value, base);
      const lo = room.minPrice ?? round100(base * 0.6);
      const hi = room.maxPrice ?? round100(base * 1.8);
      let rec = clamp(round100(raw), lo, hi);
      const notes: string[] = [];
      if (rec !== round100(raw)) notes.push(`上限/下限 ¥${lo.toLocaleString()}〜¥${hi.toLocaleString()} で調整`);
      if (current) {
        const stepped = clamp(rec, round100(current * (1 - maxStep)), round100(current * (1 + maxStep)));
        if (stepped !== rec) {
          notes.push(`計算値 ¥${rec.toLocaleString()} を、現在価格から±${Math.round(maxStep * 100)}%以内に抑えています`);
          rec = clamp(stepped, lo, hi);
        }
      }
      cell.base = Math.round(base);
      cell.factors = [{ label: baseLabel, value: Math.round(base) }, ...factors];
      if (notes.length) cell.note = notes.join("。");
      cell.recommended = rec;
      cell.change = current ? rec / current - 1 : null;
      cells.push(cell);
    }
  }
  return cells;
}
