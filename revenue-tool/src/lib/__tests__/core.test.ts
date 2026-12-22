import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { addDays } from "../dates";
import { demoDataset } from "../demo";
import { nightType } from "../holidays";
import { parseReport5Rows, readReport5Csv, readReport5Xlsx } from "../import/report5";
import { computeMonth, computePeriod, expandNights, mergeSources } from "../metrics";
import { recommendPrices } from "../pricing";
import type { Booking, Room } from "../types";

const room = (id: string, extra: Partial<Room> = {}): Room => ({
  id, propertyName: id, roomName: id, label: id, beds24RoomId: null, activeFrom: "2026-01-01",
  minPrice: null, maxPrice: null, ...extra,
});

const bk = (p: Partial<Booking>): Booking => ({
  id: Math.random().toString(36), source: "beds24", externalRef: Math.random().toString(36), roomId: "A",
  status: "confirmed", checkIn: "2026-11-01", checkOut: "2026-11-02", adults: 2, children: 0, price: 10000,
  fee: 1000, channel: "airbnb", bookedAt: null, isBlock: false, ...p,
});

describe("report5 parser", () => {
  it("finds columns by header name in any order and normalises values", () => {
    const { bookings, skipped } = parseReport5Rows([
      {
        泊数: "2", プロパティ: "Villa Fukugi", ルーム: "Villa Fukugi", ステータス: "確認済み", "\u0008姓": "山田", 名: "太郎",
        開始日: "2026/11/3", チェックアウト日: "2026-11-05", 大人: "4", 子供: "1", 価格: "120,000", 手数料: "18,600",
        予約サイト: "airbnb", 参照: "HM123", カスタム質問4: "4400 BBQ",
      },
      { プロパティ: "FUSHIME", ルーム: "FUSHIME", ステータス: "確認済み", 開始日: "2026-11-10", チェックアウト日: "2026-11-11", 価格: "0", 予約サイト: "tougou-b" },
      { プロパティ: "FUSHIME", ルーム: "FUSHIME", ステータス: "キャンセル", 開始日: "bad", チェックアウト日: "2026-11-11", 価格: "0" },
    ]);
    expect(bookings).toHaveLength(2);
    expect(bookings[0]).toMatchObject({
      checkIn: "2026-11-03", checkOut: "2026-11-05", price: 120000, fee: 18600, adults: 4, children: 1,
      guestName: "山田 太郎", externalRef: "HM123", status: "confirmed", isBlock: false,
    });
    expect(bookings[0].notes).toContain("BBQ");
    expect(bookings[1].isBlock).toBe(true);
    expect(skipped).toEqual([{ row: 4, reason: "日付が読めません" }]);
  });

  it("errors clearly when a required column is missing", () => {
    expect(() => parseReport5Rows([{ プロパティ: "x" }])).toThrow(/ルーム/);
  });

  it("reads xlsx (sheet report5) and CP932 csv", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("report5");
    ws.addRow(["プロパティ", "ルーム", "ステータス", "開始日", "チェックアウト日", "価格", "手数料"]);
    ws.addRow(["arietta", "arietta", "確認済み", new Date(Date.UTC(2026, 10, 1)), "2026-11-03", 50000, 5000]);
    const buf = await wb.xlsx.writeBuffer();
    const x = await readReport5Xlsx(buf as ArrayBuffer);
    expect(x.bookings[0]).toMatchObject({ propertyName: "arietta", checkIn: "2026-11-01", price: 50000 });

    const csv = "プロパティ,ルーム,ステータス,開始日,チェックアウト日,価格\n備瀬のや,備瀬のや,確認済み,2026-11-01,2026-11-02,\"68,000\"\n";
    const utf8 = new TextEncoder().encode(csv);
    const c = readReport5Csv(utf8.buffer as ArrayBuffer);
    expect(c.bookings[0]).toMatchObject({ propertyName: "備瀬のや", price: 68000 });
  });
});

describe("metrics", () => {
  it("splits cross-month stays by night and computes occupancy/ADR/RevPAR", () => {
    const rooms = [room("A")];
    const bookings = [
      bk({ checkIn: "2026-10-31", checkOut: "2026-11-02", price: 20000 }), // 1 night in Oct, 1 in Nov
      bk({ checkIn: "2026-11-10", checkOut: "2026-11-13", price: 36000, channel: "Booking.com" }),
      bk({ checkIn: "2026-11-20", checkOut: "2026-11-21", price: 0, isBlock: true, channel: "tougou-b" }),
      bk({ checkIn: "2026-11-25", checkOut: "2026-11-26", status: "cancelled", price: 5000 }),
      bk({ checkIn: "2026-11-27", checkOut: "2026-11-28", status: "cancelled", price: 0 }),
    ];
    const m = computeMonth({ rooms, bookings }, "2026-11");
    expect(m.total.soldNights).toBe(4);
    expect(m.total.blockNights).toBe(1);
    expect(m.total.stayRevenue).toBe(10000 + 36000);
    expect(m.total.cancelRevenue).toBe(5000);
    expect(m.total.revenue).toBe(51000);
    expect(m.total.occupancy).toBeCloseTo(4 / 29);
    expect(m.total.adr).toBe(11500);
    expect(m.total.revpar).toBeCloseTo(46000 / 29);
    expect(m.channels.map((c) => c.channel)).toEqual(["Booking.com", "Airbnb"]);
  });

  it("only counts capacity from the room start date", () => {
    const m = computePeriod({ rooms: [room("A", { activeFrom: "2026-11-21" })], bookings: [] }, "2026-11-01", "2026-12-01");
    expect(m.total.availableNights).toBe(10);
  });

  it("drops report5 rows duplicated by Beds24", () => {
    const merged = mergeSources([
      bk({ source: "beds24", checkIn: "2026-11-01", checkOut: "2026-11-03" }),
      bk({ source: "report5", checkIn: "2026-11-01", checkOut: "2026-11-03" }),
      bk({ source: "report5", checkIn: "2025-11-01", checkOut: "2025-11-03" }),
    ]);
    expect(merged.map((b) => b.source)).toEqual(["beds24", "report5"]);
  });

  it("never exceeds 100% occupancy on demo data", () => {
    const ds = demoDataset("2026-12-21");
    for (const mo of ["2024-08", "2025-08", "2026-08", "2026-11"]) {
      const m = computeMonth(ds, mo);
      for (const r of m.rooms) expect(r.occupancy ?? 0).toBeLessThanOrEqual(1);
    }
    const nights = expandNights(mergeSources(ds.bookings));
    const keys = new Set(nights.map((n) => `${n.roomId}|${n.date}`));
    expect(keys.size).toBe(nights.length); // no double booking in demo data
  });
});

describe("pricing", () => {
  it("classifies nights before holidays as weekend and peak seasons as peak", () => {
    expect(nightType("2027-01-09")).toBe("weekend"); // Sat
    expect(nightType("2027-01-10")).toBe("weekend"); // Sun before 成人の日
    expect(nightType("2027-01-12")).toBe("weekday");
    expect(nightType("2027-01-01")).toBe("peak");
  });

  it("recommends higher prices for weekends, skips booked nights and respects min/max", () => {
    const rooms = [room("A", { activeFrom: "2024-01-01" })];
    const bookings: Booking[] = [];
    // History: weekday nights ¥20,000, Saturday nights ¥30,000 in Jan–Feb of past years
    for (let d = "2024-01-04"; d < "2026-12-01"; d = addDays(d, 1)) {
      const dow = new Date(d + "T00:00:00Z").getUTCDay();
      if (dow === 6) bookings.push(bk({ checkIn: d, checkOut: addDays(d, 1), price: 30000 }));
      else if (dow === 2) bookings.push(bk({ checkIn: d, checkOut: addDays(d, 1), price: 20000 }));
    }
    bookings.push(bk({ checkIn: "2027-01-20", checkOut: "2027-01-21", price: 25000 }));
    const cells = recommendPrices(
      { rooms, bookings, prices: [{ roomId: "A", date: "2027-01-23", price: 25000, available: true }] },
      { start: "2027-01-18", days: 7, today: "2026-12-21" },
    );
    const byDate = Object.fromEntries(cells.map((c) => [c.date, c]));
    expect(byDate["2027-01-20"].booked).toBe(true);
    expect(byDate["2027-01-20"].recommended).toBeNull();
    const sat = byDate["2027-01-23"].recommended!;
    const tue = byDate["2027-01-19"].recommended!;
    expect(sat).toBeGreaterThan(tue);
    expect(sat % 100).toBe(0);
    expect(byDate["2027-01-23"].change).toBeCloseTo(sat / 25000 - 1);
    expect(byDate["2027-01-23"].factors[0].label).toMatch(/基準価格/);

    const capped = recommendPrices(
      { rooms: [room("A", { activeFrom: "2024-01-01", maxPrice: 21000, minPrice: 15000 })], bookings, prices: [] },
      { start: "2027-01-23", days: 1, today: "2026-12-21" },
    );
    expect(capped[0].recommended).toBe(21000);
    expect(capped[0].note).toMatch(/上限/);
  });

  it("never moves more than ±15% from the current price in one review", () => {
    const rooms = [room("A", { activeFrom: "2024-01-01" })];
    const bookings: Booking[] = [];
    for (let d = "2024-01-02"; d < "2026-12-01"; d = addDays(d, 7)) bookings.push(bk({ checkIn: d, checkOut: addDays(d, 1), price: 20000 }));
    const cells = recommendPrices(
      { rooms, bookings, prices: [{ roomId: "A", date: "2027-01-19", price: 40000, available: true }] },
      { start: "2027-01-19", days: 1, today: "2026-12-21" },
    );
    expect(cells[0].recommended).toBe(34000);
    expect(cells[0].note).toMatch(/±15%/);
  });

  it("applies a pace factor when booking dates are known", () => {
    const rooms = [room("A", { activeFrom: "2024-01-01" })];
    const hist = [bk({ checkIn: "2025-11-10", checkOut: "2025-11-11", price: 20000, bookedAt: "2025-10-01" })];
    // This year: 5 of 7 nights already booked; last year at the same point: 0
    const now = [bk({ checkIn: "2027-01-11", checkOut: "2027-01-16", price: 100000, bookedAt: "2026-12-01" })];
    const ly = [bk({ checkIn: "2026-01-12", checkOut: "2026-01-13", price: 20000, bookedAt: "2026-01-05" })];
    const cells = recommendPrices({ rooms, bookings: [...hist, ...now, ...ly], prices: [] }, { start: "2027-01-11", days: 7, today: "2026-12-21" });
    const free = cells.find((c) => c.date === "2027-01-16")!;
    expect(free.factors.some((f) => f.label.startsWith("予約ペース") && f.value > 1)).toBe(true);
  });
});
