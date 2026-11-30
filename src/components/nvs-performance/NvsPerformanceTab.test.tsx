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
  sessions: [{ quizId: `${month}-${label}`, sessionId: "1", sessionKey: `key-${month}-${label}`, name: `NVS G11 ${label} Test`, cmsTestId: null }],
  opensAt: null,
  closesAt: null,
  status,
});

const OCT = paper("2026-10", "JEE", "results");
const NOV = paper("2026-11", "JEE", "results");

const YEAR: NvsPerformanceResponse = {
  papers: [OCT, NOV],
  enrolled: [],
  students: [],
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
    render(<NvsPerformanceTab schoolUdise="S1" schoolCode="14042" />);

    await screen.findByRole("table", { name: "By paper" });
    expect(await within(jeeRow()).findByText("1 of 1")).toBeInTheDocument();
    expect(monthCalls("2026-11")).toBe(1);
  });

  it("keeps a loaded month for the tab's life", async () => {
    const user = userEvent.setup();
    render(<NvsPerformanceTab schoolUdise="S1" schoolCode="14042" />);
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
    render(<NvsPerformanceTab schoolUdise="S1" schoolCode="14042" />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't load chapter results. Please try again.");
    expect(within(jeeRow()).getByText("—", { selector: "td:nth-of-type(6)" })).toBeInTheDocument();

    failNovember = false;
    await user.click(within(alert).getByRole("button", { name: "Retry" }));

    expect(await within(jeeRow()).findByText("1 of 1")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
