"use client";

// The NVS Performance view (#553, NVS Schools only): the School page's
// Performance tab for JNV NVS. Loads the year from the read endpoint (shape
// in `@/types/nvs-performance`); every number comes from the client-safe rules
// module. A failed load shows an error with Retry, never zeros.
//
// It opens on the latest month with results, whole school; the period strip
// offers All year (its month-by-month charts) before the months. View state
// (period, Grade filter, Compare, the open Paper's page) is component state, not the
// URL; the month stays mounted, hidden, while a Paper is open, so "← Back to
// whole school" returns to the month, Grade, list state and scroll it left. The
// month ends with its Students list (PF-E), whose rows open to subjects and
// chapters and download as Excel, built in the browser. A
// month's chapter and question detail (By paper's chapter counts, a Paper's
// chapters and questions) loads from its own route when first needed, and is
// then kept for the tab's life. On All year, a Students over the year row's
// Student report opens that student's report in place of the year (no period
// strip, no Grade filter); the year stays mounted, hidden, so "← Back to All
// year" finds its list, filters and scroll as they were.
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";

import ByPaperTable, { type MonthDetailStatus } from "@/components/nvs-performance/ByPaperTable";
import CompareControl, { type CompareKey } from "@/components/nvs-performance/CompareControl";
import MonthTiles, { monthComparisons } from "@/components/nvs-performance/MonthTiles";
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

/** The loaded detail of a month, or null while it loads or after it failed. */
const loadedDetail = (detail: MonthDetailState | undefined) => (detail?.status === "loaded" ? detail.data : null);

/** The Grade filter and the period strip (All year, then the months). */
function PeriodFilters({
  months,
  grade,
  period,
  onGrade,
  onPeriod,
}: {
  months: string[];
  grade: NvsGradeFilter;
  period: string;
  onGrade: (grade: NvsGradeFilter) => void;
  onPeriod: (period: string) => void;
}) {
  return (
    <>
      <SegmentedControl label="Grade" options={GRADE_OPTIONS} value={grade} onChange={onGrade} />
      <SegmentedControl
        label="Period"
        hideLabel
        wrap
        options={[{ value: ALL_YEAR, label: "All year" }, ...months.map((value) => ({ value, label: monthName(value) }))]}
        value={period}
        onChange={onPeriod}
      />
    </>
  );
}

/**
 * All year: its scope line and page; a Student report opens in place of the
 * year, which stays mounted, hidden, so "← Back to All year" finds its list,
 * filters and scroll as they were.
 */
function AllYearView({
  data,
  grade,
  schoolCode,
  schoolName,
  filters,
}: {
  data: NvsPerformanceResponse;
  grade: NvsGradeFilter;
  schoolCode: string;
  schoolName: string;
  filters: ReactNode;
}) {
  // The Student report open on All year; null on the year itself.
  const [openReport, setOpenReport] = useState<{ userId: string; seriesKey: string } | null>(null);
  // Where the page was scrolled when a report opened, to return there.
  const yearScroll = useRef(0);
  const report = openReport == null ? null : studentReport(data, openReport.userId, openReport.seriesKey);
  return (
    <div className="space-y-4">
      {report != null && openReport != null && (
        <StudentReport
          report={report}
          schoolName={schoolName}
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

/** A whole-school month: scope line, Compare, tiles, By paper and the Students list. */
function MonthView({
  data,
  month,
  grade,
  schoolCode,
  filters,
  detail,
  compare,
  onCompareChange,
  onRetryDetail,
  onOpenPaper,
}: {
  data: NvsPerformanceResponse;
  month: string;
  grade: NvsGradeFilter;
  schoolCode: string;
  filters: ReactNode;
  detail: MonthDetailState | undefined;
  compare: ReadonlySet<CompareKey>;
  onCompareChange: (next: ReadonlySet<CompareKey>) => void;
  onRetryDetail: () => void;
  onOpenPaper: (paperKey: string) => void;
}) {
  return (
    <div className="space-y-4">
      {filters}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <p className="text-sm font-medium text-text-primary">{scopeLine(data.papers, month, grade)}</p>
        <CompareControl value={compare} onChange={onCompareChange} />
      </div>
      <MonthTiles
        tiles={monthTiles(data, month, grade)}
        comparisons={monthComparisons(compare, data, month, grade)}
      />
      <MonthByPaper data={data} month={month} grade={grade} detail={detail} onRetry={onRetryDetail} onOpen={onOpenPaper} />
      {/* A new month opens on Struggled; the Grade filter keeps the list's tab and filters. */}
      <StudentsList
        key={month}
        rows={monthStudentRows(data, month, grade)}
        placement="school"
        data={data}
        detail={loadedDetail(detail)}
        detailStatus={detail?.status ?? "loading"}
        onRetryDetail={onRetryDetail}
        onDownload={(sheets, listName) => downloadNvsWorkbook(sheets, schoolCode, studentsScope(month, grade, listName))}
      />
    </div>
  );
}

/**
 * The month details the view needs, loaded when first needed: the open
 * month's (By paper, the Students list) and the open Paper's month's.
 */
function useNeededMonthDetails(schoolUdise: string, month: string | null, paperMonth: string | null) {
  const { details, load } = useMonthDetails(schoolUdise);
  useEffect(() => {
    if (month != null) load(month);
  }, [month, load]);
  useEffect(() => {
    if (paperMonth != null) load(paperMonth);
  }, [paperMonth, load]);
  return { details, load };
}

/** The period shown: All year once picked (and a month has results), else the picked month or the latest with results. */
function periodOf(picked: string | null, months: string[], papers: NvsPerformanceResponse["papers"]) {
  const allYear = picked === ALL_YEAR && months.length > 0;
  const month = picked && months.includes(picked) ? picked : defaultMonth(papers);
  return { allYear, month };
}

/** A Paper's page, with its month's detail (loading until it arrives; Retry asks again). */
function OpenPaperView({
  paperMonth,
  details,
  load,
  ...page
}: {
  paperMonth: string | null;
  details: Record<string, MonthDetailState>;
  load: (month: string, again?: boolean) => void;
} & Omit<ComponentProps<typeof PaperPage>, "detail" | "detailStatus" | "onRetryDetail">) {
  const top = useRef<HTMLDivElement>(null);
  // A Paper opens at its top, whichever row of By paper it came from.
  useEffect(() => {
    top.current?.scrollIntoView?.({ block: "start" });
  }, [page.paperKey]);

  const detail = paperMonth == null ? undefined : details[paperMonth];
  return (
    <div ref={top}>
      <PaperPage
        {...page}
        detail={loadedDetail(detail)}
        detailStatus={detail?.status ?? "loading"}
        onRetryDetail={() => paperMonth != null && load(paperMonth, true)}
      />
    </div>
  );
}

/** The open Paper's month: its page needs that month's chapter and question detail. */
const paperMonthOf = (data: NvsPerformanceResponse, paperKey: string | null) =>
  paperKey == null ? null : (data.papers.find((paper) => paper.key === paperKey)?.month ?? null);

function LoadedView({
  data,
  schoolUdise,
  schoolCode,
  schoolName,
}: {
  data: NvsPerformanceResponse;
  schoolUdise: string;
  schoolCode: string;
  schoolName: string;
}) {
  const months = monthsWithResults(data.papers);
  // Null until the viewer picks a period (All year or a month): the latest month with results.
  const [picked, setPicked] = useState<string | null>(null);
  const [grade, setGrade] = useState<NvsGradeFilter>("all");
  // Off by default; kept on both the month and a Paper's page.
  const [compare, setCompare] = useState<ReadonlySet<CompareKey>>(() => new Set());
  // The Paper whose page is open; null on the whole-school view.
  const [openPaper, setOpenPaper] = useState<string | null>(null);
  // Where the page was scrolled when a Paper opened, to return there.
  const monthScroll = useRef(0);
  const { allYear, month } = periodOf(picked, months, data.papers);
  const paperMonth = paperMonthOf(data, openPaper);
  // All year needs no month's detail.
  const { details, load } = useNeededMonthDetails(schoolUdise, allYear ? null : month, paperMonth);

  if (month == null) {
    return (
      <Card elevation="sm" className="p-6 text-center">
        <p className="text-sm text-text-muted">No tests yet this year</p>
      </Card>
    );
  }

  const filters = <PeriodFilters months={months} grade={grade} period={allYear ? ALL_YEAR : month} onGrade={setGrade} onPeriod={setPicked} />;
  if (allYear) return <AllYearView data={data} grade={grade} schoolCode={schoolCode} schoolName={schoolName} filters={filters} />;
  return (
    <div className="space-y-4">
      {openPaper != null && (
        <OpenPaperView
          data={data}
          paperKey={openPaper}
          paperMonth={paperMonth}
          details={details}
          load={load}
          schoolUdise={schoolUdise}
          schoolCode={schoolCode}
          compare={compare}
          onCompareChange={setCompare}
          onPick={setOpenPaper}
          onBack={() => {
            setOpenPaper(null);
            const scrollY = monthScroll.current;
            if (scrollY > 0) requestAnimationFrame(() => window.scrollTo({ top: scrollY }));
          }}
        />
      )}
      {/* Kept mounted while a Paper is open, so the Students tab, filters, sort, open rows and scroll survive. */}
      <div hidden={openPaper != null}>
        <MonthView
          data={data}
          month={month}
          grade={grade}
          schoolCode={schoolCode}
          filters={filters}
          detail={details[month]}
          compare={compare}
          onCompareChange={setCompare}
          onRetryDetail={() => load(month, true)}
          onOpenPaper={(paperKey) => {
            monthScroll.current = window.scrollY;
            setOpenPaper(paperKey);
          }}
        />
      </div>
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
  const rows = byPaperRows(data, month, grade, loadedDetail(detail));
  return <ByPaperTable rows={rows} detail={status} onRetryDetail={onRetry} onOpen={onOpen} />;
}

export default function NvsPerformanceTab({
  schoolUdise,
  schoolCode,
  schoolName,
}: {
  schoolUdise: string;
  schoolCode: string;
  /** For the Student report PDF's header. */
  schoolName: string;
}) {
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
      {state.status === "loaded" && <LoadedView data={state.data} schoolUdise={schoolUdise} schoolCode={schoolCode} schoolName={schoolName} />}
    </div>
  );
}
