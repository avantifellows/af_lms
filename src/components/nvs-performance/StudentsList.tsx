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
// Students + subjects and Students + chapters; it waits for the month's
// chapter detail, and says so under the button (with Retry when the detail
// failed). Every number and tag comes from the rules module; this component
// only formats.
import { Fragment, useMemo, useState, type ReactNode } from "react";

import {
  FilteredLine,
  StudentNameCell,
  Toggle,
  toggled,
  ViewButtons,
} from "@/components/nvs-performance/ListControls";
import type { MonthDetailStatus } from "@/components/nvs-performance/ByPaperTable";
import SheetsDownload from "@/components/nvs-performance/SheetsDownload";
import SortableTable, { AccuracyHelp, SortHelp, sortedBy, useTableSort, type SortableColumn } from "@/components/nvs-performance/SortableTable";
import StudentFilterBar, { clampStudentFilters } from "@/components/nvs-performance/StudentFilterBar";
import { Badge, Button, Card } from "@/components/ui";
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
  subjectLabel,
} from "@/lib/nvs-performance-rules";
import type { NvsMonthResponse, NvsPerformanceResponse } from "@/types/nvs-performance";

/** Where the list sits: the whole-school month (filters, absent students) or a Paper's page. */
export type StudentsListPlacement = NvsStudentsPlacement;

const TABS: { value: NvsStudentTab; label: string }[] = [
  { value: "struggled", label: "Struggled" },
  { value: "under90", label: "Under 90 min" },
  { value: "all", label: "All students" },
];

const NOTE_VARIANT = { Struggled: "danger", "Under 90 min": "warning", "Not submitted": "default", Absent: "default", "Results awaited": "default" } as const;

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

/** Why "Download students" is off while the month's chapter detail isn't loaded; Retry when it failed. */
function DetailNote({ status, onRetry }: { status: MonthDetailStatus; onRetry?: () => void }) {
  if (status === "loaded") return null;
  if (status === "loading") return <p className="text-xs text-text-muted">Loading chapter details…</p>;
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 text-xs text-text-secondary">
      <span>Couldn&apos;t load chapter details.</span>
      {onRetry && (
        <Button variant="secondary" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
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
          { key: "gradeExam", header: "Grade · Exam", defaultDirection: "ascending", sortValue: studentGradeExamText, cell: studentGradeExamText, className: "font-sans" },
          { key: "paper", header: "Paper", defaultDirection: "ascending", sortValue: (row) => row.paperLabel, cell: (row) => row.paperLabel ?? "—", className: "font-sans" },
        ]
      : [{ key: "exam", header: "Exam", defaultDirection: "ascending", sortValue: studentExamText, cell: studentExamText, className: "font-sans" }];
  return [
    { key: "student", header: "Student", rowHeader: true, defaultDirection: "ascending", sortValue: (row) => row.name, cell: studentCell },
    ...where,
    { key: "marks", header: "Marks", sortValue: (row) => row.marks, cell: FIGURE_CELLS.marks, className: "whitespace-nowrap" },
    { key: "score", header: "Score", sortValue: (row) => row.score, cell: FIGURE_CELLS.score },
    { key: "classAverage", header: "Class avg", sortValue: (row) => row.classAverage, cell: FIGURE_CELLS.classAverage },
    { key: "accuracy", header: "Accuracy", sortValue: (row) => row.accuracy, cell: FIGURE_CELLS.accuracy },
    { key: "attemptRate", header: "Attempt rate", sortValue: (row) => row.attemptRate, cell: FIGURE_CELLS.attemptRate },
    { key: "time", header: "Time spent", sortValue: (row) => row.timeSpent, cell: (row) => <TimeSpent row={row} />, className: "whitespace-nowrap" },
    { key: "notes", header: "Notes", defaultDirection: "ascending", sortValue: (row) => studentNotes(row).join(", ") || null, cell: (row) => <Notes row={row} /> },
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

/**
 * One tab's table, its sort and what is open (a tab opens fresh, in its own
 * order), and the download of exactly its rows in the order shown.
 */
function StudentsTable({
  rows,
  placement,
  data,
  detail,
  detailStatus,
  onRetryDetail,
  listName,
  onDownload,
}: {
  rows: NvsStudentRow[];
  placement: StudentsListPlacement;
  data: Pick<NvsPerformanceResponse, "results">;
  detail: NvsMonthResponse | null;
  detailStatus: MonthDetailStatus;
  onRetryDetail?: () => void;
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
  const studentCell = (row: NvsStudentRow) => (
    <StudentNameCell
      row={row}
      canOpen={canOpen(row)}
      open={openRows.has(row.key)}
      onToggle={() => setOpenRows((current) => toggled(current, row.key))}
    />
  );
  const columns = columnsFor(placement, studentCell);
  const groupOf = (row: NvsStudentRow) => (row.absent ? "absent" : "attempted");
  const subjectsOf = (row: NvsStudentRow) => (openRows.has(row.key) ? studentSubjectRows(data, detail, row) : []);
  const subjectKey = (row: NvsStudentRow, subject: NvsStudentSubjectRow) => `${row.key}|${subject.name}`;
  const subjectName = (row: NvsStudentRow, subject: NvsStudentSubjectRow) =>
    subject.chapters.length > 0 ? (
      <Toggle open={openSubjects.has(subjectKey(row, subject))} onClick={() => setOpenSubjects((current) => toggled(current, subjectKey(row, subject)))}>
        {subjectLabel(subject.name)}
      </Toggle>
    ) : (
      subjectLabel(subject.name)
    );

  const partRow = (key: string, part: NvsStudentPartRow, name: ReactNode, indent: string) => (
    <tr key={key} className="border-b border-border bg-bg-card-alt">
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
        note={detail == null && <DetailNote status={detailStatus} onRetry={onRetryDetail} />}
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
            <AccuracyHelp />
            <p><strong>Time spent</strong>: time on the paper; amber when under 90 minutes.</p>
            <p>
              <strong>Notes</strong>: Struggled (scored 0 or less), Under 90 min, Not submitted (opened the paper but didn&apos;t submit it; see Test Attendance)
              {placement === "school" && ", Absent (enrolled this month but attempted no paper; always at the bottom; shown as Results awaited while a paper of the student's grade is waiting for results)"}.
            </p>
            <p>Click a student to see their subjects, and a subject to see its chapters, in the order of the paper. Papers without chapters have no chapter rows.</p>
            <SortHelp />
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
  detailStatus = detail == null ? "loading" : "loaded",
  onRetryDetail,
  onDownload,
}: {
  rows: NvsStudentRow[];
  placement: StudentsListPlacement;
  /** The year's results: a student's subjects. */
  data: Pick<NvsPerformanceResponse, "results">;
  /** The month's chapter detail, once loaded: a subject's chapters and the chapter sheet. */
  detail: NvsMonthResponse | null;
  /** How that detail is doing (default: loading until it arrives). */
  detailStatus?: MonthDetailStatus;
  /** Asks for the detail again after it failed. */
  onRetryDetail?: () => void;
  /** Saves the sheets of the list named (the tab); rejects when the file cannot be made. */
  onDownload: (sheets: NvsSheet[], listName: string) => Promise<void>;
}) {
  const [tab, setTab] = useState<NvsStudentTab>("struggled");
  const [chosen, setChosen] = useState<NvsStudentFilters>(NO_STUDENT_FILTERS);
  const filterOptions = placement === "school" ? studentFilterOptions(rows) : { exams: [], papers: [] };
  const clamped = clampStudentFilters(
    { exam: chosen.exam, paper: chosen.paperKey, search: chosen.search },
    filterOptions,
  );
  const filters: NvsStudentFilters =
    placement === "school"
      ? { exam: clamped.exam, paperKey: clamped.paper, search: clamped.search }
      : NO_STUDENT_FILTERS;
  const filtered = hasStudentFilters(filters);
  const counts = studentTabCounts(rows);
  const shown = studentsInTab(filterStudentRows(rows, filters), tab);

  return (
    <Card elevation="sm" className="space-y-3 p-4">
      <h3 className="text-sm font-bold text-text-primary">Students</h3>
      <ViewButtons label="Students list" options={TABS} value={tab} counts={counts} onChange={setTab} />
      <p className="text-sm text-text-secondary">
        Struggled: opened the paper and scored 0 or less, submitted or not. Under 90 min: spent under 90 minutes on the paper.
      </p>

      {placement === "school" && (
        <>
          <StudentFilterBar
            options={filterOptions}
            exam={filters.exam}
            paper={filters.paperKey}
            search={filters.search}
            onExamChange={(exam) => setChosen({ ...filters, exam: exam as NvsStudentFilters["exam"] })}
            onPaperChange={(paperKey) => setChosen({ ...filters, paperKey })}
            onSearchChange={(search) => setChosen({ ...filters, search })}
          />
          {filtered && <FilteredLine shown={shown.length} total={counts[tab]} onClear={() => setChosen(NO_STUDENT_FILTERS)} />}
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
          detailStatus={detailStatus}
          onRetryDetail={onRetryDetail}
          listName={TABS.find((option) => option.value === tab)!.label}
          onDownload={onDownload}
        />
      )}
    </Card>
  );
}
