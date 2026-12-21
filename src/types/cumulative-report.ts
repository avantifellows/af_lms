// The cumulative student report (one PDF per cohort, over its last 9 AIATs,
// AIETs and mock tests). Client-safe: shared by the routes and the card.

/** The report's two designs: a JEE Main one and a NEET one. */
export type CumulativeDesign = "jee" | "neet";

export type CumulativeBlockedReason =
  | "session_not_ended"
  | "job_in_progress"
  | "already_generated"
  | "read_only"
  | "not_enough_tests";

/** One test the report covers. A paper a centre ran in several sessions is one test. */
export interface CumulativeTest {
  /** The CMS paper. */
  cms_test_id: string | null;
  session_ids: string[];
  /** The warehouse `test_id` of each session, in the same order. */
  test_ids: string[];
  name: string;
  /** Short name for the report: "AIAT-05", "Mock Test-02". */
  label: string;
  /** YYYY-MM-DD. */
  date: string;
}

export type ReportJobStatus = "queued" | "started" | "processing" | "done" | "errored";

/** What every report job, single-test or cumulative, gives the browser. */
export interface ReportJob {
  job_id: string;
  status: ReportJobStatus;
  student_count: number | null;
  matched_count: number | null;
  missing_count: number | null;
  error: string | null;
  download_url: string | null;
  created_at: string;
  updated_at: string;
  retry_count: number;
}

export interface CumulativeReportJob extends ReportJob {
  school_code: string;
  program: string;
  grade: number;
  design: CumulativeDesign;
  tests: CumulativeTest[];
}

/** One design's state for a School + grade + program. */
export interface CumulativeReport {
  design: CumulativeDesign;
  /** Oldest first; the last one is the latest test, which the report is built up to. */
  tests: CumulativeTest[];
  jobs: CumulativeReportJob[];
  session_end_time: string | null;
  can_generate: boolean;
  blocked_reason: CumulativeBlockedReason | null;
  blocked_message: string | null;
}

export interface CumulativeReportsData {
  reports: CumulativeReport[];
}
