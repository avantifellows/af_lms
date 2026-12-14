import { query } from "./db";
import {
  BLENDED_ROLES,
  isBlendedRole,
  ALUMNI_MANAGER_ROLE,
  isAlumniRole,
  COMMS_ROLE,
  isCommsRole,
  PHYSICAL_CENTRE_PROGRAM_IDS,
  PMU_PROGRAM_ID,
  PMU_ROLES,
  isPmuRole,
  PROGRAM_IDS,
  PROGRAM_IDS_ORDERED,
} from "./constants";
import { VISIT_MANAGER_SEAT_ROLES } from "./staff-shared";

// Re-exported from constants so existing `@/lib/permissions` imports keep
// working while the definitions live in a client-safe module.
export { PHYSICAL_CENTRE_PROGRAM_IDS, PROGRAM_IDS, PROGRAM_IDS_ORDERED };

// Permission levels (school scope only)
export type AccessLevel = 1 | 2 | 3;
// 1 = Single school access
// 2 = Region access (all schools in a region)
// 3 = All schools access

// User roles
const USER_ROLES = [
  "teacher",
  "program_manager",
  "program_admin",
  "holistic_mentorship_admin",
  "admin",
  ...PMU_ROLES,
  ...BLENDED_ROLES,
  ALUMNI_MANAGER_ROLE,
  COMMS_ROLE,
] as const;
export type UserRole = (typeof USER_ROLES)[number];

export function isUserRole(value: unknown): value is UserRole {
  return typeof value === "string" && USER_ROLES.includes(value as UserRole);
}

// Feature types for permission checking
export type Feature =
  | "students"
  | "visits"
  | "curriculum"
  | "holistic_mentorship"
  | "performance"
  | "summary_stats"
  | "pm_dashboard"
  | "quiz_sessions"
  | "teacher_feedback"
  | "blended_learning"
  | "alumni"
  | "test_attendance"
  | "nvs_performance"
  | "exam_passwords"
  | "ai_test_insights"
  | "comms_photos";

// Feature access levels
export type FeatureAccess = "none" | "view" | "edit";

// Feature permission matrix: feature → role → access level
// PMU roles (ADR 0007) get students, performance, test_attendance and
// nvs_performance only;
// every other feature is "none" at every level, whatever their program
// context says. test_attendance (#517) is view-only and NVS-only by design:
// the School page and its API add the JNV and NVS-roster checks.
// Blended Learning roles get blended_learning only; every other feature is
// "none" (and the shared permission lookup denies them anyway).
// alumni_manager (ADR 0008) gets alumni only — never students.
const FEATURE_PERMISSIONS: Record<Feature, Record<UserRole, FeatureAccess>> = {
  students: { teacher: "edit", program_manager: "edit", program_admin: "edit", holistic_mentorship_admin: "none", admin: "edit", pmu_manager: "edit", pmu_govt_school_user: "edit", blended_mentor: "none", blended_admin: "none", alumni_manager: "none", comms: "none" },
  visits: { teacher: "none", program_manager: "edit", program_admin: "edit", holistic_mentorship_admin: "none", admin: "edit", pmu_manager: "none", pmu_govt_school_user: "none", blended_mentor: "none", blended_admin: "none", alumni_manager: "none", comms: "none" },
  curriculum: { teacher: "edit", program_manager: "view", program_admin: "edit", holistic_mentorship_admin: "none", admin: "edit", pmu_manager: "none", pmu_govt_school_user: "none", blended_mentor: "none", blended_admin: "none", alumni_manager: "none", comms: "none" },
  holistic_mentorship: { teacher: "edit", program_manager: "view", program_admin: "view", holistic_mentorship_admin: "edit", admin: "edit", pmu_manager: "none", pmu_govt_school_user: "none", blended_mentor: "none", blended_admin: "none", alumni_manager: "none", comms: "none" },
  performance: { teacher: "view", program_manager: "view", program_admin: "view", holistic_mentorship_admin: "none", admin: "view", pmu_manager: "view", pmu_govt_school_user: "view", blended_mentor: "none", blended_admin: "none", alumni_manager: "none", comms: "none" },
  summary_stats: { teacher: "none", program_manager: "view", program_admin: "view", holistic_mentorship_admin: "none", admin: "view", pmu_manager: "none", pmu_govt_school_user: "none", blended_mentor: "none", blended_admin: "none", alumni_manager: "none", comms: "none" },
  pm_dashboard: { teacher: "none", program_manager: "view", program_admin: "view", holistic_mentorship_admin: "none", admin: "view", pmu_manager: "none", pmu_govt_school_user: "none", blended_mentor: "none", blended_admin: "none", alumni_manager: "none", comms: "none" },
  quiz_sessions: { teacher: "edit", program_manager: "view", program_admin: "view", holistic_mentorship_admin: "none", admin: "view", pmu_manager: "none", pmu_govt_school_user: "none", blended_mentor: "none", blended_admin: "none", alumni_manager: "none", comms: "none" },
  // PM-driven: a PM/admin sets up student feedback ABOUT teachers, so teachers
  // must not have edit (or view) here. Mirrors `visits`, which main widened to
  // program_admin: "edit" — feedback setup is the same class of PM fieldwork.
  // `holistic_mentorship_admin` is scoped to its own feature only.
  teacher_feedback: { teacher: "none", program_manager: "edit", program_admin: "edit", holistic_mentorship_admin: "none", admin: "edit", pmu_manager: "none", pmu_govt_school_user: "none", blended_mentor: "none", blended_admin: "none", alumni_manager: "none", comms: "none" },
  blended_learning: { teacher: "none", program_manager: "none", program_admin: "none", holistic_mentorship_admin: "none", admin: "edit", pmu_manager: "none", pmu_govt_school_user: "none", blended_mentor: "edit", blended_admin: "edit", alumni_manager: "none", comms: "none" },
  alumni: { teacher: "none", program_manager: "none", program_admin: "none", holistic_mentorship_admin: "none", admin: "edit", pmu_manager: "none", pmu_govt_school_user: "none", blended_mentor: "none", blended_admin: "none", alumni_manager: "edit", comms: "none" },
  // Not NVS-gated: it exists for NVS-only users. No edit level, so read_only keeps view.
  test_attendance: { teacher: "none", program_manager: "none", program_admin: "none", holistic_mentorship_admin: "none", admin: "view", pmu_manager: "view", pmu_govt_school_user: "view", blended_mentor: "none", blended_admin: "none", alumni_manager: "none", comms: "none" },
  // The NVS Performance tab (#553). Like test_attendance: view-only, not
  // NVS-gated here; its gate adds the JNV check. Its viewers must stay a
  // subset of `performance` viewers: the NVS view reuses the combined-reports
  // routes, which gate on `performance`.
  nvs_performance: { teacher: "none", program_manager: "none", program_admin: "none", holistic_mentorship_admin: "none", admin: "view", pmu_manager: "view", pmu_govt_school_user: "view", blended_mentor: "none", blended_admin: "none", alumni_manager: "none", comms: "none" },
  // Revealing a decrypted exam-portal password on the Exams tab. Only "view"
  // means anything; setting or replacing a password rides on `students` edit.
  // School scope comes from canAccessStudent, so a teacher sees their own
  // schools' Students and a PM their assigned schools'. Programs confirmed
  // teachers and PMs must be able to see it; admins and program admins may.
  exam_passwords: { teacher: "view", program_manager: "view", program_admin: "view", holistic_mentorship_admin: "none", admin: "view", pmu_manager: "none", pmu_govt_school_user: "none", blended_mentor: "none", blended_admin: "none", alumni_manager: "none", comms: "none" },
  // AI Test Insights (#550): physical centres only, so NVS-gated. Only a
  // Teacher generates a Test Insight (edit; read_only downgrades to view);
  // Program Managers, Program Admins and Admins read and never generate.
  // List and Student scope come from src/lib/ai-test-insights-access.ts.
  ai_test_insights: { teacher: "edit", program_manager: "view", program_admin: "view", holistic_mentorship_admin: "none", admin: "view", pmu_manager: "none", pmu_govt_school_user: "none", blended_mentor: "none", blended_admin: "none", alumni_manager: "none", comms: "none" },
  // Centre photos (lms-photos v1): student portraits and centre events. Everyone
  // who works with a School manages its photos (Comms mostly works through
  // Teachers); the Comms role gets every School through its own policy
  // (src/lib/comms-photos-access.ts). Not NVS-gated.
  comms_photos: { teacher: "edit", program_manager: "edit", program_admin: "edit", holistic_mentorship_admin: "none", admin: "edit", pmu_manager: "none", pmu_govt_school_user: "none", blended_mentor: "none", blended_admin: "none", alumni_manager: "none", comms: "edit" },
};

// Features gated to CoE/Nodal programs only (NVS-only users get "none")
const NVS_GATED_FEATURES: Set<Feature> = new Set([
  "visits", "curriculum", "pm_dashboard", "summary_stats", "quiz_sessions",
  "teacher_feedback", "ai_test_insights",
]);

export interface FeatureAccessResult {
  access: FeatureAccess;
  canView: boolean;
  canEdit: boolean;
}

/**
 * Get the feature access level for a user.
 * Handles NVS-only gating and read_only downgrade.
 */
export function getFeatureAccess(
  permission: UserPermission | null,
  feature: Feature,
): FeatureAccessResult {
  const none: FeatureAccessResult = { access: "none", canView: false, canEdit: false };

  if (!permission) return none;

  // Look up base access from matrix
  let access = FEATURE_PERMISSIONS[feature]?.[permission.role] ?? "none";

  // NVS-only gating: force "none" for gated features if user lacks CoE/Nodal
  if (access !== "none" && NVS_GATED_FEATURES.has(feature)) {
    const context = getProgramContextSync(permission);
    if (!context.hasCoEOrNodal) {
      access = "none";
    }
  }

  // read_only downgrade: "edit" → "view"
  if (access === "edit" && permission.read_only) {
    access = "view";
  }

  return {
    access,
    canView: access !== "none",
    canEdit: access === "edit",
  };
}

/**
 * Check if a user owns a record (for per-row edit gating).
 * Returns true if the user's program_ids include the record's program_id.
 */
export function ownsRecord(
  permission: UserPermission | null,
  programId: number | string | null,
): boolean {
  if (!permission) return false;
  // PMU roles own only JNV NVS records — not unassigned ones, and never by
  // their row's program_ids.
  if (isPmuRole(permission.role)) {
    return programId !== null && Number(programId) === PMU_PROGRAM_ID;
  }
  // Admins own everything
  if (permission.role === "admin") return true;
  // Unassigned records are editable by anyone with feature-level edit
  if (programId === null) return true;
  // Check program_ids. Coerce before comparing: pg returns bigint columns
  // (e.g. batch.program_id) as strings, and [1].includes("1") is false.
  if (!permission.program_ids || permission.program_ids.length === 0) return false;
  return permission.program_ids.includes(Number(programId));
}

export interface UserPermission {
  email: string;
  level: AccessLevel;
  role: UserRole;
  school_codes?: string[] | null;
  regions?: string[] | null;
  program_ids?: number[] | null;
  read_only?: boolean;
  // db-service `user` PK (user_permission.user_id, live prod + staging via #545).
  // Carried so the scope resolver can find this person's centre seats without a
  // second email→user lookup. Selected in getUserPermission (single column, no
  // join — the hot path stays lean).
  user_id?: number | null;
  // Effective school/centre scope, populated only by getResolvedPermission /
  // resolveScope (NOT by getUserPermission). When present, canAccessSchoolSync
  // grants seat-derived schools on top of the level switch. Absent on a bare
  // getUserPermission result, which behaves exactly as before.
  scope?: ResolvedScope;
}

// Effective, DB-resolved access scope. `schools` is the union of explicit
// school_codes/regions and centre-seat-derived schools; `centres` is the set of
// centres the person holds a seat at. "all" short-circuits for level-3 admins.
export interface ResolvedScope {
  schools: Set<string> | "all";
  centres: Set<number> | "all";
  // Programs reachable via the person's centre seats (each centre belongs to
  // exactly one program). Unioned with explicit program_ids by
  // getProgramContextSync, so a seated user is never locked out of the program
  // their seat implies even when program_ids is empty. "all" for level-3 admins.
  programs: Set<number> | "all";
  // Schools of the active centres where the person holds a visit-manager seat
  // (VISIT_MANAGER_SEAT_ROLES: APM, PM, SPM, PH). They read every Visit at these
  // Schools, whoever made it (#291). Absent means none; level-3 admins already
  // read every Visit through their role.
  visitManagedSchools?: Set<string>;
}

// Program permission context
export interface ProgramPermissionContext {
  hasAccess: boolean;
  programIds: number[];
  isNVSOnly: boolean;
  hasCoEOrNodal: boolean;
}

// The permission every Student, School, centre and admin gate reads. This is
// the single deny-point (ADR 0008 shape): Blended Learning, alumni and comms
// roles resolve to null here, so getResolvedPermission, canAccessSchool,
// canAccessStudent, isAdmin and every existing guard refuse them by default.
// Only Blended Learning code reads the Blended Learning roles, through
// getBlendedLearningPermission, and only alumni code reads the alumni roles,
// through getAlumniPermission, and only comms photos code reads the comms role,
// through getCommsPhotosPermission.
export async function getUserPermission(
  email: string
): Promise<UserPermission | null> {
  const permission = await readPermissionRow(email);
  if (!permission) return null;
  return isBlendedRole(permission.role) || isAlumniRole(permission.role) || isCommsRole(permission.role)
    ? null
    : permission;
}

// The permission for comms photo surfaces: any role, with resolved scope. Only
// the comms photos access policy calls it; it still checks the "comms_photos"
// feature and, for every role but comms, School scope.
export async function getCommsPhotosPermission(
  email: string
): Promise<UserPermission | null> {
  const permission = await readPermissionRow(email);
  if (!permission) return null;
  if (isCommsRole(permission.role)) return permission;
  return { ...permission, scope: await resolveScope(permission) };
}

// The permission row for the Blended Learning access policy: any role, no
// resolved scope (Blended Learning has no School scope). Callers still check
// the "blended_learning" feature through getFeatureAccess.
export async function getBlendedLearningPermission(
  email: string
): Promise<UserPermission | null> {
  return readPermissionRow(email);
}

// The permission for alumni surfaces: any role, with resolved scope. Callers
// still check the "alumni" feature (getFeatureAccess) and scope.
export async function getAlumniPermission(
  email: string
): Promise<UserPermission | null> {
  const permission = await readPermissionRow(email);
  if (!permission) return null;
  return { ...permission, scope: await resolveScope(permission) };
}

async function readPermissionRow(
  email: string
): Promise<UserPermission | null> {
  // `revoked_at IS NULL` is the single enforcement point for "marked exited":
  // a revoked person resolves to no permissions everywhere this is called —
  // login lands on pages that gate on it, isAdmin, canAccessSchool, the admin
  // guards.
  const results = await query<{
    email: string;
    level: number;
    role: string;
    school_codes: string[] | null;
    regions: string[] | null;
    program_ids: number[] | null;
    read_only: boolean;
    user_id: number | string | null;
  }>(
    `SELECT email, level, role, school_codes, regions, program_ids, read_only, user_id
     FROM user_permission
     WHERE LOWER(email) = LOWER($1) AND revoked_at IS NULL`,
    [email]
  );

  if (results.length === 0) return null;

  const row = results[0];
  return {
    email: row.email,
    level: row.level as AccessLevel,
    role: (row.role || "teacher") as UserRole,
    school_codes: row.school_codes,
    regions: row.regions,
    program_ids: row.program_ids,
    read_only: row.read_only,
    user_id: row.user_id == null ? null : Number(row.user_id),
  };
}

// The user's seats (centre_positions.user_id): centre id, seat role, and whether
// the centre is active.
async function seatsForUser(
  userId: number
): Promise<{ centreId: number; role: string; centreActive: boolean }[]> {
  const rows = await query<{ centre_id: number | string; role: string; centre_active: boolean | null }>(
    `SELECT DISTINCT cp.centre_id, cp.role, c.is_active IS TRUE AS centre_active
     FROM centre_positions cp
     LEFT JOIN centres c ON c.id = cp.centre_id
     WHERE cp.user_id = $1 AND cp.deleted_at IS NULL`,
    [userId]
  );
  return rows.map((r) => ({
    centreId: Number(r.centre_id),
    role: r.role,
    centreActive: r.centre_active === true,
  }));
}

// School codes for a set of centres (centres.school_id → school.code). Returns
// [] for empty input rather than issuing a `= ANY('{}')` query.
async function schoolCodesForCentres(centreIds: number[]): Promise<string[]> {
  if (centreIds.length === 0) return [];
  const rows = await query<{ code: string }>(
    `SELECT DISTINCT s.code
     FROM centres c
     JOIN school s ON s.id = c.school_id
     WHERE c.id = ANY($1) AND c.school_id IS NOT NULL`,
    [centreIds]
  );
  return rows.map((r) => r.code);
}

// Program ids for a set of centres (centres.program_id). Each centre belongs to
// exactly one program, so this is the seat-derived program scope. Returns [] for
// empty input rather than issuing a `= ANY('{}')` query.
async function programsForCentres(centreIds: number[]): Promise<number[]> {
  if (centreIds.length === 0) return [];
  const rows = await query<{ program_id: number | string }>(
    `SELECT DISTINCT program_id
     FROM centres
     WHERE id = ANY($1) AND program_id IS NOT NULL`,
    [centreIds]
  );
  return rows.map((r) => Number(r.program_id));
}

// True only for Postgres "undefined_table" / "undefined_column" errors — the
// signal that the centre-seat schema hasn't been migrated on this environment
// yet. Used to scope resolveScope's degrade-to-explicit fallback to that case
// alone (transient failures must propagate, not silently empty the scope).
function isMissingSchemaError(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return code === "42P01" || code === "42703";
}

// school_codes is the level-1 scope mechanism; level-2's explicit scope is
// regions (kept lazy in canAccessSchoolSync's switch), so only seed school_codes
// for level 1 — seeding it for level 2 would over-grant the additive check and
// diverge from the level switch.
function explicitLevelOneSchools(p: UserPermission): Set<string> {
  return new Set<string>(p.level === 1 ? p.school_codes ?? [] : []);
}

// PMU roles (ADR 0007) and alumni roles (ADR 0008) never hold centre seats:
// skip the seat lookup so a stale centre_positions row grants no School,
// centre or program. Level 3 reaches every School but no centre.
function resolveSeatlessScope(p: UserPermission): ResolvedScope {
  return {
    schools: p.level === 3 ? "all" : explicitLevelOneSchools(p),
    centres: new Set<number>(),
    programs: new Set<number>(),
  };
}

// Adds the user's centre seats, and the schools and programs those centres
// belong to, into the given sets (mutated in place, in that order). Also adds
// the schools of their visit-manager seats into visitManagedSchools.
async function addSeatScope(
  userId: number,
  schools: Set<string>,
  centres: Set<number>,
  programs: Set<number>,
  visitManagedSchools: Set<string>
): Promise<void> {
  try {
    const seats = await seatsForUser(userId);
    const centreIds = [...new Set(seats.map((s) => s.centreId))];
    centreIds.forEach((id) => centres.add(id));
    for (const code of await schoolCodesForCentres(centreIds)) {
      schools.add(code);
    }
    for (const programId of await programsForCentres(centreIds)) {
      programs.add(programId);
    }
    const managerRoles: readonly string[] = VISIT_MANAGER_SEAT_ROLES;
    const managedCentreIds = [
      ...new Set(
        seats
          // An inactive centre's seat oversees nothing (staff-admin also skips them).
          .filter((s) => s.centreActive && managerRoles.includes(s.role))
          .map((s) => s.centreId)
      ),
    ];
    for (const code of await schoolCodesForCentres(managedCentreIds)) {
      visitManagedSchools.add(code);
    }
  } catch (err) {
    // The centre tables/columns may not exist yet on an environment that
    // hasn't run the seat migration — degrade to explicit-only scope in that
    // one case. Any other error (a transient DB failure) must propagate:
    // swallowing it would silently hand a *seated* staff member an empty
    // scope (their explicit school_codes were cleared by strict exclusivity),
    // i.e. lock them out of their own data while showing no error.
    if (!isMissingSchemaError(err)) throw err;
  }
}

// Resolve a permission's effective scope: explicit school_codes ∪ centre-seat-
// derived schools. Regions stay handled lazily by canAccessSchoolSync's level-2
// branch (no eager region→school expansion here, so level-2 semantics are
// unchanged). The union is additive and safe today because backfilled seats were
// derived from school_codes (seat schools ⊆ school_codes); strict per-user
// exclusivity (B2) makes seats the sole source for seated staff.
export async function resolveScope(p: UserPermission): Promise<ResolvedScope> {
  if (isPmuRole(p.role) || isAlumniRole(p.role)) return resolveSeatlessScope(p);

  if (p.level === 3) return { schools: "all", centres: "all", programs: "all" };

  const schools = explicitLevelOneSchools(p);
  const centres = new Set<number>();
  // Seat-derived programs only — explicit program_ids are unioned in by
  // getProgramContextSync, which is where program access is actually decided.
  const programs = new Set<number>();
  const visitManagedSchools = new Set<string>();

  if (p.user_id != null) {
    await addSeatScope(p.user_id, schools, centres, programs, visitManagedSchools);
  }

  return { schools, centres, programs, visitManagedSchools };
}

// getUserPermission + resolved scope. Use this (not getUserPermission) anywhere
// school/centre access is actually decided, so canAccessSchoolSync sees seats.
export async function getResolvedPermission(
  email: string
): Promise<UserPermission | null> {
  const permission = await getUserPermission(email);
  if (!permission) return null;
  return { ...permission, scope: await resolveScope(permission) };
}

export function canAccessSchoolSync(
  permission: UserPermission | null,
  schoolCode: string,
  schoolRegion?: string
): boolean {
  if (!permission) return false;
  // Seat-derived scope (populated by getResolvedPermission) grants access
  // additively, regardless of level — a teacher seated at a centre reaches that
  // centre's school even if it isn't in their explicit school_codes. Absent
  // scope (bare getUserPermission) falls straight through to the level switch,
  // so existing callers are unaffected.
  if (
    permission.scope &&
    permission.scope.schools !== "all" &&
    permission.scope.schools.has(schoolCode)
  ) {
    return true;
  }
  switch (permission.level) {
    case 3: return true;
    case 2: return permission.regions?.includes(schoolRegion || "") || false;
    case 1: return permission.school_codes?.includes(schoolCode) || false;
    default: return false;
  }
}

// Centre-native access check for callers that hold a centre id directly. Reads
// the resolved seat set; level-3 (scope "all") reaches every centre.
export function canAccessCentreSync(
  permission: UserPermission | null,
  centreId: number
): boolean {
  if (!permission) return false;
  if (permission.scope?.centres === "all") return true;
  return permission.scope?.centres instanceof Set
    ? permission.scope.centres.has(centreId)
    : false;
}

// True when the user holds at least one centre seat — i.e. their centre access
// is seat-scoped and they see ONLY their seat centres. Level-3 admins (scope
// "all") are NOT "seated": they see everything, handled separately.
export function isCentreSeated(permission: UserPermission | null): boolean {
  const centres = permission?.scope?.centres;
  return centres instanceof Set && centres.size > 0;
}

// The single home for "is this user confined to their centre(s)?" — one rule for
// every surface that must not show a confined user whole-school data: the school
// roster page gate, the dashboard's school-scoped tab, and the student search.
// Keeping it here is the point. When the confinement rule changes (e.g. if it
// narrows to teachers only, leaving PMs their school access) every surface moves
// together instead of the UI hiding a tab whose API still answers.
export function getCentreConfinement(permission: UserPermission | null): {
  confined: boolean;
  centreIds: number[];
} {
  if (!isCentreSeated(permission)) return { confined: false, centreIds: [] };
  const centres = permission!.scope!.centres as Set<number>;
  return { confined: true, centreIds: [...centres] };
}

// The single home for "may this user view this centre?": admins and users
// seated at the centre pass; a seatless school/region manager falls back to
// their school access. Both the dashboard's centre-list scoping
// (resolveCentreAccess) and the centre page gate derive from this same rule.
export function canViewCentre(
  permission: UserPermission | null,
  centre: { centreId: number; schoolCode: string; schoolRegion?: string }
): boolean {
  // PMU roles have no centre access at all — no fallback to School access.
  if (permission && isPmuRole(permission.role)) return false;
  if (canAccessCentreSync(permission, centre.centreId)) return true;
  // A seated user is confined to their seats; only a seatless manager reaches
  // a centre purely via school access.
  return (
    !isCentreSeated(permission) &&
    canAccessSchoolSync(permission, centre.schoolCode, centre.schoolRegion)
  );
}

export async function canAccessSchool(
  email: string | null,
  schoolCode: string,
  schoolRegion?: string
): Promise<boolean> {
  if (!email) return false;
  const permission = await getResolvedPermission(email);
  // For level-2 (region) users, look up the school's region if not provided
  if (permission?.level === 2 && !schoolRegion) {
    const result = await query<{ region: string }>(
      `SELECT region FROM school WHERE code = $1`,
      [schoolCode]
    );
    schoolRegion = result[0]?.region;
  }
  return canAccessSchoolSync(permission, schoolCode, schoolRegion);
}

export function hasMultipleSchools(permission: UserPermission | null): boolean {
  if (!permission) return false;
  return permission.level >= 2 ||
    (permission.school_codes !== null && (permission.school_codes?.length ?? 0) > 1) ||
    (permission.scope?.schools instanceof Set && permission.scope.schools.size > 1);
}

export async function getAccessibleSchoolCodes(
  email: string,
  existingPermission?: UserPermission | null
): Promise<string[] | "all"> {
  const permission =
    existingPermission !== undefined
      ? existingPermission
      : await getResolvedPermission(email);
  if (!permission) return [];

  if (permission.level === 3) return "all";

  // Resolved scope = explicit school_codes ∪ centre-seat schools. Resolve here
  // if the caller handed us a bare (unresolved) permission so seat schools are
  // still included.
  const scope = permission.scope ?? (await resolveScope(permission));
  if (scope.schools === "all") return "all";

  const codes = new Set<string>(scope.schools);

  // Level 2: also expand the user's assigned regions to concrete JNV codes.
  if (permission.level === 2 && permission.regions && permission.regions.length > 0) {
    const schools = await query<{ code: string }>(
      `SELECT code FROM school
       WHERE af_school_category = 'JNV'
         AND region = ANY($1)`,
      [permission.regions]
    );
    for (const s of schools) codes.add(s.code);
  }

  return [...codes];
}

export async function isAdmin(email: string): Promise<boolean> {
  const permission = await getUserPermission(email);
  return permission?.role === "admin";
}

export interface StudentScope {
  code: string;
  region: string | null;
  /**
   * `program_id` of the student's current batch enrollment, or null if the
   * student has no current batch (unassigned). Used by `canAccessStudent`'s
   * `requireEdit` branch to enforce per-program ownership the same way the
   * UI's per-row `canEditStudent` check does — a COE-only user shouldn't be
   * able to mutate an NVS student's documents in a mixed school like JNV
   * Adilabad even when school + role checks pass.
   */
  program_id: number | null;
}

// Look up a student's school (code + region) and current program by the
// student primary key (db-service `student.id`). Returns null if the student
// doesn't exist or has no school membership.
export async function getStudentSchool(
  studentPkId: number | string,
): Promise<StudentScope | null> {
  const rows = await query<StudentScope>(
    `SELECT sch.code, sch.region, b.program_id::int AS program_id
     FROM student s
     JOIN group_user gu_sch ON gu_sch.user_id = s.user_id
     JOIN "group" g_sch ON g_sch.id = gu_sch.group_id AND g_sch.type = 'school'
     JOIN school sch ON sch.id = g_sch.child_id
     LEFT JOIN enrollment_record er_batch
       ON er_batch.user_id = s.user_id
       AND er_batch.group_type = 'batch'
       AND er_batch.is_current = true
     LEFT JOIN batch b ON b.id = er_batch.group_id
     WHERE s.id = $1
     LIMIT 1`,
    [studentPkId],
  );
  return rows[0] ?? null;
}

// SQL fragment: "this Student's user has a current JNV NVS batch enrollment".
// Any current batch counts — not just the single LIMIT-1 program that
// getStudentSchool reports. Parameterised by the SQL expression holding the
// Student's user id (e.g. "s.user_id") so list queries can reuse it to narrow
// PMU roles. The program id is the trusted PMU_PROGRAM_ID constant, never input.
export function hasCurrentNvsBatchSql(userIdColumn: string): string {
  return `EXISTS (
    SELECT 1
    FROM enrollment_record er_nvs
    JOIN batch b_nvs ON b_nvs.id = er_nvs.group_id
    WHERE er_nvs.user_id = ${userIdColumn}
      AND er_nvs.group_type = 'batch'
      AND er_nvs.is_current = true
      AND b_nvs.program_id = ${PMU_PROGRAM_ID}
  )`;
}

export async function studentHasCurrentNvsBatch(studentPkId: number | string): Promise<boolean> {
  const rows = await query<{ has_current_nvs_batch: boolean }>(
    `SELECT ${hasCurrentNvsBatchSql("s.user_id")} AS has_current_nvs_batch
     FROM student s
     WHERE s.id = $1`,
    [studentPkId],
  );
  return rows[0]?.has_current_nvs_batch === true;
}

/**
 * "Every current batch this Student has is a JNV NVS one." Features built for
 * physical centres — uniform sizes, documents, exam registrations (#433, #434)
 * — are refused for these Students at the API, not merely hidden in the UI.
 *
 * A Student with no current batch at all is not PMU, and a mixed Student who
 * also sits in a physical-centre Program keeps the feature: the UI gates those
 * on the Program the roster is acting under, and the API must not be stricter
 * than the surface that calls it.
 */
export async function isPmuOnlyStudent(studentPkId: number | string): Promise<boolean> {
  const rows = await query<{ nvs: boolean; other: boolean }>(
    `SELECT ${hasCurrentNvsBatchSql("s.user_id")} AS nvs,
            EXISTS (
              SELECT 1
              FROM enrollment_record er_other
              JOIN batch b_other ON b_other.id = er_other.group_id
              WHERE er_other.user_id = s.user_id
                AND er_other.group_type = 'batch'
                AND er_other.is_current = true
                AND b_other.program_id IS DISTINCT FROM ${PMU_PROGRAM_ID}
            ) AS other
     FROM student s
     WHERE s.id = $1`,
    [studentPkId],
  );
  const row = rows[0];
  return row?.nvs === true && row.other !== true;
}

// Permission gate for routes scoped to a single student, checked via
// canAccessSchool against the user's user_permission row.
//
// Pass `requireEdit: true` for write paths (upload, delete) — this additionally
// requires the user's role + read_only flag to grant `canEdit` on the
// `students` feature. Without it, a read_only program_admin could mutate
// student documents via direct API calls even though the UI hides the buttons.
export async function canAccessStudent(
  session: {
    user?: { email?: string | null } | null;
  } | null,
  studentPkId: number | string,
  options?: { requireEdit?: boolean },
): Promise<boolean> {
  if (!session) return false;
  const school = await getStudentSchool(studentPkId);
  if (!school) return false;

  const email = session.user?.email;
  if (!email) return false;
  const permission = await getResolvedPermission(email);
  if (!(await hasStudentSchoolAccess(email, permission, school))) return false;
  // School scope alone is not enough: a role whose "students" feature is none
  // (holistic_mentorship_admin, blended_*, alumni_manager) has no business
  // reading a Student's records, documents or photos, even in its schools.
  if (!getFeatureAccess(permission, "students").canView) return false;
  if (permission && isPmuRole(permission.role)) {
    // PMU roles reach a Student (view and edit) only through a current JNV
    // NVS batch — including in mixed Schools that also run other Programs.
    // That batch is also their ownership, so edit needs only the feature gate.
    if (!(await studentHasCurrentNvsBatch(studentPkId))) return false;
    return !options?.requireEdit || getFeatureAccess(permission, "students").canEdit;
  }
  if (options?.requireEdit && !canEditStudentRecords(permission, school)) return false;
  return true;
}

// Alumni are not Students (ADR 0008). An alumnus is identified by alumni.id
// and reached through their School — the latest School enrollment record, the
// same rule the alumni lists use — never through canAccessStudent or the
// "students" feature.
export interface AlumniScope {
  code: string;
  region: string | null;
}

export async function getAlumniSchool(
  alumniId: number | string,
): Promise<AlumniScope | null> {
  const rows = await query<AlumniScope>(
    `SELECT sch.code, sch.region
     FROM alumni a
     JOIN student s ON s.id = a.student_id
     JOIN enrollment_record er ON er.user_id = s.user_id AND er.group_type = 'school'
     JOIN school sch ON sch.id = er.group_id
     WHERE a.id = $1
     ORDER BY er.academic_year DESC NULLS LAST, er.is_current DESC, er.id DESC
     LIMIT 1`,
    [alumniId],
  );
  return rows[0] ?? null;
}

// Permission gate for routes scoped to a single alumnus: the "alumni" feature
// (edit for writes, so read_only can't save) plus the alumnus's School in scope.
export async function canAccessAlumni(
  session: {
    user?: { email?: string | null } | null;
  } | null,
  alumniId: number | string,
  options?: { requireEdit?: boolean },
): Promise<boolean> {
  const email = session?.user?.email;
  if (!email) return false;
  const permission = await getAlumniPermission(email);
  const access = getFeatureAccess(permission, "alumni");
  if (!(options?.requireEdit ? access.canEdit : access.canView)) return false;
  const school = await getAlumniSchool(alumniId);
  // Many bulk-imported alumni have no School on record: only all-schools
  // (level 3) access reaches them, the same rule as a pass-out with no School.
  if (!school) return permission?.level === 3;
  return canAccessSchoolSync(permission, school.code, school.region || undefined);
}

async function hasStudentSchoolAccess(
  email: string,
  permission: UserPermission | null,
  school: StudentScope,
): Promise<boolean> {
  if (canAccessSchoolSync(permission, school.code, school.region || undefined)) return true;
  // Level-2 region users may still match via the async fallback path that
  // canAccessSchool does (querying school.region when not provided). We've
  // already passed region in, so the sync check is sufficient here.
  if (!permission || permission.level !== 2) return false;
  return canAccessSchool(email, school.code, school.region || undefined);
}

function canEditStudentRecords(
  permission: UserPermission | null,
  school: StudentScope,
): boolean {
  const { canEdit } = getFeatureAccess(permission, "students");
  if (!canEdit) return false;
  // Per-program ownership — mirrors the UI's per-row canEditStudent check.
  // ownsRecord returns true for admins, true for null program_id
  // (unassigned student), and true if the user's program_ids includes the
  // student's program. Without this, a COE-only user could POST/DELETE
  // documents for an NVS student in a mixed school.
  return ownsRecord(permission, school.program_id);
}

// Synchronous helper to get program context from a permission object
export function getProgramContextSync(
  permission: UserPermission | null
): ProgramPermissionContext {
  if (!permission) {
    return {
      hasAccess: false,
      programIds: [],
      isNVSOnly: false,
      hasCoEOrNodal: false,
    };
  }

  // PMU roles are pinned to JNV NVS (ADR 0007) before any admin, seat or
  // program_ids logic: CoE/Nodal ids, level 3 or a stale seat never widen it.
  if (isPmuRole(permission.role)) {
    return {
      hasAccess: true,
      programIds: [PMU_PROGRAM_ID],
      isNVSOnly: true,
      hasCoEOrNodal: false,
    };
  }

  // Admins always have full access regardless of program_ids
  if (permission.role === "admin") {
    return {
      hasAccess: true,
      programIds: permission.program_ids || [PROGRAM_IDS.COE, PROGRAM_IDS.NODAL, PROGRAM_IDS.NVS],
      isNVSOnly: false,
      hasCoEOrNodal: true,
    };
  }

  // Effective programs = explicit program_ids ∪ seat-derived programs. Each
  // centre seat implies exactly one program, so this mirrors resolveScope's
  // additive school union: a seated user reaches the program their seat implies
  // even when program_ids is empty. scope.programs is populated only via
  // getResolvedPermission; a bare getUserPermission falls back to explicit ids.
  const seatPrograms = permission.scope?.programs;
  if (seatPrograms === "all") {
    return {
      hasAccess: true,
      programIds: permission.program_ids?.length
        ? permission.program_ids
        : [PROGRAM_IDS.COE, PROGRAM_IDS.NODAL, PROGRAM_IDS.NVS],
      isNVSOnly: false,
      hasCoEOrNodal: true,
    };
  }
  const programIds = Array.from(
    new Set<number>([
      ...(permission.program_ids ?? []),
      ...(seatPrograms ?? []),
    ])
  );

  // For non-admins, require at least one program (explicit or seat-derived)
  if (programIds.length === 0) {
    return {
      hasAccess: false,
      programIds: [],
      isNVSOnly: false,
      hasCoEOrNodal: false,
    };
  }

  const hasNVS = programIds.includes(PROGRAM_IDS.NVS);
  // The full LMS feature set (curriculum, quiz sessions, visits, PM dashboard,
  // summary stats) is granted by ANY non-NVS program — JNV CoE/Nodal plus every
  // physical-centre program (Punjab CoE/Nodal, EMRS CoE, Uttarakhand CoE, …).
  // Only NVS-only users are gated out. A Punjab/EMRS/RGNV teacher must not be
  // treated as NVS-only.
  const hasCoEOrNodal = programIds.some((id) =>
    PHYSICAL_CENTRE_PROGRAM_IDS.includes(id)
  );
  const isNVSOnly = hasNVS && !hasCoEOrNodal;

  return {
    hasAccess: true,
    programIds,
    isNVSOnly,
    hasCoEOrNodal,
  };
}

// Async version that fetches permission first
export async function getProgramContext(
  email: string
): Promise<ProgramPermissionContext> {
  const permission = await getUserPermission(email);
  return getProgramContextSync(permission);
}
