"use client";

import { useCallback, useEffect, useState } from "react";
import type { ReportJob } from "@/types/cumulative-report";
import { ReportJobList, formatTime, useJobPolling } from "./ReportJobs";

interface Props {
  schoolUdise: string;
  sessionId: string;
  testName: string;
  grade: number;
  program?: string;
  stream?: string;
}

export default function CombinedReportPanel({
  schoolUdise,
  sessionId,
  testName,
  grade,
  program,
  stream,
}: Props) {
  const [jobs, setJobs] = useState<ReportJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Generation eligibility comes from the API rather than being recomputed here,
  // so the button can never disagree with what POST will actually allow.
  const [canGenerate, setCanGenerate] = useState(false);
  const [blockedMessage, setBlockedMessage] = useState<string | null>(null);
  const [blockedReason, setBlockedReason] = useState<string | null>(null);
  const [sessionEndTime, setSessionEndTime] = useState<string | null>(null);

  const base = `/api/quiz-analytics/${schoolUdise}/combined-reports`;

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(
        `${base}?session_id=${encodeURIComponent(sessionId)}`,
        { cache: "no-store" },
      );
      if (!res.ok) {
        if (res.status === 403) {
          const body = await res.json().catch(() => ({}));
          if (body?.code === "nvs_shared_session") {
            setJobs([]);
            setCanGenerate(false);
            setBlockedReason("nvs_shared_session");
            setBlockedMessage(
              "Combined reports aren't available for tests shared with JNV NVS students.",
            );
            setSessionEndTime(null);
            setError(null);
            return;
          }
        }
        throw new Error("Failed to load reports");
      }
      const data = await res.json();
      setJobs(data.jobs ?? []);
      setCanGenerate(Boolean(data.can_generate));
      setBlockedMessage(data.blocked_message ?? null);
      setBlockedReason(data.blocked_reason ?? null);
      setSessionEndTime(data.session_end_time ?? null);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load reports");
    } finally {
      setLoading(false);
    }
  }, [base, sessionId]);

  // Initial load + reload when the selected test changes.
  useEffect(() => {
    setLoading(true);
    setBlockedReason(null);
    setBlockedMessage(null);
    setError(null);
    refresh();
  }, [refresh]);

  useJobPolling(jobs, refresh);

  const generate = async (regenerate = false) => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(base, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          session_id: sessionId,
          test_name: testName || null,
          grade,
          program,
          stream,
          ...(regenerate ? { regenerate: true } : {}),
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Failed to start report");
      }
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to start report");
    } finally {
      setSubmitting(false);
    }
  };

  const retry = async (jobId: string) => {
    setError(null);
    try {
      const res = await fetch(`${base}/${jobId}/retry`, { method: "POST" });
      if (!res.ok) throw new Error("Failed to retry");
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to retry");
    }
  };

  // A finished report is the one blocked state ops can act on: the data behind it
  // may have been fixed since, so offer a deliberate rebuild rather than a dead end.
  const alreadyGenerated = blockedReason === "already_generated";
  // Read-only callers: the API 403s generate and retry alike, so hide Retry
  // rather than offer a click that fails. (The main button is already disabled
  // via can_generate=false with the read_only message.)
  const readOnly = blockedReason === "read_only";
  // Keep the label on "Regenerate" while the rebuild is in flight — it flips to
  // job_in_progress the moment the job is queued, and reverting the wording
  // mid-run reads as the button having reset.
  const hasFinishedReport = jobs.some((j) => j.status === "done");

  if (!loading && blockedReason === "nvs_shared_session") {
    return (
      <div className="bg-bg-card-alt border border-border rounded-lg p-4 space-y-2">
        <h3 className="text-sm font-bold uppercase tracking-wide text-text-primary">
          Combined student reports
        </h3>
        <p className="text-xs text-text-muted">
          {blockedMessage}
        </p>
      </div>
    );
  }

  return (
    <div className="bg-bg-card-alt border border-border rounded-lg p-4 space-y-3">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h3 className="text-sm font-bold uppercase tracking-wide text-text-primary">
            Combined student reports
          </h3>
          <p className="text-xs text-text-muted mt-0.5">
            Generate one printable PDF of every student&apos;s report for this test.
          </p>
        </div>
        <button
          onClick={() => generate(alreadyGenerated)}
          disabled={submitting || loading || (!canGenerate && !alreadyGenerated)}
          title={alreadyGenerated ? undefined : blockedMessage ?? undefined}
          className="px-4 py-2 min-h-[44px] text-xs md:text-sm font-bold uppercase tracking-wide rounded-lg bg-accent text-text-on-accent shadow-sm transition-colors hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {submitting
            ? "Starting…"
            : hasFinishedReport
              ? "Regenerate"
              : "Generate combined report"}
        </button>
      </div>

      {!loading && !alreadyGenerated && (
        <BlockedNotice
          message={blockedMessage}
          endTime={blockedReason === "session_not_ended" ? sessionEndTime : null}
        />
      )}

      {error && (
        <div className="p-2 bg-danger-bg border border-danger text-danger rounded text-xs">
          {error}
        </div>
      )}

      {loading ? (
        <p className="text-xs text-text-muted">Loading…</p>
      ) : jobs.length === 0 ? (
        <p className="text-xs text-text-muted">
          No reports generated yet for this test.
        </p>
      ) : (
        <ReportJobList jobs={jobs} canRetry={!readOnly} onRetry={retry} />
      )}
    </div>
  );
}

/** Not an error — the ordinary state of a test that is still open, or of a
 *  caller who can't generate. */
function BlockedNotice({ message, endTime }: { message: string | null; endTime: string | null }) {
  if (!message) return null;
  return (
    <div className="p-2 bg-bg-card border border-border text-text-muted rounded text-xs">
      {message}
      {endTime && <> Session ends {formatTime(endTime)}.</>}
    </div>
  );
}
