"use client";
import { useActionState, useState, type FormEvent } from "react";
import { GROUP_LABEL, GROUP_ORDER, type BankGroup } from "@/lib/finance";
import { yen } from "@/lib/format";
import { pickedFiles, sendEach, sendSummary } from "@/lib/upload";
import { updateBankGroup, uploadBank, type ActionState } from "../data/actions";

function Status({ state }: { state: ActionState }) {
  if (!state) return null;
  return (
    <p role="status" className={`whitespace-pre-line rounded-lg px-3 py-2 text-sm ${state.ok ? "bg-sea-50 text-sea-dark" : "bg-coral-50 text-bad"}`}>
      {state.message}
    </p>
  );
}

export function BankUploadForm() {
  const [state, setState] = useState<ActionState>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const upload = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const files = pickedFiles(e.currentTarget);
    if (progress || !files.length) return;
    setState(null);
    const results = await sendEach(files, (form) => uploadBank(null, form),
      (i, name) => setProgress(`取り込み中…（${i + 1}/${files.length}）${name}`));
    setProgress(null);
    setState({ ok: results.every((r) => "result" in r && r.result?.ok), message: sendSummary(results) });
  };
  return (
    <form onSubmit={upload} className="flex flex-col gap-3">
      <label className="flex flex-col gap-1.5 text-sm text-subtle">
        銀行のExcel（.xlsx、複数可。年度ごとのシートはすべて読みます）
        <input name="files" type="file" multiple accept=".xlsx" required
          className="rounded-lg border border-dashed border-line-strong bg-ground p-4 text-sm file:mr-3 file:h-11 file:rounded-lg file:border-0 file:bg-sea file:px-4 file:font-semibold file:text-white" />
      </label>
      <button disabled={progress != null} className="h-11 self-start rounded-lg bg-sea px-5 font-semibold text-white disabled:opacity-60">
        {progress ? "取り込み中…" : "取り込む"}
      </button>
      {progress && <p role="status" className="text-sm text-subtle">{progress}</p>}
      <Status state={state} />
    </form>
  );
}

export function BankGroupRow({ category, group, saved, count, inSum, outSum, disabled }: {
  category: string; group: BankGroup; saved: boolean; count: number; inSum: number; outSum: number; disabled: boolean;
}) {
  const [state, action, pending] = useActionState(updateBankGroup, null);
  const label = category || "（空欄）";
  return (
    <tr>
      <th scope="row" className="border-b border-line px-3 py-2 text-left font-semibold">
        {label}
        {!saved && <span className="ml-2 text-xs font-normal text-muted">自動</span>}
      </th>
      <td className="num border-b border-line px-3 py-2 text-right">{count.toLocaleString()}</td>
      <td className="num border-b border-line px-3 py-2 text-right">{inSum ? yen(inSum) : "—"}</td>
      <td className="num border-b border-line px-3 py-2 text-right">{outSum ? yen(outSum) : "—"}</td>
      <td className="border-b border-line px-3 py-2">
        <form action={action} className="flex items-center gap-2">
          <input type="hidden" name="category" value={category} />
          <select name="grp" defaultValue={group} aria-label={`${label} のまとまり`} disabled={disabled || !category}
            className="h-11 rounded-lg border border-line-strong bg-white px-2 text-sm">
            {GROUP_ORDER.map((g) => <option key={g} value={g}>{GROUP_LABEL[g]}</option>)}
          </select>
          <button disabled={pending || disabled || !category} className="h-11 whitespace-nowrap rounded-lg border border-line-strong bg-white px-3 text-sm disabled:opacity-50">保存</button>
          {state && <span className={`text-xs ${state.ok ? "text-good" : "text-bad"}`}>{state.message}</span>}
        </form>
      </td>
    </tr>
  );
}
