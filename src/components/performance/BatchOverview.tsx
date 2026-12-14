"use client";

import { useEffect, useMemo } from "react";
import { useJsonFetch } from "./chapter-report/useJsonFetch";
import StatCard from "../StatCard";
import TestCard from "./TestCard";
import type { BatchOverviewData, TestTrendPoint } from "@/types/quiz";
import type { TestCategory } from "../PerformanceTab";
import { RetainedHeightFrame } from "./PerformanceStates";
import { crossOverStream } from "@/lib/constants";
import { examStream } from "@/lib/student-support-rules";

const CHAPTER_FORMATS = ["chapter_test", "combined_chapter_test", "homework"];

function isChapterTest(format: string | null): boolean {
  return format != null && CHAPTER_FORMATS.includes(format.toLowerCase());
}

/**
 * The tests the overview lists. NVS lists every returned test — the server has
 * already narrowed them to System-wide Mandated Tests, which cut across the
 * chapter/full split and test grades. Everyone else gets the category split
 * plus the subject (chapter only) and test-grade filters.
 */
function listedTests(
  tests: TestTrendPoint[],
  {
    isNvs,
    testCategory,
    subject,
    testGrade,
  }: { isNvs?: boolean; testCategory: TestCategory; subject?: string; testGrade?: number }
): TestTrendPoint[] {
  if (isNvs) return tests;
  return tests.filter((t) => {
    const isChapter = isChapterTest(t.test_format);
    if (testCategory === "chapter" ? !isChapter : isChapter) return false;
    if (testCategory === "chapter" && subject) {
      if (!(t.subjects || []).includes(subject)) return false;
    }
    if (testGrade != null && t.test_grade !== testGrade) return false;
    return true;
  });
}

/** Copy for an overview with nothing to list — either no tests came back at
 *  all, or the filters left none. NVS reads the same either way. */
function emptyStateCopy({
  isNvs,
  hasData,
  testCategory,
  subject,
  stream,
  testGrade,
}: {
  isNvs?: boolean;
  hasData: boolean;
  testCategory: TestCategory;
  subject?: string;
  stream?: string;
  testGrade?: number;
}): string {
  if (isNvs) return "No system-wide mandated tests yet for this grade/stream";
  if (!hasData) return "No quiz data available for this grade yet.";
  return [
    `No ${testCategory === "chapter" ? "chapter" : "full"} tests`,
    subject ? ` for ${subject}` : "",
    stream ? ` for the selected stream` : "",
    testGrade != null ? ` targeting grade ${testGrade}` : "",
    " available for this grade yet.",
  ].join("");
}

function EmptyOverview({ children }: { children: string }) {
  return (
    <div className="p-8 text-center bg-bg-card-alt border border-border rounded-lg shadow-sm">
      <p className="text-sm text-text-muted">{children}</p>
    </div>
  );
}

interface Props {
  schoolUdise: string;
  grade: number;
  testCategory: TestCategory;
  program?: string;
  stream?: string;
  subject?: string;
  testGrade?: number;
  /** JNV NVS: list every (mandated) test, with no format split or filters. */
  isNvs?: boolean;
  onTestClick: (sessionId: string, testName: string, testFormat?: string | null) => void;
  onFilterOptions?: (opts: {
    streams: string[];
    subjects: string[];
    testGrades: number[];
  }) => void;
}

/** The enrolment a test's "appeared" is counted against: everyone, less the
 *  other of JEE/NEET at a physical centre (crossOverStream). */
function enrolledFor(test: TestTrendPoint, data: BatchOverviewData, program?: string): number | null {
  if (data.totalEnrolled == null) return null;
  const other = crossOverStream(test.test_stream, program);
  if (!other) return data.totalEnrolled;
  const left = Object.entries(data.enrolledByStream)
    .filter(([stream]) => examStream(stream) === other)
    .reduce((n, [, count]) => n + count, 0);
  return data.totalEnrolled - left;
}

/** The streams the API reports, and the subjects and test grades of the current
 *  test category's tests (chapter vs full). */
function filterOptionsFor(data: BatchOverviewData | null, testCategory: TestCategory) {
  if (!data) return { streams: [], subjects: [], testGrades: [] };
  const subjectSet = new Set<string>();
  const testGradeSet = new Set<number>();
  for (const t of data.tests) {
    const isChapter = isChapterTest(t.test_format);
    if (testCategory === "chapter" ? !isChapter : isChapter) continue;
    for (const s of t.subjects || []) subjectSet.add(s);
    if (t.test_grade != null) testGradeSet.add(t.test_grade);
  }
  return {
    streams: data.streams || [],
    subjects: [...subjectSet].sort(),
    testGrades: [...testGradeSet].sort((a, b) => a - b),
  };
}

/** The loaded overview: the empty state, or the test cards, newest first, in a
 *  grid that fits as many 22rem-wide cards per row as the space allows. */
function OverviewBody({
  data,
  grade,
  program,
  isNvs,
  testCategory,
  stream,
  subject,
  testGrade,
  onTestClick,
}: {
  data: BatchOverviewData | null;
  grade: number;
  program?: string;
  isNvs?: boolean;
  testCategory: TestCategory;
  stream?: string;
  subject?: string;
  testGrade?: number;
  onTestClick: Props["onTestClick"];
}) {
  const allTests = data?.tests ?? [];
  const tests = listedTests(allTests, { isNvs, testCategory, subject, testGrade });
  if (!data || tests.length === 0) {
    return (
      <EmptyOverview>
        {emptyStateCopy({ isNvs, hasData: allTests.length > 0, testCategory, subject, stream, testGrade })}
      </EmptyOverview>
    );
  }
  // Physical centres' chapter tests show the cards only, as Poojita's chapter
  // report index does; full tests (and NVS) have the summary tiles above.
  const showSummary = testCategory === "full" || isNvs;
  return (
    <div className="space-y-6">
      {showSummary && <OverviewSummary tests={tests} totalEnrolled={data.totalEnrolled} />}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,22rem),1fr))] gap-3">
        {[...tests].reverse().map((t, i) => (
          <TestCard
            key={t.session_id}
            test={t}
            enrolled={enrolledFor(t, data, program)}
            grade={grade}
            latest={i === 0}
            onClick={() => onTestClick(t.session_id, t.test_name, t.test_format)}
          />
        ))}
      </div>
    </div>
  );
}

function OverviewSummary({ tests, totalEnrolled }: { tests: TestTrendPoint[]; totalEnrolled: number | null }) {
  // Appeared: submitted, as on each card (Pritam, 8 Dec).
  const avgAppeared = Math.round(tests.reduce((s, t) => s + t.appeared_count, 0) / tests.length);
  return (
    <div className="grid grid-cols-2 md:grid-cols-3 gap-3 md:gap-4">
      <StatCard label="Tests Conducted" value={tests.length} color="brand-coral" />
      <StatCard label="Avg Appeared" value={avgAppeared} color="brand-amber" />
      {totalEnrolled != null && <StatCard label="Total Enrolled" value={totalEnrolled} color="brand-gold" />}
    </div>
  );
}

export default function BatchOverview({
  schoolUdise,
  grade,
  testCategory,
  program,
  stream,
  subject,
  testGrade,
  isNvs,
  onTestClick,
  onFilterOptions,
}: Props) {
  // useJsonFetch tags each answer with its URL: once the filters move on, a late
  // answer for the old request is never shown, even when history returns to
  // filters that already answered (A → B → A).
  const programParam = program ? `&program=${encodeURIComponent(program)}` : "";
  const streamParam = stream ? `&stream=${encodeURIComponent(stream)}` : "";
  const state = useJsonFetch<BatchOverviewData>(
    `/api/quiz-analytics/${schoolUdise}/batch-overview?grade=${grade}${programParam}${streamParam}`,
    "Failed to fetch batch overview"
  );
  const data = state.status === "ready" ? state.data : null;

  // Compute available subjects from the loaded test set, scoped to the current
  // test category (chapter vs full). Streams come straight from the API.
  const filterOptions = useMemo(() => filterOptionsFor(data, testCategory), [data, testCategory]);

  // Notify parent of available filter values so it can render the filter pills.
  // PerformanceTab wraps `onFilterOptions` in useCallback so this effect only
  // fires when the option set actually changes.
  useEffect(() => {
    onFilterOptions?.(filterOptions);
  }, [filterOptions, onFilterOptions]);

  return (
    <RetainedHeightFrame loading={state.status === "loading"} testId="batch-overview-frame">
      {state.status === "loading" ? (
        <div className="flex justify-center items-center h-[30vh]">
          <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-accent" />
          <span className="ml-3 text-sm text-text-secondary">Loading batch overview...</span>
        </div>
      ) : state.status === "error" ? (
        <div className="p-4 bg-danger-bg border border-danger text-danger rounded-lg">
          {state.message}
        </div>
      ) : (
        <OverviewBody
          data={data}
          grade={grade}
          program={program}
          isNvs={isNvs}
          testCategory={testCategory}
          stream={stream}
          subject={subject}
          testGrade={testGrade}
          onTestClick={onTestClick}
        />
      )}
    </RetainedHeightFrame>
  );
}
