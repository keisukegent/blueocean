"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { isDemo } from "@/lib/env";
import { createUserClient, currentMember } from "@/lib/supabase/server";

const Input = z.object({
  note: z.string().max(200).optional(),
  changes: z
    .array(
      z.object({
        roomId: z.string().min(1),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        current: z.number().nullable(),
        recommended: z.number().positive(),
        approved: z.number().int().positive().max(10_000_000),
      }),
    )
    .min(1)
    .max(2000),
});

export type ApproveResult = { ok: boolean; message: string; batchId?: string };

/** Save the selected recommendations as an approved batch. Nothing is sent to Beds24 here. */
export async function approvePrices(input: z.infer<typeof Input>): Promise<ApproveResult> {
  const parsed = Input.safeParse(input);
  if (!parsed.success) return { ok: false, message: "入力内容を確認してください" };
  const { changes, note } = parsed.data;
  if (isDemo()) {
    return { ok: true, message: `デモのため保存していません（${changes.length}件を選択）。本番では承認済みとして保存されます。` };
  }
  const email = await currentMember();
  if (!email) return { ok: false, message: "利用者として登録されていません" };
  const supabase = await createUserClient();
  const { data: batch, error } = await supabase
    .from("price_batches")
    .insert({ created_by_email: email, note: note ?? null })
    .select("id")
    .single();
  if (error || !batch) return { ok: false, message: `保存できませんでした: ${error?.message}` };
  const { error: e2 } = await supabase.from("price_changes").insert(
    changes.map((c) => ({
      batch_id: batch.id,
      room_id: c.roomId,
      date: c.date,
      current_price: c.current,
      recommended_price: c.recommended,
      approved_price: c.approved,
    })),
  );
  if (e2) {
    await supabase.from("price_batches").update({ status: "cancelled" }).eq("id", batch.id);
    return { ok: false, message: `保存できませんでした: ${e2.message}` };
  }
  revalidatePath("/pricing");
  return {
    ok: true,
    batchId: batch.id,
    message: `${changes.length}件を承認済みとして保存しました（ID ${batch.id.slice(0, 8)}）。Beds24への反映は、Claudeに「反映して」と伝えてください。`,
  };
}

export async function cancelBatch(batchId: string): Promise<ApproveResult> {
  if (isDemo()) return { ok: false, message: "デモでは操作できません" };
  if (!(await currentMember())) return { ok: false, message: "利用者として登録されていません" };
  const supabase = await createUserClient();
  const { error } = await supabase.from("price_batches").update({ status: "cancelled" }).eq("id", batchId).eq("status", "approved");
  if (error) return { ok: false, message: error.message };
  revalidatePath("/pricing");
  return { ok: true, message: "取り消しました" };
}
