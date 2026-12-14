import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockReadNvsPapers,
  mockReadSchoolYearResults,
  mockReadSchoolChapterResults,
  mockReadSchoolQuestionResults,
  mockReadChapterNames,
  mockReadResultsAvailable,
  mockReadComparisons,
  mockGetSchoolRoster,
  mockReadNvsJoiningDates,
} = vi.hoisted(() => ({
  mockReadNvsPapers: vi.fn(),
  mockReadSchoolYearResults: vi.fn(),
  mockReadSchoolChapterResults: vi.fn(),
  mockReadSchoolQuestionResults: vi.fn(),
  mockReadChapterNames: vi.fn(),
  mockReadResultsAvailable: vi.fn(),
  mockReadComparisons: vi.fn(),
  mockGetSchoolRoster: vi.fn(),
  mockReadNvsJoiningDates: vi.fn(),
}));

vi.mock("@/lib/test-set-list", () => ({ readNvsPapers: mockReadNvsPapers }));
vi.mock("@/lib/school-students", () => ({ getSchoolRoster: mockGetSchoolRoster }));
vi.mock("@/lib/test-attendance", () => ({ readNvsJoiningDates: mockReadNvsJoiningDates }));
vi.mock("@/lib/nvs-performance-warehouse", () => ({
  readSchoolYearResults: mockReadSchoolYearResults,
  readSchoolChapterResults: mockReadSchoolChapterResults,
  readSchoolQuestionResults: mockReadSchoolQuestionResults,
  readChapterNames: mockReadChapterNames,
  readResultsAvailable: mockReadResultsAvailable,
  readComparisons: mockReadComparisons,
}));

import { loadNvsMonth, loadNvsPerformance } from "./nvs-performance";

const MEASURES = { marks: 4, maxMarks: 12, correct: 1, attempted: 1, questions: 3, timeSpent: null };
const PRIORITY = { engineering: null, medical: null };

beforeEach(() => {
  vi.resetAllMocks();
});

describe("loadNvsMonth — merged Paper counted attempt parity with year view", () => {
  it("uses the year read's counted attempt when a month has a merged Paper, even if detail rows disagree", async () => {
    mockReadNvsPapers.mockResolvedValue([
      {
        quizId: "oct-jee",
        sessionId: "501",
        sessionKey: "key-501",
        name: "NVS G11 JEE October Test",
        grade: 11,
        month: "2026-10",
        opensAt: "2026-10-06T00:00:00.000Z",
        closesAt: "2026-10-10T18:00:00.000Z",
      },
      {
        quizId: "nov-jee-a",
        sessionId: "601",
        sessionKey: "key-601",
        name: "NVS G11 JEE November Test",
        grade: 11,
        month: "2026-11",
        opensAt: "2026-11-17T00:00:00.000Z",
        closesAt: "2026-11-21T18:00:00.000Z",
      },
      {
        quizId: "nov-jee-b",
        sessionId: "602",
        sessionKey: "key-602",
        name: "NVS G11 JEE November Test",
        grade: 11,
        month: "2026-11",
        opensAt: "2026-11-18T00:00:00.000Z",
        closesAt: "2026-11-21T18:00:00.000Z",
      },
    ]);
    // In the year read, student 10 submitted session a and did NOT submit session b
    // → year view counts session a.
    mockReadSchoolYearResults.mockResolvedValue([
      { userId: "10", quizId: "nov-jee-a", section: "overall", submitted: true, measures: MEASURES, name: "Nisha", grade: 11, stream: null },
      { userId: "10", quizId: "nov-jee-b", section: "overall", submitted: false, measures: MEASURES, name: "Nisha", grade: 11, stream: null },
    ]);
    mockReadChapterNames.mockResolvedValue([
      { quizId: "nov-jee-a", section: "Physics", chapter: "Kinematics" },
      { quizId: "nov-jee-a", section: "Physics", chapter: "Laws" },
      { quizId: "nov-jee-a", section: "Physics", chapter: "Work" },
    ]);
    // In detail rows, session a carries submitted: false and session b carries submitted: false —
    // without the year read, monthDetailFrom would pick the later session b instead of session a!
    mockReadSchoolChapterResults.mockResolvedValue([
      { userId: "10", quizId: "nov-jee-a", section: "Physics", chapter: "Kinematics", submitted: false, measures: { ...MEASURES, marks: 12 }, priority: PRIORITY },
      { userId: "10", quizId: "nov-jee-b", section: "Physics", chapter: "Kinematics", submitted: false, measures: { ...MEASURES, marks: 0 }, priority: PRIORITY },
    ]);
    mockReadSchoolQuestionResults.mockResolvedValue([
      { userId: "10", quizId: "nov-jee-a", section: "Physics", chapter: "Kinematics", questionId: "q1", position: 0, answered: true, correct: true, timeSpent: 45, submitted: false },
      { userId: "10", quizId: "nov-jee-b", section: "Physics", chapter: "Kinematics", questionId: "q1", position: 0, answered: false, correct: false, timeSpent: 5, submitted: false },
    ]);

    const detail = await loadNvsMonth({ udise: "JNV001" }, "2026-11");

    // Shares the year read's quizIds cache key.
    expect(mockReadSchoolYearResults).toHaveBeenCalledWith("JNV001", ["oct-jee", "nov-jee-a", "nov-jee-b"]);
    expect(mockReadSchoolQuestionResults).toHaveBeenCalledWith("JNV001", ["nov-jee-a", "nov-jee-b"], ["key-601", "key-602"]);
    expect(detail?.chapters).toEqual([
      expect.objectContaining({ userId: "10", marks: 12, timeSpent: 45 }),
    ]);
    expect(detail?.questions).toEqual([
      expect.objectContaining({ tookTest: 1, correct: 1, notAttempted: 0 }),
    ]);
  });

  it("skips the year read when no Paper in the month merges multiple sessions", async () => {
    mockReadNvsPapers.mockResolvedValue([
      {
        quizId: "oct-jee",
        sessionId: "501",
        sessionKey: "key-501",
        name: "NVS G11 JEE October Test",
        grade: 11,
        month: "2026-10",
        opensAt: "2026-10-06T00:00:00.000Z",
        closesAt: "2026-10-10T18:00:00.000Z",
      },
    ]);
    mockReadSchoolChapterResults.mockResolvedValue([]);
    mockReadSchoolQuestionResults.mockResolvedValue([]);
    mockReadChapterNames.mockResolvedValue([]);

    await loadNvsMonth({ udise: "JNV001" }, "2026-10");

    expect(mockReadSchoolYearResults).not.toHaveBeenCalled();
    expect(mockReadSchoolQuestionResults).toHaveBeenCalledWith("JNV001", ["oct-jee"], ["key-501"]);
  });

  it("passes empty sessionKeys to readSchoolQuestionResults if any session in the month lacks a sessionKey", async () => {
    mockReadNvsPapers.mockResolvedValue([
      {
        quizId: "nov-jee-a",
        sessionId: "601",
        sessionKey: "key-601",
        name: "NVS G11 JEE November Test",
        grade: 11,
        month: "2026-11",
        opensAt: "2026-11-17T00:00:00.000Z",
        closesAt: "2026-11-21T18:00:00.000Z",
      },
      {
        quizId: "nov-neet",
        sessionId: "602",
        sessionKey: null,
        name: "NVS G12 NEET November Test",
        grade: 12,
        month: "2026-11",
        opensAt: "2026-11-17T00:00:00.000Z",
        closesAt: "2026-11-21T18:00:00.000Z",
      },
    ]);
    mockReadSchoolChapterResults.mockResolvedValue([]);
    mockReadSchoolQuestionResults.mockResolvedValue([]);
    mockReadChapterNames.mockResolvedValue([]);

    await loadNvsMonth({ udise: "JNV001" }, "2026-11");

    expect(mockReadSchoolQuestionResults).toHaveBeenCalledWith("JNV001", ["nov-jee-a", "nov-neet"], []);
  });
});

describe("loadNvsPerformance — enrolledByMonth excludes closed_no_results papers", () => {
  beforeEach(() => {
    mockGetSchoolRoster.mockResolvedValue({
      students: [
        {
          user_id: "10",
          first_name: "Nisha",
          last_name: "Rao",
          student_id: "NVS001",
          grade: 11,
          stream: "Engineering",
          status: "enrolled",
          program_id: 64,
          student_program_ids: [64],
        },
        {
          user_id: "14",
          first_name: "Maya",
          last_name: "Iyer",
          student_id: "NVS002",
          grade: 12,
          stream: "Medical",
          status: "enrolled",
          program_id: 64,
          student_program_ids: [64],
        },
      ],
    });
    mockReadNvsJoiningDates.mockResolvedValue(
      new Map([
        ["10", "2026-04-01"],
        ["14", "2026-04-01"],
      ]),
    );
    mockReadNvsPapers.mockResolvedValue([
      {
        quizId: "nov-g11-jee",
        sessionId: "601",
        sessionKey: "key-601",
        name: "NVS G11 JEE November Test",
        grade: 11,
        month: "2026-11",
        opensAt: "2026-11-17T00:00:00.000Z",
        closesAt: "2026-11-21T18:00:00.000Z",
      },
      {
        quizId: "nov-g12-neet",
        sessionId: "602",
        sessionKey: "key-602",
        name: "NVS G12 NEET November Test",
        grade: 12,
        month: "2026-11",
        opensAt: "2026-11-17T00:00:00.000Z",
        closesAt: "2026-11-21T18:00:00.000Z",
      },
    ]);
    mockReadSchoolYearResults.mockResolvedValue([]);
    mockReadResultsAvailable.mockResolvedValue(["nov-g11-jee"]);
    mockReadComparisons.mockResolvedValue({ papers: [], months: [], subjects: [] });
  });

  it("omits a grade whose only Paper is closed_no_results from enrolled", async () => {
    // 30 Nov: nov-g12-neet closed 9 days ago with no results anywhere → closed_no_results.
    const data = await loadNvsPerformance(
      { schoolId: "9", udise: "JNV001", region: "South" },
      new Date("2026-11-30T08:30:00.000Z"),
    );

    expect(data.papers).toContainEqual(expect.objectContaining({ key: "2026-11/G12 NEET", status: "closed_no_results" }));
    expect(data.enrolled).toEqual([{ month: "2026-11", grade: 11, userIds: ["10"] }]);
  });

  it("still includes a grade whose Paper is awaiting_results in enrolled", async () => {
    // 22 Nov (within 24h of closing): nov-g12-neet is awaiting_results.
    const data = await loadNvsPerformance(
      { schoolId: "9", udise: "JNV001", region: "South" },
      new Date("2026-11-22T08:30:00.000Z"),
    );

    expect(data.papers).toContainEqual(expect.objectContaining({ key: "2026-11/G12 NEET", status: "awaiting_results" }));
    expect(data.enrolled).toEqual([
      { month: "2026-11", grade: 11, userIds: ["10"] },
      { month: "2026-11", grade: 12, userIds: ["14"] },
    ]);
  });
});

describe("loadNvsPerformance — comparisons for merged multi-session Papers (PR #610 review #9)", () => {
  const session = (quizId: string, sessionId: string, name: string, grade: number, opensAt: string) => ({
    quizId,
    sessionId,
    sessionKey: `key-${sessionId}`,
    name,
    grade,
    month: opensAt.slice(0, 7),
    opensAt,
    closesAt: "2026-11-21T18:00:00.000Z",
  });

  beforeEach(() => {
    mockGetSchoolRoster.mockResolvedValue({ students: [] });
    mockReadNvsJoiningDates.mockResolvedValue(new Map());
    mockReadSchoolYearResults.mockResolvedValue([]);
    mockReadResultsAvailable.mockResolvedValue([]);
  });

  it("passes only Papers set up as several sessions as merged groups, in the catalogue's session (start-time) order", async () => {
    // As the reader returns them: ORDER BY start_time, platform_id.
    mockReadNvsPapers.mockResolvedValue([
      session("nov-jee-b", "601", "NVS G11 JEE November Test", 11, "2026-11-17T00:00:00.000Z"),
      session("nov-neet", "603", "NVS G12 NEET November Test", 12, "2026-11-17T00:00:00.000Z"),
      session("nov-jee-a", "602", "NVS G11 JEE November Test", 11, "2026-11-18T00:00:00.000Z"),
    ]);
    mockReadComparisons.mockResolvedValue({ papers: [], months: [], subjects: [] });

    await loadNvsPerformance({ schoolId: "9", udise: "JNV001", region: "South" }, new Date("2026-11-30T08:30:00.000Z"));

    expect(mockReadComparisons).toHaveBeenCalledTimes(1);
    const [quizIds, months, region, merged] = mockReadComparisons.mock.calls[0];
    expect([...quizIds].sort()).toEqual(["nov-jee-a", "nov-jee-b", "nov-neet"]);
    expect(months).toContain("2026-11");
    expect(region).toBe("South");
    // The later session last, so the merged read picks the same counted attempt as `countedOnceAttempt`.
    expect(merged).toEqual([["nov-jee-b", "nov-jee-a"]]);
  });

  it("passes no merged groups when every Paper is a single session", async () => {
    mockReadNvsPapers.mockResolvedValue([session("nov-neet", "603", "NVS G12 NEET November Test", 12, "2026-11-17T00:00:00.000Z")]);
    mockReadComparisons.mockResolvedValue({ papers: [], months: [], subjects: [] });

    await loadNvsPerformance({ schoolId: "9", udise: "JNV001", region: null }, new Date("2026-11-30T08:30:00.000Z"));

    expect(mockReadComparisons).toHaveBeenCalledWith(["nov-neet"], ["2026-11"], null, []);
  });

  it("still loads with comparisons null when the merged read fails, logging the message only", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    mockReadNvsPapers.mockResolvedValue([
      session("nov-jee-a", "601", "NVS G11 JEE November Test", 11, "2026-11-17T00:00:00.000Z"),
      session("nov-jee-b", "602", "NVS G11 JEE November Test", 11, "2026-11-18T00:00:00.000Z"),
    ]);
    mockReadComparisons.mockRejectedValue(new Error("Access Denied: fact_student_test_results_overall"));

    const data = await loadNvsPerformance({ schoolId: "9", udise: "JNV001", region: "South" }, new Date("2026-11-30T08:30:00.000Z"));

    expect(data.comparisons).toBeNull();
    expect(JSON.stringify(consoleError.mock.calls)).toContain("Access Denied");
    consoleError.mockRestore();
  });
});
