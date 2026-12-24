"use client";
import { useEffect } from "react";

export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  const digest = error && typeof error === "object" && "digest" in error && error.digest ? String(error.digest) : null;
  return (
    <div role="alert" className="flex flex-col gap-4 rounded-xl border border-line bg-white px-6 py-8">
      <h1 className="text-xl font-bold">画面を表示できませんでした</h1>
      <p className="text-sm leading-relaxed text-subtle">
        一時的な不具合の可能性があります。「もう一度読み込む」を押してください。続く場合は、下のエラー番号をClaudeに伝えてください。
      </p>
      <button onClick={() => retry()} className="h-11 self-start rounded-lg bg-sea px-5 font-semibold text-white">もう一度読み込む</button>
      <p className="text-xs text-muted">エラー番号：{digest ?? "なし（この画面の中で起きたエラー）"}</p>
    </div>
  );
}
