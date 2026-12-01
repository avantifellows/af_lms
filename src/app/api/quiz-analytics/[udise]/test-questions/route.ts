import { questionLevelGet } from "@/lib/performance-session-request";
import { getTestQuestionLevelData } from "@/lib/bigquery";

/** Class-wide per-question results for one session. */
export const GET = questionLevelGet(getTestQuestionLevelData, "Test questions error", "Failed to fetch question-level data");
