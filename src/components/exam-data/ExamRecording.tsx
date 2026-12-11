"use client";

// The Exam Data Tab with an NVS Exam picked (#613): the `Recording for` bar
// with the registration banner and Change exam, four tiles, and the Students
// table. Every count comes from the client-safe NVS exam rules, from the
// response the tab already loaded and the drafts in this browser. An account
// that can edit gets the Applied / Not applied toggle, `×`, and the number
// and reason inputs; a view-only account sees status, number and reason as
// text. NVS Exams with a session stay view-only for everyone until #638.
import { useId, useState } from "react";

import { formatExamDate } from "@/components/exam-data/exam-dates";
import type { ExamDraft, ExamRecordingState, RowRecording } from "@/components/exam-data/useExamRecording";
import { Tile } from "@/components/test-attendance/MonthPage";
import { Button, Card } from "@/components/ui";
import {
  APPLICATION_NUMBER_MAX_LENGTH,
  NOT_APPLIED_REASON_MAX_LENGTH,
  examTileCounts,
  nvsExamNameHasSession,
  registrationDaysLeft,
  type ExamApplicationCounts,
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
    <section aria-labelledby={labelId}>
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
    return { text: `Not saved: already used for ${draft.problem.usedFor}`, tone: "text-danger" };
  }
  return saved != null && text.trim() === saved ? { text: "Saved", tone: "text-success" } : null;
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

/** A row an edit account records on: the toggle, `×`, and the field that applies to the status. */
function EditableStudentRow({
  student,
  exam,
  otherExams,
  recording,
}: {
  student: ExamDataStudent;
  exam: ExamDataExam;
  otherExams: ExamDataExam[];
  recording: RowRecording;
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
              recording.chooseApplied();
            },
          }}
        />
      </td>
      <td className="px-3 py-2">
        {status === "applied" ? (
          <NumberField
            // What is saved or drafted changed: the field starts again from it.
            key={`${entry.number ?? ""}|${draft?.number ?? ""}|${draft ? "draft" : "saved"}`}
            student={student}
            saved={entry.number}
            recording={recording}
            autoFocus={focusNumber}
            onLeave={() => setFocusNumber(false)}
          />
        ) : (
          EMPTY_CELL
        )}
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

/**
 * Every listed Student with what is recorded for the picked exam. One table
 * at every width: it scrolls sideways inside its card, never the page.
 */
function StudentsTable({
  exam,
  exams,
  students,
  recording,
}: {
  exam: ExamDataExam;
  exams: ExamDataExam[];
  students: ExamDataStudent[];
  /** Null for a view-only table. */
  recording: ExamRecordingState | null;
}) {
  const otherExams = exams.filter((other) => other.id !== exam.id);
  return (
    <Card elevation="sm" className="min-w-0 space-y-3 p-4">
      <h3 className="text-sm font-bold text-text-primary">Students</h3>
      {students.length === 0 ? (
        <p className="py-4 text-center text-sm text-text-muted">No Grade 12 students to show.</p>
      ) : (
        <div className="overflow-x-auto">
          <table aria-label="Students" className="w-full min-w-[52rem] text-sm">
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
              {students.map((student) =>
                recording ? (
                  <EditableStudentRow
                    key={student.id}
                    student={student}
                    exam={exam}
                    otherExams={otherExams}
                    recording={recording.forRow(exam.id, student)}
                  />
                ) : (
                  <StudentRow key={student.id} student={student} exam={exam} otherExams={otherExams} />
                ),
              )}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export default function ExamRecording({
  exam,
  exams,
  students,
  today,
  canEdit,
  recording,
  onChangeExam,
}: {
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
  // Temporary, until #638: an exam with a session is view-only for everyone.
  const editable = canEdit && !nvsExamNameHasSession(exam.name);
  return (
    <div className="space-y-4">
      <RecordingForBar exam={exam} today={today} onChangeExam={onChangeExam} />
      <ExamTiles exam={exam} students={students} isDraft={(student) => recording.isDraft(exam.id, student)} />
      <StudentsTable exam={exam} exams={exams} students={students} recording={editable ? recording : null} />
    </div>
  );
}
