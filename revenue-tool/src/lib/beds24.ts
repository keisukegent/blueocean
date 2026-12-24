// Minimal Beds24 API v2 client (https://beds24.com/api/v2).
// Auth: a long-lived refresh token (created from an invite code in the Beds24 control panel)
// is exchanged for a short-lived access token via GET /authentication/token.
// Scopes needed: read:properties, read:bookings, read:inventory, and write:inventory for applying prices.

const BASE = "https://beds24.com/api/v2";

export interface Beds24Room {
  id: number;
  name: string;
  propertyId: number;
  propertyName: string;
}

export interface Beds24Booking {
  id: number;
  roomId: number;
  propertyId: number;
  status: string;
  arrival: string;
  departure: string;
  numAdult: number;
  numChild: number;
  price: number;
  commission: number;
  channel: string;
  bookingTime: string | null;
}

export interface CalendarDay {
  roomId: number;
  date: string;
  price: number | null;
  numAvail: number | null;
}

type Json = Record<string, unknown>;
type QueryValue = string | number | boolean | undefined | (string | number)[];

/**
 * Beds24 allows a fixed number of "credits" per account per 5 minutes; each request costs some.
 * Thrown when the allowance is used up and waiting for it to refill would pass the caller's deadline.
 */
export class Beds24RateLimitError extends Error {
  constructor(public resetsInSec: number) {
    super(`Beds24 の利用回数の上限に達しました（約${Math.ceil(resetsInSec / 60)}分で回復します）`);
    this.name = "Beds24RateLimitError";
  }
}

export interface Beds24ClientOptions {
  fetchImpl?: typeof fetch;
  /** Epoch ms after which the client stops waiting for the allowance and throws Beds24RateLimitError. */
  deadline?: number;
  /** Credits to keep in reserve before pausing. */
  reserve?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export class Beds24Client {
  private token: string | null = null;
  private fetchImpl: typeof fetch;
  private remaining: number | null = null;
  private resetsAt = 0;
  private opts: Required<Omit<Beds24ClientOptions, "fetchImpl">>;

  constructor(private refreshToken: string, options: Beds24ClientOptions | typeof fetch = {}) {
    const o = typeof options === "function" ? { fetchImpl: options } : options;
    this.fetchImpl = o.fetchImpl ?? fetch;
    this.opts = {
      deadline: o.deadline ?? Infinity,
      reserve: o.reserve ?? 3,
      now: o.now ?? Date.now,
      sleep: o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
    };
  }

  /** Credits left in the current 5-minute window, if Beds24 has told us. */
  get creditsRemaining() {
    return this.remaining;
  }

  private readLimits(res: Response) {
    const left = Number(res.headers.get("x-five-min-limit-remaining"));
    const resets = Number(res.headers.get("x-five-min-limit-resets-in"));
    if (res.headers.has("x-five-min-limit-remaining") && Number.isFinite(left)) this.remaining = left;
    if (res.headers.has("x-five-min-limit-resets-in") && Number.isFinite(resets)) this.resetsAt = this.opts.now() + resets * 1000;
  }

  /** Wait for the allowance to refill, or throw if that would pass the deadline. */
  private async waitForCredits(force = false) {
    if (!force && (this.remaining == null || this.remaining > this.opts.reserve)) return;
    const waitMs = Math.max(this.resetsAt - this.opts.now(), force ? 30_000 : 0) + 1000;
    if (this.opts.now() + waitMs > this.opts.deadline) throw new Beds24RateLimitError(waitMs / 1000);
    await this.opts.sleep(waitMs);
    this.remaining = null;
  }

  private async send(url: URL | string, init: RequestInit): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      await this.waitForCredits();
      const res = await this.fetchImpl(url, init);
      this.readLimits(res);
      if (res.status !== 429 || attempt >= 2) return res;
      await this.waitForCredits(true);
    }
  }

  private async accessToken(): Promise<string> {
    if (this.token) return this.token;
    const res = await this.send(`${BASE}/authentication/token`, { headers: { refreshToken: this.refreshToken } });
    const body = (await res.json().catch(() => ({}))) as Json;
    if (!res.ok || typeof body.token !== "string") {
      throw new Error(`Beds24 認証に失敗しました (${res.status}): ${JSON.stringify(body).slice(0, 200)}`);
    }
    this.token = body.token;
    return this.token;
  }

  async request(path: string, init: { method?: string; query?: Record<string, QueryValue>; body?: unknown } = {}): Promise<Json> {
    const url = new URL(BASE + path);
    for (const [k, v] of Object.entries(init.query ?? {})) {
      if (v === undefined) continue;
      if (Array.isArray(v)) for (const x of v) url.searchParams.append(k, String(x));
      else url.searchParams.set(k, String(v));
    }
    const token = await this.accessToken();
    const res = await this.send(url, {
      method: init.method ?? "GET",
      headers: { token, "Content-Type": "application/json", accept: "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    const body = (await res.json().catch(() => ({}))) as Json;
    if (res.status === 429) throw new Beds24RateLimitError(Math.max(0, this.resetsAt - this.opts.now()) / 1000);
    if (!res.ok || body.success === false) {
      throw new Error(`Beds24 ${init.method ?? "GET"} ${path} 失敗 (${res.status}): ${JSON.stringify(body).slice(0, 300)}`);
    }
    return body;
  }

  /** GET with Beds24's page-based pagination. */
  private async getAllPages(path: string, query: Record<string, QueryValue>): Promise<Json[]> {
    const out: Json[] = [];
    for (let page = 1; page <= 500; page++) {
      const body = await this.request(path, { query: { ...query, page } });
      const data = Array.isArray(body.data) ? (body.data as Json[]) : [];
      out.push(...data);
      const pages = body.pages as Json | undefined;
      if (!pages?.nextPageExists) break;
    }
    return out;
  }

  async rooms(): Promise<Beds24Room[]> {
    const props = await this.getAllPages("/properties", { includeAllRooms: true });
    return props.flatMap((p) =>
      ((p.roomTypes as Json[] | undefined) ?? []).map((r) => ({
        id: Number(r.id),
        name: String(r.name ?? ""),
        propertyId: Number(p.id),
        propertyName: String(p.name ?? ""),
      })),
    );
  }

  async bookings(query: { arrivalFrom?: string; arrivalTo?: string; modifiedFrom?: string }): Promise<Beds24Booking[]> {
    const rows = await this.getAllPages("/bookings", { ...query, status: undefined });
    return rows.map((b) => ({
      id: Number(b.id),
      roomId: Number(b.roomId),
      propertyId: Number(b.propertyId),
      status: String(b.status ?? ""),
      arrival: String(b.arrival ?? "").slice(0, 10),
      departure: String(b.departure ?? "").slice(0, 10),
      numAdult: Number(b.numAdult ?? 0),
      numChild: Number(b.numChild ?? 0),
      price: Number(b.price ?? 0),
      commission: Number(b.commission ?? 0),
      channel: String(b.channel ?? b.referer ?? ""),
      bookingTime: b.bookingTime ? String(b.bookingTime) : null,
    }));
  }

  /** Daily prices/availability. Beds24 returns ranges ({from,to}); they are expanded per day. Rooms are asked for 10 at a time. */
  async calendar(roomIds: number[], startDate: string, endDate: string): Promise<CalendarDay[]> {
    const out: CalendarDay[] = [];
    for (let i = 0; i < roomIds.length; i += 10) {
      const batch = roomIds.slice(i, i + 10);
      const rows = await this.getAllPages("/inventory/rooms/calendar", {
        roomId: batch, startDate, endDate, includePrices: true, includeNumAvail: true,
      });
      for (const r of rows) {
        for (const c of (r.calendar as Json[] | undefined) ?? []) {
          const from = String(c.from ?? "").slice(0, 10);
          const to = String(c.to ?? c.from ?? "").slice(0, 10);
          for (let d = from; d && d <= to; d = nextDay(d)) {
            if (d < startDate || d > endDate) continue;
            out.push({
              roomId: Number(r.roomId ?? batch[0]),
              date: d,
              price: c.price1 == null ? null : Number(c.price1),
              numAvail: c.numAvail == null ? null : Number(c.numAvail),
            });
          }
        }
      }
    }
    return out;
  }

  /** Write price1 for single days. */
  async setPrices(changes: { roomId: number; date: string; price: number }[]): Promise<Json> {
    const byRoom = new Map<number, { from: string; to: string; price1: number }[]>();
    for (const c of changes) {
      if (!byRoom.has(c.roomId)) byRoom.set(c.roomId, []);
      byRoom.get(c.roomId)!.push({ from: c.date, to: c.date, price1: c.price });
    }
    const body = [...byRoom.entries()].map(([roomId, calendar]) => ({ roomId, calendar }));
    return this.request("/inventory/rooms/calendar", { method: "POST", body });
  }
}

function nextDay(d: string): string {
  const t = new Date(d + "T00:00:00Z");
  t.setUTCDate(t.getUTCDate() + 1);
  return t.toISOString().slice(0, 10);
}

/** Map a Beds24 status to ours. "black" is a closed/blocked booking in Beds24. */
export function mapBeds24Status(s: string): { status: "confirmed" | "cancelled" | "other"; block: boolean } {
  const v = s.toLowerCase();
  if (v === "cancelled") return { status: "cancelled", block: false };
  if (v === "black") return { status: "confirmed", block: true };
  if (v === "confirmed" || v === "new") return { status: "confirmed", block: false };
  return { status: "other", block: false };
}
