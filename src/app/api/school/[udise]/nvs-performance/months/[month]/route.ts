import { NextResponse } from "next/server";

import { loadNvsMonth } from "@/lib/nvs-performance";
import { authorizeNvsPerformance } from "@/lib/nvs-performance-gate";

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

// NVS Performance tab read (#553): a month's chapter and question detail. The
// same gate as the year route, before any data read: signed in (401), School
// exists (404), School access + `nvs_performance` view (403), School is JNV
// (403 for every role, Admin included). A malformed month (400) or one with no
// Papers in the year's catalogue (404) never reaches the warehouse.
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ udise: string; month: string }> },
) {
  const { udise, month } = await params;
  const auth = await authorizeNvsPerformance(udise);
  if (!auth.authorized) return auth.response;
  if (!MONTH.test(month)) return NextResponse.json({ error: "Invalid month" }, { status: 400 });

  try {
    const canonicalUdise = auth.school.udise_code?.trim() || udise;
    const data = await loadNvsMonth({ udise: canonicalUdise }, month);
    if (!data) return NextResponse.json({ error: "No Papers in this month" }, { status: 404 });
    return NextResponse.json(data);
  } catch (error) {
    // Error message only — never student names or ids.
    console.error("NVS Performance month load failed:", error instanceof Error ? error.message : "unknown error");
    return NextResponse.json({ error: "Failed to load NVS Performance" }, { status: 500 });
  }
}
