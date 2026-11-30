// The Compare control of the NVS Performance tiles (#553, PF-B3): checkboxes,
// all off by default; each ticked one adds a line under every tile. Only
// Previous ships now; All JNVs and JNVs in our region (phase 3) join
// COMPARE_OPTIONS. Comparing never changes a tag or a count.

/** A comparison the viewer can tick. Phase 3 adds "allJnvs" and "region". */
export type CompareKey = "previous";

const COMPARE_OPTIONS: { key: CompareKey; label: string }[] = [{ key: "previous", label: "Previous" }];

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
