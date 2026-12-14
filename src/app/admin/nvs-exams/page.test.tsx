import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

// The `/admin/nvs-exams` page (#613, PRD §7) through the real admin guard and
// permission layer: only the session, the Postgres `query()` boundary and the
// client component are stubbed.
const { mockGetServerSession, mockQuery, mockRedirect } = vi.hoisted(() => ({
  mockGetServerSession: vi.fn(),
  mockQuery: vi.fn(),
  mockRedirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));

vi.mock("next-auth", () => ({ getServerSession: mockGetServerSession }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/db", () => ({ query: mockQuery }));
vi.mock("next/navigation", () => ({ redirect: mockRedirect }));
vi.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock("./NvsExamsAdmin", () => ({
  __esModule: true,
  default: (props: Record<string, unknown>) => <div data-testid="nvs-exams-admin" data-props={JSON.stringify(props)} />,
}));

import NvsExamsAdminPage from "./page";

const email = "admin@avantifellows.org";
let permissionRow: Record<string, unknown> | null;

function permission(role: string, overrides: Record<string, unknown> = {}) {
  return {
    email,
    level: 3,
    role,
    school_codes: null,
    regions: null,
    program_ids: [1, 2, 64],
    read_only: false,
    user_id: 777,
    ...overrides,
  };
}

function clientProps() {
  return JSON.parse(screen.getByTestId("nvs-exams-admin").getAttribute("data-props")!);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockGetServerSession.mockResolvedValue({ user: { email } });
  permissionRow = permission("admin");
  mockQuery.mockImplementation(async (sql: string) =>
    sql.includes("FROM user_permission") && permissionRow ? [permissionRow] : [],
  );
});

describe("NvsExamsAdminPage", () => {
  it("sends a signed-out visitor to /", async () => {
    mockGetServerSession.mockResolvedValue(null);

    await expect(NvsExamsAdminPage()).rejects.toThrow("REDIRECT:/");
  });

  it.each([
    ["PMU Manager", "pmu_manager"],
    ["PMU Govt School User", "pmu_govt_school_user"],
    ["teacher", "teacher"],
    ["program admin", "program_admin"],
  ])("sends a %s to /dashboard", async (_label, role) => {
    permissionRow = permission(role);

    await expect(NvsExamsAdminPage()).rejects.toThrow("REDIRECT:/dashboard");
    expect(mockRedirect).toHaveBeenCalledWith("/dashboard");
  });

  it("shows an admin the screen for 2026-27, with a way back to /admin", async () => {
    render(await NvsExamsAdminPage());

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("NVS Exams 2026-27");
    expect(document.querySelector('a[href="/admin"]')).toBeInTheDocument();
    expect(clientProps()).toEqual({ readOnly: false });
  });

  it("lets a read-only admin open the screen, read-only", async () => {
    permissionRow = permission("admin", { read_only: true });

    render(await NvsExamsAdminPage());

    expect(clientProps()).toEqual({ readOnly: true });
  });
});
