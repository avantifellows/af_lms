import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";

// ---- mocks (hoisted) ----

const {
  mockGetServerSession,
  mockGetUserPermission,
  mockGetProgramContextSync,
  mockGetFeatureAccess,
  mockQuery,
  mockRedirect,
  mockNotFound,
  mockProcessStudents,
  mockRouterRefresh,
  mockListHolisticAssignmentRoster,
  mockGetHolisticAssignmentCoverageSummary,
  mockListEligibleHolisticMentors,
  mockRequireHolisticMentorshipAccess,
  mockGetLmsSupportedProgramIds,
} = vi.hoisted(() => ({
  mockGetServerSession: vi.fn(),
  mockGetUserPermission: vi.fn(),
  mockGetProgramContextSync: vi.fn(),
  mockGetFeatureAccess: vi.fn(),
  mockQuery: vi.fn(),
  mockRouterRefresh: vi.fn(),
  mockRedirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
  mockNotFound: vi.fn(() => {
    throw new Error("NOT_FOUND");
  }),
  mockProcessStudents: vi.fn(),
  mockListHolisticAssignmentRoster: vi.fn(),
  mockGetHolisticAssignmentCoverageSummary: vi.fn(),
  mockListEligibleHolisticMentors: vi.fn(),
  mockRequireHolisticMentorshipAccess: vi.fn(),
  mockGetLmsSupportedProgramIds: vi.fn(),
}));

vi.mock("next-auth", () => ({ getServerSession: mockGetServerSession }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
  notFound: mockNotFound,
  useRouter: () => ({ refresh: mockRouterRefresh }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/school/SCH001",
}));
vi.mock("@/lib/permissions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/permissions")>();
  return {
    ...actual,
    getUserPermission: mockGetUserPermission,
    getResolvedPermission: mockGetUserPermission,
    getProgramContextSync: mockGetProgramContextSync,
    getFeatureAccess: mockGetFeatureAccess,
  };
});
vi.mock("@/lib/db", () => ({ query: mockQuery }));
// Mocked (rather than driven through the sequential mockQuery chain) so the
// centres read has one obvious seam per test. Defaulted below to the compiled-in
// list, which is what an empty `centres` table resolves to anyway.
vi.mock("@/lib/lms-programs", () => ({
  getLmsSupportedProgramIds: mockGetLmsSupportedProgramIds,
}));
vi.mock("@/lib/school-student-list-data-issues", () => ({
  processStudents: mockProcessStudents,
}));
vi.mock("@/lib/holistic-mentorship", () => ({
  requireHolisticMentorshipAccess: mockRequireHolisticMentorshipAccess,
}));
vi.mock("@/lib/holistic-mappings", () => ({
  listHolisticAssignmentRoster: mockListHolisticAssignmentRoster,
  getHolisticAssignmentCoverageSummary: mockGetHolisticAssignmentCoverageSummary,
}));
vi.mock("@/lib/holistic-mentor-eligibility", () => ({
  listEligibleHolisticMentors: mockListEligibleHolisticMentors,
}));
vi.mock("next/link", () => ({
  __esModule: true,
  default: ({
    href,
    children,
    "aria-label": ariaLabel,
  }: {
    href: string;
    children: React.ReactNode;
    "aria-label"?: string;
  }) => <a href={href} aria-label={ariaLabel}>{children}</a>,
}));

// Mock child components as stubs
vi.mock("@/components/StudentTable", () => ({
  __esModule: true,
  default: (props: Record<string, unknown>) => (
    <div data-testid="student-table" data-props={JSON.stringify(props)}>
      StudentTable
    </div>
  ),
  Grade: {},
}));

vi.mock("@/components/PageHeader", () => ({
  __esModule: true,
  default: ({
    title,
    subtitle,
    backHref,
    userEmail,
    actions,
  }: {
    title: string;
    subtitle?: string;
    backHref?: string;
    userEmail?: string;
    actions?: React.ReactNode;
  }) => (
    <div
      data-testid="page-header"
      data-title={title}
      data-subtitle={subtitle || ""}
      data-back-href={backHref || ""}
      data-user-email={userEmail || ""}
    >
      PageHeader
      <div data-testid="page-header-actions">{actions}</div>
    </div>
  ),
}));

vi.mock("@/components/StatCard", () => ({
  __esModule: true,
  default: ({
    label,
    value,
    size,
  }: {
    label: string;
    value: string | number;
    size?: string;
  }) => (
    <div data-testid={`stat-card-${label}`} data-size={size || "md"}>
      {label}: {value}
    </div>
  ),
}));

vi.mock("@/components/SchoolTabs", () => ({
  __esModule: true,
  default: ({
    tabs,
    defaultTab,
  }: {
    tabs: { id: string; label: string; content: React.ReactNode }[];
    defaultTab?: string;
  }) => (
    <div data-testid="school-tabs" data-default-tab={defaultTab || ""}>
      {tabs.map((tab) => (
        <div key={tab.id} data-testid={`tab-${tab.id}`}>
          {tab.label}
          <div data-testid={`tab-content-${tab.id}`}>{tab.content}</div>
        </div>
      ))}
    </div>
  ),
}));

vi.mock("@/components/curriculum/CurriculumTab", () => ({
  __esModule: true,
  default: ({
    schoolCode,
    schoolName,
    canEdit,
  }: {
    schoolCode: string;
    schoolName: string;
    canEdit: boolean;
  }) => (
    <div
      data-testid="curriculum-tab"
      data-school-code={schoolCode}
      data-school-name={schoolName}
      data-can-edit={String(canEdit)}
    >
      CurriculumTab
    </div>
  ),
}));

vi.mock("@/components/PerformanceTab", () => ({
  __esModule: true,
  default: ({
    schoolUdise,
    lockedProgram,
    nvsView,
    offerNvsProgram,
  }: {
    schoolUdise: string;
    lockedProgram?: string;
    nvsView?: React.ReactNode;
    offerNvsProgram?: boolean;
  }) => (
    <div
      data-testid="performance-tab"
      data-school-udise={schoolUdise}
      data-locked-program={lockedProgram ?? ""}
      data-offer-nvs-program={offerNvsProgram === undefined ? "" : String(offerNvsProgram)}
    >
      PerformanceTab
      {nvsView}
    </div>
  ),
}));

// The real NVS Performance tab fetches on mount; its own tests cover it.
vi.mock("@/components/nvs-performance/NvsPerformanceTab", () => ({
  __esModule: true,
  default: ({ schoolUdise }: { schoolUdise: string }) => (
    <div data-testid="nvs-performance-tab" data-school-udise={schoolUdise}>
      NvsPerformanceTab
    </div>
  ),
}));

vi.mock("@/components/quiz-sessions/QuizSessionsTab", () => ({
  __esModule: true,
  default: ({ schoolId, canEdit }: { schoolId: string; canEdit?: boolean }) => (
    <div
      data-testid="quiz-sessions-tab"
      data-school-id={schoolId}
      data-can-edit={String(canEdit)}
    >
      QuizSessionsTab
    </div>
  ),
}));

vi.mock("@/components/VisitsTab", () => ({
  __esModule: true,
  default: ({ schoolCode }: { schoolCode: string }) => (
    <div data-testid="visits-tab" data-school-code={schoolCode}>
      VisitsTab
    </div>
  ),
}));

// Alumni tab audience check (physical centres only): has alumni by default.
const { mockSchoolHasAlumni } = vi.hoisted(() => ({ mockSchoolHasAlumni: vi.fn() }));
vi.mock("@/lib/alumni/schools", () => ({ schoolHasAlumni: mockSchoolHasAlumni }));

// The real Alumni tab fetches on mount; its own tests cover it.
vi.mock("@/components/alumni/AlumniTab", () => ({
  __esModule: true,
  default: ({ schoolCode, canEdit }: { schoolCode: string; canEdit?: boolean }) => (
    <div data-testid="alumni-tab" data-school-code={schoolCode} data-can-edit={String(canEdit)}>
      AlumniTab
    </div>
  ),
}));

// The real Test Attendance tab fetches on mount; its own tests cover it.
vi.mock("@/components/test-attendance/TestAttendanceTab", () => ({
  __esModule: true,
  default: ({ schoolUdise }: { schoolUdise: string }) => (
    <div data-testid="test-attendance-tab" data-school-udise={schoolUdise}>
      TestAttendanceTab
    </div>
  ),
}));

// The real Exam Data tab fetches on mount; its own tests cover it.
vi.mock("@/components/exam-data/ExamDataTab", () => ({
  __esModule: true,
  default: ({ schoolUdise }: { schoolUdise: string }) => (
    <div data-testid="exam-data-tab" data-school-udise={schoolUdise}>
      ExamDataTab
    </div>
  ),
}));

// The real AI Test Insights tab fetches its own list; its own tests cover it.
vi.mock("@/components/ai-test-insights/AiTestInsightsTab", () => ({
  __esModule: true,
  default: ({ schoolCode, centreId }: { schoolCode: string; centreId?: number }) => (
    <div data-testid="ai-test-insights-tab" data-school-code={schoolCode} data-centre-id={centreId ?? ""}>
      AiTestInsightsTab
    </div>
  ),
}));

vi.mock("@/components/EditStudentModal", () => ({
  __esModule: true,
  default: () => null,
  Batch: {},
}));

import SchoolPage from "./page";
import { resolveVisibleTab } from "@/lib/roster-tabs";
import EnrollmentTabContent from "@/components/enrollment/EnrollmentTabContent";
import {
  PMU_FEEDBACK_FORM_URL,
  PROGRAM_IDS,
  PROGRAM_IDS_ORDERED,
  PROGRAM_ATTRIBUTION_ORDER,
} from "@/lib/constants";

// ---- helpers ----

const makeSchool = (overrides = {}) => ({
  id: "school-1",
  name: "JNV Bhavnagar",
  code: "70705",
  udise_code: "24120100101",
  district: "Bhavnagar",
  state: "Gujarat",
  region: "West",
  af_school_category: "JNV",
  centre_program_ids: [64],
  ...overrides,
});

const makeStudent = (overrides = {}) => ({
  group_user_id: "gu-1",
  user_id: "u-1",
  student_pk_id: "sp-1",
  first_name: "Aarav",
  last_name: "Sharma",
  phone: "9876543210",
  email: null,
  date_of_birth: null,
  student_id: "S001",
  apaar_id: null,
  category: "General",
  stream: "Science",
  gender: "male",
  program_name: "JNV NVS",
  program_id: 64,
  grade: 11,
  grade_id: "g-11",
  status: "active",
  updated_at: "2026-01-01T00:00:00Z",
  ...overrides,
});

const makePermission = (overrides = {}) => ({
  email: "user@avantifellows.org",
  level: 3 as const,
  role: "admin" as const,
  school_codes: null,
  regions: null,
  program_ids: [1, 64],
  read_only: false,
  ...overrides,
});

const googleSession = (overrides = {}) => ({
  user: { email: "user@avantifellows.org" },
  ...overrides,
});

const featureAccess = (canView: boolean, canEdit: boolean) => ({
  access: canEdit ? "edit" : canView ? "view" : "none",
  canView,
  canEdit,
});

// Default setup: admin Google user with full access
function setupAdminDefaults(schoolOverrides = {}) {
  const school = makeSchool(schoolOverrides);
  const permission = makePermission();

  mockGetServerSession.mockResolvedValue(googleSession());
  // Query 1: getSchoolByCode, Query 2: getStudents, Query 3: getGrades, Query 4: getBatchesWithMetadata
  mockQuery
    .mockResolvedValueOnce([school]) // getSchoolByCode
    .mockResolvedValueOnce([]) // getStudents
    .mockResolvedValueOnce([]) // getGrades
    .mockResolvedValueOnce([]); // getBatchesWithMetadata
  mockGetUserPermission.mockResolvedValue(permission);
  mockGetProgramContextSync.mockReturnValue({
    hasAccess: true,
    programIds: [1, 64],
    isNVSOnly: false,
    hasCoEOrNodal: true,
  });
  mockGetFeatureAccess.mockReturnValue(featureAccess(true, true));
  mockProcessStudents.mockResolvedValue({ students: [], issues: [] });

  return { school, permission };
}

// SchoolPage returns <RosterPage/>, and RosterPage is itself an async server
// component. React Testing Library can't resolve a nested async component, so
// unwrap RosterPage to its already-resolved JSX before handing it to render().
async function resolveAsyncComponent(
  element: React.ReactElement,
): Promise<React.ReactElement> {
  const type = element.type;
  if (typeof type === "function") {
    return await (type as (p: unknown) => Promise<React.ReactElement>)(
      element.props,
    );
  }
  return element;
}

const renderResolved = async (jsx: React.ReactElement) =>
  render(await resolveAsyncComponent(jsx));

const renderPage = async (
  udise = "24120100101",
  programId?: string,
  source?: string | string[],
) => {
  const jsx = await SchoolPage({
    params: Promise.resolve({ udise }),
    searchParams: programId === undefined && source === undefined
      ? undefined
      : Promise.resolve({ program_id: programId, source }),
  });
  return renderResolved(jsx);
};

// ---- tests ----

describe("SchoolPage (server component)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockGetLmsSupportedProgramIds.mockResolvedValue([...PROGRAM_IDS_ORDERED]);
    mockSchoolHasAlumni.mockResolvedValue(true);
    // Re-establish sentinel implementations after reset
    mockRedirect.mockImplementation((url: string) => {
      throw new Error(`REDIRECT:${url}`);
    });
    mockNotFound.mockImplementation(() => {
      throw new Error("NOT_FOUND");
    });
    // EnrollmentTabContent fetches document status and flags on mount for a
    // physical centre; stub fetch so those reads never leave the test.
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({}),
      }),
    );
    mockListHolisticAssignmentRoster.mockResolvedValue([]);
    mockGetHolisticAssignmentCoverageSummary.mockResolvedValue({
      eligible: 0,
      assigned: 0,
      unassigned: 0,
      activeMentors: 0,
      coveragePercentage: 0,
      completed: 0,
      pending: 0,
      noActivePhase: 0,
    });
    mockListEligibleHolisticMentors.mockResolvedValue([]);
    mockRequireHolisticMentorshipAccess.mockResolvedValue({
      ok: false,
      status: 403,
      error: "Forbidden",
    });
  });

  // --- Auth redirects ---

  it("redirects to / when there is no session", async () => {
    mockGetServerSession.mockResolvedValue(null);
    mockQuery.mockResolvedValueOnce([makeSchool()]);

    await expect(
      SchoolPage({ params: Promise.resolve({ udise: "24120100101" }) }),
    ).rejects.toThrow("REDIRECT:/");
    expect(mockRedirect).toHaveBeenCalledWith("/");
  });

  it("calls notFound when school is not found", async () => {
    mockGetServerSession.mockResolvedValue(googleSession());
    mockQuery.mockResolvedValueOnce([]); // no school

    await expect(
      SchoolPage({ params: Promise.resolve({ udise: "99999999999" }) }),
    ).rejects.toThrow("NOT_FOUND");
    expect(mockNotFound).toHaveBeenCalled();
  });

  // --- Google user permission checks ---

  it("renders access denied for Google user with no permission", async () => {
    mockGetServerSession.mockResolvedValue(googleSession());
    mockQuery.mockResolvedValueOnce([makeSchool()]);
    mockGetUserPermission.mockResolvedValue(null);

    const jsx = await SchoolPage({
      params: Promise.resolve({ udise: "24120100101" }),
    });
    await renderResolved(jsx);

    expect(screen.getByText("Access Denied")).toBeInTheDocument();
    expect(
      screen.getByText(/You don.t have permission to view this page/),
    ).toBeInTheDocument();
    expect(screen.getByText("Return to dashboard")).toBeInTheDocument();
    expect(
      screen.getByText("Return to dashboard").closest("a"),
    ).toHaveAttribute("href", "/dashboard");
  });

  it("renders access denied for level 2 user with non-matching region", async () => {
    mockGetServerSession.mockResolvedValue(googleSession());
    mockQuery.mockResolvedValueOnce([makeSchool({ region: "West" })]);
    mockGetUserPermission.mockResolvedValue(
      makePermission({ level: 2, role: "program_manager", regions: ["East"] }),
    );

    const jsx = await SchoolPage({
      params: Promise.resolve({ udise: "24120100101" }),
    });
    await renderResolved(jsx);

    expect(screen.getByText("Access Denied")).toBeInTheDocument();
    expect(
      screen.getByText(/You don.t have permission to view this page/),
    ).toBeInTheDocument();
  });

  it("renders access denied for level 1 user with non-matching school code", async () => {
    mockGetServerSession.mockResolvedValue(googleSession());
    mockQuery.mockResolvedValueOnce([makeSchool({ code: "70705" })]);
    mockGetUserPermission.mockResolvedValue(
      makePermission({
        level: 1,
        role: "teacher",
        school_codes: ["11111"],
      }),
    );

    const jsx = await SchoolPage({
      params: Promise.resolve({ udise: "24120100101" }),
    });
    await renderResolved(jsx);

    expect(screen.getByText("Access Denied")).toBeInTheDocument();
  });

  it("confines a centre-seated user from the school page to their centre", async () => {
    // A single-seat user has school access (their seat grants it) but is
    // centre-scoped: the whole-school roster page redirects them to their centre.
    mockGetServerSession.mockResolvedValue(googleSession());
    mockQuery.mockResolvedValueOnce([makeSchool({ code: "70705" })]);
    mockGetUserPermission.mockResolvedValue(
      makePermission({
        level: 1,
        role: "teacher",
        school_codes: ["70705"],
        scope: {
          schools: new Set(["70705"]),
          centres: new Set([8]),
          programs: new Set([1]),
        },
      })
    );

    const jsx = await SchoolPage({
      params: Promise.resolve({ udise: "24120100101" }),
    });
    await renderResolved(jsx);

    expect(screen.getByText("Access Denied")).toBeInTheDocument();
    expect(
      screen.getByText(/View your assigned centre instead/)
    ).toBeInTheDocument();
    const link = screen.getByText("Go to your centre").closest("a");
    expect(link).toHaveAttribute("href", "/centre/8");
  });

  it("renders page for level 2 user with matching region", async () => {
    setupAdminDefaults();
    mockGetUserPermission.mockResolvedValue(
      makePermission({
        level: 2,
        role: "program_manager",
        regions: ["West"],
      }),
    );

    await renderPage();

    expect(screen.getByTestId("page-header")).toBeInTheDocument();
    expect(screen.getByTestId("school-tabs")).toBeInTheDocument();
  });

  it("renders page for level 1 user with matching school code", async () => {
    setupAdminDefaults();
    mockGetUserPermission.mockResolvedValue(
      makePermission({
        level: 1,
        role: "teacher",
        school_codes: ["70705"],
      }),
    );

    await renderPage();

    expect(screen.getByTestId("page-header")).toBeInTheDocument();
  });

  it("renders page for level 3 user (all schools)", async () => {
    setupAdminDefaults();
    mockGetUserPermission.mockResolvedValue(
      makePermission({ level: 3, role: "program_admin" }),
    );

    await renderPage();

    expect(screen.getByTestId("page-header")).toBeInTheDocument();
  });

  // --- No program access ---

  it("renders no program access message when programContext.hasAccess is false", async () => {
    mockGetServerSession.mockResolvedValue(googleSession());
    mockQuery.mockResolvedValueOnce([makeSchool()]);
    mockGetUserPermission.mockResolvedValue(
      makePermission({ program_ids: [] }),
    );
    mockGetProgramContextSync.mockReturnValue({
      hasAccess: false,
      programIds: [],
      isNVSOnly: false,
      hasCoEOrNodal: false,
    });

    const jsx = await SchoolPage({
      params: Promise.resolve({ udise: "24120100101" }),
    });
    await renderResolved(jsx);

    expect(screen.getByText("No Program Access")).toBeInTheDocument();
    expect(
      screen.getByText(
        "You are not assigned to any programs. Please contact an administrator.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Return to dashboard").closest("a"),
    ).toHaveAttribute("href", "/dashboard");
  });

  // --- Page rendering ---

  // The Centre switcher is a Centre-page aid: a School page never loads its list.
  it("never runs the Centre switcher list query", async () => {
    setupAdminDefaults();

    await renderPage();

    const switcherCalls = mockQuery.mock.calls.filter(([sql]) =>
      String(sql).includes("c.school_id IS NOT NULL"),
    );
    expect(switcherCalls).toHaveLength(0);
  });

  it("renders PageHeader with correct subtitle including UDISE code", async () => {
    setupAdminDefaults({
      district: "Bhavnagar",
      state: "Gujarat",
      code: "70705",
      udise_code: "24120100101",
    });

    await renderPage();

    const header = screen.getByTestId("page-header");
    expect(header).toHaveAttribute("data-title", "JNV Bhavnagar");
    expect(header).toHaveAttribute(
      "data-subtitle",
      "Bhavnagar, Gujarat | Code: 70705 | UDISE: 24120100101",
    );
  });

  it("renders subtitle without UDISE when udise_code is null", async () => {
    setupAdminDefaults({ udise_code: null });

    await renderPage();

    const header = screen.getByTestId("page-header");
    expect(header.getAttribute("data-subtitle")).not.toContain("UDISE");
    expect(header).toHaveAttribute(
      "data-subtitle",
      "Bhavnagar, Gujarat | Code: 70705",
    );
  });

  it("renders backHref=/dashboard?view=jnv-nvs for level 4 admin (multi-school)", async () => {
    setupAdminDefaults();

    await renderPage();

    const header = screen.getByTestId("page-header");
    expect(header).toHaveAttribute("data-back-href", "/dashboard?view=jnv-nvs");
  });

  it("returns an authorized Assignment Coverage School to its selected Program", async () => {
    const { permission } = setupAdminDefaults({
      id: "20",
      code: "SCH001",
      centre_program_ids: [94],
    });
    mockRequireHolisticMentorshipAccess.mockResolvedValue({
      ok: true,
      permission,
      school: { id: 20, code: "SCH001", programId: 94 },
      programId: 94,
      programIds: [94],
      canEdit: true,
    });

    mockListHolisticAssignmentRoster.mockResolvedValue([{
      studentId: 42, name: "Ravi Shah", externalStudentId: "S42", grade: 12,
      activePhaseId: 74, activeNotesState: null, ownership: null,
    }]);
    await renderPage("SCH001", "94", "progress");
    expect(screen.getByRole("link", { name: "Open Ravi Shah" })).toHaveAttribute(
      "href",
      "/holistic-mentorship/students/42/phases/74?school_code=SCH001&academic_year=2026-2027&program_id=94&source=school-progress",
    );

    expect(screen.getByTestId("page-header")).toHaveAttribute(
      "data-back-href",
      "/admin/holistic-mentorship?program_id=94",
    );
  });

  it.each(["program_manager", "program_admin"] as const)(
    "returns a scoped %s to the selected read-only Program workspace",
    async (role) => {
      setupAdminDefaults({ id: "20", code: "SCH001", centre_program_ids: [94] });
      const permission = makePermission({
        email: `${role}@example.com`,
        role,
        level: 1,
        school_codes: ["SCH001", "SCH002"],
        program_ids: [94],
      });
      mockGetServerSession.mockResolvedValue(
        googleSession({ user: { email: `${role}@example.com` } }),
      );
      mockGetUserPermission.mockResolvedValue(permission);
      mockGetProgramContextSync.mockReturnValue({
        hasAccess: true,
        programIds: [94],
        isNVSOnly: false,
        hasCoEOrNodal: true,
      });
      mockRequireHolisticMentorshipAccess.mockResolvedValue({
        ok: true,
        permission,
        school: { id: 20, code: "SCH001", programId: 94 },
        programId: 94,
        programIds: [94],
        canEdit: false,
      });

      await renderPage("SCH001", "94", "progress");

      expect(screen.getByTestId("page-header")).toHaveAttribute(
        "data-back-href",
        "/admin/holistic-mentorship?program_id=94",
      );
      expect(mockRequireHolisticMentorshipAccess).toHaveBeenCalledWith(
        expect.anything(),
        "assignment_coverage_read",
        { schoolCode: "SCH001", programId: 94 },
      );
    },
  );

  it.each(["other", ["progress"]])(
    "ignores an unrecognized progress source marker (%s)",
    async (source) => {
      setupAdminDefaults({ id: "20", code: "SCH001", centre_program_ids: [94] });

      await renderPage("SCH001", "94", source);

      expect(screen.getByTestId("page-header")).toHaveAttribute(
        "data-back-href",
        "/dashboard?view=jnv-nvs",
      );
    },
  );

  it("renders no backHref for level 1 user with single school code", async () => {
    setupAdminDefaults();
    mockGetUserPermission.mockResolvedValue(
      makePermission({
        level: 1,
        role: "teacher",
        school_codes: ["70705"],
      }),
    );

    await renderPage();

    const header = screen.getByTestId("page-header");
    expect(header).toHaveAttribute("data-back-href", "");
  });

  it("does not show Curriculum Summary top-level link for eligible one-school users", async () => {
    setupAdminDefaults();
    mockGetUserPermission.mockResolvedValue(
      makePermission({
        level: 1,
        role: "program_manager",
        school_codes: ["70705"],
        program_ids: [1],
      }),
    );
    mockGetProgramContextSync.mockReturnValue({
      hasAccess: true,
      programIds: [1],
      isNVSOnly: false,
      hasCoEOrNodal: true,
    });

    await renderPage();

    expect(
      screen.queryByRole("link", { name: "Curriculum Summary" }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("page-header")).not.toHaveTextContent(
      "Curriculum Summary",
    );
  });

  it("renders backHref for level 1 user with multiple school codes", async () => {
    setupAdminDefaults();
    mockGetUserPermission.mockResolvedValue(
      makePermission({
        level: 1,
        role: "teacher",
        school_codes: ["70705", "12345"],
      }),
    );

    await renderPage();

    const header = screen.getByTestId("page-header");
    expect(header).toHaveAttribute("data-back-href", "/dashboard?view=jnv-nvs");
  });

  it("renders Google user email in PageHeader", async () => {
    setupAdminDefaults();

    await renderPage();

    const header = screen.getByTestId("page-header");
    expect(header).toHaveAttribute("data-user-email", "user@avantifellows.org");
  });

  // --- Tab visibility ---

  it("renders all tabs when user has full feature access", async () => {
    setupAdminDefaults();

    await renderPage();

    expect(screen.getByTestId("tab-enrollment")).toBeInTheDocument();
    expect(screen.getByTestId("tab-curriculum")).toBeInTheDocument();
    expect(screen.getByTestId("tab-performance")).toBeInTheDocument();
    expect(screen.getByTestId("tab-quiz_sessions")).toBeInTheDocument();
    expect(screen.getByTestId("tab-visits")).toBeInTheDocument();
    expect(screen.getByTestId("tab-alumni")).toBeInTheDocument();
  });

  // The tab ids each role sees, in display order, with the real matrix and
  // Program context. Expected lists are written out literally (captured from
  // main before #552 removed a retired tab) — never recomputed from the
  // matrix — so a change to any role's tabs shows up here.
  describe("tab list per role", () => {
    const tabIds = () =>
      screen
        .getAllByTestId(/^tab-/)
        .map((element) => element.dataset.testid!)
        .filter((id) => !id.startsWith("tab-content-"))
        .map((id) => id.slice("tab-".length));

    const PMU_SCOPE = { level: 1, school_codes: ["70705"], program_ids: [64] };
    const GLOBAL_SCOPE = { level: 3, school_codes: null, program_ids: [1, 64] };

    async function setupRolePage(
      role: string,
      { nvsOnly }: { nvsOnly: boolean },
    ) {
      setupAdminDefaults({ centre_program_ids: nvsOnly ? [64] : [1] });
      mockSchoolHasAlumni.mockResolvedValue(!nvsOnly);
      const actual = await vi.importActual<typeof import("@/lib/permissions")>(
        "@/lib/permissions",
      );
      const pmu = role === "pmu_manager" || role === "pmu_govt_school_user";
      mockGetUserPermission.mockResolvedValue(
        makePermission({ role, ...(pmu ? PMU_SCOPE : GLOBAL_SCOPE) }),
      );
      mockGetFeatureAccess.mockImplementation(actual.getFeatureAccess);
      mockGetProgramContextSync.mockImplementation(actual.getProgramContextSync);
      mockProcessStudents.mockResolvedValue({
        students: [
          nvsOnly
            ? makeStudent({ grade: 11, student_program_ids: [64] })
            : makeStudent({
                program_id: 1,
                program_name: "JNV CoE",
                grade: 11,
                student_program_ids: [1],
              }),
        ],
        issues: [],
      });
    }

    it.each([
      ["teacher", ["enrollment", "curriculum", "performance", "quiz_sessions", "ai_test_insights"]],
      ["program_manager", ["enrollment", "curriculum", "performance", "quiz_sessions", "teacher_feedback", "ai_test_insights", "visits"]],
      ["program_admin", ["enrollment", "curriculum", "performance", "quiz_sessions", "teacher_feedback", "ai_test_insights", "visits"]],
      ["admin", ["enrollment", "curriculum", "performance", "quiz_sessions", "teacher_feedback", "ai_test_insights", "visits", "alumni"]],
    ] as const)("CoE School: %s", async (role, expected) => {
      await setupRolePage(role, { nvsOnly: false });

      await renderPage();

      expect(tabIds()).toEqual(expected);
    });

    // #553/#584: Performance is hidden on an NVS-only School for teacher,
    // program_manager and program_admin (NVS performance is admin + PMU only).
    it.each([
      ["teacher", ["enrollment", "curriculum", "quiz_sessions"]],
      ["program_manager", ["enrollment", "curriculum", "quiz_sessions", "teacher_feedback", "visits"]],
      ["program_admin", ["enrollment", "curriculum", "quiz_sessions", "teacher_feedback", "visits"]],
      ["admin", ["enrollment", "curriculum", "test_attendance", "performance", "quiz_sessions", "teacher_feedback", "visits"]],
      ["pmu_manager", ["enrollment", "test_attendance", "performance"]],
      ["pmu_govt_school_user", ["enrollment", "test_attendance", "performance"]],
    ] as const)("NVS-only School: %s", async (role, expected) => {
      await setupRolePage(role, { nvsOnly: true });

      await renderPage();

      expect(tabIds()).toEqual(expected);
    });

    // Without School Holistic access this role is sent to its console instead.
    it("Holistic Mentorship Admin with School Holistic access", async () => {
      await setupRolePage("holistic_mentorship_admin", { nvsOnly: false });
      mockRequireHolisticMentorshipAccess.mockResolvedValue({
        ok: true,
        permission: makePermission({ role: "holistic_mentorship_admin", program_ids: [1] }),
        school: { id: 20, code: "70705", programId: 1 },
        canEdit: true,
      });

      await renderPage("70705", "1", "progress");

      expect(tabIds()).toEqual(["holistic_mentorship"]);
    });
  });

  // An old bookmark: with every feature open, ?tab=mentorship names no tab the
  // page shows, so the tab bar (same resolver) falls back to Enrollment.
  it("opens an old ?tab=mentorship bookmark on Enrollment", async () => {
    setupAdminDefaults();

    await renderPage();

    const tabIds = screen
      .getAllByTestId(/^tab-/)
      .map((element) => element.dataset.testid!)
      .filter((id) => !id.startsWith("tab-content-"))
      .map((id) => id.slice("tab-".length));
    const defaultTab = screen.getByTestId("school-tabs").dataset.defaultTab;
    expect(resolveVisibleTab("mentorship", tabIds, defaultTab)).toBe("enrollment");
  });

  it("hides the Alumni tab on a school with no alumni-program students or alumni (NVS-only)", async () => {
    setupAdminDefaults();
    mockSchoolHasAlumni.mockResolvedValue(false);

    await renderPage();

    expect(screen.queryByTestId("tab-alumni")).not.toBeInTheDocument();
    expect(screen.getByTestId("tab-visits")).toBeInTheDocument();
  });

  it("shows only enrollment tab when other features have no access", async () => {
    setupAdminDefaults();
    mockGetFeatureAccess.mockImplementation(
      (_perm: unknown, feature: string) => {
        if (feature === "students") return featureAccess(true, true);
        return featureAccess(false, false);
      },
    );

    await renderPage();

    expect(screen.getByTestId("tab-enrollment")).toBeInTheDocument();
    expect(screen.queryByTestId("tab-curriculum")).not.toBeInTheDocument();
    expect(screen.queryByTestId("tab-performance")).not.toBeInTheDocument();
    expect(screen.queryByTestId("tab-visits")).not.toBeInTheDocument();
    expect(screen.queryByTestId("tab-alumni")).not.toBeInTheDocument();
    // Without the alumni feature, the audience check isn't even run.
    expect(mockSchoolHasAlumni).not.toHaveBeenCalled();
  });

  it("gives inline student edit to a teacher (matrix students=edit), decoupled from the add gate", async () => {
    // A teacher can edit student profiles (students=edit) but cannot ADD
    // students. The inline-edit gate must follow the matrix, not the (NVS-only)
    // add permission it used to be wired to.
    setupAdminDefaults();
    mockGetUserPermission.mockResolvedValue(
      makePermission({
        role: "teacher",
        program_ids: [64],
        level: 1,
        school_codes: ["70705"],
      }),
    );
    mockGetProgramContextSync.mockReturnValue({
      hasAccess: true,
      programIds: [64],
      isNVSOnly: true,
      hasCoEOrNodal: false,
    });
    mockGetFeatureAccess.mockImplementation(
      (_perm: unknown, feature: string) =>
        feature === "students"
          ? featureAccess(true, true)
          : featureAccess(false, false),
    );

    await renderPage();

    const props = JSON.parse(
      screen.getByTestId("student-table").dataset.props || "{}",
    );
    expect(props.canEdit).toBe(true);
    expect(props.canEditStudent).toBe(true);
  });

  it("shows add controls when NVS context comes from active centre mapping", async () => {
    setupAdminDefaults({ centre_program_ids: [64] });

    await renderPage();

    expect(
      screen.getByRole("button", { name: /Add Student/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Bulk Upload/ }),
    ).toBeInTheDocument();
  });

  it("enables only NVS dropout at a Centre-free School for the shared writer gate", async () => {
    setupAdminDefaults({ centre_program_ids: [] });

    await renderPage();

    const props = JSON.parse(
      screen.getByTestId("student-table").dataset.props || "{}",
    );
    expect(props.canDropoutStudent).toBe(true);
    expect(props.dropoutProgramIds).toEqual([64]);
  });

  it("keeps NVS dropout visible to global admins without explicit Program ids", async () => {
    setupAdminDefaults({ centre_program_ids: [] });
    mockGetUserPermission.mockResolvedValue(
      makePermission({ role: "admin", program_ids: [1] }),
    );
    mockGetProgramContextSync.mockReturnValue({
      hasAccess: true,
      programIds: [1],
      isNVSOnly: false,
      hasCoEOrNodal: true,
    });

    await renderPage();

    const props = JSON.parse(
      screen.getByTestId("student-table").dataset.props || "{}",
    );
    expect(props.canDropoutStudent).toBe(true);
  });

  describe.each(["pmu_manager", "pmu_govt_school_user"] as const)(
    "%s NVS dropout",
    (role) => {
      // Real matrix and program pinning, so read_only and the NVS-only
      // context behave as in production.
      async function setupPmu(readOnly: boolean) {
        setupAdminDefaults();
        const actual = await vi.importActual<typeof import("@/lib/permissions")>(
          "@/lib/permissions",
        );
        mockGetUserPermission.mockResolvedValue(
          makePermission({
            role,
            level: 1,
            school_codes: ["70705"],
            program_ids: [64],
            read_only: readOnly,
          }),
        );
        mockGetFeatureAccess.mockImplementation(actual.getFeatureAccess);
        mockGetProgramContextSync.mockImplementation(actual.getProgramContextSync);
      }

      it("passes canDropoutStudent = true at an in-scope JNV School", async () => {
        await setupPmu(false);

        await renderPage();

        const props = JSON.parse(
          screen.getByTestId("student-table").dataset.props || "{}",
        );
        expect(props.canDropoutStudent).toBe(true);
      });

      it("passes canDropoutStudent = false when read_only is set", async () => {
        await setupPmu(true);

        await renderPage();

        const props = JSON.parse(
          screen.getByTestId("student-table").dataset.props || "{}",
        );
        expect(props.canDropoutStudent).toBe(false);
      });
    },
  );

  describe.each(["pmu_manager", "pmu_govt_school_user"] as const)(
    "%s school page",
    (role) => {
      // Real matrix, program pinning and school scope, so the page behaves as
      // it would for a production PMU row.
      async function setupPmuPage(
        schoolOverrides = {},
        permissionOverrides = {},
      ) {
        setupAdminDefaults(schoolOverrides);
        const actual = await vi.importActual<typeof import("@/lib/permissions")>(
          "@/lib/permissions",
        );
        mockGetUserPermission.mockResolvedValue(
          makePermission({
            role,
            level: 1,
            school_codes: ["70705"],
            program_ids: [64],
            ...permissionOverrides,
          }),
        );
        mockGetFeatureAccess.mockImplementation(actual.getFeatureAccess);
        mockGetProgramContextSync.mockImplementation(actual.getProgramContextSync);
      }

      it("shows only the JNV NVS card and NVS Students at a mixed School", async () => {
        await setupPmuPage({ centre_program_ids: [1, 64] });
        mockProcessStudents.mockResolvedValue({
          students: [
            makeStudent({
              group_user_id: "gu-nvs",
              user_id: "u-nvs",
              first_name: "Nisha",
              program_id: 64,
              program_name: "JNV NVS",
            }),
            makeStudent({
              group_user_id: "gu-coe",
              user_id: "u-coe",
              first_name: "Chetan",
              program_id: 1,
              program_name: "JNV CoE",
            }),
          ],
          issues: [],
        });

        await renderPage();

        expect(screen.getByText("JNV NVS Students")).toBeInTheDocument();
        expect(screen.queryByText("JNV CoE Students")).not.toBeInTheDocument();
        expect(
          screen.queryByRole("button", { name: "JNV CoE" }),
        ).not.toBeInTheDocument();
        const props = JSON.parse(
          screen.getByTestId("student-table").dataset.props || "{}",
        );
        expect(
          props.students.map((s: { first_name: string }) => s.first_name),
        ).toEqual(["Nisha"]);
      });

      it("keeps Download List but hides Add Student and Bulk Upload when read_only", async () => {
        await setupPmuPage({}, { read_only: true });
        mockProcessStudents.mockResolvedValue({
          students: [makeStudent({ student_program_ids: [64] })],
          issues: [],
        });

        await renderPage();

        expect(screen.getByRole("button", { name: "Download List" })).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Add Student" })).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Bulk Upload" })).not.toBeInTheDocument();
      });

      it("renders the NVS Performance tab directly instead of the legacy Performance tab", async () => {
        await setupPmuPage();

        await renderPage();

        expect(screen.getByTestId("nvs-performance-tab")).toBeInTheDocument();
        expect(screen.queryByTestId("performance-tab")).not.toBeInTheDocument();
      });

      it("hides the tabs the matrix gives PMU roles no access to", async () => {
        await setupPmuPage();

        await renderPage();

        expect(screen.getByTestId("tab-enrollment")).toBeInTheDocument();
        expect(screen.getByTestId("tab-performance")).toBeInTheDocument();
        for (const id of [
          "visits",
          "curriculum",
          "quiz_sessions",
          "teacher_feedback",
          "holistic_mentorship",
        ]) {
          expect(screen.queryByTestId(`tab-${id}`)).not.toBeInTheDocument();
        }
      });

      it("shows the Feedback / Grievance link, opening the Google Form in a new tab", async () => {
        await setupPmuPage();

        await renderPage();

        const actions = within(screen.getByTestId("page-header-actions"));
        const link = actions.getByRole("link", { name: /Feedback \/ Grievance/ });
        expect(link).toHaveAttribute("href", PMU_FEEDBACK_FORM_URL);
        expect(link).toHaveAttribute("href", "https://forms.gle/Xisa7AjkDp6fMhew6");
        expect(link).toHaveAttribute("target", "_blank");
        expect(link).toHaveAttribute("rel", "noopener noreferrer");
        expect(link).toHaveAccessibleName("Feedback / Grievance (opens in a new tab)");
        expect(actions.queryByText("Start Visit")).not.toBeInTheDocument();
      });

      it("returns Access Denied at a non-JNV School, even at level 3", async () => {
        await setupPmuPage(
          { af_school_category: "Punjab CoE", centre_program_ids: [94] },
          { level: 3, school_codes: null },
        );

        await renderPage();

        expect(screen.getByText("Access Denied")).toBeInTheDocument();
        expect(screen.queryByTestId("school-tabs")).not.toBeInTheDocument();
      });
    },
  );

  // The outer tab ids in display order (content wrappers excluded).
  const tabOrder = () =>
    screen
      .getAllByTestId(/^tab-/)
      .map((element) => element.dataset.testid!)
      .filter((id) => !id.startsWith("tab-content-"))
      .map((id) => id.slice("tab-".length));

  async function setupNvsTabViewer(
    role: string,
    {
      schoolOverrides = {},
      permissionOverrides = {},
      students,
    }: {
      schoolOverrides?: Record<string, unknown>;
      permissionOverrides?: Record<string, unknown>;
      students: ReturnType<typeof makeStudent>[];
    },
  ) {
    setupAdminDefaults(schoolOverrides);
    const actual = await vi.importActual<typeof import("@/lib/permissions")>(
      "@/lib/permissions",
    );
    const pmu = role === "pmu_manager" || role === "pmu_govt_school_user";
    mockGetUserPermission.mockResolvedValue(
      makePermission({
        role,
        ...(pmu
          ? { level: 1, school_codes: ["70705"], program_ids: [64] }
          : { level: 3, school_codes: null, program_ids: [1, 64] }),
        ...permissionOverrides,
      }),
    );
    mockGetFeatureAccess.mockImplementation(actual.getFeatureAccess);
    if (pmu) mockGetProgramContextSync.mockImplementation(actual.getProgramContextSync);
    mockProcessStudents.mockResolvedValue({ students, issues: [] });
  }

  // Test Attendance tab (#517): NVS Schools only. Real matrix, so the
  // `test_attendance` row decides the role part of the rule.
  describe("Test Attendance tab", () => {
    const listedStudent = () =>
      makeStudent({ group_user_id: "gu-nvs", user_id: "u-nvs", grade: 11, student_program_ids: [64] });

    const setupViewer = (
      role: string,
      opts: Omit<Parameters<typeof setupNvsTabViewer>[1], "students"> & {
        students?: ReturnType<typeof makeStudent>[];
      } = {},
    ) => setupNvsTabViewer(role, { students: [listedStudent()], ...opts });

    describe.each([
      ["admin", {}],
      ["read_only admin", { read_only: true }],
      ["pmu_manager", {}],
      ["pmu_govt_school_user", {}],
      ["read_only pmu_govt_school_user", { read_only: true }],
    ] as const)("%s", (label, permissionOverrides) => {
      const role = label.replace("read_only ", "");

      it("shows Test Attendance right before Performance at a JNV School with NVS Students", async () => {
        await setupViewer(role, { permissionOverrides });

        await renderPage();

        expect(screen.getByTestId("tab-test_attendance")).toHaveTextContent("Test Attendance");
        const order = tabOrder();
        expect(order[order.indexOf("test_attendance") + 1]).toBe("performance");
        expect(screen.getByTestId("test-attendance-tab")).toHaveAttribute(
          "data-school-udise",
          "24120100101",
        );
      });
    });

    it.each(["teacher", "program_manager", "program_admin"])(
      "is hidden for %s",
      async (role) => {
        await setupViewer(role);

        await renderPage();

        expect(screen.getByTestId("tab-enrollment")).toBeInTheDocument();
        expect(screen.queryByTestId("tab-test_attendance")).not.toBeInTheDocument();
      },
    );

    it("is hidden at a non-JNV School", async () => {
      await setupViewer("admin", {
        schoolOverrides: { af_school_category: "Punjab CoE", centre_program_ids: [94] },
      });

      await renderPage();

      expect(screen.getByTestId("tab-performance")).toBeInTheDocument();
      expect(screen.queryByTestId("tab-test_attendance")).not.toBeInTheDocument();
    });

    it("is hidden at a JNV School whose roster has no listed Student", async () => {
      await setupViewer("admin", {
        schoolOverrides: { centre_program_ids: [1, 64] },
        students: [
          makeStudent({ group_user_id: "gu-coe", user_id: "u-coe", program_id: 1, program_name: "JNV CoE", student_program_ids: [1] }),
          makeStudent({ group_user_id: "gu-drop", user_id: "u-drop", status: "dropout", student_program_ids: [], dropout_program_ids: [64] }),
          makeStudent({ group_user_id: "gu-13", user_id: "u-13", grade: 13, student_program_ids: [64] }),
        ],
      });

      await renderPage();

      expect(screen.getByTestId("tab-performance")).toBeInTheDocument();
      expect(screen.queryByTestId("tab-test_attendance")).not.toBeInTheDocument();
    });
  });

  // Exam Data tab (#613): NVS Schools only. Real matrix, so the `exam_data`
  // row decides the role part of the rule; a listed Student is Grade 12.
  describe("Exam Data tab", () => {
    const listedStudent = () =>
      makeStudent({ group_user_id: "gu-nvs-12", user_id: "u-nvs-12", grade: 12, student_program_ids: [64] });

    const setupViewer = (
      role: string,
      opts: Omit<Parameters<typeof setupNvsTabViewer>[1], "students"> & {
        students?: ReturnType<typeof makeStudent>[];
      } = {},
    ) => setupNvsTabViewer(role, { students: [listedStudent()], ...opts });

    describe.each([
      ["admin", {}],
      ["read_only admin", { read_only: true }],
      ["pmu_manager", {}],
      ["read_only pmu_manager", { read_only: true }],
      ["pmu_govt_school_user", {}],
      ["read_only pmu_govt_school_user", { read_only: true }],
    ] as const)("%s", (label, permissionOverrides) => {
      const role = label.replace("read_only ", "");

      it("shows Exam Data directly after Test Attendance and Performance at a JNV School with a listed Grade 12 Student", async () => {
        await setupViewer(role, { permissionOverrides });

        await renderPage();

        expect(screen.getByTestId("tab-exam_data")).toHaveTextContent("Exam Data");
        const order = tabOrder();
        expect(order.slice(order.indexOf("test_attendance"), order.indexOf("exam_data") + 1)).toEqual([
          "test_attendance",
          "performance",
          "exam_data",
        ]);
        expect(screen.getByTestId("exam-data-tab")).toHaveAttribute("data-school-udise", "24120100101");
      });
    });

    it.each(["pmu_manager", "pmu_govt_school_user"])(
      "gives a %s Enrollment, Test Attendance, Performance, Exam Data in that order",
      async (role) => {
        await setupViewer(role);

        await renderPage();

        expect(tabOrder()).toEqual(["enrollment", "test_attendance", "performance", "exam_data"]);
      },
    );

    it.each(["teacher", "program_manager", "program_admin"])(
      "is hidden for %s",
      async (role) => {
        await setupViewer(role);

        await renderPage();

        expect(screen.getByTestId("tab-enrollment")).toBeInTheDocument();
        expect(screen.queryByTestId("tab-exam_data")).not.toBeInTheDocument();
      },
    );

    it("is hidden at a non-JNV School", async () => {
      await setupViewer("admin", {
        schoolOverrides: { af_school_category: "Punjab CoE", centre_program_ids: [94] },
      });

      await renderPage();

      expect(screen.getByTestId("tab-performance")).toBeInTheDocument();
      expect(screen.queryByTestId("tab-exam_data")).not.toBeInTheDocument();
    });

    it("is hidden at a JNV School whose roster has no listed Student, while Test Attendance still shows", async () => {
      await setupViewer("pmu_govt_school_user", {
        students: [
          makeStudent({ group_user_id: "gu-11", user_id: "u-11", grade: 11, student_program_ids: [64] }),
          makeStudent({ group_user_id: "gu-coe", user_id: "u-coe", grade: 12, program_id: 1, program_name: "JNV CoE", student_program_ids: [1] }),
          makeStudent({ group_user_id: "gu-drop", user_id: "u-drop", grade: 12, status: "dropout", student_program_ids: [], dropout_program_ids: [64] }),
          makeStudent({ group_user_id: "gu-13", user_id: "u-13", grade: 13, student_program_ids: [64] }),
        ],
      });

      await renderPage();

      expect(screen.getByTestId("tab-test_attendance")).toBeInTheDocument();
      expect(screen.queryByTestId("tab-exam_data")).not.toBeInTheDocument();
    });
  });

  // NVS Performance (#553): NVS Schools only. Real matrix, so the
  // `nvs_performance` row decides the role part of the rule.
  describe("NVS Performance view", () => {
    const listedStudent = () =>
      makeStudent({ group_user_id: "gu-nvs", user_id: "u-nvs", grade: 11, student_program_ids: [64] });

    async function setupViewer(
      role: string,
      { schoolOverrides = {}, permissionOverrides = {}, students = [listedStudent()] }: {
        schoolOverrides?: Record<string, unknown>;
        permissionOverrides?: Record<string, unknown>;
        students?: ReturnType<typeof makeStudent>[];
      } = {},
    ) {
      setupAdminDefaults(schoolOverrides);
      const actual = await vi.importActual<typeof import("@/lib/permissions")>("@/lib/permissions");
      const pmu = role === "pmu_manager" || role === "pmu_govt_school_user";
      mockGetUserPermission.mockResolvedValue(
        makePermission({
          role,
          ...(pmu
            ? { level: 1, school_codes: ["70705"], program_ids: [64] }
            : { level: 3, school_codes: null, program_ids: [1, 64] }),
          ...permissionOverrides,
        }),
      );
      mockGetFeatureAccess.mockImplementation(actual.getFeatureAccess);
      if (pmu) mockGetProgramContextSync.mockImplementation(actual.getProgramContextSync);
      mockProcessStudents.mockResolvedValue({ students, issues: [] });
    }

    const performance = () => screen.getByTestId("tab-content-performance");

    it.each([
      ["pmu_manager", {}],
      ["pmu_govt_school_user", {}],
      ["read_only pmu_govt_school_user", { read_only: true }],
    ] as const)("is the whole Performance tab for %s", async (label, permissionOverrides) => {
      await setupViewer(label.replace("read_only ", ""), { permissionOverrides });

      await renderPage();

      expect(within(performance()).getByTestId("nvs-performance-tab")).toHaveAttribute("data-school-udise", "24120100101");
      expect(within(performance()).queryByTestId("performance-tab")).not.toBeInTheDocument();
    });

    it.each(["pmu_manager", "pmu_govt_school_user"] as const)(
      "is the whole Performance tab for %s on a JNV School even with an empty roster",
      async (role) => {
        await setupViewer(role, { students: [] });

        await renderPage();

        expect(within(performance()).getByTestId("nvs-performance-tab")).toHaveAttribute("data-school-udise", "24120100101");
        expect(within(performance()).queryByTestId("performance-tab")).not.toBeInTheDocument();
      },
    );

    it("is the whole Performance tab for pmu_manager even when students are not on the Test Attendance list", async () => {
      await setupViewer("pmu_manager", {
        students: [makeStudent({ grade: 10, student_program_ids: [64] })],
      });

      await renderPage();

      expect(within(performance()).getByTestId("nvs-performance-tab")).toBeInTheDocument();
      expect(within(performance()).queryByTestId("performance-tab")).not.toBeInTheDocument();
    });

    it.each([
      ["admin", {}],
      ["read_only admin", { read_only: true }],
    ] as const)("is the whole Performance tab (skipping legacy PerformanceTab) for %s at an NVS-only JNV School", async (_label, permissionOverrides) => {
      await setupViewer("admin", { permissionOverrides });

      await renderPage();

      expect(within(performance()).getByTestId("nvs-performance-tab")).toHaveAttribute("data-school-udise", "24120100101");
      expect(within(performance()).queryByTestId("performance-tab")).not.toBeInTheDocument();
    });

    it.each([
      ["admin", {}],
      ["read_only admin", { read_only: true }],
    ] as const)("is the JNV NVS program view inside PerformanceTab for %s at a mixed JNV School", async (_label, permissionOverrides) => {
      await setupViewer("admin", {
        permissionOverrides,
        schoolOverrides: { centre_program_ids: [1, 64] },
        students: [
          listedStudent(),
          makeStudent({ group_user_id: "gu-coe", user_id: "u-coe", program_id: 1, program_name: "JNV CoE", student_program_ids: [1] }),
        ],
      });

      await renderPage();

      const tab = within(performance()).getByTestId("performance-tab");
      expect(within(tab).getByTestId("nvs-performance-tab")).toHaveAttribute("data-school-udise", "24120100101");
    });

    // Teachers, Program Managers and program admins lose the NVS view (#553):
    // an NVS-only School hides Performance for them; a mixed School keeps it
    // for its other programs (the grades route drops JNV NVS from their
    // program tabs); a physical-centre School is unchanged.
    describe.each(["teacher", "program_manager", "program_admin"])("for %s", (role) => {
      const coeStudent = () =>
        makeStudent({ group_user_id: "gu-coe", user_id: "u-coe", program_id: 1, program_name: "JNV CoE", student_program_ids: [1] });

      it("hides the Performance tab at a JNV School whose roster has only NVS students", async () => {
        await setupViewer(role, {
          students: [
            listedStudent(),
            makeStudent({ group_user_id: "gu-nvs-12", user_id: "u-nvs-12", grade: 12, student_program_ids: [64] }),
            makeStudent({ group_user_id: "gu-nvs-drop", user_id: "u-nvs-drop", status: "dropout", student_program_ids: [], dropout_program_ids: [64] }),
          ],
        });

        await renderPage();

        expect(screen.queryByTestId("tab-performance")).not.toBeInTheDocument();
        expect(screen.getByTestId("tab-enrollment")).toBeInTheDocument();
      });

      it("keeps the old Performance tab, with no NVS view, at a mixed JNV School", async () => {
        await setupViewer(role, {
          schoolOverrides: { centre_program_ids: [1, 64] },
          students: [listedStudent(), coeStudent()],
        });

        await renderPage();

        expect(within(performance()).getByTestId("performance-tab")).toBeInTheDocument();
        expect(screen.queryByTestId("nvs-performance-tab")).not.toBeInTheDocument();
      });

      it("keeps the Performance tab at a physical-centre School", async () => {
        await setupViewer(role, {
          schoolOverrides: { af_school_category: "Punjab CoE", centre_program_ids: [74] },
          students: [
            makeStudent({ program_id: 74, program_name: "Punjab CoE", student_program_ids: [74] }),
          ],
        });

        await renderPage();

        expect(within(performance()).getByTestId("performance-tab")).toBeInTheDocument();
      });

      it("hides the Performance tab at a mixed JNV School when the viewer has only program_ids: [64] (P2 #9)", async () => {
        await setupViewer(role, {
          schoolOverrides: { centre_program_ids: [1, 64] },
          permissionOverrides: { program_ids: [64] },
          students: [listedStudent(), coeStudent()],
        });
        const actual = await vi.importActual<typeof import("@/lib/permissions")>("@/lib/permissions");
        mockGetProgramContextSync.mockImplementation(actual.getProgramContextSync);

        await renderPage();

        expect(screen.queryByTestId("tab-performance")).not.toBeInTheDocument();
        expect(screen.getByTestId("tab-enrollment")).toBeInTheDocument();
      });
    });

    it("is not shown at a non-JNV School", async () => {
      await setupViewer("admin", { schoolOverrides: { af_school_category: "Punjab CoE", centre_program_ids: [94] } });

      await renderPage();

      expect(within(performance()).getByTestId("performance-tab")).toBeInTheDocument();
      expect(screen.queryByTestId("nvs-performance-tab")).not.toBeInTheDocument();
    });

    it("still passes NvsPerformanceTab to PerformanceTab (without proactive offer) for Admin at a mixed JNV School with 0 active G11/G12 NVS students (P2 #5)", async () => {
      await setupViewer("admin", {
        schoolOverrides: { centre_program_ids: [1, 64] },
        students: [
          makeStudent({ group_user_id: "gu-coe", user_id: "u-coe", program_id: 1, program_name: "JNV CoE", student_program_ids: [1] }),
          makeStudent({ group_user_id: "gu-13", user_id: "u-13", grade: 13, student_program_ids: [64] }),
        ],
      });

      await renderPage();

      const tab = within(performance()).getByTestId("performance-tab");
      expect(tab).toHaveAttribute("data-offer-nvs-program", "false");
      expect(within(tab).getByTestId("nvs-performance-tab")).toHaveAttribute("data-school-udise", "24120100101");
    });

    it("renders NvsPerformanceTab as the whole Performance tab for Admin at an NVS-only JNV School with only G13 NVS students (P2 #5)", async () => {
      await setupViewer("admin", {
        students: [makeStudent({ group_user_id: "gu-13", user_id: "u-13", grade: 13, student_program_ids: [64] })],
      });

      await renderPage();

      expect(within(performance()).getByTestId("nvs-performance-tab")).toHaveAttribute("data-school-udise", "24120100101");
      expect(within(performance()).queryByTestId("performance-tab")).not.toBeInTheDocument();
    });
  });

  // AI Test Insights tab (#550): physical centres only. Real matrix and real
  // program context, so the `ai_test_insights` row and NVS gating decide the
  // role part of the rule; the School's active centres decide the page part.
  describe("AI Test Insights tab", () => {
    const tabOrder = () =>
      screen
        .getAllByTestId(/^tab-/)
        .map((element) => element.dataset.testid!)
        .filter((id) => !id.startsWith("tab-content-"))
        .map((id) => id.slice("tab-".length));

    async function setupViewer(
      role: string,
      { schoolOverrides = {}, permissionOverrides = {} }: {
        schoolOverrides?: Record<string, unknown>;
        permissionOverrides?: Record<string, unknown>;
      } = {},
    ) {
      // A JNV School with an active CoE centre and NVS Students.
      setupAdminDefaults({ centre_program_ids: [1, 64], ...schoolOverrides });
      const actual = await vi.importActual<typeof import("@/lib/permissions")>(
        "@/lib/permissions",
      );
      const pmu = role === "pmu_manager" || role === "pmu_govt_school_user";
      mockGetUserPermission.mockResolvedValue(
        makePermission({
          role,
          ...(pmu
            ? { level: 1, school_codes: ["70705"], program_ids: [64] }
            : { level: 3, school_codes: null, program_ids: [1, 64] }),
          ...permissionOverrides,
        }),
      );
      mockGetFeatureAccess.mockImplementation(actual.getFeatureAccess);
      mockGetProgramContextSync.mockImplementation(actual.getProgramContextSync);
    }

    describe.each([
      ["teacher", {}],
      ["read_only teacher", { read_only: true }],
      ["program_manager", {}],
      ["program_admin", {}],
      ["admin", {}],
    ] as const)("%s", (label, permissionOverrides) => {
      const role = label.replace("read_only ", "");

      it("shows AI Test Insights after Teacher Feedback at a School with an active centre", async () => {
        await setupViewer(role, { permissionOverrides });

        await renderPage();

        expect(screen.getByTestId("tab-ai_test_insights")).toHaveTextContent("Test Insights");
        const order = tabOrder();
        // Teacher Feedback is not a Teacher's tab; the next tab before it is Quiz Sessions.
        const before = order.includes("teacher_feedback") ? "teacher_feedback" : "quiz_sessions";
        expect(order[order.indexOf(before) + 1]).toBe("ai_test_insights");
        const tab = screen.getByTestId("ai-test-insights-tab");
        expect(tab).toHaveAttribute("data-school-code", "70705");
        expect(tab).toHaveAttribute("data-centre-id", "");
      });

      it("is hidden at a School with no active centre", async () => {
        await setupViewer(role, { permissionOverrides, schoolOverrides: { centre_program_ids: [] } });

        await renderPage();

        expect(screen.getByTestId("tab-enrollment")).toBeInTheDocument();
        expect(screen.queryByTestId("tab-ai_test_insights")).not.toBeInTheDocument();
      });

      it("is hidden at a School whose only active centre is JNV NVS", async () => {
        await setupViewer(role, { permissionOverrides, schoolOverrides: { centre_program_ids: [64] } });

        await renderPage();

        expect(screen.getByTestId("tab-enrollment")).toBeInTheDocument();
        expect(screen.queryByTestId("tab-ai_test_insights")).not.toBeInTheDocument();
      });
    });

    // Review finding 3 (#573): the list route keeps only the School's centres
    // whose Program is in the user's program context, so the tab must too.
    it.each(["program_manager", "program_admin"])(
      "is hidden for a %s whose Programs include none of the School's physical centres",
      async (role) => {
        await setupViewer(role, { schoolOverrides: { centre_program_ids: [2, 64] } });

        await renderPage();

        expect(screen.getByTestId("tab-enrollment")).toBeInTheDocument();
        expect(screen.queryByTestId("tab-ai_test_insights")).not.toBeInTheDocument();
      },
    );

    it("shows a Program Manager the tab when one of the School's physical centres is in their Programs", async () => {
      await setupViewer("program_manager", { schoolOverrides: { centre_program_ids: [1, 2, 64] } });

      await renderPage();

      expect(screen.getByTestId("tab-ai_test_insights")).toBeInTheDocument();
    });

    it("shows an Admin the tab whatever their Program list, as the list route does", async () => {
      await setupViewer("admin", { schoolOverrides: { centre_program_ids: [2, 64] } });

      await renderPage();

      expect(screen.getByTestId("tab-ai_test_insights")).toBeInTheDocument();
    });

    it.each(["pmu_manager", "pmu_govt_school_user"])("is hidden for %s", async (role) => {
      await setupViewer(role);

      await renderPage();

      expect(screen.getByTestId("tab-enrollment")).toBeInTheDocument();
      expect(screen.queryByTestId("tab-ai_test_insights")).not.toBeInTheDocument();
    });

    it.each(["teacher", "program_manager", "program_admin"])(
      "is hidden for an NVS-only %s",
      async (role) => {
        await setupViewer(role, { permissionOverrides: { level: 1, school_codes: ["70705"], program_ids: [64] } });

        await renderPage();

        expect(screen.getByTestId("tab-enrollment")).toBeInTheDocument();
        expect(screen.queryByTestId("tab-ai_test_insights")).not.toBeInTheDocument();
      },
    );

    it("is hidden for the Holistic Mentorship admin", async () => {
      await setupViewer("holistic_mentorship_admin", { permissionOverrides: { program_ids: [1] } });
      mockRequireHolisticMentorshipAccess.mockResolvedValue({
        ok: true,
        permission: makePermission({ role: "holistic_mentorship_admin", program_ids: [1] }),
        school: { id: 20, code: "70705", programId: 1 },
        canEdit: true,
      });
      mockListHolisticAssignmentRoster.mockResolvedValue([]);

      await renderPage("70705", "1");

      expect(screen.getByTestId("tab-holistic_mentorship")).toBeInTheDocument();
      expect(screen.queryByTestId("tab-ai_test_insights")).not.toBeInTheDocument();
    });
  });

  // PR #376 review #1: the client only filters by the selected card, so the
  // server must hand a PMU user nothing but NVS Students (and their issues).
  describe("mixed School roster sent to the client", () => {
    const mixedRoster = () => ({
      students: [
        makeStudent({ group_user_id: "gu-nvs", user_id: "u-nvs", first_name: "Nisha", last_name: "Nvs", program_id: 64, program_name: "JNV NVS", student_program_ids: [64] }),
        makeStudent({ group_user_id: "gu-dual", user_id: "u-dual", first_name: "Maya", last_name: "Dual", program_id: 1, program_name: "JNV CoE", student_program_ids: [1, 64] }),
        makeStudent({ group_user_id: "gu-coe", user_id: "u-coe", first_name: "Chetan", last_name: "Coe", program_id: 1, program_name: "JNV CoE", student_program_ids: [1] }),
        makeStudent({ group_user_id: "gu-nodal", user_id: "u-nodal", first_name: "Neel", last_name: "Nodal", program_id: 2, program_name: "JNV Nodal", student_program_ids: [2] }),
        makeStudent({ group_user_id: "gu-none", user_id: "u-none", first_name: "Uma", last_name: "Unassigned", program_id: null, program_name: null, student_program_ids: [] }),
        makeStudent({ group_user_id: "gu-nvs-drop", user_id: "u-nvs-drop", first_name: "Deepa", last_name: "Nvsdrop", status: "dropout", program_id: 64, program_name: "JNV NVS", student_program_ids: [], dropout_program_ids: [64] }),
        makeStudent({ group_user_id: "gu-coe-drop", user_id: "u-coe-drop", first_name: "Kiran", last_name: "Coedrop", status: "dropout", program_id: 1, program_name: "JNV CoE", student_program_ids: [], dropout_program_ids: [1] }),
      ],
      issues: [
        { type: "duplicate_grade", studentName: "Nisha Nvs", groupUserId: "gu-nvs", details: "Nisha issue" },
        { type: "multiple_schools", studentName: "Deepa Nvsdrop", groupUserId: "gu-nvs-drop", details: "Deepa issue" },
        { type: "duplicate_grade", studentName: "Chetan Coe", groupUserId: "gu-coe", details: "Chetan issue" },
        { type: "multiple_schools", studentName: "Uma Unassigned", groupUserId: "gu-none", details: "Uma issue" },
        { type: "duplicate_grade", studentName: "Kiran Coedrop", groupUserId: "gu-coe-drop", details: "Kiran issue" },
      ],
    });

    // Resolve the server component and read the props it hands the
    // "use client" EnrollmentTabContent — that is the RSC payload.
    async function resolveEnrollment() {
      const jsx = await SchoolPage({ params: Promise.resolve({ udise: "24120100101" }) });
      const resolved = await resolveAsyncComponent(jsx);
      const tabs = (resolved.props as { tabs: Array<{ id: string; content: React.ReactElement }> }).tabs;
      const enrollment = tabs.find((tab) => tab.id === "enrollment")!.content;
      const find = (node: unknown): React.ReactElement | null => {
        if (Array.isArray(node)) {
          for (const child of node) {
            const hit = find(child);
            if (hit) return hit;
          }
          return null;
        }
        if (!node || typeof node !== "object" || !("props" in node)) return null;
        const element = node as React.ReactElement<{ children?: unknown }>;
        if (element.type === EnrollmentTabContent) return element;
        return find(element.props.children);
      };
      const tabContent = find(enrollment) as React.ReactElement<{
        activeStudents: Array<{ first_name: string }>;
        dropoutStudents: Array<{ first_name: string }>;
        programs: Array<{ id: number }>;
      }>;
      expect(tabContent).not.toBeNull();
      return { resolved, props: tabContent.props };
    }
    const names = (students: Array<{ first_name: string }>) =>
      students.map((student) => student.first_name).sort();

    describe.each(["pmu_manager", "pmu_govt_school_user"] as const)("%s", (role) => {
      async function setupPmuMixed() {
        setupAdminDefaults({ centre_program_ids: [1, 2, 64] });
        const actual = await vi.importActual<typeof import("@/lib/permissions")>(
          "@/lib/permissions",
        );
        mockGetUserPermission.mockResolvedValue(
          makePermission({ role, level: 1, school_codes: ["70705"], program_ids: [64] }),
        );
        mockGetFeatureAccess.mockImplementation(actual.getFeatureAccess);
        mockGetProgramContextSync.mockImplementation(actual.getProgramContextSync);
        mockProcessStudents.mockResolvedValue(mixedRoster());
      }

      it("passes only NVS Students (active + NVS dropouts) to EnrollmentTabContent", async () => {
        await setupPmuMixed();

        const { props } = await resolveEnrollment();

        expect(names(props.activeStudents)).toEqual(["Maya", "Nisha"]);
        expect(names(props.dropoutStudents)).toEqual(["Deepa"]);
        expect(props.programs.map((program) => program.id)).toEqual([64]);
      });

      it("lists only NVS Students' data issues in the banner", async () => {
        await setupPmuMixed();

        const { resolved } = await resolveEnrollment();
        render(resolved);

        expect(screen.getByText(/2 data issues found/)).toBeInTheDocument();
        expect(screen.getByText("Nisha Nvs")).toBeInTheDocument();
        expect(screen.getByText("Deepa Nvsdrop")).toBeInTheDocument();
        for (const hidden of ["Chetan Coe", "Uma Unassigned", "Kiran Coedrop"]) {
          expect(screen.queryByText(hidden)).not.toBeInTheDocument();
        }
      });
    });

    describe.each([
      ["admin", [1, 2, 64]],
      ["program_admin", [1, 2, 64]],
    ] as const)("%s", (role, programIds) => {
      function setupMixed() {
        setupAdminDefaults({ centre_program_ids: [1, 2, 64] });
        mockGetUserPermission.mockResolvedValue(
          makePermission({ role, program_ids: [...programIds] }),
        );
        mockGetProgramContextSync.mockReturnValue({
          hasAccess: true,
          programIds: [...programIds],
          isNVSOnly: false,
          hasCoEOrNodal: true,
        });
        mockProcessStudents.mockResolvedValue(mixedRoster());
      }

      it("still passes every program's Students to EnrollmentTabContent", async () => {
        setupMixed();

        const { props } = await resolveEnrollment();

        expect(names(props.activeStudents)).toEqual(["Chetan", "Maya", "Neel", "Nisha"]);
        expect(names(props.dropoutStudents)).toEqual(["Deepa", "Kiran"]);
      });

      it("still lists every data issue in the banner", async () => {
        setupMixed();

        const { resolved } = await resolveEnrollment();
        render(resolved);

        expect(screen.getByText(/5 data issues found/)).toBeInTheDocument();
        for (const name of ["Nisha Nvs", "Deepa Nvsdrop", "Chetan Coe", "Uma Unassigned", "Kiran Coedrop"]) {
          expect(screen.getByText(name)).toBeInTheDocument();
        }
      });
    });

    // A Student's Grade 10 marks belong to the JNV NVS card alone (#668).
    it.each([
      { viewer: "with the JNV NVS card", programIds: [1, 2, 64], carriesMarks: true },
      { viewer: "without the JNV NVS card", programIds: [1, 2], carriesMarks: false },
    ])("sends NVS Students' Grade 10 marks to a viewer $viewer: $carriesMarks", async ({ programIds, carriesMarks }) => {
      setupAdminDefaults({ centre_program_ids: [1, 2, 64] });
      mockGetUserPermission.mockResolvedValue(
        makePermission({ role: "program_manager", program_ids: programIds }),
      );
      mockGetProgramContextSync.mockReturnValue({
        hasAccess: true,
        programIds,
        isNVSOnly: false,
        hasCoEOrNodal: true,
      });
      const marks = { percentage_in_grade_10_math: "87", percentage_in_grade_10_science: "91" };
      mockProcessStudents.mockResolvedValue({
        students: mixedRoster().students.map((student) =>
          ["Nisha", "Maya", "Deepa"].includes(student.first_name as string)
            ? { ...student, ...marks }
            : student,
        ),
        issues: [],
      });

      const { props } = await resolveEnrollment();

      expect(props.programs.some((program) => program.id === 64)).toBe(carriesMarks);
      const withMarks = [...props.activeStudents, ...props.dropoutStudents].filter((student) =>
        Object.keys(student).some((column) => column.startsWith("percentage_in_grade_10")),
      );
      expect(names(withMarks)).toEqual(carriesMarks ? ["Deepa", "Maya", "Nisha"] : []);
    });
  });

  // Header actions with the real matrix: Start Visit follows visits edit, and
  // the Feedback / Grievance link is PMU-only.
  describe.each([
    { role: "teacher", startVisit: false },
    { role: "program_manager", startVisit: true },
    { role: "program_admin", startVisit: true },
    { role: "admin", startVisit: true },
  ] as const)("$role header actions", ({ role, startVisit }) => {
    async function setupRole() {
      setupAdminDefaults();
      const actual = await vi.importActual<typeof import("@/lib/permissions")>(
        "@/lib/permissions",
      );
      mockGetUserPermission.mockResolvedValue(
        makePermission({ role, level: 3, school_codes: null, program_ids: [1, 64] }),
      );
      mockGetFeatureAccess.mockImplementation(actual.getFeatureAccess);
    }

    it("has no Feedback / Grievance link", async () => {
      await setupRole();

      await renderPage();

      const actions = within(screen.getByTestId("page-header-actions"));
      expect(
        actions.queryByRole("link", { name: /Feedback \/ Grievance/ }),
      ).not.toBeInTheDocument();
      expect(screen.queryByText("Feedback / Grievance")).not.toBeInTheDocument();
    });

    it(`${startVisit ? "shows" : "hides"} Start Visit`, async () => {
      await setupRole();

      await renderPage();

      const actions = within(screen.getByTestId("page-header-actions"));
      if (startVisit) {
        expect(actions.getByRole("link", { name: "Start Visit" })).toHaveAttribute(
          "href",
          "/school/70705/visit/new",
        );
      } else {
        expect(actions.queryByText("Start Visit")).not.toBeInTheDocument();
      }
    });
  });

  it("gives a PMU Govt School User no back link, even with a multi-School row", async () => {
    setupAdminDefaults();
    const actual = await vi.importActual<typeof import("@/lib/permissions")>(
      "@/lib/permissions",
    );
    mockGetUserPermission.mockResolvedValue(
      makePermission({
        role: "pmu_govt_school_user",
        level: 1,
        school_codes: ["70705", "70706"],
        program_ids: [64],
      }),
    );
    mockGetFeatureAccess.mockImplementation(actual.getFeatureAccess);
    mockGetProgramContextSync.mockImplementation(actual.getProgramContextSync);

    await renderPage();

    expect(screen.getByTestId("page-header")).toHaveAttribute(
      "data-back-href",
      "",
    );
  });

  it("keeps the dashboard back link for a PMU Manager with several Schools", async () => {
    setupAdminDefaults();
    const actual = await vi.importActual<typeof import("@/lib/permissions")>(
      "@/lib/permissions",
    );
    mockGetUserPermission.mockResolvedValue(
      makePermission({
        role: "pmu_manager",
        level: 1,
        school_codes: ["70705", "70706"],
        program_ids: [64],
      }),
    );
    mockGetFeatureAccess.mockImplementation(actual.getFeatureAccess);
    mockGetProgramContextSync.mockImplementation(actual.getProgramContextSync);

    await renderPage();

    expect(screen.getByTestId("page-header")).toHaveAttribute(
      "data-back-href",
      "/dashboard?view=jnv-nvs",
    );
  });

  it("passes correct defaultTab to SchoolTabs", async () => {
    setupAdminDefaults();

    await renderPage();

    expect(screen.getByTestId("school-tabs")).toHaveAttribute(
      "data-default-tab",
      "enrollment",
    );
  });

  // --- CurriculumTab props ---

  it("passes correct props to CurriculumTab", async () => {
    setupAdminDefaults();
    // Set curriculum canEdit specifically
    mockGetFeatureAccess.mockImplementation(
      (_perm: unknown, feature: string) => {
        if (feature === "curriculum") return featureAccess(true, false); // view only
        return featureAccess(true, true);
      },
    );

    await renderPage();

    const currTab = screen.getByTestId("curriculum-tab");
    expect(currTab).toHaveAttribute("data-school-code", "70705");
    expect(currTab).toHaveAttribute("data-school-name", "JNV Bhavnagar");
    expect(currTab).toHaveAttribute("data-can-edit", "false");
  });

  // --- PerformanceTab props ---

  it("passes udise_code to PerformanceTab", async () => {
    setupAdminDefaults({ udise_code: "24120100101" });

    await renderPage();

    expect(screen.getByTestId("performance-tab")).toHaveAttribute(
      "data-school-udise",
      "24120100101",
    );
  });

  it("passes school code to PerformanceTab when udise_code is null", async () => {
    setupAdminDefaults({ udise_code: null, code: "70705" });

    await renderPage();

    expect(screen.getByTestId("performance-tab")).toHaveAttribute(
      "data-school-udise",
      "70705",
    );
  });

  // --- QuizSessionsTab props ---

  it("passes school id to QuizSessionsTab", async () => {
    setupAdminDefaults({ id: "school-42" });

    await renderPage();

    expect(screen.getByTestId("quiz-sessions-tab")).toHaveAttribute(
      "data-school-id",
      "school-42",
    );
    expect(screen.getByTestId("quiz-sessions-tab")).toHaveAttribute(
      "data-can-edit",
      "true",
    );
  });

  it("passes view-only access to QuizSessionsTab", async () => {
    setupAdminDefaults({ id: "school-42" });
    mockGetFeatureAccess.mockImplementation(
      (_perm: unknown, feature: string) => {
        if (feature === "quiz_sessions") return featureAccess(true, false);
        return featureAccess(true, true);
      },
    );

    await renderPage();

    expect(screen.getByTestId("quiz-sessions-tab")).toHaveAttribute(
      "data-school-id",
      "school-42",
    );
    expect(screen.getByTestId("quiz-sessions-tab")).toHaveAttribute(
      "data-can-edit",
      "false",
    );
  });

  it("hides QuizSessionsTab when quiz session access is none", async () => {
    setupAdminDefaults();
    mockGetFeatureAccess.mockImplementation(
      (_perm: unknown, feature: string) => {
        if (feature === "quiz_sessions") return featureAccess(false, false);
        return featureAccess(true, true);
      },
    );

    await renderPage();

    expect(screen.queryByTestId("tab-quiz_sessions")).not.toBeInTheDocument();
    expect(screen.queryByTestId("quiz-sessions-tab")).not.toBeInTheDocument();
  });

  // --- VisitsTab props ---

  it("passes school code to VisitsTab", async () => {
    setupAdminDefaults();

    await renderPage();

    expect(screen.getByTestId("visits-tab")).toHaveAttribute(
      "data-school-code",
      "70705",
    );
  });

  // --- Student data ---

  it("renders selected-program student stats with grade breakdown", async () => {
    const students = [
      makeStudent({
        group_user_id: "gu-1",
        user_id: "u-1",
        grade: 11,
        program_id: 64,
        status: "active",
      }),
      makeStudent({
        group_user_id: "gu-2",
        user_id: "u-2",
        grade: 11,
        program_id: 64,
        status: "active",
      }),
      makeStudent({
        group_user_id: "gu-3",
        user_id: "u-3",
        grade: 12,
        program_id: 64,
        status: "active",
      }),
    ];

    setupAdminDefaults();
    mockProcessStudents.mockResolvedValue({ students, issues: [] });

    await renderPage();

    // Only NVS has students; its card is selected by default.
    expect(screen.getByText("JNV NVS Students")).toBeInTheDocument();
    expect(screen.getByTestId("enrollment-stats-total")).toHaveTextContent("3");
    // Grade pills (scoped to the stats card — the admission card also lists grades)
    const statsCard = screen.getByTestId("enrollment-stats-header")
      .parentElement as HTMLElement;
    expect(within(statsCard).getByText("Grade 11")).toBeInTheDocument();
    expect(within(statsCard).getByText("Grade 12")).toBeInTheDocument();
  });

  it("excludes dropout students from program counts", async () => {
    const students = [
      makeStudent({
        group_user_id: "gu-1",
        user_id: "u-1",
        grade: 11,
        program_id: 64,
        status: "active",
      }),
      makeStudent({
        group_user_id: "gu-2",
        user_id: "u-2",
        grade: 11,
        program_id: 64,
        status: "dropout",
      }),
    ];

    setupAdminDefaults();
    mockProcessStudents.mockResolvedValue({ students, issues: [] });

    await renderPage();

    expect(screen.getByText("JNV NVS Students")).toBeInTheDocument();
    // 1 active NVS student
    expect(screen.getByTestId("enrollment-stats-total")).toHaveTextContent("1");
  });

  // GPUC Shimoga regression: 73 students with correct current enrollments in
  // Karnataka CoE (97) rendered an EMPTY Enrollment tab, because activeStudents
  // was filtered against the hand-maintained PROGRAM_IDS list, which lacked 97.
  it("surfaces students of a centre program that is in the supported list", async () => {
    const students = [
      makeStudent({
        group_user_id: "gu-1",
        user_id: "u-1",
        grade: 11,
        program_id: PROGRAM_IDS.KARNATAKA_COE,
        program_name: "Karnataka CoE",
        status: "active",
      }),
    ];

    setupAdminDefaults();
    mockGetProgramContextSync.mockReturnValue({
      hasAccess: true,
      programIds: [PROGRAM_IDS.KARNATAKA_COE],
      isNVSOnly: false,
      hasCoEOrNodal: true,
    });
    mockProcessStudents.mockResolvedValue({ students, issues: [] });

    await renderPage();

    expect(screen.getByText("Karnataka CoE Students")).toBeInTheDocument();
    expect(screen.getByTestId("enrollment-stats-total")).toHaveTextContent("1");
  });

  it("hides that same student when the program is NOT in the supported list — the pre-fix behaviour", async () => {
    // Proves the supported list is genuinely what gates the roster, so this
    // cannot silently regress to an unrelated cause.
    const students = [
      makeStudent({
        group_user_id: "gu-1",
        user_id: "u-1",
        grade: 11,
        program_id: PROGRAM_IDS.KARNATAKA_COE,
        program_name: "Karnataka CoE",
        status: "active",
      }),
    ];

    setupAdminDefaults();
    mockGetLmsSupportedProgramIds.mockResolvedValue(
      PROGRAM_IDS_ORDERED.filter((id) => id !== PROGRAM_IDS.KARNATAKA_COE),
    );
    mockProcessStudents.mockResolvedValue({ students, issues: [] });

    await renderPage();

    expect(screen.queryByText("Karnataka CoE Students")).not.toBeInTheDocument();
  });

  it("renders one program's stats at a time when multiple programs are present", async () => {
    const students = [
      makeStudent({
        group_user_id: "gu-1",
        user_id: "u-1",
        grade: 11,
        program_id: 64,
        status: "active",
      }),
      makeStudent({
        group_user_id: "gu-2",
        user_id: "u-2",
        grade: 11,
        program_id: 1,
        status: "active",
      }),
    ];

    setupAdminDefaults();
    mockProcessStudents.mockResolvedValue({ students, issues: [] });

    await renderPage();

    // CoE comes first in PROGRAM_IDS_ORDERED — its card is the default view
    // and the count excludes the NVS student.
    expect(screen.getByText("JNV CoE Students")).toBeInTheDocument();
    expect(screen.queryByText("JNV NVS Students")).not.toBeInTheDocument();
    expect(screen.getByTestId("enrollment-stats-total")).toHaveTextContent("1");
    // The tab buttons for both programs are present.
    expect(screen.getByRole("button", { name: "JNV CoE" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "JNV NVS" })).toBeInTheDocument();

    // Switching to NVS shows the NVS count (1) — confirms cross-program exclusion.
    fireEvent.click(screen.getByRole("button", { name: "JNV NVS" }));
    expect(screen.getByText("JNV NVS Students")).toBeInTheDocument();
    expect(screen.queryByText("JNV CoE Students")).not.toBeInTheDocument();
    expect(screen.getByTestId("enrollment-stats-total")).toHaveTextContent("1");
  });

  it("handles students with null grade in program counts", async () => {
    const students = [
      makeStudent({
        group_user_id: "gu-1",
        user_id: "u-1",
        grade: null,
        program_id: 64,
        status: "active",
      }),
      makeStudent({
        group_user_id: "gu-2",
        user_id: "u-2",
        grade: 11,
        program_id: 64,
        status: "active",
      }),
    ];

    setupAdminDefaults();
    mockProcessStudents.mockResolvedValue({ students, issues: [] });

    await renderPage();

    // Total counts both NVS students; grade pill only appears for grade 11.
    expect(screen.getByText("JNV NVS Students")).toBeInTheDocument();
    expect(screen.getByTestId("enrollment-stats-total")).toHaveTextContent("2");
    const statsCard = screen.getByTestId("enrollment-stats-header")
      .parentElement as HTMLElement;
    expect(within(statsCard).getByText("Grade 11")).toBeInTheDocument();
    expect(within(statsCard).queryByText("Grade null")).not.toBeInTheDocument();
  });

  // --- StudentTable props ---

  it("passes correct props to StudentTable", async () => {
    const activeStudent = makeStudent({ status: "active" });
    const dropoutStudent = makeStudent({
      group_user_id: "gu-d",
      user_id: "u-d",
      status: "dropout",
    });

    setupAdminDefaults();
    mockProcessStudents.mockResolvedValue({
      students: [activeStudent, dropoutStudent],
      issues: [],
    });

    const permission = makePermission({ program_ids: [1, 64], role: "admin" });
    mockGetUserPermission.mockResolvedValue(permission);
    mockGetFeatureAccess.mockImplementation(
      (_perm: unknown, feature: string) => {
        if (feature === "students") return featureAccess(true, true);
        return featureAccess(true, true);
      },
    );

    await renderPage();

    const table = screen.getByTestId("student-table");
    const props = JSON.parse(table.getAttribute("data-props") || "{}");
    expect(props.students).toHaveLength(1); // only active
    expect(props.students[0].status).toBe("active");
    expect(props.dropoutStudents).toHaveLength(1);
    expect(props.dropoutStudents[0].status).toBe("dropout");
    expect(props.canEdit).toBe(true);
    expect(props.isAdmin).toBe(true);
  });

  it("passes effective program-context ids as userProgramIds to StudentTable", async () => {
    setupAdminDefaults();
    mockGetUserPermission.mockResolvedValue(
      makePermission({ program_ids: [1, 2, 64] }),
    );
    mockGetProgramContextSync.mockReturnValue({
      hasAccess: true,
      programIds: [1, 2, 64],
      isNVSOnly: false,
      hasCoEOrNodal: true,
    });

    await renderPage();

    const table = screen.getByTestId("student-table");
    const props = JSON.parse(table.getAttribute("data-props") || "{}");
    expect(props.userProgramIds).toEqual([1, 2, 64]);
  });

  it("passes seat-derived programs as userProgramIds when explicit program_ids is empty", async () => {
    // The seated-teacher case (pritamps@): explicit program_ids empty, but the
    // resolved program context includes the seat's program — that effective set
    // must reach StudentTable so the seated user can see/edit those students.
    setupAdminDefaults();
    mockGetUserPermission.mockResolvedValue(
      makePermission({ role: "teacher", program_ids: [] }),
    );
    mockGetProgramContextSync.mockReturnValue({
      hasAccess: true,
      programIds: [2], // derived purely from the centre seat
      isNVSOnly: false,
      hasCoEOrNodal: true,
    });

    await renderPage();

    const table = screen.getByTestId("student-table");
    const props = JSON.parse(table.getAttribute("data-props") || "{}");
    expect(props.userProgramIds).toEqual([2]);
  });

  // --- Data issues banner ---

  it("renders data issues banner when issues exist", async () => {
    setupAdminDefaults();
    mockProcessStudents.mockResolvedValue({
      students: [],
      issues: [
        {
          type: "duplicate_grade",
          studentName: "Aarav Sharma",
          groupUserId: "gu-1",
          details: "Enrolled in grade 11 twice",
        },
        {
          type: "multiple_schools",
          studentName: "Priya Singh",
          groupUserId: "gu-2",
          details: "Found in 2 schools",
        },
      ],
    });

    await renderPage();

    expect(screen.getByText(/2 data issues found/)).toBeInTheDocument();
    expect(screen.getByText(/Aarav Sharma/)).toBeInTheDocument();
    expect(screen.getByText(/Enrolled in grade 11 twice/)).toBeInTheDocument();
    expect(screen.getByText(/Priya Singh/)).toBeInTheDocument();
    expect(screen.getByText(/Found in 2 schools/)).toBeInTheDocument();
  });

  it("shows singular 'issue' text for single data issue", async () => {
    setupAdminDefaults();
    mockProcessStudents.mockResolvedValue({
      students: [],
      issues: [
        {
          type: "duplicate_grade",
          studentName: "Test Student",
          groupUserId: "gu-1",
          details: "Some issue",
        },
      ],
    });

    await renderPage();

    expect(screen.getByText(/1 data issue found/)).toBeInTheDocument();
  });

  it("does not render data issues banner when no issues", async () => {
    setupAdminDefaults();

    await renderPage();

    expect(screen.queryByText(/data issue/)).not.toBeInTheDocument();
  });

  // --- G10 Board list (#645) ---

  it("reads the G10 Board list for the JNV NVS card, in table order, and passes it down", async () => {
    setupAdminDefaults();
    const boards = [
      { code: "CBSE", name: "Central Board of Secondary Education", board_group: "National", sort_order: 1, is_active: true, search_aliases: [] },
      { code: "GSEB", name: "Gujarat Secondary and Higher Secondary Education Board", board_group: "State", sort_order: 16, is_active: false, search_aliases: ["GSHSEB"] },
    ];
    mockQuery.mockImplementation(async (sql: string) => (sql.includes("g10_boards") ? boards : []));

    await renderPage();

    expect(screen.getByText("JNV NVS Students")).toBeInTheDocument();
    const props = JSON.parse(screen.getByTestId("student-table").dataset.props || "{}");
    // The deactivated one too: a Student may still have it stored.
    expect(props.g10Boards).toEqual(boards);
    const reads = mockQuery.mock.calls.filter(([sql]) => sql.includes("g10_boards"));
    expect(reads).toHaveLength(1);
    expect(reads[0][0]).toMatch(/ORDER BY sort_order/);
  });

  // --- NVS streams from batches ---

  it("passes distinct NVS streams to StudentTable", async () => {
    setupAdminDefaults();
    // getBatchesWithMetadata returns batches with metadata
    mockQuery
      .mockReset()
      .mockResolvedValueOnce([makeSchool()]) // getSchoolByCode
      .mockResolvedValueOnce([]) // getStudents
      .mockResolvedValueOnce([]) // getGrades
      .mockResolvedValueOnce([
        {
          id: 1,
          name: "Batch A",
          batch_id: "b-1",
          program_id: 64,
          metadata: { stream: "Science", grade: 11 },
          group_id: "g-1",
        },
        {
          id: 2,
          name: "Batch B",
          batch_id: "b-2",
          program_id: 64,
          metadata: { stream: "Humanities", grade: 11 },
          group_id: "g-2",
        },
        {
          id: 3,
          name: "Batch C",
          batch_id: "b-3",
          program_id: 64,
          metadata: { stream: "Science", grade: 12 },
          group_id: "g-3",
        },
      ]);

    await renderPage();

    const table = screen.getByTestId("student-table");
    const props = JSON.parse(table.getAttribute("data-props") || "{}");
    expect(props.nvsStreams).toEqual(["Humanities", "Science"]); // sorted
  });

  it("handles batches with null metadata stream", async () => {
    setupAdminDefaults();
    mockQuery
      .mockReset()
      .mockResolvedValueOnce([makeSchool()])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 1,
          name: "Batch A",
          batch_id: "b-1",
          program_id: 64,
          metadata: { grade: 11 },
          group_id: "g-1",
        },
        {
          id: 2,
          name: "Batch B",
          batch_id: "b-2",
          program_id: 64,
          metadata: null,
          group_id: "g-2",
        },
      ]);

    await renderPage();

    const table = screen.getByTestId("student-table");
    const props = JSON.parse(table.getAttribute("data-props") || "{}");
    expect(props.nvsStreams).toEqual([]); // no stream defined
  });

  // --- hasMultipleSchools edge cases ---

  it("sets hasMultipleSchools=true for level 2 user", async () => {
    setupAdminDefaults();
    mockGetUserPermission.mockResolvedValue(
      makePermission({ level: 2, role: "program_manager", regions: ["West"] }),
    );

    await renderPage();

    const header = screen.getByTestId("page-header");
    expect(header).toHaveAttribute("data-back-href", "/dashboard?view=jnv-nvs");
  });

  it("sets hasMultipleSchools based on school_codes !== null condition", async () => {
    // Level 1, school_codes includes the school code (so access is granted)
    // but only 1 school code (so hasMultipleSchools = false based on length)
    // hasMultipleSchools = level >= 2 || (school_codes !== null && (school_codes?.length ?? 0) > 1)
    // For level 1, single code: false || (true && false) = false
    setupAdminDefaults();
    mockGetUserPermission.mockResolvedValue(
      makePermission({ level: 1, role: "teacher", school_codes: ["70705"] }),
    );

    await renderPage();

    const header = screen.getByTestId("page-header");
    expect(header).toHaveAttribute("data-back-href", "");
  });

  // --- Query verification ---

  it("queries school by udise_code parameter", async () => {
    setupAdminDefaults();

    await renderPage("12345678901");

    // First query is getSchoolByCode
    const firstCall = mockQuery.mock.calls[0];
    expect(firstCall[0]).toContain("s.udise_code = $1 OR s.code = $1");
    // Visible schools = JNV OR linked to an active centre (centre rollout).
    expect(firstCall[0]).toContain("af_school_category = 'JNV'");
    expect(firstCall[0]).toContain(
      "LEFT JOIN centres c ON c.school_id = s.id AND c.is_active = true",
    );
    expect(firstCall[1]).toEqual(["12345678901"]);
  });

  it("queries students with school id", async () => {
    setupAdminDefaults({ id: "school-42" });

    await renderPage();

    // Second query call is getStudents (after getSchoolByCode, but parallel with getGrades + getBatches)
    // getStudents query contains school id
    const studentQuery = mockQuery.mock.calls.find(
      (call: string[]) =>
        typeof call[0] === "string" && call[0].includes("group_user gu"),
    );
    expect(studentQuery).toBeDefined();
    expect(studentQuery![1]).toEqual(["school-42", "2026-2027", 64, PROGRAM_ATTRIBUTION_ORDER]);
  });

  it("queries batches with PROGRAM_IDS.NVS", async () => {
    setupAdminDefaults();

    await renderPage();

    const batchQuery = mockQuery.mock.calls.find(
      (call: unknown[]) =>
        typeof call[0] === "string" && call[0].includes("FROM batch b"),
    );
    expect(batchQuery).toBeDefined();
    expect(batchQuery![1]).toEqual([64]); // PROGRAM_IDS.NVS
  });

  it("shows the eligible Teacher the Holistic Mentorship workspace", async () => {
    setupAdminDefaults();
    const teacherPermission = makePermission({
      role: "teacher",
      email: "teacher@avantifellows.org",
    });
    mockGetServerSession.mockResolvedValue(
      googleSession({ user: { email: "teacher@avantifellows.org" } })
    );
    mockGetUserPermission.mockResolvedValue(teacherPermission);
    mockRequireHolisticMentorshipAccess.mockResolvedValue({
      ok: true,
      permission: teacherPermission,
      school: { id: 20, code: "70705" },
      actorUserId: 101,
    });

    await renderPage();

    expect(screen.getByTestId("tab-holistic_mentorship")).toHaveTextContent(
      "Holistic Mentorship"
    );
    expect(screen.getByRole("heading", { name: "Holistic Mentorship" })).toBeInTheDocument();
    expect(
      screen.getByText("Assign Students to yourself to start mentorship")
    ).toBeInTheDocument();
    expect(mockRequireHolisticMentorshipAccess).toHaveBeenCalledWith(
      expect.objectContaining({ user: { email: "teacher@avantifellows.org" } }),
      "roster_view",
      { schoolCode: "70705" }
    );
  });

  it("hides Holistic navigation when the shared policy denies access", async () => {
    setupAdminDefaults();
    await renderPage();
    expect(screen.queryByTestId("tab-holistic_mentorship")).not.toBeInTheDocument();
  });

  it("checks the current School is in Program 1 before showing Admin Holistic navigation", async () => {
    setupAdminDefaults();
    await renderPage();
    expect(mockRequireHolisticMentorshipAccess).toHaveBeenCalledWith(
      expect.anything(),
      "assignment_coverage_read",
      { schoolCode: "70705", programId: undefined }
    );
  });

  it("shows Admin read-only Holistic assignment coverage for the current School", async () => {
    const { permission } = setupAdminDefaults({ id: "20", code: "SCH001" });
    mockRequireHolisticMentorshipAccess.mockResolvedValue({
      ok: true,
      permission,
      school: { id: 20, code: "SCH001", programId: 1 },
      actorUserId: 101,
      canEdit: false,
    });
    mockListHolisticAssignmentRoster.mockResolvedValue([{
      studentId: 41,
      name: "Asha Rao",
      externalStudentId: "S41",
      grade: 11,
      activePhaseId: 73,
      activeNotesState: "draft",
      ownership: { mappingId: 8, mentorUserId: 9, mentorName: "Anita Mentor" },
    }]);

    await renderPage();

    expect(screen.getByText("School assignment coverage for 2026-2027")).toBeInTheDocument();
    expect(screen.getByText("Asha Rao")).toBeInTheDocument();
    // No assignment checkboxes; the Enrollment tab's flag filter is unrelated.
    expect(
      screen.queryByRole("checkbox", { name: /^(?!Needs intervention only)/ }),
    ).not.toBeInTheDocument();
    expect(mockListHolisticAssignmentRoster).toHaveBeenCalledWith({
      permission,
      schoolId: 20,
      programId: 1,
      academicYear: "2026-2027",
    });
  });

  it.each(["program_manager", "program_admin"] as const)(
    "shows scoped read-only Assignment Coverage for an in-scope %s",
    async (role) => {
    setupAdminDefaults({ id: "20", code: "SCH001" });
    const permission = makePermission({
      email: `${role}@example.com`,
      role,
      level: 1,
      school_codes: ["SCH001"],
      program_ids: [1],
    });
    mockGetServerSession.mockResolvedValue(googleSession({ user: { email: `${role}@example.com` } }));
    mockGetUserPermission.mockResolvedValue(permission);
    mockRequireHolisticMentorshipAccess.mockResolvedValue({
      ok: true,
      permission,
      school: { id: 20, code: "SCH001", programId: 1 },
      programId: 1,
      programIds: [1],
      canEdit: false,
    });
    mockListHolisticAssignmentRoster.mockResolvedValue([{
      studentId: 41,
      name: "Asha Rao",
      externalStudentId: "S41",
      grade: 11,
      activePhaseId: 73,
      activeNotesState: null,
      ownership: { mappingId: 8, mentorUserId: 9, mentorName: "Anita Mentor" },
    }]);
    mockGetHolisticAssignmentCoverageSummary.mockResolvedValue({
      eligible: 1,
      assigned: 1,
      unassigned: 0,
      activeMentors: 1,
      coveragePercentage: 100,
      completed: 0,
      pending: 1,
      noActivePhase: 0,
    });

    await renderPage();

    expect(screen.getByText("School assignment coverage for 2026-2027")).toBeInTheDocument();
    expect(screen.getByText("Asha Rao")).toBeInTheDocument();
    expect(screen.getByText("100.0%")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Assign|Remove Mentor/ })).not.toBeInTheDocument();
    expect(mockRequireHolisticMentorshipAccess).toHaveBeenCalledWith(
      expect.objectContaining({ user: { email: `${role}@example.com` } }),
      "assignment_coverage_read",
      { schoolCode: "SCH001", programId: undefined },
    );
    expect(mockListHolisticAssignmentRoster).toHaveBeenCalledWith({
      permission,
      schoolId: 20,
      programId: 1,
      academicYear: "2026-2027",
    });
    expect(mockGetHolisticAssignmentCoverageSummary).toHaveBeenCalledWith({
      permission,
      schoolId: 20,
      programId: 1,
      academicYear: "2026-2027",
    });
  });

  it("passes an explicit supported Program through for a multi-Program School", async () => {
    setupAdminDefaults({ id: "20", code: "SCH001", centre_program_ids: [1, 78] });
    const permission = makePermission({
      email: "pm@example.com",
      role: "program_manager",
      level: 1,
      school_codes: ["SCH001"],
      program_ids: [1, 78],
    });
    mockGetServerSession.mockResolvedValue(googleSession({ user: { email: "pm@example.com" } }));
    mockGetUserPermission.mockResolvedValue(permission);
    mockRequireHolisticMentorshipAccess.mockResolvedValue({
      ok: true,
      permission,
      school: { id: 20, code: "SCH001", programId: 78 },
      programId: 78,
      programIds: [78],
      canEdit: false,
    });

    await renderPage("24120100101", "78");

    expect(mockRequireHolisticMentorshipAccess).toHaveBeenCalledWith(
      expect.anything(),
      "assignment_coverage_read",
      { schoolCode: "SCH001", programId: 78 },
    );
    expect(mockListHolisticAssignmentRoster).toHaveBeenCalledWith(
      expect.objectContaining({ programId: 78, schoolId: 20 }),
    );
  });

  it("offers an explicit choice when an Admin opens a dual-Program School without a selection", async () => {
    setupAdminDefaults({ id: "20", code: "SCH001", centre_program_ids: [78, 1] });
    const permission = makePermission({ role: "admin", program_ids: [1] });
    mockGetUserPermission.mockResolvedValue(permission);

    await renderPage();

    expect(screen.getByTestId("tab-holistic_mentorship")).toHaveTextContent(
      "Choose a Holistic Mentorship Program",
    );
    expect(screen.getByRole("link", { name: "JNV CoE" })).toHaveAttribute(
      "href",
      "/school/SCH001?program_id=1",
    );
    expect(screen.getByRole("link", { name: "EMRS CoE" })).toHaveAttribute(
      "href",
      "/school/SCH001?program_id=78",
    );
    expect(
      within(screen.getByTestId("tab-holistic_mentorship"))
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toEqual([
      "/school/SCH001?program_id=1",
      "/school/SCH001?program_id=78",
    ]);
    expect(mockRequireHolisticMentorshipAccess).not.toHaveBeenCalled();
  });

  it("scopes the dual-Program choice to a Program Manager's permitted Program", async () => {
    setupAdminDefaults({ id: "20", code: "SCH001", centre_program_ids: [1, 78] });
    const permission = makePermission({
      email: "pm@example.com",
      role: "program_manager",
      level: 1,
      school_codes: ["SCH001"],
      program_ids: [1],
    });
    mockGetServerSession.mockResolvedValue(
      googleSession({ user: { email: "pm@example.com" } }),
    );
    mockGetUserPermission.mockResolvedValue(permission);
    mockRequireHolisticMentorshipAccess.mockResolvedValue({
      ok: true,
      permission,
      school: { id: 20, code: "SCH001", programId: 1 },
      programId: 1,
      programIds: [1],
      canEdit: false,
    });

    await renderPage();

    expect(screen.queryByRole("link", { name: "EMRS CoE" })).not.toBeInTheDocument();
    expect(screen.queryByText("Choose a Holistic Mentorship Program")).not.toBeInTheDocument();
    expect(mockRequireHolisticMentorshipAccess).toHaveBeenCalledWith(
      expect.objectContaining({ user: { email: "pm@example.com" } }),
      "assignment_coverage_read",
      { schoolCode: "SCH001", programId: 1 },
    );
  });

  it("resolves a single supported Program before the School Holistic access gate", async () => {
    setupAdminDefaults({ id: "20", code: "SCH001", centre_program_ids: [78] });
    const permission = makePermission({ role: "teacher", program_ids: [78] });
    mockGetUserPermission.mockResolvedValue(permission);
    mockGetServerSession.mockResolvedValue(
      googleSession({ user: { email: "teacher@avantifellows.org" } }),
    );
    mockGetProgramContextSync.mockReturnValue({
      hasAccess: true,
      programIds: [78],
      isNVSOnly: false,
      hasCoEOrNodal: true,
    });
    mockRequireHolisticMentorshipAccess.mockResolvedValue({
      ok: true,
      permission,
      school: { id: 20, code: "SCH001", programId: 78 },
      actorUserId: 101,
      canEdit: false,
    });

    await renderPage();

    expect(mockRequireHolisticMentorshipAccess).toHaveBeenCalledWith(
      expect.anything(),
      "roster_view",
      { schoolCode: "SCH001", programId: 78 },
    );
  });

  it("does not expose Holistic coverage for a forged unsupported Program URL", async () => {
    setupAdminDefaults({ id: "20", code: "SCH001" });

    await renderPage("24120100101", "999", "progress");

    expect(mockRequireHolisticMentorshipAccess).not.toHaveBeenCalled();
    expect(mockListHolisticAssignmentRoster).not.toHaveBeenCalled();
    expect(screen.queryByTestId("tab-holistic_mentorship")).not.toBeInTheDocument();
    expect(screen.getByTestId("page-header")).toHaveAttribute(
      "data-back-href",
      "/dashboard?view=jnv-nvs",
    );
  });

  it("wires eligible Mentors into writable Admin coverage assignments", async () => {
    const { permission } = setupAdminDefaults({ id: "20", code: "SCH001" });
    mockRequireHolisticMentorshipAccess.mockResolvedValue({
      ok: true,
      permission,
      school: { id: 20, code: "SCH001", programId: 78 },
      actorUserId: 101,
      canEdit: true,
    });
    mockListHolisticAssignmentRoster.mockResolvedValue([{
      studentId: 42,
      name: "Ravi Shah",
      externalStudentId: "S42",
      grade: 12,
      activePhaseId: 74,
      activeNotesState: null,
      ownership: null,
    }]);
    mockListEligibleHolisticMentors.mockResolvedValue([
      { userId: 27, name: "Nila Mentor", email: "nila@example.com" },
    ]);

    await renderPage();

    expect(screen.getByRole("button", { name: "Assign Ravi Shah" })).toBeEnabled();
    expect(mockListEligibleHolisticMentors).toHaveBeenCalledWith({
      schoolId: 20,
      programId: 78,
    });
  });

  it("shows the dedicated Admin only Holistic School coverage without reading enrollment data", async () => {
    const permission = makePermission({
      email: "holistic@example.com",
      level: 3,
      role: "holistic_mentorship_admin",
      program_ids: [94],
    });
    mockGetServerSession.mockResolvedValue(
      googleSession({ user: { email: "holistic@example.com" } })
    );
    mockQuery.mockResolvedValueOnce([makeSchool({ centre_program_ids: [94] })]);
    mockGetUserPermission.mockResolvedValue(permission);
    mockGetFeatureAccess.mockReturnValue(featureAccess(true, true));
    mockRequireHolisticMentorshipAccess.mockResolvedValue({
      ok: true,
      permission,
      school: { id: 20, code: "70705", programId: 94 },
      canEdit: true,
    });
    mockListHolisticAssignmentRoster.mockResolvedValue([{
      studentId: 42,
      name: "Ravi Shah",
      externalStudentId: "S42",
      grade: 12,
      activePhaseId: 74,
      activeNotesState: null,
      ownership: null,
    }]);

    await renderPage("70705", "94", "progress");

    expect(screen.getByTestId("school-tabs")).toHaveAttribute(
      "data-default-tab",
      "holistic_mentorship",
    );
    expect(screen.getByTestId("tab-holistic_mentorship")).toBeInTheDocument();
    expect(screen.queryByTestId("tab-enrollment")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Assign Ravi Shah" })).toBeEnabled();
    expect(screen.getByTestId("page-header")).toHaveAttribute(
      "data-back-href",
      "/admin/holistic-mentorship?program_id=94",
    );
    expect(mockProcessStudents).not.toHaveBeenCalled();
  });

  it.each(["admin", "program_manager", "program_admin"] as const)(
    "gives a read-only %s no Download List (unchanged by the PMU rule)",
    async (role) => {
      setupAdminDefaults();
      const actual = await vi.importActual<typeof import("@/lib/permissions")>(
        "@/lib/permissions",
      );
      mockGetUserPermission.mockResolvedValue(
        makePermission({ role, read_only: true }),
      );
      mockGetFeatureAccess.mockImplementation(actual.getFeatureAccess);
      mockGetProgramContextSync.mockImplementation(actual.getProgramContextSync);
      mockProcessStudents.mockResolvedValue({
        students: [makeStudent({ student_program_ids: [64] })],
        issues: [],
      });

      await renderPage();

      expect(screen.getByText("JNV NVS Students")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Download List" })).not.toBeInTheDocument();
    },
  );

  // --- level 2 region check with null school region ---

  it("denies access for level 2 user when school region is null", async () => {
    mockGetServerSession.mockResolvedValue(googleSession());
    mockQuery.mockResolvedValueOnce([makeSchool({ region: null })]);
    mockGetUserPermission.mockResolvedValue(
      makePermission({ level: 2, role: "program_manager", regions: ["West"] }),
    );

    const jsx = await SchoolPage({
      params: Promise.resolve({ udise: "24120100101" }),
    });
    await renderResolved(jsx);

    expect(screen.getByText("Access Denied")).toBeInTheDocument();
  });

  // --- Empty students ---

  it("renders with empty student list", async () => {
    setupAdminDefaults();

    await renderPage();

    // No students, but allowed NVS staff still get the NVS add entry point.
    expect(screen.queryByText("JNV CoE Students")).not.toBeInTheDocument();
    expect(screen.queryByText("JNV Nodal Students")).not.toBeInTheDocument();
    expect(screen.getByText("JNV NVS Students")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Add Student" }),
    ).toBeInTheDocument();

    expect(screen.getByTestId("student-table")).toBeInTheDocument();
    const table = screen.getByTestId("student-table");
    const props = JSON.parse(table.getAttribute("data-props") || "{}");
    expect(props.students).toHaveLength(0);
    expect(props.dropoutStudents).toHaveLength(0);
  });
});
