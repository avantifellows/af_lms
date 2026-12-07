import type { PoolClient } from "pg";
import { CURRENT_ACADEMIC_YEAR } from "./constants";
import {
  HOLISTIC_PHASE_CLOSED_ERROR,
  HOLISTIC_PHASE_REPLACED_ERROR,
} from "./holistic-phase-messages";
import type { HolisticPhaseState } from "./holistic-phase-number";

export type HolisticMentorWriteScopeInput = {
  studentId: number;
  phaseId: number;
  schoolId: number;
  programId: number;
  academicYear: string;
};

export type HolisticMentorWriteScope = {
  mapping_id: number | string;
  mentor_user_id: number | string;
  phase_revision: number;
  phase_state: HolisticPhaseState;
  /**
   * True when this Phase has ever transitioned to Open: distinguishes an undone
   * Replacement Draft (422 replaced) from a never-live draft (404, #614).
   */
  phase_ever_opened: boolean;
  /**
   * True only for the Active Phase of the Mentee's current Grade in the
   * current Academic Year's Plan. Every other opened Phase is Closed (#536),
   * including every Phase of a past year's Plan, whichever year the request names.
   */
  phase_active: boolean;
  /**
   * The Grade's Active Phase now in the current Academic Year's Plan (null when
   * none, or when not needed). Carried on replaced-Phase refusals (#614).
   */
  current_phase_id: number | null;
};

type ScopeRow = Omit<
  HolisticMentorWriteScope,
  "phase_active" | "phase_ever_opened" | "current_phase_id"
> & {
  phase_ever_opened?: boolean;
  phase_plan_id: number | string;
  phase_grade_id: number | string;
  current_year_plan: boolean;
};

export type HolisticMentorWriteScopeError = {
  ok: false;
  status: 404 | 422;
  error: string;
  currentPhaseId?: number | null;
};

function priorAcademicYearOf(academicYear: string): string {
  const academicYearStart = Number(academicYear.slice(0, 4));
  return `${academicYearStart - 1}-${academicYearStart}`;
}

export async function loadHolisticMentorWriteScope(
  client: PoolClient,
  input: HolisticMentorWriteScopeInput
): Promise<HolisticMentorWriteScope | null> {
  // Lock order is Plan, then Mapping and Phase: the same order every Phase
  // Plan change uses (holistic-phase-plans.ts), so a save never deadlocks with one.
  // The shared Plan lock makes this save wait for a Phase state change in flight.
  const plan = await client.query(
    `SELECT plan.id
     FROM holistic_mentorship_phase_plans plan
     JOIN holistic_mentorship_phases phase ON phase.phase_plan_id = plan.id
     WHERE phase.id = $1 AND plan.program_id = $2
     FOR SHARE OF plan`,
    [input.phaseId, input.programId]
  );
  // No such Phase in this Program: nothing is in scope, and nothing else is locked.
  if (!plan.rows[0]) return null;
  const scope = await client.query<ScopeRow>(
      `SELECT mapping.id AS mapping_id, mapping.mentor_user_id,
              phase.revision AS phase_revision, phase.state AS phase_state,
              EXISTS (
                SELECT 1 FROM holistic_mentorship_phase_state_transitions transition
                WHERE transition.phase_id = phase.id AND transition.to_state = 'open'
              ) AS phase_ever_opened,
              phase.phase_plan_id, phase.grade_id AS phase_grade_id,
              (plan.academic_year = $7) AS current_year_plan
       FROM holistic_mentorship_mentor_mentee_mappings mapping
       JOIN student st ON st.id = mapping.student_id AND st.status IS DISTINCT FROM 'dropout'
       JOIN "user" student_user ON student_user.id = st.user_id
       JOIN LATERAL (
         SELECT MIN(roster_student.grade) AS grade
         FROM centre_students roster_student
         JOIN centres roster_centre
           ON roster_centre.id = roster_student.centre_id
          AND roster_centre.school_id = mapping.school_id
          AND roster_centre.program_id = mapping.program_id
          AND roster_centre.is_active IS TRUE
         WHERE roster_student.user_id = student_user.id
           AND roster_student.academic_year = mapping.academic_year
           AND roster_student.program_id = mapping.program_id
           AND roster_student.grade IN (11, 12)
         HAVING COUNT(DISTINCT roster_student.grade) = 1
       ) current_roster ON true
       JOIN holistic_mentorship_phases phase ON phase.id = $1
       JOIN holistic_mentorship_phase_plans plan ON plan.id = phase.phase_plan_id
       JOIN grade phase_grade ON phase_grade.id = phase.grade_id
       LEFT JOIN holistic_mentorship_profile_journeys journey ON journey.student_id = st.id
       LEFT JOIN LATERAL (
         SELECT true AS has_prior_mapping
         FROM holistic_mentorship_mentor_mentee_mappings prior_mapping
         WHERE prior_mapping.student_id = mapping.student_id
           AND prior_mapping.program_id = $4 AND prior_mapping.academic_year = $6
         LIMIT 1
       ) prior_history ON true
       WHERE mapping.student_id = $2 AND mapping.school_id = $3
         AND mapping.program_id = $4 AND mapping.academic_year = $5
         AND mapping.ended_at IS NULL AND plan.program_id = $4
         AND NOT EXISTS (
           SELECT 1 FROM holistic_mentorship_privacy_deletions deletion
           WHERE deletion.student_id = mapping.student_id
         )
         AND (
           (plan.academic_year = $5 AND phase_grade.number = current_roster.grade)
           OR (plan.academic_year = $6 AND current_roster.grade = 12
             AND phase_grade.number = 11 AND prior_history.has_prior_mapping IS TRUE
             AND COALESCE(journey.entry_grade, 11) = 11)
         )
       FOR UPDATE OF mapping, phase`,
      [input.phaseId, input.studentId, input.schoolId, input.programId,
        input.academicYear, priorAcademicYearOf(input.academicYear), CURRENT_ACADEMIC_YEAR]
  );
  const row = scope.rows[0];
  if (!row) return null;
  const { phase_plan_id, phase_grade_id, current_year_plan, phase_ever_opened: rawEverOpened, ...rest } = row;
  const phase_ever_opened = Boolean(rawEverOpened);
  // A Phase outside the current Academic Year's Plan is never Active, and Locked or
  // never-live drafts do not report a replacement target, so skip the read for those.
  const needsActivePhase = current_year_plan && (
    row.phase_state === "open" ||
    row.phase_state === "archived" ||
    (row.phase_state === "replacement_draft" && phase_ever_opened)
  );
  const current_phase_id = needsActivePhase
    ? await activePhaseId(client, Number(phase_plan_id), Number(phase_grade_id))
    : null;
  const phase_active = current_year_plan && row.phase_state === "open" &&
    current_phase_id === input.phaseId;
  return { ...rest, phase_ever_opened, phase_active, current_phase_id };
}

// Active = the latest ordered Open Phase of the Plan and Grade. Read in its own
// statement, after the Plan row is share-locked: every Phase state change locks
// that row for update, so a Phase opened or replaced by an Admin just before this
// write is always seen here.
async function activePhaseId(
  client: PoolClient,
  phasePlanId: number,
  gradeId: number
): Promise<number | null> {
  const active = await client.query<{ id: number | string }>(
    `SELECT id FROM holistic_mentorship_phases
     WHERE phase_plan_id = $1 AND grade_id = $2 AND state = 'open'
     ORDER BY position DESC LIMIT 1`,
    [phasePlanId, gradeId]
  );
  return active.rows[0] === undefined ? null : Number(active.rows[0].id);
}

export function checkHolisticMentorWriteScope(
  scope: HolisticMentorWriteScope | null,
  actorUserId: number
): HolisticMentorWriteScopeError | null {
  if (!scope || Number(scope.mentor_user_id) !== actorUserId) {
    return { ok: false, status: 404, error: "Not found" };
  }
  if (scope.phase_state === "archived") {
    return {
      ok: false,
      status: 422,
      error: HOLISTIC_PHASE_REPLACED_ERROR,
      currentPhaseId: scope.current_phase_id,
    };
  }
  if (scope.phase_state === "replacement_draft") {
    // A Replacement Draft that has never been live is invisible to Mentors; one
    // that went live and was undone tells the Mentor it was replaced (#614).
    return scope.phase_ever_opened
      ? {
          ok: false,
          status: 422,
          error: HOLISTIC_PHASE_REPLACED_ERROR,
          currentPhaseId: scope.current_phase_id,
        }
      : { ok: false, status: 404, error: "Not found" };
  }
  if (scope.phase_state !== "open") return { ok: false, status: 422, error: "Phase is not Open" };
  return scope.phase_active ? null : { ok: false, status: 422, error: HOLISTIC_PHASE_CLOSED_ERROR };
}
