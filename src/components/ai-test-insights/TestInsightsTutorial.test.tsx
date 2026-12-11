import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import TestInsightsTutorial, { TUTORIAL_VIDEO_SRC } from "./TestInsightsTutorial";

describe("TestInsightsTutorial", () => {
  it("opens the tutorial video in a dialog and closes it again", async () => {
    const user = userEvent.setup();
    render(<TestInsightsTutorial />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Watch the 2-min tutorial/ }));
    const dialog = screen.getByRole("dialog", { name: "Test Insights: 2-min tutorial" });
    const video = dialog.querySelector("video");
    expect(video).not.toBeNull();
    expect(video?.getAttribute("src")).toBe(TUTORIAL_VIDEO_SRC);
    expect(video?.hasAttribute("controls")).toBe(true);

    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("closes on Escape", async () => {
    const user = userEvent.setup();
    render(<TestInsightsTutorial />);
    await user.click(screen.getByRole("button", { name: /Watch the 2-min tutorial/ }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
