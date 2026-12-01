import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { canAccessStudent, isPmuOnlyStudent } from "@/lib/permissions";
import { isExamDocumentType } from "@/lib/exam-acknowledgements";
import { presignDocumentPage } from "@/lib/s3";
import {
  listDocuments,
  DbServiceError,
  type LmsStudentDocumentRow,
} from "@/lib/db-service-documents";

const PRESIGN_TTL_SECONDS = 600; // 10 minutes

function parsePositiveParam(raw: string): number | null {
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function parsePageParams(
  id: string,
  docId: string,
  n: string,
):
  | { ok: true; studentId: number; documentId: number; pageNumber: number }
  | { ok: false; response: NextResponse } {
  // Reject trailing junk (e.g. "5abc" silently coercing to 5).
  if (!/^\d+$/.test(id) || !/^\d+$/.test(docId) || !/^\d+$/.test(n)) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Invalid id or page number" }, { status: 400 }),
    };
  }
  const studentId = parsePositiveParam(id);
  if (studentId === null) {
    return { ok: false, response: NextResponse.json({ error: "Invalid student id" }, { status: 400 }) };
  }
  const documentId = parsePositiveParam(docId);
  if (documentId === null) {
    return { ok: false, response: NextResponse.json({ error: "Invalid document id" }, { status: 400 }) };
  }
  const pageNumber = parsePositiveParam(n);
  if (pageNumber === null) {
    return { ok: false, response: NextResponse.json({ error: "Invalid page number" }, { status: 400 }) };
  }
  return { ok: true, studentId, documentId, pageNumber };
}

async function loadDocumentsOrError(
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

async function presignPageOrError(page: {
  s3_key: string;
  mime_type: string;
}): Promise<{ ok: true; url: string } | { ok: false; response: NextResponse }> {
  try {
    const url = await presignDocumentPage({
      s3Key: page.s3_key,
      ttlSeconds: PRESIGN_TTL_SECONDS,
      responseContentType: page.mime_type,
    });
    return { ok: true, url };
  } catch (err) {
    console.error("Failed to presign S3 URL:", err);
    return {
      ok: false,
      response: NextResponse.json({ error: "Failed to generate view URL" }, { status: 502 }),
    };
  }
}

export async function GET(
  _request: Request,
  {
    params,
  }: {
    params: Promise<{ id: string; docId: string; n: string }>;
  },
) {
  const { id, docId, n } = await params;
  const session = await getServerSession(authOptions);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const parsed = parsePageParams(id, docId, n);
  if (!parsed.ok) return parsed.response;
  const { studentId, documentId, pageNumber } = parsed;

  if (!(await canAccessStudent(session, studentId))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const loaded = await loadDocumentsOrError(studentId);
  if (!loaded.ok) return loaded.response;

  const doc = loaded.docs.find((d) => d.id === documentId);
  if (!doc || doc.deleted_at || doc.student_id !== studentId) {
    return NextResponse.json({ error: "Document not found" }, { status: 404 });
  }
  if (isExamDocumentType(doc.document_type) && (await isPmuOnlyStudent(studentId))) {
    return NextResponse.json(
      { error: "Exam documents are not available for JNV NVS Students" },
      { status: 403 },
    );
  }
  const page = doc.pages?.find((p) => p.page_number === pageNumber);
  if (!page) {
    return NextResponse.json({ error: "Page not found" }, { status: 404 });
  }

  const signed = await presignPageOrError(page);
  if (!signed.ok) return signed.response;

  // 302 redirect — browser follows directly to S3 without exposing our route
  // or proxying bytes through Lambda. Cache: no-store keeps a refresh from
  // re-using a URL that has expired.
  return NextResponse.redirect(signed.url, {
    status: 302,
    headers: { "cache-control": "no-store" },
  });
}
