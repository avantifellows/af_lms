import { NextResponse, type NextRequest } from "next/server";

import { resolveAiTestInsightsStudentAccess } from "@/lib/ai-test-insights-access";
import { errorName } from "@/lib/ai-test-insights-env";
import type { AiTestInsightsTestsResponse } from "@/lib/ai-test-insights-shared";
import { readAiTestInsightsTests } from "@/lib/ai-test-insights-tests";

// Lists a Student's submitted Major, Full Syllabus and Mock tests for this
// academic year (newest first). Gates on read-level Student access before
// querying BigQuery; access DB errors answer 500, warehouse errors answer 502.
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ studentId: string }> },
) {
  const { studentId } = await params;
  let access;
  try {
    access = await resolveAiTestInsightsStudentAccess(studentId);
  } catch (error) {
    console.error(
      `AI Test Insights test picker access failed: student=unresolved status=500 error=${errorName(error)}`,
    );
    return NextResponse.json({ error: "Tests could not be loaded" }, { status: 500 });
  }
  if (!access.authorized) return access.response;

  try {
    const body: AiTestInsightsTestsResponse = { tests: await readAiTestInsightsTests(access.student.userId) };
    return NextResponse.json(body);
  } catch (error) {
    // Error name only: a warehouse message can quote ids or row values.
    console.error("AI Test Insights test picker read failed:", errorName(error, "unknown error"));
    return NextResponse.json({ error: "Tests could not be loaded" }, { status: 502 });
  }
}
