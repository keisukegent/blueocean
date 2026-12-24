import { describe, expect, it } from "vitest";
import { readBs, readPl, readSga, segments, type TextItem } from "../import/statement-pdf";
import { checks, eraDate, normLabel, parseAmount, ratios, statementsFromCsv, statementsToCsv, type Statement } from "../statements";

// Made-up figures only.
const item = (s: string, x: number, y: number, w = 40): TextItem => ({ s, x, right: x + w, y });
const num = (s: string, right: number, y: number): TextItem => ({ s, x: right - 40, right, y });

describe("statement parsing helpers", () => {
  it("normalises labels and amounts", () => {
    expect(normLabel("【流 動 資 産】")).toBe("流動資産");
    expect(normLabel("資産の部合計")).toBe("資産合計");
    expect(normLabel("営 業 損 失 金 額")).toBe("営業損失");
    expect(parseAmount("1,234,567")).toBe(1234567);
    expect(parseAmount("△ 3,957")).toBe(-3957);
    expect(parseAmount("-8, 347, 904")).toBe(-8347904);
    expect(parseAmount("(1,000)")).toBe(-1000);
    expect(parseAmount("現金")).toBeNull();
    expect(eraDate("自 令和07年07月01日")).toBe("2025-07-01");
    expect(eraDate("至 令和 8年 6月30日")).toBe("2026-06-30");
    expect(eraDate("平成30年6月30日")).toBe("2018-06-30");
  });

  it("reads a P&L page with section totals in the right column and loss lines", () => {
    const y = (i: number) => 700 - i * 16;
    const rows = segments([
      item("自 令和05年07月01日", 250, 780, 120), item("至 令和06年06月30日", 250, 765, 120),
      item("【売上高】", 60, y(0)),
      item("宿泊売上", 80, y(1)), num("1,000,000", 430, y(1)),
      item("その他売上", 80, y(2)), num("50,000", 430, y(2)), num("1,050,000", 520, y(2)),
      item("【売上原価】", 60, y(3)), item("合計", 70, y(4)), num("0", 430, y(4)),
      item("売上総利益", 90, y(5)), num("1,050,000", 520, y(5)),
      item("【販売費及び一般管理費】", 60, y(6), 120), num("1,100,000", 520, y(6)),
      item("営業損失金額", 90, y(7)), num("50,000", 520, y(7)),
      item("【営業外収益】", 60, y(8)), item("雑収入", 80, y(9)), num("10,000", 430, y(9)), num("10,000", 520, y(9)),
      item("【営業外費用】", 60, y(10)), item("支払利息", 80, y(11)), num("5,000", 430, y(11)), num("5,000", 520, y(11)),
      item("経常損失金額", 90, y(12)), num("45,000", 520, y(12)),
      item("税引前当期純損失金額", 90, y(13), 100), num("45,000", 520, y(13)),
      item("法人税、住民税及び事業税", 90, y(14), 120), num("70,000", 520, y(14)),
      item("当期純損失金額", 90, y(15)), num("115,000", 520, y(15)),
    ]);
    const { pl, from, to } = readPl(rows);
    expect([from, to]).toEqual(["2023-07-01", "2024-06-30"]);
    expect(pl).toMatchObject({
      sales: 1050000, cogs: 0, grossProfit: 1050000, sga: 1100000, operatingProfit: -50000,
      nonOpIncome: 10000, nonOpExpense: 5000, ordinaryProfit: -45000, pretaxProfit: -45000, incomeTax: 70000, netProfit: -115000,
    });
  });

  it("reads both sides of a balance sheet and sums loans by section", () => {
    const L = 40, R = 320, y = (i: number) => 700 - i * 15;
    const rows = segments([
      item("【流動資産】", L, y(0)), num("900", 290, y(0)), item("【流動負債】", R, y(0)), num("500", 560, y(0)),
      item("現金及び預金", L + 30, y(1)), num("800", 290, y(1)), item("短期借入金", R + 30, y(1)), num("100", 560, y(1)),
      item("【固定資産】", L, y(2)), num("100", 290, y(2)), item("1年内返済予定長期借入金", R + 30, y(2), 120), num("50", 560, y(2)),
      item("【固定負債】", R, y(3)), num("700", 560, y(3)),
      item("長期借入金", R + 30, y(4)), num("600", 560, y(4)), item("役員借入金", R + 30, y(5)), num("100", 560, y(5)),
      item("負債の部合計", R, y(6)), num("1,200", 560, y(6)),
      item("純資産の部合計", R, y(7)), num("△ 200", 560, y(7)),
      item("資産の部合計", L, y(8)), num("1,000", 290, y(8)), item("負債・純資産の部合計", R, y(8), 120), num("1,000", 560, y(8)),
    ]);
    expect(readBs(rows)).toMatchObject({
      currentAssets: 900, cash: 800, fixedAssets: 100, totalAssets: 1000, currentLiabilities: 500,
      shortTermLoans: 150, fixedLiabilities: 700, longTermLoans: 700, totalLiabilities: 1200, netAssets: -200,
    });
  });

  it("reads SG&A lines but not the total", () => {
    const rows = segments([item("【販売費及び一般管理費】", 60, 700, 120), item("給料手当", 80, 684), num("300", 430, 684),
      item("減価償却費", 80, 668), num("20", 430, 668), item("販売費及び一般管理費合計", 80, 652, 140), num("320", 520, 652)]);
    expect(readSga(rows)).toEqual({ 給料手当: 300, 減価償却費: 20 });
  });
});

const sample = (fy: number, sales: number, op: number, net: number, netAssets: number, period: number): Statement => ({
  fy, period, from: `${fy}-07-01`, to: `${fy + 1}-06-30`,
  pl: { sales, cogs: 0, grossProfit: sales, sga: sales - op, operatingProfit: op, nonOpIncome: 0, nonOpExpense: 0, ordinaryProfit: op, pretaxProfit: op, incomeTax: op - net, netProfit: net },
  bs: { currentAssets: 900, cash: 800, fixedAssets: 100, totalAssets: 1000, currentLiabilities: 600, shortTermLoans: 0, fixedLiabilities: 600 - netAssets - 200, longTermLoans: 400, totalLiabilities: 1000 - netAssets, netAssets },
  sga: { 給料手当: sales - op - 10, 減価償却費: 10 },
});

describe("statements", () => {
  it("checks totals and reports mismatches", () => {
    const s = sample(2024, 1200, 100, 70, -100, 10);
    expect(checks(s).every((c) => c.ok)).toBe(true);
    const bad = { ...s, pl: { ...s.pl, operatingProfit: 99 } };
    expect(checks(bad).filter((c) => !c.ok).map((c) => c.label)[0]).toContain("営業利益");
  });

  it("computes ratios", () => {
    const [a, b] = ratios([sample(2024, 1200, 100, 70, -100, 10), sample(2023, 1000, 50, 30, -170, 9)].reverse());
    expect(a.fy).toBe(2023);
    expect(b.salesGrowth).toBeCloseTo(0.2);
    expect(b.operatingMargin).toBeCloseTo(100 / 1200);
    expect(b.equityRatio).toBeCloseTo(-0.1);
    expect(b.currentRatio).toBeCloseTo(1.5);
    expect(b.loans).toBe(400);
    expect(b.loanToMonthlySales).toBeCloseTo(4);
    expect(b.netDebt).toBe(-400);
    // cash flow = 100 × 0.7 + 10 (depreciation) = 80 → 400 / 80 = 5 years
    expect(b.debtYears).toBeCloseTo(5);
  });

  it("round-trips through CSV, including era dates and △ amounts typed by hand", () => {
    const list = [sample(2023, 1000, 50, 30, -170, 9), sample(2024, 1200, 100, 70, -100, 10)];
    expect(statementsFromCsv(statementsToCsv(list))).toEqual(list.map((s) => ({ ...s, source: undefined })));
    const hand = "項目,第9期\n開始日,令和5年7月1日\n終了日,令和6年6月30日\n売上高,\"1000\"\n営業利益,△50\n";
    const [s] = statementsFromCsv(hand.replace(/"/g, ""));
    expect(s).toMatchObject({ fy: 2023, from: "2023-07-01", to: "2024-06-30", pl: { sales: 1000, operatingProfit: -50 } });
  });
});
