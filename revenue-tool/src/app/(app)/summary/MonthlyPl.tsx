import Link from "next/link";
import { MonthlyBars } from "@/components/finance-charts";
import { fyLabel } from "@/lib/dates";
import { monthJa, pct, signedPct, tone, yen } from "@/lib/format";
import { PL_STATUS_LABEL, plNote, type MonthlyPl, type PlStatus } from "@/lib/monthly-pl";

const th = "border-b border-line px-2 py-2.5 text-right font-medium first:text-left sm:px-3";
const td = "num whitespace-nowrap border-b border-line px-2 py-2 text-right sm:px-3";
const BADGE: Record<PlStatus, string> = { final: "bg-ground text-subtle", preliminary: "bg-ground text-subtle", forecast: "bg-sea-50 text-sea-dark" };
/** Left out on phones so that sales and profit fit side by side. */
const wide = "hidden sm:table-cell";
const margin = (profit: number | null, sales: number | null) => (profit != null && sales ? pct(profit / sales) : "—");

export function MonthlyPlSection({ pl, years, month }: { pl: MonthlyPl; years: number[]; month: string }) {
  const current = pl.fy === years[0];
  const points = pl.rows.flatMap((r) => (r.profit == null ? [] : [{ month: r.month, value: r.profit, light: r.status === "forecast" }]));
  return (
    <section className="rounded-xl border border-line bg-white px-6 py-5" aria-labelledby="monthly-pl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="monthly-pl" className="text-[17px] font-bold">毎月の収支（{fyLabel(pl.fy)}：{pl.fy}年7月〜{pl.fy + 1}年6月）</h2>
        {years.length > 1 && (
          <nav aria-label="毎月の収支の年度" className="flex flex-wrap gap-1">
            {years.map((y) => (
              <Link key={y} href={`/summary?month=${month}&fy=${y}`} scroll={false} aria-current={y === pl.fy ? "page" : undefined}
                className={`flex h-11 items-center rounded-lg px-3 text-sm font-semibold ${y === pl.fy ? "bg-sea text-white" : "border border-line-strong bg-white text-subtle"}`}>
                {fyLabel(y)}
              </Link>
            ))}
          </nav>
        )}
      </div>
      <p className="mt-1 text-sm text-subtle">
        泊まった月にそろえた売上と最終利益です。12か月の合計は、{current ? "「年度推移」の着地見込み（標準）" : "決算書"}と一致します。
      </p>
      {pl.missing.map((m) => <p key={m} className="mt-3 rounded-lg bg-coral-50 px-3 py-2 text-sm text-coral-ink">{m}</p>)}
      {points.length === 12 && <div className="mt-4"><MonthlyBars name="最終利益" lightName="見込みの月" points={points} /></div>}
      <div className="mt-3 overflow-x-auto">
        <table className="w-full border-separate border-spacing-0 text-sm">
          <thead>
            <tr className="text-[13px] text-muted">
              {["月", "売上", "前年同月比", "最終利益", "利益率"].map((h) => <th key={h} scope="col" className={`${th} ${h === "前年同月比" || h === "利益率" ? wide : ""}`}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {pl.rows.map((r) => (
              <tr key={r.month} className={r.status === "forecast" ? "bg-sea-50/40" : ""}>
                <th scope="row" className="border-b border-line px-2 py-2 text-left sm:px-3 font-semibold">
                  <span className="whitespace-nowrap">{monthJa(r.month)}</span>
                  <span className={`inline-block whitespace-nowrap rounded sm:ml-2 px-1.5 py-0.5 text-[11px] font-semibold ${BADGE[r.status]}`}>{PL_STATUS_LABEL[r.status]}</span>
                  {r.estimated && <span className="block text-[11px] font-normal text-muted sm:ml-2 sm:inline">{plNote(r)}</span>}
                </th>
                <td className={td}>{yen(r.sales)}</td>
                <td className={`${td} ${wide} ${tone(r.yoy)}`}>{signedPct(r.yoy)}</td>
                <td className={`${td} font-semibold ${r.profit != null && r.profit < 0 ? "text-bad" : ""}`}>{yen(r.profit)}</td>
                <td className={`${td} ${wide}`}>{margin(r.profit, r.sales)}</td>
              </tr>
            ))}
            <tr>
              <th scope="row" className="px-2 sm:px-3 py-2.5 text-left font-bold">合計</th>
              <td className="num whitespace-nowrap px-2 py-2.5 text-right font-bold sm:px-3">{yen(pl.total.sales)}</td>
              <td className={wide} />
              <td className={`num whitespace-nowrap px-2 py-2.5 text-right font-bold sm:px-3 ${pl.total.profit != null && pl.total.profit < 0 ? "text-bad" : ""}`}>{yen(pl.total.profit)}</td>
              <td className={`num px-3 py-2.5 text-right ${wide}`}>{margin(pl.total.profit, pl.total.sales)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <details className="mt-3 text-sm">
        <summary className="min-h-11 cursor-pointer py-2.5 font-semibold text-sea">計算のしかたと注意</summary>
        <ul className="flex list-disc flex-col gap-1.5 pl-5 leading-relaxed text-subtle">
          <li>売上：その月の予約の売上を、年間の売上高（決算書または着地見込み）に合うように直しています。このため、上の「売上（予約総額）」とは少し違います。前年同月比は予約の売上どうしで比べます。</li>
          <li>最終利益：売上から、その月に泊まった分のオーナー支払い（翌々月に払う分）と、その月に銀行から出た変動費・人件費・固定費・その他を引き、年間の補正を割り振っています。</li>
          <li>補正：年間の当期純利益との差（減価償却、税金、決算での調整など）を、売上の大きさで各月に分けたものです。{pl.adjustment != null && `この年度は合計 ${yen(pl.adjustment)}。`}税理士の月次決算ではなく、目安としてお使いください。</li>
          <li>速報の月は、銀行データの取り込みや着地見込みの更新で、あとから数字が変わります。</li>
          <li>消費税の納付や臨時の支出が「その他」などに入った月は、利益が低く出ます。まとまりは「経営・試算」の「分類のまとまり」で変えられます。</li>
        </ul>
      </details>
    </section>
  );
}
