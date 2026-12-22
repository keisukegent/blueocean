// Bulk-import past report5 files from Dropbox into Supabase.
//
//   npm run import:dropbox -- [--root /明細] [--from 202401] [--dry-run]
//
// Needs in .env.local: DROPBOX_REFRESH_TOKEN, DROPBOX_APP_KEY, DROPBOX_APP_SECRET
// (or a short-lived DROPBOX_ACCESS_TOKEN), plus the Supabase URL and secret key.
// For each month folder, report5.xlsx is used; report.csv only when there is no xlsx.
import { readReport5File } from "../src/lib/import/report5";
import { importReport5 } from "../src/lib/sync/jobs";
import { adminClient, arg, flag } from "./_env";

async function dropboxToken(): Promise<string> {
  if (process.env.DROPBOX_ACCESS_TOKEN) return process.env.DROPBOX_ACCESS_TOKEN;
  const { DROPBOX_REFRESH_TOKEN, DROPBOX_APP_KEY, DROPBOX_APP_SECRET } = process.env;
  if (!DROPBOX_REFRESH_TOKEN || !DROPBOX_APP_KEY || !DROPBOX_APP_SECRET) {
    throw new Error("DROPBOX_REFRESH_TOKEN / DROPBOX_APP_KEY / DROPBOX_APP_SECRET を設定してください");
  }
  const res = await fetch("https://api.dropboxapi.com/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: DROPBOX_REFRESH_TOKEN,
      client_id: DROPBOX_APP_KEY,
      client_secret: DROPBOX_APP_SECRET,
    }),
  });
  const j = (await res.json()) as { access_token?: string };
  if (!j.access_token) throw new Error(`Dropbox 認証失敗: ${JSON.stringify(j)}`);
  return j.access_token;
}

interface Entry { ".tag": string; name: string; path_display: string; path_lower: string }

async function listAll(token: string, root: string): Promise<Entry[]> {
  const out: Entry[] = [];
  let res = await fetch("https://api.dropboxapi.com/2/files/list_folder", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ path: root, recursive: true, limit: 2000 }),
  });
  let j = (await res.json()) as { entries: Entry[]; has_more: boolean; cursor: string; error_summary?: string };
  if (!res.ok) throw new Error(`list_folder: ${j.error_summary ?? res.status}`);
  out.push(...j.entries);
  while (j.has_more) {
    res = await fetch("https://api.dropboxapi.com/2/files/list_folder/continue", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ cursor: j.cursor }),
    });
    j = await res.json();
    out.push(...j.entries);
  }
  return out;
}

async function download(token: string, path: string): Promise<ArrayBuffer> {
  const res = await fetch("https://content.dropboxapi.com/2/files/download", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      // Non-ASCII paths must be escaped in this header.
      "Dropbox-API-Arg": JSON.stringify({ path }).replace(/[\u007f-\uffff]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")),
    },
  });
  if (!res.ok) throw new Error(`download ${path}: ${res.status}`);
  return res.arrayBuffer();
}

async function main() {
  const root = arg("root") ?? "/明細";
  const fromYm = arg("from") ?? "000000";
  const dry = flag("dry-run");
  const token = await dropboxToken();
  const entries = await listAll(token, root);
  // Pick one file per YYYYMM folder: report5.xlsx preferred over report.csv.
  const byMonth = new Map<string, Entry>();
  for (const e of entries) {
    if (e[".tag"] !== "file") continue;
    const m = e.path_display.match(/\/(\d{6})\/(report5\.xlsx|report\.csv)$/i);
    if (!m || m[1] < fromYm) continue;
    const cur = byMonth.get(m[1]);
    if (!cur || /\.xlsx$/i.test(e.name)) byMonth.set(m[1], e);
  }
  const months = [...byMonth.keys()].sort();
  console.log(`${months.length}か月分のファイルが見つかりました: ${months[0] ?? "-"} 〜 ${months.at(-1) ?? "-"}`);
  const db = dry ? null : adminClient();
  for (const ym of months) {
    const e = byMonth.get(ym)!;
    const parsed = await readReport5File(e.name, await download(token, e.path_lower));
    const skipped = parsed.skipped.length ? `（読めない行 ${parsed.skipped.length}）` : "";
    if (dry || !db) {
      console.log(`[確認のみ] ${ym} ${e.name}: ${parsed.bookings.length}件${skipped}`);
      continue;
    }
    const stats = await importReport5(db, parsed.bookings, `${ym}/${e.name}`);
    console.log(`${ym} ${e.name}: ${stats.upserted}件 取り込み${skipped}`);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
