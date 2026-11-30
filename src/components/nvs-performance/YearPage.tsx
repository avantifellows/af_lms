"use client";

// The All year view of the NVS Performance tab (#553): the four month-by-month
// charts (PF-F1) with their Paper filter (PF-F2: All papers, then each Paper
// Series the Grade filter's grades held this year; opens on All papers) and
// "Papers held" (PF-F4), then Subjects weak again and again (PF-G1–PF-G3,
// PF-G5), then Students over the year (PF-H1–PF-H5), whose Student report
// column opens a student's report (in the tab). The Grade
// filter and the period strip sit above it, in the tab.
// Every figure comes from the rules module.
import { useId, useState } from "react";

import WeakSubjects from "@/components/nvs-performance/WeakSubjects";
import YearCharts from "@/components/nvs-performance/YearCharts";
import YearStudents, { type OpenStudentReport } from "@/components/nvs-performance/YearStudents";
import { Select } from "@/components/ui";
import {
  yearChartMonths,
  yearPaperOptions,
  type NvsGradeFilter,
  type NvsSheet,
  type NvsYearPaperFilter,
} from "@/lib/nvs-performance-rules";
import type { NvsPerformanceResponse } from "@/types/nvs-performance";

export default function YearPage({
  data,
  grade,
  onDownloadWeakSubjects,
  onDownloadStudents,
  onOpenReport,
}: {
  data: NvsPerformanceResponse;
  grade: NvsGradeFilter;
  /** Saves the weak-subjects sheet of the view named; rejects when the file cannot be made. */
  onDownloadWeakSubjects: (sheets: NvsSheet[], viewName: string) => Promise<void>;
  /** Saves the Students over the year sheets of the view named; rejects when the file cannot be made. */
  onDownloadStudents: (sheets: NvsSheet[], viewName: string) => Promise<void>;
  /** Opens the Student report on a student's Paper Series. */
  onOpenReport: OpenStudentReport;
}) {
  const id = useId();
  const [picked, setPicked] = useState<NvsYearPaperFilter>("all");
  const options = yearPaperOptions(data.papers, grade);
  // A Paper Series the Grade filter no longer offers counts as All papers.
  const paperFilter = options.some((option) => option.key === picked) ? picked : "all";

  return (
    <div className="space-y-3">
      <div className="max-w-xs space-y-1">
        <label htmlFor={`${id}-paper`} className="block text-xs font-medium text-text-secondary">
          Paper
        </label>
        <Select id={`${id}-paper`} value={paperFilter} onChange={(event) => setPicked(event.target.value)}>
          <option value="all">All papers</option>
          {options.map((option) => (
            <option key={option.key} value={option.key}>
              {option.label}
            </option>
          ))}
        </Select>
      </div>
      <YearCharts months={yearChartMonths(data, grade, paperFilter)} />
      <WeakSubjects data={data} grade={grade} onDownload={onDownloadWeakSubjects} />
      <YearStudents data={data} grade={grade} onDownload={onDownloadStudents} onOpenReport={onOpenReport} />
    </div>
  );
}
