import { GroupedBars } from "@/components/finance-charts";
import { fyLabel } from "@/lib/dates";
import { pct, signedPct, tone, yen } from "@/lib/format";
import {
  rateCurrent, rateDebtYears, rateEquity, ratios, TAX_RATE_GUESS, type Rating, type Statement, type StatementRatios,
} from "@/lib/statements";

const th = "border-b border-line px-3 py-2.5 text-right font-medium first:text-left";
const td = "num whitespace-nowrap border-b border-line px-3 py-2 text-right";
const RATING: Record<Exclude<Rating, null>, { text: string; cls: string }> = {
  good: { text: "良好", cls: "bg-sea-50 text-sea-dark" },
  fair: { text: "普通", cls: "bg-ground text-subtle" },
  warn: { text: "注意", cls: "bg-coral-50 text-bad" },
};

function Badge({ r }: { r: Rating }) {
  if (!r) return null;
  return <span className={`ml-1.5 inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-semibold ${RATING[r].cls}`}>{RATING[r].text}</span>;
}

const name = (s: Statement) => (s.period ? `第${s.period}期` : fyLabel(s.fy));
const p = (v: number | null) => (v == null ? "—" : pct(v));

/** Plain-language notes from the latest two years. */
function findings(list: Statement[], rs: StatementRatios[]): string[] {
  const out: string[] = [];
  const last = list.at(-1)!, r = rs.at(-1)!, first = list[0];
  if (list.length > 1 && r.salesGrowth != null) out.push(`売上高は前期より ${signedPct(r.salesGrowth)}（${yen(last.pl.sales ?? 0)}）。`);
  if (last.pl.operatingProfit != null) {
    out.push(last.pl.operatingProfit >= 0
      ? `営業利益は ${yen(last.pl.operatingProfit)}、営業利益率は ${p(r.operatingMargin)} です。`
      : `営業損失が ${yen(-last.pl.operatingProfit)} 出ています。販管費が売上高を上回っています。`);
  }
  const big = Object.entries(last.sga).sort((a, b) => b[1] - a[1])[0];
  if (big && last.pl.sales) out.push(`販管費でいちばん大きいのは「${big[0]}」で、売上高の ${pct(big[1] / last.pl.sales)} です。`);
  const na = last.bs.netAssets;
  if (na != null && na < 0) {
    const fix = list.length > 1 && first.bs.netAssets != null ? na - first.bs.netAssets : null;
    out.push(`純資産がマイナス（${yen(na)}、債務超過）です。${fix != null && fix > 0 ? `${name(first)}から ${yen(fix)} 改善しています。` : ""}${last.pl.netProfit && last.pl.netProfit > 0 ? `今の当期純利益（年 ${yen(last.pl.netProfit)}）が続くと、約 ${Math.ceil(-na / last.pl.netProfit)} 年で解消する計算です。` : ""}`);
  }
  if (r.netDebt != null) out.push(r.netDebt <= 0 ? `現預金が借入金を ${yen(-r.netDebt)} 上回っています（実質無借金）。` : `借入金が現預金を ${yen(r.netDebt)} 上回っています。`);
  return out;
}

export function StatementsSection({ list, bankEnd }: { list: Statement[]; bankEnd: Map<number, number | null> }) {
  if (list.length === 0) {
    return (
      <section className="rounded-xl border border-line bg-white px-6 py-5">
        <h2 className="text-lg font-bold">決算書（損益・財務）</h2>
        <p className="mt-2 text-sm text-subtle">まだ決算書がありません。「経営・試算」の下の「決算書の取り込み」から入れてください。</p>
      </section>
    );
  }
  const sorted = [...list].sort((a, b) => a.fy - b.fy);
  const rs = ratios(sorted);
  const byFy = new Map(rs.map((r) => [r.fy, r]));
  const desc = [...sorted].reverse();
  return (
    <section className="rounded-xl border border-line bg-white px-6 py-5">
      <h2 className="text-lg font-bold">決算書（損益・財務）</h2>
      <ul className="mt-3 flex list-disc flex-col gap-1 pl-5 text-sm leading-relaxed">
        {findings(sorted, rs).map((f) => <li key={f}>{f}</li>)}
      </ul>

      <h3 className="mt-6 text-sm font-bold">損益の推移</h3>
      <div className="mt-2">
        <GroupedBars label="期ごとの利益" series={["営業利益", "経常利益", "当期純利益"]}
          groups={sorted.map((s) => ({ key: String(s.fy), label: name(s), values: [s.pl.operatingProfit ?? null, s.pl.ordinaryProfit ?? null, s.pl.netProfit ?? null] }))} />
      </div>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[900px] border-separate border-spacing-0 text-sm">
          <thead>
            <tr className="text-[13px] text-muted">
              {["期", "売上高", "前期比", "販管費", "営業利益", "営業利益率", "経常利益", "経常利益率", "当期純利益"].map((h) => <th key={h} scope="col" className={th}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {desc.map((s) => {
              const r = byFy.get(s.fy)!;
              return (
                <tr key={s.fy}>
                  <th scope="row" className="border-b border-line px-3 py-2 text-left font-semibold">{name(s)}<div className="text-xs font-normal text-muted">{fyLabel(s.fy)}</div></th>
                  <td className={td}>{yen(s.pl.sales ?? 0)}</td>
                  <td className={`${td} ${tone(r.salesGrowth)}`}>{r.salesGrowth == null ? "—" : signedPct(r.salesGrowth)}</td>
                  <td className={td}>{yen(s.pl.sga ?? 0)}</td>
                  <td className={`${td} font-bold`}>{yen(s.pl.operatingProfit ?? 0)}</td>
                  <td className={td}>{p(r.operatingMargin)}</td>
                  <td className={td}>{yen(s.pl.ordinaryProfit ?? 0)}</td>
                  <td className={td}>{p(r.ordinaryMargin)}</td>
                  <td className={td}>{yen(s.pl.netProfit ?? 0)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <h3 className="mt-6 text-sm font-bold">財務の安全性</h3>
      <div className="mt-2">
        <GroupedBars label="期末の現預金・借入金・純資産" series={["現預金", "借入金", "純資産"]}
          groups={sorted.map((s) => ({ key: String(s.fy), label: name(s), values: [s.bs.cash ?? null, byFy.get(s.fy)!.loans, s.bs.netAssets ?? null] }))} />
      </div>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[1000px] border-separate border-spacing-0 text-sm">
          <thead>
            <tr className="text-[13px] text-muted">
              {["期", "自己資本比率", "流動比率", "現預金", "借入金", "借入金÷月商", "債務償還年数", "純資産", "銀行データの期末残高"].map((h) => <th key={h} scope="col" className={th}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {desc.map((s) => {
              const r = byFy.get(s.fy)!;
              const bank = bankEnd.get(s.fy);
              return (
                <tr key={s.fy}>
                  <th scope="row" className="border-b border-line px-3 py-2 text-left font-semibold">{name(s)}<div className="text-xs font-normal text-muted">{s.to}時点</div></th>
                  <td className={td}>{p(r.equityRatio)}<Badge r={rateEquity(r.equityRatio)} /></td>
                  <td className={td}>{p(r.currentRatio)}<Badge r={rateCurrent(r.currentRatio)} /></td>
                  <td className={td}>{yen(s.bs.cash ?? 0)}</td>
                  <td className={td}>{yen(r.loans)}</td>
                  <td className={td}>{r.loanToMonthlySales == null ? "—" : `${r.loanToMonthlySales.toFixed(1)}か月`}</td>
                  <td className={td}>{r.loans === 0 ? "借入なし" : r.debtYears == null ? "返済の原資なし" : `${r.debtYears.toFixed(1)}年`}<Badge r={rateDebtYears(r.debtYears, r.loans)} /></td>
                  <td className={`${td} ${(s.bs.netAssets ?? 0) < 0 ? "text-bad" : ""}`}>{yen(s.bs.netAssets ?? 0)}</td>
                  <td className={td}>{bank == null ? "—" : yen(bank)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mt-2 flex flex-col gap-1 text-xs leading-relaxed text-muted">
        <p>目安（中小企業の一般的な水準）：自己資本比率 30%以上で良好・10%未満で注意。流動比率 150%以上で良好・100%未満で注意。債務償還年数 10年以内で良好・20年超で注意。</p>
        <p>債務償還年数 ＝ 借入金 ÷（経常利益 ×（1 − 税率{Math.round(TAX_RATE_GUESS * 100)}%の目安）＋ 減価償却費などの償却費）。借入金÷月商は、借入金が平均の何か月分の売上にあたるかです。</p>
        <p>決算書の現預金は会社のすべての口座と現金の合計です。銀行データは取り込んだ口座だけなので、差があるのはふつうです。</p>
      </div>
    </section>
  );
}
