import type { PoolClient } from "pg";

import { LATEST_EXAM_YEAR } from "@/lib/competitive-exams";
import { withTransaction } from "@/lib/db";
import {
  appliedSessionKeys,
  createExamRecordWithoutPlaintext,
  deleteExamRecord,
  patchExamRecordWithoutPlaintext,
  type ExamRecordCreateWithoutPlaintext,
  type ExamRecordPatchWithoutPlaintext,
  type HistoryContext,
  type SessionNotApplied,
} from "@/lib/db-service-exam-records";
import {
  loadStudentApplications,
  loadVisibleNvsExams,
  normalizeExamRecordRow,
  type ExamRecordDbFields,
  type ListedStudent,
} from "@/lib/exam-data";
import type { NvsExam } from "@/lib/nvs-exam-list";
import {
  examRecordTargetRow,
  hasOpened,
  isValidApplicationNumber,
  isValidNotAppliedReason,
  nvsExamName,
  sameApplicationNumber,
  sessionsOf,
  sharedApplicationNumber,
  storedText,
  type ExamRecordRow,
} from "@/lib/nvs-exam-rules";
import type { ExamApplicationSaveResponse } from "@/types/exam-data";

// Exam Application save (#613, PRD §4 and §5): turns one save intent from the
// Exam Data Tab into at most one DB Service call. Server-only. The caller
// must already have run the gate, edit on `exam_data` included.

/** Every DB Service call from this feature is recorded in the row's history under this source. */
const HISTORY_SOURCE = "nvs_exam_data";

type Refusal = { error: string; code?: string; usedFor?: string; usedBy?: string };

export type RecordExamApplicationResult =
  | { ok: true; body: ExamApplicationSaveResponse }
  | { ok: false; status: number; body: Refusal };

const refused = (status: number, error: string, extra: Omit<Refusal, "error"> = {}): RecordExamApplicationResult => ({
  ok: false,
  status,
  body: { error, ...extra },
});

/** What the tab asks to be saved for one Student and one NVS Exam. */
type SaveIntent =
  | { status: "applied"; applicationNumber: string | null }
  | { status: "not_applied"; reason: string | null }
  | { status: "not_recorded" };

interface SaveRequest {
  studentId: number;
  examId: number;
  intent: SaveIntent;
}

const isId = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;

/** The request body as a save request, or null when it is malformed. */
function parseRequest(body: unknown): SaveRequest | null {
  if (body == null || typeof body !== "object" || Array.isArray(body)) return null;
  const { studentId, examId, status, applicationNumber, reason } = body as Record<string, unknown>;
  if (!isId(studentId) || !isId(examId)) return null;
  if (status === "applied") {
    if (applicationNumber != null && typeof applicationNumber !== "string") return null;
    return { studentId, examId, intent: { status, applicationNumber: storedText(applicationNumber) } };
  }
  if (status === "not_applied") {
    if (reason != null && typeof reason !== "string") return null;
    return { studentId, examId, intent: { status, reason: storedText(reason) } };
  }
  if (status === "not_recorded") return { studentId, examId, intent: { status } };
  return null;
}

/** One `student_exam_record` row of the Student, any exam and any year. Never selects password values. */
interface StudentRecord extends ExamRecordRow {
  examName: string;
  examYear: number | null;
  /** Whether the row carries fields or active documents written by another screen (server-only, never returned). */
  hasOtherData: boolean;
}

interface StudentRecordDbRow extends ExamRecordDbFields {
  exam_name: string;
  exam_year: number | null;
  has_other_data?: boolean;
}

/** Every row of the Student, oldest first, read inside the save's transaction. */
async function readStudentRecords(client: PoolClient, studentId: number): Promise<StudentRecord[]> {
  const { rows } = await client.query<StudentRecordDbRow>(
    `SELECT ser.id,
            ser.exam_id,
            e.name AS exam_name,
            ser.exam_year,
            ser.application_status,
            ser.application_number,
            ser.not_applied_reason,
            ser.sessions_applied,
            ser.session_not_applied,
            (
              ser.application_password_ciphertext IS NOT NULL
              OR (ser.application_password IS NOT NULL AND ser.application_password <> '')
              OR ser.exam_roll_no IS NOT NULL
              OR ser.exam_email IS NOT NULL
              OR ser.exam_phone IS NOT NULL
              OR ser.score IS NOT NULL
              OR ser.percentile IS NOT NULL
              OR ser.all_india_rank IS NOT NULL
              OR ser.category_rank IS NOT NULL
              OR EXISTS (
                SELECT 1
                  FROM lms_student_documents d
                 WHERE d.student_exam_record_id = ser.id
                   AND d.deleted_at IS NULL
              )
            ) AS has_other_data
       FROM student_exam_record ser
       JOIN exam e ON e.id = ser.exam_id
      WHERE ser.student_id = $1
      ORDER BY ser.id`,
    [studentId],
  );
  return rows.map((row) => ({
    ...normalizeExamRecordRow(row),
    examName: row.exam_name,
    examYear: row.exam_year == null ? null : Number(row.exam_year),
    hasOtherData: Boolean(row.has_other_data),
  }));
}

const NUMBER_MISSING = "Enter the application number";

/**
 * What the save cannot store: a number or reason that is too long, or Applied
 * without a number. For a session of JEE Mains the number may be left out,
 * since the row may already hold the one both sessions share: that is known
 * only once the row is read.
 */
function invalidIntent(intent: SaveIntent, session: number | null): string | null {
  if (intent.status === "applied") {
    if (intent.applicationNumber == null) return session == null ? NUMBER_MISSING : null;
    if (!isValidApplicationNumber(intent.applicationNumber)) return "The application number is too long";
  }
  if (intent.status === "not_applied" && !isValidNotAppliedReason(intent.reason)) return "The reason is too long";
  return null;
}

/**
 * The intent with its number filled in: an Applied for a session that came
 * without a number takes the one the `applied` row already holds, unless that
 * row holds it only for sessions that are hidden (`visibleSessions` are the
 * exam's sessions on the tab).
 */
function withSharedNumber(
  intent: SaveIntent,
  target: StudentRecord | undefined,
  visibleSessions: ReadonlySet<number>,
): SaveIntent {
  if (intent.status !== "applied" || intent.applicationNumber != null) return intent;
  return { ...intent, applicationNumber: target ? sharedApplicationNumber(target, visibleSessions) : null };
}

/** The sessions the row is applied for: `sessions_applied` of an `applied` row. */
const appliedSessions = (row: StudentRecord): number[] => (row.status === "applied" ? row.sessionsApplied : []);

/** Whether the row already says what the intent asks for, for the whole exam or for one session of it. */
function alreadyStored(intent: SaveIntent, target: StudentRecord | undefined, session: number | null): boolean {
  if (!target) return intent.status === "not_recorded";
  if (session == null) {
    if (intent.status === "not_recorded") return false;
    if (intent.status === "applied") {
      return target.status === "applied" && storedText(target.applicationNumber) === intent.applicationNumber;
    }
    return target.status !== "applied" && storedText(target.notAppliedReason) === intent.reason;
  }
  const applied = appliedSessions(target).includes(session);
  const notApplied = target.sessionNotApplied[String(session)];
  if (intent.status === "applied") return applied && storedText(target.applicationNumber) === intent.applicationNumber;
  if (intent.status === "not_applied") return !applied && notApplied != null && storedText(notApplied.reason) === intent.reason;
  return !applied && notApplied == null;
}

/**
 * The exam a row is for, as a refusal names it: its `exam.name`, with the
 * session when the row is applied for exactly one, and the year when it is
 * not this exam year's.
 */
function usedForName(record: StudentRecord): string {
  const name = nvsExamName(record.examName, record.sessionsApplied.length === 1 ? record.sessionsApplied[0] : null);
  return record.examYear != null && record.examYear !== LATEST_EXAM_YEAR ? `${name} ${record.examYear}` : name;
}

/** The DB Service refused or failed a call: nothing is assumed saved. */
class DbServiceCallFailed extends Error {
  name = "DbServiceCallFailed";
}

/** The one DB Service call a save makes. */
type ExamRecordCall =
  | { call: "create"; fields: Omit<ExamRecordCreateWithoutPlaintext, "student_id" | "exam_id" | "exam_year"> }
  | { call: "patch"; id: number; fields: ExamRecordPatchWithoutPlaintext }
  | { call: "delete"; id: number };

/** The call for an exam without a session (PRD §5, first write table), or none: no row and Not recorded. */
function wholeExamCall(intent: SaveIntent, target: StudentRecord | undefined): ExamRecordCall | null {
  if (intent.status === "not_recorded") return target ? { call: "delete", id: target.id } : null;
  const fields =
    intent.status === "applied"
      ? { application_status: "applied" as const, application_number: intent.applicationNumber ?? undefined }
      : { application_status: "not_applied" as const, not_applied_reason: intent.reason };
  return target ? { call: "patch", id: target.id, fields } : { call: "create", fields };
}

/**
 * The call for one session of an exam whose sessions share a row (JEE Mains;
 * PRD §5, second write table), or none. With `A` = the sessions the row is
 * applied for and `M` = its `session_not_applied`: Applied gives `A ∪ {s}`
 * and `M − s`; Not applied gives `A − s` and `M + {s: {reason}}`; Not
 * recorded gives `A − s` and `M − s`. The row stays `applied` while a session
 * is left applied, turns `not_applied` while only not-applied sessions are
 * left, and is deleted when nothing is left.
 */
function sessionCall(intent: SaveIntent, target: StudentRecord | undefined, session: number): ExamRecordCall | null {
  if (!target) return newSessionRowCall(intent, session);
  const sessions = sessionsAppliedAfter(target, intent, session);
  const notApplied = sessionNotAppliedAfter(target, intent, session);
  const patch = (fields: ExamRecordPatchWithoutPlaintext): ExamRecordCall => ({ call: "patch", id: target.id, fields });

  if (sessions.length > 0) {
    return patch({
      // `applied`, and `session_not_applied` without any session now applied for (null once empty).
      ...appliedSessionKeys(notApplied, sessions),
      ...(intent.status === "applied" ? { application_number: intent.applicationNumber ?? undefined } : {}),
      sessions_applied: sessions,
    });
  }
  const anyNotApplied = Object.keys(notApplied).length > 0;
  // An `applied` row recorded elsewhere without sessions is never flipped to
  // `not_applied` or deleted from this tab: only its `session_not_applied` changes.
  if (target.status === "applied" && appliedSessions(target).length === 0) {
    return patch({ session_not_applied: anyNotApplied ? notApplied : null });
  }
  if (anyNotApplied) return patch({ application_status: "not_applied", session_not_applied: notApplied });
  return { call: "delete", id: target.id };
}

/** The call for one session when the Student has no row for the exam yet: a new row, or none for Not recorded. */
function newSessionRowCall(intent: SaveIntent, session: number): ExamRecordCall | null {
  if (intent.status === "not_recorded") return null;
  if (intent.status === "applied") {
    return {
      call: "create",
      fields: { application_status: "applied", application_number: intent.applicationNumber ?? undefined, sessions_applied: [session] },
    };
  }
  return {
    call: "create",
    fields: { application_status: "not_applied", session_not_applied: { [String(session)]: { reason: intent.reason } } },
  };
}

/** `A ∪ {s}` for Applied, else `A − s`, in session order. */
function sessionsAppliedAfter(target: StudentRecord, intent: SaveIntent, session: number): number[] {
  const sessions = appliedSessions(target).filter((applied) => applied !== session);
  if (intent.status === "applied") sessions.push(session);
  return sessions.sort((a, b) => a - b);
}

/** `M + {s: {reason}}` for Not applied, else `M − s`; each entry keeps only its reason. */
function sessionNotAppliedAfter(target: StudentRecord, intent: SaveIntent, session: number): SessionNotApplied {
  const key = String(session);
  const notApplied: SessionNotApplied = {};
  for (const [other, entry] of Object.entries(target.sessionNotApplied)) {
    if (other !== key) notApplied[other] = { reason: entry?.reason ?? null };
  }
  if (intent.status === "not_applied") notApplied[key] = { reason: intent.reason };
  return notApplied;
}

/** Sends the one DB Service call of a save. */
async function sendCall(call: ExamRecordCall, studentId: number, exam: NvsExam, history: HistoryContext): Promise<void> {
  if (call.call === "delete") await deleteExamRecord(call.id, history);
  else if (call.call === "patch") await patchExamRecordWithoutPlaintext(call.id, call.fields, history);
  else {
    await createExamRecordWithoutPlaintext(
      { student_id: studentId, exam_id: exam.examId, exam_year: LATEST_EXAM_YEAR, ...call.fields },
      history,
    );
  }
}

/**
 * Serializes this tab's saves for one Student, held to commit, so two saves
 * (two tabs, two people) each plan against the rows the other left behind.
 * Keyed by a namespaced string, as the Blended Learning JEE form's lock is.
 */
async function lockStudentExamData(client: PoolClient, studentId: number): Promise<void> {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`nvs_exam_data:${studentId}`]);
}

/**
 * Serializes concurrent Applied saves claiming the same application number
 * for the same exam and exam year across different Students. Always acquired
 * after `lockStudentExamData` so two saves never deadlock.
 */
async function lockExamApplicationNumber(
  client: PoolClient,
  examId: number,
  examYear: number,
  applicationNumber: string,
): Promise<void> {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
    `nvs_exam_data:number:${examId}:${examYear}:${applicationNumber.toLowerCase()}`,
  ]);
}

/** Any other Student already holding this application number for the same exam and year, or null. */
async function findOtherStudentWithApplicationNumber(
  client: PoolClient,
  examId: number,
  examYear: number,
  studentId: number,
  applicationNumber: string,
): Promise<number | null> {
  const { rows } = await client.query<{ student_id: string | number }>(
    `SELECT student_id
       FROM student_exam_record
      WHERE exam_id = $1
        AND exam_year = $2
        AND student_id <> $3
        AND application_status = 'applied'
        AND lower(btrim(application_number)) = lower($4)
      LIMIT 1`,
    [examId, examYear, studentId, applicationNumber],
  );
  return rows[0] ? Number(rows[0].student_id) : null;
}

/**
 * Whether saving `intent` would overwrite a number governed by Session 1:
 * session > 1, Session 1 is visible and already Applied on `target`, and the
 * client sent a different application number than what Session 1 holds.
 */
function isLockedBySession1(
  exam: NvsExam,
  target: StudentRecord | undefined,
  intent: SaveIntent,
  visibleSessions: ReadonlySet<number>,
): boolean {
  if (intent.status !== "applied" || exam.session == null || exam.session <= 1) return false;
  if (!visibleSessions.has(1) || !target || !appliedSessions(target).includes(1)) return false;
  const existing = storedText(target.applicationNumber);
  return existing != null && intent.applicationNumber !== existing;
}

/**
 * Whether `call` would delete a row or flip an applied row to `not_applied`
 * when it carries extra fields or active documents from another screen.
 */
function wouldDestroyOtherData(target: StudentRecord | undefined, call: ExamRecordCall): boolean {
  if (!target?.hasOtherData) return false;
  if (call.call === "delete") return true;
  return target.status === "applied" && call.call === "patch" && call.fields.application_status === "not_applied";
}

type TransactionRefusal =
  | { kind: "number_missing" }
  | { kind: "session1_locked" }
  | { kind: "protected_exam_record" }
  | { kind: "used_for"; record: StudentRecord }
  | { kind: "used_by"; studentId: number };

/** Checks per-Student duplicates (any exam, any year) and cross-Student duplicates (same exam & year). */
async function findDuplicateApplicationNumber(
  client: PoolClient,
  records: readonly StudentRecord[],
  target: StudentRecord | undefined,
  examId: number,
  studentId: number,
  applicationNumber: string,
): Promise<Extract<TransactionRefusal, { kind: "used_for" | "used_by" }> | null> {
  // Any other row of the Student: any exam, any year, hidden NVS Exams
  // included. It also stops the DB Service's upsert-by-number from
  // moving another exam's row.
  const other = records.find(
    (record) => record.id !== target?.id && sameApplicationNumber(record.applicationNumber, applicationNumber),
  );
  if (other) return { kind: "used_for", record: other };

  await lockExamApplicationNumber(client, examId, LATEST_EXAM_YEAR, applicationNumber);
  const otherStudentId = await findOtherStudentWithApplicationNumber(
    client,
    examId,
    LATEST_EXAM_YEAR,
    studentId,
    applicationNumber,
  );
  return otherStudentId != null ? { kind: "used_by", studentId: otherStudentId } : null;
}

/** Turns a refusal discovered inside the transaction into its HTTP response. */
function refusalResponse(
  refusal: TransactionRefusal,
  exam: NvsExam,
  listed: readonly ListedStudent[],
): RecordExamApplicationResult {
  if (refusal.kind === "number_missing") return refused(422, NUMBER_MISSING);
  if (refusal.kind === "session1_locked") return refused(409, "Application number is set by Session 1 — edit it there");
  if (refusal.kind === "protected_exam_record") {
    return refused(409, "This entry has extra exam details from another screen and can't be cleared here", {
      code: "protected_exam_record",
    });
  }
  if (refusal.kind === "used_for") {
    const usedFor = usedForName(refusal.record);
    return refused(409, `This application number is already used for ${usedFor}`, {
      code: "duplicate_application_number",
      usedFor,
    });
  }
  // Never leak another School's Student name: only name a Student listed for this School.
  const sameSchool = listed.find((student) => student.id === refusal.studentId);
  const usedBy = sameSchool ? sameSchool.name : "another student";
  return refused(409, `This application number is already used by ${usedBy} for ${exam.examName}`, {
    code: "duplicate_application_number",
    usedBy,
  });
}

/**
 * Records one Exam Application: Applied with a number, Not applied with an
 * optional reason, or cleared back to Not recorded. Answers the Student's
 * entries read fresh, or the refusal to send.
 */
export async function recordExamApplication({
  listed,
  body,
  actorEmail,
  today,
}: {
  /** The School's listed Students, as the gate read them. */
  listed: ListedStudent[];
  body: unknown;
  actorEmail: string;
  /** The server's IST date (YYYY-MM-DD). */
  today: string;
}): Promise<RecordExamApplicationResult> {
  const request = parseRequest(body);
  if (!request) return refused(400, "Invalid request");
  const { studentId } = request;

  const visibleExams = await loadVisibleNvsExams();
  const exam = visibleExams.find((candidate) => candidate.id === request.examId);
  if (!exam) return refused(404, "Exam not found");
  if (!listed.some((student) => student.id === studentId)) return refused(404, "Student not found");

  // An exam that has opened stays recordable however long ago it closed.
  if (!hasOpened(exam, today)) return refused(409, "Registration for this exam has not opened", { code: "not_open" });
  const invalid = invalidIntent(request.intent, exam.session);
  if (invalid) return refused(422, invalid);

  const history: HistoryContext = { source: HISTORY_SOURCE, actorEmail };
  let refusal: TransactionRefusal | undefined;
  try {
    refusal = await withTransaction(async (client) => {
      await lockStudentExamData(client, studentId);
      const records = await readStudentRecords(client, studentId);
      const target = examRecordTargetRow(
        records.filter((record) => record.examYear === LATEST_EXAM_YEAR),
        exam.examId,
      );
      const visibleSessions = sessionsOf(visibleExams, exam.examId);
      const intent = withSharedNumber(request.intent, target, visibleSessions);
      if (intent.status === "applied" && intent.applicationNumber == null) return { kind: "number_missing" as const };
      if (alreadyStored(intent, target, exam.session)) return undefined;
      if (isLockedBySession1(exam, target, intent, visibleSessions)) return { kind: "session1_locked" as const };
      if (intent.status === "applied" && intent.applicationNumber != null) {
        const duplicate = await findDuplicateApplicationNumber(
          client,
          records,
          target,
          exam.examId,
          studentId,
          intent.applicationNumber,
        );
        if (duplicate) return duplicate;
      }
      const call = exam.session == null ? wholeExamCall(intent, target) : sessionCall(intent, target, exam.session);
      if (!call) return undefined;
      if (wouldDestroyOtherData(target, call)) return { kind: "protected_exam_record" as const };
      try {
        await sendCall(call, studentId, exam, history);
      } catch (error) {
        throw new DbServiceCallFailed(error instanceof Error ? error.message : "unknown error");
      }
      return undefined;
    });
  } catch (error) {
    if (!(error instanceof DbServiceCallFailed)) throw error;
    // Error message only — never a Student's name, an id number, an application number or a reason.
    console.error("Exam Application save failed:", error.message);
    return refused(502, "The entry could not be saved");
  }
  if (refusal) return refusalResponse(refusal, exam, listed);

  return { ok: true, body: { student: await loadStudentApplications(studentId, visibleExams) } };
}
