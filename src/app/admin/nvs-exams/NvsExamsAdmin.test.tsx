import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import NvsExamsAdmin from "./NvsExamsAdmin";

// The `/admin/nvs-exams` screen (#613, PRD §7) with `fetch` stubbed: what it
// asks for and what it shows. Expected text is written by hand from the PRD's
// wording, never recomputed.
const mockFetch = vi.fn();

/** One NVS Exam as `GET /api/admin/nvs-exams` sends it. */
const exam = (overrides: Record<string, unknown> = {}) => ({
  id: 1,
  name: "NEET",
  examPreparingFor: "Medical",
  opensOn: null,
  closesOn: null,
  windowState: "dates_not_set",
  inToRecord: false,
  visible: true,
  ...overrides,
});

/** An exam the list offers to add, as `GET /api/admin/nvs-exams` sends it. */
type Addable = { examId: number; examSession: number | null; name: string };

const response = (exams: ReturnType<typeof exam>[], today = "2026-12-10", addableExams: Addable[] = []) => ({
  examYear: 2027,
  academicYear: "2026-2027",
  today,
  exams,
  addableExams,
});

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const failed = (status: number) => ({ ok: false, status, json: async () => ({ error: "Failed to load NVS Exams" }) });

beforeEach(() => {
  mockFetch.mockReset();
  vi.stubGlobal("fetch", mockFetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The number shown against a summary label. */
async function summaryCount(label: string) {
  const summary = await screen.findByRole("region", { name: "Summary" });
  const term = within(summary).getByText(label, { selector: "dt" });
  return term.nextElementSibling?.textContent;
}

/** The table row of the NVS Exam with this name. */
async function rowOf(name: string) {
  const header = await screen.findByRole("rowheader", { name });
  return header.closest("tr")!;
}

/** The NVS Exam names, in the order the table lists them. */
const rowNames = async () => (await screen.findAllByRole("rowheader")).map((header) => header.textContent);

describe("NvsExamsAdmin", () => {
  it("loads the year's NVS Exams from the admin read, never cached", async () => {
    mockFetch.mockResolvedValue(ok(response([exam()])));

    render(<NvsExamsAdmin readOnly={false} />);

    await rowOf("NEET");
    expect(mockFetch).toHaveBeenCalledWith("/api/admin/nvs-exams", { cache: "no-store" });
  });

  it("lists the 15 seeded exams with no dates in the order sent, all of them Dates not set", async () => {
    const names = [
      "JEE Mains Session 1",
      "JEE Mains Session 2",
      "JEE Advanced",
      "MHT CET",
      "KCET",
      "WBJEE",
      "GUJCET",
      "NEET",
      "CA",
      "CLAT",
      "NDA",
      "CUET",
      "NEST",
      "NIFTEE",
      "NCHMJEE",
    ];
    mockFetch.mockResolvedValue(ok(response(names.map((name, index) => exam({ id: index + 1, name })))));

    render(<NvsExamsAdmin readOnly={false} />);

    expect(await rowNames()).toEqual(names);
    expect(await summaryCount("Open now")).toBe("0");
    expect(await summaryCount("Opening soon")).toBe("0");
    expect(await summaryCount("Closed")).toBe("0");
    expect(await summaryCount("Dates not set")).toBe("15");
    expect(await summaryCount("In To record")).toBe("0");
  });

  // today = 10 Dec 2026 (IST). Window state and In To record as the server works them out.
  const mixedYear = () => [
    exam({
      id: 1,
      name: "JEE Mains Session 1",
      examPreparingFor: "Engineering",
      opensOn: "2026-11-01",
      closesOn: "2026-11-28",
      windowState: "closed",
      inToRecord: true,
    }),
    exam({
      id: 2,
      name: "NEET",
      examPreparingFor: "Medical",
      opensOn: "2026-12-01",
      closesOn: "2026-12-28",
      windowState: "open",
      inToRecord: true,
    }),
    exam({
      id: 3,
      name: "CA",
      examPreparingFor: "CA",
      opensOn: "2026-12-20",
      closesOn: "2027-01-05",
      windowState: "opening_soon",
      inToRecord: false,
    }),
    exam({
      id: 4,
      name: "CLAT",
      examPreparingFor: "CLAT",
      opensOn: "2026-11-01",
      closesOn: "2026-11-18",
      windowState: "closed",
      inToRecord: false,
    }),
    exam({
      id: 5,
      name: "NDA",
      examPreparingFor: "NDA",
      opensOn: "2026-12-01",
      closesOn: "2026-12-05",
      windowState: "closed",
      inToRecord: false,
      visible: false,
    }),
    exam({
      id: 6,
      name: "CUET",
      examPreparingFor: null,
      opensOn: "2026-12-01",
      closesOn: null,
      windowState: "dates_not_set",
      inToRecord: false,
    }),
    exam({
      id: 7,
      name: "NEST",
      examPreparingFor: null,
      opensOn: "2026-12-01",
      closesOn: "2026-12-31",
      windowState: "open",
      inToRecord: false,
    }),
  ];

  /** One row's cells, as text, after the name. */
  const cellsOf = async (name: string) =>
    Array.from((await rowOf(name)).querySelectorAll("td")).map((cell) => cell.textContent);

  it("shows each exam's tag, dates, registration status and switch wording for today", async () => {
    mockFetch.mockResolvedValue(ok(response(mixedYear())));

    render(<NvsExamsAdmin readOnly={false} />);

    // Exam Preparing For | Opens | Closes | Registration | In To record | Visible to schools
    expect(await cellsOf("JEE Mains Session 1")).toEqual([
      "Engineering",
      "",
      "",
      "Closed · 28 Nov",
      "Turn off when collection is done",
      "VisibleHide",
    ]);
    expect(await cellsOf("NEET")).toEqual(["Medical", "", "", "Open now · closes 28 Dec", "", "VisibleHide"]);
    expect(await cellsOf("CA")).toEqual([
      "CA",
      "",
      "",
      "Opening soon · 20 Dec",
      "Turns on by itself 20 Dec",
      "VisibleHide",
    ]);
    expect(await cellsOf("CLAT")).toEqual(["CLAT", "", "", "Closed · 18 Nov", "", "VisibleHide"]);
    expect(await cellsOf("CUET")).toEqual([
      "—",
      "",
      "",
      "Dates not set",
      "Set dates first; turns on when registration opens",
      "VisibleHide",
    ]);
    expect(await cellsOf("NEST")).toEqual(["—", "", "", "Open now · closes 31 Dec", "", "VisibleHide"]);

    // The date inputs hold the stored dates; an unset one is empty.
    const cuet = within(await rowOf("CUET"));
    expect(cuet.getByLabelText("Opens for CUET")).toHaveValue("2026-12-01");
    expect(cuet.getByLabelText("Closes for CUET")).toHaveValue("");
    const ca = within(await rowOf("CA"));
    expect(ca.getByLabelText("Opens for CA")).toHaveValue("2026-12-20");
    expect(ca.getByLabelText("Closes for CA")).toHaveValue("2027-01-05");

    // The switch shows the effective In To record.
    const switchOf = async (name: string) =>
      within(await rowOf(name)).getByRole("switch", { name: `In To record for ${name}` });
    expect(await switchOf("JEE Mains Session 1")).toBeChecked();
    expect(await switchOf("NEET")).toBeChecked();
    expect(await switchOf("CA")).not.toBeChecked();
    expect(await switchOf("CLAT")).not.toBeChecked();
    expect(await switchOf("NEST")).not.toBeChecked();
  });

  it("counts every exam, hidden included, in exactly one window state, and only effective switches as In To record", async () => {
    mockFetch.mockResolvedValue(ok(response(mixedYear())));

    render(<NvsExamsAdmin readOnly={false} />);

    // Open: NEET, NEST. Opening soon: CA. Closed: JEE Mains Session 1, CLAT, NDA (hidden). Dates not set: CUET.
    expect(await summaryCount("Open now")).toBe("2");
    expect(await summaryCount("Opening soon")).toBe("1");
    expect(await summaryCount("Closed")).toBe("3");
    expect(await summaryCount("Dates not set")).toBe("1");
    // JEE Mains Session 1 and NEET.
    expect(await summaryCount("In To record")).toBe("2");
  });

  it("lists a hidden exam greyed out except its visibility cell, with its switch off", async () => {
    mockFetch.mockResolvedValue(ok(response(mixedYear())));

    render(<NvsExamsAdmin readOnly={false} />);

    const nda = await rowOf("NDA");
    expect(await cellsOf("NDA")).toEqual(["NDA", "", "", "Closed · 5 Dec", "", "HiddenMake visible"]);
    expect(within(nda).getByRole("switch", { name: "In To record for NDA" })).not.toBeChecked();

    const [name, ...cells] = Array.from(nda.querySelectorAll("th, td"));
    const visibilityCell = cells.pop()!;
    for (const cell of [name, ...cells]) expect(cell).toHaveClass("opacity-50");
    expect(visibilityCell).not.toHaveClass("opacity-50");

    // A visible row is not greyed.
    for (const cell of Array.from((await rowOf("CLAT")).querySelectorAll("th, td"))) {
      expect(cell).not.toHaveClass("opacity-50");
    }
  });

  it("shows a hidden exam's switch off even if it is sent as on", async () => {
    mockFetch.mockResolvedValue(
      ok(
        response([
          exam({
            id: 5,
            name: "NDA",
            opensOn: "2026-12-01",
            closesOn: "2026-12-20",
            windowState: "open",
            inToRecord: true,
            visible: false,
          }),
        ]),
      ),
    );

    render(<NvsExamsAdmin readOnly={false} />);

    expect(within(await rowOf("NDA")).getByRole("switch", { name: "In To record for NDA" })).not.toBeChecked();
    expect(await summaryCount("In To record")).toBe("0");
    expect(await summaryCount("Open now")).toBe("1");
  });

  it("gives a read-only admin every value with no working control", async () => {
    mockFetch.mockResolvedValue(ok(response(mixedYear())));

    render(<NvsExamsAdmin readOnly />);

    await rowOf("NEET");
    const table = screen.getByRole("table");
    const controls = [
      ...within(table).getAllByLabelText(/^(Opens|Closes) for /),
      ...within(table).getAllByRole("switch"),
      ...within(table).getAllByRole("button", { name: /^(Hide|Make visible)$/ }),
    ];
    // 7 exams × (2 dates + 1 switch + 1 visibility button).
    expect(controls).toHaveLength(28);
    for (const control of controls) expect(control).toBeDisabled();
    expect(within(await rowOf("CA")).getByLabelText("Opens for CA")).toHaveValue("2026-12-20");
    expect(within(await rowOf("NEET")).getByRole("switch", { name: "In To record for NEET" })).toBeChecked();
  });

  it("lets an admin use the dates and visibility of every exam, and the switch only of a visible exam that has opened", async () => {
    mockFetch.mockResolvedValue(ok(response(mixedYear())));

    render(<NvsExamsAdmin readOnly={false} />);

    await rowOf("NEET");
    const table = screen.getByRole("table");
    for (const control of [
      ...within(table).getAllByLabelText(/^(Opens|Closes) for /),
      ...within(table).getAllByRole("button", { name: /^(Hide|Make visible)$/ }),
    ]) {
      expect(control).toBeEnabled();
    }
    const switchOf = async (name: string) =>
      within(await rowOf(name)).getByRole("switch", { name: `In To record for ${name}` });
    // Opened and visible: open (NEET, NEST) or closed (JEE Mains Session 1, CLAT).
    for (const name of ["JEE Mains Session 1", "NEET", "CLAT", "NEST"]) expect(await switchOf(name)).toBeEnabled();
    // Opening soon (CA), Dates not set (CUET), hidden (NDA).
    for (const name of ["CA", "CUET", "NDA"]) expect(await switchOf(name)).toBeDisabled();
  });

  it.each([
    ["an error status", () => mockFetch.mockResolvedValueOnce(failed(500))],
    ["a network failure", () => mockFetch.mockRejectedValueOnce(new TypeError("Failed to fetch"))],
  ])("shows an error with Retry after %s, and Retry loads again", async (_label, fail) => {
    fail();
    mockFetch.mockResolvedValueOnce(ok(response([exam()])));
    const user = userEvent.setup();

    render(<NvsExamsAdmin readOnly={false} />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't load NVS Exams. Please try again.");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();

    await user.click(within(alert).getByRole("button", { name: "Retry" }));

    await rowOf("NEET");
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("says so when the year has no NVS Exams", async () => {
    mockFetch.mockResolvedValue(ok(response([])));

    render(<NvsExamsAdmin readOnly={false} />);

    expect(await screen.findByText("No NVS Exams on this year's list yet.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("tells a read-only admin they can look but not change anything", async () => {
    mockFetch.mockResolvedValue(ok(response([exam()])));

    const { unmount } = render(<NvsExamsAdmin readOnly />);
    expect(await screen.findByText("View only: you can see every NVS Exam but not change them.")).toBeInTheDocument();
    unmount();

    render(<NvsExamsAdmin readOnly={false} />);
    await rowOf("NEET");
    expect(screen.queryByText(/^View only/)).not.toBeInTheDocument();
  });
});

/** Types a whole date into a date input in one step, then leaves it, which saves. */
function setDate(input: HTMLElement, value: string) {
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
}

/** The request the screen sent to change NVS Exam `id`. */
function changeRequests() {
  return mockFetch.mock.calls
    .filter(([url]) => String(url).startsWith("/api/admin/nvs-exams/"))
    .map(([url, init]) => ({ url, method: init.method, body: JSON.parse(init.body) }));
}

describe("NvsExamsAdmin — changes", () => {
  // today = 10 Dec 2026 (IST).
  const neet = (overrides: Record<string, unknown> = {}) =>
    exam({ id: 8, name: "NEET", opensOn: "2026-12-01", closesOn: "2026-12-28", windowState: "open", inToRecord: true, ...overrides });
  const ca = (overrides: Record<string, unknown> = {}) =>
    exam({ id: 9, name: "CA", examPreparingFor: "CA", ...overrides });

  /** A change's answer: the changed exam as stored. */
  const changed = (row: ReturnType<typeof exam>) => ok({ exam: row });

  /** First the list, then each change's answer in turn. */
  function answers(first: unknown[], ...after: unknown[]) {
    mockFetch.mockResolvedValueOnce(ok(response(first as ReturnType<typeof exam>[])));
    for (const answer of after) mockFetch.mockResolvedValueOnce(answer);
  }

  it("saves a date when its input is left, sending both dates, and shows the row and summary from the answer", async () => {
    answers(
      [neet(), ca()],
      changed(ca({ opensOn: "2026-12-05", closesOn: null })),
      changed(ca({ opensOn: "2026-12-05", closesOn: "2026-12-31", windowState: "open", inToRecord: true })),
    );

    render(<NvsExamsAdmin readOnly={false} />);
    const row = within(await rowOf("CA"));

    // One date alone saves; the exam stays Dates not set.
    setDate(row.getByLabelText("Opens for CA"), "2026-12-05");
    expect(await within(await rowOf("CA")).findByText("Dates not set")).toBeInTheDocument();
    expect(changeRequests()).toEqual([
      { url: "/api/admin/nvs-exams/9", method: "PATCH", body: { opensOn: "2026-12-05", closesOn: null } },
    ]);
    expect(await summaryCount("Dates not set")).toBe("1");

    setDate(within(await rowOf("CA")).getByLabelText("Closes for CA"), "2026-12-31");

    expect(await within(await rowOf("CA")).findByText("Open now · closes 31 Dec")).toBeInTheDocument();
    expect(changeRequests()[1]).toEqual({
      url: "/api/admin/nvs-exams/9",
      method: "PATCH",
      body: { opensOn: "2026-12-05", closesOn: "2026-12-31" },
    });
    expect(await summaryCount("Open now")).toBe("2");
    expect(await summaryCount("Dates not set")).toBe("0");
    expect(await summaryCount("In To record")).toBe("2");
    expect(within(await rowOf("CA")).getByRole("switch", { name: "In To record for CA" })).toBeChecked();
  });

  it("sends null for a cleared date", async () => {
    answers([neet()], changed(neet({ closesOn: null, windowState: "dates_not_set", inToRecord: false })));

    render(<NvsExamsAdmin readOnly={false} />);
    setDate(within(await rowOf("NEET")).getByLabelText("Closes for NEET"), "");

    expect(await within(await rowOf("NEET")).findByText("Dates not set")).toBeInTheDocument();
    expect(changeRequests()).toEqual([
      { url: "/api/admin/nvs-exams/8", method: "PATCH", body: { opensOn: "2026-12-01", closesOn: null } },
    ]);
  });

  it("flags Closes before Opens and does not save it", async () => {
    answers([neet()]);

    render(<NvsExamsAdmin readOnly={false} />);
    const row = within(await rowOf("NEET"));
    setDate(row.getByLabelText("Closes for NEET"), "2026-11-30");

    expect(row.getByRole("alert")).toHaveTextContent("Closes is before Opens. Not saved.");
    expect(row.getByLabelText("Closes for NEET")).toHaveAttribute("aria-invalid", "true");
    expect(changeRequests()).toEqual([]);
    // The saved state is unchanged.
    expect(row.getByText("Open now · closes 28 Dec")).toBeInTheDocument();
  });

  it("shows an error and the saved dates again when a date save fails", async () => {
    answers([neet()], failed(502));

    render(<NvsExamsAdmin readOnly={false} />);
    const row = within(await rowOf("NEET"));
    setDate(row.getByLabelText("Opens for NEET"), "2026-12-15");

    expect(await row.findByRole("alert")).toHaveTextContent("Couldn't save NEET. Please try again.");
    expect(row.getByLabelText("Opens for NEET")).toHaveValue("2026-12-01");
  });

  it("switches In To record off, and back on", async () => {
    answers(
      [neet()],
      changed(neet({ inToRecord: false })),
      changed(neet({ inToRecord: true })),
    );
    const user = userEvent.setup();

    render(<NvsExamsAdmin readOnly={false} />);
    await user.click(within(await rowOf("NEET")).getByRole("switch", { name: "In To record for NEET" }));

    await within(await rowOf("NEET")).findByRole("switch", { name: "In To record for NEET", checked: false });
    expect(await summaryCount("In To record")).toBe("0");

    await user.click(within(await rowOf("NEET")).getByRole("switch", { name: "In To record for NEET" }));
    await within(await rowOf("NEET")).findByRole("switch", { name: "In To record for NEET", checked: true });
    expect(await summaryCount("In To record")).toBe("1");

    expect(changeRequests()).toEqual([
      { url: "/api/admin/nvs-exams/8", method: "PATCH", body: { inToRecord: false } },
      { url: "/api/admin/nvs-exams/8", method: "PATCH", body: { inToRecord: true } },
    ]);
  });

  it("hides an exam: the row greys and its switch turns off and disables; Make visible brings it back", async () => {
    answers(
      [neet()],
      changed(neet({ visible: false, inToRecord: false })),
      changed(neet({ inToRecord: false })),
    );
    const user = userEvent.setup();

    render(<NvsExamsAdmin readOnly={false} />);
    await user.click(within(await rowOf("NEET")).getByRole("button", { name: "Hide" }));

    const hidden = within(await rowOf("NEET"));
    await hidden.findByRole("button", { name: "Make visible" });
    expect(hidden.getByText("Hidden")).toBeInTheDocument();
    const toggle = hidden.getByRole("switch", { name: "In To record for NEET" });
    expect(toggle).not.toBeChecked();
    expect(toggle).toBeDisabled();
    expect(screen.getByRole("rowheader", { name: "NEET" })).toHaveClass("opacity-50");
    expect(await summaryCount("In To record")).toBe("0");

    await user.click(hidden.getByRole("button", { name: "Make visible" }));

    const shown = within(await rowOf("NEET"));
    await shown.findByRole("button", { name: "Hide" });
    expect(shown.getByText("Visible")).toBeInTheDocument();
    // Made visible after it opened: off until an Admin turns it on, and the switch works.
    expect(shown.getByRole("switch", { name: "In To record for NEET" })).not.toBeChecked();
    expect(shown.getByRole("switch", { name: "In To record for NEET" })).toBeEnabled();
    expect(screen.getByRole("rowheader", { name: "NEET" })).not.toHaveClass("opacity-50");

    expect(changeRequests()).toEqual([
      { url: "/api/admin/nvs-exams/8", method: "PATCH", body: { visible: false } },
      { url: "/api/admin/nvs-exams/8", method: "PATCH", body: { visible: true } },
    ]);
  });

  it.each([
    ["answers first", () => changed(neet({ visible: false, inToRecord: false }))],
    ["fails first", () => failed(500)],
  ])("keeps a slow date save on one row when another row's save %s", async (label, otherAnswer) => {
    let answerCaDates!: (answer: unknown) => void;
    mockFetch.mockResolvedValueOnce(ok(response([neet(), ca()])));
    mockFetch.mockImplementationOnce(() => new Promise((resolve) => (answerCaDates = resolve)));
    mockFetch.mockResolvedValueOnce(otherAnswer());
    mockFetch.mockResolvedValueOnce(
      changed(ca({ opensOn: "2026-12-05", closesOn: "2026-12-31", windowState: "open", inToRecord: true })),
    );
    const user = userEvent.setup();

    render(<NvsExamsAdmin readOnly={false} />);
    // CA's Opens is saved, slowly; meanwhile NEET is hidden, and that answer comes back first.
    setDate(within(await rowOf("CA")).getByLabelText("Opens for CA"), "2026-12-05");
    await user.click(within(await rowOf("NEET")).getByRole("button", { name: "Hide" }));
    if (label === "answers first") await within(await rowOf("NEET")).findByRole("button", { name: "Make visible" });
    else await within(await rowOf("NEET")).findByRole("alert");
    answerCaDates(changed(ca({ opensOn: "2026-12-05", closesOn: null })));

    // CA shows its saved Opens…
    await vi.waitFor(async () => expect(within(await rowOf("CA")).getByRole("button", { name: "Hide" })).toBeEnabled());
    expect(within(await rowOf("CA")).getByLabelText("Opens for CA")).toHaveValue("2026-12-05");
    expect(within(await rowOf("NEET")).getByText(label === "answers first" ? "Hidden" : "Visible")).toBeInTheDocument();

    // …so changing its Closes sends that Opens, not the old one.
    setDate(within(await rowOf("CA")).getByLabelText("Closes for CA"), "2026-12-31");
    expect(await within(await rowOf("CA")).findByText("Open now · closes 31 Dec")).toBeInTheDocument();
    expect(changeRequests()).toEqual([
      { url: "/api/admin/nvs-exams/9", method: "PATCH", body: { opensOn: "2026-12-05", closesOn: null } },
      { url: "/api/admin/nvs-exams/8", method: "PATCH", body: { visible: false } },
      { url: "/api/admin/nvs-exams/9", method: "PATCH", body: { opensOn: "2026-12-05", closesOn: "2026-12-31" } },
    ]);
  });

  it("says the dates were saved when the server saved them but not the rest, and reloads the list", async () => {
    answers(
      [neet()],
      {
        ok: false,
        status: 500,
        json: async () => ({
          error: "The dates were saved, but In To record was not updated. Please save the dates again.",
          datesSaved: true,
        }),
      },
      ok(response([neet({ opensOn: "2026-12-15", windowState: "opening_soon", inToRecord: false })])),
    );

    render(<NvsExamsAdmin readOnly={false} />);
    setDate(within(await rowOf("NEET")).getByLabelText("Opens for NEET"), "2026-12-15");

    const row = within(await rowOf("NEET"));
    expect(await row.findByRole("alert")).toHaveTextContent(
      "The dates were saved, but In To record was not updated. Please save the dates again.",
    );
    expect(await row.findByText("Opening soon · 15 Dec")).toBeInTheDocument();
    expect(row.getByLabelText("Opens for NEET")).toHaveValue("2026-12-15");
    expect(mockFetch.mock.calls.filter(([url]) => url === "/api/admin/nvs-exams")).toHaveLength(2);
  });

  // QA-06: Chromium reports each keystroke of a typed date as a change, with
  // partial years (`0002-01-15`, `0020-…`, `0202-…`) on the way to `2027-…`,
  // and `""` while a part is missing.
  it("saves nothing while a date is typed key by key, then the whole date once when the input is left", async () => {
    answers([neet(), ca()], changed(ca({ opensOn: "2027-01-15", closesOn: null })));

    render(<NvsExamsAdmin readOnly={false} />);
    const opens = within(await rowOf("CA")).getByLabelText("Opens for CA");
    opens.focus();
    for (const value of ["", "0002-01-15", "0020-01-15", "0202-01-15", "2027-01-15"]) {
      fireEvent.change(opens, { target: { value } });
      expect(opens).toBeEnabled();
      expect(within(await rowOf("CA")).queryByRole("alert")).not.toBeInTheDocument();
    }
    expect(changeRequests()).toEqual([]);

    fireEvent.blur(opens);

    expect(await within(await rowOf("CA")).findByLabelText("Opens for CA")).toHaveValue("2027-01-15");
    await vi.waitFor(() =>
      expect(changeRequests()).toEqual([
        { url: "/api/admin/nvs-exams/9", method: "PATCH", body: { opensOn: "2027-01-15", closesOn: null } },
      ]),
    );
  });

  it("saves on Enter too", async () => {
    answers([neet(), ca()], changed(ca({ opensOn: "2027-01-15", closesOn: null })));

    render(<NvsExamsAdmin readOnly={false} />);
    const opens = within(await rowOf("CA")).getByLabelText("Opens for CA");
    fireEvent.change(opens, { target: { value: "2027-01-15" } });
    fireEvent.keyDown(opens, { key: "Enter" });

    await vi.waitFor(() =>
      expect(changeRequests()).toEqual([
        { url: "/api/admin/nvs-exams/9", method: "PATCH", body: { opensOn: "2027-01-15", closesOn: null } },
      ]),
    );
  });

  it.each(["0002-01-15", "0202-01-15", "1999-12-31"])(
    "never saves a date left with year %s: it puts the stored date back and says so",
    async (value) => {
      answers([neet()]);

      render(<NvsExamsAdmin readOnly={false} />);
      const row = within(await rowOf("NEET"));
      setDate(row.getByLabelText("Closes for NEET"), value);

      expect(row.getByRole("alert")).toHaveTextContent("Closes needs a whole date (year 2000 or later). Not saved.");
      expect(row.getByLabelText("Closes for NEET")).toHaveValue("2026-12-28");
      expect(row.getByText("Open now · closes 28 Dec")).toBeInTheDocument();
      expect(changeRequests()).toEqual([]);
    },
  );

  it("never clears a stored date when typing over it blanks the input on the way", async () => {
    answers([neet()], changed(neet({ closesOn: "2027-01-31" })));

    render(<NvsExamsAdmin readOnly={false} />);
    const closes = within(await rowOf("NEET")).getByLabelText("Closes for NEET");
    for (const value of ["", "0002-01-31", "0202-01-31", "2027-01-31"]) fireEvent.change(closes, { target: { value } });
    expect(changeRequests()).toEqual([]);
    fireEvent.blur(closes);

    await vi.waitFor(() =>
      expect(changeRequests()).toEqual([
        { url: "/api/admin/nvs-exams/8", method: "PATCH", body: { opensOn: "2026-12-01", closesOn: "2027-01-31" } },
      ]),
    );
  });

  it("never clears a stored date when the input is left half typed (the browser's badInput)", async () => {
    answers([neet()]);

    render(<NvsExamsAdmin readOnly={false} />);
    const row = within(await rowOf("NEET"));
    const closes = row.getByLabelText("Closes for NEET") as HTMLInputElement;
    fireEvent.change(closes, { target: { value: "" } });
    Object.defineProperty(closes, "validity", { configurable: true, value: { badInput: true } });
    fireEvent.blur(closes);

    expect(row.getByRole("alert")).toHaveTextContent("Closes needs a whole date (year 2000 or later). Not saved.");
    expect(closes).toHaveValue("2026-12-28");
    expect(changeRequests()).toEqual([]);
  });

  it("sends nothing when an input is left unchanged", async () => {
    answers([neet(), ca()]);

    render(<NvsExamsAdmin readOnly={false} />);
    fireEvent.blur(within(await rowOf("NEET")).getByLabelText("Opens for NEET"));
    fireEvent.blur(within(await rowOf("CA")).getByLabelText("Closes for CA"));

    expect(changeRequests()).toEqual([]);
  });

  it("keeps the date inputs enabled and focused while a save runs, and keeps what is typed meanwhile", async () => {
    let answerSave!: (answer: unknown) => void;
    mockFetch.mockResolvedValueOnce(ok(response([neet(), ca()])));
    mockFetch.mockImplementationOnce(() => new Promise((resolve) => (answerSave = resolve)));

    render(<NvsExamsAdmin readOnly={false} />);
    const row = within(await rowOf("CA"));
    setDate(row.getByLabelText("Opens for CA"), "2027-01-15");
    await vi.waitFor(() => expect(changeRequests()).toHaveLength(1));

    // Saving: the switch and Hide wait, the dates do not.
    expect(row.getByRole("button", { name: "Hide" })).toBeDisabled();
    const closes = row.getByLabelText("Closes for CA");
    expect(row.getByLabelText("Opens for CA")).toBeEnabled();
    expect(closes).toBeEnabled();
    closes.focus();
    fireEvent.change(closes, { target: { value: "2027-01-31" } });

    answerSave(changed(ca({ opensOn: "2027-01-15", closesOn: null })));
    await vi.waitFor(() => expect(row.getByRole("button", { name: "Hide" })).toBeEnabled());

    expect(closes).toHaveFocus();
    expect(closes).toHaveValue("2027-01-31");
    expect(row.getByLabelText("Opens for CA")).toHaveValue("2027-01-15");
  });

  it("flags Closes before Opens only once both are whole dates, and never sends it", async () => {
    answers([neet()]);

    render(<NvsExamsAdmin readOnly={false} />);
    const row = within(await rowOf("NEET"));
    const closes = row.getByLabelText("Closes for NEET");
    // Years on the way to 2026 are before Opens too, but are not whole dates.
    for (const value of ["0002-11-30", "0020-11-30", "0202-11-30"]) {
      fireEvent.change(closes, { target: { value } });
      expect(row.queryByRole("alert")).not.toBeInTheDocument();
    }
    fireEvent.change(closes, { target: { value: "2026-11-30" } });
    expect(row.getByRole("alert")).toHaveTextContent("Closes is before Opens. Not saved.");

    fireEvent.blur(closes);
    fireEvent.keyDown(closes, { key: "Enter" });

    expect(row.getByRole("alert")).toHaveTextContent("Closes is before Opens. Not saved.");
    expect(closes).toHaveAttribute("aria-invalid", "true");
    expect(changeRequests()).toEqual([]);
    expect(row.getByText("Open now · closes 28 Dec")).toBeInTheDocument();
  });

  it("shows an error and keeps the row as it was when a change is refused", async () => {
    answers([neet()], failed(409));
    const user = userEvent.setup();

    render(<NvsExamsAdmin readOnly={false} />);
    await user.click(within(await rowOf("NEET")).getByRole("button", { name: "Hide" }));

    const row = within(await rowOf("NEET"));
    expect(await row.findByRole("alert")).toHaveTextContent("Couldn't save NEET. Please try again.");
    expect(row.getByRole("button", { name: "Hide" })).toBeInTheDocument();
    expect(row.getByRole("switch", { name: "In To record for NEET" })).toBeChecked();
  });
});


describe("NvsExamsAdmin — Add exam", () => {
  // today = 10 Dec 2026 (IST).
  const ipmat: Addable = { examId: 120, examSession: null, name: "IPMAT" };
  const keam: Addable = { examId: 121, examSession: null, name: "KEAM" };
  const jeeMains2: Addable = { examId: 101, examSession: 2, name: "JEE Mains Session 2" };
  const jeeMains1 = () => exam({ id: 1, name: "JEE Mains Session 1", examPreparingFor: "Engineering" });
  const neet = () => exam({ id: 8, name: "NEET" });

  const addSection = async () => within(await screen.findByRole("region", { name: "Add exam" }));

  /** The `POST` requests the screen sent. */
  const addRequests = () =>
    mockFetch.mock.calls
      .filter(([url, init]) => url === "/api/admin/nvs-exams" && init?.method === "POST")
      .map(([url, init]) => ({ url, method: init.method, body: JSON.parse(init.body) }));

  it("offers in its dropdown exactly the exams the list says can still be added", async () => {
    mockFetch.mockResolvedValue(ok(response([jeeMains1(), neet()], "2026-12-10", [jeeMains2, ipmat, keam])));

    render(<NvsExamsAdmin readOnly={false} />);
    const add = await addSection();

    const options = within(add.getByLabelText("Exam")).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      "Pick an exam",
      "JEE Mains Session 2",
      "IPMAT",
      "KEAM",
    ]);
    expect(
      within(add.getByLabelText("Exam Preparing For")).getAllByRole("option").map((option) => option.textContent),
    ).toEqual(["None", "Engineering", "Medical", "CA", "CLAT", "NDA"]);
    expect(add.getByRole("button", { name: "Add exam" })).toBeDisabled();
  });

  it("adds an exam with its dates: the request sent, then the new row in list order and the summary from the answer", async () => {
    const user = userEvent.setup();
    mockFetch.mockResolvedValueOnce(ok(response([jeeMains1(), neet()], "2026-12-10", [ipmat, keam])));
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 201,
      json: async () =>
        response(
          [
            jeeMains1(),
            exam({
              id: 16,
              name: "IPMAT",
              examPreparingFor: "Engineering",
              opensOn: "2026-12-01",
              closesOn: "2026-12-20",
              windowState: "open",
              inToRecord: true,
            }),
            neet(),
          ],
          "2026-12-10",
          [keam],
        ),
    });

    render(<NvsExamsAdmin readOnly={false} />);
    const add = await addSection();
    await user.selectOptions(add.getByLabelText("Exam"), "IPMAT");
    await user.selectOptions(add.getByLabelText("Exam Preparing For"), "Engineering");
    fireEvent.change(add.getByLabelText("Opens"), { target: { value: "2026-12-01" } });
    fireEvent.change(add.getByLabelText("Closes"), { target: { value: "2026-12-20" } });
    await user.click(add.getByRole("button", { name: "Add exam" }));

    expect(await rowNames()).toEqual(["JEE Mains Session 1", "IPMAT", "NEET"]);
    await screen.findByRole("rowheader", { name: "IPMAT" });
    expect(addRequests()).toEqual([
      {
        url: "/api/admin/nvs-exams",
        method: "POST",
        body: { examId: 120, examSession: null, examPreparingFor: "Engineering", opensOn: "2026-12-01", closesOn: "2026-12-20" },
      },
    ]);
    expect(within(await rowOf("IPMAT")).getByText("Open now · closes 20 Dec")).toBeInTheDocument();
    expect(await summaryCount("Open now")).toBe("1");
    expect(await summaryCount("Dates not set")).toBe("2");
    expect(await summaryCount("In To record")).toBe("1");
    // IPMAT is no longer offered, and the form is empty again.
    const options = within((await addSection()).getByLabelText("Exam")).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual(["Pick an exam", "KEAM"]);
    expect((await addSection()).getByLabelText("Opens")).toHaveValue("");
  });

  it("adds a session of an exam with no dates and no Exam Preparing For: no date keys are sent", async () => {
    const user = userEvent.setup();
    mockFetch.mockResolvedValueOnce(ok(response([jeeMains1()], "2026-12-10", [jeeMains2])));
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 201,
      json: async () =>
        response([jeeMains1(), exam({ id: 16, name: "JEE Mains Session 2", examPreparingFor: null })], "2026-12-10", []),
    });

    render(<NvsExamsAdmin readOnly={false} />);
    const add = await addSection();
    await user.selectOptions(add.getByLabelText("Exam"), "JEE Mains Session 2");
    await user.click(add.getByRole("button", { name: "Add exam" }));

    await rowOf("JEE Mains Session 2");
    expect(addRequests()).toEqual([
      { url: "/api/admin/nvs-exams", method: "POST", body: { examId: 101, examSession: 2, examPreparingFor: null } },
    ]);
    expect(await screen.findByText("Every competitive exam is already on this year's list.")).toBeInTheDocument();
  });

  it("flags Closes before Opens and does not let the exam be added", async () => {
    const user = userEvent.setup();
    mockFetch.mockResolvedValueOnce(ok(response([neet()], "2026-12-10", [ipmat])));

    render(<NvsExamsAdmin readOnly={false} />);
    const add = await addSection();
    await user.selectOptions(add.getByLabelText("Exam"), "IPMAT");
    fireEvent.change(add.getByLabelText("Opens"), { target: { value: "2026-12-20" } });
    fireEvent.change(add.getByLabelText("Closes"), { target: { value: "2026-12-19" } });

    expect(add.getByRole("alert")).toHaveTextContent("Closes is before Opens.");
    expect(add.getByLabelText("Closes")).toHaveAttribute("aria-invalid", "true");
    expect(add.getByRole("button", { name: "Add exam" })).toBeDisabled();
    expect(addRequests()).toEqual([]);
  });

  it("does not let an exam be added while a date's year is still partial (QA-06)", async () => {
    const user = userEvent.setup();
    mockFetch.mockResolvedValueOnce(ok(response([neet()], "2026-12-10", [ipmat])));

    render(<NvsExamsAdmin readOnly={false} />);
    const add = await addSection();
    await user.selectOptions(add.getByLabelText("Exam"), "IPMAT");
    fireEvent.change(add.getByLabelText("Opens"), { target: { value: "0202-12-20" } });

    expect(add.getByRole("alert")).toHaveTextContent("Enter whole dates (year 2000 or later).");
    expect(add.getByRole("button", { name: "Add exam" })).toBeDisabled();
    expect(addRequests()).toEqual([]);
  });

  it("shows the refusal and keeps the list and the form as they were when adding fails", async () => {
    const user = userEvent.setup();
    mockFetch.mockResolvedValueOnce(ok(response([neet()], "2026-12-10", [ipmat])));
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: async () => ({ error: "This exam is already on this year's list" }),
    });

    render(<NvsExamsAdmin readOnly={false} />);
    const add = await addSection();
    await user.selectOptions(add.getByLabelText("Exam"), "IPMAT");
    await user.click(add.getByRole("button", { name: "Add exam" }));

    expect(await add.findByRole("alert")).toHaveTextContent(
      "Couldn't add IPMAT: This exam is already on this year's list",
    );
    expect(await rowNames()).toEqual(["NEET"]);
    expect(add.getByLabelText("Exam")).toHaveValue("120:");
  });

  it("gives a read-only admin no working Add exam", async () => {
    mockFetch.mockResolvedValue(ok(response([neet()], "2026-12-10", [ipmat])));

    render(<NvsExamsAdmin readOnly={true} />);
    const add = await addSection();

    expect(add.getByLabelText("Exam")).toBeDisabled();
    expect(add.getByLabelText("Exam Preparing For")).toBeDisabled();
    expect(add.getByLabelText("Opens")).toBeDisabled();
    expect(add.getByLabelText("Closes")).toBeDisabled();
    expect(add.getByRole("button", { name: "Add exam" })).toBeDisabled();
  });
});
