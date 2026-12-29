import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { InsightRequestView } from "@/lib/ai-test-insights-shared";

import { TestInsightCard, type TestInsightCardState } from "./TestInsightCard";

const TESTS = [
  { id: "T9", name: "Full Syllabus Test 3", date: "2026-12-06", format: "full_syllabus_test" as const },
  { id: "T5", name: "Major Test 5", date: "2026-11-22", format: "major_test" as const },
];

const COMPLETED_A: InsightRequestView = {
  requestKey: "req-a",
  state: "completed",
  outcomeCode: null,
  selectedTestIds: ["T9", "T5"],
  requestedAt: "2026-12-16T05:30:00Z",
  requestedByName: "Faizan Mentor",
  finishedAt: "2026-12-16T05:33:00Z",
};

const RUNNING_B: InsightRequestView = {
  requestKey: "req-b",
  state: "running",
  outcomeCode: null,
  selectedTestIds: ["T9"],
  requestedAt: "2026-12-16T06:00:00Z",
  requestedByName: "Faizan Mentor",
  finishedAt: null,
};

const FAILED_B: InsightRequestView = {
  requestKey: "req-b",
  state: "failed",
  outcomeCode: "timed_out",
  selectedTestIds: ["T9"],
  requestedAt: "2026-12-16T06:00:00Z",
  requestedByName: "Faizan Mentor",
  finishedAt: "2026-12-16T06:20:00Z",
};

const mockFetch = vi.fn();

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", mockFetch);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("TestInsightCard", () => {
  it("renders before state with picker (all ticked), Generate button, and 4-minute note", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ tests: TESTS }));
    const onStateChange = vi.fn();

    render(
      <TestInsightCard
        studentId={501}
        kind="conversation"
        initialRequest={null}
        onStateChange={onStateChange}
      />,
    );

    expect(screen.getByRole("heading", { name: /Test Insight \(optional\)/ })).toBeInTheDocument();
    expect(screen.getByText(/Generate one to prepare for the call/)).toBeInTheDocument();

    const boxes = await screen.findAllByRole("checkbox");
    expect(boxes).toHaveLength(2);
    for (const box of boxes) expect(box).toBeChecked();
    expect(screen.getByText("Tests to include")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generate Test Insight" })).toBeEnabled();
    expect(screen.getByText("Takes about 4 minutes.")).toBeInTheDocument();
    expect(onStateChange).toHaveBeenLastCalledWith({ generating: false, attachableRequestKey: null });
  });

  it("shows one short line and no Generate button when the Student has no tests this year", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ tests: [] }));
    render(
      <TestInsightCard studentId={501} kind="conversation" initialRequest={null} onStateChange={vi.fn()} />,
    );

    expect(await screen.findByText(/no submitted Major, Full Syllabus or Mock tests this year/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Generate Test Insight" })).not.toBeInTheDocument();
  });

  it("shows Retry alert when tests fail to load and recovers on Retry", async () => {
    let testReads = 0;
    mockFetch.mockImplementation(async (url: string) => {
      if (url.endsWith("/requests")) return jsonResponse({ available: true, request: null, previous: null });
      testReads += 1;
      return testReads === 1 ? jsonResponse({ error: "boom" }, 502) : jsonResponse({ tests: TESTS });
    });
    const onStateChange = vi.fn();

    render(
      <TestInsightCard studentId={501} kind="conversation" initialRequest={null} onStateChange={onStateChange} />,
    );

    expect(await screen.findByText("Tests could not be loaded")).toBeInTheDocument();
    expect(onStateChange).toHaveBeenLastCalledWith({ generating: false, attachableRequestKey: null });

    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Full Syllabus Test 3")).toBeInTheDocument();
  });

  it("sets generating=true immediately on click and resets to false if POST is refused", async () => {
    let resolvePost!: (res: Response) => void;
    mockFetch.mockImplementation((url: string, init?: RequestInit) => {
      if (url.endsWith("/tests")) return Promise.resolve(jsonResponse({ tests: TESTS }));
      if (url.endsWith("/requests") && init?.method === "POST") {
        return new Promise<Response>((resolve) => {
          resolvePost = resolve;
        });
      }
      return Promise.reject(new Error(`Unexpected fetch: ${url}`));
    });
    const states: TestInsightCardState[] = [];

    render(
      <TestInsightCard
        studentId={501}
        kind="conversation"
        initialRequest={null}
        onStateChange={(s) => states.push(s)}
      />,
    );

    const generateBtn = await screen.findByRole("button", { name: "Generate Test Insight" });
    await userEvent.click(generateBtn);

    // Disabled starts at the click, before the POST answers.
    expect(states.at(-1)).toEqual({ generating: true, attachableRequestKey: null });
    expect(screen.getByText("Generating the Test Insight…")).toBeInTheDocument();
    expect(screen.getByText(/You can leave this page and come back\./)).toBeInTheDocument();
    expect(screen.getByText(/From 2 tests: Full Syllabus Test 3, Major Test 5/)).toBeInTheDocument();
    expect(screen.queryByText(/locked/i)).not.toBeInTheDocument();

    // Server refuses -> generating ends and refusal message shows.
    await act(async () => {
      resolvePost(jsonResponse({ error: "This student is not in a current batch of an active program." }, 422));
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This student is not in a current batch of an active program.",
    );
    expect(states.at(-1)).toEqual({ generating: false, attachableRequestKey: null });
  });

  it("renders Ready state with text, AI note, date/count, Download PDF, Generate again, and kind-aware saved note", async () => {
    mockFetch.mockImplementation(async (url: string) => {
      if (url.endsWith("/tests")) return jsonResponse({ tests: TESTS });
      if (url.endsWith("/requests/req-a/summary")) return jsonResponse({ markdown: "## Focus\n- Optics" });
      throw new Error(`Unexpected fetch: ${url}`);
    });
    const onStateChange = vi.fn();

    const { rerender } = render(
      <TestInsightCard
        studentId={501}
        kind="conversation"
        initialRequest={COMPLETED_A}
        onStateChange={onStateChange}
      />,
    );

    expect(await screen.findByText("Optics")).toBeInTheDocument();
    expect(screen.getByText("AI-generated from test results and past conversations")).toBeInTheDocument();
    expect(screen.getByText("Made 16 Dec 2026 · from 2 tests")).toBeInTheDocument();
    expect(screen.getByText("Saved with this conversation")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Download PDF" })).toHaveAttribute(
      "href",
      "/api/blended-learning/students/501/test-insights/requests/req-a/pdf",
    );
    expect(onStateChange).toHaveBeenLastCalledWith({ generating: false, attachableRequestKey: "req-a" });
    // No picker shown until "Generate again" is clicked.
    expect(screen.queryByText("Tests to include")).not.toBeInTheDocument();

    // Switching What happened to Attempt hides "Saved with this conversation".
    rerender(
      <TestInsightCard
        studentId={501}
        kind="attempt"
        initialRequest={COMPLETED_A}
        onStateChange={onStateChange}
      />,
    );
    expect(screen.queryByText("Saved with this conversation")).not.toBeInTheDocument();

    // Clicking "Generate again" opens the picker with Cancel; Cancel closes it.
    await userEvent.click(screen.getByRole("button", { name: "Generate again" }));
    expect(screen.getByText("Tests to include")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("Tests to include")).not.toBeInTheDocument();
  });

  it("preserves the previous Test Insight when Generate again fails, and keeps previous attachable", async () => {
    vi.useFakeTimers();
    let pollCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      if (url.endsWith("/tests")) return jsonResponse({ tests: TESTS });
      if (url.endsWith("/requests/req-b")) {
        pollCount += 1;
        return jsonResponse({ request: FAILED_B });
      }
      if (url.endsWith("/requests/req-a/summary")) return jsonResponse({ markdown: "Earlier insight text" });
      throw new Error(`Unexpected fetch: ${url}`);
    });
    const onStateChange = vi.fn();

    render(
      <TestInsightCard
        studentId={501}
        kind="conversation"
        initialRequest={RUNNING_B}
        initialPrevious={COMPLETED_A}
        onStateChange={onStateChange}
      />,
    );

    // While running, shows progress only (previous insight hidden, attachableRequestKey null).
    expect(screen.getByText("Generating the Test Insight…")).toBeInTheDocument();
    expect(screen.queryByText("Earlier insight text")).not.toBeInTheDocument();
    expect(onStateChange).toHaveBeenLastCalledWith({ generating: true, attachableRequestKey: null });

    // Poll returns failed -> shows failure + Try again AND previous Test Insight below it.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(pollCount).toBe(1);

    // Flush the summary fetch for previous insight.
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText("The Test Insight took too long and was stopped.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.getByText("Earlier insight text")).toBeInTheDocument();
    expect(onStateChange).toHaveBeenLastCalledWith({ generating: false, attachableRequestKey: "req-a" });
  });

  it("shows Mentor-appropriate message for unsupported_stream and allows Try again", async () => {
    const noStream: InsightRequestView = {
      ...FAILED_B,
      state: "no_data",
      outcomeCode: "unsupported_stream",
    };
    mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/tests")) return jsonResponse({ tests: TESTS });
      if (url.endsWith("/requests") && init?.method === "POST") {
        return jsonResponse({ outcome: "created", request: RUNNING_B }, 201);
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(
      <TestInsightCard
        studentId={501}
        kind="conversation"
        initialRequest={noStream}
        onStateChange={vi.fn()}
      />,
    );

    expect(screen.getByText(/stream is not set to Engineering/i)).toBeInTheDocument();
    expect(screen.queryByText(/Edit Student/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByText("Generating the Test Insight…")).toBeInTheDocument());
  });

  describe("when the page is behind the server", () => {
    /** Answers the card's reads; `state` is what the server has now. */
    function serve(current: { state: unknown }, post?: () => Promise<Response>) {
      mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
        if (url.endsWith("/tests")) return jsonResponse({ tests: TESTS });
        if (url.endsWith("/summary")) return jsonResponse({ markdown: "# Test Insight" });
        if (url.endsWith("/requests") && init?.method === "POST") return post!();
        if (url.endsWith("/requests")) return jsonResponse(current.state);
        return jsonResponse({}, 500);
      });
    }
    const NONE = { available: true, request: null, previous: null };
    const stateReads = () =>
      mockFetch.mock.calls.filter(([url, init]) => String(url).endsWith("/requests") && init?.method !== "POST").length;

    it("shows a run started since the page was loaded, as after the browser's Back", async () => {
      serve({ state: { available: true, request: RUNNING_B, previous: null } });
      const onStateChange = vi.fn();
      render(<TestInsightCard studentId={501} kind="conversation" initialRequest={null} onStateChange={onStateChange} />);

      expect(await screen.findByText("Generating the Test Insight…")).toBeInTheDocument();
      expect(onStateChange).toHaveBeenLastCalledWith({ generating: true, attachableRequestKey: null });
    });

    it("reads again when the tab is returned to and after a refused save", async () => {
      const current = { state: NONE as unknown };
      serve(current);
      const onStateChange = vi.fn();
      const card = (refusedSaves: number) => (
        <TestInsightCard
          studentId={501}
          kind="conversation"
          initialRequest={null}
          refusedSaves={refusedSaves}
          onStateChange={onStateChange}
        />
      );
      const { rerender } = render(card(0));
      await waitFor(() => expect(stateReads()).toBe(1));

      current.state = { available: true, request: COMPLETED_A, previous: null };
      act(() => void window.dispatchEvent(new Event("focus")));
      await waitFor(() =>
        expect(onStateChange).toHaveBeenLastCalledWith({ generating: false, attachableRequestKey: "req-a" }),
      );

      current.state = NONE;
      rerender(card(1));
      await waitFor(() =>
        expect(onStateChange).toHaveBeenLastCalledWith({ generating: false, attachableRequestKey: null }),
      );
    });

    it("shows the run when the answer to Generate was lost after it was created", async () => {
      const current = { state: NONE as unknown };
      serve(current, async () => {
        current.state = { available: true, request: RUNNING_B, previous: null };
        throw new TypeError("network");
      });
      const onStateChange = vi.fn();
      render(<TestInsightCard studentId={501} kind="conversation" initialRequest={null} onStateChange={onStateChange} />);

      await userEvent.click(await screen.findByRole("button", { name: "Generate Test Insight" }));
      await waitFor(() => expect(stateReads()).toBeGreaterThanOrEqual(2));
      expect(await screen.findByText("Generating the Test Insight…")).toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(onStateChange).toHaveBeenLastCalledWith({ generating: true, attachableRequestKey: null });
    });

    it("keeps what it shows when its state can't be read", async () => {
      mockFetch.mockImplementation(async (url: string) =>
        url.endsWith("/summary") ? jsonResponse({ markdown: "# Test Insight" }) : jsonResponse({}, 500),
      );
      const onStateChange = vi.fn();
      render(
        <TestInsightCard studentId={501} kind="conversation" initialRequest={COMPLETED_A} onStateChange={onStateChange} />,
      );
      await waitFor(() => expect(stateReads()).toBe(1));
      expect(onStateChange).toHaveBeenLastCalledWith({ generating: false, attachableRequestKey: "req-a" });
    });

    it("stops waiting when the run can't be read for 21 minutes, so the page is enabled again", async () => {
      vi.useFakeTimers();
      mockFetch.mockImplementation(async () => jsonResponse({}, 401));
      const onStateChange = vi.fn();
      render(
        <TestInsightCard studentId={501} kind="conversation" initialRequest={RUNNING_B} onStateChange={onStateChange} />,
      );
      await act(() => vi.advanceTimersByTimeAsync(20 * 60_000));
      expect(onStateChange).toHaveBeenLastCalledWith({ generating: true, attachableRequestKey: null });
      await act(() => vi.advanceTimersByTimeAsync(61_000));
      expect(onStateChange).toHaveBeenLastCalledWith({ generating: false, attachableRequestKey: null });
    });

    it("can't start a run while the Conversation is being saved", async () => {
      serve({ state: { available: true, request: COMPLETED_A, previous: null } });
      render(
        <TestInsightCard studentId={501} kind="conversation" initialRequest={COMPLETED_A} saving onStateChange={vi.fn()} />,
      );
      expect(await screen.findByRole("button", { name: "Generate again" })).toBeDisabled();
    });
  });
});
