import { getDataset } from "@/lib/data";
import { addDays, todayJST } from "@/lib/dates";
import { isDemo } from "@/lib/env";
import { recommendPrices } from "@/lib/pricing";
import { createUserClient } from "@/lib/supabase/server";
import { PricingBoard } from "./PricingBoard";
import { BatchList, type BatchRow } from "./BatchList";

const DAY_OPTIONS = [14, 28];

export default async function PricingPage({ searchParams }: PageProps<"/pricing">) {
  const sp = await searchParams;
  const today = todayJST();
  const start = typeof sp.start === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.start) && sp.start >= today ? sp.start : today;
  const days = DAY_OPTIONS.includes(Number(sp.days)) ? Number(sp.days) : 14;
  const ds = await getDataset();
  const cells = recommendPrices(ds, { start, days, today });

  let batches: BatchRow[] = [];
  if (!isDemo()) {
    const supabase = await createUserClient();
    const { data } = await supabase
      .from("price_batches")
      .select("id,created_at,created_by_email,status,applied_at,price_changes(count)")
      .order("created_at", { ascending: false })
      .limit(8);
    batches = (data ?? []).map((b) => ({
      id: b.id, createdAt: b.created_at, by: b.created_by_email, status: b.status, appliedAt: b.applied_at,
      count: (b.price_changes as unknown as { count: number }[])?.[0]?.count ?? 0,
    }));
  }

  const nav = (d: string) => `/pricing?start=${d}&days=${days}`;
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-bold">料金カレンダー</h1>
          <p className="mt-1 text-sm text-muted">
            推奨は過去3年の実績（同じ月・曜日の単価と稼働）と現在の予約ペースから計算しています。
            {ds.lastSync ? `　Beds24 最終同期 ${new Date(ds.lastSync).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" })}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a href={nav(addDays(start, -days) < today ? today : addDays(start, -days))} aria-label="前の期間" className="flex h-11 items-center rounded-lg border border-line-strong bg-white px-3.5 text-sm">‹ 前へ</a>
          <a href={nav(addDays(start, days))} aria-label="次の期間" className="flex h-11 items-center rounded-lg border border-line-strong bg-white px-3.5 text-sm">次へ ›</a>
          <form action="/pricing" className="flex items-center gap-2">
            <label className="flex items-center gap-2 text-[13px] text-muted">
              開始日
              <input type="date" name="start" defaultValue={start} min={today} className="h-11 rounded-lg border border-line-strong bg-white px-2 text-sm text-ink" />
            </label>
            <select name="days" defaultValue={days} aria-label="表示日数" className="h-11 rounded-lg border border-line-strong bg-white px-2 text-sm">
              {DAY_OPTIONS.map((d) => <option key={d} value={d}>{d}日</option>)}
            </select>
            <button className="h-11 rounded-lg border border-line-strong bg-white px-4 text-sm">表示</button>
          </form>
        </div>
      </div>

      <PricingBoard
        rooms={ds.rooms.map((r) => ({ id: r.id, label: r.label, linked: r.beds24RoomId != null || ds.demo }))}
        cells={cells}
        start={start}
        days={days}
      />

      {!isDemo() && <BatchList batches={batches} />}
    </div>
  );
}
