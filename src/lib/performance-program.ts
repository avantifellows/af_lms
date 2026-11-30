import { NextResponse } from "next/server";
import {
  PMU_PROGRAM_ID,
  PROGRAM_ID_TO_LABEL,
  isPmuRole,
} from "@/lib/constants";
import { type UserPermission, getFeatureAccess, getProgramContextSync } from "@/lib/permissions";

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

// PMU roles are pinned to JNV NVS on every Performance (quiz-analytics) API
// (ADR 0007): a missing program becomes "JNV NVS" and any other program is
// refused, so editing the URL can't read another Program's results. A caller
// without `nvs_performance` view who asks for JNV NVS is refused (#553). Every
// other caller gets the requested program back unchanged.
export function resolvePerformanceProgram(
  permission: UserPermission | null | undefined,
  requested: string | undefined,
): PerformanceProgram {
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
