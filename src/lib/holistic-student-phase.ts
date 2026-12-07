import {
  CURRENT_ACADEMIC_YEAR,
  isHolisticHistoricalImportProgramId,
} from "./constants";
import { query } from "./db";
import {
  knownHolisticChallengeCategories,
  type HolisticChallengeCategoryCode,
} from "./holistic-challenge-categories";
import {
  holisticPhaseInSequenceSql,
  isHolisticPhaseInSequence,
  withHolisticPhaseNumbers,
  type HolisticPhaseState,
} from "./holistic-phase-number";
import {
  HOLISTIC_FOLLOW_UP_QUESTIONS,
  type HolisticFollowUpNote,
} from "./holistic-follow-up-questions";

export type HolisticPhaseProgress = "pending" | "skipped" | "completed";

export type HolisticPhaseTimeline = {
  id: number;
  position: number;
  state?: HolisticPhaseState;
  replacesPhaseId?: number | null;
  transitions: Array<{
    toState: HolisticPhaseState;
    occurredAt: string;
  }>;
};

export type HolisticPhaseNotesState = {
  phaseId: number;
  state: "draft" | "submitted";
};

type ApplicablePhase = {
  id: number;
  number: number;
  grade: 11 | 12;
  title: string;
};

export function buildHolisticApplicablePhases<T extends ApplicablePhase>(input: {
  currentGrade: 11 | 12;
  entryGrade: 11 | 12;
  hasPriorYearMapping: boolean;
  currentPhases: T[];
  priorGrade11Phases: T[];
}): Array<T | { phaseId: null; number: number; title: string; placeholder: true }> {
  if (input.currentGrade === 11) {
    return input.currentPhases.filter(({ grade }) => grade === 11);
  }
  const currentGrade12 = input.currentPhases.filter(({ grade }) => grade === 12);
  if (input.entryGrade === 11 && input.hasPriorYearMapping) {
    return [...input.priorGrade11Phases, ...currentGrade12];
  }
  return currentGrade12;
}

export type HolisticStudentContext = {
  label: "Student Profile" | "Historical notes" | `From Phase ${number} - ${string}`;
  items: Array<{ label: string; content: string }>;
  lastUpdatedAt?: string;
  // Notes-based context only, from the same source Notes as the items.
  challengeCategories?: HolisticChallengeCategoryCode[];
  regeneration?: HolisticProfileRegeneration | null;
  /**
   * False on an Archived entry-Grade first Phase: Profile context stays visible,
   * while Regenerate is offered only on the live first Phase (#614).
   */
  canRegenerateProfile?: boolean;
} | {
  label: null;
  items: [];
  missing: "Profile unavailable" | "No previous session notes available";
  regeneration?: HolisticProfileRegeneration | null;
  canRegenerateProfile?: boolean;
};

export type HolisticProfileRegeneration = {
  requestKey: string;
  state: "queued" | "running" | "completed" | "failed";
  errorCode: string | null;
};

export type HolisticPhaseSummary =
  | { phaseId: null; number: number; title: string; placeholder: true }
  | { phaseId: number; number: number; title: string; locked: true }
  | {
      phaseId: number;
      number: number;
      title: string;
      grade: 11 | 12;
      academicYear: string;
      locked: false;
      archived?: false;
      active: boolean;
      /**
       * Opened, but no longer the Active Phase of the Mentee's current Grade:
       * Notes stay readable and nothing can be added or changed (#536).
       */
      closed: boolean;
      progress: HolisticPhaseProgress;
      draftSaved: boolean;
    }
  | {
      phaseId: number;
      number: number;
      title: string;
      grade: 11 | 12;
      academicYear: string;
      locked: false;
      /** Replaced by a newer Phase; read-only for non-Teacher viewers (#614). */
      archived: true;
      active: false;
      closed: false;
      progress: HolisticPhaseProgress;
      draftSaved: boolean;
    };

type HolisticSelectedPhaseNotes = {
  state: "draft" | "submitted";
  revision: number;
  authorName: string | null;
  firstSubmittedAt: string | null;
  lastEditedAt: string;
  answers?: Array<{ questionId: number; question: string; answer: string }>;
  challengeCategories?: HolisticChallengeCategoryCode[];
};

type HolisticSelectedPhaseContent = {
  revision: number;
  mappingId: number | null;
  notesRevision: number;
  canEditNotes: boolean;
  guidanceMarkdown: string;
  context: HolisticStudentContext;
  questions: Array<{ questionId: number; text: string; position: number }>;
  notes: null | HolisticSelectedPhaseNotes;
  followUpNotes: HolisticFollowUpNote[];
};

export type HolisticStudentPhaseDetail = {
  student: { id: number; name: string; externalStudentId: string | null; grade: 11 | 12 };
  phases: HolisticPhaseSummary[];
  selectedPhase:
    | HolisticPhaseSummary
    | (Extract<HolisticPhaseSummary, { locked: false; archived?: false }> & HolisticSelectedPhaseContent)
    | (Extract<HolisticPhaseSummary, { archived: true }> & HolisticSelectedPhaseContent & {
        canEditNotes: false;
        notes: null | (HolisticSelectedPhaseNotes & { state: "submitted" });
      });
  readOnly: boolean;
};

type ContextInput = {
  targetPhaseId: number;
  phases: Array<{ id: number; number: number; title: string; grade?: 11 | 12; state?: HolisticPhaseState }>;
  submittedNotes: Array<{
    phaseId: number;
    lastEditedAt: string;
    answers: Array<{ question: string; answer: string }>;
    challengeCategories: HolisticChallengeCategoryCode[];
  }>;
  profile: Array<{ title: string; summary: string }> | null;
  historicalAnswers: Array<{ question: string; answer: string | null }> | null;
  launchGrade12: boolean;
  entryGradeFirstPhaseId: number | null;
  profileRegeneration?: HolisticProfileRegeneration | null;
};

function resolvePriorPhaseNotesContext(
  phases: ContextInput["phases"],
  targetIndex: number,
  submittedNotes: ContextInput["submittedNotes"],
): HolisticStudentContext | null {
  const submittedByPhase = new Map(submittedNotes.map((notes) => [notes.phaseId, notes]));
  for (let index = targetIndex - 1; index >= 0; index -= 1) {
    const sourcePhase = phases[index];
    // Archived Phases stay in the list so an Archived target is found, but never
    // feed "From Phase N" context (#614).
    if (sourcePhase.state !== undefined && !isHolisticPhaseInSequence(sourcePhase.state)) continue;
    const notes = submittedByPhase.get(sourcePhase.id);
    if (notes) {
      return {
        label: `From Phase ${sourcePhase.number} - ${sourcePhase.title}`,
        items: notes.answers.map(({ question, answer }) => ({ label: question, content: answer })),
        lastUpdatedAt: notes.lastEditedAt,
        challengeCategories: notes.challengeCategories,
      };
    }
  }
  return null;
}

function gradesCompatible(a: 11 | 12 | undefined, b: 11 | 12 | undefined): boolean {
  return a === undefined || b === undefined || a === b;
}

function isArchivedEntryGradeFirstPhase(
  phases: ContextInput["phases"],
  targetIndex: number,
  entryGradeFirstPhaseId: number | null,
): boolean {
  const targetPhase = phases[targetIndex];
  if (targetPhase?.state !== "archived" || entryGradeFirstPhaseId === null) return false;
  const entryFirstIndex = phases.findIndex(({ id }) => id === entryGradeFirstPhaseId);
  return entryFirstIndex >= 0 && targetIndex < entryFirstIndex &&
    gradesCompatible(targetPhase.grade, phases[entryFirstIndex].grade);
}

function resolveStudentProfileContext(
  input: Pick<ContextInput, "profile" | "profileRegeneration">,
  isArchivedEntryFirst: boolean,
): HolisticStudentContext {
  const regeneration = input.profileRegeneration === undefined
    ? {}
    : { regeneration: input.profileRegeneration };
  const regenerateFlag = isArchivedEntryFirst ? { canRegenerateProfile: false as const } : {};
  return input.profile
    ? {
        label: "Student Profile",
        items: input.profile.map(({ title, summary }) => ({ label: title, content: summary })),
        ...regeneration,
        ...regenerateFlag,
      }
    : { label: null, items: [], missing: "Profile unavailable", ...regeneration, ...regenerateFlag };
}

export function resolveHolisticStudentContext(input: ContextInput): HolisticStudentContext {
  const targetIndex = input.phases.findIndex(({ id }) => id === input.targetPhaseId);
  const priorNotes = resolvePriorPhaseNotesContext(input.phases, targetIndex, input.submittedNotes);
  if (priorNotes) return priorNotes;

  if (input.launchGrade12 && input.historicalAnswers?.some(({ answer }) => answer?.trim())) {
    return {
      label: "Historical notes",
      items: input.historicalAnswers.map(({ question, answer }) => ({
        label: question,
        content: answer?.trim() || "No response recorded",
      })),
    };
  }
  // An Archived Phase that sat before any in-sequence Phase of the entry Grade
  // had the Student Profile as its context when Mentors used it, without Regenerate (#614).
  const isArchivedEntryFirst = isArchivedEntryGradeFirstPhase(
    input.phases,
    targetIndex,
    input.entryGradeFirstPhaseId,
  );
  if (input.targetPhaseId === input.entryGradeFirstPhaseId || isArchivedEntryFirst) {
    return resolveStudentProfileContext(input, isArchivedEntryFirst);
  }
  return {
    label: null,
    items: [],
    missing: "No previous session notes available",
  };
}

export function deriveHolisticPhaseProgress(
  phases: HolisticPhaseTimeline[],
  firstMappingAt: string | null,
  notes: HolisticPhaseNotesState[]
): Map<number, HolisticPhaseProgress> {
  const mappingTime = firstMappingAt ? Date.parse(firstMappingAt) : null;
  const positionById = new Map(phases.map((phase) => [phase.id, phase.position]));
  const activePosition = mappingTime === null
    ? null
    : phases.reduce<number | null>((latest, phase) => {
        const stateAtMapping = phase.transitions
          .filter(({ occurredAt }) => Date.parse(occurredAt) <= mappingTime)
          .sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt))
          .at(-1)?.toState ?? "locked";
        // Only "open" counts as open; transitions to locked, archived or
        // replacement_draft mean the Phase was not open at that moment (#614).
        if (stateAtMapping !== "open") return latest;
        // A Replacement Draft takes part at the position of the Phase it replaces,
        // so an undone replacement keeps earlier Phases Skipped and the restored Phase Pending (#614).
        const effectivePosition = phase.state === "replacement_draft" && phase.replacesPhaseId != null
          ? (positionById.get(phase.replacesPhaseId) ?? phase.position)
          : phase.position;
        return latest === null || effectivePosition > latest ? effectivePosition : latest;
      }, null);
  const notesByPhase = new Map(notes.map((item) => [item.phaseId, item.state]));

  return new Map(phases.map((phase) => [
    phase.id,
    notesByPhase.get(phase.id) === "submitted"
      ? "completed"
      : activePosition !== null && phase.position < activePosition && !notesByPhase.has(phase.id)
        ? "skipped"
        : "pending",
  ]));
}

type StudentRow = {
  student_id: number | string;
  mapping_id: number | string | null;
  name: string | null;
  external_student_id: string | null;
  grade: number | string;
  entry_grade: number | string | null;
};

type PhaseRow = {
  id: number | string;
  academic_year: string;
  grade: number | string;
  title: string;
  position: number;
  revision: number;
  state: HolisticPhaseState;
  replaces_phase_id?: number | string | null;
  guidance_markdown: string;
};

type QuestionRow = {
  id: number | string;
  phase_id: number | string;
  text: string;
  position: number;
};

type TransitionRow = {
  phase_id: number | string;
  to_state: HolisticPhaseState;
  occurred_at: string;
};

type NotesRow = {
  notes_id: number | string;
  phase_id: number | string;
  author_user_id: number | string;
  author_name: string | null;
  state: "draft" | "submitted";
  revision: number;
  first_submitted_at: string | null;
  last_edited_at: string;
  question_id: number | string | null;
  question: string | null;
  question_position: number | null;
  answer: string | null;
  challenge_categories: string[];
};

type HolisticFollowUpNoteRow = {
  id: number | string;
  submitted_at: string;
  author_first_name: string | null;
  author_last_name: string | null;
  author_email: string;
  challenges_answer: string | null;
  solutions_answer: string | null;
  action_plan_answer: string | null;
};

function toHolisticFollowUpNote(row: HolisticFollowUpNoteRow): HolisticFollowUpNote {
  const name = [row.author_first_name, row.author_last_name]
    .map((part) => part?.trim() ?? "")
    .filter(Boolean)
    .join(" ");
  return {
    id: Number(row.id),
    submittedAt: row.submitted_at,
    authorName: name || row.author_email,
    answers: HOLISTIC_FOLLOW_UP_QUESTIONS.flatMap(({ key }) => {
      const answer = row[`${key}_answer`];
      return answer === null ? [] : [{ key, answer }];
    }),
  };
}

// Follow-up Notes are content: a privacy tombstone suppresses them on read. The
// tombstone check sits in the same query so both come from one snapshot.
async function loadFollowUpNotes(studentId: number, phaseId: number) {
  const rows = await query<HolisticFollowUpNoteRow>(
    `SELECT note.id, note.submitted_at, author.first_name AS author_first_name,
            author.last_name AS author_last_name, note.author_email,
            note.challenges_answer, note.solutions_answer, note.action_plan_answer
     FROM holistic_mentorship_follow_up_notes note
     LEFT JOIN "user" author ON author.id = note.author_user_id
     WHERE note.student_id = $1 AND note.phase_id = $2
       AND NOT EXISTS (
         SELECT 1 FROM holistic_mentorship_privacy_deletions deletion
         WHERE deletion.student_id = note.student_id
       )
     ORDER BY note.submitted_at DESC, note.id DESC`,
    [studentId, phaseId]
  );
  return rows.map(toHolisticFollowUpNote);
}

type ProfileRow = {
  title: string | null;
  summary: string | null;
  position: number | null;
  regeneration_request_key: string | null;
  regeneration_state: HolisticProfileRegeneration["state"] | null;
  regeneration_error_code: string | null;
};
type HistoricalRow = { question: string; answer: string | null; position: number };

type StudentPhaseParams = {
  studentId: number;
  phaseId: number;
  schoolId: number;
  programId: number;
  academicYear: string;
  actorUserId?: number;
  role: string;
  canEdit: boolean;
};

type PhaseNotes = {
  notesId: number;
  authorUserId: number;
  authorName: string | null;
  state: "draft" | "submitted";
  revision: number;
  firstSubmittedAt: string | null;
  lastEditedAt: string;
  answers: Array<{ questionId: number; question: string; answer: string }>;
  challengeCategories: HolisticChallengeCategoryCode[];
};

type NumberedPhase = Omit<PhaseRow, "id" | "grade" | "replaces_phase_id"> & ApplicablePhase & {
  replacesPhaseId: number | null;
};

type PhaseRelations = {
  questionRows: QuestionRow[];
  transitionRows: TransitionRow[];
  mappingRows: Array<{ academic_year: string; started_at: string }>;
  notesRows: NotesRow[];
  profileRows: ProfileRow[];
  historicalRows: HistoricalRow[];
};

type OpenSelectedPhaseParams = {
  selected: NumberedPhase;
  applicable: NumberedPhase[];
  notesByPhase: Map<number, PhaseNotes>;
  questionsByPhase: Map<number, Array<{ questionId: number; text: string; position: number }>>;
  progress: Map<number, HolisticPhaseProgress>;
  active: Map<string, number>;
  profileRows: ProfileRow[];
  historicalRows: HistoricalRow[];
  currentGrade: 11 | 12;
  entryGrade: 11 | 12;
  hasPriorYearMapping: boolean;
  followUpNotes: HolisticFollowUpNote[];
  actorUserId?: number;
  role: string;
  canEdit: boolean;
  mappingId: number | null;
};

function previousAcademicYear(academicYear: string): string {
  const start = Number(academicYear.slice(0, 4));
  return `${start - 1}-${start}`;
}

async function loadMappedStudent(params: StudentPhaseParams): Promise<StudentRow | null> {
  const students = await query<StudentRow>(
    `SELECT st.id AS student_id, mapping.id AS mapping_id,
            NULLIF(TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), '') AS name,
            st.student_id AS external_student_id,
            COALESCE(current_roster.grade, historical_grade.grade) AS grade,
            journey.entry_grade
     FROM holistic_mentorship_mentor_mentee_mappings mapping
     JOIN student st ON st.id = mapping.student_id AND st.status IS DISTINCT FROM 'dropout'
     JOIN "user" u ON u.id = st.user_id
     LEFT JOIN LATERAL (
       SELECT MIN(roster_student.grade) AS grade
       FROM centre_students roster_student
       JOIN centres roster_centre
         ON roster_centre.id = roster_student.centre_id
        AND roster_centre.school_id = mapping.school_id
        AND roster_centre.program_id = mapping.program_id
        AND roster_centre.is_active IS TRUE
       WHERE roster_student.user_id = u.id
         AND roster_student.academic_year = mapping.academic_year
         AND roster_student.program_id = mapping.program_id
         AND roster_student.grade IN (11, 12)
       HAVING COUNT(DISTINCT roster_student.grade) = 1
     ) current_roster ON mapping.academic_year = $5
     LEFT JOIN LATERAL (
       SELECT historical_grade.number AS grade
       FROM enrollment_record historical_enrollment
       JOIN grade historical_grade
         ON historical_grade.id = historical_enrollment.group_id
        AND historical_grade.number IN (11, 12)
       WHERE historical_enrollment.user_id = u.id
         AND historical_enrollment.group_type = 'grade'
         AND historical_enrollment.academic_year = mapping.academic_year
       ORDER BY historical_enrollment.is_current DESC, historical_enrollment.id DESC
       LIMIT 1
     ) historical_grade ON mapping.academic_year <> $5
     LEFT JOIN holistic_mentorship_profile_journeys journey ON journey.student_id = st.id
     WHERE mapping.student_id = $1 AND mapping.school_id = $2 AND mapping.program_id = $3
       AND mapping.academic_year = $4
       AND ($4 <> $5 OR mapping.ended_at IS NULL)
       AND COALESCE(current_roster.grade, historical_grade.grade) IS NOT NULL
     ORDER BY mapping.started_at DESC, mapping.id DESC
     LIMIT 1`,
    [
      params.studentId,
      params.schoolId,
      params.programId,
      params.academicYear,
      CURRENT_ACADEMIC_YEAR,
    ]
  );
  return students[0] ?? null;
}

async function loadEligibleCurrentStudent(params: StudentPhaseParams): Promise<StudentRow | null> {
  const students = await query<StudentRow>(
    `WITH eligible_roster AS MATERIALIZED (
       SELECT roster_student.user_id, MIN(roster_student.grade) AS grade
       FROM centre_students roster_student
       JOIN centres roster_centre
         ON roster_centre.id = roster_student.centre_id
        AND roster_centre.school_id = $2
        AND roster_centre.program_id = $3
        AND roster_centre.is_active IS TRUE
       WHERE roster_student.academic_year = $4
         AND roster_student.program_id = $3
         AND roster_student.grade IN (11, 12)
       GROUP BY roster_student.user_id
       HAVING COUNT(DISTINCT roster_student.grade) = 1
     )
     SELECT st.id AS student_id, mapping.id AS mapping_id,
            NULLIF(TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), '') AS name,
            st.student_id AS external_student_id, roster_student.grade, journey.entry_grade
     FROM eligible_roster roster_student
     JOIN "user" u ON u.id = roster_student.user_id
     JOIN student st ON st.user_id = u.id AND st.status IS DISTINCT FROM 'dropout'
     LEFT JOIN holistic_mentorship_mentor_mentee_mappings mapping
       ON mapping.student_id = st.id
      AND mapping.school_id = $2
      AND mapping.program_id = $3
      AND mapping.academic_year = $4
      AND mapping.ended_at IS NULL
     LEFT JOIN holistic_mentorship_profile_journeys journey ON journey.student_id = st.id
     WHERE st.id = $1
     LIMIT 1`,
    [params.studentId, params.schoolId, params.programId, params.academicYear],
  );
  return students[0] ?? null;
}

function isVisiblePhaseState(state: HolisticPhaseState, teacher: boolean): boolean {
  if (state === "replacement_draft") return false;
  return teacher ? isHolisticPhaseInSequence(state) : true;
}

// Loads every Phase of the Plan(s) so numbering and progress replay are identical
// for every role (#614). Draft content is never loaded, and Archived title,
// Guidance, and revision are masked in SQL for Teachers so Archived content is
// never loaded from Postgres for them.
async function loadPhaseRows(
  academicYears: string[],
  programId: number,
  includeArchived: boolean,
): Promise<PhaseRow[]> {
  const inSequence = holisticPhaseInSequenceSql("phase");
  return query<PhaseRow>(
    `SELECT phase.id, plan.academic_year, grade.number AS grade,
            CASE WHEN ${inSequence} OR ($3::boolean AND phase.state = 'archived')
              THEN phase.title ELSE '' END AS title,
            phase.position, phase.state, phase.replaces_phase_id,
            CASE WHEN phase.state = 'open' OR ($3::boolean AND phase.state = 'archived')
              THEN phase.guidance_markdown ELSE '' END AS guidance_markdown,
            CASE WHEN ${inSequence} OR ($3::boolean AND phase.state = 'archived')
              THEN phase.revision ELSE 0 END AS revision
     FROM holistic_mentorship_phases phase
     JOIN holistic_mentorship_phase_plans plan ON plan.id = phase.phase_plan_id
     JOIN grade ON grade.id = phase.grade_id
     WHERE plan.program_id = $1 AND plan.academic_year = ANY($2::text[])
     ORDER BY plan.academic_year, phase.position`,
    [programId, academicYears, includeArchived]
  );
}

async function loadPhaseRelations(
  params: StudentPhaseParams,
  contentPhaseIds: number[],
  transitionPhaseIds: number[],
  academicYears: string[]
): Promise<PhaseRelations> {
  const canReadOwnDraft = params.role === "teacher" && params.actorUserId !== undefined;
  const [questionRows, transitionRows, mappingRows, notesRows, profileRows, historicalRows] = await Promise.all([
    query<QuestionRow>(
      `SELECT id, phase_id, text, position FROM holistic_mentorship_phase_questions
       WHERE phase_id = ANY($1::bigint[]) ORDER BY phase_id, position`,
      [contentPhaseIds]
    ),
    query<TransitionRow>(
      `SELECT phase_id, to_state, occurred_at FROM holistic_mentorship_phase_state_transitions
       WHERE phase_id = ANY($1::bigint[]) ORDER BY phase_id, occurred_at, id`,
      [transitionPhaseIds]
    ),
    query<{ academic_year: string; started_at: string }>(
      `SELECT academic_year, MIN(started_at) AS started_at
       FROM holistic_mentorship_mentor_mentee_mappings
       WHERE student_id = $1 AND program_id = $2 AND academic_year = ANY($3::text[])
       GROUP BY academic_year`,
      [params.studentId, params.programId, academicYears]
    ),
    query<NotesRow>(
      `SELECT notes.id AS notes_id, notes.phase_id, notes.author_user_id,
              NULLIF(TRIM(COALESCE(author.first_name, '') || ' ' || COALESCE(author.last_name, '')), '') AS author_name,
              notes.state,
              notes.revision, notes.first_submitted_at, notes.last_edited_at,
              question.id AS question_id, question.text AS question,
              question.position AS question_position, answer.answer,
              ARRAY(SELECT challenge.category_code
                    FROM holistic_mentorship_post_session_note_challenges challenge
                    WHERE challenge.notes_id = notes.id) AS challenge_categories
       FROM holistic_mentorship_post_session_notes notes
       LEFT JOIN "user" author ON author.id = notes.author_user_id
       LEFT JOIN holistic_mentorship_post_session_answers answer ON answer.notes_id = notes.id
       LEFT JOIN holistic_mentorship_phase_questions question ON question.id = answer.question_id
       WHERE notes.student_id = $1 AND notes.phase_id = ANY($2::bigint[])
         AND (notes.state = 'submitted' OR ($3::boolean AND notes.author_user_id = $4))
       ORDER BY notes.phase_id, question.position`,
      [params.studentId, contentPhaseIds, canReadOwnDraft, params.actorUserId ?? null]
    ),
    query<ProfileRow>(
      `SELECT summary.question_set_title AS title, summary.summary, summary.position,
              request.request_key AS regeneration_request_key,
              request.state AS regeneration_state,
              request.error_code AS regeneration_error_code
       FROM holistic_mentorship_prompt_configurations configuration
       LEFT JOIN holistic_mentorship_profile_journeys journey ON journey.student_id = $1
       LEFT JOIN holistic_mentorship_student_profiles profile
         ON profile.profile_journey_id = journey.id
        AND profile.prompt_configuration_id = configuration.id
       LEFT JOIN holistic_mentorship_student_profile_summaries summary
         ON summary.student_profile_id = profile.id
       LEFT JOIN LATERAL (
         SELECT regeneration.request_key, regeneration.state, regeneration.error_code
         FROM holistic_mentorship_regeneration_requests regeneration
         WHERE regeneration.student_id = $1
           AND regeneration.prompt_configuration_id = configuration.id
         ORDER BY regeneration.inserted_at DESC, regeneration.id DESC
         LIMIT 1
       ) request ON TRUE
       WHERE configuration.state = 'active'
       ORDER BY summary.position`,
      [params.studentId]
    ),
    // Historical Notes are not program-scoped in their legacy table. Only
    // Programs with an approved historical import may read them; otherwise a
    // newly enabled Program could accidentally inherit a Program 78 record
    // for a Student shared across program rosters.
    isHolisticHistoricalImportProgramId(params.programId) ? query<HistoricalRow>(
      `SELECT answer.question, answer.answer, answer.position
       FROM holistic_mentorship_historical_notes notes
       JOIN holistic_mentorship_historical_note_answers answer ON answer.historical_note_id = notes.id
       WHERE notes.id = (
         SELECT selected.id FROM holistic_mentorship_historical_notes selected
         WHERE selected.student_id = $1
           AND selected.source_system IN ('approved_2025_holistic_export', 'synthetic_fixture')
         ORDER BY (selected.source_system = 'approved_2025_holistic_export') DESC,
                  selected.imported_at DESC, selected.id DESC
         LIMIT 1
       )
       ORDER BY answer.position`,
      [params.studentId]
    ) : Promise.resolve([]),
  ]);
  return { questionRows, transitionRows, mappingRows, notesRows, profileRows, historicalRows };
}

function groupTransitions(rows: TransitionRow[]) {
  const grouped = new Map<number, HolisticPhaseTimeline["transitions"]>();
  for (const row of rows) {
    const phaseId = Number(row.phase_id);
    const transitions = grouped.get(phaseId) ?? [];
    transitions.push({ toState: row.to_state, occurredAt: row.occurred_at });
    grouped.set(phaseId, transitions);
  }
  return grouped;
}

function groupQuestions(rows: QuestionRow[]) {
  const grouped = new Map<number, Array<{ questionId: number; text: string; position: number }>>();
  for (const row of rows) {
    const phaseId = Number(row.phase_id);
    const questions = grouped.get(phaseId) ?? [];
    questions.push({ questionId: Number(row.id), text: row.text, position: row.position });
    grouped.set(phaseId, questions);
  }
  return grouped;
}

function groupNotes(rows: NotesRow[]): Map<number, PhaseNotes> {
  const grouped = new Map<number, PhaseNotes>();
  for (const row of rows) {
    const phaseId = Number(row.phase_id);
    const notes = grouped.get(phaseId) ?? {
      notesId: Number(row.notes_id),
      authorUserId: Number(row.author_user_id),
      authorName: row.author_name ?? null,
      state: row.state,
      revision: row.revision,
      firstSubmittedAt: row.first_submitted_at,
      lastEditedAt: row.last_edited_at,
      answers: [],
      challengeCategories: knownHolisticChallengeCategories(row.challenge_categories),
    };
    if (row.question !== null && row.answer !== null) {
      notes.answers.push({
        questionId: Number(row.question_id),
        question: row.question,
        answer: row.answer,
      });
    }
    grouped.set(phaseId, notes);
  }
  return grouped;
}

// Rows may span Academic Years (a continuing Grade 12 Mentee's prior-year Grade 11
// Phases); each year's Plan is numbered on its own.
function numberPhases(rows: PhaseRow[]): NumberedPhase[] {
  const typed = rows.map(({ replaces_phase_id, ...row }) => ({
    ...row,
    id: Number(row.id),
    grade: Number(row.grade) as 11 | 12,
    replacesPhaseId: replaces_phase_id == null ? null : Number(replaces_phase_id),
  }));
  const years = [...new Set(typed.map((row) => row.academic_year))];
  const numbered = years.flatMap((year) =>
    withHolisticPhaseNumbers(typed.filter((row) => row.academic_year === year))
  );
  const byId = new Map(numbered.map((phase) => [phase.id, phase]));
  return typed.map((row) => byId.get(row.id)!);
}

function progressByPhase(params: {
  phases: NumberedPhase[];
  academicYears: string[];
  firstMappingByYear: Map<string, string>;
  transitionsByPhase: Map<number, HolisticPhaseTimeline["transitions"]>;
  notesByPhase: Map<number, PhaseNotes>;
}) {
  const result = new Map<number, HolisticPhaseProgress>();
  for (const year of params.academicYears) {
    for (const grade of [11, 12] as const) {
      const phases = params.phases.filter((phase) => phase.academic_year === year && phase.grade === grade);
      const progress = deriveHolisticPhaseProgress(
        phases.map((phase) => ({
          id: phase.id,
          position: phase.position,
          state: phase.state,
          replacesPhaseId: phase.replacesPhaseId,
          transitions: params.transitionsByPhase.get(phase.id) ?? [],
        })),
        params.firstMappingByYear.get(year) ?? null,
        phases.flatMap((phase) => {
          const notes = params.notesByPhase.get(phase.id);
          return notes ? [{ phaseId: phase.id, state: notes.state }] : [];
        })
      );
      for (const item of progress) result.set(...item);
    }
  }
  return result;
}

function activePhases(phases: NumberedPhase[]) {
  const active = new Map<string, number>();
  for (const phase of phases) {
    if (phase.state === "open") active.set(`${phase.academic_year}:${phase.grade}`, phase.id);
  }
  return active;
}

function studentSummary(student: StudentRow, grade: 11 | 12) {
  return {
    id: Number(student.student_id),
    name: student.name || student.external_student_id || "Unknown Student",
    externalStudentId: student.external_student_id,
    grade,
  };
}

// Active = the latest ordered Open Phase of its Grade in the current Academic
// Year's Plan. A past year's Plan has no Active Phase, whichever year is viewed.
function isActivePhase(phase: NumberedPhase, active: Map<string, number>) {
  return phase.state === "open" &&
    phase.academic_year === CURRENT_ACADEMIC_YEAR &&
    active.get(`${phase.academic_year}:${phase.grade}`) === phase.id;
}

// The same rule as the Mentor write scope: only the Active Phase takes writes.
// An earlier Open Phase, and every opened Phase of a past year's Plan, are Closed.
// Archived Phases are not Closed; they have their own read-only Archived state (#614).
function isClosedPhase(phase: NumberedPhase, active: Map<string, number>) {
  return phase.state === "open" && !isActivePhase(phase, active);
}

function summarizePhase(
  phase: NumberedPhase | { phaseId: null; number: number; title: string; placeholder: true },
  notesByPhase: Map<number, PhaseNotes>,
  progress: Map<number, HolisticPhaseProgress>,
  active: Map<string, number>
): HolisticPhaseSummary {
  if (!("id" in phase)) return phase;
  if (phase.state === "locked") {
    return { phaseId: phase.id, number: phase.number, title: phase.title, locked: true };
  }
  if (phase.state === "archived") {
    return {
      phaseId: phase.id,
      number: phase.number,
      title: phase.title,
      grade: phase.grade,
      academicYear: phase.academic_year,
      locked: false,
      archived: true,
      active: false,
      closed: false,
      progress: progress.get(phase.id) ?? "pending",
      draftSaved: false,
    };
  }
  if (phase.state !== "open") {
    throw new Error(`Unexpected visible Phase state: ${phase.state}`);
  }
  const notes = notesByPhase.get(phase.id);
  return {
    phaseId: phase.id,
    number: phase.number,
    title: phase.title,
    grade: phase.grade,
    academicYear: phase.academic_year,
    locked: false,
    archived: false,
    active: isActivePhase(phase, active),
    closed: isClosedPhase(phase, active),
    progress: progress.get(phase.id) ?? "pending",
    draftSaved: notes?.state === "draft",
  };
}

function submittedPhaseNotes(
  phases: NumberedPhase[],
  notesByPhase: Map<number, PhaseNotes>
) {
  return phases.flatMap((phase) => {
    const notes = notesByPhase.get(phase.id);
    return notes?.state === "submitted"
      ? [{
          phaseId: phase.id,
          lastEditedAt: notes.lastEditedAt,
          answers: notes.answers,
          challengeCategories: notes.challengeCategories,
        }]
      : [];
  });
}

function profileContext(rows: OpenSelectedPhaseParams["profileRows"]) {
  const profile = rows.flatMap(({ title, summary }) =>
    title !== null && summary !== null ? [{ title, summary }] : []
  );
  return profile.length ? profile : null;
}

function profileRegeneration(rows: OpenSelectedPhaseParams["profileRows"]) {
  const request = rows[0];
  if (!request?.regeneration_request_key || !request.regeneration_state) return null;
  return {
    requestKey: request.regeneration_request_key,
    state: request.regeneration_state,
    errorCode: request.regeneration_error_code,
  };
}

function historicalContext(rows: OpenSelectedPhaseParams["historicalRows"]) {
  return rows.length ? rows.map(({ question, answer }) => ({ question, answer })) : null;
}

function selectedPhaseContext(params: OpenSelectedPhaseParams) {
  return resolveHolisticStudentContext({
    targetPhaseId: params.selected.id,
    phases: params.applicable.map(({ id, number, title, grade, state }) => ({
      id, number, title, grade, state,
    })),
    submittedNotes: submittedPhaseNotes(params.applicable, params.notesByPhase),
    profile: profileContext(params.profileRows),
    profileRegeneration: profileRegeneration(params.profileRows),
    historicalAnswers: historicalContext(params.historicalRows),
    launchGrade12: params.currentGrade === 12 && params.entryGrade === 12 && !params.hasPriorYearMapping,
    entryGradeFirstPhaseId: params.applicable.find(
      ({ grade, state }) => grade === params.entryGrade && isHolisticPhaseInSequence(state)
    )?.id ?? null,
  });
}

function erasedDraftForActor(
  notes: PhaseNotes | undefined,
  actorUserId: number | undefined,
  teacher: boolean
) {
  if (!teacher || notes?.state !== "draft") return false;
  // Same "has content" rule as the Notes write path: answers or Categories.
  return notes.authorUserId !== actorUserId && notes.answers.length === 0 &&
    notes.challengeCategories.length === 0;
}

function visibleNotes(notes: PhaseNotes | undefined, canReadDraft: boolean, erasedDraft: boolean) {
  if (!notes || erasedDraft) return null;
  const detail = {
    state: notes.state,
    revision: notes.revision,
    authorName: notes.authorName,
    firstSubmittedAt: notes.firstSubmittedAt,
    lastEditedAt: notes.lastEditedAt,
  };
  return notes.state === "submitted" || canReadDraft
    ? { ...detail, answers: notes.answers, challengeCategories: notes.challengeCategories }
    : detail;
}

function canEditSelectedNotes(
  notes: PhaseNotes | undefined,
  params: OpenSelectedPhaseParams,
  teacher: boolean,
  erasedDraft: boolean
) {
  if (!teacher) return false;
  if (!params.canEdit) return false;
  if (params.selected.state !== "open" || isClosedPhase(params.selected, params.active)) return false;
  if (!notes) return true;
  if (notes.authorUserId === params.actorUserId) return true;
  return erasedDraft;
}

function archivedSelectedPhase(params: OpenSelectedPhaseParams) {
  const rawNotes = params.notesByPhase.get(params.selected.id);
  const submitted = rawNotes?.state === "submitted" ? rawNotes : undefined;
  return {
    phaseId: params.selected.id,
    number: params.selected.number,
    title: params.selected.title,
    grade: params.selected.grade,
    academicYear: params.selected.academic_year,
    locked: false as const,
    archived: true as const,
    active: false as const,
    closed: false as const,
    progress: params.progress.get(params.selected.id) ?? "pending",
    draftSaved: false as const,
    revision: params.selected.revision,
    mappingId: params.mappingId,
    notesRevision: submitted?.revision ?? 0,
    canEditNotes: false as const,
    guidanceMarkdown: params.selected.guidance_markdown,
    context: selectedPhaseContext(params),
    questions: params.questionsByPhase.get(params.selected.id) ?? [],
    notes: submitted
      ? {
          state: "submitted" as const,
          revision: submitted.revision,
          authorName: submitted.authorName,
          firstSubmittedAt: submitted.firstSubmittedAt,
          lastEditedAt: submitted.lastEditedAt,
          answers: submitted.answers,
          challengeCategories: submitted.challengeCategories,
        }
      : null,
    followUpNotes: params.followUpNotes,
  };
}

function openSelectedPhase(params: OpenSelectedPhaseParams) {
  const notes = params.notesByPhase.get(params.selected.id);
  const teacher = params.role === "teacher";
  const canReadDraft = teacher ? notes?.authorUserId === params.actorUserId : false;
  const erasedDraft = erasedDraftForActor(notes, params.actorUserId, teacher);
  return {
    phaseId: params.selected.id,
    number: params.selected.number,
    title: params.selected.title,
    grade: params.selected.grade,
    academicYear: params.selected.academic_year,
    locked: false as const,
    archived: false as const,
    active: isActivePhase(params.selected, params.active),
    closed: isClosedPhase(params.selected, params.active),
    progress: params.progress.get(params.selected.id) ?? "pending",
    draftSaved: notes?.state === "draft" && !erasedDraft,
    revision: params.selected.revision,
    mappingId: params.mappingId,
    notesRevision: notes?.revision ?? 0,
    canEditNotes: canEditSelectedNotes(notes, params, teacher, erasedDraft),
    guidanceMarkdown: params.selected.guidance_markdown,
    context: selectedPhaseContext(params),
    questions: params.questionsByPhase.get(params.selected.id) ?? [],
    notes: visibleNotes(notes, canReadDraft, erasedDraft),
    followUpNotes: params.followUpNotes,
  };
}

/**
 * The Active Phase id for a mapped Student's current Grade in the current
 * Academic Year's Plan (null when not currently mapped or no Phase is Open).
 * Used by the Student Phase page to redirect a Teacher away from any Phase id
 * that is not visible without revealing whether the Phase exists (#614).
 * Assumes the caller has already verified the viewer's access to this Student.
 */
export async function getHolisticStudentActivePhaseId(params: {
  studentId: number;
  schoolId: number;
  programId: number;
}): Promise<number | null> {
  const [row] = await query<{ id: number | string }>(
    `SELECT phase.id
     FROM holistic_mentorship_mentor_mentee_mappings mapping
     JOIN student st ON st.id = mapping.student_id AND st.status IS DISTINCT FROM 'dropout'
     JOIN "user" u ON u.id = st.user_id
     JOIN LATERAL (
       SELECT MIN(roster_student.grade) AS grade
       FROM centre_students roster_student
       JOIN centres roster_centre
         ON roster_centre.id = roster_student.centre_id
        AND roster_centre.school_id = mapping.school_id
        AND roster_centre.program_id = mapping.program_id
        AND roster_centre.is_active IS TRUE
       WHERE roster_student.user_id = u.id
         AND roster_student.academic_year = mapping.academic_year
         AND roster_student.program_id = mapping.program_id
         AND roster_student.grade IN (11, 12)
       HAVING COUNT(DISTINCT roster_student.grade) = 1
     ) current_roster ON true
     JOIN holistic_mentorship_phase_plans plan
       ON plan.program_id = mapping.program_id
      AND plan.academic_year = mapping.academic_year
     JOIN holistic_mentorship_phases phase
       ON phase.phase_plan_id = plan.id
      AND phase.state = 'open'
     JOIN grade phase_grade
       ON phase_grade.id = phase.grade_id
      AND phase_grade.number = current_roster.grade
     WHERE mapping.student_id = $1
       AND mapping.school_id = $2
       AND mapping.program_id = $3
       AND mapping.academic_year = $4
       AND mapping.ended_at IS NULL
     ORDER BY phase.position DESC
     LIMIT 1`,
    [params.studentId, params.schoolId, params.programId, CURRENT_ACADEMIC_YEAR]
  );
  return row ? Number(row.id) : null;
}

export async function getHolisticStudentPhase(params: {
  studentId: number;
  phaseId: number;
  schoolId: number;
  programId: number;
  academicYear: string;
  actorUserId?: number;
  role: string;
  canEdit: boolean;
}): Promise<HolisticStudentPhaseDetail | null> {
  const teacher = params.role === "teacher";
  const student = !teacher && params.academicYear === CURRENT_ACADEMIC_YEAR
    ? await loadEligibleCurrentStudent(params)
    : await loadMappedStudent(params);
  if (!student) return null;

  const priorYear = previousAcademicYear(params.academicYear);
  const academicYears = [priorYear, params.academicYear];
  const phaseRows = await loadPhaseRows(academicYears, params.programId, !teacher);
  const visiblePhaseRows = phaseRows.filter((phase) => isVisiblePhaseState(phase.state, teacher));
  if (!visiblePhaseRows.some(({ id }) => Number(id) === params.phaseId)) return null;

  const relations = await loadPhaseRelations(
    params,
    visiblePhaseRows.map(({ id }) => Number(id)),
    phaseRows.map(({ id }) => Number(id)),
    academicYears
  );
  const { mappingRows, profileRows, historicalRows } = relations;
  const firstMappingByYear = new Map(mappingRows.map((row) => [row.academic_year, row.started_at]));
  const transitionsByPhase = groupTransitions(relations.transitionRows);
  const questionsByPhase = groupQuestions(relations.questionRows);
  const notesByPhase = groupNotes(relations.notesRows);
  const numbered = numberPhases(phaseRows);
  const currentGrade = Number(student.grade) as 11 | 12;
  const hasPriorYearMapping = firstMappingByYear.has(priorYear);
  const entryGrade = Number(student.entry_grade ?? (hasPriorYearMapping ? 11 : currentGrade)) as 11 | 12;

  // Replay runs on every Phase of the Plan(s) before trimming to this viewer's
  // visible Phases, so Skipped / Pending never differ between Teacher and Admin (#614).
  const progress = progressByPhase({
    phases: numbered,
    academicYears,
    firstMappingByYear,
    transitionsByPhase,
    notesByPhase,
  });
  const visibleNumbered = numbered.filter((phase) => isVisiblePhaseState(phase.state, teacher));
  const applicable = buildHolisticApplicablePhases({
    currentGrade,
    entryGrade,
    hasPriorYearMapping,
    currentPhases: visibleNumbered.filter(({ academic_year }) => academic_year === params.academicYear),
    priorGrade11Phases: visibleNumbered.filter(({ academic_year, grade }) => academic_year === priorYear && grade === 11),
  });
  const realApplicable = applicable.filter((phase): phase is NumberedPhase => "id" in phase);
  const selected = realApplicable.find(({ id }) => id === params.phaseId);
  if (!selected) return null;

  const active = activePhases(numbered);
  const phases = applicable.map((phase) =>
    summarizePhase(phase, notesByPhase, progress, active));
  const selectedSummary = summarizePhase(selected, notesByPhase, progress, active);
  const readOnly = !teacher || !params.canEdit;
  if (selected.state === "locked") {
    return {
      student: studentSummary(student, currentGrade),
      phases,
      selectedPhase: selectedSummary,
      readOnly,
    };
  }

  const detailParams: OpenSelectedPhaseParams = {
    selected,
    applicable: realApplicable,
    notesByPhase,
    questionsByPhase,
    progress,
    active,
    profileRows,
    historicalRows,
    currentGrade,
    entryGrade,
    hasPriorYearMapping,
    followUpNotes: await loadFollowUpNotes(params.studentId, selected.id),
    actorUserId: params.actorUserId,
    role: params.role,
    canEdit: params.canEdit,
    mappingId: student.mapping_id === null ? null : Number(student.mapping_id),
  };

  if (selected.state === "archived") {
    return {
      student: studentSummary(student, currentGrade),
      phases,
      selectedPhase: archivedSelectedPhase(detailParams),
      readOnly: true,
    };
  }

  return {
    student: studentSummary(student, currentGrade),
    phases,
    selectedPhase: openSelectedPhase(detailParams),
    readOnly,
  };
}
