import { NextResponse } from "next/server";
import { authorizeSchoolAccess } from "@/lib/api-auth";
import { authorizePerformanceRead } from "@/lib/performance-program";
import { refuseNvsMonthlyTestSession, refusePmuSessionOr502 } from "@/lib/performance-session-pin";
import type { ProgramFilter } from "@/lib/program-filter";

type AuthorizedSchool = Extract<
  Awaited<ReturnType<typeof authorizeSchoolAccess>>,
  { authorized: true }
>;

export type SessionReadRequest =
  | {
      ok: true;
      auth: AuthorizedSchool;
      /** Canonical school UDISE (`auth.school.udise_code?.trim() || udise`). */
      schoolUdise: string;
      program: string | undefined;
      /** What the reads filter on (authorizePerformanceRead's programFilter). */
      programFilter: ProgramFilter;
      grade: number;
      sessionId: string;
      stream: string | undefined;
    }
  | { ok: false; response: NextResponse };

export type AuthorizedSessionRead = Extract<SessionReadRequest, { ok: true }>;

// The shared gate for Performance routes that read one caller-named test
// session's results (test-deep-dive, test-questions, student-questions), in
// order: School access, the PMU program pin, grade/sessionId validation, then
// the PMU session pin (403 for a session that is not a JNV NVS test at this
// School, 502 when that lookup fails), then, for a caller who hides JNV NVS
// (#607), 403 for an NVS Monthly Test session (502 when that lookup fails).
// Other callers skip both session lookups.
export async function authorizeSessionRead(
  request: Request,
  udise: string,
): Promise<SessionReadRequest> {
  const read = await authorizePerformanceRead(request, udise);
  if (!read.ok) return read;
  const { auth, url, schoolUdise, program, programFilter } = read;
  const gradeParam = url.searchParams.get("grade");
  const sessionId = url.searchParams.get("sessionId");

  if (!gradeParam || !sessionId) {
    return refuse("grade and sessionId are required");
  }
  const grade = Number(gradeParam);
  if (!Number.isInteger(grade)) return refuse("grade must be an integer");

  const outside = await refusePmuSessionOr502(auth.permission, schoolUdise, sessionId);
  if (outside) return { ok: false, response: outside };
  const nvsSession = await refuseNvsMonthlyTestSession(read.hidesNvs, sessionId);
  if (nvsSession) return { ok: false, response: nvsSession };

  return {
    ok: true,
    auth,
    schoolUdise,
    program,
    programFilter,
    grade,
    sessionId,
    stream: url.searchParams.get("stream")?.toLowerCase() || undefined,
  };
}

function refuse(error: string): SessionReadRequest {
  return { ok: false, response: NextResponse.json({ error }, { status: 400 }) };
}

/**
 * A session-read GET handler: the gate above, then `handler`; anything it
 * throws is logged under `label` and answered 500 with `failure`.
 */
export function withSessionRead(
  label: string,
  failure: string,
  handler: (read: AuthorizedSessionRead, udise: string) => Promise<NextResponse>,
): (request: Request, context: { params: Promise<{ udise: string }> }) => Promise<NextResponse> {
  return async (request, { params }) => {
    const { udise } = await params;
    const read = await authorizeSessionRead(request, udise);
    if (!read.ok) return read.response;
    try {
      return await handler(read, read.schoolUdise);
    } catch (error) {
      console.error(`${label} error:`, error);
      return NextResponse.json({ error: failure }, { status: 500 });
    }
  };
}
