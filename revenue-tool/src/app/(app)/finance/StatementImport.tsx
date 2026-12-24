"use client";
import { Fragment, useState, useTransition, type FormEvent } from "react";
import { BS_ITEMS, checks, mergeDrafts, PL_ITEMS, type Statement } from "@/lib/statements";
import { pickedFiles, sendEach, sendErrorMessage, sendSummary } from "@/lib/upload";
import { readStatements, saveStatements } from "./statement-actions";

const label = (s: Statement) => (s.period ? `第${s.period}期` : `${s.fy}年度`);

function NumberCell({ value, onChange, name }: { value: number | undefined; onChange: (v: number | undefined) => void; name: string }) {
  const [text, setText] = useState(value == null ? "" : value.toLocaleString());
  return (
    <input
      aria-label={name}
      inputMode="numeric"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        const t = text.normalize("NFKC").replace(/[,\s]/g, "").replace(/^[△▲−]/, "-");
        const v = t === "" ? undefined : Number(t);
        if (v === undefined || Number.isFinite(v)) { onChange(v); setText(v == null ? "" : v.toLocaleString()); }
      }}
      className="num h-9 w-36 rounded-md border border-line-strong bg-white px-2 text-right text-sm"
    />
  );
}

export function StatementImport() {
  const [state, setState] = useState<{ ok: boolean; message: string } | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Statement[] | null>(null);
  const [saved, setSaved] = useState<{ ok: boolean; message: string } | null>(null);
  const [saving, startSave] = useTransition();
  const read = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const files = pickedFiles(e.currentTarget);
    if (progress || !files.length) return;
    setState(null); setDrafts(null); setSaved(null);
    const results = await sendEach(files, (form) => readStatements(null, form),
      (i, name) => setProgress(`読み取り中…（${i + 1}/${files.length}）${name}`));
    const list = mergeDrafts(results.flatMap((r) => ("result" in r && r.result ? r.result.drafts : [])));
    setProgress(null);
    setState({ ok: list.length > 0, message: sendSummary(results) });
    setDrafts(list.length ? list : null);
  };
  const save = () => startSave(async () => {
    setSaved(null);
    let result: { ok: boolean; message: string };
    try { result = await saveStatements(JSON.stringify(drafts)); }
    catch (e) { console.error(e); result = { ok: false, message: `保存できたか確認できませんでした。${sendErrorMessage(e)}` }; }
    setSaved(result);
  });
  const set = (i: number, part: "pl" | "bs", key: string, v: number | undefined) =>
    setDrafts((d) => d && d.map((s, j) => (j === i ? { ...s, [part]: { ...s[part], [key]: v } } : s)));

  return (
    <div className="flex flex-col gap-4">
      <form onSubmit={read} className="flex flex-col gap-3">
        <label className="flex flex-col gap-1.5 text-sm text-subtle">
          決算書のPDF（文字が選べるもの）またはCSV。複数可
          <input name="files" type="file" multiple accept=".pdf,.csv" required
            className="rounded-lg border border-dashed border-line-strong bg-ground p-4 text-sm file:mr-3 file:h-11 file:rounded-lg file:border-0 file:bg-sea file:px-4 file:font-semibold file:text-white" />
        </label>
        <button disabled={progress != null} className="h-11 self-start rounded-lg bg-sea px-5 font-semibold text-white disabled:opacity-60">
          {progress ? "読み取り中…" : "読み取る（まだ保存しません）"}
        </button>
        {progress && <p role="status" className="text-sm text-subtle">{progress}</p>}
        {state && (
          <p role="status" className={`whitespace-pre-line rounded-lg px-3 py-2 text-sm ${state.ok ? "bg-sea-50 text-sea-dark" : "bg-coral-50 text-bad"}`}>
            {state.message}
          </p>
        )}
      </form>

      {drafts && (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-subtle">読み取った数字を決算書と見比べてください。違っていたら直してから「保存」を押します。同じ年度がすでにあれば置き換えます。</p>
          <div className="overflow-x-auto">
            <table className="border-separate border-spacing-0 text-sm">
              <thead>
                <tr>
                  <th className="sticky left-0 border-b border-line bg-white px-3 py-2 text-left">項目</th>
                  {drafts.map((s) => (
                    <th key={s.fy} className="border-b border-line px-3 py-2 text-right">
                      {label(s)}<div className="text-xs font-normal text-muted">{s.from}〜{s.to}</div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {([["pl", PL_ITEMS, "損益計算書"], ["bs", BS_ITEMS, "貸借対照表"]] as const).map(([part, items, title]) => (
                  <Fragment key={title}>
                    <tr><th colSpan={drafts.length + 1} className="bg-ground px-3 py-1.5 text-left text-xs font-bold text-subtle">{title}</th></tr>
                    {items.map(([k, l]) => (
                      <tr key={k}>
                        <th scope="row" className="sticky left-0 border-b border-line bg-white px-3 py-1.5 text-left font-normal">{l}</th>
                        {drafts.map((s, i) => (
                          <td key={s.fy} className="border-b border-line px-3 py-1.5 text-right">
                            <NumberCell name={`${label(s)} ${l}`} value={(s[part] as Record<string, number | undefined>)[k]} onChange={(v) => set(i, part, k, v)} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </Fragment>
                ))}
                <tr>
                  <th scope="row" className="sticky left-0 bg-white px-3 py-2 text-left align-top">検算</th>
                  {drafts.map((s) => {
                    const c = checks(s), bad = c.filter((x) => !x.ok);
                    return (
                      <td key={s.fy} className="px-3 py-2 align-top text-xs">
                        {bad.length === 0
                          ? <span className="font-semibold text-good">{c.length}項目すべて一致</span>
                          : bad.map((b) => <div key={b.label} className="text-bad">✕ {b.label}（差 {b.diff.toLocaleString()}）</div>)}
                        <div className="mt-1 text-muted">販管費の内訳 {Object.keys(s.sga).length}科目</div>
                      </td>
                    );
                  })}
                </tr>
              </tbody>
            </table>
          </div>
          <button
            disabled={saving}
            onClick={save}
            className="h-11 self-start rounded-lg bg-sea px-5 font-semibold text-white disabled:opacity-60">
            {saving ? "保存中…" : `${drafts.length}期分を保存する`}
          </button>
          {saved && <p role="status" className={`rounded-lg px-3 py-2 text-sm ${saved.ok ? "bg-sea-50 text-sea-dark" : "bg-coral-50 text-bad"}`}>{saved.message}</p>}
        </div>
      )}
    </div>
  );
}
