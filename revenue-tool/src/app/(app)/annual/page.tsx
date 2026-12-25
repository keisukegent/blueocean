import Link from "next/link";
import { getDataset } from "@/lib/data";
import { fyLabel, monthOf, todayJST } from "@/lib/dates";
import { annualBookings, annualFinance, type AnnualBookingYear } from "@/lib/annual";
import { monthlyFinance } from "@/lib/finance";
import { getFinance, getStatements, groupResolver } from "@/lib/finance-data";
import { forecastWithCheck } from "@/lib/forecast";
import { LandingSection } from "./Landing";
import { StatementsSection } from "./Statements";
import { AnnualCashBars, BalanceTrend, UsageStack } from "@/components/finance-charts";
import { pct, signedPct, signedPt, tone, yen } from "@/lib/format";
import { expandNights, mergeSources, pctChange, type RoomMetrics } from "@/lib/metrics";

const METRICS = {
  revenue: { label: "売上", get: (r: RoomMetrics) => r.revenue, fmt: yen },
  occupancy: { label: "稼働率", get: (r: RoomMetrics) => r.occupancy, fmt: (v: number | null) => pct(v) },
  adr: { label: "ADR（平均単価）", get: (r: RoomMetrics) => r.adr, fmt: yen },
  revpar: { label: "RevPAR", get: (r: RoomMetrics) => r.revpar, fmt: yen },
} as const;
type MetricKey = keyof typeof METRICS;

const th = "border-b border-line px-3 py-2.5 text-right font-medium first:text-left";
const td = "num border-b border-line px-3 py-2 text-right";

function yearHead(y: AnnualBookingYear) {
  return (
    <>
      {fyLabel(y.fy)}
      {y.inProgress && <span className="block text-[11px] font-normal text-muted">途中（〜{Number(y.to.slice(5, 7))}/{Number(y.to.slice(8, 10))}）</span>}
      {y.partial && <span className="block text-[11px] font-normal text-muted">一部のみ</span>}
    </>
  );
}

export default async function AnnualPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const metric: MetricKey = typeof sp.metric === "string" && sp.metric in METRICS ? (sp.metric as MetricKey) : "revenue";
  const today = todayJST();
  const [ds, fin, statements] = await Promise.all([getDataset(), getFinance(), getStatements()]);
  const nights = expandNights(mergeSources(ds.bookings));
  const years = annualBookings(ds, nights, today);
  const thisMonth = monthOf(today);
  const finMonths = monthlyFinance(fin.rows, groupResolver(fin.saved));
  const finYears = annualFinance(finMonths.filter((m) => m.month < thisMonth));
  const landing = forecastWithCheck({ ds, bank: finMonths, statements, today });
  const lastBank = landing && finYears.find((y) => y.fy === landing.forecast.fy - 1 && y.months === 12);

  // Facility table: latest complete year decides the order.
  const complete = years.filter((y) => !y.inProgress);
  const latest = complete.at(-1) ?? years.at(-1);
  const prevOfLatest = latest ? years[years.indexOf(latest) - 1] : undefined;
  const byYear = years.map((y) => new Map(y.metrics.rooms.map((r) => [r.roomId, r])));
  const order = [...ds.rooms].sort((a, b) => {
    const m = latest ? byYear[years.indexOf(latest)] : new Map();
    return (m.get(b.id)?.revenue ?? -1) - (m.get(a.id)?.revenue ?? -1);
  });
  const M = METRICS[metric];
  const maxRev = Math.max(1, ...years.map((y) => y.metrics.total.revenue));

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-bold">年度推移</h1>
          <p className="mt-1 text-sm text-muted">決算年度（7月〜翌6月）ごとの推移です。今の年度は今日までの分を、前年度の同じ期間と比べます。</p>
        </div>
        <a href="/api/export" className="flex h-11 items-center rounded-lg border border-line-strong bg-white px-4 text-sm font-semibold">Excelで出力</a>
      </div>

      {landing && (
        <LandingSection {...landing} previous={{
          statement: statements.find((s) => s.fy === landing.forecast.fy - 1) ?? null,
          operating: lastBank?.operating ?? null, cash: lastBank?.endBalance ?? null,
        }} />
      )}

      {years.length === 0 ? (
        <p className="rounded-xl border border-line bg-white px-6 py-5 text-sm">予約データがまだありません。</p>
      ) : (
        <section className="rounded-xl border border-line bg-white px-6 py-5">
          <h2 className="text-lg font-bold">会社全体（予約データ）</h2>
          <figure className="m-0 mt-4 overflow-x-auto">
            <svg viewBox="0 0 800 200" className="h-auto w-full min-w-[560px] max-w-[800px]" role="img"
              aria-label={`年度ごとの売上。${years.map((y) => `${fyLabel(y.fy)} ${yen(y.metrics.total.revenue)}`).join("、")}`}>
              {years.map((y, i) => {
                const w = 800 / years.length, bw = Math.min(110, w * 0.6);
                const h = (y.metrics.total.revenue / maxRev) * 140;
                const x = i * w + (w - bw) / 2;
                return (
                  <g key={y.fy}>
                    <rect x={x} y={160 - h} width={bw} height={Math.max(h, 1)} rx={4} fill={y.inProgress || y.partial ? "#9cc3d3" : "#0a5c7a"}>
                      <title>{`${fyLabel(y.fy)} ${yen(y.metrics.total.revenue)}${y.inProgress ? "（途中）" : ""}`}</title>
                    </rect>
                    <text x={x + bw / 2} y={152 - h} fontSize={13} fontWeight={700} fill="#0e1a2b" textAnchor="middle">{axisYen(y.metrics.total.revenue)}</text>
                    <text x={x + bw / 2} y={182} fontSize={13} fill="#5b6778" textAnchor="middle">{fyLabel(y.fy)}{y.inProgress ? "（途中）" : ""}</text>
                  </g>
                );
              })}
            </svg>
          </figure>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[860px] border-separate border-spacing-0 text-sm">
              <thead>
                <tr className="text-[13px] text-muted">
                  {["年度", "売上", "前年比", "販売泊数", "稼働率", "前年差", "ADR", "前年比", "RevPAR", "サイト手数料"].map((h, i) => <th key={i} scope="col" className={th}>{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {[...years].reverse().map((y) => {
                  const t = y.metrics.total, p = y.prev?.total;
                  const rg = pctChange(t.revenue, p?.revenue ?? null), ag = pctChange(t.adr, p?.adr ?? null);
                  const og = t.occupancy != null && p?.occupancy != null ? t.occupancy - p.occupancy : null;
                  return (
                    <tr key={y.fy}>
                      <th scope="row" className="border-b border-line px-3 py-2 text-left font-semibold">{yearHead(y)}</th>
                      <td className={`${td} font-semibold`}>{yen(t.revenue)}</td>
                      <td className={`${td} ${tone(rg)}`}>{signedPct(rg)}</td>
                      <td className={td}>{t.soldNights.toLocaleString()}</td>
                      <td className={td}>{pct(t.occupancy)}</td>
                      <td className={`${td} ${tone(og)}`}>{signedPt(t.occupancy, p?.occupancy)}</td>
                      <td className={td}>{yen(t.adr)}</td>
                      <td className={`${td} ${tone(ag)}`}>{signedPct(ag)}</td>
                      <td className={td}>{yen(t.revpar)}</td>
                      <td className={td}>{yen(t.fee)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-muted">途中の年度の前年比は、前年度の同じ期間（7/1〜同じ日付）との比較です。</p>
        </section>
      )}

      <section className="rounded-xl border border-line bg-white px-6 py-5">
        <h2 className="text-lg font-bold">お金の動き（銀行）</h2>
        {finYears.length === 0 ? (
          <p className="mt-2 text-sm text-subtle">銀行データがまだありません。<Link href="/finance" className="font-semibold text-sea underline">経営・試算</Link>から取り込んでください。</p>
        ) : (
          <>
          <div className="mt-4 grid gap-6">
            <div>
              <h3 className="mb-1 text-sm font-bold">宿泊の入金と会社の取り分</h3>
              <AnnualCashBars years={finYears} />
            </div>
            <div className="grid gap-6">
              <div className="min-w-0">
                <h3 className="mb-1 text-sm font-bold">入金の使い道（入金を100%として）</h3>
                <UsageStack years={finYears} />
                {finYears.some((y) => y.fy <= 2019) && (
                  <p className="mt-1 text-xs text-muted">2019年度以前は分類が少ないため「その他」が大きく出ます。</p>
                )}
              </div>
              <div className="min-w-0">
                <h3 className="mb-1 text-sm font-bold">年度末の残高</h3>
                <BalanceTrend points={finYears.filter((y) => y.endBalance != null).map((y) => ({ label: `${String(y.fy).slice(2)}年度`, title: fyLabel(y.fy), value: y.endBalance! }))} />
              </div>
            </div>
          </div>
          <div className="mt-6 overflow-x-auto">
            <table className="w-full min-w-[960px] border-separate border-spacing-0 text-sm">
              <thead>
                <tr className="text-[13px] text-muted">
                  {["年度", "宿泊の入金", "オーナー支払い", "変動費", "人件費", "固定費", "その他", "会社の取り分", "取り分率", "前年比", "借入・返済", "年度末残高"].map((h) => <th key={h} scope="col" className={th}>{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {[...finYears].reverse().map((y, i, arr) => {
                  const prev = arr[i + 1];
                  const g = prev && prev.months === 12 && y.months === 12 ? pctChange(y.operating, prev.operating) : null;
                  return (
                    <tr key={y.fy}>
                      <th scope="row" className="border-b border-line px-3 py-2 text-left font-semibold">
                        {fyLabel(y.fy)}
                        {y.months < 12 && <span className="block text-[11px] font-normal text-muted">{y.months}か月分</span>}
                      </th>
                      <td className={td}>{yen(y.net.revenue)}</td>
                      <td className={td}>{yen(-y.net.owner)}</td>
                      <td className={td}>{yen(-y.net.variable)}</td>
                      <td className={td}>{yen(-y.net.payroll)}</td>
                      <td className={td}>{yen(-y.net.fixed)}</td>
                      <td className={td}>{yen(-y.net.other)}</td>
                      <td className={`${td} font-semibold ${y.operating < 0 ? "text-bad" : ""}`}>{yen(y.operating)}</td>
                      <td className={td}>{y.net.revenue > 0 ? pct(y.operating / y.net.revenue) : "—"}</td>
                      <td className={`${td} ${tone(g)}`}>{signedPct(g)}</td>
                      <td className={td}>{yen(y.net.loan)}</td>
                      <td className={td}>{yen(y.endBalance)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-muted">前年比は12か月そろった年度どうしだけ出します。銀行は入金された月で数えるので、予約の売上とは時期がずれます。</p>
          </div>
          </>
        )}
      </section>

      <StatementsSection list={statements} bankEnd={new Map(finYears.map((y) => [y.fy, y.endBalance]))} />

      {years.length > 0 && (
        <section className="rounded-xl border border-line bg-white px-6 py-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-bold">施設ごとの推移</h2>
            <nav aria-label="指標" className="flex flex-wrap gap-1">
              {(Object.keys(METRICS) as MetricKey[]).map((k) => (
                <Link key={k} href={`/annual?metric=${k}`} aria-current={k === metric ? "page" : undefined}
                  className={`flex h-11 items-center rounded-lg px-3 text-sm font-semibold ${k === metric ? "bg-sea text-white" : "border border-line-strong bg-white text-subtle"}`}>
                  {METRICS[k].label}
                </Link>
              ))}
            </nav>
          </div>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[900px] border-separate border-spacing-0 text-sm">
              <thead>
                <tr className="text-[13px] text-muted">
                  <th scope="col" className={th}>施設</th>
                  {years.map((y) => <th key={y.fy} scope="col" className={th}>{yearHead(y)}</th>)}
                  <th scope="col" className={th}>{latest && prevOfLatest ? `${fyLabel(latest.fy)}の前年比` : "前年比"}</th>
                  <th scope="col" className={th}>推移</th>
                </tr>
              </thead>
              <tbody>
                {order.map((room) => {
                  const vals = years.map((_, i) => { const r = byYear[i].get(room.id); return r ? M.get(r) : null; });
                  if (vals.every((v) => v == null)) return null;
                  const li = latest ? years.indexOf(latest) : -1;
                  const cur = li >= 0 ? vals[li] : null, prev = li > 0 && !years[li - 1].partial ? vals[li - 1] : null;
                  const change = metric === "occupancy"
                    ? (cur != null && prev != null ? cur - prev : null)
                    : pctChange(cur, prev);
                  return (
                    <tr key={room.id}>
                      <th scope="row" className="border-b border-line px-3 py-2 text-left font-semibold">{room.label}</th>
                      {vals.map((v, i) => <td key={years[i].fy} className={`${td} ${years[i].inProgress ? "text-subtle" : ""}`}>{v == null ? "—" : M.fmt(v)}</td>)}
                      <td className={`${td} ${tone(change)}`}>
                        {metric === "occupancy" ? signedPt(cur, prev) : signedPct(change)}
                      </td>
                      <td className="border-b border-line px-3 py-2"><Spark values={vals.slice(0, li + 1).map((v, i) => (years[i].partial ? null : v))} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-muted">並び順は{latest ? fyLabel(latest.fy) : "最新年度"}の売上順。「—」はその年度に営業していない施設です。推移の線は、1年分そろった年度だけで描きます。「一部のみ」の年度とは前年比を出しません。</p>
        </section>
      )}
    </div>
  );
}

function Spark({ values }: { values: (number | null)[] }) {
  const pts = values.map((v, i) => (v == null ? null : { i, v })).filter((p): p is { i: number; v: number } => p != null);
  if (pts.length < 2) return <span className="text-xs text-muted">—</span>;
  const lo = Math.min(...pts.map((p) => p.v)), hi = Math.max(...pts.map((p) => p.v));
  const W = 80, H = 24;
  const x = (i: number) => (i / Math.max(1, values.length - 1)) * (W - 6) + 3;
  const y = (v: number) => (hi === lo ? H / 2 : H - 3 - ((v - lo) / (hi - lo)) * (H - 6));
  const last = pts.at(-1)!;
  return (
    <svg width={W} height={H} aria-hidden="true">
      <polyline points={pts.map((p) => `${x(p.i)},${y(p.v)}`).join(" ")} fill="none" stroke="#0a5c7a" strokeWidth={2} />
      <circle cx={x(last.i)} cy={y(last.v)} r={3} fill="#0a5c7a" />
    </svg>
  );
}

function axisYen(v: number): string {
  if (v >= 100_000_000) return `¥${+(v / 100_000_000).toFixed(2)}億`;
  if (v >= 10_000) return `¥${Math.round(v / 10_000).toLocaleString()}万`;
  return yen(v);
}
