import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { gateExamRecords, parsePositiveId } from "@/lib/exam-records-gate";
import {
  getExamAcknowledgement,
  listStudentExamRecords,
} from "@/lib/student-exam-records";
import {
  acknowledgementSlots,
  parseAcknowledgementSession,
  type ExamAcknowledgement,
} from "@/lib/exam-acknowledgements";
import { readDocumentPages } from "@/lib/document-upload";
import type { StudentExamSummary } from "@/lib/competitive-exams";
import {
  storeExamAcknowledgement,
  type StoreExamAcknowledgementResult,
} from "@/lib/store-exam-acknowledgement";
import {
  DbServiceError,
  softDeleteDocument,
  type LmsStudentDocumentRow,
} from "@/lib/db-service-documents";

// An exam registration's exam acknowledgement: the confirmation page
// the exam portal issues once the form is submitted. One per sitting for JEE
// Mains (Session 1, Session 2), one for any other exam.
//
// Both verbs sit behind the Exams tab's gate (edit rights on the Student, not a
// JNV NVS Student), and the registration in the URL must be this Student's.
// Viewing a page goes through the documents page route, which needs only
// access to the Student's School, like every other Student document.
//
// The DB Service owns the rules that span rows: an upload replaces the
// sitting's current acknowledgement in one transaction, and unticking a
// sitting or removing the registration retires its acknowledgements.

interface GatedRegistration {
  ok: true;
  studentId: number;
  record: StudentExamSummary;
  viewerEmail: string;
  actorEmail: string | undefined;
}

type Gate = GatedRegistration | { ok: false; response: NextResponse };

function error(message: string, status: number): NextResponse {
  return NextResponse.json({ error: message }, { status });
}

/** The Exams tab gate, then the registration, which must be this Student's. */
async function gate(rawStudentId: string, rawRecordId: string): Promise<Gate> {
  const session = await getServerSession(authOptions);
  const gated = await gateExamRecords(session, rawStudentId);
  if (!gated.ok) return gated;

  const recordId = parsePositiveId(rawRecordId);
  if (recordId === null) return { ok: false, response: error("Invalid record id", 400) };

  const record = (await listStudentExamRecords(gated.studentId)).find(
    (candidate) => candidate.id === recordId,
  );
  if (!record) return { ok: false, response: error("Exam registration not found", 404) };

  return {
    ok: true,
    studentId: gated.studentId,
    record,
    viewerEmail: session?.user?.email || "unknown",
    actorEmail: session?.user?.email || undefined,
  };
}

function toAcknowledgement(row: LmsStudentDocumentRow): ExamAcknowledgement {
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

function mapStoreFailure(
  stored: Extract<StoreExamAcknowledgementResult, { ok: false }>,
): NextResponse {
  if (stored.reason === "s3_upload_failed") {
    return error("Failed to upload pages to storage", 502);
  }
  if (stored.reason === "db_service_rejected" && stored.status === 422) {
    return error(
      "This exam changed while uploading. Reload the Exams tab and try again.",
      409,
    );
  }
  if (stored.reason === "unlinked_response") {
    return error("Exam acknowledgements can't be stored yet. Try again later.", 502);
  }
  return error("Failed to record acknowledgement", 502);
}

async function withGatedRegistration(
  params: Promise<{ id: string; recordId: string }>,
  errorLogPrefix: string,
  action: (gated: GatedRegistration) => Promise<NextResponse>,
): Promise<NextResponse> {
  const { id, recordId } = await params;
  try {
    const gated = await gate(id, recordId);
    if (!gated.ok) return gated.response;
    return await action(gated);
  } catch (err) {
    console.error(errorLogPrefix, err);
    return error("Internal server error", 500);
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string; recordId: string }> },
) {
  return withGatedRegistration(params, "Error uploading exam acknowledgement:", async (gated) => {
    const { studentId, record } = gated;

    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return error("Invalid multipart body", 400);
    }

    const slots = acknowledgementSlots(record.exam_name, record.sessions_applied);
    if (slots.length === 0) {
      return error(`Tick and save a ${record.exam_name} session before uploading`, 400);
    }
    const session = parseAcknowledgementSession(form.get("exam_session"), slots);
    if (!session.ok) return error(session.error, 400);

    const read = await readDocumentPages(form);
    if (!read.ok) return error(read.error, 400);
    // One file per exam or session: a single photo or a single PDF.
    if (read.pages.length !== 1) return error("Upload one file: a photo or a PDF", 400);

    const stored = await storeExamAcknowledgement({
      studentId,
      recordId: record.id,
      examSession: session.session,
      pages: read.pages,
      uploadedBy: gated.viewerEmail,
      history: { source: "exams_tab", actorEmail: gated.actorEmail },
    });
    if (!stored.ok) return mapStoreFailure(stored);

    return NextResponse.json(toAcknowledgement(stored.row), { status: 201 });
  });
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string; recordId: string }> },
) {
  return withGatedRegistration(params, "Error removing exam acknowledgement:", async (gated) => {
    const documentId = parsePositiveId(
      new URL(request.url).searchParams.get("document_id") ?? "",
    );
    if (documentId === null) return error("Invalid document id", 400);

    const current = await getExamAcknowledgement(gated.studentId, gated.record.id, documentId);
    if (!current) return error("Acknowledgement not found", 404);

    try {
      await softDeleteDocument(documentId, {
        source: "exams_tab",
        actorEmail: gated.actorEmail,
      });
    } catch (err) {
      if (err instanceof DbServiceError) {
        if (err.status === 404) return error("Acknowledgement not found", 404);
        console.error("db-service softDeleteDocument (acknowledgement) failed:", err.status, err.body);
        return error("Failed to remove acknowledgement", 502);
      }
      throw err;
    }
    return new NextResponse(null, { status: 204 });
  });
}
