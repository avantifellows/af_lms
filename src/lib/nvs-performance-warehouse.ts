// Warehouse reads for the NVS Performance tab (#553, ADR 0016). Server-only
// (BigQuery). Every read is parameterised and bound to the program label
// "JNV NVS" and the year's quiz ids (`test_id` = `session.platform_id`); the
// year read is also bound to the School. Never: a submitted-only filter
// (opened-not-submitted attempts count), the `percentage` column (it floors
// negative scores to 0), or the `academic_year` column (the year's Papers
// come from the `session` rule, ADR 0014).
//
// Both reads are cached for 60 seconds per School (the year read) and set of
// quiz ids, so several viewers and Retry don't multiply warehouse queries.

import { createHash } from "node:crypto";

import { getBigQueryClient } from "@/lib/bigquery";
import { PMU_PROGRAM_ID, PROGRAM_ID_TO_LABEL } from "@/lib/constants";
import { ttlCache } from "@/lib/ttl-cache";
import type { NvsMeasures } from "@/types/nvs-performance";

const RESULTS_TABLE = "`avantifellows.production_dbt_final.fact_student_test_results_overall`";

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
function attemptedOf(row: YearRow): number | null {
  const parts = [row.num_correct, row.num_wrong, row.num_partially_correct].map(toNumber);
  if (parts.every((part) => part == null)) return null;
  return parts.reduce<number>((sum, part) => sum + (part ?? 0), 0);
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
    measures: {
      marks: toNumber(row.marks),
      maxMarks: toNumber(row.max_marks),
      correct: toNumber(row.num_correct),
      attempted: attemptedOf(row),
      questions: toNumber(row.questions),
      timeSpent: toNumber(row.time_spent),
    },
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
