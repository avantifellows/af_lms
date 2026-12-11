import { authorizeJnvSchoolFeature } from "@/lib/test-attendance-gate";

/**
 * The one gate for every NVS Performance route (#553), run before any data
 * read: signed in (401), School exists (404), School access +
 * `nvs_performance` view (403), School is JNV (403 for every role, Admin
 * included). The PMU School pin and `read_only` behave as in the permission
 * layer. Hiding the view is not the gate.
 */
export function authorizeNvsPerformance(udise: string) {
  return authorizeJnvSchoolFeature(udise, "nvs_performance");
}
