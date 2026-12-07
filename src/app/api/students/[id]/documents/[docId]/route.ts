import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { canAccessStudent } from "@/lib/permissions";
import {
  listDocuments,
  softDeleteDocument,
  DbServiceError,
  type LmsStudentDocumentRow,
} from "@/lib/db-service-documents";
import { isExamDocumentType } from "@/lib/exam-acknowledgements";

function parseStrictPositiveInt(raw: string): number | null {
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 && `${n}` === raw ? n : null;
}

function parseDeleteIds(
  id: string,
  docId: string,
): { ok: true; studentId: number; documentId: number } | { ok: false; response: NextResponse } {
  const studentId = parseStrictPositiveInt(id);
  if (studentId === null) {
    return { ok: false, response: NextResponse.json({ error: "Invalid student id" }, { status: 400 }) };
  }
  const documentId = parseStrictPositiveInt(docId);
  if (documentId === null) {
    return { ok: false, response: NextResponse.json({ error: "Invalid document id" }, { status: 400 }) };
  }
  return { ok: true, studentId, documentId };
}

async function fetchStudentDocs(
  studentId: number,
): Promise<{ ok: true; docs: LmsStudentDocumentRow[] } | { ok: false; response: NextResponse }> {
  try {
    return { ok: true, docs: await listDocuments(studentId) };
  } catch (err) {
    if (err instanceof DbServiceError) {
      console.error("db-service listDocuments failed:", err.status, err.body);
      return {
        ok: false,
        response: NextResponse.json({ error: "Failed to load document" }, { status: 502 }),
      };
    }
    console.error("Unexpected error loading documents:", err);
    return {
      ok: false,
      response: NextResponse.json({ error: "Internal server error" }, { status: 500 }),
    };
  }
}

async function performSoftDelete(documentId: number): Promise<NextResponse> {
  try {
    await softDeleteDocument(documentId);
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    if (err instanceof DbServiceError) {
      if (err.status === 404) {
        return NextResponse.json({ error: "Document not found" }, { status: 404 });
      }
      console.error("db-service softDeleteDocument failed:", err.status, err.body);
      return NextResponse.json({ error: "Failed to delete document" }, { status: 502 });
    }
    console.error("Unexpected error in DELETE document:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string; docId: string }> },
) {
  const { id, docId } = await params;
  const session = await getServerSession(authOptions);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const parsed = parseDeleteIds(id, docId);
  if (!parsed.ok) return parsed.response;
  const { studentId, documentId } = parsed;

  if (!(await canAccessStudent(session, studentId, { requireEdit: true }))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  // Verify the document actually belongs to this student before deleting.
  // listDocuments() filters client-side on student_id so a foreign docId
  // simply won't appear in the returned set.
  const loaded = await fetchStudentDocs(studentId);
  if (!loaded.ok) return loaded.response;

  const target = loaded.docs.find((d) => d.id === documentId);
  if (!target || target.deleted_at) {
    return NextResponse.json({ error: "Document not found" }, { status: 404 });
  }
  // Exam acknowledgements (and legacy JEE Main confirmation pages) are managed
  // on their exam screens, behind the exam gate (which also refuses JNV NVS
  // Students), never from here.
  if (isExamDocumentType(target.document_type)) {
    return NextResponse.json(
      { error: "Remove an exam acknowledgement from the Exams tab" },
      { status: 400 },
    );
  }

  return performSoftDelete(documentId);
}
