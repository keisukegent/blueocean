"use server";
import { revalidatePath } from "next/cache";
import { isDemo, serverSecret } from "@/lib/env";
import { readBankXlsx } from "@/lib/import/bank";
import { readReport5File } from "@/lib/import/report5";
import { GROUP_ORDER, type BankGroup } from "@/lib/finance";
import { createAdminClient, createUserClient, currentMember } from "@/lib/supabase/server";
import { importReport5, syncBeds24 } from "@/lib/sync/jobs";
import { UPLOAD_MAX_BYTES } from "@/lib/upload";

export type ActionState = { ok: boolean; message: string } | null;

const MAX_BYTES = 8 * 1024 * 1024;

export async function uploadReport5(_: ActionState, form: FormData): Promise<ActionState> {
  const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length === 0) return { ok: false, message: "ファイルを選んでください" };
  const lines: string[] = [];
  try {
    for (const f of files) {
      if (f.size > MAX_BYTES) {
        lines.push(`${f.name}: 8MBを超えるため読み込めません`);
        continue;
      }
      const parsed = await readReport5File(f.name, await f.arrayBuffer());
      const skipped = parsed.skipped.length ? `（読めない行 ${parsed.skipped.length}）` : "";
      if (isDemo()) {
        lines.push(`${f.name}: ${parsed.bookings.length}件を読み取りました${skipped}（デモのため保存していません）`);
        continue;
      }
      if (!(await currentMember())) return { ok: false, message: "利用者として登録されていません" };
      const stats = await importReport5(createAdminClient(), parsed.bookings, f.name);
      lines.push(`${f.name}: ${stats.upserted}件を取り込みました${skipped}`);
    }
  } catch (e) {
    return { ok: false, message: [...lines, `エラー: ${e instanceof Error ? e.message : e}`].join("\n") };
  }
  revalidatePath("/", "layout");
  return { ok: true, message: lines.join("\n") };
}

export async function runBeds24Sync(_: ActionState, form: FormData): Promise<ActionState> {
  if (isDemo()) return { ok: false, message: "デモではBeds24と同期できません" };
  if (!(await currentMember())) return { ok: false, message: "利用者として登録されていません" };
  try {
    const stats = await syncBeds24(createAdminClient(), serverSecret("BEDS24_REFRESH_TOKEN"), { full: form.get("full") === "on" });
    revalidatePath("/", "layout");
    return { ok: stats.done, message: stats.message };
  } catch (e) {
    return { ok: false, message: `同期に失敗しました: ${e instanceof Error ? e.message : e}` };
  }
}

export async function updateRoom(_: ActionState, form: FormData): Promise<ActionState> {
  if (isDemo()) return { ok: false, message: "デモでは保存できません" };
  const id = String(form.get("id"));
  const num = (k: string) => {
    const v = String(form.get(k) ?? "").replace(/[,¥]/g, "").trim();
    return v === "" ? null : Math.round(Number(v));
  };
  const minPrice = num("min_price");
  const maxPrice = num("max_price");
  const activeFrom = String(form.get("active_from") ?? "").trim() || null;
  if ((minPrice != null && !(minPrice > 0)) || (maxPrice != null && !(maxPrice > 0))) return { ok: false, message: "金額は正の数で入力してください" };
  if (minPrice != null && maxPrice != null && minPrice > maxPrice) return { ok: false, message: "下限が上限を超えています" };
  const supabase = await createUserClient();
  const { error } = await supabase.from("rooms")
    .update({ min_price: minPrice, max_price: maxPrice, active_from: activeFrom })
    .eq("id", id);
  if (error) return { ok: false, message: error.message };
  revalidatePath("/", "layout");
  return { ok: true, message: "保存しました" };
}

export async function uploadBank(_: ActionState, form: FormData): Promise<ActionState> {
  const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length === 0) return { ok: false, message: "ファイルを選んでください" };
  if (!isDemo() && !(await currentMember())) return { ok: false, message: "利用者として登録されていません" };
  const lines: string[] = [];
  let current = "";
  try {
    for (const f of files) {
      current = f.name;
      if (f.size > UPLOAD_MAX_BYTES) {
        lines.push(`${f.name}: 4MBを超えるため読み込めません（年度ごとのファイルに分けてください）`);
        continue;
      }
      const parsed = await readBankXlsx(await f.arrayBuffer());
      const yearSheets = parsed.sheets.filter((s) => s.reason !== "年度のシートではないため読みません");
      const otherSheets = parsed.sheets.length - yearSheets.length;
      const sheetNotes = [
        ...yearSheets.map((s) =>
          s.skipped
            ? `  ・${s.sheet}: 読み飛ばし（${s.reason}）`
            : `  ・${s.sheet}: ${s.rows}行（${s.from}〜${s.to}）${s.uncategorized ? `・分類が空欄 ${s.uncategorized}行` : ""}${s.mismatched ? `・残高が合わない行 ${s.mismatched}` : ""}`),
        ...(otherSheets ? [`  ・年度以外のシート ${otherSheets}枚は読みませんでした`] : []),
      ];
      if (isDemo()) {
        lines.push(`${f.name}: ${parsed.transactions.length}行を読み取りました（デモのため保存していません）`, ...sheetNotes);
        continue;
      }
      const db = createAdminClient();
      const records = parsed.transactions.map((t) => ({
        date: t.date, time: t.time, direction: t.direction, amount: t.amount, balance: t.balance, category: t.category,
        dedupe_key: t.key, source_file: f.name,
      }));
      for (let i = 0; i < records.length; i += 500) {
        const { error } = await db.from("bank_transactions").upsert(records.slice(i, i + 500), { onConflict: "dedupe_key" });
        if (error) throw new Error(error.message);
      }
      lines.push(`${f.name}: ${records.length}行を取り込みました`, ...sheetNotes);
    }
  } catch (e) {
    return { ok: false, message: [...lines, `${current}: 取り込めませんでした（${e instanceof Error ? e.message : e}）`].join("\n") };
  }
  revalidatePath("/", "layout");
  return { ok: true, message: lines.join("\n") };
}

export async function updateBankGroup(_: ActionState, form: FormData): Promise<ActionState> {
  if (isDemo()) return { ok: false, message: "デモでは保存できません" };
  const category = String(form.get("category") ?? "");
  const grp = String(form.get("grp") ?? "") as BankGroup;
  if (!GROUP_ORDER.includes(grp)) return { ok: false, message: "まとまりを選んでください" };
  const supabase = await createUserClient();
  const { error } = await supabase.from("bank_category_groups").upsert({ category, grp, updated_at: new Date().toISOString() });
  if (error) return { ok: false, message: error.message };
  revalidatePath("/", "layout");
  return { ok: true, message: "保存しました" };
}
