import { MonthlyOperatingBars } from "@/components/finance-charts";
import { getDataset } from "@/lib/data";
import { addMonths, monthOf, todayJST } from "@/lib/dates";
import { isDemo } from "@/lib/env";
import { GROUP_LABEL, baseFrom, monthlyFinance, type BankGroup } from "@/lib/finance";
import { getFinance, groupResolver } from "@/lib/finance-data";
import { monthJa, pct, yen } from "@/lib/format";
import { computeMonth, expandNights, mergeSources } from "@/lib/metrics";
import { BankGroupRow, BankUploadForm } from "./forms";
import { StatementImport } from "./StatementImport";
import { Simulator } from "./Simulator";

const COST_ROWS: { key: BankGroup; label: string }[] = [
  { key: "owner", label: "オーナー支払い" },
  { key: "variable", label: "変動費" },
  { key: "payroll", label: "人件費" },
  { key: "fixed", label: "固定費" },
  { key: "other", label: "その他" },
];

export default async function FinancePage() {
  const demo = isDemo();
  const [fin, ds] = await Promise.all([getFinance(), getDataset()]);
  const groupOf = groupResolver(fin.saved);
  const thisMonth = monthOf(todayJST());
  const all = monthlyFinance(fin.rows, groupOf);
  const past = all.filter((m) => m.month < thisMonth);
  const months = past.slice(-12);
  const base = baseFrom(all, 6);

  const nights = expandNights(mergeSources(ds.bookings));
  const bookingRev = new Map(months.map((m) => [m.month, computeMonth(ds, m.month, nights).total]));

  // Seasonality of booking revenue over the last 12 complete months (average = 1).
  const last12 = Array.from({ length: 12 }, (_, i) => addMonths(thisMonth, -12 + i));
  const rev12 = last12.map((m) => computeMonth(ds, m, nights).total.revenue);
  const avg12 = rev12.reduce((a, b) => a + b, 0) / 12;
  const seasonal = Array.from({ length: 12 }, (_, cal) => {
    const i = last12.findIndex((m) => Number(m.slice(5, 7)) === cal + 1);
    return avg12 > 0 && rev12[i] > 0 ? rev12[i] / avg12 : 1;
  });
  const baseMonths = base?.months ?? [];
  const baseSeason = baseMonths.length ? baseMonths.reduce((s, m) => s + seasonal[Number(m.slice(5, 7)) - 1], 0) / baseMonths.length : 1;
  const recent = last12.slice(-3).map((m) => computeMonth(ds, m, nights));
  const occs = recent.map((r) => r.total.occupancy).filter((o): o is number => o != null);
  const baseOccupancy = occs.length ? occs.reduce((a, b) => a + b, 0) / occs.length : 0.6;
  const perRoom = recent.flatMap((r) => r.rooms.map((x) => x.revenue)).filter((v) => v > 0).sort((a, b) => a - b);
  const medianRoomRevenue = perRoom.length ? perRoom[Math.floor(perRoom.length / 2)] : 300_000;

  // Category table.
  const cats = new Map<string, { count: number; in: number; out: number }>();
  for (const r of fin.rows) {
    const c = cats.get(r.category) ?? { count: 0, in: 0, out: 0 };
    c.count++;
    c[r.direction] += r.amount;
    cats.set(r.category, c);
  }
  const catRows = [...cats.entries()].sort((a, b) => b[1].in + b[1].out - (a[1].in + a[1].out));
  const blank = cats.get("")?.count ?? 0;
  const latest = [...months].reverse().find((m) => m.complete);
  const firstMonth = all[0]?.month;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-[28px] font-bold">経営・試算</h1>
        <p className="mt-1 text-sm text-muted">
          銀行の入出金から会社の実際のお金の動きを月ごとに見て、採用・物件追加・投資・値上げを試算します。
          {firstMonth ? `読み込み済み：${fin.rows.length.toLocaleString()}行（${monthJa(firstMonth)}〜）` : "まだ銀行データがありません。下の「銀行データの取り込み」から入れてください。"}
          {demo && "（デモデータ）"}
        </p>
      </div>

      {latest && base && (
        <>
          <section className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-4" aria-label={`${monthJa(latest.month)}の主要指標`}>
            {[
              { label: `宿泊の入金（${monthJa(latest.month)}）`, value: yen(latest.net.revenue) },
              { label: "会社の取り分", value: yen(latest.operating), sub: latest.net.revenue > 0 ? `入金の ${pct(latest.operating / latest.net.revenue)}` : undefined, bad: latest.operating < 0 },
              { label: "月末の残高", value: yen(latest.endBalance) },
              { label: "毎月かかるお金（直近3か月平均）", value: yen(base.payroll + base.fixed + base.loan), sub: `人件費 ${yen(base.payroll)}・固定費 ${yen(base.fixed)}・返済 ${yen(base.loan)}` },
            ].map((k) => (
              <div key={k.label} className="rounded-xl border border-line bg-white px-5 py-4">
                <div className="text-[13px] text-muted">{k.label}</div>
                <div className={`num mt-1 text-[26px] font-bold ${k.bad ? "text-bad" : ""}`}>{k.value}</div>
                {k.sub && <div className="mt-1 text-[13px] text-subtle">{k.sub}</div>}
              </div>
            ))}
          </section>

          <section className="rounded-xl border border-line bg-white px-6 py-5">
            <h2 className="text-lg font-bold">月ごとの入出金</h2>
            <p className="mb-3 mt-1 text-sm text-subtle">
              会社の取り分 = 宿泊の入金 − オーナー支払い − 変動費 − 人件費 − 固定費 − その他（借入・返済と「集計しない」分類は除く）。予約の売上は泊まった月、銀行は入金された月なので、ずれることがあります。
            </p>
            <div className="mb-5">
              <MonthlyOperatingBars months={past.slice(-24)} />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[960px] border-separate border-spacing-0 text-sm">
                <thead>
                  <tr className="text-[13px] text-muted">
                    {["月", "宿泊の入金", ...COST_ROWS.map((c) => c.label), "会社の取り分", "借入・返済", "月末残高", "予約の売上", "取り分÷予約売上"].map((h) => (
                      <th key={h} scope="col" className="border-b border-line px-3 py-2.5 text-right font-medium first:text-left">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[...months].reverse().map((m) => {
                    const br = bookingRev.get(m.month)?.revenue ?? 0;
                    return (
                      <tr key={m.month}>
                        <th scope="row" className="border-b border-line px-3 py-2 text-left font-semibold">
                          {monthJa(m.month)}
                          {!m.complete && <span className="block text-[11px] font-normal text-muted">{Number(m.lastDate.slice(5, 7))}/{Number(m.lastDate.slice(8, 10))}まで</span>}
                        </th>
                        <td className="num border-b border-line px-3 py-2 text-right">{yen(m.net.revenue)}</td>
                        {COST_ROWS.map((c) => <td key={c.key} className="num border-b border-line px-3 py-2 text-right">{yen(-m.net[c.key])}</td>)}
                        <td className={`num border-b border-line px-3 py-2 text-right font-semibold ${m.operating < 0 ? "text-bad" : ""}`}>{yen(m.operating)}</td>
                        <td className="num border-b border-line px-3 py-2 text-right">{yen(m.net.loan)}</td>
                        <td className="num border-b border-line px-3 py-2 text-right">{yen(m.endBalance)}</td>
                        <td className="num border-b border-line px-3 py-2 text-right">{br ? yen(br) : "—"}</td>
                        <td className="num border-b border-line px-3 py-2 text-right">{br ? pct(m.operating / br) : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <Simulator
            base={base}
            baseOccupancy={baseOccupancy}
            seasonal={seasonal.map((s) => s / baseSeason)}
            medianRoomRevenue={medianRoomRevenue}
            start={thisMonth}
          />
        </>
      )}

      <div className="flex flex-wrap gap-5">
        <section className="flex min-w-0 flex-[1_1_420px] flex-col gap-3 rounded-xl border border-line bg-white px-6 py-5">
          <h2 className="text-lg font-bold">銀行データの取り込み</h2>
          <p className="text-sm leading-relaxed text-subtle">
            月に1回、更新した銀行のExcelを選んでください。過去の年度のファイルもまとめて選べます。同じ取引は二重に数えません。
            摘要（振込先の名前）は保存せず、日付・入出金・金額・残高・分類だけを保存します。
          </p>
          <BankUploadForm />
          {blank > 0 && (
            <p className="rounded-lg bg-coral-50 px-3 py-2 text-sm text-coral-ink">
              分類が空欄の行が {blank.toLocaleString()} 行あります。Excelの分類（I列）を埋めてから、もう一度取り込むと正しく集計されます。
            </p>
          )}
        </section>
        {catRows.length > 0 && (
          <section className="flex min-w-0 flex-[2_1_620px] flex-col gap-3 rounded-xl border border-line bg-white px-6 py-5">
            <h2 className="text-lg font-bold">分類のまとまり</h2>
            <p className="text-sm text-subtle">
              銀行の分類を、集計のまとまりに割り当てます。「自動」は分類名から推定したものです。違っていれば選び直して保存してください。
            </p>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] border-separate border-spacing-0 text-sm">
                <thead>
                  <tr className="text-[13px] text-muted">
                    {["分類", "件数", "入金", "出金", "まとまり"].map((h) => (
                      <th key={h} scope="col" className="border-b border-line px-3 py-2.5 text-right font-medium first:text-left last:text-left">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {catRows.map(([c, v]) => (
                    <BankGroupRow key={c} category={c} group={groupOf(c)} saved={c in fin.saved} count={v.count} inSum={v.in} outSum={v.out} disabled={demo} />
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted">まとまり：{Object.values(GROUP_LABEL).join("・")}</p>
          </section>
        )}
      </div>

      <section className="flex min-w-0 flex-col gap-3 rounded-xl border border-line bg-white px-6 py-5">
        <h2 className="text-lg font-bold">決算書の取り込み</h2>
        <p className="text-sm leading-relaxed text-subtle">
          税理士から届く決算書のPDFを選ぶと、貸借対照表・損益計算書・販売費及び一般管理費の内訳を読み取ります。
          勘定科目内訳書（取引先や個人の名前が入るページ）は読みません。読み取った数字を確かめてから保存します。
          スキャンした画像のPDFは文字が読めないため、CSVで取り込んでください。
        </p>
        <StatementImport />
      </section>
    </div>
  );
}
