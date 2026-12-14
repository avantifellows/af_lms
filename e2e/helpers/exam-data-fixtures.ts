import type { Pool } from "pg";

import { CURRENT_ACADEMIC_YEAR, PMU_PROGRAM_ID } from "../../src/lib/constants";

// Exam Data Tab recording journey (#643) fixture. The e2e dump has no JNV
// School with a listed Student, so this seeds six listed Grade 12 NVS
// Students at JNV Mehsana (14046, used by no other spec), a PMU Govt School
// User who records for it, a read-only one who only views and a PMU Manager
// scoped to it (the admin journey, #644, checks they cannot open the admin
// screen), and opens the registration windows of the exams the journey
// records for. Everything is removed afterwards, the Exam Applications the
// journey saved and their history included.

export const EXAM_DATA_SCHOOL_CODE = "14046";
/** Its UDISE code, which names the downloaded file. */
export const EXAM_DATA_SCHOOL_UDISE = "24040705005";

export const EXAM_DATA_PMU = { name: "E2E Exam Data PMU", email: "e2e-exam-data-pmu@test.local" };
export const EXAM_DATA_VIEWER = { name: "E2E Exam Data Viewer", email: "e2e-exam-data-viewer@test.local" };
/** A PMU Manager scoped to the School: may record on its tab, but cannot open /admin/nvs-exams. */
export const EXAM_DATA_MANAGER = { name: "E2E Exam Data Manager", email: "e2e-exam-data-manager@test.local" };

/** The School's listed Students, in roster order (by name). */
const EXAM_DATA_STUDENTS = [
  { key: "asha", first: "Asha", last: "Rao", studentId: "E2E-ED-01", apaarId: "910000000001", category: "Gen", gender: "Female", stream: "Medical" },
  { key: "bhavna", first: "Bhavna", last: "Patel", studentId: "E2E-ED-02", apaarId: null, category: "OBC", gender: "Female", stream: "Medical" },
  { key: "chetan", first: "Chetan", last: "Singh", studentId: "E2E-ED-03", apaarId: "910000000003", category: "SC", gender: "Male", stream: "Engineering" },
  // No Student ID: the list and the file name her by APAAR ID.
  { key: "divya", first: "Divya", last: "Nair", studentId: null, apaarId: "910000000004", category: "ST", gender: "Female", stream: "Engineering" },
  { key: "farhan", first: "Farhan", last: "Ali", studentId: "E2E-ED-05", apaarId: "910000000005", category: "Gen", gender: "Male", stream: "CLAT" },
  { key: "gita", first: "Gita", last: "Verma", studentId: "E2E-ED-06", apaarId: null, category: null, gender: "Female", stream: null },
] as const;

export type ExamDataStudentKey = (typeof EXAM_DATA_STUDENTS)[number]["key"];

/** The NVS Exams the journey records for, opened today − 5 to today + 10 (IST). */
const OPEN_EXAMS: Array<{ exam: string; session: number | null }> = [
  { exam: "NEET", session: null },
  { exam: "CLAT", session: null },
  { exam: "JEE Mains", session: 1 },
  { exam: "JEE Mains", session: 2 },
];

const emailOf = (key: string) => `e2e-exam-data-${key}@test.local`;
const FIXTURE_EMAILS = [EXAM_DATA_PMU.email, EXAM_DATA_VIEWER.email, EXAM_DATA_MANAGER.email, ...EXAM_DATA_STUDENTS.map((student) => emailOf(student.key))];

const OCCURRENCE = `SELECT eo.id FROM exam_occurrence eo JOIN exam e ON e.id = eo.exam_id
                    WHERE e.name = $1 AND eo.year = 2027 AND eo.exam_session IS NOT DISTINCT FROM $2::int`;

async function oneId(pool: Pool, sql: string, params: unknown[], what: string): Promise<number> {
  const result = await pool.query<{ id: string | number }>(sql, params);
  if (result.rows.length === 0) throw new Error(`Exam Data fixture: ${what} not found`);
  return Number(result.rows[0].id);
}

async function insertUser(pool: Pool, email: string, role: string, first: string | null, last: string | null, gender: string | null = null) {
  return oneId(
    pool,
    `INSERT INTO "user" (first_name, last_name, email, role, gender, inserted_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC'))
     RETURNING id`,
    [first, last, email, role, gender],
    "inserted user",
  );
}

/** What the fixture's windows replaced, to put back on removal. */
type SavedWindow = { id: number; opens: string | null; closes: string | null; toRecordOff: boolean };
let savedWindows: SavedWindow[] = [];

/** Seeds the School's listed Students, its three PMU accounts and the open windows. Answers the Students' `student.id`s. */
export async function seedExamDataFixture(pool: Pool): Promise<Record<ExamDataStudentKey, number>> {
  await removeExamDataFixture(pool);
  const schoolId = await oneId(pool, `SELECT id FROM school WHERE code = $1`, [EXAM_DATA_SCHOOL_CODE], "School");
  const schoolGroupId = await oneId(
    pool,
    `SELECT id FROM "group" WHERE type = 'school' AND child_id = $1 ORDER BY id LIMIT 1`,
    [schoolId],
    "School group",
  );
  const gradeId = await oneId(pool, `SELECT id FROM grade WHERE number = 12`, [], "grade 12");
  const batchId = await oneId(
    pool,
    `SELECT id FROM batch WHERE program_id = $1 AND name = 'JNV NVS G12 All Region'`,
    [PMU_PROGRAM_ID],
    "grade 12 NVS batch",
  );

  const ids = {} as Record<ExamDataStudentKey, number>;
  for (const student of EXAM_DATA_STUDENTS) {
    const userId = await insertUser(pool, emailOf(student.key), "student", student.first, student.last, student.gender);
    ids[student.key] = await oneId(
      pool,
      `INSERT INTO student (student_id, apaar_id, category, user_id, grade_id, status, stream, inserted_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, 'active', $6, (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC'))
       RETURNING id`,
      [student.studentId, student.apaarId, student.category, userId, gradeId, student.stream],
      "inserted student",
    );
    await pool.query(
      `INSERT INTO group_user (group_id, user_id, inserted_at, updated_at)
       VALUES ($1, $2, (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC'))`,
      [schoolGroupId, userId],
    );
    await pool.query(
      `INSERT INTO enrollment_record (user_id, group_id, group_type, academic_year, is_current, start_date, inserted_at, updated_at)
       VALUES ($1, $2, 'grade', $4, true, DATE '2026-04-01', (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC')),
              ($1, $3, 'batch', $4, true, DATE '2026-04-01', (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC'))`,
      [userId, gradeId, batchId, CURRENT_ACADEMIC_YEAR],
    );
  }

  for (const [account, role, readOnly] of [
    [EXAM_DATA_PMU, "pmu_govt_school_user", false],
    [EXAM_DATA_VIEWER, "pmu_govt_school_user", true],
    [EXAM_DATA_MANAGER, "pmu_manager", false],
  ] as const) {
    const userId = await insertUser(pool, account.email, role, null, null);
    await pool.query(
      `INSERT INTO user_permission (email, level, role, program_ids, school_codes, regions, read_only, user_id, revoked_at)
       VALUES ($1, 1, $2, $3, $4, NULL, $5, $6, NULL)`,
      [account.email, role, [PMU_PROGRAM_ID], [EXAM_DATA_SCHOOL_CODE], readOnly, userId],
    );
  }

  // Day offsets from today (IST), the day the server works with, so the windows never go stale.
  savedWindows = [];
  for (const { exam, session } of OPEN_EXAMS) {
    const before = await pool.query<{ id: string; opens: string | null; closes: string | null; to_record_off: boolean }>(
      `SELECT eo.id, eo.registration_start_date::text AS opens, eo.registration_end_date::text AS closes, c.to_record_off
         FROM exam_occurrence eo JOIN lms_nvs_exam_config c ON c.exam_occurrence_id = eo.id
        WHERE eo.id = (${OCCURRENCE})`,
      [exam, session],
    );
    if (before.rows.length === 0) throw new Error(`Exam Data fixture: NVS Exam ${exam} ${session ?? ""} not found`);
    const row = before.rows[0];
    savedWindows.push({ id: Number(row.id), opens: row.opens, closes: row.closes, toRecordOff: row.to_record_off });
    await pool.query(
      `UPDATE exam_occurrence
          SET registration_start_date = (now() AT TIME ZONE 'Asia/Kolkata')::date - 5,
              registration_end_date = (now() AT TIME ZONE 'Asia/Kolkata')::date + 10
        WHERE id = $1`,
      [row.id],
    );
    await pool.query(`UPDATE lms_nvs_exam_config SET to_record_off = false WHERE exam_occurrence_id = $1`, [row.id]);
  }
  return ids;
}

/** Removes everything {@link seedExamDataFixture} added and the Exam Applications saved for its Students. */
export async function removeExamDataFixture(pool: Pool): Promise<void> {
  for (const window of savedWindows) {
    await pool.query(`UPDATE exam_occurrence SET registration_start_date = $2::date, registration_end_date = $3::date WHERE id = $1`, [
      window.id,
      window.opens,
      window.closes,
    ]);
    await pool.query(`UPDATE lms_nvs_exam_config SET to_record_off = $2 WHERE exam_occurrence_id = $1`, [window.id, window.toRecordOff]);
  }
  savedWindows = [];

  const users = await pool.query<{ id: string }>(`SELECT id FROM "user" WHERE email = ANY($1)`, [FIXTURE_EMAILS]);
  const userIds = users.rows.map((row) => Number(row.id));
  await pool.query(`DELETE FROM user_permission WHERE email = ANY($1)`, [FIXTURE_EMAILS]);
  if (userIds.length === 0) return;
  const students = await pool.query<{ id: string }>(`SELECT id FROM student WHERE user_id = ANY($1)`, [userIds]);
  const studentIds = students.rows.map((row) => Number(row.id));
  if (studentIds.length > 0) {
    await pool.query(`DELETE FROM student_exam_record WHERE student_id = ANY($1)`, [studentIds]);
    // The history table is append-only (a trigger refuses DELETE); the test
    // database lifts that for this one delete, in one transaction.
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("ALTER TABLE student_exam_record_history DISABLE TRIGGER student_exam_record_history_immutable");
      await client.query(`DELETE FROM student_exam_record_history WHERE student_id = ANY($1)`, [studentIds]);
      await client.query("ALTER TABLE student_exam_record_history ENABLE TRIGGER student_exam_record_history_immutable");
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  await pool.query(`DELETE FROM enrollment_record WHERE user_id = ANY($1)`, [userIds]);
  await pool.query(`DELETE FROM group_user WHERE user_id = ANY($1)`, [userIds]);
  await pool.query(`DELETE FROM student WHERE user_id = ANY($1)`, [userIds]);
  await pool.query(`DELETE FROM "user" WHERE id = ANY($1)`, [userIds]);
}
