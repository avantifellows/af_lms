"use client";

import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Clock, Download, History, RefreshCw, SearchX, Users } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Badge, Button } from "@/components/ui";
import { CURRENT_ACADEMIC_YEAR, PROGRAM_IDS } from "@/lib/constants";
import { downloadFile } from "@/lib/file-download";
import type {
  HolisticAssignedProgressRow,
  HolisticProgressCoverage,
  HolisticProgressPhaseOption,
  HolisticProgressRow,
  HolisticUnassignedProgressRow,
} from "@/types/holistic-progress";

type Row = HolisticProgressRow;
type Options = {
  schools: Array<{ code: string; name: string }>;
  mentors: Array<{ userId: number; name: string }>;
  phases: HolisticProgressPhaseOption[];
};
type Payload = {
  rows: Row[];
  counts: { total: number; pending: number; completed: number; skipped: number; noActivePhase: number };
  coverage: HolisticProgressCoverage | null;
  options: Options;
  coverageSchools: Array<{ code: string; name: string }>;
  academicYears: string[];
  refreshedAt: string;
  pageSize: 50;
};
type ProgressFilters = {
  school: string;
  grade: string;
  mentor: string;
  phase: string;
  progress: string;
  search: string;
  sort: string;
  direction: string;
};
type ProgressFilterName = Exclude<keyof ProgressFilters, "direction">;
type FilterChangeHandler = (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => void;
type StoredProgressView = {
  filters?: Partial<ProgressFilters>;
  page?: number;
  scope?: string;
};

const EMPTY: Payload = {
  rows: [], counts: { total: 0, pending: 0, completed: 0, skipped: 0, noActivePhase: 0 }, coverage: null,
  options: { schools: [], mentors: [], phases: [] }, coverageSchools: [], academicYears: [CURRENT_ACADEMIC_YEAR],
  refreshedAt: "", pageSize: 50,
};
const INITIAL_FILTERS: ProgressFilters = {
  school: "",
  grade: "",
  mentor: "",
  phase: "",
  progress: "",
  search: "",
  sort: "school",
  direction: "asc",
};
const VIEW_STATE_KEY = "holistic-progress-view";
const SCROLL_KEY = "holistic-progress-scroll";

// Unassigned is only valid for the current year without a Mentor filter (the API returns 422 otherwise).
function withValidProgress(filters: ProgressFilters, academicYear: string) {
  if (filters.progress !== "unassigned") return filters;
  if (!filters.mentor && academicYear === CURRENT_ACADEMIC_YEAR) return filters;
  return { ...filters, progress: "" };
}

function readStoredView(): StoredProgressView | null {
  try {
    return JSON.parse(sessionStorage.getItem(VIEW_STATE_KEY) ?? "null");
  } catch {
    return null;
  }
}

function restoredFilters(stored: StoredProgressView | null, scope: string) {
  const strings = Object.fromEntries(Object.entries(stored?.filters ?? {})
    .filter(([, value]) => typeof value === "string"));
  const filters = { ...INITIAL_FILTERS, ...strings };
  if (stored?.scope === scope) return filters;
  return { ...filters, school: "", mentor: "", phase: "" };
}

function restoredPage(stored: StoredProgressView | null, scope: string) {
  if (stored?.scope !== scope) return 1;
  if (!Number.isSafeInteger(stored.page)) return 1;
  return stored.page! > 0 ? stored.page! : 1;
}

function storedView(scope: string, academicYear: string) {
  const stored = readStoredView();
  const filters = restoredFilters(stored, scope);
  const validFilters = withValidProgress(filters, academicYear);
  const page = validFilters === filters ? restoredPage(stored, scope) : 1;
  return { filters: validFilters, page };
}

async function readProgressResponse(response: Response): Promise<Payload> {
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) {
    throw new Error(body?.error || "Unable to load progress. Please try again.");
  }
  return body;
}

function useProgressData(params: URLSearchParams, ready: boolean) {
  const [refresh, setRefresh] = useState(0);
  const [data, setData] = useState(EMPTY);
  const [loadedQuery, setLoadedQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const queryString = params.toString();
  const load = useCallback(async (signal?: AbortSignal) => {
    setData(EMPTY);
    setLoading(true);
    try {
      const response = await fetch(`/api/holistic-mentorship/progress?${queryString}`, { signal });
      const loaded = await readProgressResponse(response);
      setData(loaded);
      setLoadedQuery(queryString);
      setError("");
    } catch (problem) {
      if (!signal?.aborted && (problem as Error).name !== "AbortError") setError((problem as Error).message);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [queryString]);

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, ready, refresh]);

  return { data, loadedQuery, loading, error, reload: () => setRefresh((value) => value + 1) };
}

function useProgressExport(params: URLSearchParams, academicYear: string, programId: number) {
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const exportProgress = async () => {
    const exportParams = new URLSearchParams(params);
    exportParams.delete("page");
    exportParams.set("format", "csv");
    setExporting(true);
    setExportError("");
    try {
      await downloadFile(`/api/holistic-mentorship/progress?${exportParams}`, "Unable to export progress",
        () => `holistic-progress-${programId}-${academicYear}.csv`);
    } catch (problem) {
      setExportError(problem instanceof Error ? problem.message : "Unable to export progress");
    } finally {
      setExporting(false);
    }
  };
  return { exporting, exportError, exportProgress };
}

function useProgressView(academicYear: string, programId: number) {
  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const [page, setPage] = useState(1);
  const scope = `${programId}:${academicYear}`;
  const [seenScope, setSeenScope] = useState(scope);
  if (seenScope !== scope) {
    setSeenScope(scope);
    setFilters((current) => withValidProgress({ ...current, school: "", mentor: "", phase: "" }, academicYear));
    setPage(1);
  }
  return { filters, setFilters, page, setPage, scope };
}

function progressParams(
  academicYear: string,
  programId: number,
  filters: ProgressFilters,
  page: number,
) {
  const params = new URLSearchParams({
    academic_year: academicYear,
    program_id: String(programId),
    page: String(page),
    sort: filters.sort,
    direction: filters.direction,
  });
  if (filters.school) params.set("school_code", filters.school);
  if (filters.grade) params.set("grade", filters.grade);
  if (filters.mentor) params.set("mentor_user_id", filters.mentor);
  if (filters.phase) params.set("phase_id", filters.phase);
  if (filters.progress) params.set("progress", filters.progress);
  if (filters.search.trim()) params.set("search", filters.search.trim());
  return params;
}

function progressIsFiltered(filters: ProgressFilters) {
  return Object.entries(filters).some(([key, value]) =>
    !["sort", "direction"].includes(key) && value.trim() !== ""
  );
}

function useClearStalePhaseFilter({
  ready,
  loading,
  error,
  loadedQuery,
  currentQuery,
  phase,
  phases,
  setFilters,
  setPage,
}: {
  ready: boolean;
  loading: boolean;
  error: string;
  loadedQuery: string;
  currentQuery: string;
  phase: string;
  phases: HolisticProgressPhaseOption[];
  setFilters: React.Dispatch<React.SetStateAction<ProgressFilters>>;
  setPage: React.Dispatch<React.SetStateAction<number>>;
}) {
  useEffect(() => {
    const settled = ready && !loading && !error && loadedQuery === currentQuery;
    if (!settled || !phase) return;
    if (phases.some((item) => String(item.id) === phase)) return;
    setFilters((current) => (current.phase === phase ? { ...current, phase: "" } : current));
    setPage(1);
  }, [currentQuery, error, loadedQuery, loading, phase, phases, ready, setFilters, setPage]);
}

function shouldRestoreScroll(ready: boolean, loading: boolean, restored: boolean, savedScroll: number) {
  return ready && !loading && !restored && savedScroll > 0;
}

function useStoredProgressView({
  scope,
  academicYear,
  ready,
  loading,
  filters,
  page,
  setFilters,
  setPage,
  setReady,
}: {
  scope: string;
  academicYear: string;
  ready: boolean;
  loading: boolean;
  filters: ProgressFilters;
  page: number;
  setFilters: React.Dispatch<React.SetStateAction<ProgressFilters>>;
  setPage: React.Dispatch<React.SetStateAction<number>>;
  setReady: React.Dispatch<React.SetStateAction<boolean>>;
}) {
  const initialView = useRef({ scope, academicYear });
  const savedScroll = useRef(0);
  const scrollRestored = useRef(false);

  useEffect(() => {
    const stored = storedView(initialView.current.scope, initialView.current.academicYear);
    savedScroll.current = Number(sessionStorage.getItem(SCROLL_KEY)) || 0;
    queueMicrotask(() => {
      setFilters(stored.filters);
      setPage(stored.page);
      setReady(true);
    });
    const rememberScroll = () => sessionStorage.setItem(SCROLL_KEY, String(window.scrollY));
    window.addEventListener("scroll", rememberScroll, { passive: true });
    return () => window.removeEventListener("scroll", rememberScroll);
  }, [setFilters, setPage, setReady]);

  useEffect(() => {
    if (!ready) return;
    sessionStorage.setItem(VIEW_STATE_KEY, JSON.stringify({ filters, page, scope }));
  }, [filters, page, ready, scope]);

  useEffect(() => {
    if (!shouldRestoreScroll(ready, loading, scrollRestored.current, savedScroll.current)) return;
    scrollRestored.current = true;
    window.scrollTo({ top: savedScroll.current });
  }, [loading, ready]);
}

export default function ProgressWorkspace({
  academicYear = CURRENT_ACADEMIC_YEAR,
  programId = PROGRAM_IDS.COE,
  onAcademicYears,
  showStudentLinks = true,
}: {
  academicYear?: string;
  programId?: number;
  onAcademicYears?: (years: string[]) => void;
  showStudentLinks?: boolean;
}) {
  const { filters, setFilters, page, setPage, scope } = useProgressView(
    academicYear,
    programId,
  );
  const [ready, setReady] = useState(false);
  const params = useMemo(
    () => progressParams(academicYear, programId, filters, page),
    [academicYear, filters, page, programId]
  );

  const { data, loadedQuery, loading, error, reload } = useProgressData(params, ready);
  const { exporting, exportError, exportProgress } = useProgressExport(
    params,
    academicYear,
    programId,
  );

  // If sessionStorage (or a stale view) holds a Phase id the server no longer offers
  // (e.g. a live replacement undone back to a hidden draft), clear it and reload page 1 (#614).
  useClearStalePhaseFilter({
    ready,
    loading,
    error,
    loadedQuery,
    currentQuery: params.toString(),
    phase: filters.phase,
    phases: data.options.phases,
    setFilters,
    setPage,
  });

  useEffect(() => {
    if (data.academicYears.length > 0) onAcademicYears?.(data.academicYears);
  }, [data.academicYears, onAcademicYears]);

  useStoredProgressView({
    scope,
    academicYear,
    ready,
    loading,
    filters,
    page,
    setFilters,
    setPage,
    setReady,
  });

  const update = (name: ProgressFilterName): FilterChangeHandler => (event) => {
    setFilters((current) => withValidProgress({ ...current, [name]: event.target.value }, academicYear));
    setPage(1);
  };
  const resetFilters = (progress: string) => {
    setFilters((current) => ({ ...INITIAL_FILTERS, progress, sort: current.sort, direction: current.direction }));
    setPage(1);
  };
  const clearFilters = () => resetFilters("");
  const changeSort = (key: string) => {
    setFilters((current) => ({
      ...current,
      sort: key,
      direction: current.sort === key && current.direction === "asc" ? "desc" : "asc",
    }));
    setPage(1);
  };
  const filtered = progressIsFiltered(filters);
  const unassigned = filters.progress === "unassigned";
  const currentYear = academicYear === CURRENT_ACADEMIC_YEAR;
  const totalPages = Math.max(1, Math.ceil(data.counts.total / 50));
  return (
    <div aria-busy={loading} className="w-full min-w-0 max-w-full space-y-5">
      <ProgressIntro academicYear={academicYear} exporting={exporting} exportError={exportError}
        onExport={exportProgress} />
      <AssignmentCoverageSchools schools={data.coverageSchools ?? []} programId={programId} />
      <ProgressFilterPanel filters={filters} options={data.options} onChange={update} currentYear={currentYear} />
      <ProgressCounts counts={data.counts} coverage={data.coverage} mentorSelected={filters.mentor !== ""}
        currentYear={currentYear} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2 text-xs text-text-muted">
          <Clock aria-hidden="true" className="h-4 w-4" />
          <span aria-live="polite" className="min-w-0 break-words">
            {refreshedLabel(data.refreshedAt)}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="secondary" className="text-xs" onClick={clearFilters}>Clear filters</Button>
          <Button type="button" variant="secondary" className="text-xs" onClick={reload} disabled={loading}>
            <RefreshCw aria-hidden="true" className={`h-4 w-4 motion-reduce:animate-none ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
      </div>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <ProgressResults
        rows={data.rows}
        loading={loading}
        academicYear={academicYear}
        programId={programId}
        hasMappings={data.options.schools.length > 0}
        filtered={filtered}
        sort={filters.sort}
        direction={filters.direction}
        onSort={changeSort}
        onClearFilters={resetFilters}
        showStudentLinks={showStudentLinks}
        unassigned={unassigned}
      />
      <ProgressPagination page={page} totalPages={totalPages} rowCount={data.rows.length}
        total={data.counts.total} unassigned={unassigned} onPageChange={setPage} />
    </div>
  );
}

function AssignmentCoverageSchools({ schools, programId }: {
  schools: Array<{ code: string; name: string }>;
  programId: number;
}) {
  if (schools.length === 0) return null;
  return <section aria-labelledby="assignment-coverage-heading" className="space-y-3 rounded-md border border-border bg-bg-card p-4">
    <div>
      <h3 id="assignment-coverage-heading" className="text-sm font-semibold text-text-primary">School Assignment Coverage</h3>
      <p className="text-xs text-text-muted">Open a School to review coverage and manage current-year Mappings when permitted.</p>
    </div>
    <div className="flex flex-wrap gap-2">
      {schools.map((school) => <Link
        key={school.code}
        aria-label={`Open Assignment Coverage for ${school.name}`}
        className="inline-flex min-h-11 items-center rounded-lg border border-border bg-bg px-3 py-2 text-sm font-semibold text-text-primary hover:bg-hover-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
        href={`/school/${school.code}?${new URLSearchParams({
          tab: "holistic_mentorship",
          program_id: String(programId),
          source: "progress",
        })}`}
      >
        <span>{school.name}</span>
        <span className="ml-2 font-mono text-xs text-text-muted">{school.code}</span>
      </Link>)}
    </div>
  </section>;
}

function ProgressIntro({ academicYear, exporting, exportError, onExport }: {
  academicYear: string;
  exporting: boolean;
  exportError: string;
  onExport: () => Promise<void>;
}) {
  return <>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="text-lg font-semibold text-text-primary">Students &amp; Progress</h2>
        <p className="text-sm text-text-muted">Shows assigned Mentees by default. Choose Unassigned in the Progress
          filter to list eligible Students without a Mentor (current year only). Mapping and Notes are read-only
          for Admins.</p>
      </div>
      <Button type="button" onClick={() => void onExport()} disabled={exporting}>
        <Download aria-hidden="true" className="h-4 w-4" /> {exporting ? "Exporting..." : "Export CSV"}
      </Button>
    </div>
    {academicYear !== CURRENT_ACADEMIC_YEAR && <div
      className="flex items-start gap-3 rounded-md bg-info-bg p-3 text-sm text-text-secondary">
      <History aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-text-muted" />
      <p><strong className="text-text-primary">Viewing {academicYear}.</strong> This view shows Students
        who had a Mapping during that Academic Year. Earlier academic years are read-only. Eligible and
        Unassigned counts aren&apos;t available for earlier years because LMS keeps no trustworthy record of
        historical eligibility.</p>
    </div>}
    {exportError && <p role="alert" className="text-sm text-danger">{exportError}</p>}
  </>;
}

function refreshedLabel(refreshedAt: string) {
  if (!refreshedAt) return "Not refreshed";
  return <>Last refreshed <span className="font-mono">{new Date(refreshedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</span></>;
}

type CountCard = [label: string, value: number | string, accent: string];

const SM_COUNT_COLUMNS: Record<number, string> = { 3: "sm:grid-cols-3", 4: "sm:grid-cols-4", 5: "sm:grid-cols-5" };

function coverageCountCards(shown: HolisticProgressCoverage | null): CountCard[] {
  if (!shown) {
    return [["Eligible Students", "—", ""], ["Assigned", "—", ""], ["Unassigned", "—", ""]];
  }
  return [
    ["Eligible Students", shown.eligible, ""],
    ["Assigned", shown.assigned, ""],
    ["Unassigned", shown.unassigned, ""],
  ];
}

function ProgressCounts({ counts, coverage, mentorSelected, currentYear }: {
  counts: Payload["counts"];
  coverage: HolisticProgressCoverage | null;
  mentorSelected: boolean;
  currentYear: boolean;
}) {
  // Blank at once on a Mentor change instead of showing the previous coverage while loading.
  const shown = mentorSelected ? null : coverage;
  const progress: CountCard[] = [
    ["Pending", counts.pending, "border-t-[3px] border-t-warning-border"],
    ["Completed", counts.completed, "border-t-[3px] border-t-success"],
    ["Skipped", counts.skipped, "border-t-[3px] border-t-info"],
  ];
  if (counts.noActivePhase > 0) progress.push(["No active phase", counts.noActivePhase, ""]);
  if (!currentYear) return <CountGroup label="Progress" cards={[["Assigned", counts.total, ""], ...progress]} />;
  return <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,4fr)]">
    <CountGroup label="Coverage" cards={coverageCountCards(shown)} />
    <CountGroup label="Progress" cards={progress} />
  </div>;
}

function CountGroup({ label, cards }: { label: string; cards: CountCard[] }) {
  const id = `holistic-progress-${label.toLowerCase()}-counts`;
  const oddLast = cards.length % 2 === 1 ? "last:col-span-2 sm:last:col-span-1" : "";
  return <section aria-labelledby={id} className="min-w-0 space-y-2">
    <h3 id={id} className="text-xs font-semibold text-text-secondary">{label}</h3>
    <ul className={`grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border ${SM_COUNT_COLUMNS[cards.length]}`}>
      {cards.map(([cardLabel, value, accent]) => <li key={cardLabel} className={`bg-bg-card px-4 py-3 ${oddLast} ${accent}`}>
        <p className="text-[10px] font-extrabold uppercase tracking-wide text-text-muted">{cardLabel}</p>
        <p className="mt-1 font-mono text-2xl font-extrabold text-text-primary">{value}</p>
      </li>)}
    </ul>
  </section>;
}

const FILTER_LABEL = "block min-w-0 text-[11px] font-extrabold uppercase tracking-wide text-text-muted";
const FILTER_CONTROL = "mt-1 min-h-11 w-full rounded-md border border-border bg-bg px-3 text-sm font-normal normal-case tracking-normal text-text-primary";

function ProgressFilterPanel({ filters, options, onChange, currentYear }: {
  filters: ProgressFilters;
  options: Options;
  onChange: (name: ProgressFilterName) => FilterChangeHandler;
  currentYear: boolean;
}) {
  return <div className="grid grid-cols-[minmax(0,1fr)] gap-3 border-y border-border py-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
    <label className={FILTER_LABEL}>
      School
      <select aria-label="Filter by School" className={FILTER_CONTROL} value={filters.school} onChange={onChange("school")}>
        <option value="">All Schools</option>
        {options.schools.map((item) => <option key={item.code} value={item.code}>{item.name}</option>)}
      </select>
    </label>
    <label className={FILTER_LABEL}>
      Grade
      <select aria-label="Filter by Grade" className={FILTER_CONTROL} value={filters.grade} onChange={onChange("grade")}>
        <option value="">All Grades</option><option value="11">Grade 11</option><option value="12">Grade 12</option>
      </select>
    </label>
    <label className={FILTER_LABEL}>
      Phase
      <select aria-label="Phase lens" className={FILTER_CONTROL} value={filters.phase} onChange={onChange("phase")}>
        <option value="">Active Phase for each Grade</option>
        {options.phases.map((item) => <option key={item.id} value={item.id}>
          {item.state === "archived"
            ? `Phase ${item.number} (archived): ${item.title} (Grade ${item.grade})`
            : `Phase ${item.number}: ${item.title} (Grade ${item.grade})`}
        </option>)}
      </select>
    </label>
    <label className={FILTER_LABEL}>
      Mentor
      <select aria-label="Filter by Mentor" className={FILTER_CONTROL} value={filters.mentor} onChange={onChange("mentor")}>
        <option value="">All Mentors</option>
        {options.mentors.map((item) => <option key={item.userId} value={item.userId}>{item.name}</option>)}
      </select>
    </label>
    <label className={FILTER_LABEL}>
      Progress
      <select aria-label="Filter by Progress" className={FILTER_CONTROL} value={filters.progress} onChange={onChange("progress")}>
        <option value="">All Assigned</option><option value="pending">Pending</option><option value="completed">Completed</option>
        <option value="skipped">Skipped</option><option value="no_active_phase">No active phase</option>
        {currentYear && <option value="unassigned" disabled={filters.mentor !== ""}>Unassigned</option>}
      </select>
    </label>
    <label className={FILTER_LABEL}>
      Student
      <input aria-label="Search Students" className={FILTER_CONTROL} value={filters.search}
        onChange={onChange("search")} placeholder="Name or Student ID" />
    </label>
  </div>;
}

const SORTABLE_COLUMNS: Array<[string, string]> = [["student_name", "Student"], ["school", "School"], ["grade", "Grade"]];

function ariaSortDirection(active: boolean, direction: string): "ascending" | "descending" | undefined {
  if (!active) return undefined;
  return direction === "desc" ? "descending" : "ascending";
}

function SortableColumnHeader({
  columnKey,
  label,
  active,
  direction,
  onSort,
}: {
  columnKey: string;
  label: string;
  active: boolean;
  direction: string;
  onSort: (key: string) => void;
}) {
  const descending = active && direction === "desc";
  return <th className="px-3 py-3" aria-sort={ariaSortDirection(active, direction)}>
    <button type="button" className="inline-flex min-h-9 items-center gap-1 uppercase focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
      onClick={() => onSort(columnKey)}>
      {label}
      {descending
        ? <ArrowDown aria-hidden="true" className="h-3.5 w-3.5" />
        : <ArrowUp aria-hidden="true" className={`h-3.5 w-3.5 ${active ? "" : "opacity-30"}`} />}
    </button>
  </th>;
}

function ProgressResults({
  rows,
  loading,
  academicYear,
  programId,
  hasMappings,
  filtered,
  sort,
  direction,
  onSort,
  onClearFilters,
  showStudentLinks,
  unassigned,
}: {
  rows: Row[];
  loading: boolean;
  academicYear: string;
  programId: number;
  hasMappings: boolean;
  filtered: boolean;
  sort: string;
  direction: string;
  onSort: (key: string) => void;
  onClearFilters: (progress: string) => void;
  showStudentLinks: boolean;
  unassigned: boolean;
}) {
  if (!loading && rows.length === 0) {
    return <ProgressEmptyState hasMappings={hasMappings} filtered={filtered} unassigned={unassigned}
      onClearFilters={onClearFilters} />;
  }
  return <div role="region" aria-label="Student progress table" tabIndex={0}
    className="w-full min-w-0 max-w-full overflow-x-auto border-y border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset">
    <table aria-busy={loading} aria-label="Student progress results" className="w-full min-w-[1100px] text-left text-sm">
      <thead className="bg-bg-card-alt text-xs uppercase text-text-muted"><tr>
        {SORTABLE_COLUMNS.map(([key, label]) => (
          <SortableColumnHeader
            key={key}
            columnKey={key}
            label={label}
            active={sort === key}
            direction={direction}
            onSort={onSort}
          />
        ))}
        <th className="px-3 py-3">Mentor</th><th className="px-3 py-3">Phase</th>
        <th className="px-3 py-3">Progress</th><th className="px-3 py-3">Completed on</th>
        <th className="relative px-3 py-3"><span className="sr-only">Actions</span></th>
      </tr></thead>
      <tbody className="divide-y divide-border">
        <ProgressRows
          rows={rows}
          loading={loading}
          academicYear={academicYear}
          programId={programId}
          showStudentLinks={showStudentLinks}
          unassigned={unassigned}
        />
      </tbody>
    </table>
  </div>;
}

function ProgressEmptyState({ hasMappings, filtered, unassigned, onClearFilters }: {
  hasMappings: boolean;
  filtered: boolean;
  unassigned: boolean;
  onClearFilters: (progress: string) => void;
}) {
  const noMappings = !hasMappings && !filtered;
  const Icon = noMappings ? Users : SearchX;
  if (unassigned) {
    return <div className="flex min-h-64 flex-col items-center justify-center gap-3 border-y border-border p-8 text-center">
      <SearchX aria-hidden="true" className="h-8 w-8 text-text-muted" />
      <p className="text-base font-semibold text-text-primary">No Unassigned Students match these filters.</p>
      <p className="text-sm text-text-muted">Change or clear a filter to see more Unassigned Students.</p>
      <Button type="button" variant="secondary" onClick={() => onClearFilters("unassigned")}>Clear filters</Button>
    </div>;
  }
  return <div className="flex min-h-64 flex-col items-center justify-center gap-3 border-y border-border p-8 text-center">
    <Icon aria-hidden="true" className="h-8 w-8 text-text-muted" />
    <p className="text-base font-semibold text-text-primary">
      {noMappings ? "No assigned Students exist for this Academic Year." : "No assigned Students match these filters."}
    </p>
    <p className="text-sm text-text-muted">
      {noMappings
        ? "Students appear here after Teachers assign them from their School workspace."
        : "Change or clear a filter to see more assigned Mentees."}
    </p>
    {!noMappings && <Button type="button" variant="secondary" onClick={() => onClearFilters("")}>Clear filters</Button>}
  </div>;
}

function ProgressRows({ rows, loading, academicYear, programId, showStudentLinks, unassigned }: {
  rows: Row[];
  loading: boolean;
  academicYear: string;
  programId: number;
  showStudentLinks: boolean;
  unassigned: boolean;
}) {
  if (loading && rows.length === 0) {
    return <tr><td colSpan={8} className="px-3 py-12 text-center text-text-muted"><span role="status">
      {unassigned ? "Loading Unassigned Students..." : "Loading assigned Students..."}
    </span></td></tr>;
  }
  // One Student can be Unassigned at two Schools, so keys include the School.
  return rows.map((row) => row.progress === "unassigned"
    ? <UnassignedProgressRow
      key={`${row.schoolCode}:${row.studentId}`}
      row={row}
      academicYear={academicYear}
      programId={programId}
      showStudentLinks={showStudentLinks}
    />
    : <ProgressRow
      key={`${row.schoolCode}:${row.studentId}`}
      row={row}
      academicYear={academicYear}
      programId={programId}
      showStudentLinks={showStudentLinks}
    />);
}

const OPEN_STUDENT_LINK = "inline-flex min-h-11 shrink-0 items-center justify-center whitespace-nowrap rounded-lg border border-border bg-bg-card px-3 py-1.5 text-xs font-medium text-text-primary shadow-sm hover:bg-hover-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50";

function studentPhaseHref(row: Row, phaseId: number, academicYear: string, programId: number) {
  return `/holistic-mentorship/students/${row.studentId}/phases/${phaseId}?${new URLSearchParams({
    school_code: row.schoolCode,
    academic_year: academicYear,
    program_id: String(programId),
    source: "progress",
  })}`;
}

function StudentCells({ row }: { row: Row }) {
  return <>
    <td className="px-3 py-3"><p className="font-semibold text-text-primary">{row.studentName}</p><p className="font-mono text-xs text-text-muted">{row.externalStudentId || "No external ID"}</p></td>
    <td className="px-3 py-3"><p className="font-semibold text-text-primary">{row.schoolName}</p><p className="font-mono text-xs text-text-muted">{row.schoolCode}</p></td>
    <td className="px-3 py-3 font-mono">{row.grade}</td>
  </>;
}

// Read-only: no assign or edit controls on Students & Progress.
function UnassignedProgressRow({ row, academicYear, programId, showStudentLinks }: {
  row: HolisticUnassignedProgressRow;
  academicYear: string;
  programId: number;
  showStudentLinks: boolean;
}) {
  return <tr className="hover:bg-hover-bg/50">
    <StudentCells row={row} />
    <td className="px-3 py-3 text-text-muted">—</td>
    <td className="px-3 py-3 text-text-muted">—</td>
    <td className="px-3 py-3"><ProgressBadge progress={row.progress} /></td>
    <td className="px-3 py-3 text-text-muted">—</td>
    <td className="px-3 py-3">{showStudentLinks && <div className="flex items-center justify-end">
      {row.activePhaseId ? <Link aria-label={`Open ${row.studentName}`} className={OPEN_STUDENT_LINK}
        href={studentPhaseHref(row, row.activePhaseId, academicYear, programId)}>
        Open Student
      </Link> : <Button type="button" variant="secondary" className="text-xs" disabled title="No active Phase">Open Student</Button>}
    </div>}</td>
  </tr>;
}

function ProgressRow({ row, academicYear, programId, showStudentLinks }: {
  row: HolisticAssignedProgressRow;
  academicYear: string;
  programId: number;
  showStudentLinks: boolean;
}) {
  return <tr className="hover:bg-hover-bg/50">
    <StudentCells row={row} />
    <td className="px-3 py-3"><p className="font-semibold text-text-primary">{row.mentorName}</p><p className="text-xs text-text-muted">{row.mentorEmail || "No email"}</p></td>
    <td className="px-3 py-3"><PhaseCell row={row} /></td>
    <td className="px-3 py-3"><ProgressBadge progress={row.progress} /></td>
    <td className="px-3 py-3 font-mono"><CompletionTime value={row.completedAt} /></td>
    <td className="px-3 py-3">{showStudentLinks && <ProgressActions
      row={row}
      academicYear={academicYear}
      programId={programId}
    />}</td>
  </tr>;
}

function PhaseCell({ row }: { row: HolisticAssignedProgressRow }) {
  if (row.phaseNumber === null) return <p className="font-semibold text-text-primary">No active phase</p>;
  const phaseLabel = row.phaseState === "archived"
    ? `Phase ${row.phaseNumber} (archived)`
    : `Phase ${row.phaseNumber}`;
  return <>
    <p className="font-semibold text-text-primary">{phaseLabel}: {row.phaseTitle}</p>
    <p className={`text-[11px] font-bold ${row.phaseState === "active" ? "text-accent" : "text-text-muted"}`}>
      {row.phaseState ? `${row.phaseState[0].toUpperCase()}${row.phaseState.slice(1)}` : ""}
    </p>
  </>;
}

const PROGRESS_LABELS: Record<string, string> = {
  completed: "Completed", pending: "Pending", skipped: "Skipped", no_active_phase: "No active phase",
  unassigned: "Unassigned",
};

function ProgressBadge({ progress }: { progress: Row["progress"] }) {
  const variant = progress === "completed" ? "success"
    : progress === "pending" ? "warning"
    : progress === "skipped" ? "info" : "default";
  return <Badge variant={variant}>{PROGRESS_LABELS[progress] ?? progress.replaceAll("_", " ")}</Badge>;
}

function CompletionTime({ value }: { value: string | null }) {
  if (!value) return <span className="text-text-muted">-</span>;
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" }).format(new Date(value));
}

function ProgressActions({ row, academicYear, programId }: {
  row: HolisticAssignedProgressRow;
  academicYear: string;
  programId: number;
}) {
  const openable = row.phaseId && row.phaseState !== "locked";
  return <div className="flex items-center justify-end">
    {openable ? <Link aria-label={`Open ${row.studentName}`} className={OPEN_STUDENT_LINK}
      href={studentPhaseHref(row, row.phaseId!, academicYear, programId)}>
      Open Student
    </Link> : <Button type="button" variant="secondary" className="text-xs" disabled title="Phase is locked">Open Student</Button>}
  </div>;
}

function ProgressPagination({ page, totalPages, rowCount, total, unassigned, onPageChange }: {
  page: number;
  totalPages: number;
  rowCount: number;
  total: number;
  unassigned: boolean;
  onPageChange: React.Dispatch<React.SetStateAction<number>>;
}) {
  const start = rowCount > 0 ? (page - 1) * 50 + 1 : 0;
  const end = rowCount > 0 ? start + rowCount - 1 : 0;
  return <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
    <span className="text-text-muted">
      Showing <span className="font-mono">{start}–{end}</span> of <span className="font-mono">{total}</span> {unassigned ? "Unassigned Students" : "assigned Mentees"}
    </span>
    <div className="flex items-center gap-2">
      <Button className="min-w-11" variant="icon" aria-label="Previous page" disabled={page <= 1}
        onClick={() => onPageChange((value) => value - 1)}><ChevronLeft aria-hidden="true" className="h-4 w-4" /></Button>
      <span aria-label={`Page ${page} of ${totalPages}`} className="font-mono text-xs text-text-secondary">{page} / {totalPages}</span>
      <Button className="min-w-11" variant="icon" aria-label="Next page" disabled={page >= totalPages}
        onClick={() => onPageChange((value) => value + 1)}><ChevronRight aria-hidden="true" className="h-4 w-4" /></Button>
    </div>
  </div>;
}
