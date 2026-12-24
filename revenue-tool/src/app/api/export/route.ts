import ExcelJS from "exceljs";
import { type NextRequest } from "next/server";
import { getDataset } from "@/lib/data";
import { annualBookings } from "@/lib/annual";
import { addMonths, fyLabel, monthOf, todayJST } from "@/lib/dates";
import { isDemo } from "@/lib/env";
import { computeMonth, expandNights, mergeSources } from "@/lib/metrics";
import { currentMember } from "@/lib/supabase/server";

// Excel export of the summary: 36-month company trend, per-room month, channel mix.
export async function GET(request: NextRequest) {
  if (!isDemo() && !(await currentMember())) return new Response("Unauthorized", { status: 401 });
  const q = request.nextUrl.searchParams.get("month");
  const month = q && /^\d{4}-\d{2}$/.test(q) ? q : addMonths(monthOf(todayJST()), -1);
  const ds = await getDataset();
  const nights = expandNights(mergeSources(ds.bookings));

  const wb = new ExcelJS.Workbook();
  const yenFmt = '"¥"#,##0';
  const pctFmt = "0.0%";

  const s1 = wb.addWorksheet("会社サマリー推移");
  s1.columns = [
    { header: "月", key: "m", width: 10 },
    { header: "売上（予約総額）", key: "rev", width: 16, style: { numFmt: yenFmt } },
    { header: "販売泊数", key: "sold", width: 10 },
    { header: "販売可能泊数", key: "avail", width: 12 },
    { header: "稼働率", key: "occ", width: 9, style: { numFmt: pctFmt } },
    { header: "ADR", key: "adr", width: 12, style: { numFmt: yenFmt } },
    { header: "RevPAR", key: "revpar", width: 12, style: { numFmt: yenFmt } },
    { header: "サイト手数料", key: "fee", width: 14, style: { numFmt: yenFmt } },
  ];
  for (let i = 35; i >= 0; i--) {
    const m = addMonths(month, -i);
    const t = computeMonth(ds, m, nights).total;
    s1.addRow({ m, rev: Math.round(t.revenue), sold: t.soldNights, avail: t.availableNights - t.blockNights, occ: t.occupancy, adr: t.adr && Math.round(t.adr), revpar: t.revpar && Math.round(t.revpar), fee: Math.round(t.fee) });
  }

  const cur = computeMonth(ds, month, nights);
  const s2 = wb.addWorksheet(`施設別_${month}`);
  s2.columns = [
    { header: "施設", key: "label", width: 34 },
    { header: "売上", key: "rev", width: 14, style: { numFmt: yenFmt } },
    { header: "うち有料キャンセル", key: "cancel", width: 14, style: { numFmt: yenFmt } },
    { header: "販売泊数", key: "sold", width: 10 },
    { header: "売り止め泊数", key: "block", width: 12 },
    { header: "稼働率", key: "occ", width: 9, style: { numFmt: pctFmt } },
    { header: "ADR", key: "adr", width: 12, style: { numFmt: yenFmt } },
    { header: "RevPAR", key: "revpar", width: 12, style: { numFmt: yenFmt } },
    { header: "サイト手数料", key: "fee", width: 14, style: { numFmt: yenFmt } },
  ];
  for (const r of [...cur.rooms].sort((a, b) => b.revenue - a.revenue)) {
    s2.addRow({ label: r.label, rev: Math.round(r.revenue), cancel: Math.round(r.cancelRevenue), sold: r.soldNights, block: r.blockNights, occ: r.occupancy, adr: r.adr && Math.round(r.adr), revpar: r.revpar && Math.round(r.revpar), fee: Math.round(r.fee) });
  }

  const s3 = wb.addWorksheet("予約サイト別");
  s3.columns = [
    { header: "予約サイト", key: "c", width: 16 },
    { header: "売上", key: "rev", width: 14, style: { numFmt: yenFmt } },
    { header: "構成比", key: "share", width: 9, style: { numFmt: pctFmt } },
  ];
  cur.channels.forEach((c) => s3.addRow({ c: c.channel, rev: Math.round(c.revenue), share: c.share }));

  // Fiscal years (July–June).
  const years = annualBookings(ds, nights, todayJST());
  const note = (y: (typeof years)[number]) => (y.inProgress ? `途中（〜${y.to}）` : y.partial ? "一部のみ" : "");
  const s4 = wb.addWorksheet("年度（全体）");
  s4.columns = [
    { header: "年度", key: "fy", width: 10 },
    { header: "備考", key: "note", width: 18 },
    { header: "売上", key: "rev", width: 16, style: { numFmt: yenFmt } },
    { header: "前年比", key: "yoy", width: 9, style: { numFmt: pctFmt } },
    { header: "販売泊数", key: "sold", width: 10 },
    { header: "稼働率", key: "occ", width: 9, style: { numFmt: pctFmt } },
    { header: "ADR", key: "adr", width: 12, style: { numFmt: yenFmt } },
    { header: "RevPAR", key: "revpar", width: 12, style: { numFmt: yenFmt } },
    { header: "サイト手数料", key: "fee", width: 14, style: { numFmt: yenFmt } },
  ];
  for (const y of years) {
    const t = y.metrics.total, p = y.prev?.total;
    s4.addRow({ fy: fyLabel(y.fy), note: note(y), rev: Math.round(t.revenue), yoy: p && p.revenue > 0 ? t.revenue / p.revenue - 1 : null, sold: t.soldNights, occ: t.occupancy, adr: t.adr && Math.round(t.adr), revpar: t.revpar && Math.round(t.revpar), fee: Math.round(t.fee) });
  }
  const s5 = wb.addWorksheet("年度（施設別）");
  s5.columns = [
    { header: "施設", key: "label", width: 34 },
    { header: "年度", key: "fy", width: 10 },
    { header: "備考", key: "note", width: 18 },
    { header: "売上", key: "rev", width: 14, style: { numFmt: yenFmt } },
    { header: "販売泊数", key: "sold", width: 10 },
    { header: "稼働率", key: "occ", width: 9, style: { numFmt: pctFmt } },
    { header: "ADR", key: "adr", width: 12, style: { numFmt: yenFmt } },
    { header: "RevPAR", key: "revpar", width: 12, style: { numFmt: yenFmt } },
  ];
  for (const room of ds.rooms) {
    for (const y of years) {
      const r = y.metrics.rooms.find((x) => x.roomId === room.id);
      if (!r) continue;
      s5.addRow({ label: room.label, fy: fyLabel(y.fy), note: note(y), rev: Math.round(r.revenue), sold: r.soldNights, occ: r.occupancy, adr: r.adr && Math.round(r.adr), revpar: r.revpar && Math.round(r.revpar) });
    }
  }

  for (const ws of [s1, s2, s3, s4, s5]) {
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: "frozen", ySplit: 1 }];
  }
  const buf = await wb.xlsx.writeBuffer();
  return new Response(buf, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(`分析_${month.replace("-", "")}.xlsx`)}`,
      "Cache-Control": "no-store",
    },
  });
}
