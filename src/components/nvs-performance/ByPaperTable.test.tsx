import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import ByPaperTable from "./ByPaperTable";
import type { NvsByPaperRow } from "@/lib/nvs-performance-rules";

const ROWS: NvsByPaperRow[] = [
  {
    paperKey: "2026-11/G11 JEE",
    label: "Grade 11 · JEE",
    status: "results",
    attempted: 2,
    score: 0.26,
    accuracy: 0.45,
    attemptRate: 0.6,
    timeSpent: 5400,
    chapters: { toFocusOn: 1, total: 3 },
    struggled: 1,
  },
  {
    paperKey: "2026-11/G11 NDA",
    label: "Grade 11 · NDA",
    status: "awaiting_results",
    attempted: 0,
    score: null,
    accuracy: null,
    attemptRate: null,
    timeSpent: null,
    chapters: null,
    struggled: 0,
  },
];

describe("ByPaperTable", () => {
  it("shows empty copy when there are no papers for the grade", () => {
    render(<ByPaperTable rows={[]} detail="loaded" onRetryDetail={vi.fn()} onOpen={vi.fn()} />);
    expect(screen.getByText("No papers for this grade this month.")).toBeInTheDocument();
  });

  it("opens a paper with results and displays status messages for papers without results", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    render(<ByPaperTable rows={ROWS} detail="loaded" onRetryDetail={vi.fn()} onOpen={onOpen} />);

    const table = screen.getByRole("table", { name: "By paper" });
    expect(within(table).getByText("1 of 3")).toBeInTheDocument();
    expect(within(table).getByText("Results arrive after the test closes")).toBeInTheDocument();

    // Visible "Open"; screen readers hear which Paper it opens.
    const open = within(table).getByRole("button", { name: "Open Grade 11 · JEE" });
    expect(open).toHaveTextContent(/^Open/);
    await user.click(open);
    expect(onOpen).toHaveBeenCalledWith("2026-11/G11 JEE");
  });

  it("shows a retry alert when month chapter detail fails to load", async () => {
    const user = userEvent.setup();
    const onRetryDetail = vi.fn();
    const withoutChapters: NvsByPaperRow[] = [{ ...ROWS[0], chapters: null }];
    render(<ByPaperTable rows={withoutChapters} detail="failed" onRetryDetail={onRetryDetail} onOpen={vi.fn()} />);

    const table = screen.getByRole("table", { name: "By paper" });
    expect(within(table).getByText("Couldn't load")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetryDetail).toHaveBeenCalledTimes(1);
  });
});
