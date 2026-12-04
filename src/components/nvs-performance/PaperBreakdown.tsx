"use client";

// Where a Paper's marks were lost (#553, PF-D0, PF-D3–PF-D6): Chapters to
// focus on (chapters whose School average is under 20%, grouped by subject)
// and the subjects → chapters → questions table. Every figure and tag comes
// from `paperBreakdown` in the rules module; this component only formats.
// Subjects and chapters show open, weakest first; a chapter opens in place to
// its questions (most incorrect first), and opening never reorders. A chapter
// tile opens its chapter's questions and scrolls to them. A Paper with no
// chapter level has no Chapters to focus on, and its subjects open straight
// to questions. "Download for teachers" (PF-D7) saves the table as one sheet
// per depth (`teacherSheets`), in the order shown (the chosen sort), and says
// so beside the button when it fails.
import { useEffect, useId, useRef, useState } from "react";

import SheetsDownload from "@/components/nvs-performance/SheetsDownload";
import { Card } from "@/components/ui";
import {
  HowToRead,
  MobileSortControl,
  SortHeader,
  SortHelp,
  sortedBy,
  useTableSort,
  type SortableColumn,
  type SortDirection,
  type SortState,
} from "@/components/nvs-performance/SortableTable";
import {
  percentText,
  teacherSheets,
  type NvsBreakdownChapter,
  type NvsBreakdownQuestion,
  type NvsBreakdownSubject,
  type NvsPaperBreakdown,
  type NvsSheet,
  subjectLabel,
} from "@/lib/nvs-performance-rules";

type Row = NvsBreakdownSubject | NvsBreakdownChapter;

const isChapter = (row: Row): row is NvsBreakdownChapter => "chapter" in row;
const nameOf = (row: Row) => (isChapter(row) ? row.chapter : subjectLabel(row.subject));
const chapterKey = (chapter: NvsBreakdownChapter) => `${chapter.subject}|${chapter.chapter}`;

/** Sorts priorities High → Medium → Low first; anything else after them. */
const PRIORITY_RANK: Record<string, number> = { high: 3, medium: 2, low: 1 };
const priorityRank = (priority: string | null) => (priority == null ? null : (PRIORITY_RANK[priority.toLowerCase()] ?? 0));

/** A chapter's score, red when it is a Chapter To Focus On (decided on the rounded value by the rules). */
function ScoreText({ row }: { row: Row }) {
  const red = isChapter(row) && row.toFocusOn;
  return <span className={red ? "font-semibold text-danger" : undefined}>{percentText(row.score)}</span>;
}

const QUESTION_COLUMNS: SortableColumn<NvsBreakdownQuestion>[] = [
  {
    key: "question",
    header: "Question",
    rowHeader: true,
    sortValue: (q) => q.questionNumber,
    cell: (q) => (q.questionNumber == null ? "—" : `Q${q.questionNumber}`),
  },
  { key: "took", header: "Took the test", sortValue: (q) => q.tookTest, cell: (q) => q.tookTest },
  { key: "correct", header: "Correct", sortValue: (q) => q.correct, cell: (q) => q.correct },
  { key: "incorrect", header: "Incorrect", sortValue: (q) => q.incorrect, cell: (q) => q.incorrect },
  { key: "notAttempted", header: "Did not attempt", sortValue: (q) => q.notAttempted, cell: (q) => q.notAttempted },
];

function QuestionsTable({ label, questions }: { label: string; questions: NvsBreakdownQuestion[] }) {
  const { sort, onSort } = useTableSort();
  if (questions.length === 0) return <p className="py-2 text-xs text-text-muted">No questions recorded.</p>;
  return (
    <table aria-label={label} className="w-full text-xs">
      <thead>
        <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-text-muted">
          {QUESTION_COLUMNS.map((column) => (
            <SortHeader key={column.key} column={column} sort={sort} onSort={onSort} />
          ))}
        </tr>
      </thead>
      <tbody>
        {sortedBy(questions, QUESTION_COLUMNS, sort).map((q, index) => (
          <tr key={`${q.questionNumber ?? "?"}-${index}`} className="border-b border-border last:border-0">
            {QUESTION_COLUMNS.map((column) =>
              column.rowHeader ? (
                <th key={column.key} scope="row" className="py-1 pr-3 text-left font-medium text-text-primary">
                  {column.cell(q)}
                </th>
              ) : (
                <td key={column.key} className="py-1 pr-3 font-mono text-text-primary">
                  {column.cell(q)}
                </td>
              ),
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function MobileQuestionsList({ label, questions }: { label: string; questions: NvsBreakdownQuestion[] }) {
  const { sort, onSort } = useTableSort();
  if (questions.length === 0) return <p className="py-2 text-xs text-text-muted">No questions recorded.</p>;
  const valueColumns = QUESTION_COLUMNS.filter((column) => !column.rowHeader);
  return (
    <div className="space-y-2 border-t border-border pt-2">
      <MobileSortControl label={label} columns={QUESTION_COLUMNS} rows={questions} sort={sort} onSort={onSort} />
      <ul aria-label={label} className="space-y-1.5">
        {sortedBy(questions, QUESTION_COLUMNS, sort).map((q, index) => (
          <li key={`${q.questionNumber ?? "?"}-${index}`} className="rounded border border-border bg-bg-card p-2 text-xs">
            <div className="font-medium text-text-primary">{q.questionNumber == null ? "—" : `Q${q.questionNumber}`}</div>
            <dl className="mt-1 grid grid-cols-2 gap-x-3 gap-y-0.5 text-text-secondary">
              {valueColumns.map((column) => (
                <div key={column.key} className="flex justify-between gap-2">
                  <dt>{column.header}</dt>
                  <dd className="font-mono text-text-primary">{column.cell(q)}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </div>
  );
}

function MobileMetrics({ row, priorityFor }: { row: Row; priorityFor: NvsPaperBreakdown["priorityFor"] }) {
  const priority = isChapter(row) && priorityFor && row.priority ? row.priority : null;
  return (
    <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-text-secondary">
      <div className="flex justify-between gap-2">
        <dt>Avg score</dt>
        <dd className="font-mono text-text-primary">
          <ScoreText row={row} />
        </dd>
      </div>
      <div className="flex justify-between gap-2">
        <dt>Accuracy</dt>
        <dd className="font-mono text-text-primary">{percentText(row.accuracy)}</dd>
      </div>
      <div className="flex justify-between gap-2">
        <dt>Attempt rate</dt>
        <dd className="font-mono text-text-primary">{percentText(row.attemptRate)}</dd>
      </div>
      {priority && (
        <div className="flex justify-between gap-2">
          <dt>{`Priority (${priorityFor})`}</dt>
          <dd className="font-mono text-text-primary">{priority}</dd>
        </div>
      )}
    </dl>
  );
}

function MobileBreakdownList({
  shown,
  columns,
  sort,
  onSort,
  closedSubjects,
  openChapters,
  onToggleSubject,
  onToggleChapter,
  setChapterRef,
}: {
  shown: NvsPaperBreakdown;
  columns: SortableColumn<Row>[];
  sort: SortState | null;
  onSort: (key: string, defaultDirection?: SortDirection) => void;
  closedSubjects: ReadonlySet<string>;
  openChapters: ReadonlySet<string>;
  onToggleSubject: (subject: string) => void;
  onToggleChapter: (key: string) => void;
  setChapterRef: (key: string, element: HTMLElement | null) => void;
}) {
  return (
    <div className="space-y-3 sm:hidden">
      <MobileSortControl
        label="Subjects, chapters and questions"
        columns={columns}
        rows={shown.subjects}
        sort={sort}
        onSort={onSort}
      />
      <ul aria-label="Subjects, chapters and questions" className="space-y-2">
        {shown.subjects.map((subject) => {
          const open = !closedSubjects.has(subject.subject);
          const label = subjectLabel(subject.subject);
          return (
            <li key={subject.subject} className="space-y-2 rounded-lg border border-border bg-bg-card p-3">
              <button
                type="button"
                aria-expanded={open}
                onClick={() => onToggleSubject(subject.subject)}
                className="inline-flex min-h-11 w-full items-start gap-1.5 text-left text-sm font-semibold text-text-primary hover:text-accent"
              >
                <span aria-hidden="true" className="w-3 shrink-0 text-text-muted">
                  {open ? "▾" : "▸"}
                </span>
                <span className="min-w-0 break-words">{label}</span>
              </button>
              <MobileMetrics row={subject} priorityFor={shown.priorityFor} />
              {open && !shown.chapterLevel && (
                <MobileQuestionsList label={`Questions · ${label}`} questions={subject.questions} />
              )}
              {open && shown.chapterLevel && (
                <ul className="space-y-2 border-t border-border pt-2">
                  {subject.chapters.map((chapter) => {
                    const key = chapterKey(chapter);
                    const chapterOpen = openChapters.has(key);
                    return (
                      <li
                        key={key}
                        ref={(element) => setChapterRef(key, element)}
                        className="scroll-mt-4 space-y-1.5 rounded-md border border-border bg-bg-card-alt p-2.5"
                      >
                        <button
                          type="button"
                          aria-expanded={chapterOpen}
                          onClick={() => onToggleChapter(key)}
                          className="inline-flex min-h-11 w-full items-start gap-1.5 text-left text-sm font-medium text-text-primary hover:text-accent"
                        >
                          <span aria-hidden="true" className="w-3 shrink-0 text-text-muted">
                            {chapterOpen ? "▾" : "▸"}
                          </span>
                          <span className="min-w-0 break-words">{chapter.chapter}</span>
                        </button>
                        <MobileMetrics row={chapter} priorityFor={shown.priorityFor} />
                        {chapterOpen && (
                          <MobileQuestionsList label={`Questions · ${chapter.chapter}`} questions={chapter.questions} />
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ChaptersToFocusOn({
  focus,
  priorityFor,
  onPick,
}: {
  focus: NonNullable<NvsPaperBreakdown["focus"]>;
  priorityFor: NvsPaperBreakdown["priorityFor"];
  onPick: (chapter: NvsBreakdownChapter) => void;
}) {
  const headingId = useId();
  return (
    <Card elevation="sm" className="space-y-3 p-4">
      <section aria-labelledby={headingId} className="space-y-3">
        <h4 id={headingId} className="text-sm font-bold text-text-primary">
          Chapters to focus on · {focus.count} of {focus.total}
        </h4>
        {focus.subjects.length === 0 ? (
          <p className="text-sm text-text-muted">No chapter is under 20% on this paper</p>
        ) : (
          focus.subjects.map((group) => (
            <div key={group.subject} className="space-y-2">
              <h5 className="text-xs font-semibold uppercase tracking-wide text-text-muted">{subjectLabel(group.subject)}</h5>
              <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {group.chapters.map((chapter) => (
                  <li key={chapter.chapter}>
                    <button
                      type="button"
                      onClick={() => onPick(chapter)}
                      className="w-full rounded-lg border border-danger bg-danger-bg p-3 text-left hover:opacity-90"
                    >
                      <span className="block text-sm font-medium text-text-primary">{chapter.chapter}</span>
                      <span className="mt-1 grid grid-cols-2 gap-x-3 text-xs text-text-secondary">
                        <span>
                          Score <span className="font-mono font-semibold text-danger">{percentText(chapter.score)}</span>
                        </span>
                        <span>
                          Accuracy <span className="font-mono text-text-primary">{percentText(chapter.accuracy)}</span>
                        </span>
                        <span>
                          Attempt rate <span className="font-mono text-text-primary">{percentText(chapter.attemptRate)}</span>
                        </span>
                        {priorityFor && chapter.priority && (
                          <span>
                            {priorityFor} priority <span className="font-medium text-text-primary">{chapter.priority}</span>
                          </span>
                        )}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
      </section>
    </Card>
  );
}

/** "Download for teachers" of the table in its on-screen order, the sheets it holds, and a line when the file could not be made. */
function TeacherDownload({ breakdown, onDownload }: { breakdown: NvsPaperBreakdown; onDownload: (sheets: NvsSheet[]) => Promise<void> }) {
  return (
    <SheetsDownload
      label="Download for teachers"
      sheetNames={teacherSheets(breakdown).map((sheet) => sheet.name)}
      onDownload={() => onDownload(teacherSheets(breakdown))}
    />
  );
}

export default function PaperBreakdown({
  breakdown,
  onDownload,
}: {
  breakdown: NvsPaperBreakdown;
  /** Saves the sheets as a file; rejects when it cannot be made. */
  onDownload: (sheets: NvsSheet[]) => Promise<void>;
}) {
  const { sort, onSort } = useTableSort();
  // Subjects start open (a closed one is listed); chapters start closed (an open one is listed).
  const [closedSubjects, setClosedSubjects] = useState<Set<string>>(new Set());
  const [openChapters, setOpenChapters] = useState<Set<string>>(new Set());
  // The chapter a tile asked for: scrolled to once its row has rendered open.
  const scrollTo = useRef<string | null>(null);
  const desktopChapterRows = useRef(new Map<string, HTMLElement>());
  const mobileChapterRows = useRef(new Map<string, HTMLElement>());

  useEffect(() => {
    if (scrollTo.current == null) return;
    const key = scrollTo.current;
    const desktop = desktopChapterRows.current.get(key);
    const mobile = mobileChapterRows.current.get(key);
    const target = desktop?.offsetParent ? desktop : mobile?.offsetParent ? mobile : (desktop ?? mobile);
    target?.scrollIntoView?.({ behavior: "smooth", block: "start" });
    scrollTo.current = null;
  });

  const toggle = (set: Set<string>, key: string) => {
    const next = new Set(set);
    if (!next.delete(key)) next.add(key);
    return next;
  };

  const pickChapter = (chapter: NvsBreakdownChapter) => {
    setClosedSubjects((current) => {
      const next = new Set(current);
      next.delete(chapter.subject);
      return next;
    });
    scrollTo.current = chapterKey(chapter);
    setOpenChapters((current) => new Set(current).add(chapterKey(chapter)));
  };

  const columns: SortableColumn<Row>[] = [
    {
      key: "name",
      header: breakdown.chapterLevel ? "Subject / chapter" : "Subject",
      rowHeader: true,
      defaultDirection: "ascending",
      sortValue: nameOf,
      cell: nameOf,
    },
    { key: "score", header: "Avg score", sortValue: (row) => row.score, cell: (row) => <ScoreText row={row} /> },
    { key: "accuracy", header: "Accuracy", sortValue: (row) => row.accuracy, cell: (row) => percentText(row.accuracy) },
    { key: "attemptRate", header: "Attempt rate", sortValue: (row) => row.attemptRate, cell: (row) => percentText(row.attemptRate) },
  ];
  if (breakdown.priorityFor) {
    columns.push({
      key: "priority",
      header: `Priority (${breakdown.priorityFor})`,
      sortValue: (row) => (isChapter(row) ? priorityRank(row.priority) : null),
      cell: (row) => (isChapter(row) ? (row.priority ?? "") : ""),
    });
  }
  const valueColumns = columns.filter((column) => !column.rowHeader);

  const valueCells = (row: Row) =>
    valueColumns.map((column) => (
      <td key={column.key} className="py-2 pr-3 font-mono text-text-primary">
        {column.cell(row)}
      </td>
    ));

  const toggleButton = (label: string, expanded: boolean, onClick: () => void) => (
    <button type="button" aria-expanded={expanded} onClick={onClick} className="inline-flex items-start gap-1 text-left hover:text-accent">
      <span aria-hidden="true" className="w-3 shrink-0 text-text-muted">
        {expanded ? "▾" : "▸"}
      </span>
      {label}
    </button>
  );

  const questionsRow = (key: string, label: string, questions: NvsBreakdownQuestion[]) => (
    <tr key={`${key}-questions`} className="border-b border-border">
      <td colSpan={columns.length} className="bg-bg-card-alt py-2 pl-8 pr-3">
        <QuestionsTable label={label} questions={questions} />
      </td>
    </tr>
  );

  // The table's order (subjects, and each subject's chapters, by the chosen sort): shown and downloaded.
  const shown: NvsPaperBreakdown = {
    ...breakdown,
    subjects: (sortedBy<Row>(breakdown.subjects, columns, sort) as NvsBreakdownSubject[]).map((subject) => ({
      ...subject,
      chapters: sortedBy<Row>(subject.chapters, columns, sort) as NvsBreakdownChapter[],
    })),
  };

  const body = shown.subjects.flatMap((subject) => {
    const open = !closedSubjects.has(subject.subject);
    const rows = [
      <tr key={`subject-${subject.subject}`} className="border-b border-border bg-bg-card-alt">
        <th scope="row" className="py-2 pr-3 text-left font-semibold text-text-primary">
          {toggleButton(subjectLabel(subject.subject), open, () => setClosedSubjects((current) => toggle(current, subject.subject)))}
        </th>
        {valueCells(subject)}
      </tr>,
    ];
    if (!open) return rows;
    if (!breakdown.chapterLevel) return [...rows, questionsRow(subject.subject, `Questions · ${subjectLabel(subject.subject)}`, subject.questions)];
    for (const chapter of subject.chapters) {
      const key = chapterKey(chapter);
      const chapterOpen = openChapters.has(key);
      rows.push(
        <tr
          key={`chapter-${key}`}
          ref={(element) => {
            if (element) desktopChapterRows.current.set(key, element);
            else desktopChapterRows.current.delete(key);
          }}
          className="scroll-mt-4 border-b border-border"
        >
          <th scope="row" className="py-2 pl-5 pr-3 text-left font-medium text-text-primary">
            {toggleButton(chapter.chapter, chapterOpen, () => setOpenChapters((current) => toggle(current, key)))}
          </th>
          {valueCells(chapter)}
        </tr>,
      );
      if (chapterOpen) rows.push(questionsRow(key, `Questions · ${chapter.chapter}`, chapter.questions));
    }
    return rows;
  });

  return (
    <div className="space-y-4">
      {breakdown.focus && <ChaptersToFocusOn focus={breakdown.focus} priorityFor={breakdown.priorityFor} onPick={pickChapter} />}
      <Card elevation="sm" className="space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h4 className="text-sm font-bold text-text-primary">{breakdown.chapterLevel ? "Subjects and chapters" : "Subjects and questions"}</h4>
          <TeacherDownload breakdown={shown} onDownload={onDownload} />
        </div>
        <HowToRead>
          <p><strong>Avg score</strong>: the average of each student&apos;s marks ÷ maximum marks in the subject or chapter; negative marks count.</p>
          <p><strong>Accuracy</strong>: correct answers ÷ questions attempted. <strong>Attempt rate</strong>: questions attempted ÷ questions.</p>
          {breakdown.chapterLevel && <p>Subjects and chapters are weakest first. A chapter whose school average is under 20% is in red.</p>}
          {breakdown.priorityFor && <p><strong>Priority</strong>: the chapter&apos;s {breakdown.priorityFor} priority; blank when it has none.</p>}
          <p>
            {breakdown.chapterLevel ? "Open a chapter" : "Each subject lists"} to see its questions: how many students took the test, and how many answered each question correctly, incorrectly, or did not attempt it. Most incorrect first.
          </p>
          <SortHelp />
        </HowToRead>
        <MobileBreakdownList
          shown={shown}
          columns={columns}
          sort={sort}
          onSort={onSort}
          closedSubjects={closedSubjects}
          openChapters={openChapters}
          onToggleSubject={(subject) => setClosedSubjects((current) => toggle(current, subject))}
          onToggleChapter={(key) => setOpenChapters((current) => toggle(current, key))}
          setChapterRef={(key, element) => {
            if (element) mobileChapterRows.current.set(key, element);
            else mobileChapterRows.current.delete(key);
          }}
        />
        <div className="hidden overflow-x-auto sm:block">
          <table aria-label="Subjects, chapters and questions" className="w-full text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-text-muted">
                {columns.map((column) => (
                  <SortHeader key={column.key} column={column} sort={sort} onSort={onSort} />
                ))}
              </tr>
            </thead>
            <tbody>{body}</tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
