// Import / sync jobs. Run on the server with the admin (service role) client.
import type { SupabaseClient } from "@supabase/supabase-js";
import { Beds24Client, mapBeds24Status } from "../beds24";
import { addDays, todayJST } from "../dates";
import type { ParsedBooking } from "../import/report5";

export const roomLabel = (property: string, room: string) =>
  !room || room === property ? property : `${property} ${room}`;

const BLOCK_SITES = ["tougou-b", "megumi-b"];

async function chunked<T>(rows: T[], size: number, fn: (part: T[]) => Promise<void>) {
  for (let i = 0; i < rows.length; i += size) await fn(rows.slice(i, i + size));
}

async function startRun(db: SupabaseClient, kind: string) {
  const { data, error } = await db.from("sync_runs").insert({ kind }).select("id").single();
  if (error) throw new Error(error.message);
  return data.id as number;
}

async function finishRun(db: SupabaseClient, id: number, ok: boolean, message: string, stats: object) {
  await db.from("sync_runs").update({ finished_at: new Date().toISOString(), ok, message, stats }).eq("id", id);
}

/** Ensure rooms exist for (property, room) names; returns key "property|room" -> id. */
async function ensureRooms(db: SupabaseClient, pairs: { property: string; room: string; beds24RoomId?: number; beds24PropertyId?: number }[]) {
  const { data: existing, error } = await db.from("rooms").select("id,property_name,room_name,beds24_room_id");
  if (error) throw new Error(error.message);
  const byName = new Map(existing!.map((r) => [`${r.property_name}|${r.room_name}`, r]));
  const byBeds24 = new Map(existing!.filter((r) => r.beds24_room_id != null).map((r) => [r.beds24_room_id as number, r]));
  const toInsert: object[] = [];
  const toLink: { id: string; beds24_room_id: number; beds24_property_id: number | null }[] = [];
  const seen = new Set<string>();
  for (const p of pairs) {
    const key = `${p.property}|${p.room}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const named = byName.get(key);
    if (p.beds24RoomId != null && byBeds24.has(p.beds24RoomId)) continue;
    if (named) {
      if (p.beds24RoomId != null && named.beds24_room_id == null) {
        toLink.push({ id: named.id, beds24_room_id: p.beds24RoomId, beds24_property_id: p.beds24PropertyId ?? null });
      }
      continue;
    }
    toInsert.push({
      property_name: p.property,
      room_name: p.room,
      label: roomLabel(p.property, p.room),
      beds24_room_id: p.beds24RoomId ?? null,
      beds24_property_id: p.beds24PropertyId ?? null,
    });
  }
  if (toInsert.length) {
    const { error: e } = await db.from("rooms").insert(toInsert);
    if (e) throw new Error(`rooms: ${e.message}`);
  }
  for (const l of toLink) {
    await db.from("rooms").update({ beds24_room_id: l.beds24_room_id, beds24_property_id: l.beds24_property_id }).eq("id", l.id);
  }
  const { data: all } = await db.from("rooms").select("id,property_name,room_name,beds24_room_id");
  return {
    byName: new Map(all!.map((r) => [`${r.property_name}|${r.room_name}`, r.id as string])),
    byBeds24: new Map(all!.filter((r) => r.beds24_room_id != null).map((r) => [r.beds24_room_id as number, r.id as string])),
  };
}

export async function importReport5(db: SupabaseClient, bookings: ParsedBooking[], fileName: string) {
  const run = await startRun(db, `report5:${fileName}`);
  try {
    const rooms = await ensureRooms(db, bookings.map((b) => ({ property: b.propertyName, room: b.roomName })));
    const rows = bookings.map((b) => ({
      source: "report5",
      external_ref: b.externalRef,
      room_id: rooms.byName.get(`${b.propertyName}|${b.roomName}`),
      status: b.status,
      check_in: b.checkIn,
      check_out: b.checkOut,
      adults: b.adults,
      children: b.children,
      price: b.price,
      fee: b.fee,
      channel: b.channel,
      is_block: b.isBlock,
      booked_at: null,
    }));
    // The same export can list a booking twice (e.g. across monthly files); keep the last.
    const unique = [...new Map(rows.map((r) => [`${r.external_ref}|${r.room_id}`, r])).values()];
    await chunked(unique, 500, async (part) => {
      const { error } = await db.from("bookings").upsert(part, { onConflict: "source,external_ref,room_id" });
      if (error) throw new Error(`bookings: ${error.message}`);
    });
    const stats = { rows: bookings.length, upserted: unique.length };
    await finishRun(db, run, true, `${fileName}: ${unique.length}件を取り込みました`, stats);
    return stats;
  } catch (e) {
    await finishRun(db, run, false, String(e), {});
    throw e;
  }
}

export async function syncBeds24(db: SupabaseClient, refreshToken: string, opts: { full?: boolean; priceDays?: number } = {}) {
  const run = await startRun(db, "beds24");
  const today = todayJST();
  try {
    const client = new Beds24Client(refreshToken);
    const b24rooms = await client.rooms();
    const rooms = await ensureRooms(
      db,
      b24rooms.map((r) => ({ property: r.propertyName, room: r.name, beds24RoomId: r.id, beds24PropertyId: r.propertyId })),
    );

    const { data: last } = await db.from("sync_runs").select("started_at")
      .eq("kind", "beds24").eq("ok", true).order("started_at", { ascending: false }).limit(1);
    const since = last?.[0]?.started_at as string | undefined;
    const query = opts.full || !since
      ? { arrivalFrom: addDays(today, -365 * 3 - 400), arrivalTo: addDays(today, 730) }
      : { modifiedFrom: new Date(new Date(since).getTime() - 86400000).toISOString() };
    const bookings = await client.bookings(query);
    const rows = bookings
      .filter((b) => rooms.byBeds24.has(b.roomId) && b.arrival && b.departure > b.arrival)
      .map((b) => {
        const s = mapBeds24Status(b.status);
        return {
          source: "beds24",
          external_ref: String(b.id),
          room_id: rooms.byBeds24.get(b.roomId)!,
          status: s.status,
          check_in: b.arrival,
          check_out: b.departure,
          adults: b.numAdult,
          children: b.numChild,
          price: b.price,
          fee: b.commission,
          channel: b.channel,
          booked_at: b.bookingTime,
          is_block: s.block || (b.price === 0 && BLOCK_SITES.some((x) => b.channel.toLowerCase().includes(x))),
        };
      });
    await chunked(rows, 500, async (part) => {
      const { error } = await db.from("bookings").upsert(part, { onConflict: "source,external_ref,room_id" });
      if (error) throw new Error(`bookings: ${error.message}`);
    });

    const end = addDays(today, opts.priceDays ?? 180);
    const cal = await client.calendar([...rooms.byBeds24.keys()], today, end);
    const priceRows = cal.map((c) => ({
      room_id: rooms.byBeds24.get(c.roomId)!,
      date: c.date,
      price: c.price,
      available: c.numAvail == null ? null : c.numAvail > 0,
      synced_at: new Date().toISOString(),
    })).filter((r) => r.room_id);
    await chunked(priceRows, 1000, async (part) => {
      const { error } = await db.from("room_prices").upsert(part, { onConflict: "room_id,date" });
      if (error) throw new Error(`room_prices: ${error.message}`);
    });
    const stats = { rooms: b24rooms.length, bookings: rows.length, prices: priceRows.length, mode: "modifiedFrom" in query ? "差分" : "全件" };
    await finishRun(db, run, true, `Beds24同期 完了（予約${rows.length}件・料金${priceRows.length}日分）`, stats);
    return stats;
  } catch (e) {
    await finishRun(db, run, false, String(e), {});
    throw e;
  }
}
