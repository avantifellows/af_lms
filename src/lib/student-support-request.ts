import { NextResponse } from "next/server";
import { authorizeSchoolAccess } from "./api-auth";
import { isNvsProgram } from "./constants";
import {
  canonicalSchoolUdise,
  performancePrograms,
  resolvePerformanceProgram,
} from "./performance-program";

export type StudentSupportRequest =
  | {
      ok: true;
      permission: Parameters<typeof performancePrograms>[0];
      schoolUdise: string;
      program: string;
      grade: number;
      schoolCode: string;
      searchParams: URLSearchParams;
    }
  | { ok: false; response: NextResponse };

const fail = (error: string, status: number): StudentSupportRequest => ({
  ok: false,
  response: NextResponse.json({ error }, { status }),
});

/** The refusal for a program Student support won't read, else null: none given,
 *  JNV NVS (unless the route allows it), or not one of the caller's programs. */
function refuseProgram(
  program: string | undefined,
  permission: Parameters<typeof performancePrograms>[0],
  allowNvs: boolean
): StudentSupportRequest | null {
  if (!program) return fail("program is required", 400);
  if (!allowNvs && isNvsProgram(program)) return fail("Not available for JNV NVS", 403);
  const allowed = performancePrograms(permission);
  if (allowed !== "all" && !allowed.has(program)) return fail("Access denied", 403);
  return null;
}

/**
 * Gate for the Student support reads: Performance access to the School, then
 * a program that is required, not JNV NVS, and one of the caller's programs
 * (the programs the grades route offers them, as MCP checks; admins pass).
 * Student support is for physical centres only; a route opts NVS in with
 * `allowNvs` (the Score journey, which a full test's Academic Levels read).
 * Unlike the chapter-test report's gate, a missing program is refused rather
 * than read as "not NVS", so an NVS-only School can't get in by leaving the
 * param out.
 */
async function authorizeStudentSupportRead(
  request: Request,
  udise: string,
  allowNvs: boolean
): Promise<StudentSupportRequest> {
  const auth = await authorizeSchoolAccess(udise, { feature: "performance" });
  if (!auth.authorized) return { ok: false, response: auth.response };

  const { searchParams } = new URL(request.url);
  const pinned = resolvePerformanceProgram(auth.permission, searchParams.get("program") || undefined);
  if (!pinned.ok) return { ok: false, response: pinned.response };
  const refused = refuseProgram(pinned.program, auth.permission, allowNvs);
  if (refused) return refused;

  const grade = Number(searchParams.get("grade"));
  if (!searchParams.get("grade") || !Number.isInteger(grade)) {
    return fail("grade must be an integer", 400);
  }
  return {
    ok: true,
    permission: auth.permission,
    schoolUdise: canonicalSchoolUdise(auth.school, udise),
    program: pinned.program!,
    grade,
    schoolCode: auth.school.code,
    searchParams,
  };
}

export type AuthorizedStudentSupportRequest = Extract<StudentSupportRequest, { ok: true }>;

/** A Student support GET handler: the gate above, then `handler`. */
export function withStudentSupportRead(
  handler: (req: AuthorizedStudentSupportRequest, udise: string) => Promise<NextResponse>,
  { allowNvs = false }: { allowNvs?: boolean } = {}
): (request: Request, context: { params: Promise<{ udise: string }> }) => Promise<NextResponse> {
  return async (request, { params }) => {
    const { udise } = await params;
    const req = await authorizeStudentSupportRead(request, udise, allowNvs);
    if (!req.ok) return req.response;
    return handler(req, req.schoolUdise);
  };
}

/** The 400 for a `student` param that isn't a numeric id, else null. */
export function badStudentParam(student: string): NextResponse | null {
  if (/^\d+$/.test(student)) return null;
  return NextResponse.json({ error: "student must be a numeric id" }, { status: 400 });
}
