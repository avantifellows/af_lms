"use client";

import { useId } from "react";

import { stillOffered } from "@/components/nvs-performance/ListControls";
import { Input, Select } from "@/components/ui";

export interface StudentFilterOptions {
  exams: readonly string[];
  papers: { key: string; label: string }[];
}

/** Drops exam / paper choices that are no longer offered (e.g. after a Grade change). */
export function clampStudentFilters<Exam extends string>(
  values: { exam: Exam; paper: string; search: string },
  options: StudentFilterOptions,
): { exam: Exam | "all"; paper: string; search: string } {
  return {
    exam: stillOffered(values.exam, options.exams),
    paper: stillOffered(
      values.paper,
      options.papers.map((option) => option.key),
    ),
    search: values.search,
  };
}

/** Shared exam + paper + name/ID search filter bar for NVS student lists. */
export default function StudentFilterBar({
  options,
  exam,
  paper,
  search,
  onExamChange,
  onPaperChange,
  onSearchChange,
}: {
  options: StudentFilterOptions;
  exam: string;
  paper: string;
  search: string;
  onExamChange: (exam: string) => void;
  onPaperChange: (paper: string) => void;
  onSearchChange: (search: string) => void;
}) {
  const id = useId();
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <div className="space-y-1">
        <label htmlFor={`${id}-exam`} className="block text-xs font-medium text-text-secondary">
          Exam preparing for
        </label>
        <Select id={`${id}-exam`} value={exam} onChange={(event) => onExamChange(event.target.value)}>
          <option value="all">All</option>
          {options.exams.map((option) => (
            <option key={option} value={option}>
              {option === "not_set" ? "Not set" : option}
            </option>
          ))}
        </Select>
      </div>
      <div className="space-y-1">
        <label htmlFor={`${id}-paper`} className="block text-xs font-medium text-text-secondary">
          Paper
        </label>
        <Select id={`${id}-paper`} value={paper} onChange={(event) => onPaperChange(event.target.value)}>
          <option value="all">All</option>
          {options.papers.map((option) => (
            <option key={option.key} value={option.key}>
              {option.label}
            </option>
          ))}
        </Select>
      </div>
      <div className="space-y-1">
        <label htmlFor={`${id}-search`} className="block text-xs font-medium text-text-secondary">
          Search name or student ID
        </label>
        <Input
          id={`${id}-search`}
          type="search"
          placeholder="Name or student ID"
          value={search}
          onChange={(event) => onSearchChange(event.target.value)}
        />
      </div>
    </div>
  );
}
