import { NextResponse } from "next/server";
import { authorizeSchoolAccess } from "@/lib/api-auth";
import {
  PMU_PROGRAM_ID,
  PROGRAM_ID_TO_LABEL,
  isPmuRole,
} from "@/lib/constants";
import { type UserPermission, getFeatureAccess, getProgramContextSync } from "@/lib/permissions";
import type { ProgramFilter } from "@/lib/program-filter";

type PerformanceProgram =
  | { ok: true; program: string | undefined }
  | { ok: false; response: NextResponse };

const NVS_PROGRAM = PROGRAM_ID_TO_LABEL[PMU_PROGRAM_ID];

const accessDenied = (): PerformanceProgram => ({
  ok: false,
  response: NextResponse.json({ error: "Access denied" }, { status: 403 }),
});

/**
 * Whether the caller may read JNV NVS results on the old Performance
 * (quiz-analytics) routes: only `nvs_performance` viewers (Admin and the PMU
 * roles, #553). Teachers, Program Managers and program admins keep
 * Performance for physical-centre programs only.
 */
export function canReadNvsPerformance(permission: UserPermission | null | undefined): boolean {
  return getFeatureAccess(permission ?? null, "nvs_performance").canView;
}

const badProgram = (): PerformanceProgram => ({
  ok: false,
  response: NextResponse.json({ error: "program must be a string" }, { status: 400 }),
});

// PMU roles are pinned to JNV NVS on every Performance (quiz-analytics) API
// (ADR 0007): a missing program becomes "JNV NVS" and any other program is
// refused, so editing the URL can't read another Program's results. A caller
// without `nvs_performance` view who asks for JNV NVS is refused (#553), and a
// non-admin/non-PMU caller with zero readable performance programs (e.g.
// `program_ids: [64]` only, or empty program context) is refused before any
// query runs so an omitted `program` param cannot fall back to `{ exclude: "JNV NVS" }`
// and read CoE data. Every other caller gets the requested program back
// unchanged. A `program` that is present but not a string (a JSON body can
// send `{"exclude": "x"}`, which would pass as a ProgramFilter and undo the
// JNV NVS exclusion, #607) is a 400 for everyone, before anything else; "" is
// no program.
export function resolvePerformanceProgram(
  permission: UserPermission | null | undefined,
  rawRequested: unknown,
): PerformanceProgram {
  if (rawRequested !== undefined && typeof rawRequested !== "string") return badProgram();
  const requested = rawRequested || undefined;
  if (!hasPerformanceProgramAccess(permission)) return accessDenied();
  if (!permission || !isPmuRole(permission.role)) {
    if (requested === NVS_PROGRAM && !canReadNvsPerformance(permission)) return accessDenied();
    return { ok: true, program: requested };
  }
  if (requested === undefined || requested === NVS_PROGRAM) {
    return { ok: true, program: NVS_PROGRAM };
  }
  return accessDenied();
}

/**
 * Canonical school UDISE for warehouse/reporting queries: prefer the school
 * row's `udise_code` over the URL param (which may be a 5-digit `school.code`),
 * falling back to the URL param when `udise_code` is absent or blank.
 */
export function canonicalSchoolUdise(
  school: { udise_code?: string | null },
  fallbackUdise: string,
): string {
  return school.udise_code?.trim() || fallbackUdise;
}

/**
 * Whether this caller's Performance reads at this School must leave out JNV
 * NVS (#607): a caller without `nvs_performance` (teachers, Program Managers,
 * program admins) at a JNV School, the only Schools with JNV NVS Students and
 * NVS Monthly Test Papers. Every read then drops JNV NVS Students' rows even
 * when no program is named, and refuses or hides NVS Monthly Test sessions.
 * Other Schools, and `nvs_performance` viewers, read exactly as before.
 */
export function hidesNvs(
  permission: UserPermission | null | undefined,
  school: { af_school_category?: string | null },
): boolean {
  return Boolean(permission) && !canReadNvsPerformance(permission) && school.af_school_category === "JNV";
}

/**
 * The program filter a read applies: the resolved program, else (no program
 * named) JNV NVS left out when the caller `hidesNvs`, else every row.
 */
export function programFilterFor(program: string | undefined, hideNvs: boolean): ProgramFilter {
  if (program || !hideNvs) return program;
  return { exclude: NVS_PROGRAM };
}

type AuthorizedSchool = Extract<Awaited<ReturnType<typeof authorizeSchoolAccess>>, { authorized: true }>;

export type PerformanceRead =
  | {
      ok: true;
      auth: AuthorizedSchool;
      url: URL;
      /** Canonical school UDISE (`auth.school.udise_code?.trim() || udise`). */
      schoolUdise: string;
      /** The program named (or pinned), as resolvePerformanceProgram gives it. */
      program: string | undefined;
      /** What the reads filter on: `program`, or JNV NVS left out (programFilterFor). */
      programFilter: ProgramFilter;
      /** See hidesNvs. */
      hidesNvs: boolean;
    }
  | { ok: false; response: NextResponse };

/**
 * The gate every Performance read starts with: Performance access to the
 * School, then the program pin above on the `program` query param, then the
 * JNV NVS exclusion for callers who may not read it (#607).
 */
export async function authorizePerformanceRead(request: Request, udise: string): Promise<PerformanceRead> {
  const auth = await authorizeSchoolAccess(udise, { feature: "performance" });
  if (!auth.authorized) return { ok: false, response: auth.response };
  const url = new URL(request.url);
  const pinned = resolvePerformanceProgram(auth.permission, url.searchParams.get("program") || undefined);
  if (!pinned.ok) return pinned;
  const hideNvs = hidesNvs(auth.permission, auth.school);
  return {
    ok: true,
    auth,
    url,
    schoolUdise: canonicalSchoolUdise(auth.school, udise),
    program: pinned.program,
    programFilter: programFilterFor(pinned.program, hideNvs),
    hidesNvs: hideNvs,
  };
}

/** A Performance GET handler: the gate above, then `handler` with what it let through. */
export function withPerformanceRead(
  handler: (read: Extract<PerformanceRead, { ok: true }>, udise: string) => Promise<NextResponse>,
): (request: Request, context: { params: Promise<{ udise: string }> }) => Promise<NextResponse> {
  return async (request, { params }) => {
    const { udise } = await params;
    const read = await authorizePerformanceRead(request, udise);
    if (!read.ok) return read.response;
    return handler(read, read.schoolUdise);
  };
}

/**
 * The Performance programs (BigQuery `student_program` labels) a caller may
 * read: "all" for admins (read-only too) and a caller with no permission row,
 * the pinned JNV NVS for PMU roles, else the labels of the programs
 * getProgramContextSync gives them: their program_ids plus the program of
 * each centre seat, so a teacher whose access comes only from their seat can
 * read their centre's program; never JNV NVS without `nvs_performance`
 * (#553). (The grades route still offers only the program_ids' programs, so
 * MCP's program guard is narrower for them.)
 */
export function performancePrograms(permission: UserPermission | null | undefined): "all" | Set<string> {
  if (!permission || permission.role === "admin") return "all";
  if (isPmuRole(permission.role)) return new Set([NVS_PROGRAM]);
  const readsNvs = canReadNvsPerformance(permission);
  return new Set(
    getProgramContextSync(permission)
      .programIds.map((id) => PROGRAM_ID_TO_LABEL[id])
      .filter((label): label is string => Boolean(label) && (readsNvs || label !== NVS_PROGRAM)),
  );
}

/**
 * Whether the caller has at least one readable Performance program ("all" for
 * admins/null, JNV NVS for PMU roles, or at least one non-NVS program from
 * `program_ids` / centre seats for other roles).
 */
export function hasPerformanceProgramAccess(permission: UserPermission | null | undefined): boolean {
  const allowed = performancePrograms(permission);
  return allowed === "all" || allowed.size > 0;
}
