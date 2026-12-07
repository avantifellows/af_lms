import type { PoolClient } from "pg";

import { CURRENT_ACADEMIC_YEAR } from "./constants";
import { query, withTransaction } from "./db";
import {
  HOLISTIC_CLOSING_PHASE_CHANGED_ERROR,
  HOLISTIC_REPLACE_CONFIRMATION_STALE_ERROR,
  HOLISTIC_REPLACEMENT_ALREADY_EXISTS_ERROR,
  HOLISTIC_REPLACEMENT_LOCK_ERROR,
  HOLISTIC_UNDONE_DRAFT_GRADE_ERROR,
  HOLISTIC_UNDONE_DRAFT_LOCK_ERROR,
  HOLISTIC_UNDONE_DRAFT_UNDO_ERROR,
  HOLISTIC_WAITING_DRAFT_GRADE_ERROR,
  HOLISTIC_WAITING_DRAFT_LOCK_ERROR,
  HOLISTIC_WAITING_DRAFT_UNDO_ERROR,
  holisticReplaceTargetNotActiveError,
} from "./holistic-phase-messages";
import {
  HOLISTIC_PHASES_PER_GRADE,
  holisticGradeFullError,
  holisticPhaseInSequenceSql,
  holisticPhaseNumberSql,
  withHolisticPhaseNumbers,
  type HolisticPhaseState,
} from "./holistic-phase-number";

export type HolisticPhaseQuestion = {
  id: number;
  text: string;
  position: number;
};

export type HolisticPhase = {
  id: number;
  number: number;
  gradeId: number;
  grade: 11 | 12;
  title: string;
  position: number;
  state: HolisticPhaseState;
  replacesPhaseId: number | null;
  archivedAt: string | null;
  archivedBy: string | null;
  guidanceMarkdown: string;
  revision: number;
  frozen: boolean;
  everOpened: boolean;
  used: boolean;
  active: boolean;
  questions: HolisticPhaseQuestion[];
};

export type HolisticPhasePlan = {
  id: number;
  programId: number;
  academicYear: string;
  editable: boolean;
  phases: HolisticPhase[];
};

type PlanRow = { id: number | string; program_id: number | string; academic_year: string };
type PhaseRow = {
  id: number | string;
  grade_id: number | string;
  grade: number | string;
  title: string;
  position: number;
  state: HolisticPhaseState;
  replaces_phase_id: number | string | null;
  archived_at: Date | string | null;
  archived_by: string | null;
  guidance_markdown: string;
  revision: number;
  frozen_at: string | null;
  ever_opened: boolean;
  used: boolean;
};
type QuestionRow = { id: number | string; phase_id: number | string; text: string; position: number };

async function lockPhasePlanForYear(
  client: PoolClient,
  academicYear: string,
  programId: number,
): Promise<number | null> {
  const plan = await client.query<{ id: number | string }>(
    `SELECT id FROM holistic_mentorship_phase_plans
     WHERE program_id = $1 AND academic_year = $2
     FOR UPDATE`,
    [programId, academicYear]
  );
  return plan.rows[0] ? Number(plan.rows[0].id) : null;
}

async function lockPhasePlanForPhase(
  client: PoolClient,
  phaseId: number,
  programId: number,
): Promise<number | null> {
  const plan = await client.query<{ id: number | string }>(
    `SELECT plan.id
     FROM holistic_mentorship_phase_plans plan
     JOIN holistic_mentorship_phases phase ON phase.phase_plan_id = plan.id
     WHERE phase.id = $1 AND plan.program_id = $2
     FOR UPDATE OF plan`,
    [phaseId, programId]
  );
  return plan.rows[0] ? Number(plan.rows[0].id) : null;
}

export type PhasePlanResult =
  | { ok: true; id?: number; revision?: number }
  | { ok: false; status: 404 | 409 | 422; error: string; currentRevision?: number };

type PhaseDefinition = {
  programId: number;
  phaseId: number;
  expectedRevision: number;
  actorEmail: string;
  actorUserId?: number;
  grade: 11 | 12;
  title: string;
  guidanceMarkdown: string;
  questions: { id?: number; text: string }[];
  confirmed: boolean;
};

type MutablePhaseRow = {
  id: number | string;
  phase_plan_id: number | string;
  grade_id: number | string;
  position: number;
  revision: number;
  state: HolisticPhaseState;
  replaces_phase_id: number | string | null;
  guidance_markdown: string;
  academic_year: string;
  frozen_at: string | null;
  grade: number | string;
  ever_opened: boolean;
  used: boolean;
  has_waiting_draft: boolean;
  has_undone_waiting_draft: boolean;
};

type ReorderPhaseRow = Pick<
  PhaseRow,
  "id" | "position" | "revision" | "state" | "frozen_at" | "ever_opened" | "used"
> & { phase_plan_id: number | string };
type ReorderPlanRow = ReorderPhaseRow & { grade: number | string };

type PhaseMutationAction = "created" | "definition_updated" | "reordered" | "deleted";

type AuditActor = {
  actorEmail: string;
  actorUserId?: number;
};

async function recordPhaseMutation(
  client: PoolClient,
  phasePlanId: number,
  phaseId: number,
  action: PhaseMutationAction,
  actor: AuditActor
) {
  await client.query(
    `INSERT INTO holistic_mentorship_phase_mutation_audits
       (phase_plan_id, phase_id, action, actor_user_id, actor_email, occurred_at, inserted_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, NOW(), NOW(), NOW())`,
    [phasePlanId, phaseId, action, actor.actorUserId ?? null, actor.actorEmail]
  );
}

async function recordPhaseStateTransition(
  client: PoolClient,
  phaseId: number,
  fromState: HolisticPhaseState,
  toState: HolisticPhaseState,
  actor: AuditActor,
) {
  await client.query(
    `INSERT INTO holistic_mentorship_phase_state_transitions
       (phase_id, from_state, to_state, actor_user_id, actor_email, occurred_at, inserted_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, NOW(), NOW(), NOW())`,
    [phaseId, fromState, toState, actor.actorUserId ?? null, actor.actorEmail]
  );
}

async function insertPhaseQuestions(
  client: PoolClient,
  phaseId: number,
  questions: { text: string }[],
) {
  for (const [index, question] of questions.entries()) {
    await client.query(
      `INSERT INTO holistic_mentorship_phase_questions
         (phase_id, text, position, inserted_at, updated_at)
       VALUES ($1, $2, $3, NOW(), NOW())`,
      [phaseId, question.text.trim(), index + 1]
    );
  }
}

// A Grade holds at most HOLISTIC_PHASES_PER_GRADE Phases in the sequence, so Grade 12's
// numbers never collide with Grade 11's (#516, #614). Callers hold the Plan row lock.
async function gradeIsFull(
  client: PoolClient,
  phasePlanId: number,
  grade: 11 | 12,
  exceptPhaseId: number | null = null,
): Promise<boolean> {
  const result = await client.query<{ count: number | string }>(
    `SELECT COUNT(*) AS count
     FROM holistic_mentorship_phases phase
     JOIN grade ON grade.id = phase.grade_id
     WHERE phase.phase_plan_id = $1 AND grade.number = $2
       AND ${holisticPhaseInSequenceSql("phase")}
       AND ($3::bigint IS NULL OR phase.id <> $3)`,
    [phasePlanId, grade, exceptPhaseId]
  );
  return Number(result.rows[0]?.count ?? 0) >= HOLISTIC_PHASES_PER_GRADE;
}

// Moving a Phase to the other Grade renumbers every later Phase of both Grades.
// A Plan made before the limit can hold more than 3 Phases in a Grade. Copying it
// would give two Phases the same number, so the copy is refused.
async function overfullGrade(client: PoolClient, phasePlanId: number): Promise<11 | 12 | null> {
  const result = await client.query<{ grade: number | string }>(
    `SELECT grade.number AS grade
     FROM holistic_mentorship_phases phase
     JOIN grade ON grade.id = phase.grade_id
     WHERE phase.phase_plan_id = $1
       AND ${holisticPhaseInSequenceSql("phase")}
     GROUP BY grade.number
     HAVING COUNT(*) > $2
     ORDER BY grade.number
     LIMIT 1`,
    [phasePlanId, HOLISTIC_PHASES_PER_GRADE]
  );
  return result.rows[0] ? (Number(result.rows[0].grade) as 11 | 12) : null;
}

// An opened or used Phase keeps its number, so the move is refused when one is later.
async function gradeChangeRenumbersOpenedPhase(
  client: PoolClient,
  phase: MutablePhaseRow,
  grade: 11 | 12,
): Promise<boolean> {
  const result = await client.query(
    `SELECT 1
     FROM holistic_mentorship_phases later
     JOIN grade ON grade.id = later.grade_id
     WHERE later.phase_plan_id = $1 AND later.position > $2 AND grade.number = ANY($3::int[])
       AND ${holisticPhaseInSequenceSql("later")}
       AND (later.state <> 'locked' OR later.frozen_at IS NOT NULL
            OR EXISTS (SELECT 1 FROM holistic_mentorship_phase_state_transitions t
                       WHERE t.phase_id = later.id AND t.to_state = 'open')
            OR EXISTS (SELECT 1 FROM holistic_mentorship_post_session_notes n
                       WHERE n.phase_id = later.id))
     LIMIT 1`,
    [Number(phase.phase_plan_id), phase.position, [Number(phase.grade), grade]]
  );
  return result.rows.length > 0;
}

// Only a Grade change is checked, so a Phase can always be saved in the Grade it is in.
// A Grade change renumbers the later Phases of the old and the new Grade. Their
// revision moves too, as it does after a delete or a reorder, so an Admin acting
// on a page that still shows the old number gets "Phase changed". Each of them
// also gets a "reordered" audit row in Plan order, after the changed Phase's own
// row, as the later Phases do after a delete. The in-sequence filter stays as a
// defensive guard: gradeChangeRenumbersOpenedPhase blocks any later opened Phase
// today, so non-sequence rows should never be reached, nor ever bumped (#614).
async function bumpPhasesRenumberedByGradeChange(
  client: PoolClient,
  phase: MutablePhaseRow,
  grade: 11 | 12,
  actor: AuditActor,
) {
  const renumbered = await client.query<{ id: number | string; position: number }>(
    `UPDATE holistic_mentorship_phases later
     SET revision = later.revision + 1, updated_at = NOW()
     FROM grade
     WHERE grade.id = later.grade_id AND later.phase_plan_id = $1 AND later.position > $2
       AND grade.number = ANY($3::int[])
       AND ${holisticPhaseInSequenceSql("later")}
     RETURNING later.id, later.position`,
    [Number(phase.phase_plan_id), phase.position, [Number(phase.grade), grade]]
  );
  const inPlanOrder = [...renumbered.rows].sort((a, b) => a.position - b.position);
  for (const later of inPlanOrder) {
    await recordPhaseMutation(client, Number(phase.phase_plan_id), Number(later.id), "reordered", actor);
  }
}

async function validateGradeChange(
  client: PoolClient,
  phase: MutablePhaseRow,
  input: PhaseDefinition,
): Promise<PhasePlanResult | null> {
  if (Number(phase.grade) === input.grade) return null;
  if (await gradeIsFull(client, Number(phase.phase_plan_id), input.grade, input.phaseId)) {
    return { ok: false, status: 422, error: holisticGradeFullError(input.grade) };
  }
  return await gradeChangeRenumbersOpenedPhase(client, phase, input.grade)
    ? { ok: false, status: 422, error: "Changing the Grade would renumber an opened or used Phase" }
    : null;
}

export function validateAcademicYear(value: string): boolean {
  const match = /^(\d{4})-(\d{4})$/.exec(value);
  return !!match && Number(match[2]) === Number(match[1]) + 1;
}

function previousAcademicYear(): string {
  const start = Number(CURRENT_ACADEMIC_YEAR.slice(0, 4));
  return `${start - 1}-${start}`;
}

function validateHolisticGuidance(markdown: string): string | null {
  if (/<\/?[a-z][^>]*>/i.test(markdown)) return "Guidance cannot contain raw HTML";
  if (/!\[[^\]]*\]\s*\(/.test(markdown)) return "Guidance cannot contain images or embedded content";
  const links = markdown.matchAll(/\[[^\]]+\]\(([^)]+)\)/g);
  for (const [, target] of links) {
    const href = target.trim();
    if (/^[a-z][a-z0-9+.-]*:/i.test(href) && !/^https?:/i.test(href)) {
      return "Guidance links must use http or https";
    }
  }
  return null;
}

function validatePhaseContent(input: {
  title: string;
  guidanceMarkdown: string;
  questions: { text: string }[];
}) {
  if (!input.title.trim()) return "Title is required";
  if (input.title.trim().length > 120) return "Title must be 120 characters or fewer";
  if (input.questions.length < 1 || input.questions.some((q) => !q.text.trim())) {
    return "At least one non-empty Question is required";
  }
  return validateHolisticGuidance(input.guidanceMarkdown);
}

function validateDefinition(
  input: Omit<PhaseDefinition, "phaseId" | "expectedRevision" | "actorEmail" | "actorUserId" | "confirmed">
) {
  if (![11, 12].includes(input.grade)) return "Grade must be 11 or 12";
  return validatePhaseContent(input);
}

async function getMutablePhase(
  client: PoolClient,
  phaseId: number,
  programId: number,
): Promise<MutablePhaseRow | null> {
  const result = await client.query<MutablePhaseRow>(
    // The caller already holds the Plan row lock (lockPhasePlanForPhase), so every
    // definition save in one Plan runs one at a time. Grade is a subquery so the
    // shared grade row is not locked.
    `SELECT p.id, p.phase_plan_id, p.grade_id, p.position, p.revision, p.state,
            p.replaces_phase_id, p.guidance_markdown,
            plan.academic_year, p.frozen_at,
            (SELECT number FROM grade WHERE grade.id = p.grade_id) AS grade,
            EXISTS (SELECT 1 FROM holistic_mentorship_phase_state_transitions t
                    WHERE t.phase_id = p.id AND t.to_state = 'open') AS ever_opened,
            EXISTS (SELECT 1 FROM holistic_mentorship_post_session_notes n
                    WHERE n.phase_id = p.id) AS used,
            EXISTS (SELECT 1 FROM holistic_mentorship_phases draft
                    WHERE draft.replaces_phase_id = p.id AND draft.state = 'replacement_draft') AS has_waiting_draft,
            EXISTS (SELECT 1 FROM holistic_mentorship_phases draft
                    WHERE draft.replaces_phase_id = p.id AND draft.state = 'replacement_draft'
                      AND (draft.frozen_at IS NOT NULL
                           OR EXISTS (SELECT 1 FROM holistic_mentorship_phase_state_transitions t
                                      WHERE t.phase_id = draft.id AND t.to_state = 'open')
                           OR EXISTS (SELECT 1 FROM holistic_mentorship_post_session_notes n
                                      WHERE n.phase_id = draft.id))) AS has_undone_waiting_draft
     FROM holistic_mentorship_phases p
     JOIN holistic_mentorship_phase_plans plan ON plan.id = p.phase_plan_id
     WHERE p.id = $1 AND plan.program_id = $2
     FOR UPDATE OF p`,
    [phaseId, programId]
  );
  return result.rows[0] ?? null;
}

function checkRevision(row: MutablePhaseRow | null, expectedRevision: number): PhasePlanResult | null {
  if (!row) return { ok: false, status: 404, error: "Phase not found" };
  if (row.revision !== expectedRevision) {
    return { ok: false, status: 409, error: "Phase changed", currentRevision: row.revision };
  }
  if (row.academic_year && row.academic_year !== CURRENT_ACADEMIC_YEAR) {
    return { ok: false, status: 422, error: "Prior-year Plans are read-only" };
  }
  return null;
}

type CheckedPhase = { phase: MutablePhaseRow; error: null } | { phase: null; error: PhasePlanResult };

// Plan first, then Phase: the order reorder, delete and the Mentor write scope
// use, so none of them can deadlock with another, nor with a Grade change, which
// updates the later Phases of the Plan while it holds the Plan row. The Plan lock
// is also what makes a Mentor save wait for a Phase state change in flight (#536).
async function checkedPhase(
  client: PoolClient,
  phaseId: number,
  expectedRevision: number,
  programId: number,
): Promise<CheckedPhase> {
  const planId = await lockPhasePlanForPhase(client, phaseId, programId);
  // No Plan row: the Phase does not exist in this Program, so there is nothing to lock.
  const phase = planId === null ? null : await getMutablePhase(client, phaseId, programId);
  const error = checkRevision(phase, expectedRevision);
  return error ? { phase: null, error } : { phase: phase!, error: null };
}

async function validateQuestionOwnership(
  client: PoolClient,
  phaseId: number,
  questions: PhaseDefinition["questions"]
): Promise<PhasePlanResult | null> {
  const existing = await client.query<{ id: number | string }>(
    `SELECT id FROM holistic_mentorship_phase_questions WHERE phase_id = $1 FOR UPDATE`,
    [phaseId]
  );
  const existingIds = new Set(existing.rows.map((question) => Number(question.id)));
  const retainedIds = questions.flatMap((question) => question.id ? [question.id] : []);
  return retainedIds.some((id) => !existingIds.has(id))
    ? { ok: false, status: 422, error: "Question does not belong to this Phase" }
    : null;
}

export const HOLISTIC_OPEN_PHASE_GRADE_ERROR =
  "Return this Phase to Locked before changing its Grade";

function validateDefinitionGradeChange(
  phase: MutablePhaseRow,
  grade: 11 | 12,
): PhasePlanResult | null {
  if (Number(phase.grade) === grade) return null;
  if (phase.has_waiting_draft) {
    return {
      ok: false,
      status: 422,
      error: phase.has_undone_waiting_draft
        ? HOLISTIC_UNDONE_DRAFT_GRADE_ERROR
        : HOLISTIC_WAITING_DRAFT_GRADE_ERROR,
    };
  }
  if (phase.replaces_phase_id != null) {
    return { ok: false, status: 422, error: "A replacement Phase cannot change Grade" };
  }
  // An Open Phase decides which Phase of its Grade is Active. Moving it to the
  // other Grade would close or reopen Phases without the open-order check or
  // the Admin's confirmation (#536).
  return phase.state === "open"
    ? { ok: false, status: 422, error: HOLISTIC_OPEN_PHASE_GRADE_ERROR }
    : null;
}

function validateInSequenceDefinitionChange(
  phase: MutablePhaseRow,
  input: PhaseDefinition,
): PhasePlanResult | null {
  const gradeError = validateDefinitionGradeChange(phase, input.grade);
  if (gradeError) return gradeError;
  if ((phase.state === "open" || phase.ever_opened) && !input.guidanceMarkdown.trim()) {
    return { ok: false, status: 422, error: "Opened Phases require Guidance" };
  }
  return phase.ever_opened && !input.confirmed
    ? { ok: false, status: 422, error: "Confirmation is required" }
    : null;
}

function validateDefinitionChange(
  phase: MutablePhaseRow,
  input: PhaseDefinition
): PhasePlanResult | null {
  if (phase.state === "archived") {
    return { ok: false, status: 422, error: "Archived Phases are read-only" };
  }
  if (phase.frozen_at || phase.used) {
    return { ok: false, status: 422, error: "Used Phases are frozen" };
  }
  // A Replacement Draft keeps its target's Grade and may be saved with empty
  // Guidance or without ever-opened confirmation even after Undo (#614).
  if (phase.state === "replacement_draft") {
    return Number(phase.grade) !== input.grade
      ? { ok: false, status: 422, error: "A Replacement Draft cannot change Grade" }
      : null;
  }
  return validateInSequenceDefinitionChange(phase, input);
}

async function replaceQuestions(client: PoolClient, input: PhaseDefinition) {
  await client.query(`DELETE FROM holistic_mentorship_phase_questions WHERE phase_id = $1`, [input.phaseId]);
  for (const [index, question] of input.questions.entries()) {
    if (question.id) {
      await client.query(
        `INSERT INTO holistic_mentorship_phase_questions
           (id, phase_id, text, position, inserted_at, updated_at)
         VALUES ($1, $2, $3, $4, NOW(), NOW())`,
        [question.id, input.phaseId, question.text.trim(), index + 1]
      );
    } else {
      await client.query(
        `INSERT INTO holistic_mentorship_phase_questions
           (phase_id, text, position, inserted_at, updated_at)
         VALUES ($1, $2, $3, NOW(), NOW())`,
        [input.phaseId, question.text.trim(), index + 1]
      );
    }
  }
}

async function updatePhaseTransaction(
  client: PoolClient,
  input: PhaseDefinition
): Promise<PhasePlanResult> {
  const checked = await checkedPhase(
    client,
    input.phaseId,
    input.expectedRevision,
    input.programId,
  );
  if (checked.error) return checked.error;
  const phase = checked.phase;
  const invalidChange = validateDefinitionChange(phase, input);
  if (invalidChange) return invalidChange;
  const invalidGradeChange = await validateGradeChange(client, phase, input);
  if (invalidGradeChange) return invalidGradeChange;
  const ownershipError = await validateQuestionOwnership(client, input.phaseId, input.questions);
  if (ownershipError) return ownershipError;
  const updated = await client.query<{ revision: number }>(
    // Keep the Phase's current grade_id when its Grade is unchanged and fall back
    // to MIN(id) on a Grade change, so disposable test DBs with duplicate grade
    // rows for the same number never fail a scalar subquery; identical when
    // grade.number is unique.
    `UPDATE holistic_mentorship_phases p
     SET grade_id = COALESCE(
           (SELECT g.id FROM grade g WHERE g.id = p.grade_id AND g.number = $2),
           (SELECT MIN(g.id) FROM grade g WHERE g.number = $2)
         ),
         title = $3,
         guidance_markdown = $4, revision = p.revision + 1, updated_at = NOW()
     WHERE p.id = $1 AND p.revision = $5
     RETURNING p.revision`,
    [input.phaseId, input.grade, input.title.trim(), input.guidanceMarkdown, input.expectedRevision]
  );
  if (!updated.rows[0]) return { ok: false, status: 409, error: "Phase changed" };
  await replaceQuestions(client, input);
  await recordPhaseMutation(
    client,
    Number(phase.phase_plan_id),
    input.phaseId,
    "definition_updated",
    input
  );
  if (Number(phase.grade) !== input.grade) {
    await bumpPhasesRenumberedByGradeChange(client, phase, input.grade, input);
  }
  return { ok: true, id: input.phaseId, revision: updated.rows[0].revision };
}

export async function getHolisticPhasePlan(
  academicYear: string,
  programId: number,
): Promise<HolisticPhasePlan | null> {
  const plans = await query<PlanRow>(
    `SELECT id, program_id, academic_year
     FROM holistic_mentorship_phase_plans
     WHERE program_id = $1 AND academic_year = $2`,
    [programId, academicYear]
  );
  if (!plans[0]) return null;

  const rows = await query<PhaseRow>(
    `SELECT p.id, p.grade_id, g.number AS grade, p.title, p.position, p.state,
            p.replaces_phase_id, p.guidance_markdown, p.revision, p.frozen_at,
            EXISTS (SELECT 1 FROM holistic_mentorship_phase_state_transitions t
                    WHERE t.phase_id = p.id AND t.to_state = 'open') AS ever_opened,
            EXISTS (SELECT 1 FROM holistic_mentorship_post_session_notes n
                    WHERE n.phase_id = p.id) AS used,
            archived_tx.occurred_at AS archived_at,
            archived_tx.actor_email AS archived_by
     FROM holistic_mentorship_phases p
     JOIN grade g ON g.id = p.grade_id
     LEFT JOIN LATERAL (
       SELECT t.occurred_at, t.actor_email
       FROM holistic_mentorship_phase_state_transitions t
       WHERE p.state = 'archived' AND t.phase_id = p.id AND t.to_state = 'archived'
       ORDER BY t.occurred_at DESC, t.id DESC
       LIMIT 1
     ) archived_tx ON TRUE
     WHERE p.phase_plan_id = $1
     ORDER BY p.position`,
    [Number(plans[0].id)]
  );
  const questionRows = rows.length
    ? await query<QuestionRow>(
        `SELECT id, phase_id, text, position
         FROM holistic_mentorship_phase_questions
         WHERE phase_id = ANY($1::bigint[])
         ORDER BY phase_id, position`,
        [rows.map((row) => Number(row.id))]
      )
    : [];
  // Only the current Academic Year's Plan has Active Phases: in a past year's
  // Plan every opened Phase is Closed (#536).
  const activeByGrade = new Map<number, number>();
  for (const row of academicYear === CURRENT_ACADEMIC_YEAR ? rows : []) {
    if (row.state === "open") activeByGrade.set(Number(row.grade), Number(row.id));
  }
  const numbered = withHolisticPhaseNumbers(
    rows.map((row) => ({ ...row, grade: Number(row.grade) as 11 | 12 }))
  );

  return {
    id: Number(plans[0].id),
    programId: Number(plans[0].program_id),
    academicYear: plans[0].academic_year,
    editable: academicYear === CURRENT_ACADEMIC_YEAR,
    phases: numbered.map((row) => ({
      id: Number(row.id),
      number: row.number,
      gradeId: Number(row.grade_id),
      grade: row.grade,
      title: row.title,
      position: row.position,
      state: row.state,
      replacesPhaseId: row.replaces_phase_id == null ? null : Number(row.replaces_phase_id),
      archivedAt: row.state === "archived" && row.archived_at
        ? (row.archived_at instanceof Date ? row.archived_at.toISOString() : String(row.archived_at))
        : null,
      archivedBy: row.state === "archived" ? (row.archived_by ?? null) : null,
      guidanceMarkdown: row.guidance_markdown,
      revision: row.revision,
      frozen: row.frozen_at !== null,
      everOpened: row.ever_opened,
      used: row.used,
      active: activeByGrade.get(row.grade) === Number(row.id),
      questions: questionRows
        .filter((question) => Number(question.phase_id) === Number(row.id))
        .map((question) => ({ ...question, id: Number(question.id) })),
    })),
  };
}

export async function createHolisticPhasePlan(params: {
  programId: number;
  academicYear: string;
  copyFromAcademicYear?: string;
} & AuditActor): Promise<PhasePlanResult> {
  if (params.academicYear !== CURRENT_ACADEMIC_YEAR || !validateAcademicYear(params.academicYear)) {
    return { ok: false, status: 422, error: "Only the current Academic Year can be configured" };
  }
  if (params.copyFromAcademicYear && params.copyFromAcademicYear !== previousAcademicYear()) {
    return { ok: false, status: 422, error: "Only the prior Plan can be copied" };
  }
  return withTransaction(async (client) => {
    let sourcePlanId: number | null = null;
    if (params.copyFromAcademicYear) {
      const source = await client.query<{ id: number | string }>(
        `SELECT id FROM holistic_mentorship_phase_plans
         WHERE program_id = $1 AND academic_year = $2 FOR SHARE`,
        [params.programId, params.copyFromAcademicYear]
      );
      if (!source.rows[0]) return { ok: false, status: 404, error: "Prior Plan not found" };
      sourcePlanId = Number(source.rows[0].id);
      const overfull = await overfullGrade(client, sourcePlanId);
      if (overfull) return {
        ok: false, status: 422, error: `The prior Plan has more than ${HOLISTIC_PHASES_PER_GRADE} Phases in Grade ${overfull}`,
      };
    }
    const inserted = await client.query<{ id: number | string }>(
      `INSERT INTO holistic_mentorship_phase_plans (program_id, academic_year, inserted_at, updated_at)
       VALUES ($1, $2, NOW(), NOW())
       ON CONFLICT (program_id, academic_year) DO NOTHING
       RETURNING id`,
      [params.programId, params.academicYear]
    );
    if (!inserted.rows[0]) return { ok: false, status: 409, error: "Plan already exists" };
    const planId = Number(inserted.rows[0].id);

    if (sourcePlanId) {
      // Copy only Phases in the sequence (skipping Archived Phases and Replacement
      // Drafts), renumber positions from 1, and leave replaces_phase_id empty (#614).
      const copied = await client.query<{ old_id: number | string; new_id: number | string }>(
        `WITH source AS (
           SELECT p.id AS old_id, p.grade_id, p.title,
                  ROW_NUMBER() OVER (ORDER BY p.position)::int AS position,
                  p.guidance_markdown
           FROM holistic_mentorship_phases p
           WHERE p.phase_plan_id = $1 AND ${holisticPhaseInSequenceSql("p")}
         ), inserted AS (
           INSERT INTO holistic_mentorship_phases
             (phase_plan_id, grade_id, title, position, state, guidance_markdown, revision, inserted_at, updated_at)
           SELECT $2, grade_id, title, position, 'locked', guidance_markdown, 1, NOW(), NOW()
           FROM source ORDER BY position RETURNING id, position
         )
         SELECT source.old_id, inserted.id AS new_id
         FROM source JOIN inserted USING (position)`,
        [sourcePlanId, planId]
      );
      for (const phase of copied.rows) {
        await client.query(
          `INSERT INTO holistic_mentorship_phase_questions
             (phase_id, text, position, inserted_at, updated_at)
           SELECT $1, text, position, NOW(), NOW()
           FROM holistic_mentorship_phase_questions
           WHERE phase_id = $2 ORDER BY position`,
          [Number(phase.new_id), Number(phase.old_id)]
        );
        await recordPhaseMutation(
          client,
          planId,
          Number(phase.new_id),
          "created",
          params
        );
      }
    }
    return { ok: true, id: planId };
  });
}

export async function addHolisticPhase(params: {
  programId: number;
  academicYear: string;
  grade: 11 | 12;
  title: string;
  guidanceMarkdown: string;
  questions: { text: string }[];
} & AuditActor): Promise<PhasePlanResult> {
  const error = validateDefinition(params);
  if (error) return { ok: false, status: 422, error };
  if (params.academicYear !== CURRENT_ACADEMIC_YEAR) {
    return { ok: false, status: 422, error: "Prior-year Plans are read-only" };
  }
  return withTransaction(async (client) => {
    const planId = await lockPhasePlanForYear(
      client,
      params.academicYear,
      params.programId,
    );
    if (!planId) return { ok: false, status: 404, error: "Plan not found" };
    if (await gradeIsFull(client, planId, params.grade)) {
      return { ok: false, status: 422, error: holisticGradeFullError(params.grade) };
    }
    const inserted = await client.query<{ id: number | string; phase_plan_id: number | string }>(
      // Pick MIN(g.id) so disposable test DBs with duplicate grade rows for the
      // same number insert one Phase instead of colliding on position; identical
      // when grade.number is unique.
      `INSERT INTO holistic_mentorship_phases
         (phase_plan_id, grade_id, title, position, state, guidance_markdown, revision, inserted_at, updated_at)
       SELECT plan.id, (SELECT MIN(g.id) FROM grade g WHERE g.number = $5), $3,
              COALESCE((SELECT MAX(position) + 1 FROM holistic_mentorship_phases WHERE phase_plan_id = plan.id), 1),
              'locked', $4, 1, NOW(), NOW()
       FROM holistic_mentorship_phase_plans plan
       WHERE plan.program_id = $1 AND plan.academic_year = $2
         AND EXISTS (SELECT 1 FROM grade g WHERE g.number = $5)
       RETURNING id, phase_plan_id`,
      [params.programId, params.academicYear, params.title.trim(), params.guidanceMarkdown, params.grade]
    );
    const phaseId = Number(inserted.rows[0].id);
    await insertPhaseQuestions(client, phaseId, params.questions);
    await recordPhaseMutation(
      client,
      Number(inserted.rows[0].phase_plan_id),
      phaseId,
      "created",
      params
    );
    return { ok: true, id: phaseId, revision: 1 };
  });
}

export async function updateHolisticPhase(input: PhaseDefinition): Promise<PhasePlanResult> {
  const error = validateDefinition(input);
  if (error) return { ok: false, status: 422, error };
  return withTransaction((client) => updatePhaseTransaction(client, input));
}

type OpenDefinitionRow = {
  grade: number | string;
  title: string;
  guidance_markdown: string;
  question_count: number | string;
  valid_question_count: number | string;
};

function completeOpenDefinition(current: OpenDefinitionRow | undefined): current is OpenDefinitionRow {
  if (!current) return false;
  if (![11, 12].includes(Number(current.grade))) return false;
  if (!current.title.trim()) return false;
  if (!current.guidance_markdown.trim()) return false;
  const questionCount = Number(current.question_count);
  if (questionCount < 1) return false;
  return questionCount === Number(current.valid_question_count);
}

async function validateOpenReadiness(
  client: PoolClient,
  phaseId: number
): Promise<PhasePlanResult | null> {
  const definition = await client.query<OpenDefinitionRow>(
    `SELECT g.number AS grade, p.title, p.guidance_markdown, COUNT(q.id) AS question_count,
            COUNT(q.id) FILTER (WHERE BTRIM(q.text) <> '') AS valid_question_count
     FROM holistic_mentorship_phases p
     JOIN grade g ON g.id = p.grade_id
     LEFT JOIN holistic_mentorship_phase_questions q ON q.phase_id = p.id
     WHERE p.id = $1 GROUP BY p.id, g.number`,
    [phaseId]
  );
  const current = definition.rows[0];
  if (!completeOpenDefinition(current)) {
    return {
      ok: false,
      status: 422,
      error: "Complete Grade, title, Guidance, and Questions before opening",
    };
  }
  const guidanceError = validateHolisticGuidance(current.guidance_markdown);
  return guidanceError ? { ok: false, status: 422, error: guidanceError } : null;
}

function validateLockTransition(phase: MutablePhaseRow): PhasePlanResult | null {
  if (phase.replaces_phase_id != null) {
    return { ok: false, status: 422, error: HOLISTIC_REPLACEMENT_LOCK_ERROR };
  }
  if (phase.used || phase.frozen_at) {
    return { ok: false, status: 422, error: "A used Phase cannot return to Locked" };
  }
  if (phase.has_waiting_draft) {
    return {
      ok: false,
      status: 422,
      error: phase.has_undone_waiting_draft
        ? HOLISTIC_UNDONE_DRAFT_LOCK_ERROR
        : HOLISTIC_WAITING_DRAFT_LOCK_ERROR,
    };
  }
  return null;
}

async function validatePhaseStateChange(
  client: PoolClient,
  phase: MutablePhaseRow,
  input: { phaseId: number; state: "locked" | "open"; expectedClosingPhaseId?: number | null }
): Promise<PhasePlanResult | null> {
  if (phase.state === "archived") {
    return { ok: false, status: 422, error: "Archived Phases cannot change state" };
  }
  if (phase.state === "replacement_draft") {
    return { ok: false, status: 422, error: "Use Replace to make a Replacement Draft live" };
  }
  if (phase.state === input.state) {
    return { ok: true, id: input.phaseId, revision: phase.revision };
  }
  if (input.state === "locked") return validateLockTransition(phase);
  return await validateOpenOrder(client, input.phaseId) ??
    await validateExpectedClosingPhase(client, input.phaseId, input.expectedClosingPhaseId) ??
    validateOpenReadiness(client, input.phaseId);
}

// The Admin confirmed "Phase N will close". If another Admin opened or locked a
// Phase of the Grade since that confirmation was built, a different Phase (or
// none) would close, so the open is refused and the Admin is asked again.
// Runs under the Plan lock, after validateOpenOrder: no later Phase of the Grade
// is Open, so the Grade's latest Open Phase is the one this open would close.
async function validateExpectedClosingPhase(
  client: PoolClient,
  phaseId: number,
  expectedClosingPhaseId: number | null | undefined
): Promise<PhasePlanResult | null> {
  if (expectedClosingPhaseId === undefined) return null;
  const closing = await client.query<{ id: number | string }>(
    `SELECT active.id
     FROM holistic_mentorship_phases target
     JOIN holistic_mentorship_phases active
       ON active.phase_plan_id = target.phase_plan_id AND active.grade_id = target.grade_id
      AND active.state = 'open'
     WHERE target.id = $1
     ORDER BY active.position DESC LIMIT 1`,
    [phaseId]
  );
  const closingId = closing.rows[0] ? Number(closing.rows[0].id) : null;
  return closingId === expectedClosingPhaseId
    ? null
    : { ok: false, status: 409, error: HOLISTIC_CLOSING_PHASE_CHANGED_ERROR };
}

// Opening a Phase closes the Grade's earlier Phases (#536). A Phase ordered
// before one that is already Open would be Closed the moment it opened, so it
// cannot be opened.
async function validateOpenOrder(
  client: PoolClient,
  phaseId: number
): Promise<PhasePlanResult | null> {
  const later = await client.query<{ number: number | string }>(
    // The number the Admin sees for the later Phase: per Grade (#516).
    `SELECT ${holisticPhaseNumberSql("later", "later_grade.number")} AS number
     FROM holistic_mentorship_phases target
     JOIN holistic_mentorship_phases later
       ON later.phase_plan_id = target.phase_plan_id AND later.grade_id = target.grade_id
      AND later.state = 'open' AND later.position > target.position
     JOIN grade later_grade ON later_grade.id = later.grade_id
     WHERE target.id = $1
     ORDER BY later.position DESC LIMIT 1`,
    [phaseId]
  );
  return later.rows[0]
    ? {
        ok: false,
        status: 422,
        error: `This Phase cannot be opened while Phase ${Number(later.rows[0].number)}, a later Phase for this Grade, is Open`,
      }
    : null;
}

async function setPhaseStateTransaction(
  client: PoolClient,
  input: {
    programId: number;
    phaseId: number;
    expectedRevision: number;
    state: "locked" | "open";
    expectedClosingPhaseId?: number | null;
  } & AuditActor
): Promise<PhasePlanResult> {
  const checked = await checkedPhase(
    client,
    input.phaseId,
    input.expectedRevision,
    input.programId,
  );
  if (checked.error) return checked.error;
  const phase = checked.phase;
  const validation = await validatePhaseStateChange(client, phase, input);
  if (validation) return validation;
  const updated = await client.query<{ revision: number }>(
    `UPDATE holistic_mentorship_phases
     SET state = $2, revision = revision + 1, updated_at = NOW()
     WHERE id = $1 AND revision = $3 RETURNING revision`,
    [input.phaseId, input.state, input.expectedRevision]
  );
  if (!updated.rows[0]) return { ok: false, status: 409, error: "Phase changed" };
  await recordPhaseStateTransition(client, input.phaseId, phase.state, input.state, input);
  return { ok: true, id: input.phaseId, revision: updated.rows[0].revision };
}

export async function setHolisticPhaseState(input: {
  programId: number;
  phaseId: number;
  expectedRevision: number;
  state: "locked" | "open";
  confirmed: boolean;
  /**
   * For an open: the Phase the Admin's confirmation named as closing (null =
   * none). Phase Setup always sends it; a caller that omits it is not checked.
   */
  expectedClosingPhaseId?: number | null;
} & AuditActor): Promise<PhasePlanResult> {
  if (!input.confirmed) return { ok: false, status: 422, error: "Confirmation is required" };
  return withTransaction((client) => setPhaseStateTransaction(client, input));
}

export type HolisticPhaseOpenImpact = {
  /**
   * The Grade's Active Phase today, which opening this Phase closes for
   * Mentors. null when the Grade has no Open Phase yet.
   */
  closing: {
    /** Sent back with the open, so the server can tell if it has changed since. */
    id: number;
    number: number;
    /** Currently assigned Mentees of the Grade with no submitted Notes in it. */
    menteesWithoutNotes: number;
    /** How many of those have a saved, unsubmitted draft with content. */
    unsubmittedDrafts: number;
  } | null;
};

// What an Admin is told before opening a Locked Phase: who can still write in
// the Phase about to close. The Mentee set is the Mentor write scope's.
export async function getHolisticPhaseOpenImpact(
  programId: number,
  phaseId: number
): Promise<HolisticPhaseOpenImpact | null> {
  const [target] = await query<{
    phase_plan_id: number | string;
    grade_id: number | string;
    grade: number | string;
    position: number;
    academic_year: string;
  }>(
    `SELECT phase.phase_plan_id, phase.grade_id, grade.number AS grade, phase.position,
            plan.academic_year
     FROM holistic_mentorship_phases phase
     JOIN holistic_mentorship_phase_plans plan ON plan.id = phase.phase_plan_id
     JOIN grade ON grade.id = phase.grade_id
     WHERE phase.id = $1 AND plan.program_id = $2 AND phase.state = 'locked'
       AND plan.academic_year = $3`,
    [phaseId, programId, CURRENT_ACADEMIC_YEAR]
  );
  if (!target) return null;

  const [active] = await query<{ id: number | string; number: number | string }>(
    // The number the Admin sees for the Phase that closes: per Grade (#516).
    `SELECT active.id, ${holisticPhaseNumberSql("active", "active_grade.number")} AS number
     FROM holistic_mentorship_phases active
     JOIN grade active_grade ON active_grade.id = active.grade_id
     WHERE active.phase_plan_id = $1 AND active.grade_id = $2 AND active.state = 'open'
       AND active.position < $3
       AND NOT EXISTS (
         SELECT 1 FROM holistic_mentorship_phases later
         WHERE later.phase_plan_id = active.phase_plan_id AND later.grade_id = active.grade_id
           AND later.state = 'open' AND later.position > active.position
       )`,
    [Number(target.phase_plan_id), Number(target.grade_id), target.position]
  );
  if (!active) return { closing: null };

  const [counts] = await query<{ without_notes: number | string; drafts: number | string }>(
    `WITH roster_snapshot AS MATERIALIZED (
       -- Resolve the Centre membership view once for this Program and year;
       -- reading it per Mapping timed out in production (#321).
       SELECT centre_id, user_id, grade
       FROM centre_students
       WHERE program_id = $1 AND academic_year = $2 AND grade IN (11, 12)
     ), school_roster AS (
       SELECT roster_centre.school_id, roster_student.user_id
       FROM roster_snapshot roster_student
       JOIN centres roster_centre
         ON roster_centre.id = roster_student.centre_id
        AND roster_centre.program_id = $1
        AND roster_centre.is_active IS TRUE
       GROUP BY roster_centre.school_id, roster_student.user_id
       HAVING COUNT(DISTINCT roster_student.grade) = 1 AND MIN(roster_student.grade) = $3
     ), mentees AS (
       SELECT mapping.student_id
       FROM holistic_mentorship_mentor_mentee_mappings mapping
       JOIN student st ON st.id = mapping.student_id AND st.status IS DISTINCT FROM 'dropout'
       JOIN school_roster roster
         ON roster.user_id = st.user_id AND roster.school_id = mapping.school_id
       WHERE mapping.program_id = $1 AND mapping.academic_year = $2 AND mapping.ended_at IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM holistic_mentorship_privacy_deletions deletion
           WHERE deletion.student_id = mapping.student_id
         )
     )
     SELECT COUNT(DISTINCT mentees.student_id)
              FILTER (WHERE notes.state IS DISTINCT FROM 'submitted') AS without_notes,
            COUNT(DISTINCT mentees.student_id) FILTER (WHERE notes.state = 'draft' AND (
              EXISTS (SELECT 1 FROM holistic_mentorship_post_session_answers answer
                      WHERE answer.notes_id = notes.id)
              OR EXISTS (SELECT 1 FROM holistic_mentorship_post_session_note_challenges challenge
                         WHERE challenge.notes_id = notes.id))) AS drafts
     FROM mentees
     LEFT JOIN holistic_mentorship_post_session_notes notes
       ON notes.student_id = mentees.student_id AND notes.phase_id = $4`,
    [programId, target.academic_year, Number(target.grade), Number(active.id)]
  );
  return {
    closing: {
      id: Number(active.id),
      number: Number(active.number),
      menteesWithoutNotes: Number(counts?.without_notes ?? 0),
      unsubmittedDrafts: Number(counts?.drafts ?? 0),
    },
  };
}

type DeletePhaseInput = {
  programId: number;
  phaseId: number;
  expectedRevision: number;
} & AuditActor;

async function compactLaterPhases(
  client: PoolClient,
  laterPhases: ReorderPhaseRow[],
  actor: AuditActor
) {
  if (!laterPhases.length) return;
  const laterIds = laterPhases.map((row) => Number(row.id));
  await client.query(
    `UPDATE holistic_mentorship_phases SET position = position + 10000
     WHERE id = ANY($1::bigint[])`,
    [laterIds]
  );
  await client.query(
    `UPDATE holistic_mentorship_phases
     SET position = position - 10001, revision = revision + 1, updated_at = NOW()
     WHERE id = ANY($1::bigint[])`,
    [laterIds]
  );
  for (const phase of laterPhases) {
    await recordPhaseMutation(
      client,
      Number(phase.phase_plan_id),
      Number(phase.id),
      "reordered",
      actor
    );
  }
}

// Shifts later Phases by +1 (Prepare) or -1 (draft delete) in two statements
// because hm_phases_plan_position_unique is not deferrable. No revision bump
// and no reordered audit rows: no visible Phase number changes, and bumping
// revisions would break open Notes forms in other Phases (#614).
async function shiftLaterPositionsSilently(
  client: PoolClient,
  laterIds: number[],
  delta: 1 | -1,
) {
  if (!laterIds.length) return;
  await client.query(
    `UPDATE holistic_mentorship_phases SET position = position + 10000
     WHERE id = ANY($1::bigint[])`,
    [laterIds]
  );
  await client.query(
    `UPDATE holistic_mentorship_phases SET position = position - $2
     WHERE id = ANY($1::bigint[])`,
    [laterIds, 10000 - delta]
  );
}

async function lockLaterPhaseIds(
  client: PoolClient,
  phasePlanId: number,
  position: number,
): Promise<number[]> {
  const later = await client.query<{ id: number | string }>(
    `SELECT id FROM holistic_mentorship_phases
     WHERE phase_plan_id = $1 AND position > $2
     ORDER BY position FOR UPDATE`,
    [phasePlanId, position]
  );
  return later.rows.map((row) => Number(row.id));
}

async function deletePhaseRowAndQuestions(
  client: PoolClient,
  phasePlanId: number,
  input: DeletePhaseInput,
) {
  await client.query(`DELETE FROM holistic_mentorship_phase_questions WHERE phase_id = $1`, [input.phaseId]);
  await recordPhaseMutation(client, phasePlanId, input.phaseId, "deleted", input);
  await client.query(
    `DELETE FROM holistic_mentorship_phases WHERE id = $1 AND revision = $2`,
    [input.phaseId, input.expectedRevision],
  );
}

async function deleteReplacementDraftTransaction(
  client: PoolClient,
  phase: MutablePhaseRow,
  input: DeletePhaseInput,
): Promise<PhasePlanResult> {
  if (phase.ever_opened || phase.used || phase.frozen_at) {
    return { ok: false, status: 422, error: "A Replacement Draft that has been live cannot be deleted" };
  }
  const laterIds = await lockLaterPhaseIds(client, Number(phase.phase_plan_id), phase.position);
  await deletePhaseRowAndQuestions(client, Number(phase.phase_plan_id), input);
  await shiftLaterPositionsSilently(client, laterIds, -1);
  return { ok: true, id: input.phaseId };
}

async function deletePhaseTransaction(
  client: PoolClient,
  input: DeletePhaseInput
): Promise<PhasePlanResult> {
  const checked = await checkedPhase(
    client,
    input.phaseId,
    input.expectedRevision,
    input.programId,
  );
  if (checked.error) return checked.error;
  const phase = checked.phase;
  if (phase.state === "replacement_draft") {
    return deleteReplacementDraftTransaction(client, phase, input);
  }
  if (immutablePhase(phase)) {
    return { ok: false, status: 422, error: "Only never-opened, unused Locked Phases can be deleted" };
  }
  const later = await client.query<ReorderPhaseRow>(
    `SELECT p.id, p.phase_plan_id, p.position, p.revision, p.state, p.frozen_at,
            EXISTS (SELECT 1 FROM holistic_mentorship_phase_state_transitions t
                    WHERE t.phase_id = p.id AND t.to_state = 'open') AS ever_opened,
            EXISTS (SELECT 1 FROM holistic_mentorship_post_session_notes n
                    WHERE n.phase_id = p.id) AS used
     FROM holistic_mentorship_phases p
     WHERE p.phase_plan_id = $1 AND p.position > $2
     ORDER BY p.position FOR UPDATE`,
    [Number(phase.phase_plan_id), phase.position]
  );
  if (later.rows.some(immutablePhase)) {
    return { ok: false, status: 422, error: "Deleting this Phase would move an opened or used Phase" };
  }
  await deletePhaseRowAndQuestions(client, Number(phase.phase_plan_id), input);
  await compactLaterPhases(client, later.rows, input);
  return { ok: true, id: input.phaseId };
}

export async function deleteHolisticPhase(input: DeletePhaseInput): Promise<PhasePlanResult> {
  return withTransaction((client) => deletePhaseTransaction(client, input));
}

async function loadReorderPhases(
  client: PoolClient,
  academicYear: string,
  programId: number,
): Promise<ReorderPlanRow[]> {
  const result = await client.query<ReorderPlanRow>(
    // Grade is a subquery so the shared grade row is not locked.
    `SELECT p.id, p.phase_plan_id, p.position, p.revision, p.state, p.frozen_at,
            (SELECT number FROM grade WHERE id = p.grade_id) AS grade,
            EXISTS (SELECT 1 FROM holistic_mentorship_phase_state_transitions t
                    WHERE t.phase_id = p.id AND t.to_state = 'open') AS ever_opened,
            EXISTS (SELECT 1 FROM holistic_mentorship_post_session_notes n
                    WHERE n.phase_id = p.id) AS used
     FROM holistic_mentorship_phases p
     JOIN holistic_mentorship_phase_plans plan ON plan.id = p.phase_plan_id
     WHERE plan.program_id = $1 AND plan.academic_year = $2
       AND ${holisticPhaseInSequenceSql("p")}
     ORDER BY p.position FOR UPDATE`,
    [programId, academicYear]
  );
  return result.rows;
}

// A Phase's number depends on the Grades of the Phases before it (issue #516), so a
// Phase that stays in place could still be renumbered by others moving past it.
// Every position therefore keeps its Grade: Phases only trade places within a Grade,
// so the place in its Grade of every position, and of every Phase that does not
// move, stays the same. Revisions are checked first, so a stale page gets 409.
function validateReorder(
  rows: ReorderPlanRow[],
  requestedPhases: { id: number; expectedRevision: number }[]
): PhasePlanResult | null {
  if (!samePhaseSet(rows, requestedPhases)) {
    return { ok: false, status: 409, error: "Phase order changed" };
  }
  const byId = new Map(rows.map((row) => [Number(row.id), row]));
  for (const requested of requestedPhases) {
    const revisionError = reorderRevisionError(byId.get(requested.id), requested.expectedRevision);
    if (revisionError) return revisionError;
  }
  for (const [index, requested] of requestedPhases.entries()) {
    const row = byId.get(requested.id)!;
    if (row.position === rows[index].position) continue;
    if (String(row.grade) !== String(rows[index].grade)) {
      return { ok: false, status: 422, error: "Phases can be reordered only within their Grade" };
    }
    if (immutablePhase(row)) {
      return {
        ok: false,
        status: 422,
        error: "Only never-opened, unused Locked Phases can be reordered",
      };
    }
  }
  return null;
}

function samePhaseSet(
  rows: ReorderPhaseRow[],
  requestedPhases: { id: number }[]
): boolean {
  return rows.length === requestedPhases.length &&
    new Set(requestedPhases.map((phase) => phase.id)).size === rows.length;
}

function reorderRevisionError(
  row: ReorderPhaseRow | undefined,
  expectedRevision: number
): PhasePlanResult | null {
  if (row?.revision === expectedRevision) return null;
  return { ok: false, status: 409, error: "Phase changed", currentRevision: row?.revision };
}

function immutablePhase(row: ReorderPhaseRow): boolean {
  return [row.state !== "locked", row.ever_opened, row.used, Boolean(row.frozen_at)].some(Boolean);
}

function reorderedPhaseIds(
  rows: ReorderPhaseRow[],
  requestedPhases: { id: number; expectedRevision: number }[]
): number[] {
  const byId = new Map(rows.map((row) => [Number(row.id), row]));
  return requestedPhases
    .filter((phase, index) => byId.get(phase.id)!.position !== rows[index].position)
    .map((phase) => phase.id);
}

async function persistReorder(
  client: PoolClient,
  rows: ReorderPhaseRow[],
  requestedPhases: { id: number; expectedRevision: number }[],
  changedIds: number[],
  actor: AuditActor
) {
  const byId = new Map(rows.map((row) => [Number(row.id), row]));
  await client.query(
    `UPDATE holistic_mentorship_phases SET position = position + 10000 WHERE id = ANY($1::bigint[])`,
    [changedIds]
  );
  const changed = new Set(changedIds);
  for (const [index, phase] of requestedPhases.entries()) {
    if (!changed.has(phase.id)) continue;
    await client.query(
      `UPDATE holistic_mentorship_phases
       SET position = $2, revision = revision + 1, updated_at = NOW()
       WHERE id = $1 AND revision = $3`,
      [phase.id, rows[index].position, phase.expectedRevision]
    );
    await recordPhaseMutation(
      client,
      Number(byId.get(phase.id)!.phase_plan_id),
      phase.id,
      "reordered",
      actor
    );
  }
}

async function reorderPhaseTransaction(
  client: PoolClient,
  input: {
    programId: number;
    academicYear: string;
    phases: { id: number; expectedRevision: number }[];
  } & AuditActor
): Promise<PhasePlanResult> {
  const planId = await lockPhasePlanForYear(
    client,
    input.academicYear,
    input.programId,
  );
  if (!planId) return { ok: false, status: 409, error: "Phase order changed" };
  const rows = await loadReorderPhases(
    client,
    input.academicYear,
    input.programId,
  );
  const validationError = validateReorder(rows, input.phases);
  if (validationError) return validationError;
  const changedIds = reorderedPhaseIds(rows, input.phases);
  if (!changedIds.length) return { ok: true };
  await persistReorder(client, rows, input.phases, changedIds, input);
  return { ok: true };
}

export async function reorderHolisticPhases(input: {
  programId: number;
  academicYear: string;
  phases: { id: number; expectedRevision: number }[];
} & AuditActor): Promise<PhasePlanResult> {
  if (input.academicYear !== CURRENT_ACADEMIC_YEAR || input.phases.length < 2) {
    return { ok: false, status: 422, error: "Invalid Phase order" };
  }
  return withTransaction((client) => reorderPhaseTransaction(client, input));
}

async function hasLaterOpenPhaseInGrade(
  client: PoolClient,
  phasePlanId: number,
  gradeId: number,
  position: number,
): Promise<boolean> {
  const later = await client.query(
    `SELECT 1
     FROM holistic_mentorship_phases later
     WHERE later.phase_plan_id = $1
       AND later.grade_id = $2
       AND later.state = 'open'
       AND later.position > $3
     LIMIT 1`,
    [phasePlanId, gradeId, position]
  );
  return later.rows.length > 0;
}

export type PrepareHolisticPhaseReplacementInput = {
  programId: number;
  phaseId: number;
  expectedRevision: number;
  title: string;
  guidanceMarkdown: string;
  questions: { text: string }[];
} & AuditActor;

async function prepareReplacementTransaction(
  client: PoolClient,
  input: PrepareHolisticPhaseReplacementInput,
): Promise<PhasePlanResult> {
  const checked = await checkedPhase(
    client,
    input.phaseId,
    input.expectedRevision,
    input.programId,
  );
  if (checked.error) return checked.error;
  const target = checked.phase;
  const planId = Number(target.phase_plan_id);
  const gradeId = Number(target.grade_id);
  if (
    target.state !== "open" ||
    (await hasLaterOpenPhaseInGrade(client, planId, gradeId, target.position))
  ) {
    return { ok: false, status: 422, error: "Only a Grade's Active Phase can be replaced" };
  }
  const existing = await client.query(
    `SELECT 1 FROM holistic_mentorship_phases WHERE replaces_phase_id = $1 LIMIT 1`,
    [input.phaseId]
  );
  if (existing.rows.length > 0) {
    return { ok: false, status: 409, error: HOLISTIC_REPLACEMENT_ALREADY_EXISTS_ERROR };
  }
  const laterIds = await lockLaterPhaseIds(client, planId, target.position);
  await shiftLaterPositionsSilently(client, laterIds, 1);
  const inserted = await client.query<{ id: number | string }>(
    `INSERT INTO holistic_mentorship_phases
       (phase_plan_id, grade_id, title, position, state, replaces_phase_id,
        guidance_markdown, revision, inserted_at, updated_at)
     VALUES ($1, $2, $3, $4, 'replacement_draft', $5, $6, 1, NOW(), NOW())
     RETURNING id`,
    [planId, gradeId, input.title.trim(), target.position + 1, input.phaseId, input.guidanceMarkdown]
  );
  const draftId = Number(inserted.rows[0].id);
  await insertPhaseQuestions(client, draftId, input.questions);
  await recordPhaseMutation(client, planId, draftId, "created", input);
  return { ok: true, id: draftId, revision: 1 };
}

export async function prepareHolisticPhaseReplacement(
  input: PrepareHolisticPhaseReplacementInput,
): Promise<PhasePlanResult> {
  const error = validatePhaseContent(input);
  if (error) return { ok: false, status: 422, error };
  return withTransaction((client) => prepareReplacementTransaction(client, input));
}

export type ReplaceHolisticPhaseInput = {
  programId: number;
  phaseId: number;
  expectedRevision: number;
  expectedArchivingPhaseId: number;
  confirmed: boolean;
} & AuditActor;

type ReplacementTargetRow = {
  id: number | string;
  phase_plan_id: number | string;
  grade_id: number | string;
  position: number;
  state: HolisticPhaseState;
  number: number | string;
};

async function validateReplacementTarget(
  client: PoolClient,
  targetId: number,
  planId: number,
  expectedArchivingPhaseId: number,
): Promise<PhasePlanResult | null> {
  const result = await client.query<ReplacementTargetRow>(
    `SELECT p.id, p.phase_plan_id, p.grade_id, p.position, p.state,
            ${holisticPhaseNumberSql("p", "g.number")} AS number
     FROM holistic_mentorship_phases p
     JOIN grade g ON g.id = p.grade_id
     WHERE p.id = $1 AND p.phase_plan_id = $2
     FOR UPDATE OF p`,
    [targetId, planId]
  );
  const target = result.rows[0];
  if (
    !target ||
    target.state !== "open" ||
    (await hasLaterOpenPhaseInGrade(client, planId, Number(target.grade_id), target.position))
  ) {
    return {
      ok: false,
      status: 409,
      error: holisticReplaceTargetNotActiveError(Number(target?.number ?? 0)),
    };
  }
  if (Number(target.id) !== expectedArchivingPhaseId) {
    return { ok: false, status: 409, error: HOLISTIC_REPLACE_CONFIRMATION_STALE_ERROR };
  }
  return null;
}

// Thrown inside a multi-UPDATE transaction when a later UPDATE matches no row
// after an earlier UPDATE already mutated state, so withTransaction rolls back
// instead of committing a half-applied state change.
class PhaseStateConflictError extends Error {
  readonly result: PhasePlanResult = { ok: false, status: 409, error: "Phase changed" };
}

async function runConflictSafeTransaction(
  fn: (client: PoolClient) => Promise<PhasePlanResult>,
): Promise<PhasePlanResult> {
  try {
    return await withTransaction(fn);
  } catch (error) {
    if (error instanceof PhaseStateConflictError) return error.result;
    throw error;
  }
}

async function replacePhaseTransaction(
  client: PoolClient,
  input: ReplaceHolisticPhaseInput,
): Promise<PhasePlanResult> {
  const checked = await checkedPhase(
    client,
    input.phaseId,
    input.expectedRevision,
    input.programId,
  );
  if (checked.error) return checked.error;
  const draft = checked.phase;
  if (draft.state !== "replacement_draft" || draft.replaces_phase_id == null) {
    return { ok: false, status: 422, error: "Only a Replacement Draft can replace a Phase" };
  }
  const targetId = Number(draft.replaces_phase_id);
  const targetError = await validateReplacementTarget(
    client,
    targetId,
    Number(draft.phase_plan_id),
    input.expectedArchivingPhaseId,
  );
  if (targetError) return targetError;
  const readinessError = await validateOpenReadiness(client, input.phaseId);
  if (readinessError) return readinessError;

  const archived = await client.query<{ revision: number }>(
    `UPDATE holistic_mentorship_phases
     SET state = 'archived', revision = revision + 1, updated_at = NOW()
     WHERE id = $1 AND state = 'open'
     RETURNING revision`,
    [targetId]
  );
  if (!archived.rows[0]) return { ok: false, status: 409, error: "Phase changed" };
  const opened = await client.query<{ revision: number }>(
    `UPDATE holistic_mentorship_phases
     SET state = 'open', revision = revision + 1, updated_at = NOW()
     WHERE id = $1 AND revision = $2 AND state = 'replacement_draft'
     RETURNING revision`,
    [input.phaseId, input.expectedRevision]
  );
  if (!opened.rows[0]) throw new PhaseStateConflictError();
  await recordPhaseStateTransition(client, targetId, "open", "archived", input);
  await recordPhaseStateTransition(client, input.phaseId, "replacement_draft", "open", input);
  return { ok: true, id: input.phaseId, revision: opened.rows[0].revision };
}

export async function replaceHolisticPhase(
  input: ReplaceHolisticPhaseInput,
): Promise<PhasePlanResult> {
  if (!input.confirmed) return { ok: false, status: 422, error: "Confirmation is required" };
  return runConflictSafeTransaction((client) => replacePhaseTransaction(client, input));
}

export type UndoHolisticPhaseReplacementInput = {
  programId: number;
  phaseId: number;
  expectedRevision: number;
  confirmed: boolean;
} & AuditActor;

function validateUndoPhasePreconditions(phase: MutablePhaseRow): PhasePlanResult | null {
  if (phase.used || phase.frozen_at) {
    return { ok: false, status: 422, error: "Replacement cannot be undone after Mentor notes exist" };
  }
  if (phase.has_waiting_draft) {
    return {
      ok: false,
      status: 422,
      error: phase.has_undone_waiting_draft
        ? HOLISTIC_UNDONE_DRAFT_UNDO_ERROR
        : HOLISTIC_WAITING_DRAFT_UNDO_ERROR,
    };
  }
  return null;
}

async function validateUndoReplacement(
  client: PoolClient,
  phase: MutablePhaseRow,
): Promise<{ replacedId: number; error: null } | { replacedId: null; error: PhasePlanResult }> {
  const planId = Number(phase.phase_plan_id);
  const isActiveReplacement =
    phase.state === "open" &&
    phase.replaces_phase_id != null &&
    !(await hasLaterOpenPhaseInGrade(client, planId, Number(phase.grade_id), phase.position));
  if (!isActiveReplacement) {
    return { replacedId: null, error: { ok: false, status: 422, error: "Only an Active replacement Phase can be undone" } };
  }
  const preconditionError = validateUndoPhasePreconditions(phase);
  if (preconditionError) return { replacedId: null, error: preconditionError };
  const replacedId = Number(phase.replaces_phase_id);
  const replaced = await client.query<{ id: number | string; state: HolisticPhaseState }>(
    `SELECT id, state FROM holistic_mentorship_phases
     WHERE id = $1 AND phase_plan_id = $2
     FOR UPDATE`,
    [replacedId, planId]
  );
  if (replaced.rows[0]?.state !== "archived") {
    return { replacedId: null, error: { ok: false, status: 422, error: "The replaced Phase is no longer Archived" } };
  }
  return { replacedId, error: null };
}

async function undoReplacementTransaction(
  client: PoolClient,
  input: UndoHolisticPhaseReplacementInput,
): Promise<PhasePlanResult> {
  const checked = await checkedPhase(
    client,
    input.phaseId,
    input.expectedRevision,
    input.programId,
  );
  if (checked.error) return checked.error;
  const validated = await validateUndoReplacement(client, checked.phase);
  if (validated.error) return validated.error;
  const reverted = await client.query<{ revision: number }>(
    `UPDATE holistic_mentorship_phases
     SET state = 'replacement_draft', revision = revision + 1, updated_at = NOW()
     WHERE id = $1 AND revision = $2 AND state = 'open'
     RETURNING revision`,
    [input.phaseId, input.expectedRevision]
  );
  if (!reverted.rows[0]) return { ok: false, status: 409, error: "Phase changed" };
  const restored = await client.query<{ revision: number }>(
    `UPDATE holistic_mentorship_phases
     SET state = 'open', revision = revision + 1, updated_at = NOW()
     WHERE id = $1 AND state = 'archived'
     RETURNING revision`,
    [validated.replacedId]
  );
  if (!restored.rows[0]) throw new PhaseStateConflictError();
  await recordPhaseStateTransition(client, input.phaseId, "open", "replacement_draft", input);
  await recordPhaseStateTransition(client, validated.replacedId, "archived", "open", input);
  return { ok: true, id: input.phaseId, revision: reverted.rows[0].revision };
}

export async function undoHolisticPhaseReplacement(
  input: UndoHolisticPhaseReplacementInput,
): Promise<PhasePlanResult> {
  if (!input.confirmed) return { ok: false, status: 422, error: "Confirmation is required" };
  return runConflictSafeTransaction((client) => undoReplacementTransaction(client, input));
}

export type HolisticPhaseReplaceImpact = {
  programName: string;
  archiving: {
    id: number;
    number: number;
    title: string;
    submittedNotes: number;
    unsubmittedDrafts: number;
    followUpNotes: number;
  };
};

// What an Admin is told before confirming Replace (#614): the Program name,
// the Phase that will be archived, and counts over every Notes row on that Phase.
export async function getHolisticPhaseReplaceImpact(
  programId: number,
  draftPhaseId: number,
): Promise<HolisticPhaseReplaceImpact | null> {
  const [target] = await query<{
    id: number | string;
    number: number | string;
    title: string;
    program_name: string;
  }>(
    `SELECT target.id, ${holisticPhaseNumberSql("target", "target_grade.number")} AS number,
            target.title, program.name AS program_name
     FROM holistic_mentorship_phases draft
     JOIN holistic_mentorship_phase_plans plan ON plan.id = draft.phase_plan_id
     JOIN program ON program.id = plan.program_id
     JOIN holistic_mentorship_phases target ON target.id = draft.replaces_phase_id
     JOIN grade target_grade ON target_grade.id = target.grade_id
     WHERE draft.id = $1
       AND plan.program_id = $2
       AND draft.state = 'replacement_draft'
       AND plan.academic_year = $3`,
    [draftPhaseId, programId, CURRENT_ACADEMIC_YEAR]
  );
  if (!target) return null;

  const targetId = Number(target.id);
  const [counts] = await query<{
    submitted_notes: number | string;
    unsubmitted_drafts: number | string;
    follow_up_notes: number | string;
  }>(
    `SELECT
       (SELECT COUNT(DISTINCT notes.student_id)
        FROM holistic_mentorship_post_session_notes notes
        WHERE notes.phase_id = $1 AND notes.state = 'submitted') AS submitted_notes,
       (SELECT COUNT(DISTINCT notes.student_id)
        FROM holistic_mentorship_post_session_notes notes
        WHERE notes.phase_id = $1 AND notes.state = 'draft'
          AND (EXISTS (SELECT 1 FROM holistic_mentorship_post_session_answers answer
                       WHERE answer.notes_id = notes.id)
            OR EXISTS (SELECT 1 FROM holistic_mentorship_post_session_note_challenges challenge
                       WHERE challenge.notes_id = notes.id))) AS unsubmitted_drafts,
       (SELECT COUNT(*)
        FROM holistic_mentorship_follow_up_notes follow_up
        WHERE follow_up.phase_id = $1) AS follow_up_notes`,
    [targetId]
  );

  return {
    programName: target.program_name,
    archiving: {
      id: targetId,
      number: Number(target.number),
      title: target.title,
      submittedNotes: Number(counts?.submitted_notes ?? 0),
      unsubmittedDrafts: Number(counts?.unsubmitted_drafts ?? 0),
      followUpNotes: Number(counts?.follow_up_notes ?? 0),
    },
  };
}
