import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockBigQuery } = vi.hoisted(() => ({ mockBigQuery: vi.fn() }));
vi.mock("@/lib/bigquery", () => ({ getBigQueryClient: () => ({ query: mockBigQuery }) }));

let warehouse: typeof import("./nvs-performance-warehouse");

beforeEach(async () => {
  vi.resetAllMocks();
  vi.resetModules();
  warehouse = await import("./nvs-performance-warehouse");
  mockBigQuery.mockResolvedValue([[]]);
});

describe("nvs-performance-warehouse SQL contracts", () => {
  it("reads NVS comparison summaries from production_dbt_analytics (etl-next#250), never production_dbt_final", async () => {
    await warehouse.readComparisons(["quiz-1"], ["2026-11"], "South");

    expect(mockBigQuery).toHaveBeenCalledTimes(2);
    const sqls = mockBigQuery.mock.calls.map(([options]) => String(options.query));
    expect(sqls).toEqual(
      expect.arrayContaining([
        expect.stringContaining("`avantifellows.production_dbt_analytics.fact_nvs_test_results_summary_overall`"),
        expect.stringContaining("`avantifellows.production_dbt_analytics.fact_nvs_test_results_summary_monthly`"),
      ]),
    );
    for (const sql of sqls) {
      expect(sql).not.toContain("production_dbt_final.fact_nvs_test_results_summary");
    }
  });

  it("deduplicates chapter-level and question-level month reads with defensive QUALIFY ROW_NUMBER()", async () => {
    await warehouse.readSchoolChapterResults("JNV001", ["quiz-1"]);
    await warehouse.readSchoolQuestionResults("JNV001", ["quiz-1"]);

    expect(mockBigQuery).toHaveBeenCalledTimes(2);
    const [chapterCall, questionCall] = mockBigQuery.mock.calls.map(([options]) => String(options.query));

    expect(chapterCall).toMatch(/QUALIFY ROW_NUMBER\(\) OVER \(/);
    expect(chapterCall).toMatch(
      /PARTITION BY c\.enrollment_user_id, CAST\(c\.test_id AS STRING\), LOWER\(TRIM\(c\.section\)\), LOWER\(TRIM\(c\.chapter_name\)\)/,
    );
    expect(chapterCall).toMatch(/ORDER BY c\.has_quiz_ended DESC NULLS LAST, c\.marks_scored DESC NULLS LAST/);

    expect(questionCall).toMatch(/QUALIFY ROW_NUMBER\(\) OVER \(/);
    expect(questionCall).toMatch(/PARTITION BY enrollment_user_id, CAST\(test_id AS STRING\), question_id/);
    expect(questionCall).toMatch(/ORDER BY has_quiz_ended DESC NULLS LAST, time_spent DESC NULLS LAST/);
  });
});
