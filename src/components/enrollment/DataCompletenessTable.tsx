"use client";

import { useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp, Lock } from "lucide-react";
import { Button, Card } from "@/components/ui";
import {
  groupFilterKey,
  severityFor,
  type CompletenessFilterKey,
  type CompletenessGroup,
  type CompletenessItem,
  type DataCompleteness,
} from "@/lib/data-completeness";

interface Props {
  completeness: DataCompleteness;
  /** The chip or group label the roster is narrowed by, if any. */
  activeFilter: CompletenessFilterKey | null;
  onFilterChange: (key: CompletenessFilterKey | null) => void;
  /** Wording for the active filter, e.g. "Missing Address". */
  activeFilterLabel: string | null;
  /** Students the active filter matches. */
  filteredCount: number;
  /** "students" or "Grade 11 students" — follows the grade filter. */
  scopeNoun: string;
  /** The documents read failed; the Documents row says so instead of counting. */
  documentsError?: boolean;
  /** The exam-registration read failed; the Exams row says so instead of counting. */
  examsError?: boolean;
}

// Count-pill colours. Red from half the Students up, amber from a fifth — the
// same thresholds the roster's own severity tokens use elsewhere.
const SEVERITY_CLASSES = {
  high: "bg-danger-bg text-danger",
  medium: "bg-warning-bg text-warning-text",
  low: "bg-bg-card-alt text-text-muted",
} as const;

function meterToneClass(pct: number): string {
  if (pct < 50) return "bg-danger";
  if (pct < 80) return "bg-warning-text";
  return "bg-success";
}

function percentToneClass(pct: number): string {
  if (pct < 50) return "text-danger";
  if (pct < 80) return "text-warning-text";
  return "text-success";
}

/** A chip that narrows the roster; pressed while its filter is the active one. */
export function CompletenessChip({
  children,
  count,
  outOf,
  description,
  pressed,
  onToggle,
}: {
  children: ReactNode;
  count: number;
  /** The denominator the count is coloured against. */
  outOf: number;
  description: string;
  pressed: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onToggle}
      aria-label={description}
      title={description}
      className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors ${
        pressed
          ? "border-danger bg-danger text-text-on-accent shadow-sm"
          : "border-border bg-bg-card text-text-primary hover:border-accent/50"
      }`}
    >
      <span className="inline-flex items-center gap-1">{children}</span>
      <span
        className={`rounded-full px-1.5 font-mono text-[11px] font-bold ${
          pressed
            ? "bg-bg-card text-danger"
            : SEVERITY_CLASSES[severityFor(count, outOf)]
        }`}
      >
        {count}
      </span>
    </button>
  );
}

function MissingChip({
  item,
  pressed,
  onToggle,
}: {
  item: CompletenessItem;
  pressed: boolean;
  onToggle: () => void;
}) {
  return (
    <CompletenessChip
      count={item.missing}
      outOf={item.expected}
      // The lock and the star are decoration, and the count sits in its own
      // span, so the name is spelled out rather than left to read as "Address3".
      description={`${item.missing} of ${item.expected} students missing ${item.label}`}
      pressed={pressed}
      onToggle={onToggle}
    >
      {item.locked && <Lock className="h-3 w-3" aria-hidden="true" />}
      {item.label}
      {item.required && (
        <span
          aria-hidden="true"
          className={pressed ? "text-text-on-accent" : "text-danger"}
        >
          *
        </span>
      )}
    </CompletenessChip>
  );
}

/**
 * How a row reads when its data didn't arrive. A failed *re*fetch of the
 * documents keeps the ones the row already had, so it still counts and only
 * says the numbers may be a save behind. Nothing else has anything to fall
 * back on: the first documents read, and the exam read, which happens once
 * with the roster.
 */
function readState(
  group: CompletenessGroup,
  documentsError?: boolean,
  examsError?: boolean,
): { failed: boolean; stale: boolean } {
  const errored =
    (group.key === "documents" && documentsError === true) ||
    (group.key === "exams" && examsError === true);
  const stale = errored && group.key === "documents" && !group.pending;
  return { failed: errored && !stale, stale };
}

function groupHint(group: CompletenessGroup, failed: boolean): string {
  if (failed) return `${group.title} couldn't be read`;
  if (group.pending) return `${group.title} are still being read`;
  return `Show students missing any ${group.title.toLowerCase()}`;
}

export function CompletenessRow({
  group,
  activeFilter,
  onFilterChange,
  documentsError,
  examsError,
  withRule,
}: {
  group: CompletenessGroup;
  activeFilter: CompletenessFilterKey | null;
  onFilterChange: (key: CompletenessFilterKey | null) => void;
  documentsError?: boolean;
  examsError?: boolean;
  withRule: boolean;
}) {
  const groupKey = groupFilterKey(group.key);
  const groupPressed = activeFilter === groupKey;
  const toggle = (key: CompletenessFilterKey) =>
    onFilterChange(activeFilter === key ? null : key);
  const { failed, stale } = readState(group, documentsError, examsError);
  // Until the row has an answer, "missing any document" would match nobody,
  // which reads as "nobody is missing one"; and an empty first read would
  // match everybody. Neither is true, so the label doesn't invite the tap.
  const groupDisabled = group.pending || failed;

  return (
    <div
      data-testid={`completeness-row-${group.key}`}
      className={`flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5 ${
        withRule ? "border-b border-border" : ""
      }`}
    >
      <button
        type="button"
        aria-pressed={groupPressed}
        onClick={() => toggle(groupKey)}
        disabled={groupDisabled}
        title={groupHint(group, failed)}
        className={`inline-flex min-h-[32px] w-full items-center gap-2 rounded-md px-1.5 py-1 text-left transition-colors disabled:cursor-not-allowed sm:w-44 ${
          groupPressed ? "bg-danger-bg ring-1 ring-danger" : "hover:bg-bg-card-alt"
        } ${groupDisabled ? "hover:bg-transparent" : ""}`}
      >
        <span className="text-xs font-bold uppercase tracking-wide text-text-muted">
          {group.title}
        </span>
        {!group.pending && !failed && (
          <>
            <span
              className={`font-mono text-xs font-bold ${percentToneClass(group.pct)}`}
            >
              {group.pct}%
            </span>
            <span
              aria-hidden="true"
              className="h-1 w-10 overflow-hidden rounded-full bg-bg-card-alt"
            >
              <span
                className={`block h-full ${meterToneClass(group.pct)}`}
                style={{ width: `${group.pct}%` }}
              />
            </span>
          </>
        )}
      </button>

      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
        {failed ? (
          <span className="text-xs text-text-muted">
            {group.title} couldn&apos;t be loaded. Reload to try again.
          </span>
        ) : group.pending ? (
          <span className="text-xs text-text-muted">Loading documents…</span>
        ) : (
          <>
            {group.items.map((item) => (
              <MissingChip
                key={item.key}
                item={item}
                pressed={activeFilter === item.key}
                onToggle={() => toggle(item.key)}
              />
            ))}
            {group.complete.length > 0 && (
              <span
                title={group.complete.join(", ")}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-full border border-success/30 bg-success-bg px-2.5 py-1 text-xs text-success"
              >
                ✓ {group.complete.length} complete
              </span>
            )}
            {group.items.length === 0 && group.complete.length === 0 && (
              <span className="text-xs text-text-muted">Nothing to track yet</span>
            )}
            {group.notes.map((note) => (
              <span key={note} className="text-xs italic text-text-muted">
                {note}
              </span>
            ))}
            {stale && (
              <span className="text-xs italic text-text-muted">
                Couldn&apos;t refresh — a recent upload may be missing here.
              </span>
            )}
          </>
        )}
      </div>
    </div>
  );
}

interface SectionProps {
  /** Small print beside the title, shown while the section is open. */
  legend?: ReactNode;
  /** The section's body, dropped while it is hidden. */
  children: ReactNode;
  className?: string;
  activeFilter: CompletenessFilterKey | null;
  onFilterChange: (key: CompletenessFilterKey | null) => void;
  /** Wording for the active filter, e.g. "Missing Address". */
  activeFilterLabel: string | null;
  /** Students the active filter matches, out of `total`. */
  filteredCount: number;
  total: number;
  /** "students" or "Grade 11 students" — follows the grade filter. */
  scopeNoun: string;
}

/**
 * The card both Data completeness views sit in: title, Hide / Show, and the
 * filter bar, which stays when the body is hidden so the roster is never
 * narrowed without saying so.
 */
export function CompletenessSection({
  legend,
  children,
  className = "",
  activeFilter,
  onFilterChange,
  activeFilterLabel,
  filteredCount,
  total,
  scopeNoun,
}: SectionProps) {
  const [collapsed, setCollapsed] = useState(false);

  return (
    <Card
      elevation="md"
      className={`mb-6 p-5 ${className}`.trim()}
      data-testid="data-completeness"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="text-base font-semibold text-text-primary">
          Data completeness
        </h2>
        {!collapsed && legend}
        <button
          type="button"
          onClick={() => setCollapsed((open) => !open)}
          aria-expanded={!collapsed}
          className="ml-auto inline-flex min-h-[32px] items-center gap-1 rounded-md px-2 text-xs font-medium text-text-muted hover:text-text-primary"
        >
          {collapsed ? "Show" : "Hide"}
          {collapsed ? (
            <ChevronDown className="h-4 w-4" aria-hidden="true" />
          ) : (
            <ChevronUp className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
      </div>

      {!collapsed && children}

      {activeFilter && (
        <div
          data-testid="completeness-filter-bar"
          className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md bg-danger-bg px-3 py-2 text-sm"
        >
          <span className="font-medium text-text-primary">
            {activeFilterLabel ?? "Filtered"}
          </span>
          <span className="text-text-muted">·</span>
          <span className="font-mono text-text-primary">
            {filteredCount} of {total} {scopeNoun}
          </span>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="ml-auto"
            onClick={() => onFilterChange(null)}
          >
            Clear
          </Button>
        </div>
      )}
    </Card>
  );
}

/**
 * The Enrollment tab's Data completeness table (#468): one row per group, one
 * chip per item, each counting the Students in scope who are missing it.
 * Tapping a chip (or a group label) narrows the roster below to exactly those
 * Students — the counts and the list come from the same rule, in
 * `lib/data-completeness.ts`.
 *
 * Physical centres only; JNV NVS has its own section, `NvsDataCompleteness`.
 */
export default function DataCompletenessTable({
  completeness,
  activeFilter,
  onFilterChange,
  activeFilterLabel,
  filteredCount,
  scopeNoun,
  documentsError = false,
  examsError = false,
}: Props) {
  const { total, groups } = completeness;

  return (
    <CompletenessSection
      legend={
        <p className="flex flex-wrap items-center gap-x-3 text-[11px] text-text-muted">
          <span className="inline-flex items-center gap-1">
            <Lock className="h-3 w-3" aria-hidden="true" /> Locked
          </span>
          <span>
            <span className="text-danger">*</span> Required
          </span>
          <span>Count = students missing</span>
        </p>
      }
      activeFilter={activeFilter}
      onFilterChange={onFilterChange}
      activeFilterLabel={activeFilterLabel}
      filteredCount={filteredCount}
      total={total}
      scopeNoun={scopeNoun}
    >
      {total === 0 ? (
        <p className="mt-3 text-sm text-text-muted">
          No students in this view — nothing to measure.
        </p>
      ) : (
        <div className="mt-1">
          {groups.map((group, index) => (
            <CompletenessRow
              key={group.key}
              group={group}
              activeFilter={activeFilter}
              onFilterChange={onFilterChange}
              documentsError={documentsError}
              examsError={examsError}
              withRule={index < groups.length - 1}
            />
          ))}
        </div>
      )}
    </CompletenessSection>
  );
}
