import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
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

  it.each([
    ["resolves", (settle: { resolve: () => void; reject: (error: Error) => void }) => settle.resolve()],
    ["rejects", (settle: { resolve: () => void; reject: (error: Error) => void }) => settle.reject(new Error("boom"))],
  ])("ignores a second click while the file is being made, and is busy until it %s", async (_, finish) => {
    let settle!: { resolve: () => void; reject: (error: Error) => void };
    const onDownload = vi.fn(
      () =>
        new Promise<void>((resolve, reject) => {
          settle = { resolve, reject };
        }),
    );
    render(<SheetsDownload label="Download students" sheetNames={["Students"]} onDownload={onDownload} />);

    const button = screen.getByRole("button", { name: "Download students" });
    // Two clicks in the same tick: the second must not start another file.
    act(() => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    expect(onDownload).toHaveBeenCalledTimes(1);
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).toHaveTextContent("Downloading…");
    fireEvent.click(button);
    expect(onDownload).toHaveBeenCalledTimes(1);

    await act(async () => finish(settle));
    expect(button).toBeEnabled();
    expect(button).not.toHaveAttribute("aria-busy");
    expect(button).toHaveTextContent("Download students");
  });

  it("shows a note under the button", () => {
    render(
      <SheetsDownload label="Download students" sheetNames={["Students"]} onDownload={vi.fn(async () => {})} disabled note={<p>Loading chapter details…</p>} />,
    );
    expect(screen.getByText("Loading chapter details…")).toBeInTheDocument();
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
