import { questionLevelGet } from "@/lib/performance-session-request";
import { getStudentQuestionLevelData } from "@/lib/bigquery";

/** Per-student, per-question results for one session. */
export const GET = questionLevelGet(
  getStudentQuestionLevelData,
  "Student questions error",
  "Failed to fetch student question-level data"
);
