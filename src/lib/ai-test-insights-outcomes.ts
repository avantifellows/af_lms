// AI Test Insights (#550): the plain words the Summary card shows for an
// Insight Request that ended `no_data` or `failed`. AI Mentorship Guide (or
// the LMS, for `timed_out`) records an outcome code on the request; known
// codes get their own sentence, every other code one general message.
// Client-safe: keep server-only imports (`@/lib/db`, `@/lib/permissions`) out.

const SAME_PROGRAM = "This student's program does not match their test records.";
const NO_USABLE_SCORES = "The newest ticked test has no usable scores for this student. Choose other tests.";

const OUTCOME_MESSAGES: ReadonlyMap<string, string> = new Map([
  ["missing_category_for_cutoff", "This student has no category on record. Add it in Edit Student, then try again."],
  ["unsupported_stream", "Summaries are available for JEE students only."],
  ["no_usable_overall_stats", NO_USABLE_SCORES],
  ["no_candidate_tests", NO_USABLE_SCORES],
  ["outside_current_active_scope", "This student is not in a current batch of this program."],
  ["program_unavailable", SAME_PROGRAM],
  ["program_mismatch", SAME_PROGRAM],
  ["missing_external_student_id", "This student has no Student ID on record."],
  ["timed_out", "The Summary took too long and was stopped."],
  ["interrupted", "The run was interrupted."],
]);

const GENERAL_MESSAGE = "Something went wrong while writing the Summary.";

const BLENDED_OUTCOME_MESSAGES: ReadonlyMap<string, string> = new Map([
  [
    "missing_category_for_cutoff",
    "This student has no category on record. Contact your program team to update it, then try again.",
  ],
  [
    "unsupported_stream",
    "Test Insights are only available for JEE students, and this student's stream is not set to Engineering. Contact your program team to update it.",
  ],
  ["timed_out", "The Test Insight took too long and was stopped."],
]);

const BLENDED_GENERAL_MESSAGE = "Something went wrong while writing the Test Insight.";

/** Why a request ended without a Summary, in plain words. */
export function outcomeMessage(code: string | null): string {
  return (code !== null && OUTCOME_MESSAGES.get(code)) || GENERAL_MESSAGE;
}

/** Why a Blended Learning Test Insight ended without text, in Mentor-appropriate words. */
export function blendedOutcomeMessage(code: string | null): string {
  if (code !== null) {
    const blended = BLENDED_OUTCOME_MESSAGES.get(code);
    if (blended) return blended;
    const shared = OUTCOME_MESSAGES.get(code);
    if (shared) return shared;
  }
  return BLENDED_GENERAL_MESSAGE;
}
