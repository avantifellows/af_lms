import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import SheetsDownload from "./SheetsDownload";

describe("SheetsDownload", () => {
  it("lists the sheet names and triggers onDownload on click", async () => {
    const user = userEvent.setup();
    const onDownload = vi.fn(async () => {});
    render(
      <SheetsDownload
        label="Download students"
        sheetNames={["Students", "Students + subjects"]}
        onDownload={onDownload}
      />,
    );

    expect(screen.getByText("Students · Students + subjects")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Download students" }));
    expect(onDownload).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows an alert when onDownload rejects and clears it on a subsequent success", async () => {
    const user = userEvent.setup();
    const onDownload = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce(undefined);

    render(
      <SheetsDownload
        label="Download students"
        sheetNames={["Students"]}
        onDownload={onDownload}
      />,
    );

    const button = screen.getByRole("button", { name: "Download students" });
    await user.click(button);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't download this list. Please try again.",
    );

    await user.click(button);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("respects the disabled prop", () => {
    render(
      <SheetsDownload
        label="Download students"
        sheetNames={["Students"]}
        onDownload={vi.fn(async () => {})}
        disabled
      />,
    );
    expect(screen.getByRole("button", { name: "Download students" })).toBeDisabled();
  });
});
