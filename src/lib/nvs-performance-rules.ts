// NVS Performance rules (#553): the pure rules both the server and the
// browser apply to the tab's data (its shapes live in
// `@/types/nvs-performance`). The single owner of every number and tag on the
// tab; components only format. Client-safe: no database, permission or
// network imports here.

import { countedOnceAttempt, previousSitting, priorityExamOf } from "@/lib/nvs-paper-series";
import { testAttendanceFrom } from "@/lib/test-attendance-rules";
import type {
  NvsChapterPriority,
  NvsChapterResult,
  NvsComparisons,
  NvsComparisonScope,
  NvsEnrolled,
  NvsExamPreparingFor,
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
import { EXAM_PREPARING_FOR, type PaperWindow, type TestSet } from "@/types/test-attendance";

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
  const paperOfQuiz: PaperOfQuiz = new Map(papers.flatMap((paper) => paper.sessions.map((session) => [session.quizId, paper] as const)));
  const counted = countedAttempts(papers, paperOfQuiz, rows);
  // paper key → user id → that user's counted attempt rows on the Paper (insertion order kept).
  const byPaper = new Map<string, Map<string, NvsResultRowInput[]>>();
  for (const row of rows) {
    const paper = paperOfQuiz.get(row.quizId);
    if (!paper || !counted.has(`${row.userId}|${row.quizId}`)) continue;
    const users = byPaper.get(paper.key) ?? new Map<string, NvsResultRowInput[]>();
    users.set(row.userId, [...(users.get(row.userId) ?? []), row]);
    byPaper.set(paper.key, users);
  }

  const results: NvsPaperResult[] = [];
  for (const paper of papers) {
    for (const [userId, attemptRows] of byPaper.get(paper.key) ?? []) {
      const quizId = attemptRows[0].quizId;
      results.push({
        userId,
        paperKey: paper.key,
        quizId,
        submitted: attemptRows.some((row) => row.submitted === true),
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
  countedResults?: Pick<NvsPaperResult, "userId" | "quizId">[],
): NvsMonthResponse {
  const monthPapers = papers.filter((paper) => paper.month === month);
  const paperOfQuiz: PaperOfQuiz = new Map(monthPapers.flatMap((paper) => paper.sessions.map((s) => [s.quizId, paper] as const)));
  const paperIndex = new Map(monthPapers.map((paper, index) => [paper.key, index]));
  // When the caller passes the year view's counted results (`paperResultsFrom`),
  // use those exact `user|quiz` pairs so a merged Paper's month detail never
  // disagrees with the year view; otherwise select with the same helper.
  const counted =
    countedResults != null
      ? new Set(countedResults.map((result) => `${result.userId}|${result.quizId}`))
      : countedAttempts(monthPapers, paperOfQuiz, [...chapterRows, ...questionRows]);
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

/** How long after a Paper closes its results may still be on their way to the warehouse. */
const RESULTS_WAIT_MS = 24 * 60 * 60 * 1000;

/**
 * Each Paper's status at `now` (the loader's clock): `results` when a student
 * at this School has a result on it; else `no_attempts` when any of its
 * sessions has results anywhere; else `closed_no_results` when the Paper
 * closed more than one day ago (results land 8–9 hours after a Paper
 * closes, so by then nobody anywhere sat it: it was not held); else
 * `awaiting_results`.
 */
export function papersWithStatus(
  papers: Paper[],
  quizIdsWithResults: Iterable<string>,
  results: Pick<NvsPaperResult, "paperKey">[],
  now: Date,
): NvsPerformancePaper[] {
  const available = new Set(quizIdsWithResults);
  const attempted = new Set(results.map((result) => result.paperKey));
  const longClosed = (paper: Paper) =>
    paper.closesAt != null && now.getTime() - new Date(paper.closesAt).getTime() > RESULTS_WAIT_MS;
  return papers.map((paper) => {
    const status: NvsPaperStatus = attempted.has(paper.key)
      ? "results"
      : paper.sessions.some((session) => available.has(session.quizId))
        ? "no_attempts"
        : longClosed(paper)
          ? "closed_no_results"
          : "awaiting_results";
    return { ...paper, status };
  });
}

/**
 * The students counted as enrolled for each month and grade: the Test
 * Attendance list and joining rule (a student is counted for a month whose
 * Papers include their grade, when they joined NVS on or before the IST day
 * the month's Papers close; no joining date counts). Only months whose Papers
 * have opened by `now`; Papers that closed with no result anywhere
 * (`closed_no_results`) are ignored (they were not held). Months oldest first,
 * then grade; empty groups left out.
 */
export function enrolledByMonth(
  papers: NvsPerformancePaper[],
  students: Pick<NvsPerformanceStudent, "userId" | "grade">[],
  joinedOn: ReadonlyMap<string, string>,
  now: Date,
): NvsEnrolled[] {
  const activePapers = papers.filter((paper) => paper.status !== "closed_no_results");
  const months = [...new Set(activePapers.map((paper) => paper.month))].sort();
  const testSets: TestSet[] = months.map((month) => ({
    label: month,
    quizIds: activePapers.filter((paper) => paper.month === month).flatMap((paper) => paper.sessions.map((s) => s.quizId)),
  }));
  const windows: PaperWindow[] = activePapers.flatMap((paper) =>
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

/** "Nov" for `2026-11`. */
export function shortMonthName(month: string): string {
  return monthName(month).slice(0, 3);
}

/** The Grade filter: every grade, or one. */
export type NvsGradeFilter = "all" | 11 | 12;

/**
 * A Paper has results (was held) once any of its sessions has a result row
 * anywhere. Neither a Paper still waiting for results nor one that closed
 * with no result anywhere (`closed_no_results`) counts.
 */
const hasResults = (paper: Pick<NvsPerformancePaper, "status">) => paper.status === "results" || paper.status === "no_attempts";
/** A Paper this School's students opened: what the School's own figures cover, so what a comparison pools over. */
const openedHere = (paper: Pick<NvsPerformancePaper, "status">) => paper.status === "results";

/** The months on the period strip, newest first: a month appears once any of its Papers has results. */
export function monthsWithResults(papers: Pick<NvsPerformancePaper, "month" | "status">[]): string[] {
  return [...new Set(papers.filter(hasResults).map((paper) => paper.month))].sort().reverse();
}

/** The month the tab opens on: the latest with results; null when nothing has results yet. */
export function defaultMonth(papers: Pick<NvsPerformancePaper, "month" | "status">[]): string | null {
  return monthsWithResults(papers)[0] ?? null;
}

const inGrade = (grade: number, filter: NvsGradeFilter) => filter === "all" || grade === filter;

/**
 * "November · 12 papers · whole school", counting only Papers with results;
 * says so when some are waiting (a Paper that closed with no result anywhere
 * is neither counted nor waiting).
 */
export function scopeLine(papers: NvsPerformancePaper[], month: string, grade: NvsGradeFilter): string {
  const inScope = papers.filter((paper) => paper.month === month && inGrade(paper.grade, grade));
  const withResults = inScope.filter(hasResults).length;
  const waiting = inScope.filter((paper) => paper.status === "awaiting_results").length;
  const plural = (n: number) => `${n} ${n === 1 ? "paper" : "papers"}`;
  const parts = [monthName(month), plural(withResults), grade === "all" ? "whole school" : `Grade ${grade}`];
  if (waiting > 0) parts.push(`${waiting} more ${waiting === 1 ? "paper" : "papers"} waiting for results`);
  return parts.join(" · ");
}

/** The months with results among the Grade filter's Papers, oldest first. */
const yearMonthsWithResults = (papers: Pick<NvsPerformancePaper, "month" | "status" | "grade">[], grade: NvsGradeFilter) =>
  monthsWithResults(papers.filter((paper) => inGrade(paper.grade, grade))).reverse();

/** The All year scope line (PF-A4): "All year · July to November", the months with results for the Grade filter. */
export function yearScopeLine(papers: Pick<NvsPerformancePaper, "month" | "status" | "grade">[], grade: NvsGradeFilter): string {
  const months = yearMonthsWithResults(papers, grade);
  if (months.length === 0) return "All year";
  const first = monthName(months[0]);
  const last = monthName(months[months.length - 1]);
  return `All year · ${months.length === 1 ? first : `${first} to ${last}`}`;
}

/** Every calendar month from `first` to `last` (`YYYY-MM`), oldest first. */
function calendarMonths(first: string, last: string): string[] {
  const months: string[] = [];
  let year = Number(first.slice(0, 4));
  let month = Number(first.slice(5, 7));
  for (let value = first; value <= last; value = `${year}-${String(month).padStart(2, "0")}`) {
    months.push(value);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return months;
}

/** The Paper filter on the All year charts: All papers, or one Paper Series (its key). */
export type NvsYearPaperFilter = "all" | string;

/**
 * The Paper filter's choices after All papers (PF-F2): each Paper Series the
 * Grade filter's grades held this year (a Paper with results), by grade, then
 * label ("Grade 11 · JEE").
 */
export function yearPaperOptions(
  papers: Pick<NvsPerformancePaper, "seriesKey" | "seriesLabel" | "grade" | "status">[],
  grade: NvsGradeFilter,
): { key: string; label: string }[] {
  const series = new Map<string, { key: string; label: string; grade: number }>();
  for (const paper of papers) {
    if (inGrade(paper.grade, grade) && hasResults(paper) && !series.has(paper.seriesKey)) {
      series.set(paper.seriesKey, { key: paper.seriesKey, label: paper.seriesLabel, grade: paper.grade });
    }
  }
  return [...series.values()]
    .sort((a, b) => a.grade - b.grade || a.label.localeCompare(b.label))
    .map(({ key, label }) => ({ key, label }));
}

/** One month of the All year charts (PF-F1). */
export interface NvsYearChartMonth {
  /** `YYYY-MM`. */
  month: string;
  /** The filtered set's figures that month; null when it had no sitting with results here (no point: the line breaks). */
  point: Pick<NvsMonthTiles, "score" | "accuracy" | "attemptRate" | "timeSpent"> | null;
  /** The filtered set's Papers held that month (PF-F4): with results anywhere, as on the month's scope line. */
  papersHeld: number;
}

/**
 * The All year charts' months (PF-F1, PF-F2): every calendar month from the
 * first to the last with results for the Grade filter, oldest first. A month
 * has a point when the filtered set (the Grade filter's Papers, or one Paper
 * Series) had a sitting with results here; its figures are the month tiles'
 * (the mean over student × Paper rows, opened-not-submitted included). Any
 * other month has no point, never a zero. Each month also counts the
 * filtered set's Papers held ("Papers held: Jul 10 · Aug 10").
 */
export function yearChartMonths(
  data: Pick<NvsPerformanceResponse, "papers" | "results">,
  grade: NvsGradeFilter,
  paperFilter: NvsYearPaperFilter,
): NvsYearChartMonth[] {
  const months = yearMonthsWithResults(data.papers, grade);
  if (months.length === 0) return [];
  const inFilter = (paper: NvsPerformancePaper) =>
    inGrade(paper.grade, grade) && (paperFilter === "all" || paper.seriesKey === paperFilter);
  return calendarMonths(months[0], months[months.length - 1]).map((month) => {
    const held = data.papers.filter((paper) => paper.month === month && inFilter(paper) && hasResults(paper));
    const papers = new Set(held.map((paper) => paper.key));
    const rows = data.results.filter((result) => papers.has(result.paperKey));
    return { month, point: rows.length === 0 ? null : groupFigures(rows), papersHeld: held.length };
  });
}

/** One month of a comparison line on the All year charts (PF-F3); point null = no point (the line breaks). */
export interface NvsYearChartGroupMonth {
  /** `YYYY-MM`. */
  month: string;
  point: NvsReportFigures | null;
}

/** One of the four All year charts. */
export type NvsChartFigure = "score" | "accuracy" | "attemptRate" | "timeSpent";

const CHART_FIGURES: NvsChartFigure[] = ["score", "accuracy", "attemptRate", "timeSpent"];

/**
 * Compare → All JNVs (`all`) or JNVs in our region (`region`) on the All year
 * charts (PF-F3), month by month in the same months as `yearChartMonths`:
 * the group pooled over the same Papers as the School's point (the filtered
 * set's Papers with results that month; sums and counts added first). A
 * figure is there only where the School's own figure is, so the lines break
 * at the same months, and a month the group has no students for is no point,
 * never a zero. Null when the figures couldn't be read, or for the region
 * when the School has none. Only adds lines: never changes a figure or tag.
 */
export function yearChartComparison(
  data: Pick<NvsPerformanceResponse, "papers" | "results" | "comparisons" | "region">,
  grade: NvsGradeFilter,
  paperFilter: NvsYearPaperFilter,
  scope: NvsComparisonScope,
): NvsYearChartGroupMonth[] | null {
  const comparisons = comparisonsFor(data, scope);
  if (comparisons == null) return null;
  const inFilter = (paper: NvsPerformancePaper) =>
    inGrade(paper.grade, grade) && (paperFilter === "all" || paper.seriesKey === paperFilter);
  return yearChartMonths(data, grade, paperFilter).map(({ month, point: school }) => {
    if (school == null) return { month, point: null };
    const held = data.papers.filter((paper) => paper.month === month && inFilter(paper) && openedHere(paper));
    const pooled = pooledFigures(comparisons, quizIdsOf(held), scope);
    const point = Object.fromEntries(
      CHART_FIGURES.map((figure) => [figure, school[figure] == null ? null : pooled[figure]]),
    ) as NvsReportFigures;
    return { month, point: CHART_FIGURES.every((figure) => point[figure] == null) ? null : point };
  });
}

/** A chart figure as shown: whole percentage points, or whole minutes (as `percentText` / `durationText` round). */
function shownFigure(figure: NvsChartFigure, value: number): number {
  return figure === "timeSpent" ? Math.round(value / 60) : Math.round(value * 100);
}

/** The gist under a compared chart: in how many of the months with both figures the School is at or above the group. */
export interface NvsYearChartGist {
  atOrAbove: number;
  months: number;
}

/**
 * The gist line of a compared chart (PF-F3): of the months where both the
 * School and the group have the figure, those where the School is at or above
 * the group, compared on the figures as shown (rounded), so the line agrees
 * with the text under each month.
 */
export function yearChartGist(
  school: NvsYearChartMonth[],
  group: NvsYearChartGroupMonth[],
  figure: NvsChartFigure,
): NvsYearChartGist {
  const groupByMonth = new Map(group.map((entry) => [entry.month, entry.point?.[figure] ?? null]));
  let atOrAbove = 0;
  let months = 0;
  for (const entry of school) {
    const ours = entry.point?.[figure] ?? null;
    const theirs = groupByMonth.get(entry.month) ?? null;
    if (ours == null || theirs == null || !Number.isFinite(ours) || !Number.isFinite(theirs)) continue;
    months += 1;
    if (shownFigure(figure, ours) >= shownFigure(figure, theirs)) atOrAbove += 1;
  }
  return { atOrAbove, months };
}

/** "At or above the all-JNV average in 3 of 5 months"; null when no month has both figures. */
export function yearChartGistText(scope: NvsComparisonScope, gist: NvsYearChartGist): string | null {
  if (gist.months === 0) return null;
  const group = scope === "all" ? "all-JNV" : "region";
  return `At or above the ${group} average in ${gist.atOrAbove} of ${gist.months} ${gist.months === 1 ? "month" : "months"}`;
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

/** Compare → Previous on the whole-school tiles: the month compared with and its tiles. */
export interface NvsPreviousMonth {
  /** `YYYY-MM`. */
  month: string;
  tiles: NvsMonthTiles;
}

/**
 * Compare → Previous on the whole-school tiles (PF-B3): the last month before
 * `month` with results among the Grade filter's Papers (a gap month is
 * skipped), all its Papers combined; null when there is none. Only adds a
 * line: never changes `month`'s tiles, tags or counts.
 */
export function previousMonthTiles(
  data: Pick<NvsPerformanceResponse, "papers" | "enrolled" | "results">,
  month: string,
  grade: NvsGradeFilter,
): NvsPreviousMonth | null {
  const earlier = monthsWithResults(data.papers.filter((paper) => inGrade(paper.grade, grade))).find(
    (candidate) => candidate < month,
  );
  return earlier == null ? null : { month: earlier, tiles: monthTiles(data, earlier, grade) };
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

/** Compare → Previous on a Paper's tiles: its previous sitting and that sitting's tiles. */
export interface NvsPreviousSitting {
  paperKey: string;
  /** `YYYY-MM`. */
  month: string;
  tiles: NvsPaperTiles;
}

/**
 * Compare → Previous on a Paper's page (PF-B3): its previous sitting (the
 * Paper Series rule's — the same series' Paper in the most recent earlier
 * month it was held, gap months skipped) and that sitting's tiles; null for
 * the series' first sitting ("First sitting"). Only adds a line: never
 * changes the Paper's tiles, tags or counts.
 */
export function previousPaperTiles(
  data: Pick<NvsPerformanceResponse, "papers" | "results">,
  paperKey: string,
): NvsPreviousSitting | null {
  const paper = data.papers.find((candidate) => candidate.key === paperKey);
  if (!paper) return null;
  // Held = has results somewhere (a Paper nobody here opened was still held).
  const sittings = data.papers.filter((candidate) => candidate.seriesKey === paper.seriesKey && hasResults(candidate));
  const previous = previousSitting(sittings, paper);
  return previous == null ? null : { paperKey: previous.key, month: previous.month, tiles: paperTiles(data, previous.key) };
}

/**
 * Compare → All JNVs / JNVs in our region on the whole-school tiles: the
 * group's pooled figures and its Attempted share (a fraction, shown as a
 * percentage only); null = no value.
 */
export interface NvsComparisonTiles extends NvsReportFigures {
  attempted: number | null;
}

/** sum ÷ count; null when no student has the value. */
const pooledMean = (sum: number, count: number) => (count > 0 ? sum / count : null);

/**
 * A group's pooled figures over these quiz ids: the sums and the counts are
 * added first, then divided — the mean over every student × Paper row, the
 * same definition as the School's own figures (not an average of School or
 * Paper averages). A Paper set up as several sessions comes as one row, keyed
 * under its first quiz id, with each student counted once (the warehouse
 * read dedupes them), so adding rows never counts a student twice.
 */
function pooledFigures(comparisons: NvsComparisons, quizIds: ReadonlySet<string>, scope: NvsComparisonScope): NvsReportFigures {
  const total = { score: [0, 0], accuracy: [0, 0], attemptRate: [0, 0], timeSpent: [0, 0] };
  for (const row of comparisons.papers) {
    if (row.scope !== scope || !quizIds.has(row.quizId)) continue;
    total.score[0] += row.sumScore;
    total.score[1] += row.scoreStudentCount;
    total.accuracy[0] += row.sumAccuracy;
    total.accuracy[1] += row.accuracyStudentCount;
    total.attemptRate[0] += row.sumAttemptRate;
    total.attemptRate[1] += row.attemptRateStudentCount;
    total.timeSpent[0] += row.sumTimeSpentSeconds;
    total.timeSpent[1] += row.timeStudentCount;
  }
  return {
    score: pooledMean(total.score[0], total.score[1]),
    accuracy: pooledMean(total.accuracy[0], total.accuracy[1]),
    attemptRate: pooledMean(total.attemptRate[0], total.attemptRate[1]),
    timeSpent: pooledMean(total.timeSpent[0], total.timeSpent[1]),
  };
}

/** The comparison figures for a group, or null when they can't be shown ("Comparison not available yet"). */
function comparisonsFor(data: Pick<NvsPerformanceResponse, "comparisons" | "region">, scope: NvsComparisonScope) {
  if (data.comparisons == null) return null;
  if (scope === "region" && data.region == null) return null;
  return data.comparisons;
}

const quizIdsOf = (papers: Pick<Paper, "sessions">[]) => new Set(papers.flatMap((paper) => paper.sessions.map((session) => session.quizId)));

/**
 * Compare → All JNVs (`all`) or JNVs in our region (`region`) on the
 * whole-school tiles (PF-B3): the group pooled over the same Papers as the
 * tiles (the month's Papers with results, in the Grade filter), and the
 * group's Attempted share for the month and grade (distinct students, from
 * the monthly summary). Null when the figures couldn't be read, or for the
 * region when the School has none. Only adds a line: never changes a tile,
 * tag or count.
 */
export function comparisonMonthTiles(
  data: Pick<NvsPerformanceResponse, "papers" | "comparisons" | "region">,
  month: string,
  grade: NvsGradeFilter,
  scope: NvsComparisonScope,
): NvsComparisonTiles | null {
  const comparisons = comparisonsFor(data, scope);
  if (comparisons == null) return null;
  const papers = data.papers.filter((paper) => paper.month === month && inGrade(paper.grade, grade) && openedHere(paper));
  const gradeOfRow = grade === "all" ? null : grade;
  const attempted = comparisons.months.find(
    (row) => row.month === month && row.grade === gradeOfRow && row.scope === scope,
  );
  const base = attempted?.enrolledOrAttemptedStudentCount ?? null;
  return {
    attempted: attempted == null || base == null ? null : pooledMean(attempted.attemptedStudentCount, base),
    ...pooledFigures(comparisons, quizIdsOf(papers), scope),
  };
}

/**
 * Compare → All JNVs or JNVs in our region on a Paper's tiles (PF-B3): that
 * Paper, each student counted once over its sessions. No Attempted figure: a Paper's Attempted
 * tile has no group line (PF-B2). Null when unavailable, as above.
 */
export function comparisonPaperTiles(
  data: Pick<NvsPerformanceResponse, "papers" | "comparisons" | "region">,
  paperKey: string,
  scope: NvsComparisonScope,
): NvsReportFigures | null {
  const comparisons = comparisonsFor(data, scope);
  if (comparisons == null) return null;
  const paper = data.papers.filter((candidate) => candidate.key === paperKey);
  return pooledFigures(comparisons, quizIdsOf(paper), scope);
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

/** Below the class average, decided on the shown, rounded values ("10%" is not below "10%"). */
function isBelow(score: number | null, average: number | null): boolean {
  return score != null && average != null && Math.round(score * 100) < Math.round(average * 100);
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
 * opened (`no_attempts`) and Papers still waiting for results
 * (`awaiting_results`). Papers that closed with no result anywhere
 * (`closed_no_results` — never administered) are omitted altogether.
 * Figures as in the tiles, for
 * the Paper alone. Chapter counts need the month's detail.
 */
export function byPaperRows(
  data: Pick<NvsPerformanceResponse, "papers" | "results">,
  month: string,
  grade: NvsGradeFilter,
  detail: NvsMonthResponse | null,
): NvsByPaperRow[] {
  return data.papers
    .filter((paper) => paper.month === month && inGrade(paper.grade, grade) && paper.status !== "closed_no_results")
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

/** One row of the Students list (PF-E2): one student on one Paper, or an enrolled student absent that month. */
export interface NvsStudentRow {
  /** Unique in the list: `<user id>|<paper key>`, or `<user id>|absent`. */
  key: string;
  userId: string;
  name: string;
  studentId: string | null;
  grade: number | null;
  examPreparingFor: NvsExamPreparingFor | null;
  /** The Paper; null on an Absent row. */
  paperKey: string | null;
  /** "Grade 12 · JEE"; null on an Absent row. */
  paperLabel: string | null;
  /** Enrolled that month and attempted no Paper of it (whole school only). */
  absent: boolean;
  /** On an Absent row: a Paper of the student's grade is still waiting for results this month, so shown as "Results awaited". */
  resultsAwaited?: boolean;
  submitted: boolean;
  marks: number | null;
  maxMarks: number | null;
  /** Shares are fractions; time in seconds; null = no value. */
  score: number | null;
  /** The Paper's School average score. */
  classAverage: number | null;
  /** The shown score is below the shown class average (red). */
  belowClassAverage: boolean;
  accuracy: number | null;
  attemptRate: number | null;
  timeSpent: number | null;
  /** Opened the Paper and scored marks 0 or below, submitted or not. */
  struggled: boolean;
  /** Under 90 minutes on the Paper; never when time is unknown. */
  under90: boolean;
}

/** 90 minutes, in seconds: the same for every Paper. */
const NINETY_MINUTES = 90 * 60;

/**
 * Under 90 Min: under 90 minutes on the Paper, decided on the shown, rounded
 * minutes as `durationText` rounds them (5,369 s is "1h 29m" and tagged;
 * 5,370 s is "1h 30m" and not), so the tag never sits beside "1h 30m". No tag
 * when time is unknown.
 */
function isUnder90(seconds: number | null): boolean {
  return seconds != null && Number.isFinite(seconds) && Math.round(seconds / 60) < NINETY_MINUTES / 60;
}

/** The three lists of the Students section. */
export type NvsStudentTab = "struggled" | "under90" | "all";

function studentRowsOf(data: Pick<NvsPerformanceResponse, "papers" | "results" | "students">, papers: NvsPerformancePaper[]): NvsStudentRow[] {
  const studentOf = new Map(data.students.map((student) => [student.userId, student]));
  return papers.flatMap((paper) => {
    const results = data.results.filter((result) => result.paperKey === paper.key);
    const classAverage = mean(results.map((result) => scoreOf(result.overall)));
    return results.map((result): NvsStudentRow => {
      const student = studentOf.get(result.userId);
      return {
        key: `${result.userId}|${paper.key}`,
        userId: result.userId,
        name: student?.name ?? "",
        studentId: student?.studentId ?? null,
        grade: student?.grade ?? paper.grade,
        examPreparingFor: student?.examPreparingFor ?? null,
        paperKey: paper.key,
        paperLabel: paper.seriesLabel,
        absent: false,
        submitted: result.submitted,
        marks: result.overall.marks,
        maxMarks: result.overall.maxMarks,
        score: scoreOf(result.overall),
        classAverage,
        belowClassAverage: isBelow(scoreOf(result.overall), classAverage),
        accuracy: accuracyOf(result.overall),
        attemptRate: attemptRateOf(result.overall),
        timeSpent: result.overall.timeSpent,
        struggled: struggled(result),
        under90: isUnder90(result.overall.timeSpent),
      };
    });
  });
}

/**
 * The whole-school Students list for a month (PF-E2, PF-E5): one row per
 * student per Paper of the month (in the grade, when one is chosen),
 * opened-not-submitted included.
 */
export function monthStudentRows(
  data: Pick<NvsPerformanceResponse, "papers" | "results" | "students" | "enrolled">,
  month: string,
  grade: NvsGradeFilter,
): NvsStudentRow[] {
  const papers = data.papers.filter((paper) => paper.month === month && inGrade(paper.grade, grade));
  const rows = studentRowsOf(data, papers);
  const attempted = new Set(rows.map((row) => row.userId));
  const studentOf = new Map(data.students.map((student) => [student.userId, student]));
  const absent = new Set<string>();
  for (const group of data.enrolled) {
    if (group.month !== month || !inGrade(group.grade, grade)) continue;
    for (const userId of group.userIds) if (!attempted.has(userId)) absent.add(userId);
  }
  // Grades with a Paper still waiting for results this month: a student of that grade without a result may yet get one.
  // A Paper that closed with no result anywhere (`closed_no_results`) is not waiting: its students stay Absent.
  const awaitedGrades = new Set(papers.filter((paper) => paper.status === "awaiting_results").map((paper) => paper.grade));
  const absentRows = [...absent].map((userId): NvsStudentRow => {
    const student = studentOf.get(userId);
    return {
      resultsAwaited: student?.grade != null && awaitedGrades.has(student.grade),
      key: `${userId}|absent`,
      userId,
      name: student?.name ?? "",
      studentId: student?.studentId ?? null,
      grade: student?.grade ?? null,
      examPreparingFor: student?.examPreparingFor ?? null,
      paperKey: null,
      paperLabel: null,
      absent: true,
      submitted: false,
      marks: null,
      maxMarks: null,
      score: null,
      classAverage: null,
      belowClassAverage: false,
      accuracy: null,
      attemptRate: null,
      timeSpent: null,
      struggled: false,
      under90: false,
    };
  });
  return [...rows, ...absentRows];
}

/** A Paper's Students list (PF-E5): everyone who attempted it, opened-not-submitted included; no Absent rows. */
export function paperStudentRows(data: Pick<NvsPerformanceResponse, "papers" | "results" | "students">, paperKey: string): NvsStudentRow[] {
  return studentRowsOf(data, data.papers.filter((paper) => paper.key === paperKey));
}

/** How many rows each tab has. */
export function studentTabCounts(rows: NvsStudentRow[]): Record<NvsStudentTab, number> {
  return {
    struggled: rows.filter((row) => row.struggled).length,
    under90: rows.filter((row) => row.under90).length,
    all: rows.length,
  };
}

/** An Exam preparing for filter choice: one of the five exams, or none recorded. */
export type NvsExamFilterOption = NvsExamPreparingFor | "not_set";

/** The exam + search fields shared by the month and year Students filters. */
export interface NvsStudentSearchFilters {
  exam: NvsExamFilterOption | "all";
  search: string;
}

type SearchableStudent = {
  examPreparingFor: NvsExamPreparingFor | null;
  name: string;
  studentId: string | null;
};

/** Whether a student row matches the shared exam and name / ID search filters. */
function matchesStudentSearch(row: SearchableStudent, filters: NvsStudentSearchFilters, search: string): boolean {
  return (
    (filters.exam === "all" || (row.examPreparingFor ?? "not_set") === filters.exam) &&
    (search === "" || row.name.toLowerCase().includes(search) || (row.studentId ?? "").toLowerCase().includes(search))
  );
}

/** The distinct exams present in `rows`, in the fixed EXAM_PREPARING_FOR order followed by "not_set". */
function examFilterOptions(rows: Pick<SearchableStudent, "examPreparingFor">[]): NvsExamFilterOption[] {
  const present = new Set<NvsExamFilterOption>(rows.map((row) => row.examPreparingFor ?? "not_set"));
  return [...EXAM_PREPARING_FOR, "not_set" as const].filter((exam) => present.has(exam));
}

/** The whole-school Students filters (PF-E4): Exam preparing for (or none recorded), Paper, and a name / ID search. */
export interface NvsStudentFilters extends NvsStudentSearchFilters {
  paperKey: string | "all";
}

export const NO_STUDENT_FILTERS: NvsStudentFilters = { exam: "all", paperKey: "all", search: "" };

/** Whether any filter narrows the list (a blank search doesn't). */
export function hasStudentFilters(filters: NvsStudentFilters): boolean {
  return filters.exam !== "all" || filters.paperKey !== "all" || filters.search.trim() !== "";
}

/**
 * The rows the filters keep: Exam preparing for, Paper (an Absent row sat no
 * Paper, so a Paper filter leaves it out) and the search, which finds the
 * text in the name or student ID, ignoring case.
 */
export function filterStudentRows(rows: NvsStudentRow[], filters: NvsStudentFilters): NvsStudentRow[] {
  const search = filters.search.trim().toLowerCase();
  return rows.filter(
    (row) => matchesStudentSearch(row, filters, search) && (filters.paperKey === "all" || row.paperKey === filters.paperKey),
  );
}

/** The filter choices the list has: its exams (fixed order, then "not_set") and its Papers (in list order). */
export function studentFilterOptions(rows: NvsStudentRow[]): {
  exams: NvsExamFilterOption[];
  papers: { key: string; label: string }[];
} {
  const papers = new Map<string, string>();
  for (const row of rows) if (row.paperKey != null && !papers.has(row.paperKey)) papers.set(row.paperKey, row.paperLabel ?? "");
  return {
    exams: examFilterOptions(rows),
    papers: [...papers].map(([key, label]) => ({ key, label })),
  };
}

/** Lowest score first; no score last; ties by name. */
const lowestScoreFirst = (a: NvsStudentRow, b: NvsStudentRow) => byNullableNumber(a.score, b.score) || a.name.localeCompare(b.name);

/** Shortest time first; ties by name. */
const shortestTimeFirst = (a: NvsStudentRow, b: NvsStudentRow) => byNullableNumber(a.timeSpent, b.timeSpent) || a.name.localeCompare(b.name);

/**
 * One tab's rows in its opening order: Struggled lowest score first, Under 90
 * min shortest time first, All students lowest score first.
 */
export function studentsInTab(rows: NvsStudentRow[], tab: NvsStudentTab): NvsStudentRow[] {
  if (tab === "under90") return rows.filter((row) => row.under90).sort(shortestTimeFirst);
  if (tab === "struggled") return rows.filter((row) => row.struggled).sort(lowestScoreFirst);
  return [
    ...rows.filter((row) => !row.absent).sort(lowestScoreFirst),
    ...rows.filter((row) => row.absent).sort((a, b) => a.name.localeCompare(b.name)),
  ];
}

/** One subject or chapter of a student's Paper row (PF-E3): the list's figures for that part of the Paper. */
export interface NvsStudentPartRow {
  /** The subject or chapter. */
  name: string;
  marks: number | null;
  maxMarks: number | null;
  /** Shares are fractions; time in seconds; null = no value. */
  score: number | null;
  /** The School average score of the Paper's students on this subject or chapter. */
  classAverage: number | null;
  accuracy: number | null;
  attemptRate: number | null;
  timeSpent: number | null;
  /** The shown score is below the shown class average (red). */
  belowClassAverage: boolean;
}

/** A subject of a student's Paper row, with its chapters in paper order (none on a Paper with no chapter level). */
export interface NvsStudentSubjectRow extends NvsStudentPartRow {
  chapters: NvsStudentPartRow[];
}

const partRow = (name: string, own: NvsMeasures, classAverage: number | null): NvsStudentPartRow => {
  const score = scoreOf(own);
  return {
    name,
    marks: own.marks,
    maxMarks: own.maxMarks,
    score,
    classAverage,
    accuracy: accuracyOf(own),
    attemptRate: attemptRateOf(own),
    timeSpent: own.timeSpent,
    belowClassAverage: isBelow(score, classAverage),
  };
};

/**
 * A student's chapters of one subject of a Paper, in paper order (each
 * chapter's first question; unknown last), each with the class average of the
 * Paper's students on that chapter. The month's detail has chapter rows only
 * for Papers with a chapter level (`hasChapterLevel`), so a Paper without one
 * has none; nor has any Paper before the detail loads.
 */
function studentChapters(detail: NvsMonthResponse | null, row: NvsStudentRow, subject: string): NvsStudentPartRow[] {
  const rows = (detail?.chapters ?? []).filter((chapter) => chapter.paperKey === row.paperKey && chapter.subject === subject);
  return rows
    .filter((chapter) => chapter.userId === row.userId)
    .map((chapter, index) => ({ chapter, index }))
    .sort((a, b) => byNullableNumber(a.chapter.chapterOrder, b.chapter.chapterOrder) || a.index - b.index)
    .map(({ chapter }) =>
      partRow(chapter.chapter, chapter, mean(rows.filter((other) => other.chapter === chapter.chapter).map(scoreOf))),
    );
}

/**
 * A student's Paper row opened (PF-E3): its subjects (from the year's
 * per-subject results) in paper order — by each subject's first question in
 * the month's detail, unknown last — each with the class average of the
 * Paper's students on that subject. An Absent row has none.
 */
export function studentSubjectRows(
  data: Pick<NvsPerformanceResponse, "results">,
  detail: NvsMonthResponse | null,
  row: NvsStudentRow,
): NvsStudentSubjectRow[] {
  if (row.paperKey == null) return [];
  const results = data.results.filter((result) => result.paperKey === row.paperKey);
  const own = results.find((result) => result.userId === row.userId);
  if (!own) return [];
  const firstQuestion = new Map<string, number>();
  for (const question of detail?.questions ?? []) {
    if (question.paperKey !== row.paperKey || question.questionNumber == null) continue;
    firstQuestion.set(question.subject, Math.min(firstQuestion.get(question.subject) ?? Infinity, question.questionNumber));
  }
  return own.subjects
    .map((subject) => {
      const classAverage = mean(
        results.map((result) => {
          const theirs = result.subjects.find((candidate) => candidate.subject === subject.subject);
          return theirs ? scoreOf(theirs) : null;
        }),
      );
      return { ...partRow(subject.subject, subject, classAverage), chapters: studentChapters(detail, row, subject.subject) };
    })
    .map((subject, index) => ({ subject, index }))
    .sort((a, b) => byNullableNumber(firstQuestion.get(a.subject.name) ?? null, firstQuestion.get(b.subject.name) ?? null) || a.index - b.index)
    .map(({ subject }) => subject);
}

/** One sheet of an NVS download: its name, header row and data rows, as on screen. */
export interface NvsSheet {
  name: string;
  header: string[];
  rows: NvsCell[][];
}

/**
 * A figure in an NVS download, written as a number with an Excel number
 * format so it sorts and adds up as a number (#553 browser check 6): a share
 * as a percentage ("14%"), a count, or a time (a day fraction shown "1h 30m" /
 * "45m"). The number is the figure as shown on screen (whole percentage
 * points, whole minutes), so the file and the screen agree.
 */
export interface NvsNumberCell {
  number: number;
  format: "percent" | "integer" | "duration";
}

/** One cell of an NVS download: text, or a figure as a number. */
export type NvsCell = string | number | NvsNumberCell;

/** A share as a percentage cell, on the whole percentage shown ("—" when none). */
function percentCell(share: number | null): NvsCell {
  if (share == null || !Number.isFinite(share)) return "—";
  const whole = Math.round(share * 100);
  return { number: (whole === 0 ? 0 : whole) / 100, format: "percent" };
}

/** Seconds as a time cell, on the whole minutes shown ("—" when none). */
function durationCell(seconds: number | null): NvsCell {
  if (seconds == null || !Number.isFinite(seconds)) return "—";
  return { number: Math.round(seconds / 60) / (24 * 60), format: "duration" };
}

/** A count as a count cell. */
const countCell = (count: number): NvsCell => ({ number: count, format: "integer" });

const FIGURE_HEADER = ["Avg score", "Accuracy", "Attempt rate"];

/**
 * "Download for teachers" on a Paper's page (PF-D7): one sheet per depth of the
 * subjects → chapters → questions table, each one level deeper — the rows of
 * the table opened to that depth, in the breakdown's order (the caller passes
 * it in the order on screen: weakest first unless sorted; questions most
 * incorrect first), figures as shown on screen. A Paper with no chapter level
 * has no chapter sheet and no chapter rows.
 */
export function teacherSheets(breakdown: NvsPaperBreakdown): NvsSheet[] {
  const { chapterLevel, priorityFor } = breakdown;
  const figures = (row: NvsAverages) => [percentCell(row.score), percentCell(row.accuracy), percentCell(row.attemptRate)];
  const blankFigures = ["", "", ""];
  // Under 20% (and the JEE / NEET priority) on chapter rows; blank on other rows.
  const tagHeader = ["Under 20%", ...(priorityFor ? [`Priority (${priorityFor})`] : [])];
  const tags = (chapter: NvsBreakdownChapter | null) =>
    chapter == null ? tagHeader.map(() => "") : [chapter.toFocusOn ? "Yes" : "No", ...(priorityFor ? [chapter.priority ?? ""] : [])];
  const countHeader = ["Took the test", "Correct", "Incorrect", "Did not attempt"];
  const noCounts = countHeader.map(() => "");
  const counts = (q: NvsBreakdownQuestion) => [q.tookTest, q.correct, q.incorrect, q.notAttempted].map(countCell);
  const questionText = (q: NvsBreakdownQuestion) => (q.questionNumber == null ? "—" : `Q${q.questionNumber}`);

  const subjects: NvsSheet = {
    name: "Subjects",
    header: ["Subject", ...FIGURE_HEADER],
    rows: breakdown.subjects.map((subject) => [subjectLabel(subject.subject), ...figures(subject)]),
  };

  if (!chapterLevel) {
    return [
      subjects,
      {
        name: "Subjects + questions",
        header: ["Subject", "Question", ...FIGURE_HEADER, ...countHeader],
        rows: breakdown.subjects.flatMap((subject) => [
          [subjectLabel(subject.subject), "", ...figures(subject), ...noCounts],
          ...subject.questions.map((q) => [subjectLabel(subject.subject), questionText(q), ...blankFigures, ...counts(q)]),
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
        [subjectLabel(subject.subject), "", ...figures(subject), ...tags(null)],
        ...subject.chapters.map((chapter) => [subjectLabel(subject.subject), chapter.chapter, ...figures(chapter), ...tags(chapter)]),
      ]),
    },
    {
      name: "Subjects + chapters + questions",
      header: ["Subject", "Chapter", "Question", ...FIGURE_HEADER, ...tagHeader, ...countHeader],
      rows: breakdown.subjects.flatMap((subject) => [
        [subjectLabel(subject.subject), "", "", ...figures(subject), ...tags(null), ...noCounts],
        ...subject.chapters.flatMap((chapter) => [
          [subjectLabel(subject.subject), chapter.chapter, "", ...figures(chapter), ...tags(chapter), ...noCounts],
          ...chapter.questions.map((q) => [subjectLabel(subject.subject), chapter.chapter, questionText(q), ...blankFigures, ...tags(null), ...counts(q)]),
        ]),
      ]),
    },
  ];
}

/** Where a Students list sits: the whole-school month (Grade · Exam and Paper columns) or a Paper's page (Exam). */
export type NvsStudentsPlacement = "school" | "paper";

/** A row's Exam preparing for; "Not set" when none is recorded. */
export function studentExamText(row: Pick<NvsStudentRow, "examPreparingFor">): string {
  return row.examPreparingFor ?? "Not set";
}

/** "Grade 11 · Engineering"; the exam alone when the grade is unknown. */
export function studentGradeExamText(row: Pick<NvsStudentRow, "grade" | "examPreparingFor">): string {
  return row.grade == null ? studentExamText(row) : `Grade ${row.grade} · ${studentExamText(row)}`;
}

/** A row's notes (PF-E2): Absent (Results awaited while a Paper of the student's grade waits for results); else Struggled, Under 90 min and Not submitted, as they apply. */
export function studentNotes(row: NvsStudentRow): string[] {
  if (row.absent) return [row.resultsAwaited ? "Results awaited" : "Absent"];
  return [row.struggled && "Struggled", row.under90 && "Under 90 min", !row.submitted && "Not submitted"].filter(
    (note): note is string => Boolean(note),
  );
}

/** Whether any of the rows' Papers has chapter rows in the month's detail (only Papers with a chapter level do). */
function anyChapters(rows: NvsStudentRow[], detail: NvsMonthResponse | null): boolean {
  const paperKeys = new Set(rows.map((row) => row.paperKey));
  return (detail?.chapters ?? []).some((chapter) => paperKeys.has(chapter.paperKey));
}

/** The names of the sheets `studentSheets` gives for these rows, without building them (for the button). */
export function studentSheetNames(rows: NvsStudentRow[], detail: NvsMonthResponse | null): string[] {
  return ["Students", "Students + subjects", ...(anyChapters(rows, detail) ? ["Students + chapters"] : [])];
}

/**
 * The Students download (PF-E7): Students; Students + subjects; Students +
 * chapters — the rows given (the on-screen rows, in their order: tab, filters,
 * search and sort applied, every row, not one page) opened to each depth, each
 * one level deeper, figures as on screen. A child row repeats its parents'
 * names; notes are on student rows only. Papers with no chapter level have no
 * chapter rows; when none of the rows' Papers has one, there is no chapter sheet.
 */
export function studentSheets(
  rows: NvsStudentRow[],
  data: Pick<NvsPerformanceResponse, "results">,
  detail: NvsMonthResponse | null,
  placement: NvsStudentsPlacement,
): NvsSheet[] {
  const whoHeader = ["Student", "Student ID", ...(placement === "school" ? ["Grade · Exam", "Paper"] : ["Exam"])];
  const who = (row: NvsStudentRow) => [
    row.name,
    row.studentId ?? "—",
    ...(placement === "school" ? [studentGradeExamText(row), row.paperLabel ?? "—"] : [studentExamText(row)]),
  ];
  const figuresHeader = ["Marks", "Score", "Class avg", "Accuracy", "Attempt rate", "Time spent", "Notes"];
  const figures = (part: Omit<NvsStudentPartRow, "name" | "belowClassAverage">, notes: string) => [
    marksText(part.marks, part.maxMarks),
    percentCell(part.score),
    percentCell(part.classAverage),
    percentCell(part.accuracy),
    percentCell(part.attemptRate),
    durationCell(part.timeSpent),
    notes,
  ];
  const opened = rows.map((row) => ({ row, subjects: studentSubjectRows(data, detail, row) }));
  const studentLine = (row: NvsStudentRow, blanks: number) => [...who(row), ...Array<string>(blanks).fill(""), ...figures(row, studentNotes(row).join(", "))];

  const sheets: NvsSheet[] = [
    { name: "Students", header: [...whoHeader, ...figuresHeader], rows: rows.map((row) => studentLine(row, 0)) },
    {
      name: "Students + subjects",
      header: [...whoHeader, "Subject", ...figuresHeader],
      rows: opened.flatMap(({ row, subjects }) => [
        studentLine(row, 1),
        ...subjects.map((subject) => [...who(row), subjectLabel(subject.name), ...figures(subject, "")]),
      ]),
    },
  ];
  if (!anyChapters(rows, detail)) return sheets;
  sheets.push({
    name: "Students + chapters",
    header: [...whoHeader, "Subject", "Chapter", ...figuresHeader],
    rows: opened.flatMap(({ row, subjects }) => [
      studentLine(row, 2),
      ...subjects.flatMap((subject) => [
        [...who(row), subjectLabel(subject.name), "", ...figures(subject, "")],
        ...subject.chapters.map((chapter) => [...who(row), subjectLabel(subject.name), chapter.name, ...figures(chapter, "")]),
      ]),
    ]),
  });
  return sheets;
}

/**
 * A subject name as shown, on screen and in every download: the warehouse's
 * run-together names get a space where a lower-case letter meets an upper-case
 * one ("QuantitativeAptitude" → "Quantitative Aptitude"); acronyms ("GK") and
 * names already spaced stay as they are. Display only: subjects are matched,
 * merged and keyed on the raw name.
 */
export function subjectLabel(subject: string): string {
  return subject.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2");
}

/** A share as a whole percentage ("26%"); negatives with a minus sign ("−1%"); a rounded −0 is "0%"; none is "—". */
export function percentText(share: number | null): string {
  if (share == null || !Number.isFinite(share)) return "—";
  const whole = Math.round(share * 100);
  return whole < 0 ? `−${-whole}%` : `${whole === 0 ? 0 : whole}%`;
}

/** A number with at most 2 decimals; negatives with a minus sign ("−3"). */
function numberText(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return rounded < 0 ? `−${-rounded}` : `${rounded === 0 ? 0 : rounded}`;
}

/** Marks of the maximum ("−3 / 300"); marks alone when the maximum is unknown or 0; none is "—". */
export function marksText(marks: number | null, maxMarks: number | null): string {
  if (marks == null || !Number.isFinite(marks)) return "—";
  return maxMarks != null && maxMarks > 0 ? `${numberText(marks)} / ${numberText(maxMarks)}` : numberText(marks);
}

/**
 * Seconds as "1h 30m" or "45m", rounded to the nearest minute (1,788 s is
 * "30m"); none is "—". The Under 90 min tag judges these same rounded minutes.
 */
export function durationText(seconds: number | null): string {
  if (seconds == null || !Number.isFinite(seconds)) return "—";
  const minutes = Math.round(seconds / 60);
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}

/** One sitting's cell of a weak subject row (PF-G1, PF-G2): the School average; null when not held (or no result). */
export interface NvsWeakSubjectCell {
  /** `YYYY-MM`. */
  month: string;
  score: number | null;
  /** Under 20%, on the rounded value: red. */
  under20: boolean;
}

/** One row of Subjects weak again and again: one subject of one Paper Series. */
export interface NvsWeakSubjectRow {
  /** `<series key>|<subject>`. */
  key: string;
  seriesKey: string;
  /** "Grade 12 · JEE". */
  seriesLabel: string;
  grade: number;
  subject: string;
  /** One per month column, in the table's order. */
  cells: NvsWeakSubjectCell[];
  /** Whether the series has 3 sittings with results for the subject; else "Not enough sittings". */
  enoughSittings: boolean;
  /** The months, of the last 3 sittings with results, the subject was under 20% (oldest first). */
  under20Months: string[];
  /** Weak again and again: under 20% in at least 2 of the last 3 sittings with results. */
  weak: boolean;
}

/** Subjects weak again and again: the month columns and the rows, grouped by Grade · Paper. */
export interface NvsWeakSubjects {
  /** The months with results for the Grade filter, oldest first. */
  months: string[];
  rows: NvsWeakSubjectRow[];
}

/**
 * Subjects in the order NVS papers set them; a subject not listed comes after
 * them, A → Z. (The year's results don't carry a subject's place in the paper.)
 */
const PAPER_SUBJECT_ORDER = ["physics", "chemistry", "mathematics", "maths", "biology", "botany", "zoology"];

function paperSubjectOrder(a: string, b: string): number {
  const place = (subject: string) => {
    const index = PAPER_SUBJECT_ORDER.indexOf(subject.trim().toLowerCase());
    return index === -1 ? PAPER_SUBJECT_ORDER.length : index;
  };
  return place(a) - place(b) || a.localeCompare(b);
}

/** How many sittings "Last 3 sittings" looks at, and how many of them under 20% make a subject weak again and again. */
const LAST_SITTINGS = 3;
const WEAK_IN = 2;

/**
 * Subjects weak again and again (PF-G1, PF-G2): a row per Paper Series (of the
 * Grade filter) and subject, with a cell per month — the subject's School
 * average on that month's sitting (the mean over the Paper's students of each
 * one's subject score), null when the series wasn't held or has no result for
 * it. A subject is weak again and again when it is under 20% (on the rounded
 * value) in at least 2 of the series' last 3 sittings with results (a sitting
 * where the subject has no result counts as not under 20%, and never lets an
 * older sitting into the window); with a series of fewer than 3 sittings it
 * has "Not enough sittings". Physics on
 * JEE and on NEET are separate rows. Groups (Paper Series) with the most weak
 * subjects come first (then by grade and label); subjects in paper order.
 */
export function weakSubjects(data: Pick<NvsPerformanceResponse, "papers" | "results">, grade: NvsGradeFilter): NvsWeakSubjects {
  const months = yearMonthsWithResults(data.papers, grade);
  const papers = data.papers.filter((paper) => inGrade(paper.grade, grade) && hasResults(paper));
  // paper key → subject → its students' subject scores.
  const subjectScores = new Map<string, Map<string, (number | null)[]>>();
  for (const result of data.results) {
    const scores = subjectScores.get(result.paperKey) ?? new Map<string, (number | null)[]>();
    for (const subject of result.subjects) scores.set(subject.subject, [...(scores.get(subject.subject) ?? []), scoreOf(subject)]);
    subjectScores.set(result.paperKey, scores);
  }

  const groups = new Map<string, { label: string; grade: number; rows: NvsWeakSubjectRow[] }>();
  for (const seriesKey of new Set(papers.map((paper) => paper.seriesKey))) {
    const sittings = papers.filter((paper) => paper.seriesKey === seriesKey).sort((a, b) => a.month.localeCompare(b.month));
    const subjects = [...new Set(sittings.flatMap((paper) => [...(subjectScores.get(paper.key)?.keys() ?? [])]))].sort(paperSubjectOrder);
    const rows = subjects.map((subject): NvsWeakSubjectRow => {
      const averages = new Map<string, number>();
      for (const paper of sittings) {
        const average = mean(subjectScores.get(paper.key)?.get(subject) ?? []);
        if (average != null) averages.set(paper.month, average);
      }
      // The Paper Series' last 3 sittings with results; one where the subject has no result isn't under 20%.
      const last = sittings.slice(-LAST_SITTINGS).map((paper) => paper.month);
      const under20Months = last.filter((month) => isUnder20(averages.get(month) ?? null));
      const enoughSittings = last.length === LAST_SITTINGS;
      return {
        key: `${seriesKey}|${subject}`,
        seriesKey,
        seriesLabel: sittings[0].seriesLabel,
        grade: sittings[0].grade,
        subject,
        cells: months.map((month) => {
          const score = averages.get(month) ?? null;
          return { month, score, under20: isUnder20(score) };
        }),
        enoughSittings,
        under20Months,
        weak: enoughSittings && under20Months.length >= WEAK_IN,
      };
    });
    groups.set(seriesKey, { label: sittings[0].seriesLabel, grade: sittings[0].grade, rows });
  }

  const weakCount = (group: { rows: NvsWeakSubjectRow[] }) => group.rows.filter((row) => row.weak).length;
  const ordered = [...groups.values()].sort(
    (a, b) => weakCount(b) - weakCount(a) || a.grade - b.grade || a.label.localeCompare(b.label),
  );
  return { months, rows: ordered.flatMap((group) => group.rows) };
}

const subjectName = (subject: string) => subject.trim().toLowerCase();

/**
 * Compare → All JNVs (`all`) or JNVs in our region (`region`) on Subjects
 * weak again and again (PF-G4): for each row (by key), a figure per cell —
 * the group's pooled score in that subject on the same sitting (each student
 * counted once over its sessions; sums and counts added first) — only under cells where the School has a
 * figure; null otherwise, or when the group has no students. Null when the
 * figures couldn't be read, or for the region when the School has none. Only
 * adds figures: weakness and the Last 3 sittings verdict never change.
 */
export function weakSubjectComparison(
  data: Pick<NvsPerformanceResponse, "papers" | "comparisons" | "region">,
  rows: NvsWeakSubjectRow[],
  scope: NvsComparisonScope,
): Map<string, (number | null)[]> | null {
  const comparisons = comparisonsFor(data, scope);
  if (comparisons == null) return null;
  const sittingOf = new Map(data.papers.filter(hasResults).map((paper) => [`${paper.seriesKey}|${paper.month}`, paper]));
  const figure = (seriesKey: string, month: string, subject: string): number | null => {
    const paper = sittingOf.get(`${seriesKey}|${month}`);
    if (paper == null) return null;
    const quizIds = quizIdsOf([paper]);
    let sum = 0;
    let count = 0;
    for (const row of comparisons.subjects) {
      if (row.scope !== scope || !quizIds.has(row.quizId) || subjectName(row.subject) !== subjectName(subject)) continue;
      sum += row.sumScore;
      count += row.scoreStudentCount;
    }
    return pooledMean(sum, count);
  };
  return new Map(
    rows.map((row) => [row.key, row.cells.map((cell) => (cell.score == null ? null : figure(row.seriesKey, cell.month, row.subject)))]),
  );
}

/** A row's Last 3 sittings verdict (PF-G2): "Under 20% in Sep, Oct"; "Not under 20%"; "Not enough sittings". */
export function weakSubjectVerdict(row: Pick<NvsWeakSubjectRow, "enoughSittings" | "under20Months">): string {
  if (!row.enoughSittings) return "Not enough sittings";
  if (row.under20Months.length === 0) return "Not under 20%";
  return `Under 20% in ${row.under20Months.map(shortMonthName).join(", ")}`;
}

/** The weak-subjects views (PF-G3): Weak again and again (opens here) or All subjects. */
export type NvsWeakSubjectView = "weak" | "all";

/** The weak-subjects filters (PF-G3): a subject and a Paper Series (its key), or all. */
export interface NvsWeakSubjectFilters {
  subject: "all" | string;
  seriesKey: "all" | string;
}

export const NO_WEAK_SUBJECT_FILTERS: NvsWeakSubjectFilters = { subject: "all", seriesKey: "all" };

/** The count on each view's button. */
export function weakSubjectCounts(rows: NvsWeakSubjectRow[]): Record<NvsWeakSubjectView, number> {
  return { weak: rows.filter((row) => row.weak).length, all: rows.length };
}

/** The rows a view and the filters show, in the table's order. */
export function weakSubjectsShown(rows: NvsWeakSubjectRow[], view: NvsWeakSubjectView, filters: NvsWeakSubjectFilters): NvsWeakSubjectRow[] {
  return rows.filter(
    (row) =>
      (view === "all" || row.weak) &&
      (filters.subject === "all" || row.subject === filters.subject) &&
      (filters.seriesKey === "all" || row.seriesKey === filters.seriesKey),
  );
}

/** The filters' choices: each subject of the rows (paper order) and each Paper Series (by grade, then label). */
export function weakSubjectFilterOptions(rows: NvsWeakSubjectRow[]): { subjects: string[]; papers: { key: string; label: string }[] } {
  const papers = new Map<string, { key: string; label: string; grade: number }>();
  for (const row of rows) if (!papers.has(row.seriesKey)) papers.set(row.seriesKey, { key: row.seriesKey, label: row.seriesLabel, grade: row.grade });
  return {
    subjects: [...new Set(rows.map((row) => row.subject))].sort(paperSubjectOrder),
    papers: [...papers.values()].sort((a, b) => a.grade - b.grade || a.label.localeCompare(b.label)).map(({ key, label }) => ({ key, label })),
  };
}

/**
 * The weak-subjects download (PF-G5): one sheet of the rows given — the
 * on-screen rows in their order (view, filters and sort applied; every row,
 * not the first 10) — a column per month, figures as shown ("—" not held).
 */
export function weakSubjectSheet(months: string[], rows: NvsWeakSubjectRow[]): NvsSheet {
  return {
    name: "Subjects weak again and again",
    header: ["Grade · Paper", "Subject", ...months.map(shortMonthName), "Last 3 sittings", "Weak again and again"],
    rows: rows.map((row) => [
      row.seriesLabel,
      subjectLabel(row.subject),
      ...row.cells.map((cell) => percentCell(cell.score)),
      weakSubjectVerdict(row),
      row.weak ? "Yes" : "No",
    ]),
  };
}

/** A student's direction on a Paper Series (PF-H1). */
export type NvsDirection = "flat" | "improving" | "declining" | "up_and_down" | "not_enough";

const DIRECTION_TEXT: Record<NvsDirection, string> = {
  flat: "Flat",
  improving: "Improving",
  declining: "Declining",
  up_and_down: "Up and down",
  not_enough: "Not enough tests",
};

/** How far (in percentage points) a score may sit from the first and still be Flat. */
const FLAT_WITHIN = 10;

/**
 * Direction over a student's last 3 attempted sittings (scores oldest first;
 * only the last 3 are read): Flat when each is within ±10 percentage points
 * of the first (exactly 10 is Flat); else Improving when strictly up each
 * time; else Declining when strictly down each time; else Up and down (equal
 * neighbours are neither up nor down). Fewer than 3, or any of the last 3
 * attempted sittings missing a score (null — never reaching back to a 4th
 * sitting) → Not enough tests. Decided on the shown, whole percentages, like
 * the module's other rules.
 */
export function studentDirection(scores: (number | null)[]): NvsDirection {
  if (scores.length < LAST_SITTINGS) return "not_enough";
  const last = scores.slice(-LAST_SITTINGS);
  if (last.some((score) => score == null || !Number.isFinite(score))) return "not_enough";
  const [first, second, third] = last.map((score) => Math.round((score as number) * 100));
  if (Math.abs(second - first) <= FLAT_WITHIN && Math.abs(third - first) <= FLAT_WITHIN) return "flat";
  if (first < second && second < third) return "improving";
  if (first > second && second > third) return "declining";
  return "up_and_down";
}

/** A direction as shown ("Up and down"). */
export function directionText(direction: NvsDirection): string {
  return DIRECTION_TEXT[direction];
}

/**
 * One sitting's cell of a Students over the year row: the student's score
 * (`score`; red when Struggled), held since they joined but not attempted
 * (`not_attempted`, "—"), or blank (`blank`: the Paper Series wasn't held
 * that month, or it was before the student joined).
 */
export interface NvsYearStudentCell {
  /** `YYYY-MM`. */
  month: string;
  state: "score" | "not_attempted" | "blank";
  /** The score on a `score` cell (null when max marks are unknown); else null. */
  score: number | null;
  /** Struggled on that sitting (scored 0 or less): red. */
  struggled: boolean;
}

/** One row of Students over the year (PF-H1): one student on one Paper Series they attempted. */
export interface NvsYearStudentRow {
  /** `<user id>|<series key>`. */
  key: string;
  userId: string;
  name: string;
  studentId: string | null;
  grade: number | null;
  examPreparingFor: NvsExamPreparingFor | null;
  seriesKey: string;
  /** "Grade 12 · JEE". */
  seriesLabel: string;
  /** The Paper Series' grade. */
  seriesGrade: number;
  /** One per month column, newest first. */
  cells: NvsYearStudentCell[];
  direction: NvsDirection;
  /** Struggled in at least 2 of the series' last 3 sittings with results since the student joined. */
  struggling: boolean;
  /** The months, of those last 3 sittings, the student Struggled (oldest first). */
  struggledMonths: string[];
}

/** Students over the year: the month columns (newest first) and the rows. */
export interface NvsYearStudents {
  months: string[];
  rows: NvsYearStudentRow[];
}

/**
 * The month a student joined, as far as the tab can tell: the first month
 * they are counted as enrolled (the Test Attendance joining rule) or have a
 * result, whichever is earlier.
 */
function joinedMonths(data: Pick<NvsPerformanceResponse, "papers" | "results" | "enrolled">): Map<string, string> {
  const joined = new Map<string, string>();
  const note = (userId: string, month: string) => {
    const known = joined.get(userId);
    if (known == null || month < known) joined.set(userId, month);
  };
  for (const group of data.enrolled) for (const userId of group.userIds) note(userId, group.month);
  const monthOf = new Map(data.papers.map((paper) => [paper.key, paper.month]));
  for (const result of data.results) {
    const month = monthOf.get(result.paperKey);
    if (month != null) note(result.userId, month);
  }
  return joined;
}

/**
 * Students over the year (PF-H1): a row per student per Paper Series (of the
 * Grade filter) they attempted, with a cell per month with results (newest
 * first). Only the series' Papers held since the student joined count:
 * Struggling = Struggled in at least 2 of the last 3 of them with results
 * (not attempting one counts as not Struggled); Direction over the last 3
 * the student attempted. Struggling students first, then by name and Paper.
 */
export function yearStudents(
  data: Pick<NvsPerformanceResponse, "papers" | "results" | "students" | "enrolled">,
  grade: NvsGradeFilter,
): NvsYearStudents {
  const months = yearMonthsWithResults(data.papers, grade).reverse();
  const held = data.papers.filter((paper) => inGrade(paper.grade, grade) && hasResults(paper));
  const paperOf = new Map(held.map((paper) => [paper.key, paper]));
  const studentOf = new Map(data.students.map((student) => [student.userId, student]));
  const joined = joinedMonths(data);
  // `<user id>|<series key>` → paper key → result.
  const attempts = new Map<string, Map<string, NvsPaperResult>>();
  for (const result of data.results) {
    const paper = paperOf.get(result.paperKey);
    if (paper == null) continue;
    const key = `${result.userId}|${paper.seriesKey}`;
    attempts.set(key, (attempts.get(key) ?? new Map()).set(paper.key, result));
  }

  const rows = [...attempts].map(([key, results]): NvsYearStudentRow => {
    const userId = key.slice(0, key.lastIndexOf("|"));
    const someResult = results.values().next().value!;
    const { seriesKey, seriesLabel, grade: seriesGrade } = paperOf.get(someResult.paperKey)!;
    const since = joined.get(userId) ?? "";
    // The series' sittings since the student joined, oldest first.
    const sittings = held.filter((paper) => paper.seriesKey === seriesKey && paper.month >= since).sort((a, b) => a.month.localeCompare(b.month));
    const lastSittings = sittings.slice(-LAST_SITTINGS);
    const struggledMonths = lastSittings.filter((paper) => results.has(paper.key) && struggled(results.get(paper.key)!)).map((paper) => paper.month);
    const attemptedScores = sittings
      .filter((paper) => results.has(paper.key))
      .map((paper) => scoreOf(results.get(paper.key)!.overall));
    const student = studentOf.get(userId);
    return {
      key,
      userId,
      name: student?.name ?? "",
      studentId: student?.studentId ?? null,
      grade: student?.grade ?? seriesGrade,
      examPreparingFor: student?.examPreparingFor ?? null,
      seriesKey,
      seriesLabel,
      seriesGrade,
      cells: months.map((month): NvsYearStudentCell => {
        const sitting = sittings.find((paper) => paper.month === month);
        const result = sitting == null ? undefined : results.get(sitting.key);
        if (sitting == null) return { month, state: "blank", score: null, struggled: false };
        if (result == null) return { month, state: "not_attempted", score: null, struggled: false };
        return { month, state: "score", score: scoreOf(result.overall), struggled: struggled(result) };
      }),
      direction: studentDirection(attemptedScores),
      struggling: struggledMonths.length >= WEAK_IN,
      struggledMonths,
    };
  });
  return {
    months,
    rows: rows.sort((a, b) => Number(b.struggling) - Number(a.struggling) || a.name.localeCompare(b.name) || bySeries(a, b)),
  };
}

/** Paper Series by grade, then label. */
const bySeries = (a: Pick<NvsYearStudentRow, "seriesGrade" | "seriesLabel">, b: Pick<NvsYearStudentRow, "seriesGrade" | "seriesLabel">) =>
  a.seriesGrade - b.seriesGrade || a.seriesLabel.localeCompare(b.seriesLabel);

/**
 * One sitting's cell of a subject row under a Students over the year row
 * (PF-H3): blank and "—" as on the student's row (blank also when the
 * sitting's paper had no such subject; "—" when it had but the student has no
 * result for it); else the student's subject score, red when below that
 * sitting's class average on the subject.
 */
export interface NvsYearStudentSubjectCell {
  /** `YYYY-MM`. */
  month: string;
  state: NvsYearStudentCell["state"];
  /** The student's subject score on a `score` cell (null when max marks are unknown); else null. */
  score: number | null;
  /** The School average of the sitting's students on the subject; null when none. */
  classAverage: number | null;
  /** The shown score is below the shown class average (red). */
  belowClassAverage: boolean;
}

/** A subject of a Students over the year row opened: a cell per month column, as the row's. */
export interface NvsYearStudentSubjectRow {
  subject: string;
  cells: NvsYearStudentSubjectCell[];
}

/**
 * A Students over the year row opened (PF-H3): the Paper Series' subjects the
 * student has a result for (paper order), each sitting by sitting in the
 * row's month columns, red below that sitting's class average (the mean over
 * the sitting's students of each one's subject score, on the shown values).
 * Blank and "—" follow the row's cell; on a sitting the student attempted, a
 * subject not on that paper is blank and one with no result for them is "—".
 */
export function yearStudentSubjectRows(
  data: Pick<NvsPerformanceResponse, "papers" | "results">,
  row: NvsYearStudentRow,
): NvsYearStudentSubjectRow[] {
  const sittingOf = new Map(data.papers.filter((paper) => paper.seriesKey === row.seriesKey).map((paper) => [paper.month, paper.key]));
  const results = data.results.filter((result) => [...sittingOf.values()].includes(result.paperKey));
  const subjectsOf = (paperKey: string | undefined) => results.filter((result) => result.paperKey === paperKey).flatMap((result) => result.subjects);
  const own = results.filter((result) => result.userId === row.userId);
  const subjects = [...new Set(own.flatMap((result) => result.subjects.map((subject) => subject.subject)))].sort(paperSubjectOrder);
  return subjects.map((subject) => ({
    subject,
    cells: row.cells.map((cell): NvsYearStudentSubjectCell => {
      const paperKey = sittingOf.get(cell.month);
      const onPaper = subjectsOf(paperKey).filter((theirs) => theirs.subject === subject);
      const classAverage = mean(onPaper.map(scoreOf));
      const blank = { month: cell.month, score: null, classAverage, belowClassAverage: false };
      if (cell.state === "blank") return { ...blank, state: "blank" };
      if (cell.state === "not_attempted") return { ...blank, state: "not_attempted" };
      if (onPaper.length === 0) return { ...blank, state: "blank" };
      const mine = own.find((result) => result.paperKey === paperKey)?.subjects.find((theirs) => theirs.subject === subject);
      if (mine == null) return { ...blank, state: "not_attempted" };
      const score = scoreOf(mine);
      return { month: cell.month, state: "score", score, classAverage, belowClassAverage: isBelow(score, classAverage) };
    }),
  }));
}

/** A Students over the year cell as shown: the score ("30%"), "—" held but not attempted, "" blank. */
export function yearCellText(cell: Pick<NvsYearStudentCell, "state" | "score">): string {
  if (cell.state === "blank") return "";
  if (cell.state === "not_attempted") return "—";
  return percentText(cell.score);
}

/** "Struggled in Oct, Nov": the months, of the last 3 sittings, the student Struggled; null when none. */
export function struggledInText(row: Pick<NvsYearStudentRow, "struggledMonths">): string | null {
  return row.struggledMonths.length === 0 ? null : `Struggled in ${row.struggledMonths.map(shortMonthName).join(", ")}`;
}

/** The sheets of the Students over the year download, by depth (PF-H5). */
export const YEAR_STUDENT_SHEET_NAMES = ["Students", "Students + subjects"];

/** A row's Follow-up as on screen: "Struggling · Struggled in Oct, Nov"; "" when neither. */
function followUpText(row: Pick<NvsYearStudentRow, "struggling" | "struggledMonths">): string {
  return [row.struggling ? "Struggling" : null, struggledInText(row)].filter((part): part is string => part != null).join(" · ");
}

/**
 * The Students over the year download (PF-H5): Students; Students +
 * subjects — the rows given (the on-screen rows in their order: view,
 * filters, search and sort applied; every row, not the first 25), a column
 * per month (newest first), cells as shown ("—" not attempted, blank not held
 * or before joining). A subject row repeats its student's names; Direction
 * and Follow-up are on student rows only.
 */
export function yearStudentSheets(
  data: Pick<NvsPerformanceResponse, "papers" | "results">,
  months: string[],
  rows: NvsYearStudentRow[],
): NvsSheet[] {
  const [students, withSubjects] = YEAR_STUDENT_SHEET_NAMES;
  const whoHeader = ["Student", "Student ID", "Grade · Exam", "Paper"];
  const who = (row: NvsYearStudentRow) => [row.name, row.studentId ?? "—", studentGradeExamText(row), row.seriesLabel];
  const monthHeader = months.map(shortMonthName);
  // As on screen, with an attempted sitting's score a percentage cell.
  const cells = (list: Pick<NvsYearStudentCell, "state" | "score">[]) =>
    list.map((cell): NvsCell => (cell.state === "score" ? percentCell(cell.score) : yearCellText(cell)));
  return [
    {
      name: students,
      header: [...whoHeader, "Direction", ...monthHeader, "Follow-up"],
      rows: rows.map((row) => [...who(row), directionText(row.direction), ...cells(row.cells), followUpText(row)]),
    },
    {
      name: withSubjects,
      header: [...whoHeader, "Subject", "Direction", ...monthHeader, "Follow-up"],
      rows: rows.flatMap((row) => [
        [...who(row), "", directionText(row.direction), ...cells(row.cells), followUpText(row)],
        ...yearStudentSubjectRows(data, row).map((subject) => [...who(row), subjectLabel(subject.subject), "", ...cells(subject.cells), ""]),
      ]),
    },
  ];
}

/** The Students over the year views (PF-H2): Struggling (opens here), Declining, Improving, All students. */
export type NvsYearStudentView = "struggling" | "declining" | "improving" | "all";

/** The Students over the year filters (PF-H4): Exam preparing for (or none recorded), Paper Series (its key), and a name / ID search. */
export interface NvsYearStudentFilters extends NvsStudentSearchFilters {
  seriesKey: string | "all";
}

export const NO_YEAR_STUDENT_FILTERS: NvsYearStudentFilters = { exam: "all", seriesKey: "all", search: "" };

const inYearView = (row: NvsYearStudentRow, view: NvsYearStudentView) =>
  view === "all" ||
  (view === "struggling" && row.struggling) ||
  (view === "declining" && row.direction === "declining") ||
  (view === "improving" && row.direction === "improving");

/** The count on each view's button. */
export function yearStudentCounts(rows: NvsYearStudentRow[]): Record<NvsYearStudentView, number> {
  return {
    struggling: rows.filter((row) => inYearView(row, "struggling")).length,
    declining: rows.filter((row) => inYearView(row, "declining")).length,
    improving: rows.filter((row) => inYearView(row, "improving")).length,
    all: rows.length,
  };
}

/**
 * The rows a view and the filters show, in the table's order: Exam preparing
 * for, Paper Series, and the search, which finds the text in the name or
 * student ID, ignoring case.
 */
export function yearStudentsShown(rows: NvsYearStudentRow[], view: NvsYearStudentView, filters: NvsYearStudentFilters): NvsYearStudentRow[] {
  const search = filters.search.trim().toLowerCase();
  return rows.filter(
    (row) =>
      inYearView(row, view) &&
      matchesStudentSearch(row, filters, search) &&
      (filters.seriesKey === "all" || row.seriesKey === filters.seriesKey),
  );
}

/** The filters' choices: the rows' exams (fixed order, then "not_set") and Paper Series (by grade, then label). */
export function yearStudentFilterOptions(rows: NvsYearStudentRow[]): {
  exams: NvsExamFilterOption[];
  papers: { key: string; label: string }[];
} {
  return {
    exams: examFilterOptions(rows),
    papers: [...new Map(rows.map((row) => [row.seriesKey, row])).values()]
      .sort(bySeries)
      .map((row) => ({ key: row.seriesKey, label: row.seriesLabel })),
  };
}

/** A student's or a class's figures on the Student report: shares are fractions, time in seconds, null = no value. */
export type NvsReportFigures = Pick<NvsMonthTiles, "score" | "accuracy" | "attemptRate" | "timeSpent">;

/** The Student report's tiles (PF-I3). */
export interface NvsStudentReportTiles {
  /** Sittings the student attempted, of `held`: the Paper Series' sittings with results since they joined ("4 of 5"). */
  attempted: number;
  held: number;
  /** The class's share of sittings attempted: the mean, over the Paper Series' students, of each one's attempted ÷ held since joining. */
  classAttemptedShare: number | null;
  /** The student's averages over the sittings they attempted. */
  student: NvsReportFigures;
  /** The class's averages over the same sittings: the mean over the School's student × Paper rows. */
  class: NvsReportFigures;
}

/** One sitting of the Student report (PF-I4, PF-I5): one Paper of the series held since the student joined. */
export interface NvsStudentReportSitting {
  /** `YYYY-MM`. */
  month: string;
  paperKey: string;
  /** The student opened it, submitted or not. */
  attempted: boolean;
  submitted: boolean;
  marks: number | null;
  maxMarks: number | null;
  /** The student's figures; all null when not attempted. */
  student: NvsReportFigures;
  /** The class's figures on the sitting: the mean over the School's students who opened it. */
  class: NvsReportFigures;
  /** Score change, in whole percentage points of the shown scores, since the student's previous attempted sitting; null on the first or when not attempted. */
  change: number | null;
  /** The shown score is below the shown class average (red). */
  belowClassAverage: boolean;
  struggled: boolean;
  under90: boolean;
}

/** A subject's sitting on the Student report (PF-I6): as on Students over the year opened, with the change. */
export interface NvsStudentReportSubjectCell extends NvsYearStudentSubjectCell {
  /** Change, in whole percentage points of the shown scores, since the student's previous sitting with a score on the subject; null on the first. */
  change: number | null;
}

export interface NvsStudentReportSubjectRow {
  subject: string;
  /** One per sitting, newest first. */
  cells: NvsStudentReportSubjectCell[];
}

/** The Student report (PF-I1–PF-I6): one student on one Paper Series. */
export interface NvsStudentReport {
  /** The student's Students over the year row: name, IDs, grade, exam, paper, direction and Struggling. */
  row: NvsYearStudentRow;
  /** The student's other Paper Series ("Switch to … paper"), by grade, then label. */
  otherSeries: { seriesKey: string; label: string }[];
  tiles: NvsStudentReportTiles;
  /** The sittings, newest first. */
  sittings: NvsStudentReportSitting[];
  /** The Paper Series' subjects the student has a result for (paper order), sitting by sitting. */
  subjects: NvsStudentReportSubjectRow[];
}

/** Subjects sitting by sitting: Students over the year's subject rows over the report's sittings, each with its change. */
function reportSubjects(data: Pick<NvsPerformanceResponse, "papers" | "results">, row: NvsYearStudentRow): NvsStudentReportSubjectRow[] {
  const sittings = { ...row, cells: row.cells.filter((cell) => cell.state !== "blank") };
  return yearStudentSubjectRows(data, sittings).map(({ subject, cells }) => {
    let previous: number | null = null;
    const oldestFirst = [...cells].reverse().map((cell): NvsStudentReportSubjectCell => {
      const change = cell.state === "score" ? changeOf(cell.score, previous) : null;
      if (cell.state === "score" && cell.score != null) previous = cell.score;
      return { ...cell, change };
    });
    return { subject, cells: oldestFirst.reverse() };
  });
}

const NO_FIGURES: NvsReportFigures = { score: null, accuracy: null, attemptRate: null, timeSpent: null };

/** A whole percentage of a share, as shown; null when none. */
const shownPercent = (share: number | null) => (share == null || !Number.isFinite(share) ? null : Math.round(share * 100));

/** Change between two shown scores, in whole percentage points; null when either is missing. */
function changeOf(score: number | null, previous: number | null): number | null {
  const now = shownPercent(score);
  const before = shownPercent(previous);
  return now == null || before == null ? null : now - before;
}

/** The sittings of a report, newest first, each with the student's and the class's figures. */
function reportSittings(data: Pick<NvsPerformanceResponse, "papers" | "results">, row: NvsYearStudentRow): NvsStudentReportSitting[] {
  const sittingOf = new Map(data.papers.filter((paper) => paper.seriesKey === row.seriesKey).map((paper) => [paper.month, paper.key]));
  const oldestFirst = row.cells
    .filter((cell) => cell.state !== "blank")
    .reverse()
    .map((cell) => {
      const paperKey = sittingOf.get(cell.month)!;
      const onPaper = data.results.filter((result) => result.paperKey === paperKey);
      return { month: cell.month, paperKey, classRows: onPaper, own: onPaper.find((result) => result.userId === row.userId) };
    });
  let previousScore: number | null = null;
  return oldestFirst
    .map(({ month, paperKey, classRows, own }): NvsStudentReportSitting => {
      const classFigures = groupFigures(classRows);
      if (own == null) {
        return {
          month,
          paperKey,
          attempted: false,
          submitted: false,
          marks: null,
          maxMarks: null,
          student: NO_FIGURES,
          class: classFigures,
          change: null,
          belowClassAverage: false,
          struggled: false,
          under90: false,
        };
      }
      const student = groupFigures([own]);
      const change = changeOf(student.score, previousScore);
      if (student.score != null) previousScore = student.score;
      return {
        month,
        paperKey,
        attempted: true,
        submitted: own.submitted,
        marks: own.overall.marks,
        maxMarks: own.overall.maxMarks,
        student,
        class: classFigures,
        change,
        belowClassAverage: isBelow(student.score, classFigures.score),
        struggled: struggled(own),
        under90: isUnder90(own.overall.timeSpent),
      };
    })
    .reverse();
}

/** One of the Student report's four figures (PF-I3, PF-I4): its name, value, text and value as drawn on a chart. */
export interface NvsReportFigureSpec {
  name: string;
  value: (figures: NvsReportFigures) => number | null;
  text: (value: number | null) => string;
  /** The value as drawn on a chart: percentage points, or minutes. */
  plotted: (value: number) => number;
}

/** The Student report's figures, in tile and chart order (on screen and in the PDF). */
export const NVS_REPORT_FIGURES: NvsReportFigureSpec[] = [
  { name: "Average score", value: (figures) => figures.score, text: percentText, plotted: (value) => value * 100 },
  { name: "Accuracy", value: (figures) => figures.accuracy, text: percentText, plotted: (value) => value * 100 },
  { name: "Attempt rate", value: (figures) => figures.attemptRate, text: percentText, plotted: (value) => value * 100 },
  { name: "Time spent", value: (figures) => figures.timeSpent, text: durationText, plotted: (value) => value / 60 },
];

/** A Change as shown: "+35 pts", "−45 pts", "0 pts"; none is "—". */
export function changeText(change: number | null): string {
  if (change == null) return "—";
  if (change > 0) return `+${change} pts`;
  return change < 0 ? `−${-change} pts` : "0 pts";
}

/** A sitting's Notes on the Student report: Struggled, Under 90 min, Not submitted; or Not attempted. */
export function reportNotes(sitting: Pick<NvsStudentReportSitting, "attempted" | "submitted" | "struggled" | "under90">): string[] {
  if (!sitting.attempted) return ["Not attempted"];
  return [sitting.struggled ? "Struggled" : null, sitting.under90 ? "Under 90 min" : null, sitting.submitted ? null : "Not submitted"].filter(
    (note): note is string => note != null,
  );
}

/**
 * The Student report of one student on one Paper Series, built from the
 * year response; null when the student has no Students over the year row
 * for it. Only the series' sittings with results since the student joined
 * count, as on that row, so Direction and Struggling are the row's.
 */
export function studentReport(
  data: Pick<NvsPerformanceResponse, "papers" | "results" | "students" | "enrolled">,
  userId: string,
  seriesKey: string,
): NvsStudentReport | null {
  const { rows } = yearStudents(data, "all");
  const row = rows.find((candidate) => candidate.userId === userId && candidate.seriesKey === seriesKey);
  if (row == null) return null;
  const sittingOf = new Map(data.papers.filter((paper) => paper.seriesKey === seriesKey).map((paper) => [paper.month, paper.key]));
  const held = row.cells.filter((cell) => cell.state !== "blank");
  const attemptedKeys = new Set(held.filter((cell) => cell.state === "score").map((cell) => sittingOf.get(cell.month)));
  const onAttempted = data.results.filter((result) => attemptedKeys.has(result.paperKey));
  const seriesRows = rows.filter((candidate) => candidate.seriesKey === seriesKey);
  return {
    row,
    otherSeries: rows
      .filter((candidate) => candidate.userId === userId && candidate.seriesKey !== seriesKey)
      .sort(bySeries)
      .map((candidate) => ({ seriesKey: candidate.seriesKey, label: candidate.seriesLabel })),
    tiles: {
      attempted: attemptedKeys.size,
      held: held.length,
      classAttemptedShare: mean(
        seriesRows.map((candidate) => {
          const since = candidate.cells.filter((cell) => cell.state !== "blank");
          return since.length === 0 ? null : since.filter((cell) => cell.state === "score").length / since.length;
        }),
      ),
      student: groupFigures(onAttempted.filter((result) => result.userId === userId)),
      class: groupFigures(onAttempted),
    },
    sittings: reportSittings(data, row),
    subjects: reportSubjects(data, row),
  };
}
