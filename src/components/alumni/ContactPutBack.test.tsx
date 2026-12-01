import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import ContactPutBack from "./ContactPutBack";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import { toast } from "sonner";

const fetchMock = vi.fn();
const PROFILE = { user_phone: "9812345678", user_whatsapp_phone: "9603239394", user_email: "new@mail.com" };
const answer = (status: number, body: unknown) => fetchMock.mockResolvedValueOnce({ ok: status < 400, status, json: async () => body });

const view = (props: Partial<Parameters<typeof ContactPutBack>[0]> = {}) => {
  const onDone = vi.fn();
  render(
    <ContactPutBack
      notes="Updated by student · Contact: WhatsApp 9603239393 → 9603239394; Email (blank) → new@mail.com; Phone 9000000000 → 9812345678"
      alumniId="8340"
      alumni={{ current_status: "Studying" }}
      version="v1"
      profile={PROFILE}
      canEdit
      onDone={onDone}
      {...props}
    />,
  );
  return onDone;
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("ContactPutBack", () => {
  it("shows nothing for a note without contact changes", () => {
    const { container } = render(<ContactPutBack notes="Wrong Phone number" alumniId="1" alumni={{}} version="" profile={{}} canEdit onDone={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("puts a number back through the alumni save, confirming first, then reloads", async () => {
    const onDone = view();
    expect(screen.queryByRole("button", { name: /Put back \(blank\)/ })).toBeNull(); // a blank is never put back
    answer(409, { warnings: [{ id: "contact-replace-whatsapp_phone", message: "Replace WhatsApp 9603239394 with 9603239393?" }] });
    fireEvent.click(screen.getByRole("button", { name: /Put back 9603239393/ }));
    expect(await screen.findByText(/Replace WhatsApp/)).toBeInTheDocument();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      values: { current_status: "Studying" },
      version: "v1",
      confirmed: [],
      contact: { whatsapp_phone: "9603239393" },
      contactBefore: { phone: "9812345678", whatsapp_phone: "9603239394", email: "new@mail.com" },
    });

    answer(200, { ok: true });
    fireEvent.click(screen.getByRole("button", { name: /Yes, put back/ }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).confirmed).toEqual(["contact-replace-whatsapp_phone"]);
    expect(toast.success).toHaveBeenCalled();
  });

  it("shows the server's reason when it refuses", async () => {
    view();
    answer(400, { error: "Some fields need fixing.", fieldErrors: { contact_phone: "This number is the student's login, so it can't be changed here." } });
    fireEvent.click(screen.getByRole("button", { name: /Put back 9000000000/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/login/)));
  });

  it("warns first when the form has unsaved changes", async () => {
    view({ unsaved: true });
    fireEvent.click(screen.getByRole("button", { name: /Put back 9603239393/ }));
    expect(screen.getByText(/unsaved changes in the form will be lost/)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    answer(200, { ok: true });
    fireEvent.click(screen.getByRole("button", { name: /Yes, put back/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  });

  it("the same number written another way counts as already back", () => {
    view({ profile: { ...PROFILE, user_whatsapp_phone: "+91 96032 39393" } });
    expect(screen.getByText(/it's 9603239393 now/)).toBeInTheDocument();
  });

  it("no button for a locked login phone, view-only access, or a value that's already back", () => {
    view({ phoneLocked: true, profile: { ...PROFILE, user_whatsapp_phone: "9603239393" } });
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText(/it's 9603239393 now/)).toBeInTheDocument();
  });
});
