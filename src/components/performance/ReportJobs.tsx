"use client";

import { useEffect, type ReactNode } from "react";
import type { ReportJob, ReportJobStatus } from "@/types/cumulative-report";

// The report-job list the combined and cumulative report cards share.

const ACTIVE: ReportJobStatus[] = ["queued", "started", "processing"];
const POLL_MS = 4000;

const STATUS_STYLE: Record<ReportJobStatus, string> = {
  queued: "bg-bg-card-alt text-text-muted border-border",
  started: "bg-accent/10 text-accent border-accent/30",
  processing: "bg-accent/10 text-accent border-accent/30",
  done: "bg-success-bg text-success border-success",
  errored: "bg-danger-bg text-danger border-danger",
};

const STATUS_LABEL: Record<ReportJobStatus, string> = {
  queued: "Queued",
  started: "Started",
  processing: "Processing",
  done: "Ready",
  errored: "Failed",
};

export function formatTime(iso: string): string {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleString();
}

function createdAtMs(job: ReportJob): number {
  const t = new Date(job.created_at).getTime();
  return isNaN(t) ? 0 : t;
}

// Each regenerate fully replaces the PDF, so show only the newest run — plus
// the newest finished one while a rebuild is in flight or failed, so the last
// good download doesn't vanish.
export function visibleJobs<T extends ReportJob>(jobs: T[]): T[] {
  const sorted = [...jobs].sort((a, b) => createdAtMs(b) - createdAtMs(a));
  const latest = sorted[0];
  if (!latest) return [];
  if (latest.status === "done") return [latest];
  const latestDone = sorted.find((job) => job.status === "done");
  return latestDone ? [latest, latestDone] : [latest];
}

/** Calls `refresh` every few seconds while any job is still in flight. */
export function useJobPolling(jobs: ReportJob[], refresh: () => void) {
  const hasActive = jobs.some((j) => ACTIVE.includes(j.status));
  useEffect(() => {
    if (!hasActive) return;
    const timer = setInterval(refresh, POLL_MS);
    return () => clearInterval(timer);
  }, [hasActive, refresh]);
}

interface ListProps<T extends ReportJob> {
  jobs: T[];
  /** False for read-only callers: the retry route 403s them, so the button is
   *  withheld rather than offered as a click that fails. */
  canRetry: boolean;
  onRetry: (jobId: string) => void;
  /** Extra text on a job's line, such as the tests it covers. */
  describe?: (job: T) => ReactNode;
  /** What a roster student with no report is called. */
  missingLabel?: string;
}

export function ReportJobList<T extends ReportJob>({ jobs, canRetry, onRetry, describe, missingLabel = "missing" }: ListProps<T>) {
  return (
    <ul className="divide-y divide-border">
      {visibleJobs(jobs).map((job) => (
        <li key={job.job_id} className="py-2 flex items-center justify-between gap-3 flex-wrap">
          <JobSummary job={job} detail={describe?.(job)} missingLabel={missingLabel} />
          <JobActions job={job} canRetry={canRetry} onRetry={onRetry} />
        </li>
      ))}
    </ul>
  );
}

function JobSummary({ job, detail, missingLabel }: { job: ReportJob; detail?: ReactNode; missingLabel: string }) {
  return (
    <div className="flex items-center gap-2 flex-wrap">
      <span
        className={`px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide rounded border ${STATUS_STYLE[job.status]}`}
      >
        {STATUS_LABEL[job.status]}
      </span>
      <span className="text-xs text-text-muted">{formatTime(job.created_at)}</span>
      {detail && <span className="text-xs text-text-muted">{detail}</span>}
      {job.status === "done" && job.matched_count != null && (
        <span className="text-xs text-text-muted">
          {job.matched_count} of {job.student_count} students
          {job.missing_count ? ` · ${job.missing_count} ${missingLabel}` : ""}
        </span>
      )}
      {job.status === "errored" && job.error && (
        <span className="text-xs text-danger">{job.error}</span>
      )}
    </div>
  );
}

function JobActions({
  job,
  canRetry,
  onRetry,
}: {
  job: ReportJob;
  canRetry: boolean;
  onRetry: (jobId: string) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      {job.status === "done" && job.download_url && (
        <a
          href={job.download_url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center justify-center px-3 py-1.5 min-h-[36px] text-xs font-bold uppercase tracking-wide rounded-lg bg-accent text-text-on-accent hover:opacity-90"
        >
          Download
        </a>
      )}
      {job.status === "errored" && canRetry && (
        <button
          onClick={() => onRetry(job.job_id)}
          className="px-3 py-1.5 min-h-[36px] text-xs font-bold uppercase tracking-wide rounded-lg bg-bg-card-alt text-text-primary border border-border hover:border-accent/50"
        >
          Retry
        </button>
      )}
    </div>
  );
}
