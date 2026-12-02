"use client";

import type { ReactNode } from "react";

/**
 * A row of separate pill buttons, one pressed: the list switches above the
 * Test Attendance and NVS Performance lists ("Struggled (3)"). 44px tall for
 * touch; `aria-pressed` carries the choice for screen readers and tests.
 */
export function PillButtons<V extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { value: V; label: ReactNode }[];
  value: V;
  onChange: (value: V) => void;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex flex-wrap gap-1">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={`min-h-[44px] rounded-md border px-3 text-xs font-bold transition-colors ${
            value === option.value
              ? "border-accent bg-accent text-text-on-accent"
              : "border-border text-text-secondary hover:bg-hover-bg hover:text-text-primary"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
