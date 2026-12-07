import { beforeEach, describe, expect, it, vi } from "vitest";
import { PROGRAM_IDS } from "./constants";

const { mockQuery } = vi.hoisted(() => ({ mockQuery: vi.fn() }));
vi.mock("./db", () => ({ query: mockQuery }));

import {
  buildHolisticApplicablePhases,
  deriveHolisticPhaseProgress,
  getHolisticStudentActivePhaseId,
  getHolisticStudentPhase,
  resolveHolisticStudentContext,
} from "./holistic-student-phase";

describe("Holistic Student Phase derivation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockQuery.mockReset().mockResolvedValue([]);
  });

  it("skips only Phases before the Active Phase at the first Mapping", () => {
    const phases = [
      { id: 11, position: 1, transitions: [{ toState: "open" as const, occurredAt: "2026-06-01T00:00:00Z" }] },
      { id: 12, position: 2, transitions: [{ toState: "open" as const, occurredAt: "2026-06-05T00:00:00Z" }] },
      { id: 13, position: 3, transitions: [{ toState: "open" as const, occurredAt: "2026-07-01T00:00:00Z" }] },
    ];

    expect(
      deriveHolisticPhaseProgress(phases, "2026-06-10T00:00:00Z", [])
    ).toEqual(new Map([[11, "skipped"], [12, "pending"], [13, "pending"]]));
  });

  it("does not create initial skips when no Phase was Active", () => {
    expect(deriveHolisticPhaseProgress([
      { id: 11, position: 1, transitions: [] },
      { id: 12, position: 2, transitions: [] },
    ], "2026-06-10T00:00:00Z", [])).toEqual(new Map([[11, "pending"], [12, "pending"]]));
  });

  it("does not retroactively skip work when a later Phase opens", () => {
    expect(deriveHolisticPhaseProgress([
      { id: 11, position: 1, transitions: [{ toState: "open", occurredAt: "2026-06-01T00:00:00Z" }] },
      { id: 12, position: 2, transitions: [{ toState: "open", occurredAt: "2026-07-01T00:00:00Z" }] },
    ], "2026-06-10T00:00:00Z", [])).toEqual(new Map([[11, "pending"], [12, "pending"]]));
  });

  it("derives draft as Pending and submitted Notes as Completed", () => {
    expect(deriveHolisticPhaseProgress([
      { id: 11, position: 1, transitions: [{ toState: "open", occurredAt: "2026-06-01T00:00:00Z" }] },
      { id: 12, position: 2, transitions: [{ toState: "open", occurredAt: "2026-06-05T00:00:00Z" }] },
    ], "2026-06-10T00:00:00Z", [
      { phaseId: 11, state: "draft" },
      { phaseId: 12, state: "submitted" },
    ])).toEqual(new Map([[11, "pending"], [12, "completed"]]));
  });

  it("uses the latest earlier submitted Notes across Phase and year gaps", () => {
    const context = resolveHolisticStudentContext({
      targetPhaseId: 15,
      phases: [
        { id: 11, number: 1, title: "Starting out" },
        { id: 13, number: 3, title: "Building confidence" },
        { id: 15, number: 5, title: "Next steps" },
      ],
      submittedNotes: [{
        phaseId: 13,
        lastEditedAt: "2026-05-03T00:00:00Z",
        answers: [
          { question: "What helped?", answer: "A weekly study plan" },
          { question: "What is next?", answer: "Ask for feedback" },
        ],
        challengeCategories: ["academic.exam_related", "non_academic.no_major_issue"],
      }],
      profile: null,
      historicalAnswers: null,
      launchGrade12: false,
      entryGradeFirstPhaseId: 11,
    });

    expect(context).toEqual({
      label: "From Phase 3 - Building confidence",
      items: [
        { label: "What helped?", content: "A weekly study plan" },
        { label: "What is next?", content: "Ask for feedback" },
      ],
      lastUpdatedAt: "2026-05-03T00:00:00Z",
      challengeCategories: ["academic.exam_related", "non_academic.no_major_issue"],
    });
  });

  it.each([4, 5])("returns only configured Grade 12 Phase %s without placeholders", (phaseNumber) => {
    expect(buildHolisticApplicablePhases({
      currentGrade: 12,
      entryGrade: 12,
      hasPriorYearMapping: false,
      currentPhases: [
        { id: 21, number: 1, grade: 11 as const, title: "Grade 11 start" },
        { id: 25, number: phaseNumber, grade: 12 as const, title: "Grade 12 start" },
      ],
      priorGrade11Phases: [],
    })).toEqual([
      { id: 25, number: phaseNumber, grade: 12, title: "Grade 12 start" },
    ]);
  });

  it.each([
    {
      label: "with an entry profile",
      entryGrade: 12,
      profileRows: [{ title: "Strengths", summary: "Patient problem solver", position: 1 }],
      context: {
        label: "Student Profile",
        items: [{ label: "Strengths", content: "Patient problem solver" }],
      },
    },
    {
      label: "without an entry profile",
      entryGrade: null,
      profileRows: [],
      context: { label: null, items: [], missing: "Profile unavailable" },
    },
  ])("keeps the configured Grade 12 phase ID and numbers it Phase 4 $label", async ({ entryGrade, profileRows, context }) => {
    mockQuery
      .mockResolvedValueOnce([{
        student_id: 41, mapping_id: 301, name: "Asha", external_student_id: "S41",
        grade: 12, entry_grade: entryGrade,
      }])
      .mockResolvedValueOnce([
        {
          id: 5, academic_year: "2026-2027", grade: 11, title: "Grade 11 start",
          position: 1, revision: 1, state: "open", guidance_markdown: "Listen first.",
        },
        {
          id: 6, academic_year: "2026-2027", grade: 12, title: "Grade 12 start",
          position: 2, revision: 1, state: "open", guidance_markdown: "Listen first.",
        },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ academic_year: "2026-2027", started_at: "2026-07-01T00:00:00Z" }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(profileRows);

    const result = await getHolisticStudentPhase({
      programId: PROGRAM_IDS.MAHARASHTRA_COACHING_TESTPREP,
      studentId: 41,
      phaseId: 6,
      schoolId: 4,
      academicYear: "2026-2027",
      actorUserId: 10,
      role: "teacher",
      canEdit: true,
    });

    expect(result).toMatchObject({
      phases: [{
        phaseId: 6,
        number: 4,
        title: "Grade 12 start",
        grade: 12,
        academicYear: "2026-2027",
      }],
      selectedPhase: { phaseId: 6, number: 4, context },
    });
    expect(result?.phases.every((phase) => phase.phaseId !== null)).toBe(true);
  });

  // Issue #516: the JNV CoE Plan is ordered Grade 11, 12, 11, 12.
  it.each([
    { grade: 11, phaseId: 15, tabs: [[1, 1], [15, 2]] },
    { grade: 12, phaseId: 16, tabs: [[2, 4], [16, 5]] },
  ])("numbers a Grade $grade Mentee's tabs per Grade when the Plan mixes Grades", async ({ grade, phaseId, tabs }) => {
    const phase = (id: number, phaseGrade: number, position: number) => ({
      id, academic_year: "2026-2027", grade: phaseGrade, title: `Phase row ${id}`,
      position, revision: 1, state: "open", guidance_markdown: "Listen first.",
    });
    mockQuery
      .mockResolvedValueOnce([{
        student_id: 41, mapping_id: 301, name: "Asha", external_student_id: "S41",
        grade, entry_grade: grade,
      }])
      .mockResolvedValueOnce([phase(1, 11, 1), phase(2, 12, 2), phase(15, 11, 3), phase(16, 12, 4)])
      .mockResolvedValue([]);

    const result = await getHolisticStudentPhase({
      programId: PROGRAM_IDS.COE,
      studentId: 41,
      phaseId,
      schoolId: 4,
      academicYear: "2026-2027",
      actorUserId: 10,
      role: "teacher",
      canEdit: true,
    });

    expect(result?.phases.map((item) => [item.phaseId, item.number])).toEqual(tabs);
    expect(result?.selectedPhase.number).toBe(tabs[1][1]);
  });

  // Each Academic Year's Plan is numbered on its own: last year's Grade 11 Phases
  // stay 1 and 2 beside this year's Plan, which also has Grade 11 Phases.
  it("numbers a continuing Grade 12 Mentee's prior-year tabs from the prior Plan only", async () => {
    const phase = (id: number, year: string, phaseGrade: number, position: number) => ({
      id, academic_year: year, grade: phaseGrade, title: `Phase row ${id}`,
      position, revision: 1, state: "open", guidance_markdown: "Listen first.",
    });
    mockQuery
      .mockResolvedValueOnce([{
        student_id: 41, mapping_id: 301, name: "Asha", external_student_id: "S41",
        grade: 12, entry_grade: 11,
      }])
      .mockResolvedValueOnce([
        phase(51, "2025-2026", 11, 1), phase(52, "2025-2026", 11, 2),
        phase(1, "2026-2027", 11, 1), phase(2, "2026-2027", 12, 2),
        phase(15, "2026-2027", 11, 3), phase(16, "2026-2027", 12, 4),
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { academic_year: "2025-2026", started_at: "2025-07-01T00:00:00Z" },
        { academic_year: "2026-2027", started_at: "2026-07-01T00:00:00Z" },
      ])
      .mockResolvedValue([]);

    const result = await getHolisticStudentPhase({
      programId: PROGRAM_IDS.COE,
      studentId: 41,
      phaseId: 16,
      schoolId: 4,
      academicYear: "2026-2027",
      actorUserId: 10,
      role: "teacher",
      canEdit: true,
    });

    expect(result?.phases.map((item) => [item.phaseId, item.number])).toEqual([[51, 1], [52, 2], [2, 4], [16, 5]]);
  });

  it("shows real prior-year Grade 11 history for a continuing Grade 12 Mentee", () => {
    expect(buildHolisticApplicablePhases({
      currentGrade: 12,
      entryGrade: 11,
      hasPriorYearMapping: true,
      currentPhases: [{ id: 25, number: 5, grade: 12 as const, title: "Grade 12 start" }],
      priorGrade11Phases: [{ id: 14, number: 4, grade: 11 as const, title: "Grade 11 close" }],
    })).toEqual([
      { id: 14, number: 4, grade: 11, title: "Grade 11 close" },
      { id: 25, number: 5, grade: 12, title: "Grade 12 start" },
    ]);
  });

  it("uses substantive Historical notes before Profile and preserves missing answers", () => {
    expect(resolveHolisticStudentContext({
      targetPhaseId: 25,
      phases: [{ id: 25, number: 5, title: "Grade 12 start" }],
      submittedNotes: [],
      profile: [{ title: "Strengths", summary: "Patient problem solver" }],
      historicalAnswers: [
        { question: "What worked?", answer: "Peer study" },
        { question: "What was difficult?", answer: null },
      ],
      launchGrade12: true,
      entryGradeFirstPhaseId: 25,
    })).toEqual({
      label: "Historical notes",
      items: [
        { label: "What worked?", content: "Peer study" },
        { label: "What was difficult?", content: "No response recorded" },
      ],
    });
  });

  it("keeps Historical notes as the later-Phase fallback until submitted Notes exist", () => {
    const input = {
      targetPhaseId: 26,
      phases: [
        { id: 25, number: 5, title: "Grade 12 start" },
        { id: 26, number: 6, title: "Following up" },
      ],
      profile: [{ title: "Strengths", summary: "Patient problem solver" }],
      historicalAnswers: [
        { question: "Historical question 1", answer: "Historical answer" },
        { question: "Historical question 2", answer: null },
        { question: "Historical question 3", answer: null },
        { question: "Historical question 4", answer: null },
      ],
      launchGrade12: true,
      entryGradeFirstPhaseId: 25,
    };

    expect(resolveHolisticStudentContext({ ...input, submittedNotes: [] })).toMatchObject({
      label: "Historical notes",
      items: [
        { label: "Historical question 1", content: "Historical answer" },
        { label: "Historical question 2", content: "No response recorded" },
        { label: "Historical question 3", content: "No response recorded" },
        { label: "Historical question 4", content: "No response recorded" },
      ],
    });

    expect(resolveHolisticStudentContext({
      ...input,
      submittedNotes: [{
        phaseId: 25,
        lastEditedAt: "2026-08-01T00:00:00Z",
        answers: [{ question: "What helped?", answer: "A weekly plan" }],
        challengeCategories: [],
      }],
    })).toEqual({
      label: "From Phase 5 - Grade 12 start",
      items: [{ label: "What helped?", content: "A weekly plan" }],
      lastUpdatedAt: "2026-08-01T00:00:00Z",
      challengeCategories: [],
    });
  });

  it("uses the Profile at launch Grade 12 entry when Historical answers are empty", () => {
    expect(resolveHolisticStudentContext({
      targetPhaseId: 25,
      phases: [{ id: 25, number: 5, title: "Grade 12 start" }],
      submittedNotes: [],
      profile: [{ title: "Strengths", summary: "Patient problem solver" }],
      historicalAnswers: [
        { question: "Historical question 1", answer: null },
        { question: "Historical question 2", answer: "  " },
        { question: "Historical question 3", answer: null },
        { question: "Historical question 4", answer: null },
      ],
      launchGrade12: true,
      entryGradeFirstPhaseId: 25,
    })).toEqual({
      label: "Student Profile",
      items: [{ label: "Strengths", content: "Patient problem solver" }],
    });
  });

  it("loads imported Historical notes for an EMRS launch Grade 12 Student", async () => {
    mockQuery
      .mockResolvedValueOnce([{
        student_id: 41, mapping_id: 301, name: "Asha", external_student_id: "S41",
        grade: 12, entry_grade: 12,
      }])
      .mockResolvedValueOnce([{
        id: 75, academic_year: "2026-2027", grade: 12, title: "Grade 12 start",
        position: 5, revision: 1, state: "open", guidance_markdown: "Listen first.",
      }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ academic_year: "2026-2027", started_at: "2026-07-01T00:00:00Z" }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { question: "What worked?", answer: "Peer study", position: 1 },
      ]);

    const result = await getHolisticStudentPhase({
      programId: PROGRAM_IDS.EMRS_COE,
      studentId: 41,
      phaseId: 75,
      schoolId: 4,
      academicYear: "2026-2027",
      actorUserId: 10,
      role: "teacher",
      canEdit: true,
    });

    const [historicalSql, historicalParams] = mockQuery.mock.calls[7];
    expect(String(historicalSql)).toContain("FROM holistic_mentorship_historical_notes notes");
    expect(historicalParams).toEqual([41]);
    expect(mockQuery.mock.calls[5][1]).toEqual([41, [75], true, 10]);
    expect(result).toMatchObject({
      selectedPhase: {
        context: {
          label: "Historical notes",
          items: [{ label: "What worked?", content: "Peer study" }],
        },
      },
    });
  });

  it.each([
    PROGRAM_IDS.PUNJAB_COE,
    PROGRAM_IDS.PUNJAB_NODAL,
    PROGRAM_IDS.UTTARAKHAND_COE,
    PROGRAM_IDS.MAHARASHTRA_COACHING_TESTPREP,
  ])(
    "does not read legacy Historical notes for newly enabled Program %s",
    async (programId) => {
      mockQuery
        .mockResolvedValueOnce([{
          student_id: 41, mapping_id: 301, name: "Asha", external_student_id: "S41",
          grade: 12, entry_grade: 12,
        }])
        .mockResolvedValueOnce([{
          id: 75, academic_year: "2026-2027", grade: 12, title: "Grade 12 start",
          position: 5, revision: 1, state: "open", guidance_markdown: "Listen first.",
        }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ academic_year: "2026-2027", started_at: "2026-07-01T00:00:00Z" }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);

      await getHolisticStudentPhase({
        programId,
        studentId: 41,
        phaseId: 75,
        schoolId: 4,
        academicYear: "2026-2027",
        actorUserId: 10,
        role: "teacher",
        canEdit: true,
      });

      expect(mockQuery).toHaveBeenCalledTimes(8);
      expect(mockQuery.mock.calls.some(([sql]) =>
        String(sql).includes("FROM holistic_mentorship_historical_notes notes")
      )).toBe(false);
    },
  );

  it("uses the Active-configuration Profile only at the entry Grade's first Phase", () => {
    const input = {
      phases: [
        { id: 11, number: 1, title: "Starting out" },
        { id: 12, number: 2, title: "Following up" },
      ],
      submittedNotes: [],
      profile: [{ title: "Strengths", summary: "Patient problem solver" }],
      historicalAnswers: null,
      launchGrade12: false,
      entryGradeFirstPhaseId: 11,
    };
    expect(resolveHolisticStudentContext({ ...input, targetPhaseId: 11 })).toEqual({
      label: "Student Profile",
      items: [{ label: "Strengths", content: "Patient problem solver" }],
    });
    expect(resolveHolisticStudentContext({ ...input, targetPhaseId: 12 })).toEqual({
      label: null,
      items: [],
      missing: "No previous session notes available",
    });
  });

  it("does not move a Grade 11 Profile to Grade 12 when prior-year Phases are unavailable", () => {
    expect(resolveHolisticStudentContext({
      targetPhaseId: 25,
      phases: [{ id: 25, number: 5, title: "Grade 12 start" }],
      submittedNotes: [],
      profile: [{ title: "Strengths", summary: "Patient problem solver" }],
      historicalAnswers: null,
      launchGrade12: false,
      entryGradeFirstPhaseId: null,
    })).toEqual({
      label: null,
      items: [],
      missing: "No previous session notes available",
    });
  });

  it("shows Profile unavailable only at an entry Phase without an Active Profile", () => {
    const input = {
      phases: [
        { id: 11, number: 1, title: "Starting out" },
        { id: 12, number: 2, title: "Following up" },
      ],
      submittedNotes: [],
      profile: null,
      historicalAnswers: null,
      launchGrade12: false,
      entryGradeFirstPhaseId: 11,
    };

    expect(resolveHolisticStudentContext({ ...input, targetPhaseId: 11 })).toEqual({
      label: null,
      items: [],
      missing: "Profile unavailable",
    });
    expect(resolveHolisticStudentContext({ ...input, targetPhaseId: 12 })).toEqual({
      label: null,
      items: [],
      missing: "No previous session notes available",
    });
  });

  it("does not treat a Grade 11 entrant with a missing prior Mapping as launch Grade 12", async () => {
    mockQuery
      .mockResolvedValueOnce([{
        student_id: 41, mapping_id: 301, name: "Asha", external_student_id: "S41",
        grade: 12, entry_grade: 11,
      }])
      .mockResolvedValueOnce([{
        id: 75, academic_year: "2026-2027", grade: 12, title: "Grade 12 start",
        position: 5, revision: 1, state: "open", guidance_markdown: "Listen first.",
      }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ academic_year: "2026-2027", started_at: "2026-07-01T00:00:00Z" }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { title: "Strengths", summary: "Patient problem solver", position: 1 },
      ])
      .mockResolvedValueOnce([
        { question: "Historical question 1", answer: "Historical answer", position: 1 },
      ]);

    const result = await getHolisticStudentPhase({
      programId: 1,
      studentId: 41,
      phaseId: 75,
      schoolId: 4,
      academicYear: "2026-2027",
      actorUserId: 10,
      role: "teacher",
      canEdit: true,
    });

    const [mappingSql, mappingParams] = mockQuery.mock.calls[0];
    expect(String(mappingSql)).toContain("FROM centre_students roster_student");
    expect(String(mappingSql)).toContain("roster_centre.school_id = mapping.school_id");
    expect(String(mappingSql)).toContain("SELECT MIN(roster_student.grade) AS grade");
    expect(String(mappingSql)).toContain("HAVING COUNT(DISTINCT roster_student.grade) = 1");
    expect(String(mappingSql)).toContain("current_roster ON mapping.academic_year = $5");
    expect(String(mappingSql)).not.toContain("batch_enrollment");
    expect(mappingParams).toEqual([41, 4, 1, "2026-2027", "2026-2027"]);

    expect(result).toMatchObject({
      selectedPhase: {
        context: {
          label: null,
          items: [],
          missing: "No previous session notes available",
        },
      },
    });
  });

  it("does not expose protected content for an applicable Locked Phase", async () => {
    mockQuery
      .mockResolvedValueOnce([{ student_id: 41, name: "Asha", external_student_id: "S41", grade: 11, entry_grade: 11 }])
      .mockResolvedValueOnce([{ id: 73, academic_year: "2026-2027", grade: 11, title: "Getting started", position: 1, state: "locked", guidance_markdown: "secret" }])
      .mockResolvedValueOnce([{ id: 91, phase_id: 73, text: "secret question", position: 1 }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ academic_year: "2026-2027", started_at: "2026-07-01T00:00:00Z" }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    await expect(getHolisticStudentPhase({
      programId: 1,
      studentId: 41,
      phaseId: 73,
      schoolId: 4,
      academicYear: "2026-2027",
      actorUserId: 9,
      role: "teacher",
      canEdit: true,
    })).resolves.toEqual({
      student: { id: 41, name: "Asha", externalStudentId: "S41", grade: 11 },
      phases: [{ phaseId: 73, number: 1, title: "Getting started", locked: true }],
      selectedPhase: { phaseId: 73, number: 1, title: "Getting started", locked: true },
      readOnly: false,
    });
  });

  it("makes a draft indistinguishable from no Notes in Admin read-only drill-down", async () => {
    mockQuery
      .mockResolvedValueOnce([{ student_id: 41, name: "Asha", external_student_id: "S41", grade: 11, entry_grade: 11 }])
      .mockResolvedValueOnce([{ id: 73, academic_year: "2026-2027", grade: 11, title: "Getting started", position: 1, state: "open", guidance_markdown: "Listen first." }])
      .mockResolvedValueOnce([{ id: 91, phase_id: 73, text: "What helped?", position: 1 }])
      .mockResolvedValueOnce([{ phase_id: 73, to_state: "open", occurred_at: "2026-06-01T00:00:00Z" }])
      .mockResolvedValueOnce([{ academic_year: "2026-2027", started_at: "2026-07-01T00:00:00Z" }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{
        title: "Strengths", summary: "Patient problem solver", position: 1,
        regeneration_request_key: "request-1", regeneration_state: "failed",
        regeneration_error_code: "no_questionnaire_submission",
      }])
      .mockResolvedValueOnce([]);

    const result = await getHolisticStudentPhase({
      programId: 1,
      studentId: 41,
      phaseId: 73,
      schoolId: 4,
      academicYear: "2026-2027",
      role: "holistic_mentorship_admin",
      canEdit: true,
    });

    expect(result).toMatchObject({
      readOnly: true,
      phases: [{ progress: "pending", draftSaved: false }],
      selectedPhase: {
        canEditNotes: false,
        draftSaved: false,
        notesRevision: 0,
        context: {
          label: "Student Profile",
          items: [{ label: "Strengths", content: "Patient problem solver" }],
          regeneration: {
            requestKey: "request-1",
            state: "failed",
            errorCode: "no_questionnaire_submission",
          },
        },
        notes: null,
      },
    });
    const notesCall = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("FROM holistic_mentorship_post_session_notes notes")
    );
    expect(String(notesCall?.[0])).toContain("notes.state = 'submitted'");
    expect(String(notesCall?.[0])).toContain("notes.author_user_id = $4");
    expect(notesCall?.[1]).toEqual([41, [73], false, null]);
  });

  it("opens an eligible unassigned Student read-only for a Program Manager without selecting drafts", async () => {
    mockQuery
      .mockResolvedValueOnce([{
        student_id: 41, mapping_id: null, name: "Asha", external_student_id: "S41",
        grade: 11, entry_grade: 11,
      }])
      .mockResolvedValueOnce([{
        id: 73, academic_year: "2026-2027", grade: 11, title: "Getting started",
        position: 1, revision: 2, state: "open", guidance_markdown: "Listen first.",
      }])
      .mockResolvedValueOnce([{ id: 91, phase_id: 73, text: "What helped?", position: 1 }])
      .mockResolvedValueOnce([{ phase_id: 73, to_state: "open", occurred_at: "2026-06-01T00:00:00Z" }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{
        title: "Strengths", summary: "Patient problem solver", position: 1,
        regeneration_request_key: null, regeneration_state: null, regeneration_error_code: null,
      }])
      .mockResolvedValueOnce([]);

    const result = await getHolisticStudentPhase({
      programId: 1,
      studentId: 41,
      phaseId: 73,
      schoolId: 4,
      academicYear: "2026-2027",
      role: "program_manager",
      canEdit: false,
    });

    const [studentSql, studentParams] = mockQuery.mock.calls[0];
    expect(String(studentSql)).toContain("FROM centre_students roster_student");
    expect(String(studentSql)).toContain("LEFT JOIN holistic_mentorship_mentor_mentee_mappings mapping");
    expect(studentParams).toEqual([41, 4, 1, "2026-2027"]);
    expect(result).toMatchObject({
      readOnly: true,
      student: { id: 41, name: "Asha", grade: 11 },
      phases: [{ progress: "pending", draftSaved: false }],
      selectedPhase: {
        mappingId: null,
        canEditNotes: false,
        notesRevision: 0,
        guidanceMarkdown: "Listen first.",
        context: {
          label: "Student Profile",
          items: [{ label: "Strengths", content: "Patient problem solver" }],
        },
        notes: null,
      },
    });
    const notesCall = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("FROM holistic_mentorship_post_session_notes notes")
    );
    expect(String(notesCall?.[0])).toContain("notes.state = 'submitted'");
    expect(notesCall?.[1]).toEqual([41, [73], false, null]);
  });

  it("opens an ended prior-year Mapping read-only with submitted Notes for Admin", async () => {
    mockQuery
      .mockResolvedValueOnce([{
        student_id: 41, mapping_id: 301, name: "Asha", external_student_id: "S41",
        grade: 11, entry_grade: 11,
      }])
      .mockResolvedValueOnce([{
        id: 63, academic_year: "2025-2026", grade: 11, title: "Looking ahead",
        position: 4, revision: 3, state: "open", guidance_markdown: "Reflect together.",
      }])
      .mockResolvedValueOnce([{
        id: 81, phase_id: 63, text: "What helped?", position: 1,
      }])
      .mockResolvedValueOnce([{
        phase_id: 63, to_state: "open", occurred_at: "2026-02-01T00:00:00Z",
      }])
      .mockResolvedValueOnce([{
        academic_year: "2025-2026", started_at: "2026-01-01T00:00:00Z",
      }])
      .mockResolvedValueOnce([{
        notes_id: 101, phase_id: 63, author_user_id: 9, author_name: "Divya Rao",
        state: "submitted", revision: 2, first_submitted_at: "2026-03-01T00:00:00Z",
        last_edited_at: "2026-03-02T00:00:00Z", question_id: 81,
        question: "What helped?", question_position: 1, answer: "A weekly plan", challenge_categories: [],
      }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const result = await getHolisticStudentPhase({
      programId: 1,
      studentId: 41,
      phaseId: 63,
      schoolId: 4,
      academicYear: "2025-2026",
      role: "holistic_mentorship_admin",
      canEdit: true,
    });

    const [mappingSql, mappingParams] = mockQuery.mock.calls[0];
    expect(String(mappingSql)).toContain("($4 <> $5 OR mapping.ended_at IS NULL)");
    expect(String(mappingSql)).toContain("historical_enrollment.academic_year = mapping.academic_year");
    expect(String(mappingSql)).toContain("historical_grade ON mapping.academic_year <> $5");
    expect(String(mappingSql)).not.toContain("historical_enrollment.is_current IS TRUE");
    expect(String(mappingSql)).not.toContain("JOIN group_user");
    expect(String(mappingSql)).toContain("ORDER BY mapping.started_at DESC, mapping.id DESC");
    expect(mappingParams).toEqual([41, 4, 1, "2025-2026", "2026-2027"]);
    expect(result).toMatchObject({
      readOnly: true,
      selectedPhase: {
        phaseId: 63,
        canEditNotes: false,
        notes: {
          state: "submitted",
          authorName: "Divya Rao",
          answers: [{ questionId: 81, question: "What helped?", answer: "A weekly plan" }],
        },
      },
    });
  });

  it("makes an erased draft indistinguishable from a new blank form to the replacement Mentor", async () => {
    mockQuery
      .mockResolvedValueOnce([{ student_id: 41, mapping_id: 301, name: "Asha", external_student_id: "S41", grade: 11, entry_grade: 11 }])
      .mockResolvedValueOnce([{ id: 73, academic_year: "2026-2027", grade: 11, title: "Getting started", position: 1, revision: 5, state: "open", guidance_markdown: "Listen first." }])
      .mockResolvedValueOnce([{ id: 91, phase_id: 73, text: "What helped?", position: 1 }])
      .mockResolvedValueOnce([{ phase_id: 73, to_state: "open", occurred_at: "2026-06-01T00:00:00Z" }])
      .mockResolvedValueOnce([{ academic_year: "2026-2027", started_at: "2026-07-01T00:00:00Z" }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const result = await getHolisticStudentPhase({
      programId: 1,
      studentId: 41,
      phaseId: 73,
      schoolId: 4,
      academicYear: "2026-2027",
      actorUserId: 10,
      role: "teacher",
      canEdit: true,
    });

    expect(result).toMatchObject({
      readOnly: false,
      selectedPhase: {
        draftSaved: false,
        notesRevision: 0,
        canEditNotes: true,
        notes: null,
      },
    });
  });

  describe("Challenge Categories on the selected Phase Notes", () => {
    const notesRow = (overrides: Record<string, unknown>) => ({
      notes_id: 101, phase_id: 73, author_user_id: 9, author_name: "Divya Rao",
      state: "submitted", revision: 2, first_submitted_at: "2026-07-05T00:00:00Z",
      last_edited_at: "2026-07-06T00:00:00Z", question_id: 91,
      question: "What helped?", question_position: 1, answer: "A weekly plan",
      challenge_categories: ["non_academic.financial", "academic.other", "academic.subject_concept"],
      ...overrides,
    });
    const readSelectedPhase = (notesRows: unknown[], reader: { actorUserId?: number; role: string }) => {
      mockQuery
        .mockResolvedValueOnce([{ student_id: 41, mapping_id: 301, name: "Asha", external_student_id: "S41", grade: 11, entry_grade: 11 }])
        .mockResolvedValueOnce([{ id: 73, academic_year: "2026-2027", grade: 11, title: "Getting started", position: 1, revision: 5, state: "open", guidance_markdown: "Listen first." }])
        .mockResolvedValueOnce([{ id: 91, phase_id: 73, text: "What helped?", position: 1 }])
        .mockResolvedValueOnce([{ phase_id: 73, to_state: "open", occurred_at: "2026-06-01T00:00:00Z" }])
        .mockResolvedValueOnce([{ academic_year: "2026-2027", started_at: "2026-07-01T00:00:00Z" }])
        .mockResolvedValueOnce(notesRows)
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);
      return getHolisticStudentPhase({
        programId: 1, studentId: 41, phaseId: 73, schoolId: 4, academicYear: "2026-2027",
        canEdit: true, ...reader,
      }).then((detail) => detail!.selectedPhase as Record<string, unknown>);
    };

    it.each([
      ["the current Mentor", { actorUserId: 10, role: "teacher" }],
      ["a Holistic Mentorship Admin", { role: "holistic_mentorship_admin" }],
    ])("returns submitted Notes' Categories in catalogue order to %s", async (_reader, reader) => {
      const selected = await readSelectedPhase([notesRow({})], reader);

      expect(selected.notes).toMatchObject({
        state: "submitted",
        challengeCategories: ["academic.subject_concept", "academic.other", "non_academic.financial"],
      });
    });

    it("returns an empty Category list for submitted Notes without Category rows", async () => {
      const selected = await readSelectedPhase([notesRow({ challenge_categories: [] })], { actorUserId: 10, role: "teacher" });

      expect(selected.notes).toMatchObject({ state: "submitted", challengeCategories: [] });
    });

    it("returns a draft's Categories to its author", async () => {
      const selected = await readSelectedPhase([notesRow({
        author_user_id: 10, state: "draft", first_submitted_at: null, question_id: null, question: null, answer: null,
        challenge_categories: ["academic.no_major_issue"],
      })], { actorUserId: 10, role: "teacher" });

      expect(selected).toMatchObject({
        draftSaved: true,
        canEditNotes: true,
        notes: { state: "draft", answers: [], challengeCategories: ["academic.no_major_issue"] },
      });
    });

    it("keeps another Mentor's Categories-only draft unclaimable and hides its Categories", async () => {
      const selected = await readSelectedPhase([notesRow({
        state: "draft", first_submitted_at: null, question_id: null, question: null, answer: null,
        challenge_categories: ["academic.no_major_issue"],
      })], { actorUserId: 10, role: "teacher" });

      expect(selected.canEditNotes).toBe(false);
      expect(selected.notes).toMatchObject({ state: "draft" });
      expect(selected.notes).not.toHaveProperty("challengeCategories");
      expect(selected.notes).not.toHaveProperty("answers");
    });

    it("lets a replacement Mentor claim a draft once answers and Categories are erased", async () => {
      const selected = await readSelectedPhase([notesRow({
        state: "draft", first_submitted_at: null, question_id: null, question: null, answer: null,
        challenge_categories: [],
      })], { actorUserId: 10, role: "teacher" });

      expect(selected).toMatchObject({ canEditNotes: true, draftSaved: false, notesRevision: 2, notes: null });
    });
  });

  describe("Challenge Categories in Notes-based Student Context", () => {
    const phaseRows = [
      { id: 72, academic_year: "2026-2027", grade: 11, title: "Getting started", position: 1, revision: 1, state: "open", guidance_markdown: "Listen first." },
      { id: 73, academic_year: "2026-2027", grade: 11, title: "Building confidence", position: 2, revision: 1, state: "open", guidance_markdown: "Reflect together." },
    ];
    const phase72Notes = (challengeCategories: string[]) => [{
      notes_id: 101, phase_id: 72, author_user_id: 9, author_name: "Divya Rao",
      state: "submitted", revision: 1, first_submitted_at: "2026-07-05T00:00:00Z",
      last_edited_at: "2026-07-06T00:00:00Z", question_id: 91,
      question: "What helped?", question_position: 1, answer: "A weekly plan",
      challenge_categories: challengeCategories,
    }];

    function readPhase(phaseId: number, rows: {
      notes: unknown[];
      profile?: unknown[];
    }, reader: { actorUserId?: number; role: string }) {
      // First matching SQL fragment wins; the Student read is the fallback.
      const routes: Array<[string, unknown[]]> = [
        ["FROM holistic_mentorship_follow_up_notes", []],
        ["FROM holistic_mentorship_phase_questions", []],
        ["FROM holistic_mentorship_phase_state_transitions",
          [{ phase_id: 72, to_state: "open", occurred_at: "2026-06-01T00:00:00Z" }]],
        ["GROUP BY academic_year", [{ academic_year: "2026-2027", started_at: "2026-07-01T00:00:00Z" }]],
        ["FROM holistic_mentorship_post_session_notes notes", rows.notes],
        ["FROM holistic_mentorship_prompt_configurations", rows.profile ?? []],
        ["FROM holistic_mentorship_phases phase", phaseRows],
      ];
      mockQuery.mockImplementation(async (sql: string) =>
        routes.find(([fragment]) => sql.includes(fragment))?.[1] ??
          [{ student_id: 41, mapping_id: 301, name: "Asha", external_student_id: "S41", grade: 11, entry_grade: 11 }]
      );
      return getHolisticStudentPhase({
        programId: PROGRAM_IDS.MAHARASHTRA_COACHING_TESTPREP, studentId: 41, phaseId,
        schoolId: 4, academicYear: "2026-2027", canEdit: true, ...reader,
      }).then((detail) => (detail!.selectedPhase as { context: Record<string, unknown> }).context);
    }

    it.each([
      ["the current Mentor", { actorUserId: 10, role: "teacher" }],
      ["a Holistic Mentorship Admin", { role: "holistic_mentorship_admin" }],
      ["a Program Manager", { role: "program_manager" }],
    ])("carries the source Notes' Categories in catalogue order to %s", async (_reader, reader) => {
      const context = await readPhase(73, {
        notes: phase72Notes(["non_academic.financial", "academic.other", "academic.subject_concept"]),
      }, reader);

      expect(context).toEqual({
        label: "From Phase 1 - Getting started",
        items: [{ label: "What helped?", content: "A weekly plan" }],
        lastUpdatedAt: "2026-07-06T00:00:00Z",
        challengeCategories: ["academic.subject_concept", "academic.other", "non_academic.financial"],
      });
    });

    it("carries an empty Category list when the source Notes were submitted without Category rows", async () => {
      const context = await readPhase(73, { notes: phase72Notes([]) }, { actorUserId: 10, role: "teacher" });

      expect(context).toMatchObject({ label: "From Phase 1 - Getting started", challengeCategories: [] });
    });

    it("never carries Categories on a Student Profile context", async () => {
      const context = await readPhase(72, {
        notes: [],
        profile: [{ title: "Strengths", summary: "Patient problem solver", position: 1 }],
      }, { actorUserId: 10, role: "teacher" });

      expect(context).toEqual({
        label: "Student Profile",
        items: [{ label: "Strengths", content: "Patient problem solver" }],
        regeneration: null,
      });
    });
  });

  it("lets the current Mentor read prior-author submitted Notes without editing them", async () => {
    mockQuery
      .mockResolvedValueOnce([{
        student_id: 41, mapping_id: 301, name: "Asha", external_student_id: "S41",
        grade: 11, entry_grade: 11,
      }])
      .mockResolvedValueOnce([{
        id: 73, academic_year: "2026-2027", grade: 11, title: "Getting started",
        position: 1, revision: 5, state: "open", guidance_markdown: "Listen first.",
      }])
      .mockResolvedValueOnce([{ id: 91, phase_id: 73, text: "What helped?", position: 1 }])
      .mockResolvedValueOnce([{ phase_id: 73, to_state: "open", occurred_at: "2026-06-01T00:00:00Z" }])
      .mockResolvedValueOnce([{ academic_year: "2026-2027", started_at: "2026-07-01T00:00:00Z" }])
      .mockResolvedValueOnce([{
        notes_id: 101, phase_id: 73, author_user_id: 9, author_name: "Divya Rao",
        state: "submitted", revision: 2, first_submitted_at: "2026-07-05T00:00:00Z",
        last_edited_at: "2026-07-06T00:00:00Z", question_id: 91,
        question: "What helped?", question_position: 1, answer: "A weekly plan", challenge_categories: [],
      }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const result = await getHolisticStudentPhase({
      programId: 1,
      studentId: 41,
      phaseId: 73,
      schoolId: 4,
      academicYear: "2026-2027",
      actorUserId: 10,
      role: "teacher",
      canEdit: true,
    });

    expect(result).toMatchObject({
      readOnly: false,
      selectedPhase: {
        canEditNotes: false,
        notes: {
          state: "submitted",
          authorName: "Divya Rao",
          answers: [{ questionId: 91, question: "What helped?", answer: "A weekly plan" }],
        },
      },
    });
  });

  it("shows a read-only current Mentor their own draft without enabling Notes controls", async () => {
    mockQuery
      .mockResolvedValueOnce([{ student_id: 41, mapping_id: 301, name: "Asha", external_student_id: "S41", grade: 11, entry_grade: 11 }])
      .mockResolvedValueOnce([{ id: 73, academic_year: "2026-2027", grade: 11, title: "Getting started", position: 1, revision: 5, state: "open", guidance_markdown: "Listen first." }])
      .mockResolvedValueOnce([{ id: 91, phase_id: 73, text: "What helped?", position: 1 }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ academic_year: "2026-2027", started_at: "2026-07-01T00:00:00Z" }])
      .mockResolvedValueOnce([{
        notes_id: 101, phase_id: 73, author_user_id: 10, author_name: "Nila Sen",
        state: "draft", revision: 2, first_submitted_at: null,
        last_edited_at: "2026-07-06T00:00:00Z", question_id: 91,
        question: "What helped?", question_position: 1, answer: "A weekly plan", challenge_categories: [],
      }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const result = await getHolisticStudentPhase({
      programId: 1,
      studentId: 41,
      phaseId: 73,
      schoolId: 4,
      academicYear: "2026-2027",
      actorUserId: 10,
      role: "teacher",
      canEdit: false,
    });

    expect(result).toMatchObject({
      readOnly: true,
      phases: [{ progress: "pending", draftSaved: true }],
      selectedPhase: {
        canEditNotes: false,
        draftSaved: true,
        notesRevision: 2,
        notes: {
          state: "draft",
          lastEditedAt: "2026-07-06T00:00:00Z",
          answers: [{ questionId: 91, question: "What helped?", answer: "A weekly plan" }],
        },
      },
    });
    const notesCall = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("FROM holistic_mentorship_post_session_notes notes")
    );
    expect(notesCall?.[1]).toEqual([41, [73], true, 10]);
  });

  describe("Closed Phases (#536)", () => {
    const phase = (id: number, position: number, overrides: Record<string, unknown> = {}) => ({
      id, academic_year: "2026-2027", grade: 11, title: `Phase title ${id}`,
      position, revision: 5, state: "open", guidance_markdown: "Listen first.", ...overrides,
    });
    const ownSubmittedNotes = (phaseId: number) => ({
      notes_id: 101, phase_id: phaseId, author_user_id: 10, author_name: "Nila Sen",
      state: "submitted", revision: 2, first_submitted_at: "2026-07-05T00:00:00Z",
      last_edited_at: "2026-07-06T00:00:00Z", question_id: 91,
      question: "What helped?", question_position: 1, answer: "A weekly plan", challenge_categories: [],
    });

    function mockMentee(input: {
      grade: 11 | 12; phases: unknown[]; notes?: unknown[]; mappingYears?: string[];
    }) {
      mockQuery
        .mockResolvedValueOnce([{
          student_id: 41, mapping_id: 301, name: "Asha", external_student_id: "S41",
          grade: input.grade, entry_grade: 11,
        }])
        .mockResolvedValueOnce(input.phases)
        .mockResolvedValueOnce([{ id: 91, phase_id: 73, text: "What helped?", position: 1 }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce((input.mappingYears ?? ["2026-2027"]).map((academic_year) => ({
          academic_year, started_at: `${academic_year.slice(0, 4)}-07-01T00:00:00Z`,
        })))
        .mockResolvedValueOnce(input.notes ?? [])
        .mockResolvedValue([]);
    }

    const asMentor = (phaseId: number, academicYear = "2026-2027") => getHolisticStudentPhase({
      programId: 1, studentId: 41, phaseId, schoolId: 4, academicYear,
      actorUserId: 10, role: "teacher", canEdit: true,
    });

    it("closes an earlier Open Phase to its own author once a later Phase of the Grade is Open", async () => {
      mockMentee({ grade: 11, phases: [phase(73, 1), phase(75, 3)], notes: [ownSubmittedNotes(73)] });

      const result = await asMentor(73);

      expect(result).toMatchObject({
        readOnly: false,
        phases: [
          { phaseId: 73, locked: false, active: false, closed: true, progress: "completed" },
          { phaseId: 75, locked: false, active: true, closed: false },
        ],
        selectedPhase: {
          phaseId: 73, active: false, closed: true, canEditNotes: false,
          // Still readable.
          notes: { state: "submitted", answers: [{ answer: "A weekly plan" }] },
        },
      });
    });

    it("keeps the Active Phase open for Notes", async () => {
      mockMentee({ grade: 11, phases: [phase(73, 1), phase(75, 3)] });

      expect(await asMentor(75)).toMatchObject({
        selectedPhase: { phaseId: 75, active: true, closed: false, canEditNotes: true, notes: null },
      });
    });

    it("does not let a Closed Phase with no Notes be started", async () => {
      mockMentee({ grade: 11, phases: [phase(73, 1), phase(75, 3)] });

      expect(await asMentor(73)).toMatchObject({
        selectedPhase: { phaseId: 73, closed: true, canEditNotes: false, notes: null },
      });
    });

    it("is not closed by another Grade's Open Phase", async () => {
      mockMentee({ grade: 11, phases: [phase(73, 1), phase(74, 2, { grade: 12 })] });

      const result = await asMentor(73);

      expect(result?.phases).toHaveLength(1);
      expect(result).toMatchObject({
        selectedPhase: { phaseId: 73, active: true, closed: false, canEditNotes: true },
      });
    });

    it("closes last year's Grade 11 Phase for a Grade 12 Mentee, though it was that year's latest", async () => {
      mockMentee({
        grade: 12,
        phases: [phase(73, 1, { academic_year: "2025-2026" }), phase(80, 1, { grade: 12 })],
        mappingYears: ["2025-2026", "2026-2027"],
      });

      expect(await asMentor(73)).toMatchObject({
        phases: [
          // A past year's Plan has no Active Phase: never both Active and Closed.
          { phaseId: 73, academicYear: "2025-2026", active: false, closed: true },
          { phaseId: 80, academicYear: "2026-2027", active: true, closed: false },
        ],
        selectedPhase: { phaseId: 73, active: false, closed: true, canEditNotes: false },
      });
    });

    it("keeps a past year's latest Open Phase Closed when that year is the one being viewed", async () => {
      mockMentee({ grade: 11, phases: [phase(73, 1, { academic_year: "2025-2026" })], mappingYears: ["2025-2026"] });

      // The request names 2025-2026; the rule follows the real current year.
      expect(await asMentor(73, "2025-2026")).toMatchObject({
        phases: [{ phaseId: 73, academicYear: "2025-2026", active: false, closed: true }],
        selectedPhase: { phaseId: 73, active: false, closed: true, canEditNotes: false },
      });
    });
  });

  describe("Follow-up Notes on the selected Phase", () => {
    const studentRow = {
      student_id: 41, mapping_id: 301, name: "Asha", external_student_id: "S41",
      grade: 11, entry_grade: 11,
    };
    const phaseRows = [
      { id: 72, academic_year: "2026-2027", grade: 11, title: "Getting started", position: 1, revision: 1, state: "open", guidance_markdown: "Listen first." },
      { id: 73, academic_year: "2026-2027", grade: 11, title: "Building confidence", position: 2, revision: 1, state: "open", guidance_markdown: "Reflect together." },
    ];
    const submittedPhase72Notes = [{
      notes_id: 101, phase_id: 72, author_user_id: 9, author_name: "Divya Rao",
      state: "submitted", revision: 1, first_submitted_at: "2026-07-05T00:00:00Z",
      last_edited_at: "2026-07-06T00:00:00Z", question_id: 91,
      question: "What helped?", question_position: 1, answer: "A weekly plan", challenge_categories: [],
    }];

    function routeQueries(rows: {
      phases?: typeof phaseRows;
      followUp?: unknown[];
    }) {
      // First matching SQL fragment wins; the Student read is the fallback.
      const routes: Array<[string, unknown[]]> = [
        ["FROM holistic_mentorship_follow_up_notes", rows.followUp ?? []],
        ["FROM holistic_mentorship_phase_questions", []],
        ["FROM holistic_mentorship_phase_state_transitions",
          [{ phase_id: 72, to_state: "open", occurred_at: "2026-06-01T00:00:00Z" }]],
        ["GROUP BY academic_year", [{ academic_year: "2026-2027", started_at: "2026-07-01T00:00:00Z" }]],
        ["FROM holistic_mentorship_post_session_notes notes", submittedPhase72Notes],
        ["FROM holistic_mentorship_prompt_configurations", []],
        ["FROM holistic_mentorship_phases phase", rows.phases ?? phaseRows],
      ];
      mockQuery.mockImplementation(async (sql: string) =>
        routes.find(([fragment]) => sql.includes(fragment))?.[1] ?? [studentRow]
      );
    }

    const mentorParams = {
      programId: PROGRAM_IDS.MAHARASHTRA_COACHING_TESTPREP,
      studentId: 41,
      phaseId: 73,
      schoolId: 4,
      academicYear: "2026-2027",
      actorUserId: 10,
      role: "teacher",
      canEdit: true,
    };

    it("lists the selected Phase's Follow-up Notes newest first with only answered questions in order", async () => {
      routeQueries({
        followUp: [
          {
            id: 502, submitted_at: "2026-08-02T09:30:00Z", author_first_name: " Nila ",
            author_last_name: "Sen ", author_email: "nila@example.com",
            challenges_answer: null, solutions_answer: "Try a timetable",
            action_plan_answer: "Yes\nmostly",
          },
          {
            id: 501, submitted_at: "2026-08-01T10:00:00Z", author_first_name: "Nila",
            author_last_name: "Sen", author_email: "nila@example.com",
            challenges_answer: "Exam stress", solutions_answer: null, action_plan_answer: null,
          },
        ],
      });

      const result = await getHolisticStudentPhase(mentorParams);

      expect(result?.selectedPhase).toMatchObject({
        followUpNotes: [
          {
            id: 502,
            submittedAt: "2026-08-02T09:30:00Z",
            authorName: "Nila Sen",
            answers: [
              { key: "solutions", answer: "Try a timetable" },
              { key: "action_plan", answer: "Yes\nmostly" },
            ],
          },
          {
            id: 501,
            submittedAt: "2026-08-01T10:00:00Z",
            authorName: "Nila Sen",
            answers: [{ key: "challenges", answer: "Exam stress" }],
          },
        ],
      });
      const followUpCall = mockQuery.mock.calls.find(([sql]) =>
        String(sql).includes("FROM holistic_mentorship_follow_up_notes")
      );
      expect(String(followUpCall?.[0])).toContain("ORDER BY note.submitted_at DESC, note.id DESC");
      expect(followUpCall?.[1]).toEqual([41, 73]);
    });

    it("labels a Follow-up Note by the author email snapshot when the author has a blank name", async () => {
      routeQueries({
        followUp: [{
          id: 503, submitted_at: "2026-08-03T08:00:00Z", author_first_name: "  ",
          author_last_name: null, author_email: "former.mentor@example.com",
          challenges_answer: "Missed classes", solutions_answer: null, action_plan_answer: null,
        }],
      });

      const result = await getHolisticStudentPhase({ ...mentorParams, role: "admin", actorUserId: undefined });

      expect(result?.selectedPhase).toMatchObject({
        followUpNotes: [{ id: 503, authorName: "former.mentor@example.com" }],
      });
    });

    it("suppresses tombstoned Follow-up Notes inside the notes query itself", async () => {
      routeQueries({});

      await getHolisticStudentPhase(mentorParams);

      const followUpCall = mockQuery.mock.calls.find(([sql]) =>
        String(sql).includes("FROM holistic_mentorship_follow_up_notes")
      );
      // One snapshot: a deletion can't land between a tombstone read and the notes read.
      expect(String(followUpCall?.[0])).toMatch(
        /AND NOT EXISTS \(\s*SELECT 1 FROM holistic_mentorship_privacy_deletions deletion\s*WHERE deletion.student_id = note.student_id\s*\)/
      );
      expect(mockQuery.mock.calls.some(([sql]) =>
        String(sql).includes("FROM holistic_mentorship_privacy_deletions") &&
        !String(sql).includes("FROM holistic_mentorship_follow_up_notes")
      )).toBe(false);
    });

    it("does not include Follow-up Notes in a locked Phase summary", async () => {
      routeQueries({
        phases: [phaseRows[0], { ...phaseRows[1], state: "locked" }],
        followUp: [{
          id: 505, submitted_at: "2026-08-05T08:00:00Z", author_first_name: "Nila",
          author_last_name: "Sen", author_email: "nila@example.com",
          challenges_answer: "Hidden", solutions_answer: null, action_plan_answer: null,
        }],
      });

      const result = await getHolisticStudentPhase(mentorParams);

      expect(result?.selectedPhase).toEqual({
        phaseId: 73, number: 2, title: "Building confidence", locked: true,
      });
    });

    it("keeps Student Context identical when an earlier Phase has Follow-up Notes", async () => {
      routeQueries({
        followUp: [{
          id: 506, submitted_at: "2026-08-06T08:00:00Z", author_first_name: "Nila",
          author_last_name: "Sen", author_email: "nila@example.com",
          challenges_answer: "Newer follow-up detail", solutions_answer: null, action_plan_answer: null,
        }],
      });

      const result = await getHolisticStudentPhase(mentorParams);

      expect(result?.selectedPhase).toMatchObject({
        context: {
          label: "From Phase 1 - Getting started",
          items: [{ label: "What helped?", content: "A weekly plan" }],
          lastUpdatedAt: "2026-07-06T00:00:00Z",
        },
      });
    });
  });

  describe("Replaced and Archived Phases (#614)", () => {
    describe("progress replay across the four replacement timelines", () => {
      const replacedPlan = [
        { id: 4, position: 1, state: "open" as const, transitions: [{ toState: "open" as const, occurredAt: "2026-06-01T00:00:00Z" }] },
        {
          id: 50, position: 2, state: "archived" as const,
          transitions: [
            { toState: "open" as const, occurredAt: "2026-06-10T00:00:00Z" },
            { toState: "archived" as const, occurredAt: "2026-06-20T00:00:00Z" },
          ],
        },
        {
          id: 51, position: 3, state: "open" as const, replacesPhaseId: 50,
          transitions: [{ toState: "open" as const, occurredAt: "2026-06-20T00:00:00Z" }],
        },
        { id: 6, position: 4, state: "locked" as const, transitions: [] },
      ];

      it("(a) leaves everything Pending when first mapped before the old Phase opened", () => {
        expect(deriveHolisticPhaseProgress(replacedPlan, "2026-06-05T00:00:00Z", [])).toEqual(
          new Map([[4, "pending"], [50, "pending"], [51, "pending"], [6, "pending"]])
        );
      });

      it("(b) marks earlier Phases Skipped and both old and replacement Pending when first mapped while the old Phase was Active", () => {
        expect(deriveHolisticPhaseProgress(replacedPlan, "2026-06-15T00:00:00Z", [])).toEqual(
          new Map([[4, "skipped"], [50, "pending"], [51, "pending"], [6, "pending"]])
        );
      });

      it("(c) marks earlier and Archived Phases Skipped and the replacement Pending when first mapped after replacement", () => {
        expect(deriveHolisticPhaseProgress(replacedPlan, "2026-06-25T00:00:00Z", [])).toEqual(
          new Map([[4, "skipped"], [50, "skipped"], [51, "pending"], [6, "pending"]])
        );
      });

      it("(d) keeps earlier Phases Skipped and the restored Phase Pending when first mapped while an undone replacement was live", () => {
        const undonePlan = [
          { id: 4, position: 1, state: "open" as const, transitions: [{ toState: "open" as const, occurredAt: "2026-06-01T00:00:00Z" }] },
          {
            id: 50, position: 2, state: "open" as const,
            transitions: [
              { toState: "open" as const, occurredAt: "2026-06-10T00:00:00Z" },
              { toState: "archived" as const, occurredAt: "2026-06-20T00:00:00Z" },
              { toState: "open" as const, occurredAt: "2026-06-30T00:00:00Z" },
            ],
          },
          {
            id: 51, position: 3, state: "replacement_draft" as const, replacesPhaseId: 50,
            transitions: [
              { toState: "open" as const, occurredAt: "2026-06-20T00:00:00Z" },
              { toState: "replacement_draft" as const, occurredAt: "2026-06-30T00:00:00Z" },
            ],
          },
          { id: 6, position: 4, state: "locked" as const, transitions: [] },
        ];

        // Mapped at June 25 while 51 was live (before Undo on June 30):
        // 51 takes part at 50's position (2), so 4 (pos 1) is Skipped and 50 (pos 2) stays Pending.
        expect(deriveHolisticPhaseProgress(undonePlan, "2026-06-25T00:00:00Z", [])).toEqual(
          new Map([[4, "skipped"], [50, "pending"], [51, "pending"], [6, "pending"]])
        );
      });

      it("treats a never-live Replacement Draft as not open and a transition to archived as not open", () => {
        const planWithNeverLiveDraft = [
          { id: 4, position: 1, state: "open" as const, transitions: [{ toState: "open" as const, occurredAt: "2026-06-01T00:00:00Z" }] },
          { id: 41, position: 2, state: "replacement_draft" as const, replacesPhaseId: 4, transitions: [] },
        ];
        expect(deriveHolisticPhaseProgress(planWithNeverLiveDraft, "2026-06-05T00:00:00Z", [])).toEqual(
          new Map([[4, "pending"], [41, "pending"]])
        );
      });

      it("replays a chained replacement (A archived by B, B archived by C) and an undo inside a chain", () => {
        const chainedPlan = [
          { id: 4, position: 1, state: "open" as const, transitions: [{ toState: "open" as const, occurredAt: "2026-06-01T00:00:00Z" }] },
          {
            id: 50, position: 2, state: "archived" as const,
            transitions: [
              { toState: "open" as const, occurredAt: "2026-06-10T00:00:00Z" },
              { toState: "archived" as const, occurredAt: "2026-06-20T00:00:00Z" },
            ],
          },
          {
            id: 51, position: 3, state: "archived" as const, replacesPhaseId: 50,
            transitions: [
              { toState: "open" as const, occurredAt: "2026-06-20T00:00:00Z" },
              { toState: "archived" as const, occurredAt: "2026-06-30T00:00:00Z" },
            ],
          },
          {
            id: 52, position: 4, state: "open" as const, replacesPhaseId: 51,
            transitions: [{ toState: "open" as const, occurredAt: "2026-06-30T00:00:00Z" }],
          },
        ];

        // Mapped while A (50) was Active -> P4 skipped; A, B, C pending.
        expect(deriveHolisticPhaseProgress(chainedPlan, "2026-06-15T00:00:00Z", [])).toEqual(
          new Map([[4, "skipped"], [50, "pending"], [51, "pending"], [52, "pending"]])
        );
        // Mapped while B (51) was Active -> P4 and A skipped; B and C pending.
        expect(deriveHolisticPhaseProgress(chainedPlan, "2026-06-25T00:00:00Z", [])).toEqual(
          new Map([[4, "skipped"], [50, "skipped"], [51, "pending"], [52, "pending"]])
        );
        // Mapped after C (52) replaced B -> P4, A and B skipped; C pending.
        expect(deriveHolisticPhaseProgress(chainedPlan, "2026-07-05T00:00:00Z", [])).toEqual(
          new Map([[4, "skipped"], [50, "skipped"], [51, "skipped"], [52, "pending"]])
        );

        // Undo C back to replacement_draft restoring B (51): a Student mapped while C
        // was live (July 5) has P4 and A skipped, while restored B stays pending.
        const undoneChain = [
          chainedPlan[0],
          chainedPlan[1],
          {
            id: 51, position: 3, state: "open" as const, replacesPhaseId: 50,
            transitions: [
              { toState: "open" as const, occurredAt: "2026-06-20T00:00:00Z" },
              { toState: "archived" as const, occurredAt: "2026-06-30T00:00:00Z" },
              { toState: "open" as const, occurredAt: "2026-07-10T00:00:00Z" },
            ],
          },
          {
            id: 52, position: 4, state: "replacement_draft" as const, replacesPhaseId: 51,
            transitions: [
              { toState: "open" as const, occurredAt: "2026-06-30T00:00:00Z" },
              { toState: "replacement_draft" as const, occurredAt: "2026-07-10T00:00:00Z" },
            ],
          },
        ];
        expect(deriveHolisticPhaseProgress(undoneChain, "2026-07-05T00:00:00Z", [])).toEqual(
          new Map([[4, "skipped"], [50, "skipped"], [51, "pending"], [52, "pending"]])
        );
      });

      it("breaks same-timestamp transition ties in input (row-id) order", () => {
        // Two transitions at the exact same second (timestamp(0)):
        // phase 50 opened then archived at 10:00:00 -> archived wins (not open at 10:00:00).
        // phase 51 opened at 10:00:00 -> open at 10:00:00, so 4 and 50 are skipped.
        const sameSecondReplace = [
          { id: 4, position: 1, state: "open" as const, transitions: [{ toState: "open" as const, occurredAt: "2026-06-01T00:00:00Z" }] },
          {
            id: 50, position: 2, state: "archived" as const,
            transitions: [
              { toState: "open" as const, occurredAt: "2026-06-10T10:00:00Z" },
              { toState: "archived" as const, occurredAt: "2026-06-10T10:00:00Z" },
            ],
          },
          {
            id: 51, position: 3, state: "open" as const, replacesPhaseId: 50,
            transitions: [{ toState: "open" as const, occurredAt: "2026-06-10T10:00:00Z" }],
          },
        ];
        expect(deriveHolisticPhaseProgress(sameSecondReplace, "2026-06-10T10:00:00Z", [])).toEqual(
          new Map([[4, "skipped"], [50, "skipped"], [51, "pending"]])
        );

        // Replace then Undo in the exact same second: phase 50 ends open (pos 2) and
        // draft 51 ends replacement_draft (not open), so phase 4 is skipped and 50 stays pending.
        const sameSecondUndo = [
          { id: 4, position: 1, state: "open" as const, transitions: [{ toState: "open" as const, occurredAt: "2026-06-01T00:00:00Z" }] },
          {
            id: 50, position: 2, state: "open" as const,
            transitions: [
              { toState: "open" as const, occurredAt: "2026-06-05T00:00:00Z" },
              { toState: "archived" as const, occurredAt: "2026-06-10T10:00:00Z" },
              { toState: "open" as const, occurredAt: "2026-06-10T10:00:00Z" },
            ],
          },
          {
            id: 51, position: 3, state: "replacement_draft" as const, replacesPhaseId: 50,
            transitions: [
              { toState: "open" as const, occurredAt: "2026-06-10T10:00:00Z" },
              { toState: "replacement_draft" as const, occurredAt: "2026-06-10T10:00:00Z" },
            ],
          },
        ];
        expect(deriveHolisticPhaseProgress(sameSecondUndo, "2026-06-10T10:00:00Z", [])).toEqual(
          new Map([[4, "skipped"], [50, "pending"], [51, "pending"]])
        );
      });
    });

    describe("Student Context with Archived Phases", () => {
      const profile = [{ title: "Strengths", summary: "Focused learner" }];
      const notesFor = (phaseId: number, answer: string) => ({
        phaseId,
        lastEditedAt: "2026-07-06T00:00:00Z",
        answers: [{ question: "What helped?", answer }],
        challengeCategories: [] as [],
      });

      it("skips an Archived Phase's submitted Notes and uses the latest earlier in-sequence Phase", () => {
        const phases = [
          { id: 4, number: 4, title: "Goal setting", grade: 12 as const, state: "open" as const },
          { id: 50, number: 5, title: "Old Phase 5", grade: 12 as const, state: "archived" as const },
          { id: 51, number: 5, title: "Wellbeing", grade: 12 as const, state: "open" as const },
        ];
        const context = resolveHolisticStudentContext({
          targetPhaseId: 51,
          phases,
          submittedNotes: [notesFor(4, "Phase 4 note"), notesFor(50, "Archived note")],
          profile,
          historicalAnswers: null,
          launchGrade12: false,
          entryGradeFirstPhaseId: 4,
        });

        expect(context).toEqual({
          label: "From Phase 4 - Goal setting",
          items: [{ label: "What helped?", content: "Phase 4 note" }],
          lastUpdatedAt: "2026-07-06T00:00:00Z",
          challengeCategories: [],
        });
      });

      it("gives an Archived Phase the latest earlier in-sequence Phase's Notes, or missing when none exist after the first Phase", () => {
        const phases = [
          { id: 4, number: 4, title: "Goal setting", grade: 12 as const, state: "open" as const },
          { id: 50, number: 5, title: "Old Phase 5", grade: 12 as const, state: "archived" as const },
          { id: 51, number: 5, title: "Wellbeing", grade: 12 as const, state: "open" as const },
        ];

        expect(resolveHolisticStudentContext({
          targetPhaseId: 50,
          phases,
          submittedNotes: [notesFor(4, "Phase 4 note")],
          profile,
          historicalAnswers: null,
          launchGrade12: false,
          entryGradeFirstPhaseId: 4,
        })).toMatchObject({ label: "From Phase 4 - Goal setting" });

        expect(resolveHolisticStudentContext({
          targetPhaseId: 50,
          phases,
          submittedNotes: [],
          profile,
          historicalAnswers: null,
          launchGrade12: false,
          entryGradeFirstPhaseId: 4,
        })).toEqual({ label: null, items: [], missing: "No previous session notes available" });
      });

      it("attaches Student Profile to the first in-sequence Phase and to a replaced Archived first Phase with canRegenerateProfile: false", () => {
        const phases = [
          { id: 10, number: 1, title: "Old Phase 1", grade: 11 as const, state: "archived" as const },
          { id: 11, number: 1, title: "New Phase 1", grade: 11 as const, state: "open" as const },
        ];

        // Live first Phase gets Profile normally (Regenerate allowed).
        expect(resolveHolisticStudentContext({
          targetPhaseId: 11,
          phases,
          submittedNotes: [notesFor(10, "Old archived note")],
          profile,
          historicalAnswers: null,
          launchGrade12: false,
          entryGradeFirstPhaseId: 11,
        })).toEqual({
          label: "Student Profile",
          items: [{ label: "Strengths", content: "Focused learner" }],
        });

        // Archived first Phase gets Profile with canRegenerateProfile: false.
        expect(resolveHolisticStudentContext({
          targetPhaseId: 10,
          phases,
          submittedNotes: [],
          profile,
          historicalAnswers: null,
          launchGrade12: false,
          entryGradeFirstPhaseId: 11,
        })).toEqual({
          label: "Student Profile",
          items: [{ label: "Strengths", content: "Focused learner" }],
          canRegenerateProfile: false,
        });

        // Missing Profile on Archived first Phase also carries canRegenerateProfile: false.
        expect(resolveHolisticStudentContext({
          targetPhaseId: 10,
          phases,
          submittedNotes: [],
          profile: null,
          historicalAnswers: null,
          launchGrade12: false,
          entryGradeFirstPhaseId: 11,
        })).toEqual({
          label: null,
          items: [],
          missing: "Profile unavailable",
          canRegenerateProfile: false,
        });
      });

      it("never moves a Grade 11 Profile onto an Archived Grade 12 Phase when prior-year Phases are unavailable", () => {
        const phases = [
          { id: 40, number: 4, title: "Old Grade 12", grade: 12 as const, state: "archived" as const },
          { id: 41, number: 4, title: "New Grade 12", grade: 12 as const, state: "open" as const },
        ];

        expect(resolveHolisticStudentContext({
          targetPhaseId: 40,
          phases,
          submittedNotes: [],
          profile,
          historicalAnswers: null,
          launchGrade12: false,
          entryGradeFirstPhaseId: null,
        })).toEqual({ label: null, items: [], missing: "No previous session notes available" });
      });
    });

    describe("getHolisticStudentPhase visibility and content isolation", () => {
      const studentRow = {
        student_id: 41, mapping_id: 301, name: "Asha", external_student_id: "S41",
        grade: 12, entry_grade: 12,
      };
      const planPhases = [
        { id: 40, academic_year: "2026-2027", grade: 12, title: "Phase 4", position: 1, revision: 1, state: "open", replaces_phase_id: null, guidance_markdown: "G4" },
        { id: 50, academic_year: "2026-2027", grade: 12, title: "Old Phase 5", position: 2, revision: 2, state: "archived", replaces_phase_id: null, guidance_markdown: "Archived guidance" },
        { id: 51, academic_year: "2026-2027", grade: 12, title: "New Phase 5", position: 3, revision: 2, state: "open", replaces_phase_id: 50, guidance_markdown: "New guidance" },
        { id: 52, academic_year: "2026-2027", grade: 12, title: "Waiting Draft", position: 4, revision: 1, state: "replacement_draft", replaces_phase_id: 51, guidance_markdown: "" },
      ];
      const transitions = [
        { phase_id: 40, to_state: "open", occurred_at: "2026-06-01T00:00:00Z" },
        { phase_id: 50, to_state: "open", occurred_at: "2026-06-10T00:00:00Z" },
        { phase_id: 50, to_state: "archived", occurred_at: "2026-06-20T00:00:00Z" },
        { phase_id: 51, to_state: "open", occurred_at: "2026-06-20T00:00:00Z" },
      ];

      function routeQueries(notes: unknown[] = [], followUp: unknown[] = []) {
        const routes: Array<[string, unknown[]]> = [
          ["FROM holistic_mentorship_follow_up_notes", followUp],
          ["FROM holistic_mentorship_phase_questions", [
            { id: 90, phase_id: 40, text: "Q4", position: 1 },
            { id: 91, phase_id: 50, text: "Q5 old", position: 1 },
            { id: 92, phase_id: 51, text: "Q5 new", position: 1 },
          ]],
          ["FROM holistic_mentorship_phase_state_transitions", transitions],
          ["GROUP BY academic_year", [{ academic_year: "2026-2027", started_at: "2026-06-15T00:00:00Z" }]],
          ["FROM holistic_mentorship_post_session_notes notes", notes],
          ["FROM holistic_mentorship_prompt_configurations", []],
          ["FROM holistic_mentorship_phases phase", planPhases],
        ];
        mockQuery.mockImplementation(async (sql: string) =>
          routes.find(([fragment]) => sql.includes(fragment))?.[1] ?? [studentRow]
        );
      }

      it("returns null immediately for a Teacher requesting an Archived or draft Phase, and for an Admin requesting a draft", async () => {
        for (const [role, phaseId] of [
          ["teacher", 50],
          ["teacher", 52],
          ["holistic_mentorship_admin", 52],
          ["admin", 52],
        ] as const) {
          mockQuery.mockReset();
          routeQueries();

          const detail = await getHolisticStudentPhase({
            programId: PROGRAM_IDS.MAHARASHTRA_COACHING_TESTPREP,
            studentId: 41, phaseId, schoolId: 4, academicYear: "2026-2027",
            actorUserId: role === "teacher" ? 10 : undefined, role, canEdit: true,
          });

          expect(detail).toBeNull();
          // Only Student + Phases were queried; no Questions, Notes, Transitions or Follow-up Notes.
          expect(mockQuery).toHaveBeenCalledTimes(2);
        }
      });

      it("never loads Archived content for a Teacher while still replaying Archived transitions for Skipped/Pending", async () => {
        routeQueries();

        const detail = await getHolisticStudentPhase({
          programId: PROGRAM_IDS.MAHARASHTRA_COACHING_TESTPREP,
          studentId: 41, phaseId: 51, schoolId: 4, academicYear: "2026-2027",
          actorUserId: 10, role: "teacher", canEdit: true,
        });

        expect(detail?.phases).toEqual([
          // Mapped June 15 while Archived Phase 50 was Active -> Phase 40 is Skipped!
          {
            phaseId: 40, number: 4, title: "Phase 4", grade: 12, academicYear: "2026-2027",
            locked: false, archived: false, active: false, closed: true, progress: "skipped", draftSaved: false,
          },
          {
            phaseId: 51, number: 5, title: "New Phase 5", grade: 12, academicYear: "2026-2027",
            locked: false, archived: false, active: true, closed: false, progress: "pending", draftSaved: false,
          },
        ]);

        // Archived title, Guidance and revision are all masked in SQL when $3 is false (Teacher).
        const phaseCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes("FROM holistic_mentorship_phases phase"));
        const phaseSql = String(phaseCall?.[0]).replace(/\s+/g, " ");
        expect(phaseCall?.[1]?.[2]).toBe(false);
        expect(phaseSql).toContain(
          "CASE WHEN phase.state IN ('locked', 'open') OR ($3::boolean AND phase.state = 'archived') THEN phase.title ELSE '' END AS title"
        );
        expect(phaseSql).toContain(
          "CASE WHEN phase.state = 'open' OR ($3::boolean AND phase.state = 'archived') THEN phase.guidance_markdown ELSE '' END AS guidance_markdown"
        );
        expect(phaseSql).toContain(
          "CASE WHEN phase.state IN ('locked', 'open') OR ($3::boolean AND phase.state = 'archived') THEN phase.revision ELSE 0 END AS revision"
        );
        // Content queries (Questions, Notes) only pass in-sequence Phase ids [40, 51], never 50 or 52.
        const questionsCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes("FROM holistic_mentorship_phase_questions"));
        const notesCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes("FROM holistic_mentorship_post_session_notes notes"));
        const transitionsCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes("FROM holistic_mentorship_phase_state_transitions"));
        expect(questionsCall?.[1]).toEqual([[40, 51]]);
        expect(notesCall?.[1]?.[1]).toEqual([40, 51]);
        // Transitions query passes ALL Phases including Archived and draft [40, 50, 51, 52].
        expect(transitionsCall?.[1]).toEqual([[40, 50, 51, 52]]);
      });

      it("returns an explicit read-only Archived Phase tab and detail for non-Teacher viewers without drafts", async () => {
        routeQueries(
          [
            {
              notes_id: 201, phase_id: 50, author_user_id: 10, author_name: "Nila Sen",
              state: "submitted", revision: 2, first_submitted_at: "2026-06-16T00:00:00Z",
              last_edited_at: "2026-06-16T00:00:00Z", question_id: 91,
              question: "Q5 old", question_position: 1, answer: "Submitted in old Phase 5",
              challenge_categories: ["academic.exam_related"],
            },
          ],
          [
            {
              id: 701, submitted_at: "2026-06-17T00:00:00Z", author_first_name: "Nila",
              author_last_name: "Sen", author_email: "nila@example.com",
              challenges_answer: "Archived follow-up", solutions_answer: null, action_plan_answer: null,
            },
          ],
        );

        const detail = await getHolisticStudentPhase({
          programId: PROGRAM_IDS.MAHARASHTRA_COACHING_TESTPREP,
          studentId: 41, phaseId: 50, schoolId: 4, academicYear: "2026-2027",
          role: "holistic_mentorship_admin", canEdit: true,
        });

        expect(detail).toMatchObject({
          readOnly: true,
          phases: [
            { phaseId: 40, number: 4, archived: false, active: false, closed: true, progress: "skipped" },
            { phaseId: 50, number: 5, archived: true, active: false, closed: false, progress: "completed", draftSaved: false },
            { phaseId: 51, number: 5, archived: false, active: true, closed: false, progress: "pending" },
          ],
          selectedPhase: {
            phaseId: 50,
            number: 5,
            locked: false,
            archived: true,
            active: false,
            closed: false,
            canEditNotes: false,
            draftSaved: false,
            guidanceMarkdown: "Archived guidance",
            questions: [{ questionId: 91, text: "Q5 old", position: 1 }],
            notes: {
              state: "submitted",
              answers: [{ questionId: 91, question: "Q5 old", answer: "Submitted in old Phase 5" }],
              challengeCategories: ["academic.exam_related"],
            },
            followUpNotes: [{ id: 701, answers: [{ key: "challenges", answer: "Archived follow-up" }] }],
          },
        });
        // Non-Teacher queries Notes with canReadOwnDraft = false, excluding drafts.
        const notesCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes("FROM holistic_mentorship_post_session_notes notes"));
        expect(notesCall?.[1]).toEqual([41, [40, 50, 51], false, null]);
      });

      it("never exposes an unsubmitted draft on an Archived Phase even if returned in notesRows", async () => {
        routeQueries([
          {
            notes_id: 202, phase_id: 50, author_user_id: 10, author_name: "Nila Sen",
            state: "draft", revision: 1, first_submitted_at: null,
            last_edited_at: "2026-06-16T00:00:00Z", question_id: 91,
            question: "Q5 old", question_position: 1, answer: "Hidden draft",
            challenge_categories: [],
          },
        ]);

        const detail = await getHolisticStudentPhase({
          programId: PROGRAM_IDS.MAHARASHTRA_COACHING_TESTPREP,
          studentId: 41, phaseId: 50, schoolId: 4, academicYear: "2026-2027",
          role: "program_manager", canEdit: false,
        });

        expect(detail?.selectedPhase).toMatchObject({
          phaseId: 50,
          archived: true,
          canEditNotes: false,
          draftSaved: false,
          notesRevision: 0,
          notes: null,
        });
      });
    });

    describe("getHolisticStudentActivePhaseId", () => {
      it("returns the Active Phase id for the Student's current Grade in the current Academic Year", async () => {
        mockQuery.mockResolvedValueOnce([{ id: "51" }]);

        await expect(getHolisticStudentActivePhaseId({
          studentId: 41, schoolId: 4, programId: 1,
        })).resolves.toBe(51);

        const [sql, params] = mockQuery.mock.calls[0];
        expect(String(sql)).toContain("phase.state = 'open'");
        expect(String(sql)).toContain("ORDER BY phase.position DESC");
        expect(params).toEqual([41, 4, 1, "2026-2027"]);
      });

      it("returns null when no Active Phase exists", async () => {
        mockQuery.mockResolvedValueOnce([]);

        await expect(getHolisticStudentActivePhaseId({
          studentId: 41, schoolId: 4, programId: 1,
        })).resolves.toBeNull();
      });
    });
  });
});
