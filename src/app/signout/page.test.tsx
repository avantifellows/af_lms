import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import SignOutPage from "./page";

const mockCookieGet = vi.fn();
const mockSignOut = vi.fn();

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: mockCookieGet }),
}));
vi.mock("next-auth/react", () => ({
  signOut: (...args: unknown[]) => mockSignOut(...args),
}));

describe("SignOutPage", () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows the Avanti Fellows logo to a browser that did not come through /school-lms", async () => {
    mockCookieGet.mockReturnValue(undefined);
    render(await SignOutPage());
    expect(mockCookieGet).toHaveBeenCalledWith("lms_signin_brand");
    expect(screen.getByAltText("Avanti Fellows")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Sign out" })).toBeInTheDocument();
  });

  it("shows no logo to a browser marked by /school-lms", async () => {
    mockCookieGet.mockReturnValue({ value: "school" });
    render(await SignOutPage());
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.queryByAltText("Avanti Fellows")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Sign out" })).toBeInTheDocument();
    expect(screen.getByText("Are you sure you want to sign out?")).toBeInTheDocument();
  });

  it.each([undefined, { value: "school" }])("signs out back to the sign-in page (cookie %o)", async (cookie) => {
    mockCookieGet.mockReturnValue(cookie);
    const user = userEvent.setup();
    render(await SignOutPage());
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    expect(mockSignOut).toHaveBeenCalledWith({ callbackUrl: "/" });
  });
});
