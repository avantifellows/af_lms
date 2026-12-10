// Pure aggregation over question-level stats. Client-safe, so both the chapter-test
// report and Teacher View v2 (#324) group the same numbers the same way.
import type {
  CohortStat,
  QuestionGroupStat,
  QuestionStat,
} from "@/types/question-analytics";

export const DIFFICULTY_ORDER = ["easy", "medium", "hard"] as const;

export function pct(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0;
}

function emptyGroup(label: string): QuestionGroupStat {
  return {
    label,
    questions: 0,
    responses: 0,
    attempted: 0,
    correct: 0,
    incorrect: 0,
    skipped: 0,
    skip_pct: 0,
    accuracy_pct: null,
  };
}

function finish(group: QuestionGroupStat): QuestionGroupStat {
  return {
    ...group,
    skip_pct: pct(group.skipped, group.responses),
    accuracy_pct: group.attempted > 0 ? pct(group.correct, group.attempted) : null,
  };
}

/**
 * Sums question stats into groups. A question with several keys (topics) counts
 * once in each, so a topic breakdown matches a per-topic query over the bridge.
 * Questions with no key are left out.
 */
function groupQuestions(
  questions: QuestionStat[],
  keysOf: (q: QuestionStat) => string[],
): QuestionGroupStat[] {
  const groups = new Map<string, QuestionGroupStat>();
  for (const q of questions) {
    for (const key of new Set(keysOf(q))) {
      const g = groups.get(key) ?? emptyGroup(key);
      g.questions += 1;
      g.responses += q.responses;
      g.attempted += q.attempted;
      g.correct += q.correct;
      g.incorrect += q.incorrect;
      g.skipped += q.skipped;
      groups.set(key, g);
    }
  }
  return Array.from(groups.values(), finish);
}

export const byTopic = (questions: QuestionStat[]) =>
  groupQuestions(questions, (q) => q.topics);

/** Difficulty groups in easy → medium → hard order; untagged questions are left out. */
export function byDifficulty(questions: QuestionStat[]): QuestionGroupStat[] {
  const groups = groupQuestions(questions, (q) => (q.difficulty ? [q.difficulty] : []));
  const rank = (label: string) => {
    const i = DIFFICULTY_ORDER.indexOf(label as (typeof DIFFICULTY_ORDER)[number]);
    return i === -1 ? DIFFICULTY_ORDER.length : i;
  };
  return groups.sort((a, b) => rank(a.label) - rank(b.label) || a.label.localeCompare(b.label));
}

export type InsightKind = "skipped" | "incorrect" | "correct";

/**
 * Orders groups for an insight list:
 * - skipped: highest skip share first;
 * - incorrect: lowest accuracy among attempted first;
 * - correct: highest accuracy first.
 * Groups with nothing attempted are left out of the accuracy lists.
 */
export function rankGroups(groups: QuestionGroupStat[], kind: InsightKind): QuestionGroupStat[] {
  if (kind === "skipped") {
    return [...groups].sort((a, b) => b.skip_pct - a.skip_pct || a.label.localeCompare(b.label));
  }
  const attempted = groups.filter((g) => g.accuracy_pct != null);
  const dir = kind === "incorrect" ? 1 : -1;
  return attempted.sort(
    (a, b) => dir * (a.accuracy_pct! - b.accuracy_pct!) || a.label.localeCompare(b.label),
  );
}

/**
 * Orders questions for a ranking table, by count:
 * - skipped: most skipped;
 * - incorrect: most wrong;
 * - correct: most correct.
 * Ties go to test order.
 */
export function rankQuestions(questions: QuestionStat[], kind: InsightKind): QuestionStat[] {
  const value = (q: QuestionStat) =>
    kind === "skipped" ? q.skipped : kind === "incorrect" ? q.incorrect : q.correct;
  return [...questions].sort(
    (a, b) => value(b) - value(a) || (a.position ?? 0) - (b.position ?? 0),
  );
}

/**
 * Combines slices (e.g. genders) into one cohort, weighting each by its students;
 * accuracy is weighted by the students who have one, since those who attempted
 * nothing are left out of each slice's accuracy.
 */
export function combineCohorts(slices: CohortStat[]): CohortStat {
  const weightedOver = (
    over: CohortStat[],
    pick: (s: CohortStat) => number,
    weight: (s: CohortStat) => number,
  ) => {
    const total = over.reduce((n, s) => n + weight(s), 0);
    return total > 0 ? Math.round((over.reduce((t, s) => t + pick(s) * weight(s), 0) / total) * 10) / 10 : 0;
  };
  const weighted = (pick: (s: CohortStat) => number, weight: (s: CohortStat) => number) =>
    weightedOver(slices, pick, weight);
  const byStudents = (s: CohortStat) => s.students;
  const marked = slices.filter((s) => s.avg_marks != null);
  return {
    students: slices.reduce((n, s) => n + s.students, 0),
    avg_attempt_rate: weighted((s) => s.avg_attempt_rate, byStudents),
    avg_accuracy: weighted((s) => s.avg_accuracy, (s) => s.accuracy_students ?? s.students),
    avg_score: weighted((s) => s.avg_score, byStudents),
    // Over the slices that have marks: a slice without any is left out, not read as 0.
    ...(marked.length > 0 ? { avg_marks: weightedOver(marked, (s) => s.avg_marks!, byStudents) } : {}),
  };
}

/** "Q7": 1-based label from the 0-based position, else from the list index. */
export function questionLabel(q: QuestionStat, index: number): string {
  return `Q${(q.position ?? index) + 1}`;
}
