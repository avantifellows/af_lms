import { query } from "@/lib/db";
import { canAccessStudent } from "@/lib/permissions";
import { listDocuments } from "@/lib/db-service-documents";
import { presignDocumentPage } from "@/lib/s3";

// Student photos for the MCP `get_student_photos` tool, as short-lived S3
// links. A student's Communications portraits (`comms_portrait`, loaded by
// scripts/import-student-photographs.ts) come first; a student with none falls
// back to the centre's own `student_photograph`. Same gate as the Documents
// tab's page viewer (canAccessStudent), run for the MCP caller. Returns IDs and
// links only: no names, no contact details.

export const MAX_PHOTO_STUDENTS = 50;
export const PHOTO_URL_TTL_SECONDS = 600; // matches the Documents viewer

const PORTRAIT_TYPE = "comms_portrait";
const CENTRE_PHOTO_TYPE = "student_photograph";

export interface StudentPhoto {
  document_id: number;
  document_type: typeof PORTRAIT_TYPE | typeof CENTRE_PHOTO_TYPE;
  variant: string | null; // e.g. colour / bnw / cutout, when the upload recorded one
  source: string | null; // e.g. comms-2026-placement-portraits; null for a centre upload
  mime_type: string;
  byte_size: number;
  uploaded_at: string;
  url: string;
}

export type StudentPhotosResult =
  | { student_id: string; status: "ok"; photos: StudentPhoto[] }
  | { student_id: string; status: "not_found" | "forbidden" | "ambiguous" | "error" };

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

// `studentIds` are programme IDs (student.student_id), the ID staff and sheets use.
export async function getStudentPhotos(email: string, studentIds: string[]): Promise<StudentPhotosResult[]> {
  const ids = [...new Set(studentIds.map((s) => s.trim()).filter(Boolean))];
  const rows = await query<{ id: number; student_id: string }>(
    "SELECT id, student_id FROM student WHERE student_id = ANY($1)",
    [ids],
  );
  const pks = new Map<string, number[]>();
  for (const r of rows) pks.set(r.student_id, [...(pks.get(r.student_id) ?? []), r.id]);
  const session = { user: { email } };

  const out: StudentPhotosResult[] = [];
  for (const studentId of ids) {
    const matches = pks.get(studentId) ?? [];
    if (matches.length === 0) {
      out.push({ student_id: studentId, status: "not_found" });
      continue;
    }
    if (matches.length > 1) {
      out.push({ student_id: studentId, status: "ambiguous" });
      continue;
    }
    const pk = matches[0];
    if (!(await canAccessStudent(session, pk))) {
      out.push({ student_id: studentId, status: "forbidden" });
      continue;
    }
    try {
      const live = (await listDocuments(pk)).filter((d) => !d.deleted_at && d.student_id === pk);
      const portraits = live.filter((d) => d.document_type === PORTRAIT_TYPE);
      const docs = portraits.length ? portraits : live.filter((d) => d.document_type === CENTRE_PHOTO_TYPE);
      const photos: StudentPhoto[] = [];
      for (const doc of docs) {
        for (const page of doc.pages ?? []) {
          photos.push({
            document_id: doc.id,
            document_type: doc.document_type as StudentPhoto["document_type"],
            variant: str(doc.metadata?.variant),
            source: str(doc.metadata?.source),
            mime_type: page.mime_type,
            byte_size: page.byte_size,
            uploaded_at: doc.inserted_at,
            url: await presignDocumentPage({
              s3Key: page.s3_key,
              ttlSeconds: PHOTO_URL_TTL_SECONDS,
              responseContentType: page.mime_type,
            }),
          });
        }
      }
      out.push({ student_id: studentId, status: "ok", photos });
    } catch (err) {
      console.error("get_student_photos failed for one student:", err);
      out.push({ student_id: studentId, status: "error" });
    }
  }
  return out;
}
