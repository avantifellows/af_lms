import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { useRouter } from "next/navigation";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useNotesNavigationGuard } from "./use-notes-navigation-guard";

// The shared leave guard for notes forms: catches ordinary in-app link clicks
// while `guardNeeded`, and skips links explicitly marked `data-no-leave-guard`
// so in-page actions like "Download PDF" run their own click handler.
type NotesRouter = ReturnType<typeof useRouter>;
const BACK_HREF = "/school/JNV001?tab=ai_test_insights";
const PDF_HREF = "/api/ai-test-insights/students/1005/requests/rk-1/pdf";

function GuardHarness({
  beforeNavigation,
  guardNeeded = true,
  onLeave,
  onDownloadClick,
  router,
}: {
  beforeNavigation: () => boolean | Promise<boolean>;
  guardNeeded?: boolean;
  onLeave?: () => void;
  onDownloadClick?: () => void;
  router: NotesRouter;
}) {
  useNotesNavigationGuard({ beforeNavigation, guardNeeded, onLeave, router });
  return (
    <div>
      <a href={BACK_HREF}>Back to AI Test Insights</a>
      <a
        href={PDF_HREF}
        data-no-leave-guard=""
        onClick={(event) => {
          event.preventDefault();
          onDownloadClick?.();
        }}
      >
        <span>Download PDF</span>
      </a>
    </div>
  );
}

type FakeNavigation = EventTarget & {
  traverseTo: ReturnType<typeof vi.fn>;
};

function stubBrowserNavigation(): FakeNavigation {
  const navigation = new EventTarget() as FakeNavigation;
  navigation.traverseTo = vi.fn(() => ({ committed: Promise.resolve() }));
  vi.stubGlobal("navigation", navigation);
  return navigation;
}

function dispatchTraverse(navigation: EventTarget, destinationKey: string) {
  const event = new Event("navigate", { cancelable: true }) as Event & {
    navigationType: string;
    destination: { key: string };
  };
  event.navigationType = "traverse";
  event.destination = { key: destinationKey };
  navigation.dispatchEvent(event);
  return event;
}

function TwoGuardsHarness({
  firstBeforeNavigation,
  secondBeforeNavigation,
  router,
}: {
  firstBeforeNavigation: () => boolean | Promise<boolean>;
  secondBeforeNavigation: () => boolean | Promise<boolean>;
  router: NotesRouter;
}) {
  useNotesNavigationGuard({ beforeNavigation: firstBeforeNavigation, guardNeeded: true, router });
  useNotesNavigationGuard({ beforeNavigation: secondBeforeNavigation, guardNeeded: true, router });
  return null;
}

describe("useNotesNavigationGuard", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it("skips a link marked data-no-leave-guard so its own click handler runs", () => {
    const push = vi.fn();
    const beforeNavigation = vi.fn(() => false);
    const onDownloadClick = vi.fn();
    render(
      <GuardHarness
        beforeNavigation={beforeNavigation}
        onDownloadClick={onDownloadClick}
        router={{ push } as unknown as NotesRouter}
      />,
    );

    fireEvent.click(screen.getByText("Download PDF"));

    expect(onDownloadClick).toHaveBeenCalledTimes(1);
    expect(beforeNavigation).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it("still guards an ordinary in-app link and leaves only when allowed", async () => {
    const push = vi.fn();
    const onLeave = vi.fn();
    const beforeNavigation = vi.fn<() => boolean>();
    render(
      <GuardHarness
        beforeNavigation={beforeNavigation}
        onLeave={onLeave}
        router={{ push } as unknown as NotesRouter}
      />,
    );

    beforeNavigation.mockReturnValueOnce(false);
    fireEvent.click(screen.getByRole("link", { name: "Back to AI Test Insights" }));
    await waitFor(() => expect(beforeNavigation).toHaveBeenCalledTimes(1));
    expect(push).not.toHaveBeenCalled();
    expect(onLeave).not.toHaveBeenCalled();

    beforeNavigation.mockReturnValueOnce(true);
    fireEvent.click(screen.getByRole("link", { name: "Back to AI Test Insights" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/school/JNV001?tab=ai_test_insights"));
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it("prompts once and runs traverseTo once when two guards are active on a traverse navigate event", async () => {
    const navigation = stubBrowserNavigation();
    const refresh = vi.fn();
    const firstBeforeNavigation = vi.fn(() => true);
    const secondBeforeNavigation = vi.fn(() => true);
    navigation.traverseTo.mockImplementationOnce((key: string) => {
      const replayed = dispatchTraverse(navigation, key);
      expect(replayed.defaultPrevented).toBe(false);
      return { committed: Promise.resolve() };
    });

    render(
      <TwoGuardsHarness
        firstBeforeNavigation={firstBeforeNavigation}
        secondBeforeNavigation={secondBeforeNavigation}
        router={{ push: vi.fn(), refresh } as unknown as NotesRouter}
      />,
    );

    const initial = dispatchTraverse(navigation, "prev-entry");
    expect(initial.defaultPrevented).toBe(true);

    await waitFor(() => expect(navigation.traverseTo).toHaveBeenCalledTimes(1));
    expect(navigation.traverseTo).toHaveBeenCalledWith("prev-entry");
    expect(firstBeforeNavigation.mock.calls.length + secondBeforeNavigation.mock.calls.length).toBe(1);
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  });
});
