"use client";

import { useId, useState } from "react";

import { formatExamDate } from "@/components/exam-data/exam-dates";
import type { ExamDraft, ExamRecordingState, RowRecording } from "@/components/exam-data/useExamRecording";
import { Tile } from "@/components/test-attendance/MonthPage";
import { Button, Card, Input } from "@/components/ui";
import { APPLICATION_NUMBER_MAX_LENGTH } from "@/lib/competitive-exams";
import { downloadExamData } from "@/lib/exam-data-export";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import {
  ALL_EXAM_STUDENTS,
  EXAM_DRAFTS_ONLY,
  EXAM_PREPARING_FOR_NOT_SET,
  EXAM_STATUS_FILTERS,
  NOT_APPLIED_REASON_MAX_LENGTH,
  NVS_EXAM_PREPARING_FOR,
  examStatusFilterCounts,
  examTileCounts,
  filterExamStudents,
  registrationDaysLeft,
  type ExamApplicationCounts,
  type ExamStatusFilter,
  type ExamStudentFilters,
} from "@/lib/nvs-exam-rules";
import type { ExamApplication, ExamDataExam, ExamDataStudent } from "@/types/exam-data";

/** "(8 days left)", "(1 day left)", and "(today)" on the closing day. */
function daysLeftNote(daysLeft: number): string {
  if (daysLeft === 0) return "(today)";
  return `(${daysLeft} ${daysLeft === 1 ? "day" : "days"} left)`;
}

/**
 * Where the picked exam's registration stands. Only an exam that has opened
 * can be picked, so it is open or closed; either way entries stay open to
 * recording and correction.
 */
function RegistrationBanner({ exam, today }: { exam: ExamDataExam; today: string }) {
  const daysLeft = registrationDaysLeft(exam, today);
  if (daysLeft != null) {
    return (
      <p className="text-sm font-medium text-success">
        Registration is open · closes {formatExamDate(exam.closesOn)} {daysLeftNote(daysLeft)}
      </p>
    );
  }
  return (
    <div>
      <p className="text-sm font-medium text-warning-text">Registration closed on {formatExamDate(exam.closesOn)}</p>
      <p className="text-xs text-text-secondary">You can still record or correct entries</p>
    </div>
  );
}

function RecordingForBar({ exam, today, onChangeExam }: { exam: ExamDataExam; today: string; onChangeExam: () => void }) {
  const labelId = useId();
  return (
    <section aria-labelledby={labelId} className="space-y-3">
      <Button variant="secondary" size="sm" onClick={onChangeExam}>
        ← Back to exams
      </Button>
      <Card elevation="sm" className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <p id={labelId} className="text-xs font-medium uppercase tracking-wide text-text-muted">
            Recording for
          </p>
          <h3 className="text-lg font-bold text-text-primary">{exam.name}</h3>
          <RegistrationBanner exam={exam} today={today} />
        </div>
        <Button variant="secondary" size="sm" className="self-start sm:self-center" onClick={onChangeExam}>
          Change exam
        </Button>
      </Card>
    </section>
  );
}

/** One tile: a count over all Grade 12 and, for an exam with a stream, a second line over that stream's Students. */
function CountTile({ name, count, caption, streamLine }: { name: string; count: number; caption: string; streamLine: string | null }) {
  return (
    <Tile name={name}>
      <p className="mt-1 text-sm font-medium text-text-muted">
        <span className="font-mono text-2xl font-bold text-text-primary">{count}</span> {caption}
      </p>
      {streamLine && <p className="font-mono text-xs text-text-secondary">{streamLine}</p>}
    </Tile>
  );
}

/**
 * `Grade 12 students`, `Applied`, `Not applied`, `Not recorded` for the
 * picked exam. An exam with no Exam Preparing For stream has no second line.
 */
function ExamTiles({
  exam,
  students,
  isDraft,
}: {
  exam: ExamDataExam;
  students: ExamDataStudent[];
  /** A draft counts as Not recorded. */
  isDraft: (student: ExamDataStudent) => boolean;
}) {
  const { all, stream } = examTileCounts(students, exam, isDraft);
  const inStream = (count: (counts: ExamApplicationCounts) => number, status: string) =>
    stream && `${count(stream)} of ${stream.students} in ${exam.examPreparingFor} ${status}`;
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <CountTile
        name="Grade 12 students"
        count={all.students}
        caption="all Grade 12"
        streamLine={stream && `${stream.students} in ${exam.examPreparingFor}`}
      />
      <CountTile name="Applied" count={all.applied} caption="of all Grade 12" streamLine={inStream((c) => c.applied, "applied")} />
      <CountTile
        name="Not applied"
        count={all.notApplied}
        caption="of all Grade 12"
        streamLine={inStream((c) => c.notApplied, "not applied")}
      />
      <CountTile
        name="Not recorded"
        count={all.notRecorded}
        caption="of all Grade 12"
        streamLine={inStream((c) => c.notRecorded, "not recorded")}
      />
    </div>
  );
}

/** One tag colour per Exam Preparing For stream; a Student with none reads "Not set". */
const STREAM_TAG: Record<string, string> = {
  Engineering: "bg-brand-blue-bg text-text-primary",
  Medical: "bg-success-bg text-success",
  CA: "bg-brand-gold-bg text-text-primary",
  CLAT: "bg-brand-coral-bg text-text-primary",
  NDA: "bg-brand-amber-bg text-text-primary",
};
const NO_STREAM_TAG = "bg-bg-card-alt text-text-muted";
const TAG = "inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium";

function ExamPreparingForTag({ value }: { value: string | null }) {
  return <span className={`${TAG} ${(value && STREAM_TAG[value]) || NO_STREAM_TAG}`}>{value ?? "Not set"}</span>;
}

type RowStatus = "applied" | "not_applied" | "not_recorded";

const STATUS_TEXT: Record<RowStatus, { label: string; tone: string }> = {
  applied: { label: "Applied", tone: "text-success" },
  not_applied: { label: "Not applied", tone: "text-text-secondary" },
  not_recorded: { label: "Not recorded", tone: "text-text-muted" },
};

/** Student ID, else `APAAR <id>`, else a red `No ID on record`. PEN is not shown. */
function StudentIdLine({ student }: { student: ExamDataStudent }) {
  if (student.studentId) return <p className="font-mono text-xs text-text-secondary">{student.studentId}</p>;
  if (student.apaarId) return <p className="font-mono text-xs text-text-secondary">APAAR {student.apaarId}</p>;
  return <p className="text-xs font-medium text-danger">No ID on record</p>;
}

/** A Student's saved entry for an NVS Exam; an absent key is Not recorded. */
function applicationFor(student: ExamDataStudent, examId: number): ExamApplication | undefined {
  return student.applications[examId];
}

const EMPTY_CELL = <span className="text-text-muted">—</span>;

/** The Student's other visible NVS Exams with a saved Applied entry, as tags, or `None`. */
function OtherExamsApplied({ student, otherExams }: { student: ExamDataStudent; otherExams: ExamDataExam[] }) {
  const applied = otherExams.filter((other) => applicationFor(student, other.id)?.status === "applied");
  if (applied.length === 0) return <span className="text-text-muted">None</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {applied.map((other) => (
        <span key={other.id} className={`${TAG} bg-bg-card-alt text-text-secondary`}>
          {other.name}
        </span>
      ))}
    </span>
  );
}

function StudentCell({ student }: { student: ExamDataStudent }) {
  const details = [student.category, student.gender].filter(Boolean).join(" · ");
  return (
    <td className="min-w-44 px-3 py-2">
      <p className="font-medium text-text-primary">{student.name}</p>
      <StudentIdLine student={student} />
      {details && <p className="text-xs text-text-muted">{details}</p>}
    </td>
  );
}

/** Not recorded rows carry a light tint; a draft carries an amber one. */
const ROW_TINT: Record<RowStatus, string> = { applied: "", not_applied: "", not_recorded: "bg-bg-card-alt" };
const DRAFT_TINT = "bg-warning-bg";

/** What a row shows for the picked exam: the number only when Applied, the reason only when Not applied. */
function rowEntry(student: ExamDataStudent, examId: number): { status: RowStatus; number: string | null; reason: string | null } {
  const application = applicationFor(student, examId);
  if (!application) return { status: "not_recorded", number: null, reason: null };
  return application.status === "applied"
    ? { status: "applied", number: application.applicationNumber, reason: null }
    : { status: "not_applied", number: null, reason: application.reason };
}

const FIELD =
  "w-full min-w-36 rounded-md border border-border bg-bg-card px-2 py-1.5 text-sm text-text-primary focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20 disabled:cursor-not-allowed disabled:bg-bg-card-alt";
const NOTE = "mt-1 text-xs";

const TOGGLE_BUTTON =
  "min-h-9 whitespace-nowrap px-2.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/50 disabled:cursor-not-allowed disabled:opacity-60";

/** The `Applied` / `Not applied` toggle and, once the row has an entry or a draft, `×` to clear it. */
function StatusToggle({ student, status, recording }: { student: ExamDataStudent; status: RowStatus; recording: RowRecording }) {
  const { saving, failed } = recording.state;
  const choices: Array<{ value: RowStatus; label: string; onClick: () => void; active: string }> = [
    { value: "applied", label: "Applied", onClick: recording.chooseApplied, active: "bg-success text-white" },
    { value: "not_applied", label: "Not applied", onClick: recording.chooseNotApplied, active: "bg-text-secondary text-white" },
  ];
  return (
    <>
      <div role="group" aria-label={`Status for ${student.name}`} className="flex items-center gap-1.5">
        <div className="inline-flex overflow-hidden rounded-lg border border-border bg-bg-card">
          {choices.map(({ value, label, onClick, active }) => (
            <button
              key={value}
              type="button"
              aria-pressed={status === value}
              disabled={saving}
              onClick={onClick}
              className={`${TOGGLE_BUTTON} ${status === value ? active : "text-text-secondary hover:bg-bg-card-alt"}`}
            >
              {label}
            </button>
          ))}
        </div>
        {status !== "not_recorded" && (
          <button
            type="button"
            aria-label={`Clear entry for ${student.name}`}
            title="Clear"
            disabled={saving}
            onClick={recording.clear}
            className="min-h-9 min-w-9 rounded-lg text-base text-text-muted hover:bg-bg-card-alt hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            ×
          </button>
        )}
      </div>
      {failed && (
        <p role="alert" className={`${NOTE} text-danger`}>
          Couldn&apos;t save. Please try again.
        </p>
      )}
    </>
  );
}

/** The one line under the number field: what the system holds for what the field shows. */
function numberNote({ draft, saving, text, saved }: { draft?: ExamDraft; saving?: boolean; text: string; saved: string | null }) {
  if (saving) return { text: "Saving…", tone: "text-text-muted" };
  if (draft) {
    if (draft.problem === "missing") return { text: "Not saved yet. Enter the application number", tone: "text-warning-text" };
    if (draft.problem === "failed") return { text: "Not saved. Please try again", tone: "text-danger" };
    if ("usedBy" in draft.problem) return { text: `Not saved: already used by ${draft.problem.usedBy}`, tone: "text-danger" };
    return { text: `Not saved: already used for ${draft.problem.usedFor}`, tone: "text-danger" };
  }
  return saved != null && text.trim() === saved ? { text: "Saved", tone: "text-success" } : null;
}

/** Read-only number cell on a later session (e.g. Session 2) when Session 1 already sets the shared number. */
function LockedSessionNumber({ number, saving }: { number: string | null; saving?: boolean }) {
  return (
    <>
      <p className="py-1.5 font-mono text-sm text-text-primary">{number ?? EMPTY_CELL}</p>
      <p className={`${NOTE} ${saving ? "text-text-muted" : "text-success"}`}>{saving ? "Saving…" : "Saved"}</p>
      <p className="text-xs text-text-muted">From Session 1 — edit in Session 1</p>
    </>
  );
}

/** The application number of an Applied row: saved when the field is left (blur) or on Enter. */
function NumberField({
  student,
  saved,
  recording,
  autoFocus,
  onLeave,
}: {
  student: ExamDataStudent;
  saved: string | null;
  recording: RowRecording;
  autoFocus: boolean;
  onLeave: () => void;
}) {
  const { draft, saving } = recording.state;
  const [text, setText] = useState(draft ? draft.number : (saved ?? ""));
  const note = numberNote({ draft, saving, text, saved });
  return (
    <>
      <input
        type="text"
        aria-label={`Application number for ${student.name}`}
        className={`${FIELD} font-mono`}
        value={text}
        maxLength={APPLICATION_NUMBER_MAX_LENGTH}
        disabled={saving}
        // Only right after Applied is chosen, so the number can be typed at once.
        autoFocus={autoFocus}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => {
          onLeave();
          recording.saveNumber(text);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
      />
      {note && <p className={`${NOTE} ${note.tone}`}>{note.text}</p>}
    </>
  );
}

/** The optional reason of a Not applied row: saved when the field is left (blur) or on Enter. */
function ReasonField({ student, saved, recording }: { student: ExamDataStudent; saved: string | null; recording: RowRecording }) {
  const [text, setText] = useState(saved ?? "");
  const { saving } = recording.state;
  const stored = saved != null && text.trim() === saved;
  return (
    <>
      <input
        type="text"
        aria-label={`Reason not applied for ${student.name}`}
        className={FIELD}
        value={text}
        maxLength={NOT_APPLIED_REASON_MAX_LENGTH}
        disabled={saving}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => recording.saveReason(text)}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
      />
      <p className={`${NOTE} ${stored ? "text-success" : "text-text-muted"}`}>{saving ? "Saving…" : stored ? "Saved" : "Optional"}</p>
    </>
  );
}

/** The application number cell for an editable row: empty, locked to Session 1, or editable input. */
function ApplicationNumberCell({
  student,
  exam,
  status,
  saved,
  recording,
  autoFocus,
  onLeave,
}: {
  student: ExamDataStudent;
  exam: ExamDataExam;
  status: RowStatus;
  saved: string | null;
  recording: RowRecording;
  autoFocus: boolean;
  onLeave: () => void;
}) {
  if (status !== "applied") return EMPTY_CELL;
  const { draft, saving } = recording.state;
  const lockedBySession1 =
    !draft &&
    exam.session1ExamId != null &&
    applicationFor(student, exam.session1ExamId)?.status === "applied";
  if (lockedBySession1) return <LockedSessionNumber number={saved} saving={saving} />;
  return (
    <NumberField
      // What is saved or drafted changed: the field starts again from it.
      key={`${saved ?? ""}|${draft?.number ?? ""}|${draft ? "draft" : "saved"}`}
      student={student}
      saved={saved}
      recording={recording}
      autoFocus={autoFocus}
      onLeave={onLeave}
    />
  );
}

/** A row an edit account records on: the toggle, `×`, and the field that applies to the status. */
function EditableStudentRow({
  student,
  exam,
  otherExams,
  recording,
  keepWhileDraft,
}: {
  student: ExamDataStudent;
  exam: ExamDataExam;
  otherExams: ExamDataExam[];
  recording: RowRecording;
  keepWhileDraft: (studentId: number) => void;
}) {
  const entry = rowEntry(student, exam.id);
  const { draft } = recording.state;
  // A draft shows as Applied, whatever the server still holds.
  const status: RowStatus = draft ? "applied" : entry.status;
  const [focusNumber, setFocusNumber] = useState(false);
  return (
    <tr
      data-status={status}
      data-draft={draft ? "true" : undefined}
      aria-busy={recording.state.saving || undefined}
      className={`border-b border-border align-top last:border-0 ${draft ? DRAFT_TINT : ROW_TINT[status]}`}
    >
      <StudentCell student={student} />
      <td className="px-3 py-2">
        <ExamPreparingForTag value={student.examPreparingFor} />
      </td>
      <td className="whitespace-nowrap px-3 py-2">
        <StatusToggle
          student={student}
          status={status}
          recording={{
            ...recording,
            chooseApplied: () => {
              setFocusNumber(true);
              keepWhileDraft(student.id);
              recording.chooseApplied();
            },
          }}
        />
      </td>
      <td className="px-3 py-2">
        <ApplicationNumberCell
          student={student}
          exam={exam}
          status={status}
          saved={entry.number}
          recording={recording}
          autoFocus={focusNumber}
          onLeave={() => setFocusNumber(false)}
        />
      </td>
      <td className="min-w-40 max-w-64 px-3 py-2">
        {status === "not_applied" ? <ReasonField key={entry.reason ?? ""} student={student} saved={entry.reason} recording={recording} /> : EMPTY_CELL}
      </td>
      <td className="min-w-40 px-3 py-2">
        <OtherExamsApplied student={student} otherExams={otherExams} />
      </td>
    </tr>
  );
}

function StudentRow({ student, exam, otherExams }: { student: ExamDataStudent; exam: ExamDataExam; otherExams: ExamDataExam[] }) {
  const { status, number, reason } = rowEntry(student, exam.id);
  return (
    <tr data-status={status} className={`border-b border-border align-top last:border-0 ${ROW_TINT[status]}`}>
      <StudentCell student={student} />
      <td className="px-3 py-2">
        <ExamPreparingForTag value={student.examPreparingFor} />
      </td>
      <td className={`whitespace-nowrap px-3 py-2 font-medium ${STATUS_TEXT[status].tone}`}>{STATUS_TEXT[status].label}</td>
      <td className="whitespace-nowrap px-3 py-2 font-mono text-xs text-text-primary">{number || EMPTY_CELL}</td>
      <td className="min-w-40 max-w-64 px-3 py-2 text-text-secondary">{reason || EMPTY_CELL}</td>
      <td className="min-w-40 px-3 py-2">
        <OtherExamsApplied student={student} otherExams={otherExams} />
      </td>
    </tr>
  );
}

const COLUMNS = ["Student", "Exam Preparing For", "Status", "Application number", "Reason not applied", "Other exams applied"];

/** The list shows this many Students until Show all. */
const PAGE_SIZE = 25;

const STATUS_FILTER_LABEL: Record<ExamStatusFilter, string> = {
  all: "All",
  not_recorded: "Not recorded",
  applied: "Applied",
  not_applied: "Not applied",
};

/** The five streams and `Not set`, as on the Student's tag. */
const STREAM_FILTER_OPTIONS = [
  { value: "all", label: "All" },
  ...NVS_EXAM_PREPARING_FOR.map((stream) => ({ value: stream as string, label: stream as string })),
  { value: EXAM_PREPARING_FOR_NOT_SET, label: "Not set" },
];

/**
 * What narrows the list: the status buttons, each with how many Students it
 * would show, Exam Preparing For, and a search on name, Student ID or APAAR ID.
 */
function ListFilters({
  filters,
  counts,
  onChange,
}: {
  filters: ExamStudentFilters;
  counts: Record<ExamStatusFilter, number>;
  onChange: (filters: ExamStudentFilters) => void;
}) {
  return (
    <div className="space-y-3">
      <div className="space-y-3">
        <SegmentedControl
          label="Status"
          wrap
          options={EXAM_STATUS_FILTERS.map((value) => ({
            value,
            label: (
              <>
                {STATUS_FILTER_LABEL[value]} <span className="font-mono font-medium">{counts[value]}</span>
              </>
            ),
          }))}
          // No button is pressed while only the drafts are listed.
          value={filters.status === EXAM_DRAFTS_ONLY ? null : filters.status}
          onChange={(status) => onChange({ ...filters, status })}
        />
        <SegmentedControl
          label="Exam Preparing For"
          wrap
          options={STREAM_FILTER_OPTIONS}
          value={filters.examPreparingFor}
          onChange={(examPreparingFor) => onChange({ ...filters, examPreparingFor })}
        />
      </div>
      <Input
        type="search"
        aria-label="Search students"
        placeholder="Search by name, Student ID or APAAR ID"
        className="sm:max-w-sm"
        value={filters.search}
        onChange={(event) => onChange({ ...filters, search: event.target.value })}
      />
    </div>
  );
}

/**
 * The amber note shown while any row is a draft that still needs a number:
 * how many Students are marked Applied with no number or one used for another
 * exam, with a way to list just them and a way back. A row whose save failed
 * (a server or network error) is not counted: it says `Not saved. Please try
 * again` itself.
 */
function MissingNumberNote({ count, onShowThem, onShowAll }: { count: number; onShowThem: () => void; onShowAll: () => void }) {
  return (
    <div
      role="status"
      className="flex flex-col gap-2 rounded-lg border border-warning-border bg-warning-bg p-3 sm:flex-row sm:items-center sm:justify-between"
    >
      <p className="text-sm font-medium text-warning-text">
        {count === 1 ? "1 student marked Applied still needs" : `${count} students marked Applied still need`} an application number
        (missing, or already used for another exam or student)
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" onClick={onShowThem}>
          Show them
        </Button>
        <Button variant="secondary" size="sm" onClick={onShowAll}>
          Show all students
        </Button>
      </div>
    </div>
  );
}

/**
 * The Students list's filters and the rows they leave. Kept in the table's
 * state, so Change exam (which unmounts the picked exam) clears them.
 *
 * - Once the last draft that needs a number is saved or dropped, the
 *   drafts-only view (`Show them`) goes back to every Student for good: a
 *   later draft does not narrow the list again by itself.
 * - A row switched to Applied in this view (`keepWhileDraft`) stays listed
 *   while it is a draft, whatever the status filter, until the filters change.
 *   Counts, tiles and the file still read it as Not recorded.
 */
function useStudentList(
  students: ExamDataStudent[],
  examId: number,
  isDraft: (student: ExamDataStudent) => boolean,
  needsNumber: (student: ExamDataStudent) => boolean,
) {
  const [filters, setFilters] = useState<ExamStudentFilters>(ALL_EXAM_STUDENTS);
  const [kept, setKept] = useState<ReadonlySet<number>>(() => new Set());
  const draftCount = students.filter(needsNumber).length;
  const draftsViewEmpty = filters.status === EXAM_DRAFTS_ONLY && draftCount === 0;
  // Adjusted while rendering, as React suggests for state that follows other state.
  if (draftsViewEmpty) setFilters(ALL_EXAM_STUDENTS);
  const current = draftsViewEmpty ? ALL_EXAM_STUDENTS : filters;
  const matched = new Set(filterExamStudents(students, examId, current, isDraft, needsNumber).map((student) => student.id));
  const rows = students.filter((student) => matched.has(student.id) || (kept.has(student.id) && isDraft(student)));
  return {
    filters: current,
    rows,
    draftCount,
    changeFilters: (next: ExamStudentFilters) => {
      setFilters(next);
      setKept(new Set());
    },
    keepWhileDraft: (studentId: number) => setKept((ids) => new Set(ids).add(studentId)),
  };
}

/**
 * The listed Students with what is recorded for the picked exam, narrowed by
 * the filters. A draft counts as Not recorded in them. One table at every
 * width: it scrolls sideways inside its card, never the page.
 */
function StudentsTable({
  schoolUdise,
  exam,
  exams,
  students,
  isDraft,
  recording,
}: {
  /** For the downloaded file's name. */
  schoolUdise: string;
  exam: ExamDataExam;
  exams: ExamDataExam[];
  students: ExamDataStudent[];
  isDraft: (student: ExamDataStudent) => boolean;
  /** Null for a view-only table. */
  recording: ExamRecordingState | null;
}) {
  const needsNumber = (student: ExamDataStudent) => recording?.needsNumber(exam.id, student) ?? false;
  const { filters, changeFilters, rows, draftCount, keepWhileDraft } = useStudentList(students, exam.id, isDraft, needsNumber);
  const [showAll, setShowAll] = useState(false);
  // A changed filter or search starts again on the first page.
  const narrow = (next: ExamStudentFilters) => {
    changeFilters(next);
    setShowAll(false);
  };
  const otherExams = exams.filter((other) => other.id !== exam.id);
  const shown = showAll ? rows : rows.slice(0, PAGE_SIZE);
  const [downloadFailed, setDownloadFailed] = useState(false);
  // The file holds every Student the filters leave, not only the rows on
  // screen, built from what is loaded here: no request.
  const download = async () => {
    setDownloadFailed(false);
    try {
      await downloadExamData({ exam, otherExams, students, filters, isDraft, needsNumber }, schoolUdise);
    } catch {
      setDownloadFailed(true);
    }
  };
  return (
    <Card elevation="sm" className="min-w-0 space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-bold text-text-primary">Students</h3>
        {students.length > 0 && (
          <Button variant="secondary" onClick={() => void download()}>
            Download this list
          </Button>
        )}
      </div>
      {downloadFailed && (
        <p role="alert" className="text-sm text-danger">
          Couldn&apos;t download this list. Please try again.
        </p>
      )}
      {students.length === 0 ? (
        <p className="py-4 text-center text-sm text-text-muted">No Grade 12 students to show.</p>
      ) : (
        <>
          <ListFilters filters={filters} counts={examStatusFilterCounts(students, exam.id, filters, isDraft)} onChange={narrow} />
          {draftCount > 0 && (
            <MissingNumberNote
              count={draftCount}
              onShowThem={() => narrow({ ...ALL_EXAM_STUDENTS, status: EXAM_DRAFTS_ONLY })}
              onShowAll={() => narrow(ALL_EXAM_STUDENTS)}
            />
          )}
          {rows.length === 0 ? (
            <p className="py-4 text-center text-sm text-text-muted">No students match these filters</p>
          ) : (
            <div className="overflow-x-auto">
              <table aria-label="Students" className="w-full min-w-4xl text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-text-muted">
                    {COLUMNS.map((column) => (
                      <th key={column} scope="col" className="whitespace-nowrap px-3 py-2 font-medium">
                        {column}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((student) =>
                    recording ? (
                      <EditableStudentRow
                        key={student.id}
                        student={student}
                        exam={exam}
                        otherExams={otherExams}
                        recording={recording.forRow(exam.id, student)}
                        keepWhileDraft={keepWhileDraft}
                      />
                    ) : (
                      <StudentRow key={student.id} student={student} exam={exam} otherExams={otherExams} />
                    ),
                  )}
                </tbody>
              </table>
            </div>
          )}
          {rows.length > PAGE_SIZE && (
            <div className="flex flex-wrap items-center gap-3">
              <p className="font-mono text-xs text-text-secondary">
                Showing {shown.length} of {rows.length}
              </p>
              {!showAll && (
                <Button variant="secondary" size="sm" onClick={() => setShowAll(true)}>
                  Show all
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </Card>
  );
}

export default function ExamRecording({
  schoolUdise,
  exam,
  exams,
  students,
  today,
  canEdit,
  recording,
  onChangeExam,
}: {
  schoolUdise: string;
  exam: ExamDataExam;
  /** Every visible NVS Exam, in list order: the source of Other exams applied. */
  exams: ExamDataExam[];
  students: ExamDataStudent[];
  today: string;
  canEdit: boolean;
  /** The saves and drafts of this browser. */
  recording: ExamRecordingState;
  onChangeExam: () => void;
}) {
  const isDraft = (student: ExamDataStudent) => recording.isDraft(exam.id, student);
  return (
    <div className="space-y-4">
      <RecordingForBar exam={exam} today={today} onChangeExam={onChangeExam} />
      <ExamTiles exam={exam} students={students} isDraft={isDraft} />
      <StudentsTable schoolUdise={schoolUdise} exam={exam} exams={exams} students={students} isDraft={isDraft} recording={canEdit ? recording : null} />
    </div>
  );
}
