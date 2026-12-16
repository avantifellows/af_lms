"use client";

import { useCallback, useEffect, useState } from "react";
import { examStream, hasCumulativeReport } from "@/lib/student-support-rules";
import type {
  CumulativeDesign,
  CumulativeReport,
  CumulativeReportJob,
  CumulativeReportsData,
  CumulativeTest,
} from "@/types/cumulative-report";
import { ReportJobList, formatTime, useJobPolling } from "../ReportJobs";

interface Props {
  schoolUdise: string;
  grade: number;
  program: string;
  stream?: string;
}

const EXAM_LABEL: Record<CumulativeDesign, string> = { jee: "JEE Main", neet: "NEET" };
const DESIGN_FOR: Record<"engineering" | "medical", CumulativeDesign> = { engineering: "jee", medical: "neet" };

/** "2026-11-21" → "21 Nov". Read as UTC so no timezone moves the day. */
function shortDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

const testText = (t: CumulativeTest) => `${t.label} (${shortDate(t.date)})`;

function coverage(job: CumulativeReportJob) {
  const latest = job.tests?.at(-1);
  return latest && `${job.tests.length} tests, up to ${testText(latest)}`;
}

async function failureMessage(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch(() => null);
  return body?.error || fallback;
}

/** Sends a POST; resolves to the message to show when it fails, else null. */
async function post(url: string, body: object | null, fallback: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      method: "POST",
      ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
    });
    return res.ok ? null : await failureMessage(res, fallback);
  } catch {
    return fallback;
  }
}

/**
 * Cumulative student reports: one printable PDF of every student's report over
 * the cohort's last 3 AIATs, AIETs and mock tests. A block per exam the cohort
 * writes (the stream filter keeps its own). Shows nothing where there is no
 * report to offer.
 */
export default function CumulativeReportCard({ schoolUdise, grade, program, stream }: Props) {
  const [reports, setReports] = useState<CumulativeReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const base = `/api/quiz-analytics/${schoolUdise}/cumulative-reports`;
  const scope = new URLSearchParams({ grade: String(grade), program }).toString();

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`${base}?${scope}`, { cache: "no-store" });
      if (!res.ok) throw new Error("not ok");
      const data: CumulativeReportsData = await res.json();
      setReports(data.reports);
      setLoadError(null);
    } catch {
      setLoadError("Failed to load the cumulative report");
    } finally {
      setLoading(false);
    }
  }, [base, scope]);

  // StudentSupport remounts this on a grade or program change, so old reports never linger.
  useEffect(() => {
    refresh();
  }, [refresh]);

  useJobPolling(
    reports.flatMap((r) => r.jobs),
    refresh
  );

  const exam = examStream(stream);
  const shown = exam ? reports.filter((r) => r.design === DESIGN_FOR[exam]) : reports;
  // Holds the card's place while it loads, where a report is likely, so the page doesn't jump.
  const placeholder = loading && hasCumulativeReport(program, grade);
  if (shown.length === 0 && !loadError && !placeholder) return null;

  return (
    <section className="bg-bg-card-alt border border-border rounded-lg p-4 space-y-3">
      <div>
        <h3 className="text-sm font-bold uppercase tracking-wide text-text-primary">Cumulative student reports</h3>
        <p className="text-xs text-text-muted mt-0.5">
          One printable PDF of every student&apos;s report over the last 3 AIATs, AIETs and mock tests. Retests, and
          tests that under 20% of students wrote, are left out.
        </p>
      </div>
      {placeholder && <p className="border-t border-border pt-3 min-h-14 text-xs text-text-muted">Loading…</p>}
      {loadError && <ErrorNotice message={loadError} />}
      {shown.map((report) => (
        <ExamReport
          key={report.design}
          report={report}
          onGenerate={(regenerate) =>
            post(base, { grade, program, design: report.design, regenerate }, "Failed to start report")
          }
          onRetry={(jobId) => post(`${base}/${encodeURIComponent(jobId)}/retry?${scope}`, null, "Failed to retry")}
          refresh={refresh}
        />
      ))}
    </section>
  );
}

function ErrorNotice({ message }: { message: string }) {
  return (
    <div role="alert" className="p-2 bg-danger-bg border border-danger text-danger rounded text-xs">
      {message}
    </div>
  );
}

/** One exam's report. It keeps its own progress and error, so the other exam's
 *  clicks and polling never clear them. */
function ExamReport({
  report,
  onGenerate,
  onRetry,
  refresh,
}: {
  report: CumulativeReport;
  onGenerate: (regenerate: boolean) => Promise<string | null>;
  onRetry: (jobId: string) => Promise<string | null>;
  refresh: () => Promise<void>;
}) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (action: Promise<string | null>) => {
    setSubmitting(true);
    setError(null);
    const failure = await action;
    setError(failure);
    if (!failure) await refresh();
    setSubmitting(false);
  };

  const { design, tests, jobs, blocked_reason: reason } = report;
  const alreadyGenerated = reason === "already_generated";
  const exam = EXAM_LABEL[design];
  const action = alreadyGenerated ? "Regenerate" : "Generate cumulative";
  return (
    <div className="border-t border-border pt-3 space-y-2">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0 flex-1 basis-60">
          <h4 className="text-sm font-bold text-text-primary">
            {exam} · {tests.length} {tests.length === 1 ? "test" : "tests"}
          </h4>
          <p className="text-xs text-text-muted">{tests.map(testText).join(", ")}</p>
        </div>
        <button
          type="button"
          aria-label={`${action}: ${exam}`}
          onClick={() => run(onGenerate(alreadyGenerated))}
          disabled={submitting || (!report.can_generate && !alreadyGenerated)}
          className="px-4 py-2 min-h-[44px] text-xs md:text-sm font-bold uppercase tracking-wide rounded-lg bg-accent text-text-on-accent shadow-sm transition-colors hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {submitting ? "Starting…" : action}
        </button>
      </div>
      {error && <ErrorNotice message={error} />}
      {report.blocked_message && !alreadyGenerated && (
        <p className="p-2 bg-bg-card border border-border text-text-muted rounded text-xs">
          {report.blocked_message}
          {reason === "session_not_ended" && report.session_end_time && (
            <> Session ends {formatTime(report.session_end_time)}.</>
          )}
        </p>
      )}
      {jobs.length > 0 && (
        <ReportJobList
          jobs={jobs}
          canRetry={reason !== "read_only" && !submitting}
          onRetry={(jobId) => run(onRetry(jobId))}
          describe={coverage}
          missingLabel="with no result in these tests"
        />
      )}
    </div>
  );
}
