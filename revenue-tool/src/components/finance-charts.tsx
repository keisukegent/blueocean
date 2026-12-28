// Server-rendered SVG charts for bank cash flow (same approach as charts.tsx: no chart library).
import { USAGE_PARTS, usageShares, type AnnualFinanceYear } from "@/lib/annual";
import { fyLabel } from "@/lib/dates";
import { monthJa, yen } from "@/lib/format";
import type { FinanceMonth } from "@/lib/finance";

const SEA = "#0a5c7a", SEA_LIGHT = "#9cc3d3", BAD = "#b42318", BAD_LIGHT = "#e8a29b";
const GRID = "#e2e7ed", AXIS = "#5b6778", INK = "#0e1a2b";
// Reference categorical order (validated): blue, orange, aqua, yellow, magenta, green.
const USAGE_COLORS = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17"];
const USAGE_TEXT = ["#fff", INK, INK, INK, INK, "#fff"];

/** Short yen for labels: ¥1.53億 / ¥3,300万 / ¥8,000. */
export function shortYen(v: number): string {
  const a = Math.abs(v), sign = v < 0 ? "−" : "";
  if (a >= 100_000_000) return `${sign}¥${+(a / 100_000_000).toFixed(2)}億`;
  if (a >= 10_000) return `${sign}¥${Math.round(a / 10_000).toLocaleString()}万`;
  return yen(v);
}

function niceStep(raw: number): number {
  const p = 10 ** Math.floor(Math.log10(Math.max(raw, 1)));
  const n = raw / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

/** y-scale covering [lo, hi] (always including 0) with ~4 ticks. */
function scale(lo: number, hi: number, H: number) {
  lo = Math.min(0, lo); hi = Math.max(hi, lo + 1);
  const step = niceStep((hi - lo) / 4);
  const bottom = Math.floor(lo / step) * step, top = Math.ceil(hi / step) * step;
  const y = (v: number) => H - ((v - bottom) / (top - bottom)) * H;
  const ticks = Array.from({ length: Math.round((top - bottom) / step) + 1 }, (_, i) => bottom + i * step);
  return { y, ticks };
}

function Legend({ items }: { items: { label: string; color: string; dashed?: boolean }[] }) {
  return (
    <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted">
      {items.map((it) => (
        <span key={it.label} className="flex items-center gap-1.5">
          <span className="inline-block h-3 w-3 rounded-sm" style={{ background: it.color }} />
          {it.label}
        </span>
      ))}
    </div>
  );
}

function Frame({ children, label, minWidth = 560 }: { children: React.ReactNode; label: string; minWidth?: number }) {
  return (
    <div className="overflow-x-auto">
      <svg viewBox="-70 -18 930 268" className="h-auto w-full" style={{ minWidth }} role="img" aria-label={label}>
        {children}
      </svg>
    </div>
  );
}

const W = 820, H = 210;

/** Receipts and company share per fiscal year, side by side. */
export function AnnualCashBars({ years }: { years: AnnualFinanceYear[] }) {
  const { y, ticks } = scale(Math.min(...years.map((v) => v.operating)), Math.max(...years.map((v) => v.net.revenue)), H);
  const slot = W / years.length, bw = Math.min(34, slot * 0.36);
  return (
    <figure className="m-0">
      <Legend items={[{ label: "宿泊の入金", color: SEA_LIGHT }, { label: "会社の取り分", color: SEA }, { label: "取り分がマイナス", color: BAD }]} />
      <Frame label={`年度ごとの宿泊の入金と会社の取り分。${years.map((v) => `${fyLabel(v.fy)} 入金${shortYen(v.net.revenue)} 取り分${shortYen(v.operating)}`).join("、")}`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={0} x2={W} y1={y(t)} y2={y(t)} stroke={t === 0 ? "#8a96a6" : GRID} />
            <text x={-8} y={y(t) + 4} fontSize={12} fill={AXIS} textAnchor="end">{shortYen(t)}</text>
          </g>
        ))}
        {years.map((v, i) => {
          const cx = i * slot + slot / 2, partial = v.months < 12;
          const bar = (val: number, x: number, color: string, title: string) => {
            const top = Math.min(y(0), y(val)), h = Math.max(1, Math.abs(y(val) - y(0)));
            return <rect x={x} y={top} width={bw} height={h} rx={3} fill={color} opacity={partial ? 0.55 : 1}><title>{title}</title></rect>;
          };
          const neg = v.operating < 0;
          return (
            <g key={v.fy}>
              {bar(v.net.revenue, cx - bw - 1, SEA_LIGHT, `${fyLabel(v.fy)} 宿泊の入金 ${yen(v.net.revenue)}`)}
              {bar(v.operating, cx + 1, neg ? BAD : SEA, `${fyLabel(v.fy)} 会社の取り分 ${yen(v.operating)}`)}
              <text x={cx + 1 + bw / 2} y={neg ? y(v.operating) + 14 : y(v.operating) - 5} fontSize={11} fontWeight={700} fill={neg ? BAD : INK} textAnchor="middle">{shortYen(v.operating)}</text>
              <text x={cx} y={H + 20} fontSize={12} fill={AXIS} textAnchor="middle">{String(v.fy).slice(2)}年度</text>
              {partial && <text x={cx} y={H + 36} fontSize={11} fill={AXIS} textAnchor="middle">{v.months}か月</text>}
            </g>
          );
        })}
      </Frame>
    </figure>
  );
}

/** Where each year's receipts went (100% stacked). */
export function UsageStack({ years }: { years: AnnualFinanceYear[] }) {
  const rows = years.map((v) => ({ v, s: usageShares(v) })).filter((r) => r.s);
  const rowH = 26, gap = 10, left = 150, width = 700;
  const height = rows.length * (rowH + gap);
  return (
    <figure className="m-0">
      <Legend items={USAGE_PARTS.map((p, i) => ({ label: p.label, color: USAGE_COLORS[i] }))} />
      <div className="overflow-x-auto">
        <svg viewBox={`0 0 ${left + width + 8} ${height}`} className="h-auto w-full" style={{ minWidth: 560 }} role="img"
          aria-label={`入金の使い道。${rows.map(({ v, s }) => `${fyLabel(v.fy)} 会社の取り分${Math.round(s!.operating * 100)}%`).join("、")}`}>
          {rows.map(({ v, s }, i) => {
            let x = left;
            const yy = i * (rowH + gap);
            return (
              <g key={v.fy}>
                <text x={left - 10} y={yy + rowH / 2 + 5} fontSize={14} fill={AXIS} textAnchor="end">{fyLabel(v.fy)}{v.months < 12 ? `（${v.months}か月）` : ""}</text>
                {USAGE_PARTS.map((p, j) => {
                  const w = s![p.key] * width;
                  const seg = (
                    <g key={p.key}>
                      {w > 0 && (
                        <rect x={x} y={yy} width={Math.max(0, w - 2)} height={rowH} rx={j === 0 ? 4 : 0} fill={USAGE_COLORS[j]}>
                          <title>{`${fyLabel(v.fy)} ${p.label} ${Math.round(s![p.key] * 1000) / 10}%`}</title>
                        </rect>
                      )}
                      {s![p.key] >= 0.1 && (
                        <text x={x + w / 2} y={yy + rowH / 2 + 5} fontSize={13} fontWeight={700} fill={USAGE_TEXT[j]} textAnchor="middle">
                          {Math.round(s![p.key] * 100)}%
                        </text>
                      )}
                    </g>
                  );
                  x += w;
                  return seg;
                })}
              </g>
            );
          })}
        </svg>
      </div>
    </figure>
  );
}

/** Year-end balance trend. */
export function BalanceTrend({ points }: { points: { label: string; title: string; value: number }[] }) {
  const { y, ticks } = scale(Math.min(...points.map((p) => p.value)), Math.max(...points.map((p) => p.value)), H);
  const x = (i: number) => (points.length === 1 ? W / 2 : (i * W) / (points.length - 1));
  const every = Math.ceil(points.length / 12);
  return (
    <figure className="m-0">
      <Frame label={`残高の推移。${points.map((p) => `${p.title} ${shortYen(p.value)}`).join("、")}`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={0} x2={W} y1={y(t)} y2={y(t)} stroke={GRID} />
            <text x={-8} y={y(t) + 4} fontSize={12} fill={AXIS} textAnchor="end">{shortYen(t)}</text>
          </g>
        ))}
        <polyline points={points.map((p, i) => `${x(i)},${y(p.value)}`).join(" ")} fill="none" stroke={SEA} strokeWidth={2.5} />
        {points.map((p, i) => (
          <g key={p.title}>
            <circle cx={x(i)} cy={y(p.value)} r={4} fill={SEA} stroke="#fff" strokeWidth={2}><title>{`${p.title} ${yen(p.value)}`}</title></circle>
            {(i % every === 0 || i === points.length - 1) && (
              <>
                <text x={x(i)} y={y(p.value) - 10} fontSize={11} fontWeight={700} fill={INK} textAnchor="middle">{shortYen(p.value)}</text>
                <text x={x(i)} y={H + 20} fontSize={12} fill={AXIS} textAnchor="middle">{p.label}</text>
              </>
            )}
          </g>
        ))}
      </Frame>
    </figure>
  );
}

/** Company share per month (one series; red below zero, faded when the month is incomplete). */
export function MonthlyOperatingBars({ months }: { months: FinanceMonth[] }) {
  return <MonthlyBars name="会社の取り分" lightName="途中までの月" points={months.map((m) => ({ month: m.month, value: m.operating, light: !m.complete }))} />;
}

/** One signed yen value per month; `light` marks months that are not final. Up to 12 months also get value labels. */
export function MonthlyBars({ points, name, lightName }: {
  points: { month: string; value: number; light: boolean }[];
  name: string;
  lightName: string;
}) {
  const { y, ticks } = scale(Math.min(...points.map((p) => p.value)), Math.max(...points.map((p) => p.value)), H);
  const slot = W / points.length, few = points.length <= 12, bw = Math.min(few ? 38 : 26, slot * 0.6);
  return (
    <figure className="m-0">
      <Legend items={[
        { label: name, color: SEA }, { label: "マイナスの月", color: BAD },
        ...(points.some((p) => p.light) || !few ? [{ label: lightName, color: SEA_LIGHT }] : []),
      ]} />
      <Frame label={`月ごとの${name}。${points.map((p) => `${monthJa(p.month)} ${shortYen(p.value)}`).join("、")}`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={0} x2={W} y1={y(t)} y2={y(t)} stroke={t === 0 ? "#8a96a6" : GRID} />
            <text x={-8} y={y(t) + 4} fontSize={12} fill={AXIS} textAnchor="end">{shortYen(t)}</text>
          </g>
        ))}
        {points.map((p, i) => {
          const cx = i * slot + slot / 2, neg = p.value < 0;
          const color = p.light ? (neg ? BAD_LIGHT : SEA_LIGHT) : neg ? BAD : SEA;
          const top = Math.min(y(0), y(p.value)), h = Math.max(1, Math.abs(y(p.value) - y(0)));
          const m = Number(p.month.slice(5));
          return (
            <g key={p.month}>
              <rect x={cx - bw / 2} y={top} width={bw} height={h} rx={3} fill={color}>
                <title>{`${monthJa(p.month)} ${yen(p.value)}${p.light ? `（${lightName}）` : ""}`}</title>
              </rect>
              {few && <text x={cx} y={neg ? top + h + 13 : top - 5} fontSize={11} fontWeight={700} fill={neg ? BAD : INK} textAnchor="middle">{shortYen(p.value)}</text>}
              {(few || m % 3 === 1) && (
                <text x={cx} y={H + 26} fontSize={12} fill={AXIS} textAnchor="middle">
                  {m === 1 || (few ? i === 0 : i < 3) ? `${p.month.slice(2, 4)}年${m}月` : `${m}月`}
                </text>
              )}
            </g>
          );
        })}
      </Frame>
    </figure>
  );
}

// Validated all-pairs 3-colour set (reference palette slots 1–3).
export const TRIO = ["#257de0", "#f47230", "#00b894"];

/** Up to three yen series per year as grouped bars (values may be negative). */
export function GroupedBars({ groups, series, label }: {
  groups: { key: string; label: string; values: (number | null)[] }[];
  series: string[];
  label: string;
}) {
  const all = groups.flatMap((g) => g.values.filter((v): v is number => v != null));
  const { y, ticks } = scale(Math.min(0, ...all), Math.max(1, ...all), H);
  const slot = W / Math.max(1, groups.length), bw = Math.min(40, (slot * 0.75) / series.length);
  return (
    <figure className="m-0">
      <Legend items={series.map((s, i) => ({ label: s, color: TRIO[i] }))} />
      <Frame label={`${label}。${groups.map((g) => `${g.label} ${series.map((s, i) => `${s}${g.values[i] == null ? "—" : shortYen(g.values[i]!)}`).join(" ")}`).join("、")}`} minWidth={480}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={0} x2={W} y1={y(t)} y2={y(t)} stroke={t === 0 ? "#8a96a6" : GRID} />
            <text x={-8} y={y(t) + 4} fontSize={12} fill={AXIS} textAnchor="end">{shortYen(t)}</text>
          </g>
        ))}
        {groups.map((g, gi) => {
          const x0 = gi * slot + slot / 2 - (bw * series.length + 2 * (series.length - 1)) / 2;
          return (
            <g key={g.key}>
              {g.values.map((v, i) => {
                if (v == null) return null;
                const x = x0 + i * (bw + 2), top = Math.min(y(0), y(v)), h = Math.max(1, Math.abs(y(v) - y(0)));
                return (
                  <g key={i}>
                    <rect x={x} y={top} width={bw} height={h} rx={3} fill={TRIO[i]}><title>{`${g.label} ${series[i]} ${yen(v)}`}</title></rect>
                    <text x={x + bw / 2} y={v < 0 ? y(v) + 14 : y(v) - 5} fontSize={11} fontWeight={700} fill={v < 0 ? "#b42318" : INK} textAnchor="middle">{shortYen(v)}</text>
                  </g>
                );
              })}
              <text x={gi * slot + slot / 2} y={H + 20} fontSize={12} fill={AXIS} textAnchor="middle">{g.label}</text>
            </g>
          );
        })}
      </Frame>
    </figure>
  );
}
