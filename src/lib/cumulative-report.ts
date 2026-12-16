// The cumulative student report: whether it can be built now, and the roster
// (with each student's mentor) the reporting engine builds it from.
import {
  type GenerationBlockedReason,
  type SessionWindow,
  evaluateGenerationEligibility,
  getSessionWindow,
} from "./combined-report-eligibility";
import {
  CURRENT_ACADEMIC_YEAR,
  PHYSICAL_CENTRE_PROGRAM_IDS,
  isHolisticMentorshipProgramId,
  programIdForLabel,
} from "./constants";
import { query } from "./db";
import { filterActiveRosterStudents, getSchoolRoster } from "./school-students";
import { inTestCohort } from "./student-support-rules";
import type {
  CumulativeBlockedReason,
  CumulativeDesign,
  CumulativeReportJob,
  CumulativeTest,
} from "@/types/cumulative-report";

/** Below this, the single-test report says the same thing. */
const MIN_TESTS = 2;
const REPORT_GRADES = [11, 12];
const TEST_STREAM: Record<CumulativeDesign, string> = { jee: "engineering", neet: "medical" };

export const isCumulativeDesign = (value: unknown): value is CumulativeDesign => value === "jee" || value === "neet";

/** The report is for grades 11 and 12 of the physical-centre programs. */
export function hasCumulativeReport(program: string, grade: number): boolean {
  const id = programIdForLabel(program);
  return id !== undefined && PHYSICAL_CENTRE_PROGRAM_IDS.includes(id) && REPORT_GRADES.includes(grade);
}

export const CUMULATIVE_BLOCKED_MESSAGE: Record<CumulativeBlockedReason, string> = {
  session_not_ended:
    "The latest test is still open. The cumulative report can be generated once its session end time has passed.",
  job_in_progress: "A cumulative report is already being generated.",
  already_generated: "A cumulative report already covers these tests. Use Regenerate to build a fresh copy.",
  read_only: "Your access is read-only. You can view and download existing reports but not generate new ones.",
  not_enough_tests: "The cumulative report needs at least 2 tests. Use the combined report on the test's page instead.",
};

/** The latest test's window: open while any of its sessions is. */
async function latestTestWindow(tests: CumulativeTest[]): Promise<SessionWindow> {
  const windows = await Promise.all((tests.at(-1)?.session_ids ?? []).map((id) => getSessionWindow(id)));
  const ends = windows.map((w) => w.endTimeUtcIso).filter((t): t is string => t !== null);
  return { endTimeUtcIso: ends.sort().at(-1) ?? null, hasEnded: windows.every((w) => w.hasEnded) };
}

const sessionKey = (tests: CumulativeTest[]) =>
  tests
    .flatMap((t) => t.session_ids)
    .sort()
    .join("|");

/** Jobs that bear on a new one: any still running, and finished ones over the
 *  same tests. A finished report from before the latest test doesn't block. */
function relevantJobs(tests: CumulativeTest[], jobs: CumulativeReportJob[]) {
  const current = sessionKey(tests);
  return jobs.filter((j) => j.status !== "done" || sessionKey(j.tests ?? []) === current);
}

/** Why the report can't be built now (null = it can), and when the latest test closes. */
export async function cumulativeEligibility(
  tests: CumulativeTest[],
  jobs: CumulativeReportJob[],
  { readOnly = false, regenerate = false }: { readOnly?: boolean; regenerate?: boolean } = {}
): Promise<{ reason: CumulativeBlockedReason | null; sessionEndTime: string | null }> {
  if (readOnly) return { reason: "read_only", sessionEndTime: null };
  if (tests.length < MIN_TESTS) return { reason: "not_enough_tests", sessionEndTime: null };
  const window = await latestTestWindow(tests);
  const verdict: { reason?: GenerationBlockedReason } = evaluateGenerationEligibility(window, relevantJobs(tests, jobs), {
    regenerate,
  });
  return { reason: verdict.reason ?? null, sessionEndTime: window.endTimeUtcIso };
}

/** Grade 12 reports list High-priority chapters only; grade 11 lists every
 *  chapter with its priority, as few grade-11 chapters are High. */
export const chapterScope = (grade: number) => (grade === 12 ? "high_only" : "all_with_priority");

/** Active Holistic mentor name by student (pk) id. Empty for a program without Holistic Mentorship. */
async function mentorNames(schoolId: string, program: string, studentIds: number[]): Promise<Map<number, string>> {
  const programId = programIdForLabel(program);
  if (!isHolisticMentorshipProgramId(programId) || studentIds.length === 0) return new Map();
  const rows = await query<{ student_id: number | string; mentor_name: string | null }>(
    `SELECT mapping.student_id,
            NULLIF(CONCAT_WS(' ', NULLIF(TRIM(mentor.first_name), ''), NULLIF(TRIM(mentor.last_name), '')), '') AS mentor_name
       FROM holistic_mentorship_mentor_mentee_mappings mapping
       JOIN "user" mentor ON mentor.id = mapping.mentor_user_id
      WHERE mapping.student_id = ANY($1::bigint[])
        AND mapping.school_id = $2
        AND mapping.program_id = $3
        AND mapping.academic_year = $4
        AND mapping.ended_at IS NULL`,
    [studentIds, schoolId, programId, CURRENT_ACADEMIC_YEAR]
  );
  return new Map(rows.flatMap((r) => (r.mentor_name ? [[Number(r.student_id), r.mentor_name] as const] : [])));
}

export interface CumulativeStudent {
  user_id: string | null;
  student_id: string | null;
  apaar_id: string | null;
  mentor_name: string | null;
}

const idText = (value: unknown) => (value != null ? String(value) : null);

/**
 * The grade + program's active students the design is for, each with their
 * mentor. Dropouts are left out, and so is the other exam's stream; a student
 * with no stream (or PCMB) is kept, as in the test's own counts.
 */
export async function cumulativeStudents(
  schoolId: string,
  grade: number,
  program: string,
  design: CumulativeDesign
): Promise<CumulativeStudent[]> {
  const { students: roster } = await getSchoolRoster(schoolId);
  const students = filterActiveRosterStudents(roster, { grade, program }).filter((s) =>
    inTestCohort(s.stream, TEST_STREAM[design], program)
  );
  const pk = (s: (typeof students)[number]) => Number(s.student_pk_id);
  const mentors = await mentorNames(schoolId, program, students.map(pk).filter((id) => id > 0));
  return students.map((s) => ({
    user_id: idText(s.user_id),
    student_id: idText(s.student_id),
    apaar_id: idText(s.apaar_id),
    mentor_name: mentors.get(pk(s)) ?? null,
  }));
}
