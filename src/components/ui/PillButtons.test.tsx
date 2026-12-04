import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { PillButtons } from "./PillButtons";

const OPTIONS = [
  { value: "struggled", label: "Struggled (3)" },
  { value: "under90", label: "Under 90 min (1)" },
  { value: "all", label: "All students (10)" },
] as const;

describe("PillButtons", () => {
  it("renders a labeled group with aria-pressed set only on the active option", () => {
    render(
      <PillButtons
        label="Students list"
        options={OPTIONS}
        value="struggled"
        onChange={vi.fn()}
      />,
    );

    const group = screen.getByRole("group", { name: "Students list" });
    expect(group).toBeInTheDocument();

    expect(screen.getByRole("button", { name: "Struggled (3)" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Under 90 min (1)" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "All students (10)" })).toHaveAttribute("aria-pressed", "false");
  });

  it("calls onChange with the clicked option value and uses type=button", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <PillButtons
        label="Students list"
        options={OPTIONS}
        value="struggled"
        onChange={onChange}
      />,
    );

    const under90 = screen.getByRole("button", { name: "Under 90 min (1)" });
    expect(under90).toHaveAttribute("type", "button");

    await user.click(under90);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("under90");
  });

  it("supports keyboard activation and rich ReactNode labels", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <PillButtons
        label="Period"
        options={[
          { value: "year", label: <span>All year</span> },
          { value: "nov", label: <span>November</span> },
        ]}
        value="year"
        onChange={onChange}
      />,
    );

    const november = screen.getByRole("button", { name: "November" });
    november.focus();
    await user.keyboard("{Enter}");
    expect(onChange).toHaveBeenCalledWith("nov");
  });
});
