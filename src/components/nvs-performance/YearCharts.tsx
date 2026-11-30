"use client";

// The All year charts of the NVS Performance tab (#553, PF-F1, PF-F4): Average
// score, Accuracy, Attempt rate and Time spent, month by month, two per row.
// One dot per month the filtered set had a sitting with results; the line
// breaks at any other month and is never zero-filled, so a lone sitting is a
// dot. The months and figures a user reads sit under each drawing as text (the
// drawing is hidden from screen readers). Every figure comes from the rules
// module (`yearChartMonths`); this component only formats.
import { Line, LineChart, ResponsiveContainer, XAxis, YAxis } from "recharts";

import { Card } from "@/components/ui";
import { durationText, percentText, shortMonthName, type NvsYearChartMonth } from "@/lib/nvs-performance-rules";

type Point = NonNullable<NvsYearChartMonth["point"]>;

interface ChartSpec {
  name: string;
  value: (point: Point) => number | null;
  /** The value as drawn: percentage points, or minutes. */
  plotted: (value: number) => number;
  text: (value: number) => string;
}

const CHARTS: ChartSpec[] = [
  { name: "Average score", value: (point) => point.score, plotted: (value) => value * 100, text: percentText },
  { name: "Accuracy", value: (point) => point.accuracy, plotted: (value) => value * 100, text: percentText },
  { name: "Attempt rate", value: (point) => point.attemptRate, plotted: (value) => value * 100, text: percentText },
  { name: "Time spent", value: (point) => point.timeSpent, plotted: (value) => value / 60, text: durationText },
];

const LINE = "var(--color-accent)";

/** A month's value on a chart, or null (no point) when it had no sitting or the figure is unknown. */
function valueOf(spec: ChartSpec, entry: NvsYearChartMonth): number | null {
  const value = entry.point == null ? null : spec.value(entry.point);
  return value != null && Number.isFinite(value) ? value : null;
}

function YearChart({ spec, months }: { spec: ChartSpec; months: NvsYearChartMonth[] }) {
  const data = months.map((entry) => {
    const value = valueOf(spec, entry);
    return { month: entry.month, value: value == null ? null : spec.plotted(value) };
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
              {/* No connectNulls: a month without a sitting breaks the line. */}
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
            const value = valueOf(spec, entry);
            // A month without a point keeps its column but says nothing: never a zero.
            if (value == null) return <li key={entry.month} aria-hidden="true" />;
            return (
              <li key={entry.month} className="space-y-0.5">
                <p className="text-xs font-bold text-text-primary">{shortMonthName(entry.month)}</p>
                <p className="font-mono text-sm text-text-primary">{spec.text(value)}</p>
              </li>
            );
          })}
        </ol>
      </Card>
    </section>
  );
}

export default function YearCharts({ months }: { months: NvsYearChartMonth[] }) {
  const held = months.filter((entry) => entry.papersHeld > 0);
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {CHARTS.map((spec) => (
          <YearChart key={spec.name} spec={spec} months={months} />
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
