import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";

const {
  mockGetServerSession,
  mockGetUserPermission,
  mockGetFeatureAccess,
  mockQuery,
  mockRedirect,
} = vi.hoisted(() => ({
  mockGetServerSession: vi.fn(),
  mockGetUserPermission: vi.fn(),
  mockGetFeatureAccess: vi.fn(),
  mockQuery: vi.fn(),
  mockRedirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));

vi.mock("next-auth", () => ({ getServerSession: mockGetServerSession }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("next/navigation", () => ({ redirect: mockRedirect }));
vi.mock("@/lib/permissions", () => ({
  getUserPermission: mockGetUserPermission,
  getResolvedPermission: mockGetUserPermission,
  getFeatureAccess: mockGetFeatureAccess,
}));
vi.mock("@/lib/db", () => ({ query: mockQuery }));
vi.mock("next/link", () => ({
  __esModule: true,
  default: ({
    href,
    children,
  }: {
    href: string;
    children: React.ReactNode;
  }) => <a href={href}>{children}</a>,
}));
vi.mock("@/components/visits/DeleteVisitButton", () => ({
  __esModule: true,
  default: ({ visitId, mode }: { visitId: number; mode: "detail" | "list" }) => (
    <button type="button" data-testid="delete-visit-button" data-visit-id={visitId} data-mode={mode}>
      Delete
    </button>
  ),
}));

import VisitsListPage from "./page";

const defaultSearchParams = Promise.resolve({});
const pmSession = {
  user: { email: "pm@avantifellows.org" },
};
const teacherSession = {
  user: { email: "teacher@avantifellows.org" },
};

const programManagerPermission = {
  email: "pm@avantifellows.org",
  level: 3,
  role: "program_manager",
  read_only: false,
};
const adminPermission = {
  email: "admin@avantifellows.org",
  level: 3,
  role: "admin",
  read_only: false,
};
const programAdminPermission = {
  email: "program-admin@avantifellows.org",
  level: 2,
  role: "program_admin",
  regions: ["AHMEDABAD"],
  read_only: true,
};
const teacherPermission = {
  email: "teacher@avantifellows.org",
  level: 1,
  role: "teacher",
  school_codes: ["SC001"],
  read_only: false,
};

function setupAuth(permission = programManagerPermission) {
  mockGetServerSession.mockResolvedValue(pmSession);
  mockGetUserPermission.mockResolvedValue(permission);
  mockGetFeatureAccess.mockReturnValue({ canView: true, canEdit: true });
}

const inProgressVisit = {
  id: 1,
  school_code: "SC001",
  pm_email: "pm@avantifellows.org",
  school_name: "Test School A",
  visit_date: "2026-02-10",
  status: "in_progress",
  inserted_at: "2026-02-10T10:00:00Z",
  completed_at: null,
};

const completedVisit = {
  id: 2,
  school_code: "SC002",
  pm_email: "pm@avantifellows.org",
  school_name: "Test School B",
  visit_date: "2026-02-08",
  status: "completed",
  inserted_at: "2026-01-01T09:00:00Z",
  completed_at: "2026-02-09T11:00:00Z",
};

const visitNoName = {
  id: 3,
  school_code: "SC003",
  pm_email: "pm@avantifellows.org",
  school_name: null,
  visit_date: "2026-02-05",
  status: "in_progress",
  inserted_at: "2026-02-05T08:00:00Z",
  completed_at: null,
};

function formatISTDate(value: string) {
  return new Date(value).toLocaleDateString("en-IN", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "Asia/Kolkata",
  });
}

describe("VisitsListPage (server component)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("redirects to / when there is no session", async () => {
    mockGetServerSession.mockResolvedValue(null);

    await expect(VisitsListPage({ searchParams: defaultSearchParams })).rejects.toThrow("REDIRECT:/");
    expect(mockRedirect).toHaveBeenCalledWith("/");
    expect(mockGetUserPermission).not.toHaveBeenCalled();
  });

  it("redirects to / when session has no email", async () => {
    mockGetServerSession.mockResolvedValue({ user: {} });

    await expect(VisitsListPage({ searchParams: defaultSearchParams })).rejects.toThrow("REDIRECT:/");
    expect(mockRedirect).toHaveBeenCalledWith("/");
  });

  it("redirects to /dashboard when permission is missing", async () => {
    mockGetServerSession.mockResolvedValue(pmSession);
    mockGetUserPermission.mockResolvedValue(null);
    mockGetFeatureAccess.mockReturnValue({ canView: false, canEdit: false });

    await expect(VisitsListPage({ searchParams: defaultSearchParams })).rejects.toThrow("REDIRECT:/dashboard");
    expect(mockRedirect).toHaveBeenCalledWith("/dashboard");
  });

  it("redirects to /dashboard when user cannot view visits", async () => {
    mockGetServerSession.mockResolvedValue(pmSession);
    mockGetUserPermission.mockResolvedValue(programManagerPermission);
    mockGetFeatureAccess.mockReturnValue({ canView: false, canEdit: false });

    await expect(VisitsListPage({ searchParams: defaultSearchParams })).rejects.toThrow("REDIRECT:/dashboard");
    expect(mockRedirect).toHaveBeenCalledWith("/dashboard");
    expect(mockGetFeatureAccess).toHaveBeenCalledWith(programManagerPermission, "visits");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("redirects admin users with visit access to the school visit summary", async () => {
    mockGetServerSession.mockResolvedValue({
      user: { email: "admin@avantifellows.org" },
    });
    mockGetUserPermission.mockResolvedValue(adminPermission);
    mockGetFeatureAccess.mockReturnValue({ canView: true, canEdit: true });

    await expect(VisitsListPage({ searchParams: defaultSearchParams })).rejects.toThrow(
      "REDIRECT:/school-visit-summary"
    );
    expect(mockRedirect).toHaveBeenCalledWith("/school-visit-summary");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("redirects program_admin users with visit access to the school visit summary", async () => {
    mockGetServerSession.mockResolvedValue({
      user: { email: "program-admin@avantifellows.org" },
    });
    mockGetUserPermission.mockResolvedValue(programAdminPermission);
    mockGetFeatureAccess.mockReturnValue({ canView: true, canEdit: false });

    await expect(VisitsListPage({ searchParams: defaultSearchParams })).rejects.toThrow(
      "REDIRECT:/school-visit-summary"
    );
    expect(mockRedirect).toHaveBeenCalledWith("/school-visit-summary");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("redirects NVS-only program_admin users to the dashboard before summary routing", async () => {
    mockGetServerSession.mockResolvedValue({
      user: { email: "nvs-only@avantifellows.org" },
    });
    mockGetUserPermission.mockResolvedValue({
      ...programAdminPermission,
      email: "nvs-only@avantifellows.org",
      program_ids: [64],
    });
    mockGetFeatureAccess.mockReturnValue({ canView: false, canEdit: false });

    await expect(VisitsListPage({ searchParams: defaultSearchParams })).rejects.toThrow("REDIRECT:/dashboard");
    expect(mockRedirect).toHaveBeenCalledWith("/dashboard");
    expect(mockRedirect).not.toHaveBeenCalledWith("/school-visit-summary");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("redirects teachers to the dashboard", async () => {
    mockGetServerSession.mockResolvedValue(teacherSession);
    mockGetUserPermission.mockResolvedValue(teacherPermission);
    mockGetFeatureAccess.mockReturnValue({ canView: false, canEdit: false });

    await expect(VisitsListPage({ searchParams: defaultSearchParams })).rejects.toThrow("REDIRECT:/dashboard");
    expect(mockRedirect).toHaveBeenCalledWith("/dashboard");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("renders in-progress visits with Continue links", async () => {
    setupAuth();
    mockQuery.mockResolvedValue([inProgressVisit]);

    const jsx = await VisitsListPage({ searchParams: defaultSearchParams });
    render(jsx);

    expect(screen.getByText("All Visits")).toBeInTheDocument();
    expect(screen.getByText("1 total (1 in progress)")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "In Progress" })).toBeInTheDocument();
    // Rendered in both mobile card and desktop table
    expect(screen.getAllByText("Test School A").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Code: SC001").length).toBeGreaterThanOrEqual(1);

    const continueLinks = screen.getAllByText("Continue");
    expect(continueLinks[0].closest("a")).toHaveAttribute("href", "/visits/1");

    const deleteButtons = screen.getAllByTestId("delete-visit-button");
    expect(deleteButtons).toHaveLength(2);
    expect(deleteButtons[0]).toHaveAttribute("data-visit-id", "1");
    expect(deleteButtons[0]).toHaveAttribute("data-mode", "list");
  });

  it("keeps Schools in the PM header and removes the Visits nav link", async () => {
    setupAuth();
    mockQuery.mockResolvedValue([inProgressVisit]);

    const jsx = await VisitsListPage({ searchParams: defaultSearchParams });
    render(jsx);

    expect(screen.getByRole("link", { name: "Schools" })).toHaveAttribute("href", "/dashboard");
    expect(screen.queryByRole("link", { name: "Visits" })).not.toBeInTheDocument();
  });

  it("renders completed visits with View links and uses completed_at timestamp", async () => {
    setupAuth();
    mockQuery.mockResolvedValue([completedVisit]);

    const jsx = await VisitsListPage({ searchParams: defaultSearchParams });
    render(jsx);

    expect(screen.getByText("1 total (0 in progress)")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Completed" })).toBeInTheDocument();
    // Rendered in both mobile card and desktop table
    expect(screen.getAllByText("Test School B").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Code: SC002").length).toBeGreaterThanOrEqual(1);

    const completedDate = formatISTDate(completedVisit.completed_at);
    const insertedDate = formatISTDate(completedVisit.inserted_at);
    expect(screen.getAllByText(completedDate).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText(insertedDate)).not.toBeInTheDocument();

    const viewLinks = screen.getAllByText("View");
    expect(viewLinks[0].closest("a")).toHaveAttribute("href", "/visits/2");
    expect(screen.queryByTestId("delete-visit-button")).not.toBeInTheDocument();
  });

  it("keeps visits list as a two-state UI with no ended state", async () => {
    setupAuth();
    mockQuery.mockResolvedValue([inProgressVisit, completedVisit]);

    const jsx = await VisitsListPage({ searchParams: defaultSearchParams });
    render(jsx);

    expect(screen.getByRole("heading", { name: "In Progress" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Completed" })).toBeInTheDocument();
    expect(screen.queryByText("Ended")).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Ended" })).not.toBeInTheDocument();
  });

  it("renders empty state when no visits exist", async () => {
    setupAuth();
    mockQuery.mockResolvedValue([]);

    const jsx = await VisitsListPage({ searchParams: defaultSearchParams });
    render(jsx);

    expect(screen.getByText("0 total (0 in progress)")).toBeInTheDocument();
    expect(screen.getByText("No visits recorded yet.")).toBeInTheDocument();

    const dashboardLink = screen.getByText("Go to dashboard to start a visit");
    expect(dashboardLink.closest("a")).toHaveAttribute("href", "/dashboard");

    expect(screen.queryByText("In Progress")).not.toBeInTheDocument();
    expect(screen.queryByText("Completed")).not.toBeInTheDocument();
  });

  it("falls back to school_code when school_name is missing", async () => {
    setupAuth();
    mockQuery.mockResolvedValue([visitNoName]);

    const jsx = await VisitsListPage({ searchParams: defaultSearchParams });
    render(jsx);

    expect(screen.getAllByText("SC003").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Code: SC003").length).toBeGreaterThanOrEqual(1);
  });

  it("queries PM visits with role-safe pm filter", async () => {
    setupAuth();
    mockQuery.mockResolvedValue([]);

    await VisitsListPage({ searchParams: defaultSearchParams });

    expect(mockQuery).toHaveBeenCalledTimes(1);
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain("WHERE v.deleted_at IS NULL AND LOWER(TRIM(v.pm_email)) = $1");
    expect(params).toEqual(["pm@avantifellows.org"]);
  });

  // #291: APM/PM/SPM/PH Centre seats add every Visit at those Centres' Schools,
  // read-only — the actor can open them but not continue or delete them.
  describe("visit-manager Centre seats", () => {
    const managerPermission = {
      ...programManagerPermission,
      scope: {
        schools: new Set(["SC001"]),
        centres: new Set([1]),
        programs: new Set([1]),
        visitManagedSchools: new Set(["SC001"]),
      },
    };

    it("queries own Visits plus the managed Centres' Schools", async () => {
      setupAuth(managerPermission as typeof programManagerPermission);
      mockQuery.mockResolvedValue([]);

      await VisitsListPage({ searchParams: defaultSearchParams });

      const [sql, params] = mockQuery.mock.calls[0];
      expect(sql).toContain("(LOWER(TRIM(v.pm_email)) = $1 OR v.school_code = ANY($2))");
      expect(params).toEqual(["pm@avantifellows.org", ["SC001"]]);
    });

    it("names the visitor and offers View without Delete on someone else's Visit", async () => {
      setupAuth(managerPermission as typeof programManagerPermission);
      mockQuery.mockResolvedValue([
        { ...inProgressVisit, id: 7, pm_email: "apm@avantifellows.org", pm_name: "Asha APM" },
      ]);

      render(await VisitsListPage({ searchParams: defaultSearchParams }));

      expect(screen.getAllByText("Visited by Asha APM").length).toBeGreaterThanOrEqual(1);
      expect(screen.queryByText("Continue")).not.toBeInTheDocument();
      expect(screen.getAllByText("View")[0].closest("a")).toHaveAttribute("href", "/visits/7");
      expect(screen.queryByTestId("delete-visit-button")).not.toBeInTheDocument();
    });
  });

});
