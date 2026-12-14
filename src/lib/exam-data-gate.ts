import { authorizeJnvSchoolFeature } from "@/lib/test-attendance-gate";

/**
 * The one gate for every Exam Data Tab route (#613), run before any data
 * read, in this order: signed in (401), School exists (404), School access +
 * `exam_data` view (403), School is JNV (403 for every role, Admin included).
 * Hiding the tab is not the gate.
 */
export async function authorizeExamData(udise: string) {
  return authorizeJnvSchoolFeature(udise, "exam_data");
}
