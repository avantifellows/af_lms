import { NextResponse } from "next/server";

import { getTodayIST } from "@/lib/curriculum-date-helpers";
import { recordExamApplication } from "@/lib/exam-application-save";
import { authorizeExamData } from "@/lib/exam-data-gate";

const NO_STORE = { "Cache-Control": "no-store" };
/** What a body that is not JSON reads as. */
const INVALID_BODY = Symbol("invalid body");

// Exam Data Tab write (#613): records one Exam Application. Gate before any
// data read or write, as the read route (401, 404, 403 School access +
// `exam_data` view, 403 non-JNV), plus edit on `exam_data` (403 for a
// read-only account), then 403 when the School has no listed Student. The
// server resolves the row; a client never sends one.
export async function POST(request: Request, { params }: { params: Promise<{ udise: string }> }) {
  const { udise } = await params;

  try {
    // Inside the try: the gate's last check reads the School's roster.
    const auth = await authorizeExamData(udise, { requireEdit: true });
    if (!auth.authorized) return auth.response;
    // requireEdit refused a viewer with no permission row; this narrows the type.
    if (!auth.permission) {
      return NextResponse.json({ error: "Read-only access cannot perform this action" }, { status: 403 });
    }

    const body: unknown = await request.json().catch(() => INVALID_BODY);
    if (body === INVALID_BODY) return NextResponse.json({ error: "Invalid request" }, { status: 400 });

    const result = await recordExamApplication({
      listed: auth.listed,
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
