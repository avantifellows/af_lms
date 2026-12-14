import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";

import MonthTiles, { PaperTiles, type TileComparison } from "./MonthTiles";
import type { NvsMonthTiles, NvsPaperTiles } from "@/lib/nvs-performance-rules";

// The tiles' Compare lines (#553, PF-B1–PF-B3): render details only. Figures
// are made up and worked out by hand beside them.

// 3 of 4 enrolled = 75%; 41.6% → "42%"; 5,400 s = 1h 30m.
const NOV: NvsMonthTiles = { attempted: 3, base: 4, score: 0.416, accuracy: 0.5, attemptRate: 0.8, timeSpent: 5400 };
// 1 of 2 = 50%; 300 s = 5m.
const OCT: NvsMonthTiles = { attempted: 1, base: 2, score: 0.2, accuracy: 0.25, attemptRate: 0.6, timeSpent: 300 };

const tile = (name: string) => within(screen.getByRole("region", { name }));

describe("MonthTiles", () => {
  it("shows the month's figures, with Attempted as a share of the enrolled", () => {
    render(<MonthTiles tiles={NOV} />);

    expect(tile("Attempted").getByText("75%")).toBeInTheDocument();
    expect(tile("Attempted").getByText("3 of 4 enrolled")).toBeInTheDocument();
    expect(tile("Average score").getByText("42%")).toBeInTheDocument();
    expect(tile("Time spent").getByText("1h 30m")).toBeInTheDocument();
  });

  it("shows no Attempted share when nobody is enrolled", () => {
    render(<MonthTiles tiles={{ ...NOV, attempted: 0, base: 0 }} />);

    expect(tile("Attempted").getByText("—")).toBeInTheDocument();
  });

  it("adds a previous month's line under every tile, the note beside its value", () => {
    const comparisons: TileComparison<NvsMonthTiles>[] = [{ label: "Previous (October)", tiles: OCT }];
    render(<MonthTiles tiles={NOV} comparisons={comparisons} />);

    expect(tile("Attempted").getByText("Previous (October): 50% · 1 of 2 enrolled")).toBeInTheDocument();
    expect(tile("Average score").getByText("Previous (October): 20%")).toBeInTheDocument();
    expect(tile("Time spent").getByText("Previous (October): 5m")).toBeInTheDocument();
  });

  it("says why there is no previous line", () => {
    render(<MonthTiles tiles={NOV} comparisons={[{ label: "Previous", none: "No earlier month" }]} />);

    expect(tile("Accuracy").getByText("Previous: No earlier month")).toBeInTheDocument();
  });

  it("adds a group's figures, Attempted as a percentage only", () => {
    const comparisons: TileComparison<NvsMonthTiles>[] = [
      { label: "All JNVs", group: { attempted: 0.89, score: 0.46, accuracy: 0.54, attemptRate: 0.75, timeSpent: 5580 } },
    ];
    render(<MonthTiles tiles={NOV} comparisons={comparisons} />);

    expect(tile("Attempted").getByText("All JNVs: 89% attempted")).toBeInTheDocument();
    expect(tile("Average score").getByText("All JNVs: 46%")).toBeInTheDocument();
    expect(tile("Time spent").getByText("All JNVs: 1h 33m")).toBeInTheDocument();
  });

  it("says a group's comparison is not available yet", () => {
    render(<MonthTiles tiles={NOV} comparisons={[{ label: "JNVs in our region", group: null }]} />);

    expect(tile("Attempted").getByText("JNVs in our region: Comparison not available yet")).toBeInTheDocument();
    expect(tile("Accuracy").getByText("JNVs in our region: Comparison not available yet")).toBeInTheDocument();
  });
});

describe("PaperTiles", () => {
  const PAPER: NvsPaperTiles = { attempted: 29, score: 0.5, accuracy: 0.5, attemptRate: 0.5, timeSpent: 600 };

  it("shows Attempted as a plain count, with no group line on it", () => {
    const comparisons: TileComparison<NvsPaperTiles>[] = [
      { label: "All JNVs", group: { score: 0.46, accuracy: 0.54, attemptRate: 0.75, timeSpent: 5580 } },
    ];
    render(<PaperTiles tiles={PAPER} comparisons={comparisons} />);

    expect(tile("Attempted").getByText("29")).toBeInTheDocument();
    expect(tile("Attempted").queryByText(/All JNVs/)).not.toBeInTheDocument();
    expect(tile("Average score").getByText("All JNVs: 46%")).toBeInTheDocument();
  });

  it("shows the previous sitting's count, or that this is the first sitting", () => {
    const { rerender } = render(<PaperTiles tiles={PAPER} comparisons={[{ label: "Previous (October)", tiles: { ...PAPER, attempted: 27 } }]} />);
    expect(tile("Attempted").getByText("Previous (October): 27")).toBeInTheDocument();

    rerender(<PaperTiles tiles={PAPER} comparisons={[{ label: "Previous", none: "First sitting" }]} />);
    expect(tile("Attempted").getByText("Previous: First sitting")).toBeInTheDocument();
  });
});
