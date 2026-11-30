import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import WeakSubjects from "./WeakSubjects";
import type { NvsPaperResult, NvsPerformancePaper } from "@/types/nvs-performance";

// Subjects weak again and again (#553, PF-G1–PF-G3): render details only.
// Results are made up; every figure is worked out by hand beside it.

const paper = (month: string, label: string, grade: number): NvsPerformancePaper => ({
  key: `${month}/G${grade} ${label}`,
  month,
  seriesKey: `G${grade} ${label}`,
  seriesLabel: `Grade ${grade} · ${label}`,
  grade,
  sessions: [{ quizId: `${month}-${label}`, sessionId: "1", sessionKey: "k", name: label, cmsTestId: null }],
  opensAt: null,
  closesAt: null,
  status: "results",
});

const MONTHS = ["2026-09", "2026-10", "2026-11"];

const result = (paperKey: string, subjects: [string, number, number][]): NvsPaperResult => ({
  userId: "A",
  paperKey,
  quizId: paperKey,
  submitted: true,
  overall: { marks: 1, maxMarks: 1, correct: null, attempted: null, questions: null, timeSpent: null },
  subjects: subjects.map(([subject, marks, maxMarks]) => ({ subject, marks, maxMarks, correct: null, attempted: null, questions: null, timeSpent: null })),
});

// Grade 12 JEE, September to November:
//   Physics   194/1000 = 19.4% → "19%" (red) every month → weak, "Under 20% in Sep, Oct, Nov"
//   Chemistry 196/1000 = 19.6% → "20%" (not red) every month → "Not under 20%"
const JEE = MONTHS.map((month) => paper(month, "JEE", 12));
const ROUNDING = {
  papers: JEE,
  results: JEE.map((p) => result(p.key, [["Physics", 194, 1000], ["Chemistry", 196, 1000]])),
};

// Twelve Paper Series (Grade 11 · S01 … S12), each with one subject under 20%
// in all three months: 12 subjects weak again and again.
const MANY_PAPERS = Array.from({ length: 12 }, (_, index) => `S${String(index + 1).padStart(2, "0")}`).flatMap((label) =>
  MONTHS.map((month) => paper(month, label, 11)),
);
const MANY = {
  papers: MANY_PAPERS,
  results: MANY_PAPERS.map((p) => result(p.key, [["Physics", 1, 10]])),
};

const noDownload = vi.fn(async () => {});

describe("WeakSubjects", () => {
  it("opens on Weak again and again with its count, and a line defines the rule", () => {
    render(<WeakSubjects data={ROUNDING} grade="all" onDownload={noDownload} />);

    expect(screen.getByRole("button", { name: "Weak again and again (1)" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "All subjects (2)" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText(/Weak again and again: under 20% in at least 2 of the paper's last 3 sittings/)).toBeVisible();
    const table = screen.getByRole("table", { name: "Subjects weak again and again" });
    expect(within(table).getAllByRole("row")).toHaveLength(2); // header + Physics
  });

  it("colours a cell red on the rounded value: 19.4% is \"19%\" and red, 19.6% is \"20%\" and not", async () => {
    render(<WeakSubjects data={ROUNDING} grade="all" onDownload={noDownload} />);
    await userEvent.click(screen.getByRole("button", { name: "All subjects (2)" }));

    const table = screen.getByRole("table", { name: "Subjects weak again and again" });
    const physics = within(table).getByRole("row", { name: /Physics/ });
    const chemistry = within(table).getByRole("row", { name: /Chemistry/ });
    for (const cell of within(physics).getAllByText("19%")) expect(cell).toHaveClass("text-danger");
    for (const cell of within(chemistry).getAllByText("20%")) expect(cell).not.toHaveClass("text-danger");
    expect(within(physics).getByText("Under 20% in Sep, Oct, Nov")).toBeVisible();
    expect(within(chemistry).getByText("Not under 20%")).toBeVisible();
  });

  it("shows Grade · Paper once per group", async () => {
    render(<WeakSubjects data={ROUNDING} grade="all" onDownload={noDownload} />);
    await userEvent.click(screen.getByRole("button", { name: "All subjects (2)" }));

    const table = screen.getByRole("table", { name: "Subjects weak again and again" });
    expect(within(table).getAllByText("Grade 12 · JEE")).toHaveLength(1);
  });

  it("shows 10 rows, then every row after Show all", async () => {
    render(<WeakSubjects data={MANY} grade="all" onDownload={noDownload} />);

    const table = screen.getByRole("table", { name: "Subjects weak again and again" });
    expect(within(table).getAllByRole("row")).toHaveLength(11); // header + 10
    await userEvent.click(screen.getByRole("button", { name: "Show all (12)" }));
    expect(within(table).getAllByRole("row")).toHaveLength(13);
    expect(screen.queryByRole("button", { name: /Show all/ })).toBeNull();
  });
});
