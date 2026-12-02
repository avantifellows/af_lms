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
      program: string | undefined;
      /** What the reads filter on (authorizePerformanceRead's programFilter). */
      programFilter: ProgramFilter;
      grade: number;
      sessionId: string;
      stream: string | undefined;
    }
  | { ok: false; response: NextResponse };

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
  const { auth, url, program, programFilter } = read;
  const gradeParam = url.searchParams.get("grade");
  const sessionId = url.searchParams.get("sessionId");

  if (!gradeParam || !sessionId) {
    return refuse("grade and sessionId are required");
  }
  const grade = Number(gradeParam);
  if (!Number.isInteger(grade)) return refuse("grade must be an integer");

  const outside = await refusePmuSessionOr502(auth.permission, udise, sessionId);
  if (outside) return { ok: false, response: outside };
  const nvsSession = await refuseNvsMonthlyTestSession(read.hidesNvs, sessionId);
  if (nvsSession) return { ok: false, response: nvsSession };

  return {
    ok: true,
    auth,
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

type QuestionRead = (
  udise: string,
  grade: number,
  sessionId: string,
  program: ProgramFilter,
  stream: string | undefined,
) => Promise<unknown[]>;

/**
 * A GET handler that answers `{ questions }` from one session's question-level
 * read (test-questions, student-questions): the session gate above, then the
 * read with its program filter; a failed read is a 500 with `failure`, logged
 * under `logLabel`.
 */
export function questionLevelGet(read: QuestionRead, logLabel: string, failure: string) {
  return async (request: Request, { params }: { params: Promise<{ udise: string }> }): Promise<NextResponse> => {
    const { udise } = await params;
    const session = await authorizeSessionRead(request, udise);
    if (!session.ok) return session.response;
    const { programFilter, grade, sessionId, stream } = session;
    try {
      return NextResponse.json({ questions: await read(udise, grade, sessionId, programFilter, stream) });
    } catch (error) {
      console.error(`${logLabel}:`, error);
      return NextResponse.json({ error: failure }, { status: 500 });
    }
  };
}
