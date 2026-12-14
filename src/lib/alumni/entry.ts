import { query } from "@/lib/db";
import { ALUMNI_PROGRAM_ORDER, academicYearEnd } from "./config";
import { ALUMNI_FIELDS, type Values } from "./fields";
import { parseRemark, type SavedRemark } from "./remarks";
import { cohortCte, cohortParams } from "./students";

/** Shown when a student has no school enrollment at all. */
const NO_SCHOOL_CODE = "none";

// Loads everything the form needs for one student, from Postgres. A student
// with an alumni row is an "edit" (pre-filled from it); a cohort pass-out
// without one is "new".

export interface EntryIds {
  /** user.id — the key going forward (enrollment_user_id). */
  enrollmentUserId: string;
  /** student.id — what alumni.student_id holds. */
  studentId: string;
  /** alumni.id of the existing row (edits only). */
  alumniId: string;
}

export interface EntryContext {
  kind: "new" | "edit";
  ids: EntryIds;
  name: string;
  afid: string;
  program: string;
  school: string;
  /** school.code ("none" when there's no school enrollment) — for linking back to the school page. */
  schoolCode: string;
  cohortYear: string;
  /** Profile columns (sheet column names) — read-only in the form. */
  profile: Values;
  /** Alumni columns (sheet column names) — editable, pre-filled for edits. */
  alumni: Values;
  /** Display names for the college/branch codes in `alumni`. */
  codeNames: Record<string, string>;
  /**
   * The alumni row's version (its updated_at) for edits, "" for new entries.
   * A save must send back the version it loaded, so one person's save can't
   * silently undo another's.
   */
  version: string;
  /** The latest call remark in the alumnus's history: set by the form's GET route only (loadLastRemark). */
  lastRemark?: SavedRemark;
}

/** Flattens a Postgres value (Date, boolean, number, null) to the string the form uses. */
function str(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).replace(/\s+/g, " ").trim();
}

/**
 * Form column → alumni table column. Same name except two that Postgres cut at
 * its 63-character identifier limit. College/branch columns hold college.id /
 * branch.id in the table but codes (C-xxxx / branch_id) in the form.
 */
export const ALUMNI_DB_COLUMN: Record<string, string> = Object.fromEntries(
  ALUMNI_FIELDS.map((f) => [f.column, f.column.slice(0, 63)]),
);
export const CODE_COLUMNS = {
  college_id_ug: "college", college_id_pg: "college", branch_id_ug: "branch", branch_id_pg: "branch",
} as const;

// Profile (sheet column ← SQL expression over "user" u and student s): only
// what the form shows (PROFILE_GROUPS), plus the Class 12 year the checks use.
// Alumni Managers have no Student access (ADR 0008), so nothing more is sent.
const PROFILE_SQL = `
  u.first_name AS user_first_name, u.last_name AS user_last_name, u.gender AS user_gender,
  to_char(u.date_of_birth, 'YYYY-MM-DD') AS user_date_of_birth,
  s.category AS student_category,
  CASE WHEN s.physically_handicapped IS NULL THEN NULL WHEN s.physically_handicapped THEN 'TRUE' ELSE 'FALSE' END AS student_physically_handicapped,
  s.apaar_id AS student_apaar_id, u.phone AS user_phone, u.whatsapp_phone AS user_whatsapp_phone,
  u.email AS user_email, u.city AS user_city, u.district AS user_district,
  u.state AS user_state, u.pincode AS user_pincode,
  s.stream AS student_stream, s.board_stream AS student_board_stream,
  s.annual_family_income AS student_annual_family_income,
  s.monthly_family_income AS student_monthly_family_income,
  s.father_name AS student_father_name, s.father_phone AS student_father_phone,
  s.father_profession AS student_father_profession, s.father_education_level AS student_father_education_level,
  s.mother_name AS student_mother_name, s.mother_phone AS student_mother_phone,
  s.mother_profession AS student_mother_profession, s.mother_education_level AS student_mother_education_level,
  s.g12_graduating_year AS student_g12_graduating_year`;

const PROFILE_COLUMNS = [...PROFILE_SQL.matchAll(/AS (\w+)/g)].map((m) => m[1]);

interface StudentRow extends Record<string, unknown> {
  user_id: string;
  student_pk: string;
  afid: string | null;
}

export async function getEntryContext(userId: string): Promise<EntryContext | null> {
  const [student] = await query<StudentRow>(
    `SELECT u.id AS user_id, s.id AS student_pk, s.student_id AS afid, ${PROFILE_SQL}
     FROM "user" u JOIN student s ON s.user_id = u.id
     WHERE u.id = $1
     ORDER BY s.id LIMIT 1`,
    [userId],
  );
  if (!student) return null;

  const profile: Values = {};
  for (const col of PROFILE_COLUMNS) profile[col] = str(student[col]);
  const name = `${profile.user_first_name} ${profile.user_last_name}`.trim();

  const edit = await loadAlumni(student.student_pk);
  if (edit) {
    const meta = await loadLatestMeta(userId);
    // Most alumni rows have no Class 12 year on record; use their last Grade 12 year.
    profile.student_g12_graduating_year ||= academicYearEnd(meta.cohortYear);
    return {
      kind: "edit",
      ids: { enrollmentUserId: String(student.user_id), studentId: String(student.student_pk), alumniId: edit.alumniId },
      name, afid: student.afid ?? "", ...meta, profile, alumni: edit.alumni, codeNames: edit.codeNames,
      version: edit.version,
    };
  }

  // Not an alumnus yet: only pass-outs of an alumni program can be added.
  const [cohort] = await query<{
    program: string; passout_year: string; school_code: string | null; school_name: string | null; status: string | null;
  }>(
    `WITH ${cohortCte("AND er.user_id = $4")}
     SELECT program, passout_year, school_code, school_name, status FROM cohort_flagged LIMIT 1`,
    [...cohortParams(), userId],
  );
  // Dropouts aren't pass-outs, so they're not in the "to add" list and can't be added here either.
  if (!cohort || cohort.status === "dropout") return null;
  // Class 12 year: from the record, else the end of the year they passed out (2025-2026 → 2026).
  if (!profile.student_g12_graduating_year) profile.student_g12_graduating_year = academicYearEnd(cohort.passout_year);
  return {
    kind: "new",
    ids: { enrollmentUserId: String(student.user_id), studentId: String(student.student_pk), alumniId: "" },
    name,
    afid: student.afid ?? "",
    program: cohort.program,
    school: str(cohort.school_name),
    schoolCode: cohort.school_code || NO_SCHOOL_CODE,
    cohortYear: cohort.passout_year,
    profile,
    alumni: {},
    codeNames: {},
    version: "",
  };
}

/**
 * The form data for an existing alumnus, addressed by alumni.id (ADR 0008).
 * Null when there is no such alumni row.
 */
export async function getAlumnusContext(alumniId: string): Promise<EntryContext | null> {
  const [row] = await query<{ user_id: string }>(
    `SELECT s.user_id FROM alumni a JOIN student s ON s.id = a.student_id WHERE a.id = $1`,
    [alumniId],
  );
  if (!row) return null;
  const context = await getEntryContext(String(row.user_id));
  return context?.kind === "edit" && context.ids.alumniId === alumniId ? context : null;
}

/**
 * An alumni table row (`a.*` plus college_code_ug/pg and branch_code_ug/pg)
 * as the form's values: full column names, college/branch as codes.
 */
export function alumniValues(r: Record<string, unknown>): Values {
  const alumni: Values = {};
  for (const [formCol, dbCol] of Object.entries(ALUMNI_DB_COLUMN)) alumni[formCol] = str(r[dbCol]);
  for (const level of ["ug", "pg"]) {
    alumni[`college_id_${level}`] = str(r[`college_code_${level}`]);
    alumni[`branch_id_${level}`] = str(r[`branch_code_${level}`]);
  }
  return alumni;
}

/** Alumni rows with their college/branch codes and names (`alumniValues` reads the codes). */
const ALUMNI_WITH_CODES = `
  SELECT a.*, a.updated_at::text AS row_version,
    cu.college_id AS college_code_ug, cu.name AS college_name_ug,
    cp.college_id AS college_code_pg, cp.name AS college_name_pg,
    bu.branch_id AS branch_code_ug, bu.name AS branch_name_ug,
    bp.branch_id AS branch_code_pg, bp.name AS branch_name_pg
  FROM alumni a
  LEFT JOIN college cu ON cu.id = a.college_id_ug
  LEFT JOIN college cp ON cp.id = a.college_id_pg
  LEFT JOIN branch bu ON bu.id = a.branch_id_ug
  LEFT JOIN branch bp ON bp.id = a.branch_id_pg`;

/** Display names for the college/branch codes of one row from ALUMNI_WITH_CODES. */
const codeNamesOf = (r: Record<string, unknown>): Record<string, string> => ({
  college_id_ug: str(r.college_name_ug), college_id_pg: str(r.college_name_pg),
  branch_id_ug: str(r.branch_name_ug), branch_id_pg: str(r.branch_name_pg),
});

/** The student's alumni row (latest if somehow more than one), with college/branch as codes. */
async function loadAlumni(studentPk: string) {
  const [r] = await query<Record<string, unknown>>(
    `${ALUMNI_WITH_CODES}
     WHERE a.student_id = $1
     ORDER BY a.updated_at DESC NULLS LAST, a.id DESC
     LIMIT 1`,
    [studentPk],
  );
  if (!r) return null;
  return { alumniId: str(r.id), version: str(r.row_version), alumni: alumniValues(r), codeNames: codeNamesOf(r) };
}

/**
 * The latest call remark in the alumnus's history (alumni_journey notes; a
 * remark isn't an alumni column). Null when there is none, or no history table yet.
 */
export async function loadLastRemark(alumniId: string): Promise<SavedRemark | null> {
  let rows: { notes: string; reported_on: string; actor_email: string | null }[];
  try {
    rows = await query(
      `SELECT notes, reported_on::text AS reported_on, actor_email FROM alumni_journey
       WHERE alumni_id = $1 AND notes <> ''
       ORDER BY id DESC LIMIT 20`,
      [alumniId],
    );
  } catch (error) {
    if ((error as { code?: string })?.code === "42P01") return null; // the table isn't created yet
    throw error;
  }
  for (const row of rows) {
    const remark = parseRemark(row.notes);
    if (remark) return { ...remark, on: row.reported_on, by: row.actor_email ?? "" };
  }
  return null;
}

/** Several alumni records by alumni.id: their answers (codes for college/branch) and code names. */
export async function loadAlumniRecords(alumniIds: string[]): Promise<Map<string, { alumni: Values; codeNames: Record<string, string> }>> {
  if (!alumniIds.length) return new Map();
  const rows = await query<Record<string, unknown>>(`${ALUMNI_WITH_CODES} WHERE a.id = ANY($1::bigint[])`, [alumniIds]);
  return new Map(rows.map((r) => [str(r.id), { alumni: alumniValues(r), codeNames: codeNamesOf(r) }]));
}

/** Program, school and cohort year for an existing alumnus: their most recent ones. */
async function loadLatestMeta(userId: string) {
  const [m] = await query<{ program: string | null; school_code: string | null; school_name: string | null; cohort_year: string | null }>(
    `SELECT
       (SELECT p.name FROM enrollment_record er JOIN batch b ON b.id = er.group_id JOIN program p ON p.id = b.program_id
        WHERE er.user_id = $1 AND er.group_type = 'batch'
        ORDER BY er.academic_year DESC NULLS LAST, array_position($2::int[], b.program_id::int) NULLS LAST, er.id DESC
        LIMIT 1) AS program,
       sch.code AS school_code, sch.name AS school_name,
       (SELECT er.academic_year FROM enrollment_record er JOIN grade gr ON gr.id = er.group_id
        WHERE er.user_id = $1 AND er.group_type = 'grade' AND gr.number = 12
        ORDER BY er.academic_year DESC NULLS LAST LIMIT 1) AS cohort_year
     FROM (SELECT 1) one
     LEFT JOIN LATERAL (
       SELECT sc.code, sc.name FROM enrollment_record er JOIN school sc ON sc.id = er.group_id
       WHERE er.user_id = $1 AND er.group_type = 'school'
       ORDER BY er.academic_year DESC NULLS LAST, er.is_current DESC, er.id DESC LIMIT 1
     ) sch ON true`,
    [userId, ALUMNI_PROGRAM_ORDER],
  );
  return {
    program: str(m?.program),
    school: str(m?.school_name),
    schoolCode: m?.school_code || NO_SCHOOL_CODE,
    cohortYear: str(m?.cohort_year),
  };
}
