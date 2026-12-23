import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Beds24Client, Beds24RateLimitError } from "../beds24";
import { syncBeds24 } from "../sync/jobs";

// ---- a fake Beds24 server ------------------------------------------------------------

type Handler = (url: URL) => { status?: number; body: unknown; remaining?: number; resetsIn?: number };

function fakeFetch(handler: Handler) {
  const calls: URL[] = [];
  const impl = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    calls.push(url);
    if (url.pathname.endsWith("/authentication/token")) {
      return new Response(JSON.stringify({ token: "t" }), { headers: { "x-five-min-limit-remaining": "99", "x-five-min-limit-resets-in": "300" } });
    }
    const r = handler(url);
    const headers: Record<string, string> = {};
    if (r.remaining != null) headers["x-five-min-limit-remaining"] = String(r.remaining);
    if (r.resetsIn != null) headers["x-five-min-limit-resets-in"] = String(r.resetsIn);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers });
  }) as typeof fetch;
  return { impl, calls };
}

function clock(start = 0) {
  let t = start;
  return { now: () => t, sleep: async (ms: number) => { t += ms; }, advance: (ms: number) => { t += ms; } };
}

describe("Beds24 client rate limit", () => {
  it("waits for the allowance to refill when the deadline allows", async () => {
    const c = clock();
    let n = 0;
    const { impl } = fakeFetch(() => ({ body: { data: [{ id: ++n }] }, remaining: 2, resetsIn: 120 }));
    const client = new Beds24Client("r", { fetchImpl: impl, deadline: 10 * 60_000, ...c });
    await client.request("/properties");
    await client.request("/properties");
    expect(c.now()).toBeGreaterThanOrEqual(120_000);
  });

  it("stops with Beds24RateLimitError when waiting would pass the deadline", async () => {
    const c = clock();
    const { impl } = fakeFetch(() => ({ body: { data: [] }, remaining: 1, resetsIn: 240 }));
    const client = new Beds24Client("r", { fetchImpl: impl, deadline: 60_000, ...c });
    await client.request("/properties");
    await expect(client.request("/properties")).rejects.toBeInstanceOf(Beds24RateLimitError);
  });

  it("retries after a 429 once the allowance is back", async () => {
    const c = clock();
    let first = true;
    const { impl, calls } = fakeFetch(() => {
      if (first) { first = false; return { status: 429, body: { success: false }, remaining: 0, resetsIn: 60 }; }
      return { body: { data: [1] }, remaining: 90, resetsIn: 300 };
    });
    const client = new Beds24Client("r", { fetchImpl: impl, deadline: 10 * 60_000, ...c });
    const body = await client.request("/bookings");
    expect(body.data).toEqual([1]);
    expect(calls.filter((u) => u.pathname.endsWith("/bookings"))).toHaveLength(2);
  });

  it("asks for up to 10 rooms per calendar request", async () => {
    const { impl, calls } = fakeFetch((url) => ({
      body: { data: url.searchParams.getAll("roomId").map((id) => ({ roomId: Number(id), calendar: [{ from: "2027-01-01", to: "2027-01-02", price1: 10000, numAvail: 1 }] })) },
      remaining: 90,
    }));
    const client = new Beds24Client("r", { fetchImpl: impl });
    const days = await client.calendar(Array.from({ length: 12 }, (_, i) => i + 1), "2027-01-01", "2027-01-02");
    expect(calls.filter((u) => u.pathname.includes("calendar"))).toHaveLength(2);
    expect(days).toHaveLength(24);
  });
});

// ---- a fake Supabase (only what the sync job uses) ---------------------------------

type Row = Record<string, unknown>;

function fakeDb() {
  const tables: Record<string, Row[]> = { rooms: [], bookings: [], room_prices: [], sync_runs: [] };
  let seq = 0;
  const keys: Record<string, string[]> = { bookings: ["source", "external_ref", "room_id"], room_prices: ["room_id", "date"] };

  function query(table: string) {
    const filters: ((r: Row) => boolean)[] = [];
    let order: { col: string; asc: boolean } | null = null;
    let limit = Infinity;
    let op: "select" | "update" = "select";
    let patch: Row = {};
    const run = () => {
      let rows = tables[table].filter((r) => filters.every((f) => f(r)));
      if (op === "update") { rows.forEach((r) => Object.assign(r, patch)); return { data: null, error: null }; }
      if (order) {
        const { col, asc } = order;
        rows = [...rows].sort((a, b) => (String(a[col]) < String(b[col]) ? -1 : 1) * (asc ? 1 : -1));
      }
      return { data: rows.slice(0, limit), error: null };
    };
    const q = {
      select: () => q,
      eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return q; },
      neq: (c: string, v: unknown) => { filters.push((r) => r[c] !== v); return q; },
      not: (c: string) => { filters.push((r) => r[c] != null); return q; },
      order: (col: string, o: { ascending: boolean }) => { order = { col, asc: o.ascending }; return q; },
      limit: (n: number) => { limit = n; return q; },
      update: (p: Row) => { op = "update"; patch = p; return q; },
      insert: (rows: Row | Row[]) => {
        const list = (Array.isArray(rows) ? rows : [rows]).map((r) => ({
          id: table === "rooms" ? `room-${++seq}` : ++seq,
          started_at: new Date(1_700_000_000_000 + seq * 1000).toISOString(),
          finished_at: null, ok: null, ...r,
        }));
        tables[table].push(...list);
        return { select: () => ({ single: async () => ({ data: list[0], error: null }) }), error: null, then: (f: (v: unknown) => void) => f({ error: null }) };
      },
      upsert: async (rows: Row[]) => {
        for (const r of rows) {
          const k = keys[table];
          const i = tables[table].findIndex((x) => k.every((c) => x[c] === r[c]));
          if (i >= 0) tables[table][i] = { ...tables[table][i], ...r }; else tables[table].push({ ...r });
        }
        return { error: null };
      },
      then: (f: (v: unknown) => void) => f(run()),
    };
    return q;
  }
  return { db: { from: query } as unknown as SupabaseClient, tables };
}

// A Beds24 account with one room and a booking every 30 days over four years.
function fakeAccount(limitAfter: number) {
  let left = limitAfter;
  return fakeFetch((url) => {
    left--;
    const limited = left < 0;
    if (limited) return { status: 429, body: { success: false }, remaining: 0, resetsIn: 300 };
    if (url.pathname.endsWith("/properties")) {
      return { body: { data: [{ id: 1, name: "Villa", roomTypes: [{ id: 11, name: "Villa" }] }] }, remaining: left };
    }
    if (url.pathname.endsWith("/bookings")) {
      const from = url.searchParams.get("arrivalFrom")!;
      const to = url.searchParams.get("arrivalTo")!;
      const data = [];
      for (let d = new Date("2022-01-01T00:00:00Z"); d < new Date("2029-01-01T00:00:00Z"); d.setUTCDate(d.getUTCDate() + 30)) {
        const iso = d.toISOString().slice(0, 10);
        if (iso < from || iso > to) continue;
        const out = new Date(d); out.setUTCDate(out.getUTCDate() + 2);
        data.push({ id: Number(iso.replaceAll("-", "")), roomId: 11, propertyId: 1, status: "confirmed", arrival: iso, departure: out.toISOString().slice(0, 10), price: 50000, commission: 5000, channel: "airbnb" });
      }
      return { body: { data, pages: { nextPageExists: false } }, remaining: left };
    }
    return { body: { data: [] }, remaining: left };
  });
}

describe("Beds24 full sync resumes where it stopped", () => {
  it("stops at the rate limit, then the next run continues and finishes", async () => {
    const { db, tables } = fakeDb();
    const c = clock(Date.parse("2026-12-23T00:00:00Z"));

    // First run: the allowance runs out after a few requests.
    const a = fakeAccount(6);
    const first = await syncBeds24(db, "r", {
      full: true,
      client: new Beds24Client("r", { fetchImpl: a.impl, deadline: c.now() + 60_000, ...c }),
      now: c.now,
    });
    expect(first.done).toBe(false);
    expect(first.resumeFrom).toBeTruthy();
    expect(first.message).toContain("続きから");
    const savedAfterFirst = tables.bookings.length;
    expect(savedAfterFirst).toBeGreaterThan(0);
    expect(tables.sync_runs.at(-1)!.ok).toBeNull();

    // Second run (plain button press, no "full"): continues from the saved position.
    const b = fakeAccount(1000);
    const second = await syncBeds24(db, "r", {
      client: new Beds24Client("r", { fetchImpl: b.impl, ...c }),
      now: c.now,
    });
    expect(second.done).toBe(true);
    expect(second.mode).toBe("全件");
    const firstWindow = b.calls.find((u) => u.pathname.endsWith("/bookings"))!.searchParams.get("arrivalFrom");
    expect(firstWindow).toBe(first.resumeFrom);
    expect(tables.bookings.length).toBeGreaterThan(savedAfterFirst);
    // No duplicates: every booking id appears once.
    const ids = tables.bookings.map((r) => r.external_ref);
    expect(new Set(ids).size).toBe(ids.length);
    expect(tables.sync_runs.at(-1)!.ok).toBe(true);

    // Third run: only changes since the completed full sync.
    const d = fakeAccount(1000);
    const third = await syncBeds24(db, "r", { client: new Beds24Client("r", { fetchImpl: d.impl, ...c }), now: c.now });
    expect(third.mode).toBe("差分");
    const inc = d.calls.find((u) => u.pathname.endsWith("/bookings"))!;
    expect(inc.searchParams.get("modifiedFrom")).toBeTruthy();
  });

  it("stops before the time budget runs out and records the position", async () => {
    const { db } = fakeDb();
    const c = clock(Date.parse("2026-12-23T00:00:00Z"));
    const a = fakeAccount(1000);
    // Each Beds24 call takes 30 seconds of the 2-minute budget.
    const slow = (async (u: RequestInfo | URL, i?: RequestInit) => { c.advance(30_000); return a.impl(u, i); }) as typeof fetch;
    const res = await syncBeds24(db, "r", {
      full: true, budgetMs: 120_000,
      client: new Beds24Client("r", { fetchImpl: slow, ...c }),
      now: c.now,
    });
    expect(res.done).toBe(false);
    expect(res.resumeFrom).toBeTruthy();
  });
});
