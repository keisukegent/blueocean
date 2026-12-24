// Parser for the booking export used for monthly statements (report5.xlsx / report.csv).
// Columns are located by header name because the export's column order changes over time.
import ExcelJS from "exceljs";
import Papa from "papaparse";
import { diffDays, normalizeDate } from "../dates";
import type { BookingStatus } from "../types";

export interface ParsedBooking {
  propertyName: string;
  roomName: string;
  externalRef: string;
  status: BookingStatus;
  statusRaw: string;
  guestName: string;
  checkIn: string;
  checkOut: string;
  adults: number;
  children: number;
  price: number;
  fee: number;
  channel: string;
  isBlock: boolean;
  notes: string;
}

export interface ParseResult {
  bookings: ParsedBooking[];
  skipped: { row: number; reason: string }[];
}

/** Sites used to close dates (売り止め). With price 0 they are owner stays or maintenance. */
const BLOCK_SITES = ["tougou-b", "megumi-b"];

const HEADER_ALIASES: Record<string, string[]> = {
  property: ["プロパティ", "物件"],
  room: ["ルーム", "部屋"],
  status: ["ステータス"],
  firstName: ["名"],
  lastName: ["姓"],
  checkIn: ["開始日", "チェックイン"],
  checkOut: ["チェックアウト日", "終了日", "チェックアウト"],
  adults: ["大人"],
  children: ["子供"],
  nights: ["泊数"],
  price: ["価格"],
  fee: ["手数料"],
  channel: ["予約サイト"],
  note: ["ノート"],
  internalNote: ["社内用ノート"],
  ref: ["参照"],
};

function cleanHeader(h: unknown): string {
  // The CSV export sometimes prefixes 姓 with a control character (\x08).
  return String(h ?? "").replace(/[\u0000-\u001f\ufeff]/g, "").trim();
}

export function toNumber(v: unknown): number {
  if (v == null || v === "") return 0;
  if (typeof v === "number") return v;
  const n = Number(String(v).replace(/[,，¥￥円\s]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

function mapStatus(s: string): BookingStatus {
  if (/キャンセル|cancel/i.test(s)) return "cancelled";
  if (/確認済|新規|confirmed|new/i.test(s)) return "confirmed";
  return "other";
}

export function simpleHash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/** Convert raw rows (header -> value) into normalised bookings. */
export function parseReport5Rows(rows: Record<string, unknown>[]): ParseResult {
  const bookings: ParsedBooking[] = [];
  const skipped: ParseResult["skipped"] = [];
  if (rows.length === 0) return { bookings, skipped };

  const headers = Object.keys(rows[0]);
  const col: Record<string, string | undefined> = {};
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    col[field] = headers.find((h) => aliases.includes(cleanHeader(h)));
  }
  const customCols = headers.filter((h) => /^カスタム質問\d+$/.test(cleanHeader(h)));
  for (const required of ["property", "room", "status", "checkIn", "checkOut", "price"]) {
    if (!col[required]) {
      throw new Error(`必要な列「${HEADER_ALIASES[required][0]}」が見つかりません`);
    }
  }
  const get = (r: Record<string, unknown>, f: string) => (col[f] ? r[col[f]!] : undefined);

  rows.forEach((r, i) => {
    const rowNo = i + 2;
    const propertyName = String(get(r, "property") ?? "").trim();
    if (!propertyName) return;
    const checkIn = normalizeDate(get(r, "checkIn"));
    const checkOut = normalizeDate(get(r, "checkOut"));
    if (!checkIn || !checkOut || diffDays(checkIn, checkOut) <= 0) {
      skipped.push({ row: rowNo, reason: "日付が読めません" });
      return;
    }
    const statusRaw = String(get(r, "status") ?? "").trim();
    const channel = String(get(r, "channel") ?? "").trim();
    const price = toNumber(get(r, "price"));
    const guestName = [get(r, "lastName"), get(r, "firstName")]
      .filter((x) => x != null && x !== "")
      .join(" ")
      .trim();
    const roomName = String(get(r, "room") ?? "").trim();
    const ref = String(get(r, "ref") ?? "").trim();
    const notes = [...customCols.map((c) => r[c]), get(r, "note"), get(r, "internalNote")]
      .filter((x) => x != null && String(x).trim() !== "")
      .join(" / ");
    bookings.push({
      propertyName,
      roomName,
      externalRef: ref || `r5-${simpleHash([propertyName, roomName, checkIn, checkOut, guestName].join("|"))}`,
      status: mapStatus(statusRaw),
      statusRaw,
      guestName,
      checkIn,
      checkOut,
      adults: toNumber(get(r, "adults")),
      children: toNumber(get(r, "children")),
      price,
      fee: toNumber(get(r, "fee")),
      channel,
      isBlock: price === 0 && BLOCK_SITES.some((s) => channel.toLowerCase().includes(s)),
      notes,
    });
  });
  return { bookings, skipped };
}

export function cellValue(v: ExcelJS.CellValue): unknown {
  if (v && typeof v === "object") {
    if (v instanceof Date) return v;
    if ("result" in v) return (v as { result: unknown }).result;
    if ("richText" in v) return (v as ExcelJS.CellRichTextValue).richText.map((t) => t.text).join("");
    if ("text" in v) return (v as { text: string }).text;
  }
  return v;
}

export async function readReport5Xlsx(data: ArrayBuffer): Promise<ParseResult> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(data);
  const ws = wb.getWorksheet("report5") ?? wb.worksheets[0];
  if (!ws) throw new Error("シートがありません");
  const headerRow = ws.getRow(1);
  const headers: string[] = [];
  headerRow.eachCell({ includeEmpty: true }, (c, n) => (headers[n] = cleanHeader(cellValue(c.value))));
  const rows: Record<string, unknown>[] = [];
  for (let r = 2; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const obj: Record<string, unknown> = {};
    headers.forEach((h, n) => {
      if (h) obj[h] = cellValue(row.getCell(n).value);
    });
    rows.push(obj);
  }
  return parseReport5Rows(rows);
}

export function decodeCsv(data: ArrayBuffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    return new TextDecoder("shift_jis").decode(data); // CP932 export
  }
}

export function readReport5Csv(data: ArrayBuffer): ParseResult {
  const text = decodeCsv(data);
  const parsed = Papa.parse<Record<string, unknown>>(text, {
    header: true,
    skipEmptyLines: true,
    transformHeader: cleanHeader,
  });
  return parseReport5Rows(parsed.data);
}

export async function readReport5File(name: string, data: ArrayBuffer): Promise<ParseResult> {
  return /\.csv$/i.test(name) ? readReport5Csv(data) : readReport5Xlsx(data);
}
