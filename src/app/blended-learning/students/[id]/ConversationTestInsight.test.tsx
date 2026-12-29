import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ConversationTestInsight } from "./ConversationTestInsight";

const INSIGHT = {
  requestKey: "bl-req-9",
  requestedAt: "2026-12-16T05:30:00Z",
  testCount: 4,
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
  vi.unstubAllGlobals();
  document.querySelectorAll("iframe").forEach((el) => el.remove());
});

describe("ConversationTestInsight", () => {
  it("renders header with date and test count and does not fetch until View is clicked", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ markdown: "## Next steps\n- Practice calculus" }));

    render(<ConversationTestInsight studentId={501} conversationId={12} testInsight={INSIGHT} />);

    expect(screen.getByText("Test Insight")).toBeInTheDocument();
    expect(screen.getByText("Made 16 Dec 2026 · from 4 tests")).toBeInTheDocument();
    expect(mockFetch).not.toHaveBeenCalled();

    const toggle = screen.getByRole("button", { name: "View" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(toggle);

    expect(await screen.findByText("Practice calculus")).toBeInTheDocument();
    expect(screen.getByText("AI-generated from test results and past conversations")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Download PDF" })).toHaveAttribute(
      "href",
      "/api/blended-learning/students/501/test-insights/requests/bl-req-9/pdf",
    );
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch).toHaveBeenCalledWith(
      "/api/blended-learning/students/501/test-insights/requests/bl-req-9/summary",
      { cache: "no-store" },
    );

    // Hide and re-open reuses the loaded text without fetching again.
    await userEvent.click(screen.getByRole("button", { name: "Hide" }));
    expect(screen.queryByText("Practice calculus")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "View" }));
    expect(screen.getByText("Practice calculus")).toBeInTheDocument();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("shows failure message with Retry when summary fetch fails and recovers on Retry", async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ error: "S3 failed" }, 502))
      .mockResolvedValueOnce(jsonResponse({ markdown: "Recovered text" }));

    render(
      <ConversationTestInsight
        studentId={501}
        conversationId={12}
        testInsight={{ ...INSIGHT, testCount: 1 }}
      />,
    );

    expect(screen.getByText("Made 16 Dec 2026 · from 1 test")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "View" }));

    expect(await screen.findByText("The Test Insight could not be loaded")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Recovered text")).toBeInTheDocument();
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("starts a hidden-iframe PDF download on Download PDF click", async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ markdown: "Some text" }))
      .mockResolvedValueOnce(jsonResponse({ url: "https://s3.example.test/presigned.pdf" }));

    render(<ConversationTestInsight studentId={501} conversationId={12} testInsight={INSIGHT} />);

    await userEvent.click(screen.getByRole("button", { name: "View" }));
    await screen.findByText("Some text");
    await userEvent.click(screen.getByRole("link", { name: "Download PDF" }));

    await waitFor(() => {
      const iframe = document.querySelector("iframe");
      expect(iframe).not.toBeNull();
      expect(iframe?.getAttribute("src")).toBe("https://s3.example.test/presigned.pdf");
    });
  });
});
