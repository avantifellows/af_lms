import { NextResponse } from "next/server";

import { loadNvsPerformance } from "@/lib/nvs-performance";
import { authorizeNvsPerformance } from "@/lib/nvs-performance-gate";

// NVS Performance tab read (#553): the year. Gate before any data read:
// signed in (401), School exists (404), School access + `nvs_performance`
// view (403), School is JNV (403 for every role, Admin included).
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ udise: string }> },
) {
  const { udise } = await params;
  const auth = await authorizeNvsPerformance(udise);
  if (!auth.authorized) return auth.response;

  try {
    const canonicalUdise = auth.school.udise_code?.trim() || udise;
    const data = await loadNvsPerformance({
      schoolId: auth.school.id,
      udise: canonicalUdise,
      region: auth.school.region ?? null,
    });
    return NextResponse.json(data);
  } catch (error) {
    // Error message only — never student names or ids.
    console.error("NVS Performance load failed:", error instanceof Error ? error.message : "unknown error");
    return NextResponse.json({ error: "Failed to load NVS Performance" }, { status: 500 });
  }
}
