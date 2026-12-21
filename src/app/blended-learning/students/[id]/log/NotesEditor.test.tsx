import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { NotesEditor } from "./NotesEditor";

describe("NotesEditor disabled state", () => {
  it("toggles TipTap editability and toolbar buttons while keeping content intact", async () => {
    const onChange = vi.fn();
    const onEdit = vi.fn();
    const { rerender } = render(
      <div>
        <span id="notes-lbl">Notes</span>
        <NotesEditor labelId="notes-lbl" initialHtml="<p>Keep these notes</p>" disabled={false} onChange={onChange} onEdit={onEdit} />
      </div>,
    );

    const textbox = await screen.findByRole("textbox", { name: "Notes" });
    expect(textbox).toHaveAttribute("contenteditable", "true");
    expect(textbox).toHaveTextContent("Keep these notes");
    const boldBtn = screen.getByRole("button", { name: "Bold" });
    expect(boldBtn).toBeEnabled();

    // Disabling turns TipTap non-editable and disables every toolbar button.
    rerender(
      <div>
        <span id="notes-lbl">Notes</span>
        <NotesEditor labelId="notes-lbl" initialHtml="<p>Keep these notes</p>" disabled={true} onChange={onChange} onEdit={onEdit} />
      </div>,
    );

    await waitFor(() => expect(textbox).toHaveAttribute("contenteditable", "false"));
    for (const button of screen.getAllByRole("button")) {
      expect(button).toBeDisabled();
    }
    expect(textbox).toHaveTextContent("Keep these notes");

    // Re-enabling restores editability and toolbar without losing notes.
    rerender(
      <div>
        <span id="notes-lbl">Notes</span>
        <NotesEditor labelId="notes-lbl" initialHtml="<p>Keep these notes</p>" disabled={false} onChange={onChange} onEdit={onEdit} />
      </div>,
    );

    await waitFor(() => expect(textbox).toHaveAttribute("contenteditable", "true"));
    expect(screen.getByRole("button", { name: "Bold" })).toBeEnabled();
    expect(textbox).toHaveTextContent("Keep these notes");
    // Disabling and enabling is not an edit by the Mentor.
    expect(onEdit).not.toHaveBeenCalled();
  });
});
