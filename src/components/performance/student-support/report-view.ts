// Chapter selection and ordering for the Student report. Pure, so tested alone.
import { MIN_CHAPTER_ANSWERS } from "@/lib/student-support-rules";
import type { ChapterRow, TestHistoryRow, TestScore } from "@/types/student-support";

export type ChapterSort = "priority" | "weakest" | "order";

const PRIORITY_ORDER: Record<string, number> = { High: 0, Medium: 1, Low: 2 };
const priorityRank = (p: string | null) => (p && p in PRIORITY_ORDER ? PRIORITY_ORDER[p] : 3);
const scoreOf = (c: ChapterRow) => c.score ?? Infinity;

const FOCUS_CARDS = 4;

/** Concept gap first, then the lowest score. */
const byFlagThenScore = (a: ChapterRow, b: ChapterRow) =>
  a.flag === b.flag ? scoreOf(a) - scoreOf(b) : a.flag === "C" ? -1 : 1;

/** Up to 4 focus chapters: flagged High-priority chapters, then flagged
 *  Medium-priority ones to fill the cards; within each, Concept gap first,
 *  then the lowest score. */
export function focusChapters(chapters: ChapterRow[]): ChapterRow[] {
  const flagged = (priority: string) => chapters.filter((c) => c.flag && c.priority === priority).sort(byFlagThenScore);
  return [...flagged("High"), ...flagged("Medium")].slice(0, FOCUS_CARDS);
}

/** A chapter with too few answers to be flagged or called on track. */
export const tooFewAnswers = (c: ChapterRow) => c.n < MIN_CHAPTER_ANSWERS;

/** The competency map's three groups: flagged, on track, too few answers. */
export function chapterGroups(chapters: ChapterRow[]): { title: string; list: ChapterRow[] }[] {
  return [
    { title: "Needs work", list: chapters.filter((c) => c.flag) },
    { title: "On track", list: chapters.filter((c) => !c.flag && !tooFewAnswers(c)) },
    { title: `Too few questions (under ${MIN_CHAPTER_ANSWERS} answers)`, list: chapters.filter((c) => !c.flag && tooFewAnswers(c)) },
  ];
}

export function sortChapters(chapters: ChapterRow[], sort: ChapterSort): ChapterRow[] {
  const rows = [...chapters];
  if (sort === "weakest") return rows.sort((a, b) => scoreOf(a) - scoreOf(b));
  if (sort === "order") return rows.sort((a, b) => (a.code ?? a.name).localeCompare(b.code ?? b.name, undefined, { numeric: true }));
  return rows.sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority) || scoreOf(a) - scoreOf(b));
}

/** The exam a student's report opens on: NEET for a medical student, else
 *  JEE Main, when they have it; else the first exam offered. */
export function defaultExam(choices: string[], examStream: string | null): string | undefined {
  const preferred = examStream === "medical" ? "NEET" : "JEE Main";
  return choices.includes(preferred) ? preferred : choices[0];
}

/** "Overall" first, then every subject any listed test has, A–Z. */
export const OVERALL = "Overall";
export function subjectPills(tests: TestHistoryRow[]): string[] {
  const subjects = new Set(tests.flatMap((t) => t.subjects.map((s) => s.subject)));
  return [OVERALL, ...[...subjects].sort((a, b) => a.localeCompare(b))];
}

/** A test's score for the chosen pill: its overall, or that subject's (null
 *  when the test has no such section). */
export function scoreFor(t: TestHistoryRow, pill: string): TestScore | null {
  if (pill === OVERALL) return t.overall;
  return t.subjects.find((s) => s.subject === pill) ?? null;
}
