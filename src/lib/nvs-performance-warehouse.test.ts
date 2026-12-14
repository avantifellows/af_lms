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

  describe("merged multi-session Papers in the comparison reads (PR #610 review #9)", () => {
    const FACT_TABLE = "`avantifellows.production_dbt_final.fact_student_test_results_overall`";
    const queries = () => mockBigQuery.mock.calls.map(([options]) => options as { query: string; params: Record<string, unknown>; types: Record<string, unknown> });
    const summaryRead = () => queries().find((options) => options.query.includes("fact_nvs_test_results_summary_overall"));
    const mergedRead = () => queries().find((options) => options.query.includes(FACT_TABLE));

    it("never reads the fact table for single-session Papers: they keep the fast nightly summary", async () => {
      await warehouse.readComparisons(["quiz-1", "quiz-2"], ["2026-11"], "South");
      await warehouse.readComparisons(["quiz-3"], ["2026-11"], "South", [["quiz-3"], ["quiz-3", "quiz-3"]]);

      expect(mergedRead()).toBeUndefined();
      expect(queries().filter((options) => options.query.includes("fact_nvs_test_results_summary_overall")).map((o) => o.params.quizIds)).toEqual([
        ["quiz-1", "quiz-2"],
        ["quiz-3"],
      ]);
    });

    it("reads merged Papers deduplicated from the fact table and leaves their quiz ids out of the summary read", async () => {
      await warehouse.readComparisons(["single", "nov-b", "nov-a", "dec-a", "dec-b", "dec-c"], ["2026-11"], "South", [
        ["nov-a", "nov-b"],
        ["dec-b", "dec-a", "dec-c"],
      ]);

      expect(mockBigQuery).toHaveBeenCalledTimes(3);
      expect(summaryRead()!.params).toEqual({ quizIds: ["single"], region: "South" });
      const merged = mergedRead()!;
      // Groups in session order; each session's Paper (its first quiz id) and its place in the Paper.
      expect(merged.params).toEqual({
        program: "JNV NVS",
        quizIds: ["dec-b", "dec-a", "dec-c", "nov-a", "nov-b"],
        paperIds: ["dec-b", "dec-b", "dec-b", "nov-a", "nov-a"],
        sessionOrder: [0, 1, 2, 0, 1],
        region: "South",
      });
      expect(merged.types).toEqual({ program: "STRING", quizIds: ["STRING"], paperIds: ["STRING"], sessionOrder: ["INT64"], region: "STRING" });
      const sql = merged.query;
      // Bound, never interpolated.
      for (const value of ["nov-a", "dec-b", "South", "JNV NVS"]) expect(sql).not.toContain(value);
      // The nightly summary's students and tests (etl-next fact_nvs_test_results_summary_overall).
      expect(sql).toMatch(/student_program = @program/);
      expect(sql).toMatch(/test_purpose = 'system_wide_mandated'/);
      expect(sql).toMatch(/test_auth_group = 'EnableStudents'/);
      expect(sql).toMatch(/test_grade IN \(11, 12\)/);
      // Opened-not-submitted attempts count: no submitted-only filter.
      expect(sql).not.toMatch(/(WHERE|AND)\s+r\.has_quiz_ended/i);
      expect(sql).not.toMatch(/\bpercentage\b|academic_year/);
      // Counted once per student and Paper: the submitted session, else the later one.
      expect(sql).toMatch(/LOGICAL_OR\(has_quiz_ended IS TRUE\) AS submitted/);
      expect(sql).toMatch(/PARTITION BY paper_id, enrollment_user_id\s+ORDER BY submitted DESC, session_order DESC/);
      expect(sql).toMatch(/PARTITION BY r\.paper_id, r\.enrollment_user_id, r\.section/);
      // The summary's formulas (score keeps negatives; never `percentage`).
      expect(sql).toContain("IF(r.max_marks_possible > 0, r.marks_scored / r.max_marks_possible, NULL) AS score");
      expect(sql).toContain("SAFE_DIVIDE(r.num_correct, NULLIF(r.num_correct + r.num_wrong + r.num_partially_correct, 0)) AS accuracy");
      expect(sql).toContain("SAFE_DIVIDE(r.num_correct + r.num_wrong + r.num_partially_correct, NULLIF(r.total_questions, 0)) AS attempt_rate");
      expect(sql).toContain("COUNT(v.total_time_spent) AS time_student_count");
      // The region scope is the student's School region.
      expect(sql).toMatch(/scope_type = 'all' OR v\.student_school_region = @region/);
    });

    it("returns one row per merged Paper and section, keyed under its first quiz id, beside the single Papers' summary rows", async () => {
      const sums = (quizId: string, section: string, scope: string, count: number, sum: number) => ({
        quiz_id: quizId,
        section,
        scope_type: scope,
        score_student_count: count,
        sum_score: sum,
        accuracy_student_count: count,
        sum_accuracy: sum,
        attempt_rate_student_count: count,
        sum_attempt_rate: sum,
        time_student_count: count,
        sum_time_spent_seconds: count * 3600,
      });
      mockBigQuery.mockImplementation(async ({ query }: { query: string }) => {
        if (query.includes("fact_nvs_test_results_summary_overall")) return [[sums("single", "overall", "all", 5, 2.5)]];
        if (query.includes(FACT_TABLE)) {
          return [[sums("nov-a", "overall", "all", 3, "0.9" as unknown as number), sums("nov-a", "overall", "region", 1, 0.2), sums("nov-a", " Physics ", "all", 3, 0.6)]];
        }
        return [[]];
      });

      const comparisons = await warehouse.readComparisons(["single", "nov-a", "nov-b"], ["2026-11"], "South", [["nov-a", "nov-b"]]);

      expect(comparisons.papers.map((row) => [row.quizId, row.scope, row.scoreStudentCount, row.sumScore, row.timeStudentCount])).toEqual([
        ["single", "all", 5, 2.5, 5],
        ["nov-a", "all", 3, 0.9, 3],
        ["nov-a", "region", 1, 0.2, 1],
      ]);
      expect(comparisons.subjects).toEqual([{ quizId: "nov-a", scope: "all", subject: "Physics", scoreStudentCount: 3, sumScore: 0.6 }]);
      expect(comparisons.papers.some((row) => row.quizId === "nov-b")).toBe(false);
    });

    it("reads only the fact table when every Paper of the year is merged", async () => {
      await warehouse.readComparisons(["nov-a", "nov-b"], ["2026-11"], null, [["nov-a", "nov-b"]]);

      expect(summaryRead()).toBeUndefined();
      expect(mergedRead()!.params.region).toBeNull();
      expect(mockBigQuery).toHaveBeenCalledTimes(2);
    });

    it("ignores merged quiz ids outside the year's quiz ids", async () => {
      await warehouse.readComparisons(["nov-a", "single"], ["2026-11"], "South", [["nov-a", "nov-b"]]);

      expect(mergedRead()).toBeUndefined();
      expect(summaryRead()!.params.quizIds).toEqual(["nov-a", "single"]);
    });

    it("keys the comparison cache on the merged groups too", async () => {
      await warehouse.readComparisons(["a", "b"], ["2026-11"], "South");
      await warehouse.readComparisons(["b", "a"], ["2026-11"], "South", []);
      expect(mockBigQuery).toHaveBeenCalledTimes(2);

      await warehouse.readComparisons(["a", "b"], ["2026-11"], "South", [["a", "b"]]);
      expect(mockBigQuery).toHaveBeenCalledTimes(4);
      await warehouse.readComparisons(["b", "a"], ["2026-11"], "South", [["a", "b"]]);
      expect(mockBigQuery).toHaveBeenCalledTimes(4);

      // The same quiz ids in the other session order pick a different counted attempt: not the same entry.
      await warehouse.readComparisons(["a", "b"], ["2026-11"], "South", [["b", "a"]]);
      expect(mockBigQuery).toHaveBeenCalledTimes(6);
    });

    it("throws when the merged read fails, so the loader can say comparisons are unavailable", async () => {
      mockBigQuery.mockImplementation(async ({ query }: { query: string }) => {
        if (query.includes(FACT_TABLE)) throw new Error("Access Denied");
        return [[]];
      });

      await expect(warehouse.readComparisons(["a", "b"], ["2026-11"], "South", [["a", "b"]])).rejects.toThrow("Access Denied");
    });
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
