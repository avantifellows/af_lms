"use client";

// The School page's Exam Data Tab (#613, NVS Schools only). Loads the year's
// visible NVS Exams from the read endpoint (shape in `@/types/exam-data`) and
// opens on the overview: To record cards, Opening soon, Other exams and Dates
// not announced yet, worked out by the NVS exam rules for the server's
// `today`. No exam is picked on load. A failed load shows an error with
// Retry, never an empty overview.
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";

import { Button, Card } from "@/components/ui";
import { nvsExamOverview, nvsExamWindowState, toRecordCardState, type ToRecordCardState } from "@/lib/nvs-exam-rules";
import type { ExamDataExam, ExamDataResponse } from "@/types/exam-data";

type LoadState = { status: "loading" } | { status: "failed" } | { status: "loaded"; data: ExamDataResponse };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * "2026-11-01" → "1 Nov 2026". The date is an IST calendar date already; no
 * time zone applies. The sections that show dates hold only exams with both set.
 */
function formatExamDate(date: string | null): string {
  if (date == null) return "not set";
  const [year, month, day] = date.split("-").map(Number);
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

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

function ToRecordCard({ exam, today }: { exam: ExamDataExam; today: string }) {
  const { tone, line } = toRecordCardState(exam, today);
  const classes = TONE_CLASSES[tone];
  return (
    <li data-tone={tone}>
      <Card elevation="sm" className={`h-full space-y-1 border-t-4 p-4 ${classes.edge}`}>
        <p className="text-sm font-bold text-text-primary">{exam.name}</p>
        <p className="text-xs text-text-secondary">{examDates(exam)}</p>
        <p className={`text-sm font-medium ${classes.line}`}>{line}</p>
      </Card>
    </li>
  );
}

/** The overview the tab opens on: what needs a School's attention, for the server's `today`. */
function ExamOverview({ exams, today }: { exams: ExamDataExam[]; today: string }) {
  const overview = nvsExamOverview(exams, today);
  return (
    <div className="space-y-6">
      {overview.toRecord.length > 0 && (
        <OverviewSection title="To record">
          <ul className={CARD_GRID}>
            {overview.toRecord.map((exam) => (
              <ToRecordCard key={exam.id} exam={exam} today={today} />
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
                  <span className="text-sm font-medium text-text-primary">{exam.name}</span>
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

  return { state, retry };
}

export default function ExamDataTab({ schoolUdise }: { schoolUdise: string }) {
  const { state, retry } = useExamData(schoolUdise);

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

  const { exams } = state.data;
  // No exam is picked on load: the tab opens on the overview.
  if (exams.length === 0) {
    return (
      <Card elevation="sm" className="p-6 text-center">
        <p className="text-sm text-text-muted">No NVS Exams to show yet.</p>
      </Card>
    );
  }

  return <ExamOverview exams={exams} today={state.data.today} />;
}
