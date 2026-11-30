"use client";

// The Students list of the NVS Performance tab (#553, PF-E1–PF-E7):
// on the whole-school month and on a Paper's page. Tabs with counts —
// Struggled (opens here, lowest score first), Under 90 min (shortest time
// first, time in amber) and All students — one row per student per Paper.
// On the whole school, All students ends with the students absent that month
// (not clickable, at the bottom under any sort), and Exam preparing for /
// Paper filters and a name / ID search narrow the list. A student's row opens
// in place to its subjects, and a subject to its chapters (paper order, same
// columns; none on a Paper with no chapter level); opening never reorders the
// list. A score below its class average is red. "Download students" saves the
// rows on screen (tab, filters, search and sort; every row) as Students,
// Students + subjects and Students + chapters. Every number and tag comes
// from the rules module; this component only formats.
import { Fragment, useId, useMemo, useState, type ReactNode } from "react";

import SheetsDownload from "@/components/nvs-performance/SheetsDownload";
import SortableTable, { sortedBy, useTableSort, type SortableColumn } from "@/components/nvs-performance/SortableTable";
import { Badge, Button, Card, Input, Select } from "@/components/ui";
import {
  durationText,
  filterStudentRows,
  hasStudentFilters,
  marksText,
  NO_STUDENT_FILTERS,
  percentText,
  studentExamText,
  studentFilterOptions,
  studentGradeExamText,
  studentNotes,
  studentSheetNames,
  studentSheets,
  studentSubjectRows,
  studentsInTab,
  studentTabCounts,
  type NvsSheet,
  type NvsStudentFilters,
  type NvsStudentPartRow,
  type NvsStudentRow,
  type NvsStudentsPlacement,
  type NvsStudentSubjectRow,
  type NvsStudentTab,
} from "@/lib/nvs-performance-rules";
import type { NvsMonthResponse, NvsPerformanceResponse } from "@/types/nvs-performance";

/** Where the list sits: the whole-school month (filters, absent students) or a Paper's page. */
export type StudentsListPlacement = NvsStudentsPlacement;

const TABS: { value: NvsStudentTab; label: string }[] = [
  { value: "struggled", label: "Struggled" },
  { value: "under90", label: "Under 90 min" },
  { value: "all", label: "All students" },
];

const NOTE_VARIANT = { Struggled: "danger", "Under 90 min": "warning", "Not submitted": "default", Absent: "default" } as const;

function Notes({ row }: { row: NvsStudentRow }) {
  const notes = studentNotes(row);
  if (notes.length === 0) return null;
  return (
    <span className="flex flex-wrap gap-1 font-sans">
      {notes.map((note) => (
        <Badge key={note} variant={NOTE_VARIANT[note as keyof typeof NOTE_VARIANT]}>
          {note}
        </Badge>
      ))}
    </span>
  );
}

function StudentName({ row }: { row: NvsStudentRow }) {
  return (
    <>
      <span className="block">{row.name}</span>
      <span className="block font-mono text-xs font-normal text-text-muted">{row.studentId ?? "—"}</span>
    </>
  );
}

/** An open / closed toggle around a row's name. */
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

/** The figures a student row and its subject and chapter rows share. */
type Figures = Pick<NvsStudentPartRow, "marks" | "maxMarks" | "score" | "classAverage" | "belowClassAverage" | "accuracy" | "attemptRate" | "timeSpent">;

function Score({ figures }: { figures: Figures }) {
  return <span className={figures.belowClassAverage ? "font-semibold text-danger" : undefined}>{percentText(figures.score)}</span>;
}

/** The value columns every row fills, by column key (student, subject and chapter rows alike). */
const FIGURE_CELLS: Record<string, (figures: Figures) => ReactNode> = {
  marks: (figures) => marksText(figures.marks, figures.maxMarks),
  score: (figures) => <Score figures={figures} />,
  classAverage: (figures) => percentText(figures.classAverage),
  accuracy: (figures) => percentText(figures.accuracy),
  attemptRate: (figures) => percentText(figures.attemptRate),
  time: (figures) => durationText(figures.timeSpent),
};

function TimeSpent({ row }: { row: NvsStudentRow }) {
  return <span className={row.under90 ? "font-medium text-warning-text" : undefined}>{durationText(row.timeSpent)}</span>;
}

function columnsFor(placement: StudentsListPlacement, studentCell: (row: NvsStudentRow) => ReactNode): SortableColumn<NvsStudentRow>[] {
  const where: SortableColumn<NvsStudentRow>[] =
    placement === "school"
      ? [
          { key: "gradeExam", header: "Grade · Exam", sortValue: studentGradeExamText, cell: studentGradeExamText, className: "font-sans" },
          { key: "paper", header: "Paper", sortValue: (row) => row.paperLabel, cell: (row) => row.paperLabel ?? "—", className: "font-sans" },
        ]
      : [{ key: "exam", header: "Exam", sortValue: studentExamText, cell: studentExamText, className: "font-sans" }];
  return [
    { key: "student", header: "Student", rowHeader: true, sortValue: (row) => row.name, cell: studentCell },
    ...where,
    { key: "marks", header: "Marks", sortValue: (row) => row.marks, cell: FIGURE_CELLS.marks, className: "whitespace-nowrap" },
    { key: "score", header: "Score", sortValue: (row) => row.score, cell: FIGURE_CELLS.score },
    { key: "classAverage", header: "Class avg", sortValue: (row) => row.classAverage, cell: FIGURE_CELLS.classAverage },
    { key: "accuracy", header: "Accuracy", sortValue: (row) => row.accuracy, cell: FIGURE_CELLS.accuracy },
    { key: "attemptRate", header: "Attempt rate", sortValue: (row) => row.attemptRate, cell: FIGURE_CELLS.attemptRate },
    { key: "time", header: "Time spent", sortValue: (row) => row.timeSpent, cell: (row) => <TimeSpent row={row} />, className: "whitespace-nowrap" },
    { key: "notes", header: "Notes", sortValue: (row) => studentNotes(row).join(", ") || null, cell: (row) => <Notes row={row} /> },
  ];
}

/** A subject or chapter as a phone card: its name and its figures. */
function PartCard({ part, name, columns }: { part: NvsStudentPartRow; name: ReactNode; columns: SortableColumn<NvsStudentRow>[] }) {
  return (
    <div className="space-y-1 border-l-2 border-border pl-2">
      <div className="text-xs font-medium text-text-primary">{name}</div>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-text-secondary">
        {columns
          .filter((column) => FIGURE_CELLS[column.key])
          .map((column) => (
            <div key={column.key} className="flex justify-between gap-2">
              <dt>{column.header}</dt>
              <dd className="text-right font-mono text-text-primary">{FIGURE_CELLS[column.key](part)}</dd>
            </div>
          ))}
      </dl>
    </div>
  );
}

function StudentCard({ row, columns, opened }: { row: NvsStudentRow; columns: SortableColumn<NvsStudentRow>[]; opened: ReactNode }) {
  return (
    <>
      <div className="text-sm font-medium text-text-primary">{columns.find((column) => column.rowHeader)!.cell(row)}</div>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-text-secondary">
        {columns
          .filter((column) => !column.rowHeader && column.key !== "notes")
          .map((column) => (
            <div key={column.key} className="flex justify-between gap-2">
              <dt>{column.header}</dt>
              <dd className="text-right font-mono text-text-primary">{column.cell(row)}</dd>
            </div>
          ))}
      </dl>
      <Notes row={row} />
      {opened}
    </>
  );
}

const EXAM_LABEL = (exam: string) => (exam === "not_set" ? "Not set" : exam);

function Filters({
  rows,
  filters,
  onChange,
}: {
  rows: NvsStudentRow[];
  filters: NvsStudentFilters;
  onChange: (filters: NvsStudentFilters) => void;
}) {
  const options = studentFilterOptions(rows);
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
          onChange={(event) => onChange({ ...filters, exam: event.target.value as NvsStudentFilters["exam"] })}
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
        <Select id={`${id}-paper`} value={filters.paperKey} onChange={(event) => onChange({ ...filters, paperKey: event.target.value })}>
          <option value="all">All</option>
          {options.papers.map((paper) => (
            <option key={paper.key} value={paper.key}>
              {paper.label}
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

/** A filter whose choice is no longer in the list (after a Grade change) is off. */
function effectiveFilters(rows: NvsStudentRow[], filters: NvsStudentFilters): NvsStudentFilters {
  const options = studentFilterOptions(rows);
  return {
    exam: filters.exam === "all" || options.exams.includes(filters.exam) ? filters.exam : "all",
    paperKey: filters.paperKey === "all" || options.papers.some((paper) => paper.key === filters.paperKey) ? filters.paperKey : "all",
    search: filters.search,
  };
}

const toggled = (set: Set<string>, key: string) => {
  const next = new Set(set);
  if (!next.delete(key)) next.add(key);
  return next;
};

/**
 * One tab's table, its sort and what is open (a tab opens fresh, in its own
 * order), and the download of exactly its rows in the order shown.
 */
function StudentsTable({
  rows,
  placement,
  data,
  detail,
  listName,
  onDownload,
}: {
  rows: NvsStudentRow[];
  placement: StudentsListPlacement;
  data: Pick<NvsPerformanceResponse, "results">;
  detail: NvsMonthResponse | null;
  listName: string;
  onDownload: (sheets: NvsSheet[], listName: string) => Promise<void>;
}) {
  const { sort, onSort } = useTableSort();
  const [openRows, setOpenRows] = useState<Set<string>>(new Set());
  const [openSubjects, setOpenSubjects] = useState<Set<string>>(new Set());
  // Rows with subject results to open (an Absent row has none).
  const openable = useMemo(
    () => new Set(data.results.filter((result) => result.subjects.length > 0).map((result) => `${result.userId}|${result.paperKey}`)),
    [data.results],
  );
  const canOpen = (row: NvsStudentRow) => !row.absent && openable.has(`${row.userId}|${row.paperKey}`);
  const studentCell = (row: NvsStudentRow) =>
    canOpen(row) ? (
      <Toggle open={openRows.has(row.key)} onClick={() => setOpenRows((current) => toggled(current, row.key))}>
        <StudentName row={row} />
      </Toggle>
    ) : (
      <StudentName row={row} />
    );
  const columns = columnsFor(placement, studentCell);
  const groupOf = (row: NvsStudentRow) => (row.absent ? "absent" : "attempted");
  const subjectsOf = (row: NvsStudentRow) => (openRows.has(row.key) ? studentSubjectRows(data, detail, row) : []);
  const subjectKey = (row: NvsStudentRow, subject: NvsStudentSubjectRow) => `${row.key}|${subject.name}`;
  const subjectName = (row: NvsStudentRow, subject: NvsStudentSubjectRow) =>
    subject.chapters.length > 0 ? (
      <Toggle open={openSubjects.has(subjectKey(row, subject))} onClick={() => setOpenSubjects((current) => toggled(current, subjectKey(row, subject)))}>
        {subject.name}
      </Toggle>
    ) : (
      subject.name
    );

  const partRow = (key: string, part: NvsStudentPartRow, name: ReactNode, indent: string) => (
    <tr key={key} className="border-b border-border bg-bg-subtle">
      {columns.map((column) =>
        column.rowHeader ? (
          <th key={column.key} scope="row" className={`py-2 pr-3 text-left font-medium text-text-primary ${indent}`}>
            {name}
          </th>
        ) : (
          <td key={column.key} className={`py-2 pr-3 font-mono text-text-primary ${column.className ?? ""}`}>
            {FIGURE_CELLS[column.key]?.(part)}
          </td>
        ),
      )}
    </tr>
  );

  const afterRow = (row: NvsStudentRow) =>
    subjectsOf(row).map((subject) => (
      <Fragment key={subjectKey(row, subject)}>
        {partRow("subject", subject, subjectName(row, subject), "pl-5")}
        {openSubjects.has(subjectKey(row, subject)) &&
          subject.chapters.map((chapter) => partRow(`chapter-${chapter.name}`, chapter, chapter.name, "pl-10"))}
      </Fragment>
    ));

  const openedCards = (row: NvsStudentRow) => {
    const subjects = subjectsOf(row);
    if (subjects.length === 0) return null;
    return (
      <div className="space-y-2 pt-1">
        {subjects.map((subject) => (
          <div key={subject.name} className="space-y-2">
            <PartCard part={subject} name={subjectName(row, subject)} columns={columns} />
            {openSubjects.has(subjectKey(row, subject)) && (
              <div className="space-y-2 pl-3">
                {subject.chapters.map((chapter) => (
                  <PartCard key={chapter.name} part={chapter} name={chapter.name} columns={columns} />
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="space-y-3">
      <SheetsDownload
        label="Download students"
        sheetNames={studentSheetNames(rows, detail)}
        disabled={detail == null}
        onDownload={() => onDownload(studentSheets(sortedBy(rows, columns, sort, groupOf), data, detail, placement), listName)}
      />
      <SortableTable
        label="Students"
        columns={columns}
        rows={rows}
        rowKey={(row) => row.key}
        sort={sort}
        onSort={onSort}
        // Absent students stay at the bottom under any sort.
        groupOf={groupOf}
        afterRow={afterRow}
        card={(row) => <StudentCard row={row} columns={columns} opened={openedCards(row)} />}
        howToRead={
          <>
            <p>One row per student per paper. A student who sat two papers has a row for each.</p>
            <p><strong>Marks</strong>: marks scored of the paper&apos;s maximum. <strong>Score</strong>: marks ÷ the paper&apos;s maximum marks; negative marks count. Red when below the class average.</p>
            <p><strong>Class avg</strong>: the average score of the students at this school who attempted the paper (or, on a subject or chapter row, that subject or chapter).</p>
            <p><strong>Accuracy</strong>: correct answers ÷ questions attempted. <strong>Attempt rate</strong>: questions attempted ÷ questions on the paper.</p>
            <p><strong>Time spent</strong>: time on the paper; amber when under 90 minutes.</p>
            <p>
              <strong>Notes</strong>: Struggled (scored 0 or less), Under 90 min, Not submitted (opened the paper but didn&apos;t submit it; see Test Attendance)
              {placement === "school" && ", Absent (enrolled this month but attempted no paper; always at the bottom)"}.
            </p>
            <p>Click a student to see their subjects, and a subject to see its chapters, in the order of the paper. Papers without chapters have no chapter rows.</p>
            <p>Click a column heading to sort: high to low first, then low to high.</p>
          </>
        }
      />
    </div>
  );
}

export default function StudentsList({
  rows,
  placement,
  data,
  detail,
  onDownload,
}: {
  rows: NvsStudentRow[];
  placement: StudentsListPlacement;
  /** The year's results: a student's subjects. */
  data: Pick<NvsPerformanceResponse, "results">;
  /** The month's chapter detail, once loaded: a subject's chapters and the chapter sheet. */
  detail: NvsMonthResponse | null;
  /** Saves the sheets of the list named (the tab); rejects when the file cannot be made. */
  onDownload: (sheets: NvsSheet[], listName: string) => Promise<void>;
}) {
  const [tab, setTab] = useState<NvsStudentTab>("struggled");
  const [chosen, setChosen] = useState<NvsStudentFilters>(NO_STUDENT_FILTERS);
  const filters = placement === "school" ? effectiveFilters(rows, chosen) : NO_STUDENT_FILTERS;
  const filtered = hasStudentFilters(filters);
  const counts = studentTabCounts(rows);
  const shown = studentsInTab(filterStudentRows(rows, filters), tab);

  return (
    <Card elevation="sm" className="space-y-3 p-4">
      <h3 className="text-sm font-bold text-text-primary">Students</h3>
      <div role="group" aria-label="Students list" className="inline-flex flex-wrap gap-1">
        {TABS.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={tab === option.value}
            onClick={() => setTab(option.value)}
            className={`min-h-[44px] rounded-md border px-3 text-xs font-bold transition-colors ${
              tab === option.value
                ? "border-accent bg-accent text-text-on-accent"
                : "border-border text-text-secondary hover:bg-hover-bg hover:text-text-primary"
            }`}
          >
            {option.label} ({counts[option.value]})
          </button>
        ))}
      </div>
      <p className="text-sm text-text-secondary">
        Struggled: opened the paper and scored 0 or less, submitted or not. Under 90 min: spent under 90 minutes on the paper.
      </p>

      {placement === "school" && (
        <>
          <Filters rows={rows} filters={filters} onChange={setChosen} />
          {filtered && (
            <div className="flex flex-wrap items-center gap-3 text-sm text-text-secondary">
              <span>{`Showing ${shown.length} of ${counts[tab]}`}</span>
              <Button variant="secondary" onClick={() => setChosen(NO_STUDENT_FILTERS)}>
                Clear
              </Button>
            </div>
          )}
        </>
      )}

      {shown.length === 0 ? (
        <p className="py-4 text-center text-sm text-text-muted">No students in this list.</p>
      ) : (
        <StudentsTable
          // Each tab opens in its own order, nothing open.
          key={tab}
          rows={shown}
          placement={placement}
          data={data}
          detail={detail}
          listName={TABS.find((option) => option.value === tab)!.label}
          onDownload={onDownload}
        />
      )}
    </Card>
  );
}
