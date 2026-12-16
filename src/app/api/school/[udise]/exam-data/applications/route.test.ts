import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// The Exam Data Tab write route (#613, slices #637 and #638) through the real gate,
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
  has_other_data: false,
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
    if (sql.includes("student_id <> $3")) {
      const [examId, examYear, studentId, applicationNumber] = params as [number, number, number, string];
      const match = examRecordRows
        .filter(
          (record) =>
            Number(record.exam_id) === Number(examId) &&
            Number(record.exam_year) === Number(examYear) &&
            Number(record.student_id) !== Number(studentId) &&
            record.application_status === "applied" &&
            record.application_number != null &&
            record.application_number.trim().toLowerCase() === applicationNumber.trim().toLowerCase(),
        )
        .sort(byId)[0];
      return match ? [{ student_id: match.student_id }] : [];
    }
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
    if (isExamRecordRead(sql)) {
      events.push(sql.includes("student_id <> $3") ? "check other students for number" : "read the Student's rows");
    }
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

  it("locks the Student first, then the application number, before checking other students on Applied", async () => {
    await post({ studentId: 101, examId: 3, status: "applied", applicationNumber: "  NEET-777 " });

    expect(events).toEqual([
      'lock SELECT pg_advisory_xact_lock(hashtextextended($1, 0)) ["nvs_exam_data:101"]',
      "read the Student's rows",
      'lock SELECT pg_advisory_xact_lock(hashtextextended($1, 0)) ["nvs_exam_data:number:12:2027:neet-777"]',
      "check other students for number",
      "DB Service call",
      "commit",
    ]);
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

  // QA-09: every CoE/Nodal physical centre sits at a JNV School, so "is JNV"
  // is not enough; a School without the tab (no listed Student) refuses too.
  it.each([
    ["admin", row("admin", { level: 3, school_codes: null })],
    ["pmu_manager", row("pmu_manager")],
    ["pmu_govt_school_user", row("pmu_govt_school_user")],
  ])("refuses %s with 403 at a physical JNV CoE/Nodal School, and reads no exam or entry and writes nothing", async (_label, permission) => {
    permissionRow = permission;
    rosterRows = [
      rosterRow(101, { program_name: "JNV CoE", program_id: 1, student_program_ids: [1] }),
      rosterRow(102, { grade: 11, program_name: "JNV Nodal", program_id: 2, student_program_ids: [2] }),
    ];

    const response = await post(notApplied);

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "Access denied" });
    const sqls = mockQuery.mock.calls.map(([sql]) => String(sql));
    expect(sqls.filter((sql) => isExamListRead(sql) || isExamRecordRead(sql))).toEqual([]);
    expect(mockWithTransaction).not.toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([
    ["an empty roster", []],
    ["Grade 11 NVS Students only", [rosterRow(101, { grade: 11 })]],
  ])("refuses an admin with 403 at a JNV School with %s", async (_label, roster) => {
    permissionRow = row("admin", { level: 3, school_codes: null });
    rosterRows = roster;

    const response = await post(notApplied);

    expect(response.status).toBe(403);
    expect(mockWithTransaction).not.toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("answers 500 when the School's roster cannot be read, logging the error message only", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    mockQuery.mockImplementation(async (sql: string, params: unknown[] = []) => {
      if (isRosterRead(sql)) throw new Error("connection reset");
      return database(sql, params);
    });

    const response = await post(notApplied);

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Failed to save" });
    expect(consoleError).toHaveBeenCalledWith("Exam Application save failed:", "connection reset");
    expect(mockFetch).not.toHaveBeenCalled();
    consoleError.mockRestore();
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

  it("refuses a number already used by another Student in the same School for the same exam and year, naming that Student", async () => {
    rosterRows = [rosterRow(101), rosterRow(202, { first_name: "Bhavin", last_name: "Shah" })];
    examRecordRows = [examRecord(401, 202, 12, { application_number: "AB-777" })];

    const response = await post({ studentId: 101, examId: 3, status: "applied", applicationNumber: "AB-777" });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: "This application number is already used by Bhavin Shah for NEET",
      code: "duplicate_application_number",
      usedBy: "Bhavin Shah",
    });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("refuses a number already used by a Student in another School without leaking their name", async () => {
    examRecordRows = [examRecord(401, 999, 12, { application_number: "AB-777" })];

    const response = await post({ studentId: 101, examId: 3, status: "applied", applicationNumber: "AB-777" });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: "This application number is already used by another student for NEET",
      code: "duplicate_application_number",
      usedBy: "another student",
    });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([
    ["different case", "ab-777", "AB-777"],
    ["spaces around stored number", "  AB-777 ", "ab-777"],
    ["spaces around submitted number", "AB-777", "  ab-777 "],
  ])("matches cross-Student duplicates regardless of case and whitespace (%s)", async (_label, stored, sent) => {
    rosterRows = [rosterRow(101), rosterRow(202, { first_name: "Bhavin", last_name: "Shah" })];
    examRecordRows = [examRecord(401, 202, 12, { application_number: stored })];

    const response = await post({ studentId: 101, examId: 3, status: "applied", applicationNumber: sent });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "duplicate_application_number", usedBy: "Bhavin Shah" });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([
    ["a different exam year", examRecord(401, 202, 12, { exam_year: 2026, application_number: "AB-777" })],
    ["a different exam", examRecord(401, 202, 17, { application_number: "AB-777" })],
    ["a not_applied row of another Student", examRecord(401, 202, 12, { application_status: "not_applied", application_number: "AB-777" })],
  ])("allows another Student's number when it is on %s", async (_label, other) => {
    examRecordRows = [other];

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

// JEE Mains is two NVS Exams on the Student's one JEE Mains row (`exam` 11):
// NVS Exam 1 is Session 1, NVS Exam 2 is Session 2 (PRD §5, second write table).
const JEE_ROW_URL = "https://db.test/api/student-exam-record/501";

describe("POST /api/school/[udise]/exam-data/applications — JEE Mains sessions, no row yet", () => {
  it.each([
    ["Session 1", 1, [1]],
    ["Session 2", 2, [2]],
  ])("Applied for %s: creates an applied row for exam year 2027 holding the number and only that session", async (_label, examId, sessions) => {
    const response = await post({ studentId: 101, examId, status: "applied", applicationNumber: " JEE-777 " });

    expect(response.status).toBe(200);
    expect(dbServiceRequests()).toEqual([
      {
        method: "POST",
        url: "https://db.test/api/student-exam-record",
        body: {
          student_id: 101,
          exam_id: 11,
          exam_year: 2027,
          application_status: "applied",
          application_number: "JEE-777",
          sessions_applied: sessions,
          ...HISTORY,
        },
      },
    ]);
  });

  it.each([
    ["Session 1, with a reason", 1, { reason: " Fee not paid " }, { "1": { reason: "Fee not paid" } }],
    ["Session 2, with a reason", 2, { reason: "Fee not paid" }, { "2": { reason: "Fee not paid" } }],
    ["Session 2, without a reason", 2, {}, { "2": { reason: null } }],
  ])("Not applied for %s: creates a not_applied row for exam year 2027 naming only that session", async (_label, examId, sent, sessionNotApplied) => {
    const response = await post({ studentId: 101, examId, status: "not_applied", ...sent });

    expect(response.status).toBe(200);
    expect(dbServiceRequests()).toEqual([
      {
        method: "POST",
        url: "https://db.test/api/student-exam-record",
        body: {
          student_id: 101,
          exam_id: 11,
          exam_year: 2027,
          application_status: "not_applied",
          session_not_applied: sessionNotApplied,
          ...HISTORY,
        },
      },
    ]);
  });

  it.each([
    ["Session 1", 1],
    ["Session 2", 2],
  ])("Not recorded for %s: sends nothing", async (_label, examId) => {
    // An earlier year's JEE Mains row is not this year's row.
    examRecordRows = [examRecord(400, 101, 11, { exam_year: 2026, application_number: "JEE-OLD", sessions_applied: [1, 2] })];

    const response = await post({ studentId: 101, examId, status: "not_recorded" });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ student: { id: 101, applications: {}, sharedNumbers: {} } });
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

/** The Student's one JEE Mains 2027 row, as stored. */
const jeeRow = (overrides: Record<string, unknown>) => examRecord(501, 101, 11, overrides);
const jeeNotApplied = (sessionNotApplied: Record<string, { reason: string | null }>) =>
  jeeRow({ application_status: "not_applied", session_not_applied: sessionNotApplied });

const patchJeeRow = (body: Record<string, unknown>) => ({ method: "PATCH", url: JEE_ROW_URL, body: { ...body, ...HISTORY } });
const deleteJeeRow = {
  method: "DELETE",
  url: `${JEE_ROW_URL}?history_source=nvs_exam_data&history_actor_email=recorder%40avantifellows.org`,
  body: null,
};

describe("POST /api/school/[udise]/exam-data/applications — JEE Mains sessions, the row exists", () => {
  it.each([
    [
      "Session 2, Session 1 applied",
      jeeRow({ application_number: "JEE-1", sessions_applied: [1] }),
      { examId: 2, applicationNumber: "JEE-1" },
      { application_status: "applied", application_number: "JEE-1", sessions_applied: [1, 2], session_not_applied: null },
    ],
    [
      "Session 1, Session 2 applied",
      jeeRow({ application_number: "JEE-1", sessions_applied: [2] }),
      { examId: 1, applicationNumber: "JEE-1" },
      { application_status: "applied", application_number: "JEE-1", sessions_applied: [1, 2], session_not_applied: null },
    ],
    [
      "Session 2, which was not applied while Session 1 is applied",
      jeeRow({ application_number: "JEE-1", sessions_applied: [1], session_not_applied: { "2": { reason: "Fee not paid" } } }),
      { examId: 2, applicationNumber: "JEE-1" },
      { application_status: "applied", application_number: "JEE-1", sessions_applied: [1, 2], session_not_applied: null },
    ],
    [
      "Session 2, on a row that is not applied for either session",
      jeeNotApplied({ "1": { reason: "Unwell" }, "2": { reason: null } }),
      { examId: 2, applicationNumber: " JEE-9 " },
      { application_status: "applied", application_number: "JEE-9", sessions_applied: [2], session_not_applied: { "1": { reason: "Unwell" } } },
    ],
    [
      "Session 1, on a row that is not applied for Session 1 only",
      jeeNotApplied({ "1": { reason: "Unwell" } }),
      { examId: 1, applicationNumber: "JEE-9" },
      { application_status: "applied", application_number: "JEE-9", sessions_applied: [1], session_not_applied: null },
    ],
  ])("Applied for %s: patches the row applied with the number, the session added and its not-applied entry gone", async (_label, stored, sent, body) => {
    examRecordRows = [stored];

    const response = await post({ studentId: 101, status: "applied", ...sent });

    expect(response.status).toBe(200);
    expect(dbServiceRequests()).toEqual([patchJeeRow(body)]);
  });

  it.each([
    [
      "Session 2, both sessions applied",
      jeeRow({ application_number: "JEE-1", sessions_applied: [1, 2] }),
      { examId: 2, reason: " Fee not paid " },
      { application_status: "applied", sessions_applied: [1], session_not_applied: { "2": { reason: "Fee not paid" } } },
    ],
    [
      "Session 2, Session 1 applied and Session 2 not recorded",
      jeeRow({ application_number: "JEE-1", sessions_applied: [1] }),
      { examId: 2 },
      { application_status: "applied", sessions_applied: [1], session_not_applied: { "2": { reason: null } } },
    ],
    [
      "Session 1, Session 2 applied and Session 1 not recorded",
      jeeRow({ application_number: "JEE-1", sessions_applied: [2] }),
      { examId: 1, reason: "Unwell" },
      { application_status: "applied", sessions_applied: [2], session_not_applied: { "1": { reason: "Unwell" } } },
    ],
    [
      "Session 2 with a new reason, Session 1 applied",
      jeeRow({ application_number: "JEE-1", sessions_applied: [1], session_not_applied: { "2": { reason: "Unwell" } } }),
      { examId: 2, reason: "Fee not paid" },
      { application_status: "applied", sessions_applied: [1], session_not_applied: { "2": { reason: "Fee not paid" } } },
    ],
  ])("Not applied for %s: the row stays applied for the other session, without a number in the request", async (_label, stored, sent, body) => {
    examRecordRows = [stored];

    const response = await post({ studentId: 101, status: "not_applied", ...sent });

    expect(response.status).toBe(200);
    expect(dbServiceRequests()).toEqual([patchJeeRow(body)]);
  });

  it.each([
    [
      "Session 1, the only session applied",
      jeeRow({ application_number: "JEE-1", sessions_applied: [1] }),
      { examId: 1, reason: "Withdrew" },
      { application_status: "not_applied", session_not_applied: { "1": { reason: "Withdrew" } } },
    ],
    [
      "Session 2, the only session applied, Session 1 already not applied",
      jeeRow({ application_number: "JEE-1", sessions_applied: [2], session_not_applied: { "1": { reason: "Unwell" } } }),
      { examId: 2 },
      { application_status: "not_applied", session_not_applied: { "1": { reason: "Unwell" }, "2": { reason: null } } },
    ],
    [
      "Session 2, on a row that is not applied for Session 1",
      jeeNotApplied({ "1": { reason: "Unwell" } }),
      { examId: 2, reason: "Fee not paid" },
      { application_status: "not_applied", session_not_applied: { "1": { reason: "Unwell" }, "2": { reason: "Fee not paid" } } },
    ],
    [
      "Session 1 with a new reason, on a row that is not applied for Session 1",
      jeeNotApplied({ "1": { reason: "Unwell" } }),
      { examId: 1, reason: "Fee not paid" },
      { application_status: "not_applied", session_not_applied: { "1": { reason: "Fee not paid" } } },
    ],
  ])("Not applied for %s: no session is left applied, so the row is patched not_applied", async (_label, stored, sent, body) => {
    examRecordRows = [stored];

    const response = await post({ studentId: 101, status: "not_applied", ...sent });

    expect(response.status).toBe(200);
    expect(dbServiceRequests()).toEqual([patchJeeRow(body)]);
  });

  it.each([
    [
      "Session 2, both sessions applied: the row stays applied for Session 1",
      jeeRow({ application_number: "JEE-1", sessions_applied: [1, 2] }),
      2,
      patchJeeRow({ application_status: "applied", sessions_applied: [1], session_not_applied: null }),
    ],
    [
      "Session 1, both sessions applied: the row stays applied for Session 2",
      jeeRow({ application_number: "JEE-1", sessions_applied: [1, 2] }),
      1,
      patchJeeRow({ application_status: "applied", sessions_applied: [2], session_not_applied: null }),
    ],
    [
      "Session 2, applied while Session 1 is not applied: the row is patched not_applied for Session 1",
      jeeRow({ application_number: "JEE-1", sessions_applied: [2], session_not_applied: { "1": { reason: "Unwell" } } }),
      2,
      patchJeeRow({ application_status: "not_applied", session_not_applied: { "1": { reason: "Unwell" } } }),
    ],
    [
      "Session 2, not applied while Session 1 is applied: only its not-applied entry goes",
      jeeRow({ application_number: "JEE-1", sessions_applied: [1], session_not_applied: { "2": { reason: "Fee not paid" } } }),
      2,
      patchJeeRow({ application_status: "applied", sessions_applied: [1], session_not_applied: null }),
    ],
    [
      "Session 1, applied while Session 2 is not applied: the row is patched not_applied for Session 2",
      jeeRow({ application_number: "JEE-1", sessions_applied: [1], session_not_applied: { "2": { reason: "Fee not paid" } } }),
      1,
      patchJeeRow({ application_status: "not_applied", session_not_applied: { "2": { reason: "Fee not paid" } } }),
    ],
    [
      "Session 1, on a row not applied for both: Session 2 keeps its entry",
      jeeNotApplied({ "1": { reason: "Unwell" }, "2": { reason: null } }),
      1,
      patchJeeRow({ application_status: "not_applied", session_not_applied: { "2": { reason: null } } }),
    ],
    ["Session 1, the only entry on an applied row: the row is deleted", jeeRow({ application_number: "JEE-1", sessions_applied: [1] }), 1, deleteJeeRow],
    ["Session 2, the only entry on a not_applied row: the row is deleted", jeeNotApplied({ "2": { reason: "Fee not paid" } }), 2, deleteJeeRow],
  ])("Not recorded for %s", async (_label, stored, examId, request) => {
    examRecordRows = [stored];

    const response = await post({ studentId: 101, examId, status: "not_recorded" });

    expect(response.status).toBe(200);
    expect(dbServiceRequests()).toEqual([request]);
  });

  it.each([
    ["Session 2 while only Session 1 is applied", jeeRow({ application_number: "JEE-1", sessions_applied: [1] }), 2],
    ["Session 1 while only Session 2 is not applied", jeeNotApplied({ "2": { reason: "Fee not paid" } }), 1],
  ])("Not recorded for %s, which has no entry: sends nothing, so the other session is untouched", async (_label, stored, examId) => {
    examRecordRows = [stored];

    const response = await post({ studentId: 101, examId, status: "not_recorded" });

    expect(response.status).toBe(200);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

/**
 * A DB Service that keeps what it is sent, the way db-service#915 stores these
 * calls: a create makes row 501, a PATCH changes only the keys sent, a row
 * that turns `not_applied` loses its number and sessions, a DELETE removes it.
 */
function dbServiceStores() {
  mockFetch.mockImplementation(async (url: string, init: RequestInit) => {
    const id = Number(String(url).split("?")[0].split("/").pop());
    if (init.method === "DELETE") {
      examRecordRows = examRecordRows.filter((record) => Number(record.id) !== id);
      return new Response(null, { status: 204 });
    }
    const sent = JSON.parse(String(init.body));
    const stored = init.method === "PATCH" ? examRecordRows.find((record) => Number(record.id) === id) : undefined;
    const record: Record<string, unknown> = { ...(stored ?? examRecord(501, sent.student_id, sent.exam_id)) };
    for (const key of ["application_status", "application_number", "sessions_applied", "session_not_applied"]) {
      if (key in sent) record[key] = sent[key];
    }
    if (record.application_status === "not_applied") Object.assign(record, { application_number: null, sessions_applied: null });
    examRecordRows = [...examRecordRows.filter((other) => other.id !== record.id), record as ReturnType<typeof examRecord>];
    return new Response("{}", { status: 200 });
  });
}

describe("POST /api/school/[udise]/exam-data/applications — JEE Mains sessions read back", () => {
  it("Applied for Session 1 and Not applied for Session 2 on one row reads back as exactly that", async () => {
    dbServiceStores();

    await post({ studentId: 101, examId: 1, status: "applied", applicationNumber: "JEE-1" });
    const response = await post({ studentId: 101, examId: 2, status: "not_applied", reason: "Fee not paid" });

    expect(await response.json()).toEqual({
      student: {
        id: 101,
        applications: {
          1: { status: "applied", applicationNumber: "JEE-1", reason: null },
          2: { status: "not_applied", applicationNumber: null, reason: "Fee not paid" },
        },
        // The row's number stays on offer to the session that is not Applied.
        sharedNumbers: { 2: "JEE-1" },
      },
    });
    expect(examRecordRows).toHaveLength(1);
  });

  it("Not applied for Session 1 and Applied for Session 2 on one row reads back as exactly that", async () => {
    dbServiceStores();

    await post({ studentId: 101, examId: 1, status: "not_applied" });
    const response = await post({ studentId: 101, examId: 2, status: "applied", applicationNumber: "JEE-2" });

    expect(await response.json()).toEqual({
      student: {
        id: 101,
        applications: {
          1: { status: "not_applied", applicationNumber: null, reason: null },
          2: { status: "applied", applicationNumber: "JEE-2", reason: null },
        },
        sharedNumbers: { 1: "JEE-2" },
      },
    });
    expect(examRecordRows).toHaveLength(1);
  });

  it("clearing one session leaves the other as it was; the row goes only when neither has an entry left", async () => {
    examRecordRows = [jeeRow({ application_number: "JEE-1", sessions_applied: [1, 2] })];
    dbServiceStores();

    const afterSession2 = await post({ studentId: 101, examId: 2, status: "not_recorded" });

    expect(await afterSession2.json()).toEqual({
      student: {
        id: 101,
        applications: { 1: { status: "applied", applicationNumber: "JEE-1", reason: null } },
        sharedNumbers: { 2: "JEE-1" },
      },
    });
    expect(dbServiceRequests().map(({ method }) => method)).toEqual(["PATCH"]);

    const afterSession1 = await post({ studentId: 101, examId: 1, status: "not_recorded" });

    expect(await afterSession1.json()).toEqual({ student: { id: 101, applications: {}, sharedNumbers: {} } });
    expect(dbServiceRequests().map(({ method }) => method)).toEqual(["PATCH", "DELETE"]);
  });

  it("a new number sent for Session 1 is the number both sessions show afterwards", async () => {
    examRecordRows = [jeeRow({ application_number: "JEE-1", sessions_applied: [1, 2] })];
    dbServiceStores();

    const response = await post({ studentId: 101, examId: 1, status: "applied", applicationNumber: "JEE-2" });

    expect(dbServiceRequests()).toEqual([
      patchJeeRow({ application_status: "applied", application_number: "JEE-2", sessions_applied: [1, 2], session_not_applied: null }),
    ]);
    expect(await response.json()).toEqual({
      student: {
        id: 101,
        applications: {
          1: { status: "applied", applicationNumber: "JEE-2", reason: null },
          2: { status: "applied", applicationNumber: "JEE-2", reason: null },
        },
        sharedNumbers: {},
      },
    });
  });

  it("refuses with 409 when Session 2 sends a different application number while Session 1 is applied and visible", async () => {
    examRecordRows = [jeeRow({ application_number: "JEE-1", sessions_applied: [1] })];

    const response = await post({ studentId: 101, examId: 2, status: "applied", applicationNumber: "JEE-2" });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "Application number is set by Session 1 — edit it there" });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("allows Session 2 to change the application number when Session 1 is hidden or not applied", async () => {
    // Session 1 not applied: Session 2 can edit freely.
    examRecordRows = [jeeRow({ application_number: "JEE-1", sessions_applied: [2] })];
    const notAppliedS1 = await post({ studentId: 101, examId: 2, status: "applied", applicationNumber: "JEE-2" });
    expect(notAppliedS1.status).toBe(200);

    // Session 1 hidden: Session 2 is not locked to a hidden Session 1.
    examRows = examList().map((exam) => (exam.id === "1" ? { ...exam, visible: false } : exam));
    examRecordRows = [jeeRow({ application_number: "JEE-1", sessions_applied: [1, 2] })];
    const hiddenS1 = await post({ studentId: 101, examId: 2, status: "applied", applicationNumber: "JEE-3" });
    expect(hiddenS1.status).toBe(200);
  });
});

describe("POST /api/school/[udise]/exam-data/applications — JEE Mains, the one shared number", () => {
  it("Applied for the second session with no number in the request uses the number the first holds", async () => {
    examRecordRows = [jeeRow({ application_number: "JEE-1", sessions_applied: [1] })];

    const response = await post({ studentId: 101, examId: 2, status: "applied" });

    expect(response.status).toBe(200);
    expect(dbServiceRequests()).toEqual([
      patchJeeRow({ application_status: "applied", application_number: "JEE-1", sessions_applied: [1, 2], session_not_applied: null }),
    ]);
  });

  it.each([
    ["no row", [] as Array<ReturnType<typeof examRecord>>],
    ["a row that is not applied for the other session", [jeeNotApplied({ "1": { reason: null } })]],
    ["a number only on last year's JEE Mains row", [examRecord(400, 101, 11, { exam_year: 2026, application_number: "JEE-OLD", sessions_applied: [1] })]],
    ["a number only on another exam's row", [examRecord(401, 101, 17, { application_number: "KCET-1" })]],
  ])("answers 422 for Applied without a number when there is %s", async (_label, stored) => {
    examRecordRows = stored;

    const response = await post({ studentId: 101, examId: 2, status: "applied" });

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "Enter the application number" });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("answers 422 for Applied without a number when only a hidden Session 1 holds one (#636)", async () => {
    examRows = examList().map((exam) => (exam.id === "1" ? { ...exam, visible: false } : exam));
    examRecordRows = [jeeRow({ application_number: "JEE-1", sessions_applied: [1] })];

    const response = await post({ studentId: 101, examId: 2, status: "applied" });

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "Enter the application number" });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("reads back no shared number for Session 2 when only a hidden Session 1 holds it (#636)", async () => {
    examRows = examList().map((exam) => (exam.id === "1" ? { ...exam, visible: false } : exam));
    examRecordRows = [jeeRow({ application_number: "JEE-1", sessions_applied: [1] })];

    const response = await post({ studentId: 101, examId: 2, status: "not_recorded" });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ student: { id: 101, applications: {}, sharedNumbers: {} } });
  });

  it("never refuses the sibling session's own number as a duplicate", async () => {
    examRecordRows = [jeeRow({ application_number: "JEE-1", sessions_applied: [2] })];

    const response = await post({ studentId: 101, examId: 1, status: "applied", applicationNumber: " jee-1 " });

    expect(response.status).toBe(200);
    expect(dbServiceRequests()).toEqual([
      patchJeeRow({ application_status: "applied", application_number: "jee-1", sessions_applied: [1, 2], session_not_applied: null }),
    ]);
  });

  it.each([
    ["no JEE Mains row yet", 2, [examRecord(401, 101, 17, { application_number: "KCET-1" })]],
    [
      "the other session applied",
      1,
      [examRecord(401, 101, 17, { application_number: "KCET-1" }), jeeRow({ application_number: "JEE-1", sessions_applied: [2] })],
    ],
  ])("still refuses a number held by another exam's row, with %s", async (_label, examId, stored) => {
    examRecordRows = stored;

    const response = await post({ studentId: 101, examId, status: "applied", applicationNumber: "kcet-1" });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "duplicate_application_number", usedFor: "KCET" });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([
    ["Applied with the stored number", jeeRow({ application_number: "JEE-1", sessions_applied: [1] }), { examId: 1, status: "applied", applicationNumber: " JEE-1 " }],
    ["Applied with no number, for a session already applied", jeeRow({ application_number: "JEE-1", sessions_applied: [1] }), { examId: 1, status: "applied" }],
    [
      "Not applied with the stored reason",
      jeeRow({ application_number: "JEE-1", sessions_applied: [1], session_not_applied: { "2": { reason: "Fee not paid" } } }),
      { examId: 2, status: "not_applied", reason: "Fee not paid " },
    ],
    ["Not applied with no reason, none stored", jeeNotApplied({ "2": { reason: null } }), { examId: 2, status: "not_applied" }],
  ])("%s makes no DB Service call", async (_label, stored, sent) => {
    examRecordRows = [stored];

    const response = await post({ studentId: 101, ...sent });

    expect(response.status).toBe(200);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

// A JEE Mains row recorded elsewhere (the Exams tab before sessions, an
// import): applied, with a number, and no sessions.
describe("POST /api/school/[udise]/exam-data/applications — JEE Mains, an applied row without sessions", () => {
  it.each([
    [
      "Not applied for Session 1",
      { sessions_applied: null },
      { examId: 1, status: "not_applied", reason: "Unwell" },
      { "1": { reason: "Unwell" } },
    ],
    [
      "Not applied for Session 2, Session 1 already not applied",
      { sessions_applied: [], session_not_applied: { "1": { reason: "Unwell" } } },
      { examId: 2, status: "not_applied" },
      { "1": { reason: "Unwell" }, "2": { reason: null } },
    ],
    [
      "Not recorded for Session 1, both sessions not applied",
      { sessions_applied: null, session_not_applied: { "1": { reason: "Unwell" }, "2": { reason: null } } },
      { examId: 1, status: "not_recorded" },
      { "2": { reason: null } },
    ],
    [
      "Not recorded for Session 1, the only session not applied",
      { sessions_applied: null, session_not_applied: { "1": { reason: "Unwell" } } },
      { examId: 1, status: "not_recorded" },
      null,
    ],
  ])("%s changes only session_not_applied: the row is not flipped or deleted", async (_label, stored, sent, sessionNotApplied) => {
    examRecordRows = [jeeRow({ application_number: "JEE-1", ...stored })];

    const response = await post({ studentId: 101, ...sent });

    expect(response.status).toBe(200);
    expect(dbServiceRequests()).toEqual([patchJeeRow({ session_not_applied: sessionNotApplied })]);
  });

  it("Not recorded for a session with no entry sends nothing", async () => {
    examRecordRows = [jeeRow({ application_number: "JEE-1", sessions_applied: null })];

    const response = await post({ studentId: 101, examId: 1, status: "not_recorded" });

    expect(response.status).toBe(200);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("Not applied then cleared: the row stays applied with its number, still offered to both sessions", async () => {
    examRecordRows = [jeeRow({ application_number: "JEE-1", sessions_applied: null })];
    dbServiceStores();

    const notAppliedAnswer = await post({ studentId: 101, examId: 1, status: "not_applied", reason: "Unwell" });

    expect(await notAppliedAnswer.json()).toEqual({
      student: {
        id: 101,
        applications: { 1: { status: "not_applied", applicationNumber: null, reason: "Unwell" } },
        sharedNumbers: { 1: "JEE-1", 2: "JEE-1" },
      },
    });

    const cleared = await post({ studentId: 101, examId: 1, status: "not_recorded" });

    expect(await cleared.json()).toEqual({ student: { id: 101, applications: {}, sharedNumbers: { 1: "JEE-1", 2: "JEE-1" } } });
    expect(dbServiceRequests().map(({ method }) => method)).toEqual(["PATCH", "PATCH"]);
  });

  it("Applied for a session with no number in the request uses the row's number", async () => {
    examRecordRows = [jeeRow({ application_number: "JEE-1", sessions_applied: null, session_not_applied: { "2": { reason: "Unwell" } } })];

    const response = await post({ studentId: 101, examId: 2, status: "applied" });

    expect(response.status).toBe(200);
    expect(dbServiceRequests()).toEqual([
      patchJeeRow({ application_status: "applied", application_number: "JEE-1", sessions_applied: [2], session_not_applied: null }),
    ]);
  });
});

describe("POST /api/school/[udise]/exam-data/applications — JEE Mains, one session is never both applied and not applied", () => {
  const rows = [
    jeeRow({ application_number: "JEE-1", sessions_applied: [1] }),
    jeeRow({ application_number: "JEE-1", sessions_applied: [2] }),
    jeeRow({ application_number: "JEE-1", sessions_applied: [1, 2] }),
    jeeRow({ application_number: "JEE-1", sessions_applied: [1], session_not_applied: { "2": { reason: "Fee not paid" } } }),
    jeeRow({ application_number: "JEE-1", sessions_applied: [2], session_not_applied: { "1": { reason: null } } }),
    jeeRow({ application_number: "JEE-1", sessions_applied: null }),
    jeeRow({ application_number: "JEE-1", sessions_applied: null, session_not_applied: { "1": { reason: null }, "2": { reason: null } } }),
    jeeNotApplied({ "1": { reason: "Unwell" } }),
    jeeNotApplied({ "1": { reason: "Unwell" }, "2": { reason: null } }),
  ];
  const intents = [{ status: "applied", applicationNumber: "JEE-2" }, { status: "applied" }, { status: "not_applied", reason: "Changed" }, { status: "not_recorded" }];

  it("no PATCH names a session in both sessions_applied and session_not_applied", async () => {
    const overlaps: unknown[] = [];
    let patches = 0;
    for (const stored of rows) {
      for (const examId of [1, 2]) {
        for (const intent of intents) {
          mockFetch.mockClear();
          examRecordRows = [stored];
          await post({ studentId: 101, examId, ...intent });
          for (const { method, body } of dbServiceRequests()) {
            if (method !== "PATCH") continue;
            patches += 1;
            const notApplied = Object.keys(body.session_not_applied ?? {});
            if ((body.sessions_applied ?? []).some((session: number) => notApplied.includes(String(session)))) overlaps.push({ stored, examId, intent, body });
          }
        }
      }
    }

    expect(overlaps).toEqual([]);
    // The sweep did reach the DB Service.
    expect(patches).toBeGreaterThan(30);
  });
});

const PROTECTED_MESSAGE = "This entry has extra exam details from another screen and can't be cleared here";

describe("POST /api/school/[udise]/exam-data/applications — protected exam records (other screen data)", () => {
  it.each([
    ["Clear (not_recorded) on an applied row", examRecord(501, 101, 12, { application_number: "NEET-111", has_other_data: true }), { status: "not_recorded" }],
    ["Not applied on an applied row", examRecord(501, 101, 12, { application_number: "NEET-111", has_other_data: true }), { status: "not_applied", reason: "Withdrew" }],
    ["Clear (not_recorded) on a not_applied row", examRecord(501, 101, 12, { application_status: "not_applied", has_other_data: true }), { status: "not_recorded" }],
  ])("refuses %s with 409 protected_exam_record and makes zero DB Service calls", async (_label, stored, intent) => {
    examRecordRows = [stored];

    const response = await post({ studentId: 101, examId: 3, ...intent });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: PROTECTED_MESSAGE, code: "protected_exam_record" });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("still allows editing the application number as Applied when has_other_data is true", async () => {
    examRecordRows = [examRecord(501, 101, 12, { application_number: "NEET-111", has_other_data: true })];

    const response = await post({ studentId: 101, examId: 3, status: "applied", applicationNumber: "NEET-222" });

    expect(response.status).toBe(200);
    expect(dbServiceRequests()).toEqual([
      {
        method: "PATCH",
        url: "https://db.test/api/student-exam-record/501",
        body: { application_status: "applied", application_number: "NEET-222", ...HISTORY },
      },
    ]);
  });

  it.each([
    [
      "Clear on Session 2 while Session 1 stays applied",
      { examId: 2, status: "not_recorded" },
      { application_status: "applied", sessions_applied: [1], session_not_applied: null },
    ],
    [
      "Not applied on Session 2 while Session 1 stays applied",
      { examId: 2, status: "not_applied", reason: "Fee not paid" },
      { application_status: "applied", sessions_applied: [1], session_not_applied: { "2": { reason: "Fee not paid" } } },
    ],
  ])("JEE Mains with has_other_data: %s still succeeds because the row stays applied", async (_label, sent, expectedBody) => {
    examRecordRows = [jeeRow({ application_number: "JEE-1", sessions_applied: [1, 2], has_other_data: true })];

    const response = await post({ studentId: 101, ...sent });

    expect(response.status).toBe(200);
    expect(dbServiceRequests()).toEqual([patchJeeRow(expectedBody)]);
  });

  it.each([
    [
      "Clear on the last applied session (would delete the row)",
      jeeRow({ application_number: "JEE-1", sessions_applied: [1], has_other_data: true }),
      { examId: 1, status: "not_recorded" },
    ],
    [
      "Not applied on the last applied session (would flip the row to not_applied)",
      jeeRow({ application_number: "JEE-1", sessions_applied: [1], has_other_data: true }),
      { examId: 1, status: "not_applied", reason: "Withdrew" },
    ],
    [
      "Clear on the last applied session when the other session is not_applied (would flip the row to not_applied)",
      jeeRow({ application_number: "JEE-1", sessions_applied: [1], session_not_applied: { "2": { reason: "Fee" } }, has_other_data: true }),
      { examId: 1, status: "not_recorded" },
    ],
  ])("JEE Mains with has_other_data refuses %s with 409 protected_exam_record", async (_label, stored, sent) => {
    examRecordRows = [stored];

    const response = await post({ studentId: 101, ...sent });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: PROTECTED_MESSAGE, code: "protected_exam_record" });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("normal rows with has_other_data false still clear and flip to not_applied normally", async () => {
    examRecordRows = [examRecord(501, 101, 12, { application_number: "NEET-111", has_other_data: false })];

    const flipResponse = await post({ studentId: 101, examId: 3, status: "not_applied", reason: "Changed mind" });
    expect(flipResponse.status).toBe(200);

    const clearResponse = await post({ studentId: 101, examId: 3, status: "not_recorded" });
    expect(clearResponse.status).toBe(200);
    expect(dbServiceRequests().map(({ method }) => method)).toEqual(["PATCH", "DELETE"]);
  });

  it("checks other-screen columns and active lms_student_documents via boolean has_other_data inside the transaction", async () => {
    const capturedSql: string[] = [];
    const origQuery = transactionClient.query;
    const spy = vi.spyOn(transactionClient, "query").mockImplementation(async (sql: string, params?: unknown[]) => {
      capturedSql.push(sql);
      return origQuery(sql, params);
    });
    examRecordRows = [examRecord(501, 101, 12, { application_number: "NEET-111", has_other_data: true })];

    try {
      await post({ studentId: 101, examId: 3, status: "not_recorded" });
    } finally {
      spy.mockRestore();
    }

    const readSql = capturedSql.find((sql) => sql.includes("has_other_data")) ?? "";
    expect(readSql).toContain("ser.application_password_ciphertext IS NOT NULL");
    expect(readSql).toContain("ser.application_password IS NOT NULL");
    expect(readSql).toContain("ser.exam_roll_no IS NOT NULL");
    expect(readSql).toContain("ser.score IS NOT NULL");
    expect(readSql).toContain("ser.percentile IS NOT NULL");
    expect(readSql).toContain("ser.all_india_rank IS NOT NULL");
    expect(readSql).toContain("ser.category_rank IS NOT NULL");
    expect(readSql).toContain("FROM lms_student_documents d");
    expect(readSql).toContain("d.deleted_at IS NULL");
    expect(readSql).toContain("AS has_other_data");
  });
});
