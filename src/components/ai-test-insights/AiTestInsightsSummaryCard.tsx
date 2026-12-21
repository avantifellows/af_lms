"use client";

// Summary card on the AI Test Insights Student page (physical centres only):
// test picker (newest first, at least one ticked, read-only for viewers),
// request generation with duplicate confirmation, 10 s status polling while
// `queued`/`running`, and completed summary (`TestInsightSummary`). Reports the
// shown request via `onRequestChange` so Session Notes knows what is open.
import { AlertCircle, AlertTriangle, Loader2 } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";

import TestInsightSummary from "@/components/ai-test-insights/TestInsightSummary";
import { Button, Card, Modal } from "@/components/ui";
import { RetryAlert } from "@/components/ui/RetryAlert";
import {
  AI_GENERATED_NOTE,
  AI_TEST_INSIGHTS_TEST_FORMAT_LABELS,
  aiTestInsightsRequestStatusUrl,
  formatInsightSessionDate,
  isInsightRequestInProgress,
  ALREADY_RUNNING_OTHER_SOURCE_CODE,
  NO_LINKED_USER_CODE,
  NO_LINKED_USER_MESSAGE,
  NOT_CONFIGURED_CODE,
  type AiTestInsightsCreateRequestResponse,
  type AiTestInsightsRequestStatusResponse,
  type AiTestInsightsTest,
  type AiTestInsightsTestsState,
  type InsightRequestView,
} from "@/lib/ai-test-insights-shared";
import { outcomeMessage } from "@/lib/ai-test-insights-outcomes";

const LAST_TICK_HINT_ID = "ai-test-insights-last-tick-hint";

const IN_PROGRESS_MESSAGES = {
  queued: "Waiting to start. This can take about 2 minutes if the server was asleep.",
  running: "Writing the Summary. This usually takes about 4 minutes.",
} as const;

const NOT_CONFIGURED_MESSAGE = "Summary generation is not set up in this environment.";
const REQUEST_FAILED_MESSAGE = "The Summary could not be requested. Try again.";
const EXISTING_NOTE = "A Summary for these tests already exists";
const GENERATE_AGAIN_TITLE_ID = "ai-test-insights-generate-again-title";
const GENERATE_AGAIN_TEXT =
  "This keeps the earlier Summary and writes a new one for these tests. It takes about 4 minutes.";

/** How often the card asks for the status of a `queued` or `running` request. */
const POLL_INTERVAL_MS = 10_000;

/** `65_000` → `1 min 5 s`; under a minute, seconds only. */
export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  return minutes === 0 ? `${seconds} s` : `${minutes} min ${seconds % 60} s`;
}

/** A clock that ticks once a second, in whole seconds since the epoch. */
function subscribeToSeconds(onTick: () => void): () => void {
  const timer = setInterval(onTick, 1000);
  return () => clearInterval(timer);
}
const currentSecond = () => Math.floor(Date.now() / 1000);
/** Null on the server, so the server and the browser's first render agree. */
const noSecondOnServer = () => null;

/** Now, in milliseconds, updated once a second; null while rendering on the server. */
export function useNow(): number | null {
  const second = useSyncExternalStore(subscribeToSeconds, currentSecond, noSecondOnServer);
  return second === null ? null : second * 1000;
}

/** A `queued` or `running` request: what it is doing and for how long. */
function InProgress({ request }: { request: InsightRequestView & { state: "queued" | "running" } }) {
  const now = useNow();
  return (
    <div role="status" className="mb-4 flex items-start gap-3 rounded-lg border border-brand-blue/60 bg-info-bg p-4">
      <Loader2 aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-accent" />
      <div className="min-w-0">
        <p className="text-sm font-medium text-text-primary">{IN_PROGRESS_MESSAGES[request.state]}</p>
        {now !== null && (
          <p className="mt-1 font-mono text-sm tabular-nums text-text-secondary">
            {formatElapsed(now - Date.parse(request.requestedAt))} elapsed
          </p>
        )}
        <p className="mt-1 text-xs text-text-muted">You can leave this page and come back.</p>
      </div>
    </div>
  );
}

/**
 * A request that ended `no_data` or `failed`: why, in plain words, and for an
 * editor "Try again", which sends the same tests again.
 */
function NoSummary({
  request,
  canEdit,
  submitting,
  onTryAgain,
}: {
  request: InsightRequestView & { state: "no_data" | "failed" };
  canEdit: boolean;
  submitting: boolean;
  onTryAgain: () => void;
}) {
  const isFailed = request.state === "failed";
  return (
    <div
      role="status"
      className={`mb-4 flex items-start gap-3 rounded-lg border p-4 ${
        isFailed ? "border-danger/30 bg-danger-bg" : "border-warning-border/40 bg-warning-bg"
      }`}
    >
      {isFailed ? (
        <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
      ) : (
        <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-warning-text" />
      )}
      <div className="flex min-w-0 flex-1 flex-col items-start gap-3">
        <div>
          {!isFailed && <p className="text-sm font-semibold text-warning-text">No Summary could be made</p>}
          <p className={`text-sm ${isFailed ? "font-medium text-danger" : "text-text-secondary"}`}>
            {outcomeMessage(request.outcomeCode)}
          </p>
        </div>
        {canEdit && (
          <Button variant="secondary" onClick={onTryAgain} disabled={submitting}>
            Try again
          </Button>
        )}
      </div>
    </div>
  );
}

/** The tests, newest first; `locked` while a request is in progress or for viewers. */
export function TestPicker({
  tests,
  ticked,
  canEdit,
  locked,
  onToggle,
  legend,
}: {
  tests: AiTestInsightsTest[];
  ticked: ReadonlySet<string>;
  canEdit: boolean;
  locked: boolean;
  onToggle: (id: string) => void;
  legend?: string;
}) {
  const showLastTickHint = canEdit && !locked && ticked.size === 1;
  return (
    <fieldset className="max-w-2xl">
      <legend className="mb-2 text-xs font-bold uppercase tracking-wide text-text-muted">
        {legend ?? (canEdit ? "Tests this Summary covers" : "Tests")}
      </legend>
      <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
        {tests.map((test) => {
          const isTicked = ticked.has(test.id);
          const isLastTick = isTicked && ticked.size === 1;
          return (
            <li key={test.id}>
              <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 transition-colors hover:bg-hover-bg has-[:checked]:bg-bg has-[:disabled]:cursor-default has-[:disabled]:hover:bg-transparent">
                <input
                  type="checkbox"
                  value={test.id}
                  checked={isTicked}
                  disabled={!canEdit || locked || isLastTick}
                  aria-describedby={showLastTickHint && isLastTick ? LAST_TICK_HINT_ID : undefined}
                  onChange={() => onToggle(test.id)}
                  className="h-4 w-4 shrink-0 accent-accent"
                />
                <span className="min-w-0">
                  <span className="block break-words text-sm font-medium text-text-primary">{test.name}</span>
                  <span className="block text-xs text-text-muted">
                    <span className="font-mono tabular-nums">{formatInsightSessionDate(test.date)}</span> ·{" "}
                    {AI_TEST_INSIGHTS_TEST_FORMAT_LABELS[test.format]}
                  </span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      {showLastTickHint && (
        <p id={LAST_TICK_HINT_ID} className="mt-2 text-xs text-text-muted">
          At least one test stays ticked.
        </p>
      )}
    </fieldset>
  );
}

/**
 * The loaded picker and Generate. Mounted once per load, so a reload (Retry)
 * starts again with every test ticked. While a request is in progress the
 * picker shows that request's tests, locked.
 */
function PickerAndGenerate({
  tests,
  canEdit,
  request,
  submitting,
  onGenerate,
}: {
  tests: AiTestInsightsTest[];
  canEdit: boolean;
  request: InsightRequestView | null;
  submitting: boolean;
  onGenerate: (selectedTestIds: string[], generateAgain?: boolean) => void;
}) {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(tests.map((test) => test.id)));
  const [confirming, setConfirming] = useState(false);
  const inProgress = isInsightRequestInProgress(request);
  // The picker's order: newest first.
  const tickedIds = tests.filter((test) => ticked.has(test.id)).map((test) => test.id);
  const again = request?.state === "completed" && sameTests(request.selectedTestIds, ticked);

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
    <>
      <TestPicker
        tests={tests}
        ticked={inProgress && request ? new Set(request.selectedTestIds) : ticked}
        canEdit={canEdit}
        locked={inProgress}
        onToggle={toggle}
      />
      {canEdit && !inProgress && (
        <GenerateButton
          disabled={submitting}
          label={again ? "Generate again" : "Generate"}
          onClick={() => (again ? setConfirming(true) : onGenerate(tickedIds))}
        />
      )}
      <Modal
        open={confirming}
        onClose={() => setConfirming(false)}
        aria-labelledby={GENERATE_AGAIN_TITLE_ID}
        className="max-w-md p-6"
      >
        <h3 id={GENERATE_AGAIN_TITLE_ID} className="text-lg font-bold uppercase tracking-wide text-text-primary">
          Generate again?
        </h3>
        <p className="mt-2 text-sm text-text-secondary">{GENERATE_AGAIN_TEXT}</p>
        <div className="mt-6 flex justify-end gap-3">
          <Button variant="secondary" onClick={() => setConfirming(false)}>
            Cancel
          </Button>
          <Button
            onClick={() => {
              setConfirming(false);
              onGenerate(tickedIds, true);
            }}
          >
            Generate again
          </Button>
        </div>
      </Modal>
    </>
  );
}

/** The ticked tests are exactly a request's tests. */
function sameTests(selectedTestIds: string[], ticked: ReadonlySet<string>): boolean {
  return selectedTestIds.length === ticked.size && selectedTestIds.every((id) => ticked.has(id));
}

function GenerateButton({
  disabled,
  label = "Generate",
  onClick,
}: {
  disabled: boolean;
  label?: "Generate" | "Generate again";
  onClick?: () => void;
}) {
  return (
    <div className="mt-4">
      <Button onClick={onClick} disabled={disabled}>
        {label}
      </Button>
    </div>
  );
}

function CardBody({
  tests,
  canEdit,
  onRetry,
  request,
  submitting,
  onGenerate,
}: {
  tests: AiTestInsightsTestsState;
  canEdit: boolean;
  onRetry: () => void;
  request: InsightRequestView | null;
  submitting: boolean;
  onGenerate: (selectedTestIds: string[], generateAgain?: boolean) => void;
}) {
  // No tests to send: Generate is shown off, unless a request is in progress.
  const generateOff = canEdit && !isInsightRequestInProgress(request) && <GenerateButton disabled />;
  if (tests.status === "loading") {
    return (
      <>
        <p className="py-6 text-center text-sm text-text-muted">Loading tests…</p>
        {generateOff}
      </>
    );
  }
  if (tests.status === "failed") {
    return (
      <>
        <RetryAlert onRetry={onRetry}>Tests could not be loaded</RetryAlert>
        {generateOff}
      </>
    );
  }
  if (tests.tests.length === 0) {
    return (
      <>
        <p className="py-6 text-center text-sm text-text-muted">
          This student has no submitted Major, Full Syllabus or Mock test this year.
        </p>
        {generateOff}
      </>
    );
  }
  return (
    <PickerAndGenerate
      tests={tests.tests}
      canEdit={canEdit}
      request={request}
      submitting={submitting}
      onGenerate={onGenerate}
    />
  );
}

type PostGenerateOptions = {
  notConfiguredMessage?: string;
  requestFailedMessage?: string;
  useServerError?: boolean;
};

type PostGenerateBody = Partial<AiTestInsightsCreateRequestResponse> & {
  code?: string;
  error?: string;
};

/** Maps a non-OK Generate response to the error message shown in the card. */
function postGenerateErrorMessage(
  status: number,
  body: PostGenerateBody | null,
  options: PostGenerateOptions = {},
): string {
  const {
    notConfiguredMessage = NOT_CONFIGURED_MESSAGE,
    requestFailedMessage = REQUEST_FAILED_MESSAGE,
    useServerError = false,
  } = options;
  const code = body?.code;
  const serverError = typeof body?.error === "string" ? body.error : null;

  if (status === 409 && code === NO_LINKED_USER_CODE) return NO_LINKED_USER_MESSAGE;
  if (status === 503 && code === NOT_CONFIGURED_CODE) return notConfiguredMessage;
  // A Blended Learning run holds the Student's one slot: trying again at once won't help.
  if (status === 409 && code === ALREADY_RUNNING_OTHER_SOURCE_CODE && serverError !== null) {
    return serverError;
  }
  if (useServerError && (status === 409 || status === 422) && serverError !== null) {
    return serverError;
  }
  return requestFailedMessage;
}

/** Posts Generate; returns the request to show and whether it already existed, or the message to show instead. */
export async function postGenerate(
  url: string,
  selectedTestIds: string[],
  generateAgain: boolean,
  options?: PostGenerateOptions,
): Promise<{ request: InsightRequestView; existing: boolean } | { error: string }> {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(generateAgain ? { selectedTestIds, generateAgain: true } : { selectedTestIds }),
    });
    const body = (await response.json().catch(() => null)) as PostGenerateBody | null;
    if (response.ok && body?.request) return { request: body.request, existing: body.outcome === "existing" };
    return { error: postGenerateErrorMessage(response.status, body, options) };
  } catch {
    // A network failure reads as any other failure.
    return { error: options?.requestFailedMessage ?? REQUEST_FAILED_MESSAGE };
  }
}

/** The request as the status route reads it now; null when the poll failed. */
async function pollRequest(url: string): Promise<InsightRequestView | null> {
  try {
    const response = await fetch(url, { cache: "no-store" });
    if (!response.ok) return null;
    const body = (await response.json().catch(() => null)) as Partial<AiTestInsightsRequestStatusResponse> | null;
    return body?.request ?? null;
  } catch {
    return null;
  }
}

/**
 * Polls the shown request every 10 seconds while it is `queued` or `running`
 * and hands each answer for the same request to `onUpdate`. Stops when the
 * request reaches a final state, another request is shown or the card goes.
 * A failed poll changes nothing; the next tick tries again. One poll at a time.
 */
export function useRequestPolling(
  requestsUrl: string,
  request: InsightRequestView | null,
  onUpdate: (request: InsightRequestView) => void,
) {
  const inProgress = isInsightRequestInProgress(request);
  const requestKey = request?.requestKey ?? null;

  useEffect(() => {
    if (!inProgress || requestKey === null) return;
    const url = aiTestInsightsRequestStatusUrl(requestsUrl, requestKey);
    let active = true;
    let polling = false;
    const timer = setInterval(async () => {
      if (polling) return;
      polling = true;
      const next = await pollRequest(url);
      polling = false;
      if (active && next?.requestKey === requestKey) onUpdate(next);
    }, POLL_INTERVAL_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [requestsUrl, requestKey, inProgress, onUpdate]);
}

export default function AiTestInsightsSummaryCard({
  tests,
  canEdit,
  onRetry,
  requestsUrl,
  initialRequest = null,
  onRequestChange,
}: {
  /** The page's read of the test picker route. */
  tests: AiTestInsightsTestsState;
  /** Feature access is `edit`; otherwise the picker is read-only and there is no Generate. */
  canEdit: boolean;
  /** Reads the tests again. */
  onRetry: () => void;
  /** The create route for this Student. */
  requestsUrl: string;
  /** The Student's latest request, read by the page on the server. */
  initialRequest?: InsightRequestView | null;
  /** Told the request the card shows, on load and on each change. */
  onRequestChange?: (request: InsightRequestView | null) => void;
}) {
  const [request, setRequest] = useState<InsightRequestView | null>(initialRequest);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The shown request is the `existing` answer to the last Generate. */
  const [existing, setExisting] = useState(false);
  useRequestPolling(requestsUrl, request, setRequest);
  useEffect(() => {
    onRequestChange?.(request);
  }, [request, onRequestChange]);

  async function generate(selectedTestIds: string[], generateAgain = false) {
    setSubmitting(true);
    setError(null);
    const result = await postGenerate(requestsUrl, selectedTestIds, generateAgain);
    if ("request" in result) {
      setRequest(result.request);
      setExisting(result.existing);
    } else {
      setError(result.error);
    }
    setSubmitting(false);
  }

  return (
    <section aria-label="Summary">
      <Card elevation="sm" className="p-4 sm:p-6">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-border pb-3">
          <h2 className="text-sm font-bold uppercase tracking-wide text-text-primary">Summary</h2>
          <p className="text-xs text-text-muted">{AI_GENERATED_NOTE}</p>
        </div>
        {request && (request.state === "queued" || request.state === "running") && (
          <InProgress request={{ ...request, state: request.state }} />
        )}
        {existing && request?.state === "completed" && (
          <p role="status" className="mb-3 text-sm font-medium text-text-primary">
            {EXISTING_NOTE}
          </p>
        )}
        {request?.state === "completed" && (
          <div className="mb-6 border-b border-border pb-6">
            <TestInsightSummary key={request.requestKey} request={request} tests={tests} requestsUrl={requestsUrl} />
          </div>
        )}
        {request && (request.state === "no_data" || request.state === "failed") && (
          <NoSummary
            request={{ ...request, state: request.state }}
            canEdit={canEdit}
            submitting={submitting}
            // Always a new request: `generateAgain` stops the create route from
            // answering with an earlier completed Summary of the same tests,
            // and the new insert closes a stalled request in the same transaction.
            onTryAgain={() => generate(request.selectedTestIds, true)}
          />
        )}
        <CardBody
          tests={tests}
          canEdit={canEdit}
          onRetry={onRetry}
          request={request}
          submitting={submitting}
          onGenerate={generate}
        />
        {error && (
          <p role="alert" className="mt-3 text-sm text-danger">
            {error}
          </p>
        )}
      </Card>
    </section>
  );
}
