// Small server-rendered SVG charts (no chart library needed).
import { yen, yenShort } from "@/lib/format";

const YEAR_COLORS = ["#b9cdd6", "#5e97ae", "#0a5c7a"];

export function TrendChart({ years }: { years: { year: string; values: (number | null)[] }[] }) {
  const W = 800, H = 220;
  const max = Math.max(1_000_000, ...years.flatMap((y) => y.values.filter((v): v is number => v != null)));
  const step = niceStep(max / 3);
  const top = Math.ceil(max / step) * step;
  const x = (i: number) => (i * W) / 11;
  const y = (v: number) => H - (v / top) * H;
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const last = years.at(-1)!;
  const lastIdx = last.values.reduce<number>((a, v, i) => (v != null ? i : a), -1);
  return (
    <figure className="m-0">
      <div className="mb-2 flex flex-wrap gap-4 text-[13px] text-muted">
        {years.map((yr, i) => (
          <span key={yr.year} className="flex items-center gap-1.5">
            <span className="h-[3px] w-4" style={{ background: YEAR_COLORS[i + 3 - years.length] }} />
            {yr.year}年
          </span>
        ))}
      </div>
      <svg viewBox="-64 -14 924 264" className="h-auto w-full" role="img"
        aria-label={`月次売上の推移。${last.year}年の最新月は${lastIdx >= 0 ? yen(last.values[lastIdx]) : "—"}`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={0} x2={W} y1={y(t)} y2={y(t)} stroke="#e2e7ed" />
            <text x={-8} y={y(t) + 4} fontSize={12} fill="#5b6778" textAnchor="end">{axisYen(t)}</text>
          </g>
        ))}
        {Array.from({ length: 12 }, (_, i) => (
          <text key={i} x={x(i)} y={H + 24} fontSize={12} fill="#5b6778" textAnchor="middle">{i + 1}月</text>
        ))}
        {years.map((yr, i) => {
          const pts = yr.values.map((v, j) => (v == null ? null : `${x(j)},${y(v)}`)).filter(Boolean).join(" ");
          const color = YEAR_COLORS[i + 3 - years.length];
          return (
            <g key={yr.year}>
              <polyline points={pts} fill="none" stroke={color} strokeWidth={i === years.length - 1 ? 3 : 2} />
              {yr.values.map((v, j) =>
                v == null ? null : (
                  <circle key={j} cx={x(j)} cy={y(v)} r={i === years.length - 1 ? 4 : 3} fill={color}>
                    <title>{`${yr.year}年${j + 1}月 ${yen(v)}`}</title>
                  </circle>
                ),
              )}
            </g>
          );
        })}
        {lastIdx >= 0 && (
          <text x={x(lastIdx)} y={y(last.values[lastIdx]!) - 12} fontSize={12} fontWeight={700} fill="#0a5c7a" textAnchor="middle">
            {yenShort(last.values[lastIdx])}
          </text>
        )}
      </svg>
    </figure>
  );
}

function axisYen(v: number): string {
  if (v >= 1_000_000) return `¥${+(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1000) return `¥${+(v / 1000).toFixed(0)}k`;
  return `¥${v}`;
}

function niceStep(raw: number): number {
  const p = 10 ** Math.floor(Math.log10(raw));
  const n = raw / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

const CH_COLORS = ["#0a5c7a", "#5e97ae", "#c2570c", "#b9cdd6", "#8a96a6", "#dbe4ea"];

export function ChannelMix({ channels }: { channels: { channel: string; revenue: number; share: number }[] }) {
  if (!channels.length) return <p className="text-sm text-muted">この月の予約はありません。</p>;
  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex h-3.5 gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
        {channels.map((c, i) => (
          <div key={c.channel} style={{ width: `${c.share * 100}%`, background: CH_COLORS[i % CH_COLORS.length] }} />
        ))}
      </div>
      <ul className="flex flex-col gap-2.5 text-sm">
        {channels.map((c, i) => (
          <li key={c.channel} className="flex justify-between gap-2">
            <span className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-sm" style={{ background: CH_COLORS[i % CH_COLORS.length] }} />
              {c.channel}
            </span>
            <span className="num font-semibold">
              {(c.share * 100).toFixed(0)}%　{yenShort(c.revenue)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
