"use server";
import { revalidatePath } from "next/cache";
import { isDemo } from "@/lib/env";
import { readStatementPdf } from "@/lib/import/statement-pdf";
import { BS_ITEMS, PL_ITEMS, statementsFromCsv, type Statement } from "@/lib/statements";
import { createAdminClient, currentMember } from "@/lib/supabase/server";

const MAX_BYTES = 4 * 1024 * 1024; // Vercel accepts request bodies up to 4.5MB

export type ReadState = { ok: boolean; message: string; drafts: Statement[] } | null;

/** Read PDFs / CSVs into drafts for review. Nothing is saved here. */
export async function readStatements(_: ReadState, form: FormData): Promise<ReadState> {
  const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length === 0) return { ok: false, message: "ファイルを選んでください", drafts: [] };
  if (!isDemo() && !(await currentMember())) return { ok: false, message: "利用者として登録されていません", drafts: [] };
  const lines: string[] = [];
  const drafts: Statement[] = [];
  for (const f of files) {
    if (f.size > MAX_BYTES) { lines.push(`${f.name}: 4MBを超えるため読み込めません`); continue; }
    try {
      if (/\.csv$/i.test(f.name)) {
        const list = statementsFromCsv(new TextDecoder("utf-8").decode(await f.arrayBuffer()), f.name);
        lines.push(list.length ? `${f.name}: ${list.length}期分を読み取りました` : `${f.name}: 期間（開始日・終了日）のある列が見つかりません`);
        drafts.push(...list);
      } else {
        const r = await readStatementPdf(await f.arrayBuffer(), f.name);
        if (!r.ok) { lines.push(`${f.name}: ${r.reason}`); continue; }
        lines.push(`${f.name}: ${r.statement.from}〜${r.statement.to} を読み取りました（${r.pages.join("・")}ページ）`, ...r.notes.map((n) => `  ・${n}`));
        drafts.push(r.statement);
      }
    } catch (e) {
      lines.push(`${f.name}: 読み込めませんでした（${e instanceof Error ? e.message : String(e)}）`);
    }
  }
  // One draft per year: later files win.
  const byFy = new Map(drafts.map((d) => [d.fy, d]));
  return { ok: byFy.size > 0, message: lines.join("\n"), drafts: [...byFy.values()].sort((a, b) => a.fy - b.fy) };
}

const PL_KEYS = new Set<string>(PL_ITEMS.map(([k]) => k));
const BS_KEYS = new Set<string>(BS_ITEMS.map(([k]) => k));
const clean = (o: unknown, keys?: Set<string>) =>
  Object.fromEntries(Object.entries((o ?? {}) as Record<string, unknown>)
    .filter(([k, v]) => (!keys || keys.has(k)) && typeof v === "number" && Number.isFinite(v) && k.length <= 40));

/** Save reviewed drafts; an existing year is replaced. */
export async function saveStatements(json: string): Promise<{ ok: boolean; message: string }> {
  if (!isDemo() && !(await currentMember())) return { ok: false, message: "利用者として登録されていません" };
  let list: Statement[];
  try { list = JSON.parse(json); } catch { return { ok: false, message: "データの形が正しくありません" }; }
  const rows = list
    .filter((s) => Number.isInteger(s.fy) && /^\d{4}-\d{2}-\d{2}$/.test(s.from) && /^\d{4}-\d{2}-\d{2}$/.test(s.to))
    .map((s) => ({
      fy: s.fy, period: Number.isInteger(s.period) ? s.period : null, date_from: s.from, date_to: s.to,
      pl: clean(s.pl, PL_KEYS), bs: clean(s.bs, BS_KEYS), sga: clean(s.sga),
      source_file: typeof s.source === "string" ? s.source.slice(0, 200) : null, imported_at: new Date().toISOString(),
    }));
  if (!rows.length) return { ok: false, message: "保存できる期がありません" };
  const label = rows.map((r) => `${r.fy}年度`).join("・");
  if (isDemo()) return { ok: true, message: `${label}を確認しました（デモのため保存していません）` };
  const { error } = await createAdminClient().from("financial_statements").upsert(rows, { onConflict: "fy" });
  if (error) return { ok: false, message: `保存できませんでした：${error.message}` };
  revalidatePath("/annual");
  revalidatePath("/finance");
  return { ok: true, message: `${label}を保存しました。「年度推移」で見られます` };
}
