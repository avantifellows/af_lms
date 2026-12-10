import { NextResponse } from "next/server";
import { withStudentSupportRead } from "@/lib/student-support-request";
import { getScoreJourney } from "@/lib/student-support";
import { getSessionTestGrade } from "@/lib/bigquery";

/** The test grade to read: `testGrade`, else the grade `sessionId`'s test targets. */
async function testGradeOf(udise: string, params: URLSearchParams): Promise<number | undefined> {
  const raw = params.get("testGrade");
  if (raw) return Number.isInteger(Number(raw)) ? Number(raw) : undefined;
  const sessionId = params.get("sessionId");
  return sessionId ? ((await getSessionTestGrade(udise, sessionId)) ?? undefined) : undefined;
}

/** Score journey: every enrolled student of the grade, Predicted vs Mode AL.
 *  Open to JNV NVS for a full test's Academic Levels, which passes its session
 *  so the journey holds that test's grade. */
export const GET = withStudentSupportRead(async (req, udise) => {
  try {
    const stream = req.searchParams.get("stream")?.toLowerCase() || undefined;
    const testGrade = await testGradeOf(udise, req.searchParams);
    return NextResponse.json(await getScoreJourney(udise, req.grade, req.program, stream, testGrade));
  } catch (error) {
    console.error("Score journey error:", error);
    return NextResponse.json({ error: "Failed to fetch the score journey" }, { status: 500 });
  }
}, { allowNvs: true });
