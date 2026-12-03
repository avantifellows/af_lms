import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import ContactFields, { contactErrors } from "./ContactFields";

const ON_RECORD = { phone: "9812345678", whatsapp_phone: "", email: "old@mail.com" };

describe("ContactFields", () => {
  it("shows what's on record, marks a change and keeps the old value in view", () => {
    const onChange = vi.fn();
    const { rerender } = render(<ContactFields onRecord={ON_RECORD} typed={{}} errors={{}} canEdit phoneLocked={false} onChange={onChange} />);
    expect(screen.getByLabelText("Phone")).toHaveValue("9812345678");
    fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "9798765432" } });
    expect(onChange).toHaveBeenCalledWith("phone", "9798765432");

    rerender(<ContactFields onRecord={ON_RECORD} typed={{ phone: "9798765432" }} errors={{}} canEdit phoneLocked={false} onChange={onChange} />);
    expect(screen.getByLabelText("Phone, changed")).toHaveClass("ring-blue-700");
    expect(screen.getByText(/Was 9812345678/)).toBeInTheDocument();
  });

  it("the same number written another way isn't a change", () => {
    render(<ContactFields onRecord={ON_RECORD} typed={{ phone: "+91 98123-45678", email: "OLD@mail.com" }} errors={{}} canEdit onChange={vi.fn()} />);
    expect(screen.queryByText("changed")).toBeNull();
  });

  it("locks a login phone, and everything for view-only access", () => {
    const { rerender } = render(<ContactFields onRecord={ON_RECORD} typed={{}} errors={{}} canEdit phoneLocked onChange={vi.fn()} />);
    expect(screen.getByLabelText("Phone")).toHaveAttribute("readonly");
    expect(screen.getByLabelText("Email")).not.toHaveAttribute("readonly");
    expect(screen.getByText(/login number/)).toBeInTheDocument();

    rerender(<ContactFields onRecord={ON_RECORD} typed={{}} errors={{}} canEdit={false} phoneLocked={false} onChange={vi.fn()} />);
    expect(screen.getByLabelText("Email")).toHaveAttribute("readonly");
  });

  it("shows an error with a red ring, and checks changed fields only", () => {
    render(<ContactFields onRecord={ON_RECORD} typed={{ email: "x" }} errors={{ contact_email: "Enter a valid email address." }} canEdit phoneLocked={false} onChange={vi.fn()} />);
    expect(screen.getByText("Enter a valid email address.")).toBeInTheDocument();
    expect(screen.getByLabelText(/^Email/)).toHaveClass("ring-danger");
    expect(contactErrors({ email: "x", phone: "9812345678" }, ON_RECORD)).toEqual({ contact_email: "Enter a valid email address." });
  });
});
