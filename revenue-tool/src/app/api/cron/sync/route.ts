import { NextResponse, type NextRequest } from "next/server";
import { isDemo, serverSecret } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/server";
import { syncBeds24 } from "@/lib/sync/jobs";

export const maxDuration = 300;

// Called daily by Vercel Cron (see vercel.json). Vercel sends `Authorization: Bearer $CRON_SECRET`.
export async function GET(request: NextRequest) {
  if (isDemo()) return NextResponse.json({ ok: false, error: "demo mode" }, { status: 400 });
  if (request.headers.get("authorization") !== `Bearer ${serverSecret("CRON_SECRET")}`) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  try {
    const stats = await syncBeds24(createAdminClient(), serverSecret("BEDS24_REFRESH_TOKEN"));
    return NextResponse.json({ ok: true, stats });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
  }
}
