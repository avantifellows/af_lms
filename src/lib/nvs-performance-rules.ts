// NVS Performance rules (#553): the pure rules both the server and the
// browser apply to the tab's data (its shapes live in
// `@/types/nvs-performance`). The single owner of every number and tag on the
// tab; components only format. Client-safe: no database, permission or
// network imports here.

import { countedOnceAttempt, priorityExamOf } from "@/lib/nvs-paper-series";
import { testAttendanceFrom } from "@/lib/test-attendance-rules";
import type {
  NvsChapterPriority,
  NvsChapterResult,
  NvsEnrolled,
  NvsMeasures,
  NvsMonthResponse,
  NvsPaperResult,
  NvsPaperStatus,
  NvsPerformancePaper,
  NvsPerformanceResponse,
  NvsPerformanceStudent,
  NvsQuestionResult,
  Paper,
} from "@/types/nvs-performance";
import type { PaperWindow, TestSet } from "@/types/test-attendance";

/** One student × quiz × section row of the warehouse year read. */
export interface NvsResultRowInput {
  userId: string;
  quizId: string;
  section: string;
  submitted: boolean | null;
  measures: NvsMeasures;
}

const NO_MEASURES: NvsMeasures = {
  marks: null,
  maxMarks: null,
  correct: null,
  attempted: null,
  questions: null,
  timeSpent: null,
};

const isOverall = (section: string) => section.trim().toLowerCase() === "overall";

/**
 * Each student's result on each Paper, in catalogue order: the counted-once
 * attempt (the submitted one; if both or neither, the later session's) with
 * its overall and per-subject figures. Opened-not-submitted attempts count.
 */
export function paperResultsFrom(papers: Paper[], rows: NvsResultRowInput[]): NvsPaperResult[] {
  const paperOfQuiz = new Map(papers.flatMap((paper) => paper.sessions.map((session) => [session.quizId, paper] as const)));
  // paper key → user id → that user's rows on the Paper (insertion order kept).
  const byPaper = new Map<string, Map<string, NvsResultRowInput[]>>();
  for (const row of rows) {
    const paper = paperOfQuiz.get(row.quizId);
    if (!paper) continue;
    const users = byPaper.get(paper.key) ?? new Map<string, NvsResultRowInput[]>();
    users.set(row.userId, [...(users.get(row.userId) ?? []), row]);
    byPaper.set(paper.key, users);
  }

  const results: NvsPaperResult[] = [];
  for (const paper of papers) {
    for (const [userId, userRows] of byPaper.get(paper.key) ?? []) {
      const attempts = [...new Set(userRows.map((row) => row.quizId))].map((quizId) => ({
        quizId,
        submitted: userRows.some((row) => row.quizId === quizId && row.submitted === true),
      }));
      const chosen = countedOnceAttempt(paper, attempts);
      if (!chosen) continue;
      const attemptRows = userRows.filter((row) => row.quizId === chosen.quizId);
      results.push({
        userId,
        paperKey: paper.key,
        quizId: chosen.quizId,
        submitted: chosen.submitted,
        overall: attemptRows.find((row) => isOverall(row.section))?.measures ?? NO_MEASURES,
        subjects: attemptRows
          .filter((row) => !isOverall(row.section))
          .map((row) => ({ subject: row.section, ...row.measures })),
      });
    }
  }
  return results;
}

/** One student × quiz × subject × chapter row of the warehouse month chapter read. */
export interface NvsChapterRowInput {
  userId: string;
  quizId: string;
  section: string;
  chapter: string;
  submitted: boolean | null;
  measures: NvsMeasures;
  priority: NvsChapterPriority;
}

/** One student × quiz × question row of the warehouse month question read. */
export interface NvsQuestionRowInput {
  userId: string;
  quizId: string;
  section: string;
  chapter: string | null;
  questionId: string | null;
  position: number | null;
  answered: boolean;
  correct: boolean;
  timeSpent: number | null;
  submitted: boolean | null;
}

/** One distinct quiz × section × `chapter_name` of the month's Papers, over every JNV NVS student (not one School). */
export interface NvsChapterNameInput {
  quizId: string;
  section: string;
  chapter: string;
}

/**
 * Whether a Paper has a chapter level (PF-D0). CA, CLAT, NDA and CUET Papers
 * carry placeholder chapters, one or two per section, named after the subject
 * or the paper; real Papers have four or more. So a Paper has no chapter level
 * when every one of its sections (over all its sessions) has 2 or fewer
 * distinct chapter names, counted over every JNV NVS student. No chapter rows
 * at all: no chapter level. Decided from the data, never a list of names.
 */
export function hasChapterLevel(paper: Pick<Paper, "sessions">, names: NvsChapterNameInput[]): boolean {
  const quizzes = new Set(paper.sessions.map((session) => session.quizId));
  const bySection = new Map<string, Set<string>>();
  for (const row of names) {
    if (!quizzes.has(row.quizId)) continue;
    const section = row.section.trim().toLowerCase();
    const chapters = bySection.get(section) ?? new Set<string>();
    chapters.add(row.chapter.trim().toLowerCase());
    bySection.set(section, chapters);
  }
  return [...bySection.values()].some((chapters) => chapters.size > 2);
}

/** Nulls last; otherwise ascending. */
const byNullableNumber = (a: number | null, b: number | null) =>
  a == null ? (b == null ? 0 : 1) : b == null ? -1 : a - b;

type PaperOfQuiz = ReadonlyMap<string, Paper>;
type Attempt = { userId: string; quizId: string; submitted: boolean | null };

/** `user|quiz` of each student's counted-once attempt on each Paper (the submitted one; else the later session's). */
function countedAttempts(papers: Paper[], paperOfQuiz: PaperOfQuiz, rows: Attempt[]): Set<string> {
  // paper key → user id → quiz id → submitted.
  const attempts = new Map<string, Map<string, Map<string, boolean>>>();
  for (const row of rows) {
    const paper = paperOfQuiz.get(row.quizId);
    if (!paper) continue;
    const users = attempts.get(paper.key) ?? new Map<string, Map<string, boolean>>();
    const quizzes = users.get(row.userId) ?? new Map<string, boolean>();
    quizzes.set(row.quizId, quizzes.get(row.quizId) === true || row.submitted === true);
    users.set(row.userId, quizzes);
    attempts.set(paper.key, users);
  }
  const counted = new Set<string>();
  for (const paper of papers) {
    for (const [userId, quizzes] of attempts.get(paper.key) ?? []) {
      const chosen = countedOnceAttempt(paper, [...quizzes].map(([quizId, submitted]) => ({ quizId, submitted })));
      if (chosen) counted.add(`${userId}|${chosen.quizId}`);
    }
  }
  return counted;
}

const chapterKey = (paperKey: string, subject: string, chapter: string | null) => `${paperKey}|${subject}|${chapter}`;

/** Each chapter's first question (0-based) and each student's time on it, from the counted answers. */
function chapterPlaceAndTime(answers: NvsQuestionRowInput[], paperOfQuiz: PaperOfQuiz) {
  const firstPosition = new Map<string, number>();
  const time = new Map<string, number>();
  for (const answer of answers) {
    const key = chapterKey(paperOfQuiz.get(answer.quizId)!.key, answer.section, answer.chapter);
    if (answer.position != null) firstPosition.set(key, Math.min(firstPosition.get(key) ?? Infinity, answer.position));
    if (answer.timeSpent != null) {
      const userKey = `${answer.userId}|${key}`;
      time.set(userKey, (time.get(userKey) ?? 0) + answer.timeSpent);
    }
  }
  return { firstPosition, time };
}

/** Each question once per Paper (keyed by its place, else its id), with how the counted students answered it. */
function questionCounts(
  answers: NvsQuestionRowInput[],
  paperOfQuiz: PaperOfQuiz,
  chapterPapers: ReadonlySet<string>,
): NvsQuestionResult[] {
  const questions = new Map<string, NvsQuestionResult>();
  for (const answer of answers) {
    const paperKey = paperOfQuiz.get(answer.quizId)!.key;
    const key = `${paperKey}|${answer.position != null ? `#${answer.position}` : `id:${answer.questionId}`}`;
    const question = questions.get(key) ?? {
      paperKey,
      subject: answer.section,
      chapter: chapterPapers.has(paperKey) ? answer.chapter : null,
      questionNumber: answer.position == null ? null : answer.position + 1,
      tookTest: 0,
      correct: 0,
      incorrect: 0,
      notAttempted: 0,
    };
    question.tookTest += 1;
    if (!answer.answered) question.notAttempted += 1;
    else if (answer.correct) question.correct += 1;
    else question.incorrect += 1;
    questions.set(key, question);
  }
  return [...questions.values()];
}

/**
 * A month's chapter and question detail: for each student and Paper only the
 * counted-once attempt (the submitted one; if both or neither, the later
 * session's), opened-not-submitted included. A Paper without a chapter level
 * (`hasChapterLevel` over every JNV's chapter names; today CA, CLAT, NDA and
 * CUET papers) gets no chapter rows and its questions no chapter. A chapter's
 * time is the sum of its questions' time; its order is the number of its
 * first question.
 */
export function monthDetailFrom(
  month: string,
  papers: Paper[],
  chapterRows: NvsChapterRowInput[],
  questionRows: NvsQuestionRowInput[],
  chapterNames: NvsChapterNameInput[],
): NvsMonthResponse {
  const monthPapers = papers.filter((paper) => paper.month === month);
  const paperOfQuiz: PaperOfQuiz = new Map(monthPapers.flatMap((paper) => paper.sessions.map((s) => [s.quizId, paper] as const)));
  const paperIndex = new Map(monthPapers.map((paper, index) => [paper.key, index]));
  const counted = countedAttempts(monthPapers, paperOfQuiz, [...chapterRows, ...questionRows]);
  const isCounted = (row: Attempt) => paperOfQuiz.has(row.quizId) && counted.has(`${row.userId}|${row.quizId}`);
  const chapterPapers = new Set(
    monthPapers.filter((paper) => hasChapterLevel(paper, chapterNames)).map((paper) => paper.key),
  );
  const answers = questionRows.filter(isCounted);
  const { firstPosition, time } = chapterPlaceAndTime(answers, paperOfQuiz);

  const firstSeen = new Map<string, number>();
  const chapters: NvsChapterResult[] = chapterRows
    .filter((row) => isCounted(row) && chapterPapers.has(paperOfQuiz.get(row.quizId)!.key))
    .map((row) => {
      if (!firstSeen.has(row.userId)) firstSeen.set(row.userId, firstSeen.size);
      const paperKey = paperOfQuiz.get(row.quizId)!.key;
      const key = chapterKey(paperKey, row.section, row.chapter);
      const first = firstPosition.get(key);
      return {
        userId: row.userId,
        paperKey,
        subject: row.section,
        chapter: row.chapter,
        ...row.measures,
        timeSpent: time.get(`${row.userId}|${key}`) ?? null,
        chapterOrder: first == null ? null : first + 1,
        priority: row.priority,
      };
    });
  const paperOrder = (a: { paperKey: string }, b: { paperKey: string }) =>
    paperIndex.get(a.paperKey)! - paperIndex.get(b.paperKey)!;

  return {
    month,
    chapters: chapters.sort(
      (a, b) =>
        paperOrder(a, b) ||
        firstSeen.get(a.userId)! - firstSeen.get(b.userId)! ||
        byNullableNumber(a.chapterOrder, b.chapterOrder),
    ),
    questions: questionCounts(answers, paperOfQuiz, chapterPapers).sort(
      (a, b) => paperOrder(a, b) || byNullableNumber(a.questionNumber, b.questionNumber),
    ),
  };
}

/**
 * Each Paper's status: `results` when a student at this School has a result
 * on it; else `no_attempts` when any of its sessions has results anywhere;
 * else `awaiting_results`.
 */
export function papersWithStatus(
  papers: Paper[],
  quizIdsWithResults: Iterable<string>,
  results: Pick<NvsPaperResult, "paperKey">[],
): NvsPerformancePaper[] {
  const available = new Set(quizIdsWithResults);
  const attempted = new Set(results.map((result) => result.paperKey));
  return papers.map((paper) => {
    const status: NvsPaperStatus = attempted.has(paper.key)
      ? "results"
      : paper.sessions.some((session) => available.has(session.quizId))
        ? "no_attempts"
        : "awaiting_results";
    return { ...paper, status };
  });
}

/**
 * The students counted as enrolled for each month and grade: the Test
 * Attendance list and joining rule (a student is counted for a month whose
 * Papers include their grade, when they joined NVS on or before the IST day
 * the month's Papers close; no joining date counts). Only months whose Papers
 * have opened by `now`. Months oldest first, then grade; empty groups left out.
 */
export function enrolledByMonth(
  papers: Paper[],
  students: Pick<NvsPerformanceStudent, "userId" | "grade">[],
  joinedOn: ReadonlyMap<string, string>,
  now: Date,
): NvsEnrolled[] {
  const months = [...new Set(papers.map((paper) => paper.month))].sort();
  const testSets: TestSet[] = months.map((month) => ({
    label: month,
    quizIds: papers.filter((paper) => paper.month === month).flatMap((paper) => paper.sessions.map((s) => s.quizId)),
  }));
  const windows: PaperWindow[] = papers.flatMap((paper) =>
    paper.sessions.map((session) => ({
      quizId: session.quizId,
      opensAt: paper.opensAt,
      closesAt: paper.closesAt,
      grade: paper.grade,
      switchedOn: true,
    })),
  );
  const { monthlyTests, students: counted } = testAttendanceFrom({
    testSets,
    papers: windows,
    students: students.map((student) => ({
      userId: student.userId,
      grade: student.grade,
      name: "",
      studentId: null,
      apaarId: null,
      examPreparingFor: null,
    })),
    attendance: [],
    joinedOn,
    now,
  });

  const enrolled: NvsEnrolled[] = [];
  for (const test of [...monthlyTests].sort((a, b) => a.name.localeCompare(b.name))) {
    const grades = [...new Set(counted.filter((s) => test.key in s.attendance).map((s) => s.grade))].sort((a, b) => a - b);
    for (const grade of grades) {
      enrolled.push({
        month: test.name,
        grade,
        userIds: counted.filter((s) => s.grade === grade && test.key in s.attendance).map((s) => s.userId),
      });
    }
  }
  return enrolled;
}

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** "November" for `2026-11`. */
export function monthName(month: string): string {
  return MONTH_NAMES[Number(month.slice(5, 7)) - 1] ?? month;
}

/** The Grade filter: every grade, or one. */
export type NvsGradeFilter = "all" | 11 | 12;

/** A Paper has results once any of its sessions has a result row anywhere. */
const hasResults = (paper: Pick<NvsPerformancePaper, "status">) => paper.status !== "awaiting_results";

/** The months on the period strip, newest first: a month appears once any of its Papers has results. */
export function monthsWithResults(papers: Pick<NvsPerformancePaper, "month" | "status">[]): string[] {
  return [...new Set(papers.filter(hasResults).map((paper) => paper.month))].sort().reverse();
}

/** The month the tab opens on: the latest with results; null when nothing has results yet. */
export function defaultMonth(papers: Pick<NvsPerformancePaper, "month" | "status">[]): string | null {
  return monthsWithResults(papers)[0] ?? null;
}

const inGrade = (grade: number, filter: NvsGradeFilter) => filter === "all" || grade === filter;

/** "November · 12 papers · whole school", counting only Papers with results; says so when some are waiting. */
export function scopeLine(papers: NvsPerformancePaper[], month: string, grade: NvsGradeFilter): string {
  const inScope = papers.filter((paper) => paper.month === month && inGrade(paper.grade, grade));
  const withResults = inScope.filter(hasResults).length;
  const waiting = inScope.length - withResults;
  const plural = (n: number) => `${n} ${n === 1 ? "paper" : "papers"}`;
  const parts = [monthName(month), plural(withResults), grade === "all" ? "whole school" : `Grade ${grade}`];
  if (waiting > 0) parts.push(`${waiting} more ${waiting === 1 ? "paper" : "papers"} waiting for results`);
  return parts.join(" · ");
}

/** The whole-school month tiles (PF-B1). Shares are fractions (0.26 = 26%); time in seconds; null = no value. */
export interface NvsMonthTiles {
  /** Students with a result on any of the month's Papers (opened, submitted or not). */
  attempted: number;
  /** The "of y": enrolled for the month ∪ students with a result that month. */
  base: number;
  /** Mean Score over student × Paper rows (marks ÷ max marks, negatives kept). */
  score: number | null;
  /** Mean Accuracy (correct ÷ attempted questions). */
  accuracy: number | null;
  /** Mean Attempt rate (attempted ÷ questions on the paper). */
  attemptRate: number | null;
  /** Mean Time spent, seconds. */
  timeSpent: number | null;
}

/** Score = marks ÷ max marks, can be negative; unknown max or max 0 → no score. */
function scoreOf(m: NvsMeasures): number | null {
  return m.marks != null && m.maxMarks != null && m.maxMarks > 0 ? m.marks / m.maxMarks : null;
}

/** Accuracy = correct ÷ attempted questions; no attempted questions → no accuracy. */
function accuracyOf(m: NvsMeasures): number | null {
  return m.correct != null && m.attempted != null && m.attempted > 0 ? m.correct / m.attempted : null;
}

/** Attempt rate = attempted ÷ questions on the paper. */
function attemptRateOf(m: NvsMeasures): number | null {
  return m.attempted != null && m.questions != null && m.questions > 0 ? m.attempted / m.questions : null;
}

/** The mean of the known values; null when none is known. */
function mean(values: (number | null)[]): number | null {
  const known = values.filter((value): value is number => value != null);
  return known.length === 0 ? null : known.reduce((sum, value) => sum + value, 0) / known.length;
}

/** A group's figures: the mean over its student × Paper rows of each student's value. */
function groupFigures(rows: NvsPaperResult[]): Pick<NvsMonthTiles, "score" | "accuracy" | "attemptRate" | "timeSpent"> {
  return {
    score: mean(rows.map((result) => scoreOf(result.overall))),
    accuracy: mean(rows.map((result) => accuracyOf(result.overall))),
    attemptRate: mean(rows.map((result) => attemptRateOf(result.overall))),
    timeSpent: mean(rows.map((result) => result.overall.timeSpent)),
  };
}

/**
 * The whole-school tiles for a month: every Paper with results that month (in
 * the grade, when one is chosen), each student × Paper counted once. Group
 * figures are the mean over student × Paper rows; opened-not-submitted counts.
 */
export function monthTiles(
  data: Pick<NvsPerformanceResponse, "papers" | "enrolled" | "results">,
  month: string,
  grade: NvsGradeFilter,
): NvsMonthTiles {
  const papers = new Set(
    data.papers.filter((paper) => paper.month === month && inGrade(paper.grade, grade)).map((paper) => paper.key),
  );
  const rows = data.results.filter((result) => papers.has(result.paperKey));
  const attempted = new Set(rows.map((result) => result.userId));
  const base = new Set(attempted);
  for (const group of data.enrolled) {
    if (group.month === month && inGrade(group.grade, grade)) group.userIds.forEach((userId) => base.add(userId));
  }
  return { attempted: attempted.size, base: base.size, ...groupFigures(rows) };
}

/** A Paper's tiles (PF-B2): the month tiles' figures for the Paper's students only; Attempted a plain count. */
export type NvsPaperTiles = Omit<NvsMonthTiles, "base">;

/**
 * The tiles of a Paper's page: the Paper's students only (each counted once on
 * a merged Paper: the year's results already hold the counted-once attempt),
 * opened-not-submitted included. Group figures are the mean over its students.
 */
export function paperTiles(data: Pick<NvsPerformanceResponse, "results">, paperKey: string): NvsPaperTiles {
  const rows = data.results.filter((result) => result.paperKey === paperKey);
  return { attempted: new Set(rows.map((result) => result.userId)).size, ...groupFigures(rows) };
}

/**
 * A Paper's sittings strip (PF-D1): its Paper Series' Papers that have results
 * at this School (the ones with a page), newest first.
 */
export function paperSittings(papers: NvsPerformancePaper[], paperKey: string): NvsPerformancePaper[] {
  const seriesKey = papers.find((paper) => paper.key === paperKey)?.seriesKey;
  return papers
    .filter((paper) => paper.seriesKey === seriesKey && paper.status === "results")
    .sort((a, b) => b.month.localeCompare(a.month));
}

/** A Paper's page header (PF-D1). */
export interface NvsPaperHeader {
  /** "Grade 12 · JEE". */
  label: string;
  /** `YYYY-MM`. */
  month: string;
  /** Questions on the Paper; null when no result says. */
  questions: number | null;
  /** Maximum marks; null when no result says. */
  maxMarks: number | null;
  /** Months its Paper Series was held (has results anywhere), oldest first. */
  monthsHeld: string[];
}

/** The value most results carry (the larger on a tie); null when none is known. */
function commonest(values: (number | null)[]): number | null {
  const counts = new Map<number, number>();
  for (const value of values) if (value != null && value > 0) counts.set(value, (counts.get(value) ?? 0) + 1);
  let best: number | null = null;
  for (const [value, count] of counts) {
    if (best == null || count > counts.get(best)! || (count === counts.get(best)! && value > best)) best = value;
  }
  return best;
}

/**
 * A Paper's header: its label, its questions and maximum marks (as most of its
 * students' results have them; merged sessions normally agree), and the months
 * its Paper Series was held.
 */
export function paperHeader(data: Pick<NvsPerformanceResponse, "papers" | "results">, paperKey: string): NvsPaperHeader {
  const paper = data.papers.find((candidate) => candidate.key === paperKey);
  const rows = data.results.filter((result) => result.paperKey === paperKey);
  return {
    label: paper?.seriesLabel ?? "",
    month: paper?.month ?? "",
    questions: commonest(rows.map((result) => result.overall.questions)),
    maxMarks: commonest(rows.map((result) => result.overall.maxMarks)),
    monthsHeld: [
      ...new Set(
        data.papers.filter((candidate) => candidate.seriesKey === paper?.seriesKey && hasResults(candidate)).map((candidate) => candidate.month),
      ),
    ].sort(),
  };
}

/** Under 20%, decided on the shown, rounded value (19.6% → "20%" is not; 19.4% → "19%" is). */
function isUnder20(share: number | null): boolean {
  return share != null && Number.isFinite(share) && Math.round(share * 100) < 20;
}

/** Struggled on one Paper: opened it and scored marks 0 or below, submitted or not. */
function struggled(result: NvsPaperResult): boolean {
  return result.overall.marks != null && result.overall.marks <= 0;
}

/** One row of the By paper table (PF-C1). Shares are fractions; time in seconds; null = no value. */
export interface NvsByPaperRow {
  paperKey: string;
  /** "Grade 12 · JEE". */
  label: string;
  status: NvsPaperStatus;
  /** Students with a result on the Paper (opened, submitted or not). */
  attempted: number;
  score: number | null;
  accuracy: number | null;
  attemptRate: number | null;
  /** Mean Time spent, seconds. */
  timeSpent: number | null;
  /** "4 of 15"; null when the Paper has no chapter level or the month's detail isn't loaded. */
  chapters: { toFocusOn: number; total: number } | null;
  /** Students who Struggled on it, of `attempted`. */
  struggled: number;
}

/** Chapters to focus on (School average under 20%, rounded) of the Paper's chapters; null when it has none. */
function chapterCount(detail: NvsMonthResponse, paperKey: string): NvsByPaperRow["chapters"] {
  const chapters = chapterFigures(detail, paperKey);
  if (chapters.length === 0) return null;
  return { toFocusOn: chapters.filter((chapter) => chapter.toFocusOn).length, total: chapters.length };
}

/**
 * The By paper table: one row per Paper held for the grade that month (merged
 * sessions are one Paper), in catalogue order, including Papers nobody here
 * opened and Papers still waiting for results. Figures as in the tiles, for
 * the Paper alone. Chapter counts need the month's detail.
 */
export function byPaperRows(
  data: Pick<NvsPerformanceResponse, "papers" | "results">,
  month: string,
  grade: NvsGradeFilter,
  detail: NvsMonthResponse | null,
): NvsByPaperRow[] {
  return data.papers
    .filter((paper) => paper.month === month && inGrade(paper.grade, grade))
    .map((paper) => {
      const rows = data.results.filter((result) => result.paperKey === paper.key);
      return {
        paperKey: paper.key,
        label: paper.seriesLabel,
        status: paper.status,
        attempted: new Set(rows.map((result) => result.userId)).size,
        ...groupFigures(rows),
        chapters: detail && rows.length > 0 ? chapterCount(detail, paper.key) : null,
        struggled: rows.filter(struggled).length,
      };
    });
}

/** A group's School averages: the mean over its students of each student's value. Shares are fractions; null = no value. */
interface NvsAverages {
  score: number | null;
  accuracy: number | null;
  attemptRate: number | null;
}

const averagesOf = (rows: NvsMeasures[]): NvsAverages => ({
  score: mean(rows.map(scoreOf)),
  accuracy: mean(rows.map(accuracyOf)),
  attemptRate: mean(rows.map(attemptRateOf)),
});

/** One question of a Paper at the School (PF-D6): counts of its students. */
export type NvsBreakdownQuestion = Pick<NvsQuestionResult, "questionNumber" | "tookTest" | "correct" | "incorrect" | "notAttempted">;

/** One chapter of a Paper at the School (PF-D3, PF-D5). */
export interface NvsBreakdownChapter extends NvsAverages {
  subject: string;
  chapter: string;
  /** A Chapter To Focus On: School average under 20%, on the rounded value. */
  toFocusOn: boolean;
  /** Its priority for the Paper's exam (JEE: engineering, NEET: medical); null when none or another Paper. */
  priority: string | null;
  /** Its questions, most incorrect first. */
  questions: NvsBreakdownQuestion[];
}

/** One subject of a Paper at the School, with its chapters weakest first (PF-D5). */
export interface NvsBreakdownSubject extends NvsAverages {
  subject: string;
  chapters: NvsBreakdownChapter[];
  /** On a Paper with no chapter level, the subject's questions (most incorrect first); else empty. */
  questions: NvsBreakdownQuestion[];
}

/** A Paper's subjects → chapters → questions (PF-D0, PF-D3–PF-D6). */
export interface NvsPaperBreakdown {
  /** False on a Paper with no chapter level (PF-D0): its subjects go straight to questions. */
  chapterLevel: boolean;
  /** Subjects, weakest first. */
  subjects: NvsBreakdownSubject[];
  /** The exam whose priority its chapters show: JEE and NEET Papers only. */
  priorityFor: "JEE" | "NEET" | null;
  /**
   * Chapters to focus on (PF-D3): "count of total" chapters, and the ones under
   * 20% grouped by subject, both weakest first; null on a Paper with no chapter level.
   */
  focus: { count: number; total: number; subjects: { subject: string; chapters: NvsBreakdownChapter[] }[] } | null;
}

/** Weakest first: lower score first, no score last; ties keep their order. */
const weakestFirst = (a: { score: number | null }, b: { score: number | null }) => byNullableNumber(a.score, b.score);

/** The Paper's questions in `subject` and `chapter`, most incorrect first (ties in question order). */
function questionsIn(detail: NvsMonthResponse, paperKey: string, subject: string, chapter: string | null): NvsBreakdownQuestion[] {
  return detail.questions
    .filter((q) => q.paperKey === paperKey && q.subject === subject && q.chapter === chapter)
    .sort((a, b) => b.incorrect - a.incorrect || byNullableNumber(a.questionNumber, b.questionNumber))
    .map(({ questionNumber, tookTest, correct, incorrect, notAttempted }) => ({ questionNumber, tookTest, correct, incorrect, notAttempted }));
}

/** Each chapter of the Paper with its School averages and its priority for `exam`, in the detail's order. */
function chapterFigures(detail: NvsMonthResponse, paperKey: string, exam: "JEE" | "NEET" | null = null): NvsBreakdownChapter[] {
  const groups = new Map<string, NvsChapterResult[]>();
  for (const row of detail.chapters) {
    if (row.paperKey !== paperKey) continue;
    const key = `${row.subject}|${row.chapter}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups.values()].map((rows) => {
    const averages = averagesOf(rows);
    const side = exam === "JEE" ? "engineering" : "medical";
    const priority = exam == null ? null : (rows.find((row) => row.priority[side] != null)?.priority[side] ?? null);
    const { subject, chapter } = rows[0];
    return { subject, chapter, ...averages, toFocusOn: isUnder20(averages.score), priority, questions: questionsIn(detail, paperKey, subject, chapter) };
  });
}

/**
 * A Paper's breakdown at the School: each subject's School average (from the
 * year's per-subject results) and each chapter's (from the month's detail),
 * both weakest first. Shares are means over the Paper's students.
 */
export function paperBreakdown(
  data: Pick<NvsPerformanceResponse, "papers" | "results">,
  detail: NvsMonthResponse,
  paperKey: string,
): NvsPaperBreakdown {
  const paper = data.papers.find((candidate) => candidate.key === paperKey);
  const priorityFor = paper ? priorityExamOf(paper) : null;
  const chapters = chapterFigures(detail, paperKey, priorityFor);
  const subjectRows = new Map<string, NvsMeasures[]>();
  for (const result of data.results) {
    if (result.paperKey !== paperKey) continue;
    for (const subject of result.subjects) subjectRows.set(subject.subject, [...(subjectRows.get(subject.subject) ?? []), subject]);
  }
  const chapterLevel = chapters.length > 0;
  const named = chapterLevel ? chapters : detail.questions.filter((q) => q.paperKey === paperKey);
  for (const row of named) if (!subjectRows.has(row.subject)) subjectRows.set(row.subject, []);
  const subjects = [...subjectRows].map(([subject, rows]) => ({
    subject,
    ...averagesOf(rows),
    chapters: chapters.filter((chapter) => chapter.subject === subject).sort(weakestFirst),
    questions: chapterLevel ? [] : questionsIn(detail, paperKey, subject, null),
  }));
  subjects.sort(weakestFirst);
  const focus = chapterLevel
    ? {
        count: chapters.filter((chapter) => chapter.toFocusOn).length,
        total: chapters.length,
        subjects: subjects
          .map((subject) => ({ subject: subject.subject, chapters: subject.chapters.filter((chapter) => chapter.toFocusOn) }))
          .filter((group) => group.chapters.length > 0),
      }
    : null;
  return { chapterLevel, subjects, priorityFor, focus };
}

/** One sheet of an NVS download: its name, header row and data rows, as on screen. */
export interface NvsSheet {
  name: string;
  header: string[];
  rows: (string | number)[][];
}

const FIGURE_HEADER = ["Avg score", "Accuracy", "Attempt rate"];

/**
 * "Download for teachers" on a Paper's page (PF-D7): one sheet per depth of the
 * subjects → chapters → questions table, each one level deeper — the rows of
 * the table opened to that depth, in its order (weakest first; questions most
 * incorrect first), figures as shown on screen. A Paper with no chapter level
 * has no chapter sheet and no chapter rows.
 */
export function teacherSheets(breakdown: NvsPaperBreakdown): NvsSheet[] {
  const { chapterLevel, priorityFor } = breakdown;
  const figures = (row: NvsAverages) => [percentText(row.score), percentText(row.accuracy), percentText(row.attemptRate)];
  const blankFigures = ["", "", ""];
  // Under 20% (and the JEE / NEET priority) on chapter rows; blank on other rows.
  const tagHeader = ["Under 20%", ...(priorityFor ? [`Priority (${priorityFor})`] : [])];
  const tags = (chapter: NvsBreakdownChapter | null) =>
    chapter == null ? tagHeader.map(() => "") : [chapter.toFocusOn ? "Yes" : "No", ...(priorityFor ? [chapter.priority ?? ""] : [])];
  const countHeader = ["Took the test", "Correct", "Incorrect", "Did not attempt"];
  const noCounts = countHeader.map(() => "");
  const counts = (q: NvsBreakdownQuestion) => [q.tookTest, q.correct, q.incorrect, q.notAttempted];
  const questionText = (q: NvsBreakdownQuestion) => (q.questionNumber == null ? "—" : `Q${q.questionNumber}`);

  const subjects: NvsSheet = {
    name: "Subjects",
    header: ["Subject", ...FIGURE_HEADER],
    rows: breakdown.subjects.map((subject) => [subject.subject, ...figures(subject)]),
  };

  if (!chapterLevel) {
    return [
      subjects,
      {
        name: "Subjects + questions",
        header: ["Subject", "Question", ...FIGURE_HEADER, ...countHeader],
        rows: breakdown.subjects.flatMap((subject) => [
          [subject.subject, "", ...figures(subject), ...noCounts],
          ...subject.questions.map((q) => [subject.subject, questionText(q), ...blankFigures, ...counts(q)]),
        ]),
      },
    ];
  }

  return [
    subjects,
    {
      name: "Subjects + chapters",
      header: ["Subject", "Chapter", ...FIGURE_HEADER, ...tagHeader],
      rows: breakdown.subjects.flatMap((subject) => [
        [subject.subject, "", ...figures(subject), ...tags(null)],
        ...subject.chapters.map((chapter) => [subject.subject, chapter.chapter, ...figures(chapter), ...tags(chapter)]),
      ]),
    },
    {
      name: "Subjects + chapters + questions",
      header: ["Subject", "Chapter", "Question", ...FIGURE_HEADER, ...tagHeader, ...countHeader],
      rows: breakdown.subjects.flatMap((subject) => [
        [subject.subject, "", "", ...figures(subject), ...tags(null), ...noCounts],
        ...subject.chapters.flatMap((chapter) => [
          [subject.subject, chapter.chapter, "", ...figures(chapter), ...tags(chapter), ...noCounts],
          ...chapter.questions.map((q) => [subject.subject, chapter.chapter, questionText(q), ...blankFigures, ...tags(null), ...counts(q)]),
        ]),
      ]),
    },
  ];
}

/** A share as a whole percentage ("26%"); negatives with a minus sign ("−1%"); a rounded −0 is "0%"; none is "—". */
export function percentText(share: number | null): string {
  if (share == null || !Number.isFinite(share)) return "—";
  const whole = Math.round(share * 100);
  return whole < 0 ? `−${-whole}%` : `${whole === 0 ? 0 : whole}%`;
}

/** Seconds as "1h 30m" or "45m" (whole minutes, rounded down); none is "—". */
export function durationText(seconds: number | null): string {
  if (seconds == null || !Number.isFinite(seconds)) return "—";
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}
