import { query } from "@/lib/db";

// The year's NVS exam list (#613): `lms_nvs_exam_config` (LMS-owned) joined to
// its shared `exam_occurrence` and `exam` rows. Server-only.

/** One NVS Exam on the year's list, hidden ones included. */
export interface NvsExam {
  /** `lms_nvs_exam_config.id`: the NVS Exam id. */
  id: number;
  /** The `exam` row behind it, which `student_exam_record.exam_id` points at. */
  examId: number;
  examName: string;
  session: number | null;
  examPreparingFor: string | null;
  /** IST calendar dates (YYYY-MM-DD); null = not set. */
  opensOn: string | null;
  closesOn: string | null;
  visible: boolean;
  toRecordOff: boolean;
}

interface NvsExamRow {
  id: string | number;
  exam_id: string | number;
  exam_name: string;
  exam_session: number | null;
  exam_preparing_for: string | null;
  opens_on: string | null;
  closes_on: string | null;
  visible: boolean;
  to_record_off: boolean;
}

function toNvsExam(row: NvsExamRow): NvsExam {
  return {
    id: Number(row.id),
    examId: Number(row.exam_id),
    examName: row.exam_name,
    session: row.exam_session == null ? null : Number(row.exam_session),
    examPreparingFor: row.exam_preparing_for,
    opensOn: row.opens_on,
    closesOn: row.closes_on,
    visible: row.visible,
    toRecordOff: row.to_record_off,
  };
}

/** Every NVS Exam on `examYear`'s list, in no particular order. */
export async function listNvsExams(examYear: number): Promise<NvsExam[]> {
  // Dates as text so no time zone ever shifts a calendar date.
  const rows = await query<NvsExamRow>(
    `SELECT c.id,
            e.id AS exam_id,
            e.name AS exam_name,
            eo.exam_session,
            c.exam_preparing_for,
            eo.registration_start_date::text AS opens_on,
            eo.registration_end_date::text AS closes_on,
            c.visible,
            c.to_record_off
       FROM lms_nvs_exam_config c
       JOIN exam_occurrence eo ON eo.id = c.exam_occurrence_id
       JOIN exam e ON e.id = eo.exam_id
      WHERE eo.year = $1`,
    [examYear],
  );
  return rows.map(toNvsExam);
}

/** One NVS Exam with the `exam_occurrence` row its registration dates live on. */
export interface NvsExamWithOccurrence extends NvsExam {
  /** `exam_occurrence.id`: dates are written there, through the DB Service. */
  occurrenceId: number;
}

/** One NVS Exam on `examYear`'s list by its id, or null when there is none. */
export async function getNvsExam(id: number, examYear: number): Promise<NvsExamWithOccurrence | null> {
  const [row] = await query<NvsExamRow & { exam_occurrence_id: string | number }>(
    `SELECT c.id,
            c.exam_occurrence_id,
            e.id AS exam_id,
            e.name AS exam_name,
            eo.exam_session,
            c.exam_preparing_for,
            eo.registration_start_date::text AS opens_on,
            eo.registration_end_date::text AS closes_on,
            c.visible,
            c.to_record_off
       FROM lms_nvs_exam_config c
       JOIN exam_occurrence eo ON eo.id = c.exam_occurrence_id
       JOIN exam e ON e.id = eo.exam_id
      WHERE c.id = $1 AND eo.year = $2`,
    [id, examYear],
  );
  return row ? { ...toNvsExam(row), occurrenceId: Number(row.exam_occurrence_id) } : null;
}

/**
 * Stores an NVS Exam's visibility and manual-off override, and the Admin who
 * changed it. `lms_nvs_exam_config` is LMS-owned, so this writes Postgres
 * directly.
 */
export async function saveNvsExamSwitches(
  id: number,
  switches: { visible: boolean; toRecordOff: boolean },
  updatedBy: string,
): Promise<void> {
  await query(
    `UPDATE lms_nvs_exam_config
        SET visible = $2,
            to_record_off = $3,
            updated_by = $4,
            updated_at = (now() AT TIME ZONE 'UTC')
      WHERE id = $1`,
    [id, switches.visible, switches.toRecordOff, updatedBy],
  );
}

/** One `exam` row by id, or null when there is none. */
export async function getExam(examId: number): Promise<{ id: number; name: string } | null> {
  const [row] = await query<{ id: string | number; name: string }>(`SELECT id, name FROM exam WHERE id = $1`, [
    examId,
  ]);
  return row ? { id: Number(row.id), name: row.name } : null;
}

/** An `exam_occurrence` row, and whether it is already on the NVS list (has a config row). */
export interface ExamOccurrenceOnList {
  id: number;
  /** IST calendar dates (YYYY-MM-DD); null = not set. */
  opensOn: string | null;
  closesOn: string | null;
  onList: boolean;
}

/**
 * The occurrence of an exam for a year and session, or null when there is
 * none. A missing session counts as session 0, as in the table's unique index.
 */
export async function findExamOccurrence(
  examId: number,
  year: number,
  session: number | null,
): Promise<ExamOccurrenceOnList | null> {
  const [row] = await query<{
    id: string | number;
    opens_on: string | null;
    closes_on: string | null;
    config_id: string | number | null;
  }>(
    `SELECT eo.id,
            eo.registration_start_date::text AS opens_on,
            eo.registration_end_date::text AS closes_on,
            c.id AS config_id
       FROM exam_occurrence eo
       LEFT JOIN lms_nvs_exam_config c ON c.exam_occurrence_id = eo.id
      WHERE eo.exam_id = $1
        AND eo.year = $2
        AND COALESCE(eo.exam_session, 0) = COALESCE($3::int, 0)`,
    [examId, year, session],
  );
  return row
    ? { id: Number(row.id), opensOn: row.opens_on, closesOn: row.closes_on, onList: row.config_id != null }
    : null;
}

/**
 * Puts an occurrence on the NVS list: one config row, visible, override off,
 * with the Admin who added it. LMS-owned, so this writes Postgres directly. A
 * row that is already there is left as it is.
 */
export async function insertNvsExamConfig(
  occurrenceId: number,
  examPreparingFor: string | null,
  updatedBy: string,
): Promise<void> {
  await query(
    `INSERT INTO lms_nvs_exam_config (exam_occurrence_id, exam_preparing_for, updated_by, visible, to_record_off)
     VALUES ($1, $2, $3, true, false)
     ON CONFLICT (exam_occurrence_id) DO NOTHING`,
    [occurrenceId, examPreparingFor, updatedBy],
  );
}
