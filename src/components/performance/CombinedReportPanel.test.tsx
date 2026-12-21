import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReportJob as Job } from "@/types/cumulative-report";
import CombinedReportPanel from "./CombinedReportPanel";
import { visibleJobs } from "./ReportJobs";

function makeJob(overrides: Partial<Job> = {}): Job {
  return {
    job_id: overrides.job_id ?? "job-1",
    status: "done",
    student_count: 41,
    matched_count: 40,
    missing_count: 1,
    error: null,
    download_url: "https://example.com/report.pdf",
    created_at: "2026-08-21T18:22:39+05:30",
    updated_at: "2026-08-21T18:25:00+05:30",
    retry_count: 0,
    ...overrides,
  };
}

describe("visibleJobs", () => {
  it("shows only the newest finished report, hiding superseded downloads", () => {
    const jobs = [
      makeJob({ job_id: "old-1", created_at: "2026-08-17T21:48:26+05:30" }),
      makeJob({ job_id: "new", created_at: "2026-08-21T18:22:39+05:30" }),
      makeJob({ job_id: "old-2", created_at: "2026-08-21T14:43:58+05:30" }),
    ];

    expect(visibleJobs(jobs).map((j) => j.job_id)).toEqual(["new"]);
  });

  it("keeps the last good report downloadable while a regenerate is in flight", () => {
    const jobs = [
      makeJob({ job_id: "prev-done", created_at: "2026-08-21T18:22:39+05:30" }),
      makeJob({ job_id: "older-done", created_at: "2026-08-17T21:48:26+05:30" }),
      makeJob({
        job_id: "rebuild",
        status: "processing",
        download_url: null,
        created_at: "2026-08-22T10:00:00+05:30",
      }),
    ];

    expect(visibleJobs(jobs).map((j) => j.job_id)).toEqual(["rebuild", "prev-done"]);
  });

  it("keeps the last good report next to a failed rebuild", () => {
    const jobs = [
      makeJob({ job_id: "prev-done", created_at: "2026-08-21T18:22:39+05:30" }),
      makeJob({
        job_id: "failed",
        status: "errored",
        error: "boom",
        download_url: null,
        created_at: "2026-08-22T10:00:00+05:30",
      }),
    ];

    expect(visibleJobs(jobs).map((j) => j.job_id)).toEqual(["failed", "prev-done"]);
  });

  it("shows a lone in-flight or failed job when nothing has finished yet", () => {
    const jobs = [
      makeJob({
        job_id: "first-run",
        status: "queued",
        download_url: null,
        created_at: "2026-08-22T10:00:00+05:30",
      }),
    ];

    expect(visibleJobs(jobs).map((j) => j.job_id)).toEqual(["first-run"]);
  });

  it("returns nothing for no jobs", () => {
    expect(visibleJobs([])).toEqual([]);
  });
});

// The panel takes its verdict from GET; a read-only caller gets
// can_generate=false / read_only, and the API 403s generate and retry. The UI
// must not offer either click.
describe("CombinedReportPanel for a read-only caller", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubListResponse(body: Record<string, unknown>) {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => body,
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  const props = {
    schoolUdise: "27361106702",
    sessionId: "EnableStudents_abc",
    testName: "Test 1",
    grade: 12,
  };

  it("disables Generate with the read-only message and hides Retry on failed jobs", async () => {
    stubListResponse({
      jobs: [
        makeJob({ job_id: "failed", status: "errored", error: "boom", download_url: null }),
      ],
      session_end_time: "2026-06-23T18:03:00.000Z",
      can_generate: false,
      blocked_reason: "read_only",
      blocked_message: "Your access is read-only.",
    });

    render(<CombinedReportPanel {...props} />);

    const generate = await screen.findByRole("button", { name: /generate combined report/i });
    await waitFor(() => expect(generate).toBeDisabled());
    expect(screen.getByText("Your access is read-only.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /retry/i })).not.toBeInTheDocument();
  });

  it("still offers Retry to a full-access caller", async () => {
    stubListResponse({
      jobs: [
        makeJob({ job_id: "failed", status: "errored", error: "boom", download_url: null }),
      ],
      session_end_time: "2026-06-23T18:03:00.000Z",
      can_generate: true,
      blocked_reason: null,
      blocked_message: null,
    });

    render(<CombinedReportPanel {...props} />);

    expect(await screen.findByRole("button", { name: /retry/i })).toBeInTheDocument();
  });
});

describe("CombinedReportPanel on a shared JNV NVS session (403 nvs_shared_session)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const props = {
    schoolUdise: "27361106702",
    sessionId: "EnableStudents_shared",
    testName: "Shared Test",
    grade: 12,
  };

  it("shows a calm neutral notice instead of a red error alert or action buttons", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 403,
        json: async () => ({ error: "Access denied", code: "nvs_shared_session" }),
      }),
    );

    const { container } = render(<CombinedReportPanel {...props} />);

    const note = await screen.findByText(
      "Combined reports aren't available for tests shared with JNV NVS students.",
    );
    expect(note).toBeInTheDocument();
    expect(screen.queryByText("Failed to load reports")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /generate combined report/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /retry/i })).not.toBeInTheDocument();
    expect(container.querySelector(".bg-danger-bg")).toBeNull();
  });

  it("still shows the red error banner for other 403 responses", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 403,
        json: async () => ({ error: "Access denied" }),
      }),
    );

    const { container } = render(<CombinedReportPanel {...props} />);

    expect(await screen.findByText("Failed to load reports")).toBeInTheDocument();
    expect(container.querySelector(".bg-danger-bg")).not.toBeNull();
  });
});

describe("CombinedReportPanel generating", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** GETs answer `list`; the POST answers `post`. */
  function stub(list: object, post: { ok: boolean; body: object }) {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? { ok: post.ok, json: async () => post.body }
        : { ok: true, json: async () => list },
    );
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  const renderPanel = () =>
    render(<CombinedReportPanel schoolUdise="273" sessionId="s1" testName="Test 1" grade={12} program="JNV CoE" />);

  it("sends the test and cohort, then reads the jobs again", async () => {
    const fetchMock = stub({ jobs: [], can_generate: true }, { ok: true, body: {} });
    renderPanel();
    const button = await screen.findByRole("button", { name: "Generate combined report" });
    await waitFor(() => expect(button).toBeEnabled());
    await userEvent.click(button);
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({
      session_id: "s1",
      test_name: "Test 1",
      grade: 12,
      program: "JNV CoE",
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
  });

  it("regenerates a finished report, and shows the server's reason when refused", async () => {
    const fetchMock = stub(
      { jobs: [makeJob()], can_generate: false, blocked_reason: "already_generated", blocked_message: "exists" },
      { ok: false, body: { error: "Still building" } },
    );
    renderPanel();
    const button = await screen.findByRole("button", { name: "Regenerate" });
    await waitFor(() => expect(button).toBeEnabled());
    await userEvent.click(button);
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toMatchObject({ regenerate: true });
    expect(await screen.findByText("Still building")).toBeInTheDocument();
  });

  it("says when an open test's session ends", async () => {
    stub(
      {
        jobs: [],
        can_generate: false,
        blocked_reason: "session_not_ended",
        blocked_message: "Still open.",
        session_end_time: "2026-12-31T18:00:00Z",
      },
      { ok: true, body: {} },
    );
    renderPanel();
    expect(await screen.findByText(/Still open\. Session ends/)).toBeInTheDocument();
  });
});
