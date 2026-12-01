import { query } from "@/lib/db";
import {
  canAccessBlendedStudent,
  canBlendedLearning,
  type BlendedLearningAccess,
} from "@/lib/blended-learning-access";
import {
  BL_JEE_HISTORY_SOURCE,
  NVS_REFUSED_ERROR,
  getJeeForm,
  getTargetJeeRecord,
  jeeExamId,
  type SavedRecord,
} from "@/lib/blended-learning-jee-form";
import { JEE_FORM_EXAM, JEE_FORM_SESSIONS, type JeeFormView } from "@/lib/blended-learning-jee-form-input";
import { DbServiceError, softDeleteDocument } from "@/lib/db-service-documents";
import { readDocumentPages } from "@/lib/document-upload";
import {
  EXAM_ACK_DOCUMENT_TYPE,
  acknowledgementSlots,
  type ExamAcknowledgement,
} from "@/lib/exam-acknowledgements";
import { isPmuOnlyStudent } from "@/lib/permissions";
import { presignDocumentPage, type UploadedPage } from "@/lib/s3";
import {
  describeStoreAcknowledgementFailure,
  storeExamAcknowledgement,
  toExamAcknowledgement,
} from "@/lib/store-exam-acknowledgement";

// Per-session exam acknowledgement routes for the Blended Learning JEE form
// (server-only): GET (redirect to presigned S3 URL), POST (upload/replace one
// file per session via shared `storeExamAcknowledgement`), and DELETE (soft-
// delete that session's live acknowledgement on the target record).

const CONFIRMATION_URL_TTL_SECONDS = 300; // 5 minutes
const INVALID_SESSION_ERROR = "Session must be 1 or 2";

export type JeeConfirmationError = {
  ok: false;
  status: 400 | 403 | 404 | 409 | 502;
  error: string;
};

export type JeeConfirmationRedirectResult =
  | { ok: true; url: string }
  | JeeConfirmationError;

export type JeeConfirmationUploadResult =
  | { ok: true; acknowledgement: ExamAcknowledgement; form: JeeFormView | null }
  | JeeConfirmationError;

export type JeeConfirmationRemoveResult =
  | { ok: true; form: JeeFormView | null }
  | JeeConfirmationError;

function fail(status: JeeConfirmationError["status"], error: string): JeeConfirmationError {
  return { ok: false, status, error };
}

function parseJeeConfirmationSession(
  raw: string | null,
  { required }: { required: boolean },
): { ok: true; session: number | null } | { ok: false; error: string } {
  const text = (raw ?? "").trim();
  if (!text) {
    return required ? { ok: false, error: INVALID_SESSION_ERROR } : { ok: true, session: null };
  }
  if (!/^\d+$/.test(text)) return { ok: false, error: INVALID_SESSION_ERROR };
  const session = Number(text);
  return JEE_FORM_SESSIONS.includes(session)
    ? { ok: true, session }
    : { ok: false, error: INVALID_SESSION_ERROR };
}

interface LiveAckDocRow {
  id: number | string;
  exam_session: number | null;
  pages: unknown;
}

function parseUploadedPages(raw: unknown): UploadedPage[] {
  const list = typeof raw === "string" ? (JSON.parse(raw) as unknown) : raw;
  if (!Array.isArray(list)) return [];
  return [...(list as UploadedPage[])].sort((a, b) => Number(a.page_number) - Number(b.page_number));
}

async function listLiveTargetAcknowledgements(
  studentId: number,
  recordId: number,
): Promise<LiveAckDocRow[]> {
  return query<LiveAckDocRow>(
    `SELECT id, exam_session, pages
     FROM lms_student_documents
     WHERE student_id = $1
       AND student_exam_record_id = $2
       AND document_type = $3
       AND deleted_at IS NULL
     ORDER BY exam_session NULLS FIRST, id`,
    [studentId, recordId, EXAM_ACK_DOCUMENT_TYPE],
  );
}

async function loadTargetRecord(studentId: number): Promise<SavedRecord | null> {
  const examId = await jeeExamId();
  if (examId === null) return null;
  return getTargetJeeRecord(studentId, examId);
}

function hasSavedSessionSlot(target: SavedRecord, session: number): boolean {
  return acknowledgementSlots(JEE_FORM_EXAM.examName, target.sessionsApplied).includes(session);
}

function pickLiveAcknowledgement(
  docs: LiveAckDocRow[],
  session: number | null,
): { ok: true; doc: LiveAckDocRow } | JeeConfirmationError {
  if (session !== null) {
    const match = docs.find((doc) => doc.exam_session !== null && Number(doc.exam_session) === session);
    return match ? { ok: true, doc: match } : fail(404, "Not found");
  }
  if (docs.length === 0) return fail(404, "Not found");
  if (docs.length > 1) return fail(400, "Choose a session to view its confirmation page");
  return { ok: true, doc: docs[0] };
}

async function presignFirstPage(doc: LiveAckDocRow): Promise<JeeConfirmationRedirectResult> {
  const firstPage = parseUploadedPages(doc.pages)[0];
  if (!firstPage?.s3_key) return fail(404, "Not found");
  try {
    const url = await presignDocumentPage({
      s3Key: firstPage.s3_key,
      ttlSeconds: CONFIRMATION_URL_TTL_SECONDS,
      responseContentType: firstPage.mime_type || "application/octet-stream",
    });
    return { ok: true, url };
  } catch (err) {
    // Never log the S3 key; the error name is enough to triage.
    console.error("JEE form confirmation presign failed:", err instanceof Error ? err.name : "unknown");
    return fail(502, "Failed to load the confirmation page");
  }
}

/**
 * GET `/api/blended-learning/students/[id]/jee-form/confirmation[?session=N]`.
 */
export async function getJeeConfirmationRedirect(
  access: BlendedLearningAccess,
  studentId: number,
  rawSession: string | null,
): Promise<JeeConfirmationRedirectResult> {
  if (!(await canAccessBlendedStudent(access, studentId))) return fail(404, "Not found");
  if (await isPmuOnlyStudent(studentId)) return fail(403, NVS_REFUSED_ERROR);

  const parsed = parseJeeConfirmationSession(rawSession, { required: false });
  if (!parsed.ok) return fail(400, parsed.error);

  const target = await loadTargetRecord(studentId);
  if (!target) return fail(404, "Not found");

  const docs = await listLiveTargetAcknowledgements(studentId, target.recordId);
  const picked = pickLiveAcknowledgement(docs, parsed.session);
  if (!picked.ok) return picked;

  return presignFirstPage(picked.doc);
}

async function gateMutationAndSlot(
  access: BlendedLearningAccess,
  studentId: number,
  rawSession: string | null,
  missingSlotMessage: string,
): Promise<{ ok: true; target: SavedRecord; session: number } | JeeConfirmationError> {
  if (!canBlendedLearning(access, "record_jee_form")) return fail(403, "Forbidden");
  if (!(await canAccessBlendedStudent(access, studentId))) return fail(404, "Not found");
  if (await isPmuOnlyStudent(studentId)) return fail(403, NVS_REFUSED_ERROR);

  const parsed = parseJeeConfirmationSession(rawSession, { required: true });
  if (!parsed.ok || parsed.session === null) {
    return fail(400, parsed.ok ? INVALID_SESSION_ERROR : parsed.error);
  }

  const target = await loadTargetRecord(studentId);
  if (!target || !hasSavedSessionSlot(target, parsed.session)) {
    return fail(404, missingSlotMessage);
  }
  return { ok: true, target, session: parsed.session };
}

/**
 * POST `/api/blended-learning/students/[id]/jee-form/confirmation?session=N`.
 * Uploads or replaces one photo or PDF for a saved session slot via shared
 * `storeExamAcknowledgement` with `history_source: "bl_jee_form"`.
 */
export async function uploadJeeConfirmation(
  access: BlendedLearningAccess,
  studentId: number,
  rawSession: string | null,
  formData: FormData,
): Promise<JeeConfirmationUploadResult> {
  const gated = await gateMutationAndSlot(
    access,
    studentId,
    rawSession,
    "Save this session before uploading its confirmation page",
  );
  if (!gated.ok) return gated;

  const read = await readDocumentPages(formData);
  if (!read.ok) return fail(400, read.error);
  if (read.pages.length !== 1) return fail(400, "Upload one file: a photo or a PDF");

  const stored = await storeExamAcknowledgement({
    studentId,
    recordId: gated.target.recordId,
    examSession: gated.session,
    pages: read.pages,
    uploadedBy: access.actorEmail,
    history: { source: BL_JEE_HISTORY_SOURCE, actorEmail: access.actorEmail },
  });
  if (!stored.ok) {
    const failure = describeStoreAcknowledgementFailure(stored);
    return fail(failure.status, failure.error);
  }

  const form = await getJeeForm(access, studentId);
  return { ok: true, acknowledgement: toExamAcknowledgement(stored.row), form };
}

async function softDeleteOrError(
  docId: number,
  actorEmail: string,
): Promise<{ ok: true } | JeeConfirmationError> {
  try {
    await softDeleteDocument(docId, {
      source: BL_JEE_HISTORY_SOURCE,
      actorEmail,
    });
    return { ok: true };
  } catch (err) {
    if (err instanceof DbServiceError) {
      if (err.status === 404) return fail(404, "Acknowledgement not found");
      console.error("db-service softDeleteDocument (BL JEE confirmation) failed:", err.status);
      return fail(502, "Failed to remove acknowledgement");
    }
    throw err;
  }
}

/**
 * DELETE `/api/blended-learning/students/[id]/jee-form/confirmation?session=N`.
 * Soft-deletes only that session's current acknowledgement on the target record,
 * sending `history_source: "bl_jee_form"` and `history_actor_email`.
 */
export async function removeJeeConfirmation(
  access: BlendedLearningAccess,
  studentId: number,
  rawSession: string | null,
): Promise<JeeConfirmationRemoveResult> {
  const gated = await gateMutationAndSlot(access, studentId, rawSession, "Not found");
  if (!gated.ok) return gated;

  const docs = await listLiveTargetAcknowledgements(studentId, gated.target.recordId);
  const current = docs.find(
    (doc) => doc.exam_session !== null && Number(doc.exam_session) === gated.session,
  );
  if (!current) return fail(404, "Acknowledgement not found");

  const deleted = await softDeleteOrError(Number(current.id), access.actorEmail);
  if (!deleted.ok) return deleted;

  const form = await getJeeForm(access, studentId);
  return { ok: true, form };
}
