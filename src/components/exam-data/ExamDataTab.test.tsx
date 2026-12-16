import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { EXAM_DATA_EXPORT_HEADER, readExamDataWorkbook } from "@/lib/__test-utils__/exam-data-workbook";
import ExamDataTab from "./ExamDataTab";

// The download hands its file to the save helper; the tests read that file back.
const { saveBlob } = vi.hoisted(() => ({ saveBlob: vi.fn() }));
vi.mock("@/lib/file-download", () => ({ saveBlob }));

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
  saveBlob.mockReset();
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

  it("returns to the overview when Back to exams is clicked", async () => {
    const user = await pick("Record for KCET", [
      exam({ id: 5, name: "KCET", opensOn: "2026-12-01", closesOn: "2026-12-31", inToRecord: true }),
    ]);

    const bar = screen.getByRole("region", { name: "Recording for" });
    await user.click(within(bar).getByRole("button", { name: "← Back to exams" }));

    expect(screen.queryByRole("region", { name: "Recording for" })).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "To record" })).toBeInTheDocument();
    expect(mockFetch).toHaveBeenCalledTimes(1);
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

  it("lists every listed Student with what is recorded for the picked exam, as text for a view-only account", async () => {
    await pick("View NEET", threeExams(), { students: fourStudents(), canEdit: false });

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
    await pick("View KCET", threeExams(), { students: fourStudents(), canEdit: false });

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
    ["an exam without a session", "View NEET", ["Applied", "Not applied", "Not recorded", "Not applied"]],
    ["a JEE Mains session", "View JEE Mains Session 1", ["Applied", "Not recorded", "Not recorded", "Not recorded"]],
  ])("gives a view-only account no toggle, inputs or × on %s: status, number and reason are text", async (_label, button, statuses) => {
    await pick(button, threeExams(), { students: fourStudents(), canEdit: false });

    const table = screen.getByRole("table", { name: "Students" });
    expect(tableRows().map((cells) => cells[2])).toEqual(statuses);
    for (const role of ["button", "textbox", "checkbox", "radio", "switch", "combobox"]) {
      expect(within(table).queryByRole(role)).not.toBeInTheDocument();
    }
    // Outside the table there is nothing that records either: no toggle and no ×.
    expect(screen.queryByRole("group", { name: /^Status for / })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Clear entry for / })).not.toBeInTheDocument();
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

  // ---- Recording (#637, #638): edit accounts ----

  const SAVE_URL = "/api/school/24120100101/exam-data/applications";
  const isSave = (init?: RequestInit) => init?.method === "POST";

  /** What the write API answers on success: the Student's entries read fresh. */
  const saved = (id: number, applications: Record<number, unknown>, sharedNumbers: Record<number, string> = {}) =>
    ok({ student: { id, applications, sharedNumbers } });
  const refusedSave = (status: number, body: Record<string, unknown> = { error: "Refused" }) => ({ ok: false, status, json: async () => body });

  // Four listed Students with fixed ids; the tests record NEET (NVS Exam 8) on 12 Dec 2026.
  const recordingStudents = () => [
    student({ id: 1, name: "Asha Patel", examPreparingFor: "Medical", applications: { 8: applied("NEET-1"), 5: applied("KCET-1") } }),
    student({ id: 2, name: "Bhavin Shah", examPreparingFor: "Medical", applications: { 8: notApplied("Chose engineering") } }),
    student({ id: 3, name: "Chirag Dave", examPreparingFor: "Engineering" }),
    student({ id: 4, name: "Diya Mehta", applications: { 8: notApplied() } }),
  ];

  /**
   * Opens the tab as an account that can edit and picks an exam. Each save
   * (POST) is answered by the next of `saves`; every load answers `load()`.
   */
  async function record(
    saves: Array<() => unknown>,
    { students = recordingStudents(), button = "Record for NEET", load }: { students?: unknown[]; button?: string; load?: () => unknown } = {},
  ) {
    const firstLoad = ok(response(threeExams(), "2026-12-12", { students, canEdit: true }));
    mockFetch.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (!isSave(init)) return load ? load() : firstLoad;
      const next = saves.shift();
      if (!next) throw new Error("A save the test did not expect");
      return next();
    });
    const user = userEvent.setup();
    render(<ExamDataTab schoolUdise="24120100101" />);
    await user.click(await screen.findByRole("button", { name: button }));
    return user;
  }

  /** Every save sent so far: its URL and parsed body. */
  const saves = () =>
    mockFetch.mock.calls
      .filter(([, init]) => isSave(init))
      .map(([url, init]) => ({ url, body: JSON.parse(String(init.body)) }));
  const loads = () => mockFetch.mock.calls.filter(([, init]) => !isSave(init)).length;

  const studentRow = (name: string) => screen.getByText(name).closest("tr") as HTMLElement;
  const cells = (name: string) => within(studentRow(name)).getAllByRole("cell");
  /** Which of the toggle's two buttons is pressed, or null. */
  const pressed = (name: string) =>
    within(studentRow(name))
      .queryAllByRole("button", { pressed: true })
      .map((button) => button.textContent);
  /** Each tile's count over all Grade 12, in tile order: Grade 12 students, Applied, Not applied, Not recorded. */
  const tileCounts = () =>
    ["Grade 12 students", "Applied", "Not applied", "Not recorded"].map((name) => tileLines(name)[1].split(" ")[0]);

  it("saves Not applied on click, then shows the reason input marked Optional", async () => {
    const user = await record([() => saved(3, { 8: notApplied() })]);
    expect(tileCounts()).toEqual(["4", "1", "2", "1"]);
    expect(studentRow("Chirag Dave")).toHaveAttribute("data-status", "not_recorded");

    await user.click(within(studentRow("Chirag Dave")).getByRole("button", { name: "Not applied" }));

    await waitFor(() => expect(pressed("Chirag Dave")).toEqual(["Not applied"]));
    expect(saves()).toEqual([{ url: SAVE_URL, body: { studentId: 3, examId: 8, status: "not_applied" } }]);
    expect(studentRow("Chirag Dave")).toHaveAttribute("data-status", "not_applied");
    // The number does not apply; the reason is an empty input marked Optional.
    expect(cells("Chirag Dave")[3]).toHaveTextContent("—");
    expect(within(cells("Chirag Dave")[4]).getByRole("textbox")).toHaveValue("");
    expect(cells("Chirag Dave")[4]).toHaveTextContent("Optional");
    // Tiles are recomputed from the answer, with no reload.
    expect(tileCounts()).toEqual(["4", "1", "3", "0"]);
    expect(loads()).toBe(1);
  });

  it("gives an account that can edit a toggle on every row, × only where there is an entry, and — where a field does not apply", async () => {
    await record([]);

    expect(["Asha Patel", "Bhavin Shah", "Chirag Dave", "Diya Mehta"].map(pressed)).toEqual([["Applied"], ["Not applied"], [], ["Not applied"]]);
    const controls = (name: string) =>
      within(studentRow(name))
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label") ?? button.textContent);
    expect(controls("Asha Patel")).toEqual(["Applied", "Not applied", "Clear entry for Asha Patel"]);
    expect(controls("Chirag Dave")).toEqual(["Applied", "Not applied"]);
    // Applied: the saved number in an input, noted Saved; the reason does not apply.
    expect(within(cells("Asha Patel")[3]).getByRole("textbox", { name: "Application number for Asha Patel" })).toHaveValue("NEET-1");
    expect(cells("Asha Patel")[3]).toHaveTextContent("Saved");
    expect(cells("Asha Patel")[4].textContent).toBe("—");
    // Not applied: the number does not apply; a stored reason is noted Saved, an empty one Optional.
    expect(cells("Bhavin Shah")[3].textContent).toBe("—");
    expect(within(cells("Bhavin Shah")[4]).getByRole("textbox", { name: "Reason not applied for Bhavin Shah" })).toHaveValue("Chose engineering");
    expect(cells("Bhavin Shah")[4]).toHaveTextContent("Saved");
    expect(cells("Diya Mehta")[4]).toHaveTextContent("Optional");
    // Not recorded: neither applies.
    expect([cells("Chirag Dave")[3].textContent, cells("Chirag Dave")[4].textContent]).toEqual(["—", "—"]);
    expect(saves()).toEqual([]);
  });

  it.each([
    ["leaving the field", async (user: ReturnType<typeof userEvent.setup>) => user.tab()],
    ["Enter", async (user: ReturnType<typeof userEvent.setup>) => user.keyboard("{Enter}")],
  ])("saves the reason on %s and shows Saved once stored", async (_label, commit) => {
    const user = await record([() => saved(4, { 8: notApplied("Fee not paid") })]);
    const reason = () => within(cells("Diya Mehta")[4]).getByRole("textbox");

    await user.type(reason(), "  Fee not paid ");
    expect(saves()).toEqual([]);
    await commit(user);

    await waitFor(() => expect(cells("Diya Mehta")[4]).toHaveTextContent("Saved"));
    expect(saves()).toEqual([{ url: SAVE_URL, body: { studentId: 4, examId: 8, status: "not_applied", reason: "Fee not paid" } }]);
    expect(reason()).toHaveValue("Fee not paid");
    expect(cells("Diya Mehta")[4]).not.toHaveTextContent("Optional");
  });

  it("does not save a reason or a number that is left as it is stored, and saves a blanked reason as none", async () => {
    const user = await record([() => saved(2, { 8: notApplied() })]);

    await user.click(within(cells("Bhavin Shah")[4]).getByRole("textbox"));
    await user.tab();
    await user.click(within(cells("Asha Patel")[3]).getByRole("textbox"));
    await user.tab();
    expect(saves()).toEqual([]);

    await user.clear(within(cells("Bhavin Shah")[4]).getByRole("textbox"));
    await user.tab();

    await waitFor(() => expect(cells("Bhavin Shah")[4]).toHaveTextContent("Optional"));
    expect(saves()).toEqual([{ url: SAVE_URL, body: { studentId: 2, examId: 8, status: "not_applied", reason: null } }]);
  });

  it.each([
    ["leaving the field", async (user: ReturnType<typeof userEvent.setup>) => user.tab()],
    ["Enter", async (user: ReturnType<typeof userEvent.setup>) => user.keyboard("{Enter}")],
  ])("keeps Applied as a draft until a number is typed, then saves it on %s", async (_label, commit) => {
    const user = await record([() => saved(3, { 8: applied("NEET-9") })]);

    await user.click(within(studentRow("Chirag Dave")).getByRole("button", { name: "Applied" }));

    // A draft: shown as Applied with an amber tint, nothing sent, counted as Not recorded.
    expect(pressed("Chirag Dave")).toEqual(["Applied"]);
    expect(studentRow("Chirag Dave")).toHaveAttribute("data-draft", "true");
    expect(studentRow("Chirag Dave")).toHaveClass("bg-warning-bg");
    expect(cells("Chirag Dave")[3]).toHaveTextContent("Not saved yet. Enter the application number");
    expect(cells("Chirag Dave")[4].textContent).toBe("—");
    expect(tileCounts()).toEqual(["4", "1", "2", "1"]);
    expect(tileLines("Not recorded")[2]).toBe("0 of 2 in Medical not recorded");
    expect(saves()).toEqual([]);

    const number = within(cells("Chirag Dave")[3]).getByRole("textbox", { name: "Application number for Chirag Dave" });
    expect(number).toHaveFocus();
    await user.type(number, " NEET-9 ");
    expect(saves()).toEqual([]);
    await commit(user);

    await waitFor(() => expect(cells("Chirag Dave")[3]).toHaveTextContent("Saved"));
    expect(saves()).toEqual([{ url: SAVE_URL, body: { studentId: 3, examId: 8, status: "applied", applicationNumber: "NEET-9" } }]);
    expect(within(cells("Chirag Dave")[3]).getByRole("textbox")).toHaveValue("NEET-9");
    expect(studentRow("Chirag Dave")).not.toHaveAttribute("data-draft");
    expect(studentRow("Chirag Dave")).not.toHaveClass("bg-warning-bg");
    expect(tileCounts()).toEqual(["4", "2", "2", "0"]);
    expect(loads()).toBe(1);
  });

  it("leaves the field empty: still a draft, with nothing sent", async () => {
    const user = await record([]);

    await user.click(within(studentRow("Chirag Dave")).getByRole("button", { name: "Applied" }));
    await user.tab();

    expect(studentRow("Chirag Dave")).toHaveAttribute("data-draft", "true");
    expect(cells("Chirag Dave")[3]).toHaveTextContent("Not saved yet. Enter the application number");
    expect(saves()).toEqual([]);
  });

  it("keeps a number refused as a duplicate as a draft, naming the exam it is used for", async () => {
    const user = await record([
      () => refusedSave(409, { error: "Already used", code: "duplicate_application_number", usedFor: "KCET" }),
      () => saved(3, { 8: applied("NEET-9") }),
    ]);

    await user.click(within(studentRow("Chirag Dave")).getByRole("button", { name: "Applied" }));
    await user.keyboard("KCET-1{Enter}");

    await waitFor(() => expect(cells("Chirag Dave")[3]).toHaveTextContent("Not saved: already used for KCET"));
    expect(saves()).toEqual([{ url: SAVE_URL, body: { studentId: 3, examId: 8, status: "applied", applicationNumber: "KCET-1" } }]);
    // Still a draft holding what was typed, counted as Not recorded; a refusal is not a failure, so nothing is reloaded.
    expect(studentRow("Chirag Dave")).toHaveAttribute("data-draft", "true");
    expect(within(cells("Chirag Dave")[3]).getByRole("textbox")).toHaveValue("KCET-1");
    expect(tileCounts()).toEqual(["4", "1", "2", "1"]);
    expect(loads()).toBe(1);

    // Leaving the refused number as it is does not send it again; a corrected one saves.
    await user.click(within(cells("Chirag Dave")[3]).getByRole("textbox"));
    await user.tab();
    expect(saves()).toHaveLength(1);
    await user.clear(within(cells("Chirag Dave")[3]).getByRole("textbox"));
    await user.keyboard("NEET-9{Enter}");

    await waitFor(() => expect(cells("Chirag Dave")[3]).toHaveTextContent("Saved"));
    expect(studentRow("Chirag Dave")).not.toHaveAttribute("data-draft");
    expect(tileCounts()).toEqual(["4", "2", "2", "0"]);
  });

  it.each([
    ["same-school student", "Asha Patel", "Not saved: already used by Asha Patel"],
    ["another school's student", "another student", "Not saved: already used by another student"],
  ])("keeps a number refused as a cross-student duplicate (%s) as a draft counted in the amber note", async (_label, usedBy, note) => {
    const user = await record([
      () => refusedSave(409, { error: "Already used", code: "duplicate_application_number", usedBy }),
      () => saved(3, { 8: applied("NEET-9") }),
    ]);

    await user.click(within(studentRow("Chirag Dave")).getByRole("button", { name: "Applied" }));
    await user.keyboard("NEET-1{Enter}");

    await waitFor(() => expect(cells("Chirag Dave")[3]).toHaveTextContent(note));
    expect(studentRow("Chirag Dave")).toHaveAttribute("data-draft", "true");
    expect(screen.getByRole("status")).toHaveTextContent(
      "1 student marked Applied still needs an application number (missing, or already used for another exam or student)",
    );
    expect(tileCounts()).toEqual(["4", "1", "2", "1"]);
    expect(loads()).toBe(1);

    // Leaving the refused number unchanged does not re-send; a different number saves.
    await user.click(within(cells("Chirag Dave")[3]).getByRole("textbox"));
    await user.tab();
    expect(saves()).toHaveLength(1);
    await user.clear(within(cells("Chirag Dave")[3]).getByRole("textbox"));
    await user.keyboard("NEET-9{Enter}");
    await waitFor(() => expect(cells("Chirag Dave")[3]).toHaveTextContent("Saved"));
  });

  it("turns a saved Applied row into a draft when its number is blanked, sending nothing", async () => {
    const user = await record([() => saved(1, { 8: applied("NEET-1"), 5: applied("KCET-1") })]);
    expect(tileCounts()).toEqual(["4", "1", "2", "1"]);

    await user.clear(within(cells("Asha Patel")[3]).getByRole("textbox"));
    await user.tab();

    expect(studentRow("Asha Patel")).toHaveAttribute("data-draft", "true");
    expect(pressed("Asha Patel")).toEqual(["Applied"]);
    expect(cells("Asha Patel")[3]).toHaveTextContent("Not saved yet. Enter the application number");
    // The server keeps the saved entry; the browser counts the row as Not recorded.
    expect(saves()).toEqual([]);
    expect(tileCounts()).toEqual(["4", "0", "2", "2"]);

    // Typing the number back is a save like any other, and ends the draft.
    await user.type(within(cells("Asha Patel")[3]).getByRole("textbox"), "NEET-1{Enter}");

    await waitFor(() => expect(studentRow("Asha Patel")).not.toHaveAttribute("data-draft"));
    expect(saves()).toEqual([{ url: SAVE_URL, body: { studentId: 1, examId: 8, status: "applied", applicationNumber: "NEET-1" } }]);
    expect(tileCounts()).toEqual(["4", "1", "2", "1"]);
  });

  it("keeps a failed Applied save as a draft and reloads that Student's entry", async () => {
    // Meanwhile someone else recorded KCET for Chirag and changed Asha's NEET number.
    const reloaded = recordingStudents().map((listed) =>
      listed.id === 3 ? { ...listed, applications: { 5: applied("KCET-3") } } : listed.id === 1 ? { ...listed, applications: { 8: applied("NEET-CHANGED") } } : listed,
    );
    let loadsAnswered = 0;
    const user = await record([() => refusedSave(502, { error: "The entry could not be saved" })], {
      load: () =>
        ok(response(threeExams(), "2026-12-12", { students: ++loadsAnswered === 1 ? recordingStudents() : reloaded, canEdit: true })),
    });

    await user.click(within(studentRow("Chirag Dave")).getByRole("button", { name: "Applied" }));
    await user.keyboard("NEET-9{Enter}");

    await waitFor(() => expect(cells("Chirag Dave")[3]).toHaveTextContent("Not saved. Please try again"));
    // Nothing is assumed saved: a draft holding what was typed, counted as Not recorded.
    expect(studentRow("Chirag Dave")).toHaveAttribute("data-draft", "true");
    expect(within(cells("Chirag Dave")[3]).getByRole("textbox")).toHaveValue("NEET-9");
    expect(tileCounts()).toEqual(["4", "1", "2", "1"]);
    // That Student's entry was read again; nobody else's row changed.
    await waitFor(() => expect(cells("Chirag Dave")[5]).toHaveTextContent("KCET"));
    expect(loads()).toBe(2);
    expect(within(cells("Asha Patel")[3]).getByRole("textbox")).toHaveValue("NEET-1");
  });

  it.each([
    ["an error answer", () => refusedSave(502, { error: "The entry could not be saved" })],
    ["a network failure", () => Promise.reject(new TypeError("Failed to fetch"))],
  ])("says so when a Not applied save gets %s, and shows that Student's entry as reloaded", async (_label, fail) => {
    const user = await record([fail]);

    await user.click(within(studentRow("Chirag Dave")).getByRole("button", { name: "Not applied" }));

    expect(await within(studentRow("Chirag Dave")).findByRole("alert")).toHaveTextContent("Couldn't save. Please try again.");
    await waitFor(() => expect(loads()).toBe(2));
    expect(pressed("Chirag Dave")).toEqual([]);
    expect(studentRow("Chirag Dave")).toHaveAttribute("data-status", "not_recorded");
    expect(tileCounts()).toEqual(["4", "1", "2", "1"]);
  });

  it("clears a saved entry back to Not recorded with ×", async () => {
    const user = await record([() => saved(1, { 5: applied("KCET-1") })]);

    await user.click(within(studentRow("Asha Patel")).getByRole("button", { name: "Clear entry for Asha Patel" }));

    await waitFor(() => expect(studentRow("Asha Patel")).toHaveAttribute("data-status", "not_recorded"));
    expect(saves()).toEqual([{ url: SAVE_URL, body: { studentId: 1, examId: 8, status: "not_recorded" } }]);
    expect(pressed("Asha Patel")).toEqual([]);
    expect([cells("Asha Patel")[3].textContent, cells("Asha Patel")[4].textContent]).toEqual(["—", "—"]);
    expect(within(studentRow("Asha Patel")).queryByRole("button", { name: /Clear entry/ })).not.toBeInTheDocument();
    expect(tileCounts()).toEqual(["4", "0", "2", "2"]);
  });

  it.each([
    ["Clear (×)", "Clear entry for Asha Patel", { status: "not_recorded" }],
    ["Not applied", "Not applied", { status: "not_applied" }],
  ])("shows the protected-record refusal in the Status cell on 409 protected_exam_record (%s) without wiping the row", async (_label, buttonName, expectedBody) => {
    const message = "This entry has extra exam details from another screen and can't be cleared here";
    const user = await record([() => refusedSave(409, { error: message, code: "protected_exam_record" })]);

    await user.click(within(studentRow("Asha Patel")).getByRole("button", { name: buttonName }));

    expect(await within(cells("Asha Patel")[2]).findByRole("alert")).toHaveTextContent(message);
    expect(saves()).toEqual([{ url: SAVE_URL, body: { studentId: 1, examId: 8, ...expectedBody } }]);
    expect(studentRow("Asha Patel")).toHaveAttribute("data-status", "applied");
    expect(studentRow("Asha Patel")).not.toHaveAttribute("data-draft");
    expect(pressed("Asha Patel")).toEqual(["Applied"]);
    expect(within(cells("Asha Patel")[3]).getByRole("textbox")).toHaveValue("NEET-1");
    expect(tileCounts()).toEqual(["4", "1", "2", "1"]);
    // Deterministic 409 refusal: no reload needed.
    expect(loads()).toBe(1);
  });

  it("drops a draft with × without sending anything when nothing is saved", async () => {
    const user = await record([]);

    await user.click(within(studentRow("Chirag Dave")).getByRole("button", { name: "Applied" }));
    await user.click(within(studentRow("Chirag Dave")).getByRole("button", { name: "Clear entry for Chirag Dave" }));

    expect(studentRow("Chirag Dave")).not.toHaveAttribute("data-draft");
    expect(studentRow("Chirag Dave")).toHaveAttribute("data-status", "not_recorded");
    expect(saves()).toEqual([]);
  });

  it("shows a draft over a saved Not applied entry as Applied, and going back to Not applied sends nothing", async () => {
    const user = await record([]);

    await user.click(within(studentRow("Bhavin Shah")).getByRole("button", { name: "Applied" }));

    expect(pressed("Bhavin Shah")).toEqual(["Applied"]);
    expect(studentRow("Bhavin Shah")).toHaveAttribute("data-draft", "true");
    expect(cells("Bhavin Shah")[4].textContent).toBe("—");
    // Counted as Not recorded, though the server still holds Not applied.
    expect(tileCounts()).toEqual(["4", "1", "1", "2"]);

    await user.click(within(studentRow("Bhavin Shah")).getByRole("button", { name: "Not applied" }));

    expect(pressed("Bhavin Shah")).toEqual(["Not applied"]);
    expect(within(cells("Bhavin Shah")[4]).getByRole("textbox")).toHaveValue("Chose engineering");
    expect(tileCounts()).toEqual(["4", "1", "2", "1"]);
    expect(saves()).toEqual([]);
  });

  it("counts a draft as Not recorded on the exam's To record card, and keeps it when the exam is picked again", async () => {
    const user = await record([]);
    await user.clear(within(cells("Asha Patel")[3]).getByRole("textbox"));
    await user.tab();

    await user.click(screen.getByRole("button", { name: "Change exam" }));

    const card = screen.getByRole("button", { name: "Record for NEET" }).closest("li") as HTMLElement;
    expect(within(card).getByText("2 of 4 recorded")).toBeInTheDocument();
    expect(within(card).getByRole("img", { name: "NEET: 0 applied, 2 not applied, 2 not recorded, of 4" })).toBeInTheDocument();
    // Another exam's card is unaffected by NEET's draft.
    const kcet = screen.getByRole("button", { name: "Record for KCET" }).closest("li") as HTMLElement;
    expect(within(kcet).getByText("1 of 4 recorded")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Record for NEET" }));

    expect(studentRow("Asha Patel")).toHaveAttribute("data-draft", "true");
    expect(cells("Asha Patel")[3]).toHaveTextContent("Not saved yet. Enter the application number");
    expect(loads()).toBe(1);
  });

  // ---- JEE Mains (#638): Session 1 and Session 2 share one number ----

  // Both sessions open on 12 Dec 2026; the tests record Session 2 (NVS Exam 2).
  const jeeExams = () => [
    exam({ id: 1, name: "JEE Mains Session 1", opensOn: "2026-11-01", closesOn: "2026-12-20", inToRecord: true }),
    exam({ id: 2, name: "JEE Mains Session 2", opensOn: "2026-12-01", closesOn: "2026-12-31", inToRecord: true, session1ExamId: 1 }),
  ];
  // Asha applied for Session 1, so its number is on offer to Session 2; Bhavin has nothing; Chirag is not applied for Session 2.
  const jeeStudents = () => [
    student({ id: 1, name: "Asha Patel", applications: { 1: applied("JEE-1") }, sharedNumbers: { 2: "JEE-1" } }),
    student({ id: 2, name: "Bhavin Shah" }),
    student({ id: 3, name: "Chirag Dave", applications: { 1: applied("JEE-3"), 2: notApplied("Fee not paid") }, sharedNumbers: { 2: "JEE-3" } }),
  ];
  const recordSession2 = (answers: Array<() => unknown>, students = jeeStudents()) =>
    record(answers, {
      button: "Record for JEE Mains Session 2",
      load: () => ok(response(jeeExams(), "2026-12-12", { students, canEdit: true })),
    });

  it("records a JEE Mains session like any other exam: toggle, × and fields for an account that can edit", async () => {
    const user = await recordSession2([() => saved(2, { 2: notApplied() })]);

    expect(["Asha Patel", "Bhavin Shah", "Chirag Dave"].map(pressed)).toEqual([[], [], ["Not applied"]]);
    expect(within(cells("Chirag Dave")[4]).getByRole("textbox", { name: "Reason not applied for Chirag Dave" })).toHaveValue("Fee not paid");
    expect(within(studentRow("Chirag Dave")).getByRole("button", { name: "Clear entry for Chirag Dave" })).toBeInTheDocument();

    await user.click(within(studentRow("Bhavin Shah")).getByRole("button", { name: "Not applied" }));

    await waitFor(() => expect(pressed("Bhavin Shah")).toEqual(["Not applied"]));
    expect(saves()).toEqual([{ url: SAVE_URL, body: { studentId: 2, examId: 2, status: "not_applied" } }]);
  });

  it("JEE Mains: choosing Applied on Session 2 when Session 1 holds a number saves at once and shows the number read-only", async () => {
    let answer: (value: unknown) => void = () => {};
    const user = await recordSession2([
      () => new Promise((resolve) => (answer = resolve)),
      () => saved(1, { 1: applied("JEE-1") }, { 2: "JEE-1" }),
    ]);
    expect(tileCounts()).toEqual(["3", "0", "1", "2"]);

    await user.click(within(studentRow("Asha Patel")).getByRole("button", { name: "Applied" }));

    // Sent at once, without a number: the server uses the one Session 1 holds.
    expect(saves()).toEqual([{ url: SAVE_URL, body: { studentId: 1, examId: 2, status: "applied" } }]);
    // No draft while the save is on its way.
    expect(studentRow("Asha Patel")).not.toHaveAttribute("data-draft");
    expect(studentRow("Asha Patel")).not.toHaveClass("bg-warning-bg");
    expect(studentRow("Asha Patel")).not.toHaveTextContent("Not saved");

    answer(saved(1, { 1: applied("JEE-1"), 2: applied("JEE-1") }));

    await waitFor(() => expect(cells("Asha Patel")[3]).toHaveTextContent("Saved"));
    // Read-only on Session 2: no editable input, with a note pointing to Session 1.
    expect(within(cells("Asha Patel")[3]).queryByRole("textbox")).not.toBeInTheDocument();
    expect(cells("Asha Patel")[3]).toHaveTextContent("JEE-1");
    expect(cells("Asha Patel")[3]).toHaveTextContent("From Session 1 — edit in Session 1");
    expect(pressed("Asha Patel")).toEqual(["Applied"]);
    expect(studentRow("Asha Patel")).not.toHaveAttribute("data-draft");
    expect(tileCounts()).toEqual(["3", "1", "1", "1"]);
    expect(cells("Asha Patel")[5]).toHaveTextContent("JEE Mains Session 1");

    // Clearing Session 2 still works normally.
    await user.click(within(studentRow("Asha Patel")).getByRole("button", { name: "Clear entry for Asha Patel" }));
    await waitFor(() => expect(studentRow("Asha Patel")).toHaveAttribute("data-status", "not_recorded"));
    expect(saves()[1]).toEqual({ url: SAVE_URL, body: { studentId: 1, examId: 2, status: "not_recorded" } });
    expect(loads()).toBe(1);
  });

  it("JEE Mains: Session 1 keeps the application number editable even when both sessions are applied", async () => {
    const bothApplied = [student({ id: 1, name: "Asha Patel", applications: { 1: applied("JEE-1"), 2: applied("JEE-1") } })];
    const user = await record([() => saved(1, { 1: applied("JEE-2"), 2: applied("JEE-2") })], {
      button: "Record for JEE Mains Session 1",
      load: () => ok(response(jeeExams(), "2026-12-12", { students: bothApplied, canEdit: true })),
    });

    const number = () => within(cells("Asha Patel")[3]).getByRole("textbox", { name: "Application number for Asha Patel" });
    expect(number()).toHaveValue("JEE-1");
    expect(number()).toBeEnabled();

    await user.clear(number());
    await user.type(number(), "JEE-2{Enter}");

    await waitFor(() => expect(number()).toHaveValue("JEE-2"));
    expect(saves()).toEqual([{ url: SAVE_URL, body: { studentId: 1, examId: 1, status: "applied", applicationNumber: "JEE-2" } }]);
    await waitFor(() => expect(cells("Asha Patel")[3]).toHaveTextContent("Saved"));
  });

  it("JEE Mains: Session 2 keeps the application number editable when the Student has not applied for Session 1", async () => {
    const user = await recordSession2([
      () => saved(2, { 2: applied("JEE-20") }, { 1: "JEE-20" }),
      () => saved(2, { 2: applied("JEE-21") }, { 1: "JEE-21" }),
    ]);

    await user.click(within(studentRow("Bhavin Shah")).getByRole("button", { name: "Applied" }));
    const number = () => within(cells("Bhavin Shah")[3]).getByRole("textbox", { name: "Application number for Bhavin Shah" });
    await user.type(number(), "JEE-20{Enter}");

    await waitFor(() => expect(cells("Bhavin Shah")[3]).toHaveTextContent("Saved"));
    expect(number()).toHaveValue("JEE-20");
    expect(number()).toBeEnabled();

    await user.clear(number());
    await user.type(number(), "JEE-21{Enter}");
    await waitFor(() => expect(number()).toHaveValue("JEE-21"));
    expect(saves()).toHaveLength(2);
  });

  it("JEE Mains: Applied over a Not applied session saves at once too when the other session holds a number", async () => {
    const user = await recordSession2([() => saved(3, { 1: applied("JEE-3"), 2: applied("JEE-3") })]);

    await user.click(within(studentRow("Chirag Dave")).getByRole("button", { name: "Applied" }));

    await waitFor(() => expect(cells("Chirag Dave")[3]).toHaveTextContent("Saved"));
    expect(saves()).toEqual([{ url: SAVE_URL, body: { studentId: 3, examId: 2, status: "applied" } }]);
    expect(within(cells("Chirag Dave")[3]).queryByRole("textbox")).not.toBeInTheDocument();
    expect(cells("Chirag Dave")[3]).toHaveTextContent("JEE-3");
    expect(cells("Chirag Dave")[3]).toHaveTextContent("From Session 1 — edit in Session 1");
    expect(studentRow("Chirag Dave")).not.toHaveAttribute("data-draft");
  });

  it("JEE Mains: Applied is still a draft when neither session holds a number", async () => {
    const user = await recordSession2([]);

    await user.click(within(studentRow("Bhavin Shah")).getByRole("button", { name: "Applied" }));

    expect(studentRow("Bhavin Shah")).toHaveAttribute("data-draft", "true");
    expect(cells("Bhavin Shah")[3]).toHaveTextContent("Not saved yet. Enter the application number");
    expect(saves()).toEqual([]);
  });

  it("JEE Mains: when the at-once save fails, the row is a draft holding the shared number", async () => {
    const user = await recordSession2([() => refusedSave(502, { error: "The entry could not be saved" })]);

    await user.click(within(studentRow("Asha Patel")).getByRole("button", { name: "Applied" }));

    await waitFor(() => expect(cells("Asha Patel")[3]).toHaveTextContent("Not saved. Please try again"));
    expect(studentRow("Asha Patel")).toHaveAttribute("data-draft", "true");
    expect(within(cells("Asha Patel")[3]).getByRole("textbox")).toHaveValue("JEE-1");
    expect(tileCounts()).toEqual(["3", "0", "1", "2"]);
    await waitFor(() => expect(loads()).toBe(2));
  });

  // ---- Following up (#639): filters, search, paging, the missing-number note ----

  const statusFilter = () => screen.getByRole("group", { name: "Status" });
  /** The status filter's buttons as text, in order: each label with its count. */
  const statusCounts = () =>
    within(statusFilter())
      .getAllByRole("button")
      .map((button) => button.textContent);
  /** Which status filter button is pressed. */
  const statusPressed = () =>
    within(statusFilter())
      .getAllByRole("button", { pressed: true })
      .map((button) => button.textContent);
  /** The names of the Students in the table, in order. */
  const shownNames = () =>
    within(screen.getByRole("table", { name: "Students" }))
      .getAllByRole("row")
      .slice(1)
      .map((row) => row.querySelector("td p")?.textContent);

  it("filters the Students by status, each status button with its count", async () => {
    // NEET: Asha applied, Bhavin and Diya not applied, Chirag has nothing saved.
    const user = await record([]);

    expect(statusCounts()).toEqual(["All 4", "Not recorded 1", "Applied 1", "Not applied 2"]);
    expect(statusPressed()).toEqual(["All 4"]);
    expect(shownNames()).toEqual(["Asha Patel", "Bhavin Shah", "Chirag Dave", "Diya Mehta"]);

    await user.click(within(statusFilter()).getByRole("button", { name: "Not applied 2" }));
    expect(shownNames()).toEqual(["Bhavin Shah", "Diya Mehta"]);
    expect(statusPressed()).toEqual(["Not applied 2"]);

    await user.click(within(statusFilter()).getByRole("button", { name: "Not recorded 1" }));
    expect(shownNames()).toEqual(["Chirag Dave"]);

    await user.click(within(statusFilter()).getByRole("button", { name: "Applied 1" }));
    expect(shownNames()).toEqual(["Asha Patel"]);

    await user.click(within(statusFilter()).getByRole("button", { name: "All 4" }));
    expect(shownNames()).toEqual(["Asha Patel", "Bhavin Shah", "Chirag Dave", "Diya Mehta"]);
    // Filtering reads the loaded response: no request.
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  // Seven listed Students for KCET (NVS Exam 5): two Engineering, one per other Exam Preparing For value, one with none.
  const streamStudents = () => [
    student({ id: 1, name: "Asha Patel", studentId: "2401001", apaarId: "111122223333", examPreparingFor: "Engineering", applications: { 5: applied("KCET-1") } }),
    student({ id: 2, name: "Bhavin Shah", studentId: "2401002", examPreparingFor: "Engineering" }),
    student({ id: 3, name: "Chirag Dave", apaarId: "999988887777", examPreparingFor: "Medical", applications: { 5: notApplied() } }),
    student({ id: 4, name: "Diya Mehta", studentId: "2402004", examPreparingFor: "CA" }),
    student({ id: 5, name: "Esha Shah", examPreparingFor: "CLAT", applications: { 5: applied("KCET-5") } }),
    student({ id: 6, name: "Farhan Ali", studentId: "2401006", examPreparingFor: "NDA" }),
    student({ id: 7, name: "Gita Rao", apaarId: "555566667777" }),
  ];
  const streamFilter = () => screen.getByRole("group", { name: "Exam Preparing For" });
  const search = () => screen.getByRole("searchbox", { name: "Search students" });

  it("filters by Exam Preparing For: the five streams and Not set", async () => {
    const user = await record([], { students: streamStudents(), button: "Record for KCET" });

    expect(
      within(streamFilter())
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["All", "Engineering", "Medical", "CA", "CLAT", "NDA", "Not set"]);

    await user.click(within(streamFilter()).getByRole("button", { name: "Engineering" }));
    expect(shownNames()).toEqual(["Asha Patel", "Bhavin Shah"]);
    // The status counts are of the Students the other filters leave.
    expect(statusCounts()).toEqual(["All 2", "Not recorded 1", "Applied 1", "Not applied 0"]);

    await user.click(within(streamFilter()).getByRole("button", { name: "Not set" }));
    expect(shownNames()).toEqual(["Gita Rao"]);

    await user.click(within(streamFilter()).getByRole("button", { name: "All" }));
    expect(shownNames()).toHaveLength(7);
  });

  it.each([
    ["part of a name, in any case", "sHAh", ["Bhavin Shah", "Esha Shah"]],
    ["a Student ID", "2402004", ["Diya Mehta"]],
    ["part of a Student ID", "24010", ["Asha Patel", "Bhavin Shah", "Farhan Ali"]],
    ["an APAAR ID", "999988887777", ["Chirag Dave"]],
    ["text with spaces around it", "  gita ", ["Gita Rao"]],
  ])("searches on %s", async (_label, text, names) => {
    const user = await record([], { students: streamStudents(), button: "Record for KCET" });

    await user.type(search(), text);

    expect(shownNames()).toEqual(names);
  });

  it("combines status, Exam Preparing For and search, and says so when no Student matches", async () => {
    const user = await record([], { students: streamStudents(), button: "Record for KCET" });

    await user.type(search(), "shah");
    expect(statusCounts()).toEqual(["All 2", "Not recorded 1", "Applied 1", "Not applied 0"]);

    await user.click(within(statusFilter()).getByRole("button", { name: "Applied 1" }));
    expect(shownNames()).toEqual(["Esha Shah"]);

    await user.click(within(streamFilter()).getByRole("button", { name: "Engineering" }));
    // Bhavin Shah is the only Engineering "shah", and he has not applied.
    expect(statusCounts()).toEqual(["All 1", "Not recorded 1", "Applied 0", "Not applied 0"]);
    expect(screen.getByText("No students match these filters")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();

    await user.click(within(statusFilter()).getByRole("button", { name: "Not recorded 1" }));
    expect(shownNames()).toEqual(["Bhavin Shah"]);
    expect(screen.queryByText("No students match these filters")).not.toBeInTheDocument();
  });

  /** `count` listed Students named "Student 01", "Student 02", …; every third one (03, 06, …) applied for NEET. */
  const manyStudents = (count: number) =>
    Array.from({ length: count }, (_, index) => {
      const number = String(index + 1).padStart(2, "0");
      return student({
        id: index + 1,
        name: `Student ${number}`,
        studentId: `24010${number}`,
        applications: (index + 1) % 3 === 0 ? { 8: applied(`NEET-${number}`) } : {},
      });
    });

  it("shows the first 25 matching Students, then the rest on Show all", async () => {
    const user = await record([], { students: manyStudents(30) });

    expect(shownNames()).toHaveLength(25);
    expect(shownNames()[0]).toBe("Student 01");
    expect(shownNames()[24]).toBe("Student 25");
    expect(screen.getByText("Showing 25 of 30")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Show all" }));

    expect(shownNames()).toHaveLength(30);
    expect(shownNames()[29]).toBe("Student 30");
    expect(screen.getByText("Showing 30 of 30")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show all" })).not.toBeInTheDocument();
  });

  it("pages the matching Students, not the whole list, and starts again at 25 when a filter changes", async () => {
    // 80 Students: 26 applied (03, 06, … 78), 54 have nothing saved.
    const user = await record([], { students: manyStudents(80) });

    await user.click(within(statusFilter()).getByRole("button", { name: "Not recorded 54" }));
    expect(screen.getByText("Showing 25 of 54")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show all" }));
    expect(shownNames()).toHaveLength(54);

    await user.click(within(statusFilter()).getByRole("button", { name: "Applied 26" }));
    expect(shownNames()).toHaveLength(25);
    expect(shownNames()[24]).toBe("Student 75");
    expect(screen.getByText("Showing 25 of 26")).toBeInTheDocument();

    // A list that fits on one page has no paging line.
    await user.type(search(), "Student 7");
    expect(shownNames()).toEqual(["Student 72", "Student 75", "Student 78"]);
    expect(screen.queryByText(/^Showing /)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show all" })).not.toBeInTheDocument();
  });

  /** Chooses Applied on a row and leaves the number empty: a draft. */
  const draftApplied = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
    await user.click(within(studentRow(name)).getByRole("button", { name: "Applied" }));
    await user.tab();
  };
  const missingNumberNote = () => screen.queryByRole("status");

  it("counts a draft as Not recorded in the status filter, whatever is saved for that Student", async () => {
    const user = await record([]);
    expect(statusCounts()).toEqual(["All 4", "Not recorded 1", "Applied 1", "Not applied 2"]);

    // Bhavin is saved as Not applied; choosing Applied without a number makes his row a draft.
    await draftApplied(user, "Bhavin Shah");
    expect(statusCounts()).toEqual(["All 4", "Not recorded 2", "Applied 1", "Not applied 1"]);

    // Asha is saved as Applied; blanking her number makes her row a draft too.
    await user.clear(within(cells("Asha Patel")[3]).getByRole("textbox"));
    await user.tab();
    expect(statusCounts()).toEqual(["All 4", "Not recorded 3", "Applied 0", "Not applied 1"]);

    await user.click(within(statusFilter()).getByRole("button", { name: "Not recorded 3" }));
    expect(shownNames()).toEqual(["Asha Patel", "Bhavin Shah", "Chirag Dave"]);
    // In the list a draft still shows as Applied, tinted amber.
    expect(pressed("Bhavin Shah")).toEqual(["Applied"]);
    expect(studentRow("Bhavin Shah")).toHaveAttribute("data-draft", "true");

    await user.click(within(statusFilter()).getByRole("button", { name: "Not applied 1" }));
    expect(shownNames()).toEqual(["Diya Mehta"]);
    expect(saves()).toEqual([]);
  });

  it("shows an amber note only while a draft exists, with how many Students still need a number", async () => {
    const user = await record([
      () => refusedSave(409, { code: "duplicate_application_number", usedFor: "KCET" }),
      () => saved(3, { 8: applied("NEET-3") }),
      () => saved(1, { 8: applied("NEET-1"), 5: applied("KCET-1") }),
    ]);
    expect(missingNumberNote()).not.toBeInTheDocument();

    // A number that is missing.
    await draftApplied(user, "Chirag Dave");
    expect(missingNumberNote()).toHaveTextContent(
      "1 student marked Applied still needs an application number (missing, or already used for another exam or student)",
    );
    expect(missingNumberNote()).toHaveClass("bg-warning-bg");
    expect(
      within(missingNumberNote()!)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Show them", "Show all students"]);

    // A number already used for another exam.
    const ashaNumber = () => within(cells("Asha Patel")[3]).getByRole("textbox");
    await user.clear(ashaNumber());
    await user.type(ashaNumber(), "KCET-1{Enter}");
    await waitFor(() => expect(cells("Asha Patel")[3]).toHaveTextContent("Not saved: already used for KCET"));
    expect(missingNumberNote()).toHaveTextContent(
      "2 students marked Applied still need an application number (missing, or already used for another exam or student)",
    );

    // Each saved number takes its Student out of the count; the note goes with the last draft.
    await user.type(within(cells("Chirag Dave")[3]).getByRole("textbox"), "NEET-3{Enter}");
    await waitFor(() => expect(cells("Chirag Dave")[3]).toHaveTextContent("Saved"));
    expect(missingNumberNote()).toHaveTextContent("1 student marked Applied still needs an application number");

    await user.clear(ashaNumber());
    await user.type(ashaNumber(), "NEET-1{Enter}");
    await waitFor(() => expect(cells("Asha Patel")[3]).toHaveTextContent("Saved"));
    expect(missingNumberNote()).not.toBeInTheDocument();
  });

  // QA-05: a save that fails at the DB Service (502) with a valid number is
  // not a missing or duplicate number; its row says to try again.
  it("does not count an Applied save that failed at the server as still needing a number", async () => {
    const user = await record([() => refusedSave(502, { error: "Failed to save" }), () => saved(3, { 8: applied("NEET-3") })]);
    const ashaNumber = () => within(cells("Asha Patel")[3]).getByRole("textbox");

    await user.clear(ashaNumber());
    await user.type(ashaNumber(), "NEET-002{Enter}");

    await waitFor(() => expect(cells("Asha Patel")[3]).toHaveTextContent("Not saved. Please try again"));
    expect(studentRow("Asha Patel")).toHaveAttribute("data-draft", "true");
    expect(ashaNumber()).toHaveValue("NEET-002");
    expect(missingNumberNote()).not.toBeInTheDocument();
    expect(screen.queryByText(/still needs? an application number/)).not.toBeInTheDocument();
    // The failed row still counts as Not recorded: nothing is assumed saved.
    expect(statusCounts()).toEqual(["All 4", "Not recorded 2", "Applied 0", "Not applied 2"]);

    // A missing number next to it: the note counts that row alone, and Show them lists it alone.
    await draftApplied(user, "Chirag Dave");
    expect(missingNumberNote()).toHaveTextContent(
      "1 student marked Applied still needs an application number (missing, or already used for another exam or student)",
    );
    await user.click(screen.getByRole("button", { name: "Show them" }));
    expect(shownNames()).toEqual(["Chirag Dave"]);

    // Once that number is saved the note goes, though Asha's save is still to be tried again.
    await user.type(within(cells("Chirag Dave")[3]).getByRole("textbox"), "NEET-3{Enter}");
    await waitFor(() => expect(cells("Chirag Dave")[3]).toHaveTextContent("Saved"));
    expect(missingNumberNote()).not.toBeInTheDocument();
    expect(cells("Asha Patel")[3]).toHaveTextContent("Not saved. Please try again");
  });

  it("Show them lists exactly the drafts, whatever the filters were, and Show all students restores the list", async () => {
    const user = await record([() => saved(3, { 8: applied("NEET-3") }), () => saved(1, { 8: applied("NEET-1"), 5: applied("KCET-1") })]);
    await draftApplied(user, "Chirag Dave");
    await user.clear(within(cells("Asha Patel")[3]).getByRole("textbox"));
    await user.tab();
    // Filters that leave neither draft in the list.
    await user.click(within(statusFilter()).getByRole("button", { name: "Not applied 2" }));
    await user.type(search(), "diya");
    expect(shownNames()).toEqual(["Diya Mehta"]);

    await user.click(screen.getByRole("button", { name: "Show them" }));

    expect(shownNames()).toEqual(["Asha Patel", "Chirag Dave"]);
    expect(search()).toHaveValue("");
    // No status button is pressed: the list is the drafts, not a status.
    expect(within(statusFilter()).queryAllByRole("button", { pressed: true })).toEqual([]);
    // Asha and Chirag (the drafts) are Not recorded; Bhavin and Diya are saved as Not applied.
    expect(statusCounts()).toEqual(["All 4", "Not recorded 2", "Applied 0", "Not applied 2"]);

    await user.click(screen.getByRole("button", { name: "Show all students" }));

    expect(shownNames()).toEqual(["Asha Patel", "Bhavin Shah", "Chirag Dave", "Diya Mehta"]);
    expect(statusPressed()).toEqual(["All 4"]);

    // While only the drafts are listed, a Student leaves the list once their number is saved…
    await user.click(screen.getByRole("button", { name: "Show them" }));
    await user.type(within(cells("Chirag Dave")[3]).getByRole("textbox"), "NEET-3{Enter}");
    await waitFor(() => expect(shownNames()).toEqual(["Asha Patel"]));
    // …and when the last draft is saved, every Student is listed again.
    await user.type(within(cells("Asha Patel")[3]).getByRole("textbox"), "NEET-1{Enter}");
    await waitFor(() => expect(shownNames()).toEqual(["Asha Patel", "Bhavin Shah", "Chirag Dave", "Diya Mehta"]));
    expect(statusPressed()).toEqual(["All 4"]);
    expect(missingNumberNote()).not.toBeInTheDocument();
  });

  it("once the drafts-only list has emptied, a later draft does not narrow the list by itself", async () => {
    const user = await record([() => saved(3, { 8: applied("NEET-3") })]);
    await draftApplied(user, "Chirag Dave");
    await user.click(screen.getByRole("button", { name: "Show them" }));
    expect(shownNames()).toEqual(["Chirag Dave"]);

    await user.type(within(cells("Chirag Dave")[3]).getByRole("textbox"), "NEET-3{Enter}");
    await waitFor(() => expect(shownNames()).toEqual(["Asha Patel", "Bhavin Shah", "Chirag Dave", "Diya Mehta"]));

    // A new draft: the note comes back, but the list stays on every Student.
    await draftApplied(user, "Diya Mehta");
    expect(missingNumberNote()).toHaveTextContent("1 student marked Applied still needs an application number");
    expect(shownNames()).toEqual(["Asha Patel", "Bhavin Shah", "Chirag Dave", "Diya Mehta"]);
    expect(statusPressed()).toEqual(["All 4"]);
  });

  it("under Not applied, a row switched to Applied stays listed as a draft so its number can be typed", async () => {
    const user = await record([() => saved(2, { 8: applied("NEET-2") })]);
    await user.click(within(statusFilter()).getByRole("button", { name: "Not applied 2" }));
    expect(shownNames()).toEqual(["Bhavin Shah", "Diya Mehta"]);

    await draftApplied(user, "Bhavin Shah");

    // Still listed, as an amber Applied draft; the counts read it as Not recorded.
    expect(shownNames()).toEqual(["Bhavin Shah", "Diya Mehta"]);
    expect(studentRow("Bhavin Shah")).toHaveAttribute("data-draft", "true");
    expect(statusCounts()).toEqual(["All 4", "Not recorded 2", "Applied 1", "Not applied 1"]);
    expect(saves()).toEqual([]);

    // Its number can be typed there; once saved it is Applied and leaves the Not applied list.
    await user.type(within(cells("Bhavin Shah")[3]).getByRole("textbox"), "NEET-2{Enter}");
    await waitFor(() => expect(shownNames()).toEqual(["Diya Mehta"]));
    expect(saves()).toEqual([{ url: SAVE_URL, body: { studentId: 2, examId: 8, status: "applied", applicationNumber: "NEET-2" } }]);
  });

  it("drops a kept draft from a status list once the filters change", async () => {
    const user = await record([]);
    await user.click(within(statusFilter()).getByRole("button", { name: "Not applied 2" }));
    await draftApplied(user, "Bhavin Shah");
    expect(shownNames()).toEqual(["Bhavin Shah", "Diya Mehta"]);

    await user.click(within(statusFilter()).getByRole("button", { name: "All 4" }));
    await user.click(within(statusFilter()).getByRole("button", { name: "Not applied 1" }));

    expect(shownNames()).toEqual(["Diya Mehta"]);
  });

  // ---- Download this list (#639) ----

  /** Waits for the one downloaded file and reads it back: its name and every row as the text of its cells. */
  const downloadedFile = async () => {
    await waitFor(() => expect(saveBlob).toHaveBeenCalledTimes(1));
    const [blob, filename] = saveBlob.mock.calls[0] as [Blob, string];
    const { sheet, rows } = await readExamDataWorkbook(blob);
    return { filename, sheet, rows };
  };

  it("Download this list saves every Student matching the filters, not only the 25 shown, with a draft as Not recorded", async () => {
    // 45 Students: 15 applied (03, 06, … 45), 30 have nothing saved.
    const user = await record([], { students: manyStudents(45) });
    // Student 03's saved number is blanked: a draft, so 31 are Not recorded.
    await user.clear(within(cells("Student 03")[3]).getByRole("textbox"));
    await user.tab();
    await user.click(within(statusFilter()).getByRole("button", { name: "Not recorded 31" }));
    expect(screen.getByText("Showing 25 of 31")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Download this list" }));

    const { filename, sheet, rows } = await downloadedFile();
    expect(filename).toBe("exam-data-24120100101-neet.xlsx");
    expect(sheet).toBe("NEET");
    expect(rows).toHaveLength(32);
    expect(rows[0]).toEqual(EXAM_DATA_EXPORT_HEADER);
    expect(rows.slice(1, 4)).toEqual([
      ["Student 01", "2401001", "", "", "", "Not set", "NEET", "Not recorded", "", "", ""],
      ["Student 02", "2401002", "", "", "", "Not set", "NEET", "Not recorded", "", "", ""],
      // The draft: saved as Applied with NEET-03, written as Not recorded with no number.
      ["Student 03", "2401003", "", "", "", "Not set", "NEET", "Not recorded", "", "", ""],
    ]);
    // Past the 25 on screen.
    expect(rows[31]).toEqual(["Student 44", "2401044", "", "", "", "Not set", "NEET", "Not recorded", "", "", ""]);
    expect([...new Set(rows.slice(1).map((row) => row[7]))]).toEqual(["Not recorded"]);
    // Built from what is loaded: no request.
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("Download this list follows the search and Exam Preparing For too", async () => {
    const user = await record([], { students: streamStudents(), button: "Record for KCET" });
    await user.click(within(streamFilter()).getByRole("button", { name: "Engineering" }));
    await user.type(search(), "2401");

    await user.click(screen.getByRole("button", { name: "Download this list" }));

    const { filename, sheet, rows } = await downloadedFile();
    expect(filename).toBe("exam-data-24120100101-kcet.xlsx");
    expect(sheet).toBe("KCET");
    expect(rows).toEqual([
      EXAM_DATA_EXPORT_HEADER,
      ["Asha Patel", "2401001", "111122223333", "", "", "Engineering", "KCET", "Applied", "KCET-1", "", ""],
      ["Bhavin Shah", "2401002", "", "", "", "Engineering", "KCET", "Not recorded", "", "", ""],
    ]);
  });

  it("says so when the list cannot be downloaded", async () => {
    saveBlob.mockImplementation(() => {
      throw new Error("blocked");
    });
    const user = await record([]);

    await user.click(screen.getByRole("button", { name: "Download this list" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't download this list. Please try again.");
  });

  it("lets a view-only account filter, search and download", async () => {
    const user = await pick("View NEET", threeExams(), { students: fourStudents(), canEdit: false });

    expect(statusCounts()).toEqual(["All 4", "Not recorded 1", "Applied 1", "Not applied 2"]);
    await user.click(within(statusFilter()).getByRole("button", { name: "Not applied 2" }));
    expect(shownNames()).toEqual(["Bhavin Shah", "Diya Mehta"]);
    await user.click(within(streamFilter()).getByRole("button", { name: "Medical" }));
    await user.type(search(), "999988887777");
    expect(shownNames()).toEqual(["Bhavin Shah"]);

    await user.click(screen.getByRole("button", { name: "Download this list" }));

    expect((await downloadedFile()).rows).toEqual([
      EXAM_DATA_EXPORT_HEADER,
      ["Bhavin Shah", "", "999988887777", "Gen", "Male", "Medical", "NEET", "Not applied", "", "Chose engineering", ""],
    ]);
    // Still nothing that records.
    expect(screen.queryByRole("group", { name: /^Status for / })).not.toBeInTheDocument();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("Download this list includes Other exams applied in list order", async () => {
    const user = await pick("View NEET", threeExams(), { students: fourStudents(), canEdit: false });

    await user.click(screen.getByRole("button", { name: "Download this list" }));

    expect((await downloadedFile()).rows).toEqual([
      EXAM_DATA_EXPORT_HEADER,
      ["Asha Patel", "2401001", "111122223333", "OBC", "Female", "Engineering", "NEET", "Applied", "NEET-1", "", "JEE Mains Session 1, KCET"],
      ["Bhavin Shah", "", "999988887777", "Gen", "Male", "Medical", "NEET", "Not applied", "", "Chose engineering", ""],
      ["Chirag Dave", "", "", "", "Male", "Not set", "NEET", "Not recorded", "", "", "KCET"],
      ["Diya Mehta", "2401004", "", "", "", "Medical", "NEET", "Not applied", "", "", ""],
    ]);
  });

  it("Change exam clears the filters and the search", async () => {
    const user = await record([]);
    await user.click(within(statusFilter()).getByRole("button", { name: "Not applied 2" }));
    await user.click(within(streamFilter()).getByRole("button", { name: "Medical" }));
    await user.type(search(), "bhavin");
    expect(shownNames()).toEqual(["Bhavin Shah"]);

    await user.click(screen.getByRole("button", { name: "Change exam" }));
    await user.click(screen.getByRole("button", { name: "Record for NEET" }));

    expect(shownNames()).toEqual(["Asha Patel", "Bhavin Shah", "Chirag Dave", "Diya Mehta"]);
    expect(statusPressed()).toEqual(["All 4"]);
    expect(
      within(streamFilter())
        .getAllByRole("button", { pressed: true })
        .map((button) => button.textContent),
    ).toEqual(["All"]);
    expect(search()).toHaveValue("");
  });

  it("never polls: after saves, the only requests are the first load and the saves themselves", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = await record([() => saved(3, { 8: notApplied() })]);
      await user.click(within(studentRow("Chirag Dave")).getByRole("button", { name: "Not applied" }));
      await waitFor(() => expect(pressed("Chirag Dave")).toEqual(["Not applied"]));

      await vi.advanceTimersByTimeAsync(10 * 60 * 1000);

      expect(mockFetch).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
