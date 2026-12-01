import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("@/lib/db", () => ({ query: vi.fn() }));
vi.mock("@/lib/s3", () => ({
  uploadDocumentPages: vi.fn(),
  deleteDocumentObjects: vi.fn(),
  S3UploadError: class S3UploadError extends Error {
    constructor(
      message: string,
      readonly uploaded: { s3_key: string }[],
      readonly cause: unknown,
    ) {
      super(message);
    }
  },
}));
vi.mock("@/lib/db-service-documents", () => ({
  createDocument: vi.fn(),
  softDeleteDocument: vi.fn(),
  DbServiceConfigError: class DbServiceConfigError extends Error {
    constructor(message: string) {
      super(message);
      this.name = "DbServiceConfigError";
    }
  },
  DbServiceError: class DbServiceError extends Error {
    constructor(
      message: string,
      readonly status: number,
      readonly body: string,
    ) {
      super(message);
    }
  },
}));

import { query } from "@/lib/db";
import { deleteDocumentObjects, uploadDocumentPages } from "@/lib/s3";
import {
  createDocument,
  DbServiceConfigError,
  DbServiceError,
  softDeleteDocument,
} from "@/lib/db-service-documents";
import { storeExamAcknowledgement } from "./store-exam-acknowledgement";

const mockQuery = vi.mocked(query);
const mockUpload = vi.mocked(uploadDocumentPages);
const mockDeleteObjects = vi.mocked(deleteDocumentObjects);
const mockCreate = vi.mocked(createDocument);
const mockSoftDelete = vi.mocked(softDeleteDocument);

const UPLOADED = [
  { s3_key: "lms/students/7/exam_acknowledgement/u1/page-1.pdf", page_number: 1, mime_type: "application/pdf", byte_size: 10 },
];

const BASE_INPUT = {
  studentId: 7,
  recordId: 10,
  examSession: 1,
  pages: [{ buffer: Buffer.from("%PDF-1.4"), mimeType: "application/pdf", pageNumber: 1 }],
  uploadedBy: "teacher@avantifellows.org",
  history: { source: "exams_tab", actorEmail: "teacher@avantifellows.org" },
};

beforeEach(() => {
  vi.clearAllMocks();
  mockQuery.mockReset();
  mockUpload.mockResolvedValue(UPLOADED);
});

describe("storeExamAcknowledgement", () => {
  it("uploads to S3, creates the linked document with history, and verifies the link", async () => {
    mockCreate.mockResolvedValue({
      id: 501,
      student_id: 7,
      document_type: "exam_acknowledgement",
      pages: UPLOADED,
      metadata: {},
      student_exam_record_id: 10,
      exam_session: 1,
      uploaded_by: "teacher@avantifellows.org",
      deleted_at: null,
      inserted_at: "2026-12-01T10:00:00Z",
      updated_at: "2026-12-01T10:00:00Z",
    });

    const result = await storeExamAcknowledgement(BASE_INPUT);

    expect(result).toEqual({ ok: true, row: expect.objectContaining({ id: 501 }) });
    expect(mockCreate).toHaveBeenCalledWith(
      {
        student_id: 7,
        document_type: "exam_acknowledgement",
        pages: UPLOADED,
        metadata: {},
        student_exam_record_id: 10,
        exam_session: 1,
        uploaded_by: "teacher@avantifellows.org",
      },
      { source: "exams_tab", actorEmail: "teacher@avantifellows.org" },
    );
    expect(mockDeleteObjects).not.toHaveBeenCalled();
    expect(mockSoftDelete).not.toHaveBeenCalled();
  });

  it("deletes S3 bytes immediately on DbServiceConfigError (thrown before any request is sent)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockCreate.mockRejectedValueOnce(new DbServiceConfigError("DB_SERVICE_URL is not set"));

    const result = await storeExamAcknowledgement(BASE_INPUT);

    expect(result).toEqual({ ok: false, reason: "db_service_failed" });
    expect(mockDeleteObjects).toHaveBeenCalledWith([UPLOADED[0].s3_key]);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("deletes S3 bytes immediately on a definite 4xx refusal from DB Service", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockCreate.mockRejectedValue(new DbServiceError("createDocument failed (422)", 422, "{}"));

    const result = await storeExamAcknowledgement(BASE_INPUT);

    expect(result).toEqual({ ok: false, reason: "db_service_rejected", status: 422 });
    expect(mockDeleteObjects).toHaveBeenCalledWith([UPLOADED[0].s3_key]);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("does NOT delete S3 when create commits and response JSON parse throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    // createDocument throws DbServiceError with status 201 when res.json() fails
    mockCreate.mockRejectedValue(
      new DbServiceError("createDocument returned non-JSON body", 201, "Unexpected end of JSON"),
    );
    // Postgres lookup finds the committed row by S3 key
    mockQuery.mockResolvedValueOnce([{ id: 501 }]);

    const result = await storeExamAcknowledgement(BASE_INPUT);

    expect(result).toEqual({ ok: false, reason: "db_service_failed", status: 201 });
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringMatching(/pages @> \$3::jsonb/),
      [7, "exam_acknowledgement", JSON.stringify([{ s3_key: UPLOADED[0].s3_key }])],
    );
    expect(mockDeleteObjects).not.toHaveBeenCalled();
    expect(mockSoftDelete).not.toHaveBeenCalled();
  });

  it("deletes S3 on 500 only after Postgres confirms no row exists", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockCreate.mockRejectedValue(new DbServiceError("500", 500, "boom"));
    mockQuery.mockResolvedValueOnce([]);

    const result = await storeExamAcknowledgement(BASE_INPUT);

    expect(result).toEqual({ ok: false, reason: "db_service_failed", status: 500 });
    expect(mockDeleteObjects).toHaveBeenCalledWith([UPLOADED[0].s3_key]);
  });

  it("keeps S3 without deleting on 502/503/504 or network/timeout errors", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});

    for (const err of [
      new DbServiceError("502", 502, ""),
      new DbServiceError("503", 503, ""),
      new DbServiceError("504", 504, ""),
      new Error("fetch failed"),
    ]) {
      mockCreate.mockRejectedValueOnce(err);
      const result = await storeExamAcknowledgement(BASE_INPUT);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toBe("db_service_failed");
    }

    expect(mockQuery).not.toHaveBeenCalled();
    expect(mockDeleteObjects).not.toHaveBeenCalled();
  });

  it("keeps S3 if the Postgres existence check itself throws on 500", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockCreate.mockRejectedValue(new DbServiceError("500", 500, ""));
    mockQuery.mockRejectedValueOnce(new Error("pg connection lost"));

    const result = await storeExamAcknowledgement(BASE_INPUT);

    expect(result).toEqual({ ok: false, reason: "db_service_failed", status: 500 });
    expect(mockDeleteObjects).not.toHaveBeenCalled();
  });

  it("reports unlinked_response without soft-deleting or deleting S3", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockCreate.mockResolvedValue({
      id: 502,
      student_id: 7,
      document_type: "exam_acknowledgement",
      pages: UPLOADED,
      metadata: {},
      uploaded_by: "teacher@avantifellows.org",
      deleted_at: null,
      inserted_at: "t",
      updated_at: "t",
    });

    const result = await storeExamAcknowledgement(BASE_INPUT);

    expect(result).toEqual({ ok: false, reason: "unlinked_response" });
    expect(mockSoftDelete).not.toHaveBeenCalled();
    expect(mockDeleteObjects).not.toHaveBeenCalled();
  });
});
