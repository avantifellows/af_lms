import { randomUUID } from "node:crypto";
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
  JEE_FORM_EXAM,
  confirmationError,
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
import { createDocument, softDeleteDocument } from "./db-service-documents";
import {
  appliedSessionKeys,
  createExamRecordWithoutPlaintext,
  patchExamRecordWithoutPlaintext,
  type ExamApplicationStatus,
  type SessionNotApplied,
} from "./db-service-exam-records";
import { encryptExamPassword } from "./exam-password-crypto";
import { isPmuOnlyStudent } from "./permissions";
import { deleteDocumentObjects, presignDocumentPage, uploadDocumentPages, type UploadedPage } from "./s3";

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
//   the record, not on the update) and the optional exam-portal password
//   as KMS ciphertext (blank keeps any saved password on a 2027 record, and
//   clears an older record's password on takeover), the optional
//   confirmation PDF
//   goes to S3 and `lms_student_documents` through the existing document
//   upload, and the Student's open "JEE Form Filling (Reminder)" Common
//   Action Item is ticked done. Saving the same Filled form again adds no
//   update but still ticks an open reminder (by the latest update); a typed
//   password, or sessions other than the record's, always count as a change.
//   The number shown for a Filled status is the exam record's (an Exams tab
//   edit shows here), else the one the update recorded; earlier updates keep
//   the number recorded at the time. "The same form" compares with the
//   number shown.
// - Not filled: the reasons and details are stored and a Mentor Flag with
//   recipient `jee_form` is raised for the program team's Flags feed.
//
// The legacy plaintext `student_exam_record.application_password` is never
// selected, read or returned here: every read names its columns, and page
// data carries only `passwordSaved`. It is only ever cleared: a write that
// sets a new ciphertext, or clears an older record's password on takeover,
// also sends `application_password: null` (as the Exams tab does), and the
// read-back confirms it is null with IS NULL tests that never select the
// values. The DB Service writes never read the response body. The password
// is decrypted only by the logged reveal (blended-learning-jee-password).

const JEE_CONFIRMATION_DOCUMENT_TYPE = "jee_main_confirmation";
const CONFIRMATION_URL_TTL_SECONDS = 300; // 5 minutes
const HISTORY_LIMIT = 20;

type UpdateRow = {
  student_id: number | string;
  id: number | string;
  status: JeeFormStatus;
  application_number: string | null;
  confirmation_document_id: number | string | null;
  has_confirmation: boolean;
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
    hasConfirmation: row.has_confirmation,
    reasons: row.reasons ?? [],
    details: row.details,
    recordedOn: row.recorded_on,
    flagRaised: row.flag_raised,
  };
}

// The "JEE Mains" exam row's id, or null when the database has none.
export async function jeeExamId(): Promise<number | null> {
  const rows = await query<{ id: number | string }>(`SELECT id FROM exam WHERE name = $1 ORDER BY id LIMIT 1`, [
    JEE_FORM_EXAM.examName,
  ]);
  return rows[0] ? Number(rows[0].id) : null;
}

// Each Student's latest updates, newest first: the current one and up to
// HISTORY_LIMIT - 1 earlier ones.
async function listUpdates(studentIds: number[], examId: number): Promise<UpdateRow[]> {
  return query<UpdateRow>(
    `SELECT ranked.student_id, ranked.id, ranked.status, ranked.application_number,
            ranked.confirmation_document_id, ranked.has_confirmation, ranked.reasons, ranked.details,
            ranked.recorded_on, ranked.flag_raised
     FROM (
       SELECT u.student_id, u.id, u.status, u.application_number, u.confirmation_document_id,
              (doc.id IS NOT NULL) AS has_confirmation, u.reasons, u.details,
              ((u.inserted_at AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata')::date::text AS recorded_on,
              EXISTS (SELECT 1 FROM blended_learning_mentor_flags flag WHERE flag.jee_form_update_id = u.id)
                AS flag_raised,
              row_number() OVER (PARTITION BY u.student_id ORDER BY u.id DESC) AS newest
       FROM blended_learning_jee_form_updates u
       LEFT JOIN lms_student_documents doc
         ON doc.id = u.confirmation_document_id AND doc.deleted_at IS NULL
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
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return groups;
}

type SavedRecord = { applicationNumber: string | null; passwordSaved: boolean; sessionsApplied: number[] };

// Sittings as stored (unsorted or repeated, from older writes) → sorted, once each.
function sortedSessions(sessions: readonly number[] | null | undefined): number[] {
  return [...new Set((sessions ?? []).map(Number))].sort((a, b) => a - b);
}

function sameSessions(saved: readonly number[] | null | undefined, sessions: readonly number[]): boolean {
  return sortedSessions(saved).join(",") === sortedSessions(sessions).join(",");
}

// Each Student's JEE Mains 2027 record: its application number and sessions
// applied (from the first record with a non-blank number, else the first,
// should there ever be two records) and whether any holds a password
// ciphertext. Applied rows only: a row the Exam Data Tab marked not applied
// reads as no record (no number, no sessions, no password saved). Named
// columns only: of the ciphertext only whether it is there, and never the
// legacy plaintext column.
async function listSavedRecords(studentIds: number[], examId: number): Promise<Map<number, SavedRecord>> {
  const rows = await query<{
    student_id: number | string;
    application_number: string | null;
    sessions_applied: number[] | null;
    ciphertext_saved: boolean;
  }>(
    `SELECT DISTINCT ON (ser.student_id) ser.student_id,
            NULLIF(btrim(ser.application_number), '') AS application_number,
            ser.sessions_applied,
            bool_or(ser.application_password_ciphertext IS NOT NULL) OVER (PARTITION BY ser.student_id)
              AS ciphertext_saved
     FROM student_exam_record ser
     WHERE ser.student_id = ANY($1::bigint[]) AND ser.exam_id = $2 AND ser.exam_year = $3
       AND ser.application_status = 'applied'
     ORDER BY ser.student_id, (COALESCE(btrim(ser.application_number), '') = ''), ser.id`,
    [studentIds, examId, JEE_FORM_EXAM.examYear]
  );
  return new Map(
    rows.map((row) => [
      Number(row.student_id),
      {
        applicationNumber: row.application_number,
        passwordSaved: Boolean(row.ciphertext_saved),
        sessionsApplied: sortedSessions(row.sessions_applied),
      },
    ])
  );
}

// The application number shown for a Filled status: the exam record's, so an
// edit in the Exams tab shows here too, else (no 2027 record, or one without
// a number) the number the update recorded. Earlier updates keep theirs.
function currentNumber(recorded: string | null, record: SavedRecord | undefined): string | null {
  return record?.applicationNumber ?? recorded;
}

// Each Student's form: the current update, the earlier ones and the reminder.
async function jeeFormViews(studentIds: number[], examId: number): Promise<Map<number, JeeFormView>> {
  if (studentIds.length === 0) return new Map();
  const [updates, reminders, records] = await Promise.all([
    listUpdates(studentIds, examId),
    listReminderItems(studentIds),
    listSavedRecords(studentIds, examId),
  ]);
  const updatesByStudent = byStudent(updates);
  const remindersByStudent = byStudent(reminders);
  return new Map(
    studentIds.map((studentId) => {
      const record = records.get(studentId);
      const [latest, ...earlier] = (updatesByStudent.get(studentId) ?? []).map(toUpdate);
      const current =
        latest?.status === "filled"
          ? { ...latest, applicationNumber: currentNumber(latest.applicationNumber, record) }
          : latest;
      const reminderItems: JeeReminderItem[] = (remindersByStudent.get(studentId) ?? []).map((row) => ({
        id: Number(row.id),
        text: row.text,
        status: row.status,
      }));
      return [
        studentId,
        {
          current: current ?? null,
          earlier,
          reminderItems,
          passwordSaved: record?.passwordSaved ?? false,
          sessionsApplied: record?.sessionsApplied ?? [],
        },
      ];
    })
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
// application number, the details, the confirmation or the exam record.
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
async function getJeeForm(access: BlendedLearningAccess, studentId: number): Promise<JeeFormView | null> {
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
    const form = views.get(studentId) ?? {
      current: null,
      earlier: [],
      reminderItems: [],
      passwordSaved: false,
      sessionsApplied: [],
    };
    return { ...base, viewOnly: false, form };
  });
}

// --- Recording ---------------------------------------------------------------

export type ConfirmationFile = { name: string; type: string; size: number; arrayBuffer(): Promise<ArrayBuffer> };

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
  application_status?: ExamApplicationStatus;
  session_not_applied?: SessionNotApplied | null;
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

// The record a Filled save writes: the Student's JEE Mains 2027 record, else
// their older JEE Mains record (any other year, or none), whatever number it
// holds. Until registrations are kept per year (af_lms#568), the form
// overrides that older registration, as the Exams tab does with its one row
// per exam, so the Student never ends up with two JEE Mains records. Should
// there be several older ones, the newest (highest id) is taken: the latest
// registration, and the one the Exams tab's last save wrote.
function targetRecord(rows: ExamRecordRow[], examId: number): ExamRecordRow | undefined {
  const jee = rows.filter((row) => Number(row.exam_id) === examId);
  const current = jee.find((row) => Number(row.exam_year) === JEE_FORM_EXAM.examYear);
  if (current) return current;
  return jee.reduce<ExamRecordRow | undefined>(
    (newest, row) => (newest === undefined || Number(row.id) > Number(newest.id) ? row : newest),
    undefined
  );
}

// The DB Service's create upserts on (student, application number), not on
// the exam, so a number the Student already holds on another record would
// move that record. Such a number is refused instead, whether that record is
// another exam's or (should there ever be two) another JEE Mains record
// beside the target: the number is never moved off it and no second JEE
// Mains record is created. A target of another year is patched to 2027 with
// the new number (`examYear`). The Exams tab has its
// own copy of this clash check (`clashingApplicationNumber` in
// app/api/students/[id]/exam-records/route.ts); af_lms#544 tracks sharing one.
export function planExamRecordWrite(
  rows: ExamRecordRow[],
  examId: number,
  applicationNumber: string,
  sessions: readonly number[]
): ExamRecordPlan {
  const target = targetRecord(rows, examId);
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
  if (Number(target.exam_year) !== JEE_FORM_EXAM.examYear) {
    return { kind: "patch", id: Number(target.id), examYear: JEE_FORM_EXAM.examYear };
  }
  const same = target.application_number === applicationNumber && sameSessions(target.sessions_applied, sessions);
  return same ? { kind: "none" } : { kind: "patch", id: Number(target.id) };
}

// The plan, the record it writes (null for a create), and the number and
// sessions the Student's JEE Mains 2027 record held before this save (null
// without one).
type ExamRecordTarget = {
  plan: ExamRecordPlan;
  recordId: number | null;
  savedNumber: string | null;
  savedSessions: number[] | null;
  applicationKeys: ReturnType<typeof appliedSessionKeys> | Record<string, never>;
};

// A patch that turns a not-applied row (the Exam Data Tab's) applied, or
// changes a row's sessions, also sends `application_status: "applied"` and the
// row's sessions not applied without the ones now applied for (db-service#915
// refuses a session that is both). A patch that keeps the sessions sends
// neither, as before.
function applicationKeys(row: ExamRecordRow | undefined, sessions: readonly number[]): ExamRecordTarget["applicationKeys"] {
  if (!row) return {};
  if (row.application_status !== "not_applied" && sameSessions(row.sessions_applied, sessions)) return {};
  return appliedSessionKeys(row.session_not_applied, sortedSessions(sessions));
}

function planTarget(
  rows: ExamRecordRow[],
  examId: number,
  plan: ExamRecordPlan,
  sessions: readonly number[]
): ExamRecordTarget {
  const saved = rows.find(
    (candidate) => Number(candidate.exam_id) === examId && Number(candidate.exam_year) === JEE_FORM_EXAM.examYear
  );
  let row: ExamRecordRow | undefined;
  if (plan.kind === "patch") row = rows.find((candidate) => Number(candidate.id) === plan.id);
  else if (plan.kind === "none") row = saved;
  return {
    plan,
    recordId: row ? Number(row.id) : null,
    savedNumber: saved?.application_number ?? null,
    savedSessions: saved ? sortedSessions(saved.sessions_applied) : null,
    applicationKeys: plan.kind === "patch" ? applicationKeys(row, sessions) : {},
  };
}

async function examRecordPlan(
  client: PoolClient,
  studentId: number,
  examId: number,
  input: FilledInput
): Promise<ExamRecordTarget> {
  const { applicationNumber, sessions } = input;
  // Named columns only: never the legacy password or ciphertext. Every row,
  // not applied ones included: this read only plans the write (the tab's
  // reads take applied rows only), so a not-applied JEE Mains 2027 row is
  // patched to applied rather than a second row created.
  const { rows } = await client.query<ExamRecordRow>(
    `SELECT ser.id, ser.exam_id, e.name AS exam_name, ser.exam_year, ser.application_number,
            ser.sessions_applied, ser.application_status, ser.session_not_applied
     FROM student_exam_record ser
     LEFT JOIN exam e ON e.id = ser.exam_id
     WHERE ser.student_id = $1
       AND (ser.exam_id = $2 OR lower(btrim(ser.application_number)) = lower($3))
     ORDER BY ser.id`,
    [studentId, examId, applicationNumber]
  );
  return planTarget(rows, examId, planExamRecordWrite(rows, examId, applicationNumber, sessions), sessions);
}

// The plan's create or patch sends the number and the sessions (the Exams
// tab's `sessions_applied`). `ciphertext` (a new password) rides along with
// the plan's write; with nothing else to change, it is patched onto the
// record on its own. It always goes with `application_password: null`,
// clearing any legacy plaintext as the Exams tab does; a create or a 2027
// patch without a new password leaves both password columns as they are, as
// the Exams tab's "keep" does. Taking over an older record (`examYear`) also
// sends `exam_year`, and when no new password is typed clears both password
// columns (`application_password: null`, `application_password_ciphertext:
// null`) so the old registration's password isn't kept for 2027; its other
// exam details (score, rank, dates) are left as they are, not cleared.
async function applyExamRecordPlan(
  client: PoolClient,
  target: ExamRecordTarget,
  studentId: number,
  examId: number,
  input: FilledInput,
  ciphertext: string | null
): Promise<void> {
  const { plan } = target;
  const { applicationNumber, sessions } = input;
  const clearingTakeover = plan.kind === "patch" && plan.examYear !== undefined && ciphertext === null;
  const setPassword =
    ciphertext === null ? {} : { application_password: null, application_password_ciphertext: ciphertext };
  const patchPassword = clearingTakeover
    ? { application_password: null, application_password_ciphertext: null }
    : setPassword;
  if (plan.kind === "create") {
    await createExamRecordWithoutPlaintext({
      student_id: studentId,
      exam_id: examId,
      exam_year: JEE_FORM_EXAM.examYear,
      application_number: applicationNumber,
      sessions_applied: sessions,
      ...setPassword,
    });
  } else if (plan.kind === "patch") {
    await patchExamRecordWithoutPlaintext(plan.id, {
      ...target.applicationKeys,
      application_number: applicationNumber,
      ...(plan.examYear === undefined ? {} : { exam_year: plan.examYear }),
      sessions_applied: sessions,
      ...patchPassword,
    });
  } else if (plan.kind === "none" && ciphertext !== null && target.recordId !== null) {
    await patchExamRecordWithoutPlaintext(target.recordId, setPassword);
  }
  if (ciphertext !== null) await confirmCiphertextStored(client, studentId, examId, ciphertext);
  else if (clearingTakeover) await confirmPasswordCleared(client, plan.id, studentId, examId);
}

class CiphertextNotStored extends Error {
  name = "CiphertextNotStored";
}

class PasswordNotCleared extends Error {
  name = "PasswordNotCleared";
}

// A DB Service that predates `application_password_ciphertext` answers 2xx
// and drops the key, so the write is read back from Postgres instead of
// being taken on trust (the response body, which holds the legacy password,
// is never read). As the Exams tab checks its response, the record must hold
// this ciphertext and no legacy plaintext: the legacy column is only tested
// IS NULL, never selected. Read on the save's transaction client: each
// statement sees what the DB Service has committed.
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

// After taking over an older record without a new password, confirm from
// Postgres that both password columns are null (IS NULL tests only, never
// selecting either value).
async function confirmPasswordCleared(
  client: PoolClient,
  recordId: number,
  studentId: number,
  examId: number
): Promise<void> {
  const { rows } = await client.query<{ id: number | string }>(
    `SELECT ser.id
     FROM student_exam_record ser
     WHERE ser.id = $1 AND ser.student_id = $2 AND ser.exam_id = $3 AND ser.exam_year = $4
       AND ser.application_password_ciphertext IS NULL
       AND ser.application_password IS NULL
     LIMIT 1`,
    [recordId, studentId, examId, JEE_FORM_EXAM.examYear]
  );
  if (rows.length === 0) throw new PasswordNotCleared();
}

type StoredConfirmation = { documentId: number; pages: UploadedPage[] };

// The PDF as an `lms_student_documents` row, as the Students page's document
// upload stores one (S3 first, then the DB Service row; S3 is cleaned up if
// the row fails).
async function storeConfirmation(
  studentId: number,
  file: ConfirmationFile,
  uploadedBy: string
): Promise<StoredConfirmation> {
  const pages = await uploadDocumentPages({
    studentId,
    documentType: JEE_CONFIRMATION_DOCUMENT_TYPE,
    documentUuid: randomUUID(),
    pages: [{ buffer: Buffer.from(await file.arrayBuffer()), mimeType: "application/pdf", pageNumber: 1 }],
  });
  try {
    const row = await createDocument({
      student_id: studentId,
      document_type: JEE_CONFIRMATION_DOCUMENT_TYPE,
      pages,
      metadata: { exam: JEE_FORM_EXAM.examName, exam_year: JEE_FORM_EXAM.examYear, source: "blended_learning" },
      uploaded_by: uploadedBy,
    });
    return { documentId: Number(row.id), pages };
  } catch (error) {
    await deleteDocumentObjects(pages.map((page) => page.s3_key));
    throw error;
  }
}

// Best effort: a confirmation stored for a save that then failed.
async function discardConfirmation(stored: StoredConfirmation | null): Promise<void> {
  if (!stored) return;
  try {
    await softDeleteDocument(stored.documentId);
  } catch (error) {
    console.error("JEE form confirmation cleanup failed:", error instanceof Error ? error.name : "unknown");
  }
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

// Serializes saves for one Student (two tabs, two devices), held to commit,
// so the exam record and the latest update can't end up holding different
// numbers and the same Not filled form can't raise two flags. Taken before
// the Mapping lock; keyed by a namespaced string as the Holistic locks are.
async function lockStudentJeeForm(client: PoolClient, studentId: number): Promise<void> {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`blended_learning_jee_form:${studentId}`]);
}

type LatestRow = {
  id: number | string;
  status: JeeFormStatus;
  application_number: string | null;
  confirmation_document_id: number | string | null;
  reasons: JeeFormReason[] | null;
  details: string | null;
};

// The application number the tab showed for a Filled latest update: the
// exam record's as it was before this save (so an Exams tab edit counts), else
// the number the update recorded. Matches currentNumber on the read side.
function shownNumber(latest: LatestRow, savedNumber: string | null): string | null {
  return savedNumber !== null && savedNumber.trim() !== "" ? savedNumber : latest.application_number;
}

// The same status and values as the tab showed, with no new PDF and, for
// Filled, no password typed. For Filled the number is compared with the one
// shown (shownNumber), so re-saving the form after an Exams tab edit, as the
// tab pre-fills it, is no change: nothing is appended, and an open reminder is
// still ticked. A typed password can't be compared with the saved ciphertext
// (and is written to the exam record before the update is appended), so it
// always counts as a change and records a new update. So do sessions other
// than the record's before this save (`savedSessions`, null without a 2027
// record): they were written to the record, and the update dates the change.
function unchanged(
  latest: LatestRow | undefined,
  input: JeeFormInput,
  newDocument: boolean,
  saved: SavedValues
): boolean {
  if (!latest || latest.status !== input.status || newDocument) return false;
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
    confirmationDocumentId: number | null;
    mapping: MappingSnapshot;
  }
): Promise<number> {
  const { input, mapping } = values;
  const result = await client.query<{ id: number | string }>(
    `INSERT INTO blended_learning_jee_form_updates
       (student_id, exam_id, exam_year, status, application_number, confirmation_document_id,
        reasons, details, mentor_user_id, program_id, academic_year, recorded_by_email)
     VALUES ($1, $2, $3, $4, $5, $6, $7::varchar[], $8, $9, $10, $11, $12)
     RETURNING id`,
    [
      values.studentId,
      values.examId,
      JEE_FORM_EXAM.examYear,
      input.status,
      input.status === "filled" ? input.applicationNumber : null,
      values.confirmationDocumentId,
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

// A re-save of the number shown keeps the confirmation already uploaded.
function keptDocument(latest: LatestRow | undefined, input: JeeFormInput, savedNumber: string | null): number | null {
  if (input.status !== "filled" || latest?.status !== "filled") return null;
  if (shownNumber(latest, savedNumber) !== input.applicationNumber || latest.confirmation_document_id === null) return null;
  return Number(latest.confirmation_document_id);
}

async function latestUpdate(client: PoolClient, studentId: number, examId: number): Promise<LatestRow | undefined> {
  const result = await client.query<LatestRow>(
    `SELECT id, status, application_number, confirmation_document_id, reasons, details
     FROM blended_learning_jee_form_updates
     WHERE student_id = $1 AND exam_id = $2 AND exam_year = $3
     ORDER BY id DESC
     LIMIT 1`,
    [studentId, examId, JEE_FORM_EXAM.examYear]
  );
  return result.rows[0];
}

// The update and its flag or tick. False when nothing changed (the same
// status and values were saved again): no update is added then, but saving
// Filled again still ticks an open reminder, done by the latest (Filled)
// update. That closes a reminder left open while the Student was already
// Filled (a push that ran alongside the save, or one made before pushes
// added it done), which nothing else can tick.
async function appendUpdate(
  client: PoolClient,
  access: BlendedLearningAccess,
  values: {
    studentId: number;
    examId: number;
    input: JeeFormInput;
    latest: LatestRow | undefined;
    stored: StoredConfirmation | null;
    // The JEE Mains 2027 record's number and sessions before this save (Filled only).
    saved: SavedValues;
    mapping: MappingSnapshot;
  }
): Promise<boolean> {
  const { studentId, examId, input, latest, stored, saved, mapping } = values;
  const { savedNumber } = saved;
  if (unchanged(latest, input, stored !== null, saved)) {
    if (latest?.status === "filled") await tickReminder(client, access, studentId, Number(latest.id));
    return false;
  }

  const updateId = await insertUpdate(client, access, {
    studentId,
    examId,
    input,
    confirmationDocumentId: stored?.documentId ?? keptDocument(latest, input, savedNumber),
    mapping,
  });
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

function validateFile(input: JeeFormInput, file: ConfirmationFile | null): JeeFormFieldErrors | null {
  if (!file) return null;
  if (input.status !== "filled") return { confirmation: "Only a filled form takes a confirmation page." };
  const error = confirmationError(file);
  return error ? { confirmation: error } : null;
}

// The JEE Mains 2027 record's number and sessions before this save: null
// for both without a record (and for Not filled, which reads no record).
type SavedValues = { savedNumber: string | null; savedSessions: number[] | null };

type ExternalWrite =
  | ({ ok: true; stored: StoredConfirmation | null } & SavedValues)
  | { ok: false; result: RecordJeeFormResult };

const NVS_REFUSED: RecordJeeFormResult = {
  ok: false,
  status: 403,
  error: "Exam registrations are not collected for JNV NVS Students",
};

// The new password as KMS ciphertext, or null when none was typed. KMS errors
// name the key and the IAM user, so only the error's name is logged.
async function passwordCiphertext(
  studentId: number,
  password: string | null
): Promise<{ ok: true; ciphertext: string | null } | { ok: false; result: RecordJeeFormResult }> {
  if (password === null) return { ok: true, ciphertext: null };
  try {
    return { ok: true, ciphertext: await encryptExamPassword(password, studentId) };
  } catch (error) {
    console.error("JEE form password encryption failed:", error instanceof Error ? error.name : "unknown");
    return { ok: false, result: { ok: false, status: 502, error: "Couldn't save the password. Try again." } };
  }
}

// A filled form's writes outside the database: the confirmation PDF (S3 +
// lms_student_documents) and the student_exam_record upsert with any new
// password ciphertext, both through the DB Service. They run inside the
// save's open transaction (its reads use the transaction client), after the
// locks and before the update is appended. A JNV NVS-only Student is refused
// before any KMS, S3 or DB Service write. Any typed password is encrypted
// before anything is written; on failure the stored PDF is withdrawn. A
// same-form re-save runs this too: with no password or PDF it sends nothing
// while the record holds the number shown and the same sessions, writes the
// record again when it was removed (or lost its number) elsewhere, and still
// answers 409 when the number now clashes.
async function writeApplication(
  client: PoolClient,
  access: BlendedLearningAccess,
  studentId: number,
  examId: number,
  input: FilledInput,
  file: ConfirmationFile | null
): Promise<ExternalWrite> {
  // Exam registrations are a physical-centre feature, never collected for a
  // JNV NVS-only Student (as on the Exams tab), so Filled is refused for them
  // with or without a password (Not filled still works).
  if (await isPmuOnlyStudent(studentId)) return { ok: false, result: NVS_REFUSED };
  const target = await examRecordPlan(client, studentId, examId, input);
  if (target.plan.kind === "conflict") return { ok: false, result: conflict({ applicationNumber: target.plan.message }) };
  const secret = await passwordCiphertext(studentId, input.password);
  if (!secret.ok) return secret;
  let stored: StoredConfirmation | null = null;
  try {
    if (file) stored = await storeConfirmation(studentId, file, access.actorEmail);
    await applyExamRecordPlan(client, target, studentId, examId, input, secret.ciphertext);
    return { ok: true, stored, savedNumber: target.savedNumber, savedSessions: target.savedSessions };
  } catch (error) {
    // Never log keys, bodies or the number: the error's name is enough.
    console.error("JEE form external write failed:", error instanceof Error ? error.name : "unknown");
    await discardConfirmation(stored);
    return { ok: false, result: { ok: false, status: 502, error: "Couldn't save the application. Try again." } };
  }
}

// Record the Mentee's JEE form status. 403 for read-only, other roles and
// Filled on a JNV NVS-only Student, 404 out of scope, 422 invalid, 409 an
// application number held by another record, 502 when KMS, S3 or the DB
// Service fails (nothing is recorded then), 503 without a "JEE Mains" exam
// row. On success `created` is false when the same form was saved again
// (nothing new recorded, though an open reminder is still ticked); `form` is
// read after the save, so it shows the reminder as it now is.
//
// One save is one transaction, in this order: the per-Student lock, the
// Mapping re-checked in scope (404 before any KMS, S3 or DB Service write),
// the latest update, then for Filled the external writes (writeApplication),
// then the update and its flag or tick, then commit. Any refusal or failure
// rolls the transaction back and withdraws a stored PDF. What can't be undone
// is the exam record write: if the insert or commit fails after it (a
// constraint, a lost connection, or the pool's 15 s idle-in-transaction
// timeout ending the session while the HTTP calls run), the record holds the
// new number or password while the latest update still shows the old status.
// That gap is left as is, not compensated; saving again repairs it.
export async function recordJeeForm(
  access: BlendedLearningAccess,
  studentId: number,
  raw: RawJeeForm,
  file: ConfirmationFile | null
): Promise<RecordJeeFormResult> {
  if (!canBlendedLearning(access, "record_jee_form")) return { ok: false, status: 403, error: "Forbidden" };
  if (!Number.isSafeInteger(studentId) || studentId <= 0) return NOT_FOUND;

  const validated = validateJeeForm(raw);
  if (!validated.ok) return invalid(validated.fieldErrors);
  const { input } = validated;
  const fileErrors = validateFile(input, file);
  if (fileErrors) return invalid(fileErrors);

  if (!(await canAccessBlendedStudent(access, studentId))) return NOT_FOUND;
  const examId = await jeeExamId();
  if (examId === null) return { ok: false, status: 503, error: "The JEE Mains exam isn't set up yet." };

  // Set once the PDF is stored, so a failure after that withdraws it.
  const written: { stored: StoredConfirmation | null; saved: SavedValues } = {
    stored: null,
    saved: { savedNumber: null, savedSessions: null },
  };
  let created: boolean;
  try {
    created = await withTransaction(async (client) => {
      await lockStudentJeeForm(client, studentId);
      const mapping = await lockMappingInScope(client, access, studentId);
      if (!mapping) throw new OutOfScope();
      const latest = await latestUpdate(client, studentId, examId);
      if (input.status === "filled") {
        const external = await writeApplication(client, access, studentId, examId, input, file);
        if (!external.ok) throw new SaveRefused(external.result);
        written.stored = external.stored;
        written.saved = { savedNumber: external.savedNumber, savedSessions: external.savedSessions };
      }
      const { stored, saved } = written;
      return appendUpdate(client, access, { studentId, examId, input, latest, stored, saved, mapping });
    });
  } catch (error) {
    await discardConfirmation(written.stored);
    return failedSave(error);
  }

  const form = await getJeeForm(access, studentId);
  return form ? { ok: true, created, form } : NOT_FOUND;
}

// A short-lived link to the current confirmation page; null when out of
// scope or the latest update has none.
export async function getJeeConfirmationUrl(access: BlendedLearningAccess, studentId: number): Promise<string | null> {
  if (!(await canAccessBlendedStudent(access, studentId))) return null;
  const examId = await jeeExamId();
  if (examId === null) return null;
  const rows = await query<{ pages: UploadedPage[] | null }>(
    `SELECT doc.pages
     FROM (
       SELECT confirmation_document_id
       FROM blended_learning_jee_form_updates
       WHERE student_id = $1 AND exam_id = $2 AND exam_year = $3
       ORDER BY id DESC
       LIMIT 1
     ) latest
     JOIN lms_student_documents doc
       ON doc.id = latest.confirmation_document_id AND doc.student_id = $1 AND doc.deleted_at IS NULL`,
    [studentId, examId, JEE_FORM_EXAM.examYear]
  );
  const s3Key = rows[0]?.pages?.[0]?.s3_key;
  if (!s3Key) return null;
  return presignDocumentPage({
    s3Key,
    ttlSeconds: CONFIRMATION_URL_TTL_SECONDS,
    responseContentType: "application/pdf",
  });
}
