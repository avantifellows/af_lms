import { NextResponse } from "next/server";
import { authorizeSchoolAccess } from "./api-auth";
import { isNvsProgram } from "./constants";
import {
  canonicalSchoolUdise,
  performancePrograms,
  resolvePerformanceProgram,
} from "./performance-program";

type AuthorizedSchool = Extract<Awaited<ReturnType<typeof authorizeSchoolAccess>>, { authorized: true }>;

interface SupportScope {
  permission: Parameters<typeof performancePrograms>[0];
  schoolUdise: string;
  program: string;
  grade: number;
  schoolCode: string;
  school: AuthorizedSchool["school"];
  readOnly: boolean;
}

type Refused = { ok: false; response: NextResponse };

export type StudentSupportRequest =
  | ({ ok: true; searchParams: URLSearchParams } & SupportScope)
  | Refused;

const fail = (error: string, status: number): Refused => ({
  ok: false,
  response: NextResponse.json({ error }, { status }),
});

/** The refusal for a program Student support won't read, else null: none given,
 *  JNV NVS (unless the route allows it), or not one of the caller's programs. */
function refuseProgram(
  program: string | undefined,
  permission: Parameters<typeof performancePrograms>[0],
  allowNvs: boolean
): Refused | null {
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
 * param out. `requireEdit` also refuses read-only callers, for the writes.
 */
export async function authorizeStudentSupport(
  udise: string,
  named: { program: unknown; grade: unknown },
  { allowNvs = false, requireEdit = false }: { allowNvs?: boolean; requireEdit?: boolean } = {}
): Promise<({ ok: true } & SupportScope) | Refused> {
  const auth = await authorizeSchoolAccess(udise, {
    feature: "performance",
    ...(requireEdit ? { requireEdit } : {}),
  });
  if (!auth.authorized) return { ok: false, response: auth.response };

  const pinned = resolvePerformanceProgram(auth.permission, named.program ?? undefined);
  if (!pinned.ok) return { ok: false, response: pinned.response };
  const refused = refuseProgram(pinned.program, auth.permission, allowNvs);
  if (refused) return refused;

  const grade = Number(named.grade);
  if (!named.grade || !Number.isInteger(grade)) {
    return fail("grade must be an integer", 400);
  }
  return {
    ok: true,
    permission: auth.permission,
    schoolUdise: canonicalSchoolUdise(auth.school, udise),
    program: pinned.program!,
    grade,
    schoolCode: auth.school.code,
    school: auth.school,
    readOnly: auth.readOnly,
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
    const { searchParams } = new URL(request.url);
    const req = await authorizeStudentSupport(
      udise,
      { program: searchParams.get("program"), grade: searchParams.get("grade") },
      { allowNvs }
    );
    if (!req.ok) return req.response;
    return handler({ ...req, searchParams }, req.schoolUdise);
  };
}

/** The 400 for a `student` param that isn't a numeric id, else null. */
export function badStudentParam(student: string): NextResponse | null {
  if (/^\d+$/.test(student)) return null;
  return NextResponse.json({ error: "student must be a numeric id" }, { status: 400 });
}
