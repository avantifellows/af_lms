import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// The Exam Data Tab read route (#613) through the real gate, permission
// layer, NVS exam list reader and rules: only the session and the Postgres
// `query()` boundary are stubbed. Expected values are written by hand from
// the PRD (§2, §4, §7), never recomputed.
const { mockQuery, mockGetServerSession } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockGetServerSession: vi.fn(),
}));
vi.mock("next-auth", () => ({ getServerSession: mockGetServerSession }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/db", () => ({ query: mockQuery }));

import { GET } from "./route";
import { ALL_EXAM_STUDENTS, EXAM_PREPARING_FOR_NOT_SET, filterExamStudents } from "@/lib/nvs-exam-rules";
import type { ExamDataStudent } from "@/types/exam-data";

const email = "viewer@avantifellows.org";

const jnvSchool = {
  id: "9",
  code: "JNV001",
  name: "JNV Test",
  region: "South",
  af_school_category: "JNV",
};

// One row of the year's NVS exam list as Postgres returns it (bigint ids as text).
const configRow = (overrides: Record<string, unknown>) => ({
  id: "1",
  exam_id: "11",
  exam_name: "JEE Mains",
  exam_session: 1,
  exam_preparing_for: "Engineering",
  opens_on: null,
  closes_on: null,
  visible: true,
  to_record_off: false,
  ...overrides,
});

// One School roster row as Postgres returns it (bigint ids as text): a Grade 12
// Student in a current JNV NVS batch unless overridden.
const rosterRow = (id: number, overrides: Record<string, unknown> = {}) => ({
  group_user_id: `gu-${id}`,
  user_id: `u-${id}`,
  student_pk_id: String(id),
  first_name: "Asha",
  last_name: "Patel",
  gender: "Female",
  student_id: null,
  pen_number: null,
  apaar_id: null,
  category: null,
  stream: null,
  status: "active",
  grade: 12,
  program_name: "JNV NVS",
  program_id: 64,
  student_program_ids: [64],
  ...overrides,
});

// One `student_exam_record` row as Postgres returns it.
const examRecord = (id: number, studentId: number, examId: number, overrides: Record<string, unknown> = {}) => ({
  id: String(id),
  student_id: String(studentId),
  exam_id: String(examId),
  exam_year: 2027,
  application_status: "applied",
  application_number: null,
  not_applied_reason: null,
  sessions_applied: null,
  session_not_applied: null,
  ...overrides,
});

let permissionRow: Record<string, unknown> | null;
let school: Record<string, unknown> | null;
let examRows: Record<string, unknown>[];
/** The roster of School 9 (JNV001); any other School id reads an empty roster. */
let rosterRows: Record<string, unknown>[];
/** Every `student_exam_record` row in the database, whichever School the Student is at. */
let examRecordRows: Array<ReturnType<typeof examRecord>>;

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

/** The stub database: answers each read the way Postgres would for the rows above. */
async function database(sql: string, params: unknown[] = []) {
  if (sql.includes("FROM user_permission")) return permissionRow ? [permissionRow] : [];
  if (sql.includes("FROM school WHERE")) return school ? [school] : [];
  if (isExamListRead(sql)) return examRows;
  if (isRosterRead(sql)) return String(params[0]) === "9" ? rosterRows : [];
  if (isExamRecordRead(sql)) {
    // The loader's one read: these Students, this exam year, these exams, oldest first.
    const [studentIds, examYear, examIds] = params as [number[], number, number[]];
    return examRecordRows
      .filter(
        (record) =>
          studentIds.map(Number).includes(Number(record.student_id)) &&
          Number(record.exam_year) === Number(examYear) &&
          examIds.map(Number).includes(Number(record.exam_id)),
      )
      .sort((a, b) => Number(a.id) - Number(b.id));
  }
  return [];
}

async function get(udise = "JNV001") {
  return GET(new NextRequest(`http://localhost/api/school/${udise}/exam-data`), {
    params: Promise.resolve({ udise }),
  });
}

function expectNoExamListRead() {
  const sqls = mockQuery.mock.calls.map(([sql]) => String(sql));
  expect(sqls.filter(isExamListRead)).toEqual([]);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  // 10 Dec 2026, 12:00 noon IST.
  vi.setSystemTime(new Date("2026-12-10T06:30:00.000Z"));
  school = jnvSchool;
  examRows = [configRow({ id: "1", opens_on: "2026-11-01", closes_on: "2026-11-30" })];
  // One listed Student, so the School has the tab (QA-09: none is a 403).
  rosterRows = [rosterRow(101)];
  examRecordRows = [];
  permissionRow = row("pmu_govt_school_user");
  mockGetServerSession.mockResolvedValue({ user: { email } });
  mockQuery.mockImplementation(database);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("GET /api/school/[udise]/exam-data — gate", () => {
  it("answers 401 when signed out, before any read", async () => {
    mockGetServerSession.mockResolvedValue(null);

    const response = await get();

    expect(response.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("answers 404 for an unknown School, before checking access", async () => {
    school = null;

    const response = await get("NOPE");

    expect(response.status).toBe(404);
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes("FROM user_permission"))).toBe(false);
    expectNoExamListRead();
  });

  it.each([
    ["teacher"],
    ["program_manager"],
    ["program_admin"],
    ["holistic_mentorship_admin"],
    ["alumni_manager"],
  ])("refuses %s with 403 at an in-scope JNV School, without reading the exam list", async (role) => {
    permissionRow = row(role);

    const response = await get();

    expect(response.status).toBe(403);
    expectNoExamListRead();
  });

  it.each([
    ["pmu_manager", row("pmu_manager", { school_codes: ["JNV999"] })],
    ["pmu_govt_school_user", row("pmu_govt_school_user", { school_codes: ["JNV999"] })],
  ])("refuses a %s outside their Schools with 403", async (_role, permission) => {
    permissionRow = permission;

    const response = await get();

    expect(response.status).toBe(403);
    expectNoExamListRead();
  });

  it.each([
    ["admin", row("admin", { level: 3, school_codes: null })],
    ["pmu_manager", row("pmu_manager", { level: 3, school_codes: null })],
    ["pmu_govt_school_user", row("pmu_govt_school_user")],
  ])("refuses %s with 403 at a non-JNV School", async (_role, permission) => {
    permissionRow = permission;
    school = { ...jnvSchool, af_school_category: "Punjab CoE" };

    const response = await get();

    expect(response.status).toBe(403);
    expectNoExamListRead();
  });

  // QA-09: every CoE/Nodal physical centre sits at a JNV School, so "is JNV"
  // is not enough. The School page's rule for the tab is the gate's too: the
  // roster must have a listed Student (Grade 12, current JNV NVS batch, not
  // dropped out). Admin included.
  describe.each([
    ["admin", row("admin", { level: 3, school_codes: null })],
    ["read_only admin", row("admin", { level: 3, school_codes: null, read_only: true })],
    ["pmu_manager", row("pmu_manager")],
    ["pmu_govt_school_user", row("pmu_govt_school_user")],
  ])("as %s", (_label, permission) => {
    it.each([
      ["a physical JNV CoE/Nodal School (its Students are in CoE programs only)", [
        rosterRow(201, { program_name: "JNV CoE", program_id: 1, student_program_ids: [1] }),
        rosterRow(202, { grade: 11, program_name: "JNV Nodal", program_id: 2, student_program_ids: [2] }),
      ]],
      ["a JNV School with an empty roster", []],
      ["a JNV School whose NVS Students are Grade 11 only", [rosterRow(203, { grade: 11 })]],
      ["a JNV School whose only Grade 12 NVS Student dropped out", [rosterRow(204, { status: "dropout", student_program_ids: [] })]],
    ])("refuses with 403 at %s, without reading the exam list or any entry", async (_school, roster) => {
      permissionRow = permission;
      rosterRows = roster;

      const response = await get();

      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: "Access denied" });
      expectNoExamListRead();
      expect(mockQuery.mock.calls.filter(([sql]) => isExamRecordRead(String(sql)))).toEqual([]);
    });
  });
});

describe("GET /api/school/[udise]/exam-data — success", () => {
  it.each([
    ["admin", row("admin", { level: 3, school_codes: null }), true],
    ["read_only admin", row("admin", { level: 3, school_codes: null, read_only: true }), false],
    ["pmu_manager", row("pmu_manager"), true],
    ["read_only pmu_manager", row("pmu_manager", { read_only: true }), false],
    ["pmu_govt_school_user", row("pmu_govt_school_user"), true],
    ["read_only pmu_govt_school_user", row("pmu_govt_school_user", { read_only: true }), false],
  ])("answers 200 for %s, with canEdit %s", async (_label, permission, canEdit) => {
    permissionRow = permission;

    const response = await get();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      examYear: 2027,
      academicYear: "2026-2027",
      today: "2026-12-10",
      canEdit,
      exams: [
        {
          id: 1,
          name: "JEE Mains Session 1",
          examPreparingFor: "Engineering",
          opensOn: "2026-11-01",
          closesOn: "2026-11-30",
          inToRecord: true,
        },
      ],
      students: [
        { id: 101, name: "Asha Patel", studentId: null, apaarId: null, category: null, gender: "Female", examPreparingFor: null, applications: {}, sharedNumbers: {} },
      ],
    });
  });
});

// The year's list, in id order; today is 10 Dec 2026 (IST). NDA (config 6) is
// hidden. `exam_id` is the `exam` row: both JEE Mains sessions share exam 11.
const mixedList = () => [
  configRow({ id: "1", exam_id: "11", exam_name: "JEE Mains", exam_session: 1, exam_preparing_for: "Engineering", opens_on: "2026-11-01", closes_on: "2026-11-30" }),
  configRow({ id: "2", exam_id: "11", exam_name: "JEE Mains", exam_session: 2, exam_preparing_for: "Engineering", opens_on: "2027-01-20", closes_on: "2027-02-20" }),
  configRow({ id: "3", exam_id: "12", exam_name: "NEET", exam_session: null, exam_preparing_for: "Medical", opens_on: "2026-12-10", closes_on: "2027-01-07" }),
  configRow({ id: "4", exam_id: "13", exam_name: "CUET", exam_session: null, exam_preparing_for: null }),
  configRow({ id: "5", exam_id: "14", exam_name: "CLAT", exam_session: null, exam_preparing_for: "CLAT", opens_on: "2026-10-01", closes_on: "2026-10-31", to_record_off: true }),
  configRow({ id: "6", exam_id: "15", exam_name: "NDA", exam_session: null, exam_preparing_for: "NDA", opens_on: "2026-11-01", closes_on: "2026-12-31", visible: false }),
  configRow({ id: "7", exam_id: "16", exam_name: "JEE Advanced", exam_session: null, exam_preparing_for: "Engineering", opens_on: "2026-12-01", closes_on: null }),
];

describe("GET /api/school/[udise]/exam-data — the year's visible NVS Exams", () => {

  it("leaves hidden exams out, lists the rest in list order and applies In To record for today", async () => {
    examRows = mixedList();

    const body = await (await get()).json();

    expect(body.exams).toEqual([
      { id: 1, name: "JEE Mains Session 1", examPreparingFor: "Engineering", opensOn: "2026-11-01", closesOn: "2026-11-30", inToRecord: true },
      { id: 2, name: "JEE Mains Session 2", examPreparingFor: "Engineering", opensOn: "2027-01-20", closesOn: "2027-02-20", inToRecord: false, session1ExamId: 1 },
      { id: 7, name: "JEE Advanced", examPreparingFor: "Engineering", opensOn: "2026-12-01", closesOn: null, inToRecord: false },
      { id: 3, name: "NEET", examPreparingFor: "Medical", opensOn: "2026-12-10", closesOn: "2027-01-07", inToRecord: true },
      { id: 5, name: "CLAT", examPreparingFor: "CLAT", opensOn: "2026-10-01", closesOn: "2026-10-31", inToRecord: false },
      { id: 4, name: "CUET", examPreparingFor: null, opensOn: null, closesOn: null, inToRecord: false },
    ]);
  });

  it("omits session1ExamId on Session 2 when Session 1 is hidden", async () => {
    examRows = mixedList().map((exam) => (exam.id === "1" ? { ...exam, visible: false } : exam));

    const body = await (await get()).json();

    expect(body.exams.find((exam: { id: number }) => exam.id === 2)).toEqual({
      id: 2,
      name: "JEE Mains Session 2",
      examPreparingFor: "Engineering",
      opensOn: "2027-01-20",
      closesOn: "2027-02-20",
      inToRecord: false,
    });
  });

  it.each([
    ["one second before IST midnight", "2026-12-09T18:29:59.000Z", "2026-12-09", false],
    ["at IST midnight on Opens", "2026-12-09T18:30:00.000Z", "2026-12-10", true],
  ])("uses the server's IST date: %s", async (_label, now, today, neetInToRecord) => {
    vi.setSystemTime(new Date(now));
    examRows = [configRow({ id: "3", exam_name: "NEET", exam_session: null, exam_preparing_for: "Medical", opens_on: "2026-12-10", closes_on: "2027-01-07" })];

    const body = await (await get()).json();

    expect(body.today).toBe(today);
    expect(body.exams).toEqual([
      { id: 3, name: "NEET", examPreparingFor: "Medical", opensOn: "2026-12-10", closesOn: "2027-01-07", inToRecord: neetInToRecord },
    ]);
  });

  it("answers an empty list when no NVS Exam is visible", async () => {
    examRows = [configRow({ id: "6", visible: false })];

    const body = await (await get()).json();

    expect(body.exams).toEqual([]);
  });

  it("is never cached", async () => {
    const response = await get();

    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("reads exam year 2027's list through a placeholder and selects no password column", async () => {
    await get();

    const examListCalls = mockQuery.mock.calls.filter(([sql]) => isExamListRead(String(sql)));
    expect(examListCalls).toHaveLength(1);
    expect(examListCalls[0][1]).toEqual([2027]);
    expect(String(examListCalls[0][0])).toMatch(/\$1/);
    expect(mockQuery.mock.calls.map(([sql]) => String(sql)).join("\n")).not.toMatch(/password/i);
  });

  it("answers 500 when the list cannot be read, logging the error message only", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM user_permission")) return [permissionRow];
      if (sql.includes("FROM school WHERE")) return [school];
      throw new Error('relation "lms_nvs_exam_config" does not exist');
    });

    const response = await get();

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Failed to load Exam Data" });
    expect(consoleError).toHaveBeenCalledWith("Exam Data load failed:", 'relation "lms_nvs_exam_config" does not exist');
    consoleError.mockRestore();
  });
});

describe("GET /api/school/[udise]/exam-data — the School's listed Students", () => {
  // JNV001's roster as the School roster read returns it (grade, then name).
  const mixedRoster = () => [
    rosterRow(104, { first_name: "Diya", last_name: "Mehta", grade: 11, stream: "engineering" }),
    rosterRow(101, { first_name: "Asha", last_name: "Patel", student_id: "2401001", apaar_id: "111122223333", category: "OBC", stream: "engineering" }),
    rosterRow(102, { first_name: "Bhavin", last_name: "Shah", gender: "Male", apaar_id: " 999988887777 ", category: "Gen", stream: "Medical", program_name: "JNV CoE", program_id: 1, student_program_ids: [1, 64] }),
    rosterRow(103, { first_name: "Chirag", last_name: "Dave", gender: "Male", status: "dropout", student_program_ids: [] }),
    rosterRow(105, { first_name: "Esha", last_name: "Rao", program_name: "JNV CoE", program_id: 1, student_program_ids: [1] }),
    rosterRow(106, { first_name: "Farhan", last_name: null, gender: null, stream: "  " }),
  ];

  it("lists only the listed Students of a mixed roster: no dropout, Grade 11 or non-NVS Student", async () => {
    rosterRows = mixedRoster();

    const body = await (await get()).json();

    expect(body.students).toEqual([
      { id: 101, name: "Asha Patel", studentId: "2401001", apaarId: "111122223333", category: "OBC", gender: "Female", examPreparingFor: "Engineering", applications: {}, sharedNumbers: {} },
      { id: 102, name: "Bhavin Shah", studentId: null, apaarId: "999988887777", category: "Gen", gender: "Male", examPreparingFor: "Medical", applications: {}, sharedNumbers: {} },
      { id: 106, name: "Farhan", studentId: null, apaarId: null, category: null, gender: null, examPreparingFor: null, applications: {}, sharedNumbers: {} },
    ]);
  });

  it("reads an unrecognised Exam Preparing For (\"PCM\") as none, so the Not set filter lists that Student", async () => {
    rosterRows = [
      rosterRow(101, { first_name: "Asha", last_name: "Patel", stream: "PCM" }),
      rosterRow(102, { first_name: "Bhavin", last_name: "Shah", stream: " nda " }),
    ];

    const body = await (await get()).json();

    expect(body.students.map((student: { examPreparingFor: string | null }) => student.examPreparingFor)).toEqual([
      null,
      "NDA",
    ]);
    const notSet = filterExamStudents<ExamDataStudent>(body.students, 3, {
      ...ALL_EXAM_STUDENTS,
      examPreparingFor: EXAM_PREPARING_FOR_NOT_SET,
    });
    expect(notSet.map((student) => student.id)).toEqual([101]);
    expect(JSON.stringify(body)).not.toContain("PCM");
  });

  it("carries each Student's saved entries for the visible exams, wherever they were recorded", async () => {
    examRows = mixedList();
    // Bhavin (102) moved into JNV001 this year: his rows were saved at his old School.
    rosterRows = mixedRoster();
    examRecordRows = [
      examRecord(501, 101, 12, { application_number: "NEET-0101" }),
      examRecord(502, 101, 13, { application_status: "not_applied", not_applied_reason: "Not interested in central universities" }),
      examRecord(503, 101, 14, { application_status: "not_applied" }),
      // NDA (exam 15) is hidden: its entry goes nowhere.
      examRecord(504, 101, 15, { application_number: "NDA-HIDDEN" }),
      examRecord(505, 102, 12, { application_number: "NEET-0102" }),
      // Last year's NEET row is not this year's entry.
      examRecord(506, 106, 12, { exam_year: 2026, application_number: "NEET-2026" }),
      // An exam that is not on the NVS list at all.
      examRecord(507, 106, 99, { application_number: "OFF-LIST" }),
      // Chirag (103) dropped out and Zoya (999) is at another School: gone with their entries.
      examRecord(508, 103, 12, { application_number: "NEET-0103" }),
      examRecord(509, 999, 12, { application_number: "NEET-0999" }),
    ];

    const body = await (await get()).json();

    expect(body.students.map((student: { id: number }) => student.id)).toEqual([101, 102, 106]);
    expect(body.students[0].applications).toEqual({
      3: { status: "applied", applicationNumber: "NEET-0101", reason: null },
      4: { status: "not_applied", applicationNumber: null, reason: "Not interested in central universities" },
      5: { status: "not_applied", applicationNumber: null, reason: null },
    });
    expect(body.students[1].applications).toEqual({
      3: { status: "applied", applicationNumber: "NEET-0102", reason: null },
    });
    expect(body.students[2].applications).toEqual({});
    expect(body.students.map((student: { sharedNumbers: unknown }) => student.sharedNumbers)).toEqual([{}, {}, {}]);
    expect(JSON.stringify(body)).not.toMatch(/NDA-HIDDEN|NEET-2026|OFF-LIST|NEET-0103|NEET-0999/);
  });

  it("maps each Student's one JEE Mains row onto Session 1 and Session 2", async () => {
    examRows = mixedList();
    const names = ["Both", "First only", "Mixed", "Neither", "No sessions", "Nothing"];
    rosterRows = names.map((name, index) => rosterRow(201 + index, { first_name: name, last_name: null }));
    examRecordRows = [
      examRecord(601, 201, 11, { application_number: "JEE-201", sessions_applied: [1, 2] }),
      examRecord(602, 202, 11, { application_number: "JEE-202", sessions_applied: [1] }),
      examRecord(603, 203, 11, { application_number: "JEE-203", sessions_applied: [2], session_not_applied: { "1": { reason: "Was unwell in January" } } }),
      examRecord(604, 204, 11, { application_status: "not_applied", session_not_applied: { "1": { reason: null }, "2": { reason: "Fee not paid" } } }),
      // Recorded on another screen without sessions.
      examRecord(605, 205, 11, { application_number: "JEE-205", sessions_applied: null }),
    ];

    const body = await (await get()).json();

    const byName = Object.fromEntries(
      body.students.map((student: { name: string; applications: unknown; sharedNumbers: unknown }) => [
        student.name,
        { applications: student.applications, sharedNumbers: student.sharedNumbers },
      ]),
    );
    expect(byName).toEqual({
      Both: {
        applications: {
          1: { status: "applied", applicationNumber: "JEE-201", reason: null },
          2: { status: "applied", applicationNumber: "JEE-201", reason: null },
        },
        sharedNumbers: {},
      },
      "First only": {
        applications: { 1: { status: "applied", applicationNumber: "JEE-202", reason: null } },
        sharedNumbers: { 2: "JEE-202" },
      },
      Mixed: {
        applications: {
          1: { status: "not_applied", applicationNumber: null, reason: "Was unwell in January" },
          2: { status: "applied", applicationNumber: "JEE-203", reason: null },
        },
        sharedNumbers: { 1: "JEE-203" },
      },
      Neither: {
        applications: {
          1: { status: "not_applied", applicationNumber: null, reason: null },
          2: { status: "not_applied", applicationNumber: null, reason: "Fee not paid" },
        },
        sharedNumbers: {},
      },
      "No sessions": { applications: {}, sharedNumbers: { 1: "JEE-205", 2: "JEE-205" } },
      Nothing: { applications: {}, sharedNumbers: {} },
    });
  });

  it("keeps a hidden exam out of applications and sharedNumbers, a hidden JEE Mains session included", async () => {
    // Session 2 (config 2) and NDA (config 6) are hidden.
    examRows = mixedList().map((exam) => (exam.id === "2" ? { ...exam, visible: false } : exam));
    rosterRows = [rosterRow(201), rosterRow(202, { first_name: "Bina" })];
    examRecordRows = [
      examRecord(601, 201, 11, { application_number: "JEE-201", sessions_applied: [1, 2] }),
      examRecord(602, 201, 15, { application_number: "NDA-201" }),
      examRecord(603, 202, 11, { application_status: "not_applied", session_not_applied: { "2": { reason: "Hidden session reason" } } }),
    ];

    const body = await (await get()).json();

    expect(body.exams.map((exam: { id: number }) => exam.id)).toEqual([1, 7, 3, 5, 4]);
    expect(body.students.map((student: { applications: unknown }) => student.applications)).toEqual([
      { 1: { status: "applied", applicationNumber: "JEE-201", reason: null } },
      {},
    ]);
    expect(body.students.map((student: { sharedNumbers: unknown }) => student.sharedNumbers)).toEqual([{}, {}]);
    expect(JSON.stringify(body)).not.toMatch(/NDA-201|Hidden session reason/);
  });

  it("drops an exam an Admin hides, and gives it back with its saved entries when made visible again", async () => {
    const neet = (visible: boolean) =>
      configRow({ id: "3", exam_id: "12", exam_name: "NEET", exam_session: null, exam_preparing_for: "Medical", opens_on: "2026-12-01", closes_on: "2027-01-07", visible });
    rosterRows = [rosterRow(301)];
    examRecordRows = [examRecord(701, 301, 12, { application_number: "NEET-301" })];

    examRows = [neet(false)];
    const hidden = await (await get()).json();
    expect(hidden.exams).toEqual([]);
    expect(hidden.students.map((student: { applications: unknown }) => student.applications)).toEqual([{}]);
    expect(JSON.stringify(hidden)).not.toMatch(/NEET-301/);

    // Made visible after it opened: listed again, not In To record, the entry intact.
    examRows = [{ ...neet(true), to_record_off: true }];
    const visible = await (await get()).json();
    expect(visible.exams).toEqual([
      { id: 3, name: "NEET", examPreparingFor: "Medical", opensOn: "2026-12-01", closesOn: "2027-01-07", inToRecord: false },
    ]);
    expect(visible.students.map((student: { applications: unknown }) => student.applications)).toEqual([
      { 3: { status: "applied", applicationNumber: "NEET-301", reason: null } },
    ]);
  });

  it("reads student_exam_record once: the listed Students, exam year 2027, the visible exams, and no password column", async () => {
    examRows = mixedList();
    rosterRows = mixedRoster();

    const body = await (await get()).json();

    const reads = mockQuery.mock.calls.filter(([sql]) => isExamRecordRead(String(sql)));
    expect(reads).toHaveLength(1);
    // Students 101, 102, 106; `exam` rows of the visible exams (NDA, exam 15, is hidden).
    expect(reads[0][1]).toEqual([[101, 102, 106], 2027, [11, 16, 12, 14, 13]]);
    expect(String(reads[0][0])).toMatch(/\$1[\s\S]*\$2[\s\S]*\$3/);
    // The mixed roster has CoE Students; no SQL of this request names a password column.
    expect(mockQuery.mock.calls.map(([sql]) => String(sql)).join("\n")).not.toMatch(/password/i);
    expect(JSON.stringify(body)).not.toMatch(/password/i);
    // The roster read is this School's.
    const rosterReads = mockQuery.mock.calls.filter(([sql]) => isRosterRead(String(sql)));
    expect(rosterReads).toHaveLength(1);
    expect(rosterReads[0][1]?.[0]).toBe("9");
  });


  it("answers 500 when the entries cannot be read, logging the error message and no Student data", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    rosterRows = [rosterRow(101, { first_name: "Asha", last_name: "Patel", student_id: "2401001", apaar_id: "111122223333" })];
    mockQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (isExamRecordRead(sql)) throw new Error("column ser.application_status does not exist");
      return database(sql, params);
    });

    const response = await get();

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Failed to load Exam Data" });
    expect(consoleError.mock.calls).toEqual([["Exam Data load failed:", "column ser.application_status does not exist"]]);
    expect(JSON.stringify(consoleError.mock.calls)).not.toMatch(/Asha|Patel|2401001|111122223333/);
    consoleError.mockRestore();
  });
});
