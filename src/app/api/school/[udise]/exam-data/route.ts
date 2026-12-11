import { NextResponse } from "next/server";

import { getTodayIST } from "@/lib/curriculum-date-helpers";
import { loadExamData } from "@/lib/exam-data";
import { authorizeExamData } from "@/lib/exam-data-gate";
import { getFeatureAccess } from "@/lib/permissions";

const NO_STORE = { "Cache-Control": "no-store" };

// Exam Data Tab read (#613). Gate before any data read: signed in (401),
// School exists (404), School access + `exam_data` view (403), School is JNV
// (403 for every role, Admin included). Never cached: `today` and the
// window rules are the server's IST date at this request.
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ udise: string }> },
) {
  const { udise } = await params;
  const auth = await authorizeExamData(udise);
  if (!auth.authorized) return auth.response;

  try {
    const canEdit = getFeatureAccess(auth.permission ?? null, "exam_data").canEdit;
    const data = await loadExamData({ schoolId: auth.school.id, canEdit, today: getTodayIST() });
    return NextResponse.json(data, { headers: NO_STORE });
  } catch (error) {
    // Error message only — never a Student's name, an id number, an application number or a reason.
    console.error("Exam Data load failed:", error instanceof Error ? error.message : "unknown error");
    return NextResponse.json({ error: "Failed to load Exam Data" }, { status: 500, headers: NO_STORE });
  }
}
