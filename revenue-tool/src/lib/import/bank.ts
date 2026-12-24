// Parser for the bank account workbook (e.g. 銀行.xlsx, one sheet per fiscal year).
// Layout seen in 2026年度: B 日付, C 時刻, D 入金/出金, E 摘要, F 出金額, G 入金額, H 残高, I 検算, J 分類.
// Older sheets may differ, so columns are found by header names when there is a header row,
// and otherwise by what the cells contain. The description (摘要) is never returned.
import ExcelJS from "exceljs";
import { normalizeDate } from "../dates";
import { cellValue, simpleHash, toNumber } from "./report5";

export interface BankTx {
  date: string;
  time: string | null;
  direction: "in" | "out";
  amount: number;
  balance: number | null;
  category: string;
  key: string;
}

export interface BankSheetResult {
  sheet: string;
  rows: number;
  uncategorized: number;
  skipped: boolean;
  reason?: string;
}

export interface BankParseResult {
  transactions: BankTx[];
  sheets: BankSheetResult[];
}

interface Layout {
  date: number;
  time: number | null;
  direction: number | null;
  out: number;
  in: number;
  balance: number | null;
  category: number | null;
  firstRow: number;
}

const isDirection = (v: unknown) => v === "入金" || v === "出金";
const isNumberish = (v: unknown) => typeof v === "number" || (typeof v === "string" && /^[\d,，]+$/.test(v.trim()) && v.trim() !== "");
const isText = (v: unknown) => typeof v === "string" && v.trim() !== "" && !isNumberish(v);

function timeOf(v: unknown): string | null {
  if (v instanceof Date) return v.toISOString().slice(11, 16);
  if (typeof v === "number" && v < 1) {
    const m = Math.round(v * 24 * 60);
    return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  }
  if (typeof v === "string" && /^\d{1,2}:\d{2}/.test(v.trim())) return v.trim().slice(0, 5).padStart(5, "0");
  return null;
}

const isDateCell = (v: unknown) =>
  (v instanceof Date && v.getUTCFullYear() > 1990) || (typeof v === "string" && /^\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}/.test(v.trim()));

/** Find columns from a header row such as 日付 / 入出金 / 出金 / 入金 / 残高 / 分類. */
function layoutFromHeader(rows: unknown[][]): Layout | null {
  for (let r = 0; r < Math.min(rows.length, 6); r++) {
    const cells = rows[r].map((v) => (typeof v === "string" ? v.replace(/\s/g, "") : ""));
    const find = (re: RegExp) => cells.findIndex((c) => re.test(c));
    const date = find(/^(日付|年月日|取引日)/);
    const out = find(/^(出金|お支払|支払金額|出金額)/);
    const inn = find(/^(入金|お預り|預入金額|入金額)$/);
    if (date < 0 || out < 0 || inn < 0) continue;
    const opt = (re: RegExp) => { const i = find(re); return i < 0 ? null : i; };
    return {
      date, out, in: inn,
      time: opt(/^(時刻|時間)/),
      direction: opt(/^(入出金|区分|入払)/),
      balance: opt(/^(残高|差引残高)/),
      category: opt(/(分類|科目|摘要分類)/),
      firstRow: r + 1,
    };
  }
  return null;
}

/** Find columns from the contents (sheets without a header row). */
function layoutFromContent(rows: unknown[][]): Layout | null {
  const sample = rows.slice(0, 200);
  const width = Math.max(0, ...sample.map((r) => r.length));
  const score = (col: number, test: (v: unknown) => boolean) => sample.filter((r) => test(r[col])).length;
  const best = (cols: number[], test: (v: unknown) => boolean) => {
    let pick = -1, top = 0;
    for (const c of cols) { const s = score(c, test); if (s > top) { top = s; pick = c; } }
    return { col: pick, count: top };
  };
  const all = Array.from({ length: width }, (_, i) => i);
  const dir = best(all, isDirection);
  const date = best(all, isDateCell);
  if (date.count < 1) return null;
  const firstRow = sample.findIndex((r) => isDateCell(r[date.col]));

  if (dir.count >= 1) {
    // Amount columns: the column that has numbers on 出金 rows, and the one on 入金 rows.
    const after = all.filter((c) => c > dir.col);
    const outRows = sample.filter((r) => r[dir.col] === "出金");
    const inRows = sample.filter((r) => r[dir.col] === "入金");
    const pickNum = (rs: unknown[][], cols: number[]) => {
      let pick = -1, top = 0;
      for (const c of cols) { const s = rs.filter((r) => isNumberish(r[c]) && toNumber(r[c]) > 0).length; if (s > top) { top = s; pick = c; } }
      return pick;
    };
    const outCol = pickNum(outRows, after);
    const inCol = pickNum(inRows, after.filter((c) => c !== outCol));
    if (outCol < 0 && inCol < 0) return null;
    const balanceCol = best(all.filter((c) => c > Math.max(outCol, inCol)), isNumberish).col;
    const category = best(all.filter((c) => c > Math.max(outCol, inCol, balanceCol)), isText).col;
    const timeCol = all.find((c) => c > date.col && c < dir.col && score(c, (v) => timeOf(v) != null) >= Math.min(3, date.count));
    return {
      date: date.col, time: timeCol ?? null, direction: dir.col,
      out: outCol, in: inCol, balance: balanceCol < 0 ? null : balanceCol,
      category: category < 0 ? null : category, firstRow: Math.max(0, firstRow),
    };
  }
  return null;
}

export function parseBankRows(rows: unknown[][], sheet = ""): { transactions: BankTx[]; result: BankSheetResult } {
  const layout = layoutFromHeader(rows) ?? layoutFromContent(rows);
  if (!layout) return { transactions: [], result: { sheet, rows: 0, uncategorized: 0, skipped: true, reason: "日付と入出金の列が見つかりません" } };
  const txs: BankTx[] = [];
  for (let i = layout.firstRow; i < rows.length; i++) {
    const r = rows[i];
    const date = normalizeDate(r[layout.date]);
    if (!date || !isDateCell(r[layout.date]) && !(r[layout.date] instanceof Date)) continue;
    const outAmt = layout.out >= 0 ? toNumber(r[layout.out]) : 0;
    const inAmt = layout.in >= 0 ? toNumber(r[layout.in]) : 0;
    let direction: "in" | "out" | null =
      layout.direction != null && isDirection(r[layout.direction]) ? (r[layout.direction] === "入金" ? "in" : "out") : null;
    if (!direction) direction = inAmt > 0 ? "in" : outAmt > 0 ? "out" : null;
    const amount = direction === "in" ? inAmt : outAmt;
    if (!direction || !(amount > 0)) continue;
    const time = layout.time != null ? timeOf(r[layout.time]) : null;
    const balance = layout.balance != null && isNumberish(r[layout.balance]) ? toNumber(r[layout.balance]) : null;
    const category = layout.category != null && typeof r[layout.category] === "string" ? String(r[layout.category]).trim() : "";
    txs.push({
      date, time, direction, amount, balance, category,
      key: "b-" + simpleHash([date, time ?? "", direction, amount, balance ?? "", i].join("|")),
    });
  }
  // The row index makes keys unique within a sheet even for identical lines; drop it again when
  // the balance is known (balance + amount + time already identifies a line), so re-exported
  // files with extra rows above still match.
  for (const t of txs) {
    if (t.balance != null) t.key = "b-" + simpleHash([t.date, t.time ?? "", t.direction, t.amount, t.balance].join("|"));
  }
  return {
    transactions: txs,
    result: { sheet, rows: txs.length, uncategorized: txs.filter((t) => !t.category).length, skipped: false },
  };
}

export async function readBankXlsx(data: ArrayBuffer): Promise<BankParseResult> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(data);
  const transactions: BankTx[] = [];
  const sheets: BankSheetResult[] = [];
  for (const ws of wb.worksheets) {
    const rows: unknown[][] = [];
    for (let r = 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const vals: unknown[] = [];
      for (let c = 1; c <= Math.max(ws.columnCount, 12); c++) vals.push(cellValue(row.getCell(c).value));
      rows.push(vals);
    }
    const { transactions: t, result } = parseBankRows(rows, ws.name);
    transactions.push(...t);
    sheets.push(result);
  }
  // Same line in two sheets (e.g. a year copied forward): keep one.
  const unique = [...new Map(transactions.map((t) => [t.key, t])).values()];
  return { transactions: unique, sheets };
}
