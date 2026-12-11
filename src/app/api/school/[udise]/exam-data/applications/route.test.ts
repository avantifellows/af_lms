import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// The Exam Data Tab write route (#613, slice #637) through the real gate,
// permission layer, NVS exam list reader, rules, save and DB Service client:
// only the session, the Postgres boundary (`query` and the transaction's
// client) and global `fetch` (the DB Service) are stubbed. Expected requests
// and answers are written by hand from the PRD (§2, §4, §5), never recomputed.
const { mockQuery, mockWithTransaction, mockGetServerSession } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockWithTransaction: vi.fn(),
  mockGetServerSession: vi.fn(),
}));
vi.mock("next-auth", () => ({ getServerSession: mockGetServerSession }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/db", () => ({ query: mockQuery, withTransaction: mockWithTransaction }));

import { POST } from "./route";

const email = "recorder@avantifellows.org";
const mockFetch = vi.fn();

const jnvSchool = {
  id: "9",
  code: "JNV001",
  name: "JNV Test",
  region: "South",
  af_school_category: "JNV",
};

// One row of the year's NVS exam list as Postgres returns it (bigint ids as text).
const configRow = (overrides: Record<string, unknown>) => ({
  id: "3",
  exam_id: "12",
  exam_name: "NEET",
  exam_session: null,
  exam_preparing_for: null,
  opens_on: null,
  closes_on: null,
  visible: true,
  to_record_off: false,
  ...overrides,
});

// The year's list; today is 10 Dec 2026 (IST). `exam_id` is the `exam` row:
// both JEE Mains sessions share exam 11.
const examList = () => [
  configRow({ id: "1", exam_id: "11", exam_name: "JEE Mains", exam_session: 1, opens_on: "2026-11-01", closes_on: "2026-11-30" }),
  configRow({ id: "2", exam_id: "11", exam_name: "JEE Mains", exam_session: 2, opens_on: "2026-12-01", closes_on: "2026-12-31" }),
  // Open now.
  configRow({ id: "3", exam_id: "12", exam_name: "NEET", opens_on: "2026-12-01", closes_on: "2026-12-31" }),
  // No dates.
  configRow({ id: "4", exam_id: "13", exam_name: "CUET" }),
  // Closed two years ago and switched out of To record.
  configRow({ id: "5", exam_id: "14", exam_name: "CLAT", opens_on: "2024-10-01", closes_on: "2024-10-31", to_record_off: true }),
  // Hidden, though its window is open.
  configRow({ id: "6", exam_id: "15", exam_name: "NDA", opens_on: "2026-11-01", closes_on: "2026-12-31", visible: false }),
  // Only one date set.
  configRow({ id: "7", exam_id: "16", exam_name: "JEE Advanced", opens_on: "2026-12-01", closes_on: null }),
  // Closed last month, still in To record.
  configRow({ id: "8", exam_id: "17", exam_name: "KCET", opens_on: "2026-11-01", closes_on: "2026-11-30" }),
  // Opens tomorrow.
  configRow({ id: "9", exam_id: "18", exam_name: "CA", opens_on: "2026-12-11", closes_on: "2027-01-31" }),
  // Opens today.
  configRow({ id: "10", exam_id: "19", exam_name: "WBJEE", opens_on: "2026-12-10", closes_on: "2027-01-31" }),
];

// One School roster row as Postgres returns it: a Grade 12 Student in a
// current JNV NVS batch unless overridden.
const rosterRow = (id: number, overrides: Record<string, unknown> = {}) => ({
  group_user_id: `gu-${id}`,
  user_id: `u-${id}`,
  student_pk_id: String(id),
  first_name: "Asha",
  last_name: "Patel",
  gender: "Female",
  student_id: "2401001",
  pen_number: null,
  apaar_id: "111122223333",
  category: null,
  stream: null,
  status: "active",
  grade: 12,
  program_name: "JNV NVS",
  program_id: 64,
  student_program_ids: [64],
  ...overrides,
});

const EXAM_NAMES: Record<number, string> = { 11: "JEE Mains", 12: "NEET", 13: "CUET", 14: "CLAT", 15: "NDA", 16: "JEE Advanced", 17: "KCET", 18: "CA", 19: "WBJEE" };

// One `student_exam_record` row as Postgres returns it.
const examRecord = (id: number, studentId: number, examId: number, overrides: Record<string, unknown> = {}) => ({
  id: String(id),
  student_id: String(studentId),
  exam_id: String(examId),
  exam_name: EXAM_NAMES[examId],
  exam_year: 2027 as number | null,
  application_status: "applied",
  application_number: null as string | null,
  not_applied_reason: null as string | null,
  sessions_applied: null as number[] | null,
  session_not_applied: null,
  ...overrides,
});

let permissionRow: Record<string, unknown> | null;
let school: Record<string, unknown> | null;
let examRows: Record<string, unknown>[];
/** The roster of School 9 (JNV001); any other School id reads an empty roster. */
let rosterRows: Record<string, unknown>[];
/** Every `student_exam_record` row in the database. */
let examRecordRows: Array<ReturnType<typeof examRecord>>;
/** What happened inside the save's transaction, in order. */
let events: string[];

function row(role: string, overrides: Record<string, unknown> = {}) {
  return {
    email,
    level: 1,
    role,
    school_codes: ["JNV001"],
    regions: null,
    program_ids: [1, 2, 64],
    read_only: false,
    user_id: 777,
    ...overrides,
  };
}

const isExamListRead = (sql: string) => sql.includes("lms_nvs_exam_config");
const isRosterRead = (sql: string) => sql.includes("FROM group_user gu") && sql.includes("g.child_id = $1");
const isExamRecordRead = (sql: string) => sql.includes("FROM student_exam_record");
const byId = (a: { id: string }, b: { id: string }) => Number(a.id) - Number(b.id);

/** The stub database: answers each read the way Postgres would for the rows above. */
async function database(sql: string, params: unknown[] = []) {
  if (sql.includes("FROM user_permission")) return permissionRow ? [permissionRow] : [];
  if (sql.includes("FROM school WHERE")) return school ? [school] : [];
  if (isExamListRead(sql)) return examRows;
  if (isRosterRead(sql)) return String(params[0]) === "9" ? rosterRows : [];
  if (isExamRecordRead(sql)) {
    if (Array.isArray(params[0])) {
      // The loader's read: these Students, this exam year, these exams, oldest first.
      const [studentIds, examYear, examIds] = params as [number[], number, number[]];
      return examRecordRows
        .filter(
          (record) =>
            studentIds.map(Number).includes(Number(record.student_id)) &&
            Number(record.exam_year) === Number(examYear) &&
            examIds.map(Number).includes(Number(record.exam_id)),
        )
        .sort(byId);
    }
    // The save's read: every row of one Student, any exam, any year.
    return examRecordRows.filter((record) => Number(record.student_id) === Number(params[0])).sort(byId);
  }
  return [];
}

/** The transaction's client, answering from the same stub database. */
const transactionClient = {
  query: async (sql: string, params: unknown[] = []) => {
    if (sql.includes("pg_advisory_xact_lock")) {
      events.push(`lock ${sql} ${JSON.stringify(params)}`);
      return { rows: [] };
    }
    if (isExamRecordRead(sql)) events.push("read the Student's rows");
    return { rows: await database(sql, params) };
  },
};

async function post(body: unknown, udise = "JNV001") {
  const request = new NextRequest(`http://localhost/api/school/${udise}/exam-data/applications`, {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return POST(request, { params: Promise.resolve({ udise }) });
}

/** Every request the DB Service received: method, URL and parsed JSON body (null when none). */
const dbServiceRequests = () =>
  mockFetch.mock.calls.map(([url, init]) => ({
    method: init?.method,
    url: String(url),
    body: init?.body == null ? null : JSON.parse(String(init.body)),
  }));

const HISTORY = { history_source: "nvs_exam_data", history_actor_email: email };

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  // 10 Dec 2026, 12:00 noon IST.
  vi.setSystemTime(new Date("2026-12-10T06:30:00.000Z"));
  vi.stubEnv("DB_SERVICE_URL", "https://db.test/api");
  vi.stubEnv("DB_SERVICE_TOKEN", "test-token");
  vi.stubGlobal("fetch", mockFetch);
  school = jnvSchool;
  examRows = examList();
  rosterRows = [rosterRow(101)];
  examRecordRows = [];
  events = [];
  permissionRow = row("pmu_govt_school_user");
  mockGetServerSession.mockResolvedValue({ user: { email } });
  mockQuery.mockImplementation(database);
  // As withTransaction does: COMMIT after the callback, ROLLBACK when it throws.
  mockWithTransaction.mockImplementation(async (fn: (client: typeof transactionClient) => Promise<unknown>) => {
    try {
      const result = await fn(transactionClient);
      events.push("commit");
      return result;
    } catch (error) {
      events.push("rollback");
      throw error;
    }
  });
  mockFetch.mockImplementation(async () => {
    events.push("DB Service call");
    return new Response("{}", { status: 200 });
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("POST /api/school/[udise]/exam-data/applications — one save, at most one DB Service call", () => {
  it("Not applied with a reason, no row: creates a not_applied row for exam year 2027 and answers the Student's entries read fresh", async () => {
    mockFetch.mockImplementation(async () => {
      examRecordRows = [examRecord(900, 101, 12, { application_status: "not_applied", not_applied_reason: "Fee not paid" })];
      return new Response("{}", { status: 201 });
    });

    const response = await post({ studentId: 101, examId: 3, status: "not_applied", reason: "Fee not paid" });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      student: {
        id: 101,
        applications: { 3: { status: "not_applied", applicationNumber: null, reason: "Fee not paid" } },
        sharedNumbers: {},
      },
    });
    expect(dbServiceRequests()).toEqual([
      {
        method: "POST",
        url: "https://db.test/api/student-exam-record",
        body: {
          student_id: 101,
          exam_id: 12,
          exam_year: 2027,
          application_status: "not_applied",
          not_applied_reason: "Fee not paid",
          ...HISTORY,
        },
      },
    ]);
  });

  it("Applied with a number, no row: creates an applied row with the trimmed number for exam year 2027", async () => {
    mockFetch.mockImplementation(async () => {
      examRecordRows = [examRecord(900, 101, 12, { application_number: "NEET-777" })];
      return new Response("{}", { status: 201 });
    });

    const response = await post({ studentId: 101, examId: 3, status: "applied", applicationNumber: "  NEET-777 " });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      student: {
        id: 101,
        applications: { 3: { status: "applied", applicationNumber: "NEET-777", reason: null } },
        sharedNumbers: {},
      },
    });
    expect(dbServiceRequests()).toEqual([
      {
        method: "POST",
        url: "https://db.test/api/student-exam-record",
        body: {
          student_id: 101,
          exam_id: 12,
          exam_year: 2027,
          application_status: "applied",
          application_number: "NEET-777",
          ...HISTORY,
        },
      },
    ]);
  });

  it.each([
    ["a not_applied row", { application_status: "not_applied", not_applied_reason: "Fee not paid" }],
    ["an applied row holding another number", { application_number: "NEET-111" }],
  ])("Applied with a number, %s exists: patches that row to applied with the number", async (_label, stored) => {
    examRecordRows = [examRecord(501, 101, 12, stored)];

    const response = await post({ studentId: 101, examId: 3, status: "applied", applicationNumber: "NEET-777" });

    expect(response.status).toBe(200);
    expect(dbServiceRequests()).toEqual([
      {
        method: "PATCH",
        url: "https://db.test/api/student-exam-record/501",
        body: { application_status: "applied", application_number: "NEET-777", ...HISTORY },
      },
    ]);
  });

  it.each([
    ["an applied row", { application_number: "NEET-111" }, { reason: "  Fee not paid " }, "Fee not paid"],
    ["an applied row, no reason given", { application_number: "NEET-111" }, {}, null],
    ["a not_applied row with another reason", { application_status: "not_applied", not_applied_reason: "Unwell" }, { reason: "Fee not paid" }, "Fee not paid"],
    ["a not_applied row whose reason is blanked", { application_status: "not_applied", not_applied_reason: "Unwell" }, { reason: "   " }, null],
  ])("Not applied, %s exists: patches that row to not_applied with the reason", async (_label, stored, sent, reason) => {
    examRecordRows = [examRecord(501, 101, 12, stored)];

    const response = await post({ studentId: 101, examId: 3, status: "not_applied", ...sent });

    expect(response.status).toBe(200);
    expect(dbServiceRequests()).toEqual([
      {
        method: "PATCH",
        url: "https://db.test/api/student-exam-record/501",
        body: { application_status: "not_applied", not_applied_reason: reason, ...HISTORY },
      },
    ]);
  });

  it("Not applied without a reason, no row: creates the not_applied row with a null reason", async () => {
    const response = await post({ studentId: 101, examId: 3, status: "not_applied" });

    expect(response.status).toBe(200);
    expect(dbServiceRequests()).toEqual([
      {
        method: "POST",
        url: "https://db.test/api/student-exam-record",
        body: { student_id: 101, exam_id: 12, exam_year: 2027, application_status: "not_applied", not_applied_reason: null, ...HISTORY },
      },
    ]);
  });

  it.each([
    ["an applied row", { application_number: "NEET-111" }],
    ["a not_applied row", { application_status: "not_applied", not_applied_reason: "Unwell" }],
  ])("Not recorded, %s exists: deletes that row, with the history fields on the URL", async (_label, stored) => {
    examRecordRows = [examRecord(501, 101, 12, stored)];
    mockFetch.mockImplementation(async () => {
      examRecordRows = [];
      return new Response(null, { status: 204 });
    });

    const response = await post({ studentId: 101, examId: 3, status: "not_recorded" });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ student: { id: 101, applications: {}, sharedNumbers: {} } });
    expect(dbServiceRequests()).toEqual([
      {
        method: "DELETE",
        url: "https://db.test/api/student-exam-record/501?history_source=nvs_exam_data&history_actor_email=recorder%40avantifellows.org",
        body: null,
      },
    ]);
  });

  it("Not recorded, no row: sends nothing", async () => {
    // A row for another exam and a row of an earlier year are not this exam's row.
    examRecordRows = [
      examRecord(400, 101, 12, { exam_year: 2026, application_number: "NEET-OLD" }),
      examRecord(401, 101, 17, { application_number: "KCET-1" }),
    ];

    const response = await post({ studentId: 101, examId: 3, status: "not_recorded" });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      student: { id: 101, applications: { 8: { status: "applied", applicationNumber: "KCET-1", reason: null } }, sharedNumbers: {} },
    });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("resolves the row itself: the Student's oldest applied row for the exam in 2027, else their oldest", async () => {
    examRecordRows = [
      examRecord(500, 101, 12, { exam_year: 2026, application_number: "NEET-OLD" }),
      examRecord(501, 101, 12, { application_status: "not_applied" }),
      examRecord(502, 101, 12, { application_number: "NEET-A" }),
      examRecord(503, 101, 12, { application_number: "NEET-B" }),
      examRecord(504, 202, 12, { application_number: "NEET-OTHER-STUDENT" }),
    ];

    // A row id from the client is ignored.
    await post({ studentId: 101, examId: 3, status: "not_recorded", recordId: 503, id: 503 });
    examRecordRows = [
      examRecord(500, 101, 12, { exam_year: 2026, application_number: "NEET-OLD" }),
      examRecord(601, 101, 12, { application_status: "not_applied" }),
      examRecord(602, 101, 12, { application_status: "not_applied" }),
    ];
    await post({ studentId: 101, examId: 3, status: "not_recorded" });

    expect(dbServiceRequests().map(({ method, url }) => `${method} ${url.split("?")[0]}`)).toEqual([
      "DELETE https://db.test/api/student-exam-record/502",
      "DELETE https://db.test/api/student-exam-record/601",
    ]);
  });

  it("an earlier year's row of the same exam is not the row: a first 2027 entry is created", async () => {
    examRecordRows = [examRecord(500, 101, 12, { exam_year: 2026, application_number: "NEET-OLD" })];

    await post({ studentId: 101, examId: 3, status: "not_applied" });

    expect(dbServiceRequests().map(({ method, url }) => `${method} ${url}`)).toEqual(["POST https://db.test/api/student-exam-record"]);
  });

  it("reads the Student's rows and calls the DB Service inside one transaction holding this feature's lock for the Student", async () => {
    examRecordRows = [examRecord(501, 101, 12, { application_number: "NEET-111" })];

    await post({ studentId: 101, examId: 3, status: "not_applied" });

    expect(events).toEqual([
      'lock SELECT pg_advisory_xact_lock(hashtextextended($1, 0)) ["nvs_exam_data:101"]',
      "read the Student's rows",
      "DB Service call",
      "commit",
    ]);
  });

  it.each([
    ["admin", row("admin", { level: 3, school_codes: null })],
    ["pmu_manager", row("pmu_manager")],
  ])("records for %s too, under their own email", async (_role, permission) => {
    permissionRow = permission;

    const response = await post({ studentId: 101, examId: 3, status: "not_applied" });

    expect(response.status).toBe(200);
    expect(dbServiceRequests()[0].body).toMatchObject(HISTORY);
  });
});

const notApplied = { studentId: 101, examId: 3, status: "not_applied" };

/** No data read past the gate, no transaction, no DB Service call. */
function expectNothingReadOrWritten() {
  const sqls = mockQuery.mock.calls.map(([sql]) => String(sql));
  expect(sqls.filter((sql) => isExamListRead(sql) || isRosterRead(sql) || isExamRecordRead(sql))).toEqual([]);
  expect(mockWithTransaction).not.toHaveBeenCalled();
  expect(mockFetch).not.toHaveBeenCalled();
}

describe("POST /api/school/[udise]/exam-data/applications — gate", () => {
  it("answers 401 when signed out, before any read", async () => {
    mockGetServerSession.mockResolvedValue(null);

    const response = await post(notApplied);

    expect(response.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("answers 404 for an unknown School", async () => {
    school = null;

    const response = await post(notApplied, "NOPE");

    expect(response.status).toBe(404);
    expectNothingReadOrWritten();
  });

  it.each([
    ["a teacher", row("teacher")],
    ["a program_manager", row("program_manager")],
    ["a pmu_govt_school_user of another School", row("pmu_govt_school_user", { school_codes: ["JNV999"] })],
    ["a pmu_manager outside their Schools", row("pmu_manager", { school_codes: ["JNV999"] })],
    ["a read-only admin", row("admin", { level: 3, school_codes: null, read_only: true })],
    ["a read-only pmu_manager", row("pmu_manager", { read_only: true })],
    ["a read-only pmu_govt_school_user", row("pmu_govt_school_user", { read_only: true })],
  ])("refuses %s with 403 and saves nothing", async (_label, permission) => {
    permissionRow = permission;

    const response = await post(notApplied);

    expect(response.status).toBe(403);
    expectNothingReadOrWritten();
  });

  it("refuses an admin with 403 at a non-JNV School", async () => {
    permissionRow = row("admin", { level: 3, school_codes: null });
    school = { ...jnvSchool, af_school_category: "Punjab CoE" };

    const response = await post(notApplied);

    expect(response.status).toBe(403);
    expectNothingReadOrWritten();
  });
});

describe("POST /api/school/[udise]/exam-data/applications — refusals", () => {
  it.each([
    ["a body that is not JSON", "{not json"],
    ["a body that is not an object", [notApplied]],
    ["no studentId", { examId: 3, status: "not_applied" }],
    ["a studentId that is not a whole number", { ...notApplied, studentId: "101" }],
    ["a negative examId", { ...notApplied, examId: -3 }],
    ["no status", { studentId: 101, examId: 3 }],
    ["an unknown status", { ...notApplied, status: "registered" }],
    ["an application number that is not text", { studentId: 101, examId: 3, status: "applied", applicationNumber: 777 }],
    ["a reason that is not text", { ...notApplied, reason: { text: "Fee" } }],
  ])("answers 400 for %s", async (_label, body) => {
    const response = await post(body);

    expect(response.status).toBe(400);
    expect(mockWithTransaction).not.toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([
    ["a Student of another School", 999],
    ["a Grade 11 Student of this School", 102],
    ["a Student who dropped out", 103],
    ["a Student outside the JNV NVS program", 104],
  ])("answers 404 for %s", async (_label, studentId) => {
    rosterRows = [
      rosterRow(101),
      rosterRow(102, { grade: 11 }),
      rosterRow(103, { status: "dropout" }),
      rosterRow(104, { program_name: "CoE", program_id: 1, student_program_ids: [1] }),
    ];

    const response = await post({ ...notApplied, studentId });

    expect(response.status).toBe(404);
    expect(mockWithTransaction).not.toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([
    ["an exam that is not on the year's list", 77],
    ["a hidden NVS Exam, though its window is open", 6],
  ])("answers 404 for %s", async (_label, examId) => {
    const response = await post({ ...notApplied, examId });

    expect(response.status).toBe(404);
    expect(mockWithTransaction).not.toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([
    ["opens tomorrow", 9],
    ["has no dates", 4],
    ["has only one date set", 7],
  ])("answers 409 not_open for an exam that %s", async (_label, examId) => {
    const response = await post({ ...notApplied, examId });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "not_open" });
    expect(mockWithTransaction).not.toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([
    ["opens today", 10, 19],
    ["closed last month and is still in To record", 8, 17],
    ["closed two years ago and is out of To record", 5, 14],
  ])("records for an exam that %s", async (_label, examId, examRowId) => {
    const response = await post({ ...notApplied, examId });

    expect(response.status).toBe(200);
    expect(dbServiceRequests().map(({ method, body }) => [method, body.exam_id])).toEqual([["POST", examRowId]]);
  });

  // Temporary, until #638 records JEE Mains by session.
  it.each([
    ["JEE Mains Session 1", 1],
    ["JEE Mains Session 2", 2],
  ])("answers a temporary 409 for %s: exams with a session cannot be recorded yet", async (_label, examId) => {
    const response = await post({ studentId: 101, examId, status: "applied", applicationNumber: "JEE-1" });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: "Exams with sessions cannot be recorded here yet",
      code: "session_exams_not_yet_recordable",
    });
    expect(mockWithTransaction).not.toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([
    ["Applied without a number", { status: "applied" }],
    ["Applied with a blank number", { status: "applied", applicationNumber: "   " }],
    ["a number of 256 characters after trimming", { status: "applied", applicationNumber: ` ${"7".repeat(256)} ` }],
    ["a reason of 1001 characters", { status: "not_applied", reason: "r".repeat(1001) }],
  ])("answers 422 for %s", async (_label, fields) => {
    const response = await post({ studentId: 101, examId: 3, ...fields });

    expect(response.status).toBe(422);
    expect(mockWithTransaction).not.toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("accepts a number of 255 characters once trimmed and a reason of 1000", async () => {
    const number = await post({ studentId: 101, examId: 3, status: "applied", applicationNumber: ` ${"7".repeat(255)} ` });
    const reason = await post({ studentId: 101, examId: 8, status: "not_applied", reason: "r".repeat(1000) });

    expect([number.status, reason.status]).toEqual([200, 200]);
    expect(dbServiceRequests().map(({ body }) => (body.application_number ?? body.not_applied_reason).length)).toEqual([255, 1000]);
  });
});

describe("POST /api/school/[udise]/exam-data/applications — duplicate application number", () => {
  it.each([
    ["another exam", examRecord(401, 101, 17, { application_number: "AB-777" }), "KCET"],
    ["a hidden NVS Exam", examRecord(401, 101, 15, { application_number: "AB-777" }), "NDA"],
    ["an exam that is not an NVS Exam", { ...examRecord(401, 101, 50, { application_number: "AB-777" }), exam_name: "BITSAT" }, "BITSAT"],
    ["the same exam in another year", examRecord(401, 101, 12, { exam_year: 2026, application_number: "AB-777" }), "NEET 2026"],
    ["another exam in another year", examRecord(401, 101, 17, { exam_year: 2025, application_number: "AB-777" }), "KCET 2025"],
    ["another exam, in different case", examRecord(401, 101, 17, { application_number: "ab-777" }), "KCET"],
    ["another exam, with spaces around it", examRecord(401, 101, 17, { application_number: "  AB-777 " }), "KCET"],
    ["one session of JEE Mains", examRecord(401, 101, 11, { application_number: "AB-777", sessions_applied: [2] }), "JEE Mains Session 2"],
    ["both sessions of JEE Mains", examRecord(401, 101, 11, { application_number: "AB-777", sessions_applied: [1, 2] }), "JEE Mains"],
  ])("answers 409 with usedFor when the number is on %s, without calling the DB Service", async (_label, other, usedFor) => {
    examRecordRows = [other];

    const response = await post({ studentId: 101, examId: 3, status: "applied", applicationNumber: " AB-777 " });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "duplicate_application_number", usedFor });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("refuses a number another row holds when this exam's row exists too", async () => {
    examRecordRows = [
      examRecord(401, 101, 17, { application_number: "AB-777" }),
      examRecord(501, 101, 12, { application_status: "not_applied" }),
    ];

    const response = await post({ studentId: 101, examId: 3, status: "applied", applicationNumber: "ab-777" });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "duplicate_application_number", usedFor: "KCET" });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("lets two Students share a number", async () => {
    examRecordRows = [examRecord(401, 202, 12, { application_number: "AB-777" })];

    const response = await post({ studentId: 101, examId: 3, status: "applied", applicationNumber: "AB-777" });

    expect(response.status).toBe(200);
    expect(dbServiceRequests().map(({ method }) => method)).toEqual(["POST"]);
  });

  it("lets this exam's own row change the case of its number", async () => {
    examRecordRows = [examRecord(501, 101, 12, { application_number: "ab-777" })];

    const response = await post({ studentId: 101, examId: 3, status: "applied", applicationNumber: "AB-777" });

    expect(response.status).toBe(200);
    expect(dbServiceRequests()).toEqual([
      {
        method: "PATCH",
        url: "https://db.test/api/student-exam-record/501",
        body: { application_status: "applied", application_number: "AB-777", ...HISTORY },
      },
    ]);
  });
});

describe("POST /api/school/[udise]/exam-data/applications — a save equal to what is stored", () => {
  it.each([
    ["Applied with the stored number", { application_number: "NEET-111" }, { status: "applied", applicationNumber: " NEET-111 " }],
    ["Not applied with the stored reason", { application_status: "not_applied", not_applied_reason: "Fee not paid" }, { status: "not_applied", reason: "Fee not paid " }],
    ["Not applied with no reason, none stored", { application_status: "not_applied" }, { status: "not_applied" }],
    ["Not applied with a blank reason, none stored", { application_status: "not_applied" }, { status: "not_applied", reason: " " }],
  ])("%s makes no DB Service call and answers the stored entry", async (_label, stored, fields) => {
    examRecordRows = [examRecord(501, 101, 12, stored)];

    const response = await post({ studentId: 101, examId: 3, ...fields });

    expect(response.status).toBe(200);
    expect((await response.json()).student.id).toBe(101);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

describe("POST /api/school/[udise]/exam-data/applications — DB Service refusal or failure", () => {
  it.each([
    [
      "refuses a create",
      { status: "applied", applicationNumber: "NEET-777" },
      [] as Array<ReturnType<typeof examRecord>>,
      async () => new Response(JSON.stringify({ errors: { application_number: ["NEET-777 is taken by Asha Patel 2401001"] } }), { status: 422 }),
      "createExamRecordWithoutPlaintext failed (422)",
    ],
    [
      "refuses an update",
      { status: "not_applied", reason: "Fee not paid by Asha" },
      [examRecord(501, 101, 12, { application_number: "NEET-111" })],
      async () => new Response(JSON.stringify({ errors: { detail: "Fee not paid by Asha" } }), { status: 422 }),
      "patchExamRecordWithoutPlaintext failed (422)",
    ],
    [
      "fails a delete",
      { status: "not_recorded" },
      [examRecord(501, 101, 12, { application_number: "NEET-111" })],
      async () => new Response("NEET-111 Asha Patel", { status: 500 }),
      "deleteExamRecord failed (500)",
    ],
    [
      "cannot be reached",
      { status: "applied", applicationNumber: "NEET-777" },
      [] as Array<ReturnType<typeof examRecord>>,
      async () => {
        throw new TypeError("fetch failed");
      },
      "fetch failed",
    ],
  ])("answers 502 when the DB Service %s, logging the error message and no Student data", async (_label, fields, stored, dbService, logged) => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    examRecordRows = stored;
    mockFetch.mockImplementation(dbService);

    const response = await post({ studentId: 101, examId: 3, ...fields });

    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "The entry could not be saved" });
    expect(events.at(-1)).toBe("rollback");
    expect(consoleError.mock.calls).toEqual([["Exam Application save failed:", logged]]);
    expect(JSON.stringify(consoleError.mock.calls)).not.toMatch(/Asha|Patel|2401001|111122223333|NEET-777|NEET-111|Fee not paid/);
    consoleError.mockRestore();
  });

  it("answers 500 when the Student's rows cannot be read, without calling the DB Service or logging Student data", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    mockWithTransaction.mockImplementation(async () => {
      throw new Error("timeout exceeded when trying to connect");
    });

    const response = await post({ studentId: 101, examId: 3, status: "applied", applicationNumber: "NEET-777" });

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Failed to save" });
    expect(mockFetch).not.toHaveBeenCalled();
    expect(consoleError.mock.calls).toEqual([["Exam Application save failed:", "timeout exceeded when trying to connect"]]);
    consoleError.mockRestore();
  });

  it("is never cached", async () => {
    const response = await post(notApplied);

    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
});
