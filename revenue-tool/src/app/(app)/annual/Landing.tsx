import { fyLabel } from "@/lib/dates";
import { IDLE_DAYS, PICKUP_SPREAD, type Backtest, type Forecast, type ForecastMonth, type ForecastRoom, type MetricKey, type PickupBasis } from "@/lib/forecast";
import { monthJa, pct, signedPct, tone, yen } from "@/lib/format";
import { pctChange } from "@/lib/metrics";
import type { Statement } from "@/lib/statements";

const th = "border-b border-line px-3 py-2.5 text-right font-medium first:text-left";
const td = "num whitespace-nowrap border-b border-line px-3 py-2 text-right";
const LABEL: Record<MetricKey, string> = {
  sales: "売上高（決算書ベース）", operating: "会社の取り分（銀行ベース）", operatingProfit: "営業利益", netProfit: "当期純利益", cash: "期末の現金残高（銀行）",
};
const ORDER: MetricKey[] = ["sales", "operating", "operatingProfit", "netProfit", "cash"];
const BASIS: Record<PickupBasis, string> = {
  pace: "前年の売れ方", lastYear: "前年の稼働率", new: "開業後の実績", average: "全体の平均", idle: `${IDLE_DAYS}日以上予約なし`, none: "—",
};

/** ¥1,234万: a forecast does not deserve yen precision. */
const man = (v: number) => {
  const m = Math.round(v / 10_000);
  return `${m < 0 ? "−" : ""}¥${Math.abs(m).toLocaleString("ja-JP")}万`;
};
const z = (v: number) => (Math.round(v) === 0 ? "—" : yen(v));
const signedMan = (v: number) => (Math.round(v / 10_000) >= 0 ? `+${man(v)}` : man(v));

function missing(key: MetricKey, f: Forecast): string {
  if (key === "sales") return "予約と決算書が重なる年度がないため出せません";
  if (!f.metrics.operating) return "銀行データが足りないため出せません";
  if (key === "cash") return "銀行データに残高がないため出せません";
  return "銀行12か月分と決算書がそろう年度がないため出せません";
}

function State({ m }: { m: ForecastMonth }) {
  const past = m.onBooks === 0 && m.pickup === 0 && m.stayed > 0;
  const text = past ? (m.bankActual ? "実績" : "予約は実績・銀行は見込み") : m.stayed > 0 ? "途中" : "見込み";
  return <span className={`ml-2 inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-semibold ${past && m.bankActual ? "bg-ground text-subtle" : "bg-sea-50 text-sea-dark"}`}>{text}</span>;
}

export function LandingSection({ forecast: f, check, previous }: {
  forecast: Forecast;
  check: Backtest | null;
  /** Last fiscal year: 決算書 and full-year bank figures, when available. */
  previous: { statement: Statement | null; operating: number | null; cash: number | null };
}) {
  const prev: Record<MetricKey, number | null> = {
    sales: previous.statement?.pl.sales ?? null, operatingProfit: previous.statement?.pl.operatingProfit ?? null,
    netProfit: previous.statement?.pl.netProfit ?? null, operating: previous.operating, cash: previous.cash,
  };
  const op = f.metrics.operatingProfit;
  const ratio = f.salesRatios.at(-1);
  const added = f.rooms.filter((r) => r.previous == null), idle = f.rooms.filter((r) => r.basis === "idle");
  const sumOf = (l: ForecastRoom[], g: (r: ForecastRoom) => number) => l.reduce((a, r) => a + g(r), 0);
  const all = (r: ForecastRoom) => r.stayed + r.onBooks + r.pickup;
  return (
    <section className="rounded-xl border border-line bg-white px-6 py-5" aria-labelledby="landing">
      <h2 id="landing" className="text-lg font-bold">今期の着地見込み（{f.period ? `第${f.period}期・` : ""}{fyLabel(f.fy)}：{f.fy}年7月〜{f.fy + 1}年6月）</h2>
      <p className="mt-1 text-sm text-subtle">
        {f.asOf.replaceAll("-", "/")}時点。大きい数字が標準、下が控えめ〜強めの幅です。
        {f.bankThrough ? `銀行データは${monthJa(f.bankThrough)}分まで実績を使っています。` : "銀行データがまだありません。"}
      </p>
      <div className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3">
        {ORDER.map((k) => {
          const r = f.metrics[k], p = prev[k];
          const growth = r && p != null && p > 0 && k === "sales" ? pctChange(r.mid, p) : null;
          return (
            <div key={k} className="rounded-lg border border-line px-4 py-3">
              <div className="text-[13px] text-muted">{LABEL[k]}</div>
              {r ? (
                <>
                  <div className={`num mt-1 text-2xl font-bold ${r.mid < 0 ? "text-bad" : ""}`}>{man(r.mid)}</div>
                  <div className="num text-[13px] text-subtle">{man(r.low)} 〜 {man(r.high)}</div>
                  {p != null && (
                    <div className={`num mt-1 text-[13px] ${tone(r.mid - p)}`}>前期 {man(p)}（{signedMan(r.mid - p)}{growth != null && `・${signedPct(growth)}`}）</div>
                  )}
                </>
              ) : <div className="mt-1 text-[13px] text-muted">{missing(k, f)}</div>}
            </div>
          );
        })}
      </div>
      {op && op.low < 0 && op.high > 0 && (
        <p className="mt-3 rounded-lg bg-coral-50 px-3 py-2 text-sm text-coral-ink">営業利益は、黒字と赤字のどちらもありえる幅です。1つの数字ではなく幅で見てください。</p>
      )}

      <h3 className="mt-6 text-sm font-bold">月ごとの内訳（標準の場合）</h3>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[1180px] border-separate border-spacing-0 text-sm">
          <thead>
            <tr className="text-[13px] text-muted">
              <th className={th} />
              <th colSpan={4} scope="colgroup" className="border-b border-line px-3 py-1 text-center font-medium">予約の売上</th>
              <th colSpan={6} scope="colgroup" className="border-b border-l border-line px-3 py-1 text-center font-medium">銀行のお金の動き</th>
            </tr>
            <tr className="text-[13px] text-muted">
              {["月", "宿泊済み", "予約済み", "これからの見込み", "合計", "宿泊の入金", "オーナー支払い", "変動費", "人件費・固定費・その他", "会社の取り分", "月末残高"].map((h) => <th key={h} scope="col" className={th}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {f.months.map((m) => {
              const b = m.bank, est = m.bankActual ? "" : "bg-sea-50";
              return (
                <tr key={m.month}>
                  <th scope="row" className="whitespace-nowrap border-b border-line px-3 py-2 text-left font-semibold">{monthJa(m.month)}<State m={m} /></th>
                  <td className={td}>{z(m.stayed)}</td>
                  <td className={td}>{z(m.onBooks)}</td>
                  <td className={`${td} ${m.pickup > 0 ? "bg-sea-50" : ""}`}>{z(m.pickup)}</td>
                  <td className={`${td} font-semibold`}>{yen(m.stayed + m.onBooks + m.pickup)}</td>
                  {(b ? [b.revenue, -b.owner, -b.variable, -(b.payroll + b.fixed + b.other), b.operating, b.balance] : Array<null>(6).fill(null))
                    .map((v, i) => <td key={i} className={`${td} ${est} ${i === 4 ? "font-semibold" : ""} ${i === 4 && v != null && v < 0 ? "text-bad" : ""}`}>{yen(v)}</td>)}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-muted">色のついた欄が見込みです。予約の売上の合計は {man(f.bookingRevenue.mid)}（{man(f.bookingRevenue.low)} 〜 {man(f.bookingRevenue.high)}）。月末残高には借入の返済も入っています。</p>

      <h3 className="mt-6 text-sm font-bold">施設ごとの見込み（予約の売上・標準の場合）</h3>
      {added.length > 0 && (
        <p className="mt-1 text-sm text-subtle">前期の途中から後に増えた施設は{added.length}件で、今期の見込みは合計 {man(sumOf(added, all))} です。</p>
      )}
      {idle.length > 0 && (
        <p className="mt-2 rounded-lg bg-coral-50 px-3 py-2 text-sm text-coral-ink">
          {IDLE_DAYS}日以上宿泊がなく、これからの予約もない施設が{idle.length}件あります（{idle.map((r) => r.label).join("、")}）。閉じた施設とみなし、これからの見込みは0円にしています。営業中なら、Beds24との連携を確かめてください。
        </p>
      )}
      <div className="mt-2 max-h-[560px] overflow-auto">
        <table className="w-full min-w-[980px] border-separate border-spacing-0 text-sm">
          <thead className="sticky top-0 bg-white">
            <tr className="text-[13px] text-muted">
              {["施設", "宿泊済み", "予約済み", "これからの見込み", "今期の合計", "前期", "前期比", "見込みの根拠"].map((h) => <th key={h} scope="col" className={th}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {f.rooms.map((r) => {
              const g = r.previous ? pctChange(all(r), r.previous) : null;
              return (
                <tr key={r.roomId}>
                  <th scope="row" className="border-b border-line px-3 py-2 text-left font-semibold">
                    {r.label}
                    {r.previous == null && <span className="ml-2 inline-block whitespace-nowrap rounded bg-sea-50 px-1.5 py-0.5 text-[11px] font-semibold text-sea-dark">{r.start.slice(0, 7).replace("-", "/")}から</span>}
                  </th>
                  <td className={td}>{z(r.stayed)}</td>
                  <td className={td}>{z(r.onBooks)}</td>
                  <td className={`${td} ${r.pickup > 0 ? "bg-sea-50" : ""}`}>{z(r.pickup)}</td>
                  <td className={`${td} font-semibold`}>{z(all(r))}</td>
                  <td className={td}>{r.previous == null ? "—" : yen(r.previous)}</td>
                  <td className={`${td} ${tone(g)}`}>{signedPct(g)}</td>
                  <td className={`${td} ${r.basis === "idle" ? "text-bad" : "text-subtle"}`}>{BASIS[r.basis]}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-muted">「○○から」は、集計開始日（なければ最初の宿泊日）が前期の途中より後の施設です。前期は1年分そろわないため比べません。</p>

      <h3 className="mt-6 text-sm font-bold">答え合わせ（前期の同じ日に、同じ計算をしていたら）</h3>
      {check ? (
        <>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[640px] border-separate border-spacing-0 text-sm">
              <thead>
                <tr className="text-[13px] text-muted">{[`${fyLabel(check.fy)}`, "見込み", "幅", "実際", "ずれ（実際 − 見込み）"].map((h) => <th key={h} scope="col" className={th}>{h}</th>)}</tr>
              </thead>
              <tbody>
                {ORDER.flatMap((k) => check.rows.filter((r) => r.key === k)).map((r) => (
                  <tr key={r.key}>
                    <th scope="row" className="border-b border-line px-3 py-2 text-left font-semibold">{LABEL[r.key]}</th>
                    <td className={td}>{man(r.forecast.mid)}</td>
                    <td className={td}>{man(r.forecast.low)} 〜 {man(r.forecast.high)}</td>
                    <td className={td}>{man(r.actual)}</td>
                    <td className={td}>{signedMan(r.actual - r.forecast.mid)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-muted">
            {check.asOf.replaceAll("-", "/")}までにわかっていた情報だけで計算しています。今期の幅は、少なくともこのずれと同じだけ広げてあります。
            {!check.usedBookingDates && "前期の予約には予約日の記録が足りないため、その日の時点で入っていた予約の一部を使えていません。今期の見込みより不利な条件での答え合わせです。"}
          </p>
        </>
      ) : <p className="mt-2 text-sm text-subtle">前期の実績がそろっていないため、答え合わせはまだできません。幅は目安として見てください。</p>}

      <details className="mt-5 text-sm">
        <summary className="min-h-11 cursor-pointer py-2.5 font-semibold text-sea">計算のしかたと注意</summary>
        <ul className="flex list-disc flex-col gap-1.5 pl-5 leading-relaxed text-subtle">
          <li>これからの見込み：施設ごとに、空いている泊数のうち、前年は同じ日から後にどれだけ売れたかをあてはめます。予約日の記録が足りない施設は、前年の同じ月の稼働率を使います。1部屋だけでは振れが大きいため、全体の売れ方と混ぜています。単価は施設ごとの前年の単価に、直近6か月の伸び（前年もあった施設だけで計算）を反映します。</li>
          <li>新しい施設：前年の実績がないため、全体の売れ方に、その施設の直近の稼働の強さと単価、季節の動きを反映します。宿泊がまだ10泊に満たない施設は、全体の平均の単価を使います。</li>
          <li>控えめ・強め：これから入る予約が、標準より{pct(PICKUP_SPREAD, 0)}少ない・多い場合です。</li>
          <li>売上高：予約の売上に、過去の「決算書の売上高 ÷ 予約の売上」をかけます。
            {ratio ? `使った割合は ${pct(ratio.ratio)}（${fyLabel(ratio.fy)}）。年度ごとの割合：${f.salesRatios.map((r) => `${fyLabel(r.fy)} ${pct(r.ratio)}`).join("、")}。` : ""}</li>
          <li>銀行：入金・変動費は直近12か月の割合、オーナー支払いは2か月前に泊まった分の売上に対する割合（泊まった月の翌々月に払うため）、人件費・固定費・その他は直近6か月の平均、返済は直近6か月の中央の値を使います。</li>
          <li>営業利益：会社の取り分のうちオーナー支払いを「払った月」から「泊まった月」に数え直し、過去の決算書との差の平均を足します。
            {f.adjustments.length > 0 && `売上高に対する差：${f.adjustments.map((a) => `${fyLabel(a.fy)} ${signedPct(a.rate)}`).join("、")}。`}</li>
          <li>当期純利益：営業外の損益は過去の平均、税金は均等割7万円に、繰越損失を超えた利益の30%を足した目安です。</li>
          <li>入っていないもの：決算での調整、臨時の賞与や修繕、集計開始日を入れていない、これから開く施設、借入の予定。いま入っている予約がこれからキャンセルされる分も差し引いていません。</li>
        </ul>
      </details>
    </section>
  );
}
