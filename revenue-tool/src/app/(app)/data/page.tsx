import { getDataset } from "@/lib/data";
import { isDemo } from "@/lib/env";
import { createUserClient } from "@/lib/supabase/server";
import { RoomRow, SyncForm, UploadForm } from "./forms";

// The Beds24 sync action runs from this page; give it up to 5 minutes.
export const maxDuration = 300;

export default async function DataPage() {
  const demo = isDemo();
  const ds = await getDataset();
  let runs: { id: number; kind: string; started_at: string; ok: boolean | null; finished_at: string | null; message: string | null }[] = [];
  if (!demo) {
    const supabase = await createUserClient();
    const { data } = await supabase.from("sync_runs").select("id,kind,started_at,finished_at,ok,message").order("started_at", { ascending: false }).limit(10);
    runs = data ?? [];
  }
  const firstStay = ds.bookings.reduce<string | null>((a, b) => (!a || b.checkIn < a ? b.checkIn : a), null);
  const counts = { beds24: ds.bookings.filter((b) => b.source === "beds24").length, report5: ds.bookings.filter((b) => b.source === "report5").length };

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-[28px] font-bold">データ・設定</h1>
        <p className="mt-1 text-sm text-muted">
          読み込み済み：施設 {ds.rooms.length}・予約 {ds.bookings.length.toLocaleString()}件（Beds24 {counts.beds24.toLocaleString()} / report5 {counts.report5.toLocaleString()}）
          {firstStay && `・${firstStay.slice(0, 7)} 以降`}
        </p>
      </div>

      <div className="flex flex-wrap gap-5">
        <section className="flex min-w-0 flex-[1_1_420px] flex-col gap-3 rounded-xl border border-line bg-white px-6 py-5">
          <h2 className="text-lg font-bold">明細データ（report5）の取り込み</h2>
          <p className="text-sm leading-relaxed text-subtle">
            Dropboxの「明細/YYYYMM」にある report5.xlsx（無ければ report.csv）を選んでください。同じ予約は上書きされるので、同じファイルを何度入れても二重になりません。
            ゲスト名とメモは保存しません。過去3年分をまとめて入れる場合は、Claudeに「Dropboxから一括取り込みして」と伝えてください。
          </p>
          <UploadForm />
        </section>
        <section className="flex min-w-0 flex-[1_1_420px] flex-col gap-3 rounded-xl border border-line bg-white px-6 py-5">
          <h2 className="text-lg font-bold">Beds24 同期</h2>
          <p className="text-sm leading-relaxed text-subtle">
            毎朝5:10に自動で、予約（変更分）と今後180日の料金を取得します。Beds24の予約が正、report5は同じ予約が無い過去分の補完に使います。
          </p>
          <SyncForm disabled={demo} />
          {runs.length > 0 && (
            <ul className="mt-2 flex flex-col gap-1 text-[13px]">
              {runs.map((r) => (
                <li key={r.id} className="flex gap-2">
                  <span className="text-muted">{new Date(r.started_at).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" })}</span>
                  <span className={r.ok ? "text-good" : r.ok === false ? "text-bad" : "text-muted"}>{r.ok ? "成功" : r.ok === false ? "失敗" : r.finished_at ? "途中まで" : "実行中"}</span>
                  <span className="min-w-0 truncate">{r.message ?? r.kind}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="rounded-xl border border-line bg-white px-6 py-5">
        <h2 className="text-lg font-bold">施設ごとの設定</h2>
        <p className="mb-3 mt-1 text-sm text-subtle">
          推奨価格の下限・上限（空欄なら基準価格の0.6〜1.8倍）と、稼働率の集計開始日（空欄なら最初の宿泊日）を設定できます。
        </p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] border-separate border-spacing-0 text-sm">
            <thead>
              <tr className="text-[13px] text-muted">
                {["施設", "Beds24 部屋ID", "集計開始日", "下限（円）", "上限（円）", ""].map((h) => (
                  <th key={h} scope="col" className="border-b border-line px-3 py-2.5 text-left font-medium">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ds.rooms.map((r) => <RoomRow key={r.id} room={r} disabled={demo} />)}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
