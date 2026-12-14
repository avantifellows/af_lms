"use client";

import { useState } from "react";
import { SectionCard } from "@/components/ui/SectionCard";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import type { ChapterTestReportData, SchoolComparisonRow } from "@/types/question-analytics";
import { Bar, GenderSplitSection } from "../chapter-report/CohortSections";
import { TD, TH } from "../chapter-report/QuestionTable";

const OVERALL = "Overall";
const round1 = (v: number) => Math.round(v * 10) / 10;

/** Centres best first by average marks; equal marks share a rank. */
export function rankByMarks(rows: SchoolComparisonRow[]): { row: SchoolComparisonRow; rank: number }[] {
  const sorted = [...rows].sort((a, b) => b.avg_marks - a.avg_marks || a.school.localeCompare(b.school));
  return sorted.map((row) => ({ row, rank: 1 + sorted.filter((r) => r.avg_marks > row.avg_marks).length }));
}

/** Mean marks over every student at every centre, so a big centre weighs more. */
export function allCentresMarks(rows: SchoolComparisonRow[]): number | null {
  const students = rows.reduce((n, r) => n + r.students, 0);
  return students > 0 ? round1(rows.reduce((t, r) => t + r.avg_marks * r.students, 0) / students) : null;
}

function Standing({ rows }: { rows: SchoolComparisonRow[] }) {
  const ranked = rankByMarks(rows);
  const mine = ranked.find((r) => r.row.is_this_school);
  const all = allCentresMarks(rows);
  if (!mine || all == null) return null;
  const gap = round1(mine.row.avg_marks - all);
  const cells = [
    ["This centre", `${mine.row.avg_marks}`],
    ["All centres", `${all}`],
    ["Gap", `${gap > 0 ? "+" : ""}${gap}`],
    ["Rank", `${mine.rank} of ${ranked.length}`],
  ];
  return (
    <dl className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
      {cells.map(([label, value]) => (
        <div key={label} className="rounded-lg border border-border bg-bg-card-alt/40 px-3 py-2">
          <dt className="text-xs font-bold uppercase tracking-wide text-text-muted">{label}</dt>
          <dd className="mt-1 text-lg font-bold font-mono text-text-primary">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function CentreTable({ rows }: { rows: SchoolComparisonRow[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full">
        <thead>
          <tr className="border-b-2 border-border-accent">
            {["Rank", "Centre", "Students", "Avg Marks", "Attempt Rate", "Accuracy"].map((h) => (
              <th key={h} className={TH}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rankByMarks(rows).map(({ row, rank }) => (
            <tr key={row.udise} className={`border-b border-border/25 ${row.is_this_school ? "bg-hover-bg" : ""}`}>
              <td className={TD}>{rank}</td>
              <td className="px-3 py-2 text-sm text-text-primary">
                {row.school}
                {row.is_this_school && (
                  <span className="ml-2 text-xs font-bold uppercase tracking-wide text-accent">This centre</span>
                )}
              </td>
              <td className={TD}>{row.students}</td>
              <td className={`${TD} font-bold`}>{row.avg_marks}</td>
              <td className={TD}><Bar value={row.avg_attempt_rate} highlight={row.is_this_school} /></td>
              <td className={TD}><Bar value={row.avg_accuracy} highlight={row.is_this_school} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Comparison: girls and boys, then this centre among the centres that sat the same test. */
export default function ComparisonTab({ data }: { data: ChapterTestReportData }) {
  const sections = [
    { name: OVERALL, rows: data.comparison },
    ...data.subject_comparison.map((s) => ({ name: s.subject, rows: s.schools })),
  ];
  const [section, setSection] = useState(OVERALL);
  const rows = sections.find((s) => s.name === section)?.rows ?? [];
  const others = data.comparison.filter((r) => !r.is_this_school).length;

  return (
    <div className="space-y-6">
      <GenderSplitSection gender={data.gender} />
      <SectionCard
        title="Comparison with Other Centres"
        subtitle={
          others === 0
            ? "No other centre to compare with on this test yet."
            : "CoEs compare with CoEs and Nodals with Nodals: same test, grade and stream. Ranked by average marks; all centres is the average over every student."
        }
      >
        {others > 0 && (
          <>
            {sections.length > 1 && (
              <SegmentedControl
                label="Section"
                className="mb-4"
                options={sections.map((s) => ({ value: s.name, label: s.name }))}
                value={section}
                onChange={setSection}
                wrap
              />
            )}
            <Standing rows={rows} />
            <CentreTable rows={rows} />
          </>
        )}
      </SectionCard>
    </div>
  );
}
