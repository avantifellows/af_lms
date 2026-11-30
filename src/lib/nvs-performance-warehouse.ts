// Warehouse reads for the NVS Performance tab (#553, ADR 0016). Server-only
// (BigQuery). Every read is parameterised and bound to the program label
// "JNV NVS" and the year's (or a month's) quiz ids (`test_id` =
// `session.platform_id`); the School reads are also bound to the School. The
// two all-JNV reads (which quiz ids have results; each Paper's chapter names)
// return no student data.
// Never: a submitted-only filter
// (opened-not-submitted attempts count), the `percentage` column (it floors
// negative scores to 0), or the `academic_year` column (the year's Papers
// come from the `session` rule, ADR 0014).
//
// Every read is cached for 60 seconds per School (the School reads) and set of
// quiz ids, so several viewers and Retry don't multiply warehouse queries.

import { createHash } from "node:crypto";

import { getBigQueryClient } from "@/lib/bigquery";
import { PMU_PROGRAM_ID, PROGRAM_ID_TO_LABEL } from "@/lib/constants";
import { ttlCache } from "@/lib/ttl-cache";
import type { NvsChapterPriority, NvsMeasures } from "@/types/nvs-performance";

const RESULTS_TABLE = "`avantifellows.production_dbt_final.fact_student_test_results_overall`";
const CHAPTER_RESULTS_TABLE = "`avantifellows.production_dbt_final.fact_student_test_results_chapter_level`";
const QUESTION_RESULTS_TABLE = "`avantifellows.production_dbt_final.fact_student_test_results_question_level`";

/** The warehouse `student_program` of JNV NVS students. */
const NVS_PROGRAM_LABEL = PROGRAM_ID_TO_LABEL[PMU_PROGRAM_ID];

/** One student × quiz × section row of the year read. */
export interface NvsResultRow {
  userId: string;
  quizId: string;
  /** `overall`, or the subject as the warehouse names it. */
  section: string;
  /** `has_quiz_ended`: null when the warehouse does not know. */
  submitted: boolean | null;
  measures: NvsMeasures;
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

/** A warehouse number (BigQuery may send NUMERIC as a string or object); null when missing or not a number. */
function toNumber(value: unknown): number | null {
  if (value == null) return null;
  const number = Number(typeof value === "object" ? String(value) : value);
  return Number.isFinite(number) ? number : null;
}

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

/**
 * The School's JNV NVS results on the year's Papers: one row per student,
 * quiz id and section (`overall` and each subject). Where the warehouse holds
 * several rows for one of these, a finished attempt, then the one with more
 * time, is kept. Throws when the warehouse can't be read.
 */
async function readYear(udise: string, quizIds: string[]): Promise<NvsResultRow[]> {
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
    params: { udise, program: NVS_PROGRAM_LABEL, quizIds },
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
}

/**
 * Which of these quiz ids have any JNV NVS result row in the warehouse, at
 * any School. Throws when the warehouse can't be read.
 */
async function readQuizIdsWithResults(quizIds: string[]): Promise<string[]> {
  const [rows] = await getBigQueryClient().query({
    query: `
      SELECT DISTINCT CAST(test_id AS STRING) AS quiz_id
        FROM ${RESULTS_TABLE}
       WHERE student_program = @program
         AND CAST(test_id AS STRING) IN UNNEST(@quizIds)
    `,
    params: { program: NVS_PROGRAM_LABEL, quizIds },
    types: { program: "STRING", quizIds: ["STRING"] },
  });
  return (rows as { quiz_id: string }[]).map((row) => String(row.quiz_id));
}

const cachedYear = ttlCache<NvsResultRow[]>(60 * 1000);
const cachedAvailable = ttlCache<string[]>(60 * 1000);

const sortedUnique = (ids: string[]) => [...new Set(ids)].sort();
const digest = (ids: string[]) => createHash("sha256").update(JSON.stringify(ids)).digest("hex");

/** The School's year of results, cached for 60 seconds per School and set of quiz ids. */
export function readSchoolYearResults(udise: string, quizIds: string[]): Promise<NvsResultRow[]> {
  const quizzes = sortedUnique(quizIds);
  if (quizzes.length === 0) return Promise.resolve([]);
  return cachedYear(`${udise}:${digest(quizzes)}`, () => readYear(udise, quizzes));
}

/** The quiz ids with results anywhere, cached for 60 seconds per set of quiz ids. */
export function readResultsAvailable(quizIds: string[]): Promise<string[]> {
  const quizzes = sortedUnique(quizIds);
  if (quizzes.length === 0) return Promise.resolve([]);
  return cachedAvailable(digest(quizzes), () => readQuizIdsWithResults(quizzes));
}

/** One student × quiz × subject × chapter row of the month's chapter read. */
export interface NvsChapterRow {
  userId: string;
  quizId: string;
  section: string;
  chapter: string;
  /** `has_quiz_ended`: null when the warehouse does not know. */
  submitted: boolean | null;
  /** `timeSpent` is always null here: the chapter table carries no time; it comes from the questions. */
  measures: NvsMeasures;
  priority: NvsChapterPriority;
}

/** One distinct quiz × section × chapter name, over every JNV NVS student. */
export interface NvsChapterNameRow {
  quizId: string;
  section: string;
  chapter: string;
}

/** One student × quiz × question row of the month's question read. */
export interface NvsQuestionRow {
  userId: string;
  quizId: string;
  section: string;
  chapter: string | null;
  questionId: string | null;
  /** 0-based place of the question in the paper; null when unknown. */
  position: number | null;
  answered: boolean;
  correct: boolean;
  /** Seconds; null when unknown. */
  timeSpent: number | null;
  submitted: boolean | null;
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

const textOrNull = (value: string | null | undefined) => value?.trim() || null;

/**
 * The School's JNV NVS chapter results on a month's Papers: one row per
 * student, quiz id, subject and chapter. Chapter priority is the curriculum's
 * engineering / medical priority (the chapter table has no generic `priority`
 * column). Throws when the warehouse can't be read.
 */
async function readChapters(udise: string, quizIds: string[]): Promise<NvsChapterRow[]> {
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
    `,
    params: { udise, program: NVS_PROGRAM_LABEL, quizIds },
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
}

/**
 * The chapter names of these quiz ids' sections over every JNV NVS student
 * (not one School): what decides whether a Paper has a chapter level (PF-D0).
 * Names only, no student data. Throws when the warehouse can't be read.
 */
async function readNames(quizIds: string[]): Promise<NvsChapterNameRow[]> {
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
    params: { program: NVS_PROGRAM_LABEL, quizIds },
    types: { program: "STRING", quizIds: ["STRING"] },
  });
  return (rows as { quiz_id: string; section: string | null; chapter: string | null }[]).map((row) => ({
    quizId: String(row.quiz_id),
    section: String(row.section ?? ""),
    chapter: String(row.chapter ?? ""),
  }));
}

/**
 * The School's JNV NVS answers on a month's Papers: one row per student, quiz
 * id and question. Throws when the warehouse can't be read.
 */
async function readQuestions(udise: string, quizIds: string[]): Promise<NvsQuestionRow[]> {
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
         AND CAST(test_id AS STRING) IN UNNEST(@quizIds)
         AND enrollment_user_id IS NOT NULL
         AND question_id IS NOT NULL
    `,
    params: { udise, program: NVS_PROGRAM_LABEL, quizIds },
    types: { udise: "STRING", program: "STRING", quizIds: ["STRING"] },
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
}

const cachedChapters = ttlCache<NvsChapterRow[]>(60 * 1000);
const cachedQuestions = ttlCache<NvsQuestionRow[]>(60 * 1000);
const cachedNames = ttlCache<NvsChapterNameRow[]>(60 * 1000);

/** The chapter names of these quiz ids over every JNV, cached for 60 seconds per set of quiz ids. */
export function readChapterNames(quizIds: string[]): Promise<NvsChapterNameRow[]> {
  const quizzes = sortedUnique(quizIds);
  if (quizzes.length === 0) return Promise.resolve([]);
  return cachedNames(digest(quizzes), () => readNames(quizzes));
}

/** The School's chapter results on these quiz ids, cached for 60 seconds per School and set of quiz ids. */
export function readSchoolChapterResults(udise: string, quizIds: string[]): Promise<NvsChapterRow[]> {
  const quizzes = sortedUnique(quizIds);
  if (quizzes.length === 0) return Promise.resolve([]);
  return cachedChapters(`${udise}:${digest(quizzes)}`, () => readChapters(udise, quizzes));
}

/** The School's answers on these quiz ids, cached for 60 seconds per School and set of quiz ids. */
export function readSchoolQuestionResults(udise: string, quizIds: string[]): Promise<NvsQuestionRow[]> {
  const quizzes = sortedUnique(quizIds);
  if (quizzes.length === 0) return Promise.resolve([]);
  return cachedQuestions(`${udise}:${digest(quizzes)}`, () => readQuestions(udise, quizzes));
}
