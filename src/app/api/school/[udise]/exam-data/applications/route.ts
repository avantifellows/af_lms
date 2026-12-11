import { NextResponse } from "next/server";

import { getTodayIST } from "@/lib/curriculum-date-helpers";
import { recordExamApplication } from "@/lib/exam-application-save";
import { authorizeExamData } from "@/lib/exam-data-gate";
import { getFeatureAccess } from "@/lib/permissions";

const NO_STORE = { "Cache-Control": "no-store" };

// Exam Data Tab write (#613): records one Exam Application. Gate before any
// data read or write, as the read route (401, 404, 403 School access +
// `exam_data` view, 403 non-JNV), plus edit on `exam_data` (403 for a
// read-only account). The server resolves the row; a client never sends one.
export async function POST(request: Request, { params }: { params: Promise<{ udise: string }> }) {
  const { udise } = await params;
  const auth = await authorizeExamData(udise);
  if (!auth.authorized) return auth.response;
  if (!auth.permission || !getFeatureAccess(auth.permission, "exam_data").canEdit) {
    return NextResponse.json({ error: "Read-only access cannot perform this action" }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  try {
    const result = await recordExamApplication({
      schoolId: auth.school.id,
      body,
      actorEmail: auth.permission.email,
      today: getTodayIST(),
    });
    return NextResponse.json(result.body, { status: result.ok ? 200 : result.status, headers: NO_STORE });
  } catch (error) {
    // Error message only — never a Student's name, an id number, an application number or a reason.
    console.error("Exam Application save failed:", error instanceof Error ? error.message : "unknown error");
    return NextResponse.json({ error: "Failed to save" }, { status: 500, headers: NO_STORE });
  }
}
