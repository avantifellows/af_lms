import type { PoolClient } from "pg";

import { LATEST_EXAM_YEAR } from "@/lib/competitive-exams";
import { withTransaction } from "@/lib/db";
import {
  createExamRecordWithoutPlaintext,
  deleteExamRecord,
  patchExamRecordWithoutPlaintext,
  type HistoryContext,
} from "@/lib/db-service-exam-records";
import { loadListedStudents, loadStudentApplications, loadVisibleNvsExams } from "@/lib/exam-data";
import type { NvsExam } from "@/lib/nvs-exam-list";
import {
  examRecordTargetRow,
  hasOpened,
  isValidApplicationNumber,
  isValidNotAppliedReason,
  nvsExamName,
  sameApplicationNumber,
  storedText,
} from "@/lib/nvs-exam-rules";
import type { ExamApplicationSaveResponse } from "@/types/exam-data";

// Exam Application save (#613, PRD §4 and §5): turns one save intent from the
// Exam Data Tab into at most one DB Service call. Server-only. The caller
// must already have run the gate, edit on `exam_data` included.

/** Every DB Service call from this feature is recorded in the row's history under this source. */
const HISTORY_SOURCE = "nvs_exam_data";

type Refusal = { error: string; code?: string; usedFor?: string };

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

/** One `student_exam_record` row of the Student, any exam and any year. Never a password column. */
interface StudentRecord {
  id: number;
  examId: number;
  examName: string;
  examYear: number | null;
  /** `application_status`: `applied`, else not applied. */
  status: string;
  applicationNumber: string | null;
  notAppliedReason: string | null;
  sessionsApplied: number[];
}

interface StudentRecordDbRow {
  id: string | number;
  exam_id: string | number;
  exam_name: string;
  exam_year: number | null;
  application_status: string;
  application_number: string | null;
  not_applied_reason: string | null;
  sessions_applied: Array<string | number> | null;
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
            ser.sessions_applied
       FROM student_exam_record ser
       JOIN exam e ON e.id = ser.exam_id
      WHERE ser.student_id = $1
      ORDER BY ser.id`,
    [studentId],
  );
  return rows.map((row) => ({
    id: Number(row.id),
    examId: Number(row.exam_id),
    examName: row.exam_name,
    examYear: row.exam_year == null ? null : Number(row.exam_year),
    status: row.application_status,
    applicationNumber: row.application_number,
    notAppliedReason: row.not_applied_reason,
    sessionsApplied: (row.sessions_applied ?? []).map(Number),
  }));
}

/** What the save cannot store: Applied without a number, or a number or reason that is too long. */
function invalidIntent(intent: SaveIntent): string | null {
  if (intent.status === "applied") {
    if (intent.applicationNumber == null) return "Enter the application number";
    if (!isValidApplicationNumber(intent.applicationNumber)) return "The application number is too long";
  }
  if (intent.status === "not_applied" && !isValidNotAppliedReason(intent.reason)) return "The reason is too long";
  return null;
}

/** Whether the row already says what the intent asks for. */
function alreadyStored(intent: SaveIntent, target: StudentRecord | undefined): boolean {
  if (intent.status === "not_recorded") return !target;
  if (!target) return false;
  if (intent.status === "applied") {
    return target.status === "applied" && storedText(target.applicationNumber) === intent.applicationNumber;
  }
  return target.status !== "applied" && storedText(target.notAppliedReason) === intent.reason;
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

/**
 * The one DB Service call a save makes for an exam without a session (PRD
 * §5), or none: no row and Not recorded.
 */
async function writeIntent({
  studentId,
  exam,
  intent,
  target,
  history,
}: {
  studentId: number;
  exam: NvsExam;
  intent: SaveIntent;
  target: StudentRecord | undefined;
  history: HistoryContext;
}): Promise<void> {
  if (intent.status === "not_recorded") {
    if (target) await deleteExamRecord(target.id, history);
    return;
  }
  const fields =
    intent.status === "applied"
      ? { application_status: "applied" as const, application_number: intent.applicationNumber ?? undefined }
      : { application_status: "not_applied" as const, not_applied_reason: intent.reason };
  if (target) await patchExamRecordWithoutPlaintext(target.id, fields, history);
  else {
    await createExamRecordWithoutPlaintext(
      { student_id: studentId, exam_id: exam.examId, exam_year: LATEST_EXAM_YEAR, ...fields },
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
 * Records one Exam Application: Applied with a number, Not applied with an
 * optional reason, or cleared back to Not recorded. Answers the Student's
 * entries read fresh, or the refusal to send.
 */
export async function recordExamApplication({
  schoolId,
  body,
  actorEmail,
  today,
}: {
  schoolId: string | number;
  body: unknown;
  actorEmail: string;
  /** The server's IST date (YYYY-MM-DD). */
  today: string;
}): Promise<RecordExamApplicationResult> {
  const request = parseRequest(body);
  if (!request) return refused(400, "Invalid request");
  const { studentId, intent } = request;

  const visibleExams = await loadVisibleNvsExams();
  const exam = visibleExams.find((candidate) => candidate.id === request.examId);
  if (!exam) return refused(404, "Exam not found");
  const listed = await loadListedStudents(schoolId);
  if (!listed.some((student) => student.id === studentId)) return refused(404, "Student not found");

  // Temporary, until #638 records JEE Mains by session.
  if (exam.session != null) {
    return refused(409, "Exams with sessions cannot be recorded here yet", { code: "session_exams_not_yet_recordable" });
  }
  // An exam that has opened stays recordable however long ago it closed.
  if (!hasOpened(exam, today)) return refused(409, "Registration for this exam has not opened", { code: "not_open" });
  const invalid = invalidIntent(intent);
  if (invalid) return refused(422, invalid);

  const history: HistoryContext = { source: HISTORY_SOURCE, actorEmail };
  let duplicate: StudentRecord | undefined;
  try {
    duplicate = await withTransaction(async (client) => {
      await lockStudentExamData(client, studentId);
      const records = await readStudentRecords(client, studentId);
      const target = examRecordTargetRow(
        records.filter((record) => record.examYear === LATEST_EXAM_YEAR),
        exam.examId,
      );
      if (alreadyStored(intent, target)) return undefined;
      if (intent.status === "applied") {
        // Any other row of the Student: any exam, any year, hidden NVS Exams
        // included. It also stops the DB Service's upsert-by-number from
        // moving another exam's row.
        const other = records.find(
          (record) => record.id !== target?.id && sameApplicationNumber(record.applicationNumber, intent.applicationNumber),
        );
        if (other) return other;
      }
      try {
        await writeIntent({ studentId, exam, intent, target, history });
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
  if (duplicate) {
    const usedFor = usedForName(duplicate);
    return refused(409, `This application number is already used for ${usedFor}`, {
      code: "duplicate_application_number",
      usedFor,
    });
  }

  return { ok: true, body: { student: await loadStudentApplications(studentId, visibleExams) } };
}
