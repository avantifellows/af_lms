// NVS Performance rules (#553): the pure rules both the server and the
// browser apply to the tab's data (its shapes live in
// `@/types/nvs-performance`). The single owner of every number and tag on the
// tab; components only format. Client-safe: no database, permission or
// network imports here.

import { countedOnceAttempt } from "@/lib/nvs-paper-series";
import { testAttendanceFrom } from "@/lib/test-attendance-rules";
import type {
  NvsEnrolled,
  NvsMeasures,
  NvsPaperResult,
  NvsPaperStatus,
  NvsPerformancePaper,
  NvsPerformanceResponse,
  NvsPerformanceStudent,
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
  return {
    attempted: attempted.size,
    base: base.size,
    score: mean(rows.map((result) => scoreOf(result.overall))),
    accuracy: mean(rows.map((result) => accuracyOf(result.overall))),
    attemptRate: mean(rows.map((result) => attemptRateOf(result.overall))),
    timeSpent: mean(rows.map((result) => result.overall.timeSpent)),
  };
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
