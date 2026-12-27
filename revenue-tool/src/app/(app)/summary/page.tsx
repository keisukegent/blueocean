import { ChannelMix, TrendChart } from "@/components/charts";
import { getDataset } from "@/lib/data";
import { addMonths, monthOf, todayJST } from "@/lib/dates";
import { monthJa, pct, signedPct, signedPt, tone, yen } from "@/lib/format";
import { getFinance, getStatements, groupResolver } from "@/lib/finance-data";
import { monthlyFinance } from "@/lib/finance";
import { forecastYear } from "@/lib/forecast";
import { computeMonth, expandNights, mergeSources, pctChange } from "@/lib/metrics";
import { monthlyPl, plYears } from "@/lib/monthly-pl";
import { MonthlyPlSection } from "./MonthlyPl";

export default async function SummaryPage({ searchParams }: PageProps<"/summary">) {
  const sp = await searchParams;
  const [ds, fin, statements] = await Promise.all([getDataset(), getFinance(), getStatements()]);
  const today = todayJST(), thisMonth = monthOf(today);
  const requested = typeof sp.month === "string" && /^\d{4}-\d{2}$/.test(sp.month) ? sp.month : null;
  const month = requested ?? addMonths(thisMonth, -1);

  const nights = expandNights(mergeSources(ds.bookings));
  const cur = computeMonth(ds, month, nights);
  const prev = computeMonth(ds, addMonths(month, -1), nights);
  const ly = computeMonth(ds, addMonths(month, -12), nights);

  const bank = monthlyFinance(fin.rows, groupResolver(fin.saved));
  const fys = plYears(statements, today);
  const fy = fys.find((v) => String(v) === sp.fy) ?? fys[0];
  const pl = monthlyPl({ ds, bank, statements, today, nights, forecast: fy === fys[0] ? forecastYear({ ds, bank, statements, today }) : null }, fy);

  const year = Number(month.slice(0, 4));
  const years = [year - 2, year - 1, year].map((y) => ({
    year: String(y),
    values: Array.from({ length: 12 }, (_, i) => {
      const m = `${y}-${String(i + 1).padStart(2, "0")}`;
      if (m > thisMonth) return null;
      const r = computeMonth(ds, m, nights).total.revenue;
      return r > 0 ? r : null;
    }),
  }));

  const monthOptions = Array.from({ length: 40 }, (_, i) => addMonths(thisMonth, 1 - i));
  const ranking = [...cur.rooms].sort((a, b) => b.revenue - a.revenue);
  const lyByRoom = new Map(ly.rooms.map((r) => [r.roomId, r]));
  const t = cur.total;

  const kpis = [
    { label: "売上（予約総額）", value: yen(t.revenue), yoy: pctChange(t.revenue, ly.total.revenue), mom: pctChange(t.revenue, prev.total.revenue) },
    { label: "稼働率（全施設）", value: pct(t.occupancy), yoyText: signedPt(t.occupancy, ly.total.occupancy), yoyRaw: t.occupancy != null && ly.total.occupancy != null ? t.occupancy - ly.total.occupancy : null, sub: `販売 ${t.soldNights.toLocaleString()}泊 / ${(t.availableNights - t.blockNights).toLocaleString()}泊` },
    { label: "ADR（平均単価）", value: yen(t.adr), yoy: pctChange(t.adr, ly.total.adr) },
    { label: "RevPAR（1室1日あたり売上）", value: yen(t.revpar), yoy: pctChange(t.revpar, ly.total.revpar) },
  ];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-bold">{monthJa(month)} 経営サマリー</h1>
          <p className="mt-1 text-sm text-muted">
            {ds.lastSync ? `最終同期 ${new Date(ds.lastSync).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" })}` : "Beds24 未同期"}
            {month === thisMonth && "　·　当月は予約済み分のみ（見込み）"}
          </p>
        </div>
        <form className="flex flex-wrap items-center gap-2" action="/summary">
          {fy !== fys[0] && <input type="hidden" name="fy" value={fy} />}
          <label className="flex items-center gap-2 text-[13px] text-muted">
            対象月
            <select name="month" defaultValue={month} className="h-11 rounded-lg border border-line-strong bg-white px-3 text-sm text-ink">
              {monthOptions.map((m) => <option key={m} value={m}>{monthJa(m)}</option>)}
            </select>
          </label>
          <button className="h-11 rounded-lg border border-line-strong bg-white px-4 text-sm">表示</button>
          <a href={`/api/export?month=${month}`} className="flex h-11 items-center rounded-lg bg-sea px-4 text-sm font-semibold text-white hover:bg-sea-dark">
            Excel出力
          </a>
        </form>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {kpis.map((k) => (
          <div key={k.label} className="flex flex-col gap-2 rounded-xl border border-line bg-white p-5">
            <div className="text-[13px] text-muted">{k.label}</div>
            <div className="num text-[28px] font-bold">{k.value}</div>
            <div className="text-[13px]">
              {"yoyText" in k ? (
                <span className={`font-semibold ${tone(k.yoyRaw)}`}>前年比 {k.yoyText}</span>
              ) : (
                <span className={`font-semibold ${tone(k.yoy)}`}>前年比 {signedPct(k.yoy)}</span>
              )}
              {"mom" in k && <span className="ml-3 text-muted">前月比 {signedPct(k.mom)}</span>}
              {"sub" in k && <span className="ml-3 text-muted">{k.sub}</span>}
            </div>
          </div>
        ))}
      </div>

      <MonthlyPlSection pl={pl} years={fys} month={month} />

      <div className="flex flex-wrap gap-4">
        <section className="min-w-0 flex-[999_1_640px] rounded-xl border border-line bg-white px-6 py-5">
          <h2 className="mb-3 text-[17px] font-bold">月次売上の3年推移</h2>
          <TrendChart years={years} />
        </section>
        <section className="flex flex-[1_1_300px] flex-col gap-4 rounded-xl border border-line bg-white px-6 py-5">
          <h2 className="text-[17px] font-bold">予約サイト別の売上構成</h2>
          <ChannelMix channels={cur.channels} />
          <p className="mt-auto rounded-lg bg-ground px-3.5 py-3 text-[13px] leading-relaxed text-subtle">
            サイト手数料 計 {yen(t.fee)}（売上比 {pct(t.revenue ? t.fee / t.revenue : null)}）
            {t.cancelRevenue > 0 && <>。うち有料キャンセル売上 {yen(t.cancelRevenue)}</>}
          </p>
        </section>
      </div>

      <section className="rounded-xl border border-line bg-white px-6 py-5">
        <h2 className="mb-3 text-[17px] font-bold">施設ランキング（売上順）</h2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-separate border-spacing-0 text-sm">
            <thead>
              <tr className="text-[13px] text-muted">
                {["施設", "売上", "稼働率", "ADR", "RevPAR", "販売泊数", "売上 前年比"].map((h, i) => (
                  <th key={h} scope="col" className={`border-b border-line px-3.5 py-3 font-medium ${i === 0 ? "text-left" : "text-right"}`}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ranking.map((r) => {
                const yoy = pctChange(r.revenue, lyByRoom.get(r.roomId)?.revenue ?? null);
                return (
                  <tr key={r.roomId}>
                    <th scope="row" className="border-b border-line px-3.5 py-3 text-left font-semibold">{r.label}</th>
                    <td className="num border-b border-line px-3.5 py-3 text-right">{yen(r.revenue)}</td>
                    <td className="num border-b border-line px-3.5 py-3 text-right">
                      <span className="inline-flex items-center gap-2">
                        <span className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-line sm:inline-block" aria-hidden="true">
                          <span className="block h-1.5 bg-sea" style={{ width: `${(r.occupancy ?? 0) * 100}%` }} />
                        </span>
                        {pct(r.occupancy, 0)}
                      </span>
                    </td>
                    <td className="num border-b border-line px-3.5 py-3 text-right">{yen(r.adr)}</td>
                    <td className="num border-b border-line px-3.5 py-3 text-right">{yen(r.revpar)}</td>
                    <td className="num border-b border-line px-3.5 py-3 text-right">{r.soldNights}</td>
                    <td className={`num border-b border-line px-3.5 py-3 text-right font-semibold ${tone(yoy)}`}>{signedPct(yoy, 0)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs leading-relaxed text-muted">
          売上＝宿泊売上を泊ごとに按分＋有料キャンセル（チェックイン月）。稼働率＝販売泊数÷（販売可能泊数−オーナー利用・メンテ等の売り止め）。RevPAR＝宿泊売上÷同じ分母。
        </p>
      </section>
    </div>
  );
}
