import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";

import { requireAdmin } from "@/lib/admin-guard";
import { authOptions } from "@/lib/auth";
import { COMPETITIVE_EXAM_NAMES, examSessionsFor, LATEST_EXAM_YEAR } from "@/lib/competitive-exams";
import { getTodayIST } from "@/lib/curriculum-date-helpers";
import { createExamOccurrence, updateExamOccurrenceRegistrationWindow } from "@/lib/db-service-exam-occurrences";
import { loadNvsExamAdminList } from "@/lib/exam-data";
import { findExamOccurrence, getExam, insertNvsExamConfig, type ExamOccurrenceOnList } from "@/lib/nvs-exam-list";
import { isRegistrationDate, isValidRegistrationWindow, NVS_EXAM_PREPARING_FOR } from "@/lib/nvs-exam-rules";
import type { NvsExamAddRequest } from "@/types/exam-data";

const NO_STORE = { "Cache-Control": "no-store" };

const fail = (status: number, error: string) => NextResponse.json({ error }, { status, headers: NO_STORE });

// The `/admin/nvs-exams` screen's read (#613, PRD §7): every NVS Exam of the
// year, hidden ones included, with its window state and effective *In To
// record*. `admin` only, read-only admins included; gated before any data
// read. Never cached: the window rules are the server's IST date at this
// request.
export async function GET() {
  const access = await requireAdmin(await getServerSession(authOptions));
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status, headers: NO_STORE });

  try {
    return NextResponse.json(await loadNvsExamAdminList(getTodayIST()), { headers: NO_STORE });
  } catch (error) {
    // Error message only.
    console.error("NVS Exams admin load failed:", error instanceof Error ? error.message : "unknown error");
    return NextResponse.json({ error: "Failed to load NVS Exams" }, { status: 500, headers: NO_STORE });
  }
}

/** A valid `POST` body: the exam and session picked from the offered list, its stream, and the dates sent. */
interface AddExam extends NvsExamAddRequest {
  examSession: number | null;
  /** Undefined = not sent. */
  opensOn?: string;
  closesOn?: string;
}

const ADD_KEYS = new Set(["examId", "examSession", "examPreparingFor", "opensOn", "closesOn"]);

const isPositiveInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

/** A date sent, as a YYYY-MM-DD string; null or absent is not sent; anything else is invalid (false). */
function sentDate(value: unknown): string | undefined | false {
  if (value === undefined || value === null) return undefined;
  return typeof value === "string" && isRegistrationDate(value) ? value : false;
}

const isStream = (value: unknown): value is string | null =>
  value === null || (NVS_EXAM_PREPARING_FOR as readonly unknown[]).includes(value);

/** `{ examId, examSession?, examPreparingFor, opensOn?, closesOn? }`, or null. No free-text exam name. */
function parseAddExam(body: unknown): AddExam | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const fields = body as Record<string, unknown>;
  if (Object.keys(fields).some((key) => !ADD_KEYS.has(key)) || !("examPreparingFor" in fields)) return null;

  const { examId, examPreparingFor } = fields;
  const examSession = fields.examSession ?? null;
  const opensOn = sentDate(fields.opensOn);
  const closesOn = sentDate(fields.closesOn);
  const valid =
    isPositiveInteger(examId) &&
    (examSession === null || isPositiveInteger(examSession)) &&
    isStream(examPreparingFor) &&
    opensOn !== false &&
    closesOn !== false;
  return valid ? { examId, examSession, examPreparingFor, opensOn, closesOn } : null;
}

type Exam = { id: number; name: string };

/**
 * The competitive exam the body picked, or the 400 refusing it: not in the
 * `exam` table, not a competitive exam, or a session the exam does not run
 * (an exam with sessions needs one; any other exam takes none).
 */
async function pickedExam(add: AddExam): Promise<Exam | NextResponse> {
  const exam = await getExam(add.examId);
  if (!exam || !(COMPETITIVE_EXAM_NAMES as readonly string[]).includes(exam.name)) {
    return fail(400, "Pick a competitive exam from the list");
  }
  const sessions = examSessionsFor(exam.name);
  const sessionOk = sessions.length ? sessions.includes(add.examSession ?? 0) : add.examSession == null;
  return sessionOk ? exam : fail(400, "Pick a session this exam runs");
}

/**
 * The occurrence the config row will point at: the existing one, with the
 * dates sent written through the DB Service (none sent, no call), else a new
 * one created through the DB Service. A refusal or a DB Service failure comes
 * back as the response to send.
 */
async function savedOccurrenceId(
  exam: Exam,
  add: AddExam,
  occurrence: ExamOccurrenceOnList | null,
): Promise<number | NextResponse> {
  if (occurrence) {
    // The dates kept and the dates sent must still make a valid window.
    const merged = { opensOn: add.opensOn ?? occurrence.opensOn, closesOn: add.closesOn ?? occurrence.closesOn };
    if (!isValidRegistrationWindow(merged)) return fail(400, "Closes cannot be before Opens");
  }
  try {
    if (!occurrence) {
      return await createExamOccurrence({
        exam_id: exam.id,
        year: LATEST_EXAM_YEAR,
        exam_session: add.examSession,
        registration_start_date: add.opensOn ?? null,
        registration_end_date: add.closesOn ?? null,
      });
    }
    if (add.opensOn !== undefined || add.closesOn !== undefined) {
      await updateExamOccurrenceRegistrationWindow(occurrence.id, {
        registration_start_date: add.opensOn,
        registration_end_date: add.closesOn,
      });
    }
    return occurrence.id;
  } catch (error) {
    // Error message only.
    console.error("NVS Exam occurrence save failed:", error instanceof Error ? error.message : "unknown error");
    return fail(502, "Couldn't save the exam's dates");
  }
}

// Add exam (#613, PRD §7): puts one competitive exam (and session) on the
// year's NVS list. `admin` only, and not a read-only admin; gated before any
// data read. The exam must be a competitive exam in the `exam` table, with a
// session exactly when it runs in sessions, and not already on the list
// (hidden ones count). The shared `exam_occurrence` is reused when there is
// one (its dates written through the DB Service only if sent), else created
// through the DB Service; then the LMS-owned config row is inserted, visible
// with the override off. A retry after a half-finished attempt finds the
// occurrence and completes it. Answers the whole list, read fresh.
export async function POST(request: Request) {
  const access = await requireAdmin(await getServerSession(authOptions), { forWrite: true });
  if (!access.ok) return fail(access.status, access.error);

  const add = parseAddExam(await request.json().catch(() => null));
  if (!add) return fail(400, "Pick an exam from the list and an Exam Preparing For, or None");
  if (!isValidRegistrationWindow({ opensOn: add.opensOn ?? null, closesOn: add.closesOn ?? null })) {
    return fail(400, "Closes cannot be before Opens");
  }

  try {
    const exam = await pickedExam(add);
    if (exam instanceof NextResponse) return exam;

    const occurrence = await findExamOccurrence(exam.id, LATEST_EXAM_YEAR, add.examSession);
    if (occurrence?.onList) return fail(409, "This exam is already on this year's list");

    const occurrenceId = await savedOccurrenceId(exam, add, occurrence);
    if (occurrenceId instanceof NextResponse) return occurrenceId;

    await insertNvsExamConfig(occurrenceId, add.examPreparingFor, access.email);
    return NextResponse.json(await loadNvsExamAdminList(getTodayIST()), { status: 201, headers: NO_STORE });
  } catch (error) {
    // Error message only.
    console.error("NVS Exam add failed:", error instanceof Error ? error.message : "unknown error");
    return fail(500, "Failed to add the exam");
  }
}
