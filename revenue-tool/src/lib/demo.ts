// Deterministic sample data used when Supabase is not configured (デモモード).
import { addDays, dayOfWeek, diffDays } from "./dates";
import { nightType } from "./holidays";
import type { Booking, Dataset, Room, RoomPrice } from "./types";

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const ROOMS: [string, string, number, number][] = [
  // property, room, base ADR, base occupancy
  ["Villa Fukugi", "Villa Fukugi", 118000, 0.68],
  ["THE HILLTOP GARDEN VILLA Can", "Villa Garden", 105000, 0.64],
  ["Mon Refuge Prive", "Mon Refuge Prive", 90000, 0.62],
  ["備瀬のや", "備瀬のや", 64000, 0.72],
  ["arietta", "arietta", 50000, 0.6],
  ["FUSHIME", "FUSHIME", 37000, 0.76],
  ["オーシャンフロントYAMAKAWA", "4B", 24000, 0.8],
  ["オーシャンフロントYAMAKAWA", "2A", 22500, 0.55],
  ["Ryuz", "2LDK", 30000, 0.6],
  ["コテージTasuki", "コテージTasuki", 42000, 0.55],
];

const SEASON = [0.78, 0.74, 0.9, 0.95, 0.88, 0.84, 1.12, 1.3, 1.0, 0.9, 0.95, 0.85];
const CHANNELS: [string, number, number][] = [
  ["airbnb", 0.46, 0.155],
  ["Booking.com", 0.31, 0.12],
  ["tougou-b", 0.14, 0],
  ["Expedia", 0.09, 0.15],
];

export function demoDataset(today: string): Dataset {
  const rand = rng(42);
  const rooms: Room[] = ROOMS.map(([p, r], i) => ({
    id: `demo-${i}`,
    propertyName: p,
    roomName: r,
    label: p === r ? p : `${p} ${r}`,
    beds24RoomId: null,
    activeFrom: null,
    minPrice: null,
    maxPrice: null,
  }));
  const bookings: Booking[] = [];
  const prices: RoomPrice[] = [];
  const start = "2023-12-01";
  const horizon = addDays(today, 120);
  ROOMS.forEach(([, , adr, occ], ri) => {
    const room = rooms[ri];
    let d = start;
    let k = 0;
    while (d < horizon) {
      const m = Number(d.slice(5, 7)) - 1;
      const year = Number(d.slice(0, 4)) - 2024;
      const t = nightType(d);
      const typeBoost = t === "peak" ? 1.25 : t === "weekend" ? 1.2 : t === "friday" ? 1.05 : 0.9;
      const pOcc = Math.min(0.97, occ * SEASON[m] * typeBoost * (1 + 0.03 * year));
      // Future dates are partially booked: the further out, the fewer bookings so far.
      const lead = diffDays(today, d);
      const futureFill = lead > 0 ? Math.max(0.05, 1 - lead / 100) : 1;
      if (rand() < pOcc * futureFill) {
        const nights = 1 + Math.floor(rand() * (t === "weekend" ? 2 : 3));
        const price = Math.round(adr * SEASON[m] ** 0.8 * typeBoost * (1 + 0.06 * year) * (0.9 + rand() * 0.2) / 100) * 100 * nights;
        const r = rand();
        let acc = 0;
        let ch = CHANNELS[0];
        for (const c of CHANNELS) {
          acc += c[1];
          if (r < acc) { ch = c; break; }
        }
        const cancelled = rand() < 0.04;
        const leadDays = 10 + Math.floor(rand() * 80);
        bookings.push({
          id: `demo-b-${ri}-${k++}`,
          source: "beds24",
          externalRef: `D${ri}${k}`,
          roomId: room.id,
          status: cancelled ? "cancelled" : "confirmed",
          checkIn: d,
          checkOut: addDays(d, nights),
          adults: 2 + Math.floor(rand() * 3),
          children: Math.floor(rand() * 2),
          price: cancelled && rand() < 0.5 ? 0 : price,
          fee: Math.round(price * ch[2]),
          channel: ch[0],
          bookedAt: addDays(d, -leadDays),
          isBlock: false,
        });
        d = addDays(d, nights);
      } else {
        if (rand() < 0.01 && dayOfWeek(d) === 2) {
          bookings.push({
            id: `demo-b-${ri}-${k++}`, source: "beds24", externalRef: `M${ri}${k}`, roomId: room.id,
            status: "confirmed", checkIn: d, checkOut: addDays(d, 1), adults: 0, children: 0, price: 0,
            fee: 0, channel: "tougou-b", bookedAt: addDays(d, -20), isBlock: true,
          });
        }
        d = addDays(d, 1);
      }
    }
    for (let i = 0; i < 120; i++) {
      const date = addDays(today, i);
      const m = Number(date.slice(5, 7)) - 1;
      const t = nightType(date);
      const f = t === "peak" ? 1.2 : t === "weekend" ? 1.12 : t === "friday" ? 1.02 : 0.92;
      const noise = 0.9 + rand() * 0.2;
      prices.push({ roomId: room.id, date, price: Math.round((adr * 1.13 * SEASON[m] ** 0.8 * f * noise) / 1000) * 1000, available: null });
    }
  });
  return { rooms, bookings, prices, demo: true, lastSync: null };
}

/** Demo bank lines for about 10 years: the business grows from a few rooms to ~30. */
export function demoBank(today: string): import("./finance").BankRow[] {
  const rand = rng(7);
  const rows: import("./finance").BankRow[] = [];
  let balance = 1_000_000;
  const start = addDays(today, -365 * 10 - 180);
  // Size of the business relative to today (0.15 ten years ago → 1 now).
  const size = (date: string) => 0.15 + 0.85 * Math.min(1, Math.max(0, 1 - diffDays(date, today) / (365 * 10.5)));
  const push = (date: string, direction: "in" | "out", amount: number, category: string) => {
    amount = Math.round(amount * (category === "借入金返済" || category === "税理士費用" ? 1 : size(date)));
    balance += direction === "in" ? amount : -amount;
    rows.push({ date, time: "09:00", direction, amount, balance, category });
  };
  for (let d = start; d < today; d = addDays(d, 1)) {
    const m = Number(d.slice(5, 7)) - 1;
    const day = Number(d.slice(8, 10));
    const s = SEASON[m];
    if (dayOfWeek(d) % 6 !== 0) {
      push(d, "in", 420_000 * s * (0.6 + rand() * 0.8), "Airbnb（宿泊料金等）");
      if (rand() < 0.4) push(d, "in", 700_000 * s * (0.6 + rand() * 0.8), "booking.com宿泊費");
      push(d, "out", 45_000 * s * (0.6 + rand() * 0.8), "清掃費（外注）");
    }
    if (day === 10) for (let k = 0; k < 28; k++) push(d, "out", 230_000 * s * (0.5 + rand()), "オーナー支払い");
    if (day === 25) {
      push(d, "out", 1_650_000, "給与");
      push(d, "out", 260_000, "社会保険");
      push(d, "out", 180_000, "家賃（事務所）");
      push(d, "out", 120_000, "クレジットカード購入支払い");
      push(d, "out", 33_000, "税理士費用");
      push(d, "out", 150_000, "借入金返済");
      push(d, "out", 40_000 * s, "レンタルシーツ代");
    }
  }
  return rows;
}

/** Three made-up years of statements (not the real company's figures). */
export function demoStatements(): import("./statements").Statement[] {
  const year = (fy: number, sales: number, sgaRate: number, cash: number, loans: number, net: number, period: number) => {
    const sga = Math.round(sales * sgaRate);
    const op = sales - sga, ord = op + 120_000 - 150_000, tax = 70_000;
    const items = { 給料手当: 0.09, 外注費: 0.11, 支払手数料: 0.6, 賃借料: 0.04, 消耗品費: 0.04, 減価償却費: 0.004 };
    const sgaItems: Record<string, number> = Object.fromEntries(Object.entries(items).map(([k, r]) => [k, Math.round(sales * r)]));
    sgaItems["その他"] = sga - Object.values(sgaItems).reduce((a, v) => a + v, 0);
    const current = cash + 3_000_000, fixed = 700_000, total = current + fixed;
    return {
      fy, period, from: `${fy}-07-01`, to: `${fy + 1}-06-30`,
      pl: { sales, cogs: 0, grossProfit: sales, sga, operatingProfit: op, nonOpIncome: 120_000, nonOpExpense: 150_000, ordinaryProfit: ord, extraIncome: 0, extraLoss: 0, pretaxProfit: ord, incomeTax: tax, netProfit: ord - tax },
      bs: { currentAssets: current, cash, receivables: 2_500_000, fixedAssets: fixed, totalAssets: total, currentLiabilities: total - net - loans, shortTermLoans: 0, fixedLiabilities: loans, longTermLoans: loans, totalLiabilities: total - net, capital: 1_000_000, retainedEarnings: net - 1_000_000, netAssets: net },
      sga: sgaItems,
    };
  };
  return [
    year(2023, 80_000_000, 1.003, 12_000_000, 14_000_000, -7_000_000, 9),
    year(2024, 88_000_000, 0.996, 16_000_000, 13_000_000, -6_600_000, 10),
    year(2025, 108_000_000, 0.972, 24_000_000, 12_000_000, -3_600_000, 11),
  ];
}
