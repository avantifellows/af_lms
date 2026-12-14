import { beforeEach, describe, expect, it, vi } from "vitest";

// `GET /api/admin/nvs-exams` (#613, PRD §7) through the real admin guard,
// permission layer, NVS exam list reader and rules: only the session and the
// Postgres `query()` boundary are stubbed. Expected values are written by hand
// from the PRD, never recomputed.
const { mockQuery, mockGetServerSession } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockGetServerSession: vi.fn(),
}));
vi.mock("next-auth", () => ({ getServerSession: mockGetServerSession }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/db", () => ({ query: mockQuery }));

import { GET } from "./route";

const email = "someone@avantifellows.org";

// One row of the year's NVS exam list as Postgres returns it (bigint ids as text).
const configRow = (
  id: number,
  examName: string,
  examPreparingFor: string | null,
  overrides: Record<string, unknown> = {},
) => ({
  id: String(id),
  exam_id: String(100 + id),
  exam_name: examName,
  exam_session: null,
  exam_preparing_for: examPreparingFor,
  opens_on: null,
  closes_on: null,
  visible: true,
  to_record_off: false,
  ...overrides,
});

let permissionRow: Record<string, unknown> | null;
let examRows: Record<string, unknown>[];

function permission(role: string, overrides: Record<string, unknown> = {}) {
  return {
    email,
    level: 3,
    role,
    school_codes: null,
    regions: null,
    program_ids: [1, 2, 64],
    read_only: false,
    user_id: 777,
    ...overrides,
  };
}

const isExamListRead = (sql: string) => sql.includes("lms_nvs_exam_config");

/** The stub database: answers each read the way Postgres would for the rows above. */
async function database(sql: string, params: unknown[] = []) {
  if (sql.includes("FROM user_permission")) return permissionRow ? [permissionRow] : [];
  if (isExamListRead(sql)) return Number(params[0]) === 2027 ? examRows : [];
  return [];
}

function examListReads() {
  return mockQuery.mock.calls.map(([sql]) => String(sql)).filter(isExamListRead);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  // 10 Dec 2026, 12:00 noon IST.
  vi.setSystemTime(new Date("2026-12-10T06:30:00.000Z"));
  mockGetServerSession.mockResolvedValue({ user: { email } });
  permissionRow = permission("admin");
  examRows = [];
  mockQuery.mockImplementation(database);
});

describe("GET /api/admin/nvs-exams — guard", () => {
  it("answers 401 when signed out, before any data read", async () => {
    mockGetServerSession.mockResolvedValue(null);

    const res = await GET();

    expect(res.status).toBe(401);
    expect(examListReads()).toEqual([]);
  });

  it.each([
    ["PMU Manager", "pmu_manager"],
    ["PMU Govt School User", "pmu_govt_school_user"],
    ["teacher", "teacher"],
    ["program manager", "program_manager"],
    ["program admin", "program_admin"],
  ])("answers 403 to a %s, before any data read", async (_label, role) => {
    permissionRow = permission(role);

    const res = await GET();

    expect(res.status).toBe(403);
    expect(examListReads()).toEqual([]);
  });

  it("answers 403 to a signed-in account with no permission row", async () => {
    permissionRow = null;

    const res = await GET();

    expect(res.status).toBe(403);
    expect(examListReads()).toEqual([]);
  });

  it("lets a read-only admin read the list", async () => {
    permissionRow = permission("admin", { read_only: true });
    examRows = [configRow(1, "NEET", "Medical")];

    const res = await GET();

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.exams.map((exam: { name: string }) => exam.name)).toEqual(["NEET"]);
  });
});

describe("GET /api/admin/nvs-exams — the list", () => {
  it("lists the 15 seeded exams with no dates in list order, every one Dates not set", async () => {
    // The PRD §1 seed, shuffled on purpose; JEE Mains has one occurrence per session.
    examRows = [
      configRow(13, "NEST", null),
      configRow(11, "NDA", "NDA"),
      configRow(7, "GUJCET", "Engineering"),
      configRow(2, "JEE Mains", "Engineering", { exam_id: "101", exam_session: 2 }),
      configRow(12, "CUET", null),
      configRow(10, "CLAT", "CLAT"),
      configRow(4, "KCET", "Engineering"),
      configRow(8, "NEET", "Medical"),
      configRow(15, "NCHMJEE", null),
      configRow(6, "WBJEE", "Engineering"),
      configRow(9, "CA", "CA"),
      configRow(3, "JEE Advanced", "Engineering"),
      configRow(14, "NIFTEE", null),
      configRow(5, "MHT CET", "Engineering"),
      configRow(1, "JEE Mains", "Engineering", { exam_id: "101", exam_session: 1 }),
    ];

    const res = await GET();

    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = await res.json();
    expect(body.examYear).toBe(2027);
    expect(body.academicYear).toBe("2026-2027");
    expect(body.today).toBe("2026-12-10");
    expect(body.exams.map((exam: { id: number; name: string }) => [exam.id, exam.name])).toEqual([
      [1, "JEE Mains Session 1"],
      [2, "JEE Mains Session 2"],
      [3, "JEE Advanced"],
      [5, "MHT CET"],
      [4, "KCET"],
      [6, "WBJEE"],
      [7, "GUJCET"],
      [8, "NEET"],
      [9, "CA"],
      [10, "CLAT"],
      [11, "NDA"],
      [12, "CUET"],
      [13, "NEST"],
      [14, "NIFTEE"],
      [15, "NCHMJEE"],
    ]);
    expect(new Set(body.exams.map((exam: { windowState: string }) => exam.windowState))).toEqual(
      new Set(["dates_not_set"]),
    );
    expect(body.exams.some((exam: { inToRecord: boolean }) => exam.inToRecord)).toBe(false);
  });

  it("gives every exam, hidden ones included, its window state and effective In To record for today", async () => {
    // today = 2026-12-10 (IST).
    examRows = [
      configRow(1, "JEE Mains", "Engineering", {
        exam_session: 1,
        opens_on: "2026-11-01",
        closes_on: "2026-11-28",
      }),
      configRow(2, "NEET", "Medical", { opens_on: "2026-12-01", closes_on: "2026-12-10" }),
      configRow(3, "CA", "CA", { opens_on: "2026-12-11", closes_on: "2026-12-31" }),
      configRow(4, "CLAT", "CLAT", { opens_on: "2026-11-01", closes_on: "2026-11-18", to_record_off: true }),
      configRow(5, "NDA", "NDA", { opens_on: "2026-12-01", closes_on: "2026-12-20", visible: false }),
      configRow(6, "CUET", null, { opens_on: "2026-12-01", closes_on: null }),
    ];

    const res = await GET();
    const body = await res.json();

    expect(body.exams).toEqual([
      {
        id: 1,
        name: "JEE Mains Session 1",
        examPreparingFor: "Engineering",
        opensOn: "2026-11-01",
        closesOn: "2026-11-28",
        windowState: "closed",
        inToRecord: true,
        visible: true,
      },
      {
        id: 2,
        name: "NEET",
        examPreparingFor: "Medical",
        opensOn: "2026-12-01",
        closesOn: "2026-12-10",
        windowState: "open",
        inToRecord: true,
        visible: true,
      },
      {
        id: 3,
        name: "CA",
        examPreparingFor: "CA",
        opensOn: "2026-12-11",
        closesOn: "2026-12-31",
        windowState: "opening_soon",
        inToRecord: false,
        visible: true,
      },
      {
        id: 4,
        name: "CLAT",
        examPreparingFor: "CLAT",
        opensOn: "2026-11-01",
        closesOn: "2026-11-18",
        windowState: "closed",
        inToRecord: false,
        visible: true,
      },
      {
        id: 5,
        name: "NDA",
        examPreparingFor: "NDA",
        opensOn: "2026-12-01",
        closesOn: "2026-12-20",
        windowState: "open",
        inToRecord: false,
        visible: false,
      },
      {
        id: 6,
        name: "CUET",
        examPreparingFor: null,
        opensOn: "2026-12-01",
        closesOn: null,
        windowState: "dates_not_set",
        inToRecord: false,
        visible: true,
      },
    ]);
  });

  it("answers 500 with no detail when the list cannot be read", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockQuery.mockImplementation(async (sql: string, params: unknown[]) => {
      if (isExamListRead(sql)) throw new Error("connection reset");
      return database(sql, params);
    });

    const res = await GET();

    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({ error: "Failed to load NVS Exams" });
    expect(errorSpy).toHaveBeenCalledWith("NVS Exams admin load failed:", "connection reset");
    errorSpy.mockRestore();
  });
});
