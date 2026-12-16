// Academic year used in BigQuery queries and the student enrollment list grade
// join — update when the new session starts.
export const CURRENT_ACADEMIC_YEAR = "2026-2027";

// Program IDs. Kept here (not in permissions.ts) so client components can
// import them without pulling in the server-only DB pool.
// NOTE (transitional): this hand-maintained list is the known debt the centre
// rollout is chipping away at — the long-term fix is to read `program` from the
// DB. Until then, add a program here when a non-JNV centre is onboarded.
export const PROGRAM_IDS = {
  COE: 1,
  NODAL: 2,
  NVS: 64,
  // Non-JNV centre programs (centre rollout — Punjab CoE meritorious schools, EMRS, RGNV).
  PUNJAB_COE: 74,
  PUNJAB_NODAL: 94,
  EMRS_COE: 78,
  UTTARAKHAND_COE: 88, // RGNV (Rajiv Gandhi Navodaya Vidyalaya) schools
  KARNATAKA_COE: 97, // GPUC Shimoga
  MAHARASHTRA_COACHING_TESTPREP: 99, // Mumbai Andheri/Dadar, Pune FC Road/Kasarwadi
  MAHARASHTRA_COACHING_FOUNDATION: 100, // Mumbai/Pune Foundation Coaching
} as const;

// JNV NVS PMU roles (ADR 0007). Kept here, not in permissions.ts, so client
// components can branch on them without pulling in the server-only DB pool.
// Both roles are pinned to JNV NVS at every level: the permission layer reads
// PMU_PROGRAM_ID instead of the row's program_ids, centre seats or level.
export const PMU_MANAGER_ROLE = "pmu_manager";
export const PMU_GOVT_SCHOOL_USER_ROLE = "pmu_govt_school_user";
export const PMU_ROLES = [PMU_MANAGER_ROLE, PMU_GOVT_SCHOOL_USER_ROLE] as const;
export type PmuRole = (typeof PMU_ROLES)[number];

export function isPmuRole(role: unknown): role is PmuRole {
  return typeof role === "string" && PMU_ROLES.includes(role as PmuRole);
}

export const PMU_PROGRAM_ID = PROGRAM_IDS.NVS;

// Blended Learning Mentoring roles. Client-safe like the PMU roles. They hold
// no School scope and no Programs: the shared permission lookup resolves them
// to no permission (deny by default), and only the Blended Learning access
// policy reads them.
export const BLENDED_MENTOR_ROLE = "blended_mentor";
export const BLENDED_ADMIN_ROLE = "blended_admin";
export const BLENDED_ROLES = [BLENDED_MENTOR_ROLE, BLENDED_ADMIN_ROLE] as const;
export type BlendedRole = (typeof BLENDED_ROLES)[number];

export function isBlendedRole(role: unknown): role is BlendedRole {
  return typeof role === "string" && BLENDED_ROLES.includes(role as BlendedRole);
}

// The Grades whose Students stay out of Blended Learning for now: Grade 10 is
// a separate programme (PM decision, 15 Dec 2026). Their Mapping rows stay as
// they are: take a Grade out (the list may be empty) to bring its Students back.
export const BLENDED_HIDDEN_GRADES: readonly number[] = [10];

// Alumni Manager role (ADR 0008). Alumni are not Students: this role reaches
// alumni records only, through canAccessAlumni. Every Student, School, centre
// and admin gate treats it as having no permission at all.
export const ALUMNI_MANAGER_ROLE = "alumni_manager";

export function isAlumniRole(role: unknown): role is typeof ALUMNI_MANAGER_ROLE {
  return role === ALUMNI_MANAGER_ROLE;
}

// Comms role (lms-photos v1). Comms upload and manage centre photos (student
// portraits, centre events) for every School, and see nothing else: the shared
// permission lookup resolves it to no permission (deny by default), and only the
// comms photos access policy (src/lib/comms-photos-access.ts) reads it.
export const COMMS_ROLE = "comms";

export function isCommsRole(role: unknown): role is typeof COMMS_ROLE {
  return role === COMMS_ROLE;
}

// Google Form the program team uses to collect School issues, feedback and
// requests. The School page header links to it for PMU roles only.
export const PMU_FEEDBACK_FORM_URL = "https://forms.gle/Xisa7AjkDp6fMhew6";

// Canonical display order for program IDs (JNV first, then non-JNV centres).
export const PROGRAM_IDS_ORDERED: number[] = Object.values(PROGRAM_IDS);

// Priority for attributing a student to ONE program when they sit in multiple
// program batches: JNV CoE → Nodal → NVS. Used by the roster and dashboard
// attribution LATERALs (array_position tiebreak). NOTE: intentionally the three
// JNV programs only — non-JNV centre programs aren't part of this tiebreak yet
// (see the attribution single-source follow-up). Keep in sync with the
// centre_students view's tiebreak until that lands.
export const PROGRAM_ATTRIBUTION_ORDER: number[] = [
  PROGRAM_IDS.COE,
  PROGRAM_IDS.NODAL,
  PROGRAM_IDS.NVS,
];

// Physical-centre programs — every program EXCEPT NVS. As far as LMS features
// go (curriculum, quiz sessions, visits, PM dashboard, summary stats) these are
// all equivalent; NVS is the sole exception (NVS-only users are gated out of
// those features). Derived from PROGRAM_IDS so a newly onboarded program is
// included automatically — no separate list to keep in sync.
export const PHYSICAL_CENTRE_PROGRAM_IDS: number[] = Object.values(
  PROGRAM_IDS,
).filter((id) => id !== PROGRAM_IDS.NVS);

// Maps program_ids to the BigQuery `student_program` label.
// Keep in sync with AddUserModal's PROGRAMS list.
export const PROGRAM_ID_TO_LABEL: Record<number, string> = {
  [PROGRAM_IDS.COE]: "JNV CoE",
  [PROGRAM_IDS.NODAL]: "JNV Nodal",
  [PROGRAM_IDS.NVS]: "JNV NVS",
  [PROGRAM_IDS.PUNJAB_COE]: "Punjab CoE",
  [PROGRAM_IDS.PUNJAB_NODAL]: "Punjab Nodal",
  [PROGRAM_IDS.EMRS_COE]: "EMRS CoE",
  [PROGRAM_IDS.UTTARAKHAND_COE]: "Uttarakhand CoE",
  [PROGRAM_IDS.KARNATAKA_COE]: "Karnataka CoE",
  [PROGRAM_IDS.MAHARASHTRA_COACHING_TESTPREP]: "Maharashtra Coaching Test Prep",
  [PROGRAM_IDS.MAHARASHTRA_COACHING_FOUNDATION]: "Maharashtra Coaching Foundation",
};

// The program id behind a BigQuery `student_program` label (the reverse of
// PROGRAM_ID_TO_LABEL), or undefined for a label it doesn't list.
export function programIdForLabel(label: string): number | undefined {
  const match = Object.entries(PROGRAM_ID_TO_LABEL).find(([, name]) => name === label);
  return match ? Number(match[0]) : undefined;
}

// True when a BigQuery `student_program` label is JNV NVS. The one place the
// label is compared, so NVS-specific Performance rules don't each respell it.
export function isNvsProgram(program: string | null | undefined): boolean {
  return program === PROGRAM_ID_TO_LABEL[PROGRAM_IDS.NVS];
}

// Programs that can be assigned through Admin user management. Keep this
// narrower than PROGRAM_IDS so adding a centre program does not silently add it
// to the permission form before its role-assignment support is reviewed.
export const USER_MANAGEMENT_PROGRAM_IDS = [
  PROGRAM_IDS.COE,
  PROGRAM_IDS.NODAL,
  PROGRAM_IDS.NVS,
  PROGRAM_IDS.PUNJAB_COE,
  PROGRAM_IDS.PUNJAB_NODAL,
  PROGRAM_IDS.EMRS_COE,
  PROGRAM_IDS.UTTARAKHAND_COE,
  PROGRAM_IDS.MAHARASHTRA_COACHING_TESTPREP,
] as const;

export const HOLISTIC_MENTORSHIP_PROGRAM_IDS = [
  PROGRAM_IDS.COE,
  PROGRAM_IDS.PUNJAB_COE,
  PROGRAM_IDS.PUNJAB_NODAL,
  PROGRAM_IDS.EMRS_COE,
  PROGRAM_IDS.UTTARAKHAND_COE,
  PROGRAM_IDS.MAHARASHTRA_COACHING_TESTPREP,
] as const;

export type HolisticMentorshipProgramId =
  (typeof HOLISTIC_MENTORSHIP_PROGRAM_IDS)[number];

export function isHolisticMentorshipProgramId(
  value: unknown,
): value is HolisticMentorshipProgramId {
  return typeof value === "number" &&
    HOLISTIC_MENTORSHIP_PROGRAM_IDS.some((programId) => programId === value);
}

// Historical Holistic Notes are a reviewed one-time import for the original
// JNV and EMRS cohorts only. Keep this narrower than the live runtime
// allowlist: the newly enabled Programs do not have an approved source
// snapshot or baseline and must never inherit the EMRS assumptions.
const HOLISTIC_HISTORICAL_IMPORT_PROGRAM_IDS = [
  PROGRAM_IDS.COE,
  PROGRAM_IDS.EMRS_COE,
] as const;

export type HolisticHistoricalImportProgramId =
  (typeof HOLISTIC_HISTORICAL_IMPORT_PROGRAM_IDS)[number];

export function isHolisticHistoricalImportProgramId(
  value: unknown,
): value is HolisticHistoricalImportProgramId {
  return typeof value === "number" &&
    HOLISTIC_HISTORICAL_IMPORT_PROGRAM_IDS.some((programId) => programId === value);
}

/** At a physical centre, the students an engineering (medical) test leaves out:
 *  the medical (engineering) stream. Null for any other test, and for JNV NVS,
 *  which counts everyone. The JS side of bigquery.ts testCohort. */
export function crossOverStream(testStream: string | null | undefined, program: string | null | undefined): string | null {
  if (isNvsProgram(program)) return null;
  const s = testStream?.toLowerCase();
  return s === "engineering" ? "medical" : s === "medical" ? "engineering" : null;
}
