import { NextResponse } from "next/server";

import { getTodayIST } from "@/lib/curriculum-date-helpers";
import { loadExamData } from "@/lib/exam-data";
import { authorizeExamData } from "@/lib/exam-data-gate";
import { getFeatureAccess } from "@/lib/permissions";

const NO_STORE = { "Cache-Control": "no-store" };

// Exam Data Tab read (#613). Gate before any data read: signed in (401),
// School exists (404), School access + `exam_data` view (403), School is JNV
// and its roster has a listed Student (403 for every role, Admin included).
// Never cached: `today` and the
// window rules are the server's IST date at this request.
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ udise: string }> },
) {
  const { udise } = await params;

  try {
    // Inside the try: the gate's last check reads the School's roster.
    const auth = await authorizeExamData(udise);
    if (!auth.authorized) return auth.response;
    const canEdit = getFeatureAccess(auth.permission ?? null, "exam_data").canEdit;
    const data = await loadExamData({ listed: auth.listed, canEdit, today: getTodayIST() });
    return NextResponse.json(data, { headers: NO_STORE });
  } catch (error) {
    // Error message only — never a Student's name, an id number, an application number or a reason.
    console.error("Exam Data load failed:", error instanceof Error ? error.message : "unknown error");
    return NextResponse.json({ error: "Failed to load Exam Data" }, { status: 500, headers: NO_STORE });
  }
}
