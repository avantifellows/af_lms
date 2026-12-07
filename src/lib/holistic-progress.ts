import { CURRENT_ACADEMIC_YEAR, PROGRAM_ID_TO_LABEL } from "./constants";
import { query } from "./db";
import {
  groupHolisticChallengeCategories,
  knownHolisticChallengeCategories,
} from "./holistic-challenge-categories";
import {
  holisticPhaseNumberSql,
  isHolisticPhaseInSequence,
  withHolisticPhaseNumbers,
} from "./holistic-phase-number";
import { reconcileHolisticMappings } from "./holistic-reconciliation";
import { buildHolisticSchoolScopePredicate } from "./holistic-scope";
import type { UserPermission } from "./permissions";
import type {
  HolisticAssignedProgressRow,
  HolisticPhaseAvailability,
  HolisticProgress,
  HolisticProgressCoverage,
  HolisticProgressFilter,
  HolisticProgressPhaseOption,
  HolisticProgressRow,
  HolisticUnassignedProgressRow,
} from "@/types/holistic-progress";

export type {
  HolisticPhaseAvailability,
  HolisticProgressFilter,
  HolisticProgressPhaseOption,
  HolisticProgressRow,
} from "@/types/holistic-progress";
export type HolisticProgressSort = "student_name" | "school" | "grade" | "mentor" | "phase" | "progress";
export type HolisticProgressDirection = "asc" | "desc";
export const DEFAULT_HOLISTIC_PROGRESS_SORT: HolisticProgressSort = "school";

export type HolisticProgressFilters = {
  programId: number;
  academicYear: string;
  phaseId: number | null;
  schoolCode: string | null;
  grade: 11 | 12 | null;
  mentorUserId: number | null;
  progress: HolisticProgressFilter | null;
  search: string;
  sort: HolisticProgressSort;
  direction: HolisticProgressDirection;
  page: number;
};

export type HolisticProgressOptions = {
  schools: Array<{ code: string; name: string }>;
  mentors: Array<{ userId: number; name: string }>;
  phases: HolisticProgressPhaseOption[];
};

type ProgressDatabaseRow = {
  student_id: number | string | null;
  student_name: string | null;
  external_student_id: string | null;
  grade: number | string;
  school_name: string;
  school_code: string;
  mentor_name: string | null;
  mentor_email: string | null;
  phase_id: number | string | null;
  phase_number: number | string | null;
  phase_title: string | null;
  phase_state: HolisticPhaseAvailability | null;
  progress: HolisticProgress;
  completed_at: string | null;
  notes_author: string | null;
  notes_author_email: string | null;
  notes_last_edited_at: string | null;
  answers: unknown;
  challenge_categories: string[] | null;
  total_mapped: number | string;
  pending_count: number | string;
  completed_count: number | string;
  skipped_count: number | string;
  no_active_phase_count: number | string;
};

const SORT_SQL: Record<HolisticProgressSort, string> = {
  student_name: "student_name",
  school: "school_name",
  grade: "grade",
  mentor: "mentor_name",
  phase: "phase_number",
  progress: "progress",
};

function progressOrder(sort: HolisticProgressSort, direction: "ASC" | "DESC") {
  const studentTieBreakers = "student_name ASC NULLS LAST, external_student_id ASC NULLS LAST, student_id ASC";
  if (sort === "school") {
    return `school_name ${direction} NULLS LAST, grade ASC NULLS LAST, ${studentTieBreakers}`;
  }
  if (sort === "student_name") {
    return `student_name ${direction} NULLS LAST, external_student_id ASC NULLS LAST, student_id ASC`;
  }
  return `${SORT_SQL[sort]} ${direction} NULLS LAST, ${studentTieBreakers}`;
}

function parsedAnswers(value: unknown): HolisticAssignedProgressRow["answers"] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((answer) => {
    if (!answer || typeof answer !== "object") return [];
    const item = answer as Record<string, unknown>;
    return typeof item.question === "string" && typeof item.answer === "string"
      ? [{ position: Number(item.position), question: item.question, answer: item.answer }]
      : [];
  });
}

// In-scope Schools with at least one active current-year Mapping in the Program.
// The current-year School dropdown and coverage share this set so they cannot drift.
// Placeholders: $1 Program, $2 Academic Year, $3 current Academic Year.
// The scope clause must use the `mapping_school` alias.
function holisticMenteeSchoolsCte(schoolScopeSql: string) {
  return `holistic_mentee_schools AS (
       SELECT DISTINCT mapping_school.id AS school_id
       FROM holistic_mentorship_mentor_mentee_mappings mapping
       JOIN school mapping_school ON mapping_school.id = mapping.school_id
       WHERE mapping.program_id = $1
         AND mapping.academic_year = $2
         AND $2 = $3
         AND mapping.ended_at IS NULL
         ${schoolScopeSql}
     )`;
}

// Program-wide current-year eligible roster: one row per (School, Student) pair,
// using the same eligibility rules as School Assignment Coverage. Requires the
// `holistic_mentee_schools` CTE. Placeholders: $1 Program, $2 Academic Year,
// $3 current Academic Year, $4 School code, $5 Grade, $6 search pattern.
const CURRENT_ELIGIBLE_ROSTER_CTES = `current_roster_snapshot AS MATERIALIZED (
       -- Resolve the Centre membership view once for this Program/year.
       SELECT centre_id, user_id, grade
       FROM centre_students
       WHERE program_id = $1 AND academic_year = $2
         AND grade IN (11, 12) AND $2 = $3
     ), current_school_roster AS (
       SELECT roster_centre.school_id, roster_student.user_id, MIN(roster_student.grade) AS grade
       FROM current_roster_snapshot roster_student
       JOIN centres roster_centre
         ON roster_centre.id = roster_student.centre_id
        AND roster_centre.program_id = $1
        AND roster_centre.is_active IS TRUE
       GROUP BY roster_centre.school_id, roster_student.user_id
       HAVING COUNT(DISTINCT roster_student.grade) = 1
     ), current_eligible_roster AS (
       SELECT roster.school_id, st.id AS student_id, roster.grade
       FROM current_school_roster roster
       JOIN holistic_mentee_schools mentee_school ON mentee_school.school_id = roster.school_id
       JOIN school roster_school ON roster_school.id = roster.school_id
       JOIN student st ON st.user_id = roster.user_id
       JOIN "user" student_user ON student_user.id = roster.user_id
       WHERE st.status IS DISTINCT FROM 'dropout'
         AND ($4::text IS NULL OR roster_school.code = $4)
         AND ($5::int IS NULL OR roster.grade = $5)
         AND ($6 = '%%' OR st.student_id ILIKE $6 OR
              TRIM(COALESCE(student_user.first_name, '') || ' ' || COALESCE(student_user.last_name, '')) ILIKE $6)
     )`;

async function getHolisticProgressCoverage(
  filters: HolisticProgressFilters,
  permission: UserPermission,
): Promise<HolisticProgressCoverage> {
  const schoolScope = buildHolisticSchoolScopePredicate(permission, {
    startIndex: 7,
    schoolCodeColumn: "mapping_school.code",
    schoolRegionColumn: "mapping_school.region",
  });
  const schoolScopeSql = schoolScope.clause ? `AND ${schoolScope.clause}` : "";
  const rows = await query<{ eligible: number | string; assigned: number | string; unassigned: number | string }>(
    `WITH ${holisticMenteeSchoolsCte(schoolScopeSql)},
     ${CURRENT_ELIGIBLE_ROSTER_CTES}, coverage AS (
       SELECT EXISTS (
                SELECT 1
                FROM holistic_mentorship_mentor_mentee_mappings mapping
                WHERE mapping.student_id = eligible.student_id
                  AND mapping.school_id = eligible.school_id
                  AND mapping.program_id = $1
                  AND mapping.academic_year = $2
                  AND mapping.ended_at IS NULL
              ) AS assigned
       FROM current_eligible_roster eligible
     )
     SELECT COUNT(*) AS eligible,
            COUNT(*) FILTER (WHERE assigned) AS assigned,
            COUNT(*) FILTER (WHERE NOT assigned) AS unassigned
     FROM coverage`,
    [
      filters.programId,
      filters.academicYear,
      CURRENT_ACADEMIC_YEAR,
      filters.schoolCode,
      filters.grade,
      `%${filters.search}%`,
      ...schoolScope.params,
    ],
  );
  const first = rows[0];
  return {
    eligible: Number(first?.eligible ?? 0),
    assigned: Number(first?.assigned ?? 0),
    unassigned: Number(first?.unassigned ?? 0),
  };
}

type HolisticProgressCounts = {
  total: number;
  pending: number;
  completed: number;
  skipped: number;
  noActivePhase: number;
};

type HolisticProgressList<Row extends HolisticProgressRow> = { rows: Row[]; counts: HolisticProgressCounts };

type UnassignedDatabaseRow = {
  student_id: number | string | null;
  student_name: string | null;
  external_student_id: string | null;
  grade: number | string;
  school_name: string;
  school_code: string;
  active_phase_id: number | string | null;
  total_unassigned: number | string;
};

export async function listHolisticProgress(
  filters: HolisticProgressFilters,
  permission: UserPermission,
  options: { all?: boolean } = {}
): Promise<{
  rows: HolisticProgressRow[];
  counts: HolisticProgressCounts;
  coverage: HolisticProgressCoverage | null;
}> {
  await reconcileHolisticMappings({
    academicYear: filters.academicYear,
    schoolCode: filters.schoolCode ?? undefined,
    programId: filters.programId,
    permission,
  });
  // Coverage runs after reconciliation so Mappings it ended count as Unassigned.
  const includeCoverage = filters.academicYear === CURRENT_ACADEMIC_YEAR &&
    filters.mentorUserId === null && !options.all;
  const [list, coverage] = await Promise.all([
    filters.progress === "unassigned"
      ? listUnassignedStudents(filters, permission, options)
      : listAssignedMentees(filters, permission, options),
    includeCoverage ? getHolisticProgressCoverage(filters, permission) : null,
  ]);
  return { ...list, coverage };
}

// Unassigned (School, Student) pairs from the program-wide eligible roster, with
// each Grade's active Phase (the highest-position open Phase, as on the School roster).
async function listUnassignedStudents(
  filters: HolisticProgressFilters,
  permission: UserPermission,
  options: { all?: boolean },
): Promise<HolisticProgressList<HolisticUnassignedProgressRow>> {
  const direction = filters.direction === "desc" ? "DESC" : "ASC";
  const order = progressOrder(filters.sort, direction);
  const schoolScope = buildHolisticSchoolScopePredicate(permission, {
    startIndex: 10,
    schoolCodeColumn: "mapping_school.code",
    schoolRegionColumn: "mapping_school.region",
  });
  const schoolScopeSql = schoolScope.clause ? `AND ${schoolScope.clause}` : "";
  const rows = await query<UnassignedDatabaseRow>(
    `WITH ${holisticMenteeSchoolsCte(schoolScopeSql)},
     ${CURRENT_ELIGIBLE_ROSTER_CTES}, unassigned AS (
       -- Mentor, Phase and Progress are empty, so those sorts fall back to the tie-breakers.
       SELECT eligible.student_id, eligible.grade, school.name AS school_name, school.code AS school_code,
              st.student_id AS external_student_id,
              NULLIF(TRIM(COALESCE(student_user.first_name, '') || ' ' || COALESCE(student_user.last_name, '')), '') AS student_name,
              active_phase.id AS active_phase_id,
              NULL::text AS mentor_name, NULL::int AS phase_number, NULL::text AS progress
       FROM current_eligible_roster eligible
       JOIN school ON school.id = eligible.school_id
       JOIN student st ON st.id = eligible.student_id
       JOIN "user" student_user ON student_user.id = st.user_id
       LEFT JOIN LATERAL (
         SELECT phase.id
         FROM holistic_mentorship_phase_plans plan
         JOIN holistic_mentorship_phases phase ON phase.phase_plan_id = plan.id AND phase.state = 'open'
         JOIN grade phase_grade
           ON phase_grade.id = phase.grade_id AND phase_grade.number = eligible.grade
         WHERE plan.program_id = $1 AND plan.academic_year = $2
         ORDER BY phase.position DESC
         LIMIT 1
       ) active_phase ON true
       WHERE NOT EXISTS (
               SELECT 1
               FROM holistic_mentorship_mentor_mentee_mappings mapping
               WHERE mapping.student_id = eligible.student_id
                 AND mapping.school_id = eligible.school_id
                 AND mapping.program_id = $1
                 AND mapping.academic_year = $2
                 AND mapping.ended_at IS NULL
             )
         AND ($7::bigint IS NULL OR EXISTS (
               SELECT 1
               FROM holistic_mentorship_phase_plans plan
               JOIN holistic_mentorship_phases phase ON phase.phase_plan_id = plan.id
               JOIN grade phase_grade ON phase_grade.id = phase.grade_id
               WHERE plan.program_id = $1 AND plan.academic_year = $2
                 -- Replacement drafts are invisible here; Archived Phases still narrow by Grade (#614).
                 AND phase.state <> 'replacement_draft'
                 AND phase.id = $7 AND phase_grade.number = eligible.grade
             ))
     ), counts AS (
       SELECT COUNT(*) AS total_unassigned FROM unassigned
     ), paged AS (
       SELECT * FROM unassigned ORDER BY ${order} LIMIT $8 OFFSET $9
     )
     SELECT paged.*, counts.* FROM counts LEFT JOIN paged ON true ORDER BY ${order}`,
    [
      filters.programId,
      filters.academicYear,
      CURRENT_ACADEMIC_YEAR,
      filters.schoolCode,
      filters.grade,
      `%${filters.search}%`,
      filters.phaseId,
      options.all ? null : 50,
      options.all ? 0 : (filters.page - 1) * 50,
      ...schoolScope.params,
    ],
  );
  return {
    rows: rows.filter((row) => row.student_id !== null).map((row) => ({
      progress: "unassigned",
      studentId: Number(row.student_id),
      studentName: row.student_name || row.external_student_id || "Unknown Student",
      externalStudentId: row.external_student_id,
      grade: Number(row.grade) as 11 | 12,
      schoolName: row.school_name,
      schoolCode: row.school_code,
      activePhaseId: row.active_phase_id === null ? null : Number(row.active_phase_id),
    })),
    counts: {
      total: Number(rows[0]?.total_unassigned ?? 0),
      pending: 0,
      completed: 0,
      skipped: 0,
      noActivePhase: 0,
    },
  };
}

async function listAssignedMentees(
  filters: HolisticProgressFilters,
  permission: UserPermission,
  options: { all?: boolean },
): Promise<HolisticProgressList<HolisticAssignedProgressRow>> {
  const direction = filters.direction === "desc" ? "DESC" : "ASC";
  const order = progressOrder(filters.sort, direction);
  const limit = options.all ? null : 50;
  const offset = options.all ? 0 : (filters.page - 1) * 50;
  const schoolScope = buildHolisticSchoolScopePredicate(permission, {
    startIndex: 12,
    schoolCodeColumn: "mapping_school.code",
    schoolRegionColumn: "mapping_school.region",
  });
  const schoolScopeSql = schoolScope.clause ? `AND ${schoolScope.clause}` : "";
  const rows = await query<ProgressDatabaseRow>(
    `WITH scoped_mappings AS (
       SELECT mapping.*
       FROM holistic_mentorship_mentor_mentee_mappings mapping
       JOIN school mapping_school ON mapping_school.id = mapping.school_id
       WHERE mapping.program_id = $1 AND mapping.academic_year = $2
         ${schoolScopeSql}
         AND ($4::text IS NULL OR mapping_school.code = $4)
     ), student_first_mapping AS (
       -- First Mapping across the whole Program and year, before School scope or filter,
       -- matching holistic-student-phase.ts so Skipped/Pending never depends on School (#614).
       SELECT mapping.student_id, MIN(mapping.started_at) AS first_started_at
       FROM holistic_mentorship_mentor_mentee_mappings mapping
       WHERE mapping.program_id = $1 AND mapping.academic_year = $2
       GROUP BY mapping.student_id
     ), current_roster_snapshot AS MATERIALIZED (
       -- The Centre membership view is expensive when expanded per Mapping.
       -- Resolve this Program/year once for both eligibility and Grade lookup.
       SELECT centre_id, user_id, grade
       FROM centre_students
       WHERE program_id = $1 AND academic_year = $2
         AND grade IN (11, 12) AND $2 = $11
     ), mapping_history AS (
       SELECT mapping.*, first_mapping.first_started_at
       FROM scoped_mappings mapping
       JOIN student_first_mapping first_mapping ON first_mapping.student_id = mapping.student_id
     ), mapped AS (
       SELECT DISTINCT ON (mapping.student_id)
              mapping.student_id, mapping.school_id, mapping.mentor_user_id,
              mapping.started_at, mapping.first_started_at, mapping.id AS mapping_id
       FROM mapping_history mapping
       WHERE ($2 <> $11 OR (
         mapping.ended_at IS NULL
         AND EXISTS (
           SELECT 1
           FROM student live_student
           JOIN current_roster_snapshot roster_student
             ON roster_student.user_id = live_student.user_id
           JOIN centres roster_centre
             ON roster_centre.id = roster_student.centre_id
            AND roster_centre.school_id = mapping.school_id
            AND roster_centre.program_id = mapping.program_id
            AND roster_centre.is_active IS TRUE
           WHERE live_student.id = mapping.student_id
             AND live_student.status IS DISTINCT FROM 'dropout'
         )
       ))
       ORDER BY mapping.student_id, mapping.started_at DESC, mapping.id DESC
     ), base AS (
       SELECT mapped.*, school.name AS school_name, school.code AS school_code,
              st.student_id AS external_student_id,
              NULLIF(TRIM(COALESCE(student_user.first_name, '') || ' ' || COALESCE(student_user.last_name, '')), '') AS student_name,
              COALESCE(current_roster.grade, historical_grade.grade) AS grade,
              NULLIF(TRIM(COALESCE(mentor.first_name, '') || ' ' || COALESCE(mentor.last_name, '')), '') AS mentor_name,
              mentor.email AS mentor_email,
              selected_phase.id AS phase_id, selected_phase.number AS phase_number,
              selected_phase.position AS phase_position,
              selected_phase.title AS phase_title,
              selected_phase.phase_availability AS phase_state,
              initial_active.position AS initial_active_position
       FROM mapped
       JOIN school ON school.id = mapped.school_id
       JOIN student st ON st.id = mapped.student_id
       JOIN "user" student_user ON student_user.id = st.user_id
       JOIN "user" mentor ON mentor.id = mapped.mentor_user_id
       LEFT JOIN LATERAL (
         SELECT MIN(roster_student.grade) AS grade
         FROM current_roster_snapshot roster_student
         JOIN centres roster_centre
           ON roster_centre.id = roster_student.centre_id
          AND roster_centre.school_id = mapped.school_id
          AND roster_centre.program_id = $1
          AND roster_centre.is_active IS TRUE
         WHERE roster_student.user_id = student_user.id
         HAVING COUNT(DISTINCT roster_student.grade) = 1
       ) current_roster ON true
       LEFT JOIN LATERAL (
         SELECT grade.number AS grade
         FROM enrollment_record grade_enrollment
         JOIN grade ON grade.id = grade_enrollment.group_id AND grade.number IN (11, 12)
         WHERE $2 <> $11
           AND grade_enrollment.user_id = student_user.id
           AND grade_enrollment.group_type = 'grade'
           AND grade_enrollment.academic_year = $2
         ORDER BY grade_enrollment.is_current DESC, grade_enrollment.id DESC
         LIMIT 1
       ) historical_grade ON true
       LEFT JOIN LATERAL (
         SELECT phase.id, phase.position, phase.title,
                ${holisticPhaseNumberSql("phase", "phase_grade.number")} AS number,
                CASE WHEN phase.state = 'locked' THEN 'locked'
                     -- Archived stays archived even in past years (#614).
                     WHEN phase.state = 'archived' THEN 'archived'
                     -- A past year's Plan has no Active Phase (#536).
                     WHEN $2 <> $11 THEN 'closed'
                     WHEN phase.position = (
                       SELECT MAX(active_phase.position)
                       FROM holistic_mentorship_phases active_phase
                       WHERE active_phase.phase_plan_id = plan.id
                         AND active_phase.grade_id = phase.grade_id
                         AND active_phase.state = 'open'
                     ) THEN 'active'
                     ELSE 'closed' END AS phase_availability
         FROM holistic_mentorship_phase_plans plan
         JOIN holistic_mentorship_phases phase ON phase.phase_plan_id = plan.id
         JOIN grade phase_grade ON phase_grade.id = phase.grade_id
           AND phase_grade.number = COALESCE(current_roster.grade, historical_grade.grade)
         WHERE plan.program_id = $1 AND plan.academic_year = $2
           AND phase.state <> 'replacement_draft'
           AND (($3::bigint IS NULL AND phase.state = 'open') OR phase.id = $3)
         ORDER BY CASE WHEN phase.id = $3 THEN 0 ELSE 1 END, phase.position DESC
         LIMIT 1
       ) selected_phase ON true
       LEFT JOIN LATERAL (
         -- Replay state transitions at first Mapping (#614): Archived Phases take part at
         -- their own position; a Replacement Draft takes part at the position of the Phase
         -- it replaces (so an undone live replacement keeps earlier Phases Skipped and the
         -- restored Phase Pending); transitions to archived or replacement_draft are not open.
         SELECT CASE WHEN phase.state = 'replacement_draft'
                     THEN COALESCE(replaced_phase.position, phase.position)
                     ELSE phase.position END AS position
         FROM holistic_mentorship_phase_plans plan
         JOIN holistic_mentorship_phases phase ON phase.phase_plan_id = plan.id
         LEFT JOIN holistic_mentorship_phases replaced_phase ON replaced_phase.id = phase.replaces_phase_id
         JOIN grade phase_grade ON phase_grade.id = phase.grade_id
           AND phase_grade.number = COALESCE(current_roster.grade, historical_grade.grade)
         JOIN LATERAL (
           SELECT transition.to_state
           FROM holistic_mentorship_phase_state_transitions transition
           WHERE transition.phase_id = phase.id AND transition.occurred_at <= mapped.first_started_at
           ORDER BY transition.occurred_at DESC, transition.id DESC LIMIT 1
         ) phase_state ON phase_state.to_state = 'open'
         WHERE plan.program_id = $1 AND plan.academic_year = $2
         ORDER BY CASE WHEN phase.state = 'replacement_draft'
                       THEN COALESCE(replaced_phase.position, phase.position)
                       ELSE phase.position END DESC
         LIMIT 1
       ) initial_active ON true
       WHERE COALESCE(current_roster.grade, historical_grade.grade) IS NOT NULL
         AND ($3::bigint IS NULL OR selected_phase.id IS NOT NULL)
         AND ($5::int IS NULL OR COALESCE(current_roster.grade, historical_grade.grade) = $5)
         AND ($6::bigint IS NULL OR mapped.mentor_user_id = $6)
         AND ($8 = '%%' OR st.student_id ILIKE $8 OR
              TRIM(COALESCE(student_user.first_name, '') || ' ' || COALESCE(student_user.last_name, '')) ILIKE $8)
     ), derived AS (
       SELECT base.*,
              CASE WHEN base.phase_id IS NULL THEN 'no_active_phase'
                   WHEN notes.state = 'submitted' THEN 'completed'
                   WHEN base.initial_active_position IS NOT NULL AND base.phase_position < base.initial_active_position THEN 'skipped'
                   ELSE 'pending' END AS progress,
              CASE WHEN notes.state = 'submitted' THEN notes.first_submitted_at END AS completed_at,
              CASE WHEN notes.state = 'submitted' THEN notes.last_edited_at END AS notes_last_edited_at,
              NULLIF(TRIM(COALESCE(author.first_name, '') || ' ' || COALESCE(author.last_name, '')), '') AS notes_author,
              CASE WHEN notes.state = 'submitted' THEN author.email END AS notes_author_email,
              COALESCE(note_answers.answers, '[]'::jsonb) AS answers,
              COALESCE(note_challenges.challenge_categories, '{}'::text[]) AS challenge_categories
       FROM base
       LEFT JOIN holistic_mentorship_post_session_notes notes
         ON notes.student_id = base.student_id AND notes.phase_id = base.phase_id
        AND notes.state = 'submitted'
       LEFT JOIN "user" author ON author.id = notes.author_user_id AND notes.state = 'submitted'
       LEFT JOIN LATERAL (
         SELECT jsonb_agg(jsonb_build_object('position', question.position, 'question', question.text, 'answer', answer.answer)
                          ORDER BY question.position) AS answers
         FROM holistic_mentorship_post_session_answers answer
         JOIN holistic_mentorship_phase_questions question ON question.id = answer.question_id
         WHERE answer.notes_id = notes.id AND notes.state = 'submitted'
       ) note_answers ON true
       LEFT JOIN LATERAL (
         SELECT array_agg(challenge.category_code::text) AS challenge_categories
         FROM holistic_mentorship_post_session_note_challenges challenge
         WHERE challenge.notes_id = notes.id AND notes.state = 'submitted'
       ) note_challenges ON true
     ), filtered AS (
       SELECT * FROM derived WHERE ($7::text IS NULL OR progress = $7)
     ), counts AS (
       SELECT COUNT(*) AS total_mapped,
              COUNT(*) FILTER (WHERE progress = 'pending') AS pending_count,
              COUNT(*) FILTER (WHERE progress = 'completed') AS completed_count,
              COUNT(*) FILTER (WHERE progress = 'skipped') AS skipped_count,
              COUNT(*) FILTER (WHERE progress = 'no_active_phase') AS no_active_phase_count
       FROM filtered
     ), paged AS (
       SELECT * FROM filtered ORDER BY ${order} LIMIT $9 OFFSET $10
     )
     SELECT paged.*, counts.* FROM counts LEFT JOIN paged ON true ORDER BY ${order}`,
    [
      filters.programId,
      filters.academicYear,
      filters.phaseId,
      filters.schoolCode,
      filters.grade,
      filters.mentorUserId,
      filters.progress,
      `%${filters.search}%`,
      limit,
      offset,
      CURRENT_ACADEMIC_YEAR,
      ...schoolScope.params,
    ]
  );
  const first = rows[0];
  return {
    rows: rows.filter((row) => row.student_id !== null).map((row) => ({
      studentId: Number(row.student_id),
      studentName: row.student_name || row.external_student_id || "Unknown Student",
      externalStudentId: row.external_student_id,
      grade: Number(row.grade) as 11 | 12,
      schoolName: row.school_name,
      schoolCode: row.school_code,
      mentorName: row.mentor_name || row.mentor_email || "Unknown Mentor",
      mentorEmail: row.mentor_email,
      phaseId: row.phase_id === null ? null : Number(row.phase_id),
      phaseNumber: row.phase_number === null ? null : Number(row.phase_number),
      phaseTitle: row.phase_title,
      phaseState: row.phase_state,
      progress: row.progress,
      completedAt: row.completed_at,
      notesAuthor: row.notes_author,
      notesAuthorEmail: row.notes_author_email,
      notesLastEditedAt: row.notes_last_edited_at,
      answers: parsedAnswers(row.answers),
      challengeCategories: knownHolisticChallengeCategories(row.challenge_categories ?? []),
    })),
    counts: {
      total: Number(first?.total_mapped ?? 0),
      pending: Number(first?.pending_count ?? 0),
      completed: Number(first?.completed_count ?? 0),
      skipped: Number(first?.skipped_count ?? 0),
      noActivePhase: Number(first?.no_active_phase_count ?? 0),
    },
  };
}

export async function getHolisticProgressOptions(
  academicYear: string,
  programId: number,
  permission: UserPermission,
): Promise<HolisticProgressOptions> {
  const schoolScope = buildHolisticSchoolScopePredicate(permission, {
    startIndex: 4,
    schoolCodeColumn: "mapping_school.code",
    schoolRegionColumn: "mapping_school.region",
  });
  const schoolScopeSql = schoolScope.clause ? `AND ${schoolScope.clause}` : "";
  const latestMappings = `WITH scoped_mappings AS (
         SELECT mapping.*
         FROM holistic_mentorship_mentor_mentee_mappings mapping
         JOIN school mapping_school ON mapping_school.id = mapping.school_id
         WHERE mapping.program_id = $1 AND mapping.academic_year = $2
           ${schoolScopeSql}
       ), latest_mapping AS (
         SELECT DISTINCT ON (mapping.student_id) mapping.*
         FROM scoped_mappings mapping
         WHERE ($2 <> $3 OR mapping.ended_at IS NULL)
         ORDER BY mapping.student_id, mapping.started_at DESC, mapping.id DESC
       )`;
  const schoolsSql = academicYear === CURRENT_ACADEMIC_YEAR
    ? `WITH ${holisticMenteeSchoolsCte(schoolScopeSql)}
       SELECT school.code, school.name
       FROM holistic_mentee_schools mentee_school
       JOIN school ON school.id = mentee_school.school_id
       ORDER BY school.name, school.code`
    : `${latestMappings}
       SELECT DISTINCT school.code, school.name
       FROM latest_mapping mapping
       JOIN school ON school.id = mapping.school_id
       ORDER BY school.name, school.code`;
  const [schools, mentors, phases] = await Promise.all([
    query<{ code: string; name: string }>(
      schoolsSql,
      [programId, academicYear, CURRENT_ACADEMIC_YEAR, ...schoolScope.params]
    ),
    query<{ user_id: number | string; name: string | null; email: string }>(
      `${latestMappings}
       SELECT DISTINCT mentor.id AS user_id,
              NULLIF(TRIM(COALESCE(mentor.first_name, '') || ' ' || COALESCE(mentor.last_name, '')), '') AS name,
              mentor.email
       FROM latest_mapping mapping
       JOIN school ON school.id = mapping.school_id
       JOIN "user" mentor ON mentor.id = mapping.mentor_user_id
       ORDER BY name NULLS LAST, mentor.email`,
      [programId, academicYear, CURRENT_ACADEMIC_YEAR, ...schoolScope.params]
    ),
    query<{ id: number | string; position: number; title: string; grade: number | string; state: "open" | "locked" | "archived" }>(
      `SELECT phase.id, phase.position, phase.title, grade.number AS grade, phase.state
       FROM holistic_mentorship_phase_plans plan
       JOIN holistic_mentorship_phases phase ON phase.phase_plan_id = plan.id
       JOIN grade ON grade.id = phase.grade_id
       WHERE plan.program_id = $1 AND plan.academic_year = $2
         AND phase.state <> 'replacement_draft'
       ORDER BY phase.position, phase.id`,
      [programId, academicYear]
    ),
  ]);
  const numberedPhases = withHolisticPhaseNumbers(
    phases.map((phase) => ({
      ...phase,
      id: Number(phase.id),
      position: Number(phase.position),
      grade: Number(phase.grade) as 11 | 12,
    })),
  );
  // Phases in the sequence first in displayed-number order, then Archived Phases in Plan order (#614).
  const orderedPhases = [
    ...numberedPhases
      .filter((phase) => isHolisticPhaseInSequence(phase.state))
      .sort((a, b) => a.number - b.number || a.position - b.position || a.id - b.id),
    ...numberedPhases
      .filter((phase) => !isHolisticPhaseInSequence(phase.state))
      .sort((a, b) => a.position - b.position || a.id - b.id),
  ].map(({ id, number, title, grade, state }) => ({ id, number, title, grade, state }));
  return {
    schools,
    mentors: mentors.map((mentor) => ({ userId: Number(mentor.user_id), name: mentor.name || mentor.email })),
    phases: orderedPhases,
  };
}

export async function getHolisticCoverageSchools(
  programId: number,
  permission: UserPermission,
): Promise<Array<{ code: string; name: string }>> {
  const schoolScope = buildHolisticSchoolScopePredicate(permission, {
    startIndex: 2,
    schoolCodeColumn: "school.code",
    schoolRegionColumn: "school.region",
  });
  const schoolScopeSql = schoolScope.clause ? `AND ${schoolScope.clause}` : "";
  return query<{ code: string; name: string }>(
    `SELECT DISTINCT school.code, school.name
     FROM school
     JOIN centres centre
       ON centre.school_id = school.id
      AND centre.program_id = $1
      AND centre.is_active IS TRUE
     WHERE 1 = 1
       ${schoolScopeSql}
     ORDER BY school.name, school.code`,
    [programId, ...schoolScope.params],
  );
}

export async function getHolisticProgressAcademicYears(
  programId: number,
  permission: UserPermission,
): Promise<string[]> {
  const schoolScope = buildHolisticSchoolScopePredicate(permission, {
    startIndex: 3,
    schoolCodeColumn: "school.code",
    schoolRegionColumn: "school.region",
  });
  const schoolScopeJoin = schoolScope.clause
    ? "JOIN school ON school.id = mapping.school_id"
    : "";
  const schoolScopeSql = schoolScope.clause ? `AND ${schoolScope.clause}` : "";
  const rows = await query<{ academic_year: string }>(
    `SELECT available.academic_year
     FROM (
       SELECT $2::text AS academic_year
       UNION
       SELECT plan.academic_year
       FROM holistic_mentorship_phase_plans plan
       WHERE plan.program_id = $1 AND plan.academic_year <= $2
       UNION
       SELECT mapping.academic_year
       FROM holistic_mentorship_mentor_mentee_mappings mapping
       ${schoolScopeJoin}
       WHERE mapping.program_id = $1 AND mapping.academic_year <= $2
         ${schoolScopeSql}
     ) available
     ORDER BY CASE WHEN available.academic_year = $2 THEN 0 ELSE 1 END,
              available.academic_year DESC`,
    [programId, CURRENT_ACADEMIC_YEAR, ...schoolScope.params]
  );
  return rows.map(({ academic_year }) => academic_year);
}

// Formula-like cells get a leading apostrophe so spreadsheets don't evaluate them.
export function csvCell(value: string | number | null): string {
  const raw = value === null ? "" : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(safe) || safe !== raw
    ? `"${safe.replaceAll('"', '""')}"`
    : safe;
}

export function formatHolisticProgressCsv(
  academicYear: string,
  programId: number,
  rows: HolisticProgressRow[],
): string {
  const questionCount = rows.reduce(
    (maximum, row) => row.progress === "unassigned"
      ? maximum
      : row.answers.reduce((rowMaximum, answer) => Math.max(rowMaximum, answer.position), maximum),
    0
  );
  const header = [
    "Academic Year", "Program ID", "Program Name", "School", "UDISE Code", "Student Name", "Student External ID",
    "Grade", "Mentor Name", "Mentor Email", "Phase", "Phase Title", "Availability", "Progress",
    "Completed At",
    ...Array.from({ length: questionCount }, (_, index) => [`Question ${index + 1}`, `Answer ${index + 1}`]).flat(),
    "Academic Challenges", "Non-Academic Challenges",
    "Notes Author Name", "Notes Author Email", "Notes Last Edited At",
  ];
  const body = rows.map((row) => {
    if (row.progress === "unassigned") {
      // Only Student and School cells; Mentor, Phase, answers, Categories and Notes stay blank.
      return [
        academicYear, programId, PROGRAM_ID_TO_LABEL[programId], row.schoolName, row.schoolCode,
        row.studentName, row.externalStudentId, row.grade, null, null, null, null, null, row.progress, null,
        ...Array.from({ length: questionCount * 2 }, () => null),
        null, null,
        null, null, null,
      ].map(csvCell).join(",");
    }
    const answers = Array.from(
      { length: questionCount },
      (_, index) => row.answers.find(({ position }) => position === index + 1)
    );
    const categories = groupHolisticChallengeCategories(row.challengeCategories);
    const phaseLabel = row.phaseNumber === null
      ? ""
      : row.phaseState === "archived"
        ? `Phase ${row.phaseNumber} (archived)`
        : `Phase ${row.phaseNumber}`;
    return [
      academicYear, programId, PROGRAM_ID_TO_LABEL[programId], row.schoolName, row.schoolCode,
      row.studentName, row.externalStudentId,
      row.grade, row.mentorName, row.mentorEmail, phaseLabel,
      row.phaseTitle, row.phaseState, row.progress, row.completedAt,
      ...answers.flatMap((answer) => [answer?.question ?? "", answer?.answer ?? ""]),
      categories.academic.map(({ label }) => label).join("; "),
      categories.non_academic.map(({ label }) => label).join("; "),
      row.notesAuthor, row.notesAuthorEmail, row.notesLastEditedAt,
    ].map(csvCell).join(",");
  });
  return [header.join(","), ...body].join("\r\n");
}
