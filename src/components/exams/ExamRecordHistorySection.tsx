"use client";

import { ChevronDown, ChevronRight } from "lucide-react";
import {
  EXAM_RECORD_HISTORY_LIMIT,
  formatExamRecordHistoryEntry,
  type ExamRecordHistoryEntry,
} from "@/lib/exam-record-history-format";

interface ExamRecordHistorySectionProps {
  entries: ExamRecordHistoryEntry[];
  examNamesById: Readonly<Record<number, string>>;
  truncated?: boolean;
  open: boolean;
  onToggle: () => void;
}

/**
 * Collapsible History list for a Student's exam registrations and
 * acknowledgements. Shared-friendly: accepts raw history entries and renders
 * them through the shared formatter so both screens match.
 */
export function ExamRecordHistorySection({
  entries,
  examNamesById,
  truncated = false,
  open,
  onToggle,
}: ExamRecordHistorySectionProps) {
  const formatted = entries.map((entry) =>
    formatExamRecordHistoryEntry(entry, examNamesById),
  );

  return (
    <section
      className="rounded-lg border border-border bg-bg-card"
      data-testid="exam-history-section"
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-semibold text-text-primary hover:bg-hover-bg transition-colors rounded-lg"
      >
        <span className="flex items-center gap-2">
          {open ? (
            <ChevronDown className="h-4 w-4 text-text-muted" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-4 w-4 text-text-muted" aria-hidden="true" />
          )}
          <span>History</span>
          <span className="font-mono text-xs font-normal text-text-muted">
            ({formatted.length})
          </span>
        </span>
      </button>

      {open && (
        <div className="border-t border-border px-4 py-3">
          {formatted.length === 0 ? (
            <p className="text-sm text-text-muted">No changes recorded yet.</p>
          ) : (
            <>
              {truncated && (
                <p className="mb-2 text-xs text-text-muted">
                  Showing the latest {EXAM_RECORD_HISTORY_LIMIT} changes.
                </p>
              )}
              <ol className="space-y-2.5" data-testid="exam-history-list">
                {formatted.map((item) => (
                  <li
                    key={item.id}
                    className="rounded-md border border-border bg-bg-card-alt px-3 py-2 text-sm"
                  >
                    <p className="text-text-primary">{item.summary}</p>
                    <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-text-muted">
                      <span className="font-mono">{item.when}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.who}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.source}</span>
                    </p>
                  </li>
                ))}
              </ol>
            </>
          )}
        </div>
      )}
    </section>
  );
}
