"use client";

import {
  examField,
  FilterRow,
  paperField,
  searchField,
  stillOffered,
} from "@/components/nvs-performance/ListControls";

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
  return (
    <FilterRow
      fields={[
        examField(exam, options.exams, onExamChange),
        paperField(paper, options.papers, onPaperChange),
        searchField(search, onSearchChange),
      ]}
    />
  );
}
