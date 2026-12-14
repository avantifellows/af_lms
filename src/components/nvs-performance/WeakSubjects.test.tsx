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
  sessions: [{ quizId: `${month}-${label}`, sessionId: "1", sessionKey: "k", name: label }],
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
  region: "West",
  comparisons: null,
};

// Compare (PF-G4): every JNV's Physics on Grade 12 JEE — Sep 30 students, 7.5 → 25%;
// Oct 10, 3.0 → 30%; November has no row. The region: Sep 2 students, 0.3 → 15%.
const COMPARED = {
  ...ROUNDING,
  comparisons: {
    papers: [],
    months: [],
    subjects: [
      { quizId: "2026-09-JEE", scope: "all" as const, subject: "Physics", scoreStudentCount: 30, sumScore: 7.5 },
      { quizId: "2026-10-JEE", scope: "all" as const, subject: "Physics", scoreStudentCount: 10, sumScore: 3 },
      { quizId: "2026-09-JEE", scope: "region" as const, subject: "Physics", scoreStudentCount: 2, sumScore: 0.3 },
    ],
  },
};

// Twelve Paper Series (Grade 11 · S01 … S12), each with one subject under 20%
// in all three months: 12 subjects weak again and again.
const MANY_PAPERS = Array.from({ length: 12 }, (_, index) => `S${String(index + 1).padStart(2, "0")}`).flatMap((label) =>
  MONTHS.map((month) => paper(month, label, 11)),
);
const MANY = {
  papers: MANY_PAPERS,
  results: MANY_PAPERS.map((p) => result(p.key, [["Physics", 1, 10]])),
  region: "West",
  comparisons: null,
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

  it("renders Subject and Paper filters full-width on mobile and in a 2-column grid on desktop without a phantom 3rd column", async () => {
    render(<WeakSubjects data={ROUNDING} grade="all" onDownload={noDownload} />);
    await userEvent.click(screen.getByRole("button", { name: "All subjects (2)" }));

    const subjectSelect = screen.getByLabelText("Subject");
    const paperSelect = screen.getByLabelText("Paper");
    const filterGrid = subjectSelect.parentElement?.parentElement;
    expect(filterGrid).toBe(paperSelect.parentElement?.parentElement);
    expect(filterGrid).toHaveClass("grid", "w-full", "min-w-0", "sm:grid-cols-2", "sm:max-w-lg");
    expect(filterGrid).not.toHaveClass("sm:grid-cols-3");
    expect(filterGrid?.children).toHaveLength(2);

    await userEvent.selectOptions(subjectSelect, "Chemistry");
    const table = screen.getByRole("table", { name: "Subjects weak again and again" });
    expect(within(table).getAllByRole("row")).toHaveLength(2);
    expect(within(table).getByRole("row", { name: /Chemistry/ })).toBeVisible();
    expect(screen.getByText("Showing 1 of 2")).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(within(table).getAllByRole("row")).toHaveLength(3);
  });

  it("says the filtered list is empty, not that no subject is weak, when filters match nothing (#610 review #3)", async () => {
    // Grade 12 JEE: Physics 19% (weak); Grade 12 NEET: Biology 50% (not weak).
    const NEET = MONTHS.map((month) => paper(month, "NEET", 12));
    const data = {
      ...ROUNDING,
      papers: [...JEE, ...NEET],
      results: [
        ...JEE.map((p) => result(p.key, [["Physics", 194, 1000]])),
        ...NEET.map((p) => result(p.key, [["Biology", 500, 1000]])),
      ],
    };
    render(<WeakSubjects data={data} grade="all" onDownload={noDownload} />);

    // Weak view, Biology: Biology is not weak, so the filtered Weak list is empty.
    await userEvent.selectOptions(screen.getByLabelText("Subject"), "Biology");
    expect(screen.queryByRole("table", { name: "Subjects weak again and again" })).toBeNull();
    expect(screen.getByText("No subjects in this list.")).toBeVisible();
    expect(screen.queryByText("No subject is weak again and again.")).toBeNull();
    expect(screen.getByText("Showing 0 of 1")).toBeVisible();

    // All view, Biology on the JEE paper: no such row.
    await userEvent.click(screen.getByRole("button", { name: "All subjects (2)" }));
    await userEvent.selectOptions(screen.getByLabelText("Paper"), "G12 JEE");
    expect(screen.queryByRole("table", { name: "Subjects weak again and again" })).toBeNull();
    expect(screen.getByText("No subjects in this list.")).toBeVisible();
    expect(screen.getByText("Showing 0 of 2")).toBeVisible();

    // Clearing the filters brings the rows back.
    await userEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getByRole("table", { name: "Subjects weak again and again" })).toBeVisible();
  });

  it("keeps \"No subject is weak again and again.\" when no filter is on", () => {
    const strong = { ...ROUNDING, results: JEE.map((p) => result(p.key, [["Physics", 500, 1000]])) };
    render(<WeakSubjects data={strong} grade="all" onDownload={noDownload} />);

    expect(screen.getByText("No subject is weak again and again.")).toBeVisible();
  });

  describe("Compare (PF-G4)", () => {
    const compare = () => screen.getByRole("group", { name: "Compare subjects" });

    it("is off by default; ticking a group adds its figure under each cell the School has a figure in", async () => {
      render(<WeakSubjects data={COMPARED} grade="all" onDownload={noDownload} />);
      const table = screen.getByRole("table", { name: "Subjects weak again and again" });
      const physics = within(table).getByRole("row", { name: /Physics/ });
      expect(within(physics).queryByText(/All JNVs/)).toBeNull();

      await userEvent.click(within(compare()).getByRole("checkbox", { name: "All JNVs" }));
      await userEvent.click(within(compare()).getByRole("checkbox", { name: "JNVs in our region" }));

      // Sep, Oct, Nov cells: School 19% each; All JNVs 25%, 30%, none; region 15%, none, none.
      expect(within(physics).getAllByText(/^All JNVs /).map((line) => line.textContent)).toEqual(["All JNVs 25%", "All JNVs 30%", "All JNVs —"]);
      expect(within(physics).getAllByText(/^Region /).map((line) => line.textContent)).toEqual(["Region 15%", "Region —", "Region —"]);
    });

    it("never changes what counts as weak: the same counts, red cells and verdicts with Compare on", async () => {
      render(<WeakSubjects data={COMPARED} grade="all" onDownload={noDownload} />);
      await userEvent.click(within(compare()).getByRole("checkbox", { name: "All JNVs" }));

      expect(screen.getByRole("button", { name: "Weak again and again (1)" })).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByRole("button", { name: "All subjects (2)" })).toBeVisible();
      const table = screen.getByRole("table", { name: "Subjects weak again and again" });
      const physics = within(table).getByRole("row", { name: /Physics/ });
      for (const cell of within(physics).getAllByText("19%")) expect(cell).toHaveClass("text-danger");
      // All JNVs 25%: not red, not the subject's verdict.
      for (const line of within(physics).getAllByText(/^All JNVs /)) expect(line).not.toHaveClass("text-danger");
      expect(within(physics).getByText("Under 20% in Sep, Oct, Nov")).toBeVisible();
    });

    it("says Comparison not available yet when the figures could not be read", async () => {
      render(<WeakSubjects data={ROUNDING} grade="all" onDownload={noDownload} />);
      await userEvent.click(within(compare()).getByRole("checkbox", { name: "All JNVs" }));

      expect(screen.getByText("All JNVs: Comparison not available yet")).toBeVisible();
      expect(screen.queryByText(/^All JNVs \d/)).toBeNull();
    });
  });
});
