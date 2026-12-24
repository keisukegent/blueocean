// Parser for the bank account workbook (e.g. 銀行.xlsx, one sheet per fiscal year).
// The layout differs between years: 2026年度 has B 日付, C 時刻, D 入金/出金, E 摘要, F 出金, G 入金,
// H 残高, J 分類, while older sheets put 入金 before 出金, write 振入/振出, or have no direction or
// time column at all. Columns are therefore found from the running balance
// (previous balance + in − out = balance), with header names and cell contents as fallbacks.
// The description (摘要) is never returned, and one-off free-text notes are not kept as categories.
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
  from?: string;
  to?: string;
  /** Rows whose balance does not follow from the previous row. */
  mismatched?: number;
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

const IN_WORDS = new Set(["入金", "振入"]);
const OUT_WORDS = new Set(["出金", "振出"]);
const isDirection = (v: unknown) => typeof v === "string" && (IN_WORDS.has(v.trim()) || OUT_WORDS.has(v.trim()));
const isNumberish = (v: unknown) => typeof v === "number" || (typeof v === "string" && /^-?[\d,，]+$/.test(v.trim()));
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
    const outRows = sample.filter((r) => typeof r[dir.col] === "string" && OUT_WORDS.has(String(r[dir.col]).trim()));
    const inRows = sample.filter((r) => typeof r[dir.col] === "string" && IN_WORDS.has(String(r[dir.col]).trim()));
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

const MAX_COLS = 30;

/** Find in / out / balance columns from the running balance; null when no combination fits. */
function layoutFromBalance(rows: unknown[][]): Layout | null {
  const width = Math.min(MAX_COLS, Math.max(0, ...rows.slice(0, 500).map((r) => r.length)));
  const cols = Array.from({ length: width }, (_, i) => i);
  const dateScore = cols.map((c) => rows.filter((r) => isDateCell(r[c])).length);
  const date = dateScore.indexOf(Math.max(0, ...dateScore));
  if (date < 0 || dateScore[date] < 1) return null;
  const dated = rows.filter((r) => isDateCell(r[date]));
  const numCount = cols.map((c) => dated.filter((r) => isNumberish(r[c])).length);
  const cand = cols.filter((c) => c > date && numCount[c] > 0 && numCount[c] >= dated.length * 0.03);
  let best = { score: 0, in: -1, out: -1, balance: -1 };
  for (const bal of cand) {
    if (numCount[bal] < dated.length * 0.5) continue;
    // -1 = no such column (a sheet with only deposits or only payments).
    const amountCols = [...cand, -1];
    for (const a of amountCols) for (const b of amountCols) {
      if (a === b || a === bal || b === bal) continue;
      const num = (r: unknown[], c: number) => (c < 0 ? 0 : toNumber(r[c]));
      let score = 0;
      for (let i = 1; i < dated.length; i++) {
        const p = dated[i - 1][bal], q = dated[i][bal];
        if (!isNumberish(p) || !isNumberish(q)) continue;
        if (Math.abs(toNumber(q) - toNumber(p) - (num(dated[i], a) - num(dated[i], b))) < 1) score++;
      }
      if (score > best.score) best = { score, in: a, out: b, balance: bal };
    }
  }
  // Need the balance to chain on at least half of the rows (or on the only pair there is).
  if (best.balance < 0 || best.score < Math.max(1, (dated.length - 1) * 0.5)) return null;
  const firstAmount = Math.min(...[best.in, best.out].filter((c) => c >= 0));
  const timeCol = cols.find((c) => c > date && c < firstAmount && dated.filter((r) => timeOf(r[c]) != null).length >= Math.min(3, dated.length));
  // Category: the most filled text column right of the balance.
  const textCount = cols.map((c) => (c > best.balance ? dated.filter((r) => isText(r[c])).length : 0));
  const cat = textCount.indexOf(Math.max(0, ...textCount));
  return {
    date, time: timeCol ?? null, direction: null, in: best.in, out: best.out, balance: best.balance,
    category: cat > best.balance && textCount[cat] > 0 ? cat : null,
    firstRow: rows.findIndex((r) => isDateCell(r[date])),
  };
}

export function parseBankRows(rows: unknown[][], sheet = ""): { transactions: BankTx[]; result: BankSheetResult } {
  const layout = layoutFromBalance(rows) ?? layoutFromHeader(rows) ?? layoutFromContent(rows);
  if (!layout) return { transactions: [], result: { sheet, rows: 0, uncategorized: 0, skipped: true, reason: "日付と入出金の列が見つかりません" } };
  const txs: BankTx[] = [];
  for (let i = layout.firstRow; i < rows.length; i++) {
    const r = rows[i];
    const date = normalizeDate(r[layout.date]);
    if (!date || !isDateCell(r[layout.date]) && !(r[layout.date] instanceof Date)) continue;
    const outAmt = layout.out >= 0 ? toNumber(r[layout.out]) : 0;
    const inAmt = layout.in >= 0 ? toNumber(r[layout.in]) : 0;
    let direction: "in" | "out" | null =
      layout.direction != null && isDirection(r[layout.direction]) ? (IN_WORDS.has(String(r[layout.direction]).trim()) ? "in" : "out") : null;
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
  // Keep only labels used at least twice in the sheet: one-off notes are free text and may hold names.
  const uses = new Map<string, number>();
  for (const t of txs) if (t.category) uses.set(t.category, (uses.get(t.category) ?? 0) + 1);
  for (const t of txs) if (t.category && uses.get(t.category)! < 2) t.category = "";
  // Rows whose balance does not follow from the previous one (adjustments, typos in the sheet).
  let mismatched = 0;
  for (let i = 1; i < txs.length; i++) {
    const p = txs[i - 1].balance, q = txs[i].balance;
    if (p != null && q != null && Math.abs(p + (txs[i].direction === "in" ? txs[i].amount : -txs[i].amount) - q) >= 1) mismatched++;
  }
  // The row index makes keys unique within a sheet even for identical lines; drop it again when
  // the balance is known (balance + amount + time already identifies a line), so re-exported
  // files with extra rows above still match.
  for (const t of txs) {
    if (t.balance != null) t.key = "b-" + simpleHash([t.date, t.time ?? "", t.direction, t.amount, t.balance].join("|"));
  }
  return {
    transactions: txs,
    result: {
      sheet, rows: txs.length, uncategorized: txs.filter((t) => !t.category).length, skipped: false, mismatched,
      from: txs.reduce<string | undefined>((a, t) => (!a || t.date < a ? t.date : a), undefined),
      to: txs.reduce<string | undefined>((a, t) => (!a || t.date > a ? t.date : a), undefined),
    },
  };
}

export async function readBankXlsx(data: ArrayBuffer): Promise<BankParseResult> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(data);
  const transactions: BankTx[] = [];
  const sheets: BankSheetResult[] = [];
  for (const ws of wb.worksheets) {
    // Only year sheets (2016年度, 2016年10月31日まで, ...); work sheets and per-person sheets are skipped.
    if (!/\d{4}年/.test(ws.name)) {
      sheets.push({ sheet: ws.name, rows: 0, uncategorized: 0, skipped: true, reason: "年度のシートではないため読みません" });
      continue;
    }
    // eachRow visits only rows with content: some sheets claim a million rows.
    const rows: unknown[][] = [];
    const width = Math.min(Math.max(ws.columnCount, 12), MAX_COLS);
    ws.eachRow({ includeEmpty: false }, (row) => {
      const vals: unknown[] = [];
      for (let c = 1; c <= width; c++) vals.push(cellValue(row.getCell(c).value));
      rows.push(vals);
    });
    const { transactions: t, result } = parseBankRows(rows, ws.name);
    transactions.push(...t);
    sheets.push(result);
  }
  // Same line in two sheets (e.g. a year copied forward): keep one.
  const unique = [...new Map(transactions.map((t) => [t.key, t])).values()];
  return { transactions: unique, sheets };
}
