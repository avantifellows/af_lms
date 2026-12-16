"use client";

// Optional Test Insight card on `/blended-learning/students/[id]/log`:
// sits first in the form column above Session details. Reuses the polling hook,
// request poster, test picker, elapsed clock, Markdown renderer, and hidden-iframe
// PDF download from `@/components/ai-test-insights/*`.
//
// States:
// - Before (idle): test picker (all ticked), "Generate Test Insight", "Takes about 4 minutes."
// - Generating: spinner, elapsed clock, selected tests' names, leave-and-return note;
//   notifies parent immediately on click so the rest of the Log page disables.
// - Ready: rendered text, small grey AI note, "Made <date> · from N tests", Download PDF,
//   "Generate again" (reopens picker with Cancel), and "Saved with this conversation"
//   only while What happened = Conversation.
// The page it was given can be out of date: opened before another tab's Generate,
// or brought back by the browser's Back button without asking the server. So the
// card reads its state again when it opens, when the tab is returned to, when a
// save is refused and when the answer to Generate was lost.
// - Failed / no_data: Mentor-appropriate outcome message + "Try again", plus any
//   previous unused completed Test Insight below it (which stays attachable on Save).
import { AlertCircle, AlertTriangle, Loader2 } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";

import {
  formatElapsed,
  postGenerate,
  TestPicker,
  useNow,
  useRequestPolling,
} from "@/components/ai-test-insights/AiTestInsightsSummaryCard";
import {
  DownloadPdf,
  readSummaryText,
  SUMMARY_TEXT_FETCH,
} from "@/components/ai-test-insights/TestInsightSummary";
import TestInsightText from "@/components/ai-test-insights/TestInsightText";
import { Button, Card } from "@/components/ui";
import { RetryAlert } from "@/components/ui/RetryAlert";
import { useFetchWithRetry } from "@/hooks/use-fetch-with-retry";
import { blendedOutcomeMessage } from "@/lib/ai-test-insights-outcomes";
import {
  aiTestInsightsRequestPdfUrl,
  aiTestInsightsRequestSummaryUrl,
  BLENDED_TEST_INSIGHT_AI_NOTE,
  formatInsightSessionDate,
  insightRequestDateInIndia,
  insightTestNames,
  isInsightRequestInProgress,
  type AiTestInsightsTest,
  type AiTestInsightsTestsResponse,
  type AiTestInsightsTestsState,
  type InsightRequestView,
} from "@/lib/ai-test-insights-shared";

import type { Kind } from "./logEntryPayload";

const NOT_CONFIGURED_MESSAGE = "Test Insight generation is not set up in this environment.";
const REQUEST_FAILED_MESSAGE = "The Test Insight could not be requested. Try again.";

async function readTests(response: Response): Promise<AiTestInsightsTestsState> {
  const body = (await response.json().catch(() => null)) as Partial<AiTestInsightsTestsResponse> | null;
  return response.ok && Array.isArray(body?.tests)
    ? { status: "loaded", tests: body.tests }
    : { status: "failed" };
}

const NO_STORE_FETCH: RequestInit = { cache: "no-store" };

/**
 * The status route reads a run as failed after 20 minutes. If it can't be
 * reached at all by then, the card does the same, so the page never stays disabled.
 */
const GIVE_UP_AFTER_MS = 21 * 60_000;

type CurrentState = { request: InsightRequestView | null; previous: InsightRequestView | null };

/** The card's state as the server has it now; null when it could not be read. */
async function readCurrentState(requestsUrl: string): Promise<CurrentState | null> {
  try {
    const response = await fetch(requestsUrl, NO_STORE_FETCH);
    if (!response.ok) return null;
    const body = (await response.json()) as Partial<CurrentState> & { available?: boolean };
    return body.available === true ? { request: body.request ?? null, previous: body.previous ?? null } : null;
  } catch {
    return null;
  }
}

function testCountLabel(count: number): string {
  return count === 1 ? "1 test" : `${count} tests`;
}

function madeMetaLine(request: InsightRequestView): string {
  const date = formatInsightSessionDate(insightRequestDateInIndia(request.requestedAt));
  return `Made ${date} · from ${testCountLabel(request.selectedTestIds.length)}`;
}

function GeneratingPanel({
  startedAtMs,
  selectedTestIds,
  tests,
}: {
  startedAtMs: number;
  selectedTestIds: string[];
  tests: AiTestInsightsTestsState;
}) {
  const now = useNow();
  const count = selectedTestIds.length;
  return (
    <div role="status" aria-live="polite" className="space-y-4">
      <div className="flex items-start gap-3">
        <Loader2
          aria-hidden="true"
          className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-accent motion-reduce:animate-none"
        />
        <div className="min-w-0">
          <p className="text-sm font-bold text-text-primary">Generating the Test Insight…</p>
          <p className="mt-0.5 text-sm text-text-secondary">
            This usually takes about 4 minutes.
            {now !== null && (
              <>
                {" "}
                {/* Hidden from the live region, which would read the clock out every second. */}
                <span aria-hidden="true">
                  <span className="font-mono tabular-nums">{formatElapsed(now - startedAtMs)}</span> so far.
                </span>
              </>
            )}
          </p>
        </div>
      </div>
      {count > 0 && (
        <p className="break-words text-xs text-text-secondary">
          From {testCountLabel(count)}: {insightTestNames(selectedTestIds, tests)}
        </p>
      )}
      <p className="border-t border-border pt-3 text-xs text-text-secondary">
        You can leave this page and come back.
      </p>
    </div>
  );
}

function FailedOutcomeBanner({
  request,
  disabled,
  onTryAgain,
}: {
  request: InsightRequestView & { state: "failed" | "no_data" };
  disabled: boolean;
  onTryAgain: () => void;
}) {
  const isFailed = request.state === "failed";
  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex items-start gap-3 rounded-lg border p-4 ${
        isFailed ? "border-danger/30 bg-danger-bg" : "border-warning-border/40 bg-warning-bg"
      }`}
    >
      {isFailed ? (
        <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
      ) : (
        <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-warning-text" />
      )}
      <div className="flex min-w-0 flex-1 flex-col items-start gap-3">
        <p className={`text-sm ${isFailed ? "font-medium text-danger" : "text-text-secondary"}`}>
          {blendedOutcomeMessage(request.outcomeCode)}
        </p>
        <Button type="button" variant="secondary" onClick={onTryAgain} disabled={disabled}>
          Try again
        </Button>
      </div>
    </div>
  );
}

function CompletedInsightView({
  request,
  requestsUrl,
  kind,
  pickingAgain,
  saving,
  onGenerateAgainClick,
}: {
  request: InsightRequestView;
  requestsUrl: string;
  kind: Kind;
  pickingAgain: boolean;
  saving: boolean;
  onGenerateAgainClick: () => void;
}) {
  const { state, retry } = useFetchWithRetry(
    aiTestInsightsRequestSummaryUrl(requestsUrl, request.requestKey),
    readSummaryText,
    SUMMARY_TEXT_FETCH,
  );
  return (
    <div className="space-y-4">
      <p className="text-xs text-text-muted tabular-nums">{madeMetaLine(request)}</p>
      {state.status === "loading" && (
        <p className="py-4 text-center text-sm text-text-muted">Loading the Test Insight…</p>
      )}
      {state.status === "failed" && (
        <RetryAlert onRetry={retry}>The Test Insight could not be loaded</RetryAlert>
      )}
      {state.status === "loaded" && <TestInsightText markdown={state.markdown} />}
      <p className="text-xs text-text-muted">{BLENDED_TEST_INSIGHT_AI_NOTE}</p>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
        <div className="min-w-0">
          {kind === "conversation" && (
            <p className="text-xs text-text-secondary">Saved with this conversation</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DownloadPdf url={aiTestInsightsRequestPdfUrl(requestsUrl, request.requestKey)} />
          {!pickingAgain && (
            <Button type="button" variant="secondary" onClick={onGenerateAgainClick} disabled={saving}>
              Generate again
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function PickerForm({
  tests,
  submitting,
  showCancel,
  onGenerate,
  onCancel,
}: {
  tests: AiTestInsightsTest[];
  submitting: boolean;
  showCancel: boolean;
  onGenerate: (selectedTestIds: string[]) => void;
  onCancel?: () => void;
}) {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(tests.map((test) => test.id)));
  const tickedIds = tests.filter((test) => ticked.has(test.id)).map((test) => test.id);

  function toggle(id: string) {
    setTicked((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        if (next.size === 1) return current;
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  return (
    <div className="space-y-4">
      <TestPicker
        tests={tests}
        ticked={ticked}
        canEdit={true}
        locked={submitting}
        onToggle={toggle}
        legend="Tests to include"
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" onClick={() => onGenerate(tickedIds)} disabled={submitting || tickedIds.length === 0}>
          Generate Test Insight
        </Button>
        {showCancel && onCancel && (
          <Button type="button" variant="secondary" onClick={onCancel} disabled={submitting}>
            Cancel
          </Button>
        )}
        <span className="text-xs text-text-muted">Takes about 4 minutes.</span>
      </div>
    </div>
  );
}

function PickerSection({
  tests,
  onRetryTests,
  submitting,
  showCancel,
  onGenerate,
  onCancel,
}: {
  tests: AiTestInsightsTestsState;
  onRetryTests: () => void;
  submitting: boolean;
  showCancel: boolean;
  onGenerate: (selectedTestIds: string[]) => void;
  onCancel?: () => void;
}) {
  if (tests.status === "loading") {
    return <p className="py-4 text-sm text-text-muted">Loading tests…</p>;
  }
  if (tests.status === "failed") {
    return (
      <div className="space-y-3">
        <RetryAlert onRetry={onRetryTests}>Tests could not be loaded</RetryAlert>
        {showCancel && onCancel && (
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    );
  }
  if (tests.tests.length === 0) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-text-secondary">
          This student has no submitted Major, Full Syllabus or Mock tests this year.
        </p>
        {showCancel && onCancel && (
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    );
  }
  return (
    <PickerForm
      tests={tests.tests}
      submitting={submitting}
      showCancel={showCancel}
      onGenerate={onGenerate}
      onCancel={onCancel}
    />
  );
}

export type TestInsightCardState = {
  /** True from the click on Generate until the request is refused or reaches a final state. */
  generating: boolean;
  /** The completed Test Insight to attach on Conversation save, or null when none is ready. */
  attachableRequestKey: string | null;
};

export function TestInsightCard({
  studentId,
  kind,
  initialRequest,
  initialPrevious = null,
  saving = false,
  refusedSaves = 0,
  onStateChange,
}: {
  studentId: number;
  kind: Kind;
  initialRequest: InsightRequestView | null;
  initialPrevious?: InsightRequestView | null;
  /** The Conversation is being saved, so no new run can start. */
  saving?: boolean;
  /** How many saves the server refused; each one reads the state again. */
  refusedSaves?: number;
  onStateChange: (state: TestInsightCardState) => void;
}) {
  const titleId = useId();
  const requestsUrl = `/api/blended-learning/students/${studentId}/test-insights/requests`;
  const testsUrl = `/api/blended-learning/students/${studentId}/test-insights/tests`;

  const [request, setRequest] = useState<InsightRequestView | null>(initialRequest);
  const [previous, setPrevious] = useState<InsightRequestView | null>(initialPrevious);
  const [submitting, setSubmitting] = useState(false);
  const [pendingStartMs, setPendingStartMs] = useState<number>(() => Date.now());
  const [pendingTestIds, setPendingTestIds] = useState<string[]>([]);
  const [pickingAgain, setPickingAgain] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState<string | null>(null);

  const { state: tests, retry: retryTests } = useFetchWithRetry(testsUrl, readTests, NO_STORE_FETCH);

  const handlePollUpdate = useCallback((next: InsightRequestView) => {
    setRequest(next);
    if (next.state === "completed") {
      setPrevious(null);
      setPickingAgain(false);
      setAnnouncement("Test Insight is ready.");
    } else if (next.state === "failed" || next.state === "no_data") {
      setAnnouncement("Test Insight could not be generated.");
    }
  }, []);

  useRequestPolling(requestsUrl, request, handlePollUpdate);

  // A read that Generate overtook is dropped: what Generate answers is newer.
  const generateCount = useRef(0);
  const generatePending = useRef(false);
  const refresh = useCallback(async () => {
    if (generatePending.current) return;
    const before = generateCount.current;
    const current = await readCurrentState(requestsUrl);
    if (!current || generateCount.current !== before) return;
    setRequest(current.request);
    setPrevious(current.previous);
  }, [requestsUrl]);

  useEffect(() => {
    const timer = setTimeout(() => void refresh(), 0);
    return () => clearTimeout(timer);
  }, [refresh, refusedSaves]);

  useEffect(() => {
    const onReturn = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [refresh]);

  const runningKey = isInsightRequestInProgress(request) ? (request?.requestKey ?? null) : null;
  useEffect(() => {
    if (runningKey === null) return;
    const timer = setTimeout(() => {
      setRequest((current) =>
        current?.requestKey === runningKey ? { ...current, state: "failed", outcomeCode: "timed_out" } : current,
      );
    }, GIVE_UP_AFTER_MS);
    return () => clearTimeout(timer);
  }, [runningKey]);

  const generating = submitting || isInsightRequestInProgress(request);

  // The completed Test Insight currently shown and attachable on Conversation save:
  // none while generating; otherwise the completed request, or the preserved
  // earlier completed Test Insight if a "Generate again" attempt failed.
  const completedInsight: InsightRequestView | null = generating
    ? null
    : request?.state === "completed"
      ? request
      : request && (request.state === "failed" || request.state === "no_data") && previous
        ? previous
        : null;

  const attachableRequestKey = completedInsight?.requestKey ?? null;

  // Report state changes to LogEntryForm; notify immediately when generating starts or ends.
  useEffect(() => {
    onStateChange({ generating, attachableRequestKey });
  }, [generating, attachableRequestKey, onStateChange]);

  // Focus the heading when generation finishes so keyboard/screen-reader users land on the result.
  const headingRef = useRef<HTMLHeadingElement>(null);
  const wasGenerating = useRef(generating);
  useEffect(() => {
    if (wasGenerating.current && !generating && (request?.state === "completed" || request?.state === "failed" || request?.state === "no_data")) {
      headingRef.current?.focus();
    }
    wasGenerating.current = generating;
  }, [generating, request?.state]);

  async function generate(selectedTestIds: string[], generateAgain: boolean) {
    // Preserve any currently completed Test Insight so a failed regeneration keeps it.
    const priorCompleted = completedInsight ?? previous;
    const priorRequest = request;
    generateCount.current += 1;
    generatePending.current = true;
    setPrevious(priorCompleted);
    setPendingTestIds(selectedTestIds);
    setPendingStartMs(Date.now());
    setSubmitting(true);
    setError(null);
    setAnnouncement(null);
    onStateChange({ generating: true, attachableRequestKey: null });

    const result = await postGenerate(requestsUrl, selectedTestIds, generateAgain, {
      notConfiguredMessage: NOT_CONFIGURED_MESSAGE,
      requestFailedMessage: REQUEST_FAILED_MESSAGE,
      useServerError: true,
    });

    if ("request" in result) {
      setRequest(result.request);
      setPickingAgain(false);
      if (result.request.state === "completed") {
        setPrevious(null);
        setAnnouncement("Test Insight is ready.");
      }
    } else {
      // Refused, or its answer was lost after the run was created: show what the
      // server has now, or the earlier state when that can't be read either.
      const current = await readCurrentState(requestsUrl);
      setRequest(current ? current.request : priorRequest);
      if (current) setPrevious(current.previous);
      if (!isInsightRequestInProgress(current?.request ?? null)) setError(result.error);
    }
    generatePending.current = false;
    setSubmitting(false);
  }

  const showOptional = !generating && !completedInsight && !request;
  const failedRequest =
    !generating && request !== null && (request.state === "failed" || request.state === "no_data")
      ? { ...request, state: request.state }
      : null;
  const showInitialPicker = !generating && !completedInsight && (!request || (failedRequest !== null && !previous));

  return (
    <section aria-labelledby={titleId}>
      <Card elevation="sm" className="space-y-4 p-4 sm:p-6">
        <h2
          ref={headingRef}
          tabIndex={-1}
          id={titleId}
          className="text-lg font-bold text-text-primary focus:outline-none"
        >
          Test Insight{showOptional && <> <span className="font-normal text-text-muted">(optional)</span></>}
        </h2>

        {announcement && (
          <p role="status" aria-live="polite" className="sr-only">
            {announcement}
          </p>
        )}

        {showOptional && (
          <p className="text-sm text-text-secondary">
            Generate one to prepare for the call, or skip this and go to Session details.
          </p>
        )}

        {generating && (
          <GeneratingPanel
            startedAtMs={
              request && isInsightRequestInProgress(request)
                ? Date.parse(request.requestedAt)
                : pendingStartMs
            }
            selectedTestIds={
              request && isInsightRequestInProgress(request)
                ? request.selectedTestIds
                : pendingTestIds
            }
            tests={tests}
          />
        )}

        {failedRequest && (
          <FailedOutcomeBanner
            request={failedRequest}
            disabled={submitting || saving}
            onTryAgain={() => void generate(failedRequest.selectedTestIds, true)}
          />
        )}

        {completedInsight && (
          <div className={failedRequest ? "border-t border-border pt-4" : undefined}>
            <CompletedInsightView
              key={completedInsight.requestKey}
              request={completedInsight}
              requestsUrl={requestsUrl}
              kind={kind}
              pickingAgain={pickingAgain}
              saving={saving}
              onGenerateAgainClick={() => {
                setError(null);
                setPickingAgain(true);
              }}
            />
          </div>
        )}

        {!generating && completedInsight && pickingAgain && (
          <div className="border-t border-border pt-4">
            <PickerSection
              tests={tests}
              onRetryTests={retryTests}
              submitting={submitting || saving}
              showCancel={true}
              onGenerate={(ids) => void generate(ids, true)}
              onCancel={() => {
                setError(null);
                setPickingAgain(false);
              }}
            />
          </div>
        )}

        {showInitialPicker && (
          <PickerSection
            tests={tests}
            onRetryTests={retryTests}
            submitting={submitting || saving}
            showCancel={false}
            onGenerate={(ids) => void generate(ids, failedRequest !== null)}
          />
        )}

        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </Card>
    </section>
  );
}
