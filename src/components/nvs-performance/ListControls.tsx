"use client";

// The controls the NVS Performance lists share (#553): the view buttons with
// counts, the "Showing n of m" line with Clear, "Show all", and a student's
// name that opens their row in place. Format only; every count and option
// comes from the rules module.
import type { ReactNode } from "react";

import { Button } from "@/components/ui";
import { PillButtons } from "@/components/ui/PillButtons";

/** The view buttons above a list, each with its count ("Struggled (3)"), one pressed. */
export function ViewButtons<V extends string>({
  label,
  options,
  value,
  counts,
  onChange,
}: {
  label: string;
  options: { value: V; label: string }[];
  value: V;
  counts: Record<V, number>;
  onChange: (value: V) => void;
}) {
  const counted = options.map((option) => ({ value: option.value, label: `${option.label} (${counts[option.value]})` }));
  return <PillButtons label={label} options={counted} value={value} onChange={onChange} />;
}

/** "Showing 3 of 12" and Clear, while a filter narrows the list. */
export function FilteredLine({ shown, total, onClear }: { shown: number; total: number; onClear: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm text-text-secondary">
      <span>{`Showing ${shown} of ${total}`}</span>
      <Button variant="secondary" onClick={onClear}>
        Clear
      </Button>
    </div>
  );
}

/** The rows a list shows: the first `first`, or every row once "Show all" is clicked. */
export function ShowAll({ total, first, shown, onShowAll }: { total: number; first: number; shown: boolean; onShowAll: () => void }) {
  if (shown || total <= first) return null;
  return (
    <Button variant="secondary" onClick={onShowAll}>
      {`Show all (${total})`}
    </Button>
  );
}

/** An open / closed toggle around a row's name. */
export function Toggle({ open, onClick, className = "", children }: { open: boolean; onClick: () => void; className?: string; children: ReactNode }) {
  return (
    <button type="button" aria-expanded={open} onClick={onClick} className={`inline-flex items-start gap-1 text-left hover:text-accent ${className}`}>
      <span aria-hidden="true" className="w-3 shrink-0 text-text-muted">
        {open ? "▾" : "▸"}
      </span>
      <span>{children}</span>
    </button>
  );
}

/** A student's name and ID; a toggle that opens the row when it has parts to show. */
export function StudentNameCell({
  row,
  canOpen,
  open,
  onToggle,
}: {
  row: { name: string; studentId: string | null };
  canOpen: boolean;
  open: boolean;
  onToggle: () => void;
}) {
  const name = (
    <>
      <span className="block">{row.name}</span>
      <span className="block font-mono text-xs font-normal text-text-muted">{row.studentId ?? "—"}</span>
    </>
  );
  return canOpen ? (
    <Toggle open={open} onClick={onToggle}>
      {name}
    </Toggle>
  ) : (
    name
  );
}

/** The set with the key added, or removed when it was in it. */
export const toggled = (set: Set<string>, key: string) => {
  const next = new Set(set);
  if (!next.delete(key)) next.add(key);
  return next;
};

/** A choice still offered, else "all" (a filter whose choice went away after a Grade change is off). */
export function stillOffered<T extends string>(value: T, offered: readonly string[]): T | "all" {
  return value === "all" || offered.includes(value) ? value : "all";
}
