"use client";
import { useActionState } from "react";
import { sendLoginLink } from "./actions";

export function LoginForm() {
  const [state, action, pending] = useActionState(sendLoginLink, null);
  return (
    <form action={action} className="flex flex-col gap-3">
      <label className="flex flex-col gap-1.5 text-sm text-subtle">
        メールアドレス
        <input
          name="email"
          type="email"
          required
          autoComplete="email"
          className="h-11 rounded-lg border border-line-strong px-3 text-base text-ink"
        />
      </label>
      <button disabled={pending} className="h-11 rounded-lg bg-sea font-semibold text-white disabled:opacity-60">
        {pending ? "送信中…" : "ログイン用リンクを送る"}
      </button>
      {state && <p role="status" className={`text-sm ${state.ok ? "text-good" : "text-bad"}`}>{state.message}</p>}
    </form>
  );
}
