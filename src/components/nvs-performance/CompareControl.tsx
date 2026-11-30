// The Compare control of the NVS Performance tiles (#553, PF-B3): checkboxes,
// all off by default; each ticked one adds a line under every tile, in this
// order: Previous, All JNVs, JNVs in our region (#597). Comparing never
// changes a tag or a count.

/** A comparison the viewer can tick. */
export type CompareKey = "previous" | "allJnvs" | "region";

export const COMPARE_OPTIONS: { key: CompareKey; label: string }[] = [
  { key: "previous", label: "Previous" },
  { key: "allJnvs", label: "All JNVs" },
  { key: "region", label: "JNVs in our region" },
];

export default function CompareControl({
  value,
  onChange,
}: {
  /** The ticked comparisons. */
  value: ReadonlySet<CompareKey>;
  onChange: (next: ReadonlySet<CompareKey>) => void;
}) {
  function toggle(key: CompareKey, on: boolean) {
    const next = new Set(value);
    if (on) next.add(key);
    else next.delete(key);
    onChange(next);
  }

  return (
    <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <legend className="float-left mr-4 text-sm font-medium text-text-secondary">Compare</legend>
      {COMPARE_OPTIONS.map((option) => (
        <label key={option.key} className="flex items-center gap-2 text-sm text-text-primary">
          <input
            type="checkbox"
            checked={value.has(option.key)}
            onChange={(event) => toggle(option.key, event.target.checked)}
            className="h-4 w-4 accent-accent"
          />
          {option.label}
        </label>
      ))}
    </fieldset>
  );
}
