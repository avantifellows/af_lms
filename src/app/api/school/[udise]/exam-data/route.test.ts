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
  exam_name: "JEE Mains",
  exam_session: 1,
  exam_preparing_for: "Engineering",
  opens_on: null,
  closes_on: null,
  visible: true,
  to_record_off: false,
  ...overrides,
});

let permissionRow: Record<string, unknown> | null;
let school: Record<string, unknown> | null;
let examRows: Record<string, unknown>[];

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
  permissionRow = row("pmu_govt_school_user");
  mockGetServerSession.mockResolvedValue({ user: { email } });
  mockQuery.mockImplementation(async (sql: string) => {
    if (sql.includes("FROM user_permission")) return permissionRow ? [permissionRow] : [];
    if (sql.includes("FROM school WHERE")) return school ? [school] : [];
    if (isExamListRead(sql)) return examRows;
    return [];
  });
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
    });
  });
});

describe("GET /api/school/[udise]/exam-data — the year's visible NVS Exams", () => {
  // Rows come back in id order; today is 10 Dec 2026 (IST).
  const mixedList = () => [
    configRow({ id: "1", exam_name: "JEE Mains", exam_session: 1, exam_preparing_for: "Engineering", opens_on: "2026-11-01", closes_on: "2026-11-30" }),
    configRow({ id: "2", exam_name: "JEE Mains", exam_session: 2, exam_preparing_for: "Engineering", opens_on: "2027-01-20", closes_on: "2027-02-20" }),
    configRow({ id: "3", exam_name: "NEET", exam_session: null, exam_preparing_for: "Medical", opens_on: "2026-12-10", closes_on: "2027-01-07" }),
    configRow({ id: "4", exam_name: "CUET", exam_session: null, exam_preparing_for: null }),
    configRow({ id: "5", exam_name: "CLAT", exam_session: null, exam_preparing_for: "CLAT", opens_on: "2026-10-01", closes_on: "2026-10-31", to_record_off: true }),
    configRow({ id: "6", exam_name: "NDA", exam_session: null, exam_preparing_for: "NDA", opens_on: "2026-11-01", closes_on: "2026-12-31", visible: false }),
    configRow({ id: "7", exam_name: "JEE Advanced", exam_session: null, exam_preparing_for: "Engineering", opens_on: "2026-12-01", closes_on: null }),
  ];

  it("leaves hidden exams out, lists the rest in list order and applies In To record for today", async () => {
    examRows = mixedList();

    const body = await (await get()).json();

    expect(body.exams).toEqual([
      { id: 1, name: "JEE Mains Session 1", examPreparingFor: "Engineering", opensOn: "2026-11-01", closesOn: "2026-11-30", inToRecord: true },
      { id: 2, name: "JEE Mains Session 2", examPreparingFor: "Engineering", opensOn: "2027-01-20", closesOn: "2027-02-20", inToRecord: false },
      { id: 7, name: "JEE Advanced", examPreparingFor: "Engineering", opensOn: "2026-12-01", closesOn: null, inToRecord: false },
      { id: 3, name: "NEET", examPreparingFor: "Medical", opensOn: "2026-12-10", closesOn: "2027-01-07", inToRecord: true },
      { id: 5, name: "CLAT", examPreparingFor: "CLAT", opensOn: "2026-10-01", closesOn: "2026-10-31", inToRecord: false },
      { id: 4, name: "CUET", examPreparingFor: null, opensOn: null, closesOn: null, inToRecord: false },
    ]);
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
