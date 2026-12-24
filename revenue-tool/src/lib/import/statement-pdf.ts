// Reads the P&L, balance sheet and SG&A breakdown out of a text PDF of 決算書.
// Only the three statement pages are read (found by their titles); 勘定科目内訳書 and tax forms,
// which name people and companies, are skipped. Scanned PDFs have no text and are reported as such.
import { extractText, getDocumentProxy } from "unpdf";
import { eraDate, fyOfStart, normLabel, parseAmount, type BsKey, type PlKey, type Statement } from "../statements";

export interface TextItem { s: string; x: number; right: number; y: number }
export interface Segment { label: string; amounts: { v: number; right: number }[]; x: number }

export type StatementParse =
  | { ok: true; statement: Statement; pages: number[]; notes: string[] }
  | { ok: false; reason: string };

/** Group items into rows (same baseline) and split each row into label + amounts segments. */
export function segments(items: TextItem[]): Segment[][] {
  const rows: TextItem[][] = [];
  for (const it of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const row = rows.find((r) => Math.abs(r[0].y - it.y) <= 3);
    if (row) row.push(it); else rows.push([it]);
  }
  return rows.map((r) => {
    const segs: Segment[] = [];
    for (const it of r.sort((a, b) => a.x - b.x)) {
      const v = parseAmount(it.s);
      if (v != null && segs.length) segs[segs.length - 1].amounts.push({ v, right: it.right });
      else if (v == null) {
        const last = segs[segs.length - 1];
        // Text right after text (no amount in between) continues the same label.
        if (last && last.amounts.length === 0 && it.x - last.x < 200) last.label += it.s;
        else segs.push({ label: it.s, amounts: [], x: it.x });
      }
    }
    return segs;
  });
}

const isTitle = (rows: Segment[][], title: string) =>
  rows.slice(0, 6).some((r) => r.some((s) => normLabel(s.label) === title));

const PL_SECTIONS: Record<string, PlKey> = {
  売上高: "sales", 売上原価: "cogs", 販売費及び一般管理費: "sga",
  営業外収益: "nonOpIncome", 営業外費用: "nonOpExpense", 特別利益: "extraIncome", 特別損失: "extraLoss",
};
const PL_RESULTS: [RegExp, PlKey][] = [
  [/^売上総(利益|損失)/, "grossProfit"],
  [/^営業(利益|損失)/, "operatingProfit"],
  [/^経常(利益|損失)/, "ordinaryProfit"],
  [/^税引前当期純(利益|損失)/, "pretaxProfit"],
  [/^当期純(利益|損失)/, "netProfit"],
];

export function readPl(rows: Segment[][]): { pl: Partial<Record<PlKey, number>>; from: string | null; to: string | null } {
  const pl: Partial<Record<PlKey, number>> = {};
  let from: string | null = null, to: string | null = null;
  const segs = rows.flat();
  for (const s of segs) {
    const t = s.label.normalize("NFKC").replace(/\s/g, "");
    if (t.startsWith("自")) from ??= eraDate(t);
    if (t.startsWith("至")) to ??= eraDate(t);
  }
  // The column of totals: right edge of the amounts printed against result lines.
  const resultEdges = segs.filter((s) => PL_RESULTS.some(([re]) => re.test(normLabel(s.label))) && s.amounts.length).map((s) => s.amounts.at(-1)!.right);
  const totalEdge = resultEdges.length ? Math.max(...resultEdges) : Infinity;
  const inTotals = (a: { right: number }) => Math.abs(a.right - totalEdge) < 10;

  let section: PlKey | null = null;
  let detailSum = 0;
  const closeSection = () => {
    if (section && pl[section] == null && detailSum) pl[section] = detailSum;
    section = null; detailSum = 0;
  };
  for (const s of segs) {
    const raw = s.label, label = normLabel(raw);
    const result = PL_RESULTS.find(([re]) => re.test(label));
    if (result) {
      closeSection();
      const a = s.amounts.at(-1)?.v;
      if (a != null) pl[result[1]] = /損失/.test(label) && a > 0 ? -a : a;
      continue;
    }
    if (/法人税/.test(label)) {
      closeSection();
      const a = s.amounts.at(-1)?.v;
      if (a != null) pl.incomeTax = (pl.incomeTax ?? 0) + a;
      continue;
    }
    const header = /^[【\[]/.test(raw.trim()) ? PL_SECTIONS[label] : undefined;
    if (header) {
      closeSection();
      section = header;
      const a = s.amounts.at(-1);
      if (a) pl[section] = a.v;
      continue;
    }
    if (!section) continue;
    if (/合計$|^合計|計$/.test(label) && s.amounts.length) { pl[section] = s.amounts.at(-1)!.v; continue; }
    const tot = s.amounts.find(inTotals);
    if (tot && pl[section] == null) pl[section] = tot.v;
    const detail = s.amounts.find((a) => !inTotals(a));
    if (detail) detailSum += detail.v;
    else if (!tot && s.amounts.length) detailSum += s.amounts[0].v;
  }
  closeSection();
  for (const k of ["cogs", "extraIncome", "extraLoss"] as const) pl[k] ??= 0;
  if (pl.sales == null && pl.grossProfit != null) pl.sales = pl.grossProfit + (pl.cogs ?? 0);
  if (pl.sga == null && pl.grossProfit != null && pl.operatingProfit != null) pl.sga = pl.grossProfit - pl.operatingProfit;
  return { pl, from, to };
}

const BS_LABELS: Record<string, BsKey> = {
  流動資産: "currentAssets", 現金及び預金: "cash", 現金預金: "cash", 売掛金: "receivables",
  固定資産: "fixedAssets", 繰延資産: "deferredAssets", 資産合計: "totalAssets",
  流動負債: "currentLiabilities", 固定負債: "fixedLiabilities", 負債合計: "totalLiabilities",
  資本金: "capital", 利益剰余金: "retainedEarnings", 純資産合計: "netAssets",
};

export function readBs(rows: Segment[][]): Partial<Record<BsKey, number>> {
  const bs: Partial<Record<BsKey, number>> = {};
  // Two columns (assets | liabilities + equity): track the section separately for each side.
  const xs = rows.flat().map((s) => s.x);
  const mid = (Math.min(...xs) + Math.max(...xs)) / 2;
  const section: Record<"l" | "r", string> = { l: "", r: "" };
  for (const s of rows.flat()) {
    const side = s.x < mid ? "l" : "r";
    const label = normLabel(s.label);
    if (/^[【\[]/.test(s.label.trim())) section[side] = label;
    const a = s.amounts.at(-1)?.v;
    if (a == null) continue;
    if (/借入金/.test(label)) {
      const k = section[side] === "流動負債" ? "shortTermLoans" : section[side] === "固定負債" ? "longTermLoans" : null;
      if (k) bs[k] = (bs[k] ?? 0) + a;
      continue;
    }
    const k = BS_LABELS[label];
    if (k && bs[k] == null) bs[k] = a;
  }
  if (bs.totalAssets == null) {
    const t = rows.flat().find((s) => normLabel(s.label).startsWith("負債") && /純資産/.test(s.label) && s.amounts.length);
    if (t) bs.totalAssets = t.amounts.at(-1)!.v;
  }
  bs.shortTermLoans ??= 0;
  bs.longTermLoans ??= 0;
  return bs;
}

export function readSga(rows: Segment[][]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of rows.flat()) {
    const label = normLabel(s.label);
    if (!s.amounts.length || /合計|^計$|販売費及び一般管理費/.test(label) || /^[自至]/.test(label)) continue;
    if (!/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー・()（）]+$/u.test(label)) continue;
    out[label] = (out[label] ?? 0) + s.amounts[0].v;
  }
  return out;
}

export async function readStatementPdf(data: ArrayBuffer, fileName = ""): Promise<StatementParse> {
  const pdf = await getDocumentProxy(new Uint8Array(data), { verbosity: 0 });
  const { text } = await extractText(pdf, { mergePages: true });
  if (text.replace(/\s/g, "").length < 100) {
    return { ok: false, reason: "文字が読み取れないPDFです（スキャンした画像のPDF）。CSVで取り込むか、Claudeに数字の読み取りを頼んでください" };
  }
  const found: Partial<Record<"bs" | "pl" | "sga", { page: number; rows: Segment[][] }>> = {};
  let periodNo: number | null = null;
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const tc = await page.getTextContent();
    const items: TextItem[] = [];
    for (const it of tc.items as { str?: string; transform?: number[]; width?: number }[]) {
      if (!it.str?.trim() || !it.transform) continue;
      items.push({ s: it.str, x: it.transform[4], right: it.transform[4] + (it.width ?? 0), y: it.transform[5] });
    }
    const rows = segments(items);
    if (!found.bs && isTitle(rows, "貸借対照表")) found.bs = { page: p, rows };
    else if (!found.pl && isTitle(rows, "損益計算書")) found.pl = { page: p, rows };
    else if (!found.sga && isTitle(rows, "販売費及び一般管理費内訳書")) found.sga = { page: p, rows };
    else continue;
    const m = /第\s*(\d+)\s*期/.exec(items.map((i) => i.s).join(""));
    if (m) periodNo ??= Number(m[1]);
  }
  if (!found.pl || !found.bs) {
    return { ok: false, reason: `${!found.bs ? "貸借対照表" : ""}${!found.bs && !found.pl ? "と" : ""}${!found.pl ? "損益計算書" : ""}のページが見つかりません` };
  }
  const { pl, from, to } = readPl(found.pl.rows);
  if (!from || !to) return { ok: false, reason: "損益計算書の期間（自〜至）が読み取れません" };
  const bs = readBs(found.bs.rows);
  const sga = found.sga ? readSga(found.sga.rows) : {};
  periodNo ??= Number(/(\d+)\s*期/.exec(fileName.normalize("NFKC"))?.[1]) || null;
  const notes = found.sga ? [] : ["販売費及び一般管理費の内訳のページが見つからないため、内訳は空欄です"];
  return {
    ok: true,
    statement: { fy: fyOfStart(from), period: periodNo, from, to, pl, bs, sga, source: fileName },
    pages: [found.bs.page, found.pl.page, found.sga?.page].filter((v): v is number => v != null),
    notes,
  };
}
