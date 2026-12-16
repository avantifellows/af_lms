import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ query: vi.fn() }));
vi.mock("@/lib/permissions", () => ({
  canAccessStudent: vi.fn(),
  getCommsPhotosPermission: vi.fn(),
  getFeatureAccess: vi.fn(),
}));
vi.mock("@/lib/comms-photos-access", () => ({ loadReach: vi.fn(), reachesFiled: vi.fn() }));
vi.mock("@/lib/comms-photos", () => ({
  listStudentPortraits: vi.fn(),
  studentsWithMediaConsent: vi.fn(),
}));
vi.mock("@/lib/db-service-documents", () => ({ listDocuments: vi.fn() }));
vi.mock("@/lib/s3", () => ({ presignDocumentPage: vi.fn() }));

import { query } from "@/lib/db";
import { canAccessStudent, getCommsPhotosPermission, getFeatureAccess } from "@/lib/permissions";
import { loadReach, reachesFiled } from "@/lib/comms-photos-access";
import { listStudentPortraits, studentsWithMediaConsent } from "@/lib/comms-photos";
import { listDocuments } from "@/lib/db-service-documents";
import { presignDocumentPage } from "@/lib/s3";
import { getStudentPhotos } from "./student-photos";

const portrait = (over: object) => ({
  id: 1,
  kind: "student_portrait",
  school_id: 7,
  student_id: 10,
  variant: "colour",
  s3_key: "lms-documents/photos/a.jpg",
  mime_type: "image/jpeg",
  byte_size: 1000,
  source: "seed-2026",
  inserted_at: "2026-12-14T00:00:00Z",
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(query).mockImplementation(async (sql: string) => {
    if (sql.includes("FROM student")) return [{ id: 10, student_id: "S10" }, { id: 11, student_id: "S11" }];
    if (sql.includes("FROM school")) return [{ id: 7, code: "70705", name: "JNV", region: null, category: "JNV" }];
    return [];
  });
  vi.mocked(getCommsPhotosPermission).mockResolvedValue({ role: "comms" } as never);
  vi.mocked(loadReach).mockResolvedValue({ all: true });
  vi.mocked(getFeatureAccess).mockReturnValue({ access: "edit", canView: true, canEdit: true } as never);
  vi.mocked(studentsWithMediaConsent).mockResolvedValue(new Set([10]));
  vi.mocked(presignDocumentPage).mockImplementation(async ({ s3Key }) => `https://signed/${s3Key}`);
});

describe("getStudentPhotos", () => {
  it("returns centre-photo portraits with the consent flag", async () => {
    vi.mocked(listStudentPortraits).mockResolvedValue([portrait({}), portrait({ id: 2, variant: "bnw", s3_key: "lms-documents/photos/b.jpg" })] as never);
    vi.mocked(reachesFiled).mockReturnValue(true);
    const [s10] = await getStudentPhotos("comms@avantifellows.org", ["S10"]);
    expect(s10).toMatchObject({ student_id: "S10", status: "ok", media_consent: true });
    expect(s10.status === "ok" && s10.photos.map((p) => [p.origin, p.variant, p.url])).toEqual([
      ["comms_photos", "colour", "https://signed/lms-documents/photos/a.jpg"],
      ["comms_photos", "bnw", "https://signed/lms-documents/photos/b.jpg"],
    ]);
    expect(canAccessStudent).not.toHaveBeenCalled();
  });

  it("is forbidden when the portrait's School is out of reach and the student is too", async () => {
    vi.mocked(listStudentPortraits).mockResolvedValue([portrait({})] as never);
    vi.mocked(reachesFiled).mockReturnValue(false);
    vi.mocked(canAccessStudent).mockResolvedValue(false);
    const [s10] = await getStudentPhotos("teacher@avantifellows.org", ["S10"]);
    expect(s10).toEqual({ student_id: "S10", status: "forbidden" });
  });

  it("falls back to the Documents tab photograph for a student the caller can access", async () => {
    vi.mocked(listStudentPortraits).mockResolvedValue([]);
    vi.mocked(canAccessStudent).mockResolvedValue(true);
    vi.mocked(listDocuments).mockResolvedValue([
      {
        id: 5,
        student_id: 11,
        document_type: "student_photograph",
        deleted_at: null,
        metadata: { variant: "colour" },
        inserted_at: "2026-12-01T00:00:00",
        pages: [{ s3_key: "lms-documents/students/11/p.jpg", mime_type: "image/jpeg", byte_size: 9 }],
      },
    ] as never);
    const [s11] = await getStudentPhotos("teacher@avantifellows.org", ["S11"]);
    expect(s11).toMatchObject({ status: "ok", media_consent: false });
    expect(s11.status === "ok" && s11.photos[0]).toMatchObject({ origin: "documents_tab", document_id: 5, variant: "colour" });
  });

  it("answers forbidden for unknown and ambiguous ids, so it doesn't reveal which exist", async () => {
    vi.mocked(query).mockImplementation(async (sql: string) =>
      sql.includes("FROM student") ? [{ id: 1, student_id: "DUP" }, { id: 2, student_id: "DUP" }] : [],
    );
    vi.mocked(listStudentPortraits).mockResolvedValue([]);
    const out = await getStudentPhotos("x@avantifellows.org", ["DUP", "NONE"]);
    expect(out).toEqual([
      { student_id: "DUP", status: "forbidden" },
      { student_id: "NONE", status: "forbidden" },
    ]);
  });
});
