import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// The NVS Performance read route (#553) through the real gate and permission
// layer: only the session, the Postgres `query()` boundary and the BigQuery
// client are stubbed, so the matrix, read_only, the PMU pin (ADR 0007), School
// scope, the roster loader, the Paper catalogue (`session` rule), the joining
// dates, the warehouse reads and the rules run as in production.
const { mockQuery, mockGetServerSession, mockBigQuery } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockGetServerSession: vi.fn(),
  mockBigQuery: vi.fn(),
}));
vi.mock("next-auth", () => ({ getServerSession: mockGetServerSession }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/db", () => ({ query: mockQuery }));
vi.mock("@/lib/bigquery", () => ({ getBigQueryClient: () => ({ query: mockBigQuery }) }));

// The route keeps warehouse reads in an in-process cache, so each test loads a
// fresh copy of it.
let GET: typeof import("./route").GET;

const email = "viewer@avantifellows.org";

const jnvSchool = {
  id: "9",
  code: "JNV001",
  name: "JNV Test",
  region: "South",
  af_school_category: "JNV",
};

const rosterRow = (overrides: Record<string, unknown>) => ({
  group_user_id: "gu-1",
  user_id: "10",
  student_pk_id: "100",
  first_name: "Nisha",
  last_name: "Rao",
  phone: "9876543210",
  student_id: "NVS001",
  apaar_id: null,
  grade: 11,
  stream: "Engineering",
  status: "enrolled",
  program_id: 64,
  program_name: "JNV NVS",
  student_program_ids: [64],
  dropout_program_ids: [],
  ...overrides,
});

// A mixed JNV School: NVS Students alongside CoE, Nodal and an NVS dropout.
const mixedRoster = [
  rosterRow({ group_user_id: "gu-1", user_id: "10", first_name: "Nisha", last_name: "Rao", student_id: "NVS001", grade: 11, stream: "engineering" }),
  rosterRow({ group_user_id: "gu-2", user_id: "11", first_name: "Chetan", last_name: "Coe", student_id: "COE001", grade: 11, program_id: 1, program_name: "JNV CoE", student_program_ids: [1] }),
  rosterRow({ group_user_id: "gu-3", user_id: "12", first_name: "Ravi", last_name: "Das", student_id: "NVS003", grade: 11, stream: "Science" }),
  rosterRow({ group_user_id: "gu-4", user_id: "13", first_name: "Deepa", last_name: "Drop", student_id: "NVS004", grade: 12, status: "dropout", student_program_ids: [], dropout_program_ids: [64] }),
  rosterRow({ group_user_id: "gu-5", user_id: "14", first_name: "Maya", last_name: "Iyer", student_id: "NVS002", grade: 12, stream: " MEDICAL " }),
  rosterRow({ group_user_id: "gu-6", user_id: "15", first_name: "Neel", last_name: "Nodal", student_id: "NOD001", grade: 12, program_id: 2, program_name: "JNV Nodal", student_program_ids: [2] }),
];

let permissionRow: Record<string, unknown> | null;
let school: Record<string, unknown> | null;
let roster: Record<string, unknown>[];
let sessionRows: Record<string, unknown>[];
let joiningRows: Record<string, unknown>[];
let yearRows: Record<string, unknown>[];
let availableRows: Record<string, unknown>[];
let summaryPaperRows: Record<string, unknown>[];
let summaryMonthRows: Record<string, unknown>[];
let mergedPaperRows: Record<string, unknown>[];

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

const isRosterRead = (sql: string) => sql.includes("program_dropout_audits");
const isSessionRead = (sql: string) => /FROM\s+session\b/.test(sql);
const isJoiningRead = (sql: string) => sql.includes("enrollment_record er");
const isYearRead = (sql: string) => sql.includes("@udise");
const isSummaryPaperRead = (sql: string) => sql.includes("fact_nvs_test_results_summary_overall");
const isSummaryMonthRead = (sql: string) => sql.includes("fact_nvs_test_results_summary_monthly");
// The merged-Paper comparison read: pools a Paper set up as several sessions from the fact table.
const isMergedPaperRead = (sql: string) => sql.includes("merged_sessions");
const isAvailableRead = (sql: string) =>
  !isYearRead(sql) && !isSummaryPaperRead(sql) && !isSummaryMonthRead(sql) && !isMergedPaperRead(sql);

function answerBigQuery({ query }: { query: string }) {
  if (isYearRead(query)) return [yearRows];
  if (isSummaryPaperRead(query)) return [summaryPaperRows];
  if (isSummaryMonthRead(query)) return [summaryMonthRows];
  if (isMergedPaperRead(query)) return [mergedPaperRows];
  return [availableRows];
}

async function get(udise = "JNV001") {
  return GET(new NextRequest(`http://localhost/api/school/${udise}/nvs-performance`), {
    params: Promise.resolve({ udise }),
  });
}

beforeEach(async () => {
  vi.resetAllMocks();
  vi.resetModules();
  ({ GET } = await import("./route"));
  vi.useFakeTimers({ toFake: ["Date"] });
  // 30 Nov 2026, 2:00 pm IST.
  vi.setSystemTime(new Date("2026-11-30T08:30:00.000Z"));
  school = jnvSchool;
  roster = mixedRoster;
  sessionRows = [];
  joiningRows = [];
  yearRows = [];
  availableRows = [];
  summaryPaperRows = [];
  summaryMonthRows = [];
  mergedPaperRows = [];
  permissionRow = row("pmu_govt_school_user");
  mockGetServerSession.mockResolvedValue({ user: { email } });
  mockBigQuery.mockImplementation(async (options: { query: string }) => answerBigQuery(options));
  mockQuery.mockImplementation(async (sql: string) => {
    if (sql.includes("FROM user_permission")) return permissionRow ? [permissionRow] : [];
    if (sql.includes("FROM school WHERE")) return school ? [school] : [];
    if (isRosterRead(sql)) return roster;
    if (isSessionRead(sql)) return sessionRows;
    if (isJoiningRead(sql)) return joiningRows;
    return [];
  });
});

afterEach(() => {
  vi.useRealTimers();
});

function expectNoDataRead() {
  const sqls = mockQuery.mock.calls.map(([sql]) => String(sql));
  expect(sqls.filter(isRosterRead)).toEqual([]);
  expect(sqls.filter(isSessionRead)).toEqual([]);
  expect(mockBigQuery).not.toHaveBeenCalled();
}

describe("GET /api/school/[udise]/nvs-performance — gate", () => {
  it("answers 401 when signed out, before any read", async () => {
    mockGetServerSession.mockResolvedValue(null);

    const response = await get();

    expect(response.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("answers 404 for an unknown School, before any data read", async () => {
    school = null;

    const response = await get();

    expect(response.status).toBe(404);
    expectNoDataRead();
  });

  it.each([
    ["teacher"],
    ["program_manager"],
    ["program_admin"],
    ["holistic_mentorship_admin"],
    ["alumni_manager"],
  ])("refuses %s with 403 at an in-scope JNV School, before any data read", async (role) => {
    permissionRow = row(role, { level: 3, school_codes: null });

    const response = await get();

    expect(response.status).toBe(403);
    expectNoDataRead();
  });

  it.each([
    ["admin", row("admin", { level: 3, school_codes: null })],
    ["pmu_manager", row("pmu_manager", { level: 3, school_codes: null })],
    ["pmu_govt_school_user", row("pmu_govt_school_user")],
  ])("refuses %s with 403 at a non-JNV School, before any data read", async (_role, permission) => {
    permissionRow = permission;
    school = { ...jnvSchool, af_school_category: "Punjab CoE" };

    const response = await get();

    expect(response.status).toBe(403);
    expectNoDataRead();
  });

  it("refuses a PMU user outside their Schools (the PMU pin) with 403", async () => {
    permissionRow = row("pmu_manager", { school_codes: ["JNV999"] });

    const response = await get();

    expect(response.status).toBe(403);
    expectNoDataRead();
  });

  it.each([
    ["admin", row("admin", { level: 3, school_codes: null })],
    ["read_only admin", row("admin", { level: 3, school_codes: null, read_only: true })],
    ["pmu_manager", row("pmu_manager")],
    ["read_only pmu_manager", row("pmu_manager", { read_only: true })],
    ["pmu_govt_school_user", row("pmu_govt_school_user")],
    ["read_only pmu_govt_school_user", row("pmu_govt_school_user", { read_only: true })],
  ])("answers 200 for %s at their JNV School", async (_label, permission) => {
    permissionRow = permission;

    const response = await get();

    expect(response.status).toBe(200);
  });
});

// `session` rows as the Paper catalogue reader's query returns them: times in
// IST wall clock (IST = UTC + 5:30, hand conversions beside expected values).
const sessionRow = (session_id: string, platform_id: string, name: string, grade: string, start_time: string, end_time: string) => ({
  session_id,
  session_key: `key-${session_id}`,
  platform_id,
  name,
  grade,
  month: start_time.slice(0, 7),
  start_time,
  end_time,
  cms_test_id: null,
  cms_source_id: null,
});

// One warehouse row per student × quiz × section, as the year read returns it.
const resultRow = (
  user_id: string,
  quiz_id: string,
  section: string,
  values: Partial<{
    marks: number | null;
    max_marks: number | null;
    num_correct: number | null;
    num_wrong: number | null;
    num_partially_correct: number | null;
    questions: number | null;
    time_spent: number | null;
    has_quiz_ended: boolean | null;
    name: string | null;
    grade: number | null;
    stream: string | null;
  }> = {},
) => ({
  user_id,
  quiz_id,
  section,
  marks: 0,
  max_marks: 300,
  num_correct: 0,
  num_wrong: 0,
  num_partially_correct: 0,
  questions: 75,
  time_spent: 3600,
  has_quiz_ended: true,
  name: null,
  grade: null,
  stream: null,
  ...values,
});

// October: Grade 11 JEE (results) and Grade 12 NEET (results elsewhere, nobody
// at this School opened it). November: Grade 11 JEE set up twice (one Paper)
// and Grade 12 NEET, whose results have not arrived.
function useOctoberAndNovember() {
  sessionRows = [
    sessionRow("501", "oct-g11-jee", "NVS G11 JEE October Test", "11", "2026-10-06 05:00:00", "2026-10-10 23:55:00"),
    sessionRow("502", "oct-g12-neet", "NVS G12 NEET October Test", "12", "2026-10-06 05:00:00", "2026-10-10 23:55:00"),
    sessionRow("601", "nov-g11-jee-a", "NVS G11 JEE November Test", "11", "2026-11-17 05:00:00", "2026-11-21 23:55:00"),
    sessionRow("602", "nov-g11-jee-b", "NVS G11 JEE November Test ", "11", "2026-11-18 05:00:00", "2026-11-21 23:55:00"),
    sessionRow("603", "nov-g12-neet", "NVS G12 NEET November Test", "12", "2026-11-17 05:00:00", "2026-11-21 23:55:00"),
  ];
  availableRows = [{ quiz_id: "oct-g11-jee" }, { quiz_id: "oct-g12-neet" }, { quiz_id: "nov-g11-jee-a" }, { quiz_id: "nov-g11-jee-b" }];
  // Ravi joined NVS on 5 Nov: counted for November only.
  joiningRows = [
    { user_id: "10", start_date: "2026-04-01" },
    { user_id: "12", start_date: "2026-11-05" },
    { user_id: "14", start_date: "2026-04-01" },
  ];
}

describe("GET /api/school/[udise]/nvs-performance — the year", () => {
  beforeEach(useOctoberAndNovember);

  it("returns no Papers, no results and only the listed Students when the year has no Papers yet", async () => {
    sessionRows = [];

    const response = await get();

    expect(await response.json()).toEqual({
      papers: [],
      enrolled: [],
      students: [
        { userId: "10", name: "Nisha Rao", studentId: "NVS001", grade: 11, examPreparingFor: "Engineering" },
        { userId: "12", name: "Ravi Das", studentId: "NVS003", grade: 11, examPreparingFor: null },
        { userId: "14", name: "Maya Iyer", studentId: "NVS002", grade: 12, examPreparingFor: "Medical" },
      ],
      results: [],
      region: "South",
      comparisons: { papers: [], months: [], subjects: [] },
      serverTime: "2026-11-30T08:30:00.000Z",
    });
    expect(mockBigQuery).not.toHaveBeenCalled();
  });

  it("returns the Paper catalogue with each Paper's status", async () => {
    yearRows = [resultRow("10", "oct-g11-jee", "overall"), resultRow("10", "nov-g11-jee-a", "overall")];
    // The day after November's NEET closed: its results are still on their way.
    vi.setSystemTime(new Date("2026-11-22T08:30:00.000Z"));

    const body = await (await get()).json();

    expect(body.papers).toEqual([
      {
        key: "2026-10/G11 JEE",
        month: "2026-10",
        seriesKey: "G11 JEE",
        seriesLabel: "Grade 11 · JEE",
        grade: 11,
        sessions: [{ quizId: "oct-g11-jee", sessionId: "501", sessionKey: "key-501", name: "NVS G11 JEE October Test" }],
        opensAt: "2026-10-05T23:30:00.000Z", // 6 Oct 05:00 IST
        closesAt: "2026-10-10T18:25:00.000Z", // 10 Oct 23:55 IST
        status: "results",
      },
      expect.objectContaining({ key: "2026-10/G12 NEET", status: "no_attempts" }),
      expect.objectContaining({
        key: "2026-11/G11 JEE",
        sessions: [
          expect.objectContaining({ quizId: "nov-g11-jee-a", sessionId: "601", sessionKey: "key-601" }),
          expect.objectContaining({ quizId: "nov-g11-jee-b", sessionId: "602", sessionKey: "key-602" }),
        ],
        status: "results",
      }),
      expect.objectContaining({ key: "2026-11/G12 NEET", status: "awaiting_results" }),
    ]);
  });

  it("counts a Paper with no results anywhere one day after it closed as closed with no results, not held", async () => {
    yearRows = [resultRow("10", "oct-g11-jee", "overall")];

    const body = await (await get()).json();

    expect(body.papers).toContainEqual(expect.objectContaining({ key: "2026-11/G12 NEET", status: "closed_no_results" }));
  });

  it("decides every Paper's status on the loader's own clock", async () => {
    yearRows = [resultRow("10", "oct-g11-jee", "overall")];
    const { loadNvsPerformance } = await import("@/lib/nvs-performance");

    // The system clock says 30 Nov; the loader is told it is 22 Nov, the day after November's NEET closed.
    const data = await loadNvsPerformance({ schoolId: "9", udise: "JNV001", region: "South" }, new Date("2026-11-22T08:30:00.000Z"));

    expect(data.serverTime).toBe("2026-11-22T08:30:00.000Z");
    expect(data.papers).toContainEqual(expect.objectContaining({ key: "2026-11/G12 NEET", status: "awaiting_results" }));
  });

  it("returns each student's overall and per-subject result on a Paper, counting a merged Paper once", async () => {
    yearRows = [
      resultRow("10", "oct-g11-jee", "overall", { marks: 120, max_marks: 300, num_correct: 40, num_wrong: 15, num_partially_correct: 5, questions: 75, time_spent: 7200, has_quiz_ended: true }),
      resultRow("10", "oct-g11-jee", "Physics", { marks: -3, max_marks: 100, num_correct: 5, num_wrong: 10, num_partially_correct: null, questions: 25, time_spent: 2400, has_quiz_ended: true }),
      // Nisha opened both November sessions; only the second was submitted.
      resultRow("10", "nov-g11-jee-a", "overall", { marks: 10, has_quiz_ended: false }),
      resultRow("10", "nov-g11-jee-b", "overall", { marks: 90, num_correct: 30, num_wrong: 20, questions: 75, time_spent: 5000, has_quiz_ended: true }),
      // Ravi opened November but did not submit; nothing is known about his answers.
      resultRow("12", "nov-g11-jee-a", "overall", { marks: null, max_marks: 300, num_correct: null, num_wrong: null, num_partially_correct: null, questions: 75, time_spent: null, has_quiz_ended: false }),
    ];

    const body = await (await get()).json();

    expect(body.results).toEqual([
      {
        userId: "10",
        paperKey: "2026-10/G11 JEE",
        quizId: "oct-g11-jee",
        submitted: true,
        overall: { marks: 120, maxMarks: 300, correct: 40, attempted: 60, questions: 75, timeSpent: 7200 },
        subjects: [{ subject: "Physics", marks: -3, maxMarks: 100, correct: 5, attempted: 15, questions: 25, timeSpent: 2400 }],
      },
      {
        userId: "10",
        paperKey: "2026-11/G11 JEE",
        quizId: "nov-g11-jee-b",
        submitted: true,
        overall: { marks: 90, maxMarks: 300, correct: 30, attempted: 50, questions: 75, timeSpent: 5000 },
        subjects: [],
      },
      {
        userId: "12",
        paperKey: "2026-11/G11 JEE",
        quizId: "nov-g11-jee-a",
        submitted: false,
        overall: { marks: null, maxMarks: 300, correct: null, attempted: null, questions: 75, timeSpent: null },
        subjects: [],
      },
    ]);
  });

  it("lists the enrolled students per month and grade with the Test Attendance joining rule, ignoring closed_no_results Papers", async () => {
    // On 30 Nov, November's Grade 12 NEET is closed_no_results (never held), so Grade 12 has no enrolled group for November.
    const body = await (await get()).json();

    expect(body.enrolled).toEqual([
      { month: "2026-10", grade: 11, userIds: ["10"] },
      { month: "2026-10", grade: 12, userIds: ["14"] },
      { month: "2026-11", grade: 11, userIds: ["10", "12"] },
    ]);
  });

  it("lists a student with a result who is not on the Test Attendance list, named from the warehouse", async () => {
    yearRows = [resultRow("20", "oct-g11-jee", "overall", { name: "Arun Kumar", grade: 11, stream: "medical" })];

    const body = await (await get()).json();

    expect(body.students).toContainEqual({ userId: "20", name: "Arun Kumar", studentId: null, grade: 11, examPreparingFor: "Medical" });
    expect(body.results.map((result: { userId: string }) => result.userId)).toEqual(["20"]);
  });

  it("binds the year read to the School, JNV NVS and the year's quiz ids, with no submitted-only filter, percentage or academic year", async () => {
    await get();

    const calls = mockBigQuery.mock.calls.map(([options]) => options);
    const year = calls.find((options) => isYearRead(options.query));
    const available = calls.find((options) => isAvailableRead(options.query));
    const quizIds = ["nov-g11-jee-a", "nov-g11-jee-b", "nov-g12-neet", "oct-g11-jee", "oct-g12-neet"];
    expect(year.params).toEqual({ udise: "JNV001", program: "JNV NVS", quizIds });
    expect(year.query).toMatch(/student_school_udise_code = @udise/);
    expect(year.query).toMatch(/student_program = @program/);
    expect(year.query).toMatch(/IN UNNEST\(@quizIds\)/);
    expect(available.params).toEqual({ program: "JNV NVS", quizIds });
    expect(available.query).toMatch(/student_program = @program/);
    expect(available.query).toMatch(/IN UNNEST\(@quizIds\)/);
    for (const { query } of [year, available]) {
      expect(query).not.toMatch(/has_quiz_ended\s*(IS|=|!=|<>)/i);
      expect(query).not.toMatch(/SUBMITTED_ONLY|percentage|academic_year/i);
      expect(query).not.toContain("JNV001");
      expect(query).not.toContain("oct-g11-jee");
    }
  });

  it("queries BigQuery with canonical auth.school.udise_code when addressed by school.code", async () => {
    school = { ...jnvSchool, code: "JNV001", udise_code: "27360205901" };

    const response = await get("JNV001");

    expect(response.status).toBe(200);
    const year = mockBigQuery.mock.calls.map(([options]) => options).find((options) => isYearRead(options.query));
    expect(year.params.udise).toBe("27360205901");
  });

  it("gives a PMU viewer at a mixed School only JNV NVS students", async () => {
    permissionRow = row("pmu_manager");

    const body = await (await get()).json();

    expect(body.students.map((student: { name: string }) => student.name)).toEqual(["Nisha Rao", "Ravi Das", "Maya Iyer"]);
    const year = mockBigQuery.mock.calls.map(([options]) => options).find((options) => isYearRead(options.query));
    expect(year.params.program).toBe("JNV NVS");
  });

  it("reads the warehouse once for repeated loads within 60 seconds", async () => {
    await get();
    await get();

    // The year, which quiz ids have results, and the three comparison reads
    // (single-session summary, merged November Grade 11 JEE, months).
    expect(mockBigQuery).toHaveBeenCalledTimes(5);
  });

  it("answers 500 and logs only the error message when a warehouse read fails", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    mockBigQuery.mockRejectedValue(new Error("quota exceeded"));

    const response = await get();

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Failed to load NVS Performance" });
    const logged = JSON.stringify(consoleError.mock.calls);
    expect(logged).toContain("quota exceeded");
    expect(logged).not.toMatch(/Nisha|NVS001|"10"/);
    consoleError.mockRestore();
  });

  it("returns the all-JNV and School-region comparison figures for the year's Papers", async () => {
    summaryPaperRows = [
      { quiz_id: "oct-g11-jee", section: "overall", scope_type: "all", score_student_count: 9, sum_score: 4.6, accuracy_student_count: 8, sum_accuracy: 4.0, attempt_rate_student_count: 9, sum_attempt_rate: 7.2, time_student_count: 9, sum_time_spent_seconds: 54000 },
      // BigQuery may send NUMERIC as a string.
      { quiz_id: "oct-g11-jee", section: "Overall ", scope_type: "region", score_student_count: 1, sum_score: "-0.05", accuracy_student_count: 0, sum_accuracy: 0, attempt_rate_student_count: 1, sum_attempt_rate: 0.1, time_student_count: 1, sum_time_spent_seconds: 600 },
      // A subject section (#598): its pooled score for Subjects weak again and again.
      { quiz_id: "oct-g11-jee", section: "Physics", scope_type: "all", score_student_count: 9, sum_score: 1.8, accuracy_student_count: 9, sum_accuracy: 3, attempt_rate_student_count: 9, sum_attempt_rate: 6, time_student_count: 9, sum_time_spent_seconds: 18000 },
      { quiz_id: "oct-g11-jee", section: "Chemistry", scope_type: "region", score_student_count: 1, sum_score: "0.25", accuracy_student_count: null, sum_accuracy: null, attempt_rate_student_count: null, sum_attempt_rate: null, time_student_count: null, sum_time_spent_seconds: null },
    ];
    summaryMonthRows = [
      { month: "2026-10", grade_type: "all", test_grade: null, scope_type: "all", attempted_student_count: 890, enrolled_or_attempted_student_count: 1000 },
      { month: "2026-10", grade_type: "grade", test_grade: 11, scope_type: "region", attempted_student_count: 40, enrolled_or_attempted_student_count: null },
    ];
    // November Grade 11 JEE (two sessions): one deduplicated row, keyed under its first quiz id.
    mergedPaperRows = [
      { quiz_id: "nov-g11-jee-a", section: "overall", scope_type: "all", score_student_count: 3, sum_score: "0.9", accuracy_student_count: 3, sum_accuracy: 1.5, attempt_rate_student_count: 3, sum_attempt_rate: 2.4, time_student_count: 3, sum_time_spent_seconds: 21600 },
    ];

    const body = await (await get()).json();

    expect(body.comparisons).toEqual({
      papers: [
        { quizId: "oct-g11-jee", scope: "all", scoreStudentCount: 9, sumScore: 4.6, accuracyStudentCount: 8, sumAccuracy: 4, attemptRateStudentCount: 9, sumAttemptRate: 7.2, timeStudentCount: 9, sumTimeSpentSeconds: 54000 },
        { quizId: "oct-g11-jee", scope: "region", scoreStudentCount: 1, sumScore: -0.05, accuracyStudentCount: 0, sumAccuracy: 0, attemptRateStudentCount: 1, sumAttemptRate: 0.1, timeStudentCount: 1, sumTimeSpentSeconds: 600 },
        { quizId: "nov-g11-jee-a", scope: "all", scoreStudentCount: 3, sumScore: 0.9, accuracyStudentCount: 3, sumAccuracy: 1.5, attemptRateStudentCount: 3, sumAttemptRate: 2.4, timeStudentCount: 3, sumTimeSpentSeconds: 21600 },
      ],
      months: [
        { month: "2026-10", grade: null, scope: "all", attemptedStudentCount: 890, enrolledOrAttemptedStudentCount: 1000 },
        { month: "2026-10", grade: 11, scope: "region", attemptedStudentCount: 40, enrolledOrAttemptedStudentCount: null },
      ],
      subjects: [
        { quizId: "oct-g11-jee", scope: "all", subject: "Physics", scoreStudentCount: 9, sumScore: 1.8 },
        { quizId: "oct-g11-jee", scope: "region", subject: "Chemistry", scoreStudentCount: 1, sumScore: 0.25 },
      ],
    });
  });

  it("binds the comparison reads to the year's quiz ids, its months and the School's region, never interpolated", async () => {
    await get();

    const calls = mockBigQuery.mock.calls.map(([options]) => options);
    const papers = calls.find((options) => isSummaryPaperRead(options.query));
    const months = calls.find((options) => isSummaryMonthRead(options.query));
    // November Grade 11 JEE is set up twice (one Paper): read from the fact table instead, each student counted once.
    expect(papers.params).toEqual({ quizIds: ["nov-g12-neet", "oct-g11-jee", "oct-g12-neet"], region: "South" });
    const merged = calls.find((options) => isMergedPaperRead(options.query));
    expect(merged.params).toEqual({
      program: "JNV NVS",
      quizIds: ["nov-g11-jee-a", "nov-g11-jee-b"],
      paperIds: ["nov-g11-jee-a", "nov-g11-jee-a"],
      sessionOrder: [0, 1],
      region: "South",
    });
    expect(merged.query).not.toContain("nov-g11-jee");
    expect(merged.query).not.toContain("South");
    expect(merged.query).not.toContain("JNV001");
    expect(papers.query).toMatch(/IN UNNEST\(@quizIds\)/);
    expect(papers.query).toMatch(/region = @region/);
    expect(months.params).toEqual({ months: ["2026-10", "2026-11"], region: "South" });
    expect(months.query).toMatch(/IN UNNEST\(@months\)/);
    expect(months.query).toMatch(/region = @region/);
    for (const { query } of [papers, months]) {
      expect(query).not.toContain("South");
      expect(query).not.toContain("oct-g11-jee");
      expect(query).not.toContain("2026-10");
    }
  });

  it("binds a School with no region as a null region, so only the all-JNV rows come back", async () => {
    school = { ...jnvSchool, region: null };

    await get();

    const papers = mockBigQuery.mock.calls.map(([options]) => options).find((options) => isSummaryPaperRead(options.query));
    expect(papers.params.region).toBeNull();
    expect(papers.types.region).toBe("STRING");
  });

  it("still loads the year, with comparisons not available, when a comparison read fails (the tables may not exist yet)", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    yearRows = [resultRow("10", "oct-g11-jee", "overall")];
    mockBigQuery.mockImplementation(async (options: { query: string }) => {
      if (isSummaryMonthRead(options.query)) throw new Error("Not found: Table fact_nvs_test_results_summary_monthly");
      return answerBigQuery(options);
    });

    const response = await get();

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.comparisons).toBeNull();
    expect(body.results).toHaveLength(1);
    const logged = JSON.stringify(consoleError.mock.calls);
    expect(logged).toContain("Not found");
    expect(logged).not.toMatch(/Nisha|NVS001|"10"/);
    consoleError.mockRestore();
  });

  it("answers 500 when the session read fails", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM user_permission")) return [permissionRow];
      if (sql.includes("FROM school WHERE")) return [school];
      if (isRosterRead(sql)) return roster;
      if (isSessionRead(sql)) throw new Error("statement timeout");
      return [];
    });

    const response = await get();

    expect(response.status).toBe(500);
    consoleError.mockRestore();
  });
});
