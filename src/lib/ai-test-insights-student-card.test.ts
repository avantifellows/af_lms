import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockQuery } = vi.hoisted(() => ({ mockQuery: vi.fn() }));
vi.mock("@/lib/db", () => ({ query: mockQuery }));

import type { AiTestInsightsStudentContext } from "@/lib/ai-test-insights-access";
import { readAiTestInsightsStudentCard } from "@/lib/ai-test-insights-student-card";

const STUDENT: AiTestInsightsStudentContext = {
  studentId: 1005,
  userId: 5005,
  school: { id: 9, code: "JNV001", udise: "29000000001" },
  centreId: 302,
  programId: 2,
  grade: 11,
  canEdit: true,
};

const STUDENT_ROW = {
  name: "Esha Ekka",
  student_code: "STU1005",
  gender: "Female",
  category: "ST",
  stream: "engineering",
  batches: ["JNV Nodal 11"],
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("readAiTestInsightsStudentCard", () => {
  it("returns the Student card and submitted session counts without querying Insight Requests", async () => {
    mockQuery
      .mockResolvedValueOnce([STUDENT_ROW])
      .mockResolvedValueOnce([{ student_id: "1005", sessions_completed: 2, last_session_date: "2026-10-01" }]);

    const card = await readAiTestInsightsStudentCard(STUDENT);

    expect(card).toEqual({
      name: "Esha Ekka",
      studentCode: "STU1005",
      grade: 11,
      batches: ["JNV Nodal 11"],
      gender: "Female",
      category: "ST",
      stream: "engineering",
      insightSessionsCompleted: 2,
      lastInsightSessionDate: "2026-10-01",
    });
    expect(mockQuery).toHaveBeenCalledTimes(2);
    expect(mockQuery.mock.calls[1][0]).toContain("ai_test_insight_sessions");
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes("ai_test_insight_requests"))).toBe(false);
  });

  it("defaults session count to 0 and last date to null when the Student has no submitted sessions", async () => {
    mockQuery.mockResolvedValueOnce([{ ...STUDENT_ROW, batches: null }]).mockResolvedValueOnce([]);

    const card = await readAiTestInsightsStudentCard(STUDENT);

    expect(card).toEqual({
      name: "Esha Ekka",
      studentCode: "STU1005",
      grade: 11,
      batches: [],
      gender: "Female",
      category: "ST",
      stream: "engineering",
      insightSessionsCompleted: 0,
      lastInsightSessionDate: null,
    });
  });

  it("returns null without reading session counts when the Student no longer exists", async () => {
    mockQuery.mockResolvedValueOnce([]);

    expect(await readAiTestInsightsStudentCard(STUDENT)).toBeNull();
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });
});
