import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// The NVS Performance month detail route (#553) through the real gate and
// permission layer: only the session, the Postgres `query()` boundary and the
// BigQuery client are stubbed, so the matrix, read_only, the PMU pin (ADR
// 0007), School scope, the Paper catalogue (`session` rule), the warehouse
// reads and the rules run as in production.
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

const jnvSchool = { id: "9", code: "JNV001", name: "JNV Test", region: "South", af_school_category: "JNV" };

let permissionRow: Record<string, unknown> | null;
let school: Record<string, unknown> | null;
let sessionRows: Record<string, unknown>[];
let chapterRows: Record<string, unknown>[];
let questionRows: Record<string, unknown>[];
let chapterNameRows: Record<string, unknown>[];
let yearRows: Record<string, unknown>[];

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

const isSessionRead = (sql: string) => /FROM\s+session\b/.test(sql);
const isChapterTable = (sql: string) => sql.includes("fact_student_test_results_chapter_level");
// The School's chapter results, and the chapter names across every JNV (not bound to the School).
const isChapterRead = (sql: string) => isChapterTable(sql) && sql.includes("@udise");
const isChapterNamesRead = (sql: string) => isChapterTable(sql) && !sql.includes("@udise");
const isQuestionRead = (sql: string) => sql.includes("fact_student_test_results_question_level");
const isYearRead = (sql: string) => sql.includes("fact_student_test_results_overall");

async function get(month = "2026-11", udise = "JNV001") {
  return GET(new NextRequest(`http://localhost/api/school/${udise}/nvs-performance/months/${month}`), {
    params: Promise.resolve({ udise, month }),
  });
}

// `session` rows as the Paper catalogue reader's query returns them (IST wall clock).
const sessionRow = (session_id: string, platform_id: string, name: string, grade: string, start_time: string, end_time: string) => ({
  session_id,
  platform_id,
  name,
  grade,
  month: start_time.slice(0, 7),
  start_time,
  end_time,
  cms_test_id: null,
  cms_source_id: null,
});

// October: Grade 11 JEE. November: Grade 11 JEE set up twice (one Paper) and
// Grade 12 CLAT.
const SESSIONS = [
  sessionRow("501", "oct-g11-jee", "NVS G11 JEE October Test", "11", "2026-10-06 05:00:00", "2026-10-10 23:55:00"),
  sessionRow("601", "nov-g11-jee-a", "NVS G11 JEE November Test", "11", "2026-11-17 05:00:00", "2026-11-21 23:55:00"),
  sessionRow("602", "nov-g11-jee-b", "NVS G11 JEE November Test ", "11", "2026-11-18 05:00:00", "2026-11-21 23:55:00"),
  sessionRow("603", "nov-g12-clat", "NVS G12 CLAT November Test", "12", "2026-11-17 05:00:00", "2026-11-21 23:55:00"),
];

// One warehouse row per student × quiz × subject × chapter, as the chapter read returns it.
const chapterRow = (user_id: string, quiz_id: string, section: string, chapter: string, values: Record<string, unknown> = {}) => ({
  user_id,
  quiz_id,
  section,
  chapter,
  marks: 0,
  max_marks: 4,
  num_correct: 0,
  num_wrong: 0,
  num_partially_correct: 0,
  questions: 1,
  has_quiz_ended: true,
  priority_engineering: null,
  priority_medical: null,
  ...values,
});

// One distinct quiz × section × chapter name over every JNV NVS student, as the chapter names read returns it.
const chapterName = (quiz_id: string, section: string, chapter: string) => ({ quiz_id, section, chapter });

// One warehouse row per student × quiz × question, as the question read returns it.
const questionRow = (user_id: string, quiz_id: string, section: string, chapter: string, position: number, values: Record<string, unknown> = {}) => ({
  user_id,
  quiz_id,
  section,
  chapter,
  position,
  is_answered: false,
  is_correct: 0,
  time_spent: null,
  has_quiz_ended: true,
  ...values,
});

beforeEach(async () => {
  vi.resetAllMocks();
  vi.resetModules();
  ({ GET } = await import("./route"));
  school = jnvSchool;
  sessionRows = SESSIONS;
  chapterRows = [];
  questionRows = [];
  chapterNameRows = [];
  yearRows = [];
  permissionRow = row("pmu_govt_school_user");
  mockGetServerSession.mockResolvedValue({ user: { email } });
  mockBigQuery.mockImplementation(async ({ query }: { query: string }) => [
    isChapterRead(query)
      ? chapterRows
      : isChapterNamesRead(query)
        ? chapterNameRows
        : isYearRead(query)
          ? yearRows
          : questionRows,
  ]);
  mockQuery.mockImplementation(async (sql: string) => {
    if (sql.includes("FROM user_permission")) return permissionRow ? [permissionRow] : [];
    if (sql.includes("FROM school WHERE")) return school ? [school] : [];
    if (isSessionRead(sql)) return sessionRows;
    return [];
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

function expectNoDataRead() {
  const sqls = mockQuery.mock.calls.map(([sql]) => String(sql));
  expect(sqls.filter(isSessionRead)).toEqual([]);
  expect(mockBigQuery).not.toHaveBeenCalled();
}

describe("GET /api/school/[udise]/nvs-performance/months/[month] — gate", () => {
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

  it.each([["teacher"], ["program_manager"], ["program_admin"], ["holistic_mentorship_admin"], ["alumni_manager"]])(
    "refuses %s with 403 at an in-scope JNV School, before any data read",
    async (role) => {
      permissionRow = row(role, { level: 3, school_codes: null });

      const response = await get();

      expect(response.status).toBe(403);
      expectNoDataRead();
    },
  );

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

describe("GET /api/school/[udise]/nvs-performance/months/[month] — the month", () => {
  it.each([["2026-9"], ["november"], ["2026-13"], ["2026-11; DROP"]])(
    "answers 400 for a malformed month (%s), before any data read",
    async (month) => {
      const response = await get(month);

      expect(response.status).toBe(400);
      expectNoDataRead();
    },
  );

  it("answers 404 for a month with no Papers in the year's catalogue, without reading the warehouse", async () => {
    const response = await get("2026-09");

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "No Papers in this month" });
    expect(mockBigQuery).not.toHaveBeenCalled();
  });

  it("binds the School reads to the School, JNV NVS and the month's quiz ids, and the chapter names read to JNV NVS and the quiz ids, with no submitted-only filter, percentage or academic year", async () => {
    await get();

    const calls = mockBigQuery.mock.calls.map(([options]) => options);
    const chapter = calls.find((options) => isChapterRead(options.query));
    const question = calls.find((options) => isQuestionRead(options.query));
    const names = calls.find((options) => isChapterNamesRead(options.query));
    const quizIds = ["nov-g11-jee-a", "nov-g11-jee-b", "nov-g12-clat"];
    // 3 month reads (chapter, question, chapter names) + 1 year results read because
    // November has a merged Paper (nov-g11-jee-a + nov-g11-jee-b).
    expect(calls).toHaveLength(4);
    expect(names.params).toEqual({ program: "JNV NVS", quizIds });
    expect(names.query).toMatch(/SELECT DISTINCT/);
    expect(names.query).not.toMatch(/enrollment_user_id|student_full_name|marks_scored/);
    for (const read of [chapter, question, names]) {
      if (read !== names) {
        expect(read.params).toEqual({ udise: "JNV001", program: "JNV NVS", quizIds });
        expect(read.query).toMatch(/student_school_udise_code = @udise/);
      }
      expect(read.query).toMatch(/student_program = @program/);
      expect(read.query).toMatch(/IN UNNEST\(@quizIds\)/);
      expect(read.query).not.toMatch(/has_quiz_ended\s*(IS|=|!=|<>)/i);
      expect(read.query).not.toMatch(/SUBMITTED_ONLY|percentage|academic_year/i);
      expect(read.query).not.toMatch(/jee_priority|neet_priority/i);
      expect(read.query).not.toContain("JNV001");
      expect(read.query).not.toContain("nov-g11-jee-a");
    }
  });

  it("queries BigQuery with canonical auth.school.udise_code when addressed by school.code", async () => {
    school = { ...jnvSchool, code: "JNV001", udise_code: "27360205901" };

    const response = await get("2026-11", "JNV001");

    expect(response.status).toBe(200);
    const calls = mockBigQuery.mock.calls.map(([options]) => options);
    const schoolReads = calls.filter((options) => isChapterRead(options.query) || isQuestionRead(options.query) || isYearRead(options.query));
    expect(schoolReads).toHaveLength(3);
    for (const read of schoolReads) {
      expect(read.params.udise).toBe("27360205901");
    }
  });

  it("reads the warehouse once for repeated loads of a month within 60 seconds", async () => {
    await get();
    await get();

    expect(mockBigQuery).toHaveBeenCalledTimes(4);
  });

  it("answers 500 and logs only the error message when a warehouse read fails", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    mockBigQuery.mockRejectedValue(new Error("quota exceeded"));

    const response = await get();

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Failed to load NVS Performance" });
    const logged = JSON.stringify(consoleError.mock.calls);
    expect(logged).toContain("quota exceeded");
    expect(logged).not.toMatch(/JNV001|nov-g11/);
  });

  it("answers 500 when the session read fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM user_permission")) return [permissionRow];
      if (sql.includes("FROM school WHERE")) return [school];
      if (isSessionRead(sql)) throw new Error("statement timeout");
      return [];
    });

    const response = await get();

    expect(response.status).toBe(500);
    expect(mockBigQuery).not.toHaveBeenCalled();
  });

  // November Grade 11 JEE (one Paper of two sessions):
  // - Nisha (10) opened session a without submitting, then submitted session b:
  //   only b counts.
  // - Ravi (12) opened session a only, without submitting: a counts.
  // Physics: Kinematics is questions 1–3, Laws of Motion question 4.
  // Chapter level (PF-D0), over every JNV: JEE Physics has 3 chapter names
  // (Work and Energy only at other Schools), so JEE has chapters even though
  // this School's students met only 2; CLAT has one placeholder chapter per
  // section ("English"), so CLAT has no chapter level.
  function useNovember() {
    yearRows = [
      { user_id: "10", quiz_id: "nov-g11-jee-a", section: "overall", marks: 4, max_marks: 16, num_correct: 1, num_wrong: 0, num_partially_correct: 0, questions: 4, time_spent: 99, has_quiz_ended: false, name: "Nisha", grade: 11, stream: "engineering" },
      { user_id: "10", quiz_id: "nov-g11-jee-b", section: "overall", marks: 7, max_marks: 16, num_correct: 2, num_wrong: 2, num_partially_correct: 0, questions: 4, time_spent: 140, has_quiz_ended: true, name: "Nisha", grade: 11, stream: "engineering" },
      { user_id: "12", quiz_id: "nov-g11-jee-a", section: "overall", marks: 0, max_marks: 16, num_correct: 0, num_wrong: 0, num_partially_correct: 0, questions: 4, time_spent: 5, has_quiz_ended: false, name: "Ravi", grade: 11, stream: "engineering" },
      { user_id: "14", quiz_id: "nov-g12-clat", section: "overall", marks: 1, max_marks: 1, num_correct: 1, num_wrong: 0, num_partially_correct: 0, questions: 1, time_spent: 60, has_quiz_ended: true, name: "Maya", grade: 12, stream: "clat" },
    ];
    chapterNameRows = [
      chapterName("nov-g11-jee-a", "Physics", "Kinematics"),
      chapterName("nov-g11-jee-a", "Physics", "Laws of Motion"),
      chapterName("nov-g11-jee-b", "Physics", "Kinematics"),
      chapterName("nov-g11-jee-b", "Physics", "Work and Energy"),
      chapterName("nov-g12-clat", "English", "English"),
    ];
    chapterRows = [
      chapterRow("10", "nov-g11-jee-a", "Physics", "Kinematics", { marks: 4, max_marks: 12, num_correct: 1, questions: 3, has_quiz_ended: false }),
      chapterRow("10", "nov-g11-jee-b", "Physics", "Kinematics", { marks: 8, max_marks: 12, num_correct: 2, num_wrong: 1, questions: 3, priority_engineering: "High" }),
      chapterRow("10", "nov-g11-jee-b", "Physics", "Laws of Motion", { marks: -1, max_marks: 4, num_wrong: 1, questions: 1 }),
      chapterRow("12", "nov-g11-jee-a", "Physics", "Kinematics", { marks: 0, max_marks: 12, num_correct: null, num_wrong: null, num_partially_correct: null, questions: 3, has_quiz_ended: false, priority_engineering: "High" }),
      chapterRow("12", "nov-g11-jee-a", "Physics", "Laws of Motion", { marks: 0, max_marks: 4, has_quiz_ended: false }),
      chapterRow("14", "nov-g12-clat", "English", "English", { marks: 1, max_marks: 1, num_correct: 1 }),
    ];
    questionRows = [
      questionRow("10", "nov-g11-jee-a", "Physics", "Kinematics", 0, { is_answered: true, is_correct: 1, time_spent: 99, has_quiz_ended: false }),
      questionRow("10", "nov-g11-jee-b", "Physics", "Kinematics", 0, { is_answered: true, is_correct: 1, time_spent: 30 }),
      questionRow("10", "nov-g11-jee-b", "Physics", "Kinematics", 1, { is_answered: true, is_correct: 1, time_spent: 40 }),
      questionRow("10", "nov-g11-jee-b", "Physics", "Kinematics", 2, { is_answered: true, is_correct: 0, time_spent: 50 }),
      questionRow("10", "nov-g11-jee-b", "Physics", "Laws of Motion", 3, { is_answered: true, is_correct: 0, time_spent: 20 }),
      questionRow("12", "nov-g11-jee-a", "Physics", "Kinematics", 0, { time_spent: 5, has_quiz_ended: false }),
      questionRow("12", "nov-g11-jee-a", "Physics", "Kinematics", 1, { has_quiz_ended: false }),
      questionRow("12", "nov-g11-jee-a", "Physics", "Kinematics", 2, { has_quiz_ended: false }),
      questionRow("12", "nov-g11-jee-a", "Physics", "Laws of Motion", 3, { has_quiz_ended: false }),
      questionRow("14", "nov-g12-clat", "English", "English", 0, { is_answered: true, is_correct: 1, time_spent: 60 }),
    ];
  }

  it("returns each student's counted attempt per Paper, subject and chapter, with time from the questions", async () => {
    useNovember();

    const body = await (await get()).json();

    expect(body.month).toBe("2026-11");
    expect(body.chapters).toEqual([
      // Time 30 + 40 + 50 = 120 s; Kinematics starts at question 1.
      { userId: "10", paperKey: "2026-11/G11 JEE", subject: "Physics", chapter: "Kinematics", marks: 8, maxMarks: 12, correct: 2, attempted: 3, questions: 3, timeSpent: 120, chapterOrder: 1, priority: { engineering: "High", medical: null } },
      { userId: "10", paperKey: "2026-11/G11 JEE", subject: "Physics", chapter: "Laws of Motion", marks: -1, maxMarks: 4, correct: 0, attempted: 1, questions: 1, timeSpent: 20, chapterOrder: 4, priority: { engineering: null, medical: null } },
      { userId: "12", paperKey: "2026-11/G11 JEE", subject: "Physics", chapter: "Kinematics", marks: 0, maxMarks: 12, correct: null, attempted: null, questions: 3, timeSpent: 5, chapterOrder: 1, priority: { engineering: "High", medical: null } },
      { userId: "12", paperKey: "2026-11/G11 JEE", subject: "Physics", chapter: "Laws of Motion", marks: 0, maxMarks: 4, correct: 0, attempted: 0, questions: 1, timeSpent: null, chapterOrder: 4, priority: { engineering: null, medical: null } },
    ]);
  });

  it("gives a Paper no chapter level when every section has 2 or fewer chapter names across all JNVs", async () => {
    useNovember();
    // Without Work and Energy, JEE Physics has only 2 chapter names anywhere.
    chapterNameRows = chapterNameRows.filter((row) => row.chapter !== "Work and Energy");

    const body = await (await get()).json();

    expect(body.chapters).toEqual([]);
    expect(body.questions.map((question: { chapter: string | null }) => question.chapter)).toEqual([null, null, null, null, null]);
  });

  it("returns each question's counts at the School, counting a student once per Paper", async () => {
    useNovember();

    const body = await (await get()).json();

    expect(body.questions).toEqual([
      // Nisha's session b and Ravi's session a: 2 took the test.
      { paperKey: "2026-11/G11 JEE", subject: "Physics", chapter: "Kinematics", questionNumber: 1, tookTest: 2, correct: 1, incorrect: 0, notAttempted: 1 },
      { paperKey: "2026-11/G11 JEE", subject: "Physics", chapter: "Kinematics", questionNumber: 2, tookTest: 2, correct: 1, incorrect: 0, notAttempted: 1 },
      { paperKey: "2026-11/G11 JEE", subject: "Physics", chapter: "Kinematics", questionNumber: 3, tookTest: 2, correct: 0, incorrect: 1, notAttempted: 1 },
      { paperKey: "2026-11/G11 JEE", subject: "Physics", chapter: "Laws of Motion", questionNumber: 4, tookTest: 2, correct: 0, incorrect: 1, notAttempted: 1 },
      // CLAT has no chapter level: its questions carry no chapter.
      { paperKey: "2026-11/G12 CLAT", subject: "English", chapter: null, questionNumber: 1, tookTest: 1, correct: 1, incorrect: 0, notAttempted: 0 },
    ]);
  });
});
