// The displayed "Phase N" of a Holistic Phase (issues #516, #614). Client-safe: no database import.
//
// A Phase Plan is one ordered list across both Grades, but the number is per Grade:
// Grade 11 Phases are 1, 2, 3 and Grade 12 Phases are 4, 5, 6, each in Plan order.
// Every screen, export and query takes the number from here so they cannot disagree.

export const HOLISTIC_PHASES_PER_GRADE = 3;

export type HolisticPhaseState = "locked" | "open" | "replacement_draft" | "archived";

type HolisticGrade = 11 | 12;

/** Phases in the Plan's sequence (counted toward Phase numbers and the 3-per-Grade limit). */
export function isHolisticPhaseInSequence(state: HolisticPhaseState): state is "locked" | "open" {
  return state === "locked" || state === "open";
}

/** Fixed SQL predicate matching `isHolisticPhaseInSequence` for a `holistic_mentorship_phases` alias. */
export function holisticPhaseInSequenceSql(phaseAlias: string): string {
  return `${phaseAlias}.state IN ('locked', 'open')`;
}

/** Phase N for the Phase at `placeInGrade` (1-based) among its Grade's Phases in Plan order. */
export function holisticPhaseNumber(grade: HolisticGrade, placeInGrade: number): number {
  return (grade === 12 ? HOLISTIC_PHASES_PER_GRADE : 0) + placeInGrade;
}

/**
 * Adds `number` to the Phases of one Phase Plan. The Phases may be in any order.
 *
 * Positional rule (#614): let `before` be the count of Phases in the sequence of the
 * same Grade at an earlier position. In-sequence and archived Phases take `before + 1`;
 * a replacement_draft takes `before` (the Phase it sits right after).
 */
export function withHolisticPhaseNumbers<
  T extends { grade: HolisticGrade; position: number; state: HolisticPhaseState },
>(
  phases: T[],
): Array<T & { number: number }> {
  return phases.map((phase) => {
    const before = phases.filter(
      (other) =>
        other.grade === phase.grade &&
        other.position < phase.position &&
        isHolisticPhaseInSequence(other.state),
    ).length;
    const placeInGrade = phase.state === "replacement_draft" ? before : before + 1;
    return {
      ...phase,
      number: holisticPhaseNumber(phase.grade, placeInGrade),
    };
  });
}

/**
 * The same number as an SQL expression, for queries that sort or page by it.
 * `phase` is the alias of a `holistic_mentorship_phases` row and `gradeNumber` an
 * expression for that row's Grade number. Both are fixed text from the calling query.
 */
export function holisticPhaseNumberSql(phase: string, gradeNumber: string): string {
  return `((SELECT COUNT(*)
            FROM holistic_mentorship_phases same_grade_phase
            WHERE same_grade_phase.phase_plan_id = ${phase}.phase_plan_id
              AND same_grade_phase.grade_id = ${phase}.grade_id
              AND ${holisticPhaseInSequenceSql("same_grade_phase")}
              AND same_grade_phase.position < ${phase}.position)
           + CASE WHEN ${phase}.state = 'replacement_draft' THEN 0 ELSE 1 END
           + CASE WHEN ${gradeNumber} = 12 THEN ${HOLISTIC_PHASES_PER_GRADE} ELSE 0 END)::int`;
}

export function holisticGradeFullError(grade: HolisticGrade): string {
  return `Grade ${grade} already has ${HOLISTIC_PHASES_PER_GRADE} Phases`;
}

/**
 * Orders numbered Phase options for dropdowns/lists: Phases in the sequence first
 * by displayed number, then Archived Phases in Plan order (#614).
 */
export function orderHolisticPhaseOptions<
  T extends { id: number; number: number; position: number; state: HolisticPhaseState },
>(phases: T[]): T[] {
  return [
    ...phases
      .filter((phase) => isHolisticPhaseInSequence(phase.state))
      .sort((a, b) => a.number - b.number || a.position - b.position || a.id - b.id),
    ...phases
      .filter((phase) => !isHolisticPhaseInSequence(phase.state))
      .sort((a, b) => a.position - b.position || a.id - b.id),
  ];
}
