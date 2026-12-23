import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import LoginPage from "./LoginForm";

const mockPush = vi.fn();
const mockSignIn = vi.fn();

vi.mock("next-auth/react", () => ({
  signIn: (...args: unknown[]) => mockSignIn(...args),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush }),
}));

describe("LoginForm", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // --- Initial state ---

  it("renders Google sign-in button", () => {
    render(<LoginPage />);
    expect(screen.getByText("Sign in with Google")).toBeInTheDocument();
    expect(screen.getByText("Avanti Fellows")).toBeInTheDocument();
    expect(screen.getByText("Student Enrollment Management")).toBeInTheDocument();
  });

  it("reads School LMS, with no Avanti Fellows name, for the school brand", () => {
    render(<LoginPage brand="school" />);
    expect(screen.getByRole("heading", { name: "School LMS" })).toBeInTheDocument();
    expect(screen.getByText("Learning Management System")).toBeInTheDocument();
    expect(screen.getByText("Sign in with Google")).toBeInTheDocument();
    expect(screen.queryByText(/Avanti/i)).not.toBeInTheDocument();
    expect(screen.queryByText("Student Enrollment Management")).not.toBeInTheDocument();
  });

  it("offers no passcode login", () => {
    render(<LoginPage />);
    expect(screen.queryByText("Enter School Passcode")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("School Passcode")).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText("Enter 8-digit code")).not.toBeInTheDocument();
  });

  // --- Google OAuth ---

  it("calls signIn('google') on Google button click", async () => {
    const user = userEvent.setup();
    render(<LoginPage />);
    await user.click(screen.getByText("Sign in with Google"));
    expect(mockSignIn).toHaveBeenCalledWith("google", {
      callbackUrl: "/dashboard",
    });
  });

  it.each([
    ["/mcp", "/mcp"],
    ["//evil.example", "/dashboard"],
    ["/\\evil.example", "/dashboard"],
    ["/\t/evil.example", "/dashboard"],
    ["https://evil.example", "/dashboard"],
  ])("returns to callbackUrl=%s → %s after Google sign-in", async (next, expected) => {
    window.history.pushState({}, "", `/?callbackUrl=${encodeURIComponent(next)}`);
    const user = userEvent.setup();
    render(<LoginPage />);
    await user.click(screen.getByText("Sign in with Google"));
    expect(mockSignIn).toHaveBeenCalledWith("google", { callbackUrl: expected });
    window.history.pushState({}, "", "/");
  });

  // --- Dev login ---

  it("renders dev login buttons in non-production", () => {
    render(<LoginPage />);
    expect(screen.getByText("dev login")).toBeInTheDocument();
    expect(screen.getByText("Admin")).toBeInTheDocument();
    expect(screen.getByText("Program Manager")).toBeInTheDocument();
    expect(screen.getByText("Program Admin")).toBeInTheDocument();
    expect(screen.getByText("Teacher")).toBeInTheDocument();
    expect(screen.getByText("Former Mentor")).toBeInTheDocument();
    expect(screen.getByText("Holistic Admin")).toBeInTheDocument();
    expect(screen.getByText("Read-Only")).toBeInTheDocument();
    expect(screen.getByText("PMU Manager")).toBeInTheDocument();
    expect(screen.getByText("PMU Govt School User")).toBeInTheDocument();
    expect(screen.getByText("Alumni Manager")).toBeInTheDocument();
  });

  it("signs in as an Alumni Manager persona via dev-login", async () => {
    mockSignIn.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<LoginPage />);
    await user.click(screen.getByText("Alumni Manager"));
    expect(mockSignIn).toHaveBeenCalledWith("dev-login", {
      persona: "alumni_manager",
      redirect: false,
    });
  });

  it("signs in as a PMU Govt School User persona via dev-login", async () => {
    mockSignIn.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<LoginPage />);
    await user.click(screen.getByText("PMU Govt School User"));
    expect(mockSignIn).toHaveBeenCalledWith("dev-login", {
      persona: "pmu_govt_school_user",
      redirect: false,
    });
  });

  it("signs in as each Blended Learning persona via dev-login", async () => {
    mockSignIn.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<LoginPage />);
    for (const [label, persona] of [
      ["Blended Mentor", "blended_mentor"],
      ["Blended Admin", "blended_admin"],
      ["Blended Admin (Read-Only)", "blended_admin_read_only"],
    ]) {
      await user.click(screen.getByText(label));
      expect(mockSignIn).toHaveBeenLastCalledWith("dev-login", { persona, redirect: false });
    }
  });

  it("describes the Holistic Admin persona for all supported programs", () => {
    render(<LoginPage />);
    expect(screen.getByText("All supported programs, mentorship only")).toBeInTheDocument();
    expect(screen.queryByText("JNV + EMRS, mentorship only")).not.toBeInTheDocument();
  });

  it("calls signIn('dev-login') with persona on dev button click", async () => {
    mockSignIn.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<LoginPage />);
    await user.click(screen.getByText("Admin"));
    expect(mockSignIn).toHaveBeenCalledWith("dev-login", {
      persona: "admin",
      redirect: false,
    });
  });

  it("redirects to /dashboard on successful dev login", async () => {
    mockSignIn.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<LoginPage />);
    await user.click(screen.getByText("Teacher"));
    await vi.waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith("/dashboard");
    });
  });

  it("does not redirect on failed dev login", async () => {
    mockSignIn.mockResolvedValue({ error: "CredentialsSignin" });
    const user = userEvent.setup();
    render(<LoginPage />);
    await user.click(screen.getByText("Admin"));
    await vi.waitFor(() => {
      expect(screen.getByText("Admin")).toBeInTheDocument();
    });
    expect(mockPush).not.toHaveBeenCalled();
  });
});
