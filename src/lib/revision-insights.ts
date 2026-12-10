// "What to revise first" for one subject of a full test, from Poojita's AIAT
// report: four short lists a teacher can act on. Pure and client-safe; the rules
// are the ones agreed for the Performance tab v2 (8 Dec 2026).
import { questionLabel } from "@/lib/question-aggregates";
import type { QuestionStat } from "@/types/question-analytics";

export interface RevisionSection {
  key: "easy-lost" | "most-wrong" | "most-skipped" | "best-answered";
  title: string;
  lines: string[];
}

const EASY_LOST = 3;
const MOST_WRONG = 2;
const BEST_ANSWERED = 3;

/** A question needs this many attempts before its wrong rate means anything:
 *  at least 5 students, or a fifth of the class. */
export function minAttempts(students: number): number {
  return Math.max(5, Math.ceil(students * 0.2));
}

const capitalise = (s: string) => `${s[0].toUpperCase()}${s.slice(1)}`;

/** "A, B and C". */
function joinAnd(items: string[]): string {
  return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

const byPosition = (a: QuestionStat, b: QuestionStat) => (a.position ?? 0) - (b.position ?? 0);

/** "Q7 (Waves, High priority, integer-type)": the question and what matters about it. */
function describe(q: QuestionStat, extra: string[] = []): string {
  const tags = [
    q.chapter_name,
    q.priority?.toLowerCase() === "high" ? "High priority" : null,
    q.question_type?.toLowerCase().includes("integer") ? "integer-type" : null,
    ...extra,
  ].filter(Boolean);
  const label = questionLabel(q, 0);
  return tags.length > 0 ? `${label} (${tags.join(", ")})` : label;
}

/** Easy questions someone lost (got wrong or skipped), the fewest right first. */
function easyLost(questions: QuestionStat[]): QuestionStat[] {
  return questions
    .filter((q) => q.difficulty === "easy" && q.correct < q.responses)
    .sort((a, b) => a.correct - b.correct || b.incorrect - a.incorrect || byPosition(a, b))
    .slice(0, EASY_LOST);
}

function easyLostLine(q: QuestionStat): string {
  if (q.skipped === q.responses) return `${describe(q)}: skipped by all ${q.responses} students`;
  const got = q.correct === 0 ? "nobody got it right" : `only ${q.correct} of ${q.responses} got it right`;
  return `${describe(q)}: ${got} — ${q.incorrect} wrong, ${q.skipped} skipped`;
}

function mostWrong(questions: QuestionStat[], exclude: Set<string>): QuestionStat[] {
  const rate = (q: QuestionStat) => q.incorrect / q.attempted;
  return questions
    .filter((q) => !exclude.has(q.question_id) && q.incorrect > 0 && q.attempted >= minAttempts(q.responses))
    .sort((a, b) => rate(b) - rate(a) || b.attempted - a.attempted || byPosition(a, b))
    .slice(0, MOST_WRONG);
}

/** The questions tied for the most skips; none when nothing was skipped. */
function mostSkipped(questions: QuestionStat[]): QuestionStat[] {
  const top = Math.max(0, ...questions.map((q) => q.skipped));
  if (top === 0) return [];
  return questions.filter((q) => q.skipped === top).sort(byPosition);
}

function mostSkippedLines(questions: QuestionStat[]): string[] {
  const top = mostSkipped(questions);
  if (top.length === 0) return [];
  const { skipped, responses } = top[0];
  const names = joinAnd(top.map((q) => describe(q)));
  const lines = [
    skipped === responses
      ? `Nobody attempted ${names}`
      : `${names} ${top.length > 1 ? "were" : "was"} skipped by ${skipped} of ${responses}${top.length > 1 ? " each" : ""}`,
  ];
  const hard = questions.filter((q) => q.difficulty === "hard" && q.responses > 0);
  if (hard.length > 0) {
    const share = hard.reduce((sum, q) => sum + q.skipped / q.responses, 0) / hard.length;
    lines.push(`Hard questions were skipped ${Math.round(share * 100)}% of the time on average`);
  }
  return lines;
}

function bestAnswered(questions: QuestionStat[]): QuestionStat[] {
  return questions
    .filter((q) => q.correct > 0)
    .sort((a, b) => b.correct - a.correct || byPosition(a, b))
    .slice(0, BEST_ANSWERED);
}

/** The four lists for one subject's questions. A list with nothing to say is left out. */
export function revisionInsights(questions: QuestionStat[]): RevisionSection[] {
  const lost = easyLost(questions);
  const wrong = mostWrong(questions, new Set(lost.map((q) => q.question_id)));
  const sections: RevisionSection[] = [
    { key: "easy-lost", title: "Easy questions the class still lost", lines: lost.map(easyLostLine) },
    {
      key: "most-wrong",
      title: "Most often answered wrong",
      lines: wrong.map(
        (q) => `${describe(q, q.difficulty ? [capitalise(q.difficulty)] : [])}: wrong in ${q.incorrect} of ${q.attempted} attempts`,
      ),
    },
    { key: "most-skipped", title: "Skipped the most", lines: mostSkippedLines(questions) },
    {
      key: "best-answered",
      title: "Best answered",
      lines: bestAnswered(questions).map((q) => `${describe(q)}: ${q.correct} of ${q.responses} right`),
    },
  ];
  return sections.filter((s) => s.lines.length > 0);
}
