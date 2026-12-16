import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { stubJsonFetch } from "./__test-utils__/json-fetch";
import StudentSupport from "./StudentSupport";

vi.mock("./ScoreJourney", () => ({
  default: ({ onOpenStudent }: { onOpenStudent: (uid: string) => void }) => (
    <div>
      <p>Score journey table</p>
      <button type="button" onClick={() => onOpenStudent("7")}>Open student</button>
    </div>
  ),
}));
vi.mock("./CumulativeReportCard", () => ({ default: () => <p>Cumulative report card</p> }));
vi.mock("./StudentReport", () => ({
  default: ({ uid, onBack }: { uid: string; onBack: () => void }) => (
    <div>
      <p>Report for {uid}</p>
      <button type="button" onClick={onBack}>Back</button>
    </div>
  ),
}));

async function openHelp() {
  render(<StudentSupport schoolUdise="70705" grade={12} program="JNV CoE" />);
  expect(screen.getByText("Score journey table")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "How these numbers are worked out" }));
}

/** Renders the Score journey and opens student 7's report. */
async function openReport() {
  const view = render(<StudentSupport schoolUdise="70705" grade={12} program="JNV CoE" />);
  await userEvent.click(screen.getByRole("button", { name: "Open student" }));
  expect(screen.getByText("Report for 7")).toBeInTheDocument();
  return view.rerender;
}

describe("StudentSupport help", () => {
  it.each([
    ["the stream default", /one with no stream recorded is read as engineering/],
    ["who the rank is among", /including students who have since left/],
    ["Latest AL", /newest full test that has one, retests skipped/],
    ["questions to next AL", /the marks on that latest test need to reach the cutoff/],
    ["the score graph", /direction over the last 5 tests/],
    ["retests", /a test the student sits again under the same name/],
    ["Predicted for medical students", /blank for every\s+medical \(NEET\) student/],
    ["Predicted where grade-10 marks are missing", /every\s+engineering student in several physical-centre programs/],
    ["the change in score %", /change in score % \(percentage points\) since their previous test of the same exam/],
    ["which tests are listed", /at least 20% of the students/],
  ])("explains %s", async (_, text) => {
    await openHelp();
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it("drops the old rules", async () => {
    await openHelp();
    expect(screen.queryByText(/median of the last 3/)).not.toBeInTheDocument();
    expect(screen.queryByText(/predictions will come later/)).not.toBeInTheDocument();
  });
});

describe("StudentSupport cumulative report card", () => {
  it("sits above the Score journey heading, and is hidden while a student's report is open", async () => {
    await openReport();
    const card = screen.getByText("Cumulative report card");
    expect(card).not.toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(card).toBeVisible();
    const heading = screen.getByRole("heading", { name: "Score journey" });
    expect(card.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("StudentSupport report", () => {
  it("goes back to the Score journey when the grade or program changes with a report open", async () => {
    const rerender = await openReport();
    rerender(<StudentSupport schoolUdise="70705" grade={11} program="JNV CoE" />);
    expect(screen.queryByText(/Report for/)).not.toBeInTheDocument();
    expect(screen.getByText("Score journey table")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Open student" }));
    rerender(<StudentSupport schoolUdise="70705" grade={11} program="Punjab CoE" />);
    expect(screen.getByText("Score journey table")).toBeInTheDocument();
  });

  it("opens the report at its top and returns to the same place in the Score journey", async () => {
    const scrollTo = vi.fn();
    vi.stubGlobal("scrollTo", scrollTo);
    render(<StudentSupport schoolUdise="70705" grade={12} program="JNV CoE" />);
    // Loading the view doesn't move the page.
    expect(scrollTo).not.toHaveBeenCalled();
    // Scrolled 900px down the list: the report opens at the very top of the page.
    Object.defineProperty(window, "scrollY", { configurable: true, value: 900 });
    await userEvent.click(screen.getByRole("button", { name: "Open student" }));
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 0 });
    // The Score journey stays mounted, hidden, under the report.
    expect(screen.getByText("Score journey table")).not.toBeVisible();

    Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 900 });
    expect(screen.getByText("Score journey table")).toBeVisible();
    vi.unstubAllGlobals();
  });

  it("shows the AL score table, next to the help, with each category's marks per level", async () => {
    const fetchMock = stubJsonFetch(() => ({
      ok: true,
      body: {
        cutoffs: [
          { year: "2026-2027", stream: "engineering", category: "SC", level: "M1", marks: 88 },
          { year: "2026-2027", stream: "engineering", category: "SC", level: "M2", marks: 40 },
          { year: "2026-2027", stream: "engineering", category: "Gen", level: "M1", marks: 129 },
          { year: "2026-2027", stream: "engineering", category: "Gen", level: "M2", marks: 99 },
          { year: "2025-2026", stream: "medical", category: "Gen", level: "B1", marks: 550 },
          { year: "2025-2026", stream: "medical", category: "Gen", level: "B2", marks: 300 },
        ],
      },
    }));
    render(<StudentSupport schoolUdise="70705" grade={12} program="JNV CoE" />);
    await userEvent.click(screen.getByRole("button", { name: "AL score table" }));
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/quiz-analytics/70705/student-support/cutoffs?grade=12&program=JNV+CoE",
      expect.anything()
    );
    const [jee, neet] = await screen.findAllByRole("table");
    const rows = within(jee).getAllByRole("row").slice(1).map((r) => r.textContent);
    expect(rows).toEqual(["Gen129+99–128below 99", "SC88+40–87below 40"]);
    expect(screen.getByText(/marks out of 300 · 2026-2027 cutoffs/)).toBeInTheDocument();
    expect(within(neet).getAllByRole("row")[1]).toHaveTextContent("Gen550+300–549below 300");
    expect(screen.getByText(/marks out of 720 · 2025-2026 cutoffs/)).toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it("folds PwD categories into one All PwD row when their cutoffs match, and keeps them apart when not", async () => {
    const pwd = (category: string, m1: number, m2: number, stream = "engineering", levels = ["M1", "M2"]) => [
      { year: "2026-2027", stream, category, level: levels[0], marks: m1 },
      { year: "2026-2027", stream, category, level: levels[1], marks: m2 },
    ];
    stubJsonFetch(() => ({
      ok: true,
      body: {
        cutoffs: [
          ...pwd("Gen", 129, 99),
          ...pwd("PWD-Gen", 20, 10),
          ...pwd("PWD-SC", 20, 10),
          ...pwd("PWD-ST", 20, 10),
          ...pwd("PWD-Gen", 300, 150, "medical", ["B1", "B2"]),
          ...pwd("PWD-SC", 250, 150, "medical", ["B1", "B2"]),
        ],
      },
    }));
    render(<StudentSupport schoolUdise="70705" grade={12} program="JNV CoE" />);
    await userEvent.click(screen.getByRole("button", { name: "AL score table" }));
    const [jee, neet] = await screen.findAllByRole("table");
    const names = (t: HTMLElement) => within(t).getAllByRole("row").slice(1).map((r) => r.firstElementChild!.textContent);
    expect(names(jee)).toEqual(["Gen", "All PwD"]);
    expect(within(jee).getAllByRole("row")[2]).toHaveTextContent("All PwD20+10–19below 10");
    expect(names(neet)).toEqual(["PWD-Gen", "PWD-SC"]);
    vi.unstubAllGlobals();
  });

  it("keeps the report open when only the stream or test grade changes", async () => {
    const rerender = await openReport();
    rerender(<StudentSupport schoolUdise="70705" grade={12} program="JNV CoE" stream="medical" testGrade={11} />);
    expect(screen.getByText("Report for 7")).toBeInTheDocument();
  });
});
