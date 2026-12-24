import "server-only";
import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, todayJST } from "./dates";
import { demoDataset } from "./demo";
import { isDemo } from "./env";
import { createUserClient } from "./supabase/server";
import type { Booking, Dataset, Room, RoomPrice } from "./types";

const PAGE = 1000;

export async function fetchAll<T>(
  client: SupabaseClient,
  table: string,
  columns: string,
  apply: (q: ReturnType<ReturnType<SupabaseClient["from"]>["select"]>) => typeof q = (q) => q,
): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await apply(client.from(table).select(columns)).range(from, from + PAGE - 1);
    if (error) throw new Error(`${table}: ${error.message}`);
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < PAGE) break;
  }
  return out;
}

interface RoomRow {
  id: string; property_name: string; room_name: string; label: string; beds24_room_id: number | null;
  active_from: string | null; min_price: number | null; max_price: number | null;
}
interface BookingRow {
  id: string; source: Booking["source"]; external_ref: string; room_id: string; status: Booking["status"];
  check_in: string; check_out: string; adults: number; children: number; price: number; fee: number;
  channel: string; booked_at: string | null; is_block: boolean;
}

export const mapRoom = (r: RoomRow): Room => ({
  id: r.id, propertyName: r.property_name, roomName: r.room_name, label: r.label,
  beds24RoomId: r.beds24_room_id, activeFrom: r.active_from, minPrice: r.min_price, maxPrice: r.max_price,
});

/**
 * Loads rooms, bookings from `historyFrom` (default: 3 years + 1 month back) and current prices.
 * Cached per request.
 */
export const getDataset = cache(async (): Promise<Dataset> => {
  const today = todayJST();
  if (isDemo()) return demoDataset(today);
  const client = await createUserClient();
  const historyFrom = addDays(today, -365 * 3 - 400); // 3 years of history + same month 4 years ago for YoY
  const [rooms, bookings, prices, sync] = await Promise.all([
    fetchAll<RoomRow>(client, "rooms", "id,property_name,room_name,label,beds24_room_id,active_from,min_price,max_price", (q) =>
      q.eq("active", true).order("label")),
    fetchAll<BookingRow>(
      client, "bookings",
      "id,source,external_ref,room_id,status,check_in,check_out,adults,children,price,fee,channel,booked_at,is_block",
      (q) => q.gte("check_out", historyFrom).order("check_in"),
    ),
    fetchAll<{ room_id: string; date: string; price: number | null; available: boolean | null }>(
      client, "room_prices", "room_id,date,price,available", (q) => q.gte("date", today).order("date"),
    ),
    client.from("sync_runs").select("finished_at").eq("ok", true).order("finished_at", { ascending: false }).limit(1),
  ]);
  return {
    rooms: rooms.map(mapRoom),
    bookings: bookings.map((b) => ({
      id: b.id, source: b.source, externalRef: b.external_ref, roomId: b.room_id, status: b.status,
      checkIn: b.check_in, checkOut: b.check_out, adults: b.adults, children: b.children,
      price: Number(b.price), fee: Number(b.fee), channel: b.channel, bookedAt: b.booked_at, isBlock: b.is_block,
    })),
    prices: prices.map<RoomPrice>((p) => ({
      roomId: p.room_id, date: p.date, price: p.price == null ? null : Number(p.price), available: p.available,
    })),
    demo: false,
    lastSync: sync.data?.[0]?.finished_at ?? null,
  };
});
