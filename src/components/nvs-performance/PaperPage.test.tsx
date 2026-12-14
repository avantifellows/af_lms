import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import PaperPage from "./PaperPage";
import type { NvsMonthResponse, NvsPerformancePaper, NvsPerformanceResponse } from "@/types/nvs-performance";

// A Paper's page (#553, PF-C2, PF-D1, PF-D2): header, sittings strip, tiles,
// one combined-reports card per session with a session key, and the chapter
// detail in its loading, failed and loaded states. Made-up students.
vi.mock("@/components/performance/CombinedReportPanel", () => ({
  default: ({ sessionId, program, grade }: { sessionId: string; program: string; grade: number }) => (
    <p>{`Combined reports ${sessionId} · ${program} · Grade ${grade}`}</p>
  ),
}));

const paper = (month: string, sessions: NvsPerformancePaper["sessions"]): NvsPerformancePaper => ({
  key: `${month}/G11 JEE`,
  month,
  seriesKey: "G11 JEE",
  seriesLabel: "Grade 11 · JEE",
  grade: 11,
  sessions,
  opensAt: null,
  closesAt: null,
  status: "results",
});

const OCT = paper("2026-10", [{ quizId: "q-oct", sessionId: "1", sessionKey: "key-oct", name: "NVS G11 JEE Oct" }]);
const NOV = paper("2026-11", [
  { quizId: "q-nov-a", sessionId: "2", sessionKey: "key-nov-a", name: "NVS G11 JEE Nov A" },
  // No session key: no combined-reports card.
  { quizId: "q-nov-b", sessionId: "3", sessionKey: null, name: "NVS G11 JEE Nov B" },
]);

const overall = { marks: 30, maxMarks: 100, correct: 3, attempted: 6, questions: 10, timeSpent: 600 };
const DATA: NvsPerformanceResponse = {
  papers: [OCT, NOV],
  enrolled: [],
  students: [],
  results: [
    { userId: "a", paperKey: NOV.key, quizId: "q-nov-a", submitted: true, overall, subjects: [] },
    { userId: "b", paperKey: NOV.key, quizId: "q-nov-a", submitted: true, overall, subjects: [] },
    { userId: "a", paperKey: OCT.key, quizId: "q-oct", submitted: true, overall, subjects: [] },
  ],
  region: null,
  comparisons: null,
  serverTime: "2026-11-30T08:30:00.000Z",
};

const DETAIL: NvsMonthResponse = { month: "2026-11", chapters: [], questions: [] };

function renderPage(props: Partial<React.ComponentProps<typeof PaperPage>> = {}) {
  const handlers = { onCompareChange: vi.fn(), onRetryDetail: vi.fn(), onPick: vi.fn(), onBack: vi.fn() };
  render(
    <PaperPage
      data={DATA}
      paperKey={NOV.key}
      schoolUdise="S1"
      schoolCode="14042"
      detail={null}
      detailStatus="loading"
      compare={new Set()}
      {...handlers}
      {...props}
    />,
  );
  return handlers;
}

describe("PaperPage", () => {
  it("shows the Paper's name, a strip of its sittings and its tiles", async () => {
    const user = userEvent.setup();
    const { onPick, onBack } = renderPage();

    expect(screen.getByRole("heading", { name: "Grade 11 · JEE" })).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Attempted" })).getByText("2")).toBeInTheDocument();

    const sittings = screen.getByRole("group", { name: "Sittings" });
    expect(within(sittings).getByRole("button", { name: "November" })).toHaveAttribute("aria-pressed", "true");
    await user.click(within(sittings).getByRole("button", { name: "October" }));
    expect(onPick).toHaveBeenCalledWith(OCT.key);

    await user.click(screen.getByRole("button", { name: "← Back to whole school" }));
    expect(onBack).toHaveBeenCalled();
  });

  it("offers Compare → Previous sitting, not Previous Month", () => {
    renderPage();

    const compare = screen.getByRole("group", { name: "Compare" });
    expect(within(compare).getByRole("checkbox", { name: "Previous sitting" })).not.toBeChecked();
    expect(within(compare).queryByRole("checkbox", { name: "Previous Month" })).not.toBeInTheDocument();
  });

  it("has one combined-reports card per session with a session key, for JNV NVS", () => {
    renderPage();

    expect(screen.getByRole("region", { name: "Combined student reports · NVS G11 JEE Nov A" })).toHaveTextContent(
      "Combined reports key-nov-a · JNV NVS · Grade 11",
    );
    expect(screen.queryByRole("region", { name: /NVS G11 JEE Nov B/ })).not.toBeInTheDocument();
  });

  it("says the chapters are loading until the month's detail arrives", () => {
    renderPage();

    expect(screen.getByText("Loading chapters and questions…")).toBeInTheDocument();
  });

  it("says when the detail can't be loaded, and asks for it again on Retry", async () => {
    const user = userEvent.setup();
    const { onRetryDetail } = renderPage({ detailStatus: "failed" });

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Couldn't load chapter results. Please try again.");
    await user.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(onRetryDetail).toHaveBeenCalled();
  });

  it("shows where marks were lost once the detail is loaded", () => {
    renderPage({ detail: DETAIL, detailStatus: "loaded" });

    expect(screen.queryByText("Loading chapters and questions…")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download for teachers" })).toBeInTheDocument();
  });

  it("gives the breakdown and the Students list their own keys (no duplicate-key warning)", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      renderPage({ detail: DETAIL, detailStatus: "loaded" });

      const keyWarnings = consoleError.mock.calls.filter((call) => String(call[0]).includes("same key"));
      expect(keyWarnings).toEqual([]);
    } finally {
      consoleError.mockRestore();
    }
  });
});
