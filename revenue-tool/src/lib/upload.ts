// Sends files to a server action one at a time. Vercel rejects request bodies over 4.5MB
// before the action runs, so several files must not share one request.
export const UPLOAD_MAX_BYTES = 4 * 1024 * 1024;

export type SendResult<T> = { name: string; result: T } | { name: string; error: string };

/** Message for a server call that threw (rejected request, lost connection, server error). */
export function sendErrorMessage(e: unknown): string {
  const digest = e && typeof e === "object" && "digest" in e && e.digest ? `（エラー番号 ${String(e.digest)}）` : "";
  return `サーバーとのやり取りに失敗しました。通信状態を確かめて、もう一度お試しください${digest}`;
}

/** One request per file. A failed or oversized file is reported and the rest still go through. */
export async function sendEach<T>(
  files: File[],
  send: (form: FormData) => Promise<T>,
  onProgress: (index: number, name: string) => void = () => {},
): Promise<SendResult<T>[]> {
  const out: SendResult<T>[] = [];
  for (const [i, f] of files.entries()) {
    onProgress(i, f.name);
    if (f.size === 0) {
      out.push({ name: f.name, error: "中身が空か、読み取れないファイルです" });
      continue;
    }
    if (f.size > UPLOAD_MAX_BYTES) {
      out.push({ name: f.name, error: `4MBを超えるため送れません（${(f.size / 1024 / 1024).toFixed(1)}MB）。小さく分けてください` });
      continue;
    }
    const form = new FormData();
    form.append("files", f);
    try {
      out.push({ name: f.name, result: await send(form) });
    } catch (e) {
      console.error(e);
      out.push({ name: f.name, error: sendErrorMessage(e) });
    }
  }
  return out;
}

/** One line (or block) per file; the same message from several files is shown once. */
export const sendSummary = (results: SendResult<{ message: string } | null>[]): string =>
  [...new Set(results.map((r) => ("error" in r ? `${r.name}: ${r.error}` : r.result?.message ?? "")))].filter(Boolean).join("\n");

/** Files chosen in the form (an empty input yields one nameless File). */
export const pickedFiles = (form: HTMLFormElement): File[] =>
  new FormData(form).getAll("files").filter((f): f is File => f instanceof File && f.name !== "");
