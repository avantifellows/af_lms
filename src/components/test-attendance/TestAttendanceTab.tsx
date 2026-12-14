"use client";

// The School page's Test Attendance tab (#517, NVS Schools only). Loads the
// School's Test Attendance from the read endpoint; the response shape comes
// from `@/types/test-attendance` and the rules from the client-safe rules module. A failed load shows an error
// with Retry, never zeros.
//
// It opens on the running Monthly Test (else All year), chosen once from the
// first load. While the selected period is a running Monthly Test it fetches
// again every 15 minutes and on Refresh; the period and filters stay set.
import { useEffect, useState } from "react";

import NotLoaded from "@/components/NotLoaded";
import { Button, Card } from "@/components/ui";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import AllYearPage from "@/components/test-attendance/AllYearPage";
import MonthPage, { Tile, TileNumber } from "@/components/test-attendance/MonthPage";
import { useJsonLoad } from "@/hooks/use-json-load";
import { downloadTestAttendance } from "@/lib/test-attendance-export";
import {
  TEST_ATTENDANCE_GRADES,
  type AllYearListFilter,
  type MonthListFilter,
  type TestAttendanceMonthlyTest,
  type TestAttendanceResponse,
} from "@/types/test-attendance";
import {
  ALL_STUDENTS,
  defaultPeriod,
  examPreparingForOptions,
  filterStudents,
  istDayAndTime,
  type TestAttendanceFilters,
} from "@/lib/test-attendance-rules";

/** How often a running Monthly Test's page fetches again. The warehouse table changes every 15 minutes. */
const REFRESH_EVERY_MS = 15 * 60 * 1000;

/** "All year", or a Monthly Test key. Component state only; not in the URL. */
type Period = "all" | string;

/** The live mark on a running Monthly Test's button, readable on the selected and the unselected button. */
function LiveMark({ selected }: { selected: boolean }) {
  return (
    <>
      {" "}
      {/* White on the selected button's red (6.5:1); white on solid green otherwise (6.4:1), so it reads on hover too. */}
      <span
        className={`ml-1 rounded-full border px-1.5 py-0.5 text-[10px] font-bold uppercase text-text-on-accent ${
          selected ? "border-text-on-accent" : "border-success bg-success"
        }`}
      >
        live
      </span>
    </>
  );
}

function PeriodStrip({
  monthlyTests,
  period,
  onChange,
}: {
  monthlyTests: TestAttendanceMonthlyTest[];
  period: Period;
  onChange: (period: Period) => void;
}) {
  // The response is ordered by closing time; the strip shows newest first.
  const options = [
    { value: "all", label: "All year" },
    ...[...monthlyTests].reverse().map((test) => ({
      value: test.key,
      label:
        test.state === "running" ? (
          <>
            {test.name}
            <LiveMark selected={test.key === period} />
          </>
        ) : (
          test.name
        ),
    })),
  ];
  return <SegmentedControl label="Period" hideLabel wrap options={options} value={period} onChange={onChange} />;
}

const GRADE_OPTIONS: { value: TestAttendanceFilters["grade"]; label: string }[] = [
  { value: "all", label: "All" },
  ...TEST_ATTENDANCE_GRADES.map((grade) => ({ value: grade, label: String(grade) })),
];

/** Grade and Exam Preparing For: they apply to every number and list on the tab. */
function Filters({
  students,
  filters,
  onChange,
}: {
  students: TestAttendanceResponse["students"];
  filters: TestAttendanceFilters;
  onChange: (filters: TestAttendanceFilters) => void;
}) {
  const available = examPreparingForOptions(students);
  // A fetch can leave nobody in the selected group ("Not set"); keep it offered
  // so the selection stays visible rather than no option showing pressed.
  const selected = filters.examPreparingFor;
  const values = selected === "all" || available.includes(selected) ? available : [...available, selected];
  const examOptions: { value: TestAttendanceFilters["examPreparingFor"]; label: string }[] = [
    { value: "all", label: "All" },
    ...values.map((value) => ({ value, label: value })),
  ];
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
      <SegmentedControl
        label="Grade"
        options={GRADE_OPTIONS}
        value={filters.grade}
        onChange={(grade) => onChange({ ...filters, grade })}
      />
      <SegmentedControl
        label="Exam Preparing For"
        wrap
        options={examOptions}
        value={filters.examPreparingFor}
        onChange={(examPreparingFor) => onChange({ ...filters, examPreparingFor })}
      />
    </div>
  );
}

function MonthBanner({
  test,
  data,
  refreshing,
  onRefresh,
}: {
  test: TestAttendanceMonthlyTest;
  data: TestAttendanceResponse;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  if (test.state === "closed") {
    return (
      <Card elevation="sm" className="p-4">
        <p className="text-sm font-medium text-text-primary">{test.name} tests have closed.</p>
      </Card>
    );
  }
  return (
    <Card elevation="sm" className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4">
      <p className="text-sm font-medium text-text-primary">
        {test.name} tests are running. They close {istDayAndTime(test.closesAt, data.serverTime)}
      </p>
      <p className="text-xs text-text-muted">
        {data.lastRefreshed
          ? `Last refreshed ${istDayAndTime(data.lastRefreshed, data.serverTime)}`
          : "Last refreshed: unknown"}
      </p>
      <Button variant="secondary" onClick={onRefresh} disabled={refreshing}>
        {refreshing ? "Refreshing…" : "Refresh"}
      </Button>
    </Card>
  );
}

/**
 * Loads the tab's data and keeps it fresh: one fetch on mount, Retry after a
 * failure, Refresh on demand, and a 15-minute timer while a running Monthly
 * Test is selected.
 */
function useTestAttendance(schoolUdise: string) {
  // Null until the first successful load picks the default; a later fetch never changes it.
  const [period, setPeriod] = useState<Period | null>(null);
  const { state, retry, refresh } = useJsonLoad<TestAttendanceResponse>(
    `/api/school/${encodeURIComponent(schoolUdise)}/test-attendance`,
    { onLoaded: (data) => setPeriod((current) => current ?? defaultPeriod(data.monthlyTests)) },
  );

  const loaded = state.status === "loaded" ? state.data : null;
  const runningSelected = loaded?.monthlyTests.some((test) => test.key === period && test.state === "running") ?? false;
  // A timer only while a running Monthly Test is selected; each fetch restarts it.
  useEffect(() => {
    if (!runningSelected) return;
    const timer = setTimeout(refresh, REFRESH_EVERY_MS);
    return () => clearTimeout(timer);
  }, [runningSelected, loaded, refresh]);

  return { state, period, setPeriod, retry, refresh };
}

/** A School with no Monthly Test opened yet: the Enrolled count only. */
function NoMonthlyTests({ enrolled }: { enrolled: number }) {
  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Tile name="Enrolled">
          <TileNumber>{enrolled}</TileNumber>
        </Tile>
      </div>
      <Card elevation="sm" className="p-6 text-center">
        <p className="text-sm text-text-muted">No Monthly Tests yet</p>
      </Card>
    </>
  );
}

/** The loaded tab: filters, the period strip, and the selected period's page. */
function LoadedTab({
  schoolCode,
  data,
  refreshing,
  period,
  filters,
  onPeriodChange,
  onFiltersChange,
  onRefresh,
}: {
  schoolCode: string;
  data: TestAttendanceResponse;
  refreshing: boolean;
  period: Period | null;
  filters: TestAttendanceFilters;
  onPeriodChange: (period: Period) => void;
  onFiltersChange: (filters: TestAttendanceFilters) => void;
  onRefresh: () => void;
}) {
  const selected = data.monthlyTests.find((test) => test.key === period);
  const periodKey = selected ? selected.key : "all";
  // Filtering and counting happen here, from the response already loaded: no new request.
  const students = filterStudents(data.students, filters);
  // The file holds the list on screen, built from this response: this period,
  // these filters, that list filter. No new request, so never newer data.
  const download = (list: MonthListFilter | AllYearListFilter) =>
    downloadTestAttendance(data, { period: periodKey, filters, list }, schoolCode);

  if (data.monthlyTests.length === 0) {
    return (
      <div className="space-y-4">
        <Filters students={data.students} filters={filters} onChange={onFiltersChange} />
        <NoMonthlyTests enrolled={students.length} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <Filters students={data.students} filters={filters} onChange={onFiltersChange} />
      <PeriodStrip monthlyTests={data.monthlyTests} period={periodKey} onChange={onPeriodChange} />
      {selected ? (
        <>
          <MonthBanner test={selected} data={data} refreshing={refreshing} onRefresh={onRefresh} />
          {/* Keyed so a newly opened month starts on its default list filter. */}
          <MonthPage
            key={selected.key}
            test={selected}
            monthlyTests={data.monthlyTests}
            students={students}
            onDownload={download}
          />
        </>
      ) : (
        <AllYearPage monthlyTests={data.monthlyTests} students={students} onDownload={download} />
      )}
    </div>
  );
}

export default function TestAttendanceTab({
  schoolUdise,
  schoolCode,
}: {
  schoolUdise: string;
  /** For the Download file name. */
  schoolCode: string;
}) {
  const { state, period, setPeriod, retry, refresh } = useTestAttendance(schoolUdise);
  // Held here, not in LoadedTab, so the filters survive a failed re-fetch and Retry.
  const [filters, setFilters] = useState<TestAttendanceFilters>(ALL_STUDENTS);

  if (state.status !== "loaded") {
    return <NotLoaded failed={state.status === "failed"} what="Test Attendance" onRetry={retry} />;
  }

  return (
    <LoadedTab
      schoolCode={schoolCode}
      data={state.data}
      refreshing={state.refreshing}
      period={period}
      filters={filters}
      onPeriodChange={setPeriod}
      onFiltersChange={setFilters}
      onRefresh={refresh}
    />
  );
}
