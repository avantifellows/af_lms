import { NextResponse } from "next/server";

import { errorName } from "@/lib/ai-test-insights-env";
import type { AiTestInsightsTestsResponse } from "@/lib/ai-test-insights-shared";
import { readAiTestInsightsTests } from "@/lib/ai-test-insights-tests";
import { canAccessBlendedStudent } from "@/lib/blended-learning-access";
import { withBlendedLearning } from "@/lib/blended-learning-guard";
import { readBlendedStudentUserId } from "@/lib/blended-learning-test-insights";

// Lists a Blended Learning Mentee's submitted Major, Full Syllabus and Mock
// tests for this academic year (newest first). Assigned editable Mentor only
// (`log` + `canAccessBlendedStudent`).
export const GET = withBlendedLearning("log", async (_request, { access, id }) => {
  let userId: number | null;
  try {
    if (!(await canAccessBlendedStudent(access, id))) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    userId = await readBlendedStudentUserId(id);
  } catch (error) {
    console.error(
      `Blended Learning Test Insights test picker access failed: student=${id} status=500 error=${errorName(error)}`,
    );
    return NextResponse.json({ error: "Tests could not be loaded" }, { status: 500 });
  }
  if (userId === null) return NextResponse.json({ error: "Not found" }, { status: 404 });

  try {
    const body: AiTestInsightsTestsResponse = { tests: await readAiTestInsightsTests(userId) };
    return NextResponse.json(body);
  } catch (error) {
    // Error name only: a warehouse message can quote ids or row values.
    console.error("Blended Learning Test Insights test picker read failed:", errorName(error, "unknown error"));
    return NextResponse.json({ error: "Tests could not be loaded" }, { status: 502 });
  }
});
