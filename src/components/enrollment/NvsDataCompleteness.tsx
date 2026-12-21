"use client";

import type { CompletenessFilterKey } from "@/lib/data-completeness";
import {
  INCOMPLETE_FILTER_KEY,
  requiredDetailsFilterLabel,
  type NvsDataCompleteness as SectionNumbers,
} from "@/lib/required-details";
import {
  CompletenessChip,
  CompletenessRow,
  CompletenessSection,
} from "./DataCompletenessTable";

interface Props {
  completeness: SectionNumbers;
  /** The chip the roster is narrowed by, if any. */
  activeFilter: CompletenessFilterKey | null;
  onFilterChange: (key: CompletenessFilterKey | null) => void;
  /** Students the active filter matches. */
  filteredCount: number;
  /** "students" or "Grade 11 students" — follows the grade filter. */
  scopeNoun: string;
}

/**
 * The Enrollment tab's Data completeness section for JNV NVS (#645): how many
 * active Grade 11 and 12 Students have all 13 Required Details, and one chip
 * per detail somebody is missing. Tapping a chip narrows the roster to those
 * Students; Incomplete and the Info label both narrow it to everyone missing
 * anything. Every number comes from `lib/required-details.ts`.
 */
export default function NvsDataCompleteness({
  completeness,
  activeFilter,
  onFilterChange,
  filteredCount,
  scopeNoun,
}: Props) {
  const { total, completeCount, completePct, infoPct, items, completeLabels } =
    completeness;
  // With nobody to count, a grade in the line would read as a claim about it.
  const noun = total === 0 ? "students" : scopeNoun;
  const incompleteCount = total - completeCount;
  const incompletePressed = activeFilter === INCOMPLETE_FILTER_KEY;

  return (
    <CompletenessSection
      // Schools fill these in on phones, so every control here is a full-size
      // tap target until there is room for the compact one.
      className="max-sm:[&_button]:min-h-[44px]"
      activeFilter={activeFilter}
      onFilterChange={onFilterChange}
      activeFilterLabel={activeFilter && requiredDetailsFilterLabel(activeFilter)}
      filteredCount={filteredCount}
      total={total}
      scopeNoun={noun}
    >
      <p className="mt-2 text-sm font-semibold text-text-primary">
        All 13 details are required for every Grade 11 and 12 student.
      </p>
      <p className="mt-0.5 text-xs text-text-muted">
        The number on each detail is how many students are missing it. Click a
        detail to see those students.
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        <p className="text-sm text-text-primary">
          {`${completeCount} of ${total} ${noun} have every detail`}
          {total > 0 && ` (${completePct}%)`}
        </p>
        {total > 0 && (
          <CompletenessChip
            count={incompleteCount}
            outOf={total}
            description={`Incomplete: ${incompleteCount} of ${total} students`}
            pressed={incompletePressed}
            onToggle={() =>
              onFilterChange(incompletePressed ? null : INCOMPLETE_FILTER_KEY)
            }
          >
            Incomplete
          </CompletenessChip>
        )}
      </div>

      {total > 0 && (
        <div className="mt-1">
          <CompletenessRow
            group={{
              key: "info",
              title: "Info",
              pct: infoPct,
              items,
              complete: completeLabels,
              notes: [],
              pending: false,
            }}
            activeFilter={activeFilter}
            onFilterChange={onFilterChange}
            withRule={false}
          />
        </div>
      )}
    </CompletenessSection>
  );
}
