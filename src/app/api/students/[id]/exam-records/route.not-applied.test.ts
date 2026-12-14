import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jsonRequest, routeParams } from "@/app/api/__test-utils__/api-test-helpers";
import { queueExamRecordsGate } from "@/app/api/__test-utils__/exam-records-gate";

// The Exams tab save against a Student whose `student_exam_record` rows
// include ones the Exam Data Tab marked not applied (db-service#915:
// `application_status: "not_applied"`, no number, per-session answers in
// `session_not_applied`). Runs the real reader and DB Service client: only the
// session, Postgres `query` and the DB Service (`fetch`) are faked, so each
// test sees the exact request the DB Service gets.

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/db", () => ({ query: vi.fn() }));
vi.mock("@/lib/exam-record-history", () => ({ tryListExamRecordHistory: vi.fn() }));
vi.mock("@/lib/exam-password-crypto", () => ({ encryptExamPassword: vi.fn() }));

import { getServerSession } from "next-auth";
import { query } from "@/lib/db";
import { tryListExamRecordHistory } from "@/lib/exam-record-history";
import { PUT } from "./route";

const mockSession = vi.mocked(getServerSession);
const mockQuery = vi.mocked(query);

type Row = {
  id: number;
  exam_id: number;
  exam_name: string;
  exam_year: number | null;
  application_number: string | null;
  sessions_applied: number[] | null;
  application_status: "applied" | "not_applied";
  session_not_applied: Record<string, { reason: string | null }> | null;
};

const EXAMS = [
  { id: 1, name: "JEE Mains" },
  { id: 2, name: "NEET" },
  { id: 4, name: "CUET" },
];
const HISTORY = { history_source: "exams_tab", history_actor_email: "admin@avantifellows.org" };

let rows: Row[];
let fetchCalls: { method: string; url: string; body: unknown }[];

// Postgres as the route reads it, keyed by the SQL text.
async function fakeQuery(text: string) {
  if (text.includes("FROM exam WHERE name")) return EXAMS;
  if (text.includes("FROM student_exam_record ser")) {
    const appliedOnly = text.includes("ser.application_status = 'applied'");
    return rows
      .filter((row) => !appliedOnly || row.application_status === "applied")
      .map((row) => ({ ...row, student_id: 7, has_password: false }));
  }
  return [];
}

beforeEach(() => {
  vi.clearAllMocks();
  mockQuery.mockReset();
  rows = [];
  fetchCalls = [];
  queueExamRecordsGate(mockSession, mockQuery);
  mockQuery.mockImplementation(fakeQuery as typeof query);
  vi.mocked(tryListExamRecordHistory).mockResolvedValue({
    entries: [],
    examNamesById: {},
    truncated: false,
    available: true,
  });
  vi.stubEnv("DB_SERVICE_URL", "http://db");
  vi.stubEnv("DB_SERVICE_TOKEN", "token");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      fetchCalls.push({
        method: init.method ?? "GET",
        url,
        body: init.body ? JSON.parse(init.body as string) : undefined,
      });
      return new Response(JSON.stringify({ id: 1 }), { status: init.method === "POST" ? 201 : 200 });
    }),
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function save(body: unknown) {
  return PUT(
    jsonRequest("http://test/api/students/7/exam-records", { method: "PUT", body }),
    routeParams({ id: "7" }),
  );
}

const NOT_APPLIED_CUET: Row = {
  id: 31,
  exam_id: 4,
  exam_name: "CUET",
  exam_year: 2027,
  application_number: null,
  sessions_applied: null,
  application_status: "not_applied",
  session_not_applied: null,
};

describe("PUT /api/students/[id]/exam-records with not-applied rows", () => {
  it("saves an added exam the Student has a not-applied row for by patching that row to applied: one PATCH, no POST", async () => {
    rows = [NOT_APPLIED_CUET];

    const res = await save({ exams: [{ exam_id: 4, exam_year: 2027, application_number: " CU-2027-118 " }] });

    expect(res.status).toBe(200);
    expect(fetchCalls).toEqual([
      {
        method: "PATCH",
        url: "http://db/student-exam-record/31",
        body: {
          student_id: 7,
          exam_id: 4,
          application_number: "CU-2027-118",
          sessions_applied: null,
          exam_year: 2027,
          application_status: "applied",
          session_not_applied: null,
          ...HISTORY,
        },
      },
    ]);
  });

  it("leaves another year's not-applied row alone: adding CUET 2026 creates a row, the 2027 entry and its reason stay", async () => {
    // A dual-enrolled Student: CUET 2027 marked Not applied on the Exam Data Tab.
    rows = [{ ...NOT_APPLIED_CUET, session_not_applied: null }];

    const res = await save({ exams: [{ exam_id: 4, exam_year: 2026, application_number: "CU-2026-7" }] });

    expect(res.status).toBe(200);
    expect(fetchCalls).toEqual([
      {
        method: "POST",
        url: "http://db/student-exam-record",
        body: {
          student_id: 7,
          exam_id: 4,
          application_number: "CU-2026-7",
          sessions_applied: null,
          exam_year: 2026,
          ...HISTORY,
        },
      },
    ]);
  });

  it("turns the not-applied row of the same year applied, not an older year's (db-service#915: same exam and year)", async () => {
    rows = [{ ...NOT_APPLIED_CUET, id: 29, exam_year: 2026 }, NOT_APPLIED_CUET];

    const res = await save({ exams: [{ exam_id: 4, exam_year: 2027, application_number: "CU-2027-118" }] });

    expect(res.status).toBe(200);
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0]).toMatchObject({
      method: "PATCH",
      url: "http://db/student-exam-record/31",
      body: { exam_year: 2027, application_status: "applied", application_number: "CU-2027-118" },
    });
  });

  it("turns a not-applied JEE Mains row applied for the added session, keeping the other session's answer", async () => {
    rows = [
      {
        id: 30,
        exam_id: 1,
        exam_name: "JEE Mains",
        exam_year: 2027,
        application_number: null,
        sessions_applied: null,
        application_status: "not_applied",
        session_not_applied: { "1": { reason: "Fee not paid" }, "2": { reason: null } },
      },
    ];

    const res = await save({
      exams: [{ exam_id: 1, exam_year: 2027, application_number: "JEE-2027-55", sessions_applied: [2] }],
    });

    expect(res.status).toBe(200);
    expect(fetchCalls).toEqual([
      {
        method: "PATCH",
        url: "http://db/student-exam-record/30",
        body: {
          student_id: 7,
          exam_id: 1,
          application_number: "JEE-2027-55",
          sessions_applied: [2],
          exam_year: 2027,
          application_status: "applied",
          session_not_applied: { "1": { reason: "Fee not paid" } },
          ...HISTORY,
        },
      },
    ]);
  });

  describe("an applied JEE Mains row whose other session is marked not applied", () => {
    beforeEach(() => {
      rows = [
        {
          id: 30,
          exam_id: 1,
          exam_name: "JEE Mains",
          exam_year: 2027,
          application_number: "JEE-2027-55",
          sessions_applied: [1],
          application_status: "applied",
          session_not_applied: { "2": { reason: "Exam centre too far" } },
        },
      ];
    });

    it("adding that session sends the map without it, as null once empty", async () => {
      const res = await save({
        exams: [{ exam_id: 1, exam_year: 2027, application_number: "JEE-2027-55", sessions_applied: [1, 2] }],
      });

      expect(res.status).toBe(200);
      expect(fetchCalls).toEqual([
        {
          method: "PATCH",
          url: "http://db/student-exam-record/30",
          body: {
            student_id: 7,
            exam_id: 1,
            application_number: "JEE-2027-55",
            sessions_applied: [1, 2],
            exam_year: 2027,
            application_status: "applied",
            session_not_applied: null,
            ...HISTORY,
          },
        },
      ]);
    });

    it("an unchanged save makes no DB Service call", async () => {
      const res = await save({
        exams: [{ exam_id: 1, exam_year: 2027, application_number: "JEE-2027-55", sessions_applied: [1] }],
      });

      expect(res.status).toBe(200);
      expect(fetchCalls).toEqual([]);
    });

    it("a number change that keeps the sessions sends what it sent before, without the new keys", async () => {
      const res = await save({
        exams: [{ exam_id: 1, exam_year: 2027, application_number: "JEE-2027-56", sessions_applied: [1] }],
      });

      expect(res.status).toBe(200);
      expect(fetchCalls).toEqual([
        {
          method: "PATCH",
          url: "http://db/student-exam-record/30",
          body: {
            student_id: 7,
            exam_id: 1,
            application_number: "JEE-2027-56",
            sessions_applied: [1],
            exam_year: 2027,
            ...HISTORY,
          },
        },
      ]);
    });
  });

  it("still refuses a number another applied exam holds; a not-applied row holds none", async () => {
    rows = [
      NOT_APPLIED_CUET,
      {
        id: 20,
        exam_id: 2,
        exam_name: "NEET",
        exam_year: 2027,
        application_number: "N-2027-9",
        sessions_applied: null,
        application_status: "applied",
        session_not_applied: null,
      },
    ];

    const res = await save({ exams: [{ exam_id: 4, exam_year: 2027, application_number: "n-2027-9" }] });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Application number n-2027-9 is already recorded for NEET" });
    expect(fetchCalls).toEqual([]);
  });

  it("never removes a not-applied row: the tab can only remove the rows it shows", async () => {
    rows = [NOT_APPLIED_CUET];

    const res = await save({ exams: [], removed_record_ids: [31] });

    expect(res.status).toBe(200);
    expect(fetchCalls).toEqual([]);
  });
});
