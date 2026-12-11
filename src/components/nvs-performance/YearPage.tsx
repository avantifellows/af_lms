"use client";

// The All year view of the NVS Performance tab (#553): the four month-by-month
// charts (PF-F1) with their Paper filter (PF-F2: All papers, then each Paper
// Series the Grade filter's grades held this year; opens on All papers), their
// own Compare (PF-F3: All JNVs dashed, JNVs in our region dotted, off by
// default, following the Grade and Paper filters) and "Papers held" (PF-F4),
// then Subjects weak again and again (PF-G1–PF-G3,
// PF-G5), then Students over the year (PF-H1–PF-H5), whose Student report
// column opens a student's report (in the tab). The Grade
// filter and the period strip sit above it, in the tab.
// Every figure comes from the rules module.
import { useId, useState } from "react";

import CompareControl, { type CompareKey } from "@/components/nvs-performance/CompareControl";
import WeakSubjects from "@/components/nvs-performance/WeakSubjects";
import YearCharts, { type YearChartComparison } from "@/components/nvs-performance/YearCharts";
import YearStudents, { type OpenStudentReport } from "@/components/nvs-performance/YearStudents";
import { Select } from "@/components/ui";
import {
  yearChartComparison,
  yearChartMonths,
  yearPaperOptions,
  type NvsGradeFilter,
  type NvsSheet,
  type NvsYearPaperFilter,
} from "@/lib/nvs-performance-rules";
import type { NvsPerformanceResponse } from "@/types/nvs-performance";

/** The charts' Compare: All JNVs and JNVs in our region (no Previous on the charts). */
const CHART_GROUPS: Omit<YearChartComparison, "months">[] = [
  { key: "allJnvs", scope: "all" },
  { key: "region", scope: "region" },
];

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
  const [compare, setCompare] = useState<ReadonlySet<CompareKey>>(() => new Set());
  const options = yearPaperOptions(data.papers, grade);
  // A Paper Series the Grade filter no longer offers counts as All papers.
  const paperFilter = options.some((option) => option.key === picked) ? picked : "all";
  const chartComparisons: YearChartComparison[] = CHART_GROUPS.filter((group) => compare.has(group.key)).map((group) => ({
    ...group,
    months: yearChartComparison(data, grade, paperFilter, group.scope),
  }));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="w-full max-w-xs space-y-1">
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
        <CompareControl value={compare} onChange={setCompare} options={CHART_GROUPS.map((group) => group.key)} label="Compare charts" />
      </div>
      <YearCharts months={yearChartMonths(data, grade, paperFilter)} comparisons={chartComparisons} />
      <WeakSubjects data={data} grade={grade} onDownload={onDownloadWeakSubjects} />
      <YearStudents data={data} grade={grade} onDownload={onDownloadStudents} onOpenReport={onOpenReport} />
    </div>
  );
}
