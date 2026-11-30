"use client";

// The Students list of the NVS Performance tab (#553, PF-E1, PF-E2, PF-E4–PF-E6):
// on the whole-school month and on a Paper's page. Tabs with counts —
// Struggled (opens here, lowest score first), Under 90 min (shortest time
// first, time in amber) and All students — one row per student per Paper.
// On the whole school, All students ends with the students absent that month
// (not clickable, at the bottom under any sort), and Exam preparing for /
// Paper filters and a name / ID search narrow the list. Every number and tag
// comes from the rules module; this component only formats.
import { useId, useState } from "react";

import SortableTable, { type SortableColumn } from "@/components/nvs-performance/SortableTable";
import { Badge, Button, Card, Input, Select } from "@/components/ui";
import {
  durationText,
  filterStudentRows,
  hasStudentFilters,
  marksText,
  NO_STUDENT_FILTERS,
  percentText,
  studentFilterOptions,
  studentsInTab,
  studentTabCounts,
  type NvsStudentFilters,
  type NvsStudentRow,
  type NvsStudentTab,
} from "@/lib/nvs-performance-rules";

/** Where the list sits: the whole-school month (filters, absent students) or a Paper's page. */
export type StudentsListPlacement = "school" | "paper";

const TABS: { value: NvsStudentTab; label: string }[] = [
  { value: "struggled", label: "Struggled" },
  { value: "under90", label: "Under 90 min" },
  { value: "all", label: "All students" },
];

const examText = (row: NvsStudentRow) => row.examPreparingFor ?? "Not set";
const gradeExamText = (row: NvsStudentRow) => (row.grade == null ? examText(row) : `Grade ${row.grade} · ${examText(row)}`);

function notesOf(row: NvsStudentRow): string[] {
  if (row.absent) return ["Absent"];
  return [row.struggled && "Struggled", row.under90 && "Under 90 min", !row.submitted && "Not submitted"].filter(
    (note): note is string => Boolean(note),
  );
}

const NOTE_VARIANT = { Struggled: "danger", "Under 90 min": "warning", "Not submitted": "default", Absent: "default" } as const;

function Notes({ row }: { row: NvsStudentRow }) {
  const notes = notesOf(row);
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

function TimeSpent({ row }: { row: NvsStudentRow }) {
  return <span className={row.under90 ? "font-medium text-warning-text" : undefined}>{durationText(row.timeSpent)}</span>;
}

function columnsFor(placement: StudentsListPlacement): SortableColumn<NvsStudentRow>[] {
  const where: SortableColumn<NvsStudentRow>[] =
    placement === "school"
      ? [
          { key: "gradeExam", header: "Grade · Exam", sortValue: gradeExamText, cell: gradeExamText, className: "font-sans" },
          { key: "paper", header: "Paper", sortValue: (row) => row.paperLabel, cell: (row) => row.paperLabel ?? "—", className: "font-sans" },
        ]
      : [{ key: "exam", header: "Exam", sortValue: examText, cell: examText, className: "font-sans" }];
  return [
    { key: "student", header: "Student", rowHeader: true, sortValue: (row) => row.name, cell: (row) => <StudentName row={row} /> },
    ...where,
    { key: "marks", header: "Marks", sortValue: (row) => row.marks, cell: (row) => marksText(row.marks, row.maxMarks), className: "whitespace-nowrap" },
    { key: "score", header: "Score", sortValue: (row) => row.score, cell: (row) => percentText(row.score) },
    { key: "classAverage", header: "Class avg", sortValue: (row) => row.classAverage, cell: (row) => percentText(row.classAverage) },
    { key: "accuracy", header: "Accuracy", sortValue: (row) => row.accuracy, cell: (row) => percentText(row.accuracy) },
    { key: "attemptRate", header: "Attempt rate", sortValue: (row) => row.attemptRate, cell: (row) => percentText(row.attemptRate) },
    { key: "time", header: "Time spent", sortValue: (row) => row.timeSpent, cell: (row) => <TimeSpent row={row} />, className: "whitespace-nowrap" },
    { key: "notes", header: "Notes", sortValue: (row) => notesOf(row).join(", ") || null, cell: (row) => <Notes row={row} /> },
  ];
}

function StudentCard({ row, columns }: { row: NvsStudentRow; columns: SortableColumn<NvsStudentRow>[] }) {
  return (
    <>
      <div className="text-sm font-medium text-text-primary">
        <StudentName row={row} />
      </div>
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

export default function StudentsList({ rows, placement }: { rows: NvsStudentRow[]; placement: StudentsListPlacement }) {
  const [tab, setTab] = useState<NvsStudentTab>("struggled");
  const [chosen, setChosen] = useState<NvsStudentFilters>(NO_STUDENT_FILTERS);
  const filters = placement === "school" ? effectiveFilters(rows, chosen) : NO_STUDENT_FILTERS;
  const filtered = hasStudentFilters(filters);
  const counts = studentTabCounts(rows);
  const shown = studentsInTab(filterStudentRows(rows, filters), tab);
  const columns = columnsFor(placement);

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
        <SortableTable
          // Each tab opens in its own order.
          key={tab}
          label="Students"
          columns={columns}
          rows={shown}
          rowKey={(row) => row.key}
          // Absent students stay at the bottom under any sort.
          groupOf={(row) => (row.absent ? "absent" : "attempted")}
          card={(row) => <StudentCard row={row} columns={columns} />}
          howToRead={
            <>
              <p>One row per student per paper. A student who sat two papers has a row for each.</p>
              <p><strong>Marks</strong>: marks scored of the paper&apos;s maximum. <strong>Score</strong>: marks ÷ the paper&apos;s maximum marks; negative marks count.</p>
              <p><strong>Class avg</strong>: the average score of the students at this school who attempted the paper.</p>
              <p><strong>Accuracy</strong>: correct answers ÷ questions attempted. <strong>Attempt rate</strong>: questions attempted ÷ questions on the paper.</p>
              <p><strong>Time spent</strong>: time on the paper; amber when under 90 minutes.</p>
              <p>
                <strong>Notes</strong>: Struggled (scored 0 or less), Under 90 min, Not submitted (opened the paper but didn&apos;t submit it; see Test Attendance)
                {placement === "school" && ", Absent (enrolled this month but attempted no paper; always at the bottom)"}.
              </p>
              <p>Click a column heading to sort: high to low first, then low to high.</p>
            </>
          }
        />
      )}
    </Card>
  );
}
