// Server loader for the NVS Performance tab (#553): the single entry point the
// NVS Performance routes call. Server-only: it ties the Paper catalogue
// (`session` rule, ADR 0014/0015), the School roster and joining dates (the
// Test Attendance list and rule) and the warehouse reads (ADR 0016) to the
// client-safe rules module. The response shape lives in `@/types/nvs-performance`.

import { buildPaperCatalogue } from "@/lib/nvs-paper-series";
import { enrolledByMonth, monthDetailFrom, papersWithStatus, paperResultsFrom } from "@/lib/nvs-performance-rules";
import {
  readChapterNames,
  readComparisons,
  readResultsAvailable,
  readSchoolChapterResults,
  readSchoolQuestionResults,
  readSchoolYearResults,
} from "@/lib/nvs-performance-warehouse";
import { getSchoolRoster } from "@/lib/school-students";
import { readNvsJoiningDates } from "@/lib/test-attendance";
import { examPreparingFor, isTestAttendanceStudent } from "@/lib/test-attendance-rules";
import { readNvsPapers } from "@/lib/test-set-list";
import type {
  NvsComparisons,
  NvsMonthResponse,
  NvsPerformanceResponse,
  NvsPerformanceStudent,
  Paper,
} from "@/types/nvs-performance";

/**
 * The all-JNV and School-region figures (#597), or null when a summary table
 * is missing or can't be read: the tab still loads and says "Comparison not
 * available yet". Logs the error message only. Papers set up as several
 * sessions are passed as merged groups, so a student who opened two of their
 * sessions counts once in the group figures, as on the School's own tiles.
 */
async function loadComparisons(papers: Paper[], months: string[], region: string | null): Promise<NvsComparisons | null> {
  const quizIds = papers.flatMap((paper) => paper.sessions.map((session) => session.quizId));
  const merged = papers
    .filter((paper) => paper.sessions.length > 1)
    .map((paper) => paper.sessions.map((session) => session.quizId));
  try {
    return await readComparisons(quizIds, months, region, merged);
  } catch (error) {
    console.error("NVS Performance comparisons unavailable:", error instanceof Error ? error.message : "unknown error");
    return null;
  }
}

/** The Test Attendance list of the School, with when each student joined NVS. Throws when a read fails. */
async function loadListedStudents(schoolId: string | number) {
  const { students } = await getSchoolRoster(schoolId);
  const listed: NvsPerformanceStudent[] = students.filter(isTestAttendanceStudent).map((student) => ({
    userId: String(student.user_id),
    name: [student.first_name, student.last_name].filter(Boolean).join(" "),
    studentId: student.student_id?.trim() || null,
    grade: Number(student.grade),
    examPreparingFor: examPreparingFor(student.stream),
  }));
  const joinedOn = await readNvsJoiningDates(listed.map((student) => student.userId));
  return { listed, joinedOn };
}

/**
 * The tab's year for one School. The caller must already have run the gate.
 * Only JNV NVS results at this School are read. A failed source throws: the
 * route answers with an error, never zeros.
 */
export async function loadNvsPerformance(
  school: { schoolId: string | number; udise: string; region: string | null },
  now: Date = new Date(),
): Promise<NvsPerformanceResponse> {
  const [{ listed, joinedOn }, sessions] = await Promise.all([loadListedStudents(school.schoolId), readNvsPapers()]);
  const papers = buildPaperCatalogue(sessions);
  const quizIds = papers.flatMap((paper) => paper.sessions.map((session) => session.quizId));
  const months = papers.map((paper) => paper.month);
  const [rows, available, comparisons] = await Promise.all([
    readSchoolYearResults(school.udise, quizIds),
    readResultsAvailable(quizIds),
    loadComparisons(papers, months, school.region),
  ]);
  const results = paperResultsFrom(papers, rows);

  // A student with a result always shows, even when not on the list.
  const students = [...listed];
  const known = new Set(listed.map((student) => student.userId));
  const gradeOfPaper = new Map(papers.map((paper) => [paper.key, paper.grade]));
  for (const result of results) {
    if (known.has(result.userId)) continue;
    known.add(result.userId);
    const row = rows.find((candidate) => candidate.userId === result.userId);
    students.push({
      userId: result.userId,
      name: row?.name ?? "",
      studentId: null,
      grade: row?.grade ?? gradeOfPaper.get(result.paperKey)!,
      examPreparingFor: examPreparingFor(row?.stream),
    });
  }

  const papersWithStatuses = papersWithStatus(papers, available, results, now);

  return {
    papers: papersWithStatuses,
    enrolled: enrolledByMonth(papersWithStatuses, listed, joinedOn, now),
    students,
    results,
    region: school.region,
    comparisons,
    serverTime: now.toISOString(),
  };
}

/**
 * A month's chapter and question detail for one School, or null when the
 * month has no Papers in the year's catalogue (checked before any warehouse
 * read). The caller must already have run the gate. Only JNV NVS results at
 * this School on the month's Papers are read. A failed source throws.
 */
export async function loadNvsMonth(
  school: { udise: string },
  month: string,
): Promise<NvsMonthResponse | null> {
  const papers = buildPaperCatalogue(await readNvsPapers());
  const monthPapers = papers.filter((paper) => paper.month === month);
  const monthSessions = monthPapers.flatMap((paper) => paper.sessions);
  const quizIds = monthSessions.map((s) => s.quizId);
  if (quizIds.length === 0) return null;
  // Pass sessionKeys for BigQuery partition pruning only when every session in
  // the month has one; a partial list would silently drop rows for sessions
  // whose sessionKey is null.
  const sessionKeys = monthSessions.every((s) => Boolean(s.sessionKey?.trim()))
    ? monthSessions.map((s) => s.sessionKey!.trim())
    : [];
  // When a Paper in this month merges multiple sessions, resolve each student's
  // counted attempt from the same year read `loadNvsPerformance` uses (sharing
  // its 60s cache key) so month detail never picks a different session.
  const hasMergedPaper = monthPapers.some((paper) => paper.sessions.length > 1);
  const allQuizIds = papers.flatMap((paper) => paper.sessions.map((s) => s.quizId));
  const [chapters, questions, names, yearRows] = await Promise.all([
    readSchoolChapterResults(school.udise, quizIds),
    readSchoolQuestionResults(school.udise, quizIds, sessionKeys),
    readChapterNames(quizIds),
    hasMergedPaper ? readSchoolYearResults(school.udise, allQuizIds) : Promise.resolve(null),
  ]);
  const counted = yearRows ? paperResultsFrom(monthPapers, yearRows) : undefined;
  return monthDetailFrom(month, papers, chapters, questions, names, counted);
}
