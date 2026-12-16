"use client";

// One completed Test Insight (#564, #565, #577), shared by the Summary card
// and the History timeline: its Summary text, read once from part 1's
// summary route and rendered as formatted Markdown, a "Download PDF" link to
// part 1's PDF route, the tests it was made from (named from the picker list;
// an id the list does not hold reads "an earlier test") and who asked for it
// and when. Both routes are reached through `requestsUrl`, which carries the
// page's `centre`. A failed text read shows an error with Retry here; a failed
// download keeps the page and shows a message with Retry. Nothing here polls,
// wakes or enqueues. Viewers read and download too.
import { Download } from "lucide-react";
import { useState, type MouseEvent } from "react";

import TestInsightMadeBy from "@/components/ai-test-insights/TestInsightMadeBy";
import TestInsightText from "@/components/ai-test-insights/TestInsightText";
import { RetryAlert } from "@/components/ui/RetryAlert";
import { useFetchWithRetry } from "@/hooks/use-fetch-with-retry";
import { NO_LEAVE_GUARD_ATTR } from "@/hooks/use-notes-navigation-guard";
import {
  aiTestInsightsRequestPdfUrl,
  aiTestInsightsRequestSummaryUrl,
  NOT_CONFIGURED_CODE,
  type AiTestInsightsPdfResponse,
  type AiTestInsightsSummaryResponse,
  type AiTestInsightsTestsState,
  type InsightRequestView,
} from "@/lib/ai-test-insights-shared";

export type SummaryTextState = { status: "loading" } | { status: "failed" } | { status: "loaded"; markdown: string };

/** The Summary text is read fresh each time, never from the browser's cache. */
export const SUMMARY_TEXT_FETCH: RequestInit = { cache: "no-store" };

export async function readSummaryText(response: Response): Promise<SummaryTextState> {
  const body = (await response.json().catch(() => null)) as Partial<AiTestInsightsSummaryResponse> | null;
  return response.ok && typeof body?.markdown === "string"
    ? { status: "loaded", markdown: body.markdown }
    : { status: "failed" };
}

const PDF_NOT_CONFIGURED_MESSAGE =
  "The PDF can't be downloaded here: Summary reading is not set up in this environment.";
const PDF_NOT_FOUND_MESSAGE = "The PDF of this Summary could not be found.";
const PDF_FAILED_MESSAGE = "The PDF could not be downloaded. Please try again.";

/**
 * Asks the PDF route for JSON: on success it answers the 60-second presigned
 * URL of the file. Otherwise the message to show: the route answers 404 (no
 * PDF), 503 (reading not set up) and 502 (unreadable).
 */
async function askForPdf(url: string): Promise<{ ok: true; fileUrl: string } | { ok: false; message: string }> {
  try {
    const response = await fetch(url, { headers: { Accept: "application/json" }, cache: "no-store" });
    const body = (await response.json().catch(() => null)) as
      | (Partial<AiTestInsightsPdfResponse> & { code?: string })
      | null;
    if (response.ok && typeof body?.url === "string") return { ok: true, fileUrl: body.url };
    if (response.status === 503 && body?.code === NOT_CONFIGURED_CODE) return { ok: false, message: PDF_NOT_CONFIGURED_MESSAGE };
    if (response.status === 404) return { ok: false, message: PDF_NOT_FOUND_MESSAGE };
  } catch {
    // A network failure reads as any other failure.
  }
  return { ok: false, message: PDF_FAILED_MESSAGE };
}

/** How long a hidden download iframe stays in the DOM before removal (matches the presigned URL TTL). */
const DOWNLOAD_IFRAME_CLEANUP_MS = 60_000;

/**
 * Starts a cross-origin file download (a presigned URL answering
 * `Content-Disposition: attachment`) inside a hidden iframe rather than
 * navigating the top window, so an armed `beforeunload` leave guard never
 * fires. The iframe is removed afterwards so repeated downloads do not pile up.
 */
function startHiddenDownload(fileUrl: string) {
  const iframe = document.createElement("iframe");
  iframe.style.display = "none";
  iframe.setAttribute("aria-hidden", "true");
  iframe.tabIndex = -1;
  iframe.src = fileUrl;
  document.body.appendChild(iframe);
  window.setTimeout(() => iframe.remove(), DOWNLOAD_IFRAME_CLEANUP_MS);
}

/**
 * "Download PDF" (#565). A plain click asks the route for the file's
 * presigned URL and starts the download in a hidden iframe; the store answers
 * it as an attachment (named `ai-summary-<student.id>-<date>.pdf`), so the
 * page stays and an armed leave guard never fires. Marked with
 * `NO_LEAVE_GUARD_ATTR` so `useNotesNavigationGuard` leaves plain clicks to
 * this handler. Any other answer keeps the Student page and shows a message
 * with Retry (PR #573 review: the bare link replaced the page with the JSON).
 * One call to the route per click; nothing is written. A click that opens a
 * new tab or window is left to the browser, and the route answers it with its
 * 302.
 */
export function DownloadPdf({ url, variant = "button" }: { url: string; variant?: "button" | "link" }) {
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function download() {
    if (asking) return;
    setAsking(true);
    setError(null);
    const result = await askForPdf(url);
    setAsking(false);
    if (result.ok) startHiddenDownload(result.fileUrl);
    else setError(result.message);
  }

  function onClick(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    void download();
  }

  const linkClasses =
    variant === "link"
      ? "inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2 py-2 text-sm font-bold text-accent transition-colors hover:bg-hover-bg hover:text-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      : "inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-border bg-bg-card px-3.5 py-2 text-sm font-bold text-accent shadow-sm transition-colors hover:bg-hover-bg hover:text-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

  return (
    <>
      <a
        href={url}
        {...{ [NO_LEAVE_GUARD_ATTR]: "" }}
        onClick={onClick}
        aria-busy={asking || undefined}
        className={linkClasses}
      >
        <Download aria-hidden="true" className="h-4 w-4 shrink-0" />
        Download PDF
      </a>
      {error && <RetryAlert onRetry={() => void download()}>{error}</RetryAlert>}
    </>
  );
}

/** A `completed` request: its Summary text, its PDF, the tests it was made from, who asked for it and when. */
export default function TestInsightSummary({
  request,
  tests,
  requestsUrl,
}: {
  request: InsightRequestView;
  /** The page's read of the test picker route, which names the tests. */
  tests: AiTestInsightsTestsState;
  /** The Student's requests route, with the page's `centre`. */
  requestsUrl: string;
}) {
  // Read once, and again on each Retry; an unmount or a newer read drops an older answer.
  const { state, retry } = useFetchWithRetry(
    aiTestInsightsRequestSummaryUrl(requestsUrl, request.requestKey),
    readSummaryText,
    SUMMARY_TEXT_FETCH,
  );
  return (
    <div className="space-y-4">
      {state.status === "loading" && (
        <p className="py-6 text-center text-sm text-text-muted">Loading the Summary…</p>
      )}
      {state.status === "failed" && <RetryAlert onRetry={retry}>The Summary could not be loaded</RetryAlert>}
      {state.status === "loaded" && <TestInsightText markdown={state.markdown} />}
      <DownloadPdf url={aiTestInsightsRequestPdfUrl(requestsUrl, request.requestKey)} />
      <TestInsightMadeBy request={request} tests={tests} />
    </div>
  );
}
