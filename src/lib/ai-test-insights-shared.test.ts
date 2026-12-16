import { describe, expect, it } from "vitest";

import {
  AI_TEST_INSIGHTS_TEST_FORMATS,
  AI_TEST_INSIGHTS_TEST_FORMAT_LABELS,
  BLENDED_TEST_INSIGHT_AI_NOTE,
  formatInsightRequestTime,
  formatInsightSessionDate,
  parseInsightRequestCreateBody,
} from "./ai-test-insights-shared";

describe("AI_TEST_INSIGHTS_TEST_FORMAT_LABELS", () => {
  it("names each picker format as the LMS's test format options do", () => {
    expect(AI_TEST_INSIGHTS_TEST_FORMAT_LABELS).toEqual({
      major_test: "Major Test",
      full_syllabus_test: "Full Syllabus Test",
      mock_test: "Mock Test",
    });
    expect(Object.keys(AI_TEST_INSIGHTS_TEST_FORMAT_LABELS)).toEqual([...AI_TEST_INSIGHTS_TEST_FORMATS]);
  });
});

describe("AI Test Insights dates", () => {
  it('write September as "Sep" in a date and in a time, never "Sept"', () => {
    expect(formatInsightSessionDate("2026-09-03")).toBe("3 Sep 2026");
    // 05:30 UTC is 11:00 on 5 Sep 2026 in India.
    expect(formatInsightRequestTime("2026-09-05T05:30:00Z")).toBe("5 Sep 2026, 11:00");
  });

  it("write every month by its three-letter name, and no date as empty", () => {
    const months = Array.from({ length: 12 }, (_, index) =>
      formatInsightSessionDate(`2026-${String(index + 1).padStart(2, "0")}-14`).split(" ")[1],
    );
    expect(months).toEqual(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]);
    expect(formatInsightSessionDate(null)).toBe("");
  });
});

describe("parseInsightRequestCreateBody", () => {
  it("accepts 1 to 50 distinct test ids and defaults generateAgain to false", () => {
    expect(parseInsightRequestCreateBody({ selectedTestIds: ["T9", "test_1-a"] })).toEqual({
      selectedTestIds: ["T9", "test_1-a"],
      generateAgain: false,
    });
    expect(parseInsightRequestCreateBody({ selectedTestIds: ["T9"], generateAgain: true })).toEqual({
      selectedTestIds: ["T9"],
      generateAgain: true,
    });
    const fifty = Array.from({ length: 50 }, (_, i) => `T${i + 1}`);
    expect(parseInsightRequestCreateBody({ selectedTestIds: fifty })).toEqual({
      selectedTestIds: fifty,
      generateAgain: false,
    });
  });

  it.each([
    null,
    "not an object",
    [],
    {},
    { selectedTestIds: [] },
    { selectedTestIds: Array.from({ length: 51 }, (_, i) => `T${i}`) },
    { selectedTestIds: ["T1", "T1"] },
    { selectedTestIds: [""] },
    { selectedTestIds: ["bad id"] },
    { selectedTestIds: ["x".repeat(65)] },
    { selectedTestIds: [123] },
    { selectedTestIds: ["T1"], generateAgain: "yes" },
  ])("rejects invalid body %j", (raw) => {
    expect(parseInsightRequestCreateBody(raw)).toBeNull();
  });
});

describe("BLENDED_TEST_INSIGHT_AI_NOTE", () => {
  it("names both test results and past conversations", () => {
    expect(BLENDED_TEST_INSIGHT_AI_NOTE).toBe("AI-generated from test results and past conversations");
  });
});
