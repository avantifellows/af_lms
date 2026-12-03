// NVS Performance tab (#553): the Paper catalogue shapes the server reader,
// the Paper Series rule and (later) the routes and components share.
// Dependency-free and client-safe.

/**
 * One `session` row of an NVS Monthly Test Paper, as the server reader
 * (`readNvsPapers()` in `src/lib/test-set-list.ts`) returns it.
 */
export interface NvsPaperSession {
  /** `session.platform_id`, trimmed: the quiz id the warehouse joins on. */
  quizId: string;
  /** `session.id`. */
  sessionId: string;
  /**
   * `session.session_id`: the key the combined student reports routes (and
   * the warehouse `session_id`) use; null when not recorded.
   */
  sessionKey: string | null;
  /** `session.name` as stored. */
  name: string;
  /** `session.meta_data.grade`: 11 or 12. */
  grade: number;
  /** IST calendar month the session starts in, `YYYY-MM`. */
  month: string;
  /** Opening time (UTC ISO), or null when missing or unreadable. */
  opensAt: string | null;
  /** Closing time (UTC ISO), or null when missing or unreadable. */
  closesAt: string | null;
  /** The CMS test the session was made from, or null when not recorded. */
  cmsTestId: string | null;
}

/** One session inside a Paper. */
export interface PaperSession {
  quizId: string;
  sessionId: string;
  /** `session.session_id`: the key the combined student reports routes take; null when not recorded. */
  sessionKey: string | null;
  name: string;
  cmsTestId: string | null;
}

/**
 * One Paper: the sessions of one month with the same grade and label (normally
 * one session). Its sessions are in start-time order, earliest first.
 */
export interface Paper {
  /** `<month>/<series key>`, unique in the catalogue. */
  key: string;
  /** IST calendar month, `YYYY-MM`. */
  month: string;
  seriesKey: string;
  /** "Grade 12 · JEE". */
  seriesLabel: string;
  grade: number;
  sessions: PaperSession[];
  /** Earliest opening of its sessions (UTC ISO), or null when none is known. */
  opensAt: string | null;
  /** Latest closing of its sessions (UTC ISO), or null when none is known. */
  closesAt: string | null;
}

/** The same Paper across Monthly Tests: one grade and one label. */
export interface PaperSeries {
  key: string;
  grade: number;
  /** The label, such as "JEE"; for a name that is not read, the name itself. */
  label: string;
  /** Its Papers, oldest month first. */
  papers: Paper[];
}

/** The year's Papers (oldest month first) and Paper Series. */
export interface PaperCatalogue {
  papers: Paper[];
  series: PaperSeries[];
}

/**
 * Whether a Paper's results can be read: `results` (students at this School
 * opened it), `no_attempts` (results exist elsewhere and nobody here opened
 * it), `closed_no_results` (it closed more than two days ago with no result
 * anywhere: shown in By paper like `no_attempts`, but never counted as held),
 * `awaiting_results` (no result row in the warehouse yet; results land some
 * hours after a Paper closes).
 */
export type NvsPaperStatus = "results" | "awaiting_results" | "no_attempts" | "closed_no_results";

/** A Paper of the year with its status at this School. */
export interface NvsPerformancePaper extends Paper {
  status: NvsPaperStatus;
}

/** The five Exam Preparing For values (the Test Attendance normaliser's). */
export type NvsExamPreparingFor = "Engineering" | "Medical" | "CLAT" | "CA" | "NDA";

/** A student the tab can show. Nothing else about the student is sent. */
export interface NvsPerformanceStudent {
  /** LMS user id (warehouse `enrollment_user_id`), as a string. */
  userId: string;
  name: string;
  studentId: string | null;
  grade: number;
  examPreparingFor: NvsExamPreparingFor | null;
}

/**
 * One section's raw figures from the warehouse; null when unknown.
 * `attempted` = correct + wrong + partially correct questions; `questions` =
 * questions on the paper (or the subject); `timeSpent` in seconds.
 */
export interface NvsMeasures {
  marks: number | null;
  maxMarks: number | null;
  correct: number | null;
  attempted: number | null;
  questions: number | null;
  timeSpent: number | null;
}

export interface NvsSubjectResult extends NvsMeasures {
  subject: string;
}

/**
 * One student's result on one Paper: the counted-once attempt (the submitted
 * one; else the later session's). Opened-not-submitted results are included.
 */
export interface NvsPaperResult {
  userId: string;
  paperKey: string;
  /** The quiz id of the counted attempt. */
  quizId: string;
  submitted: boolean;
  overall: NvsMeasures;
  subjects: NvsSubjectResult[];
}

/** The students counted as enrolled for a month and grade (the Test Attendance rule). */
export interface NvsEnrolled {
  /** `YYYY-MM`. */
  month: string;
  grade: number;
  userIds: string[];
}

/** A comparison group: every JNV (`all`), or the JNVs of the School's region (`region`). */
export type NvsComparisonScope = "all" | "region";

/**
 * One quiz id's pooled overall figures over a comparison group's JNV NVS
 * students who opened it (submitted or not), from the nightly summary table.
 * Each mean is `sum ÷ count`; to combine quiz ids add the sums and the counts.
 * Shares are fractions; time in seconds.
 */
export interface NvsComparisonPaper {
  quizId: string;
  scope: NvsComparisonScope;
  scoreStudentCount: number;
  sumScore: number;
  accuracyStudentCount: number;
  sumAccuracy: number;
  attemptRateStudentCount: number;
  sumAttemptRate: number;
  timeStudentCount: number;
  sumTimeSpentSeconds: number;
}

/**
 * A month's attempted and enrolled-or-attempted students in a comparison
 * group, for one grade or (grade null) both grades, from the nightly summary
 * table. Distinct students, so never added up from the per-Paper counts.
 */
export interface NvsComparisonMonth {
  /** `YYYY-MM`. */
  month: string;
  /** 11 or 12; null = both grades combined. */
  grade: number | null;
  scope: NvsComparisonScope;
  attemptedStudentCount: number;
  /** The Attempted base; null when the group's enrolled count is unknown. */
  enrolledOrAttemptedStudentCount: number | null;
}

/**
 * One quiz id's pooled score in one subject over a comparison group's JNV NVS
 * students who opened it, from the nightly summary table's subject sections
 * (#598, Subjects weak again and again). Mean = `sumScore ÷ scoreStudentCount`.
 */
export interface NvsComparisonSubject {
  quizId: string;
  scope: NvsComparisonScope;
  /** The section name as the warehouse holds it (trimmed), such as "Physics". */
  subject: string;
  scoreStudentCount: number;
  sumScore: number;
}

/** The all-JNV and School-region figures for the year's Papers. */
export interface NvsComparisons {
  papers: NvsComparisonPaper[];
  months: NvsComparisonMonth[];
  subjects: NvsComparisonSubject[];
}

/** `GET /api/school/[udise]/nvs-performance` */
export interface NvsPerformanceResponse {
  /** The year's Papers, oldest month first. */
  papers: NvsPerformancePaper[];
  enrolled: NvsEnrolled[];
  students: NvsPerformanceStudent[];
  results: NvsPaperResult[];
  /** The School's region (`school.region`). */
  region: string | null;
  /**
   * All JNVs and JNVs in the School's region on the year's Papers; null when
   * they can't be read (the tab says "Comparison not available yet").
   */
  comparisons: NvsComparisons | null;
  /** When the server built the response (UTC ISO). */
  serverTime: string;
}

/** A chapter's priority from the curriculum (such as "High"); null when not set. */
export interface NvsChapterPriority {
  engineering: string | null;
  medical: string | null;
}

/**
 * One student's result on one chapter of a Paper (the counted-once attempt).
 * Only Papers whose chapters are curriculum chapters have chapter rows.
 * `timeSpent` is the sum of the chapter's per-question time.
 */
export interface NvsChapterResult extends NvsMeasures {
  userId: string;
  paperKey: string;
  subject: string;
  chapter: string;
  /** The chapter's place in the Paper: the number of its first question; null when unknown. */
  chapterOrder: number | null;
  priority: NvsChapterPriority;
}

/** One question of a Paper at the School: how many students took the test, and how they answered it. */
export interface NvsQuestionResult {
  paperKey: string;
  subject: string;
  /** Null on a Paper with no chapter level. */
  chapter: string | null;
  /** 1-based; null when the warehouse doesn't know the question's place. */
  questionNumber: number | null;
  tookTest: number;
  correct: number;
  /** Answered and not fully correct (a partly correct answer counts here). */
  incorrect: number;
  notAttempted: number;
}

/** `GET /api/school/[udise]/nvs-performance/months/[month]`: chapter and question detail of a month's Papers. */
export interface NvsMonthResponse {
  /** `YYYY-MM`. */
  month: string;
  chapters: NvsChapterResult[];
  questions: NvsQuestionResult[];
}
