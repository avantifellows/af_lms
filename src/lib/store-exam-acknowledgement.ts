import { randomUUID } from "node:crypto";
import { query } from "@/lib/db";
import {
  EXAM_ACK_DOCUMENT_TYPE,
  type ExamAcknowledgement,
} from "@/lib/exam-acknowledgements";
import { uploadDocumentPagesWithCleanup } from "@/lib/document-upload";
import {
  deleteDocumentObjects,
  type PageUpload,
  type UploadedPage,
} from "@/lib/s3";
import {
  createDocument,
  DbServiceConfigError,
  DbServiceError,
  type DocumentHistoryContext,
  type LmsStudentDocumentRow,
} from "@/lib/db-service-documents";

// Shared server-only helper for storing an `exam_acknowledgement`:
//   S3 upload → DB Service create with registration/session link + history → link check.
// Used by the Exams tab acknowledgement route and reused by the Blended
// Learning JEE form slot route in PR 4.

export interface StoreExamAcknowledgementInput {
  studentId: number;
  recordId: number;
  examSession: number | null;
  pages: PageUpload[];
  uploadedBy: string;
  metadata?: Record<string, unknown>;
  history?: DocumentHistoryContext;
}

export type StoreExamAcknowledgementResult =
  | { ok: true; row: LmsStudentDocumentRow }
  | { ok: false; reason: "s3_upload_failed" }
  | { ok: false; reason: "db_service_rejected"; status: number }
  | { ok: false; reason: "db_service_failed"; status?: number }
  | { ok: false; reason: "unlinked_response" };

/**
 * Check Postgres directly whether the DB Service persisted a document row
 * containing `s3Key` before the response failed or timed out.
 */
async function documentExistsByS3Key(
  studentId: number,
  s3Key: string,
): Promise<boolean> {
  const rows = await query<{ id: string | number }>(
    `SELECT id
     FROM lms_student_documents
     WHERE student_id = $1
       AND document_type = $2
       AND pages @> $3::jsonb
     LIMIT 1`,
    [studentId, EXAM_ACK_DOCUMENT_TYPE, JSON.stringify([{ s3_key: s3Key }])],
  );
  return rows.length > 0;
}

async function cleanupIfDefinitelyNotStored(
  studentId: number,
  uploaded: UploadedPage[],
): Promise<void> {
  const firstKey = uploaded[0]?.s3_key;
  if (!firstKey) return;
  try {
    const exists = await documentExistsByS3Key(studentId, firstKey);
    if (!exists) {
      await deleteDocumentObjects(uploaded.map((p) => p.s3_key));
    }
  } catch (lookupErr) {
    // If we cannot confirm the row is absent, keep the S3 object rather than
    // risk deleting bytes that a committed DB row points to.
    console.error(
      "Could not verify whether acknowledgement row persisted before S3 cleanup:",
      lookupErr instanceof Error ? lookupErr.message : lookupErr,
    );
  }
}

const UNCERTAIN_GATEWAY_STATUSES = new Set([502, 503, 504]);

function uncertainFailureDetail(err: unknown): string {
  if (err instanceof DbServiceError) return `status ${err.status}`;
  return err instanceof Error ? err.message : String(err);
}

async function handleCreateFailure(
  err: unknown,
  studentId: number,
  uploaded: UploadedPage[],
): Promise<StoreExamAcknowledgementResult> {
  const s3Keys = uploaded.map((p) => p.s3_key);
  if (err instanceof DbServiceConfigError) {
    // Misconfiguration thrown before fetch was called: no request was ever
    // sent, so clean up the uploaded S3 bytes immediately.
    console.error("db-service createDocument (acknowledgement) misconfigured:", err.message);
    await deleteDocumentObjects(s3Keys);
    return { ok: false, reason: "db_service_failed" };
  }
  if (err instanceof DbServiceError && err.status >= 400 && err.status < 500) {
    // Definite DB Service refusal: no row was created, so clean up S3.
    console.error("db-service createDocument (acknowledgement) refused:", err.status, err.body);
    await deleteDocumentObjects(s3Keys);
    return { ok: false, reason: "db_service_rejected", status: err.status };
  }
  if (!(err instanceof DbServiceError) || UNCERTAIN_GATEWAY_STATUSES.has(err.status)) {
    // On 502/503/504 or a network/timeout error, db-service may still be
    // waiting on its row lock and commit after a lookup misses it. Keep the
    // S3 bytes (an orphan costs less than a lost file) and log.
    console.error(
      `db-service createDocument (acknowledgement) uncertain outcome (${uncertainFailureDetail(err)}); keeping S3 bytes:`,
      s3Keys,
    );
    return {
      ok: false,
      reason: "db_service_failed",
      status: err instanceof DbServiceError ? err.status : undefined,
    };
  }
  // Unparseable 2xx body or another 5xx (e.g. 500): look up the row by S3
  // key first and only delete S3 if no row exists.
  console.error("db-service createDocument (acknowledgement) failed:", err.status, err.body);
  await cleanupIfDefinitelyNotStored(studentId, uploaded);
  return { ok: false, reason: "db_service_failed", status: err.status };
}

function hasExpectedExamLink(
  row: LmsStudentDocumentRow,
  input: StoreExamAcknowledgementInput,
): boolean {
  return (
    row.student_exam_record_id === input.recordId &&
    (row.exam_session ?? null) === input.examSession
  );
}

export async function storeExamAcknowledgement(
  input: StoreExamAcknowledgementInput,
): Promise<StoreExamAcknowledgementResult> {
  const uploaded = await uploadDocumentPagesWithCleanup({
    studentId: input.studentId,
    documentType: EXAM_ACK_DOCUMENT_TYPE,
    documentUuid: randomUUID(),
    pages: input.pages,
  });
  if (!uploaded) return { ok: false, reason: "s3_upload_failed" };

  let row: LmsStudentDocumentRow;
  try {
    row = await createDocument(
      {
        student_id: input.studentId,
        document_type: EXAM_ACK_DOCUMENT_TYPE,
        pages: uploaded,
        metadata: input.metadata ?? {},
        student_exam_record_id: input.recordId,
        exam_session: input.examSession,
        uploaded_by: input.uploadedBy,
      },
      input.history,
    );
  } catch (err) {
    return handleCreateFailure(err, input.studentId, uploaded);
  }

  // Verify the link came back. With db-service#889's CHECK constraint a live
  // unlinked acknowledgement cannot exist, and soft-deleting after a replace
  // would empty the slot — so log and report 502 without deleting anything.
  if (!hasExpectedExamLink(row, input)) {
    console.error("db-service returned acknowledgement without expected exam link:", row.id);
    return { ok: false, reason: "unlinked_response" };
  }

  return { ok: true, row };
}

/** Convert a stored DB Service document row into the client-safe acknowledgement shape. */
export function toExamAcknowledgement(row: LmsStudentDocumentRow): ExamAcknowledgement {
  return {
    id: row.id,
    exam_session: row.exam_session ?? null,
    pages: [...row.pages]
      .map((page) => ({ page_number: page.page_number, mime_type: page.mime_type }))
      .sort((a, b) => a.page_number - b.page_number),
    uploaded_by: row.uploaded_by,
    uploaded_at: row.inserted_at,
  };
}

/** Map a failed `storeExamAcknowledgement` result to an HTTP status and message. */
export function describeStoreAcknowledgementFailure(
  stored: Extract<StoreExamAcknowledgementResult, { ok: false }>,
  conflictMessage = "This exam changed while uploading. Reload and try again.",
): { status: 409 | 502; error: string } {
  if (stored.reason === "s3_upload_failed") {
    return { status: 502, error: "Failed to upload pages to storage" };
  }
  if (stored.reason === "db_service_rejected" && stored.status === 422) {
    return { status: 409, error: conflictMessage };
  }
  if (stored.reason === "unlinked_response") {
    return { status: 502, error: "Exam acknowledgements can't be stored yet. Try again later." };
  }
  return { status: 502, error: "Failed to record acknowledgement" };
}
