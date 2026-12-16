import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  mockQueryFn: vi.fn(),
}));

vi.mock("@google-cloud/bigquery", () => ({
  BigQuery: vi.fn(function () {
    return { query: mocks.mockQueryFn };
  }),
}));

// The School's partitions, looked up first (tested in school-partitions.test.ts).
const partitionSql = vi.hoisted(() => vi.fn());
const sessionList = vi.hoisted(() => vi.fn());
vi.mock("@/lib/school-partitions", () => ({ schoolPartitionSql: partitionSql, schoolSessions: sessionList }));

import { BigQuery } from "@google-cloud/bigquery";
const MockBigQuery = vi.mocked(BigQuery);

beforeEach(() => {
  vi.resetModules();
  MockBigQuery.mockClear();
  mocks.mockQueryFn.mockReset();
  partitionSql.mockReset().mockResolvedValue({ sql: "", params: {} });
  sessionList.mockReset().mockResolvedValue(null);

  delete process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
});

describe("getBigQueryClient", () => {
  it("creates client with parsed JSON credentials when GOOGLE_SERVICE_ACCOUNT_JSON is set", async () => {
    const creds = { project_id: "test-project", client_email: "test@test.iam.gserviceaccount.com" };
    process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify(creds);

    const { getBigQueryClient } = await import("./bigquery");
    getBigQueryClient();

    expect(MockBigQuery).toHaveBeenCalledWith({
      credentials: creds,
      projectId: "test-project",
    });
  });

  it("throws on invalid GOOGLE_SERVICE_ACCOUNT_JSON", async () => {
    process.env.GOOGLE_SERVICE_ACCOUNT_JSON = "not-valid-json";

    const { getBigQueryClient } = await import("./bigquery");
    expect(() => getBigQueryClient()).toThrow("Invalid BigQuery credentials configuration");
  });

  it("creates client with keyFilename when GOOGLE_APPLICATION_CREDENTIALS is set", async () => {
    process.env.GOOGLE_APPLICATION_CREDENTIALS = "/path/to/keyfile.json";

    const { getBigQueryClient } = await import("./bigquery");
    getBigQueryClient();

    expect(MockBigQuery).toHaveBeenCalledWith({
      keyFilename: "/path/to/keyfile.json",
    });
  });

  it("creates client with default projectId when no credentials are set", async () => {
    const { getBigQueryClient } = await import("./bigquery");
    getBigQueryClient();

    expect(MockBigQuery).toHaveBeenCalledWith({
      projectId: "avantifellows",
    });
  });

  it("returns same instance on second call (singleton)", async () => {
    const { getBigQueryClient } = await import("./bigquery");
    const client1 = getBigQueryClient();
    const client2 = getBigQueryClient();

    expect(client1).toBe(client2);
    expect(MockBigQuery).toHaveBeenCalledTimes(1);
  });
});

describe("getAvailableGrades", () => {
  it("returns grade numbers from BigQuery", async () => {
    const rows = [{ student_grade: 9 }, { student_grade: 10 }];
    mocks.mockQueryFn.mockResolvedValueOnce([rows]);

    const { getAvailableGrades } = await import("./bigquery");
    const result = await getAvailableGrades("11223344");

    expect(result).toEqual([9, 10]);
    expect(mocks.mockQueryFn).toHaveBeenCalledWith(
      expect.objectContaining({ params: { udise: "11223344" } })
    );
  });

  it("propagates BQ errors to the caller", async () => {
    mocks.mockQueryFn.mockRejectedValueOnce(new Error("BQ error"));

    const { getAvailableGrades } = await import("./bigquery");
    await expect(getAvailableGrades("11223344")).rejects.toThrow("BQ error");
  });
});

describe("getBatchOverviewData", () => {
  it("returns tests with subjects derived from non-overall sections, plus enrolled streams", async () => {
    const testRows = [
      {
        session_id: "s1",
        test_name: "Quiz 1",
        start_date: "2025-01-15",
        student_count: 30,
       
        test_format: "full_test",
        test_stream: "engineering",
        sections: ["overall", "Physics", "Chemistry"],
      },
      {
        session_id: "s2",
        test_name: "Chapter Test",
        start_date: "2025-01-20",
        student_count: 12,
       
        test_format: "chapter_test",
        test_stream: "engineering",
        sections: ["Maths"],
      },
    ];
    const enrolledRows = [
      { stream: "Engg", total: 35 },
      { stream: "Med", total: 10 },
    ];
    mocks.mockQueryFn
      .mockResolvedValueOnce([testRows])
      .mockResolvedValueOnce([enrolledRows]);

    const { getBatchOverviewData } = await import("./bigquery");
    const result = await getBatchOverviewData("11223344", 10);

    expect(result.tests).toHaveLength(2);
    expect(result.tests[0].subjects).toEqual(["Physics", "Chemistry"]);
    expect(result.tests[1].subjects).toEqual(["Maths"]);
    expect(result.totalEnrolled).toBe(45);
    expect(result.enrolledByStream).toEqual({ Engg: 35, Med: 10 });
    expect(result.streams).toEqual(["engg", "med"]);
  });

  it("counts takers and enrolment by enrollment_user_id, so APAAR-only students count", async () => {
    // COUNT(DISTINCT fk_student_id / pk_student_id) skips a student who has
    // only an APAAR ID, because those columns are NULL for them.
    mocks.mockQueryFn.mockResolvedValueOnce([[]]).mockResolvedValueOnce([[]]);

    const { getBatchOverviewData } = await import("./bigquery");
    await getBatchOverviewData("11223344", 12);

    const [testListCall, enrolledCall] = mocks.mockQueryFn.mock.calls;
    expect(testListCall[0].query).toContain("COUNT(DISTINCT enrollment_user_id) AS student_count");
    expect(testListCall[0].query).not.toContain("fk_student_id");
    expect(enrolledCall[0].query).toContain("COUNT(DISTINCT enrollment_user_id) AS total");
    expect(enrolledCall[0].query).not.toContain("pk_student_id");
  });

  it.each([
    ["EMRS CoE", true],
    ["JNV NVS", false],
  ])("counts the card's cohort with the program's rule (%s)", async (program, dropsCrossOvers) => {
    mocks.mockQueryFn.mockResolvedValueOnce([[]]).mockResolvedValueOnce([[]]);
    const { getBatchOverviewData, testCohort } = await import("./bigquery");
    await getBatchOverviewData("11223344", 12, program);
    const sql = mocks.mockQueryFn.mock.calls[0][0].query;
    expect(sql).toContain(testCohort(program));
    expect(sql.includes("!= LOWER(test_stream)")).toBe(dropsCrossOvers);
    expect(sql).not.toContain("student_stream = test_stream");
  });

  it("reads a student's stream as an exam stream in the cohort: PCM / Engg as JEE, PCB / Med as NEET", async () => {
    const { examStreamSql, testCohort } = await import("./bigquery");
    const exam = examStreamSql("student_stream");
    expect(exam).toContain("LOWER(TRIM(student_stream)) IN ('engineering', 'engg', 'pcm') THEN 'engineering'");
    expect(exam).toContain("LOWER(TRIM(student_stream)) IN ('medical', 'med', 'pcb') THEN 'medical'");
    expect(testCohort("EMRS CoE")).toContain(`${exam} != LOWER(test_stream)`);
  });

  it("filters the test list by stream but leaves the enrolment query unfiltered", async () => {
    mocks.mockQueryFn.mockResolvedValueOnce([[]]).mockResolvedValueOnce([[]]);

    const { getBatchOverviewData } = await import("./bigquery");
    await getBatchOverviewData("11223344", 10, undefined, "pcm");

    const [testListCall, enrolledCall] = mocks.mockQueryFn.mock.calls;
    expect(testListCall[0].params).toMatchObject({ udise: "11223344", grade: 10, stream: "pcm" });
    expect(testListCall[0].query).toContain("LOWER(student_stream) = @stream");
    // The enrolment rows feed the Stream filter's options, so they must cover
    // every stream — the selected one is applied to the totals in JS.
    expect(enrolledCall[0].query).not.toContain("@stream");
    expect(enrolledCall[0].params).toEqual({ udise: "11223344", grade: 10 });
  });

  describe("with a stream selected", () => {
    const enrolledRows = [
      { stream: "CA", total: 8 },
      { stream: "CLAT", total: 6 },
      { stream: "Engineering", total: 40 },
      { stream: "Medical", total: 30 },
      { stream: "medical", total: 2 },
      { stream: "", total: 3 },
    ];

    it("still lists every stream at the school + grade as an option", async () => {
      mocks.mockQueryFn.mockResolvedValueOnce([[]]).mockResolvedValueOnce([enrolledRows]);

      const { getBatchOverviewData } = await import("./bigquery");
      const result = await getBatchOverviewData("11223344", 12, "JNV NVS", "medical");

      expect(result.streams).toEqual(["ca", "clat", "engineering", "medical"]);
    });

    it("keeps totalEnrolled and enrolledByStream to the selected stream, cased duplicates included", async () => {
      mocks.mockQueryFn.mockResolvedValueOnce([[]]).mockResolvedValueOnce([enrolledRows]);

      const { getBatchOverviewData } = await import("./bigquery");
      const result = await getBatchOverviewData("11223344", 12, "JNV NVS", "medical");

      expect(result.totalEnrolled).toBe(32);
      expect(result.enrolledByStream).toEqual({ Medical: 30, medical: 2 });
    });

    it("returns null totalEnrolled when the selected stream has no enrolment", async () => {
      mocks.mockQueryFn.mockResolvedValueOnce([[]]).mockResolvedValueOnce([enrolledRows]);

      const { getBatchOverviewData } = await import("./bigquery");
      const result = await getBatchOverviewData("11223344", 12, "JNV NVS", "pcb");

      expect(result.totalEnrolled).toBeNull();
      expect(result.enrolledByStream).toEqual({});
      expect(result.streams).toEqual(["ca", "clat", "engineering", "medical"]);
    });

    it("counts every stream, blanks included, when no stream is selected", async () => {
      mocks.mockQueryFn.mockResolvedValueOnce([[]]).mockResolvedValueOnce([enrolledRows]);

      const { getBatchOverviewData } = await import("./bigquery");
      const result = await getBatchOverviewData("11223344", 12, "JNV NVS");

      expect(result.totalEnrolled).toBe(89);
      expect(result.enrolledByStream).toEqual({
        CA: 8,
        CLAT: 6,
        Engineering: 40,
        Medical: 30,
        medical: 2,
        "": 3,
      });
      expect(result.streams).toEqual(["ca", "clat", "engineering", "medical"]);
    });
  });

  it("lists only system-wide mandated tests for JNV NVS, leaving enrollment and params alone", async () => {
    mocks.mockQueryFn.mockResolvedValueOnce([[]]).mockResolvedValueOnce([[]]);

    const { getBatchOverviewData } = await import("./bigquery");
    await getBatchOverviewData("11223344", 12, "JNV NVS");

    const [testListCall, enrolledCall] = mocks.mockQueryFn.mock.calls;
    expect(testListCall[0].query).toContain("AND test_purpose = 'system_wide_mandated'");
    expect(enrolledCall[0].query).not.toContain("test_purpose");
    expect(testListCall[0].params).toEqual({ udise: "11223344", grade: 12, program: "JNV NVS" });
    expect(enrolledCall[0].params).toEqual({ udise: "11223344", grade: 12, program: "JNV NVS" });
  });

  it.each([
    ["JNV CoE", "JNV CoE"],
    ["no program", undefined],
  ])("adds no test_purpose predicate for %s", async (_label, program) => {
    mocks.mockQueryFn.mockResolvedValueOnce([[]]).mockResolvedValueOnce([[]]);

    const { getBatchOverviewData } = await import("./bigquery");
    await getBatchOverviewData("11223344", 12, program);

    for (const [call] of mocks.mockQueryFn.mock.calls) {
      expect(call.query).not.toContain("test_purpose");
    }
  });

  it("propagates BQ errors to the caller", async () => {
    mocks.mockQueryFn.mockRejectedValueOnce(new Error("BQ error"));

    const { getBatchOverviewData } = await import("./bigquery");
    await expect(getBatchOverviewData("11223344", 10)).rejects.toThrow("BQ error");
  });

  it("returns null totalEnrolled when no enrollment rows", async () => {
    mocks.mockQueryFn
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([[]]);

    const { getBatchOverviewData } = await import("./bigquery");
    const result = await getBatchOverviewData("11223344", 10);

    expect(result.totalEnrolled).toBeNull();
    expect(result.enrolledByStream).toEqual({});
    expect(result.streams).toEqual([]);
  });
});

describe("getTestQuestionLevelData", () => {
  it("excludes unsubmitted attempts from the class-wide question breakdown", async () => {
    mocks.mockQueryFn.mockResolvedValueOnce([[]]);

    const { getTestQuestionLevelData } = await import("./bigquery");
    await getTestQuestionLevelData("11223344", 11, "sess-1");

    // Walkouts skip every question, so counting them nearly doubles the skip
    // count and a hard question becomes indistinguishable from an absent class.
    expect(mocks.mockQueryFn.mock.calls[0][0].query).toContain("has_quiz_ended IS NOT FALSE");
  });
});

describe("getAvailableGrades / getAvailablePrograms", () => {
  it("come from the School's session list, without reading the results", async () => {
    sessionList.mockResolvedValue([
      { program: "JNV NVS", grade: 12, partition: 1 },
      { program: "JNV CoE", grade: 12, partition: 2 },
      { program: "JNV CoE", grade: 9, partition: 3 },
      { program: null, grade: 10, partition: 4 },
      { program: "JNV CoE", grade: null, partition: 5 },
    ]);
    const { getAvailableGrades, getAvailablePrograms } = await import("./bigquery");
    await expect(getAvailablePrograms("1122")).resolves.toEqual(["JNV CoE", "JNV NVS"]);
    await expect(getAvailableGrades("1122")).resolves.toEqual([9, 10, 12]);
    await expect(getAvailableGrades("1122", "JNV NVS")).resolves.toEqual([12]);
    await expect(getAvailableGrades("1122", { exclude: "JNV CoE" })).resolves.toEqual([10, 12]);
    expect(sessionList.mock.calls.map(([, udise]) => udise)).toEqual(["1122", "1122", "1122", "1122"]);
    expect(mocks.mockQueryFn).not.toHaveBeenCalled();
  });

  it("does not filter the dropdown queries", async () => {
    // 275 grade/program combos have no submitted attempt at all; filtering here
    // would remove them from the picker and make those schools unreachable.
    mocks.mockQueryFn.mockResolvedValueOnce([[]]).mockResolvedValueOnce([[]]);

    const { getAvailableGrades, getAvailablePrograms } = await import("./bigquery");
    await getAvailableGrades("11223344");
    await getAvailablePrograms("11223344");

    for (const call of mocks.mockQueryFn.mock.calls) {
      expect(call[0].query).not.toContain("has_quiz_ended");
    }
  });
});

describe("getCumulativeALData", () => {
  it("takes each student's AL from dim_student and builds the per-test progression, sorting by AL rank", async () => {
    // The per-student AL is whatever dim_student says (student_academic_level),
    // NOT the mode of the per-test values — Bilal's tests are M2, M1 but the
    // warehouse levels him M3 (last-three-tests rule upstream), and that wins.
    // Asha (PCM): tests M1, M2, M1 → dim_student M1
    // Bilal (PCM): tests M2, M1 → dim_student M3
    // Chen (PCB): tests B2, B1, B1 → dim_student B1
    const rows = [
      { student_id: "asha", student_name: "Asha", student_stream: "PCM", student_academic_level: "M1", session_id: "s1", test_name: "T1", start_date: "2025-01-10", test_stream: "pcm", academic_level: "M1" },
      { student_id: "asha", student_name: "Asha", student_stream: "PCM", student_academic_level: "M1", session_id: "s2", test_name: "T2", start_date: "2025-02-10", test_stream: "pcm", academic_level: "M2" },
      { student_id: "asha", student_name: "Asha", student_stream: "PCM", student_academic_level: "M1", session_id: "s3", test_name: "T3", start_date: "2025-03-10", test_stream: "pcm", academic_level: "M1" },
      { student_id: "bilal", student_name: "Bilal", student_stream: "PCM", student_academic_level: "M3", session_id: "s1", test_name: "T1", start_date: "2025-01-10", test_stream: "pcm", academic_level: "M2" },
      { student_id: "bilal", student_name: "Bilal", student_stream: "PCM", student_academic_level: "M3", session_id: "s2", test_name: "T2", start_date: "2025-02-10", test_stream: "pcm", academic_level: "M1" },
      { student_id: "chen", student_name: "Chen", student_stream: "PCB", student_academic_level: "B1", session_id: "c1", test_name: "C1", start_date: "2025-01-10", test_stream: "pcb", academic_level: "B2" },
      { student_id: "chen", student_name: "Chen", student_stream: "PCB", student_academic_level: "B1", session_id: "c2", test_name: "C2", start_date: "2025-02-10", test_stream: "pcb", academic_level: "B1" },
      { student_id: "chen", student_name: "Chen", student_stream: "PCB", student_academic_level: "B1", session_id: "c3", test_name: "C3", start_date: "2025-03-10", test_stream: "pcb", academic_level: "B1" },
    ];
    mocks.mockQueryFn.mockResolvedValueOnce([rows]);

    const { getCumulativeALData } = await import("./bigquery");
    const result = await getCumulativeALData("11223344", 11);

    expect(result.tests).toHaveLength(6);
    // Tests are returned in chronological order (s* and c* interleave by date)
    expect(result.tests[0]).toMatchObject({ test_name: "T1", start_date: "2025-01-10", stream: "pcm" });
    // PCB-stream tests carry the canonical "pcb" stream key
    const pcbTests = result.tests.filter((t) => t.stream === "pcb");
    expect(pcbTests).toHaveLength(3);
    expect(pcbTests.map((t) => t.test_name)).toEqual(["C1", "C2", "C3"]);

    const byId: Record<string, (typeof result.students)[number]> = {};
    for (const r of result.students) byId[r.student_id] = r;

    expect(byId.asha.total_major_tests).toBe(3);
    expect(byId.asha.academic_level).toBe("M1");
    expect(byId.asha.stream).toBe("PCM");
    expect(byId.asha.progression.map((p) => p.academic_level)).toEqual(["M1", "M2", "M1"]);

    // Warehouse value wins over any app-side mode of the per-test ALs.
    expect(byId.bilal.academic_level).toBe("M3");
    expect(byId.bilal.progression.map((p) => p.academic_level)).toEqual(["M2", "M1"]);

    expect(byId.chen.academic_level).toBe("B1");
    expect(byId.chen.progression.map((p) => p.academic_level)).toEqual(["B2", "B1", "B1"]);

    // Rank ordering: M1/B1 (tier 3) → tie broken by total tests desc → then M3 (tier 1)
    expect(result.students.map((s) => s.student_id)).toEqual(["asha", "chen", "bilal"]);
    expect(result.students[0]).not.toHaveProperty("al_counts");
    expect(result.students[0]).not.toHaveProperty("mode_al");
  });

  it("keeps students the warehouse has not levelled yet, with a null AL, sorted last", async () => {
    // Dev has three M1 tests but no dim_student AL (post-hook not run / new
    // student). We must not invent an AL for him from the per-test values.
    const rows = [
      { student_id: "dev", student_name: "Dev", student_stream: "PCM", student_academic_level: null, session_id: "s1", test_name: "T1", start_date: "2025-01-10", test_stream: "pcm", academic_level: "M1" },
      { student_id: "dev", student_name: "Dev", student_stream: "PCM", student_academic_level: null, session_id: "s2", test_name: "T2", start_date: "2025-02-10", test_stream: "pcm", academic_level: "M1" },
      { student_id: "esha", student_name: "Esha", student_stream: "PCM", student_academic_level: "Not Eligible for Academic Level", session_id: "s1", test_name: "T1", start_date: "2025-01-10", test_stream: "pcm", academic_level: "Not Eligible for Academic Level" },
    ];
    mocks.mockQueryFn.mockResolvedValueOnce([rows]);

    const { getCumulativeALData } = await import("./bigquery");
    const result = await getCumulativeALData("11223344", 11);

    expect(result.students.map((s) => s.student_id)).toEqual(["esha", "dev"]);
    expect(result.students[1].academic_level).toBeNull();
    expect(result.students[1].total_major_tests).toBe(2);
  });

  it("joins dim_student for the per-student AL instead of recomputing it", async () => {
    mocks.mockQueryFn.mockResolvedValueOnce([[]]);

    const { getCumulativeALData } = await import("./bigquery");
    await getCumulativeALData("11223344", 11);

    const sql = mocks.mockQueryFn.mock.calls[0][0].query;
    expect(sql).toContain("production_dbt_final.dim_student");
    expect(sql).toContain("ds.academic_level) AS student_academic_level");
    expect(sql).toContain("ds.enrollment_user_id = f.enrollment_user_id");
  });

  it("keys students on enrollment_user_id, so APAAR-only students are not dropped", async () => {
    // fk_student_id / pk_student_id are NULL for a student who has only an
    // APAAR ID; any filter, group or join on them loses that student.
    mocks.mockQueryFn.mockResolvedValueOnce([[]]);

    const { getCumulativeALData } = await import("./bigquery");
    await getCumulativeALData("11223344", 11);

    const sql = mocks.mockQueryFn.mock.calls[0][0].query;
    expect(sql).toContain("CAST(f.enrollment_user_id AS STRING) AS student_id");
    expect(sql).toContain("AND f.enrollment_user_id IS NOT NULL");
    expect(sql).toContain("GROUP BY f.enrollment_user_id, f.session_id");
    expect(sql).not.toContain("fk_student_id");
    expect(sql).not.toContain("pk_student_id");
  });

  it("counts previous-year papers only for JEE / NEET, not CUET, NDA or CLAT practice", async () => {
    mocks.mockQueryFn.mockResolvedValueOnce([[]]);

    const { getCumulativeALData } = await import("./bigquery");
    await getCumulativeALData("11223344", 11);

    const sql = mocks.mockQueryFn.mock.calls[0][0].query;
    expect(sql).toContain("'previous_year_test'");
    expect(sql).toContain(
      "AND (f.test_format != 'previous_year_test' OR LOWER(f.test_stream) IN ('engineering', 'medical'))"
    );
  });

  it("excludes unsubmitted attempts from the AL matrix", async () => {
    mocks.mockQueryFn.mockResolvedValueOnce([[]]);

    const { getCumulativeALData } = await import("./bigquery");
    await getCumulativeALData("11223344", 11);

    const sql = mocks.mockQueryFn.mock.calls[0][0].query;
    // NOT FALSE, never = TRUE: null means unknown, and dropping those rows would
    // silently remove attempts that have no test-level row upstream.
    expect(sql).toContain("has_quiz_ended IS NOT FALSE");
    expect(sql).not.toContain("has_quiz_ended = TRUE");
  });

  it("excludes Advanced tests from the AL matrix, as int_student_academic_level does", async () => {
    mocks.mockQueryFn.mockResolvedValueOnce([[]]);

    const { getCumulativeALData } = await import("./bigquery");
    await getCumulativeALData("11223344", 11);

    const sql = mocks.mockQueryFn.mock.calls[0][0].query;
    // Character for character the dbt model's rule: a matrix column for a test
    // that never counted towards the AL would contradict the AL next to it.
    expect(sql).toContain("LOWER(f.test_name) NOT LIKE '%advance%'");
  });

  it("normalizes BigQuery DATE objects ({value: '...'}) on start_date", async () => {
    const rows = [
      {
        student_id: "asha",
        student_name: "Asha",
        student_stream: "PCM",
        session_id: "s1",
        test_name: "T1",
        start_date: { value: "2025-01-10" },
        test_stream: "pcm",
        academic_level: "M1",
      },
    ];
    mocks.mockQueryFn.mockResolvedValueOnce([rows]);

    const { getCumulativeALData } = await import("./bigquery");
    const result = await getCumulativeALData("11223344", 11);

    expect(result.tests[0].start_date).toBe("2025-01-10");
  });

  it("uses major-test format list and AL filter in the query", async () => {
    mocks.mockQueryFn.mockResolvedValueOnce([[]]);

    const { getCumulativeALData } = await import("./bigquery");
    await getCumulativeALData("11223344", 11, "JNV", "pcm");

    const call = mocks.mockQueryFn.mock.calls[0][0];
    expect(call.query).toContain("major_test");
    expect(call.query).toContain("mock_test");
    expect(call.query).toContain("part_test");
    expect(call.query).toContain("full_syllabus_test");
    expect(call.query).toContain("LOWER(f.section) = 'overall'");
    expect(call.query).toContain("LOWER(student_stream) = @stream");
    expect(call.query).toContain("session_id IS NOT NULL");
    expect(call.params).toMatchObject({ stream: "pcm", program: "JNV", grade: 11 });
  });

  it("propagates BQ errors to the caller", async () => {
    mocks.mockQueryFn.mockRejectedValueOnce(new Error("BQ error"));

    const { getCumulativeALData } = await import("./bigquery");
    await expect(getCumulativeALData("11223344", 11)).rejects.toThrow("BQ error");
  });
});

describe("getTestQuestionLevelData", () => {
  it("aggregates per-question and computes attempt_rate + accuracy", async () => {
    const rows = [
      {
        subject: "Physics",
        chapter_name: "Kinematics",
        chapter_id: "chap-kin",
        question_id: "q1",
        position_index: 1,
        total_students: 10,
        attempted: 8,
        correct: 6,
        wrong: 2,
        skipped: 2,
      },
      {
        subject: "Physics",
        chapter_name: "Kinematics",
        chapter_id: "chap-kin",
        question_id: "q2",
        position_index: 2,
        total_students: 10,
        attempted: 5,
        correct: 1,
        wrong: 4,
        skipped: 5,
      },
    ];
    mocks.mockQueryFn.mockResolvedValueOnce([rows]);

    const { getTestQuestionLevelData } = await import("./bigquery");
    const result = await getTestQuestionLevelData("11223344", 11, "sess-1");

    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
      subject: "Physics",
      chapter_name: "Kinematics",
      chapter_id: "chap-kin",
      question_id: "q1",
      position_index: 1,
      total_students: 10,
      attempted: 8,
      correct: 6,
      wrong: 2,
      skipped: 2,
      attempt_rate: 80,
      accuracy: 75,
    });
    expect(result[1].attempt_rate).toBe(50);
    expect(result[1].accuracy).toBe(20);
  });

  it("handles zero attempts without dividing by zero", async () => {
    const rows = [
      {
        subject: "Maths",
        chapter_name: "Calculus",
        question_id: "q1",
        position_index: 1,
        total_students: 5,
        attempted: 0,
        correct: 0,
        wrong: 0,
        skipped: 5,
      },
    ];
    mocks.mockQueryFn.mockResolvedValueOnce([rows]);

    const { getTestQuestionLevelData } = await import("./bigquery");
    const result = await getTestQuestionLevelData("11223344", 11, "sess-1");

    expect(result[0]).toMatchObject({ attempt_rate: 0, accuracy: 0 });
  });

  it("passes filters into the query and binds params", async () => {
    mocks.mockQueryFn.mockResolvedValueOnce([[]]);

    const { getTestQuestionLevelData } = await import("./bigquery");
    await getTestQuestionLevelData("11223344", 11, "sess-1", "JNV", "pcm");

    const call = mocks.mockQueryFn.mock.calls[0][0];
    expect(call.query).toContain("fact_student_test_results_question_level");
    expect(call.query).toContain("session_id = @sessionId");
    expect(call.query).toContain("student_program = @program");
    expect(call.query).toContain("LOWER(student_stream) = @stream");
    expect(call.params).toMatchObject({
      udise: "11223344",
      grade: 11,
      sessionId: "sess-1",
      program: "JNV",
      stream: "pcm",
    });
  });

  it("propagates BQ errors to the caller", async () => {
    mocks.mockQueryFn.mockRejectedValueOnce(new Error("BQ down"));

    const { getTestQuestionLevelData } = await import("./bigquery");
    await expect(
      getTestQuestionLevelData("11223344", 11, "sess-1")
    ).rejects.toThrow("BQ down");
  });
});

describe("getStudentQuestionLevelData", () => {
  it("maps is_answered/is_correct/is_partially_correct to correct/partial/wrong/skipped status", async () => {
    const rows = [
      // answered + correct -> correct
      { enrollment_user_id: 368592, subject: "Physics", chapter_name: "Kinematics", chapter_id: "c-kin", question_id: "q1", position_index: 0, is_answered: 1, is_correct: 1, is_partially_correct: 0 },
      // answered + incorrect -> wrong
      { enrollment_user_id: 368592, subject: "Physics", chapter_name: "Kinematics", chapter_id: "c-kin", question_id: "q2", position_index: 1, is_answered: 1, is_correct: 0, is_partially_correct: 0 },
      // not answered -> skipped (is_correct irrelevant)
      { enrollment_user_id: 368592, subject: "Physics", chapter_name: "Optics", chapter_id: "c-opt", question_id: "q3", position_index: 2, is_answered: 0, is_correct: 0, is_partially_correct: 0 },
      // answered, not fully correct, but credited under partial marking -> partial (NOT wrong)
      { enrollment_user_id: 368592, subject: "Physics", chapter_name: "Optics", chapter_id: "c-opt", question_id: "q4", position_index: 3, is_answered: 1, is_correct: 0, is_partially_correct: 1 },
    ];
    mocks.mockQueryFn.mockResolvedValueOnce([rows]);

    const { getStudentQuestionLevelData } = await import("./bigquery");
    const result = await getStudentQuestionLevelData("11223344", 12, "sess-1");

    expect(result).toHaveLength(4);
    expect(result[0]).toMatchObject({
      enrollment_user_id: "368592", // stringified for client-side matching
      chapter_id: "c-kin",
      question_id: "q1",
      position_index: 0,
      status: "correct",
    });
    expect(result[1].status).toBe("wrong");
    expect(result[2].status).toBe("skipped");
    expect(result[3].status).toBe("partial");
  });

  it("groups by enrollment_user_id and binds filter params", async () => {
    mocks.mockQueryFn.mockResolvedValueOnce([[]]);

    const { getStudentQuestionLevelData } = await import("./bigquery");
    await getStudentQuestionLevelData("11223344", 12, "sess-1", "JNV", "pcm");

    const call = mocks.mockQueryFn.mock.calls[0][0];
    expect(call.query).toContain("fact_student_test_results_question_level");
    expect(call.query).toContain("GROUP BY enrollment_user_id");
    expect(call.query).toContain("enrollment_user_id IS NOT NULL");
    expect(call.query).toContain("student_program = @program");
    expect(call.query).toContain("LOWER(student_stream) = @stream");
    expect(call.params).toMatchObject({
      udise: "11223344",
      grade: 12,
      sessionId: "sess-1",
      program: "JNV",
      stream: "pcm",
    });
  });

  it("propagates BQ errors to the caller", async () => {
    mocks.mockQueryFn.mockRejectedValueOnce(new Error("BQ down"));

    const { getStudentQuestionLevelData } = await import("./bigquery");
    await expect(
      getStudentQuestionLevelData("11223344", 12, "sess-1")
    ).rejects.toThrow("BQ down");
  });
});

describe("getStudentTimeSpentData", () => {
  it("reads MAX(total_time_spent) per student and lower-cased section, with the question-level filters", async () => {
    mocks.mockQueryFn.mockResolvedValueOnce([[]]);

    const { getStudentTimeSpentData } = await import("./bigquery");
    await getStudentTimeSpentData("11223344", 12, "sess-1", "JNV NVS", "engineering");

    const call = mocks.mockQueryFn.mock.calls[0][0];
    expect(call.query).toContain("fact_student_test_results_overall");
    expect(call.query).toContain("MAX(total_time_spent)");
    expect(call.query).toContain("GROUP BY enrollment_user_id, LOWER(section)");
    expect(call.query).toContain("enrollment_user_id IS NOT NULL");
    expect(call.query).toContain("student_school_udise_code = @udise");
    expect(call.query).toContain("student_grade = @grade");
    expect(call.query).toContain("session_id = @sessionId");
    expect(call.query).toContain("academic_year = '2026-2027'");
    expect(call.query).toContain("student_program = @program");
    expect(call.query).toContain("LOWER(student_stream) = @stream");
    expect(call.params).toEqual({
      udise: "11223344",
      grade: 12,
      sessionId: "sess-1",
      program: "JNV NVS",
      stream: "engineering",
    });
  });

  it("omits the program and stream filters when they are not given", async () => {
    mocks.mockQueryFn.mockResolvedValueOnce([[]]);

    const { getStudentTimeSpentData } = await import("./bigquery");
    await getStudentTimeSpentData("11223344", 12, "sess-1");

    const call = mocks.mockQueryFn.mock.calls[0][0];
    expect(call.query).not.toContain("@program");
    expect(call.query).not.toContain("@stream");
    expect(call.params).toEqual({ udise: "11223344", grade: 12, sessionId: "sess-1" });
  });

  it("folds rows into overall + per-section time keyed by stringified enrollment_user_id", async () => {
    const rows = [
      { enrollment_user_id: 368592, section: "overall", total_time_spent: 1530 },
      { enrollment_user_id: 368592, section: "physics", total_time_spent: 600 },
      { enrollment_user_id: 368592, section: "chemistry", total_time_spent: null },
      { enrollment_user_id: 400001, section: "maths", total_time_spent: "420" },
    ];
    mocks.mockQueryFn.mockResolvedValueOnce([rows]);

    const { getStudentTimeSpentData } = await import("./bigquery");
    const result = await getStudentTimeSpentData("11223344", 12, "sess-1");

    expect([...result.keys()]).toEqual(["368592", "400001"]);
    const asha = result.get("368592")!;
    expect(asha.overall).toBe(1530);
    expect(asha.bySection.get("physics")).toBe(600);
    expect(asha.bySection.has("chemistry")).toBe(true);
    expect(asha.bySection.get("chemistry")).toBeNull();
    expect(asha.bySection.has("overall")).toBe(false);

    // No overall row -> overall stays null.
    const other = result.get("400001")!;
    expect(other.overall).toBeNull();
    expect(other.bySection.get("maths")).toBe(420);
  });

  it("treats section keys case-insensitively", async () => {
    const rows = [
      { enrollment_user_id: "368592", section: "Overall", total_time_spent: 900 },
      { enrollment_user_id: "368592", section: "Physics", total_time_spent: 300 },
    ];
    mocks.mockQueryFn.mockResolvedValueOnce([rows]);

    const { getStudentTimeSpentData } = await import("./bigquery");
    const result = await getStudentTimeSpentData("11223344", 12, "sess-1");

    expect(result.get("368592")!.overall).toBe(900);
    expect(result.get("368592")!.bySection.get("physics")).toBe(300);
  });

  it("propagates BQ errors to the caller", async () => {
    mocks.mockQueryFn.mockRejectedValueOnce(new Error("BQ down"));

    const { getStudentTimeSpentData } = await import("./bigquery");
    await expect(getStudentTimeSpentData("11223344", 12, "sess-1")).rejects.toThrow("BQ down");
  });
});

describe("getStudentAcademicLevelCounts", () => {
  it("binds the School UDISE, programme label, grades and academic year instead of interpolating them", async () => {
    mocks.mockQueryFn.mockResolvedValueOnce([[]]);

    const { getStudentAcademicLevelCounts } = await import("./bigquery");
    await getStudentAcademicLevelCounts("23010100101", "JNV CoE", [11, 12]);

    const call = mocks.mockQueryFn.mock.calls[0][0];
    expect(call.params).toEqual({
      udise: "23010100101",
      program: "JNV CoE",
      grades: [11, 12],
      academicYear: "2026-2027",
    });
    expect(call.query).toContain("dim_student");
    for (const value of ["23010100101", "JNV CoE", "2026-2027"]) {
      expect(call.query).not.toContain(value);
    }
  });

  it("returns one count per grade, stream and level, with numeric counts", async () => {
    mocks.mockQueryFn.mockResolvedValueOnce([[
      { grade: 11, stream: "Engineering", academic_level: "M1", students: 4 },
      { grade: 11, stream: "engineering", academic_level: null, students: 2 },
    ]]);

    const { getStudentAcademicLevelCounts } = await import("./bigquery");
    const rows = await getStudentAcademicLevelCounts("23010100101", "JNV CoE", [11]);

    expect(rows).toEqual([
      { grade: 11, stream: "Engineering", academicLevel: "M1", students: 4 },
      { grade: 11, stream: "engineering", academicLevel: null, students: 2 },
    ]);
  });

  it("propagates BQ errors to the caller", async () => {
    mocks.mockQueryFn.mockRejectedValueOnce(new Error("BQ down"));

    const { getStudentAcademicLevelCounts } = await import("./bigquery");
    await expect(getStudentAcademicLevelCounts("23010100101", "JNV CoE", [11])).rejects.toThrow("BQ down");
  });
});

describe("canonicalStream / streamDisplayLabel", () => {
  it("lowercases and trims stream values", async () => {
    const { canonicalStream } = await import("./bigquery");
    expect(canonicalStream("  PCM  ")).toBe("pcm");
    expect(canonicalStream("Engg")).toBe("engg");
    expect(canonicalStream("")).toBeNull();
    expect(canonicalStream(null)).toBeNull();
    expect(canonicalStream(undefined)).toBeNull();
  });

  it("formats display labels for known canonical keys", async () => {
    const { streamDisplayLabel } = await import("./bigquery");
    expect(streamDisplayLabel("pcm")).toBe("PCM");
    expect(streamDisplayLabel("medical")).toBe("Medical");
    expect(streamDisplayLabel("engineering")).toBe("Engineering");
    expect(streamDisplayLabel("foundation")).toBe("Foundation");
    expect(streamDisplayLabel("unknown")).toBe("Unknown");
  });
});

describe("isSessionOnlyForProgram", () => {
  async function check(rows: unknown[]) {
    mocks.mockQueryFn.mockResolvedValueOnce([rows]);
    const { isSessionOnlyForProgram } = await import("./bigquery");
    return isSessionOnlyForProgram("11223344", "sess-1", "JNV NVS");
  }

  it("is true when every program-tagged row is the given program", async () => {
    await expect(check([{ in_program: 30, other_program: 0 }])).resolves.toBe(true);
    expect(mocks.mockQueryFn).toHaveBeenCalledWith(
      expect.objectContaining({
        params: { udise: "11223344", sessionId: "sess-1", program: "JNV NVS" },
      })
    );
  });

  it("is false when the session has rows of another program at the school", async () => {
    await expect(check([{ in_program: 30, other_program: 2 }])).resolves.toBe(false);
  });

  it("is false for a session of another program only", async () => {
    await expect(check([{ in_program: 0, other_program: 40 }])).resolves.toBe(false);
  });

  it("is false (fails closed) when the warehouse has no rows for it", async () => {
    await expect(check([{ in_program: 0, other_program: 0 }])).resolves.toBe(false);
    await expect(check([])).resolves.toBe(false);
  });

  it("handles numeric strings from BigQuery", async () => {
    await expect(check([{ in_program: "5", other_program: "0" }])).resolves.toBe(true);
  });

  it("propagates BQ errors to the caller", async () => {
    mocks.mockQueryFn.mockRejectedValueOnce(new Error("BQ error"));
    const { isSessionOnlyForProgram } = await import("./bigquery");
    await expect(
      isSessionOnlyForProgram("11223344", "sess-1", "JNV NVS")
    ).rejects.toThrow("BQ error");
  });
});

describe("hasNvsStudentsInSession", () => {
  it("checks for any JNV NVS row for the School and session", async () => {
    const { hasNvsStudentsInSession } = await import("./bigquery");
    mocks.mockQueryFn.mockResolvedValueOnce([[{ has_nvs: 1 }]]);
    await expect(hasNvsStudentsInSession("27361106702", "EnableStudents_opt")).resolves.toBe(true);

    const [call] = mocks.mockQueryFn.mock.calls[0];
    expect(call.query).toContain("`avantifellows.production_dbt_final.fact_student_test_results_overall`");
    expect(call.query).toContain("LIMIT 1");
    expect(call.params).toEqual({
      udise: "27361106702",
      sessionId: "EnableStudents_opt",
      program: "JNV NVS",
    });

    mocks.mockQueryFn.mockResolvedValueOnce([[]]);
    await expect(hasNvsStudentsInSession("27361106702", "CoE_session")).resolves.toBe(false);
  });
});

describe("getSessionTestGrade", () => {
  beforeEach(() => {
    mocks.mockQueryFn.mockReset();
  });

  it("scopes the lookup by udise, sessionId, and student_program", async () => {
    mocks.mockQueryFn.mockResolvedValueOnce([[{ test_grade: "11" }]]);
    const { getSessionTestGrade } = await import("./bigquery");
    await expect(getSessionTestGrade("11223344", "sess-1", "JNV CoE")).resolves.toBe(11);
    const call = mocks.mockQueryFn.mock.calls[0][0];
    expect(call.query).toContain("AND student_program = @program");
    expect(call.params).toEqual({ udise: "11223344", sessionId: "sess-1", program: "JNV CoE" });
  });

  it("returns null when no rows match the program", async () => {
    mocks.mockQueryFn.mockResolvedValueOnce([[{ test_grade: null }]]);
    const { getSessionTestGrade } = await import("./bigquery");
    await expect(getSessionTestGrade("11223344", "sess-other", "JNV CoE")).resolves.toBeNull();
    mocks.mockQueryFn.mockResolvedValueOnce([[]]);
    await expect(getSessionTestGrade("11223344", "sess-missing", "JNV CoE")).resolves.toBeNull();
  });
});

describe("getSessionAppeared", () => {
  beforeEach(() => {
    mocks.mockQueryFn.mockReset();
  });

  it("counts the card's appeared for one session: submitted, in the test's cohort, this School and grade", async () => {
    mocks.mockQueryFn.mockResolvedValueOnce([[{ appeared: "45" }]]);
    const { getSessionAppeared, testCohort } = await import("./bigquery");
    await expect(getSessionAppeared("11223344", 12, "sess-1", "EMRS CoE", "engineering")).resolves.toBe(45);
    const call = mocks.mockQueryFn.mock.calls[0][0];
    expect(call.query).toContain("COUNT(DISTINCT enrollment_user_id) AS appeared");
    expect(call.query).toContain("section = 'overall'");
    expect(call.query).toContain("has_quiz_ended IS NOT FALSE");
    expect(call.query).toContain(testCohort("EMRS CoE"));
    expect(call.query).toContain("session_id = @sessionId");
    expect(call.query).toContain("LOWER(student_stream) = @stream");
    expect(call.params).toMatchObject({ udise: "11223344", grade: 12, sessionId: "sess-1", program: "EMRS CoE", stream: "engineering" });
  });

  it("is 0 when nobody appeared", async () => {
    mocks.mockQueryFn.mockResolvedValueOnce([[]]);
    const { getSessionAppeared } = await import("./bigquery");
    await expect(getSessionAppeared("11223344", 12, "sess-1", "EMRS CoE")).resolves.toBe(0);
  });
});

describe("reads of one session", () => {
  beforeEach(() => {
    mocks.mockQueryFn.mockReset();
    mocks.mockQueryFn.mockResolvedValue([[]]);
  });

  // Spelled out, not compared with itself: it must match the hash the quiz ETL
  // writes, or every one of these reads comes back empty.
  it("computes the partition as the quiz ETL does", async () => {
    const { SESSION_PARTITION } = await import("./bigquery");
    expect(SESSION_PARTITION).toBe("hashed_session_id = MOD(ABS(FARM_FINGERPRINT(@sessionId)), 4000) + 1");
  });

  // The partition only narrows what is read: sessions share partitions, so
  // without session_id beside it a read would return other sessions' rows.
  it.each([
    ["getSessionTestGrade", ["1122", "sess-1", "JNV CoE"]],
    ["getSessionAppeared", ["1122", 12, "sess-1", "JNV CoE"]],
    ["getTestQuestionLevelData", ["1122", 12, "sess-1"]],
    ["getStudentQuestionLevelData", ["1122", 12, "sess-1"]],
    ["getStudentTimeSpentData", ["1122", 12, "sess-1"]],
    ["isSessionOnlyForProgram", ["1122", "sess-1", "JNV CoE"]],
    ["hasNvsStudentsInSession", ["1122", "sess-1"]],
  ])("%s filters on the session's partition and on session_id", async (name, args) => {
    const bigquery = await import("./bigquery");
    const read = bigquery[name as keyof typeof bigquery] as unknown as (...a: unknown[]) => Promise<unknown>;
    await read(...args);
    const { query, params } = mocks.mockQueryFn.mock.calls[0][0];
    expect(query).toContain(bigquery.SESSION_PARTITION);
    expect(query).toMatch(/(WHERE|AND) session_id = @sessionId/);
    expect(params.sessionId).toBe("sess-1");
  });
});

describe("reads of a School", () => {
  it.each([
    ["getBatchOverviewData", ["1122", 12, "JNV CoE"], { grade: 12, program: "JNV CoE" }],
    ["getCumulativeALData", ["1122", 12, "JNV CoE"], { grade: 12, program: "JNV CoE" }],
  ])("%s reads only the School's partitions, and keeps its own filters", async (name, args, scope) => {
    partitionSql.mockResolvedValue({ sql: "AND hashed_session_id IN UNNEST(@partitions)", params: { partitions: [7, 8] } });
    mocks.mockQueryFn.mockResolvedValue([[]]);
    const bigquery = await import("./bigquery");
    const read = bigquery[name as keyof typeof bigquery] as unknown as (...a: unknown[]) => Promise<unknown>;
    await read(...args);

    const [, udise, asked] = partitionSql.mock.calls[0];
    expect([udise, asked]).toEqual(["1122", scope]);
    const { query, params } = mocks.mockQueryFn.mock.calls.map(([c]) => c).find((c) => c.query.includes("results_overall"));
    expect(query).toContain("AND hashed_session_id IN UNNEST(@partitions)");
    expect(query).toContain("student_school_udise_code = @udise");
    expect(params).toMatchObject({ udise: "1122", partitions: [7, 8] });
  });
});
