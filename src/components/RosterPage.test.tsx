import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";

const {
  mockQuery,
  mockGetSchoolRoster,
  mockGetLmsSupportedProgramIds,
  mockGetResolvedPermission,
  mockSchoolHasAlumni,
} = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockGetSchoolRoster: vi.fn(),
  mockGetLmsSupportedProgramIds: vi.fn(),
  mockGetResolvedPermission: vi.fn(),
  mockSchoolHasAlumni: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));

vi.mock("@/lib/db", () => ({ query: mockQuery }));
vi.mock("@/lib/school-students", () => ({
  getSchoolRoster: mockGetSchoolRoster,
  getCentreStudents: vi.fn(),
}));
vi.mock("@/lib/lms-programs", () => ({
  getLmsSupportedProgramIds: mockGetLmsSupportedProgramIds,
}));
vi.mock("@/lib/alumni/schools", () => ({
  schoolHasAlumni: mockSchoolHasAlumni,
}));
vi.mock("@/lib/permissions", async () => {
  const actual = await vi.importActual<typeof import("@/lib/permissions")>("@/lib/permissions");
  return {
    ...actual,
    getResolvedPermission: mockGetResolvedPermission,
    getAccessibleSchoolCodes: vi.fn(async () => ["70705"]),
    canAccessSchoolSync: vi.fn(() => true),
    hasMultipleSchools: vi.fn(() => true),
  };
});
vi.mock("@/lib/academic-mentorship", () => ({
  getAcademicMentorshipActorUserId: vi.fn(async () => 101),
  listAcademicMentorshipMappings: vi.fn(async () => []),
  listAcademicMentorshipTeacherMentees: vi.fn(async () => []),
}));
vi.mock("@/lib/holistic-mentorship", () => ({
  requireHolisticMentorshipAccess: vi.fn(async () => ({ ok: false, status: 403, error: "Forbidden" })),
}));
vi.mock("@/lib/holistic-mappings", () => ({
  getHolisticAssignmentCoverageSummary: vi.fn(async () => null),
  listHolisticAssignmentRoster: vi.fn(async () => []),
}));
vi.mock("@/lib/holistic-mentor-eligibility", () => ({
  listEligibleHolisticMentors: vi.fn(async () => []),
}));

vi.mock("@/components/PageHeader", () => ({
  default: ({ title }: { title: string }) => <header>{title}</header>,
}));
vi.mock("@/components/SchoolTabs", () => ({
  default: ({ tabs }: { tabs: Array<{ id: string; content: ReactNode }> }) => (
    <div>
      {tabs.map((tab) => (
        <div key={tab.id} data-testid={`tab-content-${tab.id}`}>
          {tab.content}
        </div>
      ))}
    </div>
  ),
}));
vi.mock("@/components/enrollment/EnrollmentTabContent", () => ({
  default: () => <div data-testid="enrollment-tab" />,
}));
vi.mock("@/components/curriculum/CurriculumTab", () => ({
  default: () => <div data-testid="curriculum-tab" />,
}));
vi.mock("@/components/quiz-sessions/QuizSessionsTab", () => ({
  default: () => <div data-testid="quiz-sessions-tab" />,
}));
vi.mock("@/components/teacher-feedback/TeacherFeedbackTab", () => ({
  default: () => <div data-testid="teacher-feedback-tab" />,
}));
vi.mock("@/components/VisitsTab", () => ({
  default: () => <div data-testid="visits-tab" />,
}));
vi.mock("@/components/alumni/AlumniTab", () => ({
  default: () => <div data-testid="alumni-tab" />,
}));
vi.mock("@/components/test-attendance/TestAttendanceTab", () => ({
  default: () => <div data-testid="test-attendance-tab" />,
}));
vi.mock("@/components/nvs-performance/NvsPerformanceTab", () => ({
  default: ({ schoolUdise }: { schoolUdise: string }) => (
    <div data-testid="nvs-performance-tab" data-school-udise={schoolUdise}>
      NvsPerformanceTab
    </div>
  ),
}));
vi.mock("@/components/PerformanceTab", () => ({
  default: ({
    schoolUdise,
    lockedProgram,
    nvsView,
    nvsOnly,
  }: {
    schoolUdise: string;
    lockedProgram?: string;
    nvsView?: ReactNode;
    nvsOnly?: boolean;
  }) => (
    <div
      data-testid="performance-tab"
      data-school-udise={schoolUdise}
      data-locked-program={lockedProgram ?? ""}
      data-nvs-only={String(Boolean(nvsOnly))}
    >
      {nvsView}
    </div>
  ),
}));

import RosterPage, { type RosterSchool } from "./RosterPage";

const JNV_SCHOOL: RosterSchool = {
  id: "school-1",
  name: "JNV Bhavnagar",
  code: "70705",
  udise_code: "24120100101",
  district: "Bhavnagar",
  state: "Gujarat",
  region: "Pune",
  af_school_category: "JNV",
  centre_program_ids: [64],
};

const SESSION = {
  user: { email: "viewer@avantifellows.org", name: "Viewer" },
  expires: "2099-01-01T00:00:00.000Z",
};

function makeStudent(overrides: Record<string, unknown> = {}) {
  return {
    group_user_id: "gu-1",
    user_id: "u-1",
    first_name: "Asha",
    last_name: "Bose",
    email: null,
    phone: null,
    student_id: "S-1",
    apaar_id: null,
    category: null,
    stream: "Engineering",
    gender: "Female",
    program_id: 64,
    program_name: "JNV NVS",
    student_program_ids: [64],
    dropout_program_ids: [],
    grade_id: "11",
    grade: 11,
    grade_academic_year: "2026-2027",
    batch_id: "b-1",
    batch_name: "JNV NVS G11",
    status: "active",
    ...overrides,
  };
}

async function renderSchoolRoster() {
  const jsx = await RosterPage({
    scope: { kind: "school", school: JNV_SCHOOL },
    session: SESSION,
  });
  return render(jsx);
}

describe("RosterPage NVS Performance routing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockQuery.mockResolvedValue([]);
    mockGetLmsSupportedProgramIds.mockResolvedValue([1, 64]);
    mockSchoolHasAlumni.mockResolvedValue(false);
  });

  it.each(["pmu_manager", "pmu_govt_school_user"] as const)(
    "always renders NvsPerformanceTab (never legacy PerformanceTab) for %s on a JNV school even with an empty roster",
    async (role) => {
      mockGetResolvedPermission.mockResolvedValue({
        email: SESSION.user.email,
        level: 1,
        role,
        program_ids: [64],
        school_codes: ["70705"],
        regions: null,
        read_only: false,
      });
      mockGetSchoolRoster.mockResolvedValue({ students: [], issues: [], examRecordsFailed: false });

      await renderSchoolRoster();

      const performance = screen.getByTestId("tab-content-performance");
      expect(within(performance).getByTestId("nvs-performance-tab")).toHaveAttribute(
        "data-school-udise",
        "24120100101",
      );
      expect(within(performance).queryByTestId("performance-tab")).not.toBeInTheDocument();
    },
  );

  it("renders NvsPerformanceTab for PMU even when students are not on the Test Attendance list", async () => {
    mockGetResolvedPermission.mockResolvedValue({
      email: SESSION.user.email,
      level: 1,
      role: "pmu_manager",
      program_ids: [64],
      school_codes: ["70705"],
      regions: null,
      read_only: false,
    });
    // Grade 10 NVS student is not on the Grade 11/12 Test Attendance list.
    mockGetSchoolRoster.mockResolvedValue({
      students: [makeStudent({ grade: 10, student_program_ids: [64] })],
      issues: [],
      examRecordsFailed: false,
    });

    await renderSchoolRoster();

    const performance = screen.getByTestId("tab-content-performance");
    expect(within(performance).getByTestId("nvs-performance-tab")).toBeInTheDocument();
    expect(within(performance).queryByTestId("performance-tab")).not.toBeInTheDocument();
  });

  it("passes nvsOnly=true to PerformanceTab for an Admin at an NVS-only JNV school", async () => {
    mockGetResolvedPermission.mockResolvedValue({
      email: SESSION.user.email,
      level: 3,
      role: "admin",
      program_ids: [1, 64],
      school_codes: null,
      regions: null,
      read_only: false,
    });
    mockGetSchoolRoster.mockResolvedValue({
      students: [makeStudent({ grade: 11, student_program_ids: [64] })],
      issues: [],
      examRecordsFailed: false,
    });

    await renderSchoolRoster();

    const tab = within(screen.getByTestId("tab-content-performance")).getByTestId("performance-tab");
    expect(tab).toHaveAttribute("data-nvs-only", "true");
    expect(within(tab).getByTestId("nvs-performance-tab")).toBeInTheDocument();
  });

  it("passes nvsOnly=false to PerformanceTab for an Admin at a mixed JNV school", async () => {
    mockGetResolvedPermission.mockResolvedValue({
      email: SESSION.user.email,
      level: 3,
      role: "admin",
      program_ids: [1, 64],
      school_codes: null,
      regions: null,
      read_only: false,
    });
    mockGetSchoolRoster.mockResolvedValue({
      students: [
        makeStudent({ group_user_id: "gu-1", user_id: "u-1", grade: 11, student_program_ids: [64] }),
        makeStudent({ group_user_id: "gu-2", user_id: "u-2", grade: 11, program_id: 1, program_name: "JNV CoE", student_program_ids: [1] }),
      ],
      issues: [],
      examRecordsFailed: false,
    });

    await renderSchoolRoster();

    const tab = within(screen.getByTestId("tab-content-performance")).getByTestId("performance-tab");
    expect(tab).toHaveAttribute("data-nvs-only", "false");
    expect(within(tab).getByTestId("nvs-performance-tab")).toBeInTheDocument();
  });
});
