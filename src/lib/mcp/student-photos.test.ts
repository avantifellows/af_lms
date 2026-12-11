import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db", () => ({ query: vi.fn() }));
vi.mock("@/lib/permissions", () => ({ canAccessStudent: vi.fn() }));
vi.mock("@/lib/db-service-documents", () => ({ listDocuments: vi.fn() }));
vi.mock("@/lib/s3", () => ({ presignDocumentPage: vi.fn() }));

import { query } from "@/lib/db";
import { canAccessStudent } from "@/lib/permissions";
import { listDocuments } from "@/lib/db-service-documents";
import { presignDocumentPage } from "@/lib/s3";
import { getStudentPhotos, PHOTO_URL_TTL_SECONDS } from "./student-photos";

const mockQuery = vi.mocked(query);
const mockAccess = vi.mocked(canAccessStudent);
const mockList = vi.mocked(listDocuments);
const mockPresign = vi.mocked(presignDocumentPage);

function doc(over: object) {
  return {
    id: 1,
    student_id: 10,
    document_type: "student_photograph",
    pages: [{ s3_key: "lms-documents/students/10/student_photograph/u/page-1.jpg", page_number: 1, mime_type: "image/jpeg", byte_size: 1000 }],
    metadata: {},
    uploaded_by: "x@avantifellows.org",
    deleted_at: null,
    inserted_at: "2026-12-08T00:00:00",
    updated_at: "2026-12-08T00:00:00",
    ...over,
  };
}

describe("getStudentPhotos", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPresign.mockImplementation(async ({ s3Key }) => `https://signed/${s3Key}`);
  });

  it("returns live photographs only, with variant/source, as signed links", async () => {
    mockQuery.mockResolvedValue([{ id: 10, student_id: "2614061001" }] as never);
    mockAccess.mockResolvedValue(true);
    mockList.mockResolvedValue([
      doc({ id: 1, metadata: { variant: "colour", source: "comms-2026-placement-portraits" } }),
      doc({ id: 2, deleted_at: "2026-12-01T00:00:00" }),
      doc({ id: 3, document_type: "media_consent_form" }),
      doc({ id: 4, student_id: 99 }),
    ] as never);

    const [r] = await getStudentPhotos("pm@avantifellows.org", ["2614061001"]);
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.photos).toHaveLength(1);
    expect(r.photos[0]).toMatchObject({
      document_id: 1,
      document_type: "student_photograph",
      variant: "colour",
      source: "comms-2026-placement-portraits",
      mime_type: "image/jpeg",
      url: "https://signed/lms-documents/students/10/student_photograph/u/page-1.jpg",
    });
    expect(mockPresign).toHaveBeenCalledWith(expect.objectContaining({ ttlSeconds: PHOTO_URL_TTL_SECONDS }));
    expect(mockAccess).toHaveBeenCalledWith({ user: { email: "pm@avantifellows.org" } }, 10);
  });

  it("prefers Communications portraits, and falls back to the centre's photo only when there are none", async () => {
    mockQuery.mockResolvedValue([
      { id: 10, student_id: "A" },
      { id: 20, student_id: "B" },
    ] as never);
    mockAccess.mockResolvedValue(true);
    mockList
      .mockResolvedValueOnce([
        doc({ id: 1, document_type: "student_photograph" }),
        doc({ id: 2, document_type: "comms_portrait", metadata: { variant: "colour" } }),
        doc({ id: 3, document_type: "comms_portrait", metadata: { variant: "bnw" } }),
        doc({ id: 4, document_type: "comms_portrait", deleted_at: "2026-12-01T00:00:00" }),
      ] as never)
      .mockResolvedValueOnce([
        doc({ id: 5, student_id: 20, document_type: "student_photograph" }),
        doc({ id: 6, student_id: 20, document_type: "comms_portrait", deleted_at: "2026-12-01T00:00:00" }),
      ] as never);

    const [a, b] = await getStudentPhotos("pm@avantifellows.org", ["A", "B"]);
    if (a.status !== "ok" || b.status !== "ok") throw new Error("expected ok");
    expect(a.photos.map((p) => [p.document_id, p.document_type, p.variant])).toEqual([
      [2, "comms_portrait", "colour"],
      [3, "comms_portrait", "bnw"],
    ]);
    expect(b.photos.map((p) => [p.document_id, p.document_type])).toEqual([[5, "student_photograph"]]);
  });

  it("refuses a student outside the caller's scope without listing documents", async () => {
    mockQuery.mockResolvedValue([{ id: 10, student_id: "A" }] as never);
    mockAccess.mockResolvedValue(false);
    expect(await getStudentPhotos("t@avantifellows.org", ["A"])).toEqual([{ student_id: "A", status: "forbidden" }]);
    expect(mockList).not.toHaveBeenCalled();
    expect(mockPresign).not.toHaveBeenCalled();
  });

  it("reports unknown and duplicate programme IDs, and dedupes input", async () => {
    mockQuery.mockResolvedValue([
      { id: 1, student_id: "DUP" },
      { id: 2, student_id: "DUP" },
    ] as never);
    const out = await getStudentPhotos("pm@avantifellows.org", ["NOPE", "DUP", " DUP "]);
    expect(out).toEqual([
      { student_id: "NOPE", status: "not_found" },
      { student_id: "DUP", status: "ambiguous" },
    ]);
    expect(mockAccess).not.toHaveBeenCalled();
  });

  it("marks one student as error when the DB Service fails, and carries on", async () => {
    mockQuery.mockResolvedValue([
      { id: 1, student_id: "A" },
      { id: 2, student_id: "B" },
    ] as never);
    mockAccess.mockResolvedValue(true);
    mockList.mockRejectedValueOnce(new Error("502")).mockResolvedValueOnce([] as never);
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await getStudentPhotos("pm@avantifellows.org", ["A", "B"])).toEqual([
      { student_id: "A", status: "error" },
      { student_id: "B", status: "ok", photos: [] },
    ]);
  });
});
