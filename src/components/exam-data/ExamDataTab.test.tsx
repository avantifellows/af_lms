import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import ExamDataTab from "./ExamDataTab";

// The Exam Data Tab (#613) with `fetch` stubbed: what it asks for and what it
// shows. Expected text is written by hand from the PRD and the response below.

const mockFetch = vi.fn();

const response = (exams: unknown[]) => ({
  examYear: 2027,
  academicYear: "2026-2027",
  today: "2026-12-10",
  canEdit: true,
  exams,
});

const exam = (overrides: Record<string, unknown>) => ({
  id: 1,
  name: "JEE Mains Session 1",
  examPreparingFor: "Engineering",
  opensOn: null,
  closesOn: null,
  inToRecord: false,
  ...overrides,
});

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const failed = (status: number) => ({ ok: false, status, json: async () => ({ error: "Failed to load Exam Data" }) });

beforeEach(() => {
  mockFetch.mockReset();
  vi.stubGlobal("fetch", mockFetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ExamDataTab", () => {
  it("loads the School's Exam Data and lists the NVS Exams by name with their registration dates", async () => {
    mockFetch.mockResolvedValue(
      ok(
        response([
          exam({ id: 1, name: "JEE Mains Session 1", opensOn: "2026-11-01", closesOn: "2026-11-30", inToRecord: true }),
          exam({ id: 3, name: "NEET", examPreparingFor: "Medical", opensOn: "2026-12-10", closesOn: "2027-01-07", inToRecord: true }),
        ]),
      ),
    );

    render(<ExamDataTab schoolUdise="24120100101" />);

    const list = await screen.findByRole("list", { name: "NVS Exams" });
    const items = within(list).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "JEE Mains Session 1Opens 1 Nov 2026 · Closes 30 Nov 2026",
      "NEETOpens 10 Dec 2026 · Closes 7 Jan 2027",
    ]);
    expect(mockFetch).toHaveBeenCalledWith("/api/school/24120100101/exam-data");
  });

  it("says when an exam's dates are not set, and which one is missing when only one is", async () => {
    mockFetch.mockResolvedValue(
      ok(
        response([
          exam({ id: 7, name: "JEE Advanced", opensOn: "2026-12-01", closesOn: null }),
          exam({ id: 8, name: "KCET", opensOn: null, closesOn: "2027-02-01" }),
          exam({ id: 4, name: "CUET", examPreparingFor: null }),
        ]),
      ),
    );

    render(<ExamDataTab schoolUdise="24120100101" />);

    const list = await screen.findByRole("list", { name: "NVS Exams" });
    expect(within(list).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "JEE AdvancedOpens 1 Dec 2026 · Closes not set",
      "KCETOpens not set · Closes 1 Feb 2027",
      "CUETDates not set",
    ]);
  });

  it("shows a plain empty state when no NVS Exam is visible", async () => {
    mockFetch.mockResolvedValue(ok(response([])));

    render(<ExamDataTab schoolUdise="24120100101" />);

    expect(await screen.findByText("No NVS Exams to show yet.")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "NVS Exams" })).not.toBeInTheDocument();
  });

  it.each([
    ["an error status", () => mockFetch.mockResolvedValueOnce(failed(500))],
    ["a network failure", () => mockFetch.mockRejectedValueOnce(new TypeError("Failed to fetch"))],
  ])("shows an error with Retry after %s, and Retry loads again", async (_label, fail) => {
    fail();
    mockFetch.mockResolvedValueOnce(ok(response([exam({ id: 3, name: "NEET" })])));
    const user = userEvent.setup();

    render(<ExamDataTab schoolUdise="24120100101" />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't load Exam Data. Please try again.");
    expect(screen.queryByRole("list", { name: "NVS Exams" })).not.toBeInTheDocument();

    await user.click(within(alert).getByRole("button", { name: "Retry" }));

    const list = await screen.findByRole("list", { name: "NVS Exams" });
    expect(within(list).getByText("NEET")).toBeInTheDocument();
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });
});
