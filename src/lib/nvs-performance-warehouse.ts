// Warehouse reads for the NVS Performance tab (#553, ADR 0016). Server-only
// (BigQuery). Every read is parameterised and bound to the program label
// "JNV NVS" and the year's (or a month's) quiz ids (`test_id` =
// `session.platform_id`); the School reads are also bound to the School. The
// two all-JNV reads (which quiz ids have results; each Paper's chapter names)
// return no student data, nor do the comparison reads of the nightly summary
// tables (bound to the year's quiz ids or months and the School's region), nor
// the merged-Paper comparison read (it pools every JNV's results on a Paper
// set up as several sessions in BigQuery and returns only sums and counts).
// Never: a submitted-only filter
// (opened-not-submitted attempts count), the `percentage` column (it floors
// negative scores to 0), or the `academic_year` column (the year's Papers
// come from the `session` rule, ADR 0014).
//
// Every read is cached for 60 seconds per School (the School reads) and set of
// quiz ids, so several viewers and Retry don't multiply warehouse queries.

import { getBigQueryClient } from "@/lib/bigquery";
import { PMU_PROGRAM_ID, PROGRAM_ID_TO_LABEL } from "@/lib/constants";
import type {
  NvsChapterNameInput,
  NvsChapterRowInput,
  NvsQuestionRowInput,
  NvsResultRowInput,
} from "@/lib/nvs-performance-rules";
import { ttlCache } from "@/lib/ttl-cache";
import type {
  NvsComparisonMonth,
  NvsComparisonPaper,
  NvsComparisons,
  NvsComparisonScope,
  NvsComparisonSubject,
  NvsMeasures,
} from "@/types/nvs-performance";

const RESULTS_TABLE = "`avantifellows.production_dbt_final.fact_student_test_results_overall`";
const CHAPTER_RESULTS_TABLE = "`avantifellows.production_dbt_final.fact_student_test_results_chapter_level`";
const QUESTION_RESULTS_TABLE = "`avantifellows.production_dbt_final.fact_student_test_results_question_level`";
// Nightly comparison summaries built in etl-next (avantifellows/etl-next#250).
const SUMMARY_OVERALL_TABLE = "`avantifellows.production_dbt_analytics.fact_nvs_test_results_summary_overall`";
const SUMMARY_MONTHLY_TABLE = "`avantifellows.production_dbt_analytics.fact_nvs_test_results_summary_monthly`";

/** The warehouse `student_program` of JNV NVS students. */
const NVS_PROGRAM_LABEL = PROGRAM_ID_TO_LABEL[PMU_PROGRAM_ID];

const CACHE_TTL_MS = 60 * 1000;
const sortedUnique = (ids: string[]) => [...new Set(ids)].sort();

/** One student × quiz × section row of the year read, with warehouse student metadata. */
export interface NvsResultRow extends NvsResultRowInput {
  /** From the warehouse's student columns, for a student not on the roster list. */
  name: string | null;
  grade: number | null;
  stream: string | null;
}

interface YearRow {
  user_id: string;
  quiz_id: string;
  section: string | null;
  marks: unknown;
  max_marks: unknown;
  num_correct: unknown;
  num_wrong: unknown;
  num_partially_correct: unknown;
  questions: unknown;
  time_spent: unknown;
  has_quiz_ended: boolean | null;
  name: string | null;
  grade: unknown;
  stream: string | null;
}

interface ChapterRow {
  user_id: string;
  quiz_id: string;
  section: string | null;
  chapter: string | null;
  marks: unknown;
  max_marks: unknown;
  num_correct: unknown;
  num_wrong: unknown;
  num_partially_correct: unknown;
  questions: unknown;
  has_quiz_ended: boolean | null;
  priority_engineering: string | null;
  priority_medical: string | null;
}

interface QuestionRow {
  user_id: string;
  quiz_id: string;
  section: string | null;
  chapter: string | null;
  question_id?: string | null;
  position: unknown;
  is_answered: boolean | null;
  is_correct: unknown;
  time_spent: unknown;
  has_quiz_ended: boolean | null;
}

interface SummaryPaperRow {
  quiz_id: string;
  section: string | null;
  scope_type: string;
  score_student_count: unknown;
  sum_score: unknown;
  accuracy_student_count: unknown;
  sum_accuracy: unknown;
  attempt_rate_student_count: unknown;
  sum_attempt_rate: unknown;
  time_student_count: unknown;
  sum_time_spent_seconds: unknown;
}

interface SummaryMonthRow {
  month: string;
  grade_type: string;
  test_grade: unknown;
  scope_type: string;
  attempted_student_count: unknown;
  enrolled_or_attempted_student_count: unknown;
}

/** A warehouse number (BigQuery may send NUMERIC as a string or object); null when missing or not a number. */
function toNumber(value: unknown): number | null {
  if (value == null) return null;
  const number = Number(typeof value === "object" ? String(value) : value);
  return Number.isFinite(number) ? number : null;
}

const textOrNull = (value: string | null | undefined) => value?.trim() || null;
const scopeOf = (value: string): NvsComparisonScope => (value === "region" ? "region" : "all");

/** Correct + wrong + partially correct; null when none of them is known. */
function attemptedOf(row: Pick<YearRow, "num_correct" | "num_wrong" | "num_partially_correct">): number | null {
  const parts = [row.num_correct, row.num_wrong, row.num_partially_correct].map(toNumber);
  if (parts.every((part) => part == null)) return null;
  return parts.reduce<number>((sum, part) => sum + (part ?? 0), 0);
}

/** A row's raw figures, with the time given. */
function measuresOf(
  row: Pick<YearRow, "marks" | "max_marks" | "num_correct" | "num_wrong" | "num_partially_correct" | "questions">,
  timeSpent: number | null,
): NvsMeasures {
  return {
    marks: toNumber(row.marks),
    maxMarks: toNumber(row.max_marks),
    correct: toNumber(row.num_correct),
    attempted: attemptedOf(row),
    questions: toNumber(row.questions),
    timeSpent,
  };
}

const cachedYear = ttlCache<NvsResultRow[]>(CACHE_TTL_MS);
const cachedAvailable = ttlCache<string[]>(CACHE_TTL_MS);
const cachedChapters = ttlCache<NvsChapterRowInput[]>(CACHE_TTL_MS);
const cachedQuestions = ttlCache<NvsQuestionRowInput[]>(CACHE_TTL_MS);
const cachedNames = ttlCache<NvsChapterNameInput[]>(CACHE_TTL_MS);
const cachedComparisons = ttlCache<NvsComparisons>(CACHE_TTL_MS);

/**
 * The School's JNV NVS results on the year's Papers: one row per student,
 * quiz id and section (`overall` and each subject), cached for 60 seconds per
 * School and set of quiz ids. Where the warehouse holds several rows for one
 * of these, a finished attempt, then the one with more time, is kept. Throws
 * when the warehouse can't be read.
 */
export function readSchoolYearResults(udise: string, quizIds: string[]): Promise<NvsResultRow[]> {
  const quizzes = sortedUnique(quizIds);
  if (quizzes.length === 0) return Promise.resolve([]);
  return cachedYear(JSON.stringify([udise, quizzes]), async () => {
    const [rows] = await getBigQueryClient().query({
      query: `
        SELECT CAST(enrollment_user_id AS STRING) AS user_id,
               CAST(test_id AS STRING) AS quiz_id,
               TRIM(section) AS section,
               marks_scored AS marks,
               max_marks_possible AS max_marks,
               num_correct,
               num_wrong,
               num_partially_correct,
               total_questions AS questions,
               total_time_spent AS time_spent,
               has_quiz_ended,
               student_full_name AS name,
               student_grade AS grade,
               student_stream AS stream
          FROM ${RESULTS_TABLE}
         WHERE student_school_udise_code = @udise
           AND student_program = @program
           AND CAST(test_id AS STRING) IN UNNEST(@quizIds)
           AND enrollment_user_id IS NOT NULL
           AND section IS NOT NULL
        QUALIFY ROW_NUMBER() OVER (
          PARTITION BY enrollment_user_id, CAST(test_id AS STRING), LOWER(TRIM(section))
          ORDER BY has_quiz_ended DESC NULLS LAST, total_time_spent DESC NULLS LAST
        ) = 1
      `,
      params: { udise, program: NVS_PROGRAM_LABEL, quizIds: quizzes },
      types: { udise: "STRING", program: "STRING", quizIds: ["STRING"] },
    });
    return (rows as YearRow[]).map((row) => ({
      userId: String(row.user_id),
      quizId: String(row.quiz_id),
      section: String(row.section ?? ""),
      submitted: row.has_quiz_ended ?? null,
      measures: measuresOf(row, toNumber(row.time_spent)),
      name: row.name?.trim() || null,
      grade: toNumber(row.grade),
      stream: row.stream ?? null,
    }));
  });
}

/**
 * Which of these quiz ids have any JNV NVS result row in the warehouse, at
 * any School, cached for 60 seconds per set of quiz ids. Throws when the
 * warehouse can't be read.
 */
export function readResultsAvailable(quizIds: string[]): Promise<string[]> {
  const quizzes = sortedUnique(quizIds);
  if (quizzes.length === 0) return Promise.resolve([]);
  return cachedAvailable(JSON.stringify(quizzes), async () => {
    const [rows] = await getBigQueryClient().query({
      query: `
        SELECT DISTINCT CAST(test_id AS STRING) AS quiz_id
          FROM ${RESULTS_TABLE}
         WHERE student_program = @program
           AND CAST(test_id AS STRING) IN UNNEST(@quizIds)
      `,
      params: { program: NVS_PROGRAM_LABEL, quizIds: quizzes },
      types: { program: "STRING", quizIds: ["STRING"] },
    });
    return (rows as { quiz_id: string }[]).map((row) => String(row.quiz_id));
  });
}

/**
 * The School's JNV NVS chapter results on a month's Papers: one row per
 * student, quiz id, subject and chapter, cached for 60 seconds per School and
 * set of quiz ids. Chapter priority is the curriculum's engineering / medical
 * priority (the chapter table has no generic `priority` column). Throws when
 * the warehouse can't be read.
 */
export function readSchoolChapterResults(udise: string, quizIds: string[]): Promise<NvsChapterRowInput[]> {
  const quizzes = sortedUnique(quizIds);
  if (quizzes.length === 0) return Promise.resolve([]);
  return cachedChapters(JSON.stringify([udise, quizzes]), async () => {
    const [rows] = await getBigQueryClient().query({
      query: `
        SELECT CAST(c.enrollment_user_id AS STRING) AS user_id,
               CAST(c.test_id AS STRING) AS quiz_id,
               TRIM(c.section) AS section,
               TRIM(c.chapter_name) AS chapter,
               c.marks_scored AS marks,
               c.max_marks_possible AS max_marks,
               c.num_correct,
               c.num_wrong,
               c.num_partially_correct,
               c.total_questions AS questions,
               c.has_quiz_ended,
               c.priority_engineering,
               c.priority_medical
          FROM ${CHAPTER_RESULTS_TABLE} c
         WHERE c.student_school_udise_code = @udise
           AND c.student_program = @program
           AND CAST(c.test_id AS STRING) IN UNNEST(@quizIds)
           AND c.enrollment_user_id IS NOT NULL
           AND c.section IS NOT NULL
           AND c.chapter_name IS NOT NULL
        QUALIFY ROW_NUMBER() OVER (
          PARTITION BY c.enrollment_user_id, CAST(c.test_id AS STRING), LOWER(TRIM(c.section)), LOWER(TRIM(c.chapter_name))
          ORDER BY c.has_quiz_ended DESC NULLS LAST, c.marks_scored DESC NULLS LAST
        ) = 1
      `,
      params: { udise, program: NVS_PROGRAM_LABEL, quizIds: quizzes },
      types: { udise: "STRING", program: "STRING", quizIds: ["STRING"] },
    });
    return (rows as ChapterRow[]).map((row) => ({
      userId: String(row.user_id),
      quizId: String(row.quiz_id),
      section: String(row.section ?? ""),
      chapter: String(row.chapter ?? ""),
      submitted: row.has_quiz_ended ?? null,
      measures: measuresOf(row, null),
      priority: { engineering: textOrNull(row.priority_engineering), medical: textOrNull(row.priority_medical) },
    }));
  });
}

/**
 * The chapter names of these quiz ids' sections over every JNV NVS student
 * (not one School): what decides whether a Paper has a chapter level (PF-D0).
 * Names only, no student data, cached for 60 seconds per set of quiz ids.
 * Throws when the warehouse can't be read.
 */
export function readChapterNames(quizIds: string[]): Promise<NvsChapterNameInput[]> {
  const quizzes = sortedUnique(quizIds);
  if (quizzes.length === 0) return Promise.resolve([]);
  return cachedNames(JSON.stringify(quizzes), async () => {
    const [rows] = await getBigQueryClient().query({
      query: `
        SELECT DISTINCT CAST(test_id AS STRING) AS quiz_id,
               TRIM(section) AS section,
               TRIM(chapter_name) AS chapter
          FROM ${CHAPTER_RESULTS_TABLE}
         WHERE student_program = @program
           AND CAST(test_id AS STRING) IN UNNEST(@quizIds)
           AND section IS NOT NULL
           AND chapter_name IS NOT NULL
      `,
      params: { program: NVS_PROGRAM_LABEL, quizIds: quizzes },
      types: { program: "STRING", quizIds: ["STRING"] },
    });
    return (rows as { quiz_id: string; section: string | null; chapter: string | null }[]).map((row) => ({
      quizId: String(row.quiz_id),
      section: String(row.section ?? ""),
      chapter: String(row.chapter ?? ""),
    }));
  });
}

/**
 * The School's JNV NVS answers on a month's Papers: one row per student, quiz
 * id and question, cached for 60 seconds per School, set of quiz ids and
 * session keys. When `sessionKeys` (`session.session_id`) are provided for the
 * month's sessions, the query also filters on `hashed_session_id` (the table's
 * range-partition column, `MOD(ABS(FARM_FINGERPRINT(session_id)), 4000) + 1`)
 * using explicit constant expressions per session id (a `SELECT ... FROM UNNEST`
 * subquery prevents BigQuery static partition pruning) and `session_id`
 * (cluster column) so BigQuery prunes partitions instead of scanning the full
 * question table. Throws when the warehouse can't be read.
 */
export function readSchoolQuestionResults(
  udise: string,
  quizIds: string[],
  sessionKeys: string[] = [],
): Promise<NvsQuestionRowInput[]> {
  const quizzes = sortedUnique(quizIds);
  if (quizzes.length === 0) return Promise.resolve([]);
  const sessions = sortedUnique(sessionKeys.map((key) => key.trim()).filter(Boolean));
  const params: Record<string, string | string[]> = {
    udise,
    program: NVS_PROGRAM_LABEL,
    quizIds: quizzes,
  };
  const types: Record<string, string | string[]> = {
    udise: "STRING",
    program: "STRING",
    quizIds: ["STRING"],
  };
  let sessionFilter = "";
  if (sessions.length > 0) {
    const partitionExprs = sessions.map((sessionId, index) => {
      const paramName = `s${index}`;
      params[paramName] = sessionId;
      types[paramName] = "STRING";
      return `MOD(ABS(FARM_FINGERPRINT(@${paramName})), 4000) + 1`;
    });
    params.sessionIds = sessions;
    types.sessionIds = ["STRING"];
    sessionFilter = `
           AND hashed_session_id IN (${partitionExprs.join(", ")})
           AND session_id IN UNNEST(@sessionIds)`;
  }
  return cachedQuestions(JSON.stringify([udise, quizzes, sessions]), async () => {
    const [rows] = await getBigQueryClient().query({
      query: `
        SELECT CAST(enrollment_user_id AS STRING) AS user_id,
               CAST(test_id AS STRING) AS quiz_id,
               TRIM(section) AS section,
               TRIM(chapter_name) AS chapter,
               question_id,
               question_position_index AS position,
               is_answered,
               is_correct,
               time_spent,
               has_quiz_ended
          FROM ${QUESTION_RESULTS_TABLE}
         WHERE student_school_udise_code = @udise
           AND student_program = @program
           AND CAST(test_id AS STRING) IN UNNEST(@quizIds)${sessionFilter}
           AND enrollment_user_id IS NOT NULL
           AND question_id IS NOT NULL
        QUALIFY ROW_NUMBER() OVER (
          PARTITION BY enrollment_user_id, CAST(test_id AS STRING), question_id
          ORDER BY has_quiz_ended DESC NULLS LAST, time_spent DESC NULLS LAST
        ) = 1
      `,
      params,
      types,
    });
    return (rows as QuestionRow[]).map((row) => ({
      userId: String(row.user_id),
      quizId: String(row.quiz_id),
      section: String(row.section ?? ""),
      chapter: textOrNull(row.chapter),
      questionId: row.question_id == null ? null : String(row.question_id),
      position: toNumber(row.position),
      answered: row.is_answered === true,
      correct: toNumber(row.is_correct) === 1,
      timeSpent: toNumber(row.time_spent),
      submitted: row.has_quiz_ended ?? null,
    }));
  });
}

/** Summary rows (overall and subject sections) as the comparison figures. */
function comparisonRowsFrom(rows: SummaryPaperRow[]): { papers: NvsComparisonPaper[]; subjects: NvsComparisonSubject[] } {
  const isOverallSection = (row: SummaryPaperRow) => String(row.section ?? "").trim().toLowerCase() === "overall";
  const subjects = rows
    .filter((row) => !isOverallSection(row))
    .map((row) => ({
      quizId: String(row.quiz_id),
      scope: scopeOf(row.scope_type),
      subject: String(row.section ?? "").trim(),
      scoreStudentCount: toNumber(row.score_student_count) ?? 0,
      sumScore: toNumber(row.sum_score) ?? 0,
    }));
  const papers = rows.filter(isOverallSection).map((row) => ({
    quizId: String(row.quiz_id),
    scope: scopeOf(row.scope_type),
    scoreStudentCount: toNumber(row.score_student_count) ?? 0,
    sumScore: toNumber(row.sum_score) ?? 0,
    accuracyStudentCount: toNumber(row.accuracy_student_count) ?? 0,
    sumAccuracy: toNumber(row.sum_accuracy) ?? 0,
    attemptRateStudentCount: toNumber(row.attempt_rate_student_count) ?? 0,
    sumAttemptRate: toNumber(row.sum_attempt_rate) ?? 0,
    timeStudentCount: toNumber(row.time_student_count) ?? 0,
    sumTimeSpentSeconds: toNumber(row.sum_time_spent_seconds) ?? 0,
  }));
  return { papers, subjects };
}

/**
 * Each quiz id's pooled sums for every JNV and for the School's region (none
 * when the region is null): the overall section's (tiles and charts) and
 * each subject section's score (Subjects weak again and again, #598).
 * Only for quiz ids that are a Paper on their own: the summary is one row per
 * quiz id, so it would count a student who opened two sessions of a merged
 * Paper twice (see `readMergedPapers`).
 */
async function readSummaryPapers(
  quizIds: string[],
  region: string | null,
): Promise<{ papers: NvsComparisonPaper[]; subjects: NvsComparisonSubject[] }> {
  if (quizIds.length === 0) return { papers: [], subjects: [] };
  const [rows] = await getBigQueryClient().query({
    query: `
      SELECT CAST(test_id AS STRING) AS quiz_id,
             TRIM(section) AS section,
             scope_type,
             score_student_count,
             sum_score,
             accuracy_student_count,
             sum_accuracy,
             attempt_rate_student_count,
             sum_attempt_rate,
             time_student_count,
             sum_time_spent_seconds
        FROM ${SUMMARY_OVERALL_TABLE}
       WHERE CAST(test_id AS STRING) IN UNNEST(@quizIds)
         AND section IS NOT NULL
         AND (scope_type = 'all' OR (scope_type = 'region' AND region = @region))
    `,
    params: { quizIds, region },
    types: { quizIds: ["STRING"], region: "STRING" },
  });
  return comparisonRowsFrom(rows as SummaryPaperRow[]);
}

/**
 * The pooled sums of Papers set up as several sessions (a "merged" Paper: one
 * group of quiz ids each, in session order, earliest first), for every JNV and
 * for the School's region, each student counted once per Paper as on the
 * School's own tiles (`countedOnceAttempt`): the submitted session, else the
 * later one. One row per Paper × section × scope, keyed under the Paper's
 * first quiz id. Same students, tests and formulas as the nightly summary
 * (etl-next `fact_nvs_test_results_summary_overall`), read from the fact
 * table because the summary can't dedupe across quiz ids.
 */
async function readMergedPapers(
  groups: string[][],
  region: string | null,
): Promise<{ papers: NvsComparisonPaper[]; subjects: NvsComparisonSubject[] }> {
  if (groups.length === 0) return { papers: [], subjects: [] };
  // Parallel arrays: each merged session's quiz id, its Paper (the group's first quiz id) and its place in the Paper.
  const quizIds = groups.flat();
  const paperIds = groups.flatMap((group) => group.map(() => group[0]));
  const sessionOrder = groups.flatMap((group) => group.map((_, index) => index));
  const [rows] = await getBigQueryClient().query({
    query: `
      WITH merged_sessions AS (
        SELECT quiz_id, @paperIds[OFFSET(i)] AS paper_id, @sessionOrder[OFFSET(i)] AS session_order
          FROM UNNEST(@quizIds) AS quiz_id WITH OFFSET i
      ),
      results AS (
        SELECT m.paper_id,
               m.quiz_id,
               m.session_order,
               r.enrollment_user_id,
               TRIM(r.section) AS section,
               r.student_school_region,
               r.session_id,
               r.start_quiz_time,
               r.has_quiz_ended,
               r.marks_scored,
               r.max_marks_possible,
               r.num_correct,
               r.num_wrong,
               r.num_partially_correct,
               r.total_questions,
               r.total_time_spent
          FROM ${RESULTS_TABLE} r
          JOIN merged_sessions m ON m.quiz_id = CAST(r.test_id AS STRING)
         WHERE r.student_program = @program
           AND CAST(r.test_id AS STRING) IN UNNEST(@quizIds)
           AND r.test_purpose = 'system_wide_mandated'
           AND r.test_auth_group = 'EnableStudents'
           AND r.test_grade IN (11, 12)
           AND r.enrollment_user_id IS NOT NULL
           AND r.section IS NOT NULL
      ),
      -- Each student's counted-once session of each Paper: the submitted one, else the later session.
      session_attempts AS (
        SELECT paper_id, enrollment_user_id, quiz_id, session_order, LOGICAL_OR(has_quiz_ended IS TRUE) AS submitted
          FROM results
         GROUP BY paper_id, enrollment_user_id, quiz_id, session_order
      ),
      counted AS (
        SELECT paper_id, enrollment_user_id, quiz_id
          FROM session_attempts
         WHERE TRUE
        QUALIFY ROW_NUMBER() OVER (
          PARTITION BY paper_id, enrollment_user_id
          ORDER BY submitted DESC, session_order DESC
        ) = 1
      ),
      -- One row per student × Paper × section, with the summary's own formulas.
      student_values AS (
        SELECT r.paper_id,
               r.section,
               r.student_school_region,
               IF(r.max_marks_possible > 0, r.marks_scored / r.max_marks_possible, NULL) AS score,
               SAFE_DIVIDE(r.num_correct, NULLIF(r.num_correct + r.num_wrong + r.num_partially_correct, 0)) AS accuracy,
               SAFE_DIVIDE(r.num_correct + r.num_wrong + r.num_partially_correct, NULLIF(r.total_questions, 0)) AS attempt_rate,
               r.total_time_spent
          FROM results r
          JOIN counted c
            ON c.paper_id = r.paper_id
           AND c.enrollment_user_id = r.enrollment_user_id
           AND c.quiz_id = r.quiz_id
         WHERE TRUE
        QUALIFY ROW_NUMBER() OVER (
          PARTITION BY r.paper_id, r.enrollment_user_id, r.section
          ORDER BY r.has_quiz_ended DESC NULLS LAST, r.start_quiz_time DESC NULLS LAST, r.session_id DESC
        ) = 1
      )
      SELECT v.paper_id AS quiz_id,
             v.section,
             scope_type,
             COUNT(v.score) AS score_student_count,
             COALESCE(SUM(v.score), 0) AS sum_score,
             COUNT(v.accuracy) AS accuracy_student_count,
             COALESCE(SUM(v.accuracy), 0) AS sum_accuracy,
             COUNT(v.attempt_rate) AS attempt_rate_student_count,
             COALESCE(SUM(v.attempt_rate), 0) AS sum_attempt_rate,
             COUNT(v.total_time_spent) AS time_student_count,
             COALESCE(SUM(v.total_time_spent), 0) AS sum_time_spent_seconds
        FROM student_values v
       CROSS JOIN UNNEST(['all', 'region']) AS scope_type
       WHERE scope_type = 'all' OR v.student_school_region = @region
       GROUP BY v.paper_id, v.section, scope_type
    `,
    params: { program: NVS_PROGRAM_LABEL, quizIds, paperIds, sessionOrder, region },
    types: { program: "STRING", quizIds: ["STRING"], paperIds: ["STRING"], sessionOrder: ["INT64"], region: "STRING" },
  });
  return comparisonRowsFrom(rows as SummaryPaperRow[]);
}

/**
 * Each month's attempted and enrolled-or-attempted students (per grade and
 * both grades) for every JNV and for the School's region. Months are `YYYY-MM`.
 */
async function readSummaryMonths(months: string[], region: string | null): Promise<NvsComparisonMonth[]> {
  const [rows] = await getBigQueryClient().query({
    query: `
      SELECT FORMAT_DATE('%Y-%m', test_month) AS month,
             grade_type,
             test_grade,
             scope_type,
             attempted_student_count,
             enrolled_or_attempted_student_count
        FROM ${SUMMARY_MONTHLY_TABLE}
       WHERE FORMAT_DATE('%Y-%m', test_month) IN UNNEST(@months)
         AND (scope_type = 'all' OR (scope_type = 'region' AND region = @region))
    `,
    params: { months, region },
    types: { months: ["STRING"], region: "STRING" },
  });
  return (rows as SummaryMonthRow[]).map((row) => ({
    month: String(row.month),
    grade: row.grade_type === "grade" ? toNumber(row.test_grade) : null,
    scope: scopeOf(row.scope_type),
    attemptedStudentCount: toNumber(row.attempted_student_count) ?? 0,
    enrolledOrAttemptedStudentCount: toNumber(row.enrolled_or_attempted_student_count),
  }));
}

/**
 * Each merged Paper's quiz ids (unique, in session order), keeping only
 * groups with two or more distinct quiz ids, ordered for a stable cache key.
 * A quiz id already claimed by an earlier group is dropped from later ones.
 */
function mergedGroupsOf(groups: string[][]): string[][] {
  const claimed = new Set<string>();
  const result: string[][] = [];
  for (const group of groups) {
    const ids = [...new Set(group)].filter((id) => !claimed.has(id));
    if (ids.length < 2) continue;
    ids.forEach((id) => claimed.add(id));
    result.push(ids);
  }
  return result.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/**
 * The all-JNV and School-region comparison figures (#597, ADR 0016) for the
 * year's quiz ids and months, cached for 60 seconds per region, set of ids and
 * merged Papers. `mergedPapers` lists each Paper set up as several sessions
 * (its quiz ids in session order): those are pooled from the fact table with
 * each student counted once per Paper, keyed under the Paper's first quiz id,
 * and left out of the per-quiz-id summary read. Every other quiz id reads the
 * nightly summary as is. Throws when a table can't be read (the caller
 * decides what the tab shows).
 */
export function readComparisons(
  quizIds: string[],
  months: string[],
  region: string | null,
  mergedPapers: string[][] = [],
): Promise<NvsComparisons> {
  const quizzes = sortedUnique(quizIds);
  const monthList = sortedUnique(months);
  if (quizzes.length === 0) return Promise.resolve({ papers: [], months: [], subjects: [] });
  const year = new Set(quizzes);
  const merged = mergedGroupsOf(mergedPapers.map((group) => group.filter((id) => year.has(id))));
  const inMerged = new Set(merged.flat());
  const single = quizzes.filter((id) => !inMerged.has(id));
  return cachedComparisons(JSON.stringify([region, single, merged, monthList]), async () => {
    const [summary, mergedRows, monthRows] = await Promise.all([
      readSummaryPapers(single, region),
      readMergedPapers(merged, region),
      readSummaryMonths(monthList, region),
    ]);
    return {
      papers: [...summary.papers, ...mergedRows.papers],
      months: monthRows,
      subjects: [...summary.subjects, ...mergedRows.subjects],
    };
  });
}
