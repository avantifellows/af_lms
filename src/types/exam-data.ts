// The Exam Data Tab's read shape (#613, PRD §4) and the `/admin/nvs-exams`
// screen's (PRD §7). Client-safe: the routes return them and the client
// components render them.

import type { NvsExamWindowState } from "@/lib/nvs-exam-rules";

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

/** A saved Exam Application: what is recorded for one Student and one NVS Exam. */
export interface ExamApplication {
  status: "applied" | "not_applied";
  /** Applied only. */
  applicationNumber: string | null;
  /** Not applied only; optional. */
  reason: string | null;
}

/** One listed Student of the School: not dropped out, current JNV NVS batch, Grade 12. */
export interface ExamDataStudent {
  /** The student primary key. */
  id: number;
  name: string;
  studentId: string | null;
  apaarId: string | null;
  category: string | null;
  gender: string | null;
  examPreparingFor: string | null;
  /** Keyed by NVS Exam id, visible exams only. An absent key is Not recorded. */
  applications: Record<number, ExamApplication>;
  /** Keyed by NVS Exam id: the application number the exam's sibling session already holds. */
  sharedNumbers: Record<number, string>;
}

/** `GET /api/school/[udise]/exam-data`. */
export interface ExamDataResponse {
  examYear: number;
  academicYear: string;
  /** The server's IST date (YYYY-MM-DD) every window rule was applied for. */
  today: string;
  canEdit: boolean;
  exams: ExamDataExam[];
  /** The School's listed Students, in roster order. */
  students: ExamDataStudent[];
}

/** `POST /api/school/[udise]/exam-data/applications`: one save for one Student and one NVS Exam. */
export interface ExamApplicationSaveRequest {
  studentId: number;
  /** The NVS Exam id. The server resolves the row; a client never sends one. */
  examId: number;
  status: "applied" | "not_applied" | "not_recorded";
  /** Applied only. */
  applicationNumber?: string;
  /** Not applied only; optional. */
  reason?: string | null;
}

/** Its 200 answer: the Student's entries for every visible NVS Exam, read fresh. */
export interface ExamApplicationSaveResponse {
  student: Pick<ExamDataStudent, "id" | "applications" | "sharedNumbers">;
}

/** One NVS Exam on the year's list, as the `/admin/nvs-exams` screen shows it. Hidden ones included. */
export interface NvsExamAdminExam {
  /** `lms_nvs_exam_config.id`: the NVS Exam id. */
  id: number;
  /** `exam.name`, plus " Session N" when its occurrence has a session. */
  name: string;
  examPreparingFor: string | null;
  /** Registration window as IST calendar dates (YYYY-MM-DD); null = not set. */
  opensOn: string | null;
  closesOn: string | null;
  /** Where the registration window stands for `today`. */
  windowState: NvsExamWindowState;
  /** Effective *In To record* for `today`; never true for a hidden exam. */
  inToRecord: boolean;
  /** Visible to Schools on their Exam Data Tab. */
  visible: boolean;
}

/** A competitive exam (and session) an Admin can still add to the year's list. */
export interface NvsExamAddableExam {
  /** The `exam` row. */
  examId: number;
  /** The session, for an exam that runs in sessions; else null. */
  examSession: number | null;
  /** `exam.name`, plus " Session N" for a session. */
  name: string;
}

/** `GET /api/admin/nvs-exams`. */
export interface NvsExamAdminResponse {
  examYear: number;
  academicYear: string;
  /** The server's IST date (YYYY-MM-DD) every window rule was applied for. */
  today: string;
  /** Every NVS Exam of the year, hidden ones included, in list order. */
  exams: NvsExamAdminExam[];
  /** The competitive exams not on the year's list, in competitive-exam order then session. */
  addableExams: NvsExamAddableExam[];
}

/**
 * `PATCH /api/admin/nvs-exams/[id]`'s answer: the changed NVS Exam as stored,
 * for the server's `today`. The screen puts it in place of that row only, so a
 * save of another row in flight at the same time is never undone.
 */
export interface NvsExamAdminChangeResponse {
  exam: NvsExamAdminExam;
}

/** `POST /api/admin/nvs-exams`: add one exam to the year's list. Answers the whole list, as GET does. */
export interface NvsExamAddRequest {
  examId: number;
  /** Required for an exam that runs in sessions; absent or null otherwise. */
  examSession?: number | null;
  /** One of the five streams, or null for None. */
  examPreparingFor: string | null;
  /** IST calendar dates (YYYY-MM-DD); absent = not sent. */
  opensOn?: string;
  closesOn?: string;
}
