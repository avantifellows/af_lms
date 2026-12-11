import { NextResponse } from "next/server";
import { withStudentSupportRead, type AuthorizedStudentSupportRequest } from "@/lib/student-support-request";
import { refusePmuSessionOr502 } from "@/lib/performance-session-pin";
import { getScoreJourney } from "@/lib/student-support";
import { getSessionAppeared, getSessionTestGrade } from "@/lib/bigquery";

/** Resolve the test grade to read: explicit `testGrade`, else the grade of
 *  `sessionId` within `req.program` (after enforcing the PMU session pin). */
async function resolveTestGrade(
  udise: string,
  req: AuthorizedStudentSupportRequest
): Promise<{ ok: true; testGrade: number | undefined } | { ok: false; response: NextResponse }> {
  const raw = req.searchParams.get("testGrade");
  if (raw) {
    // Explicit testGrade ignores sessionId completely (never read), so no session pin is needed.
    return { ok: true, testGrade: Number.isInteger(Number(raw)) ? Number(raw) : undefined };
  }
  const sessionId = req.searchParams.get("sessionId");
  if (!sessionId) return { ok: true, testGrade: undefined };
  const outside = await refusePmuSessionOr502(req.permission, udise, sessionId);
  if (outside) return { ok: false, response: outside };
  const grade = await getSessionTestGrade(udise, sessionId, req.program);
  return { ok: true, testGrade: grade ?? undefined };
}

/** Score journey: every enrolled student of the grade, Predicted vs Mode AL.
 *  Open to JNV NVS for a full test's Academic Levels, which passes its session
 *  so the journey holds that test's grade. */
export const GET = withStudentSupportRead(async (req, udise) => {
  try {
    const resolved = await resolveTestGrade(udise, req);
    if (!resolved.ok) return resolved.response;
    const stream = req.searchParams.get("stream")?.toLowerCase() || undefined;
    // Read for one test (Academic Levels): also how many the test card counts
    // as appeared. Only after resolveTestGrade has applied the session pin.
    const sessionId = req.searchParams.get("testGrade") ? null : req.searchParams.get("sessionId");
    const [journey, appeared] = await Promise.all([
      getScoreJourney(udise, req.grade, req.program, stream, resolved.testGrade),
      sessionId ? getSessionAppeared(udise, req.grade, sessionId, req.program, stream) : undefined,
    ]);
    return NextResponse.json(appeared === undefined ? journey : { ...journey, appeared });
  } catch (error) {
    console.error("Score journey error:", error);
    return NextResponse.json({ error: "Failed to fetch the score journey" }, { status: 500 });
  }
}, { allowNvs: true });
