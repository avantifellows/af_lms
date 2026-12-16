import { BigQuery } from "@google-cloud/bigquery";
import type {
  TestTrendPoint,
  CumulativeALRow,
  CumulativeALData,
  ProgressionTest,
  ProgressionEntry,
  TestQuestionLevelRow,
  StudentQuestionRow,
} from "@/types/quiz";
import { CURRENT_ACADEMIC_YEAR, PMU_PROGRAM_ID, PROGRAM_ID_TO_LABEL, isNvsProgram } from "@/lib/constants";
import { alRank } from "@/lib/academic-level";
import { ENGINEERING_STREAM_VALUES, MEDICAL_STREAM_VALUES } from "@/lib/student-support-rules";
import { keptProgram, matchesProgram, programFilterSql, type ProgramFilter } from "@/lib/program-filter";
import { schoolPartitionSql, schoolSessions } from "@/lib/school-partitions";

let bigQueryClient: BigQuery | null = null;

export function getBigQueryClient(): BigQuery {
  if (!bigQueryClient) {
    // Option 1: Service account JSON string (for Amplify deployment)
    const credentialsJson = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
    if (credentialsJson) {
      try {
        const credentials = JSON.parse(credentialsJson);
        bigQueryClient = new BigQuery({
          credentials,
          projectId: credentials.project_id || "avantifellows",
        });
      } catch (parseError) {
        console.error("Failed to parse GOOGLE_SERVICE_ACCOUNT_JSON:", parseError);
        throw new Error("Invalid BigQuery credentials configuration");
      }
    }
    // Option 2: Credentials file path (for local development)
    else if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
      bigQueryClient = new BigQuery({
        keyFilename: process.env.GOOGLE_APPLICATION_CREDENTIALS,
      });
    }
    // Option 3: Default credentials (GCP environment)
    else {
      console.warn("No BigQuery credentials configured - quiz analytics will be unavailable");
      bigQueryClient = new BigQuery({
        projectId: "avantifellows",
      });
    }
  }
  return bigQueryClient;
}

// --- Performance tab functions ---

export const FACT_TABLE = "`avantifellows.production_dbt_final.fact_student_test_results_overall`";
export const DIM_STUDENT_TABLE = "`avantifellows.production_dbt_final.dim_student`";
export const FACT_QUESTION_LEVEL_TABLE =
  "`avantifellows.production_dbt_final.fact_student_test_results_question_level`";

// Both fact tables are range-partitioned on hashed_session_id, which the quiz ETL
// computes as below. Every read of one session adds this beside its own
// `session_id = @sessionId`, so it reads one partition instead of the whole table;
// session_id alone does not prune. It only narrows what is read: several sessions
// share a partition, so it never replaces the session_id filter. A wrong formula
// returns no rows, which hasNvsStudentsInSession (an access check) reads as "none".
export const SESSION_PARTITION = "hashed_session_id = MOD(ABS(FARM_FINGERPRINT(@sessionId)), 4000) + 1";

// An abandoned attempt still carries an academic_level, which would credit the
// student with a level for a test they never submitted. NOT FALSE rather than
// = TRUE: null means unknown (no test-level row upstream), not unsubmitted.
export const SUBMITTED_ONLY = "AND has_quiz_ended IS NOT FALSE";

const JEE_NEET = "('engineering', 'medical')";

/**
 * Who a test counts (Pritam, 8 Dec): everyone who sat it, except, at a physical
 * centre, a JEE student (PCM, Engg …) on a NEET test or the other way round.
 * Students with no stream, or a PCMB stream, count; JNV NVS counts everyone.
 * A SQL condition on the fact's test_stream and student_stream; the card, the
 * report's tabs and the comparison all use it.
 */
export function testCohort(program: ProgramFilter | null | undefined): string {
  if (isNvsProgram(keptProgram(program ?? undefined))) return "TRUE";
  return `NOT IFNULL(
    LOWER(test_stream) IN ${JEE_NEET}
    AND ${examStreamSql("student_stream")} != LOWER(test_stream), FALSE)`;
}

const sqlList = (values: readonly string[]) => `(${values.map((v) => `'${v}'`).join(", ")})`;

/** A stream column read as an exam stream, as student-support-rules
 *  examStream does: 'engineering' for PCM, Engg …, 'medical' for PCB, Med …,
 *  NULL for anything else (no stream, PCMB, CA …). */
export function examStreamSql(column: string): string {
  const s = `LOWER(TRIM(${column}))`;
  return `(CASE WHEN ${s} IN ${sqlList(ENGINEERING_STREAM_VALUES)} THEN 'engineering'
    WHEN ${s} IN ${sqlList(MEDICAL_STREAM_VALUES)} THEN 'medical' END)`;
}


// Test formats that count as "major" (i.e. the Full Tests tab) — these also have
// real Academic Level (AL) values populated on the section='overall' row.
export const MAJOR_TEST_FORMATS = [
  "major_test",
  "mock_test",
  "part_test",
  "full_syllabus_test",
  "previous_year_test",
];

// previous_year_test is a major test only for JEE / NEET papers. CUET, NDA and CLAT
// practice papers use the same format, and the warehouse gives them "Not Eligible for
// Academic Level", which REAL_AL_VALUES keeps; this drops them. Same rule as etl-next's
// academic level and reporting's cumulative report.
const PYQ_JEE_NEET_ONLY = (alias: string) =>
  `AND (${alias}.test_format != 'previous_year_test' OR LOWER(${alias}.test_stream) IN ('engineering', 'medical'))`;

// Advanced papers are excluded from Academic Level by the warehouse — see
// isAdvancedTest in src/lib/academic-level.ts for the why. Spelled exactly as
// etl-next's int_student_academic_level spells it so the matrix columns are the
// same tests that decide dim_student.academic_level; a matrix that showed an
// Advanced column would contradict the AL in its own summary column.
const NOT_ADVANCED = (alias: string) =>
  `AND LOWER(${alias}.test_name) NOT LIKE '%advance%'`;

// AL values that represent meaningful achievement levels. Filters out the
// per-subject placeholder ("only for overall") that appears on non-overall rows.
// Cf1 (CA Foundation) and L1 (CLAT): NVS's other levelled exams.
const REAL_AL_VALUES = ["B1", "B2", "M1", "M2", "Cf1", "L1", "Not Qualified", "Not Eligible for Academic Level"];

// Canonicalize stream values to lowercase keys (Engg/engineering → engineering,
// PCM/pcm → pcm). The DB and BQ have both cased and lowercased duplicates.
export function canonicalStream(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.toLowerCase();
}

// Display label for a canonical stream key. Falls back to the key itself.
export function streamDisplayLabel(canonical: string): string {
  switch (canonical) {
    case "pcm":
      return "PCM";
    case "pcb":
      return "PCB";
    case "pcmb":
      return "PCMB";
    case "engineering":
      return "Engineering";
    case "medical":
      return "Medical";
    case "foundation":
      return "Foundation";
    case "clat":
      return "CLAT";
    case "ca":
      return "CA";
    default:
      return canonical.charAt(0).toUpperCase() + canonical.slice(1);
  }
}

/**
 * Get distinct programs that have quiz data for a school: from its session list,
 * or from the results themselves when that list can't be used (schoolSessions).
 */
export async function getAvailablePrograms(udise: string): Promise<string[]> {
  const client = getBigQueryClient();
  const sessions = await schoolSessions(client, udise);
  if (sessions) return [...new Set(sessions.flatMap((s) => s.program ?? []))].sort();
  const query = `
    SELECT DISTINCT student_program
    FROM ${FACT_TABLE}
    WHERE student_school_udise_code = @udise
      AND academic_year = '${CURRENT_ACADEMIC_YEAR}'
      AND LOWER(section) = 'overall'
      AND student_program IS NOT NULL
    ORDER BY student_program
  `;
  const [rows] = await client.query({ query, params: { udise } });
  return rows.map((r: { student_program: string }) => r.student_program);
}

/**
 * Get distinct grades that have quiz data for a school + program, read as
 * getAvailablePrograms reads programs.
 */
export async function getAvailableGrades(udise: string, program?: ProgramFilter): Promise<number[]> {
  const client = getBigQueryClient();
  const sessions = await schoolSessions(client, udise);
  if (sessions) {
    const grades = sessions.flatMap((s) => (s.grade != null && matchesProgram(s.program, program) ? Number(s.grade) : []));
    return [...new Set(grades)].sort((a, b) => a - b);
  }
  const { sql: programFilter, params: programParams } = programFilterSql(program);
  const query = `
    SELECT DISTINCT student_grade
    FROM ${FACT_TABLE}
    WHERE student_school_udise_code = @udise
      AND academic_year = '${CURRENT_ACADEMIC_YEAR}'
      AND LOWER(section) = 'overall'
      AND student_grade IS NOT NULL
      ${programFilter}
    ORDER BY student_grade
  `;
  const params = { udise, ...programParams };
  const [rows] = await client.query({ query, params });
  return rows.map((r: { student_grade: number }) => r.student_grade);
}

interface BatchOverviewRaw {
  tests: TestTrendPoint[];
  totalEnrolled: number | null;
  enrolledByStream: Record<string, number>;
  streams: string[];
}

/**
 * Folds the per-stream enrolment rows into the overview's enrolment fields.
 *
 * The rows cover every stream at the school + grade, so `streams` (the filter
 * bar's options) never shrinks to the one being viewed. The totals keep the
 * selected-stream semantics: with a stream, only rows whose LOWER(stream)
 * equals it count — exactly what `LOWER(student_stream) = @stream` used to do
 * in SQL, cased duplicates ("Medical" + "medical") included.
 */
function summariseEnrolment(
  rows: { stream: string; total: number }[],
  stream?: string
): Pick<BatchOverviewRaw, "totalEnrolled" | "enrolledByStream" | "streams"> {
  const enrolledByStream: Record<string, number> = {};
  const streamsSet = new Set<string>();
  let totalEnrolled = 0;
  for (const row of rows) {
    const c = canonicalStream(row.stream);
    if (c) streamsSet.add(c);
    if (stream && row.stream.toLowerCase() !== stream) continue;
    enrolledByStream[row.stream] = row.total;
    totalEnrolled += row.total;
  }
  return {
    totalEnrolled: totalEnrolled || null,
    enrolledByStream,
    streams: [...streamsSet].sort(),
  };
}

/**
 * Fetch test list + enrollment count for the Batch Overview.
 * If `stream` is provided (canonical lowercase), tests + enrollment are filtered
 * to that student stream; the stream options are not (see summariseEnrolment).
 */
export async function getBatchOverviewData(
  udise: string,
  grade: number,
  program?: ProgramFilter,
  stream?: string
): Promise<BatchOverviewRaw> {
  const client = getBigQueryClient();
  const { sql: programFilter, params: programParams } = programFilterSql(program);
  const streamFilter = stream ? `AND LOWER(student_stream) = @stream` : "";
  // NVS schools only track System-wide Mandated Tests on this overview. A static
  // literal, so it needs no param; enrollment counts are unaffected.
  const purposeFilter = isNvsProgram(keptProgram(program))
    ? `AND test_purpose = 'system_wide_mandated'`
    : "";
  const params: Record<string, string | number> = { udise, grade };
  Object.assign(params, programParams);
  if (stream) params.stream = stream;
  const cardCohort = `section = 'overall' ${SUBMITTED_ONLY} AND ${testCohort(program)}`;
  const partitions = await schoolPartitionSql(client, udise, { grade, program });

  // Count students by enrollment_user_id, not fk_student_id / pk_student_id.
  // Those are NULL for a student who has only an APAAR ID, and COUNT(DISTINCT)
  // skips NULLs, so such students would never be counted.
  const testListQuery = `
    SELECT
      session_id,
      test_name,
      MIN(start_date) AS start_date,
      COUNT(DISTINCT enrollment_user_id) AS student_count,
      -- The card's "appeared" and averages (and the report's): submitted, in
      -- the test's cohort (testCohort).
      COUNT(DISTINCT IF(${cardCohort}, enrollment_user_id, NULL)) AS appeared_count,
      MAX(test_format) AS test_format,
      MAX(test_stream) AS test_stream,
      MAX(test_grade) AS test_grade,
      ARRAY_AGG(DISTINCT section IGNORE NULLS) AS sections,
      AVG(IF(${cardCohort}, attempt_rate, NULL)) AS avg_attempt_rate,
      AVG(IF(${cardCohort}, accuracy, NULL)) AS avg_accuracy,
      AVG(IF(${cardCohort}, percentage, NULL)) AS avg_score,
      AVG(IF(${cardCohort}, marks_scored, NULL)) AS avg_marks,
      MAX(IF(section = 'overall', max_marks_possible, NULL)) AS max_marks,
      MAX(cms_test_id) AS cms_test_id,
      MAX(test_course) AS test_course
    FROM ${FACT_TABLE}
    WHERE student_school_udise_code = @udise
      AND student_grade = @grade
      AND academic_year = '${CURRENT_ACADEMIC_YEAR}'
      AND session_id IS NOT NULL
      ${programFilter}
      ${streamFilter}
      ${purposeFilter}
      ${partitions.sql}
    GROUP BY session_id, test_name
    ORDER BY start_date ASC
  `;

  const enrolledQuery = `
    SELECT
      COALESCE(student_stream, '') AS stream,
      COUNT(DISTINCT enrollment_user_id) AS total
    FROM ${DIM_STUDENT_TABLE}
    WHERE student_school_udise_code = @udise
      AND student_grade = @grade
      AND academic_year = '${CURRENT_ACADEMIC_YEAR}'
      ${programFilter}
    GROUP BY student_stream
  `;
  // No stream param: this query lists every stream so the filter keeps all its
  // options; the selected stream is applied to the totals in JS instead.
  const enrolledParams = { ...params };
  delete enrolledParams.stream;

  const [testRows, enrolledRows] = await Promise.all([
    client.query({ query: testListQuery, params: { ...params, ...partitions.params } }),
    client.query({ query: enrolledQuery, params: enrolledParams }),
  ]);

  interface RawTestRow {
    session_id: string;
    test_name: string;
    start_date: string;
    student_count: number;
    appeared_count: number;
    test_format: string | null;
    test_stream: string | null;
    test_grade: number | null;
    sections: string[] | null;
    avg_attempt_rate: number | null;
    avg_accuracy: number | null;
    avg_score: number | null;
    avg_marks: number | null;
    max_marks: number | null;
    cms_test_id: string | null;
    test_course: string | null;
  }

  const round1 = (v: number | null) => (v == null ? null : Math.round(Number(v) * 10) / 10);

  const tests: TestTrendPoint[] = (testRows[0] as RawTestRow[]).map((r) => {
    const subjectSections = (r.sections || []).filter(
      (s) => s && s.toLowerCase() !== "overall"
    );
    return {
      session_id: r.session_id,
      test_name: r.test_name,
      start_date: r.start_date,
      student_count: r.student_count,
      appeared_count: r.appeared_count,
      test_format: r.test_format,
      test_stream: r.test_stream,
      test_grade: r.test_grade != null ? Number(r.test_grade) : null,
      subjects: subjectSections,
      avg_attempt_rate: round1(r.avg_attempt_rate),
      avg_accuracy: round1(r.avg_accuracy),
      avg_score: round1(r.avg_score),
      avg_marks: round1(r.avg_marks),
      max_marks: r.max_marks != null ? Number(r.max_marks) : null,
      cms_test_id: r.cms_test_id,
      exam: r.test_course,
      chapter: null,
    };
  });

  const streamRows = enrolledRows[0] as { stream: string; total: number }[];
  return { tests, ...summariseEnrolment(streamRows, stream) };
}

export interface StudentAcademicLevelCount {
  grade: number;
  // Raw `student_stream`; the caller canonicalises it.
  stream: string | null;
  // Null for a student dbt has not levelled yet (no AL-bearing test).
  academicLevel: string | null;
  students: number;
}

/**
 * Current-year students at a School + programme, counted per grade, stream and
 * dim_student.academic_level (the Visit Summary School page's academic-level
 * cards, #470). Reads dim_student, so students with no test are counted too
 * (with a null level). Every value is a query param.
 */
export async function getStudentAcademicLevelCounts(
  udise: string,
  program: string,
  grades: readonly number[]
): Promise<StudentAcademicLevelCount[]> {
  const client = getBigQueryClient();
  const query = `
    SELECT
      student_grade AS grade,
      student_stream AS stream,
      academic_level,
      COUNT(DISTINCT enrollment_user_id) AS students
    FROM ${DIM_STUDENT_TABLE}
    WHERE academic_year = @academicYear
      AND student_school_udise_code = @udise
      AND student_program = @program
      AND student_grade IN UNNEST(@grades)
      AND enrollment_user_id IS NOT NULL
    GROUP BY grade, stream, academic_level
  `;
  const [rows] = await client.query({
    query,
    params: { udise, program, grades: [...grades], academicYear: CURRENT_ACADEMIC_YEAR },
  });
  return (
    rows as { grade: number; stream: string | null; academic_level: string | null; students: number }[]
  ).map((r) => ({
    grade: Number(r.grade),
    stream: r.stream,
    academicLevel: r.academic_level,
    students: Number(r.students),
  }));
}

/**
 * Per-student AL + per-test AL progression across all major-test formats, in
 * chronological order.
 *
 * The per-student AL is NOT recomputed here — it is read from
 * dim_student.academic_level, which dbt fills from int_student_academic_level
 * (mode of the last three major tests per stream, Advanced tests excluded,
 * "Not Qualified" expressed as M3/B3). Reading the canonical column keeps this
 * table in step with every other consumer of dim_student and means rule
 * changes land here without an app change. It is NULL for students the dbt
 * model has not levelled yet; we surface that as null rather than falling
 * back to an app-side estimate that would silently disagree with the warehouse.
 *
 * The per-test progression columns apply that same Advanced-test exclusion, so
 * every test in the matrix is one that actually counted towards the AL shown
 * beside it, and total_major_tests counts those tests only.
 */
export async function getCumulativeALData(
  udise: string,
  grade: number,
  program?: string,
  stream?: string,
  testGrade?: number
): Promise<CumulativeALData> {
  const client = getBigQueryClient();
  const partitions = await schoolPartitionSql(client, udise, { grade, program });
  const { sql, params } = cumulativeALQuery(udise, grade, partitions.sql, program, stream, testGrade);
  const [rows] = await client.query({ query: sql, params: { ...params, ...partitions.params } });
  const { students, tests } = groupByStudent(rows as CumulativeALAggRow[]);
  return { students: students.sort(byLevelThenTests), tests };
}

/** The grade a session's test targets at this School for `program` (`test_grade`),
 *  or null when the warehouse has none. Scoped to `student_program` so a caller
 *  cannot probe another program's session at a mixed School. */
export async function getSessionTestGrade(
  udise: string,
  sessionId: string,
  program: string
): Promise<number | null> {
  const query = `
    SELECT MAX(test_grade) AS test_grade
    FROM ${FACT_TABLE}
    WHERE ${SESSION_PARTITION}
      AND session_id = @sessionId
      AND student_school_udise_code = @udise
      AND student_program = @program
      AND academic_year = '${CURRENT_ACADEMIC_YEAR}'
  `;
  const [rows] = await getBigQueryClient().query({ query, params: { udise, sessionId, program } });
  const grade = (rows as { test_grade: number | string | null }[])[0]?.test_grade;
  return grade == null ? null : Number(grade);
}

/**
 * The students the test card counts as appeared for one session: submitted, in
 * the test's cohort (testCohort), at this School and grade. Academic Levels
 * shows how many of them have a level.
 */
export async function getSessionAppeared(
  udise: string,
  grade: number,
  sessionId: string,
  program: ProgramFilter,
  stream?: string
): Promise<number> {
  const { params, where } = sessionResultsScope(udise, grade, sessionId, program, stream);
  const query = `
    SELECT COUNT(DISTINCT enrollment_user_id) AS appeared
    FROM ${FACT_TABLE}
    WHERE section = 'overall'
      AND ${where}
      ${SUBMITTED_ONLY}
      AND ${testCohort(program)}
  `;
  const [rows] = await getBigQueryClient().query({ query, params });
  return Number((rows as { appeared: number | string | null }[])[0]?.appeared ?? 0);
}

function cumulativeALQuery(
  udise: string,
  grade: number,
  partitionFilter: string,
  program?: string,
  stream?: string,
  testGrade?: number
): { sql: string; params: Record<string, string | number> } {
  const programFilter = program ? `AND student_program = @program` : "";
  const streamFilter = stream ? `AND LOWER(student_stream) = @stream` : "";
  const testGradeFilter = testGrade != null ? `AND test_grade = @testGrade` : "";
  const formatList = MAJOR_TEST_FORMATS.map((f) => `'${f}'`).join(",");
  const alList = REAL_AL_VALUES.map((v) => `'${v.replace(/'/g, "\\'")}'`).join(",");

  const params: Record<string, string | number> = { udise, grade };
  if (program) params.program = program;
  if (stream) params.stream = stream;
  if (testGrade != null) params.testGrade = testGrade;

  // One row per (student, session) — gives us both the test list (for the
  // matrix columns) and per-test AL points. A student is keyed on
  // enrollment_user_id, which every student has. fk_student_id is NULL for a
  // student who has only an APAAR ID, so keying on it dropped those students.
  // The student's own AL comes from dim_student via the join, keyed on
  // enrollment_user_id alone (the key the dbt AL MERGE writes on): the dim row's
  // denormalised school/grade can lag the fact rows, so filtering on them here
  // would drop levelled students. Pick deterministically with MAX rather than
  // ANY_VALUE, in case a student has more than one current-year dim row.
  const sql = `
    SELECT
      CAST(f.enrollment_user_id AS STRING) AS student_id,
      ANY_VALUE(f.student_full_name) AS student_name,
      ANY_VALUE(f.student_stream) AS student_stream,
      ANY_VALUE(ds.academic_level) AS student_academic_level,
      f.session_id,
      ANY_VALUE(f.test_name) AS test_name,
      MIN(f.start_date) AS start_date,
      ANY_VALUE(f.test_stream) AS test_stream,
      ANY_VALUE(f.test_course) AS test_course,
      ANY_VALUE(f.academic_level) AS academic_level,
      ANY_VALUE(f.marks_scored) AS marks_scored,
      ANY_VALUE(f.max_marks_possible) AS max_marks_possible
    FROM ${FACT_TABLE} f
    LEFT JOIN (
      SELECT enrollment_user_id, MAX(academic_level) AS academic_level
      FROM ${DIM_STUDENT_TABLE}
      WHERE academic_year = '${CURRENT_ACADEMIC_YEAR}'
        AND academic_level IS NOT NULL
      GROUP BY enrollment_user_id
    ) ds ON ds.enrollment_user_id = f.enrollment_user_id
    WHERE f.student_school_udise_code = @udise
      AND f.student_grade = @grade
      AND f.academic_year = '${CURRENT_ACADEMIC_YEAR}'
      AND LOWER(f.section) = 'overall'
      AND f.test_format IN (${formatList})
      ${PYQ_JEE_NEET_ONLY("f")}
      AND f.academic_level IN (${alList})
      ${NOT_ADVANCED("f")}
      AND f.enrollment_user_id IS NOT NULL
      AND f.session_id IS NOT NULL
      ${SUBMITTED_ONLY}
      ${programFilter}
      ${streamFilter}
      ${testGradeFilter}
      ${partitionFilter}
    GROUP BY f.enrollment_user_id, f.session_id
    ORDER BY start_date ASC
  `;

  return { sql, params };
}

interface CumulativeALAggRow {
  student_id: string;
  student_name: string | null;
  student_stream: string | null;
  student_academic_level: string | null;
  session_id: string;
  test_name: string;
  start_date: string;
  test_stream: string | null;
  test_course: string | null;
  academic_level: string;
  marks_scored: number | string | null;
  max_marks_possible: number | string | null;
}


/** BigQuery's number-ish values as a number; null when missing or not a number. */
function toNumOrNull(v: number | string | null | undefined): number | null {
  if (v === null || v === undefined) return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

/** BigQuery DATE returns as { value: "..." }; normalise to a string. */
function dateString(v: unknown): string {
  return typeof v === "string" ? v : (v as { value?: string } | null)?.value || "";
}

/** The chronological test list (deduped by session) and each student's tests in that order. */
function groupByStudent(rows: CumulativeALAggRow[]): CumulativeALData {
  // Build the chronological test list (deduped by session_id).
  const testMap = new Map<string, ProgressionTest>();
  const studentMap = new Map<
    string,
    {
      student_id: string;
      student_name: string;
      student_stream: string | null;
      academic_level: string | null;
      progression: ProgressionEntry[];
    }
  >();

  for (const r of rows) {
    const startDate = dateString(r.start_date);

    if (!testMap.has(r.session_id)) {
      testMap.set(r.session_id, {
        session_id: r.session_id,
        test_name: r.test_name,
        start_date: startDate,
        stream: canonicalStream(r.test_stream),
        course: r.test_course,
      });
    }

    const existing = studentMap.get(r.student_id) || {
      student_id: r.student_id,
      student_name: r.student_name || r.student_id,
      student_stream: r.student_stream,
      academic_level: r.student_academic_level,
      progression: [] as ProgressionEntry[],
    };
    existing.progression.push({
      session_id: r.session_id,
      academic_level: r.academic_level,
      marks_scored: toNumOrNull(r.marks_scored),
      max_marks_possible: toNumOrNull(r.max_marks_possible),
    });
    if (!existing.student_name && r.student_name) existing.student_name = r.student_name;
    if (!existing.student_stream && r.student_stream) existing.student_stream = r.student_stream;
    studentMap.set(r.student_id, existing);
  }

  const tests = [...testMap.values()].sort((a, b) =>
    a.start_date.localeCompare(b.start_date)
  );
  const sessionOrder = new Map(tests.map((t, idx) => [t.session_id, idx]));

  const students: CumulativeALRow[] = [];
  for (const v of studentMap.values()) {
    // Sort each student's progression by the global chronological order.
    v.progression.sort(
      (a, b) =>
        (sessionOrder.get(a.session_id) ?? 0) -
        (sessionOrder.get(b.session_id) ?? 0)
    );
    const canonical = canonicalStream(v.student_stream);
    students.push({
      student_id: v.student_id,
      student_name: v.student_name,
      stream: canonical ? streamDisplayLabel(canonical) : null,
      total_major_tests: v.progression.length,
      academic_level: v.academic_level,
      progression: v.progression,
    });
  }

  return { students, tests };
}

/** AL rank desc (unlevelled students last), then total tests desc, then name. */
function byLevelThenTests(a: CumulativeALRow, b: CumulativeALRow): number {
  const ar = alRank(a.academic_level);
  const br = alRank(b.academic_level);
  if (ar !== br) return br - ar;
  if (a.total_major_tests !== b.total_major_tests) return b.total_major_tests - a.total_major_tests;
  return a.student_name.localeCompare(b.student_name);
}

/** BigQuery's number-ish values as an integer; 0 when missing or not a number. */
function toInt(v: number | string | null | undefined): number {
  if (v == null) return 0;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

/**
 * One School's results on one test session in this academic year, narrowed to
 * a program and student stream when given: the WHERE conditions and their
 * params, shared by the session reads below so they cover the same students.
 */
function sessionResultsScope(
  udise: string,
  grade: number,
  sessionId: string,
  program?: ProgramFilter,
  stream?: string
): { params: Record<string, string | number>; where: string } {
  const { sql: programSql, params: programParams } = programFilterSql(program);
  const params: Record<string, string | number> = { udise, grade, sessionId, ...programParams };
  const conditions = [
    "student_school_udise_code = @udise",
    "student_grade = @grade",
    SESSION_PARTITION,
    "session_id = @sessionId",
    `academic_year = '${CURRENT_ACADEMIC_YEAR}'`,
  ];
  if (programSql) conditions.push(programSql.replace(/^AND\s+/, ""));
  if (stream) {
    params.stream = stream;
    conditions.push("LOWER(student_stream) = @stream");
  }
  return { params, where: conditions.join("\n      AND ") };
}

/**
 * Per-question class-wide aggregates for a single test.
 * Groups question-level fact rows by (chapter, question_id, position_index) and
 * computes attempt rate, accuracy, and correct/wrong/skipped counts across the
 * filtered student set.
 */
export async function getTestQuestionLevelData(
  udise: string,
  grade: number,
  sessionId: string,
  program?: ProgramFilter,
  stream?: string
): Promise<TestQuestionLevelRow[]> {
  const client = getBigQueryClient();
  const { params, where } = sessionResultsScope(udise, grade, sessionId, program, stream);

  const sql = `
    SELECT
      section AS subject,
      chapter_name,
      chapter_id,
      question_id,
      ANY_VALUE(question_position_index) AS position_index,
      COUNT(*) AS total_students,
      COUNTIF(is_answered = TRUE) AS attempted,
      COUNTIF(is_correct = 1) AS correct,
      COUNTIF(is_answered = TRUE AND is_correct = 0) AS wrong,
      COUNTIF(is_answered = FALSE) AS skipped
    FROM ${FACT_QUESTION_LEVEL_TABLE}
    WHERE ${where}
      AND question_id IS NOT NULL
      ${SUBMITTED_ONLY}
    GROUP BY section, chapter_name, chapter_id, question_id
    ORDER BY section, chapter_name, position_index
  `;

  interface RawRow {
    subject: string | null;
    chapter_name: string | null;
    chapter_id: string | null;
    question_id: string;
    position_index: number | string | null;
    total_students: number | string;
    attempted: number | string;
    correct: number | string;
    wrong: number | string;
    skipped: number | string;
  }

  const [rows] = await client.query({ query: sql, params });
  return (rows as RawRow[]).map((r) => {
    const total = toInt(r.total_students);
    const attempted = toInt(r.attempted);
    const correct = toInt(r.correct);
    return {
      subject: r.subject || "",
      chapter_name: r.chapter_name || "",
      chapter_id: r.chapter_id || null,
      question_id: r.question_id,
      position_index:
        r.position_index == null ? null : toInt(r.position_index),
      total_students: total,
      attempted,
      correct,
      wrong: toInt(r.wrong),
      skipped: toInt(r.skipped),
      attempt_rate: total > 0 ? Math.round((attempted / total) * 100) : 0,
      accuracy:
        attempted > 0 ? Math.round((correct / attempted) * 100) : 0,
    };
  });
}

/**
 * Per-(student, question) results for a single test — the grain behind the
 * Student Results → chapter → question drill-down. Returns ALL students in one
 * query (the table is clustered by session_id/enrollment_user_id, but a
 * single-student scan costs ~the same as the whole-session scan, so one
 * all-students query is far cheaper than one query per drilled-in student).
 * The caller fetches this once on first drill-in and filters client-side.
 */
export async function getStudentQuestionLevelData(
  udise: string,
  grade: number,
  sessionId: string,
  program?: ProgramFilter,
  stream?: string
): Promise<StudentQuestionRow[]> {
  const client = getBigQueryClient();
  const { params, where } = sessionResultsScope(udise, grade, sessionId, program, stream);

  const sql = `
    SELECT
      enrollment_user_id,
      section AS subject,
      chapter_name,
      chapter_id,
      question_id,
      ANY_VALUE(question_position_index) AS position_index,
      MAX(CAST(is_answered AS INT64)) AS is_answered,
      MAX(is_correct) AS is_correct,
      MAX(CAST(is_partially_correct AS INT64)) AS is_partially_correct
    FROM ${FACT_QUESTION_LEVEL_TABLE}
    WHERE ${where}
      AND question_id IS NOT NULL
      AND enrollment_user_id IS NOT NULL
    GROUP BY enrollment_user_id, section, chapter_name, chapter_id, question_id
    ORDER BY enrollment_user_id, section, chapter_name, position_index
  `;

  interface RawRow {
    enrollment_user_id: number | string | null;
    subject: string | null;
    chapter_name: string | null;
    chapter_id: string | null;
    question_id: string;
    position_index: number | string | null;
    is_answered: number | string | null;
    is_correct: number | string | null;
    is_partially_correct: number | string | null;
  }

  const [rows] = await client.query({ query: sql, params });
  return (rows as RawRow[]).map((r) => {
    const answered = toInt(r.is_answered) > 0;
    const correct = toInt(r.is_correct) === 1;
    // Partial marking (JEE Advanced multi-correct): answered, not fully correct,
    // but credited — its own bucket, not "wrong", matching the report's counts.
    const partial = toInt(r.is_partially_correct) === 1;
    const status: StudentQuestionRow["status"] = !answered
      ? "skipped"
      : correct
        ? "correct"
        : partial
          ? "partial"
          : "wrong";
    return {
      enrollment_user_id: String(r.enrollment_user_id ?? ""),
      chapter_id: r.chapter_id || null,
      chapter_name: r.chapter_name || "",
      question_id: r.question_id,
      position_index:
        r.position_index == null ? null : toInt(r.position_index),
      status,
    };
  });
}

export interface StudentTimeSpent {
  overall: number | null;
  bySection: Map<string, number | null>;
}

/**
 * Per-student, per-section time spent (seconds) on a single test, for the
 * JNV NVS deep dive's Time Spent column. The overall fact table carries
 * total_time_spent on the `overall` row and on each subject `section` row.
 * Filters mirror getStudentQuestionLevelData so the two reads cover the same
 * students; MAX collapses duplicate fact rows deterministically. Keyed by the
 * stringified enrollment_user_id, sections by lower-cased name.
 */
export async function getStudentTimeSpentData(
  udise: string,
  grade: number,
  sessionId: string,
  program?: ProgramFilter,
  stream?: string
): Promise<Map<string, StudentTimeSpent>> {
  const client = getBigQueryClient();
  const { params, where } = sessionResultsScope(udise, grade, sessionId, program, stream);

  const sql = `
    SELECT
      enrollment_user_id,
      LOWER(section) AS section,
      MAX(total_time_spent) AS total_time_spent
    FROM ${FACT_TABLE}
    WHERE ${where}
      AND enrollment_user_id IS NOT NULL
    GROUP BY enrollment_user_id, LOWER(section)
  `;

  interface RawRow {
    enrollment_user_id: number | string;
    section: string | null;
    total_time_spent: number | string | null;
  }

  const toSecondsOrNull = (v: number | string | null | undefined): number | null => {
    if (v == null) return null;
    const n = typeof v === "number" ? v : Number(v);
    return Number.isFinite(n) ? n : null;
  };

  const [rows] = await client.query({ query: sql, params });
  const result = new Map<string, StudentTimeSpent>();
  for (const r of rows as RawRow[]) {
    const id = String(r.enrollment_user_id);
    const entry = result.get(id) || { overall: null, bySection: new Map() };
    const section = (r.section || "").toLowerCase();
    const seconds = toSecondsOrNull(r.total_time_spent);
    if (section === "overall") entry.overall = seconds;
    else if (section) entry.bySection.set(section, seconds);
    result.set(id, entry);
  }
  return result;
}

/**
 * Whether a test session's results at a school belong to `program` and to no
 * other program.
 *
 * The Performance tab lists tests from this same fact table, filtered by
 * `student_program`, so this is the definition of "this test belongs to that
 * program" the UI already uses. A session with any row of another program at
 * the school counts as not belonging: its combined-report jobs were built from
 * a roster that may include that other program's Students. A session with no
 * rows at all (unknown to the warehouse) also counts as not belonging, so the
 * check fails closed. Null `student_program` rows are ignored.
 */
export async function isSessionOnlyForProgram(
  udise: string,
  sessionId: string,
  program: string
): Promise<boolean> {
  const client = getBigQueryClient();
  const sql = `
    SELECT
      COUNTIF(student_program = @program) AS in_program,
      COUNTIF(student_program != @program) AS other_program
    FROM ${FACT_TABLE}
    WHERE ${SESSION_PARTITION}
      AND student_school_udise_code = @udise
      AND session_id = @sessionId
  `;
  const [rows] = await client.query({
    query: sql,
    params: { udise, sessionId, program },
  });
  const row = (rows as { in_program: number | string; other_program: number | string }[])[0];
  if (!row) return false;
  return Number(row.in_program) > 0 && Number(row.other_program) === 0;
}

/**
 * Whether any JNV NVS student has a result row in this session at this School
 * (including non-monthly sessions such as practice, optional or mock tests).
 * Used to keep saved combined reports that may contain JNV NVS students away
 * from callers who hide JNV NVS (#607). Throws when the warehouse can't be read.
 */
export async function hasNvsStudentsInSession(udise: string, sessionId: string): Promise<boolean> {
  const [rows] = await getBigQueryClient().query({
    query: `
      SELECT 1 AS has_nvs
        FROM ${FACT_TABLE}
       WHERE ${SESSION_PARTITION}
         AND student_school_udise_code = @udise
         AND session_id = @sessionId
         AND student_program = @program
       LIMIT 1
    `,
    params: { udise, sessionId, program: PROGRAM_ID_TO_LABEL[PMU_PROGRAM_ID] },
    types: { udise: "STRING", sessionId: "STRING", program: "STRING" },
  });
  return (rows as unknown[]).length > 0;
}
