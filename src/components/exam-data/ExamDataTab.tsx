"use client";

// The School page's Exam Data Tab (#613, NVS Schools only). Loads the year's
// visible NVS Exams and the School's listed Students from the read endpoint
// (shape in `@/types/exam-data`) and opens on the overview: To record cards
// with their recording progress, Opening soon, Other exams and Dates not
// announced yet, worked out by the NVS exam rules for the server's `today`.
// No exam is picked on load; a To record card or an Other exams line picks
// one, which is kept in component state (not the URL) and shown by
// `ExamRecording`. An account that can edit records there; each save's answer
// replaces that Student's entries, so every count is recomputed in the
// browser, and a draft (Applied without a saved number) counts as Not
// recorded on the cards too. A failed load shows an error with Retry, never
// an empty overview.
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";

import ExamRecording from "@/components/exam-data/ExamRecording";
import { formatExamDate } from "@/components/exam-data/exam-dates";
import { useExamRecording } from "@/components/exam-data/useExamRecording";
import { Button, Card } from "@/components/ui";
import {
  examApplicationCounts,
  nvsExamOverview,
  nvsExamWindowState,
  toRecordCardState,
  type ToRecordCardState,
} from "@/lib/nvs-exam-rules";
import type { ExamApplicationSaveResponse, ExamDataExam, ExamDataResponse, ExamDataStudent } from "@/types/exam-data";

type LoadState = { status: "loading" } | { status: "failed" } | { status: "loaded"; data: ExamDataResponse };

function examDates({ opensOn, closesOn }: ExamDataExam): string {
  return `Opens ${formatExamDate(opensOn)} · Closes ${formatExamDate(closesOn)}`;
}

/** An Other exams line, for an exam that has opened: when it closes, or closed. */
function otherExamNote(exam: ExamDataExam, today: string): string {
  const closes = nvsExamWindowState(exam, today) === "closed" ? "closed" : "closes";
  return `${closes} ${formatExamDate(exam.closesOn)} · you can still record or correct entries`;
}

function OverviewSection({ title, children }: { title: string; children: ReactNode }) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <h3 id={headingId} className="text-sm font-bold text-text-primary">
        {title}
      </h3>
      {children}
    </section>
  );
}

const CARD_GRID = "grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3";

/** A To record card's top edge and state line, in its colour. */
const TONE_CLASSES: Record<ToRecordCardState["tone"], { edge: string; line: string }> = {
  green: { edge: "border-t-success", line: "text-success" },
  red: { edge: "border-t-danger", line: "text-danger" },
  amber: { edge: "border-t-warning-border", line: "text-warning-text" },
};

/** What the overview needs to show progress and open an exam. */
interface OverviewContext {
  students: ExamDataStudent[];
  today: string;
  canEdit: boolean;
  /** Whether a Student's row for an exam is a draft, which counts as Not recorded. */
  isDraft: (examId: number, student: ExamDataStudent) => boolean;
  onPick: (examId: number) => void;
}

const percent = (part: number, whole: number) => (whole === 0 ? 0 : (part / whole) * 100);

/**
 * How far recording has got for one exam: `x of y recorded` (Applied + Not
 * applied out of the listed Students), a bar (green Applied, grey Not
 * applied, the rest empty) and the three counts, Not recorded in red.
 */
function RecordingProgress({
  exam,
  students,
  isDraft,
}: {
  exam: ExamDataExam;
  students: ExamDataStudent[];
  isDraft: OverviewContext["isDraft"];
}) {
  const counts = examApplicationCounts(students, exam.id, (student) => isDraft(exam.id, student));
  const legend = [
    { label: "Applied", count: counts.applied, dot: "bg-success", tone: "text-text-secondary" },
    { label: "Not applied", count: counts.notApplied, dot: "bg-text-muted", tone: "text-text-secondary" },
    { label: "Not recorded", count: counts.notRecorded, dot: "border border-danger bg-bg-card", tone: "text-danger" },
  ];
  return (
    <div className="space-y-1.5 pt-2">
      <p className="font-mono text-xs font-medium text-text-primary">
        {counts.recorded} of {counts.students} recorded
      </p>
      <span
        role="img"
        aria-label={`${exam.name}: ${counts.applied} applied, ${counts.notApplied} not applied, ${counts.notRecorded} not recorded, of ${counts.students}`}
        className="flex h-2 w-full overflow-hidden rounded-full bg-border"
      >
        <span className="bg-success" style={{ width: `${percent(counts.applied, counts.students)}%` }} />
        <span className="bg-text-muted" style={{ width: `${percent(counts.notApplied, counts.students)}%` }} />
      </span>
      <dl className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
        {legend.map(({ label, count, dot, tone }) => (
          <div key={label} className={`flex items-center gap-1 ${tone}`}>
            <span aria-hidden="true" className={`inline-block h-2 w-2 rounded-full ${dot}`} />
            <dt>{label}</dt>
            <dd className="font-mono font-medium">{count}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function ToRecordCard({ exam, students, today, canEdit, isDraft, onPick }: OverviewContext & { exam: ExamDataExam }) {
  const { tone, line } = toRecordCardState(exam, today);
  const classes = TONE_CLASSES[tone];
  return (
    <li data-tone={tone}>
      <Card elevation="sm" className={`flex h-full flex-col gap-1 border-t-4 p-4 ${classes.edge}`}>
        <p className="text-sm font-bold text-text-primary">{exam.name}</p>
        <p className="text-xs text-text-secondary">{examDates(exam)}</p>
        <p className={`text-sm font-medium ${classes.line}`}>{line}</p>
        <RecordingProgress exam={exam} students={students} isDraft={isDraft} />
        <div className="mt-auto pt-3">
          <Button variant={canEdit ? "primary" : "secondary"} size="sm" className="w-full" onClick={() => onPick(exam.id)}>
            {canEdit ? "Record for" : "View"} {exam.name}
          </Button>
        </div>
      </Card>
    </li>
  );
}

/** The overview the tab opens on: what needs a School's attention, for the server's `today`. */
function ExamOverview({ exams, ...context }: OverviewContext & { exams: ExamDataExam[] }) {
  const { today, onPick } = context;
  const overview = nvsExamOverview(exams, today);
  return (
    <div className="space-y-6">
      {overview.toRecord.length > 0 && (
        <OverviewSection title="To record">
          <ul className={CARD_GRID}>
            {overview.toRecord.map((exam) => (
              <ToRecordCard key={exam.id} exam={exam} {...context} />
            ))}
          </ul>
        </OverviewSection>
      )}
      {overview.openingSoon.length > 0 && (
        <OverviewSection title="Opening soon">
          <p className="text-xs text-text-muted">You can record these once registration opens</p>
          <ul className={CARD_GRID}>
            {overview.openingSoon.map((exam) => (
              <li key={exam.id}>
                <Card elevation="sm" className="h-full space-y-1 border-dashed p-4">
                  <p className="text-sm font-medium text-text-primary">{exam.name}</p>
                  <p className="text-xs text-text-secondary">{examDates(exam)}</p>
                </Card>
              </li>
            ))}
          </ul>
        </OverviewSection>
      )}
      {overview.otherExams.length > 0 && (
        <OverviewSection title="Other exams">
          <Card elevation="sm" className="px-4">
            <ul className="divide-y divide-border">
              {overview.otherExams.map((exam) => (
                <li key={exam.id} className="flex flex-col gap-0.5 py-3 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                  <button
                    type="button"
                    onClick={() => onPick(exam.id)}
                    className="rounded text-left text-sm font-medium text-accent underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
                  >
                    {exam.name}
                  </button>
                  <span className="text-xs text-text-muted">{otherExamNote(exam, today)}</span>
                </li>
              ))}
            </ul>
          </Card>
        </OverviewSection>
      )}
      {overview.datesNotAnnounced.length > 0 && (
        <OverviewSection title="Dates not announced yet">
          <p className="text-sm text-text-secondary">{overview.datesNotAnnounced.map((exam) => exam.name).join(", ")}</p>
        </OverviewSection>
      )}
    </div>
  );
}

function useExamData(schoolUdise: string) {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  // Only the latest request may set state, and none after unmount.
  const latestRequest = useRef(0);

  const load = useCallback(async () => {
    const request = ++latestRequest.current;
    try {
      const response = await fetch(`/api/school/${encodeURIComponent(schoolUdise)}/exam-data`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = (await response.json()) as ExamDataResponse;
      if (request === latestRequest.current) setState({ status: "loaded", data });
    } catch {
      if (request === latestRequest.current) setState({ status: "failed" });
    }
  }, [schoolUdise]);

  useEffect(() => {
    const requests = latestRequest;
    void load();
    return () => {
      requests.current++;
    };
  }, [load]);

  const retry = useCallback(() => {
    setState({ status: "loading" });
    void load();
  }, [load]);

  /** Replaces what the tab holds for one Student with their entries as the server holds them. */
  const updateStudent = useCallback((fresh: ExamApplicationSaveResponse["student"]) => {
    setState((current) =>
      current.status !== "loaded"
        ? current
        : {
            status: "loaded",
            data: {
              ...current.data,
              students: current.data.students.map((student) =>
                student.id === fresh.id
                  ? { ...student, applications: fresh.applications, sharedNumbers: fresh.sharedNumbers }
                  : student,
              ),
            },
          },
    );
  }, []);

  /** After a failed save nothing is assumed saved: reads that Student's entries again. */
  const reloadStudent = useCallback(
    async (studentId: number) => {
      try {
        const response = await fetch(`/api/school/${encodeURIComponent(schoolUdise)}/exam-data`);
        if (!response.ok) return;
        const fresh = ((await response.json()) as ExamDataResponse).students.find((student) => student.id === studentId);
        if (fresh) updateStudent(fresh);
      } catch {
        // The tab keeps showing what it last loaded.
      }
    },
    [schoolUdise, updateStudent],
  );

  return { state, retry, updateStudent, reloadStudent };
}

export default function ExamDataTab({ schoolUdise }: { schoolUdise: string }) {
  const { state, retry, updateStudent, reloadStudent } = useExamData(schoolUdise);
  // Drafts live here, above the overview and the picked exam, so both count them the same way.
  const recording = useExamRecording({ schoolUdise, onSaved: updateStudent, reloadStudent });
  // The picked NVS Exam lives here, not in the URL: a reload opens the overview again.
  const [pickedExamId, setPickedExamId] = useState<number | null>(null);

  if (state.status === "loading") {
    return <p className="py-8 text-center text-sm text-text-muted">Loading Exam Data…</p>;
  }

  if (state.status === "failed") {
    return (
      <div role="alert" className="flex flex-col items-start gap-3 rounded-lg border border-danger bg-danger-bg p-4">
        <p className="text-sm text-text-primary">Couldn&apos;t load Exam Data. Please try again.</p>
        <Button variant="secondary" onClick={retry}>
          Retry
        </Button>
      </div>
    );
  }

  const { exams, students, today, canEdit } = state.data;
  const pickedExam = exams.find((exam) => exam.id === pickedExamId);
  if (pickedExam) {
    return (
      <ExamRecording
        schoolUdise={schoolUdise}
        exam={pickedExam}
        exams={exams}
        students={students}
        today={today}
        canEdit={canEdit}
        recording={recording}
        onChangeExam={() => setPickedExamId(null)}
      />
    );
  }

  // No exam is picked on load: the tab opens on the overview.
  if (exams.length === 0) {
    return (
      <Card elevation="sm" className="p-6 text-center">
        <p className="text-sm text-text-muted">No NVS Exams to show yet.</p>
      </Card>
    );
  }

  return (
    <ExamOverview
      exams={exams}
      students={students}
      today={today}
      canEdit={canEdit}
      isDraft={recording.isDraft}
      onPick={setPickedExamId}
    />
  );
}
