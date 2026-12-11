"use client";

// The School page's Exam Data Tab (#613, NVS Schools only). Loads the year's
// visible NVS Exams from the read endpoint (shape in `@/types/exam-data`) and
// lists them by name with their registration dates. A failed load shows an
// error with Retry, never an empty list.
import { useCallback, useEffect, useRef, useState } from "react";

import { Button, Card } from "@/components/ui";
import type { ExamDataExam, ExamDataResponse } from "@/types/exam-data";

type LoadState = { status: "loading" } | { status: "failed" } | { status: "loaded"; data: ExamDataResponse };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-11-01" → "1 Nov 2026". The date is an IST calendar date already; no time zone applies. */
function formatExamDate(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

function examDates({ opensOn, closesOn }: ExamDataExam): string {
  if (opensOn == null && closesOn == null) return "Dates not set";
  const opens = opensOn == null ? "not set" : formatExamDate(opensOn);
  const closes = closesOn == null ? "not set" : formatExamDate(closesOn);
  return `Opens ${opens} · Closes ${closes}`;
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
  if (exams.length === 0) {
    return (
      <Card elevation="sm" className="p-6 text-center">
        <p className="text-sm text-text-muted">No NVS Exams to show yet.</p>
      </Card>
    );
  }

  return (
    <Card elevation="sm" className="p-4">
      <ul aria-label="NVS Exams" className="divide-y divide-border">
        {exams.map((exam) => (
          <li key={exam.id} className="flex flex-col gap-0.5 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
            <span className="text-sm font-medium text-text-primary">{exam.name}</span>
            <span className="text-xs text-text-muted">{examDates(exam)}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
