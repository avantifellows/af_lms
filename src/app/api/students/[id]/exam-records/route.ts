import { NextResponse } from "next/server";
import { getServerSession, type Session } from "next-auth";
import { authOptions } from "@/lib/auth";
import { examPasswordViewer, gateExamRecords } from "@/lib/exam-records-gate";
import {
  attachAcknowledgements,
  listExamOptions,
  listExamRecordWriteStates,
  listStudentExamRecords,
  type ExamRecordWriteState,
} from "@/lib/student-exam-records";
import { tryListExamRecordHistory } from "@/lib/exam-record-history";
import {
  appliedSessionKeys,
  createExamRecord,
  deleteExamRecord,
  updateExamRecord,
  type ExamRecordWrite,
  type HistoryContext,
} from "@/lib/db-service-exam-records";
import {
  canonicalizeExamRecordsPayload,
  type CanonicalExamRecordInput,
} from "@/lib/exam-records-payload";
import { encryptExamPassword } from "@/lib/exam-password-crypto";
import {
  DB_EARLIEST_EXAM_YEAR,
  examYearRange,
  isAllowedExamYear,
  isDbServiceExamYear,
  type StudentExamSummary,
} from "@/lib/competitive-exams";

// The Exams tab of Edit Student. Both verbs are gated by `gateExamRecords`
// (edit rights on the Student, not a JNV NVS Student).
//
// Both answer each registration's current exam acknowledgements, which
// are uploaded and removed through `[recordId]/acknowledgement/route.ts`.
//
// Neither verb returns a password, only whether one is stored. A password the
// tab sends is encrypted with KMS here, before it leaves for the DB Service;
// reading one back is a separate, logged reveal
// (`[recordId]/password/route.ts`).

async function authorizeRequest(
  params: Promise<{ id: string }>,
): Promise<
  | { ok: true; studentId: number; session: Session }
  | { ok: false; response: NextResponse }
> {
  const { id } = await params;
  const session = await getServerSession(authOptions);
  const gated = await gateExamRecords(session, id);
  if (!gated.ok) return gated;
  return { ok: true, studentId: gated.studentId, session: session as Session };
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await authorizeRequest(params);
  if (!auth.ok) return auth.response;

  try {
    const [exams, stored, viewer, historyResult] = await Promise.all([
      listExamOptions(),
      listStudentExamRecords(auth.studentId),
      examPasswordViewer(auth.session),
      tryListExamRecordHistory(auth.studentId),
    ]);
    const { records, acknowledgementsAvailable } = await attachAcknowledgements(
      auth.studentId,
      stored,
    );
    return NextResponse.json({
      exams,
      records,
      can_reveal_password: viewer?.canReveal ?? false,
      acknowledgements_available: acknowledgementsAvailable,
      history: historyResult.entries,
      history_exam_names: historyResult.examNamesById,
      history_truncated: historyResult.truncated,
      history_available: historyResult.available,
    });
  } catch (error) {
    console.error("Error loading student exam records:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

function sameSessions(existing: StudentExamSummary, exam: CanonicalExamRecordInput): boolean {
  return (existing.sessions_applied ?? []).join(",") === (exam.sessions_applied ?? []).join(",");
}

function unchanged(existing: StudentExamSummary, exam: CanonicalExamRecordInput): boolean {
  // A new password is always written: KMS ciphertext differs every time, and
  // the stored one is not decrypted just to compare.
  const samePassword =
    exam.password.action === "keep" ||
    (exam.password.action === "clear" && !existing.has_password);
  const sameYear = (existing.exam_year ?? null) === exam.exam_year;
  return (
    (existing.application_number ?? "").trim() === exam.application_number.trim() &&
    samePassword &&
    sameSessions(existing, exam) &&
    sameYear
  );
}

/** The DB Service write for one registration, its password encrypted on the way. */
async function toWrite(
  studentId: number,
  exam: CanonicalExamRecordInput,
): Promise<ExamRecordWrite> {
  const write: ExamRecordWrite = {
    student_id: studentId,
    exam_id: exam.exam_id,
    application_number: exam.application_number,
    sessions_applied: exam.sessions_applied,
    exam_year: exam.exam_year,
  };
  if (exam.password.action === "set") {
    write.application_password = null;
    write.application_password_ciphertext = await encryptOrFail(exam.password.value, studentId);
  } else if (exam.password.action === "clear") {
    write.application_password = null;
    write.application_password_ciphertext = null;
  }
  return write;
}

/**
 * KMS errors name the key ARN and the IAM user, which belong in the server log
 * and not in a warning shown to whoever is editing the Student, so they are
 * replaced with a plain message here.
 */
async function encryptOrFail(plaintext: string, studentId: number): Promise<string> {
  try {
    return await encryptExamPassword(plaintext, studentId);
  } catch (error) {
    console.error(
      "Exam password encryption failed:",
      error instanceof Error ? error.name : typeof error,
    );
    throw new Error("the password could not be encrypted; try again later");
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface WriteOutcome {
  attempted: number;
  failed: number;
  warnings: string[];
}

/**
 * Delete the removals first: a registration moved from one exam to another
 * keeps its application number, and the DB Service's create upserts on that
 * number, so the old row has to be gone before the new one is written.
 */
async function applyRemovals(
  recordIds: number[],
  existingById: Map<number, StudentExamSummary>,
  existingByExam: Map<number, StudentExamSummary>,
  history: HistoryContext,
  outcome: WriteOutcome,
): Promise<void> {
  for (const recordId of recordIds) {
    outcome.attempted += 1;
    try {
      await deleteExamRecord(recordId, history);
      const record = existingById.get(recordId);
      if (record) existingByExam.delete(record.exam_id);
    } catch (error) {
      outcome.failed += 1;
      const name = existingById.get(recordId)?.exam_name ?? `record ${recordId}`;
      outcome.warnings.push(`Could not remove ${name}: ${errorText(error)}`);
    }
  }
}

/**
 * An application number the Student already carries on an exam that is staying
 * put would be hijacked by the DB Service's upsert, so the whole save is
 * refused rather than another registration silently moving.
 *
 * The Blended Learning JEE form has its own copy of this check
 * (`planExamRecordWrite` in lib/blended-learning-jee-form.ts); af_lms#544
 * tracks sharing one.
 */
function clashingApplicationNumber(
  exams: CanonicalExamRecordInput[],
  kept: Iterable<StudentExamSummary>,
): string | null {
  const keptNumbers = new Map<string, string>();
  for (const record of kept) {
    if (!record.application_number) continue;
    keptNumbers.set(record.application_number.toLowerCase(), record.exam_name);
  }
  for (const exam of exams) {
    const clash = keptNumbers.get(exam.application_number.toLowerCase());
    if (clash && clash !== exam.exam_name) {
      return `Application number ${exam.application_number} is already recorded for ${clash}`;
    }
  }
  return null;
}

/**
 * What the tab doesn't show but a write must respect (db-service#915): the
 * Exam Data Tab's not-applied rows, and each row's sessions not applied.
 */
interface WriteStates {
  /**
   * Per exam and year (`examYearKey`), the oldest not-applied row: an added
   * exam turns the one of its own year applied, as db-service#915's claim
   * does, and never another year's.
   */
  notAppliedByExamYear: Map<string, ExamRecordWriteState>;
  byId: Map<number, ExamRecordWriteState>;
}

const examYearKey = (examId: number, examYear: number | null) => `${examId}:${examYear ?? ""}`;

function toWriteStates(states: ExamRecordWriteState[]): WriteStates {
  const notAppliedByExamYear = new Map<string, ExamRecordWriteState>();
  for (const state of states) {
    const key = examYearKey(state.exam_id, state.exam_year);
    if (state.application_status !== "not_applied" || notAppliedByExamYear.has(key)) continue;
    notAppliedByExamYear.set(key, state);
  }
  return { notAppliedByExamYear, byId: new Map(states.map((state) => [state.id, state])) };
}

/**
 * The one DB Service call for an exam the tab saves. A changed registration is
 * patched; when its sessions change it also sends `application_status:
 * "applied"` and its sessions not applied without the ones now applied for,
 * which the DB Service needs to be disjoint. An added exam the Student has a
 * not-applied row for, of the same year, patches that row to applied with the
 * number, rather than creating a second row; otherwise it is created.
 */
async function writeExam(
  write: ExamRecordWrite,
  exam: CanonicalExamRecordInput,
  current: StudentExamSummary | undefined,
  states: WriteStates,
  history: HistoryContext,
): Promise<void> {
  if (current) {
    const keys = sameSessions(current, exam)
      ? {}
      : appliedSessionKeys(states.byId.get(current.id)?.session_not_applied, exam.sessions_applied);
    await updateExamRecord(current.id, { ...write, ...keys }, history);
    return;
  }
  const notApplied = states.notAppliedByExamYear.get(examYearKey(exam.exam_id, exam.exam_year));
  if (notApplied) {
    const keys = appliedSessionKeys(notApplied.session_not_applied, exam.sessions_applied);
    await updateExamRecord(notApplied.id, { ...write, ...keys }, history);
    return;
  }
  await createExamRecord(write, history);
}

async function applyUpserts(
  studentId: number,
  exams: CanonicalExamRecordInput[],
  existingByExam: Map<number, StudentExamSummary>,
  states: WriteStates,
  history: HistoryContext,
  outcome: WriteOutcome,
): Promise<void> {
  for (const exam of exams) {
    const current = existingByExam.get(exam.exam_id);
    if (current && unchanged(current, exam)) continue;
    outcome.attempted += 1;
    try {
      // Inside the try: a KMS failure fails this registration, as a DB Service
      // failure does, and never sends the password unencrypted.
      const write = await toWrite(studentId, exam);
      await writeExam(write, exam, current, states, history);
    } catch (error) {
      outcome.failed += 1;
      outcome.warnings.push(`Could not save ${exam.exam_name}: ${errorText(error)}`);
    }
  }
}

async function parseJsonBody(
  request: Request,
): Promise<{ ok: true; body: unknown } | { ok: false; response: NextResponse }> {
  try {
    return { ok: true, body: await request.json() };
  } catch {
    return {
      ok: false,
      response: NextResponse.json({ error: "Request body must be an object" }, { status: 400 }),
    };
  }
}

/**
 * Validate `exam_year` for one row that will actually be written (create or
 * changed row). An existing row edited without changing its stored year stays
 * allowed as long as db-service accepts that year (1990 .. UTC year + 1), so
 * fixing a password or session on an older year does not force retiring its files.
 */
function validateWrittenExamYear(
  exam: CanonicalExamRecordInput,
  keptCurrent: StudentExamSummary | undefined,
  now: Date,
  lmsRange: { min: number; max: number },
): NextResponse | null {
  if (exam.exam_year === null) {
    return NextResponse.json(
      { error: `Exam year is required for ${exam.exam_name}` },
      { status: 400 },
    );
  }
  const keptSameStoredYear =
    keptCurrent !== undefined &&
    keptCurrent.exam_year != null &&
    keptCurrent.exam_year === exam.exam_year;
  const yearValid = keptSameStoredYear
    ? isDbServiceExamYear(exam.exam_year, now)
    : isAllowedExamYear(exam.exam_year, now);
  if (yearValid) return null;

  const errMin = keptSameStoredYear ? DB_EARLIEST_EXAM_YEAR : lmsRange.min;
  const errMax = keptSameStoredYear ? now.getUTCFullYear() + 1 : lmsRange.max;
  return NextResponse.json(
    { error: `Exam year for ${exam.exam_name} must be between ${errMin} and ${errMax}` },
    { status: 400 },
  );
}

/**
 * Range-check `exam_year` only for rows that will actually be written.
 * Untouched rows keep whatever stored year they have (including NULL or a prior
 * year like 2025) and are skipped.
 */
function validateExamYearsForWrite(
  exams: CanonicalExamRecordInput[],
  existingByExam: Map<number, StudentExamSummary>,
  removedSet: Set<number>,
): NextResponse | null {
  const now = new Date();
  const lmsRange = examYearRange(now);
  for (const exam of exams) {
    const current = existingByExam.get(exam.exam_id);
    const keptCurrent = current && !removedSet.has(current.id) ? current : undefined;
    if (keptCurrent && unchanged(keptCurrent, exam)) continue;
    const error = validateWrittenExamYear(exam, keptCurrent, now, lmsRange);
    if (error) return error;
  }
  return null;
}

async function loadSavedResponse(
  studentId: number,
  warnings: string[],
): Promise<NextResponse> {
  // Unticking a session, changing a set year/number, or removing an exam
  // retires its acknowledgements in the DB Service, so they and the history
  // are read back after the writes.
  const [freshRecords, historyResult] = await Promise.all([
    listStudentExamRecords(studentId),
    tryListExamRecordHistory(studentId),
  ]);
  const { records, acknowledgementsAvailable } = await attachAcknowledgements(
    studentId,
    freshRecords,
  );
  const saved = {
    records,
    acknowledgements_available: acknowledgementsAvailable,
    history: historyResult.entries,
    history_exam_names: historyResult.examNamesById,
    history_truncated: historyResult.truncated,
    history_available: historyResult.available,
  };
  return NextResponse.json(warnings.length ? { ...saved, warnings } : saved);
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await authorizeRequest(params);
  if (!auth.ok) return auth.response;
  const { studentId, session } = auth;
  const history: HistoryContext = {
    source: "exams_tab",
    actorEmail: session.user?.email || undefined,
  };

  const jsonBody = await parseJsonBody(request);
  if (!jsonBody.ok) return jsonBody.response;

  try {
    const examOptions = await listExamOptions();
    const parsed = canonicalizeExamRecordsPayload(jsonBody.body, examOptions);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }

    // The tab's rows (applied only), plus every row's status and sessions not
    // applied, read only to plan the writes.
    const [existing, writeStates] = await Promise.all([
      listStudentExamRecords(studentId),
      listExamRecordWriteStates(studentId),
    ]);
    const existingById = new Map(existing.map((record) => [record.id, record]));
    const existingByExam = new Map(existing.map((record) => [record.exam_id, record]));
    const removedIds = parsed.payload.removed_record_ids.filter((recordId) =>
      existingById.has(recordId),
    );

    const yearError = validateExamYearsForWrite(
      parsed.payload.exams,
      existingByExam,
      new Set(removedIds),
    );
    if (yearError) return yearError;

    const outcome: WriteOutcome = { attempted: 0, failed: 0, warnings: [] };
    await applyRemovals(removedIds, existingById, existingByExam, history, outcome);

    const clash = clashingApplicationNumber(parsed.payload.exams, existingByExam.values());
    if (clash) return NextResponse.json({ error: clash }, { status: 400 });

    await applyUpserts(
      studentId,
      parsed.payload.exams,
      existingByExam,
      toWriteStates(writeStates),
      history,
      outcome,
    );

    // Every call failing is a failed save, not a partial one.
    if (outcome.attempted > 0 && outcome.failed === outcome.attempted) {
      return NextResponse.json({ error: outcome.warnings.join("; ") }, { status: 502 });
    }

    return await loadSavedResponse(studentId, outcome.warnings);
  } catch (error) {
    console.error("Error saving student exam records:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
