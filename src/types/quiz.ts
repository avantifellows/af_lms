// --- Batch Overview types ---

export interface TestTrendPoint {
  session_id: string;
  test_name: string;
  start_date: string;
  student_count: number;
  stream_student_count: number;
  // Students who submitted, in the test's stream when it has one (the
  // chapter-test card's and report's "appeared").
  appeared_count: number;
  test_format: string | null;
  test_stream: string | null;
  // Grade the test targets (test_grade in BQ), which can differ from the
  // student's grade — e.g. a grade-12 batch sitting an 11th-grade test. Null
  // when the source row has no test_grade. Drives the Test Grade filter.
  test_grade: number | null;
  // Subjects this test covers, derived from non-`overall` `section` values.
  // Empty for tests that have no per-subject breakdown.
  subjects: string[];
  // Per-student averages (0-100) over submitted attempts in the test's stream (the
  // chapter-test card's cohort, see appeared_count); null when none submitted.
  avg_attempt_rate: number | null;
  avg_accuracy: number | null;
  avg_score: number | null;
  // Mean overall marks over the same cohort, and the test's maximum marks.
  avg_marks: number | null;
  max_marks: number | null;
  cms_test_id: string | null;
  // Exam the test was set for (test_course): JEE Mains, NEET, …
  exam: string | null;
  // The CMS chapter of a new-CMS chapter test (physical centres); null otherwise.
  chapter: TestChapterInfo | null;
}

export interface TestChapterInfo {
  code: string | null;
  name: string | null;
  subject: string | null;
  // High | Medium | Low for the test's stream; null when untagged.
  priority: string | null;
}

export interface BatchSummary {
  tests_conducted: number;
  avg_participation: number;
}

export interface BatchOverviewData {
  summary: BatchSummary;
  tests: TestTrendPoint[];
  totalEnrolled: number | null;
  enrolledByStream: Record<string, number>;
  // Canonical (lowercase) stream keys available for this school + grade + program.
  streams: string[];
}

// --- Cumulative Academic Level (AL) types ---

// One major test in chronological order, used as a column in the progression
// matrix. `stream` is the canonical (lowercase) test_stream so the matrix can
// separate JEE (PCM/engineering) from NEET (PCB/medical) tests.
export interface ProgressionTest {
  session_id: string;
  test_name: string;
  start_date: string;
  stream: string | null;
  /** The warehouse's test_course ("JEE Mains", "NEET", "State CET" …). */
  course: string | null;
}

// AL the student earned on a specific major test. Only populated for tests
// the student appeared in; missing entries render as "—" in the matrix.
export interface ProgressionEntry {
  session_id: string;
  academic_level: string;
  marks_scored: number | null;
  max_marks_possible: number | null;
}

export interface CumulativeALRow {
  // The student's enrollment_user_id, as a string: a row key, not the business
  // Student ID. Every student has one; fk_student_id is NULL for a student who
  // has only an APAAR ID.
  student_id: string;
  student_name: string;
  stream: string | null;
  total_major_tests: number;
  // The student's canonical AL from dim_student.academic_level (dbt-computed:
  // mode of the last three major tests per stream; M3/B3 = not qualified).
  // Null when the warehouse has not levelled the student yet.
  academic_level: string | null;
  // Per-test AL points in chronological order. Useful when summarising trend
  // (most recent vs earliest) without consulting the test list.
  progression: ProgressionEntry[];
}

export interface CumulativeALData {
  students: CumulativeALRow[];
  // All major tests in chronological order — column headers for the matrix.
  tests: ProgressionTest[];
}

// --- Test Deep Dive types ---

export interface TestDeepDiveSummary {
  test_name: string;
  start_date: string;
  students_appeared: number;
  // Of those, how many submitted. Every figure below is computed over these only.
  students_submitted: number;
  avg_score: number;
  min_score: number;
  max_score: number;
  // Raw-mark counterparts to the percentages above, shown alongside them as
  // "SCORE (PCT%)". avg/min/max_marks are the achieved marks; total_marks is
  // the test's max (the shared denominator across all three).
  avg_marks: number;
  min_marks: number;
  max_marks: number;
  total_marks: number;
  avg_accuracy: number;
  avg_attempt_rate: number;
}

export interface SubjectAnalysisRow {
  subject: string;
  avg_score: number;
  avg_accuracy: number;
  avg_attempt_rate: number;
  total_questions: number;
}

export interface ChapterAnalysisRow {
  subject: string;
  chapter_name: string;
  // Stable join key shared with fact_student_test_results_question_level (BQ).
  // Populated by the v2 reports flow; null if upstream chapter_tagging lookup
  // missed and only a raw chapter_name was available.
  chapter_id: string | null;
  // Stream-keyed chapter priority (High/Medium/Low), resolved upstream by
  // etl-next. Null/absent when the chapter has no tag yet.
  priority: string | null;
  avg_score: number;
  // Raw-mark counterparts to avg_score, shown as "SCORE (PCT%)". avg_marks is
  // the class-average marks for the chapter; max_marks is the chapter's total.
  avg_marks: number;
  max_marks: number;
  accuracy: number;
  attempt_rate: number;
  questions: number;
  avg_time: number | null;
}

export interface StudentChapterScore {
  subject: string;
  chapter_name: string;
  // Stable join key to the per-student question rows (BQ chapter_id). Null when
  // the v2 chapter row had no chapter_id; the question drill-down then falls
  // back to matching on chapter_name.
  chapter_id: string | null;
  marks_scored: number;
  max_marks: number;
  accuracy: number;
  attempt_rate: number;
  total_questions: number;
}

export interface StudentSubjectScore {
  subject: string;
  percentage: number;
  marks_scored: number;
  max_marks: number;
  accuracy: number;
  attempt_rate: number;
  chapters?: StudentChapterScore[];
  // JNV NVS only, from BigQuery total_time_spent for this subject section.
  // Null when unknown; absent for other programs.
  time_spent_seconds?: number | null;
}

export interface StudentDeepDiveRow {
  student_name: string;
  // The v2 doc's user_id, which equals fact_student_test_results_question_level's
  // enrollment_user_id — the join key for the per-student question drill-down.
  // Null if the matched roster student had no usable id. Stringified for stable
  // client-side matching against the (INT64) BQ value.
  enrollment_user_id: string | null;
  gender: string | null;
  // Social category from the LMS Postgres roster (student.category), carried
  // through from the matched roster student — not from the report doc.
  category: string | null;
  // AL earned on *this* test, read straight off the report doc's
  // overall_performance (etl-next copies it there from BigQuery). Null where the
  // doc carries none — e.g. chapter tests, which have no AL — and the UI shows
  // "NA" rather than inventing a level.
  academic_level: string | null;
  // On-track signal for the same test: "Qualified" / "Not Qualified", also off
  // the report doc. Null when the doc has no status (no applicable cutoff).
  qualification_status: string | null;
  marks_scored: number;
  max_marks: number;
  percentage: number;
  accuracy: number;
  attempt_rate: number;
  subject_scores: StudentSubjectScore[];
  // False only when the report doc positively says the student never submitted.
  // Null for docs written before etl-next started carrying the flag, and where
  // the student has no test-level row upstream — unknown, so no badge.
  has_quiz_ended: boolean | null;
  // JNV NVS only, from BigQuery total_time_spent on the overall row. Null when
  // unknown; absent for other programs.
  time_spent_seconds?: number | null;
}

export interface TestDeepDiveData {
  summary: TestDeepDiveSummary;
  subjects: SubjectAnalysisRow[];
  chapters: ChapterAnalysisRow[];
  students: StudentDeepDiveRow[];
}

// --- Question-level types ---

// One row per question across the class for a given test.
export interface TestQuestionLevelRow {
  subject: string;
  chapter_name: string;
  chapter_id: string | null;
  question_id: string;
  position_index: number | null;
  total_students: number;
  attempted: number;
  correct: number;
  wrong: number;
  skipped: number;
  attempt_rate: number; // percentage 0-100
  accuracy: number; // percentage 0-100 (of attempters)
}

export interface TestQuestionLevelData {
  questions: TestQuestionLevelRow[];
}

// One row per (student, question) for a given test — the grain behind the
// Student Results → chapter → question drill-down. Sourced from BQ
// fact_student_test_results_question_level grouped by enrollment_user_id.
export interface StudentQuestionRow {
  enrollment_user_id: string;
  chapter_id: string | null;
  chapter_name: string;
  question_id: string;
  position_index: number | null;
  // "partial" = answered and credited under partial marking (JEE Advanced) —
  // neither fully correct nor wrong.
  status: "correct" | "partial" | "wrong" | "skipped";
}

export interface StudentQuestionLevelData {
  questions: StudentQuestionRow[];
}
