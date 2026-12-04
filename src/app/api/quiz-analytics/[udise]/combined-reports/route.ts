import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { authorizeSchoolAccess } from "@/lib/api-auth";
import {
  hidesNvs,
  programFilterFor,
  resolvePerformanceProgram,
  withPerformanceRead,
} from "@/lib/performance-program";
import { refuseOutsidePmuSession } from "@/lib/performance-session-pin";
import { refuseNvsCombinedReportSession } from "./nvs-session-guard";
import {
  getSchoolRoster,
  filterActiveRosterStudents,
  type RosterFilters,
} from "@/lib/school-students";
import {
  submitCombinedReport,
  listCombinedReportJobs,
  ReportingServiceError,
} from "@/lib/reporting-service";
import {
  getSessionWindow,
  evaluateGenerationEligibility,
  BLOCKED_MESSAGE,
} from "@/lib/combined-report-eligibility";

// GET /api/quiz-analytics/[udise]/combined-reports?session_id=...
// List the combined-report jobs for this school + test (the Performance-tab view).
export const GET = withPerformanceRead(async ({ auth, url, hidesNvs: hideNvs }, udise) => {

  const sessionId = url.searchParams.get("session_id");
  if (!sessionId) {
    return NextResponse.json({ error: "session_id is required" }, { status: 400 });
  }

  try {
    // A PMU caller may only list a JNV NVS test's jobs (and their links).
    const outside = await refuseOutsidePmuSession(auth.permission, udise, sessionId);
    if (outside) return outside;
    // A caller who hides JNV NVS (#607) gets no reports for an NVS Monthly Test
    // or any non-monthly session JNV NVS students sat at this School: combined
    // reports cover the whole session, so they can't be filtered row by row.
    const nvsSession = await refuseNvsCombinedReportSession(
      hideNvs,
      auth.school.udise_code,
      sessionId,
    );
    if (nvsSession) return nvsSession;
    const jobs = await listCombinedReportJobs(sessionId, auth.school.code);
    // The panel renders its button from this, so it needs the same verdict the
    // POST route will apply — otherwise the button invites a click that 409s.
    const window = await getSessionWindow(sessionId);
    // A read-only caller is blocked before the test-state gate: POST will 403
    // them regardless of the session, so that is the verdict the button shows.
    const eligibility = auth.readOnly
      ? { allowed: false, reason: "read_only" as const }
      : evaluateGenerationEligibility(window, jobs);
    return NextResponse.json({
      jobs,
      session_end_time: window.endTimeUtcIso,
      can_generate: eligibility.allowed,
      blocked_reason: eligibility.reason ?? null,
      blocked_message: eligibility.reason
        ? BLOCKED_MESSAGE[eligibility.reason]
        : null,
    });
  } catch (error) {
    if (error instanceof ReportingServiceError) {
      console.error("Combined-report list error:", error.status, error.body);
    } else {
      console.error("Combined-report list error:", error);
    }
    return NextResponse.json(
      { error: "Failed to list report jobs" },
      { status: 502 },
    );
  }
});

/**
 * Why this caller may not generate a report for this session, or null: a PMU
 * caller only for a JNV NVS test (ADR 0007), and a caller who hides JNV NVS
 * never for an NVS Monthly Test or any session with JNV NVS students (#607).
 */
async function refuseGeneration(
  permission: Parameters<typeof refuseOutsidePmuSession>[0],
  hideNvs: boolean,
  udise: string,
  schoolUdise: string | null | undefined,
  sessionId: string,
): Promise<NextResponse | null> {
  return (
    (await refuseOutsidePmuSession(permission, udise, sessionId)) ??
    (await refuseNvsCombinedReportSession(hideNvs, schoolUdise, sessionId))
  );
}

const idText = (value: unknown) => (value != null ? String(value) : null);

/**
 * The School's roster narrowed to the cohort the test belongs to (and without
 * dropouts), so the combined report matches what the teacher sees for this
 * test, as the reporting engine's student ids.
 */
async function cohortStudents(schoolId: string, filters: RosterFilters) {
  const { students: roster } = await getSchoolRoster(schoolId);
  return filterActiveRosterStudents(roster, filters).map((s) => ({
    user_id: idText(s.user_id),
    student_id: idText(s.student_id),
    apaar_id: idText(s.apaar_id),
  }));
}

interface GenerateBody {
  session_id?: string;
  test_name?: string;
  grade?: number;
  /** Checked to be a string (else 400) by resolvePerformanceProgram. */
  program?: unknown;
  stream?: string;
  regenerate?: boolean;
}

/** The POST's JSON body, or a 400 when it isn't JSON or isn't an object. */
async function readGenerateBody(request: Request): Promise<GenerateBody | NextResponse> {
  const invalid = () => NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  try {
    const body: unknown = await request.json();
    return typeof body === "object" && body !== null && !Array.isArray(body) ? (body as GenerateBody) : invalid();
  } catch {
    return invalid();
  }
}

// POST /api/quiz-analytics/[udise]/combined-reports
// Body: { session_id, test_name?, grade?, program?, stream? }
// Builds the school roster (optionally narrowed to the test's grade/program/
// stream) and submits a combined-report job to the reporting engine.
export async function POST(
  request: Request,
  { params }: { params: Promise<{ udise: string }> },
) {
  const { udise } = await params;
  // Generating a report is work, not a read: read-only callers get 403 here
  // even though they can list and download existing reports via GET.
  const auth = await authorizeSchoolAccess(udise, { requireEdit: true, feature: "performance" });
  if (!auth.authorized) return auth.response;

  const body = await readGenerateBody(request);
  if (body instanceof NextResponse) return body;
  const pinned = resolvePerformanceProgram(auth.permission, body.program);
  if (!pinned.ok) return pinned.response;
  if (!body.session_id) {
    return NextResponse.json({ error: "session_id is required" }, { status: 400 });
  }

  try {
    const hideNvs = hidesNvs(auth.permission, auth.school);
    const refused = await refuseGeneration(
      auth.permission,
      hideNvs,
      udise,
      auth.school.udise_code,
      body.session_id,
    );
    if (refused) return refused;
    // Gate before doing any work: the session must have closed, and this test
    // must not already have an in-flight report. An existing finished report
    // only blocks unless the caller explicitly asked to regenerate.
    const [window, existingJobs] = await Promise.all([
      getSessionWindow(body.session_id),
      listCombinedReportJobs(body.session_id, auth.school.code),
    ]);
    const eligibility = evaluateGenerationEligibility(window, existingJobs, {
      regenerate: body.regenerate === true,
    });
    if (!eligibility.allowed && eligibility.reason) {
      return NextResponse.json(
        {
          error: BLOCKED_MESSAGE[eligibility.reason],
          reason: eligibility.reason,
          session_end_time: window.endTimeUtcIso,
        },
        { status: 409 },
      );
    }

    const students = await cohortStudents(auth.school.id, {
      grade: body.grade,
      program: programFilterFor(pinned.program, hideNvs),
      stream: body.stream,
    });

    if (students.length === 0) {
      return NextResponse.json(
        { error: "No active students found for this school/cohort" },
        { status: 400 },
      );
    }

    const session = await getServerSession(authOptions);
    const result = await submitCombinedReport({
      sessionId: body.session_id,
      testName: body.test_name ?? null,
      school: {
        udise,
        code: auth.school.code,
        name: auth.school.name,
      },
      students,
      requestedBy: session?.user?.email ?? null,
    });
    return NextResponse.json(result, { status: 202 });
  } catch (error) {
    if (error instanceof ReportingServiceError) {
      console.error("Combined-report submit error:", error.status, error.body);
    } else {
      console.error("Combined-report submit error:", error);
    }
    return NextResponse.json(
      { error: "Failed to submit report job" },
      { status: 502 },
    );
  }
}
