import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import LoginPage from "./page";

const mockCookieGet = vi.fn();

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: mockCookieGet }),
}));
vi.mock("next-auth/react", () => ({ signIn: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

describe("LoginPage (which name the sign-in screen carries)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows Avanti Fellows to a browser that did not come through /school-lms", async () => {
    mockCookieGet.mockReturnValue(undefined);
    render(await LoginPage());
    expect(mockCookieGet).toHaveBeenCalledWith("lms_signin_brand");
    expect(screen.getByRole("heading", { name: "Avanti Fellows" })).toBeInTheDocument();
    expect(screen.getByText("Student Enrollment Management")).toBeInTheDocument();
  });

  it("shows School LMS to a browser marked by /school-lms", async () => {
    mockCookieGet.mockReturnValue({ value: "school" });
    render(await LoginPage());
    expect(screen.getByRole("heading", { name: "School LMS" })).toBeInTheDocument();
    expect(screen.getByText("Learning Management System")).toBeInTheDocument();
    expect(screen.queryByText(/Avanti/i)).not.toBeInTheDocument();
  });

  it("falls back to Avanti Fellows for any other cookie value", async () => {
    mockCookieGet.mockReturnValue({ value: "something-else" });
    render(await LoginPage());
    expect(screen.getByRole("heading", { name: "Avanti Fellows" })).toBeInTheDocument();
  });
});
