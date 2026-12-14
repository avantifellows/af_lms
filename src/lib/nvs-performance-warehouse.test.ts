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

  it("prunes question-level partitions with constant hashed_session_id expressions (no subquery) and individual session params", async () => {
    await warehouse.readSchoolQuestionResults("JNV001", ["quiz-b", "quiz-a"], [" key-2 ", "key-1", "key-2", ""]);

    expect(mockBigQuery).toHaveBeenCalledTimes(1);
    const [options] = mockBigQuery.mock.calls[0];
    const query = String(options.query);
    expect(query).not.toMatch(/hashed_session_id\s+IN\s*\([\s\S]*?\bSELECT\b/i);
    const partitionClauseMatch = query.match(/hashed_session_id IN \(([^;\n]+)\)/);
    expect(partitionClauseMatch).not.toBeNull();
    const partitionClause = partitionClauseMatch![1];
    expect(partitionClause).not.toMatch(/\bSELECT\b/i);
    expect(partitionClause).not.toMatch(/\bUNNEST\b/i);
    expect(partitionClause).toBe(
      "MOD(ABS(FARM_FINGERPRINT(@s0)), 4000) + 1, MOD(ABS(FARM_FINGERPRINT(@s1)), 4000) + 1",
    );
    expect(query).toContain("AND session_id IN UNNEST(@sessionIds)");
    expect(query).not.toContain("key-1");
    expect(query).not.toContain("key-2");
    expect(options.params).toEqual({
      udise: "JNV001",
      program: "JNV NVS",
      quizIds: ["quiz-a", "quiz-b"],
      s0: "key-1",
      s1: "key-2",
      sessionIds: ["key-1", "key-2"],
    });
    expect(options.types).toEqual({
      udise: "STRING",
      program: "STRING",
      quizIds: ["STRING"],
      s0: "STRING",
      s1: "STRING",
      sessionIds: ["STRING"],
    });
  });

  it("omits hashed_session_id and session params when sessionKeys are omitted or empty", async () => {
    await warehouse.readSchoolQuestionResults("JNV001", ["quiz-1"]);
    await warehouse.readSchoolQuestionResults("JNV001", ["quiz-2"], ["", "   "]);

    expect(mockBigQuery).toHaveBeenCalledTimes(2);
    for (const [options] of mockBigQuery.mock.calls) {
      expect(options.query).not.toContain("hashed_session_id");
      expect(options.query).not.toContain("@sessionIds");
      expect(options.query).not.toContain("@s0");
      expect(options.params).not.toHaveProperty("sessionIds");
      expect(options.params).not.toHaveProperty("s0");
      expect(options.types).not.toHaveProperty("sessionIds");
      expect(options.types).not.toHaveProperty("s0");
    }
  });

  it("keys the question-level cache on sorted unique sessionKeys", async () => {
    await warehouse.readSchoolQuestionResults("JNV001", ["quiz-1"], ["key-b", "key-a"]);
    await warehouse.readSchoolQuestionResults("JNV001", ["quiz-1"], ["key-a", "key-b"]);
    expect(mockBigQuery).toHaveBeenCalledTimes(1);

    await warehouse.readSchoolQuestionResults("JNV001", ["quiz-1"], ["key-a"]);
    expect(mockBigQuery).toHaveBeenCalledTimes(2);

    await warehouse.readSchoolQuestionResults("JNV001", ["quiz-1"], []);
    expect(mockBigQuery).toHaveBeenCalledTimes(3);
  });
});
