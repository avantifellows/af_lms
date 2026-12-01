import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockClient } from "aws-sdk-client-mock";
import { DeleteObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { routeParams } from "@/app/api/__test-utils__/api-test-helpers";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/db", () => ({ query: vi.fn(), withTransaction: vi.fn() }));

import { getServerSession } from "next-auth";
import { query } from "@/lib/db";
import { DELETE, GET, POST } from "./route";

const mockSession = vi.mocked(getServerSession);
const mockQuery = vi.mocked(query);
const s3 = mockClient(S3Client);

const MENTOR = "bl-mentor@example.org";
const MENTOR_READ_ONLY = "bl-mentor-ro@example.org";
const ADMIN = "bl-admin@example.org";
const ADMIN_READ_ONLY = "bl-viewer@example.org";
const LMS_ADMIN = "lms-admin@example.org";
const TEACHER = "teacher@example.org";
const SUPERVISOR = "bl-team-lead@example.org";

const PERMISSIONS: Record<string, { role: string; read_only: boolean; user_id: number }> = {
  [MENTOR]: { role: "blended_mentor", read_only: false, user_id: 9001 },
  [MENTOR_READ_ONLY]: { role: "blended_mentor", read_only: true, user_id: 9003 },
  [ADMIN]: { role: "blended_admin", read_only: false, user_id: 11 },
  [ADMIN_READ_ONLY]: { role: "blended_admin", read_only: true, user_id: 12 },
  [LMS_ADMIN]: { role: "admin", read_only: false, user_id: 13 },
  [TEACHER]: { role: "teacher", read_only: false, user_id: 40 },
  [SUPERVISOR]: { role: "blended_mentor", read_only: false, user_id: 9004 },
};
const SUPERVISIONS: Record<number, number[]> = { 9004: [9002] };
const MAPPINGS: Record<number, number> = { 501: 9001, 502: 9001, 601: 9002 };
const NVS_ONLY = new Set([502]);
const JEE_EXAM_ID = 1;
const RECORD_ID = 77;

const KEY_S1_PDF = "lms-documents/students/501/exam_acknowledgement/0f0e/page-1.pdf";
const KEY_S2_JPG = "lms-documents/students/501/exam_acknowledgement/1a2b/page-1.jpg";

type MockRecord = {
  id: number;
  student_id: number;
  exam_id: number;
  exam_year: number | null;
  application_number: string | null;
  sessions_applied: number[] | null;
  ciphertext_saved: boolean;
};

type MockDoc = {
  id: number;
  student_id: number;
  student_exam_record_id: number;
  exam_session: number | null;
  pages: { s3_key: string; page_number: number; mime_type: string; byte_size: number }[];
  uploaded_by: string;
  inserted_at: string;
};

let records: MockRecord[];
let liveDocs: MockDoc[];
let sql: string[];
let fetchCalls: { url: string; method: string; body: string | undefined }[];
let fetchStatus: Record<string, number>;
let dbServiceOmitLink: boolean;

function signedInAs(email: string | null) {
  mockSession.mockResolvedValue(email ? { user: { email }, expires: "2099-01-01" } : null);
}

function getReq(id: string, queryStr = "") {
  return GET(
    new Request(`http://localhost/api/blended-learning/students/${id}/jee-form/confirmation${queryStr}`),
    routeParams({ id }),
  );
}

function deleteReq(id: string, queryStr = "") {
  return DELETE(
    new Request(`http://localhost/api/blended-learning/students/${id}/jee-form/confirmation${queryStr}`, {
      method: "DELETE",
    }),
    routeParams({ id }),
  );
}

function multipartUpload(
  id: string,
  queryStr: string,
  files: { field: string; name: string; type: string; bytes: Uint8Array }[],
): Request {
  const boundary = "----bl-ack-test";
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  for (const file of files) {
    chunks.push(
      enc.encode(
        `--${boundary}\r\nContent-Disposition: form-data; name="${file.field}"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`,
      ),
      file.bytes,
      enc.encode("\r\n"),
    );
  }
  chunks.push(enc.encode(`--${boundary}--\r\n`));
  const body = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
  let offset = 0;
  for (const c of chunks) {
    body.set(c, offset);
    offset += c.byteLength;
  }
  return new Request(
    `http://localhost/api/blended-learning/students/${id}/jee-form/confirmation${queryStr}`,
    {
      method: "POST",
      headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` },
      body: body as unknown as BodyInit,
    },
  );
}

const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]); // %PDF-1.4
const JPG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);

beforeEach(() => {
  vi.clearAllMocks();
  records = [
    {
      id: RECORD_ID,
      student_id: 501,
      exam_id: JEE_EXAM_ID,
      exam_year: 2027,
      application_number: "270310000001",
      sessions_applied: [1, 2],
      ciphertext_saved: true,
    },
  ];
  liveDocs = [
    {
      id: 401,
      student_id: 501,
      student_exam_record_id: RECORD_ID,
      exam_session: 1,
      pages: [{ s3_key: KEY_S1_PDF, page_number: 1, mime_type: "application/pdf", byte_size: 8 }],
      uploaded_by: MENTOR,
      inserted_at: "2026-12-01T08:00:00.000Z",
    },
  ];
  sql = [];
  fetchCalls = [];
  fetchStatus = {};
  dbServiceOmitLink = false;

  mockQuery.mockImplementation((async (text: string, params?: unknown[]) => {
    sql.push(text);
    if (text.includes("FROM user_permission") && !text.includes("FROM blended_learning_mentor_supervisions")) {
      const email = String(params?.[0]).toLowerCase();
      const row = PERMISSIONS[email];
      return row ? [{ email, level: 1, school_codes: null, regions: null, program_ids: [], ...row }] : [];
    }
    if (text.includes("FROM blended_learning_mentor_supervisions")) {
      return (SUPERVISIONS[Number(params?.[0])] ?? []).map((id) => ({ mentor_user_id: id }));
    }
    if (text.includes("FROM blended_learning_mentor_mentee_mappings")) {
      const mentor = MAPPINGS[Number(params?.[0])];
      return mentor ? [{ mentor_user_id: mentor }] : [];
    }
    if (text.includes("FROM student s")) {
      return [{ nvs: NVS_ONLY.has(Number(params?.[0])), other: false }];
    }
    if (text.includes("FROM exam WHERE name")) return [{ id: JEE_EXAM_ID }];
    if (text.includes("FROM student_exam_record ser")) {
      const ids = params?.[0] as number[];
      return records.filter((r) => ids.includes(r.student_id));
    }
    if (text.includes("FROM lms_student_documents")) {
      if (text.includes("student_exam_record_id = $2")) {
        const sid = Number(params?.[0]);
        const rid = Number(params?.[1]);
        return liveDocs.filter((d) => d.student_id === sid && d.student_exam_record_id === rid);
      }
      if (text.includes("student_exam_record_id = ANY($2::bigint[])")) {
        const sids = params?.[0] as number[];
        const rids = params?.[1] as number[];
        return liveDocs.filter((d) => sids.includes(d.student_id) && rids.includes(d.student_exam_record_id));
      }
      return [];
    }
    if (text.includes("FROM blended_learning_jee_form_updates u")) return [];
    if (text.includes("FROM blended_learning_action_items item")) return [];
    if (text.includes("FROM student_exam_record_history h")) return [];
    return [];
  }) as typeof query);

  s3.reset();
  s3.on(PutObjectCommand).resolves({});
  s3.on(DeleteObjectCommand).resolves({});
  vi.stubEnv("S3_DOCS_BUCKET", "test-bucket");
  vi.stubEnv("S3_DOCS_PREFIX", "lms-documents");
  vi.stubEnv("DB_SERVICE_URL", "http://db-service.test/api");
  vi.stubEnv("DB_SERVICE_TOKEN", "test-token");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      fetchCalls.push({ url, method, body: init.body as string | undefined });
      const pathname = new URL(url).pathname;
      const status = fetchStatus[`${method} ${pathname}`] ?? (method === "POST" ? 201 : 200);
      if (status >= 400) return new Response(JSON.stringify({ error: "upstream" }), { status });
      if (method === "POST") {
        const sent = JSON.parse(init.body as string) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            id: 555,
            student_id: sent.student_id,
            document_type: sent.document_type,
            pages: sent.pages,
            metadata: sent.metadata ?? {},
            student_exam_record_id: dbServiceOmitLink ? null : sent.student_exam_record_id,
            exam_session: dbServiceOmitLink ? null : sent.exam_session,
            uploaded_by: sent.uploaded_by,
            deleted_at: null,
            inserted_at: "2026-12-01T10:00:00.000Z",
            updated_at: "2026-12-01T10:00:00.000Z",
          }),
          { status },
        );
      }
      return new Response("", { status });
    }),
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("GET /api/blended-learning/students/[id]/jee-form/confirmation", () => {
  it("redirects with ?session=N using the stored mime_type (PDF and JPEG photo) for Mentors, admins and read-only viewers", async () => {
    liveDocs.push({
      id: 402,
      student_id: 501,
      student_exam_record_id: RECORD_ID,
      exam_session: 2,
      pages: [{ s3_key: KEY_S2_JPG, page_number: 1, mime_type: "image/jpeg", byte_size: 4 }],
      uploaded_by: "teacher@avantifellows.org",
      inserted_at: "2026-12-01T09:00:00.000Z",
    });

    for (const email of [MENTOR, ADMIN, ADMIN_READ_ONLY, LMS_ADMIN]) {
      signedInAs(email);
      const pdfRes = await getReq("501", "?session=1");
      expect(pdfRes.status).toBe(302);
      expect(pdfRes.headers.get("cache-control")).toBe("no-store");
      const pdfUrl = new URL(pdfRes.headers.get("location")!);
      expect(pdfUrl.pathname).toBe(`/${KEY_S1_PDF}`);
      expect(pdfUrl.searchParams.get("X-Amz-Expires")).toBe("300");
      expect(pdfUrl.searchParams.get("response-content-type")).toBe("application/pdf");

      const jpgRes = await getReq("501", "?session=2");
      expect(jpgRes.status).toBe(302);
      const jpgUrl = new URL(jpgRes.headers.get("location")!);
      expect(jpgUrl.pathname).toBe(`/${KEY_S2_JPG}`);
      expect(jpgUrl.searchParams.get("response-content-type")).toBe("image/jpeg");
    }
  });

  it("without ?session serves the file only when exactly one is live; answers 400 when 2 are live and 404 when none", async () => {
    signedInAs(MENTOR);
    // Exactly 1 live -> 302 (old links keep working)
    const one = await getReq("501");
    expect(one.status).toBe(302);
    expect(new URL(one.headers.get("location")!).pathname).toBe(`/${KEY_S1_PDF}`);

    // 2 live -> 400
    liveDocs.push({
      id: 402,
      student_id: 501,
      student_exam_record_id: RECORD_ID,
      exam_session: 2,
      pages: [{ s3_key: KEY_S2_JPG, page_number: 1, mime_type: "image/jpeg", byte_size: 4 }],
      uploaded_by: "teacher@avantifellows.org",
      inserted_at: "2026-12-01T09:00:00.000Z",
    });
    expect((await getReq("501")).status).toBe(400);

    // 0 live -> 404
    liveDocs = [];
    expect((await getReq("501")).status).toBe(404);
  });

  it("answers 400 for a bad ?session, 404 when that session has no file or out of scope, 403 for NVS or non-BL, 401 signed out", async () => {
    signedInAs(MENTOR);
    for (const bad of ["?session=3", "?session=0", "?session=abc"]) {
      expect((await getReq("501", bad)).status).toBe(400);
    }
    expect((await getReq("501", "?session=2")).status).toBe(404);
    expect((await getReq("601", "?session=1")).status).toBe(404);
    // NVS-only Student -> 403
    expect((await getReq("502", "?session=1")).status).toBe(403);

    // Team lead on supervised Mentee -> 404
    signedInAs(SUPERVISOR);
    expect((await getReq("601", "?session=1")).status).toBe(404);

    signedInAs(TEACHER);
    expect((await getReq("501", "?session=1")).status).toBe(403);

    signedInAs(null);
    expect((await getReq("501", "?session=1")).status).toBe(401);
  });
});

describe("POST /api/blended-learning/students/[id]/jee-form/confirmation", () => {
  it("enforces 401 signed out, 403 for non-Mentors/read-only, 404 out of scope, and 403 for NVS-only Students", async () => {
    const file = [{ field: "page_1", name: "ack.pdf", type: "application/pdf", bytes: PDF_BYTES }];

    signedInAs(null);
    expect((await POST(multipartUpload("501", "?session=1", file), routeParams({ id: "501" }))).status).toBe(401);

    for (const email of [ADMIN, ADMIN_READ_ONLY, LMS_ADMIN, MENTOR_READ_ONLY, TEACHER]) {
      signedInAs(email);
      expect((await POST(multipartUpload("501", "?session=1", file), routeParams({ id: "501" }))).status).toBe(403);
    }

    signedInAs(MENTOR);
    expect((await POST(multipartUpload("601", "?session=1", file), routeParams({ id: "601" }))).status).toBe(404);
    expect((await POST(multipartUpload("502", "?session=1", file), routeParams({ id: "502" }))).status).toBe(403);

    signedInAs(SUPERVISOR);
    expect((await POST(multipartUpload("601", "?session=1", file), routeParams({ id: "601" }))).status).toBe(404);

    expect(s3.commandCalls(PutObjectCommand)).toHaveLength(0);
    expect(fetchCalls).toEqual([]);
  });

  it("answers 400 for missing/bad session and 404 for an unsaved session slot or missing record", async () => {
    const file = [{ field: "page_1", name: "ack.pdf", type: "application/pdf", bytes: PDF_BYTES }];
    signedInAs(MENTOR);

    for (const qs of ["", "?session=", "?session=0", "?session=3", "?session=abc"]) {
      expect((await POST(multipartUpload("501", qs, file), routeParams({ id: "501" }))).status).toBe(400);
    }

    // Only session 1 is saved -> session 2 is 404
    records[0].sessions_applied = [1];
    expect((await POST(multipartUpload("501", "?session=2", file), routeParams({ id: "501" }))).status).toBe(404);

    // No target record at all -> 404
    records = [];
    expect((await POST(multipartUpload("501", "?session=1", file), routeParams({ id: "501" }))).status).toBe(404);

    expect(s3.commandCalls(PutObjectCommand)).toHaveLength(0);
    expect(fetchCalls).toEqual([]);
  });

  it("enforces one file only, MIME checks, and size limits (accepting JPEG and empty-MIME %PDF-)", async () => {
    signedInAs(MENTOR);

    // Two photos -> 400 (one file only)
    const twoPhotos = await POST(
      multipartUpload("501", "?session=1", [
        { field: "page_1", name: "a.jpg", type: "image/jpeg", bytes: JPG_BYTES },
        { field: "page_2", name: "b.jpg", type: "image/jpeg", bytes: JPG_BYTES },
      ]),
      routeParams({ id: "501" }),
    );
    expect(twoPhotos.status).toBe(400);
    expect((await twoPhotos.json()).error).toMatch(/one file/i);

    // Bad MIME -> 400
    const badMime = await POST(
      multipartUpload("501", "?session=1", [
        { field: "page_1", name: "note.txt", type: "text/plain", bytes: new Uint8Array([1, 2, 3]) },
      ]),
      routeParams({ id: "501" }),
    );
    expect(badMime.status).toBe(400);

    // Oversized PDF (> 5 MB) -> 400
    const bigPdf = await POST(
      multipartUpload("501", "?session=1", [
        { field: "page_1", name: "big.pdf", type: "application/pdf", bytes: new Uint8Array(5 * 1024 * 1024 + 1) },
      ]),
      routeParams({ id: "501" }),
    );
    expect(bigPdf.status).toBe(400);

    // Oversized photo (> 10 MB) -> 400
    const bigJpg = await POST(
      multipartUpload("501", "?session=1", [
        { field: "page_1", name: "big.jpg", type: "image/jpeg", bytes: new Uint8Array(10 * 1024 * 1024 + 1) },
      ]),
      routeParams({ id: "501" }),
    );
    expect(bigJpg.status).toBe(400);

    expect(fetchCalls).toEqual([]);

    // Empty-MIME %PDF- -> accepted as application/pdf, stored with history params
    const emptyMimePdf = await POST(
      multipartUpload("501", "?session=1", [
        { field: "page_1", name: "confirm.pdf", type: "", bytes: PDF_BYTES },
      ]),
      routeParams({ id: "501" }),
    );
    expect(emptyMimePdf.status).toBe(201);
    const pdfCall = JSON.parse(fetchCalls[0].body!) as Record<string, unknown>;
    expect(pdfCall).toMatchObject({
      student_id: 501,
      document_type: "exam_acknowledgement",
      student_exam_record_id: RECORD_ID,
      exam_session: 1,
      uploaded_by: MENTOR,
      history_source: "bl_jee_form",
      history_actor_email: MENTOR,
    });
    expect((pdfCall.pages as { mime_type: string }[])[0].mime_type).toBe("application/pdf");

    // Valid JPEG photo -> 201 with image/jpeg and history params
    const jpgRes = await POST(
      multipartUpload("501", "?session=2", [
        { field: "page_1", name: "photo.jpg", type: "image/jpeg", bytes: JPG_BYTES },
      ]),
      routeParams({ id: "501" }),
    );
    expect(jpgRes.status).toBe(201);
    const jpgCall = JSON.parse(fetchCalls[1].body!) as Record<string, unknown>;
    expect(jpgCall).toMatchObject({
      student_id: 501,
      document_type: "exam_acknowledgement",
      student_exam_record_id: RECORD_ID,
      exam_session: 2,
      history_source: "bl_jee_form",
      history_actor_email: MENTOR,
    });
    expect((jpgCall.pages as { mime_type: string }[])[0].mime_type).toBe("image/jpeg");
  });

  it("maps storeExamAcknowledgement 422 rejection to 409 and unlinked/500 responses to 502", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const file = [{ field: "page_1", name: "ack.pdf", type: "application/pdf", bytes: PDF_BYTES }];
    signedInAs(MENTOR);

    fetchStatus["POST /api/lms-student-document"] = 422;
    const conflict = await POST(multipartUpload("501", "?session=1", file), routeParams({ id: "501" }));
    expect(conflict.status).toBe(409);

    delete fetchStatus["POST /api/lms-student-document"];
    dbServiceOmitLink = true;
    const unlinked = await POST(multipartUpload("501", "?session=1", file), routeParams({ id: "501" }));
    expect(unlinked.status).toBe(502);
    spy.mockRestore();
  });
});

describe("DELETE /api/blended-learning/students/[id]/jee-form/confirmation", () => {
  it("enforces 401, 403 for non-Mentors and NVS, 404 out of scope, 400 bad session, and 404 unsaved/missing slot", async () => {
    signedInAs(null);
    expect((await deleteReq("501", "?session=1")).status).toBe(401);

    for (const email of [ADMIN, ADMIN_READ_ONLY, LMS_ADMIN, MENTOR_READ_ONLY, TEACHER]) {
      signedInAs(email);
      expect((await deleteReq("501", "?session=1")).status).toBe(403);
    }

    signedInAs(MENTOR);
    expect((await deleteReq("601", "?session=1")).status).toBe(404);
    expect((await deleteReq("502", "?session=1")).status).toBe(403);
    for (const qs of ["", "?session=3", "?session=abc"]) {
      expect((await deleteReq("501", qs)).status).toBe(400);
    }
    // Session 2 has no live acknowledgement -> 404
    expect((await deleteReq("501", "?session=2")).status).toBe(404);
    // Session 1 not saved on record -> 404
    records[0].sessions_applied = [2];
    expect((await deleteReq("501", "?session=1")).status).toBe(404);
    expect(fetchCalls).toEqual([]);
  });

  it("removes only the named session's live acknowledgement on the target record and sends history params", async () => {
    liveDocs.push(
      {
        id: 402,
        student_id: 501,
        student_exam_record_id: RECORD_ID,
        exam_session: 2,
        pages: [{ s3_key: KEY_S2_JPG, page_number: 1, mime_type: "image/jpeg", byte_size: 4 }],
        uploaded_by: MENTOR,
        inserted_at: "2026-12-01T09:00:00.000Z",
      },
      {
        id: 999,
        student_id: 501,
        student_exam_record_id: 9999, // another record
        exam_session: 1,
        pages: [{ s3_key: KEY_S1_PDF, page_number: 1, mime_type: "application/pdf", byte_size: 8 }],
        uploaded_by: MENTOR,
        inserted_at: "2026-12-01T09:00:00.000Z",
      },
    );

    signedInAs(MENTOR);
    const res = await deleteReq("501", "?session=2");
    expect(res.status).toBe(200);

    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0].method).toBe("DELETE");
    const delUrl = new URL(fetchCalls[0].url);
    expect(delUrl.pathname).toBe("/api/lms-student-document/402");
    expect(delUrl.searchParams.get("history_source")).toBe("bl_jee_form");
    expect(delUrl.searchParams.get("history_actor_email")).toBe(MENTOR);
  });

  it("maps DB Service 404 to 404 and 500 to 502 on delete", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    signedInAs(MENTOR);

    fetchStatus["DELETE /api/lms-student-document/401"] = 404;
    expect((await deleteReq("501", "?session=1")).status).toBe(404);

    fetchStatus["DELETE /api/lms-student-document/401"] = 500;
    expect((await deleteReq("501", "?session=1")).status).toBe(502);
    spy.mockRestore();
  });
});
