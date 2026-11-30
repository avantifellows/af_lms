"use client";

// Students over the year on the NVS Performance tab's All year view (#553,
// PF-H1–PF-H5): a row per student per Paper Series they attempted,
// with Grade · Exam, Paper, Direction, a cell per month (newest first: the
// score, red when Struggled; "—" held but not attempted; blank when not held
// or before the student joined) and Follow-up. Opens on Struggling, with
// Declining, Improving and All students one click away (counts on the
// buttons); Struggling rows are highlighted. Exam preparing for and Paper
// filters and a name / ID search; 25 rows, then "Show all"; the shared sort.
// A student's name opens, in place, that Paper Series' subject rows sitting
// by sitting (red below that sitting's class average); opening never
// reorders the list. "Download students" saves the rows on screen (view,
// filters, search and sort; every row) as Students and Students + subjects.
// The Student report column opens the report on that row's Paper Series
// (PF-H1, PF-I1); the tab keeps this list as it was for "← Back".
// Every number and tag comes from the rules module; this component only
// formats.
import { Fragment, useId, useMemo, useState, type ReactNode } from "react";

import SheetsDownload from "@/components/nvs-performance/SheetsDownload";
import SortableTable, { sortedBy, useTableSort, type SortableColumn } from "@/components/nvs-performance/SortableTable";
import { Badge, Button, Card, Input, Select } from "@/components/ui";
import {
  directionText,
  NO_YEAR_STUDENT_FILTERS,
  shortMonthName,
  struggledInText,
  studentGradeExamText,
  yearCellText,
  yearStudentCounts,
  YEAR_STUDENT_SHEET_NAMES,
  yearStudentFilterOptions,
  yearStudents,
  yearStudentSheets,
  yearStudentsShown,
  yearStudentSubjectRows,
  type NvsGradeFilter,
  type NvsSheet,
  type NvsYearStudentCell,
  type NvsYearStudentFilters,
  type NvsYearStudentRow,
  type NvsYearStudentSubjectCell,
  type NvsYearStudentSubjectRow,
  type NvsYearStudentView,
} from "@/lib/nvs-performance-rules";
import type { NvsPerformanceResponse } from "@/types/nvs-performance";

const VIEWS: { value: NvsYearStudentView; label: string }[] = [
  { value: "struggling", label: "Struggling" },
  { value: "declining", label: "Declining" },
  { value: "improving", label: "Improving" },
  { value: "all", label: "All students" },
];

/** Rows shown before "Show all". */
const FIRST_ROWS = 25;

const TABLE_LABEL = "Students over the year";

function Cell({ cell }: { cell: NvsYearStudentCell }) {
  if (cell.state === "blank") return null;
  return <span className={cell.struggled ? "font-semibold text-danger" : undefined}>{yearCellText(cell)}</span>;
}

function SubjectCell({ cell }: { cell: NvsYearStudentSubjectCell }) {
  if (cell.state === "blank") return null;
  return <span className={cell.belowClassAverage ? "font-semibold text-danger" : undefined}>{yearCellText(cell)}</span>;
}

/** An open / closed toggle around a student's name. */
function Toggle({ open, onClick, children }: { open: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-expanded={open} onClick={onClick} className="inline-flex items-start gap-1 text-left hover:text-accent">
      <span aria-hidden="true" className="w-3 shrink-0 text-text-muted">
        {open ? "▾" : "▸"}
      </span>
      <span>{children}</span>
    </button>
  );
}

function FollowUp({ row }: { row: NvsYearStudentRow }) {
  const struggledIn = struggledInText(row);
  if (!row.struggling && struggledIn == null) return null;
  return (
    <span className="flex flex-wrap items-center gap-1 font-sans">
      {row.struggling && <Badge variant="danger">Struggling</Badge>}
      {struggledIn != null && <span className="text-xs text-text-secondary">{struggledIn}</span>}
    </span>
  );
}

function StudentName({ row }: { row: NvsYearStudentRow }) {
  return (
    <>
      <span className="block">{row.name}</span>
      <span className="block font-mono text-xs font-normal text-text-muted">{row.studentId ?? "—"}</span>
    </>
  );
}

/** Opens the Student report on a row's Paper Series. */
export type OpenStudentReport = (userId: string, seriesKey: string) => void;

function ReportButton({ row, onOpenReport }: { row: NvsYearStudentRow; onOpenReport: OpenStudentReport }) {
  return (
    <button
      type="button"
      aria-label={`Open report: ${row.name}, ${row.seriesLabel}`}
      onClick={() => onOpenReport(row.userId, row.seriesKey)}
      className="min-h-[44px] whitespace-nowrap font-sans text-xs font-bold text-accent hover:underline"
    >
      Open report
    </button>
  );
}

function columnsFor(
  months: string[],
  studentCell: (row: NvsYearStudentRow) => ReactNode,
  onOpenReport: OpenStudentReport,
): SortableColumn<NvsYearStudentRow>[] {
  return [
    { key: "student", header: "Student", rowHeader: true, sortValue: (row) => row.name, cell: studentCell },
    { key: "gradeExam", header: "Grade · Exam", sortValue: studentGradeExamText, cell: studentGradeExamText, className: "font-sans" },
    { key: "paper", header: "Paper", sortValue: (row) => row.seriesLabel, cell: (row) => row.seriesLabel, className: "font-sans" },
    {
      key: "direction",
      header: "Direction",
      sortValue: (row) => directionText(row.direction),
      cell: (row) => directionText(row.direction),
      className: "font-sans whitespace-nowrap",
    },
    ...months.map(
      (month, index): SortableColumn<NvsYearStudentRow> => ({
        key: `month-${month}`,
        header: shortMonthName(month),
        sortValue: (row) => row.cells[index].score,
        cell: (row) => <Cell cell={row.cells[index]} />,
      }),
    ),
    {
      key: "followUp",
      header: "Follow-up",
      // More sittings Struggled first.
      sortValue: (row) => row.struggledMonths.length,
      cell: (row) => <FollowUp row={row} />,
    },
    { key: "report", header: "Student report", cell: (row) => <ReportButton row={row} onOpenReport={onOpenReport} /> },
  ];
}

/** A subject row as a phone card: the subject and its cell per month. */
function SubjectCard({ subject, months }: { subject: NvsYearStudentSubjectRow; months: string[] }) {
  return (
    <div className="space-y-1 border-l-2 border-border pl-2">
      <div className="text-xs font-medium text-text-primary">{subject.subject}</div>
      <dl className="grid grid-cols-3 gap-x-3 gap-y-1 text-xs text-text-secondary">
        {months.map((month, index) => (
          <div key={month} className="flex justify-between gap-2">
            <dt>{shortMonthName(month)}</dt>
            <dd className="font-mono text-text-primary">
              <SubjectCell cell={subject.cells[index]} />
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function YearStudentCard({
  row,
  months,
  name,
  subjects,
  onOpenReport,
}: {
  row: NvsYearStudentRow;
  months: string[];
  name: ReactNode;
  subjects: NvsYearStudentSubjectRow[];
  onOpenReport: OpenStudentReport;
}) {
  return (
    <div className={row.struggling ? "space-y-1 border-l-4 border-danger pl-2" : "space-y-1"}>
      <div className="text-sm font-medium text-text-primary">{name}</div>
      <p className="text-xs text-text-secondary">
        {studentGradeExamText(row)} · {row.seriesLabel} · {directionText(row.direction)}
      </p>
      <dl className="grid grid-cols-3 gap-x-3 gap-y-1 text-xs text-text-secondary">
        {months.map((month, index) => (
          <div key={month} className="flex justify-between gap-2">
            <dt>{shortMonthName(month)}</dt>
            <dd className="font-mono text-text-primary">
              <Cell cell={row.cells[index]} />
            </dd>
          </div>
        ))}
      </dl>
      <FollowUp row={row} />
      <ReportButton row={row} onOpenReport={onOpenReport} />
      {subjects.length > 0 && (
        <div className="space-y-2 pt-1">
          {subjects.map((subject) => (
            <SubjectCard key={subject.subject} subject={subject} months={months} />
          ))}
        </div>
      )}
    </div>
  );
}

const toggled = (set: Set<string>, key: string) => {
  const next = new Set(set);
  if (!next.delete(key)) next.add(key);
  return next;
};

type YearData = Pick<NvsPerformanceResponse, "papers" | "results" | "students" | "enrolled">;

/**
 * One view's table: its sort, what is open, the first 25 rows then "Show
 * all", and the download of every row in the order shown.
 */
function YearStudentsTable({
  data,
  months,
  rows,
  viewName,
  onDownload,
  onOpenReport,
}: {
  data: YearData;
  months: string[];
  rows: NvsYearStudentRow[];
  viewName: string;
  onDownload: (sheets: NvsSheet[], viewName: string) => Promise<void>;
  onOpenReport: OpenStudentReport;
}) {
  const { sort, onSort } = useTableSort();
  const [showAll, setShowAll] = useState(false);
  const [openRows, setOpenRows] = useState<Set<string>>(new Set());
  // Rows with subject results to open: `<user id>|<series key>`.
  const openable = useMemo(() => {
    const seriesOf = new Map(data.papers.map((paper) => [paper.key, paper.seriesKey]));
    return new Set(data.results.filter((result) => result.subjects.length > 0).map((result) => `${result.userId}|${seriesOf.get(result.paperKey)}`));
  }, [data.papers, data.results]);
  const subjectsOf = (row: NvsYearStudentRow) => (openRows.has(row.key) ? yearStudentSubjectRows(data, row) : []);
  const studentCell = (row: NvsYearStudentRow) =>
    openable.has(row.key) ? (
      <Toggle open={openRows.has(row.key)} onClick={() => setOpenRows((current) => toggled(current, row.key))}>
        <StudentName row={row} />
      </Toggle>
    ) : (
      <StudentName row={row} />
    );
  const columns = columnsFor(months, studentCell, onOpenReport);
  const sorted = sortedBy(rows, columns, sort);
  const visible = showAll ? sorted : sorted.slice(0, FIRST_ROWS);

  const afterRow = (row: NvsYearStudentRow) =>
    subjectsOf(row).map((subject) => (
      <Fragment key={`${row.key}|${subject.subject}`}>
        <tr className="border-b border-border bg-bg-subtle">
          <th scope="row" className="py-2 pl-5 pr-3 text-left font-medium text-text-primary">
            {subject.subject}
          </th>
          {/* Grade · Exam, Paper and Direction are the student's. */}
          <td className="py-2 pr-3" />
          <td className="py-2 pr-3" />
          <td className="py-2 pr-3" />
          {subject.cells.map((cell) => (
            <td key={cell.month} className="py-2 pr-3 font-mono text-text-primary">
              <SubjectCell cell={cell} />
            </td>
          ))}
          {/* Follow-up and Student report are the student's. */}
          <td className="py-2 pr-3" />
          <td className="py-2 pr-3" />
        </tr>
      </Fragment>
    ));

  return (
    <div className="space-y-3">
      <SheetsDownload
        label="Download students"
        sheetNames={YEAR_STUDENT_SHEET_NAMES}
        onDownload={() => onDownload(yearStudentSheets(data, months, sorted), viewName)}
      />
      <SortableTable
        label={TABLE_LABEL}
        columns={columns}
        rows={visible}
        rowKey={(row) => row.key}
        sort={sort}
        onSort={onSort}
        rowClassName={(row) => (row.struggling ? "bg-danger-bg" : undefined)}
        afterRow={afterRow}
        card={(row) => <YearStudentCard row={row} months={months} name={studentCell(row)} subjects={subjectsOf(row)} onOpenReport={onOpenReport} />}
        howToRead={
          <>
            <p>One row per student per paper they sat this year. A student who sat two papers (say JEE and NEET) has a row for each.</p>
            <p>
              Each month is that month&apos;s sitting of the paper, newest first: the student&apos;s score (marks ÷ the paper&apos;s maximum marks; negative marks count), red when
              they Struggled (scored 0 or less). &quot;—&quot;: the paper was held but the student didn&apos;t attempt it. Blank: the paper wasn&apos;t held that month, or it was before the
              student joined.
            </p>
            <p>
              <strong>Direction</strong> over the student&apos;s last 3 attempted sittings of the paper: Flat when each is within 10 points of the first; else Improving when up each
              time, Declining when down each time, or Up and down. &quot;Not enough tests&quot;: fewer than 3 attempted.
            </p>
            <p>
              <strong>Follow-up</strong>: Struggling when the student Struggled in at least 2 of the paper&apos;s last 3 sittings since they joined (a sitting they didn&apos;t attempt
              doesn&apos;t count as Struggled), and the months of those sittings they Struggled.
            </p>
            <p>
              Click a student to see their subjects on the paper, sitting by sitting: the student&apos;s score on the subject, red when below that sitting&apos;s class
              average on the subject (the average of the students at this school who attempted it).
            </p>
            <p>Open report shows the student&apos;s report on that paper: every sitting since they joined, against the class.</p>
            <p>Click a column heading to sort: high to low first, then low to high.</p>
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

const EXAM_LABEL = (exam: string) => (exam === "not_set" ? "Not set" : exam);

function Filters({
  rows,
  filters,
  onChange,
}: {
  rows: NvsYearStudentRow[];
  filters: NvsYearStudentFilters;
  onChange: (filters: NvsYearStudentFilters) => void;
}) {
  const options = yearStudentFilterOptions(rows);
  const id = useId();
  const labelClass = "block text-xs font-medium text-text-secondary";
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <div className="space-y-1">
        <label htmlFor={`${id}-exam`} className={labelClass}>
          Exam preparing for
        </label>
        <Select
          id={`${id}-exam`}
          value={filters.exam}
          onChange={(event) => onChange({ ...filters, exam: event.target.value as NvsYearStudentFilters["exam"] })}
        >
          <option value="all">All</option>
          {options.exams.map((exam) => (
            <option key={exam} value={exam}>
              {EXAM_LABEL(exam)}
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
      <div className="space-y-1">
        <label htmlFor={`${id}-search`} className={labelClass}>
          Search name or student ID
        </label>
        <Input
          id={`${id}-search`}
          type="search"
          placeholder="Name or student ID"
          value={filters.search}
          onChange={(event) => onChange({ ...filters, search: event.target.value })}
        />
      </div>
    </div>
  );
}

/** A filter whose choice is no longer offered (after a Grade change) is off. */
function effectiveFilters(rows: NvsYearStudentRow[], filters: NvsYearStudentFilters): NvsYearStudentFilters {
  const options = yearStudentFilterOptions(rows);
  return {
    exam: filters.exam === "all" || options.exams.includes(filters.exam) ? filters.exam : "all",
    seriesKey: filters.seriesKey === "all" || options.papers.some((option) => option.key === filters.seriesKey) ? filters.seriesKey : "all",
    search: filters.search,
  };
}

export default function YearStudents({
  data,
  grade,
  onDownload,
  onOpenReport,
}: {
  data: YearData;
  grade: NvsGradeFilter;
  /** Saves the sheets of the view named; rejects when the file cannot be made. */
  onDownload: (sheets: NvsSheet[], viewName: string) => Promise<void>;
  onOpenReport: OpenStudentReport;
}) {
  const [view, setView] = useState<NvsYearStudentView>("struggling");
  const [chosen, setChosen] = useState<NvsYearStudentFilters>(NO_YEAR_STUDENT_FILTERS);
  const { months, rows } = yearStudents(data, grade);
  const filters = effectiveFilters(rows, chosen);
  const filtered = filters.exam !== "all" || filters.seriesKey !== "all" || filters.search.trim() !== "";
  const counts = yearStudentCounts(rows);
  const shown = yearStudentsShown(rows, view, filters);
  const headingId = useId();

  return (
    <Card role="region" aria-labelledby={headingId} elevation="sm" className="space-y-3 p-4">
      <h3 id={headingId} className="text-sm font-bold text-text-primary">
        Students over the year
      </h3>
      <div role="group" aria-label="Students over the year list" className="inline-flex flex-wrap gap-1">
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
        Struggling: Struggled (scored 0 or less) in at least 2 of the paper&apos;s last 3 sittings since the student joined; highlighted. Declining / Improving: the
        student&apos;s last 3 scores on the paper went down / up each time (and not all within 10 points of the first).
      </p>

      <Filters rows={rows} filters={filters} onChange={setChosen} />
      {filtered && (
        <div className="flex flex-wrap items-center gap-3 text-sm text-text-secondary">
          <span>{`Showing ${shown.length} of ${counts[view]}`}</span>
          <Button variant="secondary" onClick={() => setChosen(NO_YEAR_STUDENT_FILTERS)}>
            Clear
          </Button>
        </div>
      )}

      {shown.length === 0 ? (
        <p className="py-4 text-center text-sm text-text-muted">
          {view === "struggling" && !filtered ? "No student is struggling." : "No students in this list."}
        </p>
      ) : (
        // Each view opens in its own order, 25 rows, nothing open.
        <YearStudentsTable
          key={view}
          data={data}
          months={months}
          rows={shown}
          viewName={VIEWS.find((option) => option.value === view)!.label}
          onDownload={onDownload}
          onOpenReport={onOpenReport}
        />
      )}
    </Card>
  );
}
