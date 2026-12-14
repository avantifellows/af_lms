"use client";

// The line drawing every NVS Performance chart shares (#553): a short chart
// with no axes shown, one band per column of text under it, the value axis
// from 0 (or the lowest value) up. The same values are read below each
// drawing as text, so the drawing is hidden from screen readers. The caller
// gives the lines.
import type { ReactNode } from "react";
import { LineChart, ResponsiveContainer, XAxis, YAxis } from "recharts";

export default function ChartDrawing({ data, children }: { data: Record<string, string | number | null>[]; children: ReactNode }) {
  return (
    <div aria-hidden="true" data-chart-drawing className="h-32">
      <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 360, height: 128 }}>
        <LineChart data={data} margin={{ top: 8, right: 0, bottom: 8, left: 0 }}>
          {/* Band scale: each month's dot sits in the middle of its column of text below. */}
          <XAxis dataKey="month" scale="band" hide />
          <YAxis hide domain={[(lowest: number) => Math.min(0, lowest), (highest: number) => Math.max(highest, 1)]} />
          {children}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
