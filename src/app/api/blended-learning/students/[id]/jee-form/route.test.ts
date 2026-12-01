import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockClient } from "aws-sdk-client-mock";
import { EncryptCommand, KMSClient } from "@aws-sdk/client-kms";
import { routeParams } from "@/app/api/__test-utils__/api-test-helpers";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/db", () => ({ query: vi.fn(), withTransaction: vi.fn() }));

import { getServerSession } from "next-auth";
import { query, withTransaction } from "@/lib/db";
import { POST } from "./route";
import { __resetKmsClientForTesting } from "@/lib/exam-password-crypto";

const mockSession = vi.mocked(getServerSession);
const mockQuery = vi.mocked(query);
const mockWithTransaction = vi.mocked(withTransaction);
// KMS and the DB Service are the write's process boundaries (no S3 on save).
const kms = mockClient(KMSClient);

const MENTOR_A = "bl-mentor@example.org";
const ADMIN = "bl-admin@example.org";
const ADMIN_READ_ONLY = "bl-viewer@example.org";
const LMS_ADMIN = "lms-admin@example.org";
const MENTOR_READ_ONLY = "bl-mentor-read-only@example.org";
const TEACHER = "teacher@example.org";
// A team-lead Mentor (9004) who supervises Mentor 9002 (Student 601).
const SUPERVISOR = "bl-team-lead@example.org";

const PERMISSIONS: Record<string, { role: string; read_only: boolean; user_id: number }> = {
  [MENTOR_A]: { role: "blended_mentor", read_only: false, user_id: 9001 },
  [MENTOR_READ_ONLY]: { role: "blended_mentor", read_only: true, user_id: 9003 },
  [ADMIN]: { role: "blended_admin", read_only: false, user_id: 11 },
  [ADMIN_READ_ONLY]: { role: "blended_admin", read_only: true, user_id: 12 },
  [LMS_ADMIN]: { role: "admin", read_only: false, user_id: 13 },
  [TEACHER]: { role: "teacher", read_only: false, user_id: 40 },
  [SUPERVISOR]: { role: "blended_mentor", read_only: false, user_id: 9004 },
};
const SUPERVISIONS: Record<number, number[]> = { 9004: [9002] };
const MAPPINGS: Record<number, number> = { 501: 9001, 601: 9002 };
const JEE_EXAM_ID = 1;
const STORED_PASSWORD = "do-not-leak-7731";
const TYPED_PASSWORD = "fake-portal-pass-1";
const CIPHERTEXT = Buffer.from("kms-ciphertext-for-501").toString("base64");
const NVS_ONLY = new Set([502]);
const HISTORY_META = { history_source: "bl_jee_form", history_actor_email: MENTOR_A };

type ExamRecord = {
  id: number;
  exam_id: number;
  exam_name: string;
  exam_year: number | null;
  application_number: string;
  sessions_applied?: number[] | null;
  has_password?: boolean;
};
type Update = {
  id: number;
  status: string;
  application_number: string | null;
  reasons: string[] | null;
  details: string | null;
};

let examRecords: ExamRecord[];
let updates: Update[];
let sql: string[];
let txSql: string[];
let txWrites: { sql: string; params: unknown[] }[];
let txOutcomes: ("committed" | "rolled back")[];
let endedBeforeLock: Set<number>;
let insertError: Error | null;
let fetchCalls: { url: string; method: string; body: string | undefined }[];
let fetchStatus: Record<string, number>;
let storedCiphertext: string | null;
let dbServiceStoresCiphertext: boolean;
let legacyPlaintext: string | null;
let writtenNumber: string | null;
let writtenSessions: number[] | null;
let dbServiceClearsLegacy: boolean;

function matchesPermission(params?: unknown[]) {
  const email = String(params?.[0]).toLowerCase();
  const row = PERMISSIONS[email];
  return row ? [{ email, level: 1, school_codes: null, regions: null, program_ids: [], ...row }] : [];
}

async function fakeQuery(text: string, params?: unknown[]) {
  sql.push(text);
  if (text.includes("FROM user_permission") && !text.includes("FROM blended_learning_mentor_supervisions")) {
    return matchesPermission(params);
  }
  if (text.includes("FROM blended_learning_mentor_supervisions")) {
    return (SUPERVISIONS[Number(params?.[0])] ?? []).map((id) => ({ mentor_user_id: id }));
  }
  if (text.includes("FROM blended_learning_mentor_mentee_mappings")) {
    const mentor = MAPPINGS[Number(params?.[0])];
    return mentor ? [{ mentor_user_id: mentor }] : [];
  }
  if (text.includes("FROM exam WHERE name")) return params?.[0] === "JEE Mains" ? [{ id: JEE_EXAM_ID }] : [];
  if (text.includes("FROM student s")) return [{ nvs: NVS_ONLY.has(Number(params?.[0])), other: false }];
  if (text.includes("ser.student_id = ANY($1::bigint[]) AND ser.exam_id = $2")) {
    const [studentId] = params?.[0] as number[];
    const record = examRecords.find((row) => row.exam_id === JEE_EXAM_ID && row.exam_year === 2027);
    const number = writtenNumber ?? record?.application_number ?? null;
    const sessions = writtenSessions ?? record?.sessions_applied ?? null;
    if (!record && writtenNumber === null && !storedCiphertext) return [];
    return [
      {
        id: record?.id ?? 77,
        student_id: studentId,
        exam_id: JEE_EXAM_ID,
        exam_year: 2027,
        application_number: number,
        sessions_applied: sessions,
        ciphertext_saved: storedCiphertext !== null || Boolean(record?.has_password),
      },
    ];
  }
  if (text.includes("application_password_ciphertext = $4")) {
    const legacyCleared = !text.includes("ser.application_password IS NULL") || legacyPlaintext === null;
    return storedCiphertext === params?.[3] && legacyCleared ? [{ id: 77 }] : [];
  }
  if (text.includes("FROM student_exam_record")) return examRecords;
  if (text.includes("FROM blended_learning_jee_form_updates u")) {
    const [studentId] = params?.[0] as number[];
    return [...updates].reverse().map((update) => ({
      student_id: studentId,
      ...update,
      recorded_on: "2026-11-10",
      flag_raised: update.status === "not_filled",
    }));
  }
  if (text.includes("FROM blended_learning_action_items item")) {
    const [studentId] = params?.[0] as number[];
    const ticked = writesTo("UPDATE blended_learning_action_items").length > 0;
    return [{ student_id: studentId, id: 81, text: "JEE Form Filling (Reminder)", status: ticked ? "done" : "open" }];
  }
  if (text.includes("FROM student_exam_record_history h")) return [];
  if (text.includes("FROM lms_student_documents")) return [];
  return [];
}

function fakeClient() {
  return {
    query: vi.fn(async (text: string, params: unknown[] = []) => {
      txSql.push(text);
      if (text.includes("FROM student_exam_record")) return { rows: await fakeQuery(text, params) };
      sql.push(text);
      if (text.includes("pg_advisory_xact_lock")) return { rows: [] };
      if (text.includes("FROM blended_learning_mentor_mentee_mappings")) {
        const studentId = Number(params[0]);
        const mentor = endedBeforeLock.has(studentId) ? undefined : MAPPINGS[studentId];
        return { rows: mentor ? [{ mentor_user_id: mentor, program_id: 80, academic_year: "2026-2027" }] : [] };
      }
      if (text.includes("FROM blended_learning_jee_form_updates")) return { rows: updates.slice(-1) };
      txWrites.push({ sql: text, params });
      if (text.includes("INSERT INTO blended_learning_jee_form_updates")) {
        if (insertError) throw insertError;
        const update: Update = {
          id: 900 + updates.length,
          status: params[3] as string,
          application_number: params[4] as string | null,
          reasons: params[5] as string[] | null,
          details: params[6] as string | null,
        };
        updates.push(update);
        return { rows: [{ id: update.id }] };
      }
      return { rows: [] };
    }),
  };
}

function signedInAs(email: string | null) {
  mockSession.mockResolvedValue(email ? { user: { email }, expires: "2099-01-01" } : null);
}

function jeeRequest(studentId: string, fields: [string, string][]): Request {
  const boundary = "----jee-form-test";
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = fields.map(([name, value]) =>
    enc.encode(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`)
  );
  chunks.push(enc.encode(`--${boundary}--\r\n`));
  const body = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
  let offset = 0;
  for (const c of chunks) {
    body.set(c, offset);
    offset += c.byteLength;
  }
  return new Request(`http://localhost/api/blended-learning/students/${studentId}/jee-form`, {
    method: "POST",
    headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` },
    body: body as unknown as BodyInit,
  });
}

async function record(studentId: string, fields: [string, string][]) {
  const res = await POST(jeeRequest(studentId, fields), routeParams({ id: studentId }));
  const text = await res.text();
  return { status: res.status, text, body: JSON.parse(text) };
}

const FILLED_KEEP: [string, string][] = [
  ["status", "filled"],
  ["applicationNumber", " 270310000001 "],
  ["sessions", "1"],
];
const FILLED: [string, string][] = [...FILLED_KEEP, ["password", ` ${TYPED_PASSWORD} `]];
const NOT_FILLED: [string, string][] = [
  ["status", "not_filled"],
  ["reasons", "not_aware"],
  ["reasons", "certificate_not_available"],
  ["details", "  Will check with the school.  "],
];

function writesTo(table: string) {
  return txWrites.filter((write) => write.sql.includes(table));
}

beforeEach(() => {
  vi.clearAllMocks();
  examRecords = [];
  updates = [];
  sql = [];
  txSql = [];
  txWrites = [];
  txOutcomes = [];
  endedBeforeLock = new Set();
  insertError = null;
  fetchCalls = [];
  fetchStatus = {};
  storedCiphertext = null;
  dbServiceStoresCiphertext = true;
  legacyPlaintext = null;
  dbServiceClearsLegacy = true;
  writtenNumber = null;
  writtenSessions = null;
  mockQuery.mockImplementation(fakeQuery as typeof query);
  mockWithTransaction.mockImplementation(async (fn) => {
    try {
      const result = await fn(fakeClient() as never);
      txOutcomes.push("committed");
      return result;
    } catch (error) {
      txOutcomes.push("rolled back");
      throw error;
    }
  });
  kms.reset();
  __resetKmsClientForTesting();
  kms.on(EncryptCommand).resolves({ CiphertextBlob: Buffer.from(CIPHERTEXT, "base64") });
  vi.stubEnv("EXAM_PASSWORD_KMS_KEY_ID", "arn:aws:kms:ap-south-1:111122223333:key/test");
  vi.stubEnv("DB_SERVICE_URL", "http://db-service.test/api");
  vi.stubEnv("DB_SERVICE_TOKEN", "test-token");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const method = init.method ?? "GET";
      fetchCalls.push({ url, method, body: init.body as string | undefined });
      const status = fetchStatus[`${method} ${new URL(url).pathname}`] ?? (method === "POST" ? 201 : 200);
      const sent = init.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : {};
      if (status < 300 && dbServiceStoresCiphertext && typeof sent.application_password_ciphertext === "string") {
        storedCiphertext = sent.application_password_ciphertext;
      }
      if (status < 300 && dbServiceClearsLegacy && sent.application_password === null) legacyPlaintext = null;
      if (status < 300 && url.includes("student-exam-record") && typeof sent.application_number === "string") {
        writtenNumber = sent.application_number;
      }
      if (status < 300 && url.includes("student-exam-record") && Array.isArray(sent.sessions_applied)) {
        writtenSessions = sent.sessions_applied as number[];
      }
      const rec = {
        id: 77,
        student_id: 501,
        exam_id: JEE_EXAM_ID,
        application_number: "270310000001",
        application_password: STORED_PASSWORD,
        exam_year: 2027,
      };
      return new Response(JSON.stringify(rec), { status });
    })
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("POST /api/blended-learning/students/[id]/jee-form: who may record", () => {
  it("refuses a signed-out caller, other roles and read-only accounts, before reading the body", async () => {
    signedInAs(null);
    expect((await record("501", FILLED)).status).toBe(401);
    for (const email of [TEACHER, ADMIN_READ_ONLY, MENTOR_READ_ONLY]) {
      signedInAs(email);
      expect((await record("501", FILLED)).status).toBe(403);
    }
    expect(mockWithTransaction).not.toHaveBeenCalled();
    expect(fetchCalls).toEqual([]);
  });

  it("answers 404 for another Mentor's Student, an unmapped one or a malformed id, writing nothing", async () => {
    signedInAs(MENTOR_A);
    for (const id of ["601", "503", "abc"]) expect((await record(id, FILLED)).status).toBe(404);
    expect(fetchCalls).toEqual([]);
    expect(txWrites).toEqual([]);
  });

  it("answers 404 to a team lead for a supervised Mentor's Mentee: view only, writing nothing", async () => {
    signedInAs(SUPERVISOR);
    for (const fields of [FILLED, NOT_FILLED]) expect((await record("601", fields)).status).toBe(404);
    expect(mockWithTransaction).not.toHaveBeenCalled();
    expect(txWrites).toEqual([]);
    expect(fetchCalls).toEqual([]);
  });

  it("refuses (403) Blended Learning Admins and LMS admins: only the Mentor records the form", async () => {
    for (const email of [ADMIN, LMS_ADMIN]) {
      signedInAs(email);
      for (const id of ["501", "601"]) {
        for (const fields of [FILLED, FILLED_KEEP, NOT_FILLED]) {
          const res = await record(id, fields);
          expect(res.status).toBe(403);
          expect(res.body).toEqual({ error: "Forbidden" });
        }
      }
    }
    expect(mockWithTransaction).not.toHaveBeenCalled();
    expect(txWrites).toEqual([]);
    expect(fetchCalls).toEqual([]);
  });
});

describe("POST /api/blended-learning/students/[id]/jee-form: filled", () => {
  it("creates the JEE Mains 2027 record with history params, records the update with NULL confirmation_document_id, and ticks the reminder", async () => {
    signedInAs(MENTOR_A);
    const res = await record("501", FILLED);

    expect(res.status).toBe(201);
    expect(fetchCalls).toEqual([
      {
        url: "http://db-service.test/api/student-exam-record",
        method: "POST",
        body: JSON.stringify({
          student_id: 501,
          exam_id: JEE_EXAM_ID,
          exam_year: 2027,
          application_number: "270310000001",
          sessions_applied: [1],
          application_password: null,
          application_password_ciphertext: CIPHERTEXT,
          ...HISTORY_META,
        }),
      },
    ]);
    const [encrypt] = kms.commandCalls(EncryptCommand).map((call) => call.args[0].input);
    expect(new TextDecoder().decode(encrypt.Plaintext)).toBe(TYPED_PASSWORD);
    expect(encrypt.EncryptionContext).toEqual({ purpose: "student_exam_record.application_password", student_id: "501" });
    const [insert] = writesTo("INSERT INTO blended_learning_jee_form_updates");
    expect(insert.sql).toContain("VALUES ($1, $2, $3, $4, $5, NULL,");
    expect(insert.params.slice(0, 7)).toEqual([501, JEE_EXAM_ID, 2027, "filled", "270310000001", null, null]);
    const [tick] = writesTo("UPDATE blended_learning_action_items");
    expect(tick.sql).toMatch(/SET status = 'done', completed_by_jee_form_update_id = \$3/);
    expect(tick.params).toEqual([501, "jee_form_reminder", 900, MENTOR_A]);
    expect(writesTo("blended_learning_mentor_flags")).toEqual([]);
    expect(res.body.form.current).toMatchObject({ status: "filled", applicationNumber: "270310000001" });
    expect(res.body.form.passwordSaved).toBe(true);
    expect(res.body.form.sessionsApplied).toEqual([1]);
    expect(res.body.form.reminderItems).toEqual([{ id: 81, text: "JEE Form Filling (Reminder)", status: "done" }]);
  });

  it("updates the Student's existing JEE Mains 2027 record with history params", async () => {
    examRecords = [{ id: 77, exam_id: JEE_EXAM_ID, exam_name: "JEE Mains", exam_year: 2027, application_number: "111" }];
    signedInAs(MENTOR_A);

    expect((await record("501", FILLED)).status).toBe(201);
    expect(fetchCalls).toEqual([
      {
        url: "http://db-service.test/api/student-exam-record/77",
        method: "PATCH",
        body: JSON.stringify({
          application_number: "270310000001",
          sessions_applied: [1],
          application_password: null,
          application_password_ciphertext: CIPHERTEXT,
          ...HISTORY_META,
        }),
      },
    ]);
  });

  it("takes over a yearless JEE Mains record with history params: one record, now 2027", async () => {
    examRecords = [{ id: 55, exam_id: JEE_EXAM_ID, exam_name: "JEE Mains", exam_year: null, application_number: "240310000042" }];
    signedInAs(MENTOR_A);

    const res = await record("501", FILLED);
    expect(res.status).toBe(201);
    expect(fetchCalls.map((call) => [call.method, call.url, call.body])).toEqual([
      [
        "PATCH",
        "http://db-service.test/api/student-exam-record/55",
        JSON.stringify({
          application_number: "270310000001",
          exam_year: 2027,
          sessions_applied: [1],
          application_password: null,
          application_password_ciphertext: CIPHERTEXT,
          ...HISTORY_META,
        }),
      ],
    ]);
    expect(res.body.form.current).toMatchObject({ status: "filled", applicationNumber: "270310000001" });
    expect(res.body.form.passwordSaved).toBe(true);
  });

  describe("taking over an older JEE Mains record that holds a password", () => {
    const OLD_CIPHERTEXT = Buffer.from("kms-ciphertext-of-an-old-registration").toString("base64");

    beforeEach(() => {
      examRecords = [
        { id: 55, exam_id: JEE_EXAM_ID, exam_name: "JEE Mains", exam_year: 2026, application_number: "260310000042", sessions_applied: [2], has_password: true },
      ];
      storedCiphertext = OLD_CIPHERTEXT;
      signedInAs(MENTOR_A);
    });

    it("requires a password (422): the old registration's doesn't count, and nothing is written", async () => {
      const res = await record("501", FILLED_KEEP);
      expect(res.status).toBe(422);
      expect(res.body.fieldErrors).toEqual({ password: expect.any(String) });
      expect(fetchCalls).toEqual([]);
      expect(kms.commandCalls(EncryptCommand)).toEqual([]);
      expect(txWrites).toEqual([]);
      expect(txOutcomes).toEqual(["rolled back"]);
    });

    it("replaces the old ciphertext with the new one and sends history params on the takeover patch", async () => {
      const res = await record("501", FILLED);
      expect(res.status).toBe(201);
      expect(fetchCalls.map((call) => [call.method, call.url, call.body])).toEqual([
        [
          "PATCH",
          "http://db-service.test/api/student-exam-record/55",
          JSON.stringify({
            application_number: "270310000001",
            exam_year: 2027,
            sessions_applied: [1],
            application_password: null,
            application_password_ciphertext: CIPHERTEXT,
            ...HISTORY_META,
          }),
        ],
      ]);
      expect(storedCiphertext).toBe(CIPHERTEXT);
    });
  });

  it("saves the same Filled form again as no change (200), still ticking an open reminder by the latest update", async () => {
    signedInAs(MENTOR_A);
    expect((await record("501", FILLED)).status).toBe(201);
    txWrites = [];
    fetchCalls = [];
    examRecords = [
      { id: 77, exam_id: JEE_EXAM_ID, exam_name: "JEE Mains", exam_year: 2027, application_number: "270310000001", sessions_applied: [1], has_password: true },
    ];

    const again = await record("501", FILLED_KEEP);
    expect(again.status).toBe(200);
    expect(fetchCalls).toEqual([]);
    expect(writesTo("INSERT INTO blended_learning_jee_form_updates")).toEqual([]);
    const [tick] = writesTo("UPDATE blended_learning_action_items");
    expect(tick.params).toEqual([501, "jee_form_reminder", 900, MENTOR_A]);
  });

  describe("after the number was edited in the Exams tab", () => {
    const EDITED = "270310000099";
    const FILLED_EDITED: [string, string][] = [["status", "filled"], ["applicationNumber", EDITED], ["sessions", "1"]];

    async function filledThenEdited() {
      signedInAs(MENTOR_A);
      expect((await record("501", FILLED)).status).toBe(201);
      examRecords = [{ id: 77, exam_id: JEE_EXAM_ID, exam_name: "JEE Mains", exam_year: 2027, application_number: EDITED, sessions_applied: [1], has_password: true }];
      writtenNumber = null;
      txWrites = [];
      fetchCalls = [];
    }

    it("re-saving the number shown is no change (200) and still ticks", async () => {
      await filledThenEdited();
      const again = await record("501", FILLED_EDITED);
      expect(again.status).toBe(200);
      expect(fetchCalls).toEqual([]);
      expect(writesTo("INSERT INTO blended_learning_jee_form_updates")).toEqual([]);
    });

    it("saving the old number again patches the record back with history params and records a new update (201)", async () => {
      await filledThenEdited();
      const again = await record("501", FILLED_KEEP);
      expect(again.status).toBe(201);
      expect(fetchCalls.map((call) => [call.method, call.url, call.body])).toEqual([
        [
          "PATCH",
          "http://db-service.test/api/student-exam-record/77",
          JSON.stringify({ application_number: "270310000001", sessions_applied: [1], ...HISTORY_META }),
        ],
      ]);
      expect(again.body.form.current).toMatchObject({ id: 901, applicationNumber: "270310000001" });
    });
  });

  it("refuses (409) a number the Student holds on another exam, writing nothing", async () => {
    examRecords = [{ id: 60, exam_id: 7, exam_name: "JEE Advanced", exam_year: 2027, application_number: "270310000001" }];
    signedInAs(MENTOR_A);
    const res = await record("501", FILLED);

    expect(res.status).toBe(409);
    expect(res.body.fieldErrors).toEqual({
      applicationNumber: "This application number is already saved for JEE Advanced 2027.",
    });
    expect(fetchCalls).toEqual([]);
    expect(txOutcomes).toEqual(["rolled back"]);
  });

  it("records nothing (502) when the DB Service fails", async () => {
    fetchStatus["POST /api/student-exam-record"] = 500;
    signedInAs(MENTOR_A);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await record("501", FILLED);

    expect(res.status).toBe(502);
    expect(txWrites).toEqual([]);
    expect(txOutcomes).toEqual(["rolled back"]);
    expect(error.mock.calls).toEqual([["JEE form external write failed:", "DbServiceExamRecordStatusError"]]);
    error.mockRestore();
  });

  it("needs a password while the record has none, writing nothing", async () => {
    examRecords = [{ id: 77, exam_id: JEE_EXAM_ID, exam_name: "JEE Mains", exam_year: 2027, application_number: "111" }];
    signedInAs(MENTOR_A);
    for (const fields of [FILLED_KEEP, [...FILLED_KEEP, ["password", "   "]] as [string, string][]]) {
      const res = await record("501", fields);
      expect(res.status).toBe(422);
      expect(res.body.fieldErrors).toEqual({ password: "Enter the exam portal password." });
    }
    expect(fetchCalls).toEqual([]);
    expect(txOutcomes).toEqual(["rolled back", "rolled back"]);
  });

  it("replaces a saved password on its own with history params when the number is unchanged", async () => {
    examRecords = [
      { id: 77, exam_id: JEE_EXAM_ID, exam_name: "JEE Mains", exam_year: 2027, application_number: "270310000001", sessions_applied: [1], has_password: true },
    ];
    storedCiphertext = "b2xk";
    signedInAs(MENTOR_A);

    expect((await record("501", FILLED)).status).toBe(201);
    expect(fetchCalls.map((call) => [call.method, call.url, call.body])).toEqual([
      [
        "PATCH",
        "http://db-service.test/api/student-exam-record/77",
        JSON.stringify({
          application_password: null,
          application_password_ciphertext: CIPHERTEXT,
          ...HISTORY_META,
        }),
      ],
    ]);
  });

  it("clears a legacy plaintext with the new ciphertext, and confirms it is gone", async () => {
    examRecords = [
      { id: 77, exam_id: JEE_EXAM_ID, exam_name: "JEE Mains", exam_year: 2027, application_number: "270310000001", sessions_applied: [1] },
    ];
    legacyPlaintext = STORED_PASSWORD;
    signedInAs(MENTOR_A);

    const res = await record("501", FILLED);
    expect(res.status).toBe(201);
    expect(JSON.parse(fetchCalls[0].body!)).toEqual({
      application_password: null,
      application_password_ciphertext: CIPHERTEXT,
      ...HISTORY_META,
    });
    expect(legacyPlaintext).toBeNull();
  });

  it("refuses (403) a Filled save for a JNV NVS-only Student in EVERY case (with or without a password), while Not filled still works", async () => {
    MAPPINGS[502] = 9001;
    try {
      signedInAs(MENTOR_A);

      // Without a password and no saved password -> 403 (not 422!)
      const blankNoSaved = await record("502", FILLED_KEEP);
      expect(blankNoSaved.status).toBe(403);
      expect(blankNoSaved.body.error).toBe("Exam registrations are not collected for JNV NVS Students");

      // Without a password when a password IS saved -> 403
      examRecords = [{ id: 88, exam_id: JEE_EXAM_ID, exam_name: "JEE Mains", exam_year: 2027, application_number: "270310000001", sessions_applied: [1], has_password: true }];
      const blankWithSaved = await record("502", FILLED_KEEP);
      expect(blankWithSaved.status).toBe(403);
      expect(blankWithSaved.body.error).toBe("Exam registrations are not collected for JNV NVS Students");

      // With a typed password -> 403
      const typed = await record("502", FILLED);
      expect(typed.status).toBe(403);
      expect(typed.body.error).toBe("Exam registrations are not collected for JNV NVS Students");

      expect(kms.commandCalls(EncryptCommand)).toEqual([]);
      expect(fetchCalls).toEqual([]);
      expect(txWrites).toEqual([]);

      // Not filled still works for NVS-only Students
      const notFilled = await record("502", NOT_FILLED);
      expect(notFilled.status).toBe(201);
      expect(writesTo("INSERT INTO blended_learning_jee_form_updates")).toHaveLength(1);
    } finally {
      delete MAPPINGS[502];
    }
  });

  it("records nothing (502) when KMS fails, logging only the error's name", async () => {
    kms.on(EncryptCommand).rejects(Object.assign(new Error("arn:aws:kms:fake denied"), { name: "AccessDeniedException" }));
    signedInAs(MENTOR_A);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await record("501", FILLED);

    expect(res.status).toBe(502);
    expect(res.body.error).toBe("Couldn't save the password. Try again.");
    expect(fetchCalls).toEqual([]);
    expect(txWrites).toEqual([]);
    expect(error.mock.calls).toEqual([["JEE form password encryption failed:", "AccessDeniedException"]]);
    error.mockRestore();
  });

  it("records nothing (502) when the DB Service drops the ciphertext", async () => {
    dbServiceStoresCiphertext = false;
    signedInAs(MENTOR_A);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await record("501", FILLED);

    expect(res.status).toBe(502);
    expect(txWrites).toEqual([]);
    expect(txOutcomes).toEqual(["rolled back"]);
    expect(error.mock.calls).toEqual([["JEE form external write failed:", "CiphertextNotStored"]]);
    error.mockRestore();
  });

  it("needs an application number", async () => {
    signedInAs(MENTOR_A);
    const res = await record("501", [["status", "filled"], ["applicationNumber", "  "], ["sessions", "1"]]);
    expect(res.status).toBe(422);
    expect(res.body.fieldErrors).toEqual({ applicationNumber: "Enter the application number." });
  });
});

describe("POST /api/blended-learning/students/[id]/jee-form: sessions applied", () => {
  const SAVED = { id: 77, exam_id: JEE_EXAM_ID, exam_name: "JEE Mains", exam_year: 2027, application_number: "270310000001" };
  const withSessions = (...sessions: string[]): [string, string][] => [
    ["status", "filled"],
    ["applicationNumber", "270310000001"],
    ...sessions.map((session): [string, string] => ["sessions", session]),
  ];

  it("refuses Filled without a session or with an invalid session before any write (422)", async () => {
    signedInAs(MENTOR_A);
    const none = await record("501", [...withSessions(), ["password", TYPED_PASSWORD]]);
    expect(none.status).toBe(422);
    expect(none.body.fieldErrors).toEqual({
      sessions: "Choose the session the student applied for: Session 1, Session 2 or both.",
    });
    for (const bad of ["3", "0", "one", ""]) {
      const res = await record("501", [...withSessions(bad), ["password", TYPED_PASSWORD]]);
      expect(res.status).toBe(422);
      expect(res.body.fieldErrors).toEqual({ sessions: "Sessions applied for JEE Mains must be Session 1 or Session 2" });
    }
    expect(mockWithTransaction).not.toHaveBeenCalled();
  });

  it("counts a sessions-only change as a change, sending history params", async () => {
    signedInAs(MENTOR_A);
    expect((await record("501", [...withSessions("1"), ["password", TYPED_PASSWORD]])).status).toBe(201);
    examRecords = [{ ...SAVED, sessions_applied: [1], has_password: true }];
    writtenSessions = null;
    txWrites = [];
    fetchCalls = [];

    const again = await record("501", withSessions("1", "2"));
    expect(again.status).toBe(201);
    expect(fetchCalls.map((call) => [call.method, call.url, call.body])).toEqual([
      [
        "PATCH",
        "http://db-service.test/api/student-exam-record/77",
        JSON.stringify({ application_number: "270310000001", sessions_applied: [1, 2], ...HISTORY_META }),
      ],
    ]);
    expect(again.body.form.sessionsApplied).toEqual([1, 2]);
  });

  it("ignores sessions sent with Not filled", async () => {
    examRecords = [{ ...SAVED, sessions_applied: [2], has_password: true }];
    signedInAs(MENTOR_A);
    const res = await record("501", [...NOT_FILLED, ["sessions", "1"], ["sessions", "9"]]);
    expect(res.status).toBe(201);
    expect(fetchCalls).toEqual([]);
    expect(res.body.form.sessionsApplied).toEqual([2]);
  });
});

describe("POST /api/blended-learning/students/[id]/jee-form: not filled", () => {
  it("records the reasons and details and raises one flag, touching no exam record", async () => {
    signedInAs(MENTOR_A);
    const res = await record("501", NOT_FILLED);

    expect(res.status).toBe(201);
    expect(fetchCalls).toEqual([]);
    const [insert] = writesTo("INSERT INTO blended_learning_jee_form_updates");
    expect(insert.params.slice(3, 7)).toEqual([
      "not_filled",
      null,
      ["certificate_not_available", "not_aware"],
      "Will check with the school.",
    ]);
    const [flag] = writesTo("INSERT INTO blended_learning_mentor_flags");
    expect(flag.sql).toContain("'jee_form'");
    expect(res.body.form.current).toMatchObject({ status: "not_filled", flagRaised: true });
  });

  it("saves the same Not filled status again as no change (200)", async () => {
    signedInAs(MENTOR_A);
    expect((await record("501", NOT_FILLED)).status).toBe(201);
    const again = await record("501", NOT_FILLED);
    expect(again.status).toBe(200);
    expect(writesTo("INSERT INTO blended_learning_jee_form_updates")).toHaveLength(1);
  });
});

describe("POST /api/blended-learning/students/[id]/jee-form: races and security", () => {
  it("answers 404 when the Mapping ends before the lock, writing nothing", async () => {
    signedInAs(MENTOR_A);
    endedBeforeLock.add(501);
    for (const fields of [FILLED, NOT_FILLED]) {
      const res = await record("501", [...fields]);
      expect(res.status).toBe(404);
    }
    expect(kms.commandCalls(EncryptCommand)).toEqual([]);
    expect(fetchCalls).toEqual([]);
    expect(txOutcomes).toEqual(["rolled back", "rolled back"]);
  });

  it("maps a constraint on the update insert to 409", async () => {
    signedInAs(MENTOR_A);
    insertError = Object.assign(new Error("duplicate"), { code: "23505" });
    const res = await record("501", FILLED);
    expect(res.status).toBe(409);
    expect(txOutcomes).toEqual(["rolled back"]);
  });

  it("never reads or returns the password and returns the full JeeFormView shape", async () => {
    examRecords = [{ id: 77, exam_id: JEE_EXAM_ID, exam_name: "JEE Mains", exam_year: 2027, application_number: "111" }];
    signedInAs(MENTOR_A);
    const res = await record("501", FILLED);
    expect(res.status).toBe(201);
    expect(res.text).not.toContain(TYPED_PASSWORD);
    expect(res.text).not.toContain(STORED_PASSWORD);
    expect(res.text).not.toContain(CIPHERTEXT);
    expect(Object.keys(res.body.form).sort()).toEqual([
      "acknowledgements",
      "acknowledgementsAvailable",
      "current",
      "earlier",
      "history",
      "passwordSaved",
      "recordApplicationNumber",
      "recordExamYear",
      "recordId",
      "reminderItems",
      "sessionsApplied",
    ]);
  });
});
