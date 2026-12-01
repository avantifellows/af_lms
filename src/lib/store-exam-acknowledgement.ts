import { randomUUID } from "node:crypto";
import { query } from "@/lib/db";
import { EXAM_ACK_DOCUMENT_TYPE } from "@/lib/exam-acknowledgements";
import {
  deleteDocumentObjects,
  S3UploadError,
  uploadDocumentPages,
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

export async function storeExamAcknowledgement(
  input: StoreExamAcknowledgementInput,
): Promise<StoreExamAcknowledgementResult> {
  let uploaded: UploadedPage[];
  try {
    uploaded = await uploadDocumentPages({
      studentId: input.studentId,
      documentType: EXAM_ACK_DOCUMENT_TYPE,
      documentUuid: randomUUID(),
      pages: input.pages,
    });
  } catch (err) {
    if (err instanceof S3UploadError) {
      console.error("S3 upload partial failure:", err.message, err.cause);
      await deleteDocumentObjects(err.uploaded.map((p) => p.s3_key));
    } else {
      console.error("S3 upload unexpected error:", err);
    }
    return { ok: false, reason: "s3_upload_failed" };
  }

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
    if (err instanceof DbServiceConfigError) {
      // Misconfiguration thrown before fetch was called: no request was ever
      // sent, so clean up the uploaded S3 bytes immediately.
      console.error("db-service createDocument (acknowledgement) misconfigured:", err.message);
      await deleteDocumentObjects(uploaded.map((p) => p.s3_key));
      return { ok: false, reason: "db_service_failed" };
    }
    if (err instanceof DbServiceError && err.status >= 400 && err.status < 500) {
      // Definite DB Service refusal: no row was created, so clean up S3.
      console.error("db-service createDocument (acknowledgement) refused:", err.status, err.body);
      await deleteDocumentObjects(uploaded.map((p) => p.s3_key));
      return { ok: false, reason: "db_service_rejected", status: err.status };
    }
    if (!(err instanceof DbServiceError) || UNCERTAIN_GATEWAY_STATUSES.has(err.status)) {
      // On 502/503/504 or a network/timeout error, db-service may still be
      // waiting on its row lock and commit after a lookup misses it. Keep the
      // S3 bytes (an orphan costs less than a lost file) and log.
      const detail =
        err instanceof DbServiceError
          ? `status ${err.status}`
          : err instanceof Error
            ? err.message
            : String(err);
      console.error(
        `db-service createDocument (acknowledgement) uncertain outcome (${detail}); keeping S3 bytes:`,
        uploaded.map((p) => p.s3_key),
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
    await cleanupIfDefinitelyNotStored(input.studentId, uploaded);
    return {
      ok: false,
      reason: "db_service_failed",
      status: err.status,
    };
  }

  // Verify the link came back. With db-service#889's CHECK constraint a live
  // unlinked acknowledgement cannot exist, and soft-deleting after a replace
  // would empty the slot — so log and report 502 without deleting anything.
  if (
    row.student_exam_record_id !== input.recordId ||
    (row.exam_session ?? null) !== input.examSession
  ) {
    console.error("db-service returned acknowledgement without expected exam link:", row.id);
    return { ok: false, reason: "unlinked_response" };
  }

  return { ok: true, row };
}
