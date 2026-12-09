import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockAccess, mockDetail, mockSave, mockSession } = vi.hoisted(() => ({
  mockAccess: vi.fn(),
  mockDetail: vi.fn(),
  mockSave: vi.fn(),
  mockSession: vi.fn(),
}));

vi.mock("next-auth", () => ({ getServerSession: mockSession }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/holistic-mentorship", () => ({ requireHolisticMentorshipAccess: mockAccess }));
vi.mock("@/lib/holistic-student-phase", () => ({ getHolisticStudentPhase: mockDetail }));
vi.mock("@/lib/holistic-notes", () => ({ saveHolisticNotes: mockSave }));

import { GET, PATCH } from "./route";

const context = { params: Promise.resolve({ studentId: "41", phaseId: "73" }) };

describe("Holistic Student Phase API", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSession.mockResolvedValue({ user: { email: "mentor@example.com" } });
  });

  it.each(["", "null", undefined])("rejects missing Student Phase Program context (%s)", async (programId) => {
    const query = programId === undefined ? "" : `&program_id=${programId}`;
    const response = await GET(
      new Request(`http://localhost/api/holistic-mentorship/students/41/phases/73?school_code=SCH001&academic_year=2026-2027${query}`) as never,
      context,
    );

    expect(response.status).toBe(422);
    expect(mockAccess).not.toHaveBeenCalled();
  });

  it("re-authorizes the current Mentor Mapping before reading a stable Phase", async () => {
    mockAccess.mockResolvedValue({
      ok: true,
      actorUserId: 9,
      permission: { role: "teacher" },
      canEdit: false,
      school: { id: 4 },
    });
    const followUpNotes = [{
      id: 502,
      submittedAt: "2026-08-02T09:30:00Z",
      authorName: "Nila Sen",
      answers: [{ key: "solutions", answer: "Try a timetable" }],
    }];
    mockDetail.mockResolvedValue({ student: { id: 41 }, selectedPhase: { phaseId: 73, followUpNotes } });

    const response = await GET(
      new Request("http://localhost/api/holistic-mentorship/students/41/phases/73?school_code=SCH001&academic_year=2026-2027&program_id=1") as never,
      context
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ selectedPhase: { followUpNotes } });
    expect(mockAccess).toHaveBeenCalledWith(
      { user: { email: "mentor@example.com" } },
      "mapped_student_read",
      { schoolCode: "SCH001", studentId: 41, programId: 1, academicYear: "2026-2027" }
    );
    expect(mockDetail).toHaveBeenCalledWith({
      studentId: 41,
      phaseId: 73,
      schoolId: 4,
      programId: 1,
      academicYear: "2026-2027",
      actorUserId: 9,
      role: "teacher",
      canEdit: false,
    });
  });

  it("returns prior-year Student detail read-only for a Holistic Mentorship Admin", async () => {
    mockSession.mockResolvedValue({ user: { email: "holistic@example.com" } });
    mockAccess.mockResolvedValue({
      ok: true,
      permission: { role: "holistic_mentorship_admin" },
      canEdit: true,
      school: { id: 4 },
    });
    mockDetail.mockResolvedValue({
      student: { id: 41 },
      selectedPhase: {
        phaseId: 73,
        canEditNotes: false,
        notes: { state: "submitted", answers: [{ answer: "A weekly plan" }] },
      },
      readOnly: true,
    });

    const response = await GET(
      new Request("http://localhost/api/holistic-mentorship/students/41/phases/73?school_code=SCH001&academic_year=2025-2026&program_id=1") as never,
      context
    );

    expect(response.status).toBe(200);
    expect(mockAccess).toHaveBeenCalledWith(
      { user: { email: "holistic@example.com" } },
      "mapped_student_read",
      { schoolCode: "SCH001", studentId: 41, programId: 1, academicYear: "2025-2026" }
    );
    expect(mockDetail).toHaveBeenCalledWith({
      studentId: 41,
      phaseId: 73,
      schoolId: 4,
      programId: 1,
      academicYear: "2025-2026",
      actorUserId: undefined,
      role: "holistic_mentorship_admin",
      canEdit: true,
    });
    await expect(response.json()).resolves.toMatchObject({
      readOnly: true,
      selectedPhase: {
        canEditNotes: false,
        notes: { state: "submitted", answers: [{ answer: "A weekly plan" }] },
      },
    });
  });

  it.each(["program_manager", "program_admin"] as const)(
    "returns an in-scope unassigned Student detail read-only for a %s",
    async (role) => {
      mockSession.mockResolvedValue({ user: { email: `${role}@example.com` } });
      mockAccess.mockResolvedValue({
        ok: true,
        permission: { role },
        canEdit: false,
        school: { id: 4 },
      });
      mockDetail.mockResolvedValue({
        student: { id: 41, name: "Asha Rao" },
        phases: [{ phaseId: 73, progress: "pending", draftSaved: false }],
        selectedPhase: {
          phaseId: 73,
          mappingId: null,
          notesRevision: 0,
          canEditNotes: false,
          guidanceMarkdown: "Listen first.",
          context: {
            label: "Student Profile",
            items: [{ label: "Strengths", content: "Patient problem solver" }],
          },
          notes: null,
        },
        readOnly: true,
      });

      const response = await GET(
        new Request("http://localhost/api/holistic-mentorship/students/41/phases/73?school_code=SCH001&academic_year=2026-2027&program_id=1") as never,
        context,
      );

      expect(response.status).toBe(200);
      expect(mockAccess).toHaveBeenCalledWith(
        { user: { email: `${role}@example.com` } },
        "mapped_student_read",
        { schoolCode: "SCH001", studentId: 41, programId: 1, academicYear: "2026-2027" },
      );
      expect(mockDetail).toHaveBeenCalledWith(expect.objectContaining({
        studentId: 41,
        schoolId: 4,
        role,
        canEdit: false,
      }));
      await expect(response.json()).resolves.toEqual(expect.objectContaining({
        readOnly: true,
        selectedPhase: expect.objectContaining({
          mappingId: null,
          canEditNotes: false,
          notesRevision: 0,
          notes: null,
        }),
      }));
    },
  );

  it("returns 404 Not found when the Student Phase lookup returns null", async () => {
    mockAccess.mockResolvedValue({
      ok: true,
      actorUserId: 9,
      permission: { role: "teacher" },
      canEdit: false,
      school: { id: 4 },
    });
    mockDetail.mockResolvedValue(null);

    const response = await GET(
      new Request("http://localhost/api/holistic-mentorship/students/41/phases/73?school_code=SCH001&academic_year=2026-2027&program_id=1") as never,
      context,
    );

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error: "Not found" });
  });

  it("denies an out-of-scope Program Manager before reading direct Student detail", async () => {
    mockSession.mockResolvedValue({ user: { email: "manager@example.com" } });
    mockAccess.mockResolvedValue({ ok: false, status: 403, error: "Forbidden" });

    const response = await GET(
      new Request("http://localhost/api/holistic-mentorship/students/41/phases/73?school_code=SCH999&academic_year=2026-2027&program_id=1") as never,
      context,
    );

    expect(response.status).toBe(403);
    expect(mockDetail).not.toHaveBeenCalled();
  });

  it("does not read protected Phase data after a stale bookmark loses access", async () => {
    mockAccess.mockResolvedValue({ ok: false, status: 404, error: "Not found" });

    const response = await GET(
      new Request("http://localhost/api/holistic-mentorship/students/41/phases/73?school_code=SCH001&academic_year=2026-2027&program_id=1") as never,
      context
    );

    expect(response.status).toBe(404);
    expect(mockDetail).not.toHaveBeenCalled();
  });

  it.each([
    ["wrong Mentor", 404],
    ["former Mentor", 403],
    ["denied role", 403],
  ] as const)("blocks a %s before reading protected Phase data", async (_actor, status) => {
    mockAccess.mockResolvedValue({
      ok: false,
      status,
      error: status === 404 ? "Not found" : "Forbidden",
    });

    const response = await GET(
      new Request("http://localhost/api/holistic-mentorship/students/41/phases/73?school_code=SCH001&academic_year=2026-2027&program_id=1") as never,
      context
    );

    expect(response.status).toBe(status);
    expect(mockDetail).not.toHaveBeenCalled();
  });

  it("saves a draft through the current-Mentor policy", async () => {
    mockAccess.mockResolvedValue({
      ok: true,
      actorUserId: 9,
      permission: { role: "teacher" },
      school: { id: 4 },
    });
    mockSave.mockResolvedValue({ ok: true, changed: true, revision: 3 });

    const answers = Array.from({ length: 5 }, (_, index) => ({
      question_id: 91 + index,
      answer: `Answer ${index + 1}`,
    }));
    const response = await PATCH(new Request(
      "http://localhost/api/holistic-mentorship/students/41/phases/73?school_code=SCH001&academic_year=2026-2027&program_id=1",
      {
        method: "PATCH",
        body: JSON.stringify({
          action: "draft",
          expected_revision: 2,
          answers,
          challenge_categories: ["academic.subject_concept"],
        }),
      }
    ) as never, context);

    expect(response.status).toBe(200);
    expect(mockAccess).toHaveBeenCalledWith(
      { user: { email: "mentor@example.com" } },
      "notes_draft",
      { schoolCode: "SCH001", studentId: 41, programId: 1, academicYear: "2026-2027" }
    );
    expect(mockSave).toHaveBeenCalledWith({
      mode: "draft",
      studentId: 41,
      phaseId: 73,
      schoolId: 4,
      programId: 1,
      academicYear: "2026-2027",
      actorUserId: 9,
      expectedRevision: 2,
      answers: answers.map(({ question_id, answer }) => ({ questionId: question_id, answer })),
      challengeCategories: ["academic.subject_concept"],
      expectedMappingId: undefined,
      expectedPhaseRevision: undefined,
      confirmed: false,
    });
  });

  describe("answer length", () => {
    const url = "http://localhost/api/holistic-mentorship/students/41/phases/73?school_code=SCH001&academic_year=2026-2027&program_id=1";
    const draft = (answer: string) => PATCH(new Request(url, {
      method: "PATCH",
      body: JSON.stringify({
        action: "draft",
        expected_revision: 2,
        answers: [{ question_id: 91, answer }],
        challenge_categories: [],
      }),
    }) as never, context);

    beforeEach(() => {
      mockAccess.mockResolvedValue({ ok: true, actorUserId: 9, permission: { role: "teacher" }, school: { id: 4 } });
      mockSave.mockResolvedValue({ ok: true, changed: true, revision: 3 });
    });

    it("rejects an answer of 10,001 characters without saving", async () => {
      const response = await draft("a".repeat(10_001));

      expect(response.status).toBe(422);
      await expect(response.json()).resolves.toEqual({ error: "Invalid Notes" });
      expect(mockSave).not.toHaveBeenCalled();
    });

    it("saves an answer of exactly 10,000 characters", async () => {
      const response = await draft("a".repeat(10_000));

      expect(response.status).toBe(200);
      expect(mockSave).toHaveBeenCalledWith(expect.objectContaining({
        answers: [{ questionId: 91, answer: "a".repeat(10_000) }],
      }));
    });
  });

  describe("Challenge Categories", () => {
    const url = "http://localhost/api/holistic-mentorship/students/41/phases/73?school_code=SCH001&academic_year=2026-2027&program_id=1";
    const finalTokens = { expected_mapping_id: 300, expected_phase_revision: 5, confirmed: true };
    const patch = (body: Record<string, unknown>) => PATCH(new Request(url, {
      method: "PATCH",
      body: JSON.stringify({ expected_revision: 2, answers: [], ...finalTokens, ...body }),
    }) as never, context);

    beforeEach(() => {
      mockAccess.mockResolvedValue({ ok: true, actorUserId: 9, permission: { role: "teacher" }, school: { id: 4 } });
      mockSave.mockResolvedValue({ ok: true, changed: true, revision: 3 });
    });

    it.each([
      ["missing", undefined, "Invalid Notes"],
      ["not an array", "academic.other", "Invalid Notes"],
      ["unknown", ["academic.other", "academic.made_up"], "Unknown Challenge Category"],
      ["non-string", [7], "Unknown Challenge Category"],
      ["duplicate", ["academic.other", " academic.other "], "Unknown Challenge Category"],
      ["mixed", ["non_academic.no_major_issue", "non_academic.financial"],
        "Choose either No major issue reported or other Challenge Categories"],
    ])("rejects %s Challenge Categories in every mode", async (_case, challengeCategories, error) => {
      for (const action of ["draft", "submit", "edit"]) {
        const response = await patch({ action, challenge_categories: challengeCategories });

        expect(response.status).toBe(422);
        await expect(response.json()).resolves.toEqual({ error });
      }
      expect(mockSave).not.toHaveBeenCalled();
    });

    it("saves a partial draft with trimmed Challenge Categories", async () => {
      const response = await patch({ action: "draft", challenge_categories: [" non_academic.financial "] });

      expect(response.status).toBe(200);
      expect(mockSave).toHaveBeenCalledWith(expect.objectContaining({
        mode: "draft",
        challengeCategories: ["non_academic.financial"],
      }));
    });

    it("saves an empty draft Category set", async () => {
      const response = await patch({ action: "draft", challenge_categories: [] });

      expect(response.status).toBe(200);
      expect(mockSave).toHaveBeenCalledWith(expect.objectContaining({ challengeCategories: [] }));
    });

    it.each(["submit", "edit"])("returns the group message when %s is missing a group", async (action) => {
      mockSave.mockResolvedValue({
        ok: false,
        status: 422,
        error: "Choose at least one Academic and one Non-academic Challenge Category",
      });

      const response = await patch({ action, challenge_categories: ["academic.exam_related"] });

      expect(response.status).toBe(422);
      await expect(response.json()).resolves.toEqual({
        error: "Choose at least one Academic and one Non-academic Challenge Category",
      });
      expect(mockSave).toHaveBeenCalledWith(expect.objectContaining({
        mode: action,
        challengeCategories: ["academic.exam_related"],
      }));
    });
  });

  it("returns 401 before parsing Notes for an unauthenticated request", async () => {
    mockSession.mockResolvedValue(null);

    const response = await PATCH(new Request(
      "http://localhost/api/holistic-mentorship/students/41/phases/73?school_code=SCH001&academic_year=2026-2027&program_id=1",
      { method: "PATCH", body: "invalid" }
    ) as never, context);

    expect(response.status).toBe(401);
    expect(mockAccess).not.toHaveBeenCalled();
    expect(mockSave).not.toHaveBeenCalled();
  });

  it.each([403, 404] as const)("returns policy status %i before mutating Notes", async (status) => {
    mockAccess.mockResolvedValue({ ok: false, status, error: status === 403 ? "Forbidden" : "Not found" });

    const response = await PATCH(new Request(
      "http://localhost/api/holistic-mentorship/students/41/phases/73?school_code=SCH001&academic_year=2026-2027&program_id=1",
      { method: "PATCH", body: JSON.stringify({ action: "draft", expected_revision: 0, answers: [] }) }
    ) as never, context);

    expect(response.status).toBe(status);
    expect(mockSave).not.toHaveBeenCalled();
  });

  it("returns safe revision metadata for a stale Notes write", async () => {
    mockAccess.mockResolvedValue({ ok: true, actorUserId: 9, school: { id: 4 } });
    mockSave.mockResolvedValue({
      ok: false,
      status: 409,
      error: "Notes changed; reload the latest version",
      currentRevision: 3,
    });

    const response = await PATCH(new Request(
      "http://localhost/api/holistic-mentorship/students/41/phases/73?school_code=SCH001&academic_year=2026-2027&program_id=1",
      { method: "PATCH", body: JSON.stringify({ action: "draft", expected_revision: 2, answers: [], challenge_categories: [] }) }
    ) as never, context);

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      error: "Notes changed; reload the latest version",
      currentRevision: 3,
    });
  });

  it.each([88, null])("carries currentPhaseId=%s in a replaced-Phase 422 response", async (currentPhaseId) => {
    mockAccess.mockResolvedValue({ ok: true, actorUserId: 9, school: { id: 4 } });
    mockSave.mockResolvedValue({
      ok: false,
      status: 422,
      error: "This Phase was replaced. Notes can be added or changed only in the current Phase.",
      currentPhaseId,
    });

    const response = await PATCH(new Request(
      "http://localhost/api/holistic-mentorship/students/41/phases/73?school_code=SCH001&academic_year=2026-2027&program_id=1",
      { method: "PATCH", body: JSON.stringify({ action: "draft", expected_revision: 0, answers: [], challenge_categories: [] }) }
    ) as never, context);

    expect(response.status).toBe(422);
    await expect(response.json()).resolves.toEqual({
      error: "This Phase was replaced. Notes can be added or changed only in the current Phase.",
      currentPhaseId,
    });
  });

  it("rejects Submit without all current revision tokens and confirmation", async () => {
    mockAccess.mockResolvedValue({ ok: true, actorUserId: 9, school: { id: 4 } });
    const response = await PATCH(new Request(
      "http://localhost/api/holistic-mentorship/students/41/phases/73?school_code=SCH001&academic_year=2026-2027&program_id=1",
      { method: "PATCH", body: JSON.stringify({ action: "submit", expected_revision: 2, answers: [] }) }
    ) as never, context);

    expect(response.status).toBe(422);
    expect(mockAccess).toHaveBeenCalled();
    expect(mockSave).not.toHaveBeenCalled();
  });
});
