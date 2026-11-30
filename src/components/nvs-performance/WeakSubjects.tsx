"use client";

// Subjects weak again and again on the NVS Performance tab's All year view
// (#553, PF-G1–PF-G3, PF-G5): a row per subject of each Paper Series,
// grouped by Grade · Paper (shown once per group; the series with the most
// weak subjects first; subjects in paper order), a cell per month (the
// School average, red under 20% on the rounded value, "—" when not held) and
// the Last 3 sittings verdict. Opens on Weak again and again, with All
// subjects one click away; Subject and Paper filters; 10 rows, then
// "Show all". Its own Compare (PF-G4, #598) adds the All JNVs / JNVs in our
// region figure under each cell; it never changes what counts as weak. The
// shared sort works inside groups. "Download subjects" saves every row on
// screen (view, filters and sort; not only the first 10) as one sheet.
// Every number and tag comes from the rules module; this component only
// formats.
import { useId, useState } from "react";

import CompareControl, { type CompareKey } from "@/components/nvs-performance/CompareControl";
import SheetsDownload from "@/components/nvs-performance/SheetsDownload";
import SortableTable, { sortedBy, useTableSort, type SortableColumn } from "@/components/nvs-performance/SortableTable";
import { Button, Card, Select } from "@/components/ui";
import {
  NO_WEAK_SUBJECT_FILTERS,
  percentText,
  shortMonthName,
  weakSubjectComparison,
  weakSubjectCounts,
  weakSubjectFilterOptions,
  weakSubjects,
  weakSubjectSheet,
  weakSubjectsShown,
  weakSubjectVerdict,
  type NvsGradeFilter,
  type NvsSheet,
  type NvsWeakSubjectCell,
  type NvsWeakSubjectFilters,
  type NvsWeakSubjectRow,
  type NvsWeakSubjectView,
} from "@/lib/nvs-performance-rules";
import type { NvsComparisonScope, NvsPerformanceResponse } from "@/types/nvs-performance";

const VIEWS: { value: NvsWeakSubjectView; label: string }[] = [
  { value: "weak", label: "Weak again and again" },
  { value: "all", label: "All subjects" },
];

/** Rows shown before "Show all". */
const FIRST_ROWS = 10;

const TABLE_LABEL = "Subjects weak again and again";

/** A ticked comparison group's figures (row key → one per cell); null = "Comparison not available yet". */
interface GroupFigures {
  key: "allJnvs" | "region";
  figures: Map<string, (number | null)[]> | null;
}

/** The comparison groups Subjects weak again and again offers, and how a cell names them. */
const GROUPS: { key: GroupFigures["key"]; scope: NvsComparisonScope; label: string; short: string }[] = [
  { key: "allJnvs", scope: "all", label: "All JNVs", short: "All JNVs" },
  { key: "region", scope: "region", label: "JNVs in our region", short: "Region" },
];

const groupNamed = (key: GroupFigures["key"]) => GROUPS.find((group) => group.key === key)!;

function Cell({ row, index, groups }: { row: NvsWeakSubjectRow; index: number; groups: GroupFigures[] }) {
  const cell: NvsWeakSubjectCell = row.cells[index];
  const school = <span className={cell.under20 ? "font-semibold text-danger" : undefined}>{percentText(cell.score)}</span>;
  // Group figures sit under cells the School has a figure in; they never colour the cell.
  const shown = cell.score == null ? [] : groups.filter((group) => group.figures != null);
  if (shown.length === 0) return school;
  return (
    <>
      {school}
      {shown.map((group) => (
        <span key={group.key} className="block text-xs text-text-muted">
          {`${groupNamed(group.key).short} ${percentText(group.figures!.get(row.key)?.[index] ?? null)}`}
        </span>
      ))}
    </>
  );
}

function Verdict({ row }: { row: NvsWeakSubjectRow }) {
  return <span className={row.weak ? "font-semibold text-danger" : "text-text-secondary"}>{weakSubjectVerdict(row)}</span>;
}

const groupOf = (row: NvsWeakSubjectRow) => row.seriesKey;

function columnsFor(months: string[], firstOfGroup: ReadonlySet<string>, groups: GroupFigures[]): SortableColumn<NvsWeakSubjectRow>[] {
  return [
    {
      key: "paper",
      header: "Grade · Paper",
      rowHeader: true,
      sortValue: (row) => row.seriesLabel,
      // Shown once, on the group's first row.
      cell: (row) => (firstOfGroup.has(row.key) ? row.seriesLabel : null),
      className: "whitespace-nowrap",
    },
    { key: "subject", header: "Subject", rowHeader: true, sortValue: (row) => row.subject, cell: (row) => row.subject },
    ...months.map(
      (month, index): SortableColumn<NvsWeakSubjectRow> => ({
        key: `month-${month}`,
        header: shortMonthName(month),
        sortValue: (row) => row.cells[index].score,
        cell: (row) => <Cell row={row} index={index} groups={groups} />,
      }),
    ),
    {
      key: "last3",
      header: "Last 3 sittings",
      // More sittings under 20% first; Not enough sittings last.
      sortValue: (row) => (row.enoughSittings ? row.under20Months.length : null),
      cell: (row) => <Verdict row={row} />,
      className: "font-sans",
    },
  ];
}

function WeakSubjectCard({ row, months, groups }: { row: NvsWeakSubjectRow; months: string[]; groups: GroupFigures[] }) {
  return (
    <>
      <div className="text-sm font-medium text-text-primary">
        {row.subject} <span className="font-normal text-text-muted">· {row.seriesLabel}</span>
      </div>
      <dl className="grid grid-cols-3 gap-x-3 gap-y-1 text-xs text-text-secondary">
        {months.map((month, index) => (
          <div key={month} className="flex justify-between gap-2">
            <dt>{shortMonthName(month)}</dt>
            <dd className="font-mono text-text-primary">
              <Cell row={row} index={index} groups={groups} />
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-xs">
        <Verdict row={row} />
      </p>
    </>
  );
}

/** One view's table: its sort, the first 10 rows then "Show all", and the download of every row in the order shown. */
function WeakSubjectsTable({
  months,
  rows,
  groups,
  viewName,
  onDownload,
}: {
  months: string[];
  rows: NvsWeakSubjectRow[];
  groups: GroupFigures[];
  viewName: string;
  onDownload: (sheets: NvsSheet[], viewName: string) => Promise<void>;
}) {
  const { sort, onSort } = useTableSort();
  const [showAll, setShowAll] = useState(false);
  // The group label shows on each group's first row in the order shown; the columns read it when they render.
  const firstOfGroup = new Set<string>();
  const columns = columnsFor(months, firstOfGroup, groups);
  const sorted = sortedBy(rows, columns, sort, groupOf);
  const visible = showAll ? sorted : sorted.slice(0, FIRST_ROWS);
  const seen = new Set<string>();
  for (const row of visible) {
    if (!seen.has(row.seriesKey)) firstOfGroup.add(row.key);
    seen.add(row.seriesKey);
  }

  return (
    <div className="space-y-3">
      <SheetsDownload
        label="Download subjects"
        sheetNames={[TABLE_LABEL]}
        onDownload={() => onDownload([weakSubjectSheet(months, sorted)], viewName)}
      />
      <SortableTable
        label={TABLE_LABEL}
        columns={columns}
        rows={visible}
        rowKey={(row) => row.key}
        sort={sort}
        onSort={onSort}
        groupOf={groupOf}
        card={(row) => <WeakSubjectCard row={row} months={months} groups={groups} />}
        howToRead={
          <>
            <p>One row per subject of each paper (Physics on JEE and Physics on NEET are separate rows), grouped by grade and paper. The paper with the most weak subjects comes first; subjects are in the order of the paper.</p>
            <p>Each month is that month&apos;s sitting of the paper: the school&apos;s average score in the subject. Red when under 20% (as shown, rounded). &quot;—&quot;: the paper wasn&apos;t held that month, or nobody here sat it.</p>
            <p><strong>Last 3 sittings</strong>: the months, of the paper&apos;s last 3 sittings with results, the subject was under 20%. A subject is weak again and again when that is 2 or 3 of them. &quot;Not enough sittings&quot;: the paper has had fewer than 3 sittings with results.</p>
            <p>Compare adds the average of all JNVs, or of the JNVs in our region, on the same paper and subject under each month. It never changes which subjects count as weak.</p>
            <p>Click a column heading to sort inside each paper: high to low first, then low to high.</p>
          </>
        }
      />
      {!showAll && sorted.length > FIRST_ROWS && (
        <Button variant="secondary" onClick={() => setShowAll(true)}>
          {`Show all (${sorted.length})`}
        </Button>
      )}
    </div>
  );
}

function Filters({
  rows,
  filters,
  onChange,
}: {
  rows: NvsWeakSubjectRow[];
  filters: NvsWeakSubjectFilters;
  onChange: (filters: NvsWeakSubjectFilters) => void;
}) {
  const options = weakSubjectFilterOptions(rows);
  const id = useId();
  const labelClass = "block text-xs font-medium text-text-secondary";
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <div className="space-y-1">
        <label htmlFor={`${id}-subject`} className={labelClass}>
          Subject
        </label>
        <Select id={`${id}-subject`} value={filters.subject} onChange={(event) => onChange({ ...filters, subject: event.target.value })}>
          <option value="all">All</option>
          {options.subjects.map((subject) => (
            <option key={subject} value={subject}>
              {subject}
            </option>
          ))}
        </Select>
      </div>
      <div className="space-y-1">
        <label htmlFor={`${id}-paper`} className={labelClass}>
          Paper
        </label>
        <Select id={`${id}-paper`} value={filters.seriesKey} onChange={(event) => onChange({ ...filters, seriesKey: event.target.value })}>
          <option value="all">All</option>
          {options.papers.map((option) => (
            <option key={option.key} value={option.key}>
              {option.label}
            </option>
          ))}
        </Select>
      </div>
    </div>
  );
}

/** A filter whose choice is no longer offered (after a Grade change) is off. */
function effectiveFilters(rows: NvsWeakSubjectRow[], filters: NvsWeakSubjectFilters): NvsWeakSubjectFilters {
  const options = weakSubjectFilterOptions(rows);
  return {
    subject: filters.subject === "all" || options.subjects.includes(filters.subject) ? filters.subject : "all",
    seriesKey: filters.seriesKey === "all" || options.papers.some((option) => option.key === filters.seriesKey) ? filters.seriesKey : "all",
  };
}

export default function WeakSubjects({
  data,
  grade,
  onDownload,
}: {
  data: Pick<NvsPerformanceResponse, "papers" | "results" | "comparisons" | "region">;
  grade: NvsGradeFilter;
  /** Saves the sheets of the view named; rejects when the file cannot be made. */
  onDownload: (sheets: NvsSheet[], viewName: string) => Promise<void>;
}) {
  const [view, setView] = useState<NvsWeakSubjectView>("weak");
  const [compare, setCompare] = useState<ReadonlySet<CompareKey>>(() => new Set());
  const [chosen, setChosen] = useState<NvsWeakSubjectFilters>(NO_WEAK_SUBJECT_FILTERS);
  const { months, rows } = weakSubjects(data, grade);
  const filters = effectiveFilters(rows, chosen);
  const filtered = filters.subject !== "all" || filters.seriesKey !== "all";
  const counts = weakSubjectCounts(rows);
  const shown = weakSubjectsShown(rows, view, filters);
  const groups: GroupFigures[] = GROUPS.filter((group) => compare.has(group.key)).map((group) => ({
    key: group.key,
    figures: weakSubjectComparison(data, rows, group.scope),
  }));
  const headingId = useId();

  return (
    <Card role="region" aria-labelledby={headingId} elevation="sm" className="space-y-3 p-4">
      <h3 id={headingId} className="text-sm font-bold text-text-primary">
        Subjects weak again and again
      </h3>
      <div role="group" aria-label="Subjects list" className="inline-flex flex-wrap gap-1">
        {VIEWS.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={view === option.value}
            onClick={() => setView(option.value)}
            className={`min-h-[44px] rounded-md border px-3 text-xs font-bold transition-colors ${
              view === option.value
                ? "border-accent bg-accent text-text-on-accent"
                : "border-border text-text-secondary hover:bg-hover-bg hover:text-text-primary"
            }`}
          >
            {option.label} ({counts[option.value]})
          </button>
        ))}
      </div>
      <p className="text-sm text-text-secondary">
        Weak again and again: under 20% in at least 2 of the paper&apos;s last 3 sittings with results.
      </p>

      <Filters rows={rows} filters={filters} onChange={setChosen} />
      <CompareControl value={compare} onChange={setCompare} options={GROUPS.map((group) => group.key)} label="Compare subjects" />
      {groups
        .filter((group) => group.figures == null)
        .map((group) => (
          <p key={group.key} className="text-sm text-text-muted">
            {`${groupNamed(group.key).label}: Comparison not available yet`}
          </p>
        ))}
      {filtered && (
        <div className="flex flex-wrap items-center gap-3 text-sm text-text-secondary">
          <span>{`Showing ${shown.length} of ${counts[view]}`}</span>
          <Button variant="secondary" onClick={() => setChosen(NO_WEAK_SUBJECT_FILTERS)}>
            Clear
          </Button>
        </div>
      )}

      {shown.length === 0 ? (
        <p className="py-4 text-center text-sm text-text-muted">
          {view === "weak" ? "No subject is weak again and again." : "No subjects in this list."}
        </p>
      ) : (
        <WeakSubjectsTable
          // Each view opens in its own order, 10 rows.
          key={view}
          months={months}
          rows={shown}
          groups={groups}
          viewName={VIEWS.find((option) => option.value === view)!.label}
          onDownload={onDownload}
        />
      )}
    </Card>
  );
}
