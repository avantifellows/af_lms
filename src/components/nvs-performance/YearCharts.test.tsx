import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";

import YearCharts from "./YearCharts";
import type { NvsYearChartMonth } from "@/lib/nvs-performance-rules";

// Hand-built months: July and September have a sitting; August has none (the
// line breaks there); September's maximum marks were unknown, so it has no
// score but does have the other three figures.
const MONTHS: NvsYearChartMonth[] = [
  { month: "2026-07", point: { score: 0.3, accuracy: 0.5833, attemptRate: 0.475, timeSpent: 3600 }, papersHeld: 2 },
  { month: "2026-08", point: null, papersHeld: 0 },
  { month: "2026-09", point: { score: null, accuracy: 0.8, attemptRate: 0.625, timeSpent: 6000 }, papersHeld: 1 },
];

/** A chart's readable text under its drawing: one [month, figure] per point. */
function pointTexts(name: string) {
  const chart = screen.getByRole("region", { name });
  return within(chart)
    .getAllByRole("listitem")
    .map((item) => Array.from(item.children).map((line) => line.textContent));
}

describe("YearCharts", () => {
  it("draws the four charts and reads each point's month and figure as text", () => {
    render(<YearCharts months={MONTHS} />);

    expect(pointTexts("Average score")).toEqual([["Jul", "30%"]]);
    expect(pointTexts("Accuracy")).toEqual([
      ["Jul", "58%"],
      ["Sep", "80%"],
    ]);
    expect(pointTexts("Attempt rate")).toEqual([
      ["Jul", "48%"],
      ["Sep", "63%"],
    ]);
    expect(pointTexts("Time spent")).toEqual([
      ["Jul", "1h 0m"],
      ["Sep", "1h 40m"],
    ]);
  });

  it("never shows a month without a sitting as zero", () => {
    render(<YearCharts months={MONTHS} />);

    for (const name of ["Average score", "Accuracy", "Attempt rate", "Time spent"]) {
      const chart = screen.getByRole("region", { name });
      expect(chart).not.toHaveTextContent("Aug");
      expect(chart).not.toHaveTextContent(/\b0%|\b0m\b/);
    }
  });

  it("keeps 12 months apart on a phone: each column at least 4.5rem, the drawing and its text scrolling sideways together (#610 review #5)", () => {
    const year: NvsYearChartMonth[] = Array.from({ length: 12 }, (_, index) => ({
      month: `2026-${String(index + 1).padStart(2, "0")}`,
      point: { score: 0.3, accuracy: 0.5, attemptRate: 0.5, timeSpent: 3720 },
      papersHeld: 1,
    }));
    // With both groups ticked, each column carries "All JNVs 1h 2m" and "Region 1h 2m".
    const groupMonths = year.map(({ month, point }) => ({ month, point }));
    render(
      <YearCharts
        months={year}
        comparisons={[
          { key: "allJnvs", scope: "all", months: groupMonths },
          { key: "region", scope: "region", months: groupMonths },
        ]}
      />,
    );

    for (const name of ["Average score", "Accuracy", "Attempt rate", "Time spent"]) {
      const chart = screen.getByRole("region", { name });
      const strip = within(chart).getByRole("list");
      expect(within(strip).getAllByRole("listitem")).toHaveLength(12);
      expect(strip.style.gridTemplateColumns).toBe("repeat(12, minmax(4.5rem, 1fr))");
      // 12 columns of 4.5rem and 11 gaps of 0.25rem = 56.75rem (908px): wider than a 390px phone, so it scrolls rather than overlapping.
      const content = strip.parentElement!;
      expect(content.style.minWidth).toBe("56.75rem");
      expect(content.parentElement).toHaveClass("overflow-x-auto");
      // The drawing scrolls with its text, so each dot stays over its month.
      expect(content.querySelector("[data-chart-drawing]")).not.toBeNull();
    }
  });

  it("hides the drawing itself from screen readers", () => {
    render(<YearCharts months={MONTHS} />);

    for (const name of ["Average score", "Accuracy", "Attempt rate", "Time spent"]) {
      const chart = screen.getByRole("region", { name });
      expect(chart.querySelector("[data-chart-drawing]")).toHaveAttribute("aria-hidden", "true");
    }
  });

  it("says how many Papers each month held, leaving out months with none", () => {
    render(<YearCharts months={MONTHS} />);

    expect(screen.getByText("Papers held: Jul 2 · Sep 1")).toBeInTheDocument();
  });
});

describe("YearCharts with Compare (PF-F3)", () => {
  // All JNVs: July 25% (School 30%), September 50% (School has no score), every figure under the School's.
  // JNVs in our region: September only.
  const ALL_JNVS = {
    key: "allJnvs" as const,
    scope: "all" as const,
    months: [
      { month: "2026-07", point: { score: 0.25, accuracy: 0.6, attemptRate: 0.5, timeSpent: 3000 } },
      { month: "2026-08", point: null },
      { month: "2026-09", point: { score: null, accuracy: 0.9, attemptRate: 0.6, timeSpent: 6600 } },
    ],
  };
  const REGION = {
    key: "region" as const,
    scope: "region" as const,
    months: [
      { month: "2026-07", point: null },
      { month: "2026-08", point: null },
      { month: "2026-09", point: { score: null, accuracy: 0.7, attemptRate: 0.625, timeSpent: 6000 } },
    ],
  };

  it("adds each group's figure under the School's, for the months the School has a point", () => {
    render(<YearCharts months={MONTHS} comparisons={[ALL_JNVS, REGION]} />);

    expect(pointTexts("Average score")).toEqual([["Jul", "30%", "All JNVs 25%", "Region —"]]);
    expect(pointTexts("Accuracy")).toEqual([
      ["Jul", "58%", "All JNVs 60%", "Region —"],
      ["Sep", "80%", "All JNVs 90%", "Region 70%"],
    ]);
  });

  it("says in how many months the School is at or above each group", () => {
    render(<YearCharts months={MONTHS} comparisons={[ALL_JNVS, REGION]} />);

    const accuracy = screen.getByRole("region", { name: "Accuracy" });
    // Jul 58% < 60%, Sep 80% < 90%: 0 of 2. Region: Sep 80% ≥ 70%: 1 of 1.
    expect(within(accuracy).getByText("At or above the all-JNV average in 0 of 2 months")).toBeVisible();
    expect(within(accuracy).getByText("At or above the region average in 1 of 1 month")).toBeVisible();
    const time = screen.getByRole("region", { name: "Time spent" });
    // Jul 1h 0m ≥ 50m, Sep 1h 40m < 1h 50m: 1 of 2. Region: Sep 1h 40m = 1h 40m: 1 of 1.
    expect(within(time).getByText("At or above the all-JNV average in 1 of 2 months")).toBeVisible();
    expect(within(time).getByText("At or above the region average in 1 of 1 month")).toBeVisible();
  });

  it("draws All JNVs dashed with square markers and JNVs in our region dotted with hollow diamond markers, with matching legend swatches", () => {
    render(<YearCharts months={MONTHS} comparisons={[ALL_JNVS, REGION]} />);

    const chart = screen.getByRole("region", { name: "Accuracy" });
    const drawing = chart.querySelector("[data-chart-drawing]")!;
    expect(drawing.querySelector('.nvs-line-allJnvs path[stroke-dasharray="6 4"]')).not.toBeNull();
    expect(drawing.querySelector('.nvs-line-region path[stroke-dasharray="2 3"]')).not.toBeNull();

    // Distinct marker shapes even when Region has only a single data point (September).
    const allJnvSquares = drawing.querySelectorAll('rect[data-series="allJnvs"][data-marker="square"]');
    const regionDiamonds = drawing.querySelectorAll('polygon[data-series="region"][data-marker="diamond"]');
    expect(allJnvSquares).toHaveLength(2);
    expect(regionDiamonds).toHaveLength(1);
    expect(regionDiamonds[0]).toHaveAttribute("fill", "none");
    expect(allJnvSquares[0].getAttribute("fill")).not.toBe(regionDiamonds[0].getAttribute("stroke"));

    // Legend shows mini SVG swatches matching each series alongside the labels.
    expect(within(chart).getByText("This school")).toBeVisible();
    expect(within(chart).getByText("Dashed: All JNVs")).toBeVisible();
    expect(within(chart).getByText("Dotted: JNVs in our region")).toBeVisible();
    expect(chart.querySelector('[data-legend-swatch="school"] circle')).not.toBeNull();
    expect(chart.querySelector('[data-legend-swatch="allJnvs"] rect')).not.toBeNull();
    expect(chart.querySelector('[data-legend-swatch="region"] polygon')).not.toBeNull();
  });

  it("keeps single-point All JNVs and Region comparisons visually distinct even at the same value", () => {
    const singleMonth: NvsYearChartMonth[] = [
      { month: "2026-09", point: { score: 0.5, accuracy: 0.5, attemptRate: 0.5, timeSpent: 3600 }, papersHeld: 1 },
    ];
    const singlePoint = { score: 0.5, accuracy: 0.5, attemptRate: 0.5, timeSpent: 3600 };
    render(
      <YearCharts
        months={singleMonth}
        comparisons={[
          { key: "allJnvs", scope: "all", months: [{ month: "2026-09", point: singlePoint }] },
          { key: "region", scope: "region", months: [{ month: "2026-09", point: singlePoint }] },
        ]}
      />,
    );

    const chart = screen.getByRole("region", { name: "Average score" });
    const drawing = chart.querySelector("[data-chart-drawing]")!;
    expect(drawing.querySelectorAll('rect[data-series="allJnvs"][data-marker="square"]')).toHaveLength(1);
    expect(drawing.querySelectorAll('polygon[data-series="region"][data-marker="diamond"]')).toHaveLength(1);
  });

  it("says Comparison not available yet when the group's figures could not be read", () => {
    render(<YearCharts months={MONTHS} comparisons={[{ ...ALL_JNVS, months: null }]} />);

    const chart = screen.getByRole("region", { name: "Accuracy" });
    expect(within(chart).getByText("All JNVs: Comparison not available yet")).toBeVisible();
    expect(pointTexts("Accuracy")).toEqual([
      ["Jul", "58%"],
      ["Sep", "80%"],
    ]);
  });
});
