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
import { Fragment, type ReactElement } from "react";
import { Line } from "recharts";

import ChartDrawing from "@/components/nvs-performance/ChartDrawing";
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

/**
 * How each comparison group is drawn and named (PF-F3):
 * - All JNVs: charcoal dashed line + filled square marker
 * - JNVs in our region: green dotted line + hollow diamond marker
 * Distinct colors AND distinct marker shapes keep single-point series (and
 * overlapping points) unmistakable from each other and from the School's solid
 * red circle.
 */
const GROUPS: Record<
  YearChartComparison["key"],
  { label: string; short: string; style: string; dash: string; color: string; strokeWidth: number }
> = {
  allJnvs: {
    label: "All JNVs",
    short: "All JNVs",
    style: "Dashed",
    dash: "6 4",
    color: "var(--color-text-primary)",
    strokeWidth: 1.5,
  },
  region: {
    label: "JNVs in our region",
    short: "Region",
    style: "Dotted",
    dash: "2 3",
    color: "var(--color-success)",
    strokeWidth: 1.75,
  },
};

interface DotProps {
  cx?: number;
  cy?: number;
  value?: number | null;
  index?: number;
}

function hasCoordinates(props: DotProps): props is { cx: number; cy: number; value: number; index?: number } {
  return props.value != null && Number.isFinite(props.cx) && Number.isFinite(props.cy);
}

function allJnvsDot(props: DotProps) {
  const key = `allJnvs-${props.index ?? 0}`;
  if (!hasCoordinates(props)) return <g key={key} />;
  const half = 3;
  return (
    <rect
      key={key}
      data-series="allJnvs"
      data-marker="square"
      x={props.cx - half}
      y={props.cy - half}
      width={half * 2}
      height={half * 2}
      fill={GROUPS.allJnvs.color}
      stroke={GROUPS.allJnvs.color}
      strokeWidth={1}
    />
  );
}

function regionDot(props: DotProps) {
  const key = `region-${props.index ?? 0}`;
  if (!hasCoordinates(props)) return <g key={key} />;
  const r = 5;
  const points = `${props.cx},${props.cy - r} ${props.cx + r},${props.cy} ${props.cx},${props.cy + r} ${props.cx - r},${props.cy}`;
  return (
    <polygon
      key={key}
      data-series="region"
      data-marker="diamond"
      points={points}
      fill="none"
      stroke={GROUPS.region.color}
      strokeWidth={2}
    />
  );
}

const COMPARISON_DOT: Record<YearChartComparison["key"], (props: DotProps) => ReactElement> = {
  allJnvs: allJnvsDot,
  region: regionDot,
};

function LegendSwatch({ series }: { series: "school" | YearChartComparison["key"] }) {
  if (series === "school") {
    return (
      <svg aria-hidden="true" data-legend-swatch="school" width="22" height="12" viewBox="0 0 22 12" className="shrink-0">
        <line x1="1" y1="6" x2="21" y2="6" stroke={LINE} strokeWidth="2" />
        <circle cx="11" cy="6" r="3" fill={LINE} />
      </svg>
    );
  }
  const group = GROUPS[series];
  return (
    <svg aria-hidden="true" data-legend-swatch={series} width="22" height="12" viewBox="0 0 22 12" className="shrink-0">
      <line x1="1" y1="6" x2="21" y2="6" stroke={group.color} strokeWidth={group.strokeWidth} strokeDasharray={group.dash} />
      {series === "allJnvs" ? (
        <rect x="8" y="3" width="6" height="6" fill={group.color} />
      ) : (
        <polygon points="11,1.5 15.5,6 11,10.5 6.5,6" fill="var(--color-bg-card)" stroke={group.color} strokeWidth="1.75" />
      )}
    </svg>
  );
}

/**
 * Each month's column of text is at least 4.5rem wide, so 8–12 months on a
 * phone never run together: the drawing and its text scroll sideways as one,
 * each dot still over its month. The width counts the gap-1 (0.25rem) between columns.
 */
const MONTH_COLUMN_REM = 4.5;
const MONTH_GAP_REM = 0.25;
function monthStrip(count: number) {
  return {
    width: { minWidth: `${count * MONTH_COLUMN_REM + Math.max(count - 1, 0) * MONTH_GAP_REM}rem` },
    columns: { gridTemplateColumns: `repeat(${count}, minmax(${MONTH_COLUMN_REM}rem, 1fr))` },
  };
}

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
  const strip = monthStrip(months.length);
  return (
    <section aria-label={spec.name}>
      <Card elevation="sm" className="space-y-3 p-4">
        <h3 className="text-sm font-bold text-text-primary">{spec.name}</h3>
        <div className="overflow-x-auto">
          <div className="space-y-3" style={strip.width}>
            <ChartDrawing data={data}>
              {/* No connectNulls: a month without a point breaks every line. */}
              {available.map((comparison) => (
                <Line
                  key={comparison.key}
                  dataKey={comparison.key}
                  className={`nvs-line-${comparison.key}`}
                  stroke={GROUPS[comparison.key].color}
                  strokeWidth={GROUPS[comparison.key].strokeWidth}
                  strokeDasharray={GROUPS[comparison.key].dash}
                  dot={COMPARISON_DOT[comparison.key]}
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
            </ChartDrawing>
            <ol className="grid gap-1 text-center" style={strip.columns}>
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
          </div>
        </div>
        {comparisons.length > 0 && (
          <div className="space-y-1 text-xs text-text-secondary">
            {available.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="inline-flex items-center gap-1">
                  <LegendSwatch series="school" />
                  <span>This school</span>
                </span>
                <p className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-1">
                  {available.map((comparison, index) => (
                    <Fragment key={comparison.key}>
                      {index > 0 && <span aria-hidden="true"> · </span>}
                      <span className="inline-flex items-center gap-1">
                        <LegendSwatch series={comparison.key} />
                        <span>{`${GROUPS[comparison.key].style}: ${GROUPS[comparison.key].label}`}</span>
                      </span>
                    </Fragment>
                  ))}
                </p>
              </div>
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
