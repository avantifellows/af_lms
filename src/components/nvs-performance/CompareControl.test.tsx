import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import CompareControl, { type CompareKey } from "./CompareControl";

describe("CompareControl", () => {
  it("renders all three checkboxes by default in order and toggles keys cleanly", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<CompareControl value={new Set<CompareKey>(["allJnvs"])} onChange={onChange} />);

    const checkboxes = screen.getAllByRole("checkbox");
    expect(checkboxes).toHaveLength(3);
    expect(screen.getByRole("checkbox", { name: "Previous Month" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "All JNVs" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "JNVs in our region" })).not.toBeChecked();

    await user.click(screen.getByRole("checkbox", { name: "JNVs in our region" }));
    expect(onChange).toHaveBeenCalledWith(new Set(["allJnvs", "region"]));

    await user.click(screen.getByRole("checkbox", { name: "All JNVs" }));
    expect(onChange).toHaveBeenCalledWith(new Set());
  });

  it("names Previous by the page: Previous sitting on a Paper's page", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<CompareControl value={new Set()} onChange={onChange} previousLabel="Previous sitting" />);

    expect(screen.queryByRole("checkbox", { name: "Previous Month" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: "Previous sitting" }));
    expect(onChange).toHaveBeenCalledWith(new Set(["previous"]));
  });

  it("restricts offered options and applies custom group label when provided", () => {
    render(
      <CompareControl
        value={new Set()}
        onChange={vi.fn()}
        options={["allJnvs", "region"]}
        label="Compare charts"
      />,
    );

    expect(screen.getByRole("group", { name: "Compare charts" })).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "Previous Month" })).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "All JNVs" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "JNVs in our region" })).toBeInTheDocument();
  });
});
