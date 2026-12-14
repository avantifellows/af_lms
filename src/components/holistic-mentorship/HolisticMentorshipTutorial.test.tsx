import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import HolisticMentorshipTutorial from "./HolisticMentorshipTutorial";

describe("HolisticMentorshipTutorial", () => {
  it("moves through the Teacher guide and keeps the approved content", async () => {
    const user = userEvent.setup();
    render(<HolisticMentorshipTutorial audience="teacher" />);

    expect(screen.getByRole("heading", { name: "Open Holistic Mentorship" }))
      .toBeInTheDocument();
    expect(screen.getByRole("img", { name: /JNV Adilabad page/ })).toBeInTheDocument();
    expect(screen.getAllByTestId("screenshot-highlight")).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: /Assign students/ }));
    expect(screen.getByRole("heading", { name: "Assign students to yourself" }))
      .toBeInTheDocument();
    expect(screen.getByText("Student already has a mentor?")).toBeInTheDocument();
    expect(screen.getAllByTestId("screenshot-highlight")).toHaveLength(2);

    await user.click(screen.getByRole("button", { name: /Prepare/ }));
    expect(screen.getByRole("heading", { name: "Review the student context and guidance" }))
      .toBeInTheDocument();
    expect(screen.getByText("No previous session notes available?")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /shown side by side/ })).toBeInTheDocument();
    expect(screen.queryAllByTestId("screenshot-highlight")).toHaveLength(0);

    await user.click(screen.getByRole("button", { name: /Submit notes/ }));
    expect(screen.getByText("Before submission")).toBeInTheDocument();
    expect(screen.getByText("After submission")).toBeInTheDocument();
    expect(screen.getAllByTestId("screenshot-highlight")).toHaveLength(2);
    expect(screen.getByText("Follow these 5 steps")).toBeInTheDocument();
    expect(screen.getByText("My phase changed / the phase I was writing in is gone")).toBeInTheDocument();
  });

  it("shows the Admin-specific steps and help, including Replace a Phase (#614)", async () => {
    const user = userEvent.setup();
    render(<HolisticMentorshipTutorial audience="admin" />);

    expect(screen.getByText("Follow these 6 steps")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Open the Mentorship Admin workspace" }))
      .toBeInTheDocument();
    expect(screen.getAllByTestId("screenshot-highlight")).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: /Open phase/ }));
    expect(screen.getAllByTestId("screenshot-highlight")).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: /Replace phase/ }));
    expect(screen.getByRole("heading", { name: "Replace a Phase" })).toBeInTheDocument();
    expect(screen.getByText("Step 4 of 6")).toBeInTheDocument();
    expect(screen.getByText(/unsubmitted drafts are not visible anywhere afterwards/i)).toBeInTheDocument();
    expect(screen.getByText("What mentors and admins see afterwards")).toBeInTheDocument();
    expect(screen.getByText("Phase N (archived)")).toBeInTheDocument();
    expect(screen.getByText("Undo window")).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();

    expect(screen.getByText("Phase cannot be edited")).toBeInTheDocument();
    expect(screen.getByText("Handle student information carefully")).toBeInTheDocument();
    expect(screen.queryByText("No Holistic Mentorship tab")).not.toBeInTheDocument();
  });
});
