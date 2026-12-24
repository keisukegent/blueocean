// Financial statements (決算書): the standard line items of the P&L and balance sheet, read from a
// PDF or a CSV, plus the ratios shown on the annual page. Only generic account totals are kept;
// the 内訳書 (breakdowns that name people and companies) are never read.

export const PL_ITEMS = [
  ["sales", "売上高"],
  ["cogs", "売上原価"],
  ["grossProfit", "売上総利益"],
  ["sga", "販売費及び一般管理費"],
  ["operatingProfit", "営業利益"],
  ["nonOpIncome", "営業外収益"],
  ["nonOpExpense", "営業外費用"],
  ["ordinaryProfit", "経常利益"],
  ["extraIncome", "特別利益"],
  ["extraLoss", "特別損失"],
  ["pretaxProfit", "税引前当期純利益"],
  ["incomeTax", "法人税等"],
  ["netProfit", "当期純利益"],
] as const;

export const BS_ITEMS = [
  ["currentAssets", "流動資産"],
  ["cash", "現金及び預金"],
  ["receivables", "売掛金"],
  ["fixedAssets", "固定資産"],
  ["deferredAssets", "繰延資産"],
  ["totalAssets", "資産合計"],
  ["currentLiabilities", "流動負債"],
  ["shortTermLoans", "短期借入金"],
  ["fixedLiabilities", "固定負債"],
  ["longTermLoans", "長期借入金"],
  ["totalLiabilities", "負債合計"],
  ["capital", "資本金"],
  ["retainedEarnings", "利益剰余金"],
  ["netAssets", "純資産合計"],
] as const;

export type PlKey = (typeof PL_ITEMS)[number][0];
export type BsKey = (typeof BS_ITEMS)[number][0];

export interface Statement {
  /** Fiscal year by start year, as elsewhere in the tool: 2025 = 2025-07-01〜2026-06-30. */
  fy: number;
  /** 第N期, when the PDF says so. */
  period: number | null;
  from: string;
  to: string;
  pl: Partial<Record<PlKey, number>>;
  bs: Partial<Record<BsKey, number>>;
  /** 販売費及び一般管理費の内訳 (account name → amount). */
  sga: Record<string, number>;
  source?: string;
}

export interface Check {
  label: string;
  ok: boolean;
  diff: number;
}

/** Totals that must add up; a failed check means a misread or a typo. */
export function checks(s: Statement): Check[] {
  const p = s.pl, b = s.bs;
  const out: Check[] = [];
  const add = (label: string, a: number | undefined, c: number | undefined) => {
    if (a == null || c == null) return;
    out.push({ label, ok: Math.abs(a - c) < 1, diff: a - c });
  };
  add("売上高 − 売上原価 = 売上総利益", (p.sales ?? 0) - (p.cogs ?? 0), p.grossProfit);
  add("売上総利益 − 販管費 = 営業利益", p.grossProfit != null && p.sga != null ? p.grossProfit - p.sga : undefined, p.operatingProfit);
  add("営業利益 + 営業外収益 − 営業外費用 = 経常利益",
    p.operatingProfit != null ? p.operatingProfit + (p.nonOpIncome ?? 0) - (p.nonOpExpense ?? 0) : undefined, p.ordinaryProfit);
  add("税引前当期純利益 − 法人税等 = 当期純利益", p.pretaxProfit != null ? p.pretaxProfit - (p.incomeTax ?? 0) : undefined, p.netProfit);
  const sgaSum = Object.values(s.sga).reduce((a, v) => a + v, 0);
  if (Object.keys(s.sga).length) add("販管費の内訳の合計 = 販管費", sgaSum, p.sga);
  add("資産合計 = 負債合計 + 純資産合計", b.totalAssets, b.totalLiabilities != null && b.netAssets != null ? b.totalLiabilities + b.netAssets : undefined);
  add("流動資産 + 固定資産 + 繰延資産 = 資産合計",
    b.currentAssets != null && b.fixedAssets != null ? b.currentAssets + b.fixedAssets + (b.deferredAssets ?? 0) : undefined, b.totalAssets);
  add("流動負債 + 固定負債 = 負債合計",
    b.currentLiabilities != null && b.fixedLiabilities != null ? b.currentLiabilities + b.fixedLiabilities : undefined, b.totalLiabilities);
  return out;
}

/** Normalise an account label: drop spaces, brackets and 金額/合計/の部 suffixes. */
export function normLabel(s: string): string {
  return s
    .normalize("NFKC")
    .replace(/[\s　]/g, "")
    .replace(/^[【\[（(]+|[】\]）)]+$/g, "")
    .replace(/[【】]/g, "")
    .replace(/金額$/, "")
    .replace(/の部合計$/, "合計")
    .replace(/の部$/, "");
}

/** "1,234" / "△1,234" / "-1,234" / "▲1,234" / "(1,234)" → number; null when not an amount. */
export function parseAmount(s: string): number | null {
  const t = s.normalize("NFKC").replace(/[\s,]/g, "");
  const m = /^(△|▲|-|−)?\(?(\d+)\)?$/.exec(t);
  if (!m) return null;
  const neg = !!m[1] || /^\(.*\)$/.test(t);
  return (neg ? -1 : 1) * Number(m[2]);
}

/** Japanese era date "令和08年06月30日" / "R8.6.30" / ISO → ISO date. */
export function eraDate(s: string): string | null {
  const t = s.normalize("NFKC").replace(/\s/g, "");
  let m = /(令和|平成|R|H)(\d+|元)[年.](\d+)[月.](\d+)/.exec(t);
  if (m) {
    const y = (m[2] === "元" ? 1 : Number(m[2])) + (m[1] === "令和" || m[1] === "R" ? 2018 : 1988);
    return `${y}-${m[3].padStart(2, "0")}-${m[4].padStart(2, "0")}`;
  }
  m = /(\d{4})[-/年.](\d{1,2})[-/月.](\d{1,2})/.exec(t);
  return m ? `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}` : null;
}

/** Fiscal year (by start year) of a period start date. */
export const fyOfStart = (from: string) => Number(from.slice(0, 4));

// ---------- Ratios ----------

export type Rating = "good" | "fair" | "warn" | null;

export interface StatementRatios {
  fy: number;
  grossMargin: number | null;
  operatingMargin: number | null;
  ordinaryMargin: number | null;
  netMargin: number | null;
  salesGrowth: number | null;
  /** 自己資本比率 */
  equityRatio: number | null;
  /** 流動比率 */
  currentRatio: number | null;
  loans: number;
  /** 借入金 ÷ 月商 (months of sales) */
  loanToMonthlySales: number | null;
  /** 借入金 − 現預金 (negative = more cash than debt) */
  netDebt: number | null;
  /** 債務償還年数: loans ÷ (ordinary profit × (1 − tax) + depreciation); null when no cash flow. */
  debtYears: number | null;
  /** (経常利益 × (1 − 30%) + 減価償却費) */
  cashFlow: number | null;
  depreciation: number;
}

export const TAX_RATE_GUESS = 0.3;

const div = (a: number | undefined, b: number | undefined) => (a == null || b == null || b === 0 ? null : a / b);

/** Depreciation-like SG&A lines (減価償却費, 長期前払費用償却, 繰延資産償却 …). */
export const depreciationOf = (sga: Record<string, number>) =>
  Object.entries(sga).filter(([k]) => /償却/.test(k)).reduce((a, [, v]) => a + v, 0);

export function ratios(list: Statement[]): StatementRatios[] {
  const sorted = [...list].sort((a, b) => a.fy - b.fy);
  return sorted.map((s, i) => {
    const p = s.pl, b = s.bs;
    const prev = sorted[i - 1]?.fy === s.fy - 1 ? sorted[i - 1] : null;
    const loans = (b.shortTermLoans ?? 0) + (b.longTermLoans ?? 0);
    const depreciation = depreciationOf(s.sga);
    const cashFlow = p.ordinaryProfit == null ? null : Math.max(0, p.ordinaryProfit) * (1 - TAX_RATE_GUESS) + depreciation;
    const months = Math.max(1, Math.round((Date.parse(s.to) - Date.parse(s.from)) / (30.44 * 864e5)));
    return {
      fy: s.fy,
      grossMargin: div(p.grossProfit, p.sales),
      operatingMargin: div(p.operatingProfit, p.sales),
      ordinaryMargin: div(p.ordinaryProfit, p.sales),
      netMargin: div(p.netProfit, p.sales),
      salesGrowth: prev && prev.pl.sales ? (p.sales ?? 0) / prev.pl.sales - 1 : null,
      equityRatio: div(b.netAssets, b.totalAssets),
      currentRatio: div(b.currentAssets, b.currentLiabilities),
      loans,
      loanToMonthlySales: p.sales ? loans / (p.sales / months) : null,
      netDebt: b.cash == null ? null : loans - b.cash,
      debtYears: loans === 0 ? 0 : cashFlow && cashFlow > 0 ? loans / cashFlow : null,
      cashFlow,
      depreciation,
    };
  });
}

/** Rough guides used for colouring (中小企業の一般的な目安). */
export const rateEquity = (v: number | null): Rating => (v == null ? null : v >= 0.3 ? "good" : v >= 0.1 ? "fair" : "warn");
export const rateCurrent = (v: number | null): Rating => (v == null ? null : v >= 1.5 ? "good" : v >= 1 ? "fair" : "warn");
export const rateDebtYears = (v: number | null, loans: number): Rating =>
  loans === 0 ? "good" : v == null ? "warn" : v <= 10 ? "good" : v <= 20 ? "fair" : "warn";

// ---------- CSV (for scanned PDFs: one column per period) ----------

const META = { from: "開始日", to: "終了日", period: "期" } as const;
const SGA_PREFIX = "販管費:";

/** CSV with rows = items and one column per statement; same labels as the screen. */
export function statementsToCsv(list: Statement[]): string {
  const cols = [...list].sort((a, b) => a.fy - b.fy);
  const sgaKeys = [...new Set(cols.flatMap((s) => Object.keys(s.sga)))];
  const row = (label: string, vals: (string | number | null | undefined)[]) =>
    [label, ...vals.map((v) => (v == null ? "" : String(v)))].join(",");
  return [
    row("項目", cols.map((s) => (s.period ? `第${s.period}期` : `${s.fy}年度`))),
    row(META.period, cols.map((s) => s.period)),
    row(META.from, cols.map((s) => s.from)),
    row(META.to, cols.map((s) => s.to)),
    ...PL_ITEMS.map(([k, l]) => row(l, cols.map((s) => s.pl[k]))),
    ...BS_ITEMS.map(([k, l]) => row(l, cols.map((s) => s.bs[k]))),
    ...sgaKeys.map((k) => row(SGA_PREFIX + k, cols.map((s) => s.sga[k]))),
  ].join("\n") + "\n";
}

/** One draft per year (later files win), oldest first. */
export const mergeDrafts = (list: Statement[]): Statement[] =>
  [...new Map(list.map((d) => [d.fy, d])).values()].sort((a, b) => a.fy - b.fy);

export function statementsFromCsv(text: string, source?: string): Statement[] {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split(",").map((c) => c.trim()));
  if (lines.length < 2) return [];
  const n = Math.max(...lines.map((l) => l.length)) - 1;
  const plByLabel = new Map<string, PlKey>(PL_ITEMS.map(([k, l]) => [normLabel(l), k]));
  const bsByLabel = new Map<string, BsKey>(BS_ITEMS.map(([k, l]) => [normLabel(l), k]));
  const out: Statement[] = [];
  for (let c = 1; c <= n; c++) {
    const s: Statement = { fy: 0, period: null, from: "", to: "", pl: {}, bs: {}, sga: {}, source };
    for (const l of lines) {
      const label = l[0] ?? "", v = l[c] ?? "";
      if (!v) continue;
      if (label === META.from) s.from = eraDate(v) ?? "";
      else if (label === META.to) s.to = eraDate(v) ?? "";
      else if (label === META.period) s.period = Number(v.replace(/\D/g, "")) || null;
      else if (label.startsWith(SGA_PREFIX)) { const a = parseAmount(v); if (a != null) s.sga[label.slice(SGA_PREFIX.length)] = a; }
      else {
        const a = parseAmount(v);
        if (a == null) continue;
        const k = normLabel(label);
        if (plByLabel.has(k)) s.pl[plByLabel.get(k)!] = a;
        else if (bsByLabel.has(k)) s.bs[bsByLabel.get(k)!] = a;
      }
    }
    if (!s.from || !s.to) continue;
    s.fy = fyOfStart(s.from);
    out.push(s);
  }
  return out;
}
