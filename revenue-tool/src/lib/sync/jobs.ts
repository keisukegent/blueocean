// Import / sync jobs. Run on the server with the admin (service role) client.
import type { SupabaseClient } from "@supabase/supabase-js";
import { Beds24Client, Beds24RateLimitError, mapBeds24Status } from "../beds24";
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

type Cursor = { phase: "bookings"; from: string } | { phase: "calendar" };
type ChainState = { resume?: Cursor; chainStartedAt?: string; since?: string; done?: boolean };

const WINDOW_DAYS = 90;

export interface Beds24SyncStats {
  rooms: number;
  bookings: number;
  prices: number;
  mode: "全件" | "差分";
  done: boolean;
  /** For an unfinished full sync: the arrival date reading will continue from. */
  resumeFrom?: string;
  message: string;
}

/**
 * Sync rooms, bookings and the next ~180 days of prices from Beds24.
 *
 * A full sync reads bookings in 90-day windows of arrival date and saves each window as it goes.
 * Beds24 limits how many requests an account can make per 5 minutes; when that runs out, or the
 * time budget is nearly used, the run stops and records where it got to. The next run (the button
 * again, or the daily cron) continues from there. Once a full sync has finished, later runs only
 * read bookings changed since the previous complete sync.
 */
export async function syncBeds24(
  db: SupabaseClient,
  refreshToken: string,
  opts: { full?: boolean; priceDays?: number; budgetMs?: number; client?: Beds24Client; now?: () => number } = {},
): Promise<Beds24SyncStats> {
  const now = opts.now ?? Date.now;
  const startedMs = now();
  const deadline = startedMs + (opts.budgetMs ?? 240_000);
  const run = await startRun(db, "beds24");
  const today = todayJST();
  let saved = 0;
  let prices = 0;
  let roomsCount = 0;
  let state: ChainState = {};
  let mode: Beds24SyncStats["mode"] = "差分";
  // Where a full sync has got to; null while reading changes only (a stopped incremental run is simply redone).
  let cursor: Cursor | null = null;

  const finish = async (done: boolean, message: string) => {
    const stats: ChainState & Record<string, unknown> = {
      rooms: roomsCount, bookings: saved, prices, mode, done,
      resume: done ? undefined : cursor ?? undefined,
      chainStartedAt: state.chainStartedAt,
      since: done ? (mode === "全件" ? state.chainStartedAt : new Date(startedMs).toISOString()) : undefined,
    };
    // ok=null with finished_at set means "stopped part way; run again to continue".
    await db.from("sync_runs").update({ finished_at: new Date().toISOString(), ok: done ? true : null, message, stats }).eq("id", run);
    return {
      rooms: roomsCount, bookings: saved, prices, mode, done, message,
      resumeFrom: !done && cursor?.phase === "bookings" ? cursor.from : undefined,
    };
  };

  try {
    const client = opts.client ?? new Beds24Client(refreshToken, { deadline });
    const b24rooms = await client.rooms();
    roomsCount = b24rooms.length;
    const rooms = await ensureRooms(
      db,
      b24rooms.map((r) => ({ property: r.propertyName, room: r.name, beds24RoomId: r.id, beds24PropertyId: r.propertyId })),
    );

    // Where did earlier runs get to?
    const { data: prev } = await db.from("sync_runs").select("started_at,ok,stats")
      .eq("kind", "beds24").neq("id", run).not("finished_at", "is", null)
      .order("started_at", { ascending: false }).limit(20);
    const lastComplete = prev?.find((r) => r.ok === true);
    const latest = prev?.[0];
    const unfinished = latest && latest.ok !== true ? (latest.stats as ChainState | null) : null;
    const since = (lastComplete?.stats as ChainState | null)?.since ?? (lastComplete?.started_at as string | undefined);

    const save = async (bookings: Awaited<ReturnType<Beds24Client["bookings"]>>) => {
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
      saved += rows.length;
    };

    if (unfinished?.resume && !opts.full) {
      mode = "全件";
      state = { chainStartedAt: unfinished.chainStartedAt };
      cursor = unfinished.resume;
    } else if (opts.full || !since) {
      mode = "全件";
      state = { chainStartedAt: new Date(startedMs).toISOString() };
      cursor = { phase: "bookings", from: addDays(today, -365 * 3 - 400) };
    } else {
      state = {};
    }

    const last = addDays(today, 730);
    try {
      if (!cursor && since) {
        await save(await client.bookings({ modifiedFrom: new Date(new Date(since).getTime() - 86400000).toISOString() }));
      }
      while (cursor?.phase === "bookings") {
        // Leave a minute for the price calendar and for saving.
        if (now() > deadline - 60_000) {
          return await finish(false, `途中まで読み込みました（到着日 ${cursor.from} より前まで・予約${saved}件）。もう一度「同期」を押すと続きから読み込みます`);
        }
        const to = addDays(cursor.from, WINDOW_DAYS - 1);
        await save(await client.bookings({ arrivalFrom: cursor.from, arrivalTo: to < last ? to : last }));
        const next = addDays(cursor.from, WINDOW_DAYS);
        cursor = next > last ? { phase: "calendar" } : { phase: "bookings", from: next };
      }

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
      prices = priceRows.length;
    } catch (e) {
      if (!(e instanceof Beds24RateLimitError)) throw e;
      const where = cursor?.phase === "bookings" ? `到着日 ${cursor.from} より前まで・` : "予約はすべて読み込み済み・";
      return await finish(false, `${e.message}。途中まで読み込みました（${where}予約${saved}件）。数分おいて、もう一度「同期」を押すと続きから読み込みます`);
    }
    return await finish(true, `Beds24同期 完了（${mode}：予約${saved}件・料金${prices}日分）`);
  } catch (e) {
    // Keep the position so the next run continues instead of starting over.
    await finishRun(db, run, false, String(e), { mode, bookings: saved, resume: cursor ?? undefined, chainStartedAt: state.chainStartedAt });
    throw e;
  }
}
