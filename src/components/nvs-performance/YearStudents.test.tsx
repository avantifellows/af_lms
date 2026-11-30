import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import YearStudents from "./YearStudents";
import type { NvsPaperResult, NvsPerformancePaper, NvsPerformanceResponse } from "@/types/nvs-performance";

// Students over the year (#553, PF-H1, PF-H2, PF-H4): render details only.
// Results are made up; every figure is worked out by hand beside it.

const paper = (month: string): NvsPerformancePaper => ({
  key: `${month}/G12 JEE`,
  month,
  seriesKey: "G12 JEE",
  seriesLabel: "Grade 12 · JEE",
  grade: 12,
  sessions: [{ quizId: `${month}-JEE`, sessionId: "1", sessionKey: "k", name: "JEE", cmsTestId: null }],
  opensAt: null,
  closesAt: null,
  status: "results",
});

const SEP = paper("2026-09");
const OCT = paper("2026-10");
const NOV = paper("2026-11");

const result = (userId: string, p: NvsPerformancePaper, marks: number): NvsPaperResult => ({
  userId,
  paperKey: p.key,
  quizId: p.key,
  submitted: true,
  overall: { marks, maxMarks: 100, correct: null, attempted: null, questions: null, timeSpent: null },
  subjects: [],
});

type YearData = Pick<NvsPerformanceResponse, "papers" | "results" | "students" | "enrolled">;

// Grade 12 JEE, September to November (columns newest first: Nov, Oct, Sep).
//   Asha (enrolled Sep–Nov): Sep 0 → "0%" red; Oct not attempted → "—"; Nov −3 → "−3%" red.
//        Struggled in Sep and Nov: 2 of 3 → Struggling.
//   Bala (joined in November): Sep, Oct blank (before joining); Nov 40 → "40%".
const TWO: YearData = {
  papers: [SEP, OCT, NOV],
  students: [
    { userId: "A", name: "Asha", studentId: "S-A", grade: 12, examPreparingFor: "Engineering" },
    { userId: "B", name: "Bala", studentId: "S-B", grade: 12, examPreparingFor: "Medical" },
  ],
  enrolled: [
    { month: "2026-09", grade: 12, userIds: ["A"] },
    { month: "2026-10", grade: 12, userIds: ["A"] },
    { month: "2026-11", grade: 12, userIds: ["A", "B"] },
  ],
  results: [result("A", SEP, 0), result("A", NOV, -3), result("B", NOV, 40)],
};

// Thirty students who each Struggled in all three sittings: 30 Struggling rows.
const IDS = Array.from({ length: 30 }, (_, index) => `U${String(index + 1).padStart(2, "0")}`);
const MANY: YearData = {
  papers: [SEP, OCT, NOV],
  students: IDS.map((userId) => ({ userId, name: `Student ${userId}`, studentId: userId, grade: 12, examPreparingFor: null })),
  enrolled: [],
  results: IDS.flatMap((userId) => [SEP, OCT, NOV].map((p) => result(userId, p, 0))),
};

const TABLE = "Students over the year";

/** A row's value cells, as text: Grade · Exam, Paper, Direction, Nov, Oct, Sep, Follow-up. */
const cellTexts = (row: HTMLElement) => within(row).getAllByRole("cell").map((cell) => cell.textContent);

describe("YearStudents", () => {
  it("opens on Struggling with its count, and a line defines it", () => {
    render(<YearStudents data={TWO} grade="all" />);

    expect(screen.getByRole("button", { name: "Struggling (1)" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Declining (0)" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Improving (0)" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "All students (2)" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText(/Struggling: Struggled \(scored 0 or less\) in at least 2 of the paper's last 3 sittings/)).toBeVisible();
    const table = screen.getByRole("table", { name: TABLE });
    expect(within(table).getAllByRole("row")).toHaveLength(2); // header + Asha
  });

  it("shows a score red when Struggled, \"—\" when held but not attempted, and blank before the student joined", async () => {
    render(<YearStudents data={TWO} grade="all" />);
    await userEvent.click(screen.getByRole("button", { name: "All students (2)" }));

    const table = screen.getByRole("table", { name: TABLE });
    expect(within(table).getAllByRole("columnheader").map((header) => header.textContent)).toEqual([
      "Student",
      "Grade · Exam",
      "Paper",
      "Direction",
      "Nov",
      "Oct",
      "Sep",
      "Follow-up",
    ]);
    const asha = within(table).getByRole("row", { name: /Asha/ });
    const bala = within(table).getByRole("row", { name: /Bala/ });
    expect(cellTexts(asha)).toEqual(["Grade 12 · Engineering", "Grade 12 · JEE", "Not enough tests", "−3%", "—", "0%", "StrugglingStruggled in Sep, Nov"]);
    expect(cellTexts(bala)).toEqual(["Grade 12 · Medical", "Grade 12 · JEE", "Not enough tests", "40%", "", "", ""]);
    expect(within(asha).getByText("−3%")).toHaveClass("text-danger");
    expect(within(asha).getByText("0%")).toHaveClass("text-danger");
    expect(within(bala).getByText("40%")).not.toHaveClass("text-danger");
  });

  it("highlights Struggling rows", async () => {
    render(<YearStudents data={TWO} grade="all" />);
    await userEvent.click(screen.getByRole("button", { name: "All students (2)" }));

    const table = screen.getByRole("table", { name: TABLE });
    expect(within(table).getByRole("row", { name: /Asha/ })).toHaveClass("bg-danger-bg");
    expect(within(table).getByRole("row", { name: /Bala/ })).not.toHaveClass("bg-danger-bg");
  });

  it("shows 25 rows, then every row after Show all", async () => {
    render(<YearStudents data={MANY} grade="all" />);

    const table = screen.getByRole("table", { name: TABLE });
    expect(within(table).getAllByRole("row")).toHaveLength(26); // header + 25
    await userEvent.click(screen.getByRole("button", { name: "Show all (30)" }));
    expect(within(table).getAllByRole("row")).toHaveLength(31);
    expect(screen.queryByRole("button", { name: /Show all/ })).toBeNull();
  });
});
