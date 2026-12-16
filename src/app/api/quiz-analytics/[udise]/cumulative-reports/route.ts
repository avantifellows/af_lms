import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import {
  CUMULATIVE_BLOCKED_MESSAGE,
  chapterScope,
  cumulativeEligibility,
  cumulativeStudents,
  isCumulativeDesign,
} from "@/lib/cumulative-report";
import { getCumulativeTests } from "@/lib/cumulative-report-tests";
import { type CumulativeScope, listCumulativeReportJobs, submitCumulativeReport } from "@/lib/reporting-service";
import { hasCumulativeReport } from "@/lib/student-support-rules";
import { authorizeStudentSupport, withStudentSupportRead } from "@/lib/student-support-request";
import type { CumulativeReport, CumulativeTest } from "@/types/cumulative-report";

/** One design's tests, jobs and verdict; null when it has no tests, or the engine can't build it yet. */
async function designReport(
  scope: CumulativeScope,
  tests: CumulativeTest[],
  readOnly: boolean
): Promise<CumulativeReport | null> {
  if (tests.length === 0) return null;
  const jobs = await listCumulativeReportJobs(scope);
  if (!jobs) return null;
  const { reason, sessionEndTime } = await cumulativeEligibility(tests, jobs, { readOnly });
  return {
    design: scope.design,
    tests,
    jobs,
    session_end_time: sessionEndTime,
    can_generate: reason === null,
    blocked_reason: reason,
    blocked_message: reason && CUMULATIVE_BLOCKED_MESSAGE[reason],
  };
}

// GET /api/quiz-analytics/[udise]/cumulative-reports?grade=&program=
// The cumulative report of each exam (JEE, NEET) the cohort writes: the tests
// it covers, its jobs, and whether it can be generated now.
export const GET = withStudentSupportRead(async (req, udise) => {
  const { grade, program, schoolCode, readOnly } = req;
  if (!hasCumulativeReport(program, grade)) return NextResponse.json({ reports: [] });
  try {
    const tests = await getCumulativeTests(udise, grade, program);
    const reports = await Promise.all(
      (["jee", "neet"] as const).map((design) =>
        designReport({ schoolCode, program, grade, design }, tests[design], readOnly)
      )
    );
    return NextResponse.json({ reports: reports.filter((r) => r !== null) });
  } catch (error) {
    console.error("Cumulative-report list error:", error);
    return NextResponse.json({ error: "Failed to load the cumulative report" }, { status: 502 });
  }
});

/** The POST's JSON object; anything else reads as empty, which the checks below refuse. */
async function readBody(request: Request): Promise<Record<string, unknown>> {
  const body: unknown = await request.json().catch(() => null);
  return typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
}

// POST /api/quiz-analytics/[udise]/cumulative-reports
// Body: { grade, program, design: "jee" | "neet", regenerate? }
export async function POST(request: Request, { params }: { params: Promise<{ udise: string }> }) {
  const { udise } = await params;
  const body = await readBody(request);
  const req = await authorizeStudentSupport(udise, { program: body.program, grade: body.grade }, { requireEdit: true });
  if (!req.ok) return req.response;
  const { design } = body;
  if (!isCumulativeDesign(design)) {
    return NextResponse.json({ error: "design must be jee or neet" }, { status: 400 });
  }
  const { grade, program, school, schoolUdise } = req;
  if (!hasCumulativeReport(program, grade)) {
    return NextResponse.json({ error: "Not available for this program and grade" }, { status: 400 });
  }

  try {
    const scope = { schoolCode: school.code, program, grade, design };
    const [tests, jobs] = await Promise.all([
      getCumulativeTests(schoolUdise, grade, program, { fresh: true }).then((all) => all[design]),
      listCumulativeReportJobs(scope),
    ]);
    const { reason, sessionEndTime } = await cumulativeEligibility(tests, jobs ?? [], {
      regenerate: body.regenerate === true,
    });
    if (reason) {
      return NextResponse.json(
        { error: CUMULATIVE_BLOCKED_MESSAGE[reason], reason, session_end_time: sessionEndTime },
        { status: 409 }
      );
    }

    const students = await cumulativeStudents(school.id, grade, program, design);
    if (students.length === 0) {
      return NextResponse.json({ error: "No active students found for this school/cohort" }, { status: 400 });
    }

    const session = await getServerSession(authOptions);
    const result = await submitCumulativeReport(scope, {
      school: { udise: schoolUdise, code: school.code, name: school.name },
      tests,
      chapterScope: chapterScope(grade),
      students,
      requestedBy: session?.user?.email ?? null,
    });
    return NextResponse.json(result, { status: 202 });
  } catch (error) {
    console.error("Cumulative-report submit error:", error);
    return NextResponse.json({ error: "Failed to submit report job" }, { status: 502 });
  }
}
