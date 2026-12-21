import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CumulativeReport } from "@/types/cumulative-report";
import CumulativeReportCard from "./CumulativeReportCard";

const test = (label: string, date: string) => ({
  cms_test_id: label,
  session_ids: [label],
  test_ids: [label],
  name: label,
  label,
  date,
});
const TESTS = [test("AIAT-05", "2026-11-21"), test("Mock Test-01", "2026-12-07")];

const report = (over: Partial<CumulativeReport> = {}): CumulativeReport => ({
  design: "jee",
  tests: TESTS,
  jobs: [],
  session_end_time: null,
  can_generate: true,
  blocked_reason: null,
  blocked_message: null,
  ...over,
});
const job = (over: object = {}) => ({
  job_id: "j1",
  status: "done" as const,
  student_count: 50,
  matched_count: 49,
  missing_count: 1,
  error: null,
  download_url: "https://example.com/r.pdf",
  created_at: "2026-12-10T10:00:00Z",
  updated_at: "2026-12-10T10:05:00Z",
  retry_count: 0,
  school_code: "1",
  program: "EMRS CoE",
  grade: 12,
  design: "jee" as const,
  tests: TESTS,
  ...over,
});

/** GETs answer `reports`; POSTs answer `post`. */
function stub(reports: CumulativeReport[], post: { ok: boolean; body?: object } = { ok: true }) {
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
    init?.method === "POST"
      ? { ok: post.ok, json: async () => post.body ?? {} }
      : { ok: true, json: async () => ({ reports }) }
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const renderCard = (stream?: string) =>
  render(<CumulativeReportCard schoolUdise="273" grade={12} program="EMRS CoE" stream={stream} />);

afterEach(() => vi.unstubAllGlobals());

describe("CumulativeReportCard", () => {
  it("lists the tests each exam's report covers, with no picker", async () => {
    stub([report(), report({ design: "neet" })]);
    renderCard();
    expect(await screen.findByText("JEE Main · 2 tests")).toBeInTheDocument();
    expect(screen.getByText("NEET · 2 tests")).toBeInTheDocument();
    expect(screen.getAllByText("AIAT-05 (21 Nov), Mock Test-01 (7 Dec)")).toHaveLength(2);
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("keeps only the filtered stream's exam", async () => {
    stub([report(), report({ design: "neet" })]);
    renderCard("pcb");
    expect(await screen.findByText("NEET · 2 tests")).toBeInTheDocument();
    expect(screen.queryByText(/JEE Main/)).not.toBeInTheDocument();
  });

  it("shows nothing when there is no report to offer", async () => {
    const fetchMock = stub([]);
    const { container } = renderCard();
    expect(screen.getByText("Loading…")).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it("holds no place for a cohort that never has this report", async () => {
    stub([]);
    const { container } = render(<CumulativeReportCard schoolUdise="273" grade={10} program="EMRS CoE" />);
    expect(container).toBeEmptyDOMElement();
    await act(async () => {});
  });

  it("generates for the exam clicked, then reads the jobs again", async () => {
    const fetchMock = stub([report(), report({ design: "neet" })]);
    renderCard();
    await userEvent.click(await screen.findByRole("button", { name: "Generate cumulative: NEET" }));
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe("/api/quiz-analytics/273/cumulative-reports");
    expect(JSON.parse(String(init?.body))).toEqual({
      grade: 12,
      program: "EMRS CoE",
      design: "neet",
      regenerate: false,
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
  });

  it("offers Download and Regenerate once a report covers these tests", async () => {
    const fetchMock = stub([
      report({ jobs: [job()], can_generate: false, blocked_reason: "already_generated", blocked_message: "exists" }),
    ]);
    renderCard();
    expect(await screen.findByRole("link", { name: "Download" })).toHaveAttribute("href", "https://example.com/r.pdf");
    expect(screen.getByText("2 tests, up to Mock Test-01 (7 Dec)")).toBeInTheDocument();
    expect(screen.getByText("49 of 50 students · 1 with no result in these tests")).toBeInTheDocument();
    expect(screen.queryByText("exists")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Regenerate: JEE Main" }));
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toMatchObject({ regenerate: true });
  });

  it("says why it is blocked, and hides Retry from read-only callers", async () => {
    stub([
      report({
        jobs: [job({ status: "errored", download_url: null, error: "boom" })],
        can_generate: false,
        blocked_reason: "read_only",
        blocked_message: "Your access is read-only.",
      }),
    ]);
    renderCard();
    expect(await screen.findByText("Your access is read-only.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Generate cumulative/ })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });

  it("retries a failed report within its grade and program", async () => {
    const fetchMock = stub([report({ jobs: [job({ status: "errored", download_url: null, error: "boom" })] })]);
    renderCard();
    await userEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(fetchMock.mock.calls[1][0]).toBe(
      "/api/quiz-analytics/273/cumulative-reports/j1/retry?grade=12&program=EMRS+CoE"
    );
  });

  it("shows the server's reason when a POST fails, and a load failure", async () => {
    stub([report()], { ok: false, body: { error: "The latest test is still open." } });
    const view = renderCard();
    await userEvent.click(await screen.findByRole("button", { name: /Generate cumulative/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The latest test is still open.");
    view.unmount();

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) }));
    renderCard();
    expect(await screen.findByRole("alert")).toHaveTextContent("Failed to load the cumulative report");
  });

  it("keeps each exam's progress apart, so a started exam can't be started twice", async () => {
    let finishJee = () => {};
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method !== "POST") return { ok: true, json: async () => ({ reports: [report(), report({ design: "neet" })] }) };
      if (String(init.body).includes("jee")) await new Promise<void>((resolve) => (finishJee = resolve));
      return { ok: true, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", fetchMock);
    renderCard();
    const jee = await screen.findByRole("button", { name: "Generate cumulative: JEE Main" });
    await userEvent.click(jee);
    await userEvent.click(screen.getByRole("button", { name: "Generate cumulative: NEET" }));
    expect(jee).toBeDisabled();
    finishJee();
    await waitFor(() => expect(jee).toBeEnabled());
  });

  it("keeps one exam's error while the other exam's job is polled", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const fetchMock = stub(
        [report({ jobs: [job({ status: "processing", download_url: null })] }), report({ design: "neet" })],
        { ok: false, body: { error: "No active students found" } }
      );
      renderCard();
      await userEvent.click(await screen.findByRole("button", { name: "Generate cumulative: NEET" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("No active students found");
      const before = fetchMock.mock.calls.length;
      await act(() => vi.advanceTimersByTimeAsync(4500));
      expect(fetchMock.mock.calls.length).toBeGreaterThan(before);
      expect(screen.getByRole("alert")).toHaveTextContent("No active students found");
    } finally {
      vi.useRealTimers();
    }
  });

  it("offers no second Retry while the first is being sent", async () => {
    const posts = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method !== "POST")
          return { ok: true, json: async () => ({ reports: [report({ jobs: [job({ status: "errored", download_url: null })] })] }) };
        posts();
        return new Promise(() => {});
      })
    );
    renderCard();
    await userEvent.click(await screen.findByRole("button", { name: /retry/i }));
    expect(screen.queryByRole("button", { name: /retry/i })).not.toBeInTheDocument();
    expect(posts).toHaveBeenCalledTimes(1);
  });
});
