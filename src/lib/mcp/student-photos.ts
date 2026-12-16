import { query } from "@/lib/db";
import { canAccessStudent, getCommsPhotosPermission, getFeatureAccess } from "@/lib/permissions";
import { loadReach, reachesFiled, type Reach } from "@/lib/comms-photos-access";
import { listStudentPortraits, studentsWithMediaConsent, type CommsPhoto } from "@/lib/comms-photos";
import { listDocuments } from "@/lib/db-service-documents";
import { presignDocumentPage } from "@/lib/s3";

// Student portraits for the MCP `get_student_photos` tool (memento generator,
// Comms). Source: comms_photos portraits, each gated by the comms photos policy
// on where it is filed (comms-photos-access.ts reachesFiled). Students with no portrait there fall back
// to the "Student Photograph" on their Documents tab, which needs Student
// access (canAccessStudent) as well. IDs, links and the consent flag only: no
// names, no contact details.

export const MAX_PHOTO_STUDENTS = 50;
export const PHOTO_URL_TTL_SECONDS = 600;

export interface StudentPhoto {
  photo_id: number | null; // comms photo id; null for a Documents-tab photo
  document_id: number | null; // Documents-tab document id, for the fallback
  origin: "comms_photos" | "documents_tab";
  variant: string | null; // colour / bnw / cutout
  source: string | null; // e.g. seed-2026; "upload" for an LMS upload
  mime_type: string;
  byte_size: number;
  uploaded_at: string;
  url: string;
}

export type StudentPhotosResult =
  | { student_id: string; status: "ok"; media_consent: boolean; photos: StudentPhoto[] }
  // An unknown or ambiguous Student ID is "forbidden" too, so the tool doesn't
  // tell a caller which Student IDs exist.
  | { student_id: string; status: "forbidden" | "error" };

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const presign = (s3Key: string, mime: string) =>
  presignDocumentPage({ s3Key, ttlSeconds: PHOTO_URL_TTL_SECONDS, responseContentType: mime });

type Context = {
  portraits: CommsPhoto[];
  consent: Set<number>;
  reach: Reach | null; // null: the caller has no comms photos access
};

// Everything the per-student loop needs, loaded once for the whole batch.
async function loadContext(email: string, studentPks: number[]): Promise<Context> {
  const permission = await getCommsPhotosPermission(email);
  const canViewPhotos = !!permission && getFeatureAccess(permission, "comms_photos").canView;
  const [portraits, consent] = await Promise.all([
    canViewPhotos ? listStudentPortraits(studentPks) : Promise.resolve([]),
    studentsWithMediaConsent(studentPks),
  ]);
  return { portraits, consent, reach: canViewPhotos ? await loadReach(permission) : null };
}

// One student's photos: their centre-photo portraits the caller reaches, else
// the Documents-tab photograph when the caller can access the student; null
// when neither.
async function photosFor(email: string, pk: number, ctx: Context): Promise<StudentPhoto[] | null> {
  const visible = ctx.portraits.filter((p) => p.student_id === pk && ctx.reach && reachesFiled(ctx.reach, p));
  if (visible.length > 0) {
    return Promise.all(
      visible.map(async (p) => ({
        photo_id: p.id,
        document_id: null,
        origin: "comms_photos" as const,
        variant: p.variant,
        source: p.source,
        mime_type: p.mime_type,
        byte_size: p.byte_size,
        uploaded_at: p.inserted_at,
        url: await presign(p.s3_key, p.mime_type),
      })),
    );
  }
  return (await canAccessStudent({ user: { email } }, pk)) ? documentsTabPhotos(pk) : null;
}

// `studentIds` are programme IDs (student.student_id), the ID staff and sheets use.
export async function getStudentPhotos(email: string, studentIds: string[]): Promise<StudentPhotosResult[]> {
  const ids = [...new Set(studentIds.map((s) => s.trim()).filter(Boolean))];
  const rows = await query<{ id: number; student_id: string }>(
    "SELECT id::int AS id, student_id FROM student WHERE student_id = ANY($1)",
    [ids],
  );
  const pks = new Map<string, number[]>();
  for (const r of rows) pks.set(r.student_id, [...(pks.get(r.student_id) ?? []), Number(r.id)]);
  const ctx = await loadContext(email, [...pks.values()].filter((m) => m.length === 1).map((m) => m[0]));

  const out: StudentPhotosResult[] = [];
  for (const studentId of ids) {
    const matches = pks.get(studentId) ?? [];
    if (matches.length !== 1) {
      out.push({ student_id: studentId, status: "forbidden" });
      continue;
    }
    try {
      const photos = await photosFor(email, matches[0], ctx);
      out.push(
        photos
          ? { student_id: studentId, status: "ok", media_consent: ctx.consent.has(matches[0]), photos }
          : { student_id: studentId, status: "forbidden" },
      );
    } catch (err) {
      console.error("get_student_photos failed for one student:", (err as Error)?.name);
      out.push({ student_id: studentId, status: "error" });
    }
  }
  return out;
}

async function documentsTabPhotos(pk: number): Promise<StudentPhoto[]> {
  const docs = (await listDocuments(pk)).filter(
    (d) => d.document_type === "student_photograph" && !d.deleted_at && d.student_id === pk,
  );
  const photos: StudentPhoto[] = [];
  for (const doc of docs) {
    for (const page of doc.pages ?? []) {
      photos.push({
        photo_id: null,
        document_id: doc.id,
        origin: "documents_tab",
        variant: str(doc.metadata?.variant),
        source: str(doc.metadata?.source),
        mime_type: page.mime_type,
        byte_size: page.byte_size,
        uploaded_at: doc.inserted_at,
        url: await presign(page.s3_key, page.mime_type),
      });
    }
  }
  return photos;
}
