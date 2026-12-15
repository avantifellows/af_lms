import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// #607: a teacher, Program Manager or program admin (no `nvs_performance`) at
// a JNV School gets no JNV NVS Students' rows and no NVS Monthly Test session
// from any old Performance (quiz-analytics) read, whether `program` is left
// out or names another program. Admin and PMU, and Schools that aren't JNVs,
// read as before. Through the real gate, permission layer and SQL builders:
// only the session, the Postgres `query()` boundary, the BigQuery client, the
// School roster read, the DynamoDB deep dive and the reporting service are
// stubbed.
const h = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockGetServerSession: vi.fn(),
  mockBigQuery: vi.fn(),
  mockRoster: vi.fn(),
  mockDeepDive: vi.fn(),
  mockList: vi.fn(),
  mockSubmit: vi.fn(),
  mockJob: vi.fn(),
  mockRetry: vi.fn(),
}));
vi.mock("next-auth", () => ({ getServerSession: h.mockGetServerSession }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/db", () => ({ query: h.mockQuery }));
vi.mock("@google-cloud/bigquery", () => ({
  BigQuery: class {
    query = h.mockBigQuery;
  },
}));
vi.mock("@/lib/school-students", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/school-students")>()),
  getSchoolRoster: h.mockRoster,
}));
vi.mock("@/lib/dynamodb", () => ({ getTestDeepDiveFromDynamo: h.mockDeepDive }));
vi.mock("@/lib/reporting-service", () => ({
  listCombinedReportJobs: h.mockList,
  submitCombinedReport: h.mockSubmit,
  getCombinedReportJob: h.mockJob,
  retryCombinedReportJob: h.mockRetry,
  ReportingServiceError: class extends Error {},
}));

import { GET as gradesGET } from "./grades/route";
import { GET as batchOverviewGET } from "./batch-overview/route";
import { GET as combinedReportsGET, POST as combinedReportsPOST } from "./combined-reports/route";
import { GET as jobGET } from "./combined-reports/[jobId]/route";
import { POST as retryPOST } from "./combined-reports/[jobId]/retry/route";
import { GET as testDeepDiveGET } from "./test-deep-dive/route";
import { GET as testQuestionsGET } from "./test-questions/route";
import { GET as studentQuestionsGET } from "./student-questions/route";
import { GET as chapterTestReportGET } from "./chapter-test-report/route";
import { GET as studentSupportGET } from "./student-support/route";

const email = "viewer@avantifellows.org";
const EXCLUSION = "AND (student_program IS NULL OR student_program != @excludeProgram)";

const SCHOOLS = {
  mixed: { id: "2", code: "JNV002", udise_code: "27000000002", name: "JNV Mixed", region: "South", af_school_category: "JNV" },
  // A mixed JNV School whose session list is current (LISTED_SESSIONS); the
  // others' is not, so their grades and programs are read from the results.
  listed: { id: "4", code: "JNV004", udise_code: "27000000004", name: "JNV Listed", region: "South", af_school_category: "JNV" },
  "non-jnv": { id: "3", code: "PB001", udise_code: "03000000001", name: "Punjab School", region: "North", af_school_category: "Punjab CoE" },
} as const;
type SchoolKind = keyof typeof SCHOOLS;

const HIDE_NVS = ["teacher", "program_manager", "program_admin"] as const;
type Role = (typeof HIDE_NVS)[number] | "admin" | "pmu_manager";

// Sessions: the NVS Monthly Test Paper (by the `session` rule) and a CoE test.
const NVS_SESSION = "nvs-nov-g12-clat";
const COE_SESSION = "coe-chapter-1";

// Grade 11 has only JNV NVS sessions.
const LISTED_SESSIONS = [
  { program: "JNV NVS", grade: 11, partition: 1 },
  { program: "JNV NVS", grade: 12, partition: 2 },
  { program: "JNV CoE", grade: 12, partition: 3 },
];

let school: Record<string, unknown>;
let permissionRow: Record<string, unknown>;

function signInAs(role: Role, kind: SchoolKind = "mixed") {
  school = SCHOOLS[kind];
  permissionRow = {
    email,
    level: role === "admin" ? 3 : 1,
    role,
    school_codes: role === "admin" ? null : [SCHOOLS[kind].code],
    regions: null,
    program_ids: role === "pmu_manager" ? [64] : [1, 2, 64, 74],
    read_only: false,
    user_id: 777,
  };
}

/** The Postgres `session` lookups the NVS Monthly Test rule made. */
function nvsSessionLookups() {
  return h.mockQuery.mock.calls.filter(([sql]) => String(sql).includes("session_id = ANY($4::text[])"));
}

/** Makes the NVS Monthly Test session lookup fail; other reads answer as usual. */
function failSessionLookups() {
  const answer = h.mockQuery.getMockImplementation()!;
  h.mockQuery.mockImplementation(async (sql: string, params: unknown[]) => {
    if (sql.includes("session_id = ANY($4::text[])")) throw new Error("pg down");
    return answer(sql, params);
  });
}

/**
 * Every BigQuery read of results or students, as { query, params }. Leaves out
 * the School's session list (school-partitions.ts): it is read unfiltered, kept
 * for a minute and filtered per caller in JS, so what the caller gets from it is
 * checked on the response.
 */
function bigQueryReads(): { query: string; params: Record<string, unknown> }[] {
  return h.mockBigQuery.mock.calls.map(([arg]) => arg).filter((read) => !read.query.includes("fact_school_test_session"));
}

const roster = [
  { user_id: "1", student_id: "S1", apaar_id: null, grade: 12, program_name: "JNV NVS", status: null, stream: null },
  { user_id: "2", student_id: "S2", apaar_id: null, grade: 12, program_name: "JNV Enable", status: null, stream: null },
  { user_id: "3", student_id: "S3", apaar_id: null, grade: 12, program_name: null, status: null, stream: null },
  { user_id: "4", student_id: "S4", apaar_id: null, grade: 12, program_name: "JNV CoE", status: null, stream: null },
];

beforeEach(() => {
  vi.resetAllMocks();
  h.mockGetServerSession.mockResolvedValue({ user: { email } });
  signInAs("teacher");
  h.mockQuery.mockImplementation(async (sql: string, params: unknown[]) => {
    if (sql.includes("FROM user_permission")) return [permissionRow];
    if (sql.includes("FROM school WHERE")) return [school];
    if (sql.includes("session_id = ANY($4::text[])")) {
      // The rule's own params must reach the query.
      expect(params.slice(0, 3)).toEqual(["system_wide_mandated", "EnableStudents", ["11", "12"]]);
      return (params[3] as string[]).filter((key) => key === NVS_SESSION).map((session_id) => ({ session_id }));
    }
    return [];
  });
  h.mockBigQuery.mockImplementation(async ({ query, params }: { query: string; params?: { udise?: string } }) => {
    if (query.includes("fact_school_test_session")) {
      return [params?.udise === SCHOOLS.listed.udise_code ? [{ is_current: true, sessions: LISTED_SESSIONS }] : []];
    }
    if (query.includes("DISTINCT student_program")) return [[{ student_program: "JNV Enable" }, { student_program: "JNV NVS" }]];
    if (query.includes("DISTINCT student_grade")) return [[{ student_grade: 12 }]];
    if (query.includes("GROUP BY session_id, test_name")) {
      return [[
        { session_id: NVS_SESSION, test_name: "NVS G12 CLAT November Test", start_date: "2026-11-10", student_count: 3 },
        { session_id: COE_SESSION, test_name: "Chapter test", start_date: "2026-11-11", student_count: 5 },
      ]];
    }
    return [[]];
  });
  h.mockRoster.mockResolvedValue({ students: roster, issues: [] });
  h.mockDeepDive.mockResolvedValue({ students: [] });
  h.mockList.mockResolvedValue([]);
  h.mockSubmit.mockResolvedValue({ job_id: "j1", status: "queued" });
  h.mockJob.mockImplementation(async (jobId: string) => ({
    job_id: jobId,
    session_id: jobId === "nvs-job" ? NVS_SESSION : COE_SESSION,
    school_code: school.code,
    status: "done",
    download_url: "https://signed.example/report.pdf",
  }));
  h.mockRetry.mockResolvedValue({ job_id: "j1", status: "queued" });
});

type Handler = (req: NextRequest, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;
/** A route handler, whatever its params, as the helpers below call it. */
const route = (handler: unknown): Handler => handler as Handler;

function get(handler: Handler, path: string, search: Record<string, string>, extraParams: Record<string, string> = {}) {
  const udise = String(school.code);
  const url = new URL(`http://localhost/api/quiz-analytics/${udise}/${path}`);
  for (const [key, value] of Object.entries(search)) url.searchParams.set(key, value);
  return handler(new NextRequest(url), { params: Promise.resolve({ udise, ...extraParams }) });
}

function post(handler: Handler, path: string, body: unknown, extraParams: Record<string, string> = {}) {
  const udise = String(school.code);
  const req = new NextRequest(`http://localhost/api/quiz-analytics/${udise}/${path}`, {
    method: "POST",
    body: JSON.stringify(body),
  });
  return handler(req, { params: Promise.resolve({ udise, ...extraParams }) });
}

const grades = (search: Record<string, string> = {}) => get(route(gradesGET), "grades", search);
const overview = (search: Record<string, string>) =>
  get(route(batchOverviewGET), "batch-overview", { grade: "12", ...search });

describe.each(HIDE_NVS)("as %s at a mixed JNV School", (role) => {
  beforeEach(() => signInAs(role));

  it("grades without a program leaves out JNV NVS rows and offers no JNV NVS program", async () => {
    const response = await grades();

    expect(response.status).toBe(200);
    expect((await response.json()).programs).not.toContain("JNV NVS");
    const read = bigQueryReads().find((r) => r.query.includes("DISTINCT student_grade"))!;
    expect(read.query).toContain(EXCLUSION);
    expect(read.params).toEqual({ udise: "27000000002", excludeProgram: "JNV NVS" });
  });

  it("grades from the School's session list leave out JNV NVS too", async () => {
    signInAs(role, "listed");
    const response = await grades();

    expect(await response.json()).toEqual({ grades: [12], programs: ["JNV CoE"] });
    expect(bigQueryReads()).toHaveLength(0);
  });

  it("batch-overview without a program leaves out JNV NVS rows and every NVS Monthly Test", async () => {
    const response = await overview({});

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.tests.map((t: { session_id: string }) => t.session_id)).toEqual([COE_SESSION]);
    expect(body.summary.tests_conducted).toBe(1);
    for (const read of bigQueryReads()) {
      expect(read.query).toContain(EXCLUSION);
      expect(read.params).toMatchObject({ excludeProgram: "JNV NVS" });
      expect(read.params).not.toHaveProperty("program");
    }
    expect(nvsSessionLookups()).toHaveLength(1);
  });

  it("batch-overview with an explicit non-NVS program still lists no NVS Monthly Test", async () => {
    const response = await overview({ program: "JNV CoE" });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.tests.map((t: { session_id: string }) => t.session_id)).toEqual([COE_SESSION]);
    for (const read of bigQueryReads()) {
      expect(read.query).toContain("AND student_program = @program");
      expect(read.params).toMatchObject({ program: "JNV CoE" });
    }
  });

  it("batch-overview fails closed (500) when the session lookup fails", async () => {
    failSessionLookups();

    const response = await overview({});

    expect(response.status).toBe(500);
  });

  it.each([
    ["test-questions", testQuestionsGET],
    ["student-questions", studentQuestionsGET],
  ] as const)("%s leaves out JNV NVS rows without a program, and refuses an NVS Monthly Test", async (path, handler) => {
    const coe = await get(route(handler), path, { grade: "12", sessionId: COE_SESSION });
    expect(coe.status).toBe(200);
    expect(bigQueryReads()).toHaveLength(1);
    expect(bigQueryReads()[0].query).toContain(EXCLUSION);
    expect(bigQueryReads()[0].params).toMatchObject({ excludeProgram: "JNV NVS" });

    h.mockBigQuery.mockClear();
    for (const search of [{}, { program: "JNV CoE" }] as Record<string, string>[]) {
      const nvs = await get(route(handler), path, { grade: "12", sessionId: NVS_SESSION, ...search });
      expect(nvs.status).toBe(403);
    }
    expect(h.mockBigQuery).not.toHaveBeenCalled();
  });

  it("test-questions with an explicit non-NVS program filters on that program", async () => {
    await get(route(testQuestionsGET), "test-questions", { grade: "12", sessionId: COE_SESSION, program: "JNV CoE" });

    expect(bigQueryReads()[0].query).toContain("AND student_program = @program");
    expect(bigQueryReads()[0].params).toMatchObject({ program: "JNV CoE" });
  });

  it("test-deep-dive reads the roster without JNV NVS Students, and refuses an NVS Monthly Test", async () => {
    const coe = await get(route(testDeepDiveGET), "test-deep-dive", { grade: "12", sessionId: COE_SESSION });
    expect(coe.status).toBe(200);
    expect(h.mockDeepDive).toHaveBeenCalledWith("2", "JNV Mixed", 12, COE_SESSION, { exclude: "JNV NVS" }, undefined);

    h.mockDeepDive.mockClear();
    const withProgram = await get(route(testDeepDiveGET), "test-deep-dive", {
      grade: "12",
      sessionId: COE_SESSION,
      program: "JNV CoE",
    });
    expect(withProgram.status).toBe(200);
    expect(h.mockDeepDive).toHaveBeenCalledWith("2", "JNV Mixed", 12, COE_SESSION, "JNV CoE", undefined);

    h.mockDeepDive.mockClear();
    const nvs = await get(route(testDeepDiveGET), "test-deep-dive", { grade: "12", sessionId: NVS_SESSION });
    expect(nvs.status).toBe(403);
    expect(h.mockDeepDive).not.toHaveBeenCalled();
  });

  it("test-deep-dive fails closed (502) when the session lookup fails", async () => {
    failSessionLookups();

    const response = await get(route(testDeepDiveGET), "test-deep-dive", { grade: "12", sessionId: COE_SESSION });

    expect(response.status).toBe(502);
    expect(h.mockDeepDive).not.toHaveBeenCalled();
  });

  it("chapter-test-report leaves out JNV NVS rows without a program, and refuses an NVS Monthly Test", async () => {
    await get(route(chapterTestReportGET), "chapter-test-report", { grade: "12", sessionId: COE_SESSION });
    expect(bigQueryReads().length).toBeGreaterThan(0);
    for (const read of bigQueryReads()) {
      expect(read.query).toContain(EXCLUSION);
      expect(read.params).toMatchObject({ excludeProgram: "JNV NVS" });
    }

    h.mockBigQuery.mockClear();
    const nvs = await get(route(chapterTestReportGET), "chapter-test-report", { grade: "12", sessionId: NVS_SESSION });
    expect(nvs.status).toBe(403);
    expect(h.mockBigQuery).not.toHaveBeenCalled();
  });

  it("student-support refuses a request without a program (its AL read always names one)", async () => {
    const response = await get(route(studentSupportGET), "student-support", { grade: "12" });

    expect(response.status).toBe(400);
    expect(h.mockBigQuery).not.toHaveBeenCalled();
  });

  it("combined-reports GET refuses an NVS Monthly Test and lists another session's jobs", async () => {
    for (const search of [{}, { program: "JNV CoE" }] as Record<string, string>[]) {
      const nvs = await get(route(combinedReportsGET), "combined-reports", { session_id: NVS_SESSION, ...search });
      expect(nvs.status).toBe(403);
    }
    expect(h.mockList).not.toHaveBeenCalled();

    const coe = await get(route(combinedReportsGET), "combined-reports", { session_id: COE_SESSION });
    expect(coe.status).toBe(200);
    expect(h.mockList).toHaveBeenCalledWith(COE_SESSION, "JNV002");
  });

  it("combined-reports POST refuses an NVS Monthly Test", async () => {
    const response = await post(route(combinedReportsPOST), "combined-reports", { session_id: NVS_SESSION, grade: 12 });

    expect(response.status).toBe(403);
    expect(h.mockSubmit).not.toHaveBeenCalled();
  });

  it("combined-reports POST without a program sends every Student but the JNV NVS ones", async () => {
    const response = await post(route(combinedReportsPOST), "combined-reports", { session_id: COE_SESSION, grade: 12 });

    expect(response.status).toBe(202);
    const sent = h.mockSubmit.mock.calls[0][0].students.map((s: { student_id: string }) => s.student_id);
    expect(sent).toEqual(["S2", "S3", "S4"]);
  });

  it("combined-reports POST with an explicit non-NVS program sends only that program", async () => {
    await post(route(combinedReportsPOST), "combined-reports", { session_id: COE_SESSION, grade: 12, program: "JNV CoE" });

    const sent = h.mockSubmit.mock.calls[0][0].students.map((s: { student_id: string }) => s.student_id);
    expect(sent).toEqual(["S4"]);
  });

  it("a combined-report job for an NVS Monthly Test 404s without its link, and is not retried", async () => {
    const job = await get(route(jobGET), "combined-reports/nvs-job", {}, { jobId: "nvs-job" });
    expect(job.status).toBe(404);
    expect(await job.json()).not.toHaveProperty("download_url");

    const retry = await post(route(retryPOST), "combined-reports/nvs-job/retry", {}, { jobId: "nvs-job" });
    expect(retry.status).toBe(404);
    expect(h.mockRetry).not.toHaveBeenCalled();
  });

  it("a combined-report job for another session is returned and retried as before", async () => {
    const job = await get(route(jobGET), "combined-reports/coe-job", {}, { jobId: "coe-job" });
    expect(job.status).toBe(200);
    expect(await job.json()).toMatchObject({ download_url: "https://signed.example/report.pdf" });

    const retry = await post(route(retryPOST), "combined-reports/coe-job/retry", {}, { jobId: "coe-job" });
    expect(retry.status).toBe(200);
    expect(h.mockRetry).toHaveBeenCalledWith("coe-job");
  });
});

describe("viewers with nvs_performance, and Schools that aren't JNVs, are unchanged", () => {
  it("pmu_manager: grades and batch-overview read JNV NVS, list the NVS Monthly Test, no session lookup", async () => {
    signInAs("pmu_manager");

    await grades();
    const gradeRead = bigQueryReads().find((r) => r.query.includes("DISTINCT student_grade"))!;
    expect(gradeRead.params).toEqual({ udise: "27000000002", program: "JNV NVS" });

    const response = await overview({});
    const body = await response.json();
    expect(body.tests.map((t: { session_id: string }) => t.session_id)).toEqual([NVS_SESSION, COE_SESSION]);
    for (const read of bigQueryReads()) expect(read.query).not.toContain("@excludeProgram");
    expect(nvsSessionLookups()).toHaveLength(0);
  });

  it("pmu_manager: an NVS Monthly Test's combined reports and job are served", async () => {
    signInAs("pmu_manager");
    h.mockBigQuery.mockImplementation(async () => [[{ in_program: 3, other_program: 0 }]]);

    const list = await get(route(combinedReportsGET), "combined-reports", { session_id: NVS_SESSION });
    const job = await get(route(jobGET), "combined-reports/nvs-job", {}, { jobId: "nvs-job" });

    expect(list.status).toBe(200);
    expect(job.status).toBe(200);
    expect(nvsSessionLookups()).toHaveLength(0);
  });

  it("admin without a program reads every row, with no session lookup", async () => {
    signInAs("admin");

    const response = await overview({});
    await get(route(testQuestionsGET), "test-questions", { grade: "12", sessionId: NVS_SESSION });

    expect((await response.json()).tests).toHaveLength(2);
    for (const read of bigQueryReads()) {
      expect(read.query).not.toContain("student_program");
      expect(read.params).not.toHaveProperty("excludeProgram");
    }
    expect(nvsSessionLookups()).toHaveLength(0);
  });

  it("admin gets every grade and program from the School's session list", async () => {
    signInAs("admin", "listed");
    const response = await grades();
    expect(await response.json()).toEqual({ grades: [11, 12], programs: ["JNV CoE", "JNV NVS"] });
  });

  it.each(HIDE_NVS)("%s at a School that isn't a JNV reads as before, with no session lookup", async (role) => {
    signInAs(role, "non-jnv");

    const response = await overview({});
    await post(route(combinedReportsPOST), "combined-reports", { session_id: COE_SESSION, grade: 12 });

    expect((await response.json()).tests).toHaveLength(2);
    expect(bigQueryReads().length).toBeGreaterThan(0);
    for (const read of bigQueryReads()) expect(read.query).not.toContain("student_program");
    expect(nvsSessionLookups()).toHaveLength(0);
    const sent = h.mockSubmit.mock.calls[0][0].students.map((s: { student_id: string }) => s.student_id);
    expect(sent).toEqual(["S1", "S2", "S3", "S4"]);
  });
});

describe("NVS-only non-admin (program_ids: [64]) at a mixed JNV School (P2 #9)", () => {
  describe.each(HIDE_NVS)("as %s with only program_ids: [64]", (role) => {
    beforeEach(() => {
      signInAs(role, "mixed");
      permissionRow = { ...permissionRow, program_ids: [64] };
    });

    it("403s every quiz-analytics route without touching BigQuery, DynamoDB, or reporting", async () => {
      const calls: Array<[string, () => Promise<Response>]> = [
        ["grades (no program)", () => grades()],
        ["batch-overview (no program)", () => overview({})],
        ["batch-overview (JNV CoE)", () => overview({ program: "JNV CoE" })],
        ["test-deep-dive", () => get(route(testDeepDiveGET), "test-deep-dive", { grade: "12", sessionId: COE_SESSION })],
        ["test-questions", () => get(route(testQuestionsGET), "test-questions", { grade: "12", sessionId: COE_SESSION })],
        ["student-questions", () => get(route(studentQuestionsGET), "student-questions", { grade: "12", sessionId: COE_SESSION })],
        ["chapter-test-report", () => get(route(chapterTestReportGET), "chapter-test-report", { grade: "12", sessionId: COE_SESSION })],
        ["student-support", () => get(route(studentSupportGET), "student-support", { grade: "12", program: "JNV CoE" })],
        ["combined-reports GET", () => get(route(combinedReportsGET), "combined-reports", { session_id: COE_SESSION })],
        ["combined-reports POST", () => post(route(combinedReportsPOST), "combined-reports", { session_id: COE_SESSION, grade: 12 })],
        ["combined-reports job GET", () => get(route(jobGET), "combined-reports/coe-job", {}, { jobId: "coe-job" })],
        ["combined-reports job retry", () => post(route(retryPOST), "combined-reports/coe-job/retry", {}, { jobId: "coe-job" })],
      ];

      for (const [name, run] of calls) {
        const res = await run();
        expect({ name, status: res.status }).toEqual({ name, status: 403 });
      }
      expect(h.mockBigQuery).not.toHaveBeenCalled();
      expect(h.mockDeepDive).not.toHaveBeenCalled();
      expect(h.mockList).not.toHaveBeenCalled();
      expect(h.mockSubmit).not.toHaveBeenCalled();
      expect(h.mockJob).not.toHaveBeenCalled();
      expect(h.mockRetry).not.toHaveBeenCalled();
    });
  });
});

describe("canonical auth.school.udise_code when URL param is 5-digit school code (P2 #10)", () => {
  it("passes canonical udise_code (27000000002) instead of URL school code (JNV002) across analytics routes", async () => {
    signInAs("admin", "mixed");

    await grades();
    await overview({ program: "JNV CoE" });
    await get(route(testQuestionsGET), "test-questions", { grade: "12", sessionId: COE_SESSION });
    await get(route(studentQuestionsGET), "student-questions", { grade: "12", sessionId: COE_SESSION });
    await get(route(chapterTestReportGET), "chapter-test-report", { grade: "12", sessionId: COE_SESSION });
    await get(route(studentSupportGET), "student-support", { grade: "12", program: "JNV CoE" });
    await post(route(combinedReportsPOST), "combined-reports", { session_id: COE_SESSION, grade: 12 });

    const udiseParams = bigQueryReads()
      .map((r) => r.params?.udise)
      .filter((v): v is string => v !== undefined);
    expect(udiseParams.length).toBeGreaterThan(0);
    for (const u of udiseParams) {
      expect(u).toBe("27000000002");
    }
    expect(h.mockSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        school: expect.objectContaining({ udise: "27000000002", code: "JNV002" }),
      }),
    );
  });
});
