import { describe, it, expect, vi, beforeEach } from "vitest";

const query = vi.hoisted(() => vi.fn());
vi.mock("@/lib/bigquery", () => ({
  getBigQueryClient: () => ({ query }),
  FACT_TABLE: "`fact_overall`",
  FACT_QUESTION_LEVEL_TABLE: "`fact_question`",
  DIM_STUDENT_TABLE: "`dim_student`",
  SUBMITTED_ONLY: "AND has_quiz_ended IS NOT FALSE",
  SESSION_PARTITION: "hashed_session_id = MOD(ABS(FARM_FINGERPRINT(@sessionId)), 4000) + 1",
  // Stands in for the real rule (tested in bigquery.test.ts) so the reads can be
  // checked for using it with the right program.
  testCohort: (program?: string | null) => `cohort(${program ?? "any"})`,
  examStreamSql: (column: string) => `exam(${column})`,
}));

import {
  comparisonPrograms,
  getSessionCmsTest,
  getChapterTestReport,
  getCmsTestChapters,
  getSessionQuestionStats,
  priorityForStream,
} from "./question-analytics";

const SCOPE = { udise: "2332", grade: 12, sessionId: "EMRS_1", program: "EMRS CoE", stream: "engineering" };

const QUESTION_ROWS = [
  {
    question_id: "qa",
    question_source: "nex-gen-cms",
    question_source_id: "9248",
    position: 0,
    difficulty: "easy",
    subject: "Physics",
    chapter_id: "12P24",
    chapter_name: "Wave Optics",
    priority_engineering: "Medium",
    priority_medical: "Low",
    test_stream: "engineering",
    question_type: "numerical-integer",
    responses: 48,
    attempted: 47,
    correct: 43,
    skipped: 1,
    avg_time_seconds: 282.49,
    topics: ["Interference"],
  },
  {
    question_id: "qb",
    question_source: "cms",
    question_source_id: "64ab",
    position: "1",
    difficulty: null,
    subject: "Physics",
    responses: 48,
    attempted: 0,
    correct: 0,
    skipped: 48,
    avg_time_seconds: null,
    topics: null,
  },
];

const SUMMARY_ROWS = [
  {
    gender: "female", students: 19, avg_attempt_rate: 43.62, avg_accuracy: 73.15, avg_score: 29.43, avg_marks: 30,
    accuracy_students: 19, programs: ["EMRS CoE"],
    total_time_seconds: 19 * 3452, timed_students: 19,
    cms_test_id: "9330", test_name: "12P24 - Wave Optics - JEE Main", test_format: "chapter_test",
    start_date: "2026-10-14", test_grade: 12, test_stream: "engineering", test_course: "JEE Mains",
    total_questions: 25, max_marks: 100,
  },
  {
    gender: "male", students: 29, avg_attempt_rate: 47.31, avg_accuracy: 56.55, avg_score: 22.48, avg_marks: 22,
    accuracy_students: 29, programs: ["EMRS CoE"],
    total_time_seconds: 29 * 3495, timed_students: 29,
    cms_test_id: "9330", test_name: "12P24 - Wave Optics - JEE Main", test_format: "chapter_test",
    start_date: "2026-10-14", test_grade: 12, test_stream: "engineering", test_course: "JEE Mains",
    total_questions: 25, max_marks: 100,
  },
];

const CHAPTER_ROW = {
  pk_test_id: 9330, chapter_code: "12P24", chapter_name: "Wave Optics", subject_name: "Physics",
  priority_engineering: "Medium", priority_medical: "Low", duration_minutes: 60,
};

/** Answers each query by the table it reads, so call order does not matter. */
function answerByTable() {
  query.mockImplementation(async ({ query: sql }: { query: string }) => {
    if (sql.includes("`fact_question`")) return [QUESTION_ROWS];
    if (sql.includes("GROUP BY gender")) return [SUMMARY_ROWS];
    if (sql.includes("`dim_student`")) return [[{ total: 53 }]];
    if (sql.includes("cms_test_id = @cmsTestId")) {
      return [[
        { section: "overall", school: "JNV Kohima", udise: "1307", program: "JNV CoE", students: 9, avg_attempt_rate: 49.33, avg_accuracy: 61.5, avg_score: 26, avg_marks: 26.04 },
        { section: "overall", school: "EMRS Bhopal", udise: "2332", program: "EMRS CoE", students: 51, avg_attempt_rate: 44, avg_accuracy: 60, avg_score: 24, avg_marks: 99 },
        { section: "Physics", school: "JNV Kohima", udise: "1307", program: "JNV CoE", students: 9, avg_attempt_rate: 49.33, avg_accuracy: 61.5, avg_score: 26, avg_marks: 26.04 },
      ]];
    }
    if (sql.includes("dim_test")) return [[CHAPTER_ROW]];
    throw new Error(`unexpected query: ${sql.slice(0, 80)}`);
  });
}

beforeEach(() => {
  query.mockReset();
});

describe("getSessionQuestionStats", () => {
  it("reads one partition of the question fact and maps the rows", async () => {
    answerByTable();
    const stats = await getSessionQuestionStats(SCOPE);

    const { query: sql, params } = query.mock.calls[0][0];
    expect(sql).toContain("hashed_session_id = MOD(ABS(FARM_FINGERPRINT(@sessionId)), 4000) + 1");
    expect(sql).toContain("AND student_program = @program");
    // The test's cohort, for the scope's program.
    expect(sql).toContain("AND cohort(EMRS CoE)");
    expect(sql).toContain("AND LOWER(student_stream) = @stream");
    // Difficulty codes 1/2/3 read as easy/medium/hard.
    expect(sql).toContain("WHEN '1' THEN 'easy' WHEN '2' THEN 'medium' WHEN '3' THEN 'hard'");
    expect(params).toEqual({ udise: "2332", grade: 12, sessionId: "EMRS_1", program: "EMRS CoE", stream: "engineering" });

    expect(stats[0]).toEqual({
      question_id: "qa", cms_question_id: 9248, position: 0, difficulty: "easy", subject: "Physics",
      chapter_id: "12P24", chapter_name: "Wave Optics", priority: "Medium", question_type: "numerical-integer",
      topics: ["Interference"], responses: 48, attempted: 47, correct: 43, incorrect: 4, skipped: 1,
      avg_time_seconds: 282,
    });
    // Old-CMS question: no CMS id, no topics; untagged chapter, no priority.
    expect(stats[1]).toMatchObject({
      cms_question_id: null, position: 1, topics: [], difficulty: null,
      chapter_id: null, chapter_name: null, priority: null, question_type: null,
    });
  });

  it("takes each question's chapter priority for the test's stream", async () => {
    query.mockResolvedValueOnce([[{ ...QUESTION_ROWS[0], test_stream: "medical" }]]);
    const [stat] = await getSessionQuestionStats(SCOPE);
    expect(stat.priority).toBe("Low");
  });

  it("leaves program and stream out when not given", async () => {
    answerByTable();
    await getSessionQuestionStats({ udise: "2332", grade: 12, sessionId: "EMRS_1" });
    const { query: sql, params } = query.mock.calls[0][0];
    expect(sql).not.toContain("@program");
    expect(sql).not.toContain("@stream");
    expect(params).toEqual({ udise: "2332", grade: 12, sessionId: "EMRS_1" });
  });
});

describe("getChapterTestReport", () => {
  it("combines the class before rounding and joins the CMS chapter", async () => {
    answerByTable();
    const report = await getChapterTestReport(SCOPE);
    expect(report).not.toBeNull();
    const r = report!;

    expect(r.test).toMatchObject({
      test_name: "12P24 - Wave Optics - JEE Main", cms_test_id: "9330", exam: "JEE Mains",
      subject: "Physics", chapter_code: "12P24", chapter_name: "Wave Optics", priority: "Medium",
      duration_minutes: 60, total_questions: 25, max_marks: 100,
    });
    expect(r.overview).toEqual({
      students: 48, avg_attempt_rate: 45.8, avg_accuracy: 63.1, avg_score: 25.2, avg_marks: 25.2,
      appeared: 48, enrolled: 53, avg_time_minutes: 58,
    });
    expect(r.gender.map((g) => [g.gender, g.avg_accuracy])).toEqual([["female", 73.2], ["male", 56.6]]);
    // This School's row is the report's own cohort, matching the overview.
    expect(r.comparison.find((c) => !c.is_this_school)).toMatchObject({ school: "JNV Kohima", program: "JNV CoE", avg_marks: 26 });
    // A chapter test's one subject repeats the overall rows, so no subject comparison.
    expect(r.subject_comparison).toEqual([]);
    // Every figure, marks included: (19 × 30 + 29 × 22) / 48 = 25.2, not the 99
    // the comparison read over all of the School's sittings.
    expect(r.comparison.find((c) => c.is_this_school)).toMatchObject({
      school: "EMRS Bhopal", students: 48, avg_attempt_rate: 45.8, avg_accuracy: 63.1, avg_score: 25.2, avg_marks: 25.2,
    });
    expect(r.questions).toHaveLength(2);
    // The overall summary reads one partition too, still filtered on the session.
    const summary = query.mock.calls.map(([opts]) => opts.query as string).find((sql) => sql.includes("GROUP BY gender"))!;
    expect(summary).toContain("hashed_session_id = MOD(ABS(FARM_FINGERPRINT(@sessionId)), 4000) + 1");
    expect(summary).toContain("AND session_id = @sessionId");
  });

  it("splits a full test's comparison by subject", async () => {
    answerByTable();
    const base = query.getMockImplementation()!;
    query.mockImplementation(async (opts: { query: string }) => {
      if (!opts.query.includes("cms_test_id = @cmsTestId")) return base(opts);
      const row = { school: "JNV Kohima", udise: "1307", program: "JNV CoE", students: 9, avg_attempt_rate: 30, avg_accuracy: 50, avg_score: 15 };
      return [[
        { ...row, section: "overall", avg_marks: 43.66 },
        { ...row, section: "Physics", avg_marks: 11.7 },
        { ...row, section: "Chemistry", avg_marks: 22.4 },
      ]];
    });
    const r = (await getChapterTestReport(SCOPE))!;
    expect(r.comparison.map((c) => c.avg_marks)).toEqual([43.7]);
    expect(r.subject_comparison.map((s) => [s.subject, s.schools.map((c) => c.avg_marks)])).toEqual([
      ["Physics", [11.7]],
      ["Chemistry", [22.4]],
    ]);
  });

  it("compares with Schools of the same model, grade and stream", async () => {
    answerByTable();
    await getChapterTestReport(SCOPE);
    const call = query.mock.calls.find(([c]) => c.query.includes("cms_test_id = @cmsTestId"))!;
    const { query: sql, params } = call[0];
    expect(sql).toContain("ANY_VALUE(student_program) AS program,");
    expect(sql).toContain("student_program IN UNNEST(@programs)");
    expect(sql).toContain("AND cohort(EMRS CoE)");
    expect(sql).toContain("student_grade = @grade");
    expect(sql).toContain("LOWER(student_stream) = @stream");
    expect(params).toMatchObject({ cmsTestId: "9330", grade: 12, stream: "engineering", udise: "2332", sessionId: "EMRS_1" });
    // This School's rows (its subject rows too) are the report's own session only.
    expect(sql).toContain("AND (student_school_udise_code != @udise OR (session_id = @sessionId AND student_program = @program))");
    expect(params).toMatchObject({ program: "EMRS CoE" });
    expect(params.programs).toContain("JNV CoE");
    expect(params.programs).not.toContain("JNV Nodal");
  });

  it("counts another School's student once, on their first sitting", async () => {
    answerByTable();
    await getChapterTestReport(SCOPE);
    const sql = query.mock.calls.find(([c]) => c.query.includes("cms_test_id = @cmsTestId"))![0].query;
    expect(sql.replace(/\s+/g, " ")).toContain(
      "QUALIFY ROW_NUMBER() OVER ( PARTITION BY enrollment_user_id, section ORDER BY start_date, session_id ) = 1",
    );
  });

  it.each([
    ["EMRS CoE", "cohort(EMRS CoE)"],
    ["JNV NVS", "cohort(JNV NVS)"],
  ])("counts the test's cohort for every number in the report (%s)", async (program, cohort) => {
    answerByTable();
    await getChapterTestReport({ ...SCOPE, program });
    const summary = query.mock.calls.find(([c]) => c.query.includes("GROUP BY gender"))![0].query;
    const questions = query.mock.calls.find(([c]) => c.query.includes("`fact_question`"))![0].query;
    expect(summary).toContain(`AND ${cohort}`);
    expect(questions).toContain(`AND ${cohort}`);
  });

  it("counts enrolment against the test's cohort: all but the other of JEE/NEET at a physical centre", async () => {
    answerByTable();
    await getChapterTestReport(SCOPE);
    const enrolled = query.mock.calls.find(([c]) => c.query.includes("`dim_student`"))![0];
    expect(enrolled.query).toContain("AND IFNULL(exam(student_stream), '') != @other");
    expect(enrolled.params).toMatchObject({ other: "medical", stream: "engineering", program: "EMRS CoE" });

    query.mockClear();
    await getChapterTestReport({ ...SCOPE, program: "JNV NVS", stream: undefined });
    const nvs = query.mock.calls.find(([c]) => c.query.includes("`dim_student`"))![0];
    expect(nvs.query).not.toContain("@other");
    expect(nvs.params).not.toHaveProperty("other");
  });

  it("takes the model from the session's only program when none is picked", async () => {
    answerByTable();
    await getChapterTestReport({ ...SCOPE, program: undefined });
    expect(query.mock.calls.some(([c]) => c.query.includes("cms_test_id = @cmsTestId"))).toBe(true);
  });

  it.each(["Maharashtra Coaching Test Prep", "JNV NVS"])(
    "shows no comparison for a program that is neither CoE nor Nodal (%s)",
    async (program) => {
      answerByTable();
      const report = await getChapterTestReport({ ...SCOPE, program });
      expect(report!.comparison).toEqual([]);
      expect(query.mock.calls.some(([c]) => c.query.includes("cms_test_id = @cmsTestId"))).toBe(false);
    },
  );

  it("returns null when the session has no submitted results", async () => {
    query.mockImplementation(async ({ query: sql }: { query: string }) =>
      sql.includes("GROUP BY gender") ? [[]] : [[]],
    );
    expect(await getChapterTestReport(SCOPE)).toBeNull();
  });
});

describe("getCmsTestChapters", () => {
  it("looks up numeric ids only, once each", async () => {
    answerByTable();
    const map = await getCmsTestChapters(["9330", "9330", "64abcdef"]);
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0].params).toEqual({ ids: [9330] });
    expect(map.get("9330")?.chapter_name).toBe("Wave Optics");
  });

  it("does not query when no id is a new-CMS id", async () => {
    expect((await getCmsTestChapters(["64abcdef"])).size).toBe(0);
    expect(query).not.toHaveBeenCalled();
  });
});

describe("priorityForStream", () => {
  const chapter = {
    chapter_code: null, chapter_name: null, subject: null,
    priority_engineering: "High", priority_medical: "Low", duration_minutes: null,
  };
  it("uses the NEET priority for medical tests and the JEE one otherwise", () => {
    expect(priorityForStream(chapter, "medical")).toBe("Low");
    expect(priorityForStream(chapter, "engineering")).toBe("High");
    expect(priorityForStream(chapter, null)).toBe("High");
    expect(priorityForStream(undefined, "medical")).toBeNull();
  });
});

describe("getSessionCmsTest", () => {
  it("reads the session's CMS test from one partition, checking the question when given", async () => {
    query.mockResolvedValue([[{ cms_test_id: "9330" }]]);
    expect(await getSessionCmsTest(SCOPE, 9248)).toBe("9330");
    const { query: sql, params } = query.mock.calls[0][0];
    expect(sql).toContain("hashed_session_id = MOD(ABS(FARM_FINGERPRINT(@sessionId)), 4000) + 1");
    expect(sql).toContain("AND question_source_id = @questionId");
    expect(sql).toContain("student_school_udise_code = @udise");
    expect(params).toMatchObject({ udise: "2332", sessionId: "EMRS_1", questionId: "9248" });
  });

  it("is null for a session with no new-CMS test", async () => {
    query.mockResolvedValue([[{ cms_test_id: null }]]);
    expect(await getSessionCmsTest(SCOPE)).toBeNull();
    query.mockResolvedValue([[{ cms_test_id: "64abcdef" }]]);
    expect(await getSessionCmsTest(SCOPE)).toBeNull();
    expect(query.mock.calls[0][0].query).not.toContain("@questionId");
  });
});

describe("comparisonPrograms", () => {
  it("groups CoEs with CoEs and Nodals with Nodals", () => {
    expect(comparisonPrograms("EMRS CoE")).toEqual(expect.arrayContaining(["JNV CoE", "Punjab CoE", "EMRS CoE"]));
    expect(comparisonPrograms("JNV CoE")).not.toContain("JNV Nodal");
    expect(comparisonPrograms("JNV Nodal")).toEqual(["JNV Nodal", "Punjab Nodal"]);
  });

  it("is empty for any other program", () => {
    expect(comparisonPrograms("JNV NVS")).toEqual([]);
    expect(comparisonPrograms("Maharashtra Coaching Test Prep")).toEqual([]);
    expect(comparisonPrograms(null)).toEqual([]);
  });
});
