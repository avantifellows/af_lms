"use client";

// Inline Test Insight card inside a saved Conversation on
// `/blended-learning/students/[id]`: shows its date and test count, toggles
// View/Hide with lazy fetch of the Markdown text (only when opened), renders
// the text with the small grey AI note, and reuses `DownloadPdf`.
import { useState } from "react";

import {
  DownloadPdf,
  readSummaryText,
  SUMMARY_TEXT_FETCH,
} from "@/components/ai-test-insights/TestInsightSummary";
import TestInsightText from "@/components/ai-test-insights/TestInsightText";
import { RetryAlert } from "@/components/ui/RetryAlert";
import {
  aiTestInsightsRequestPdfUrl,
  aiTestInsightsRequestSummaryUrl,
  BLENDED_TEST_INSIGHT_AI_NOTE,
  formatInsightSessionDate,
  insightRequestDateInIndia,
} from "@/lib/ai-test-insights-shared";
import type { ConversationTestInsightSummary } from "@/lib/blended-learning-mentee-detail";

type LoadState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "failed" }
  | { status: "loaded"; markdown: string };

export function ConversationTestInsight({
  studentId,
  conversationId,
  testInsight,
}: {
  studentId: number;
  conversationId: number;
  testInsight: ConversationTestInsightSummary;
}) {
  const [expanded, setExpanded] = useState(false);
  const [loadState, setLoadState] = useState<LoadState>({ status: "idle" });

  const requestsUrl = `/api/blended-learning/students/${studentId}/test-insights/requests`;
  const summaryUrl = aiTestInsightsRequestSummaryUrl(requestsUrl, testInsight.requestKey);
  const pdfUrl = aiTestInsightsRequestPdfUrl(requestsUrl, testInsight.requestKey);

  async function fetchSummary() {
    setLoadState({ status: "loading" });
    try {
      const response = await fetch(summaryUrl, SUMMARY_TEXT_FETCH);
      const parsed = await readSummaryText(response);
      if (parsed.status === "loaded") {
        setLoadState({ status: "loaded", markdown: parsed.markdown });
      } else {
        setLoadState({ status: "failed" });
      }
    } catch {
      setLoadState({ status: "failed" });
    }
  }

  function toggle() {
    const next = !expanded;
    setExpanded(next);
    if (next && (loadState.status === "idle" || loadState.status === "failed")) {
      void fetchSummary();
    }
  }

  const date = formatInsightSessionDate(insightRequestDateInIndia(testInsight.requestedAt));
  const testCountText = testInsight.testCount === 1 ? "1 test" : `${testInsight.testCount} tests`;
  const panelId = `conversation-${conversationId}-test-insight`;

  return (
    <div className="min-w-0 rounded-lg border border-border bg-bg p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-bold text-text-primary">Test Insight</p>
          <p className="text-xs text-text-muted tabular-nums">{`Made ${date} · from ${testCountText}`}</p>
        </div>
        <button
          type="button"
          onClick={toggle}
          aria-expanded={expanded}
          aria-controls={panelId}
          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg px-3 text-sm font-bold text-accent transition-colors hover:bg-hover-bg hover:text-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          {expanded ? "Hide" : "View"}
        </button>
      </div>
      {expanded && (
        <div id={panelId} className="mt-3 space-y-3 border-t border-border pt-3">
          {loadState.status === "loading" && (
            <p className="py-3 text-sm text-text-muted">Loading the Test Insight…</p>
          )}
          {loadState.status === "failed" && (
            <RetryAlert onRetry={() => void fetchSummary()}>The Test Insight could not be loaded</RetryAlert>
          )}
          {loadState.status === "loaded" && <TestInsightText markdown={loadState.markdown} />}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <p className="text-xs text-text-muted">{BLENDED_TEST_INSIGHT_AI_NOTE}</p>
            <DownloadPdf url={pdfUrl} variant="link" />
          </div>
        </div>
      )}
    </div>
  );
}
