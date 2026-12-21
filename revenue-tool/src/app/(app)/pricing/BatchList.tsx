"use client";
import { useTransition } from "react";
import { cancelBatch } from "./actions";

export interface BatchRow {
  id: string; createdAt: string; by: string | null; status: string; appliedAt: string | null; count: number;
}

const STATUS: Record<string, { label: string; cls: string }> = {
  approved: { label: "承認済み・反映待ち", cls: "text-coral-ink" },
  applied: { label: "反映済み", cls: "text-good" },
  partially_applied: { label: "一部反映", cls: "text-bad" },
  failed: { label: "反映失敗", cls: "text-bad" },
  cancelled: { label: "取り消し", cls: "text-muted" },
};

const jst = (s: string) => new Date(s).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

export function BatchList({ batches }: { batches: BatchRow[] }) {
  const [pending, start] = useTransition();
  return (
    <section className="rounded-xl border border-line bg-white px-6 py-5">
      <h2 className="mb-3 text-lg font-bold">承認・反映の履歴</h2>
      {batches.length === 0 ? (
        <p className="text-sm text-muted">まだ承認した価格はありません。</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-separate border-spacing-0 text-sm">
            <thead>
              <tr className="text-[13px] text-muted">
                {["承認日時", "件数", "承認者", "状態", "ID", ""].map((h) => (
                  <th key={h} scope="col" className="border-b border-line px-3 py-2.5 text-left font-medium">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {batches.map((b) => (
                <tr key={b.id}>
                  <td className="border-b border-line px-3 py-2.5">{jst(b.createdAt)}</td>
                  <td className="num border-b border-line px-3 py-2.5">{b.count}件</td>
                  <td className="border-b border-line px-3 py-2.5">{b.by ?? "—"}</td>
                  <td className={`border-b border-line px-3 py-2.5 font-semibold ${STATUS[b.status]?.cls ?? ""}`}>
                    {STATUS[b.status]?.label ?? b.status}{b.appliedAt ? `（${jst(b.appliedAt)}）` : ""}
                  </td>
                  <td className="border-b border-line px-3 py-2.5 font-mono text-xs">{b.id.slice(0, 8)}</td>
                  <td className="border-b border-line px-3 py-2.5 text-right">
                    {b.status === "approved" && (
                      <button disabled={pending} onClick={() => start(async () => { await cancelBatch(b.id); })}
                        className="min-h-11 rounded-lg px-3 text-subtle hover:bg-ground">取り消す</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
