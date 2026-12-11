import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import ExamDataTab from "./ExamDataTab";

// The Exam Data Tab (#613) with `fetch` stubbed: what it asks for and what it
// shows. Expected text is written by hand from the PRD and the response below.

const mockFetch = vi.fn();

const response = (exams: unknown[], today = "2026-12-10") => ({
  examYear: 2027,
  academicYear: "2026-2027",
  today,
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

/** The text of each item of a section's list, in order. */
const sectionItems = async (name: string) => {
  const section = await screen.findByRole("region", { name });
  return within(section)
    .getAllByRole("listitem")
    .map((item) => item.textContent);
};

describe("ExamDataTab", () => {
  it("opens on the overview with a To record card per In To record exam: open ones closing soonest first, then closed ones", async () => {
    // Seen on 12 Dec 2026, in list order.
    mockFetch.mockResolvedValue(
      ok(
        response(
          [
            exam({ id: 1, name: "JEE Mains Session 1", opensOn: "2026-11-01", closesOn: "2026-11-30", inToRecord: true }),
            exam({ id: 4, name: "MHT CET", opensOn: "2026-12-01", closesOn: "2026-12-20", inToRecord: true }),
            exam({ id: 5, name: "KCET", opensOn: "2026-12-01", closesOn: "2026-12-19", inToRecord: true }),
            exam({ id: 8, name: "NEET", examPreparingFor: "Medical", opensOn: "2026-12-01", closesOn: "2026-12-12", inToRecord: true }),
            exam({ id: 10, name: "CLAT", examPreparingFor: "CLAT", opensOn: "2026-11-10", closesOn: "2026-12-11", inToRecord: true }),
          ],
          "2026-12-12",
        ),
      ),
    );

    render(<ExamDataTab schoolUdise="24120100101" />);

    expect(await sectionItems("To record")).toEqual([
      "NEETOpens 1 Dec 2026 · Closes 12 Dec 2026Closes today",
      "KCETOpens 1 Dec 2026 · Closes 19 Dec 2026Closes in 7 days",
      "MHT CETOpens 1 Dec 2026 · Closes 20 Dec 2026Open · 8 days left",
      "CLATOpens 10 Nov 2026 · Closes 11 Dec 2026Registration closed · finish recording",
      "JEE Mains Session 1Opens 1 Nov 2026 · Closes 30 Nov 2026Registration closed · finish recording",
    ]);
    const tones = within(screen.getByRole("region", { name: "To record" }))
      .getAllByRole("listitem")
      .map((item) => item.getAttribute("data-tone"));
    expect(tones).toEqual(["red", "red", "green", "amber", "amber"]);
    expect(mockFetch).toHaveBeenCalledWith("/api/school/24120100101/exam-data");
    // No exam is picked on load.
    expect(screen.queryByText(/Recording for/)).not.toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("shows an Opening soon card per exam that opens in the future, opening soonest first, with nothing to click", async () => {
    mockFetch.mockResolvedValue(
      ok(
        response(
          [
            exam({ id: 2, name: "JEE Mains Session 2", opensOn: "2027-02-01", closesOn: "2027-02-25" }),
            exam({ id: 8, name: "NEET", examPreparingFor: "Medical", opensOn: "2026-12-13", closesOn: "2027-01-07" }),
            exam({ id: 9, name: "CA", examPreparingFor: "CA", opensOn: "2027-01-05", closesOn: "2027-01-20" }),
          ],
          "2026-12-12",
        ),
      ),
    );

    render(<ExamDataTab schoolUdise="24120100101" />);

    expect(await sectionItems("Opening soon")).toEqual([
      "NEETOpens 13 Dec 2026 · Closes 7 Jan 2027",
      "CAOpens 5 Jan 2027 · Closes 20 Jan 2027",
      "JEE Mains Session 2Opens 1 Feb 2027 · Closes 25 Feb 2027",
    ]);
    const section = screen.getByRole("region", { name: "Opening soon" });
    expect(within(section).getByText("You can record these once registration opens")).toBeInTheDocument();
    expect(within(section).queryByRole("button")).not.toBeInTheDocument();
    expect(within(section).queryByRole("link")).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "To record" })).not.toBeInTheDocument();
  });

  it("lists under Other exams each opened exam that is not In To record, with when it closes or closed", async () => {
    mockFetch.mockResolvedValue(
      ok(
        response(
          [
            // Switched off by an Admin while still open; closes today.
            exam({ id: 4, name: "MHT CET", opensOn: "2026-12-01", closesOn: "2026-12-12", inToRecord: false }),
            // Made visible after it opened, long closed.
            exam({ id: 6, name: "WBJEE", opensOn: "2026-10-01", closesOn: "2026-10-31", inToRecord: false }),
            // Closed yesterday.
            exam({ id: 8, name: "NEET", examPreparingFor: "Medical", opensOn: "2026-11-01", closesOn: "2026-12-11", inToRecord: false }),
            // Open into the new year.
            exam({ id: 12, name: "CUET", examPreparingFor: null, opensOn: "2026-12-12", closesOn: "2027-01-10", inToRecord: false }),
          ],
          "2026-12-12",
        ),
      ),
    );

    render(<ExamDataTab schoolUdise="24120100101" />);

    expect(await sectionItems("Other exams")).toEqual([
      "MHT CETcloses 12 Dec 2026 · you can still record or correct entries",
      "WBJEEclosed 31 Oct 2026 · you can still record or correct entries",
      "NEETclosed 11 Dec 2026 · you can still record or correct entries",
      "CUETcloses 10 Jan 2027 · you can still record or correct entries",
    ]);
    expect(screen.queryByRole("region", { name: "To record" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Opening soon" })).not.toBeInTheDocument();
  });

  it("names the exams missing either date in one Dates not announced yet line", async () => {
    mockFetch.mockResolvedValue(
      ok(
        response(
          [
            exam({ id: 3, name: "JEE Advanced", opensOn: "2026-12-01", closesOn: null }),
            exam({ id: 5, name: "KCET", opensOn: null, closesOn: "2027-02-01" }),
            exam({ id: 12, name: "CUET", examPreparingFor: null }),
          ],
          "2026-12-12",
        ),
      ),
    );

    render(<ExamDataTab schoolUdise="24120100101" />);

    const section = await screen.findByRole("region", { name: "Dates not announced yet" });
    expect(within(section).getByText("JEE Advanced, KCET, CUET")).toBeInTheDocument();
    expect(screen.getAllByRole("region")).toHaveLength(1);
  });

  it("shows every visible exam in exactly one of the four sections, in section order", async () => {
    mockFetch.mockResolvedValue(
      ok(
        response(
          [
            exam({ id: 1, name: "JEE Mains Session 1", opensOn: "2026-11-01", closesOn: "2026-11-30", inToRecord: true }),
            exam({ id: 2, name: "JEE Mains Session 2", opensOn: "2027-02-01", closesOn: "2027-02-25" }),
            exam({ id: 3, name: "JEE Advanced" }),
            exam({ id: 4, name: "MHT CET", opensOn: "2026-12-01", closesOn: "2026-12-31", inToRecord: true }),
            exam({ id: 6, name: "WBJEE", opensOn: "2026-10-01", closesOn: "2026-10-31", inToRecord: false }),
            exam({ id: 8, name: "NEET", examPreparingFor: "Medical", opensOn: "2026-12-05", closesOn: null }),
          ],
          "2026-12-12",
        ),
      ),
    );

    render(<ExamDataTab schoolUdise="24120100101" />);

    expect(await sectionItems("To record")).toEqual([
      "MHT CETOpens 1 Dec 2026 · Closes 31 Dec 2026Open · 19 days left",
      "JEE Mains Session 1Opens 1 Nov 2026 · Closes 30 Nov 2026Registration closed · finish recording",
    ]);
    expect(await sectionItems("Opening soon")).toEqual(["JEE Mains Session 2Opens 1 Feb 2027 · Closes 25 Feb 2027"]);
    expect(await sectionItems("Other exams")).toEqual(["WBJEEclosed 31 Oct 2026 · you can still record or correct entries"]);
    expect(
      within(screen.getByRole("region", { name: "Dates not announced yet" })).getByText("JEE Advanced, NEET"),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("heading").map((heading) => heading.textContent)).toEqual([
      "To record",
      "Opening soon",
      "Other exams",
      "Dates not announced yet",
    ]);
    // Each name is on screen once: no exam is in two sections.
    for (const name of ["JEE Mains Session 1", "JEE Mains Session 2", "MHT CET", "WBJEE"]) {
      expect(screen.getAllByText(name)).toHaveLength(1);
    }
    expect(screen.getAllByText(/JEE Advanced|NEET/)).toHaveLength(1);
  });

  it("shows a plain empty state when no NVS Exam is visible", async () => {
    mockFetch.mockResolvedValue(ok(response([])));

    render(<ExamDataTab schoolUdise="24120100101" />);

    expect(await screen.findByText("No NVS Exams to show yet.")).toBeInTheDocument();
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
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
    expect(screen.queryByRole("region")).not.toBeInTheDocument();

    await user.click(within(alert).getByRole("button", { name: "Retry" }));

    const section = await screen.findByRole("region", { name: "Dates not announced yet" });
    expect(within(section).getByText("NEET")).toBeInTheDocument();
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });
});
