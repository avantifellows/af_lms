// The Exam Data Tab's read shape (#613, PRD §4). Client-safe: the route
// returns it and the tab renders it. `students` arrives in a later slice.

/** One visible NVS Exam of the year, in list order. */
export interface ExamDataExam {
  /** `lms_nvs_exam_config.id`: the NVS Exam id the tab's APIs use. */
  id: number;
  /** `exam.name`, plus " Session N" when its occurrence has a session. */
  name: string;
  examPreparingFor: string | null;
  /** Registration window as IST calendar dates (YYYY-MM-DD); null = not set. */
  opensOn: string | null;
  closesOn: string | null;
  /** Effective *In To record* for `today`. */
  inToRecord: boolean;
}

/** `GET /api/school/[udise]/exam-data`. */
export interface ExamDataResponse {
  examYear: number;
  academicYear: string;
  /** The server's IST date (YYYY-MM-DD) every window rule was applied for. */
  today: string;
  canEdit: boolean;
  exams: ExamDataExam[];
}
