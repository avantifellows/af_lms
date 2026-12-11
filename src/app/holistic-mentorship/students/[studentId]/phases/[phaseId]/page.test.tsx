import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockAccess, mockActivePhaseId, mockDetail, mockDictationSettings, mockNotFound, mockRedirect, mockRemainingSeconds, mockSession,
} = vi.hoisted(() => ({
  mockAccess: vi.fn(),
  mockActivePhaseId: vi.fn(),
  mockDictationSettings: vi.fn(() => ({ enabled: false, apiKey: null as string | null, zeroRetention: false })),
  mockRemainingSeconds: vi.fn(),
  mockDetail: vi.fn(),
  mockNotFound: vi.fn(() => { throw new Error("NOT_FOUND"); }),
  mockRedirect: vi.fn((url: string) => { throw new Error(`REDIRECT:${url}`); }),
  mockSession: vi.fn(),
}));

vi.mock("next-auth", () => ({ getServerSession: mockSession }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("next/navigation", () => ({ notFound: mockNotFound, redirect: mockRedirect }));
vi.mock("@/lib/holistic-mentorship", () => ({ requireHolisticMentorshipAccess: mockAccess }));
vi.mock("@/lib/holistic-student-phase", () => ({
  getHolisticStudentPhase: mockDetail,
  getHolisticStudentActivePhaseId: mockActivePhaseId,
}));
vi.mock("@/lib/holistic-dictation", () => ({
  holisticDictationSettings: mockDictationSettings,
  getHolisticDictationRemainingSeconds: mockRemainingSeconds,
}));
vi.mock("@/components/holistic-mentorship/StudentPhaseWorkspace", () => ({
  default: ({ detail, source, backHref, canRegenerateProfile, dictation }: {
    detail: { student: { name: string } };
    source?: "school" | "school-progress" | "progress";
    backHref?: string;
    canRegenerateProfile?: boolean;
    dictation?: { enabled: boolean; remainingSeconds: number };
  }) => (
    <div data-testid="student-phase-workspace"
      data-can-regenerate-profile={String(canRegenerateProfile)}
      data-dictation={JSON.stringify(dictation)}>
      {backHref && <a href={backHref}>{(source === "school" || source === "school-progress")
        ? "Back to Assignment Coverage"
        : "Back to Students and Progress"}</a>}
      <h1>{detail.student.name}</h1>
    </div>
  ),
}));

import StudentPhasePage from "./page";

const props = {
  params: Promise.resolve({ studentId: "41", phaseId: "73" }),
  searchParams: Promise.resolve({ school_code: "SCH001", academic_year: "2026-2027" }),
};

describe("StudentPhasePage", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns a Teacher to the active Holistic Mentorship School tab", async () => {
    mockSession.mockResolvedValue({ user: { email: "teacher@example.com" } });
    mockAccess.mockResolvedValue({
      ok: true,
      permission: { role: "teacher" },
      school: { id: 4, name: "School One" },
      actorUserId: 9,
      canEdit: true,
    });
    mockDetail.mockResolvedValue({
      student: { name: "Asha Rao" },
      phases: [],
      selectedPhase: { phaseId: 73, locked: false },
    });

    const { container } = render(await StudentPhasePage(props));

    expect(
      container.querySelector('a[href="/school/SCH001?tab=holistic_mentorship"]')
    ).toBeInTheDocument();
  });

  it("renders the same read-only Student/Phase page for a Holistic Mentorship Admin", async () => {
    mockSession.mockResolvedValue({ user: { email: "holistic@example.com" } });
    mockAccess.mockResolvedValue({ ok: true, permission: { role: "holistic_mentorship_admin" }, school: { id: 4 } });
    mockDetail.mockResolvedValue({
      student: { name: "Asha Rao" },
      phases: [],
      selectedPhase: { phaseId: 73, locked: false },
    });

    render(await StudentPhasePage(props));

    expect(screen.getByRole("heading", { name: "Asha Rao" })).toBeInTheDocument();
    expect(mockDetail).toHaveBeenCalledWith(expect.objectContaining({
      studentId: 41,
      phaseId: 73,
      role: "holistic_mentorship_admin",
    }));
  });

  it("renders a scoped Program Manager detail without Profile regeneration capability", async () => {
    mockSession.mockResolvedValue({ user: { email: "manager@example.com" } });
    mockAccess.mockResolvedValue({
      ok: true,
      permission: { role: "program_manager" },
      school: { id: 4, name: "School One" },
      canEdit: false,
    });
    mockDetail.mockResolvedValue({
      student: { name: "Asha Rao" },
      phases: [],
      selectedPhase: { phaseId: 73, locked: false },
      readOnly: true,
    });

    render(await StudentPhasePage(props));

    expect(screen.getByTestId("student-phase-workspace"))
      .toHaveAttribute("data-can-regenerate-profile", "false");
    expect(mockDetail).toHaveBeenCalledWith(expect.objectContaining({
      role: "program_manager",
      canEdit: false,
    }));
  });

  it("returns a Program Manager opened from Progress to the selected Program workspace", async () => {
    mockSession.mockResolvedValue({ user: { email: "manager@example.com" } });
    mockAccess.mockResolvedValue({
      ok: true,
      permission: { role: "program_manager" },
      school: { id: 4, name: "School One" },
      canEdit: false,
    });
    mockDetail.mockResolvedValue({
      student: { name: "Asha Rao" },
      phases: [],
      selectedPhase: { phaseId: 73, locked: false },
      readOnly: true,
    });
    const progressProps = {
      ...props,
      searchParams: Promise.resolve({
        school_code: "SCH001",
        academic_year: "2026-2027",
        program_id: "78",
        source: "progress",
      }),
    };

    const { container } = render(await StudentPhasePage(progressProps));

    expect(container.querySelector(
      'a[href="/admin/holistic-mentorship?program_id=78"]'
    )).toBeInTheDocument();
  });

  it("returns a Program Admin opened from Progress to the selected Program workspace", async () => {
    mockSession.mockResolvedValue({ user: { email: "program-admin@example.com" } });
    mockAccess.mockResolvedValue({
      ok: true,
      permission: { role: "program_admin" },
      school: { id: 4, name: "School One" },
      canEdit: false,
    });
    mockDetail.mockResolvedValue({
      student: { name: "Asha Rao" },
      phases: [],
      selectedPhase: { phaseId: 73, locked: false },
      readOnly: true,
    });
    const progressProps = {
      ...props,
      searchParams: Promise.resolve({
        school_code: "SCH001",
        academic_year: "2026-2027",
        program_id: "78",
        source: "progress",
      }),
    };

    const { container } = render(await StudentPhasePage(progressProps));

    expect(container.querySelector(
      'a[href="/admin/holistic-mentorship?program_id=78"]'
    )).toBeInTheDocument();
  });

  it.each(["school", "school-progress"])("returns a global Admin from %s to the correct School context", async (source) => {
    mockSession.mockResolvedValue({ user: { email: "admin@example.com" } });
    mockAccess.mockResolvedValue({
      ok: true,
      permission: { role: "admin" },
      school: { id: 4, name: "School One" },
      canEdit: false,
    });
    mockDetail.mockResolvedValue({
      student: { name: "Asha Rao" },
      phases: [],
      selectedPhase: { phaseId: 73, locked: false },
      readOnly: true,
    });
    const schoolProps = {
      ...props,
      searchParams: Promise.resolve({
        school_code: "SCH001",
        academic_year: "2026-2027",
        program_id: "78",
        source,
      }),
    };

    render(await StudentPhasePage(schoolProps));

    expect(screen.getByRole("link", { name: "Back to Assignment Coverage" })).toHaveAttribute(
      "href",
      `/school/SCH001?tab=holistic_mentorship&program_id=78${source === "school-progress" ? "&source=progress" : ""}`,
    );
  });

  it("returns a Holistic Mentorship Admin opened from School coverage to that School tab", async () => {
    mockSession.mockResolvedValue({ user: { email: "holistic@example.com" } });
    mockAccess.mockResolvedValue({
      ok: true,
      permission: { role: "holistic_mentorship_admin" },
      school: { id: 4, name: "School One" },
      canEdit: true,
    });
    mockDetail.mockResolvedValue({
      student: { name: "Asha Rao" },
      phases: [],
      selectedPhase: { phaseId: 73, locked: false },
      readOnly: true,
    });
    const schoolProps = {
      ...props,
      searchParams: Promise.resolve({
        school_code: "SCH001",
        academic_year: "2026-2027",
        program_id: "78",
        source: "school",
      }),
    };

    render(await StudentPhasePage(schoolProps));

    expect(screen.getByRole("link", { name: "Back to Assignment Coverage" })).toHaveAttribute(
      "href",
      "/school/SCH001?tab=holistic_mentorship&program_id=78",
    );
  });

  it("opens a prior-year Admin drill-down from Progress without requiring a current Mapping", async () => {
    mockSession.mockResolvedValue({ user: { email: "holistic@example.com" } });
    mockAccess.mockResolvedValue({
      ok: true,
      permission: { role: "holistic_mentorship_admin" },
      school: { id: 4, name: "School One" },
      canEdit: true,
    });
    mockDetail.mockResolvedValue({
      student: { name: "Asha Rao" },
      phases: [],
      selectedPhase: {
        phaseId: 73,
        locked: false,
        canEditNotes: false,
        notes: { state: "submitted", answers: [{ answer: "A weekly plan" }] },
      },
      readOnly: true,
    });
    const priorYearProps = {
      ...props,
      searchParams: Promise.resolve({ school_code: "SCH001", academic_year: "2025-2026" }),
    };

    const { container } = render(await StudentPhasePage(priorYearProps));

    expect(screen.getByRole("heading", { name: "Asha Rao" })).toBeInTheDocument();
    expect(container.querySelector(
      'a[href="/admin/holistic-mentorship?program_id=1"]'
    )).toBeInTheDocument();
    expect(mockAccess).toHaveBeenCalledWith(
      { user: { email: "holistic@example.com" } },
      "mapped_student_read",
      { schoolCode: "SCH001", studentId: 41, programId: 1, academicYear: "2025-2026" }
    );
    expect(mockDetail).toHaveBeenCalledWith(expect.objectContaining({
      studentId: 41,
      phaseId: 73,
      academicYear: "2025-2026",
      role: "holistic_mentorship_admin",
      canEdit: true,
    }));
  });

  it("redirects a Locked deep link to the Active available Phase in the requested year", async () => {
    mockSession.mockResolvedValue({ user: { email: "teacher@example.com" } });
    mockAccess.mockResolvedValue({
      ok: true,
      permission: { role: "teacher" },
      school: { id: 4, name: "School One" },
      actorUserId: 9,
      canEdit: true,
    });
    mockDetail.mockResolvedValue({
      student: { name: "Asha Rao" },
      phases: [
        { phaseId: 73, number: 1, title: "Locked", locked: true },
        { phaseId: 72, number: 4, title: "Prior year", locked: false, active: true, academicYear: "2025-2026" },
        { phaseId: 74, number: 2, title: "Current", locked: false, active: true, academicYear: "2026-2027" },
      ],
      selectedPhase: { phaseId: 73, number: 1, title: "Locked", locked: true },
    });

    await expect(StudentPhasePage(props)).rejects.toThrow(
      "REDIRECT:/holistic-mentorship/students/41/phases/74?school_code=SCH001&academic_year=2026-2027&program_id=1"
    );
  });

  it.each(["school", "school-progress"])("preserves %s origin when redirected from a Locked Phase", async (source) => {
    mockSession.mockResolvedValue({ user: { email: "holistic@example.com" } });
    mockAccess.mockResolvedValue({
      ok: true,
      permission: { role: "holistic_mentorship_admin" },
      school: { id: 4, name: "School One" },
      canEdit: true,
    });
    mockDetail.mockResolvedValue({
      student: { name: "Asha Rao" },
      phases: [
        { phaseId: 73, number: 1, title: "Locked", locked: true },
        { phaseId: 74, number: 2, title: "Current", locked: false, active: true, academicYear: "2026-2027" },
      ],
      selectedPhase: { phaseId: 73, number: 1, title: "Locked", locked: true },
      readOnly: true,
    });
    const schoolProps = {
      ...props,
      searchParams: Promise.resolve({
        school_code: "SCH001",
        academic_year: "2026-2027",
        program_id: "78",
        source,
      }),
    };

    await expect(StudentPhasePage(schoolProps)).rejects.toThrow(
      `REDIRECT:/holistic-mentorship/students/41/phases/74?school_code=SCH001&academic_year=2026-2027&program_id=78&source=${source}`
    );
  });

  it("preserves Progress origin when a Program Admin is redirected from a Locked Phase", async () => {
    mockSession.mockResolvedValue({ user: { email: "program-admin@example.com" } });
    mockAccess.mockResolvedValue({
      ok: true,
      permission: { role: "program_admin" },
      school: { id: 4, name: "School One" },
      canEdit: false,
    });
    mockDetail.mockResolvedValue({
      student: { name: "Asha Rao" },
      phases: [
        { phaseId: 73, number: 1, title: "Locked", locked: true },
        { phaseId: 74, number: 2, title: "Current", locked: false, active: true, academicYear: "2026-2027" },
      ],
      selectedPhase: { phaseId: 73, number: 1, title: "Locked", locked: true },
      readOnly: true,
    });
    const progressProps = {
      ...props,
      searchParams: Promise.resolve({
        school_code: "SCH001",
        academic_year: "2026-2027",
        program_id: "78",
        source: "progress",
      }),
    };

    await expect(StudentPhasePage(progressProps)).rejects.toThrow(
      "REDIRECT:/holistic-mentorship/students/41/phases/74?school_code=SCH001&academic_year=2026-2027&program_id=78&source=progress"
    );
  });
  function coverageAdmin(detail: Record<string, unknown> = {}) {
    mockSession.mockResolvedValue({ user: { email: "admin@example.com" } });
    mockAccess.mockResolvedValue({
      ok: true,
      permission: { role: "admin" },
      school: { id: 4, name: "School One" },
      canEdit: false,
    });
    mockDetail.mockResolvedValue({
      student: { name: "Asha Rao" },
      phases: [],
      selectedPhase: { phaseId: 73, locked: false },
      readOnly: true,
      ...detail,
    });
  }

  function coverageProps(query: Record<string, string | string[]>) {
    return {
      ...props,
      searchParams: Promise.resolve({
        school_code: "SCH001",
        academic_year: "2026-2027",
        program_id: "78",
        ...query,
      }),
    };
  }

  it.each([
    ["school", "/school/SCH001?tab=holistic_mentorship&program_id=78&hm_grade=12&hm_mentor=9&hm_progress=pending"],
    ["school-progress",
      "/school/SCH001?tab=holistic_mentorship&program_id=78&hm_grade=12&hm_mentor=9&hm_progress=pending&source=progress"],
  ])("returns to School coverage from %s with its filters", async (source, href) => {
    coverageAdmin();

    render(await StudentPhasePage(coverageProps({
      source, hm_grade: "12", hm_mentor: "9", hm_progress: "pending",
    })));

    expect(screen.getByRole("link", { name: "Back to Assignment Coverage" })).toHaveAttribute("href", href);
  });

  it("returns to the Centre coverage the Student was opened from, with its filters", async () => {
    coverageAdmin();

    render(await StudentPhasePage(coverageProps({
      source: "school", centre_id: "30", hm_search: "Asha Rao", hm_progress: "assigned",
    })));

    expect(screen.getByRole("link", { name: "Back to Assignment Coverage" })).toHaveAttribute(
      "href",
      "/centre/30?tab=holistic_mentorship&hm_search=Asha+Rao&hm_progress=assigned",
    );
  });

  it("drops invalid, repeated and unknown return params from the back link", async () => {
    coverageAdmin();

    render(await StudentPhasePage(coverageProps({
      source: "school",
      centre_id: "abc",
      hm_grade: "10",
      hm_mentor: ["9", "10"],
      hm_progress: "started",
      hm_assignment: "unassigned",
      hm_other: "x",
      hm_search: "Ravi",
    })));

    expect(screen.getByRole("link", { name: "Back to Assignment Coverage" })).toHaveAttribute(
      "href",
      "/school/SCH001?tab=holistic_mentorship&program_id=78&hm_search=Ravi",
    );
  });

  it("ignores coverage return params outside a School coverage origin", async () => {
    coverageAdmin();

    render(await StudentPhasePage(coverageProps({ source: "progress", centre_id: "30", hm_grade: "12" })));

    expect(screen.getByRole("link", { name: "Back to Students and Progress" })).toHaveAttribute(
      "href",
      "/admin/holistic-mentorship?program_id=78",
    );
  });

  it("keeps the coverage filters and Centre when redirected from a Locked Phase", async () => {
    coverageAdmin({
      phases: [
        { phaseId: 73, number: 1, title: "Locked", locked: true },
        { phaseId: 74, number: 2, title: "Current", locked: false, active: true, academicYear: "2026-2027" },
      ],
      selectedPhase: { phaseId: 73, number: 1, title: "Locked", locked: true },
    });

    await expect(StudentPhasePage(coverageProps({ source: "school", centre_id: "30", hm_grade: "11" })))
      .rejects.toThrow(
        "REDIRECT:/holistic-mentorship/students/41/phases/74?school_code=SCH001&academic_year=2026-2027" +
          "&program_id=78&source=school&centre_id=30&hm_grade=11",
      );
  });

  it("returns to the filtered coverage when no Phase is available after a Locked Phase", async () => {
    coverageAdmin({
      phases: [{ phaseId: 73, number: 1, title: "Locked", locked: true }],
      selectedPhase: { phaseId: 73, number: 1, title: "Locked", locked: true },
    });

    await expect(StudentPhasePage(coverageProps({ source: "school", centre_id: "30", hm_progress: "no_active_phase" })))
      .rejects.toThrow("REDIRECT:/centre/30?tab=holistic_mentorship&hm_progress=no_active_phase");
  });

  describe("Archived and non-visible Phase redirects (#614)", () => {
    const teacherAccess = {
      ok: true,
      permission: { role: "teacher" },
      school: { id: 4, name: "School One" },
      actorUserId: 9,
      canEdit: true,
    };

    it("redirects a Teacher from any non-visible Phase id to the Student's current Active Phase", async () => {
      mockSession.mockResolvedValue({ user: { email: "teacher@example.com" } });
      mockAccess.mockResolvedValue(teacherAccess);
      mockDetail.mockResolvedValue(null);
      mockActivePhaseId.mockResolvedValue(88);

      await expect(StudentPhasePage(props)).rejects.toThrow(
        "REDIRECT:/holistic-mentorship/students/41/phases/88?school_code=SCH001&academic_year=2026-2027&program_id=1"
      );
      expect(mockActivePhaseId).toHaveBeenCalledWith({ studentId: 41, schoolId: 4, programId: 1 });
      expect(mockNotFound).not.toHaveBeenCalled();
    });

    it("redirects a Teacher on a past-year URL to the current Academic Year's Active Phase", async () => {
      mockSession.mockResolvedValue({ user: { email: "teacher@example.com" } });
      mockAccess.mockResolvedValue(teacherAccess);
      mockDetail.mockResolvedValue(null);
      mockActivePhaseId.mockResolvedValue(88);

      const pastYearProps = {
        ...props,
        searchParams: Promise.resolve({ school_code: "SCH001", academic_year: "2025-2026" }),
      };

      await expect(StudentPhasePage(pastYearProps)).rejects.toThrow(
        "REDIRECT:/holistic-mentorship/students/41/phases/88?school_code=SCH001&academic_year=2026-2027&program_id=1"
      );
      expect(mockActivePhaseId).toHaveBeenCalledWith({ studentId: 41, schoolId: 4, programId: 1 });
    });

    it("redirects a Teacher to the back link when a non-visible Phase has no current Active Phase", async () => {
      mockSession.mockResolvedValue({ user: { email: "teacher@example.com" } });
      mockAccess.mockResolvedValue(teacherAccess);
      mockDetail.mockResolvedValue(null);
      mockActivePhaseId.mockResolvedValue(null);

      await expect(StudentPhasePage(props)).rejects.toThrow(
        "REDIRECT:/school/SCH001?tab=holistic_mentorship"
      );
      expect(mockNotFound).not.toHaveBeenCalled();
    });

    it.each(["admin", "holistic_mentorship_admin", "program_manager", "program_admin"] as const)(
      "keeps notFound() for a %s when the Phase is not visible",
      async (role) => {
        mockSession.mockResolvedValue({ user: { email: `${role}@example.com` } });
        mockAccess.mockResolvedValue({
          ok: true,
          permission: { role },
          school: { id: 4, name: "School One" },
          canEdit: false,
        });
        mockDetail.mockResolvedValue(null);

        await expect(StudentPhasePage(props)).rejects.toThrow("NOT_FOUND");
        expect(mockActivePhaseId).not.toHaveBeenCalled();
      },
    );

    it("never picks an Archived Phase as fallback when redirecting from a Locked Phase", async () => {
      coverageAdmin({
        phases: [
          { phaseId: 73, number: 4, title: "Locked", locked: true },
          { phaseId: 74, number: 5, title: "Old Phase 5", locked: false, archived: true, active: false, closed: false, academicYear: "2026-2027" },
          { phaseId: 75, number: 5, title: "Closed Phase", locked: false, archived: false, active: false, closed: true, academicYear: "2026-2027" },
        ],
        selectedPhase: { phaseId: 73, number: 4, title: "Locked", locked: true },
      });

      await expect(StudentPhasePage(coverageProps({ source: "school" }))).rejects.toThrow(
        "REDIRECT:/holistic-mentorship/students/41/phases/75?school_code=SCH001&academic_year=2026-2027&program_id=78&source=school"
      );

      // When only Locked and Archived Phases exist, fall back to the back link instead of the Archived Phase.
      coverageAdmin({
        phases: [
          { phaseId: 73, number: 4, title: "Locked", locked: true },
          { phaseId: 74, number: 5, title: "Old Phase 5", locked: false, archived: true, active: false, closed: false, academicYear: "2026-2027" },
        ],
        selectedPhase: { phaseId: 73, number: 4, title: "Locked", locked: true },
      });

      await expect(StudentPhasePage(coverageProps({ source: "school" }))).rejects.toThrow(
        "REDIRECT:/school/SCH001?tab=holistic_mentorship&program_id=78"
      );
    });
  });

  describe("Dictation", () => {
    const teacherAccess = {
      ok: true,
      permission: { role: "teacher" },
      school: { id: 4, name: "School One" },
      actorUserId: 9,
      canEdit: true,
    };
    const phase = { student: { name: "Asha Rao" }, phases: [], selectedPhase: { phaseId: 73, locked: false } };
    const dictationProp = () =>
      JSON.parse(screen.getByTestId("student-phase-workspace").getAttribute("data-dictation")!);

    it("turns Dictation on for the editing Mentor with their remaining time for today", async () => {
      mockSession.mockResolvedValue({ user: { email: "teacher@example.com" } });
      mockAccess.mockResolvedValue(teacherAccess);
      mockDetail.mockResolvedValue({ ...phase, readOnly: false });
      mockDictationSettings.mockReturnValue({ enabled: true, apiKey: "key", zeroRetention: false });
      mockRemainingSeconds.mockResolvedValue(1_234);

      render(await StudentPhasePage(props));

      expect(dictationProp()).toEqual({ enabled: true, remainingSeconds: 1_234 });
      expect(mockRemainingSeconds).toHaveBeenCalledWith(9, expect.any(Date));
    });

    it("keeps Dictation off for the Mentor when the setting is off", async () => {
      mockSession.mockResolvedValue({ user: { email: "teacher@example.com" } });
      mockAccess.mockResolvedValue(teacherAccess);
      mockDetail.mockResolvedValue({ ...phase, readOnly: false });
      mockDictationSettings.mockReturnValue({ enabled: false, apiKey: null, zeroRetention: false });

      render(await StudentPhasePage(props));

      expect(dictationProp()).toEqual({ enabled: false, remainingSeconds: 0 });
      expect(mockRemainingSeconds).not.toHaveBeenCalled();
    });

    it("keeps Dictation off for a read-only viewer even when the setting is on", async () => {
      mockSession.mockResolvedValue({ user: { email: "admin@example.com" } });
      mockAccess.mockResolvedValue({ ok: true, permission: { role: "admin" }, school: { id: 4 }, actorUserId: 2, canEdit: true });
      mockDetail.mockResolvedValue({ ...phase, readOnly: true });
      mockDictationSettings.mockReturnValue({ enabled: true, apiKey: "key", zeroRetention: false });

      render(await StudentPhasePage(props));

      expect(dictationProp()).toEqual({ enabled: false, remainingSeconds: 0 });
      expect(mockRemainingSeconds).not.toHaveBeenCalled();
    });

    it("still shows the Notes form, without Dictation, when today's usage can't be read", async () => {
      mockSession.mockResolvedValue({ user: { email: "teacher@example.com" } });
      mockAccess.mockResolvedValue(teacherAccess);
      mockDetail.mockResolvedValue({ ...phase, readOnly: false });
      mockDictationSettings.mockReturnValue({ enabled: true, apiKey: "key", zeroRetention: false });
      const missingTable = Object.assign(
        new Error('relation "holistic_mentorship_dictation_usage_records" does not exist'),
        { code: "42P01" }
      );
      mockRemainingSeconds.mockRejectedValue(missingTable);
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});

      render(await StudentPhasePage(props));

      expect(dictationProp()).toEqual({ enabled: false, remainingSeconds: 0 });
      expect(logged).toHaveBeenCalledWith("Holistic Dictation usage read failed", { failureClass: "42P01" });
      logged.mockRestore();
    });
  });
});
