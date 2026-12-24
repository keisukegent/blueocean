import { describe, expect, it } from "vitest";
import { annualBookings, annualFinance } from "../annual";
import { fiscalYearOf, fiscalYearRange, shiftYears } from "../dates";
import { defaultGroup, monthlyFinance } from "../finance";
import { expandNights, mergeSources } from "../metrics";
import type { Booking, Room } from "../types";

describe("fiscal year", () => {
  it("starts in July", () => {
    expect(fiscalYearOf("2026-06-30")).toBe(2025);
    expect(fiscalYearOf("2026-07-01")).toBe(2026);
    expect(fiscalYearRange(2026)).toEqual({ from: "2026-07-01", to: "2027-07-01" });
    expect(shiftYears("2028-02-29", -1)).toBe("2027-02-28");
  });
});

const room: Room = { id: "r1", propertyName: "A", roomName: "A", label: "A", beds24RoomId: null, activeFrom: null, minPrice: null, maxPrice: null } as Room;
const bk = (id: string, checkIn: string, checkOut: string, price: number): Booking => ({
  id, source: "beds24", externalRef: id, roomId: "r1", status: "confirmed", checkIn, checkOut,
  adults: 2, children: 0, price, fee: 0, channel: "Airbnb", bookedAt: null, isBlock: false,
});

describe("annual bookings", () => {
  const bookings = [
    bk("a", "2024-08-01", "2024-08-03", 20000), // FY2024
    bk("b", "2025-06-30", "2025-07-02", 20000), // splits across FY2024 / FY2025
    bk("c", "2025-08-01", "2025-08-02", 30000), // FY2025, before "today" a year later
    bk("d", "2026-08-01", "2026-08-03", 40000), // FY2026 (current)
    bk("e", "2026-12-30", "2026-12-31", 99999), // after today: not counted yet
  ];
  const ds = { rooms: [room], bookings };
  const years = annualBookings(ds, expandNights(mergeSources(bookings)), "2026-12-24");

  it("splits nights by fiscal year and compares the current year with the same span", () => {
    expect(years.map((y) => [y.fy, y.metrics.total.revenue, y.inProgress, y.partial])).toEqual([
      [2024, 30000, false, true],
      [2025, 40000, false, false],
      [2026, 40000, true, false],
    ]);
    // Same span last year: 2025-07-01 .. 2025-12-24 → booking b's second night + c.
    expect(years[2].prev?.total.revenue).toBe(40000);
    expect(years[1].prev).toBeNull(); // the first year is partial
  });
});

describe("annual finance", () => {
  it("adds months into fiscal years and keeps the last balance", () => {
    const rows = [
      { date: "2026-06-10", time: null, direction: "in" as const, amount: 100, balance: 1100, category: "Airbnb" },
      { date: "2026-07-10", time: null, direction: "in" as const, amount: 200, balance: 1300, category: "Airbnb" },
      { date: "2026-08-10", time: null, direction: "out" as const, amount: 50, balance: 1250, category: "給与" },
    ];
    const y = annualFinance(monthlyFinance(rows, defaultGroup));
    expect(y.map((x) => [x.fy, x.months, x.operating, x.endBalance])).toEqual([[2025, 1, 100, 1100], [2026, 2, 150, 1250]]);
  });
});
