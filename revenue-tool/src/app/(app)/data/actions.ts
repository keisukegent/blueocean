"use server";
import { revalidatePath } from "next/cache";
import { isDemo, serverSecret } from "@/lib/env";
import { readReport5File } from "@/lib/import/report5";
import { createAdminClient, createUserClient, currentMember } from "@/lib/supabase/server";
import { importReport5, syncBeds24 } from "@/lib/sync/jobs";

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
    return { ok: true, message: `同期しました（${stats.mode}：施設${stats.rooms}・予約${stats.bookings}件・料金${stats.prices}日分）` };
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
