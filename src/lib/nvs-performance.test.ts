import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockReadNvsPapers,
  mockReadSchoolYearResults,
  mockReadSchoolChapterResults,
  mockReadSchoolQuestionResults,
  mockReadChapterNames,
} = vi.hoisted(() => ({
  mockReadNvsPapers: vi.fn(),
  mockReadSchoolYearResults: vi.fn(),
  mockReadSchoolChapterResults: vi.fn(),
  mockReadSchoolQuestionResults: vi.fn(),
  mockReadChapterNames: vi.fn(),
}));

vi.mock("@/lib/test-set-list", () => ({ readNvsPapers: mockReadNvsPapers }));
vi.mock("@/lib/nvs-performance-warehouse", () => ({
  readSchoolYearResults: mockReadSchoolYearResults,
  readSchoolChapterResults: mockReadSchoolChapterResults,
  readSchoolQuestionResults: mockReadSchoolQuestionResults,
  readChapterNames: mockReadChapterNames,
  readResultsAvailable: vi.fn(),
  readComparisons: vi.fn(),
}));

import { loadNvsMonth } from "./nvs-performance";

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
  });
});
