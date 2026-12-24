import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { readBankXlsx, parseBankRows } from "../import/bank";
import { annuityPayment, baseFrom, defaultGroup, monthlyFinance, simulate, type FinanceBase, type SimInputs } from "../finance";

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const t = (h: number, m: number) => new Date(Date.UTC(1899, 11, 30, h, m));

describe("bank workbook", () => {
  async function load(build: (wb: ExcelJS.Workbook) => void) {
    const wb = new ExcelJS.Workbook();
    build(wb);
    return readBankXlsx((await wb.xlsx.writeBuffer()) as ArrayBuffer);
  }

  it("reads the 2026年度 layout (出金 before 入金), never returns 摘要", async () => {
    const r = await load((wb) => {
      const ws = wb.addWorksheet("2026年度");
      ws.addRow([null, null, null, null, null, null, null, null, "検算"]);
      ws.addRow([null, d("2026-07-02"), t(8, 33), "入金", "ﾍﾟｲｵﾆｱ", null, 37383, 25336006, null, "Airbnb（宿泊料金等）"]);
      ws.addRow([null, d("2026-07-03"), t(9, 0), "入金", "ﾍﾟｲｵﾆｱ", null, 1000, 25337006, null, "Airbnb（宿泊料金等）"]);
      ws.addRow([null, d("2026-07-06"), t(10, 49), "出金", "ｿｳｷﾝ ﾃｽﾄ", 18048, null, 25318958, null, "清掃費（外注）"]);
      ws.addRow([null, d("2026-07-07"), t(9, 0), "出金", "ｿｳｷﾝ", 5000, null, 25313958, null, "清掃費（外注）"]);
    });
    expect(r.sheets[0]).toMatchObject({ sheet: "2026年度", rows: 4, uncategorized: 0, mismatched: 0, from: "2026-07-02", to: "2026-07-07" });
    expect(r.transactions[0]).toMatchObject({ date: "2026-07-02", time: "08:33", direction: "in", amount: 37383, balance: 25336006, category: "Airbnb（宿泊料金等）" });
    expect(r.transactions[2]).toMatchObject({ direction: "out", amount: 18048, category: "清掃費（外注）" });
    expect(JSON.stringify(r.transactions)).not.toContain("ﾃｽﾄ");
  });

  it("reads older layouts: 振入/振出 with 入金 first, and sheets with no direction or time column", async () => {
    const r = await load((wb) => {
      const a = wb.addWorksheet("2016年度");
      a.addRow([d("2016-11-01"), t(9, 27), "振入", "x", 82427, null, 2585200, null]);
      a.addRow([d("2016-11-01"), t(12, 52), "振入", "x", 36466, null, 2621666, null]);
      a.addRow([d("2016-11-02"), t(20, 56), "振出", "x", null, 464664, 2157002, "7-8月の立替の精算"]);
      const b = wb.addWorksheet("2024年度");
      b.addRow([null, d("2024-07-01"), null, null, "x", "              ", 52402, 13448474, "携帯電話料金"]);
      b.addRow([null, d("2024-07-01"), null, null, "x", 194350, "              ", 13642824, "Airbnb（宿泊料金等）"]);
      b.addRow([null, d("2024-07-02"), null, null, "x", 50722, "              ", 13693546, "Airbnb（宿泊料金等）"]);
      b.addRow([null, d("2024-07-03"), null, null, "x", "              ", 8800, 13684746, "携帯電話料金"]);
    });
    expect(r.sheets.map((s) => [s.sheet, s.rows, s.mismatched])).toEqual([["2016年度", 3, 0], ["2024年度", 4, 0]]);
    const old = r.transactions.filter((x) => x.date < "2017-01-01");
    expect(old.map((x) => [x.direction, x.amount])).toEqual([["in", 82427], ["in", 36466], ["out", 464664]]);
    // A note used only once is free text, not a category.
    expect(old[2].category).toBe("");
    const y24 = r.transactions.filter((x) => x.date >= "2024-01-01");
    expect(y24.map((x) => [x.direction, x.amount, x.time, x.category])).toEqual([
      ["out", 52402, null, "携帯電話料金"],
      ["in", 194350, null, "Airbnb（宿泊料金等）"],
      ["in", 50722, null, "Airbnb（宿泊料金等）"],
      ["out", 8800, null, "携帯電話料金"],
    ]);
  });

  it("skips sheets that are not year sheets and copes with sheets that claim a million rows", async () => {
    const r = await load((wb) => {
      const ws = wb.addWorksheet("2021年度");
      ws.addRow([null, d("2021-07-01"), t(9, 0), "振入", "x", 1000, null, 11000, "宿泊費"]);
      ws.addRow([null, d("2021-07-02"), t(9, 0), "振入", "x", 2000, null, 13000, "宿泊費"]);
      ws.getCell("A1048000").value = "";
      wb.addWorksheet("Sheet1").addRow([d("2021-07-01"), 1, 2, 3]);
      wb.addWorksheet("山田さん計算").addRow([d("2021-07-01"), 1, 2, 3]);
    });
    expect(r.sheets.map((s) => [s.sheet, s.rows, s.skipped])).toEqual([["2021年度", 2, false], ["Sheet1", 0, true], ["山田さん計算", 0, true]]);
  }, 10_000);

  it("gives the same key to the same line, even when rows are added above", () => {
    const line = [null, d("2026-07-02"), t(8, 33), "入金", "x", null, 1100, 25337106, null, "Airbnb"];
    const next = [null, d("2026-07-02"), t(8, 34), "入金", "x", null, 1100, 25338206, null, "Airbnb"];
    const a = parseBankRows([line, next]).transactions;
    const b = parseBankRows([[null, d("2026-07-01"), t(9, 0), "出金", "y", 500, null, 25336006, null, "家賃"], line, next]).transactions;
    expect(a[0].key).toBe(b[1].key);
    expect(a[0].key).not.toBe(a[1].key);
  });
});

describe("finance", () => {
  it("assigns default groups from category names", () => {
    expect(defaultGroup("Airbnb（宿泊料金等）")).toBe("revenue");
    expect(defaultGroup("booking.com送客手数料")).toBe("variable");
    expect(defaultGroup("オーナー支払い")).toBe("owner");
    expect(defaultGroup("社会保険")).toBe("payroll");
    expect(defaultGroup("保険料")).toBe("fixed");
    expect(defaultGroup("借入金返済")).toBe("loan");
    expect(defaultGroup("振り込み間違い")).toBe("excluded");
    expect(defaultGroup("")).toBe("other");
  });

  it("totals months and the company share", () => {
    const rows = [
      { date: "2026-07-02", time: null, direction: "in" as const, amount: 1000, balance: 11000, category: "Airbnb" },
      { date: "2026-07-10", time: null, direction: "out" as const, amount: 600, balance: 10400, category: "オーナー支払い" },
      { date: "2026-07-25", time: null, direction: "out" as const, amount: 100, balance: 10300, category: "給与" },
      { date: "2026-07-26", time: null, direction: "out" as const, amount: 50, balance: 10250, category: "借入金返済" },
      { date: "2026-07-27", time: null, direction: "in" as const, amount: 999, balance: 11249, category: "振り込み間違い" },
      { date: "2026-08-01", time: null, direction: "in" as const, amount: 500, balance: 11749, category: "Airbnb" },
    ];
    const m = monthlyFinance(rows, defaultGroup);
    expect(m.map((x) => [x.month, x.operating, x.endBalance])).toEqual([["2026-07", 300, 11249], ["2026-08", 500, 11749]]);
    expect(m[0].net.loan).toBe(-50);
    // August only has data on the 1st, so it is not a complete month and stays out of the base.
    expect(m.map((x) => x.complete)).toEqual([true, false]);
    expect(baseFrom(m, 2)).toMatchObject({ months: ["2026-07"], revenue: 1000, owner: 600, payroll: 100, loan: 50, balance: 11749 });
  });

  it("counts a month as complete when the data reaches its last days", () => {
    const row = (date: string) => ({ date, time: null, direction: "in" as const, amount: 100, balance: null, category: "Airbnb" });
    expect(monthlyFinance([row("2026-11-13")], defaultGroup)[0].complete).toBe(false);
    expect(monthlyFinance([row("2026-11-27")], defaultGroup)[0].complete).toBe(true);
    const six = monthlyFinance(["01", "02", "03", "04", "05", "06", "07", "08"].map((mm) => row(`2026-${mm}-28`)), defaultGroup);
    expect(baseFrom(six)?.months).toEqual(["2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08"]);
  });

  it("computes a level loan payment", () => {
    expect(annuityPayment(1_200_000, 0, 1)).toBe(100_000);
    expect(Math.round(annuityPayment(10_000_000, 2, 10))).toBe(92_013);
  });

  const base: FinanceBase = { months: [], revenue: 10_000_000, owner: 6_000_000, variable: 1_000_000, payroll: 1_500_000, fixed: 500_000, other: 0, loan: 0, balance: 5_000_000 };
  const none: SimInputs = {
    start: "2027-01", months: 12, hires: [], socialRate: 0.15,
    newRooms: { count: 0, monthlyRevenue: 0, startOffset: 0 },
    investment: { initial: 0, loan: 0, ratePct: 0, years: 1, startOffset: 0 },
    pricePct: 0, occupancyPt: 0, baseOccupancy: 0.6,
  };

  it("matches doing nothing when nothing changes", () => {
    const r = simulate(base, none);
    expect(r.rows[0].profit).toBe(1_000_000);
    expect(r.totalProfit).toBe(r.totalBaseProfit);
    expect(r.rows.at(-1)!.balance).toBe(17_000_000);
  });

  it("adds hiring cost with social insurance from the start month", () => {
    const r = simulate(base, { ...none, hires: [{ count: 2, monthlySalary: 300_000, startOffset: 3 }] });
    expect(r.rows[2].profit).toBe(1_000_000);
    expect(r.rows[3].profit).toBe(1_000_000 - 690_000);
  });

  it("adds new rooms at the current owner and cleaning rates, and finds the payback month", () => {
    const r = simulate(base, {
      ...none,
      newRooms: { count: 1, monthlyRevenue: 1_000_000, startOffset: 0 },
      investment: { initial: 500_000, loan: 0, ratePct: 0, years: 1, startOffset: 0 },
    });
    expect(r.rows[0].profit - r.rows[0].baseProfit).toBeCloseTo(300_000);
    expect(r.payback).toBe("2027-02");
  });

  it("raises revenue with price but cleaning only with occupancy", () => {
    const price = simulate(base, { ...none, pricePct: 10 });
    expect(price.rows[0].profit).toBeCloseTo(1_000_000 + 1_000_000 * 0.4);
    const occ = simulate(base, { ...none, occupancyPt: 6 });
    expect(occ.rows[0].profit).toBeCloseTo(1_000_000 + 1_000_000 * (0.4 - 0.1));
  });
});
