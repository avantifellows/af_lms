"use client";

// The Exam Data Tab with an NVS Exam picked (#613): the `Recording for` bar
// with the registration banner and Change exam, four tiles, and the Students
// table. Every count comes from the client-safe NVS exam rules, from the
// response the tab already loaded. Read-only in this slice: nobody gets a
// toggle, an input or a clear button; status, number and reason are text.
import { useId } from "react";

import { formatExamDate } from "@/components/exam-data/exam-dates";
import { Tile } from "@/components/test-attendance/MonthPage";
import { Button, Card } from "@/components/ui";
import { examTileCounts, registrationDaysLeft, type ExamApplicationCounts } from "@/lib/nvs-exam-rules";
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
function ExamTiles({ exam, students }: { exam: ExamDataExam; students: ExamDataStudent[] }) {
  const { all, stream } = examTileCounts(students, exam);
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

/** Not recorded rows carry a light tint. */
const ROW_TINT: Record<RowStatus, string> = { applied: "", not_applied: "", not_recorded: "bg-bg-card-alt" };

/** What a row shows for the picked exam: the number only when Applied, the reason only when Not applied. */
function rowEntry(student: ExamDataStudent, examId: number): { status: RowStatus; number: string | null; reason: string | null } {
  const application = applicationFor(student, examId);
  if (!application) return { status: "not_recorded", number: null, reason: null };
  return application.status === "applied"
    ? { status: "applied", number: application.applicationNumber, reason: null }
    : { status: "not_applied", number: null, reason: application.reason };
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
function StudentsTable({ exam, exams, students }: { exam: ExamDataExam; exams: ExamDataExam[]; students: ExamDataStudent[] }) {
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
              {students.map((student) => (
                <StudentRow key={student.id} student={student} exam={exam} otherExams={otherExams} />
              ))}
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
  onChangeExam,
}: {
  exam: ExamDataExam;
  /** Every visible NVS Exam, in list order: the source of Other exams applied. */
  exams: ExamDataExam[];
  students: ExamDataStudent[];
  today: string;
  onChangeExam: () => void;
}) {
  return (
    <div className="space-y-4">
      <RecordingForBar exam={exam} today={today} onChangeExam={onChangeExam} />
      <ExamTiles exam={exam} students={students} />
      <StudentsTable exam={exam} exams={exams} students={students} />
    </div>
  );
}
