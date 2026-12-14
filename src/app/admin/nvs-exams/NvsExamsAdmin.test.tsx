import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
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

const response = (exams: ReturnType<typeof exam>[], today = "2026-12-10") => ({
  examYear: 2027,
  academicYear: "2026-2027",
  today,
  exams,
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

  it.each([
    ["an admin", false],
    ["a read-only admin", true],
  ])("gives %s every value with no working control yet", async (_label, readOnly) => {
    mockFetch.mockResolvedValue(ok(response(mixedYear())));

    render(<NvsExamsAdmin readOnly={readOnly} />);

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
