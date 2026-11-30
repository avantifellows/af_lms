"use client";

// The All year charts of the NVS Performance tab (#553, PF-F1, PF-F3, PF-F4):
// Average score, Accuracy, Attempt rate and Time spent, month by month, two
// per row. One dot per month the filtered set had a sitting with results; the
// line breaks at any other month and is never zero-filled, so a lone sitting
// is a dot. Compare adds All JNVs (dashed) and JNVs in our region (dotted),
// which break at the same months, their figures under each month and a gist
// line ("At or above the all-JNV average in 3 of 5 months"). The months and
// figures a user reads sit under each drawing as text (the drawing is hidden
// from screen readers). Every figure comes from the rules module
// (`yearChartMonths`, `yearChartComparison`, `yearChartGist`); this component
// only formats.
import { Line, LineChart, ResponsiveContainer, XAxis, YAxis } from "recharts";

import { Card } from "@/components/ui";
import {
  durationText,
  percentText,
  shortMonthName,
  yearChartGist,
  yearChartGistText,
  type NvsChartFigure,
  type NvsYearChartGroupMonth,
  type NvsYearChartMonth,
} from "@/lib/nvs-performance-rules";
import type { NvsComparisonScope } from "@/types/nvs-performance";

/** A ticked comparison group's line on every chart; months null = "Comparison not available yet". */
export interface YearChartComparison {
  key: "allJnvs" | "region";
  scope: NvsComparisonScope;
  months: NvsYearChartGroupMonth[] | null;
}

interface ChartSpec {
  name: string;
  figure: NvsChartFigure;
  /** The value as drawn: percentage points, or minutes. */
  plotted: (value: number) => number;
  text: (value: number) => string;
}

const CHARTS: ChartSpec[] = [
  { name: "Average score", figure: "score", plotted: (value) => value * 100, text: percentText },
  { name: "Accuracy", figure: "accuracy", plotted: (value) => value * 100, text: percentText },
  { name: "Attempt rate", figure: "attemptRate", plotted: (value) => value * 100, text: percentText },
  { name: "Time spent", figure: "timeSpent", plotted: (value) => value / 60, text: durationText },
];

const LINE = "var(--color-accent)";
const GROUP_LINE = "var(--color-text-secondary)";

/** How each group is drawn and named: All JNVs dashed, JNVs in our region dotted (PF-F3). */
const GROUPS: Record<YearChartComparison["key"], { label: string; short: string; style: string; dash: string }> = {
  allJnvs: { label: "All JNVs", short: "All JNVs", style: "Dashed", dash: "6 4" },
  region: { label: "JNVs in our region", short: "Region", style: "Dotted", dash: "2 3" },
};

/** A figure, or null when the month has no point or the figure is unknown. */
function figureOf(spec: ChartSpec, point: NvsYearChartMonth["point"] | NvsYearChartGroupMonth["point"] | undefined): number | null {
  const value = point?.[spec.figure] ?? null;
  return value != null && Number.isFinite(value) ? value : null;
}

function YearChart({
  spec,
  months,
  comparisons,
}: {
  spec: ChartSpec;
  months: NvsYearChartMonth[];
  comparisons: YearChartComparison[];
}) {
  const available = comparisons.filter((comparison) => comparison.months != null);
  const groupPoint = (comparison: YearChartComparison, month: string) =>
    comparison.months?.find((entry) => entry.month === month)?.point;
  const data = months.map((entry) => {
    const row: Record<string, string | number | null> = { month: entry.month };
    const value = figureOf(spec, entry.point);
    row.value = value == null ? null : spec.plotted(value);
    for (const comparison of available) {
      const group = figureOf(spec, groupPoint(comparison, entry.month));
      row[comparison.key] = group == null ? null : spec.plotted(group);
    }
    return row;
  });
  const columns = { gridTemplateColumns: `repeat(${months.length}, minmax(0, 1fr))` };
  return (
    <section aria-label={spec.name}>
      <Card elevation="sm" className="space-y-3 p-4">
        <h3 className="text-sm font-bold text-text-primary">{spec.name}</h3>
        {/* The same values are read below as text, so the drawing is hidden from screen readers. */}
        <div aria-hidden="true" data-chart-drawing className="h-32">
          <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 360, height: 128 }}>
            <LineChart data={data} margin={{ top: 8, right: 0, bottom: 8, left: 0 }}>
              {/* Band scale: each month's dot sits in the middle of its column of text below. */}
              <XAxis dataKey="month" scale="band" hide />
              <YAxis hide domain={[(lowest: number) => Math.min(0, lowest), (highest: number) => Math.max(highest, 1)]} />
              {/* No connectNulls: a month without a point breaks every line. */}
              {available.map((comparison) => (
                <Line
                  key={comparison.key}
                  dataKey={comparison.key}
                  className={`nvs-line-${comparison.key}`}
                  stroke={GROUP_LINE}
                  strokeWidth={1.5}
                  strokeDasharray={GROUPS[comparison.key].dash}
                  dot={{ r: 3, fill: GROUP_LINE, stroke: GROUP_LINE }}
                  isAnimationActive={false}
                />
              ))}
              <Line
                dataKey="value"
                stroke={LINE}
                strokeWidth={2}
                dot={{ r: 4, fill: LINE, stroke: LINE }}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
        <ol className="grid gap-1 text-center" style={columns}>
          {months.map((entry) => {
            const value = figureOf(spec, entry.point);
            // A month without a point keeps its column but says nothing: never a zero.
            if (value == null) return <li key={entry.month} aria-hidden="true" />;
            return (
              <li key={entry.month} className="space-y-0.5">
                <p className="text-xs font-bold text-text-primary">{shortMonthName(entry.month)}</p>
                <p className="font-mono text-sm text-text-primary">{spec.text(value)}</p>
                {available.map((comparison) => {
                  const group = figureOf(spec, groupPoint(comparison, entry.month));
                  return (
                    <p key={comparison.key} className="font-mono text-xs text-text-muted">
                      {`${GROUPS[comparison.key].short} ${group == null ? "—" : spec.text(group)}`}
                    </p>
                  );
                })}
              </li>
            );
          })}
        </ol>
        {comparisons.length > 0 && (
          <div className="space-y-0.5 text-xs text-text-secondary">
            {available.length > 0 && (
              <p>{available.map((comparison) => `${GROUPS[comparison.key].style}: ${GROUPS[comparison.key].label}`).join(" · ")}</p>
            )}
            {comparisons.map((comparison) => {
              const text =
                comparison.months == null
                  ? `${GROUPS[comparison.key].label}: Comparison not available yet`
                  : yearChartGistText(comparison.scope, yearChartGist(months, comparison.months, spec.figure));
              return text && <p key={comparison.key}>{text}</p>;
            })}
          </div>
        )}
      </Card>
    </section>
  );
}

export default function YearCharts({
  months,
  comparisons = [],
}: {
  months: NvsYearChartMonth[];
  /** The ticked comparison groups, in the Compare control's order. */
  comparisons?: YearChartComparison[];
}) {
  const held = months.filter((entry) => entry.papersHeld > 0);
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {CHARTS.map((spec) => (
          <YearChart key={spec.name} spec={spec} months={months} comparisons={comparisons} />
        ))}
      </div>
      {held.length > 0 && (
        <p className="text-sm text-text-secondary">
          Papers held: {held.map((entry) => `${shortMonthName(entry.month)} ${entry.papersHeld}`).join(" · ")}
        </p>
      )}
    </div>
  );
}
