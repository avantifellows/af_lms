import { query } from "@/lib/db";
import { CURRENT_ACADEMIC_YEAR, PROGRAM_ATTRIBUTION_ORDER, PROGRAM_IDS } from "@/lib/constants";
import {
  processStudents,
  type DataIssue,
} from "@/lib/school-student-list-data-issues";
import type { Student } from "@/components/StudentTable";
import { studentInProgram } from "@/lib/enrollment-stats";
import { listExamSummariesForStudents } from "@/lib/student-exam-records";
import { matchesProgram, type ProgramFilter } from "@/lib/program-filter";
import { withoutGrade10Percentages } from "@/lib/required-details";

export interface SchoolRoster {
  students: Student[];
  issues: DataIssue[];
  /**
   * The exam-registration read failed, so `exam_records` is absent everywhere
   * and means nothing. The Data completeness table (#468) shows the Exams row
   * as unread rather than counting every expected Student as unregistered.
   */
  examRecordsFailed: boolean;
}

/**
 * The fat `Student` projection, shared verbatim by every canonical roster query
 * (school + centre) so their row shapes can never drift. It reads from a fixed
 * set of table aliases that each query must provide:
 *   gu       → group_user (membership row → group_user_id)
 *   u        → "user"
 *   s        → student (LEFT-joined; may be null)
 *   er_grade → the current-year grade enrollment_record (→ grade_id)
 *   gr       → grade (LEFT-joined via er_grade → grade number)
 *   p        → a source exposing program_name + program_id
 *   sp       → a source exposing student_program_ids (current batch programs)
 *   dp       → a source exposing dropout_program_ids (dropout audits not undone)
 */
const STUDENT_COLUMNS = `
      gu.id as group_user_id,
      u.id as user_id,
      s.id as student_pk_id,
      u.first_name,
      u.last_name,
      u.phone,
      u.whatsapp_phone,
      u.email,
      u.date_of_birth,
      u.gender,
      u.address,
      u.city,
      u.district,
      u.state,
      u.pincode,
      s.student_id,
      s.pen_number,
      s.apaar_id,
      s.category,
      s.physically_handicapped,
      s.g10_board,
      s.g10_roll_no,
      s.percentage_in_grade_10_math,
      s.percentage_in_grade_10_science,
      s.stream,
      s.board_stream,
      s.school_medium,
      s.father_name,
      s.father_phone,
      s.father_profession,
      s.father_education_level,
      s.mother_name,
      s.mother_phone,
      s.mother_profession,
      s.mother_education_level,
      s.guardian_name,
      s.guardian_relation,
      s.guardian_phone,
      s.guardian_education_level,
      s.guardian_profession,
      s.annual_family_income,
      s.monthly_family_income,
      s.tshirt_size,
      s.track_pant_size,
      s.status,
      er_grade.group_id as grade_id,
      gr.number as grade,
      p.program_name,
      p.program_id,
      sp.student_program_ids,
      dp.dropout_program_ids,
      (
        EXISTS (
          SELECT 1
          FROM enrollment_record er_phone_nvs
          JOIN batch b_phone_nvs ON b_phone_nvs.id = er_phone_nvs.group_id
          JOIN enrollment_record er_phone_school ON er_phone_school.user_id = s.user_id
            AND er_phone_school.group_type = 'school'
            AND er_phone_school.is_current = true
          JOIN school sch_phone ON sch_phone.id = er_phone_school.group_id
          WHERE er_phone_nvs.user_id = s.user_id
            AND er_phone_nvs.group_type = 'batch'
            AND er_phone_nvs.is_current = true
            AND b_phone_nvs.program_id = $3
            AND sch_phone.af_school_category = 'JNV'
        )
        AND EXISTS (
          SELECT 1
          FROM enrollment_record er_phone_auth
          JOIN "group" phone_auth_group_link
            ON phone_auth_group_link.type = 'auth_group'
            AND phone_auth_group_link.child_id = er_phone_auth.group_id
          JOIN auth_group phone_auth_group
            ON phone_auth_group.id = phone_auth_group_link.child_id
          WHERE er_phone_auth.user_id = s.user_id
            AND er_phone_auth.group_type = 'auth_group'
            AND er_phone_auth.is_current = true
            AND phone_auth_group.name = 'EnableStudents'
        )
        AND regexp_replace(COALESCE(s.student_id, ''), '[^0-9]', '', 'g') =
          regexp_replace(COALESCE(u.phone, ''), '[^0-9]', '', 'g')
        AND regexp_replace(COALESCE(u.phone, ''), '[^0-9]', '', 'g') ~ '^[6-9][0-9]{9}$'
      ) AS is_phone_registration_student,
      EXISTS (
        SELECT 1
        FROM lms_student_write_audits dropout
        WHERE dropout.action = 'student_program_dropout'
          AND dropout.program_id = 64
          AND (dropout.affected_identifiers ->> 'student_pk_id')::bigint = s.id
          AND dropout.changed_values ? 'batch_enrollment_id'
          AND NOT EXISTS (
            SELECT 1
            FROM lms_student_write_audits undo
            WHERE undo.action = 'student_program_dropout_undo'
              AND (undo.affected_identifiers ->> 'dropout_audit_id')::bigint = dropout.id
          )
      ) AS can_undo_nvs_dropout,
      GREATEST(s.updated_at, u.updated_at) as updated_at`;

/**
 * Canonical school roster — the single source of truth for "who are this
 * school's students". The Enrollment tab renders exactly this list, and any
 * other Postgres-built student list (e.g. the Performance test deep-dive)
 * must consume this function instead of writing its own query, so the lists
 * can never drift apart.
 */
/**
 * Exam registrations are collected at physical centres only (#434), so a
 * Student whose every Program is JNV NVS is left out of the read entirely —
 * the card hides the section for them, and the roster shouldn't carry rows no
 * surface may show. A Student with no Program at all stays in: unknown is not
 * NVS.
 */
function collectsExamRecords(student: Student): boolean {
  const programIds = (student.student_program_ids ?? []).map(Number);
  if (programIds.length === 0 && student.program_id != null) {
    programIds.push(Number(student.program_id));
  }
  if (programIds.length === 0) return true;
  return programIds.some((id) => id !== PROGRAM_IDS.NVS);
}

/**
 * Hang each Student's exam registrations off the roster, in one query for the
 * whole page. Passwords are never part of this shape — the card only says
 * whether one is stored.
 *
 * A failed read is carried on the roster rather than swallowed: "no
 * registration on file" and "we couldn't look" are different answers, and the
 * completeness table shows them differently.
 */
async function withExamRecords(
  roster: Omit<SchoolRoster, "examRecordsFailed">,
): Promise<SchoolRoster> {
  const studentIds = roster.students
    .filter(collectsExamRecords)
    .map((student) => Number(student.student_pk_id))
    .filter((id) => Number.isFinite(id) && id > 0);
  const { byStudent, failed } = await listExamSummariesForStudents(studentIds);
  if (byStudent.size === 0) return { ...roster, examRecordsFailed: failed };
  return {
    ...roster,
    examRecordsFailed: failed,
    students: roster.students.map((student) => {
      const records = byStudent.get(Number(student.student_pk_id));
      return records ? { ...student, exam_records: records } : student;
    }),
  };
}

/**
 * The Grade 10 marks are collected and shown for JNV NVS only (#645), and a
 * roster goes to the browser whole, so every other Student's are dropped here
 * rather than hidden by a component (#668).
 */
function keepNvsMarksFor(students: Student[], isListedUnderNvs: (student: Student) => boolean) {
  return students.map((student) =>
    isListedUnderNvs(student) ? student : withoutGrade10Percentages(student),
  );
}

export async function getSchoolRoster(
  schoolId: string | number,
  // `examRecords: false` skips the exam-registration read: no `exam_records`
  // on any Student. For a caller that must not touch that table's password
  // columns at all (the Exam Data Tab, #613).
  { examRecords = true }: { examRecords?: boolean } = {},
): Promise<SchoolRoster> {
  const rows = await query<Student>(
    `WITH program_dropout_audits AS MATERIALIZED (
      SELECT action, program_id, affected_identifiers
      FROM lms_student_write_audits
      WHERE action = 'student_program_dropout'
    )
    SELECT ${STUDENT_COLUMNS}
    FROM group_user gu
    JOIN "group" g ON gu.group_id = g.id
    JOIN "user" u ON gu.user_id = u.id
    LEFT JOIN student s ON s.user_id = u.id
    -- Restrict the roster to the current academic year. Keep every current
    -- grade row so duplicate-grade data issues still surface, but collapse
    -- dropout history to the latest same-year grade after DB Service ends
    -- current grade enrollment.
    JOIN enrollment_record er_grade ON er_grade.user_id = u.id
      AND er_grade.group_type = 'grade'
      AND er_grade.academic_year = $2
      AND (
        er_grade.is_current = true
        OR (
          s.status = 'dropout'
          AND er_grade.id = (
            SELECT er_latest.id
            FROM enrollment_record er_latest
            WHERE er_latest.user_id = u.id
              AND er_latest.group_type = 'grade'
              AND er_latest.academic_year = $2
            ORDER BY er_latest.end_date DESC NULLS LAST, er_latest.updated_at DESC, er_latest.id DESC
            LIMIT 1
          )
        )
      )
    LEFT JOIN grade gr ON er_grade.group_id = gr.id
    LEFT JOIN LATERAL (
      SELECT p.name as program_name, p.id as program_id
      FROM enrollment_record er_batch
      JOIN batch b ON b.id = er_batch.group_id
      JOIN program p ON b.program_id = p.id
      WHERE er_batch.user_id = u.id
        AND er_batch.group_type = 'batch'
      -- Deterministic tiebreaker for students in multiple program batches:
      -- prefer CoE → Nodal → NVS (PROGRAM_ATTRIBUTION_ORDER). Interim until
      -- a primary_batch field lands; see PR #58 discussion.
      -- Dropout ends the current batch membership, so fall back to the latest
      -- historical batch when no current batch remains.
      ORDER BY
        er_batch.is_current DESC,
        CASE WHEN er_batch.is_current THEN array_position($4::int[], b.program_id) END,
        (er_batch.academic_year = $2) DESC,
        er_batch.end_date DESC NULLS LAST,
        er_batch.updated_at DESC,
        er_batch.id DESC
      LIMIT 1
    ) p ON true
    LEFT JOIN LATERAL (
      SELECT COALESCE(
        ARRAY_AGG(DISTINCT b.program_id) FILTER (WHERE b.program_id IS NOT NULL),
        ARRAY[]::int[]
      ) AS student_program_ids
      FROM enrollment_record er_batch
      JOIN batch b ON b.id = er_batch.group_id
      WHERE er_batch.user_id = u.id
        AND er_batch.group_type = 'batch'
        AND er_batch.is_current = true
    ) sp ON true
    LEFT JOIN LATERAL (
      SELECT COALESCE(
        ARRAY_AGG(DISTINCT audit.program_id) FILTER (WHERE audit.program_id IS NOT NULL),
        ARRAY[]::int[]
      ) AS dropout_program_ids
      FROM program_dropout_audits audit
      WHERE audit.action = 'student_program_dropout'
        AND (audit.affected_identifiers ->> 'student_pk_id')::bigint = s.id
        AND NOT (audit.program_id = ANY(sp.student_program_ids))
    ) dp ON true
    WHERE g.type = 'school' AND g.child_id = $1
    ORDER BY gr.number, u.first_name, u.last_name`,
    [schoolId, CURRENT_ACADEMIC_YEAR, PROGRAM_IDS.NVS, PROGRAM_ATTRIBUTION_ORDER],
  );
  // On a mixed School, only the Students its JNV NVS card lists.
  const roster = await processStudents(
    keepNvsMarksFor(rows, (student) => studentInProgram(student, PROGRAM_IDS.NVS)),
  );
  return examRecords ? withExamRecords(roster) : { ...roster, examRecordsFailed: false };
}

/**
 * Canonical centre roster — the counterpart to {@link getSchoolRoster} for a
 * centre. Membership is authoritative from the `centre_students` view (school
 * roster ∩ the student's single attributed program = the centre's program, on
 * an active centre); this function only *hydrates* those members into the full
 * `Student` shape via the shared column list, so a centre roster and a school
 * roster are structurally identical and interchangeable in the UI.
 *
 * The view is lean (centre_id, user_id, academic_year, grade, program_id), so
 * group_user_id / grade_id / the demographic columns are recovered by joining
 * back through the centre's school group, the grade enrollment, and program.
 *
 * NOTE: this joins membership through the centre's *school* group, so it covers
 * only school-linked centres. City/urban centres (school_id NULL) return empty
 * until the batch-tag leg lands (task: centre-students-batch-leg), which must
 * also extend this hydration to recover group_user_id from the batch group.
 */
export async function getCentreStudents(
  centreId: string | number,
): Promise<SchoolRoster> {
  const rows = await query<Student>(
    `WITH program_dropout_audits AS MATERIALIZED (
      SELECT action, program_id, affected_identifiers
      FROM lms_student_write_audits
      WHERE action = 'student_program_dropout'
    )
    SELECT ${STUDENT_COLUMNS}
    FROM centre_students cs
    JOIN centres c ON c.id = cs.centre_id
    JOIN "group" g ON g.type = 'school' AND g.child_id = c.school_id
    JOIN group_user gu ON gu.group_id = g.id AND gu.user_id = cs.user_id
    JOIN "user" u ON u.id = cs.user_id
    LEFT JOIN student s ON s.user_id = u.id
    -- Re-derive the current-year grade enrollment (for grade_id + a stable grade
    -- number). The view already guarantees it exists for this academic year, so
    -- this inner join never drops a member; a student with two current grade
    -- rows yields duplicate rows that processStudents dedupes, exactly as in
    -- getSchoolRoster.
    JOIN enrollment_record er_grade ON er_grade.user_id = cs.user_id
      AND er_grade.group_type = 'grade'
      AND er_grade.is_current = true
      AND er_grade.academic_year = cs.academic_year
    LEFT JOIN grade gr ON er_grade.group_id = gr.id
    LEFT JOIN LATERAL (
      SELECT pr.name as program_name, pr.id as program_id
      FROM program pr WHERE pr.id = cs.program_id
    ) p ON true
    LEFT JOIN LATERAL (
      SELECT COALESCE(
        ARRAY_AGG(DISTINCT b.program_id) FILTER (WHERE b.program_id IS NOT NULL),
        ARRAY[]::int[]
      ) AS student_program_ids
      FROM enrollment_record er_batch
      JOIN batch b ON b.id = er_batch.group_id
      WHERE er_batch.user_id = u.id
        AND er_batch.group_type = 'batch'
        AND er_batch.is_current = true
    ) sp ON true
    LEFT JOIN LATERAL (
      SELECT COALESCE(
        ARRAY_AGG(DISTINCT audit.program_id) FILTER (WHERE audit.program_id IS NOT NULL),
        ARRAY[]::int[]
      ) AS dropout_program_ids
      FROM program_dropout_audits audit
      WHERE audit.action = 'student_program_dropout'
        AND (audit.affected_identifiers ->> 'student_pk_id')::bigint = s.id
        AND NOT (audit.program_id = ANY(sp.student_program_ids))
    ) dp ON true
    WHERE cs.centre_id = $1 AND cs.academic_year = $2
    ORDER BY gr.number, u.first_name, u.last_name`,
    [centreId, CURRENT_ACADEMIC_YEAR, PROGRAM_IDS.NVS],
  );
  // By the centre's own Program, which is every row's program_id: a Student who
  // is in JNV NVS as well is still listed here under the physical centre.
  return withExamRecords(
    await processStudents(
      keepNvsMarksFor(rows, (student) => Number(student.program_id) === PROGRAM_IDS.NVS),
    ),
  );
}

export interface RosterFilters {
  grade?: number;
  /**
   * Program name, matched against the roster's single attributed program, or
   * a program to leave out (#607); see ProgramFilter.
   */
  program?: ProgramFilter;
  /** Stream, compared case-insensitively after trimming. */
  stream?: string;
}

function normalizeStream(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim().toLowerCase();
  return trimmed || null;
}

/**
 * Active (non-dropout) roster students, narrowed with the same semantics the
 * Enrollment tab UI applies: grade equality and program by the roster's
 * attributed program. Stream is compared case-insensitively.
 */
export function filterActiveRosterStudents(
  students: Student[],
  filters: RosterFilters = {},
): Student[] {
  const stream = normalizeStream(filters.stream);
  return students.filter((s) => {
    if (s.status === "dropout") return false;
    if (filters.grade != null && s.grade !== filters.grade) return false;
    if (!matchesProgram(s.program_name, filters.program)) return false;
    if (stream && normalizeStream(s.stream) !== stream) return false;
    return true;
  });
}
