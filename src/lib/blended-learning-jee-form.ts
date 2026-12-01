import type { PoolClient } from "pg";

import { query, withTransaction } from "./db";
import { CURRENT_ACADEMIC_YEAR } from "./constants";
import {
  activeBlendedMappingSql,
  blendedStudentScope,
  canAccessBlendedStudent,
  canBlendedLearning,
  lockMappingInScope,
  mentorNameSql,
  viewableMentorUserIds,
  type BlendedLearningAccess,
  type MappingSnapshot,
} from "./blended-learning-access";
import {
  EMPTY_JEE_FORM_HISTORY,
  JEE_FORM_EXAM,
  JEE_PASSWORD_REQUIRED,
  jeeFormFlagComment,
  validateJeeForm,
  type JeeFormFieldErrors,
  type JeeFormInput,
  type JeeFormReason,
  type JeeFormLineView,
  type JeeFormRow,
  type JeeFormStatus,
  type JeeFormStatusSummary,
  type JeeFormUpdate,
  type JeeFormView,
  type JeeReminderItem,
  type JeeStatusOnlyView,
  type RawJeeForm,
} from "./blended-learning-jee-form-input";
import { JEE_FORM_REMINDER_KEY, jeeReminderMatchSql } from "./blended-learning-jee-reminder";
import {
  createExamRecordWithoutPlaintext,
  patchExamRecordWithoutPlaintext,
  type HistoryContext,
} from "./db-service-exam-records";
import {
  EXAM_ACK_DOCUMENT_TYPE,
  parseAcknowledgementPages,
  type ExamAcknowledgement,
} from "./exam-acknowledgements";
import { encryptExamPassword } from "./exam-password-crypto";
import {
  tryListExamRecordHistoryForStudents,
  type BatchExamRecordHistoryResult,
} from "./exam-record-history";
import { isPmuOnlyStudent } from "./permissions";

// The JEE form (server-only): whether a Mentee has filled the JEE Main 2027
// form, recorded in the JEE Form tab. Each save appends a row to
// blended_learning_jee_form_updates (the latest is the status, the rest its
// history).
//
// - Filled: the application number is upserted into `student_exam_record`
//   through the DB Service (one "JEE Mains" record per Student, as the Exams
//   tab keeps one row per exam: the 2027 record is updated, else the
//   Student's older JEE Mains record of any year is taken over and made the
//   2027 one, else one is created; never a second) with the session(s)
//   applied for (`sessions_applied`, as the Exams tab stores them; only on
//   the record, not on the update) and the exam-portal password
//   as KMS ciphertext (required while the 2027 record has none, and always
//   for a record taken over; optional to replace after). Every DB Service
//   write sends `history_source: "bl_jee_form"` and `history_actor_email`.
//   The Student's open "JEE Form Filling (Reminder)" Common Action Item is
//   ticked done. Confirmation pages are uploaded per saved session via
//   `/jee-form/confirmation?session=N` as `exam_acknowledgement` rows (see
//   `blended-learning-jee-confirmation.ts`), keeping S3 out of the save
//   transaction; `blended_learning_jee_form_updates.confirmation_document_id`
//   is always NULL.
// - Not filled: the reasons and details are stored and a Mentor Flag with
//   recipient `jee_form` is raised for the program team's Flags feed.
//
// The legacy plaintext `student_exam_record.application_password` is never
// selected, read or returned here: every read names its columns, and page
// data carries only `passwordSaved`.

export const BL_JEE_HISTORY_SOURCE = "bl_jee_form";
const HISTORY_LIMIT = 20;

type UpdateRow = {
  student_id: number | string;
  id: number | string;
  status: JeeFormStatus;
  application_number: string | null;
  reasons: JeeFormReason[] | null;
  details: string | null;
  recorded_on: string;
  flag_raised: boolean;
};

function toUpdate(row: UpdateRow): JeeFormUpdate {
  return {
    id: Number(row.id),
    status: row.status,
    applicationNumber: row.application_number,
    reasons: row.reasons ?? [],
    details: row.details,
    recordedOn: row.recorded_on,
    flagRaised: row.flag_raised,
  };
}

// The "JEE Mains" exam row's id, or null when the database has none.
export async function jeeExamId(): Promise<number | null> {
  const rows = await query<{ id: number | string }>(
    `SELECT id FROM exam WHERE name = $1 ORDER BY id LIMIT 1`,
    [JEE_FORM_EXAM.examName]
  );
  return rows[0] ? Number(rows[0].id) : null;
}

// Each Student's latest updates, newest first: the current one and up to
// HISTORY_LIMIT - 1 earlier ones.
async function listUpdates(studentIds: number[], examId: number): Promise<UpdateRow[]> {
  return query<UpdateRow>(
    `SELECT ranked.student_id, ranked.id, ranked.status, ranked.application_number,
            ranked.reasons, ranked.details, ranked.recorded_on, ranked.flag_raised
     FROM (
       SELECT u.student_id, u.id, u.status, u.application_number, u.reasons, u.details,
              ((u.inserted_at AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata')::date::text AS recorded_on,
              EXISTS (SELECT 1 FROM blended_learning_mentor_flags flag WHERE flag.jee_form_update_id = u.id)
                AS flag_raised,
              row_number() OVER (PARTITION BY u.student_id ORDER BY u.id DESC) AS newest
       FROM blended_learning_jee_form_updates u
       WHERE u.student_id = ANY($1::bigint[]) AND u.exam_id = $2 AND u.exam_year = $3
     ) ranked
     WHERE ranked.newest <= ${HISTORY_LIMIT}
     ORDER BY ranked.student_id, ranked.id DESC`,
    [studentIds, examId, JEE_FORM_EXAM.examYear]
  );
}

type ReminderRow = { student_id: number | string; id: number | string; text: string; status: "open" | "done" };

async function listReminderItems(studentIds: number[]): Promise<ReminderRow[]> {
  return query<ReminderRow>(
    `SELECT item.student_id, item.id, item.text, item.status
     FROM blended_learning_action_items item
     JOIN blended_learning_common_action_items common ON common.id = item.common_action_item_id
     WHERE item.student_id = ANY($1::bigint[]) AND ${jeeReminderMatchSql("common", "$2")}
     ORDER BY item.student_id, item.id`,
    [studentIds, JEE_FORM_REMINDER_KEY]
  );
}

function byStudent<T extends { student_id: number | string }>(rows: T[]): Map<number, T[]> {
  const groups = new Map<number, T[]>();
  for (const row of rows) {
    const key = Number(row.student_id);
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

export type SavedRecord = {
  recordId: number;
  examYear: number | null;
  applicationNumber: string | null;
  passwordSaved: boolean;
  sessionsApplied: number[];
};

// Sittings as stored (unsorted or repeated, from older writes) → sorted, once each.
function sortedSessions(sessions: readonly number[] | null | undefined): number[] {
  return [...new Set((sessions ?? []).map(Number))].sort((a, b) => a - b);
}

function sameSessions(saved: readonly number[] | null | undefined, sessions: readonly number[]): boolean {
  return sortedSessions(saved).join(",") === sortedSessions(sessions).join(",");
}

type TargetRecordCandidate = {
  id: number | string;
  exam_id: number | string;
  exam_year: number | null;
  application_number: string | null;
};

// The single target-record rule shared by reads (`listSavedRecords`),
// confirmation routes (`getTargetJeeRecord`), and writes (`planExamRecordWrite`):
// the Student's JEE Mains 2027 record (preferring one with a non-blank
// application number if more than one ever exists), else their newest older
// or yearless JEE Mains record (highest id).
function selectTargetJeeRecord<T extends TargetRecordCandidate>(
  rows: T[],
  examId: number
): T | undefined {
  const jee = rows.filter((row) => Number(row.exam_id) === examId);
  const currentYear = jee.filter(
    (row) => row.exam_year !== null && Number(row.exam_year) === JEE_FORM_EXAM.examYear
  );
  if (currentYear.length > 0) {
    return currentYear.find((row) => (row.application_number ?? "").trim() !== "") ?? currentYear[0];
  }
  return jee.reduce<T | undefined>(
    (newest, row) => (newest === undefined || Number(row.id) > Number(newest.id) ? row : newest),
    undefined
  );
}

type SavedRecordQueryRow = {
  id: number | string;
  student_id: number | string;
  exam_id: number | string;
  exam_year: number | null;
  application_number: string | null;
  sessions_applied: number[] | null;
  ciphertext_saved: boolean;
};

// Each Student's target JEE Mains record, aligned with `planExamRecordWrite`
// so a teacher's Exams-tab upload on a 2027 or NULL-year record shows before
// the Mentor's first save and a set prior-year record triggers the takeover
// warning. Named columns only: never the legacy plaintext password, and
// `passwordSaved` is true only when a 2027 record holds a ciphertext.
async function listSavedRecords(studentIds: number[], examId: number): Promise<Map<number, SavedRecord>> {
  const rows = await query<SavedRecordQueryRow>(
    `SELECT ser.id,
            ser.student_id,
            ser.exam_id,
            ser.exam_year,
            NULLIF(btrim(ser.application_number), '') AS application_number,
            ser.sessions_applied,
            (ser.application_password_ciphertext IS NOT NULL) AS ciphertext_saved
     FROM student_exam_record ser
     WHERE ser.student_id = ANY($1::bigint[]) AND ser.exam_id = $2
     ORDER BY ser.id`,
    [studentIds, examId]
  );
  const grouped = byStudent(rows);
  const result = new Map<number, SavedRecord>();
  for (const [studentId, studentRows] of grouped) {
    const target = selectTargetJeeRecord(studentRows, examId);
    if (!target) continue;
    const passwordSaved = studentRows.some(
      (row) =>
        row.exam_year !== null &&
        Number(row.exam_year) === JEE_FORM_EXAM.examYear &&
        Boolean(row.ciphertext_saved)
    );
    result.set(studentId, {
      recordId: Number(target.id),
      examYear: target.exam_year === null ? null : Number(target.exam_year),
      applicationNumber: target.application_number,
      passwordSaved,
      sessionsApplied: sortedSessions(target.sessions_applied),
    });
  }
  return result;
}

/** Look up one Student's target JEE Mains record (shared with confirmation routes). */
export async function getTargetJeeRecord(studentId: number, examId: number): Promise<SavedRecord | null> {
  return (await listSavedRecords([studentId], examId)).get(studentId) ?? null;
}

interface AckQueryRow {
  id: string | number;
  student_exam_record_id: string | number;
  exam_session: number | null;
  pages: unknown;
  uploaded_by: string;
  inserted_at: Date | string;
}

// Batched fail-soft read of live exam acknowledgements for the Students'
// target records. Never selects `s3_key` — files open through the redirect.
async function listAcknowledgementsByRecord(
  studentIds: number[],
  recordIds: number[]
): Promise<{ byRecord: Map<number, ExamAcknowledgement[]>; available: boolean }> {
  const byRecord = new Map<number, ExamAcknowledgement[]>();
  if (recordIds.length === 0) return { byRecord, available: true };
  try {
    const rows = await query<AckQueryRow>(
      `SELECT id, student_exam_record_id, exam_session, pages, uploaded_by,
              inserted_at AT TIME ZONE 'UTC' AS inserted_at
       FROM lms_student_documents
       WHERE student_id = ANY($1::bigint[])
         AND student_exam_record_id = ANY($2::bigint[])
         AND document_type = $3
         AND deleted_at IS NULL
       ORDER BY exam_session NULLS FIRST, id`,
      [studentIds, recordIds, EXAM_ACK_DOCUMENT_TYPE]
    );
    for (const row of rows) {
      const recordId = Number(row.student_exam_record_id);
      const list = byRecord.get(recordId) ?? [];
      list.push({
        id: Number(row.id),
        exam_session: row.exam_session === null ? null : Number(row.exam_session),
        pages: parseAcknowledgementPages(row.pages),
        uploaded_by: row.uploaded_by,
        uploaded_at:
          row.inserted_at instanceof Date ? row.inserted_at.toISOString() : String(row.inserted_at),
      });
      byRecord.set(recordId, list);
    }
    return { byRecord, available: true };
  } catch (error) {
    console.error(
      "Failed to load JEE form exam acknowledgements:",
      error instanceof Error ? error.message : error
    );
    return { byRecord: new Map(), available: false };
  }
}

// The application number shown for a Filled status: the exam record's, so an
// edit in the Exams tab shows here too, else (no record, or one without a
// number) the number the update recorded. Earlier updates keep theirs.
function currentNumber(recorded: string | null, record: SavedRecord | undefined): string | null {
  return record?.applicationNumber ?? recorded;
}

function emptyJeeFormView(): JeeFormView {
  return {
    current: null,
    earlier: [],
    reminderItems: [],
    passwordSaved: false,
    sessionsApplied: [],
    recordId: null,
    recordExamYear: null,
    recordApplicationNumber: null,
    acknowledgements: [],
    acknowledgementsAvailable: true,
    history: EMPTY_JEE_FORM_HISTORY,
  };
}

function buildStudentHistory(studentId: number, historyBatch: BatchExamRecordHistoryResult) {
  if (!historyBatch.available) return EMPTY_JEE_FORM_HISTORY;
  const studentHistory = historyBatch.byStudent.get(studentId);
  return {
    available: true,
    entries: studentHistory?.entries ?? [],
    examNamesById: historyBatch.examNamesById,
    truncated: studentHistory?.truncated ?? false,
  };
}

function buildJeeFormView(
  studentId: number,
  record: SavedRecord | undefined,
  updateRows: UpdateRow[],
  reminderRows: ReminderRow[],
  acks: { byRecord: Map<number, ExamAcknowledgement[]>; available: boolean },
  historyBatch: BatchExamRecordHistoryResult
): JeeFormView {
  const [latest, ...earlier] = updateRows.map(toUpdate);
  const current =
    latest?.status === "filled"
      ? { ...latest, applicationNumber: currentNumber(latest.applicationNumber, record) }
      : (latest ?? null);
  const reminderItems: JeeReminderItem[] = reminderRows.map((row) => ({
    id: Number(row.id),
    text: row.text,
    status: row.status,
  }));
  return {
    current,
    earlier,
    reminderItems,
    passwordSaved: record?.passwordSaved ?? false,
    sessionsApplied: record?.sessionsApplied ?? [],
    recordId: record?.recordId ?? null,
    recordExamYear: record?.examYear ?? null,
    recordApplicationNumber: record?.applicationNumber ?? null,
    acknowledgements: record ? (acks.byRecord.get(record.recordId) ?? []) : [],
    acknowledgementsAvailable: acks.available,
    history: buildStudentHistory(studentId, historyBatch),
  };
}

// Each Student's form: the current update, earlier updates, reminders, target
// exam record, live acknowledgement slots, and shared exam-record history.
async function jeeFormViews(studentIds: number[], examId: number): Promise<Map<number, JeeFormView>> {
  if (studentIds.length === 0) return new Map();
  const [updates, reminders, records, historyBatch] = await Promise.all([
    listUpdates(studentIds, examId),
    listReminderItems(studentIds),
    listSavedRecords(studentIds, examId),
    tryListExamRecordHistoryForStudents(studentIds),
  ]);
  const recordIds = [...records.values()].map((record) => record.recordId);
  const acks = await listAcknowledgementsByRecord(studentIds, recordIds);
  const updatesByStudent = byStudent(updates);
  const remindersByStudent = byStudent(reminders);
  return new Map(
    studentIds.map((studentId) => [
      studentId,
      buildJeeFormView(
        studentId,
        records.get(studentId),
        updatesByStudent.get(studentId) ?? [],
        remindersByStudent.get(studentId) ?? [],
        acks,
        historyBatch
      ),
    ])
  );
}

type StatusRow = {
  student_id: number | string;
  status: JeeFormStatus;
  reasons: JeeFormReason[] | null;
  recorded_on: string;
};

// Each Student's current status for a view-only viewer: the latest update's
// status, reasons and date, and nothing else. This read never selects the
// application number, the details, the confirmation, history or the exam record.
async function jeeStatusOnlyViews(studentIds: number[], examId: number): Promise<Map<number, JeeStatusOnlyView>> {
  if (studentIds.length === 0) return new Map();
  const rows = await query<StatusRow>(
    `SELECT DISTINCT ON (u.student_id) u.student_id, u.status, u.reasons,
            ((u.inserted_at AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata')::date::text AS recorded_on
     FROM blended_learning_jee_form_updates u
     WHERE u.student_id = ANY($1::bigint[]) AND u.exam_id = $2 AND u.exam_year = $3
     ORDER BY u.student_id, u.id DESC`,
    [studentIds, examId, JEE_FORM_EXAM.examYear]
  );
  const current = new Map<number, JeeFormStatusSummary>(
    rows.map((row) => [
      Number(row.student_id),
      { status: row.status, reasons: row.reasons ?? [], recordedOn: row.recorded_on },
    ])
  );
  return new Map(
    studentIds.map((studentId) => [studentId, { statusOnly: true, current: current.get(studentId) ?? null }])
  );
}

// The Mentee page's JEE line, by the viewer's scope on the Student
// (blendedStudentScope): the whole form in full scope, the status only for a
// team lead on a supervised Mentor's Mentee (view only). Null out of scope or
// without a "JEE Mains" exam row.
export async function getJeeFormLine(access: BlendedLearningAccess, studentId: number): Promise<JeeFormLineView | null> {
  const scope = await blendedStudentScope(access, studentId);
  if (scope === null) return null;
  const examId = await jeeExamId();
  if (examId === null) return null;
  if (scope === "view_only") return (await jeeStatusOnlyViews([studentId], examId)).get(studentId) ?? null;
  return (await jeeFormViews([studentId], examId)).get(studentId) ?? null;
}

// One Mentee's form; null when out of the actor's full scope or when there is
// no "JEE Mains" exam row to record against.
export async function getJeeForm(access: BlendedLearningAccess, studentId: number): Promise<JeeFormView | null> {
  if (!(await canAccessBlendedStudent(access, studentId))) return null;
  const examId = await jeeExamId();
  if (examId === null) return null;
  return (await jeeFormViews([studentId], examId)).get(studentId) ?? null;
}

type StudentRow = {
  student_id: number | string;
  program_student_id: string | null;
  first_name: string | null;
  last_name: string | null;
  mentor_user_id: number | string;
  mentor_name: string;
};

// The JEE Form tab: one row per Student with an active current-year Mapping
// the viewer sees (viewableMentorUserIds: a Mentor's own, a team lead's
// supervised Mentors' too; every Mentor's for an admin), A–Z by name. A row
// in full scope carries its form; a supervised Mentor's Mentee (view only,
// as blendedStudentScope has it) carries the status only. Null when there is
// no "JEE Mains" exam row.
export async function listJeeFormRows(access: BlendedLearningAccess): Promise<JeeFormRow[] | null> {
  const mentorUserIds = viewableMentorUserIds(access);
  if (mentorUserIds !== null && mentorUserIds.length === 0) return [];
  const examId = await jeeExamId();
  if (examId === null) return null;
  const students = await query<StudentRow>(
    `SELECT st.id AS student_id, st.student_id AS program_student_id, account.first_name, account.last_name,
            mapping.mentor_user_id, ${mentorNameSql("mentor", "mapping.mentor_user_id")} AS mentor_name
     FROM blended_learning_mentor_mentee_mappings mapping
     JOIN student st ON st.id = mapping.student_id
     JOIN "user" account ON account.id = st.user_id
     LEFT JOIN "user" mentor ON mentor.id = mapping.mentor_user_id
     WHERE ${activeBlendedMappingSql("mapping", "$1")}
       AND ($2::bigint[] IS NULL OR mapping.mentor_user_id = ANY($2::bigint[]))
     ORDER BY lower(CONCAT_WS(' ', account.first_name, account.last_name)), st.id`,
    [CURRENT_ACADEMIC_YEAR, mentorUserIds]
  );
  // View only: a Mentor's row whose Mapping is to a Mentor they supervise.
  const viewOnly = (row: StudentRow) => access.kind === "mentor" && Number(row.mentor_user_id) !== access.mentorUserId;
  const ids = (rows: StudentRow[]) => rows.map((row) => Number(row.student_id));
  const [views, statuses] = await Promise.all([
    jeeFormViews(ids(students.filter((row) => !viewOnly(row))), examId),
    jeeStatusOnlyViews(ids(students.filter(viewOnly)), examId),
  ]);
  return students.map((row): JeeFormRow => {
    const studentId = Number(row.student_id);
    const base = {
      studentId,
      programStudentId: row.program_student_id,
      name: [row.first_name, row.last_name].filter(Boolean).join(" "),
      mentorUserId: Number(row.mentor_user_id),
      mentorName: row.mentor_name,
    };
    if (viewOnly(row)) {
      return { ...base, viewOnly: true, form: statuses.get(studentId) ?? { statusOnly: true, current: null } };
    }
    return { ...base, viewOnly: false, form: views.get(studentId) ?? emptyJeeFormView() };
  });
}

// --- Recording ---------------------------------------------------------------

export type RecordJeeFormResult =
  | { ok: true; created: boolean; form: JeeFormView }
  | { ok: false; status: 403 | 404 | 409 | 422 | 502 | 503; error: string; fieldErrors?: JeeFormFieldErrors };

const NOT_FOUND: RecordJeeFormResult = { ok: false, status: 404, error: "Not found" };

function invalid(fieldErrors: JeeFormFieldErrors): RecordJeeFormResult {
  const [first] = Object.values(fieldErrors);
  return { ok: false, status: 422, error: first ?? "Check the form.", fieldErrors };
}

function conflict(fieldErrors: JeeFormFieldErrors): RecordJeeFormResult {
  const [first] = Object.values(fieldErrors);
  return { ok: false, status: 409, error: first ?? "This conflicts with what is saved.", fieldErrors };
}

type ExamRecordRow = {
  id: number | string;
  exam_id: number | string;
  exam_name: string | null;
  exam_year: number | null;
  application_number: string | null;
  sessions_applied?: number[] | null;
  // The record holds a password ciphertext (the ciphertext isn't selected).
  has_password?: boolean;
};

// What to send the DB Service so the Student has exactly one "JEE Mains"
// record, for 2027, holding this application number and these sessions. A
// patch with `examYear` takes over an older record (see planExamRecordWrite).
export type ExamRecordPlan =
  | { kind: "none" }
  | { kind: "create" }
  | { kind: "patch"; id: number; examYear?: number }
  | { kind: "conflict"; message: string };

type FilledInput = Extract<JeeFormInput, { status: "filled" }>;

const sameNumber = (a: string | null, b: string) => (a ?? "").trim().toLowerCase() === b.toLowerCase();

// The DB Service's create upserts on (student, application number), not on
// the exam, so a number the Student already holds on another record would
// move that record. Such a number is refused instead, whether that record is
// another exam's or (should there ever be two) another JEE Mains record
// beside the target: the number is never moved off it and no second JEE
// Mains record is created. A target of another year is patched to 2027 with
// the new number (`examYear`).
export function planExamRecordWrite(
  rows: ExamRecordRow[],
  examId: number,
  applicationNumber: string,
  sessions: readonly number[]
): ExamRecordPlan {
  const target = selectTargetJeeRecord(rows, examId);
  const clash = rows.find(
    (row) => Number(row.id) !== Number(target?.id) && sameNumber(row.application_number, applicationNumber)
  );
  if (clash) {
    const year = clash.exam_year === null ? "" : ` ${clash.exam_year}`;
    return {
      kind: "conflict",
      message: `This application number is already saved for ${clash.exam_name ?? "another exam"}${year}.`,
    };
  }
  if (!target) return { kind: "create" };
  if (target.exam_year === null || Number(target.exam_year) !== JEE_FORM_EXAM.examYear) {
    return { kind: "patch", id: Number(target.id), examYear: JEE_FORM_EXAM.examYear };
  }
  const same = target.application_number === applicationNumber && sameSessions(target.sessions_applied, sessions);
  return same ? { kind: "none" } : { kind: "patch", id: Number(target.id) };
}

// The plan, the record it writes (null for a create), whether that record
// already holds a password ciphertext for this registration, and the number
// and sessions the Student's JEE Mains 2027 record held before this save
// (null without one). A record taken over from another year counts as
// holding no password: its ciphertext is the old registration's, so Filled
// needs a password, as for a new record, and the new ciphertext replaces it.
type ExamRecordTarget = {
  plan: ExamRecordPlan;
  recordId: number | null;
  passwordSaved: boolean;
  savedNumber: string | null;
  savedSessions: number[] | null;
};

function planTarget(rows: ExamRecordRow[], examId: number, plan: ExamRecordPlan): ExamRecordTarget {
  const saved = rows.find(
    (candidate) =>
      Number(candidate.exam_id) === examId &&
      candidate.exam_year !== null &&
      Number(candidate.exam_year) === JEE_FORM_EXAM.examYear
  );
  let row: ExamRecordRow | undefined;
  if (plan.kind === "patch") row = rows.find((candidate) => Number(candidate.id) === plan.id);
  else if (plan.kind === "none") row = saved;
  return {
    plan,
    recordId: row ? Number(row.id) : null,
    passwordSaved: Boolean(row?.has_password) && !(plan.kind === "patch" && plan.examYear !== undefined),
    savedNumber: saved?.application_number ?? null,
    savedSessions: saved ? sortedSessions(saved.sessions_applied) : null,
  };
}

async function examRecordPlan(
  client: PoolClient,
  studentId: number,
  examId: number,
  input: FilledInput
): Promise<ExamRecordTarget> {
  const { applicationNumber, sessions } = input;
  // Named columns only: never the legacy password, and only whether a
  // ciphertext is there, not the ciphertext.
  const { rows } = await client.query<ExamRecordRow>(
    `SELECT ser.id, ser.exam_id, e.name AS exam_name, ser.exam_year, ser.application_number,
            ser.sessions_applied, (ser.application_password_ciphertext IS NOT NULL) AS has_password
     FROM student_exam_record ser
     LEFT JOIN exam e ON e.id = ser.exam_id
     WHERE ser.student_id = $1
       AND (ser.exam_id = $2 OR lower(btrim(ser.application_number)) = lower($3))
     ORDER BY ser.id`,
    [studentId, examId, applicationNumber]
  );
  return planTarget(rows, examId, planExamRecordWrite(rows, examId, applicationNumber, sessions));
}

// The plan's create or patch sends the number, the sessions, and the history
// params (`history_source: "bl_jee_form"` and `history_actor_email`).
// `ciphertext` (a new password) rides along with the plan's write; with
// nothing else to change, it is patched onto the record on its own.
async function applyExamRecordPlan(
  client: PoolClient,
  target: ExamRecordTarget,
  studentId: number,
  examId: number,
  input: FilledInput,
  ciphertext: string | null,
  history: HistoryContext
): Promise<void> {
  const { plan } = target;
  const { applicationNumber, sessions } = input;
  const password =
    ciphertext === null ? {} : { application_password: null, application_password_ciphertext: ciphertext };
  if (plan.kind === "create") {
    await createExamRecordWithoutPlaintext(
      {
        student_id: studentId,
        exam_id: examId,
        exam_year: JEE_FORM_EXAM.examYear,
        application_number: applicationNumber,
        sessions_applied: sessions,
        ...password,
      },
      history
    );
  } else if (plan.kind === "patch") {
    await patchExamRecordWithoutPlaintext(
      plan.id,
      {
        application_number: applicationNumber,
        ...(plan.examYear === undefined ? {} : { exam_year: plan.examYear }),
        sessions_applied: sessions,
        ...password,
      },
      history
    );
  } else if (plan.kind === "none" && ciphertext !== null && target.recordId !== null) {
    await patchExamRecordWithoutPlaintext(target.recordId, password, history);
  }
  if (ciphertext !== null) await confirmCiphertextStored(client, studentId, examId, ciphertext);
}

class CiphertextNotStored extends Error {
  name = "CiphertextNotStored";
}

async function confirmCiphertextStored(
  client: PoolClient,
  studentId: number,
  examId: number,
  ciphertext: string
): Promise<void> {
  const { rows } = await client.query<{ id: number | string }>(
    `SELECT ser.id
     FROM student_exam_record ser
     WHERE ser.student_id = $1 AND ser.exam_id = $2 AND ser.exam_year = $3
       AND ser.application_password_ciphertext = $4
       AND ser.application_password IS NULL
     LIMIT 1`,
    [studentId, examId, JEE_FORM_EXAM.examYear, ciphertext]
  );
  if (rows.length === 0) throw new CiphertextNotStored();
}

class OutOfScope extends Error {
  name = "OutOfScope";
}

// A refusal decided inside the save's transaction (409, 403, 422 or 502):
// thrown so the transaction rolls back, then answered with its result.
class SaveRefused extends Error {
  name = "SaveRefused";
  constructor(readonly result: RecordJeeFormResult) {
    super("JEE form save refused");
  }
}

// Serializes saves for one Student (two tabs, two devices), held to commit.
async function lockStudentJeeForm(client: PoolClient, studentId: number): Promise<void> {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`blended_learning_jee_form:${studentId}`]);
}

type LatestRow = {
  id: number | string;
  status: JeeFormStatus;
  application_number: string | null;
  reasons: JeeFormReason[] | null;
  details: string | null;
};

// The application number the tab showed for a Filled latest update: the
// exam record's as it was before this save (so an Exams tab edit counts), else
// the number the update recorded. Matches currentNumber on the read side.
function shownNumber(latest: LatestRow, savedNumber: string | null): string | null {
  return savedNumber !== null && savedNumber.trim() !== "" ? savedNumber : latest.application_number;
}

// The same status and values as the tab showed, with no password typed for Filled.
function unchanged(latest: LatestRow | undefined, input: JeeFormInput, saved: SavedValues): boolean {
  if (!latest || latest.status !== input.status) return false;
  if (input.status === "filled") {
    return (
      input.password === null &&
      shownNumber(latest, saved.savedNumber) === input.applicationNumber &&
      saved.savedSessions !== null &&
      sameSessions(saved.savedSessions, input.sessions)
    );
  }
  return (latest.reasons ?? []).join(",") === input.reasons.join(",") && latest.details === input.details;
}

async function insertUpdate(
  client: PoolClient,
  access: BlendedLearningAccess,
  values: {
    studentId: number;
    examId: number;
    input: JeeFormInput;
    mapping: MappingSnapshot;
  }
): Promise<number> {
  const { input, mapping } = values;
  const result = await client.query<{ id: number | string }>(
    `INSERT INTO blended_learning_jee_form_updates
       (student_id, exam_id, exam_year, status, application_number, confirmation_document_id,
        reasons, details, mentor_user_id, program_id, academic_year, recorded_by_email)
     VALUES ($1, $2, $3, $4, $5, NULL, $6::varchar[], $7, $8, $9, $10, $11)
     RETURNING id`,
    [
      values.studentId,
      values.examId,
      JEE_FORM_EXAM.examYear,
      input.status,
      input.status === "filled" ? input.applicationNumber : null,
      input.status === "not_filled" ? input.reasons : null,
      input.status === "not_filled" ? input.details : null,
      mapping.mentor_user_id,
      mapping.program_id,
      mapping.academic_year,
      access.actorEmail,
    ]
  );
  return Number(result.rows[0].id);
}

// One Mentor Flag for the program team, on the not-filled update.
async function raiseFlag(
  client: PoolClient,
  access: BlendedLearningAccess,
  studentId: number,
  updateId: number,
  input: Extract<JeeFormInput, { status: "not_filled" }>
): Promise<void> {
  await client.query(
    `INSERT INTO blended_learning_mentor_flags (student_id, jee_form_update_id, recipient, comment, raised_by_email)
     VALUES ($1, $2, 'jee_form', $3, $4)`,
    [studentId, updateId, jeeFormFlagComment(input), access.actorEmail]
  );
}

// Tick the Student's open reminder Action Items done, by this update.
async function tickReminder(
  client: PoolClient,
  access: BlendedLearningAccess,
  studentId: number,
  updateId: number
): Promise<void> {
  await client.query(
    `UPDATE blended_learning_action_items item
     SET status = 'done', completed_by_jee_form_update_id = $3, completed_by_email = $4,
         completed_at = now(), updated_at = now()
     FROM blended_learning_common_action_items common
     WHERE common.id = item.common_action_item_id
       AND item.student_id = $1 AND item.status = 'open' AND ${jeeReminderMatchSql("common", "$2")}`,
    [studentId, JEE_FORM_REMINDER_KEY, updateId, access.actorEmail]
  );
}

async function latestUpdate(client: PoolClient, studentId: number, examId: number): Promise<LatestRow | undefined> {
  const result = await client.query<LatestRow>(
    `SELECT id, status, application_number, reasons, details
     FROM blended_learning_jee_form_updates
     WHERE student_id = $1 AND exam_id = $2 AND exam_year = $3
     ORDER BY id DESC
     LIMIT 1`,
    [studentId, examId, JEE_FORM_EXAM.examYear]
  );
  return result.rows[0];
}

// The update and its flag or tick. False when nothing changed: no update is
// added then, but saving Filled again still ticks an open reminder.
async function appendUpdate(
  client: PoolClient,
  access: BlendedLearningAccess,
  values: {
    studentId: number;
    examId: number;
    input: JeeFormInput;
    latest: LatestRow | undefined;
    // The JEE Mains 2027 record's number and sessions before this save (Filled only).
    saved: SavedValues;
    mapping: MappingSnapshot;
  }
): Promise<boolean> {
  const { studentId, examId, input, latest, saved, mapping } = values;
  if (unchanged(latest, input, saved)) {
    if (latest?.status === "filled") await tickReminder(client, access, studentId, Number(latest.id));
    return false;
  }

  const updateId = await insertUpdate(client, access, { studentId, examId, input, mapping });
  if (input.status === "not_filled") await raiseFlag(client, access, studentId, updateId, input);
  else await tickReminder(client, access, studentId, updateId);
  return true;
}

function failedSave(error: unknown): RecordJeeFormResult {
  if (error instanceof SaveRefused) return error.result;
  if (error instanceof OutOfScope) return NOT_FOUND;
  const code = (error as { code?: unknown } | null)?.code;
  if (code === "23514" || code === "23505" || code === "23503") {
    return { ok: false, status: 409, error: "This conflicts with what is saved. Reload and try again." };
  }
  throw error;
}

// The JEE Mains 2027 record's number and sessions before this save: null
// for both without a record (and for Not filled, which reads no record).
type SavedValues = { savedNumber: string | null; savedSessions: number[] | null };

type ExternalWrite = ({ ok: true } & SavedValues) | { ok: false; result: RecordJeeFormResult };

export const NVS_REFUSED_ERROR = "Exam registrations are not collected for JNV NVS Students";

const NVS_REFUSED: RecordJeeFormResult = {
  ok: false,
  status: 403,
  error: NVS_REFUSED_ERROR,
};

// The new password as KMS ciphertext, or null to keep the saved one. A form
// without a password is refused while the record has none.
async function passwordCiphertext(
  studentId: number,
  password: string | null,
  passwordSaved: boolean
): Promise<{ ok: true; ciphertext: string | null } | { ok: false; result: RecordJeeFormResult }> {
  if (password === null) {
    return passwordSaved
      ? { ok: true, ciphertext: null }
      : { ok: false, result: invalid({ password: JEE_PASSWORD_REQUIRED }) };
  }
  try {
    return { ok: true, ciphertext: await encryptExamPassword(password, studentId) };
  } catch (error) {
    console.error("JEE form password encryption failed:", error instanceof Error ? error.name : "unknown");
    return { ok: false, result: { ok: false, status: 502, error: "Couldn't save the password. Try again." } };
  }
}

// A filled form's writes outside Postgres: the student_exam_record upsert with
// any new password ciphertext through the DB Service (no S3 upload here; files
// go through `/jee-form/confirmation?session=N`). Refuses JNV NVS-only Students
// in every case (whether or not a password is typed or saved).
async function writeApplication(
  client: PoolClient,
  access: BlendedLearningAccess,
  studentId: number,
  examId: number,
  input: FilledInput
): Promise<ExternalWrite> {
  if (await isPmuOnlyStudent(studentId)) return { ok: false, result: NVS_REFUSED };
  const target = await examRecordPlan(client, studentId, examId, input);
  if (target.plan.kind === "conflict") {
    return { ok: false, result: conflict({ applicationNumber: target.plan.message }) };
  }
  const secret = await passwordCiphertext(studentId, input.password, target.passwordSaved);
  if (!secret.ok) return secret;
  const history: HistoryContext = { source: BL_JEE_HISTORY_SOURCE, actorEmail: access.actorEmail };
  try {
    await applyExamRecordPlan(client, target, studentId, examId, input, secret.ciphertext, history);
    return { ok: true, savedNumber: target.savedNumber, savedSessions: target.savedSessions };
  } catch (error) {
    // Never log keys, bodies or the number: the error's name is enough.
    console.error("JEE form external write failed:", error instanceof Error ? error.name : "unknown");
    return { ok: false, result: { ok: false, status: 502, error: "Couldn't save the application. Try again." } };
  }
}

// Record the Mentee's JEE form status (without any file upload).
export async function recordJeeForm(
  access: BlendedLearningAccess,
  studentId: number,
  raw: RawJeeForm
): Promise<RecordJeeFormResult> {
  if (!canBlendedLearning(access, "record_jee_form")) return { ok: false, status: 403, error: "Forbidden" };
  if (!Number.isSafeInteger(studentId) || studentId <= 0) return NOT_FOUND;

  const validated = validateJeeForm(raw);
  if (!validated.ok) return invalid(validated.fieldErrors);
  const { input } = validated;

  if (!(await canAccessBlendedStudent(access, studentId))) return NOT_FOUND;
  const examId = await jeeExamId();
  if (examId === null) return { ok: false, status: 503, error: "The JEE Mains exam isn't set up yet." };

  let created: boolean;
  try {
    created = await withTransaction(async (client) => {
      await lockStudentJeeForm(client, studentId);
      const mapping = await lockMappingInScope(client, access, studentId);
      if (!mapping) throw new OutOfScope();
      const latest = await latestUpdate(client, studentId, examId);
      let saved: SavedValues = { savedNumber: null, savedSessions: null };
      if (input.status === "filled") {
        const external = await writeApplication(client, access, studentId, examId, input);
        if (!external.ok) throw new SaveRefused(external.result);
        saved = { savedNumber: external.savedNumber, savedSessions: external.savedSessions };
      }
      return appendUpdate(client, access, { studentId, examId, input, latest, saved, mapping });
    });
  } catch (error) {
    return failedSave(error);
  }

  const form = await getJeeForm(access, studentId);
  return form ? { ok: true, created, form } : NOT_FOUND;
}
