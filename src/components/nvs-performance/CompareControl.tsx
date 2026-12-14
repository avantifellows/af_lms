"use client";

// The Compare control of the NVS Performance tab (#553): checkboxes, all off
// by default, in this order: Previous, All JNVs, JNVs in our region. Previous
// reads "Previous Month" on the whole-school month and "Previous sitting" on a
// Paper's page (its Paper Series' previous sitting). On the
// tiles (PF-B3) each ticked one adds a line under every tile; the All year
// charts (PF-F3) and Subjects weak again and again (PF-G4) each keep their
// own Compare, with All JNVs and JNVs in our region only (#598). Comparing
// never changes a tag or a count.

/** A comparison the viewer can tick. */
export type CompareKey = "previous" | "allJnvs" | "region";

export const COMPARE_OPTIONS: { key: CompareKey; label: string }[] = [
  { key: "previous", label: "Previous Month" },
  { key: "allJnvs", label: "All JNVs" },
  { key: "region", label: "JNVs in our region" },
];

export default function CompareControl({
  value,
  onChange,
  options = COMPARE_OPTIONS.map((option) => option.key),
  label,
  previousLabel,
}: {
  /** The ticked comparisons. */
  value: ReadonlySet<CompareKey>;
  onChange: (next: ReadonlySet<CompareKey>) => void;
  /** The comparisons offered (default: all three). */
  options?: CompareKey[];
  /** The control's accessible name when a page has more than one ("Compare charts"); shown as "Compare". */
  label?: string;
  /** The Previous checkbox's text where it isn't the previous month ("Previous sitting" on a Paper's page). */
  previousLabel?: string;
}) {
  function toggle(key: CompareKey, on: boolean) {
    const next = new Set(value);
    if (on) next.add(key);
    else next.delete(key);
    onChange(next);
  }

  return (
    <fieldset aria-label={label} className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <legend className="float-left mr-4 text-sm font-medium text-text-secondary">Compare</legend>
      {COMPARE_OPTIONS.filter((option) => options.includes(option.key)).map((option) => (
        <label key={option.key} className="flex items-center gap-2 text-sm text-text-primary">
          <input
            type="checkbox"
            checked={value.has(option.key)}
            onChange={(event) => toggle(option.key, event.target.checked)}
            className="h-4 w-4 accent-accent"
          />
          {option.key === "previous" && previousLabel ? previousLabel : option.label}
        </label>
      ))}
    </fieldset>
  );
}
