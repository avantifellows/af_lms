import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import ContactFields, { contactErrors } from "./ContactFields";

const PROFILE = { user_phone: "9812345678", user_whatsapp_phone: "", user_email: "old@mail.com" };

describe("ContactFields", () => {
  it("shows what's on record, marks a change and keeps the old value in view", () => {
    const onChange = vi.fn();
    const { rerender } = render(<ContactFields profile={PROFILE} typed={{}} errors={{}} canEdit phoneLocked={false} onChange={onChange} />);
    expect(screen.getByLabelText("Phone")).toHaveValue("9812345678");
    fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "9798765432" } });
    expect(onChange).toHaveBeenCalledWith("phone", "9798765432");

    rerender(<ContactFields profile={PROFILE} typed={{ phone: "9798765432" }} errors={{}} canEdit phoneLocked={false} onChange={onChange} />);
    expect(screen.getByText("changed")).toBeInTheDocument();
    expect(screen.getByText(/Was 9812345678/)).toBeInTheDocument();
  });

  it("locks a login phone, and everything for view-only access", () => {
    const { rerender } = render(<ContactFields profile={PROFILE} typed={{}} errors={{}} canEdit phoneLocked onChange={vi.fn()} />);
    expect(screen.getByLabelText("Phone")).toHaveAttribute("readonly");
    expect(screen.getByLabelText("Email")).not.toHaveAttribute("readonly");
    expect(screen.getByText(/login number/)).toBeInTheDocument();

    rerender(<ContactFields profile={PROFILE} typed={{}} errors={{}} canEdit={false} phoneLocked={false} onChange={vi.fn()} />);
    expect(screen.getByLabelText("Email")).toHaveAttribute("readonly");
  });

  it("shows an error, and checks changed fields only", () => {
    render(<ContactFields profile={PROFILE} typed={{ email: "x" }} errors={{ contact_email: "Enter a valid email address." }} canEdit phoneLocked={false} onChange={vi.fn()} />);
    expect(screen.getByText("Enter a valid email address.")).toBeInTheDocument();
    expect(contactErrors({ email: "x", phone: "9812345678" }, PROFILE)).toEqual({ contact_email: "Enter a valid email address." });
  });
});
