"use client";
import { useMemo, useState, useTransition } from "react";
import { addDays, DOW_JA, dayOfWeek } from "@/lib/dates";
import { isHoliday } from "@/lib/holidays";
import { yen } from "@/lib/format";
import type { PriceCell } from "@/lib/pricing";
import { approvePrices, type ApproveResult } from "./actions";

interface RoomLite { id: string; label: string; linked: boolean }

const k = (n: number | null) => (n == null ? "—" : (n / 1000).toFixed(n % 1000 === 0 ? 0 : 1));
const key = (c: { roomId: string; date: string }) => `${c.roomId}|${c.date}`;

export function PricingBoard({ rooms, cells, start, days }: { rooms: RoomLite[]; cells: PriceCell[]; start: string; days: number }) {
  const byKey = useMemo(() => new Map(cells.map((c) => [key(c), c])), [cells]);
  const linked = useMemo(() => new Map(rooms.map((r) => [r.id, r.linked])), [rooms]);
  const [threshold, setThreshold] = useState(0.03);
  const suggest = (t: number) =>
    new Set(cells.filter((c) => c.recommended != null && linked.get(c.roomId) && (c.change == null || Math.abs(c.change) >= t)).map(key));
  const [selected, setSelected] = useState<Set<string>>(() => suggest(0.03));
  const [overrides, setOverrides] = useState<Map<string, number>>(new Map());
  const [focus, setFocus] = useState<string | null>(() => {
    const first = cells.find((c) => c.recommended != null);
    return first ? key(first) : null;
  });
  const [result, setResult] = useState<ApproveResult | null>(null);
  const [pending, startTransition] = useTransition();

  const dates = Array.from({ length: days }, (_, i) => addDays(start, i));
  const focused = focus ? byKey.get(focus) : undefined;
  const focusedRoom = focused ? rooms.find((r) => r.id === focused.roomId) : undefined;
  const approvedPrice = (c: PriceCell) => overrides.get(key(c)) ?? c.recommended!;

  const chosen = [...selected].map((s) => byKey.get(s)).filter((c): c is PriceCell => !!c && c.recommended != null);
  const withCurrent = chosen.filter((c) => c.current);
  const avgChange = withCurrent.length
    ? withCurrent.reduce((a, c) => a + approvedPrice(c) / c.current! - 1, 0) / withCurrent.length
    : null;

  function toggle(c: PriceCell) {
    const s = new Set(selected);
    if (s.has(key(c))) s.delete(key(c));
    else s.add(key(c));
    setSelected(s);
  }

  function approve() {
    setResult(null);
    startTransition(async () => {
      const r = await approvePrices({
        changes: chosen.map((c) => ({ roomId: c.roomId, date: c.date, current: c.current, recommended: c.recommended!, approved: approvedPrice(c) })),
      });
      setResult(r);
      if (r.ok && r.batchId) setSelected(new Set());
    });
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px] text-subtle">
        <Legend cls="bg-coral-50 border-coral-border" label="値上げ推奨" />
        <Legend cls="bg-sea-50 border-sea-border" label="値下げ推奨" />
        <Legend cls="bg-white border-line-strong" label="据え置き（±1%未満）" />
        <Legend cls="bg-[#eef1f4] border-[#eef1f4]" label="予約済み・売り止め" />
        <span>単位：千円（上段 現在 → 下段 推奨）・✓ は反映対象</span>
      </div>

      <div className="overflow-x-auto rounded-xl border border-line bg-white p-4">
        <div className="grid gap-1" style={{ gridTemplateColumns: `170px repeat(${days}, minmax(64px, 1fr))`, minWidth: 170 + days * 68 }}>
          <span />
          {dates.map((d) => {
            const dow = dayOfWeek(d);
            const red = dow === 0 || isHoliday(d);
            return (
              <span key={d} className={`flex flex-col items-center py-1.5 text-xs ${red ? "text-bad" : dow === 6 ? "text-sea" : "text-subtle"}`}>
                <span className="font-bold">{Number(d.slice(5, 7))}/{Number(d.slice(8))}</span>
                <span>{isHoliday(d) ? "祝" : DOW_JA[dow]}</span>
              </span>
            );
          })}
          {rooms.map((room) => (
            <Row key={room.id} room={room} dates={dates} byKey={byKey} selected={selected} focus={focus}
              overrides={overrides} onFocus={(c) => setFocus(key(c))} onToggle={toggle} />
          ))}
        </div>
      </div>

      <div className="flex flex-wrap gap-5">
        <section className="flex min-w-0 flex-[1_1_380px] flex-col gap-3 rounded-xl border border-line bg-white px-6 py-5" aria-live="polite">
          <div className="text-[13px] text-muted">選択中のセル</div>
          {focused && focusedRoom ? (
            <>
              <h2 className="text-lg font-bold">
                {focusedRoom.label}　{Number(focused.date.slice(5, 7))}月{Number(focused.date.slice(8))}日（{DOW_JA[dayOfWeek(focused.date)]}）
              </h2>
              {focused.recommended == null ? (
                <p className="text-sm text-muted">{focused.booked ? "予約済みのため対象外です。" : focused.blocked ? "売り止め中のため対象外です。" : focused.note ?? "推奨はありません。"}</p>
              ) : (
                <>
                  <div className="flex flex-wrap items-baseline gap-3">
                    {focused.current != null && <span className="num text-[15px] text-muted line-through">{yen(focused.current)}</span>}
                    <span className="num text-3xl font-bold">{yen(focused.recommended)}</span>
                    {focused.change != null && (
                      <span className={`text-sm font-semibold ${focused.change >= 0 ? "text-coral-ink" : "text-sea-dark"}`}>
                        {focused.change >= 0 ? "+" : "−"}{Math.abs(focused.change * 100).toFixed(0)}%
                      </span>
                    )}
                  </div>
                  <dl className="flex flex-col text-sm">
                    {focused.factors.map((f, i) => (
                      <div key={f.label} className="flex justify-between gap-3 border-b border-line py-2 last:border-b-0">
                        <dt>{f.label}</dt>
                        <dd className="num font-semibold">{i === 0 ? yen(f.value) : `×${f.value.toFixed(2)}`}</dd>
                      </div>
                    ))}
                  </dl>
                  {focused.note && <p className="text-[13px] text-muted">{focused.note}</p>}
                  <div className="flex flex-wrap items-end gap-3">
                    <label className="flex flex-col gap-1 text-[13px] text-subtle">
                      反映する価格（円）
                      <input
                        type="number" min={1000} step={100} inputMode="numeric"
                        value={overrides.get(focus!) ?? focused.recommended}
                        onChange={(e) => {
                          const m = new Map(overrides);
                          const v = Math.round(Number(e.target.value));
                          if (v > 0 && v !== focused.recommended) m.set(focus!, v);
                          else m.delete(focus!);
                          setOverrides(m);
                        }}
                        className="num h-11 w-40 rounded-lg border border-line-strong px-3 text-base"
                      />
                    </label>
                    <label className="flex min-h-11 items-center gap-2 text-sm">
                      <input type="checkbox" className="h-5 w-5" checked={selected.has(focus!)} disabled={!linked.get(focused.roomId)} onChange={() => toggle(focused)} />
                      反映対象にする
                    </label>
                  </div>
                  {!linked.get(focused.roomId) && <p className="text-[13px] text-bad">この施設はBeds24と未連携のため反映できません。</p>}
                </>
              )}
            </>
          ) : (
            <p className="text-sm text-muted">カレンダーのセルを選ぶと、推奨の根拠が表示されます。</p>
          )}
        </section>

        <section className="flex min-w-0 flex-[1_1_380px] flex-col gap-4 rounded-xl border border-line bg-white px-6 py-5">
          <h2 className="text-lg font-bold">反映内容の確認</h2>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1"><span className="text-[13px] text-muted">反映対象</span><span className="num text-2xl font-bold">{chosen.length}日分</span></div>
            <div className="flex flex-col gap-1"><span className="text-[13px] text-muted">平均変更幅</span><span className="num text-2xl font-bold">{avgChange == null ? "—" : `${avgChange >= 0 ? "+" : "−"}${Math.abs(avgChange * 100).toFixed(1)}%`}</span></div>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <label className="flex items-center gap-2">
              変動
              <select value={threshold} onChange={(e) => setThreshold(Number(e.target.value))} className="h-11 rounded-lg border border-line-strong bg-white px-2">
                {[0.01, 0.03, 0.05, 0.1].map((t) => <option key={t} value={t}>{t * 100}%以上</option>)}
              </select>
            </label>
            <button onClick={() => setSelected(suggest(threshold))} className="h-11 rounded-lg border border-line-strong bg-white px-3">をすべて選択</button>
            <button onClick={() => setSelected(new Set())} className="h-11 rounded-lg border border-line-strong bg-white px-3">選択を解除</button>
          </div>
          <button
            onClick={approve}
            disabled={pending || chosen.length === 0}
            className="mt-auto h-12 rounded-lg bg-coral text-[15px] font-bold text-white disabled:opacity-50"
          >
            {pending ? "保存中…" : `選択した${chosen.length}件を承認する`}
          </button>
          <p className="text-xs leading-relaxed text-muted">
            承認してもBeds24の料金はまだ変わりません。承認後にClaudeへ「反映して」と伝えると、承認した内容だけを書き込み、書き込み後に価格を読み戻して確認します。
          </p>
          {result && <p role="status" className={`rounded-lg px-3 py-2 text-sm ${result.ok ? "bg-sea-50 text-sea-dark" : "bg-coral-50 text-bad"}`}>{result.message}</p>}
        </section>
      </div>
    </>
  );
}

function Legend({ cls, label }: { cls: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className={`h-3.5 w-3.5 rounded-[3px] border ${cls}`} />
      {label}
    </span>
  );
}

function Row({ room, dates, byKey, selected, focus, overrides, onFocus, onToggle }: {
  room: RoomLite; dates: string[]; byKey: Map<string, PriceCell>; selected: Set<string>; focus: string | null;
  overrides: Map<string, number>; onFocus: (c: PriceCell) => void; onToggle: (c: PriceCell) => void;
}) {
  const cellsOfRoom = dates.map((d) => byKey.get(`${room.id}|${d}`));
  const bookedCount = cellsOfRoom.filter((c) => c?.booked).length;
  return (
    <>
      <span className="flex flex-col justify-center gap-0.5 pr-2">
        <span className="text-[13px] font-semibold leading-tight">{room.label}</span>
        <span className="text-xs text-muted">予約済 {bookedCount}/{dates.length}日{room.linked ? "" : "・未連携"}</span>
      </span>
      {cellsOfRoom.map((c, i) => {
        if (!c) return <span key={i} />;
        const kk = `${c.roomId}|${c.date}`;
        const isSel = selected.has(kk);
        const shown = overrides.get(kk) ?? c.recommended;
        const ch = c.current && shown ? shown / c.current - 1 : c.change;
        const look = c.booked || c.blocked
          ? "bg-[#eef1f4] border-[#eef1f4] text-muted"
          : c.recommended == null
            ? "bg-white border-line text-muted"
            : ch != null && ch >= 0.01
              ? "bg-coral-50 border-coral-border text-coral-ink"
              : ch != null && ch <= -0.01
                ? "bg-sea-50 border-sea-border text-sea-dark"
                : "bg-white border-line-strong text-ink";
        return (
          <button
            key={kk}
            type="button"
            onClick={() => onFocus(c)}
            onDoubleClick={() => c.recommended != null && room.linked && onToggle(c)}
            aria-label={`${room.label} ${c.date} ${c.booked ? "予約済み" : `現在${c.current ?? "未設定"}円 推奨${c.recommended ?? "なし"}円`}${isSel ? " 反映対象" : ""}`}
            className={`relative flex min-h-16 flex-col items-center justify-center gap-px rounded-md border px-0.5 py-1 ${look} ${focus === kk ? "outline-2 outline-offset-1 outline-ink" : ""}`}
          >
            {isSel && <span aria-hidden="true" className="absolute right-1 top-0.5 text-[11px] font-bold">✓</span>}
            {c.booked || c.blocked ? (
              <>
                <span className="text-[11px]">{c.booked ? "予約済" : "売止"}</span>
                <span className="num text-[13px]">{k(c.current)}</span>
              </>
            ) : (
              <>
                <span className="num text-[11px] line-through opacity-80">{k(c.current)}</span>
                <span className="num text-[15px] font-bold">{k(shown)}</span>
                <span className="num text-[11px]">{ch == null ? "" : ch === 0 ? "±0" : `${ch > 0 ? "+" : "−"}${Math.abs(ch * 100).toFixed(0)}%`}</span>
              </>
            )}
          </button>
        );
      })}
    </>
  );
}
