"use client";
import { useMemo, useState } from "react";
import { simulate, type FinanceBase } from "@/lib/finance";
import { monthJa, yen } from "@/lib/format";

interface Props {
  base: FinanceBase;
  baseOccupancy: number;
  seasonal: number[];
  medianRoomRevenue: number;
  start: string;
}

const MONTHS = 24;
const offsetOptions = Array.from({ length: 13 }, (_, i) => i);

function Num({ label, value, onChange, step = 1, suffix, min }: {
  label: string; value: number; onChange: (v: number) => void; step?: number; suffix?: string; min?: number;
}) {
  return (
    <label className="flex flex-col gap-1 text-[13px] text-subtle">
      {label}
      <span className="flex items-center gap-1.5">
        <input type="number" inputMode="decimal" value={Number.isFinite(value) ? value : 0} step={step} min={min}
          onChange={(e) => onChange(e.target.value === "" ? 0 : Number(e.target.value))}
          className="num h-11 w-full min-w-0 rounded-lg border border-line-strong px-2 text-right text-sm text-ink" />
        {suffix && <span className="shrink-0 text-muted">{suffix}</span>}
      </span>
    </label>
  );
}

function Offset({ label, value, onChange, start }: { label: string; value: number; onChange: (v: number) => void; start: string }) {
  const months = offsetOptions.map((i) => {
    const [y, m] = start.split("-").map(Number);
    const d = new Date(Date.UTC(y, m - 1 + i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
  return (
    <label className="flex flex-col gap-1 text-[13px] text-subtle">
      {label}
      <select value={value} onChange={(e) => onChange(Number(e.target.value))}
        className="h-11 rounded-lg border border-line-strong bg-white px-2 text-sm text-ink">
        {months.map((m, i) => <option key={m} value={i}>{monthJa(m)}</option>)}
      </select>
    </label>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-3 rounded-lg border border-line px-4 pb-4 pt-2">
      <legend className="px-1 text-sm font-bold">{title}</legend>
      <div className="grid grid-cols-2 gap-3">{children}</div>
    </fieldset>
  );
}

export function Simulator({ base, baseOccupancy, seasonal, medianRoomRevenue, start }: Props) {
  const [hire, setHire] = useState({ count: 0, salary: 250_000, offset: 1 });
  const [socialPct, setSocialPct] = useState(15);
  const [rooms, setRooms] = useState({ count: 0, revenue: Math.round(medianRoomRevenue / 10_000) * 10_000, offset: 2 });
  const [inv, setInv] = useState({ initial: 0, loan: 0, rate: 2, years: 7, offset: 1 });
  const [pricePct, setPricePct] = useState(0);
  const [occPt, setOccPt] = useState(0);

  const res = useMemo(() => simulate(base, {
    start, months: MONTHS,
    hires: [{ count: hire.count, monthlySalary: hire.salary, startOffset: hire.offset }],
    socialRate: socialPct / 100,
    newRooms: { count: rooms.count, monthlyRevenue: rooms.revenue, startOffset: rooms.offset },
    investment: { initial: inv.initial, loan: inv.loan, ratePct: inv.rate, years: inv.years, startOffset: inv.offset },
    pricePct, occupancyPt: occPt, baseOccupancy, seasonal,
  }), [base, start, hire, socialPct, rooms, inv, pricePct, occPt, baseOccupancy, seasonal]);

  const diff = res.totalProfit - res.totalBaseProfit;
  const ownerRate = base.revenue > 0 ? base.owner / base.revenue : 0;
  const baseMonthly = base.revenue - base.owner - base.variable - base.payroll - base.fixed - base.other - base.loan;
  const defaults = { rooms: Math.round(medianRoomRevenue / 10_000) * 10_000 };
  const reset = () => {
    setHire({ count: 0, salary: 250_000, offset: 1 });
    setSocialPct(15);
    setRooms({ count: 0, revenue: defaults.rooms, offset: 2 });
    setInv({ initial: 0, loan: 0, rate: 2, years: 7, offset: 1 });
    setPricePct(0);
    setOccPt(0);
  };
  const presets: { label: string; apply: () => void }[] = [
    { label: "1人採用（月給25万円）", apply: () => { reset(); setHire({ count: 1, salary: 250_000, offset: 1 }); } },
    { label: "管理物件を3件増やす", apply: () => { reset(); setRooms({ count: 3, revenue: defaults.rooms, offset: 2 }); } },
    { label: "単価を5%上げる", apply: () => { reset(); setPricePct(5); } },
    { label: "物件を1,000万円で取得（借入800万円）", apply: () => { reset(); setInv({ initial: 10_000_000, loan: 8_000_000, rate: 2, years: 10, offset: 1 }); setRooms({ count: 1, revenue: defaults.rooms, offset: 2 }); } },
  ];
  const baseRows: [string, number][] = [
    ["宿泊の入金", base.revenue],
    [`オーナー支払い（入金の${Math.round(ownerRate * 100)}%）`, -base.owner],
    ["変動費（清掃など）", -base.variable],
    ["人件費", -base.payroll],
    ["固定費", -base.fixed],
    ["その他（未設定）", -base.other],
    ["借入の返済", -base.loan],
  ];

  return (
    <section className="flex flex-col gap-5 rounded-xl border border-line bg-white px-6 py-5">
      <div>
        <h2 className="text-lg font-bold">シミュレーション（今後24か月）</h2>
        <ol className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-3 text-sm">
          {[
            ["何も入れない状態が「今のまま」", "下の「今のまま続けた場合」の毎月の数字が、24か月続くとして計算します（入金は季節の波で増減）。"],
            ["試したいことだけ数字を入れる", "例のボタンを押すか、採用・物件・投資・単価の欄に数字を入れます。入れた分だけが変わります。"],
            ["結果を「今のまま」と比べる", "24か月の取り分の差、残高が一番少ない月、グラフの2本の線で比べます。"],
          ].map(([t, d], i) => (
            <li key={t} className="flex gap-3 rounded-lg bg-ground px-4 py-3">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-sea text-sm font-bold text-white">{i + 1}</span>
              <span><span className="font-semibold">{t}</span><span className="mt-0.5 block text-subtle">{d}</span></span>
            </li>
          ))}
        </ol>
      </div>

      <div className="rounded-lg border border-line px-4 py-3">
        <h3 className="text-sm font-bold">今のまま続けた場合（1か月の平均）</h3>
        <p className="mt-0.5 text-[13px] text-muted">{base.months.map(monthJa).join("・")}の銀行の平均です。途中までしかない月は入れていません。</p>
        <table className="mt-2 w-full max-w-[560px] text-sm">
          <tbody>
            {baseRows.map(([label, v]) => (
              <tr key={label}>
                <th scope="row" className="py-1 text-left font-normal text-subtle">{label}</th>
                <td className="num py-1 text-right">{yen(v)}</td>
              </tr>
            ))}
            <tr className="border-t border-line">
              <th scope="row" className="pt-2 text-left font-bold">毎月の取り分（返済のあと）</th>
              <td className={`num pt-2 text-right font-bold ${baseMonthly < 0 ? "text-bad" : ""}`}>{yen(baseMonthly)}</td>
            </tr>
          </tbody>
        </table>
        {base.revenue > 0 && base.other > base.revenue * 0.05 && (
          <p className="mt-2 rounded-lg bg-coral-50 px-3 py-2 text-[13px] text-coral-ink">
            「その他（未設定）」が大きめです。下の「分類のまとまり」で割り当てを見直すと、試算が正確になります。
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold">例で試す：</span>
        {presets.map((p) => (
          <button key={p.label} type="button" onClick={p.apply}
            className="h-11 rounded-lg border border-sea-border bg-sea-50 px-3 text-sm font-semibold text-sea-dark">{p.label}</button>
        ))}
        <button type="button" onClick={reset} className="h-11 rounded-lg border border-line-strong bg-white px-3 text-sm">リセット</button>
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(280px,1fr))] gap-4">
        <Card title="採用">
          <Num label="人数" value={hire.count} min={0} onChange={(v) => setHire({ ...hire, count: v })} suffix="人" />
          <Num label="1人の月給" value={hire.salary} step={10_000} min={0} onChange={(v) => setHire({ ...hire, salary: v })} suffix="円" />
          <Offset label="入社月" value={hire.offset} start={start} onChange={(v) => setHire({ ...hire, offset: v })} />
          <Num label="会社負担の社会保険" value={socialPct} min={0} onChange={setSocialPct} suffix="%" />
        </Card>
        <Card title="管理物件を増やす">
          <Num label="件数" value={rooms.count} min={0} onChange={(v) => setRooms({ ...rooms, count: v })} suffix="件" />
          <Num label="1件の月売上（予約）" value={rooms.revenue} step={10_000} min={0} onChange={(v) => setRooms({ ...rooms, revenue: v })} suffix="円" />
          <Offset label="開始月" value={rooms.offset} start={start} onChange={(v) => setRooms({ ...rooms, offset: v })} />
          <p className="self-end text-xs text-muted">初期値は今の施設の中央値です</p>
        </Card>
        <Card title="物件の取得・設備投資">
          <Num label="初期費用" value={inv.initial} step={100_000} min={0} onChange={(v) => setInv({ ...inv, initial: v })} suffix="円" />
          <Num label="うち借入" value={inv.loan} step={100_000} min={0} onChange={(v) => setInv({ ...inv, loan: v })} suffix="円" />
          <Num label="金利（年）" value={inv.rate} step={0.1} min={0} onChange={(v) => setInv({ ...inv, rate: v })} suffix="%" />
          <Num label="返済年数" value={inv.years} min={1} onChange={(v) => setInv({ ...inv, years: v })} suffix="年" />
          <Offset label="支払い月" value={inv.offset} start={start} onChange={(v) => setInv({ ...inv, offset: v })} />
          <p className="self-end text-xs text-muted">増える売上は「管理物件を増やす」に入れてください</p>
        </Card>
        <Card title="単価・稼働の変化">
          <Num label="単価" value={pricePct} step={1} onChange={setPricePct} suffix="%" />
          <Num label="稼働率" value={occPt} step={1} onChange={setOccPt} suffix="pt" />
          <p className="col-span-2 text-xs text-muted">今の稼働率は {Math.round(baseOccupancy * 1000) / 10}% です</p>
        </Card>
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3" aria-live="polite">
        {[
          { label: "24か月の取り分：今のままとの差", value: `${diff > 0 ? "+" : ""}${yen(diff)}`, sub: `今のまま ${yen(res.totalBaseProfit)} → この試算 ${yen(res.totalProfit)}`, bad: diff < 0 },
          { label: "残高が最も少ない月", value: yen(res.lowest.balance), sub: monthJa(res.lowest.month), bad: res.lowest.balance < 0 },
          { label: "投資の回収", value: inv.initial > 0 ? (res.payback ? monthJa(res.payback) : "24か月以内に回収できません") : "—", bad: inv.initial > 0 && !res.payback },
          { label: "毎月の返済額（新しい借入）", value: res.monthlyLoanPayment ? yen(res.monthlyLoanPayment) : "—" },
        ].map((k) => (
          <div key={k.label} className="rounded-lg bg-ground px-4 py-3">
            <div className="text-[13px] text-muted">{k.label}</div>
            <div className={`num mt-1 text-xl font-bold ${k.bad ? "text-bad" : ""}`}>{k.value}</div>
            {k.sub && <div className="mt-0.5 text-[13px] text-subtle">{k.sub}</div>}
          </div>
        ))}
      </div>

      <BalanceChart rows={res.rows} />

      <details className="text-sm">
        <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-sea">月ごとの表を見る</summary>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-separate border-spacing-0">
            <thead>
              <tr className="text-[13px] text-muted">
                {["月", "宿泊の入金", "出ていくお金", "会社の取り分", "今のまま", "月末残高"].map((h) => (
                  <th key={h} scope="col" className="border-b border-line px-3 py-2 text-right font-medium first:text-left">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {res.rows.map((r) => (
                <tr key={r.month}>
                  <th scope="row" className="border-b border-line px-3 py-1.5 text-left font-semibold">{monthJa(r.month)}</th>
                  <td className="num border-b border-line px-3 py-1.5 text-right">{yen(r.revenue)}</td>
                  <td className="num border-b border-line px-3 py-1.5 text-right">{yen(r.costs)}</td>
                  <td className={`num border-b border-line px-3 py-1.5 text-right ${r.profit < 0 ? "text-bad" : ""}`}>{yen(r.profit)}</td>
                  <td className="num border-b border-line px-3 py-1.5 text-right text-muted">{yen(r.baseProfit)}</td>
                  <td className={`num border-b border-line px-3 py-1.5 text-right ${r.balance < 0 ? "text-bad" : ""}`}>{yen(r.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

function BalanceChart({ rows }: { rows: { month: string; balance: number; baseBalance: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 800, H = 220;
  const vals = rows.flatMap((r) => [r.balance, r.baseBalance]);
  const lo = Math.min(0, ...vals), hi = Math.max(1_000_000, ...vals);
  const step = niceStep((hi - lo) / 4);
  const bottom = Math.floor(lo / step) * step, top = Math.ceil(hi / step) * step;
  const x = (i: number) => (i * W) / Math.max(1, rows.length - 1);
  const y = (v: number) => H - ((v - bottom) / (top - bottom)) * H;
  const ticks = Array.from({ length: Math.round((top - bottom) / step) + 1 }, (_, i) => bottom + i * step);
  const line = (f: (r: (typeof rows)[number]) => number) => rows.map((r, i) => `${x(i)},${y(f(r))}`).join(" ");
  const last = rows.at(-1)!;
  const h = hover != null ? rows[hover] : null;
  return (
    <figure className="m-0">
      <figcaption className="mb-2 flex flex-wrap items-center gap-4 text-[13px] text-muted">
        <span className="font-semibold text-ink">月末残高の見通し</span>
        <span className="flex items-center gap-1.5"><span className="h-[3px] w-4 bg-sea" />この試算</span>
        <span className="flex items-center gap-1.5"><span className="h-0 w-4 border-t-2 border-dashed border-[#8a96a6]" />今のまま</span>
      </figcaption>
      <div className="relative">
        <svg viewBox="-72 -14 944 264" className="h-auto w-full" role="img"
          aria-label={`月末残高の見通し。${monthJa(last.month)}はこの試算で${yen(last.balance)}、今のままは${yen(last.baseBalance)}`}
          onMouseLeave={() => setHover(null)}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={0} x2={W} y1={y(t)} y2={y(t)} stroke={t === 0 ? "#8a96a6" : "#e2e7ed"} />
              <text x={-8} y={y(t) + 4} fontSize={12} fill="#5b6778" textAnchor="end">{axisYen(t)}</text>
            </g>
          ))}
          {rows.map((r, i) => (i % 3 === 0 ? (
            <text key={r.month} x={x(i)} y={H + 24} fontSize={12} fill="#5b6778" textAnchor="middle">
              {r.month.endsWith("-01") || i === 0 ? `${r.month.slice(2, 4)}年${Number(r.month.slice(5))}月` : `${Number(r.month.slice(5))}月`}
            </text>
          ) : null))}
          <polyline points={line((r) => r.baseBalance)} fill="none" stroke="#8a96a6" strokeWidth={2} strokeDasharray="6 5" />
          <polyline points={line((r) => r.balance)} fill="none" stroke="#0a5c7a" strokeWidth={2.5} />
          {hover != null && (
            <>
              <line x1={x(hover)} x2={x(hover)} y1={0} y2={H} stroke="#cbd3dc" />
              <circle cx={x(hover)} cy={y(rows[hover].baseBalance)} r={4} fill="#8a96a6" stroke="#fff" strokeWidth={2} />
              <circle cx={x(hover)} cy={y(rows[hover].balance)} r={5} fill="#0a5c7a" stroke="#fff" strokeWidth={2} />
            </>
          )}
          {rows.map((r, i) => (
            <rect key={r.month} x={x(i) - W / rows.length / 2} y={0} width={W / rows.length} height={H} fill="transparent"
              onMouseEnter={() => setHover(i)} />
          ))}
        </svg>
        {h && hover != null && (
          <div className="pointer-events-none absolute top-0 rounded-lg border border-line bg-white px-3 py-2 text-[13px] shadow-sm"
            style={{ left: `${Math.min(80, (hover / rows.length) * 100 + 4)}%` }}>
            <div className="font-semibold">{monthJa(h.month)}</div>
            <div>この試算 <span className="num font-semibold">{yen(h.balance)}</span></div>
            <div className="text-muted">今のまま <span className="num">{yen(h.baseBalance)}</span></div>
          </div>
        )}
      </div>
    </figure>
  );
}

function axisYen(v: number): string {
  const a = Math.abs(v);
  if (a >= 1_000_000) return `¥${+(v / 1_000_000).toFixed(1)}M`;
  if (a >= 1000) return `¥${+(v / 1000).toFixed(0)}k`;
  return `¥${v}`;
}

function niceStep(raw: number): number {
  const p = 10 ** Math.floor(Math.log10(Math.max(raw, 1)));
  const n = raw / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}
