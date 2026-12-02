import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import YearStudents from "./YearStudents";
import type { NvsPaperResult, NvsPerformancePaper, NvsPerformanceResponse } from "@/types/nvs-performance";

// Students over the year (#553, PF-H1–PF-H5): render details only.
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

// Subjects (PF-H3). Marks out of 50 per subject; columns newest first: Nov, Oct, Sep.
//   Asha Sep: Physics 0, Chemistry 0 (alone: class 0% each, not red); Oct not attempted; Nov: Physics −3 → "−6%", Chemistry 0 → "0%".
//   Bala Nov: Physics 30 → "60%", Chemistry 10 → "20%".
//   November class: Physics (−6 + 60) / 2 = 27%, Chemistry (0 + 20) / 2 = 10% → Asha red in both.
const withSubjects = (base: NvsPaperResult, subjects: [string, number][]): NvsPaperResult => ({
  ...base,
  subjects: subjects.map(([subject, marks]) => ({ subject, marks, maxMarks: 50, correct: null, attempted: null, questions: null, timeSpent: null })),
});
const SUBJECTS: YearData = {
  ...TWO,
  results: [
    withSubjects(result("A", SEP, 0), [["Physics", 0], ["Chemistry", 0]]),
    withSubjects(result("A", NOV, -3), [["Chemistry", 0], ["Physics", -3]]),
    withSubjects(result("B", NOV, 40), [["Physics", 30], ["Chemistry", 10]]),
  ],
};

const noDownload = async () => {};

const TABLE = "Students over the year";

/** A row's value cells, as text: Grade · Exam, Paper, Direction, Nov, Oct, Sep, Follow-up. */
const cellTexts = (row: HTMLElement) => within(row).getAllByRole("cell").map((cell) => cell.textContent);

describe("YearStudents", () => {
  it("opens on Struggling with its count, and a line defines it", () => {
    render(<YearStudents data={TWO} grade="all" onDownload={noDownload} onOpenReport={vi.fn()} />);

    expect(screen.getByRole("button", { name: "Struggling (1)" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Declining (0)" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Improving (0)" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "All students (2)" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText(/Struggling: Struggled \(scored 0 or less\) in at least 2 of the paper's last 3 sittings/)).toBeVisible();
    const table = screen.getByRole("table", { name: TABLE });
    expect(within(table).getAllByRole("row")).toHaveLength(2); // header + Asha
  });

  it("shows a score red when Struggled, \"—\" when held but not attempted, and blank before the student joined", async () => {
    render(<YearStudents data={TWO} grade="all" onDownload={noDownload} onOpenReport={vi.fn()} />);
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
      "Student report",
    ]);
    const asha = within(table).getByRole("row", { name: /Asha/ });
    const bala = within(table).getByRole("row", { name: /Bala/ });
    expect(cellTexts(asha)).toEqual(["Grade 12 · Engineering", "Grade 12 · JEE", "Not enough tests", "−3%", "—", "0%", "StrugglingStruggled in Sep, Nov", "Open report"]);
    expect(cellTexts(bala)).toEqual(["Grade 12 · Medical", "Grade 12 · JEE", "Not enough tests", "40%", "", "", "", "Open report"]);
    expect(within(asha).getByText("−3%")).toHaveClass("text-danger");
    expect(within(asha).getByText("0%")).toHaveClass("text-danger");
    expect(within(bala).getByText("40%")).not.toHaveClass("text-danger");
  });

  it("opens the Student report on the row's student and Paper Series", async () => {
    const onOpenReport = vi.fn();
    render(<YearStudents data={TWO} grade="all" onDownload={noDownload} onOpenReport={onOpenReport} />);
    await userEvent.click(screen.getByRole("button", { name: "All students (2)" }));

    const table = screen.getByRole("table", { name: TABLE });
    await userEvent.click(within(table).getByRole("button", { name: "Open report: Bala, Grade 12 · JEE" }));
    expect(onOpenReport).toHaveBeenCalledWith("B", "G12 JEE");
  });

  it("highlights Struggling rows", async () => {
    render(<YearStudents data={TWO} grade="all" onDownload={noDownload} onOpenReport={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "All students (2)" }));

    const table = screen.getByRole("table", { name: TABLE });
    expect(within(table).getByRole("row", { name: /Asha/ })).toHaveClass("bg-danger-bg");
    expect(within(table).getByRole("row", { name: /Bala/ })).not.toHaveClass("bg-danger-bg");
  });

  it("shows 25 rows, then every row after Show all", async () => {
    render(<YearStudents data={MANY} grade="all" onDownload={noDownload} onOpenReport={vi.fn()} />);

    const table = screen.getByRole("table", { name: TABLE });
    expect(within(table).getAllByRole("row")).toHaveLength(26); // header + 25
    await userEvent.click(screen.getByRole("button", { name: "Show all (30)" }));
    expect(within(table).getAllByRole("row")).toHaveLength(31);
    expect(screen.queryByRole("button", { name: /Show all/ })).toBeNull();
  });

  it("opens a student's name to that paper's subject rows, sitting by sitting, in place, red below the sitting's class average", async () => {
    render(<YearStudents data={SUBJECTS} grade="all" onDownload={noDownload} onOpenReport={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "All students (2)" }));
    const table = screen.getByRole("table", { name: TABLE });
    const rowNames = () => within(table).getAllByRole("row").slice(1).map((row) => within(row).getByRole("rowheader").textContent);
    expect(rowNames()).toEqual([expect.stringMatching(/^.?Asha/), expect.stringMatching(/^.?Bala/)]);

    const toggle = within(table).getByRole("button", { name: /^Asha/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(toggle);

    expect(toggle).toHaveAttribute("aria-expanded", "true");
    // Under Asha, before Bala: the order never changes.
    expect(rowNames()).toEqual([expect.stringMatching(/Asha/), "Physics", "Chemistry", expect.stringMatching(/Bala/)]);
    const physics = within(table).getByRole("row", { name: /^Physics/ });
    expect(cellTexts(physics)).toEqual(["", "", "", "−6%", "—", "0%", "", ""]);
    expect(within(physics).getByText("−6%")).toHaveClass("text-danger");
    expect(within(physics).getByText("0%")).not.toHaveClass("text-danger");
    const chemistry = within(table).getByRole("row", { name: /^Chemistry/ });
    expect(cellTexts(chemistry)).toEqual(["", "", "", "0%", "—", "0%", "", ""]);
    expect(within(chemistry).getAllByText("0%")[0]).toHaveClass("text-danger");

    await userEvent.click(toggle);
    expect(rowNames()).toEqual([expect.stringMatching(/Asha/), expect.stringMatching(/Bala/)]);
  });

  it("downloads Students and Students + subjects of every row on screen, not only the first 25", async () => {
    const onDownload = vi.fn(async () => {});
    render(<YearStudents data={MANY} grade="all" onDownload={onDownload} onOpenReport={vi.fn()} />);

    expect(screen.getByText("Students · Students + subjects")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Download students" }));

    expect(onDownload).toHaveBeenCalledTimes(1);
    const [sheets, viewName] = onDownload.mock.calls[0] as unknown as [{ name: string; rows: unknown[][] }[], string];
    expect(viewName).toBe("Struggling");
    expect(sheets.map((sheet) => sheet.name)).toEqual(["Students", "Students + subjects"]);
    expect(sheets[0].rows).toHaveLength(30);
    expect(sheets[0].rows[0][0]).toBe("Student U01");
  });

  it("says so beside the button when the file can't be made", async () => {
    render(<YearStudents data={TWO} grade="all" onDownload={() => Promise.reject(new Error("no"))} onOpenReport={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "Download students" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't download this list. Please try again.");
  });
});
