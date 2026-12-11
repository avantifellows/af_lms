import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import ExamDataTab from "./ExamDataTab";

// The Exam Data Tab (#613) with `fetch` stubbed: what it asks for and what it
// shows. Expected text is written by hand from the PRD and the response below.

const mockFetch = vi.fn();

const response = (
  exams: unknown[],
  today = "2026-12-10",
  { students = [], canEdit = true }: { students?: unknown[]; canEdit?: boolean } = {},
) => ({
  examYear: 2027,
  academicYear: "2026-2027",
  today,
  canEdit,
  exams,
  students,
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

let nextStudentId = 100;

/** A listed Student as the read API sends it; `applications` is keyed by NVS Exam id. */
const student = (overrides: Record<string, unknown> = {}) => ({
  id: ++nextStudentId,
  name: "Asha Patel",
  studentId: null,
  apaarId: null,
  category: null,
  gender: null,
  examPreparingFor: null,
  applications: {},
  sharedNumbers: {},
  ...overrides,
});

const applied = (applicationNumber: string | null = "APP-1") => ({ status: "applied", applicationNumber, reason: null });
const notApplied = (reason: string | null = null) => ({ status: "not_applied", applicationNumber: null, reason });

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const failed = (status: number) => ({ ok: false, status, json: async () => ({ error: "Failed to load Exam Data" }) });

beforeEach(() => {
  mockFetch.mockReset();
  vi.stubGlobal("fetch", mockFetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Each To record card's name, dates and state line, in order: its text before the recording progress. */
const toRecordCardHeads = async () => (await sectionItems("To record")).map((text) => text?.split(/\d+ of \d+ recorded/)[0]);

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

    expect(await toRecordCardHeads()).toEqual([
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

    expect(await toRecordCardHeads()).toEqual([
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

  // Seven listed Students seen on 12 Dec 2026. NEET (NVS Exam 8): Applied by
  // 3, Not applied by 2, Not recorded for 2. KCET (5): Applied by 1 only.
  const sevenStudents = () => [
    student({ name: "Asha Patel", examPreparingFor: "Engineering", applications: { 8: applied("NEET-1"), 5: applied("KCET-1") } }),
    student({ name: "Bhavin Shah", examPreparingFor: "Engineering", applications: { 8: notApplied("Chose engineering") } }),
    student({ name: "Chirag Dave", examPreparingFor: "Engineering" }),
    student({ name: "Diya Mehta", examPreparingFor: "Medical", applications: { 8: applied("NEET-4") } }),
    student({ name: "Esha Rao", examPreparingFor: "Medical", applications: { 8: applied("NEET-5") } }),
    student({ name: "Farhan Khan", applications: { 8: notApplied() } }),
    student({ name: "Gita Nair", examPreparingFor: "CLAT" }),
  ];
  const twoToRecord = () => [
    exam({ id: 5, name: "KCET", opensOn: "2026-12-01", closesOn: "2026-12-31", inToRecord: true }),
    exam({ id: 8, name: "NEET", examPreparingFor: "Medical", opensOn: "2026-12-01", closesOn: "2026-12-20", inToRecord: true }),
  ];

  it("shows recording progress on each To record card: x of y recorded, a bar and a legend with the three counts", async () => {
    mockFetch.mockResolvedValue(ok(response(twoToRecord(), "2026-12-12", { students: sevenStudents() })));

    render(<ExamDataTab schoolUdise="24120100101" />);

    const cards = within(await screen.findByRole("region", { name: "To record" })).getAllByRole("listitem");
    const [neet, kcet] = cards;
    expect(within(neet).getByText("5 of 7 recorded")).toBeInTheDocument();
    expect(within(neet).getByRole("img", { name: "NEET: 3 applied, 2 not applied, 2 not recorded, of 7" })).toBeInTheDocument();
    expect(within(neet).getAllByRole("definition").map((count) => count.textContent)).toEqual(["3", "2", "2"]);
    expect(within(neet).getAllByRole("term").map((term) => term.textContent)).toEqual(["Applied", "Not applied", "Not recorded"]);
    expect(within(kcet).getByText("1 of 7 recorded")).toBeInTheDocument();
    expect(within(kcet).getByRole("img", { name: "KCET: 1 applied, 0 not applied, 6 not recorded, of 7" })).toBeInTheDocument();
    expect(within(kcet).getAllByRole("definition").map((count) => count.textContent)).toEqual(["1", "0", "6"]);
    // Not recorded is the count in red.
    expect(within(neet).getByText("Not recorded").closest("div")).toHaveClass("text-danger");
    expect(within(neet).getByText("Applied").closest("div")).not.toHaveClass("text-danger");
  });

  it.each([
    ["an account that can edit", true, ["Record for NEET", "Record for KCET"]],
    ["a view-only account", false, ["View NEET", "View KCET"]],
  ])("words each To record card's button for %s", async (_label, canEdit, buttons) => {
    mockFetch.mockResolvedValue(ok(response(twoToRecord(), "2026-12-12", { students: sevenStudents(), canEdit })));

    render(<ExamDataTab schoolUdise="24120100101" />);

    const section = await screen.findByRole("region", { name: "To record" });
    expect(within(section).getAllByRole("button").map((button) => button.textContent)).toEqual(buttons);
  });

  /** Opens the tab on 12 Dec 2026 and picks an exam by its overview button. */
  async function pick(button: string, exams: unknown[], options: { students?: unknown[]; canEdit?: boolean } = {}) {
    mockFetch.mockResolvedValue(ok(response(exams, "2026-12-12", options)));
    const user = userEvent.setup();
    render(<ExamDataTab schoolUdise="24120100101" />);
    await user.click(await screen.findByRole("button", { name: button }));
    return user;
  }

  it.each([
    ["an open exam", { opensOn: "2026-12-01", closesOn: "2026-12-20" }, "Registration is open · closes 20 Dec 2026 (8 days left)"],
    ["an exam closing tomorrow", { opensOn: "2026-12-01", closesOn: "2026-12-13" }, "Registration is open · closes 13 Dec 2026 (1 day left)"],
    ["an exam on its closing day", { opensOn: "2026-12-01", closesOn: "2026-12-12" }, "Registration is open · closes 12 Dec 2026 (today)"],
  ])("shows the Recording for bar with the exam name and an open banner for %s", async (_label, dates, banner) => {
    await pick("Record for NEET", [exam({ id: 8, name: "NEET", examPreparingFor: "Medical", inToRecord: true, ...dates })]);

    const bar = screen.getByRole("region", { name: "Recording for" });
    expect(within(bar).getByRole("heading", { name: "NEET" })).toBeInTheDocument();
    expect(within(bar).getByText(banner)).toBeInTheDocument();
    expect(within(bar).queryByText("You can still record or correct entries")).not.toBeInTheDocument();
    // The overview is gone while an exam is picked.
    expect(screen.queryByRole("region", { name: "To record" })).not.toBeInTheDocument();
  });

  it("shows a closed banner saying entries can still be recorded or corrected", async () => {
    await pick("Record for CLAT", [
      exam({ id: 10, name: "CLAT", examPreparingFor: "CLAT", opensOn: "2026-11-10", closesOn: "2026-12-11", inToRecord: true }),
    ]);

    const bar = screen.getByRole("region", { name: "Recording for" });
    expect(within(bar).getByRole("heading", { name: "CLAT" })).toBeInTheDocument();
    expect(within(bar).getByText("Registration closed on 11 Dec 2026")).toBeInTheDocument();
    expect(within(bar).getByText("You can still record or correct entries")).toBeInTheDocument();
    expect(within(bar).queryByText(/Registration is open/)).not.toBeInTheDocument();
  });

  it("opens an exam from its Other exams line too, and Change exam returns to the overview without loading again", async () => {
    const user = await pick("WBJEE", [
      exam({ id: 5, name: "KCET", opensOn: "2026-12-01", closesOn: "2026-12-31", inToRecord: true }),
      exam({ id: 6, name: "WBJEE", opensOn: "2026-10-01", closesOn: "2026-10-31", inToRecord: false }),
    ]);

    const bar = screen.getByRole("region", { name: "Recording for" });
    expect(within(bar).getByRole("heading", { name: "WBJEE" })).toBeInTheDocument();
    expect(within(bar).getByText("Registration closed on 31 Oct 2026")).toBeInTheDocument();

    await user.click(within(bar).getByRole("button", { name: "Change exam" }));

    expect(screen.queryByRole("region", { name: "Recording for" })).not.toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "To record" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Other exams" })).toBeInTheDocument();
    // The picked exam is component state: nothing was fetched again and the address did not change.
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(window.location.search).toBe("");
    expect(window.location.hash).toBe("");

    await user.click(screen.getByRole("button", { name: "Record for KCET" }));

    expect(within(screen.getByRole("region", { name: "Recording for" })).getByRole("heading", { name: "KCET" })).toBeInTheDocument();
  });

  /** A tile's lines, top to bottom: its name, its count over all Grade 12, and its stream line when it has one. */
  const tileLines = (name: string) =>
    Array.from(screen.getByRole("region", { name }).querySelectorAll("p")).map((line) => line.textContent);

  it.each([
    [
      "KCET (Engineering)",
      "Record for KCET",
      [
        ["Grade 12 students", "7 all Grade 12", "3 in Engineering"],
        ["Applied", "1 of all Grade 12", "1 of 3 in Engineering applied"],
        ["Not applied", "0 of all Grade 12", "0 of 3 in Engineering not applied"],
        ["Not recorded", "6 of all Grade 12", "2 of 3 in Engineering not recorded"],
      ],
    ],
    [
      "NEET (Medical)",
      "Record for NEET",
      [
        ["Grade 12 students", "7 all Grade 12", "2 in Medical"],
        ["Applied", "3 of all Grade 12", "2 of 2 in Medical applied"],
        ["Not applied", "2 of all Grade 12", "0 of 2 in Medical not applied"],
        ["Not recorded", "2 of all Grade 12", "0 of 2 in Medical not recorded"],
      ],
    ],
  ])("shows four tiles for %s, each with a second line counted over that stream's Students", async (_label, button, tiles) => {
    await pick(button, twoToRecord(), { students: sevenStudents() });

    expect(["Grade 12 students", "Applied", "Not applied", "Not recorded"].map(tileLines)).toEqual(tiles);
  });

  it("shows no second line on the tiles of an exam with no Exam Preparing For stream", async () => {
    // CUET (NVS Exam 12) has no stream. Farhan, who has none either, applied; Gita did not.
    const students = sevenStudents().map((listed) =>
      listed.name === "Farhan Khan"
        ? { ...listed, applications: { 12: applied("CUET-6") } }
        : listed.name === "Gita Nair"
          ? { ...listed, applications: { 12: notApplied() } }
          : listed,
    );
    await pick(
      "Record for CUET",
      [exam({ id: 12, name: "CUET", examPreparingFor: null, opensOn: "2026-12-01", closesOn: "2026-12-31", inToRecord: true })],
      { students },
    );

    expect(["Grade 12 students", "Applied", "Not applied", "Not recorded"].map(tileLines)).toEqual([
      ["Grade 12 students", "7 all Grade 12"],
      ["Applied", "1 of all Grade 12"],
      ["Not applied", "1 of all Grade 12"],
      ["Not recorded", "5 of all Grade 12"],
    ]);
  });

  // Three visible exams in list order; the tests below pick NEET (NVS Exam 8).
  const threeExams = () => [
    exam({ id: 1, name: "JEE Mains Session 1", opensOn: "2026-11-01", closesOn: "2026-11-30", inToRecord: true }),
    exam({ id: 5, name: "KCET", opensOn: "2026-12-01", closesOn: "2026-12-31", inToRecord: true }),
    exam({ id: 8, name: "NEET", examPreparingFor: "Medical", opensOn: "2026-12-01", closesOn: "2026-12-20", inToRecord: true }),
  ];
  const fourStudents = () => [
    student({
      name: "Asha Patel",
      studentId: "2401001",
      apaarId: "111122223333",
      category: "OBC",
      gender: "Female",
      examPreparingFor: "Engineering",
      // Applied for all three: the other two show under Other exams applied, in list order.
      applications: { 8: applied("NEET-1"), 5: applied("KCET-1"), 1: applied("JEE-1") },
    }),
    student({
      name: "Bhavin Shah",
      apaarId: "999988887777",
      category: "Gen",
      gender: "Male",
      examPreparingFor: "Medical",
      // Not applied for KCET is not an exam applied for.
      applications: { 8: notApplied("Chose engineering"), 5: notApplied("Out of state") },
    }),
    student({ name: "Chirag Dave", gender: "Male", applications: { 5: applied("KCET-3") }, sharedNumbers: { 1: "JEE-3" } }),
    student({ name: "Diya Mehta", studentId: "2401004", examPreparingFor: "Medical", applications: { 8: notApplied() } }),
  ];

  /** The Students table's rows as their cells' text, in order. */
  const tableRows = () =>
    within(screen.getByRole("table", { name: "Students" }))
      .getAllByRole("row")
      .slice(1)
      .map((row) => within(row).getAllByRole("cell").map((cell) => cell.textContent));

  it("lists every listed Student with what is recorded for the picked exam", async () => {
    await pick("Record for NEET", threeExams(), { students: fourStudents() });

    const table = screen.getByRole("table", { name: "Students" });
    expect(within(table).getAllByRole("columnheader").map((header) => header.textContent)).toEqual([
      "Student",
      "Exam Preparing For",
      "Status",
      "Application number",
      "Reason not applied",
      "Other exams applied",
    ]);
    expect(tableRows()).toEqual([
      ["Asha Patel2401001OBC · Female", "Engineering", "Applied", "NEET-1", "—", "JEE Mains Session 1KCET"],
      ["Bhavin ShahAPAAR 999988887777Gen · Male", "Medical", "Not applied", "—", "Chose engineering", "None"],
      ["Chirag DaveNo ID on recordMale", "Not set", "Not recorded", "—", "—", "KCET"],
      ["Diya Mehta2401004", "Medical", "Not applied", "—", "—", "None"],
    ]);
    // PEN is not shown, and a number another session holds is not an entry.
    expect(table).not.toHaveTextContent(/PEN/);
    expect(table).not.toHaveTextContent("JEE-3");
  });

  it("shows the picked exam's own entries when another exam is picked", async () => {
    await pick("Record for KCET", threeExams(), { students: fourStudents() });

    expect(tableRows()).toEqual([
      ["Asha Patel2401001OBC · Female", "Engineering", "Applied", "KCET-1", "—", "JEE Mains Session 1NEET"],
      ["Bhavin ShahAPAAR 999988887777Gen · Male", "Medical", "Not applied", "—", "Out of state", "None"],
      ["Chirag DaveNo ID on recordMale", "Not set", "Applied", "KCET-3", "—", "None"],
      ["Diya Mehta2401004", "Medical", "Not recorded", "—", "—", "None"],
    ]);
  });

  it("marks a missing ID in red, tags Exam Preparing For and tints only the Not recorded rows", async () => {
    await pick("Record for NEET", threeExams(), { students: fourStudents() });

    const rows = within(screen.getByRole("table", { name: "Students" })).getAllByRole("row").slice(1);
    expect(within(rows[2]).getByText("No ID on record")).toHaveClass("text-danger");
    expect(within(rows[0]).getByText("2401001")).not.toHaveClass("text-danger");
    expect(within(rows[1]).getByText("APAAR 999988887777")).not.toHaveClass("text-danger");
    expect(rows.map((row) => row.getAttribute("data-status"))).toEqual(["applied", "not_applied", "not_recorded", "not_applied"]);
    expect(rows.map((row) => row.classList.contains("bg-bg-card-alt"))).toEqual([false, false, true, false]);
    // Each stream has its own tag colour; a Student with none reads "Not set".
    const tagClass = (row: HTMLElement, text: string) => within(row).getAllByText(text)[0].className;
    expect(tagClass(rows[0], "Engineering")).not.toBe(tagClass(rows[1], "Medical"));
    expect(tagClass(rows[1], "Medical")).toBe(tagClass(rows[3], "Medical"));
  });

  it.each([
    ["an account that can edit", true, "Record for NEET"],
    ["a view-only account", false, "View NEET"],
  ])("gives %s no edit controls: status, number and reason are text", async (_label, canEdit, button) => {
    await pick(button, threeExams(), { students: fourStudents(), canEdit });

    const table = screen.getByRole("table", { name: "Students" });
    for (const role of ["button", "textbox", "checkbox", "radio", "switch", "combobox"]) {
      expect(within(table).queryByRole(role)).not.toBeInTheDocument();
    }
    // The only control with an exam picked is Change exam.
    expect(screen.getAllByRole("button").map((control) => control.textContent)).toEqual(["Change exam"]);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("keeps the table inside its own sideways-scrolling box, so a wide table never widens the page", async () => {
    await pick("Record for NEET", threeExams(), { students: fourStudents() });

    const table = screen.getByRole("table", { name: "Students" });
    expect(table.parentElement).toHaveClass("overflow-x-auto");
  });

  it("says so when the School list has no Student to show", async () => {
    await pick("Record for NEET", threeExams(), { students: [] });

    expect(screen.getByText("No Grade 12 students to show.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});
