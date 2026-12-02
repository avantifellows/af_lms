"use client";

// The controls the NVS Performance lists share (#553): the view buttons with
// counts, the filter selects and name / ID search, the "Showing n of m" line
// with Clear, "Show all", and a student's name that opens their row in place.
// Format only; every count and option comes from the rules module.
import { useId, type ReactNode } from "react";

import { Button, Input, Select } from "@/components/ui";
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

/** One filter field the filter row shows: a select ("All" first) or the name / ID search. */
export type FilterField =
  | { kind: "select"; name: string; label: string; value: string; options: { value: string; label: string }[]; onChange: (value: string) => void }
  | { kind: "search"; name: string; value: string; onChange: (value: string) => void };

const LABEL_CLASS = "block text-xs font-medium text-text-secondary";

function FilterInput({ id, field }: { id: string; field: FilterField }) {
  if (field.kind === "search") {
    return (
      <Input id={id} type="search" placeholder="Name or student ID" value={field.value} onChange={(event) => field.onChange(event.target.value)} />
    );
  }
  return (
    <Select id={id} value={field.value} onChange={(event) => field.onChange(event.target.value)}>
      <option value="all">All</option>
      {field.options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </Select>
  );
}

/** A list's filter row, three to a line from `sm`. */
export function FilterRow({ fields }: { fields: FilterField[] }) {
  const id = useId();
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {fields.map((field) => (
        <div key={field.name} className="space-y-1">
          <label htmlFor={`${id}-${field.name}`} className={LABEL_CLASS}>
            {field.kind === "search" ? "Search name or student ID" : field.label}
          </label>
          <FilterInput id={`${id}-${field.name}`} field={field} />
        </div>
      ))}
    </div>
  );
}

/** The "Exam preparing for" select ("not_set" reads "Not set"). */
export const examField = (value: string, exams: readonly string[], onChange: (exam: string) => void): FilterField => ({
  kind: "select",
  name: "exam",
  label: "Exam preparing for",
  value,
  options: exams.map((exam) => ({ value: exam, label: exam === "not_set" ? "Not set" : exam })),
  onChange,
});

/** The "Paper" select. */
export const paperField = (value: string, papers: { key: string; label: string }[], onChange: (key: string) => void): FilterField => ({
  kind: "select",
  name: "paper",
  label: "Paper",
  value,
  options: papers.map((paper) => ({ value: paper.key, label: paper.label })),
  onChange,
});

/** The name / student ID search. */
export const searchField = (value: string, onChange: (search: string) => void): FilterField => ({ kind: "search", name: "search", value, onChange });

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
export function Toggle({ open, onClick, children }: { open: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-expanded={open} onClick={onClick} className="inline-flex items-start gap-1 text-left hover:text-accent">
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
