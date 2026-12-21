"use client";
import { useActionState } from "react";
import { runBeds24Sync, updateRoom, uploadReport5, type ActionState } from "./actions";

function Status({ state }: { state: ActionState }) {
  if (!state) return null;
  return (
    <p role="status" className={`whitespace-pre-line rounded-lg px-3 py-2 text-sm ${state.ok ? "bg-sea-50 text-sea-dark" : "bg-coral-50 text-bad"}`}>
      {state.message}
    </p>
  );
}

export function UploadForm() {
  const [state, action, pending] = useActionState(uploadReport5, null);
  return (
    <form action={action} className="flex flex-col gap-3">
      <label className="flex flex-col gap-1.5 text-sm text-subtle">
        report5.xlsx / report.csv（複数可）
        <input name="files" type="file" multiple accept=".xlsx,.csv" required
          className="rounded-lg border border-dashed border-line-strong bg-ground p-4 text-sm file:mr-3 file:h-11 file:rounded-lg file:border-0 file:bg-sea file:px-4 file:font-semibold file:text-white" />
      </label>
      <button disabled={pending} className="h-11 self-start rounded-lg bg-sea px-5 font-semibold text-white disabled:opacity-60">
        {pending ? "取り込み中…" : "取り込む"}
      </button>
      <Status state={state} />
    </form>
  );
}

export function SyncForm({ disabled }: { disabled: boolean }) {
  const [state, action, pending] = useActionState(runBeds24Sync, null);
  return (
    <form action={action} className="flex flex-col gap-3">
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" name="full" className="h-5 w-5" />
        過去分も含めて全件を読み直す（初回・データがずれた時）
      </label>
      <button disabled={pending || disabled} className="h-11 self-start rounded-lg border border-line-strong bg-white px-5 font-semibold disabled:opacity-50">
        {pending ? "同期中…（数分かかることがあります）" : "今すぐBeds24と同期"}
      </button>
      <Status state={state} />
    </form>
  );
}

export function RoomRow({ room, disabled }: {
  room: { id: string; label: string; beds24RoomId: number | null; activeFrom: string | null; minPrice: number | null; maxPrice: number | null };
  disabled: boolean;
}) {
  const [state, action, pending] = useActionState(updateRoom, null);
  const formId = `room-${room.id}`;
  return (
    <tr>
      <th scope="row" className="border-b border-line px-3 py-2 text-left font-semibold">{room.label}</th>
      <td className="border-b border-line px-3 py-2 text-sm">{room.beds24RoomId ?? <span className="text-bad">未連携</span>}</td>
      <td className="border-b border-line px-3 py-2">
        <input form={formId} name="active_from" type="date" defaultValue={room.activeFrom ?? ""} aria-label={`${room.label} の集計開始日`}
          className="h-11 rounded-lg border border-line-strong px-2 text-sm" />
      </td>
      <td className="border-b border-line px-3 py-2">
        <input form={formId} name="min_price" inputMode="numeric" defaultValue={room.minPrice ?? ""} placeholder="自動" aria-label={`${room.label} の下限価格`}
          className="num h-11 w-28 rounded-lg border border-line-strong px-2 text-right text-sm" />
      </td>
      <td className="border-b border-line px-3 py-2">
        <input form={formId} name="max_price" inputMode="numeric" defaultValue={room.maxPrice ?? ""} placeholder="自動" aria-label={`${room.label} の上限価格`}
          className="num h-11 w-28 rounded-lg border border-line-strong px-2 text-right text-sm" />
      </td>
      <td className="border-b border-line px-3 py-2">
        <form id={formId} action={action} className="flex items-center gap-2">
          <input type="hidden" name="id" value={room.id} />
          <button disabled={pending || disabled} className="h-11 rounded-lg border border-line-strong bg-white px-3 text-sm disabled:opacity-50">保存</button>
          {state && <span className={`text-xs ${state.ok ? "text-good" : "text-bad"}`}>{state.message}</span>}
        </form>
      </td>
    </tr>
  );
}
