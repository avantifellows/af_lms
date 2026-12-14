import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import NvsPerformanceTab from "./NvsPerformanceTab";
import type { NvsMonthResponse, NvsPaperStatus, NvsPerformancePaper, NvsPerformanceResponse } from "@/types/nvs-performance";

// The NVS Performance tab's month detail (#553): loaded when first needed,
// then kept for the tab's life. Made-up students; figures worked by hand.
const mockFetch = vi.fn();

const paper = (month: string, label: string, status: NvsPaperStatus): NvsPerformancePaper => ({
  key: `${month}/G11 ${label}`,
  month,
  seriesKey: `G11 ${label}`,
  seriesLabel: `Grade 11 · ${label}`,
  grade: 11,
  sessions: [{ quizId: `${month}-${label}`, sessionId: "1", sessionKey: `key-${month}-${label}`, name: `NVS G11 ${label} Test` }],
  opensAt: null,
  closesAt: null,
  status,
});

const OCT = paper("2026-10", "JEE", "results");
const NOV = paper("2026-11", "JEE", "results");

const YEAR: NvsPerformanceResponse = {
  papers: [OCT, NOV],
  enrolled: [],
  students: [{ userId: "a", name: "Asha", studentId: "S-1", grade: 11, examPreparingFor: null }],
  results: [
    { userId: "a", paperKey: OCT.key, quizId: "q", submitted: true, overall: { marks: 10, maxMarks: 100, correct: 1, attempted: 2, questions: 4, timeSpent: 60 }, subjects: [] },
    { userId: "a", paperKey: NOV.key, quizId: "q", submitted: true, overall: { marks: 10, maxMarks: 100, correct: 1, attempted: 2, questions: 4, timeSpent: 60 }, subjects: [] },
  ],
  region: null,
  comparisons: null,
  serverTime: "2026-11-30T08:30:00.000Z",
};

// November: one chapter at 1 of 10 = 10% → "1 of 1" to focus on.
const NOV_DETAIL: NvsMonthResponse = {
  month: "2026-11",
  chapters: [
    {
      userId: "a",
      paperKey: NOV.key,
      subject: "Physics",
      chapter: "Optics",
      marks: 1,
      maxMarks: 10,
      correct: null,
      attempted: null,
      questions: null,
      timeSpent: null,
      chapterOrder: 1,
      priority: { engineering: null, medical: null },
    },
  ],
  questions: [],
};

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const failed = () => ({ ok: false, status: 500, json: async () => ({ error: "Failed to load NVS Performance" }) });
const monthCalls = (month: string) =>
  mockFetch.mock.calls.filter(([url]) => String(url) === `/api/school/S1/nvs-performance/months/${month}`).length;

let failNovember: boolean;

beforeEach(() => {
  failNovember = false;
  mockFetch.mockReset();
  mockFetch.mockImplementation(async (url: string) => {
    if (url === "/api/school/S1/nvs-performance") return ok(YEAR);
    if (url.endsWith("/months/2026-11")) return failNovember ? failed() : ok(NOV_DETAIL);
    return ok({ month: url.slice(-7), chapters: [], questions: [] });
  });
  vi.stubGlobal("fetch", mockFetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const jeeRow = () => within(screen.getByRole("table", { name: "By paper" })).getByRole("rowheader", { name: "Grade 11 · JEE" }).closest("tr")!;

describe("NvsPerformanceTab — month detail", () => {
  it("loads the open month's detail for By paper's chapter counts", async () => {
    render(<NvsPerformanceTab schoolUdise="S1" schoolCode="14042" schoolName="JNV Test School" />);

    await screen.findByRole("table", { name: "By paper" });
    expect(await within(jeeRow()).findByText("1 of 1")).toBeInTheDocument();
    expect(monthCalls("2026-11")).toBe(1);
  });

  it("keeps a loaded month for the tab's life", async () => {
    const user = userEvent.setup();
    render(<NvsPerformanceTab schoolUdise="S1" schoolCode="14042" schoolName="JNV Test School" />);
    await within(await screen.findByRole("table", { name: "By paper" })).findByText("1 of 1");
    const period = screen.getByRole("group", { name: "Period" });

    await user.click(within(period).getByRole("button", { name: "October" }));
    await user.click(within(period).getByRole("button", { name: "November" }));

    expect(await within(jeeRow()).findByText("1 of 1")).toBeInTheDocument();
    expect(monthCalls("2026-11")).toBe(1);
    expect(monthCalls("2026-10")).toBe(1);
  });

  it("says when the detail can't be loaded, and loads it again on Retry", async () => {
    const user = userEvent.setup();
    failNovember = true;
    render(<NvsPerformanceTab schoolUdise="S1" schoolCode="14042" schoolName="JNV Test School" />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't load chapter results. Please try again.");
    // Distinct from "—", which means the Paper has no chapter level (#553 browser check 7).
    expect(within(jeeRow()).getByText("Couldn't load", { selector: "td:nth-of-type(6)" })).toBeInTheDocument();
    // The Students list's download says why it's off (Asha didn't struggle: she is on All students).
    await user.click(screen.getByRole("button", { name: /^All students/ }));
    expect(screen.getByRole("button", { name: "Download students" })).toBeDisabled();
    expect(screen.getByText("Couldn't load chapter details.")).toBeInTheDocument();

    failNovember = false;
    await user.click(within(alert).getByRole("button", { name: "Retry" }));

    expect(await within(jeeRow()).findByText("1 of 1")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download students" })).toBeEnabled();
    expect(screen.queryByText("Couldn't load chapter details.")).not.toBeInTheDocument();
  });
});

describe("NvsPerformanceTab — a Paper that closed with no result anywhere", () => {
  it("is omitted from By paper altogether and never puts its month on the strip", async () => {
    const closed = { ...paper("2026-11", "NDA", "closed_no_results"), closesAt: "2026-11-10T18:25:00.000Z" };
    const december = paper("2026-12", "JEE", "closed_no_results");
    mockFetch.mockImplementation(async (url: string) => {
      if (url === "/api/school/S1/nvs-performance") return ok({ ...YEAR, papers: [OCT, NOV, closed, december] });
      return ok({ month: url.slice(-7), chapters: [], questions: [] });
    });
    render(<NvsPerformanceTab schoolUdise="S1" schoolCode="14042" schoolName="JNV Test School" />);

    const table = await screen.findByRole("table", { name: "By paper" });
    const period = screen.getByRole("group", { name: "Period" });
    expect(within(period).getByRole("button", { name: "November" })).toHaveAttribute("aria-pressed", "true");
    expect(within(period).queryByRole("button", { name: "December" })).not.toBeInTheDocument();
    expect(within(table).queryByRole("rowheader", { name: "Grade 11 · NDA" })).not.toBeInTheDocument();
  });
});

describe("NvsPerformanceTab — views", () => {
  it("opens a Paper's page from By paper, with its month's detail, and goes back", async () => {
    const user = userEvent.setup();
    render(<NvsPerformanceTab schoolUdise="S1" schoolCode="14042" schoolName="JNV Test School" />);
    await within(await screen.findByRole("table", { name: "By paper" })).findByText("1 of 1");

    await user.click(within(jeeRow()).getByRole("button", { name: "Open Grade 11 · JEE" }));

    expect(screen.getByRole("heading", { name: "Grade 11 · JEE" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Download for teachers" })).toBeInTheDocument();
    // Compare's Previous is the Paper's previous sitting here, the previous month on the whole school.
    expect(screen.getByRole("checkbox", { name: "Previous sitting" })).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "Previous Month" })).not.toBeInTheDocument();
    expect(monthCalls("2026-11")).toBe(1);

    await user.click(screen.getByRole("button", { name: "← Back to whole school" }));
    expect(screen.getByRole("table", { name: "By paper" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Previous Month" })).toBeInTheDocument();
  });

  it("scrolls the Paper view into view when opened, and restores scroll position on Back", async () => {
    const user = userEvent.setup();
    const originalScrollIntoView = Element.prototype.scrollIntoView;
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    const raf = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      cb(0);
      return 0;
    });
    const originalScrollY = Object.getOwnPropertyDescriptor(window, "scrollY");
    Object.defineProperty(window, "scrollY", { value: 420, configurable: true });

    try {
      render(<NvsPerformanceTab schoolUdise="S1" schoolCode="14042" schoolName="JNV Test School" />);
      await within(await screen.findByRole("table", { name: "By paper" })).findByText("1 of 1");

      await user.click(within(jeeRow()).getByRole("button", { name: "Open Grade 11 · JEE" }));
      expect(scrollIntoView).toHaveBeenCalledWith({ block: "start" });

      await user.click(screen.getByRole("button", { name: "← Back to whole school" }));
      expect(scrollTo).toHaveBeenCalledWith({ top: 420 });
    } finally {
      Element.prototype.scrollIntoView = originalScrollIntoView;
      if (originalScrollY) Object.defineProperty(window, "scrollY", originalScrollY);
      else Object.defineProperty(window, "scrollY", { value: 0, configurable: true });
      scrollTo.mockRestore();
      raf.mockRestore();
    }
  });

  it("preserves MonthView Students tab and search input across opening a Paper and going back", async () => {
    const user = userEvent.setup();
    render(<NvsPerformanceTab schoolUdise="S1" schoolCode="14042" schoolName="JNV Test School" />);
    await within(await screen.findByRole("table", { name: "By paper" })).findByText("1 of 1");

    const allStudentsBtn = screen.getByRole("button", { name: /^All students/ });
    await user.click(allStudentsBtn);
    expect(allStudentsBtn).toHaveAttribute("aria-pressed", "true");

    const searchInput = screen.getByRole("searchbox", { name: "Search name or student ID" });
    await user.type(searchInput, "Asha");
    expect(searchInput).toHaveValue("Asha");

    await user.click(within(jeeRow()).getByRole("button", { name: "Open Grade 11 · JEE" }));
    expect(screen.getByRole("heading", { name: "Grade 11 · JEE" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Period" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "← Back to whole school" }));
    expect(screen.getByRole("button", { name: /^All students/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("searchbox", { name: "Search name or student ID" })).toHaveValue("Asha");
  });

  it("opens a student's report from All year, and goes back to the year", async () => {
    const user = userEvent.setup();
    render(<NvsPerformanceTab schoolUdise="S1" schoolCode="14042" schoolName="JNV Test School" />);
    await screen.findByRole("table", { name: "By paper" });

    await user.click(within(screen.getByRole("group", { name: "Period" })).getByRole("button", { name: "All year" }));
    const list = screen.getByRole("region", { name: "Students over the year" });
    await user.click(within(list).getByRole("button", { name: /^All students/ }));
    await user.click(within(list).getAllByRole("button", { name: "Open report: Asha, Grade 11 · JEE" })[0]);

    expect(screen.getByRole("heading", { name: "Asha" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Period" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "← Back to All year" }));
    expect(screen.queryByRole("heading", { name: "Asha" })).not.toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Period" })).getByRole("button", { name: "All year" })).toHaveAttribute("aria-pressed", "true");
  });
});
