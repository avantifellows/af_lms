import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import SessionNotesInputs, { type SessionNotesFormValues } from "./SessionNotesInputs";
import { SESSION_NOTES_MAX_LENGTH } from "@/lib/ai-test-insights-session-notes-rules";

const TODAY = "2026-11-28";
const OVER_LIMIT = "a".repeat(SESSION_NOTES_MAX_LENGTH + 1);

const BASE_VALUES: SessionNotesFormValues = {
  sessionDate: TODAY,
  areasOfConcern: "",
  immediateActions: "",
  otherNotes: "",
};

describe("SessionNotesInputs", () => {
  it("still shows the missing date error when a textarea is over the character limit", () => {
    render(
      <SessionNotesInputs
        values={{ ...BASE_VALUES, sessionDate: "", areasOfConcern: OVER_LIMIT }}
        onChange={vi.fn()}
        today={TODAY}
      />,
    );

    expect(screen.getByText("Date of conversation is required.")).toBeInTheDocument();
    expect(screen.getByLabelText("Date of conversation")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("Areas of concern is over the 2,000-character limit.")).toBeInTheDocument();
    expect(screen.getByLabelText("Areas of concern")).toHaveAttribute("aria-invalid", "true");
  });

  it("still shows the future date error when a textarea is over the character limit", () => {
    render(
      <SessionNotesInputs
        values={{ ...BASE_VALUES, sessionDate: "2026-11-29", immediateActions: OVER_LIMIT }}
        onChange={vi.fn()}
        today={TODAY}
      />,
    );

    expect(screen.getByText("Date of conversation can't be after today.")).toBeInTheDocument();
    expect(screen.getByLabelText("Date of conversation")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("Immediate actions is over the 2,000-character limit.")).toBeInTheDocument();
    expect(screen.getByLabelText("Immediate actions")).toHaveAttribute("aria-invalid", "true");
  });

  it("shows no errors when the date and text lengths are valid", () => {
    render(
      <SessionNotesInputs
        values={{ ...BASE_VALUES, areasOfConcern: "Needs practice" }}
        onChange={vi.fn()}
        today={TODAY}
      />,
    );

    expect(screen.getByLabelText("Date of conversation")).not.toHaveAttribute("aria-invalid");
    expect(screen.getByLabelText("Areas of concern")).not.toHaveAttribute("aria-invalid");
  });
});
