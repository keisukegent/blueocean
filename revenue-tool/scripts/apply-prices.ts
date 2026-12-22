// Apply an approved price batch to Beds24, then read the prices back to verify.
//
//   npm run apply -- --latest --dry-run          # show what would change (default is safe to run)
//   npm run apply -- --batch <id> --limit 1      # first real write: one room, one day
//   npm run apply -- --batch <id>                # write the whole batch
//
// Without --dry-run this WRITES PRICES TO BEDS24. Only run after the user asked to apply.
import { Beds24Client } from "../src/lib/beds24";
import { adminClient, arg, flag, need } from "./_env";

interface ChangeRow {
  id: number; room_id: string; date: string; current_price: number | null; approved_price: number;
  rooms: { label: string; beds24_room_id: number | null } | null;
}

async function main() {
  const db = adminClient();
  const dry = flag("dry-run");
  const limit = arg("limit") ? Number(arg("limit")) : Infinity;

  let batchId = arg("batch");
  if (!batchId && flag("latest")) {
    const { data } = await db.from("price_batches").select("id").eq("status", "approved").order("created_at", { ascending: false }).limit(1);
    batchId = data?.[0]?.id;
  }
  if (!batchId) throw new Error("--batch <id> か --latest を指定してください（承認済みのバッチがありません）");

  const { data: batch } = await db.from("price_batches").select("id,status,created_at,created_by_email").eq("id", batchId).single();
  if (!batch) throw new Error("バッチが見つかりません");
  if (batch.status !== "approved" && batch.status !== "partially_applied") throw new Error(`このバッチは ${batch.status} です`);

  const { data, error } = await db.from("price_changes")
    .select("id,room_id,date,current_price,approved_price,rooms(label,beds24_room_id)")
    .eq("batch_id", batchId).in("status", ["pending", "failed"]).order("date");
  if (error) throw new Error(error.message);
  const changes = (data as unknown as ChangeRow[]).slice(0, limit);
  const missing = changes.filter((c) => !c.rooms?.beds24_room_id);
  const ready = changes.filter((c) => c.rooms?.beds24_room_id);

  console.log(`バッチ ${batch.id}（${batch.created_at.slice(0, 16)} ${batch.created_by_email ?? ""}）`);
  console.table(ready.map((c) => ({ 施設: c.rooms!.label, 日付: c.date, 現在: c.current_price, 反映: c.approved_price })));
  if (missing.length) console.warn(`Beds24 の部屋IDが未設定のため対象外: ${missing.map((m) => m.rooms?.label ?? m.room_id).join(", ")}`);
  if (dry) {
    console.log(`[確認のみ] ${ready.length}件。--dry-run を外すと Beds24 に書き込みます。`);
    return;
  }

  const b24 = new Beds24Client(need("BEDS24_REFRESH_TOKEN"));
  for (let i = 0; i < ready.length; i += 100) {
    const part = ready.slice(i, i + 100);
    try {
      await b24.setPrices(part.map((c) => ({ roomId: c.rooms!.beds24_room_id!, date: c.date, price: Number(c.approved_price) })));
    } catch (e) {
      await db.from("price_changes").update({ status: "failed", error: String(e).slice(0, 500) }).in("id", part.map((c) => c.id));
      console.error(String(e));
    }
  }

  // Read back and record the result per change.
  const dates = ready.map((c) => c.date).sort();
  const roomIds = [...new Set(ready.map((c) => c.rooms!.beds24_room_id!))];
  const cal = ready.length ? await b24.calendar(roomIds, dates[0], dates.at(-1)!) : [];
  const actual = new Map(cal.map((c) => [`${c.roomId}|${c.date}`, c.price]));
  let ok = 0;
  for (const c of ready) {
    const got = actual.get(`${c.rooms!.beds24_room_id}|${c.date}`);
    const applied = got != null && Number(got) === Number(c.approved_price);
    if (applied) ok++;
    await db.from("price_changes").update({
      status: applied ? "applied" : "failed",
      error: applied ? null : `読み戻した価格: ${got ?? "なし"}`,
    }).eq("id", c.id);
    if (applied) {
      await db.from("room_prices").upsert({ room_id: c.room_id, date: c.date, price: c.approved_price, synced_at: new Date().toISOString() });
    }
  }
  const { count: remaining } = await db.from("price_changes").select("id", { count: "exact", head: true })
    .eq("batch_id", batchId).neq("status", "applied");
  const status = remaining === 0 ? "applied" : ok > 0 ? "partially_applied" : "failed";
  await db.from("price_batches").update({ status, applied_at: new Date().toISOString() }).eq("id", batchId);
  console.log(`反映 ${ok}/${ready.length}件（読み戻しで一致を確認）。バッチ状態: ${status}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
