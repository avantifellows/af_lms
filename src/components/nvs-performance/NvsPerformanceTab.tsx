"use client";

// The NVS Performance view (#553, NVS Schools only): the School page's
// Performance tab for JNV NVS. Loads the year from the read endpoint (shape
// in `@/types/nvs-performance`); every number comes from the client-safe rules
// module. A failed load shows an error with Retry, never zeros.
//
// It opens on the latest month with results, whole school; the period strip
// offers All year (its month-by-month charts) before the months. View state
// (period, Grade filter, Compare, the open Paper's page) is component state, not the
// URL; "← Back to whole school" returns to the month and Grade it left. The
// month ends with its Students list (PF-E), whose rows open to subjects and
// chapters and download as Excel, built in the browser. A
// month's chapter and question detail (By paper's chapter counts, a Paper's
// chapters and questions) loads from its own route when first needed, and is
// then kept for the tab's life. On All year, a Students over the year row's
// Student report opens that student's report in place of the year (no period
// strip, no Grade filter); the year stays mounted, hidden, so "← Back to All
// year" finds its list, filters and scroll as they were.
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import ByPaperTable, { type MonthDetailStatus } from "@/components/nvs-performance/ByPaperTable";
import CompareControl, { type CompareKey } from "@/components/nvs-performance/CompareControl";
import MonthTiles, { previousMonthComparison } from "@/components/nvs-performance/MonthTiles";
import PaperPage from "@/components/nvs-performance/PaperPage";
import StudentReport from "@/components/nvs-performance/StudentReport";
import StudentsList from "@/components/nvs-performance/StudentsList";
import YearPage from "@/components/nvs-performance/YearPage";
import { Button, Card } from "@/components/ui";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { downloadNvsWorkbook } from "@/lib/nvs-performance-export";
import {
  byPaperRows,
  defaultMonth,
  monthName,
  monthStudentRows,
  monthTiles,
  monthsWithResults,
  previousMonthTiles,
  scopeLine,
  studentReport,
  yearScopeLine,
  type NvsGradeFilter,
} from "@/lib/nvs-performance-rules";
import type { NvsMonthResponse, NvsPerformanceResponse } from "@/types/nvs-performance";

type LoadState =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "loaded"; data: NvsPerformanceResponse };

const GRADE_OPTIONS: { value: NvsGradeFilter; label: string }[] = [
  { value: "all", label: "All grades" },
  { value: 11, label: "11" },
  { value: 12, label: "12" },
];

/** The period strip's All year choice, before the months. */
const ALL_YEAR = "year";

/**
 * Loads the year: once on mount, and again on Retry. A School change or an
 * unmount aborts the request in flight, so a late answer never lands.
 */
function useNvsPerformance(schoolUdise: string) {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/school/${encodeURIComponent(schoolUdise)}/nvs-performance`, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json() as Promise<NvsPerformanceResponse>;
      })
      .then((data) => setState({ status: "loaded", data }))
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: "failed" });
      });
    return () => controller.abort();
  }, [schoolUdise, attempt]);

  const retry = useCallback(() => {
    setState({ status: "loading" });
    setAttempt((n) => n + 1);
  }, []);

  return { state, retry };
}

type MonthDetailState = { status: "loading" } | { status: "failed" } | { status: "loaded"; data: NvsMonthResponse };

/**
 * A month's chapter and question detail, loaded when first asked for and kept
 * for the tab's life; a failed month can be asked for again. A School change
 * or an unmount aborts the requests in flight.
 */
function useMonthDetails(schoolUdise: string) {
  const [details, setDetails] = useState<Record<string, MonthDetailState>>({});
  const requests = useRef(new Map<string, AbortController>());

  useEffect(() => {
    const inFlight = requests.current;
    return () => {
      for (const controller of inFlight.values()) controller.abort();
      inFlight.clear();
      setDetails({});
    };
  }, [schoolUdise]);

  const load = useCallback(
    (month: string, again = false) => {
      if (requests.current.has(month) && !again) return;
      const controller = new AbortController();
      requests.current.set(month, controller);
      setDetails((current) => ({ ...current, [month]: { status: "loading" } }));
      fetch(`/api/school/${encodeURIComponent(schoolUdise)}/nvs-performance/months/${encodeURIComponent(month)}`, {
        signal: controller.signal,
      })
        .then((response) => {
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          return response.json() as Promise<NvsMonthResponse>;
        })
        .then((data) => setDetails((current) => ({ ...current, [month]: { status: "loaded", data } })))
        .catch(() => {
          if (!controller.signal.aborted) setDetails((current) => ({ ...current, [month]: { status: "failed" } }));
        });
    },
    [schoolUdise],
  );

  return { details, load };
}

function Header() {
  return (
    <div className="space-y-1">
      <h2 className="text-lg font-bold text-text-primary">NVS Performance</h2>
      <p className="text-sm text-text-secondary">
        Who missed a test or didn&apos;t submit it is on the{" "}
        <Link href="?tab=test_attendance" className="font-medium text-accent underline">
          Test Attendance
        </Link>{" "}
        tab.
      </p>
    </div>
  );
}

/** The Students download's file-name scope: "2026-11-grade-11-students-All students" (made file-name safe on save). */
function studentsScope(month: string, grade: NvsGradeFilter, listName: string): string {
  return `${month}${grade === "all" ? "" : `-grade-${grade}`}-students-${listName}`;
}

/** The weak-subjects download's file-name scope: "year-grade-12-weak-subjects-Weak again and again" (made file-name safe on save). */
function weakSubjectsScope(grade: NvsGradeFilter, viewName: string): string {
  return `year${grade === "all" ? "" : `-grade-${grade}`}-weak-subjects-${viewName}`;
}

/** The Students over the year download's file-name scope: "year-grade-12-students-Struggling" (made file-name safe on save). */
function yearStudentsScope(grade: NvsGradeFilter, viewName: string): string {
  return `year${grade === "all" ? "" : `-grade-${grade}`}-students-${viewName}`;
}

function LoadedView({ data, schoolUdise, schoolCode }: { data: NvsPerformanceResponse; schoolUdise: string; schoolCode: string }) {
  const months = monthsWithResults(data.papers);
  // Null until the viewer picks a period (All year or a month): the latest month with results.
  const [picked, setPicked] = useState<string | null>(null);
  const [grade, setGrade] = useState<NvsGradeFilter>("all");
  // Off by default; kept on both the month and a Paper's page.
  const [compare, setCompare] = useState<ReadonlySet<CompareKey>>(() => new Set());
  // The Paper whose page is open; null on the whole-school view.
  const [openPaper, setOpenPaper] = useState<string | null>(null);
  // The Student report open on All year; null on the year itself.
  const [openReport, setOpenReport] = useState<{ userId: string; seriesKey: string } | null>(null);
  // Where the page was scrolled when a report opened, to return there.
  const yearScroll = useRef(0);
  const allYear = picked === ALL_YEAR && months.length > 0;
  const month = picked && months.includes(picked) ? picked : defaultMonth(data.papers);
  const { details, load } = useMonthDetails(schoolUdise);
  // The open Paper's month: its page needs that month's chapter and question detail.
  const paperMonth = openPaper == null ? null : (data.papers.find((paper) => paper.key === openPaper)?.month ?? null);

  // All year needs no month's detail.
  useEffect(() => {
    if (month != null && !allYear) load(month);
  }, [month, allYear, load]);

  useEffect(() => {
    if (paperMonth != null) load(paperMonth);
  }, [paperMonth, load]);

  if (month == null) {
    return (
      <Card elevation="sm" className="p-6 text-center">
        <p className="text-sm text-text-muted">No tests yet this year</p>
      </Card>
    );
  }

  if (openPaper != null) {
    const detail = paperMonth == null ? undefined : details[paperMonth];
    return (
      <PaperPage
        data={data}
        paperKey={openPaper}
        schoolUdise={schoolUdise}
        schoolCode={schoolCode}
        detail={detail?.status === "loaded" ? detail.data : null}
        detailStatus={detail?.status ?? "loading"}
        compare={compare}
        onCompareChange={setCompare}
        onRetryDetail={() => paperMonth != null && load(paperMonth, true)}
        onPick={setOpenPaper}
        onBack={() => setOpenPaper(null)}
      />
    );
  }

  const monthDetail = details[month];
  const filters = (
    <>
      <SegmentedControl label="Grade" options={GRADE_OPTIONS} value={grade} onChange={setGrade} />
      <SegmentedControl
        label="Period"
        hideLabel
        wrap
        options={[{ value: ALL_YEAR, label: "All year" }, ...months.map((value) => ({ value, label: monthName(value) }))]}
        value={allYear ? ALL_YEAR : month}
        onChange={setPicked}
      />
    </>
  );

  if (allYear) {
    const report = openReport == null ? null : studentReport(data, openReport.userId, openReport.seriesKey);
    return (
      <div className="space-y-4">
        {report != null && openReport != null && (
          <StudentReport
            report={report}
            onSwitch={(seriesKey) => setOpenReport({ userId: openReport.userId, seriesKey })}
            onBack={() => {
              setOpenReport(null);
              const scrollY = yearScroll.current;
              if (scrollY > 0) requestAnimationFrame(() => window.scrollTo({ top: scrollY }));
            }}
          />
        )}
        {/* Kept mounted while a report is open, so the list's view, filters, sort and open rows survive. */}
        <div hidden={report != null} className="space-y-4">
          {filters}
          <p className="text-sm font-medium text-text-primary">{yearScopeLine(data.papers, grade)}</p>
          <YearPage
            data={data}
            grade={grade}
            onDownloadWeakSubjects={(sheets, viewName) => downloadNvsWorkbook(sheets, schoolCode, weakSubjectsScope(grade, viewName))}
            onDownloadStudents={(sheets, viewName) => downloadNvsWorkbook(sheets, schoolCode, yearStudentsScope(grade, viewName))}
            onOpenReport={(userId, seriesKey) => {
              yearScroll.current = window.scrollY;
              setOpenReport({ userId, seriesKey });
            }}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {filters}
      <p className="text-sm font-medium text-text-primary">{scopeLine(data.papers, month, grade)}</p>
      <CompareControl value={compare} onChange={setCompare} />
      <MonthTiles
        tiles={monthTiles(data, month, grade)}
        comparisons={compare.has("previous") ? [previousMonthComparison(previousMonthTiles(data, month, grade))] : []}
      />
      <MonthByPaper
        data={data}
        month={month}
        grade={grade}
        detail={monthDetail}
        onRetry={() => load(month, true)}
        onOpen={setOpenPaper}
      />
      {/* A new month opens on Struggled; the Grade filter keeps the list's tab and filters. */}
      <StudentsList
        key={month}
        rows={monthStudentRows(data, month, grade)}
        placement="school"
        data={data}
        detail={monthDetail?.status === "loaded" ? monthDetail.data : null}
        onDownload={(sheets, listName) => downloadNvsWorkbook(sheets, schoolCode, studentsScope(month, grade, listName))}
      />
    </div>
  );
}

function MonthByPaper({
  data,
  month,
  grade,
  detail,
  onRetry,
  onOpen,
}: {
  data: NvsPerformanceResponse;
  month: string;
  grade: NvsGradeFilter;
  detail: MonthDetailState | undefined;
  onRetry: () => void;
  onOpen: (paperKey: string) => void;
}) {
  const status: MonthDetailStatus = detail?.status ?? "loading";
  const rows = byPaperRows(data, month, grade, detail?.status === "loaded" ? detail.data : null);
  return <ByPaperTable rows={rows} detail={status} onRetryDetail={onRetry} onOpen={onOpen} />;
}

export default function NvsPerformanceTab({ schoolUdise, schoolCode }: { schoolUdise: string; schoolCode: string }) {
  const { state, retry } = useNvsPerformance(schoolUdise);

  return (
    <div className="space-y-4">
      <Header />
      {state.status === "loading" && <p className="py-8 text-center text-sm text-text-muted">Loading Performance…</p>}
      {state.status === "failed" && (
        <div role="alert" className="flex flex-col items-start gap-3 rounded-lg border border-danger bg-danger-bg p-4">
          <p className="text-sm text-text-primary">Couldn&apos;t load Performance. Please try again.</p>
          <Button variant="secondary" onClick={retry}>
            Retry
          </Button>
        </div>
      )}
      {state.status === "loaded" && <LoadedView data={state.data} schoolUdise={schoolUdise} schoolCode={schoolCode} />}
    </div>
  );
}
