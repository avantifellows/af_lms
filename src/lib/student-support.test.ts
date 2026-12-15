import { beforeEach, describe, expect, it, vi } from "vitest";

const bq = vi.hoisted(() => vi.fn());
const cumulative = vi.hoisted(() => vi.fn());
const retestIds = vi.hoisted(() => vi.fn());
const pg = vi.hoisted(() => vi.fn());

vi.mock("./bigquery", () => ({
  getBigQueryClient: () => ({ query: bq }),
  getCumulativeALData: cumulative,
  DIM_STUDENT_TABLE: "`dim_student`",
  FACT_TABLE: "`fact_overall`",
  FACT_QUESTION_LEVEL_TABLE: "`fact_question`",
  MAJOR_TEST_FORMATS: ["major_test", "mock_test"],
  SUBMITTED_ONLY: "AND has_quiz_ended IS NOT FALSE",
}));
const partitionSql = vi.hoisted(() => vi.fn());
vi.mock("./school-partitions", () => ({ schoolPartitionSql: partitionSql }));
vi.mock("./db", () => ({ query: pg }));
vi.mock("./quiz-session-retests", () => ({ getRetestSessionIds: retestIds }));

type Module = typeof import("./student-support");
let mod: Module;

interface Reads {
  students?: object[];
  cutoffs?: object[];
  tests?: object[];
  chapters?: object[];
  subjects?: object[];
}

/** Answers each BigQuery read by what it reads. */
function warehouse(reads: Reads) {
  bq.mockImplementation(async ({ query }: { query: string }) => {
    if (query.includes("`dim_student`")) return [reads.students ?? []];
    if (query.includes("dim_test_cutoffs")) return [reads.cutoffs ?? []];
    if (query.includes("WITH results AS")) return [reads.tests ?? []];
    if (query.includes("WITH answers AS")) return [reads.chapters ?? []];
    if (query.includes("WITH subject_marks AS")) return [reads.subjects ?? []];
    throw new Error(`unexpected read: ${query}`);
  });
}

const callsTo = (marker: string) =>
  bq.mock.calls.map(([arg]) => arg).filter((arg: { query: string }) => arg.query.includes(marker));

const ASHA = {
  uid: "101",
  student_id: "S101",
  name: " Asha ",
  gender: "Female",
  stream: "PCM",
  category: "Gen",
  mode_al: "M2",
  predicted_al: "M1",
};

const CUTOFFS = [
  { test_stream: "engineering", category: "Gen ", academic_level: "M1", cutoff_marks: "150" },
  { test_stream: "medical", category: "Gen", academic_level: "B1", cutoff_marks: "400" },
];

beforeEach(async () => {
  vi.resetAllMocks();
  // The caches live in the module: a fresh copy per test.
  vi.resetModules();
  retestIds.mockResolvedValue(new Set());
  partitionSql.mockResolvedValue({ sql: "AND hashed_session_id IN UNNEST(@partitions)", params: { partitions: [7] } });
  mod = await import("./student-support");
});

describe("getScoreJourney", () => {
  beforeEach(() => {
    warehouse({
      students: [
        ASHA,
        {
          uid: "102", student_id: null, name: null, gender: null, stream: "Arts", category: null,
          mode_al: null, predicted_al: null,
        },
      ],
      cutoffs: CUTOFFS,
    });
    cumulative.mockResolvedValue({
      tests: [
        { session_id: "t1", test_name: "FT 1", start_date: "2026-07-01", stream: "engineering", course: "JEE Mains" },
        { session_id: "t2", test_name: "FT 2", start_date: "2026-08-01", stream: null, course: "JEE Mains" },
        { session_id: "t3", test_name: "FT 3", start_date: "2026-08-15", stream: null, course: "State CET" },
        { session_id: "t4", test_name: "FT 4", start_date: "2026-09-01", stream: null, course: "JEE Mains" },
        { session_id: "t5", test_name: "FT 5", start_date: "2026-09-15", stream: null, course: "JEE Mains" },
      ],
      students: [
        {
          student_id: "101",
          stream: "PCM",
          progression: [
            { session_id: "t1", academic_level: "M2", marks_scored: 100, max_marks_possible: 300 },
            { session_id: "t2", academic_level: "Not Qualified", marks_scored: 40, max_marks_possible: 300 },
            { session_id: "t3", academic_level: "Not Eligible for Academic Level", marks_scored: 10, max_marks_possible: 300 },
            { session_id: "t4", academic_level: "M1", marks_scored: null, max_marks_possible: 300 },
            { session_id: "t5", academic_level: "M1", marks_scored: 200, max_marks_possible: 0 },
          ],
        },
      ],
    });
  });

  it("reads the grade's enrolled students in the stream, and the cumulative AL with the test grade", async () => {
    await mod.getScoreJourney("70705", 12, "JNV CoE", "engineering", 11);

    const [students] = callsTo("`dim_student`");
    expect(students.params).toEqual({ udise: "70705", grade: 12, program: "JNV CoE", stream: "engineering" });
    expect(students.query).toContain("LOWER(student_stream) = @stream");
    expect(students.query).not.toContain("@uid");
    expect(cumulative).toHaveBeenCalledWith("70705", 12, "JNV CoE", "engineering", 11);
  });

  it("leaves the stream filter out when no stream is asked for", async () => {
    await mod.getScoreJourney("70705", 12, "JNV CoE");
    const [students] = callsTo("`dim_student`");
    expect(students.params).toEqual({ udise: "70705", grade: 12, program: "JNV CoE" });
    expect(students.query).not.toContain("@stream");
  });

  it("shapes a row per student from the levelled tests and the cutoffs", async () => {
    const data = await mod.getScoreJourney("70705", 12, "JNV CoE", "engineering");

    const test = { stream: null, max: 300, retest: false };
    expect(data.tests).toEqual([
      { ...test, sessionId: "t1", name: "FT 1", date: "2026-07-01", stream: "engineering" },
      { ...test, sessionId: "t2", name: "FT 2", date: "2026-08-01" },
      { ...test, sessionId: "t3", name: "FT 3", date: "2026-08-15" },
      { ...test, sessionId: "t4", name: "FT 4", date: "2026-09-01" },
      // No sitting has a maximum.
      { ...test, sessionId: "t5", name: "FT 5", date: "2026-09-15", max: null },
    ]);
    const [asha, other] = data.students;
    expect(asha).toMatchObject({
      uid: "101",
      studentId: "S101",
      name: "Asha",
      stream: "PCM",
      examStream: "engineering",
      predicted: "M1",
      mode: "M2",
      status: "Sliding",
      latestAl: { level: "M1", marks: 200, test: "FT 5" },
      toNext: { kind: "top" },
      // FT 5 has no maximum and FT 4 no marks: the newest score % is FT 3's.
      latestPct: 3.3,
      // 100 and 40 of 300; Not Eligible (no level), no marks and no maximum are skipped.
      trend: { points: [33.3, 13.3], direction: "Declining", slope: -20, recent: 2 },
      change: { sessionId: "t2", change: -20, previous: "FT 1" },
    });
    expect("predictedPct" in asha).toBe(false);
    // Every test's raw result, levelled or not.
    expect(Object.keys(asha.results)).toEqual(["t1", "t2", "t3", "t4", "t5"]);
    expect(asha.results.t2).toEqual({ level: "Not Qualified", marks: 40, max: 300, retest: false });

    // No name, no tests; no usable stream reads as engineering.
    expect(other).toMatchObject({
      uid: "102", name: "102", examStream: "engineering", status: null, latestAl: null, latestPct: null,
      toNext: { kind: "none" }, trend: null, change: null, results: {},
    });
  });

  it("counts only the student's own stream's tests, so the journey agrees with the report", async () => {
    warehouse({
      students: [ASHA, { ...ASHA, uid: "103", stream: "PCB" }, { ...ASHA, uid: "104", stream: null }],
      cutoffs: CUTOFFS,
    });
    const sittings = [
      { session_id: "jee", academic_level: "Not Qualified", marks_scored: 20, max_marks_possible: 300 },
      { session_id: "neet", academic_level: "B1", marks_scored: 600, max_marks_possible: 720 },
      { session_id: "any", academic_level: "M2", marks_scored: 100, max_marks_possible: 300 },
    ];
    cumulative.mockResolvedValue({
      tests: [
        { session_id: "jee", test_name: "JEE FT", start_date: "2026-07-01", stream: "engineering", course: "JEE Mains" },
        { session_id: "neet", test_name: "NEET FT", start_date: "2026-07-02", stream: "medical", course: "NEET" },
        { session_id: "any", test_name: "Common FT", start_date: "2026-07-03", stream: null, course: "JEE Mains" },
      ],
      students: ["101", "103", "104"].map((id) => ({ student_id: id, stream: null, progression: sittings })),
    });
    const { students } = await mod.getScoreJourney("70705", 12, "JNV CoE");
    const byUid = Object.fromEntries(students.map((s) => [s.uid, s]));
    // Engineering: the JEE paper and the common one, never the NEET paper.
    const engineering = {
      examStream: "engineering",
      latestAl: { level: "M2", marks: 100, test: "Common FT" },
      trend: { points: [6.7, 33.3] },
      change: { change: 26.7, previous: "JEE FT" },
    };
    expect(byUid["101"]).toMatchObject(engineering);
    // Medical: the NEET paper and the common one.
    expect(byUid["103"]).toMatchObject({
      examStream: "medical",
      trend: { points: [83.3, 33.3] },
      // The common paper is a JEE Main paper: no earlier JEE Main sitting.
      change: null,
    });
    // No usable stream: engineering, as dbt defaults it.
    expect(byUid["104"]).toMatchObject(engineering);
  });

  it("drops a paper of the other stream from the columns and the student's scores", async () => {
    warehouse({ students: [{ ...ASHA, uid: "103", stream: "PCB" }, { ...ASHA, uid: "105", stream: "PCB" }], cutoffs: CUTOFFS });
    cumulative.mockResolvedValue({
      tests: [
        { session_id: "pcm", test_name: "AIET PCM", start_date: "2026-07-01", stream: "engineering", course: "JEE Mains" },
        { session_id: "neet", test_name: "NEET FT", start_date: "2026-07-02", stream: "medical", course: "NEET" },
      ],
      students: [
        {
          student_id: "103",
          stream: null,
          progression: [
            { session_id: "pcm", academic_level: "Not Qualified", marks_scored: 0, max_marks_possible: 300 },
            { session_id: "neet", academic_level: "B1", marks_scored: 600, max_marks_possible: 720 },
          ],
        },
        { student_id: "105", stream: null, progression: [{ session_id: "neet", academic_level: "B2", marks_scored: 400, max_marks_possible: 720 }] },
      ],
    });
    const data = await mod.getScoreJourney("70705", 12, "JNV CoE", "medical");
    expect(data.tests.map((t) => t.sessionId)).toEqual(["neet"]);
    expect(Object.keys(data.students.find((s) => s.uid === "103")!.results)).toEqual(["neet"]);
  });

  it("keeps a NEET test in the scores of a student with no stream or PCMB, as the card counts them", async () => {
    warehouse({
      students: [
        { ...ASHA, uid: "106", stream: null },
        { ...ASHA, uid: "107", stream: "PCMB" },
        { ...ASHA, uid: "108", stream: "PCM" },
      ],
      cutoffs: CUTOFFS,
    });
    cumulative.mockResolvedValue({
      tests: [{ session_id: "neet", test_name: "NEET FT", start_date: "2026-07-02", stream: "medical", course: "NEET" }],
      students: ["106", "107", "108"].map((id) => ({
        student_id: id,
        stream: null,
        progression: [{ session_id: "neet", academic_level: "B2", marks_scored: 400, max_marks_possible: 720 }],
      })),
    });
    const data = await mod.getScoreJourney("70705", 12, "EMRS CoE");
    const byUid = Object.fromEntries(data.students.map((s) => [s.uid, s]));
    expect(data.tests.map((t) => t.sessionId)).toEqual(["neet"]);
    expect(Object.keys(byUid["106"].results)).toEqual(["neet"]);
    expect(Object.keys(byUid["107"].results)).toEqual(["neet"]);
    // A JEE student on a NEET test is still left out at a physical centre.
    expect(byUid["108"].results).toEqual({});
  });

  it("keeps CA Foundation and CLAT tests in the scores at JNV NVS", async () => {
    warehouse({ students: [{ ...ASHA, uid: "109", stream: "ca" }, { ...ASHA, uid: "110", stream: "clat" }], cutoffs: CUTOFFS });
    cumulative.mockResolvedValue({
      tests: [
        { session_id: "ca", test_name: "CA FT", start_date: "2026-07-01", stream: "ca", course: "CA Foundation" },
        { session_id: "clat", test_name: "CLAT FT", start_date: "2026-07-02", stream: "clat", course: "CLAT" },
      ],
      students: [
        { student_id: "109", stream: null, progression: [{ session_id: "ca", academic_level: "Cf1", marks_scored: 300, max_marks_possible: 400 }] },
        { student_id: "110", stream: null, progression: [{ session_id: "clat", academic_level: "L1", marks_scored: 90, max_marks_possible: 120 }] },
      ],
    });
    const data = await mod.getScoreJourney("70705", 12, "JNV NVS");
    expect(data.tests.map((t) => t.sessionId)).toEqual(["ca", "clat"]);
    const byUid = Object.fromEntries(data.students.map((s) => [s.uid, s]));
    expect(Object.keys(byUid["109"].results)).toEqual(["ca"]);
    expect(Object.keys(byUid["110"].results)).toEqual(["clat"]);
  });

  it("adds each student's subject marks to their results, for the subject filter", async () => {
    warehouse({
      students: [ASHA, { ...ASHA, uid: "102" }],
      cutoffs: CUTOFFS,
      subjects: [
        { uid: "101", session_id: "ft", section: "Physics", marks_scored: "40", max_marks_possible: "100" },
        { uid: "101", session_id: "ft", section: "Maths", marks_scored: -4, max_marks_possible: 100 },
        // A session that isn't a column: dropped.
        { uid: "101", session_id: "other", section: "Physics", marks_scored: 10, max_marks_possible: 100 },
      ],
    });
    cumulative.mockResolvedValue({
      tests: [{ session_id: "ft", test_name: "FT", start_date: "2026-07-01", stream: "engineering", course: "JEE Mains" }],
      students: ["101", "102"].map((id) => ({
        student_id: id,
        stream: null,
        progression: [{ session_id: "ft", academic_level: "M2", marks_scored: 100, max_marks_possible: 300 }],
      })),
    });
    const data = await mod.getScoreJourney("70705", 12, "JNV CoE", "engineering");
    const byUid = Object.fromEntries(data.students.map((s) => [s.uid, s]));
    expect(byUid["101"].results.ft.subjects).toEqual({
      Physics: { marks: 40, max: 100 },
      Maths: { marks: -4, max: 100 },
    });
    expect(byUid["101"].results.other).toBeUndefined();
    // No subject rows: no subjects key.
    expect(byUid["102"].results.ft).not.toHaveProperty("subjects");
    expect(callsTo("WITH subject_marks AS")[0].params).toEqual({
      udise: "70705",
      grade: 12,
      program: "JNV CoE",
      subjects: ["Physics", "Chemistry", "Maths", "Biology"],
      partitions: [7],
    });
    expect(partitionSql).toHaveBeenCalledWith(expect.anything(), "70705", { grade: 12, program: "JNV CoE" });
    expect(callsTo("WITH subject_marks AS")[0].query).toContain("AND hashed_session_id IN UNNEST(@partitions)");
  });

  it("orders tests on the same day by session id, whatever order the warehouse returns", async () => {
    const day = "2026-07-01";
    cumulative.mockResolvedValue({
      tests: [
        { session_id: "s3", test_name: "C", start_date: day, stream: null },
        { session_id: "s1", test_name: "A", start_date: day, stream: null },
        { session_id: "s2", test_name: "B", start_date: day, stream: null },
      ],
      students: [
        {
          student_id: "101",
          stream: "PCM",
          progression: [
            { session_id: "s3", academic_level: "M1", marks_scored: 200, max_marks_possible: 300 },
            { session_id: "s1", academic_level: "M3", marks_scored: 30, max_marks_possible: 300 },
            { session_id: "s2", academic_level: "M2", marks_scored: 100, max_marks_possible: 300 },
          ],
        },
      ],
    });
    const data = await mod.getScoreJourney("70705", 12, "JNV CoE");
    expect(data.tests.map((t) => t.sessionId)).toEqual(["s1", "s2", "s3"]);
    expect(data.students[0].trend?.points).toEqual([10, 33.3, 66.7]);
    expect(data.students[0].latestAl).toEqual({ level: "M1", marks: 200, test: "C" });
  });

  it("marks a student's own retest and leaves it out of Latest AL, the score graph and the change", async () => {
    cumulative.mockResolvedValue({
      tests: [
        { session_id: "r", test_name: "FT 1", start_date: "2026-07-20", stream: null, course: "JEE Mains" },
        { session_id: "a", test_name: "FT 1", start_date: "2026-07-01", stream: null, course: "JEE Mains" },
        { session_id: "b", test_name: "FT 2", start_date: "2026-07-10", stream: null, course: "JEE Mains" },
      ],
      students: [
        {
          student_id: "101",
          stream: "PCM",
          progression: [
            { session_id: "a", academic_level: "M2", marks_scored: 100, max_marks_possible: 300 },
            { session_id: "b", academic_level: "Not Qualified", marks_scored: 40, max_marks_possible: 300 },
            { session_id: "r", academic_level: "M1", marks_scored: 200, max_marks_possible: 300 },
          ],
        },
      ],
    });
    const data = await mod.getScoreJourney("70705", 12, "JNV CoE");
    expect(data.tests.map((t) => [t.sessionId, t.retest])).toEqual([["a", false], ["b", false], ["r", true]]);
    const [asha] = data.students;
    // Latest AL is FT 2's Not Qualified, read as M3; 40 marks is 20 short of M2's 60.
    expect(asha.latestAl).toEqual({ level: "M3", marks: 40, test: "FT 2" });
    expect(asha.trend?.points).toEqual([33.3, 13.3]);
    expect(asha.change).toEqual({ sessionId: "b", change: -20, previous: "FT 1" });
    // The retest is still a result, for its column; and the newest score.
    expect(asha.results.r).toEqual({ level: "M1", marks: 200, max: 300, retest: true });
    expect(asha.latestPct).toBe(66.7);
  });

  it("greys a session flagged as a retest, whatever its name, for every taker, even one who sat only the retest", async () => {
    warehouse({ students: [ASHA, { ...ASHA, uid: "102" }, { ...ASHA, uid: "103" }], cutoffs: CUTOFFS });
    const sit = (session_id: string, academic_level: string, marks_scored: number) => ({
      session_id, academic_level, marks_scored, max_marks_possible: 300,
    });
    cumulative.mockResolvedValue({
      tests: [
        { session_id: "mt3", test_name: "JEE_G12_MT3_UK_COE", start_date: "2026-08-17", stream: null, course: "JEE Mains" },
        { session_id: "re", test_name: "JEE_G12_MT3_UK_COE_Re-test", start_date: "2026-09-14", stream: null, course: "JEE Mains" },
      ],
      students: [
        { student_id: "101", progression: [sit("mt3", "M2", 100), sit("re", "M1", 275)] },
        { student_id: "102", progression: [sit("mt3", "M3", 50), sit("re", "M1", 200)] },
        // Missed the original, sat only the retest.
        { student_id: "103", progression: [sit("re", "M1", 210)] },
      ],
    });
    // The creator answered "Yes, this is a retest" for "re".
    retestIds.mockResolvedValue(new Set(["re"]));
    const data = await mod.getScoreJourney("70705", 12, "JNV CoE");
    expect(data.tests.map((t) => [t.sessionId, t.retest])).toEqual([["mt3", false], ["re", true]]);
    const byUid = Object.fromEntries(data.students.map((s) => [s.uid, s]));
    expect(byUid["101"].latestAl).toEqual({ level: "M2", marks: 100, test: "JEE_G12_MT3_UK_COE" });
    expect(byUid["103"].results.re.retest).toBe(true);
    // 103's only sitting is the retest: no Latest AL from it.
    expect(byUid["103"].latestAl).toBeNull();
    expect(retestIds).toHaveBeenCalledWith(["mt3", "re"]);
  });

  it("counts another batch's sitting of the same test name as a first sitting, not a retest", async () => {
    warehouse({ students: [ASHA, { ...ASHA, uid: "102" }, { ...ASHA, uid: "103" }], cutoffs: CUTOFFS });
    const sit = (session_id: string, academic_level: string, marks_scored: number) => ({
      session_id, academic_level, marks_scored, max_marks_possible: 300,
    });
    cumulative.mockResolvedValue({
      tests: [
        { session_id: "a", test_name: "Baseline", start_date: "2026-07-01", stream: null, course: "JEE Mains" },
        { session_id: "b", test_name: "Baseline", start_date: "2026-07-08", stream: null, course: "JEE Mains" },
        { session_id: "c", test_name: "Retake", start_date: "2026-07-09", stream: null, course: "JEE Mains" },
        { session_id: "d", test_name: "Retake", start_date: "2026-07-10", stream: null, course: "JEE Mains" },
      ],
      students: [
        // Batch 1 sat on 1 Jul; batch 2 only on 8 Jul.
        { student_id: "101", progression: [sit("a", "M2", 100), sit("c", "M3", 40), sit("d", "M1", 200)] },
        { student_id: "102", progression: [sit("b", "M1", 210), sit("c", "M3", 30), sit("d", "M2", 120)] },
        // Sat both Baseline sessions: their second is a retest.
        { student_id: "103", progression: [sit("a", "M2", 90), sit("b", "M1", 250)] },
      ],
    });
    const data = await mod.getScoreJourney("70705", 12, "JNV CoE");
    const byUid = Object.fromEntries(data.students.map((s) => [s.uid, s]));
    expect(byUid["102"].latestAl).toEqual({ level: "M3", marks: 30, test: "Retake" });
    expect(byUid["102"].results.b.retest).toBe(false);
    expect(byUid["103"].latestAl).toEqual({ level: "M2", marks: 90, test: "Baseline" });
    expect(byUid["103"].results.b.retest).toBe(true);
    // A column is a Retest only when every sitting in it is one.
    expect(data.tests.map((t) => [t.sessionId, t.retest])).toEqual([["a", false], ["b", false], ["c", false], ["d", true]]);
  });

  it("lists only this year's sessions that 20% of the cohort sat; a student's own sittings still count", async () => {
    const ten = ["101", "102", "103", "104", "105", "106", "107", "108", "109", "110"];
    warehouse({ students: ten.map((uid) => ({ ...ASHA, uid })), cutoffs: CUTOFFS });
    const sit = (session_id: string, academic_level: string, marks_scored: number) => ({
      session_id, academic_level, marks_scored, max_marks_possible: 300,
    });
    cumulative.mockResolvedValue({
      tests: [
        { session_id: "old", test_name: "AIET 2026", start_date: "2026-02-01", stream: null, course: "JEE Mains" },
        { session_id: "main", test_name: "FT 1", start_date: "2026-07-01", stream: "engineering", course: "JEE Mains" },
        { session_id: "rare", test_name: "Makeup", start_date: "2026-07-20", stream: "engineering", course: "JEE Mains" },
      ],
      students: ten.map((uid) => ({
        student_id: uid,
        progression: [
          sit("old", "M1", 250),
          sit("main", "M3", 30),
          ...(uid === "110" ? [sit("rare", "M2", 120)] : []),
        ],
      })),
    });
    const data = await mod.getScoreJourney("70705", 12, "JNV CoE");
    expect(data.tests.map((t) => t.sessionId)).toEqual(["main"]);
    const byUid = Object.fromEntries(data.students.map((s) => [s.uid, s]));
    // Last year's AIET is not this year's: not a column, not counted.
    expect(byUid["101"].latestAl).toEqual({ level: "M3", marks: 30, test: "FT 1" });
    expect(Object.keys(byUid["101"].results)).toEqual(["main"]);
    // 1 of 10 sat the makeup: no column, but it is the taker's own latest test.
    expect(byUid["110"].latestAl).toEqual({ level: "M2", marks: 120, test: "Makeup" });
  });

  it("keeps the latest score as a percentage, rounded", async () => {
    cumulative.mockResolvedValue({
      tests: [{ session_id: "t1", test_name: "FT 1", start_date: "2026-07-01", stream: null, course: "JEE Mains" }],
      students: [
        {
          student_id: "101",
          stream: "PCM",
          progression: [{ session_id: "t1", academic_level: "M2", marks_scored: 100, max_marks_possible: 300 }],
        },
      ],
    });
    const data = await mod.getScoreJourney("70705", 12, "JNV CoE");
    expect(data.students[0].latestPct).toBe(33.3);
  });

  it("keeps a view per request, so a repeat call reads nothing", async () => {
    await mod.getScoreJourney("70705", 12, "JNV CoE", "engineering");
    await mod.getScoreJourney("70705", 12, "JNV CoE", "engineering");
    expect(cumulative).toHaveBeenCalledTimes(1);
    expect(callsTo("`dim_student`")).toHaveLength(1);
  });
});

// Ten students sat each test, the report's student (101) among them.
const TAKERS = ["101", "102", "103", "104", "105", "106", "107", "108", "109", "110"];

// A full test's rows: the overall row plus a row per subject the student sat.
function testRow(over: Record<string, unknown>) {
  return {
    session_id: "a",
    hashed_session_id: 11,
    test_name: "FT A",
    start_date: "2026-07-01",
    test_course: "JEE Mains",
    test_format: "major_test",
    test_stream: "engineering",
    section: "overall",
    marks_scored: 90,
    max_marks_possible: 300,
    percentage: 30,
    num_correct: 25,
    num_wrong: 10,
    num_partially_correct: 0,
    num_skipped: 40,
    academic_level: "M3",
    centre_rank: 5,
    takers: 40,
    taker_uids: TAKERS,
    ...over,
  };
}

const TEST_ROWS = [
  testRow({ session_id: "adv", hashed_session_id: 14, test_name: "JEE Advanced Paper 1", start_date: "2026-09-15",
    test_course: "JEE Advanced", percentage: 50, academic_level: "M1" }),
  // Absent: the School sat it, the student has no rows.
  testRow({ session_id: "c", hashed_session_id: 13, test_name: "FT C", start_date: "2026-09-01", section: null,
    marks_scored: null, percentage: null, academic_level: null, centre_rank: null, takers: null }),
  testRow({ session_id: "b", hashed_session_id: 12, test_name: "FT B", start_date: { value: "2026-08-01" },
    marks_scored: 120, percentage: 40.04, academic_level: "M2", centre_rank: "3" }),
  testRow({ session_id: "b", hashed_session_id: 12, test_name: "FT B", start_date: { value: "2026-08-01" },
    section: "Maths", marks_scored: 50, percentage: 50 }),
  testRow({ session_id: "a", section: "Physics", marks_scored: 30, percentage: 30 }),
  testRow({ session_id: "a" }),
  testRow({ session_id: "a", section: "Chemistry", marks_scored: 20, percentage: 20 }),
  // The other stream's test: not this student's.
  testRow({ session_id: "n", hashed_session_id: 15, test_name: "NEET 1", test_course: "NEET", test_stream: "medical" }),
  // A chapter test: chapter answers, not test history.
  testRow({ session_id: "ch", hashed_session_id: 16, test_name: "12P01 Electrostatics", test_format: "chapter_test",
    test_stream: null, section: "Physics", start_date: "2026-07-10" }),
  // A baseline: test history, but not chapter competency.
  testRow({ session_id: "base", hashed_session_id: 17, test_name: "Baseline Test", start_date: "2026-06-01",
    marks_scored: 60, percentage: 20, academic_level: "Not Qualified" }),
];

function chapterRow(over: Record<string, unknown>) {
  return {
    test_course: "JEE Mains",
    section: "Physics",
    chapter_key: "12P01",
    chapter_name: "Electrostatics",
    chapter_code: "12P01",
    priority: "High",
    topic_code: null,
    topic_name: null,
    n: 0,
    attempted: 0,
    correct: 0,
    marks: 0,
    max_marks: 0,
    sessions: ["a"],
    ...over,
  };
}

const CHAPTER_ROWS = [
  chapterRow({ topic_code: "JM-2", topic_name: null, n: 2, attempted: 2, correct: 2, marks: 8, max_marks: 8, sessions: ["a", "b"] }),
  chapterRow({ topic_code: "JM-1", topic_name: "Coulomb's law", n: 4, attempted: 4, correct: 1, marks: 0, max_marks: 16 }),
  chapterRow({ n: 2, attempted: 0, correct: 0, marks: 0, max_marks: 8, sessions: ["b", "ch"] }),
  chapterRow({ section: "Chemistry", chapter_key: "legacy-7", chapter_name: null, chapter_code: null, priority: null,
    n: 2, attempted: 1, correct: 1, marks: 4, max_marks: 8, sessions: null }),
  chapterRow({ test_course: "JEE Advanced", n: 3, attempted: 3, correct: 3, marks: 9, max_marks: 9, sessions: ["adv"] }),
];

/** Asha's report over these test rows, with no chapter answers. */
async function reportWith(tests: object[]) {
  warehouse({ students: [ASHA], cutoffs: CUTOFFS, chapters: [], tests });
  return (await mod.getStudentReport("70705", 12, "JNV CoE", "101"))!;
}

describe("getStudentReport", () => {
  beforeEach(() => {
    warehouse({ students: [ASHA], cutoffs: CUTOFFS, tests: TEST_ROWS, chapters: CHAPTER_ROWS });
    pg.mockResolvedValue([
      { code: "12P01", url: "https://pyq/1" },
      { code: "12P01", url: "https://pyq/2" },
      { code: "11C02", url: "https://pyq/3" },
    ]);
  });

  it("reads one enrolled student and the School's tests, then that student's chapter answers", async () => {
    await mod.getStudentReport("70705", 12, "JNV CoE", "101");

    const [student] = callsTo("`dim_student`");
    expect(student.params).toEqual({ udise: "70705", grade: 12, program: "JNV CoE", uid: 101 });
    expect(student.query).toContain("enrollment_user_id = @uid");
    expect(callsTo("WITH results AS")[0].params).toEqual({ udise: "70705", grade: 12, program: "JNV CoE", uid: "101", partitions: [7] });
    expect(partitionSql).toHaveBeenCalledWith(expect.anything(), "70705", { grade: 12, program: "JNV CoE" });
    expect(callsTo("WITH results AS")[0].query).toContain("AND hashed_session_id IN UNNEST(@partitions)");

    const [chapters] = callsTo("WITH answers AS");
    expect(chapters.query).toContain("priority_engineering");
    // Only the sessions the student sat in their stream, baselines left out.
    const { legacy_chapters: legacy, ...params } = chapters.params;
    expect(params).toEqual({
      uid: 101,
      courses: ["JEE Mains", "JEE Advanced"],
      formats: ["major_test", "mock_test", "chapter_test"],
      hashes: [14, 12, 11, 16],
      sessions: ["adv", "b", "a", "ch"],
    });
    // Untagged old-CMS questions fall back to their chapter name through the
    // legacy map, onto this year's chapter codes.
    expect(chapters.query).toContain("LOWER(TRIM(chapter_name)) AS legacy_chapter");
    expect(chapters.query).toContain("COALESCE(b.chapter_code, l.code)");
    // Only within the question's own subject.
    expect(chapters.query).toContain("l.subject = LOWER(a.section)");
    expect(legacy).toContainEqual({ name: "biomolecules", subject: "Chemistry", code: "12C29" });
    // One entry per name and subject, so the join can't fan out.
    const keys = legacy.map((l: { name: string; subject: string }) => `${l.name}|${l.subject}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(legacy).toContainEqual({ name: "atomic structure", subject: "Chemistry", code: "11C2" });
    expect(legacy.every((l: { code: string }) => /^1[12][PCMB]\d+$/.test(l.code))).toBe(true);
  });

  it("is null for a student who isn't enrolled in this grade", async () => {
    warehouse({ students: [], cutoffs: CUTOFFS, tests: TEST_ROWS });
    await expect(mod.getStudentReport("70705", 12, "JNV CoE", "999")).resolves.toBeNull();
    expect(callsTo("WITH answers AS")).toHaveLength(0);
  });

  it("reads a student with no usable stream as engineering, as dbt does", async () => {
    for (const stream of ["Arts", null]) {
      bq.mockReset();
      vi.resetModules();
      mod = await import("./student-support");
      warehouse({ students: [{ ...ASHA, stream }], cutoffs: CUTOFFS, tests: TEST_ROWS, chapters: [] });
      const report = (await mod.getStudentReport("70705", 12, "JNV CoE", "101"))!;
      expect(report.student).toMatchObject({ examStream: "engineering", latestAl: { level: "M2", test: "FT B" } });
      expect(report.tests.map((t) => t.sessionId)).toEqual(["adv", "c", "b", "a", "base"]);
      expect(callsTo("WITH answers AS")[0].params.courses).toEqual(["JEE Mains", "JEE Advanced"]);
    }
  });

  it("orders same-day tests by session id in the history and the level journey", async () => {
    const day = { start_date: "2026-08-01", hashed_session_id: 20 };
    const report = await reportWith([
      testRow({ ...day, session_id: "s2", test_name: "FT 2", academic_level: "M2", marks_scored: 100 }),
      testRow({ ...day, session_id: "s3", test_name: "FT 3", academic_level: "M1", marks_scored: 200 }),
      testRow({ ...day, session_id: "s1", test_name: "FT 1", academic_level: "M3", marks_scored: 30 }),
    ]);
    expect(report.tests.map((t) => t.sessionId)).toEqual(["s3", "s2", "s1"]);
    expect(report.student.latestAl).toEqual({ level: "M1", marks: 200, test: "FT 3" });
    expect(report.student.trend?.points).toEqual([10, 33.3, 66.7]);
  });

  it("asks a medical student's chapters for NEET with the medical priority", async () => {
    warehouse({ students: [{ ...ASHA, stream: "PCB" }], cutoffs: CUTOFFS, tests: TEST_ROWS, chapters: [] });
    await mod.getStudentReport("70705", 12, "JNV CoE", "101");
    const [chapters] = callsTo("WITH answers AS");
    expect(chapters.query).toContain("priority_medical");
    expect(chapters.params.courses).toEqual(["NEET"]);
    expect(chapters.params.sessions).toEqual(["n", "ch"]);
  });

  it("levels the student from their full tests, oldest first, Advanced left out", async () => {
    const { student } = (await mod.getStudentReport("70705", 12, "JNV CoE", "101"))!;
    expect(student).toMatchObject({
      name: "Asha",
      latestAl: { level: "M2", marks: 120, test: "FT B" },
      latestPct: 40,
      // Baseline 60, FT A 90, FT B 120 of 300; Advanced and the absence left out.
      trend: { points: [20, 30, 40], direction: "Improving" },
      // 40% on FT B vs 30% on FT A: percentage points, not marks.
      change: { sessionId: "b", change: 10, previous: "FT A" },
      results: {},
    });
    // FT B's 120 is 30 marks short of the M1 cutoff 150: 8 questions.
    expect(student.toNext).toEqual({
      kind: "count", questions: 8, gap: 30, cutoff: 150, nextLevel: "M1", test: "FT B", marks: 120,
    });
  });

  it("skips a retest of a full test the School sat for the student's Latest AL", async () => {
    const { student, tests } = await reportWith([
      ...TEST_ROWS,
      testRow({ session_id: "b2", hashed_session_id: 18, test_name: "FT B", start_date: "2026-08-20",
        marks_scored: 200, academic_level: "M1" }),
    ]);
    expect(student.latestAl).toEqual({ level: "M2", marks: 120, test: "FT B" });
    expect(student.trend?.points).toEqual([20, 30, 40]);
    // Marked in the history, with no change of its own.
    expect(tests.find((t) => t.sessionId === "b2")).toMatchObject({ retest: true, change: null });
  });

  it("counts the student's only sitting of a test the School sat earlier, not as a retest", async () => {
    const report = await reportWith([
      // Batch 1 sat FT B on 1 Aug (absent for this student); their batch on 20 Aug.
      testRow({ session_id: "b", test_name: "FT B", start_date: "2026-08-01", section: null, academic_level: null,
        taker_uids: TAKERS.slice(1) }),
      testRow({ session_id: "a", test_name: "FT A", start_date: "2026-07-01" }),
      testRow({ session_id: "b2", hashed_session_id: 18, test_name: "FT B", start_date: "2026-08-20",
        marks_scored: 210, academic_level: "M1" }),
    ]);
    expect(report.student.latestAl).toEqual({ level: "M1", marks: 210, test: "FT B" });
    expect(report.student.change).toEqual({ sessionId: "b2", change: 40, previous: "FT A" });
    expect(report.tests.map((t) => [t.sessionId, t.retest, t.change])).toEqual([
      ["b2", false, 40],
      ["b", false, null],
      ["a", false, null],
    ]);
  });

  it("lists tests of any date that 20% of the cohort or the student sat; the header stays this year's", async () => {
    const report = await reportWith([
      ...TEST_ROWS,
      // Last year's AIET, tagged this academic year, sat by everyone: listed.
      testRow({ session_id: "aiet", hashed_session_id: 30, test_name: "AIET", start_date: "2026-03-01",
        marks_scored: 290, academic_level: "M1" }),
      // One of ten sat a makeup, not this student: dropped, no "AB".
      testRow({ session_id: "mk", hashed_session_id: 31, test_name: "Makeup", start_date: "2026-08-10",
        section: null, academic_level: null, taker_uids: ["110"] }),
      // One of ten sat a makeup, this student: listed.
      testRow({ session_id: "own", hashed_session_id: 32, test_name: "Own makeup", start_date: "2026-08-11",
        taker_uids: ["101"] }),
    ]);
    expect(report.tests.map((t) => t.sessionId)).toEqual(["adv", "c", "own", "b", "a", "base", "aiet"]);
    expect(report.student.latestAl?.test).toBe("Own makeup");
    // Last year's M1 isn't in this year's Mode AL or score graph.
    expect(report.student.trend?.points).not.toContain(96.7);
  });

  it("lists every full test newest first, with absences, subjects A–Z and change per exam", async () => {
    const { tests } = (await mod.getStudentReport("70705", 12, "JNV CoE", "101"))!;
    expect(tests.map((t) => [t.sessionId, t.exam, t.absent, t.change])).toEqual([
      ["adv", "JEE Advanced", false, null],
      ["c", "JEE Main", true, null],
      ["b", "JEE Main", false, 10],
      ["a", "JEE Main", false, 10],
      ["base", "JEE Main", false, null],
    ]);
    const b = tests[2];
    expect(b).toMatchObject({ date: "2026-08-01", level: "M2", rank: 3, takers: 40 });
    expect(b.overall).toEqual({ marks: 120, max: 300, pct: 40, correct: 25, wrong: 10, partial: 0, skipped: 40 });
    expect(tests[3].subjects.map((s) => [s.subject, s.marks])).toEqual([["Chemistry", 20], ["Physics", 30]]);
    expect(tests[1]).toMatchObject({ overall: null, level: null, rank: null, subjects: [] });
  });

  it("groups chapter answers by exam and subject, with flags, weakest topics first and PYQ links", async () => {
    const { chapters } = (await mod.getStudentReport("70705", 12, "JNV CoE", "101"))!;
    expect(chapters.map((e) => [e.exam, e.subjects.map((s) => s.subject)])).toEqual([
      ["JEE Main", ["Chemistry", "Physics"]],
      ["JEE Advanced", ["Physics"]],
    ]);

    const physics = chapters[0].subjects[1];
    expect(physics).toMatchObject({ passMark: 35, answers: 8, attempt: 75, accuracy: 50 });
    expect(physics.chapters).toHaveLength(1);
    const [ch] = physics.chapters;
    // 8 of 32 marks is 25%, under 35 with accuracy 50%: a concept gap.
    expect(ch).toMatchObject({
      key: "12P01", code: "12P01", name: "Electrostatics", priority: "High",
      n: 8, attempt: 75, accuracy: 50, score: 25, tests: 3, flag: "C",
      pyq: ["https://pyq/1", "https://pyq/2"],
    });
    // The untagged answers stay in the chapter but aren't a topic.
    expect(ch.topics).toEqual([
      { code: "JM-1", name: "Coulomb's law", n: 4, attempt: 100, accuracy: 25, score: 0, flag: "C" },
      { code: "JM-2", name: "JM-2", n: 2, attempt: 100, accuracy: 100, score: 100, flag: null },
    ]);

    const [legacy] = chapters[0].subjects[0].chapters;
    expect(legacy).toMatchObject({ key: "legacy-7", code: null, name: "legacy-7", flag: null, pyq: [], topics: [], tests: 0 });

    // Advanced has its own pass mark; 100% is not flagged.
    expect(chapters[1].subjects[0]).toMatchObject({ passMark: 30, chapters: [expect.objectContaining({ flag: null, score: 100 })] });
  });

  it("leaves the student's retests out of the chapter answers, by name or by flag", async () => {
    retestIds.mockResolvedValue(new Set(["ch"]));
    await reportWith([
      ...TEST_ROWS,
      // A second sitting of FT B: the same paper again.
      testRow({ session_id: "b2", hashed_session_id: 18, test_name: "FT B", start_date: "2026-08-20",
        marks_scored: 200, academic_level: "M1" }),
    ]);
    const [chapters] = callsTo("WITH answers AS");
    expect(chapters.params.sessions).toEqual(["adv", "b", "a"]);
    expect(chapters.params.hashes).toEqual([14, 12, 11]);
  });

  it("counts last academic year's tests in the chapter answers only, not before it, retests looked for per year", async () => {
    const report = await reportWith([
      ...TEST_ROWS,
      // Last year's full test, filed under this year: in the chapters and the history.
      testRow({ session_id: "old", hashed_session_id: 40, test_name: "FT A", start_date: "2025-11-01" }),
      // Its retest the same year: left out.
      testRow({ session_id: "old2", hashed_session_id: 41, test_name: "FT A", start_date: "2025-12-01" }),
      // A chapter test from two years back: left out.
      testRow({ session_id: "ch24", hashed_session_id: 42, test_name: "11P01 Units", test_format: "chapter_test",
        test_stream: null, section: "Physics", start_date: "2024-07-20" }),
    ]);
    // Listed, with its same-year retest marked; this year's FT A is not a retest.
    expect(report.tests.filter((t) => t.name === "FT A").map((t) => [t.sessionId, t.retest])).toEqual([
      ["a", false],
      ["old2", true],
      ["old", false],
    ]);
    const [chapters] = callsTo("WITH answers AS");
    // This year's FT A (same name as last year's) still counts.
    expect(chapters.params.sessions).toEqual(["adv", "b", "a", "ch", "old"]);
    expect(chapters.params.hashes).toEqual([14, 12, 11, 16, 40]);
  });

  it("counts a question the student met in two papers once, at its first sitting", async () => {
    await reportWith(TEST_ROWS);
    const [chapters] = callsTo("WITH answers AS");
    // Keyed on the question's source id, so a paper re-used under another name counts once.
    expect(chapters.query).toMatch(/first_answers AS \([\s\S]*PARTITION BY IF\(question_source_id IS NULL[\s\S]*ORDER BY start_date, session_id/);
    expect(chapters.query).toContain("FROM first_answers a");
  });

  it("leaves a repeated chapter test out of the chapter answers", async () => {
    await reportWith([
      ...TEST_ROWS,
      testRow({ session_id: "ch2", hashed_session_id: 43, test_name: "12P01 Electrostatics", test_format: "chapter_test",
        test_stream: null, section: "Physics", start_date: "2026-08-15" }),
    ]);
    expect(callsTo("WITH answers AS")[0].params.sessions).toEqual(["adv", "b", "a", "ch"]);
  });

  it("orders the exams JEE Main, NEET, then JEE Advanced, whatever order the warehouse returns", async () => {
    warehouse({ students: [ASHA], cutoffs: CUTOFFS, tests: TEST_ROWS, chapters: [...CHAPTER_ROWS].reverse() });
    const { chapters } = (await mod.getStudentReport("70705", 12, "JNV CoE", "101"))!;
    expect(chapters.map((e) => e.exam)).toEqual(["JEE Main", "JEE Advanced"]);
  });

  it("serves the AL cutoff table with each row's year, category trimmed", async () => {
    warehouse({ cutoffs: CUTOFFS.map((c) => ({ ...c, academic_year: "2026-2027" })) });
    await expect(mod.getCutoffTable()).resolves.toEqual([
      { year: "2026-2027", stream: "engineering", category: "Gen", level: "M1", marks: 150 },
      { year: "2026-2027", stream: "medical", category: "Gen", level: "B1", marks: 400 },
    ]);
  });

  it("reads cutoffs and PYQ links once across reports", async () => {
    await mod.getStudentReport("70705", 12, "JNV CoE", "101");
    await mod.getStudentReport("70705", 12, "JNV CoE", "102");
    expect(callsTo("dim_test_cutoffs")).toHaveLength(1);
    expect(pg).toHaveBeenCalledTimes(1);
    expect(callsTo("`dim_student`")).toHaveLength(2);
  });
});
