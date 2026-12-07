import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./db", () => ({ query: vi.fn(), withTransaction: vi.fn() }));

import { query, withTransaction } from "./db";
import {
  HOLISTIC_PHASE_CLOSED_ERROR,
  HOLISTIC_PHASE_REPLACED_ERROR,
} from "./holistic-phase-messages";
import { saveHolisticNotes } from "./holistic-notes";

const mockWithTransaction = vi.mocked(withTransaction);
const mockQuery = vi.mocked(query);

// The scope row's Plan columns, and the read after it that finds Phase 73 to be
// the Active Phase of that Plan and Grade.
const currentPlan = { phase_plan_id: "7", phase_grade_id: "3", current_year_plan: true };
const activePhase73 = { rows: [{ id: "73" }] };
// The write scope share-locks the Plan row in its own first statement.
const planLock = { rows: [{ id: "7" }] };

describe("Holistic Post-Session Notes", () => {
  beforeEach(() => vi.clearAllMocks());

  it("validates the Phase before treating an empty initial draft as a no-op", async () => {
    const client = { query: vi.fn()
      .mockResolvedValueOnce(planLock)
      .mockResolvedValueOnce({ rows: [{ mapping_id: "300", mentor_user_id: "9", phase_revision: 5, phase_state: "locked" }] }) };
    mockWithTransaction.mockImplementation(async (work) => work(client as never));

    await expect(saveHolisticNotes({
      programId: 1,
      mode: "draft",
      studentId: 41,
      phaseId: 73,
      schoolId: 4,
      academicYear: "2026-2027",
      actorUserId: 9,
      expectedRevision: 0,
      answers: [{ questionId: 91, answer: "   " }],
      challengeCategories: [],
    })).resolves.toEqual({ ok: false, status: 422, error: "Phase is not Open" });

    expect(client.query).toHaveBeenCalledTimes(2);
  });

  it("does not create Notes for a valid empty initial draft", async () => {
    const client = { query: vi.fn()
      .mockResolvedValueOnce(planLock)
      .mockResolvedValueOnce({ rows: [{ mapping_id: "300", mentor_user_id: "9", phase_revision: 5, phase_state: "open" , ...currentPlan }] })
      .mockResolvedValueOnce(activePhase73)
      .mockResolvedValueOnce({ rows: [{ id: "91" }] }) };
    mockWithTransaction.mockImplementation(async (work) => work(client as never));

    await expect(saveHolisticNotes({
      programId: 1,
      mode: "draft",
      studentId: 41,
      phaseId: 73,
      schoolId: 4,
      academicYear: "2026-2027",
      actorUserId: 9,
      expectedRevision: 0,
      answers: [{ questionId: 91, answer: "   " }],
      challengeCategories: [],
    })).resolves.toEqual({ ok: true, changed: false, revision: 0 });

    expect(client.query).toHaveBeenCalledTimes(4);
  });

  it("does not restore Notes content for a tombstoned Student", async () => {
    const client = { query: vi.fn().mockResolvedValueOnce(planLock).mockResolvedValueOnce({ rows: [] }) };
    mockWithTransaction.mockImplementation(async (work) => work(client as never));

    await expect(saveHolisticNotes({
      programId: 1,
      mode: "draft",
      studentId: 41,
      phaseId: 73,
      schoolId: 4,
      academicYear: "2026-2027",
      actorUserId: 9,
      expectedRevision: 0,
      answers: [{ questionId: 91, answer: "Do not restore this content" }],
      challengeCategories: [],
    })).resolves.toEqual({ ok: false, status: 404, error: "Not found" });

    expect(client.query).toHaveBeenCalledTimes(2);
    expect(String(client.query.mock.calls[1][0])).toContain(
      "holistic_mentorship_privacy_deletions"
    );
  });

  it("finds a prior-year Grade 11 Phase for a current Grade 12 Mentee, and treats it as Closed", async () => {
    const client = { query: vi.fn()
      .mockResolvedValueOnce(planLock)
      .mockResolvedValueOnce({ rows: [{ mapping_id: "300", mentor_user_id: "9", phase_revision: 5, phase_state: "open", ...currentPlan, current_year_plan: false }] }) };
    mockWithTransaction.mockImplementation(async (work) => work(client as never));

    await expect(saveHolisticNotes({
      programId: 1,
      mode: "draft",
      studentId: 41,
      phaseId: 70,
      schoolId: 4,
      academicYear: "2026-2027",
      actorUserId: 9,
      expectedRevision: 0,
      answers: [{ questionId: 91, answer: "Finish earlier work" }],
      challengeCategories: [],
    })).resolves.toEqual({ ok: false, status: 422, error: HOLISTIC_PHASE_CLOSED_ERROR });

    // Only the scope read ran: no Active-Phase read, and nothing was written.
    expect(client.query).toHaveBeenCalledTimes(2);
    expect(client.query.mock.calls[1][1]).toEqual([70, 41, 4, 1, "2026-2027", "2025-2026", "2026-2027"]);
    const sql = String(client.query.mock.calls[1][0]);
    expect(sql).toContain("phase_grade.number = current_roster.grade");
    expect(sql).toContain("FROM centre_students roster_student");
    expect(sql).toContain("HAVING COUNT(DISTINCT roster_student.grade) = 1");
    expect(sql).not.toContain("enrollment_record");
    expect(sql).toContain("holistic_mentorship_privacy_deletions");
  });

  it.each([
    ["draft", { expectedRevision: 0 }],
    ["submit", { expectedRevision: 1, expectedMappingId: 300, expectedPhaseRevision: 5, confirmed: true }],
    ["edit", { expectedRevision: 2, expectedMappingId: 300, expectedPhaseRevision: 5, confirmed: true }],
  ] as const)("rejects a %s on an Open Phase once a later Phase is the Active one", async (mode, tokens) => {
    const client = { query: vi.fn()
      .mockResolvedValueOnce(planLock)
      .mockResolvedValueOnce({ rows: [{ mapping_id: "300", mentor_user_id: "9", phase_revision: 5, phase_state: "open", ...currentPlan }] })
      // Phase 75, opened later for the same Grade, is the Active Phase.
      .mockResolvedValueOnce({ rows: [{ id: "75" }] }) };
    mockWithTransaction.mockImplementation(async (work) => work(client as never));

    await expect(saveHolisticNotes({
      programId: 1,
      mode,
      studentId: 41,
      phaseId: 73,
      schoolId: 4,
      academicYear: "2026-2027",
      actorUserId: 9,
      answers: [{ questionId: 91, answer: "A late answer" }],
      challengeCategories: ["academic.exam_related", "non_academic.time_management"],
      ...tokens,
    })).resolves.toEqual({ ok: false, status: 422, error: HOLISTIC_PHASE_CLOSED_ERROR });

    // The scope read and the Active-Phase read, then nothing: no Notes read or write.
    expect(client.query).toHaveBeenCalledTimes(3);
    expect(client.query.mock.calls[2][1]).toEqual([7, 3]);
  });

  it.each([
    ["archived", { phase_state: "archived", phase_ever_opened: true }],
    ["undone replacement_draft", { phase_state: "replacement_draft", phase_ever_opened: true }],
  ] as const)("rejects Notes on a %s Phase with the replaced error and currentPhaseId", async (_label, state) => {
    const client = { query: vi.fn()
      .mockResolvedValueOnce(planLock)
      .mockResolvedValueOnce({ rows: [{ mapping_id: "300", mentor_user_id: "9", phase_revision: 5, ...state, ...currentPlan }] })
      .mockResolvedValueOnce({ rows: [{ id: "88" }] }) };
    mockWithTransaction.mockImplementation(async (work) => work(client as never));

    await expect(saveHolisticNotes({
      programId: 1,
      mode: "draft",
      studentId: 41,
      phaseId: 73,
      schoolId: 4,
      academicYear: "2026-2027",
      actorUserId: 9,
      expectedRevision: 0,
      answers: [{ questionId: 91, answer: "Typed during replace" }],
      challengeCategories: [],
    })).resolves.toEqual({
      ok: false, status: 422, error: HOLISTIC_PHASE_REPLACED_ERROR, currentPhaseId: 88,
    });
    expect(client.query).toHaveBeenCalledTimes(3);
  });

  it("hides a never-live Replacement Draft as 404 Not found when saving Notes", async () => {
    const client = { query: vi.fn()
      .mockResolvedValueOnce(planLock)
      .mockResolvedValueOnce({ rows: [{ mapping_id: "300", mentor_user_id: "9", phase_revision: 1, phase_state: "replacement_draft", phase_ever_opened: false, ...currentPlan }] }) };
    mockWithTransaction.mockImplementation(async (work) => work(client as never));

    await expect(saveHolisticNotes({
      programId: 1,
      mode: "draft",
      studentId: 41,
      phaseId: 73,
      schoolId: 4,
      academicYear: "2026-2027",
      actorUserId: 9,
      expectedRevision: 0,
      answers: [{ questionId: 91, answer: "Draft guess" }],
      challengeCategories: [],
    })).resolves.toEqual({ ok: false, status: 404, error: "Not found" });
    expect(client.query).toHaveBeenCalledTimes(2);
  });

  it("creates and freezes the first non-empty draft atomically", async () => {
    const client = { query: vi.fn()
      .mockResolvedValueOnce(planLock)
      .mockResolvedValueOnce({ rows: [{ mapping_id: "300", mentor_user_id: "9", phase_revision: 5, phase_state: "open" , ...currentPlan }] })
      .mockResolvedValueOnce(activePhase73)
      .mockResolvedValueOnce({ rows: [{ id: "91" }, { id: "92" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: "501", revision: 1 }] })
      .mockResolvedValue({ rows: [] }) };
    mockWithTransaction.mockImplementation(async (work) => work(client as never));

    await expect(saveHolisticNotes({
      programId: 1,
      mode: "draft",
      studentId: 41,
      phaseId: 73,
      schoolId: 4,
      academicYear: "2026-2027",
      actorUserId: 9,
      expectedRevision: 0,
      answers: [{ questionId: 91, answer: "A weekly plan" }],
      challengeCategories: [],
    })).resolves.toEqual({ ok: true, changed: true, revision: 1 });
  });

  it("rejects Submit until every configured Question has an answer", async () => {
    const client = { query: vi.fn()
      .mockResolvedValueOnce(planLock)
      .mockResolvedValueOnce({ rows: [{ mapping_id: "300", mentor_user_id: "9", phase_revision: 5, phase_state: "open" , ...currentPlan }] })
      .mockResolvedValueOnce(activePhase73)
      .mockResolvedValueOnce({ rows: [{ id: "91" }, { id: "92" }] })
      .mockResolvedValueOnce({ rows: [{ id: "501", author_user_id: "9", state: "draft", revision: 2 }] }) };
    mockWithTransaction.mockImplementation(async (work) => work(client as never));

    await expect(saveHolisticNotes({
      programId: 1,
      mode: "submit",
      studentId: 41,
      phaseId: 73,
      schoolId: 4,
      academicYear: "2026-2027",
      actorUserId: 9,
      expectedRevision: 2,
      expectedMappingId: 300,
      expectedPhaseRevision: 5,
      confirmed: true,
      answers: [
        { questionId: 91, answer: "A weekly plan" },
        { questionId: 92, answer: "  " },
      ],
      challengeCategories: ["academic.exam_related", "non_academic.no_major_issue"],
    })).resolves.toEqual({ ok: false, status: 422, error: "Answer every Question before submitting" });
  });

  it("submits a complete current draft with optimistic revisions", async () => {
    const client = { query: vi.fn()
      .mockResolvedValueOnce(planLock)
      .mockResolvedValueOnce({ rows: [{ mapping_id: "300", mentor_user_id: "9", phase_revision: 5, phase_state: "open" , ...currentPlan }] })
      .mockResolvedValueOnce(activePhase73)
      .mockResolvedValueOnce({ rows: [{ id: "91" }, { id: "92" }] })
      .mockResolvedValueOnce({ rows: [{ id: "501", author_user_id: "9", state: "draft", revision: 2 }] })
      .mockResolvedValueOnce({ rows: [{ revision: 3 }] })
      .mockResolvedValue({ rows: [] }) };
    mockWithTransaction.mockImplementation(async (work) => work(client as never));

    await expect(saveHolisticNotes({
      programId: 1,
      mode: "submit",
      studentId: 41,
      phaseId: 73,
      schoolId: 4,
      academicYear: "2026-2027",
      actorUserId: 9,
      expectedRevision: 2,
      expectedMappingId: 300,
      expectedPhaseRevision: 5,
      confirmed: true,
      answers: [
        { questionId: 91, answer: "A weekly plan" },
        { questionId: 92, answer: "Ask for feedback" },
      ],
      challengeCategories: ["academic.exam_related", "non_academic.no_major_issue"],
    })).resolves.toEqual({ ok: true, changed: true, revision: 3 });
  });

  it("does not let a replacement Mentor edit another author's submitted Notes", async () => {
    const client = { query: vi.fn()
      .mockResolvedValueOnce(planLock)
      .mockResolvedValueOnce({ rows: [{ mapping_id: "301", mentor_user_id: "10", phase_revision: 5, phase_state: "open" , ...currentPlan }] })
      .mockResolvedValueOnce(activePhase73)
      .mockResolvedValueOnce({ rows: [{ id: "91" }] })
      .mockResolvedValueOnce({ rows: [{ id: "501", author_user_id: "9", state: "submitted", revision: 3 }] }) };
    mockWithTransaction.mockImplementation(async (work) => work(client as never));

    await expect(saveHolisticNotes({
      programId: 1,
      mode: "edit",
      studentId: 41,
      phaseId: 73,
      schoolId: 4,
      academicYear: "2026-2027",
      actorUserId: 10,
      expectedRevision: 3,
      expectedMappingId: 301,
      expectedPhaseRevision: 5,
      confirmed: true,
      answers: [{ questionId: 91, answer: "Changed" }],
      challengeCategories: ["academic.exam_related", "non_academic.no_major_issue"],
    })).resolves.toEqual({ ok: false, status: 403, error: "Forbidden" });
  });

  it("lets a replacement Mentor claim an erased draft without receiving its revision", async () => {
    const client = { query: vi.fn()
      .mockResolvedValueOnce(planLock)
      .mockResolvedValueOnce({ rows: [{ mapping_id: "301", mentor_user_id: "10", phase_revision: 5, phase_state: "open" , ...currentPlan }] })
      .mockResolvedValueOnce(activePhase73)
      .mockResolvedValueOnce({ rows: [{ id: "91" }] })
      .mockResolvedValueOnce({ rows: [{ id: "501", author_user_id: "9", state: "draft", revision: 4, has_content: false }] })
      .mockResolvedValueOnce({ rows: [{ revision: 5 }] })
      .mockResolvedValue({ rows: [] }) };
    mockWithTransaction.mockImplementation(async (work) => work(client as never));

    await expect(saveHolisticNotes({
      programId: 1,
      mode: "draft",
      studentId: 41,
      phaseId: 73,
      schoolId: 4,
      academicYear: "2026-2027",
      actorUserId: 10,
      expectedRevision: 0,
      answers: [{ questionId: 91, answer: "A fresh start" }],
      challengeCategories: [],
    })).resolves.toEqual({ ok: true, changed: true, revision: 5 });
    const update = client.query.mock.calls.find(([sql]) =>
      String(sql).includes("UPDATE holistic_mentorship_post_session_notes")
    );
    expect(update?.[1]).toEqual(["501", 4, "draft", 10]);
  });

  it("lets the same Mentor continue an empty draft at its current revision", async () => {
    const client = { query: vi.fn()
      .mockResolvedValueOnce(planLock)
      .mockResolvedValueOnce({ rows: [{ mapping_id: "300", mentor_user_id: "9", phase_revision: 5, phase_state: "open" , ...currentPlan }] })
      .mockResolvedValueOnce(activePhase73)
      .mockResolvedValueOnce({ rows: [{ id: "91" }] })
      .mockResolvedValueOnce({ rows: [{ id: "501", author_user_id: "9", state: "draft", revision: 2, has_content: false }] })
      .mockResolvedValueOnce({ rows: [{ revision: 3 }] })
      .mockResolvedValue({ rows: [] }) };
    mockWithTransaction.mockImplementation(async (work) => work(client as never));

    await expect(saveHolisticNotes({
      programId: 1,
      mode: "draft",
      studentId: 41,
      phaseId: 73,
      schoolId: 4,
      academicYear: "2026-2027",
      actorUserId: 9,
      expectedRevision: 2,
      answers: [{ questionId: 91, answer: "A weekly plan" }],
      challengeCategories: [],
    })).resolves.toEqual({ ok: true, changed: true, revision: 3 });
    const update = client.query.mock.calls.find(([sql]) =>
      String(sql).includes("UPDATE holistic_mentorship_post_session_notes")
    );
    expect(update?.[1]).toEqual(["501", 2, "draft", 9]);
  });

  it("corrects the author's submitted Notes without another Submit", async () => {
    const client = { query: vi.fn()
      .mockResolvedValueOnce(planLock)
      .mockResolvedValueOnce({ rows: [{ mapping_id: "300", mentor_user_id: "9", phase_revision: 5, phase_state: "open" , ...currentPlan }] })
      .mockResolvedValueOnce(activePhase73)
      .mockResolvedValueOnce({ rows: [{ id: "91" }] })
      .mockResolvedValueOnce({ rows: [{ id: "501", author_user_id: "9", state: "submitted", revision: 3 }] })
      .mockResolvedValueOnce({ rows: [{ revision: 4 }] })
      .mockResolvedValue({ rows: [] }) };
    mockWithTransaction.mockImplementation(async (work) => work(client as never));

    await expect(saveHolisticNotes({
      programId: 1,
      mode: "edit",
      studentId: 41,
      phaseId: 73,
      schoolId: 4,
      academicYear: "2026-2027",
      actorUserId: 9,
      expectedRevision: 3,
      expectedMappingId: 300,
      expectedPhaseRevision: 5,
      confirmed: true,
      answers: [{ questionId: 91, answer: "Corrected answer" }],
      challengeCategories: ["academic.exam_related", "non_academic.no_major_issue"],
    })).resolves.toEqual({ ok: true, changed: true, revision: 4 });
  });

  it("creates and freezes a Categories-only first draft", async () => {
    const client = { query: vi.fn()
      .mockResolvedValueOnce(planLock)
      .mockResolvedValueOnce({ rows: [{ mapping_id: "300", mentor_user_id: "9", phase_revision: 5, phase_state: "open" , ...currentPlan }] })
      .mockResolvedValueOnce(activePhase73)
      .mockResolvedValueOnce({ rows: [{ id: "91" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: "501", revision: 1 }] })
      .mockResolvedValue({ rows: [] }) };
    mockWithTransaction.mockImplementation(async (work) => work(client as never));

    await expect(saveHolisticNotes({
      programId: 1,
      mode: "draft",
      studentId: 41,
      phaseId: 73,
      schoolId: 4,
      academicYear: "2026-2027",
      actorUserId: 9,
      expectedRevision: 0,
      answers: [{ questionId: 91, answer: "  " }],
      challengeCategories: ["non_academic.financial"],
    })).resolves.toEqual({ ok: true, changed: true, revision: 1 });
  });

  it("rejects an invalid draft Category set before opening a transaction", async () => {
    const draft = (challengeCategories: string[]) => saveHolisticNotes({
      programId: 1,
      mode: "draft",
      studentId: 41,
      phaseId: 73,
      schoolId: 4,
      academicYear: "2026-2027",
      actorUserId: 9,
      expectedRevision: 0,
      answers: [],
      challengeCategories,
    });

    await expect(draft(["academic.retired"])).resolves.toEqual({
      ok: false, status: 422, error: "Unknown Challenge Category",
    });
    await expect(draft(["academic.other", "academic.other"])).resolves.toEqual({
      ok: false, status: 422, error: "Unknown Challenge Category",
    });
    await expect(draft(["academic.no_major_issue", "academic.other"])).resolves.toEqual({
      ok: false, status: 422, error: "Choose either No major issue reported or other Challenge Categories",
    });
    expect(mockWithTransaction).not.toHaveBeenCalled();
  });

  it("stores the trimmed draft Category codes", async () => {
    const client = { query: vi.fn()
      .mockResolvedValueOnce(planLock)
      .mockResolvedValueOnce({ rows: [{ mapping_id: "300", mentor_user_id: "9", phase_revision: 5, phase_state: "open" , ...currentPlan }] })
      .mockResolvedValueOnce(activePhase73)
      .mockResolvedValueOnce({ rows: [{ id: "91" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: "501", revision: 1 }] })
      .mockResolvedValue({ rows: [] }) };
    mockWithTransaction.mockImplementation(async (work) => work(client as never));

    await saveHolisticNotes({
      programId: 1,
      mode: "draft",
      studentId: 41,
      phaseId: 73,
      schoolId: 4,
      academicYear: "2026-2027",
      actorUserId: 9,
      expectedRevision: 0,
      answers: [],
      challengeCategories: [" non_academic.financial "],
    });

    const insert = client.query.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO holistic_mentorship_post_session_note_challenges"));
    expect(insert?.[1]).toEqual([501, ["non_academic.financial"]]);
  });

  it("does not let a replacement Mentor claim a draft that still holds Categories", async () => {
    const client = { query: vi.fn()
      .mockResolvedValueOnce(planLock)
      .mockResolvedValueOnce({ rows: [{ mapping_id: "301", mentor_user_id: "10", phase_revision: 5, phase_state: "open" , ...currentPlan }] })
      .mockResolvedValueOnce(activePhase73)
      .mockResolvedValueOnce({ rows: [{ id: "91" }] })
      .mockResolvedValueOnce({ rows: [{ id: "501", author_user_id: "9", state: "draft", revision: 4, has_content: true }] }) };
    mockWithTransaction.mockImplementation(async (work) => work(client as never));

    await expect(saveHolisticNotes({
      programId: 1,
      mode: "draft",
      studentId: 41,
      phaseId: 73,
      schoolId: 4,
      academicYear: "2026-2027",
      actorUserId: 10,
      expectedRevision: 0,
      answers: [{ questionId: 91, answer: "A fresh start" }],
      challengeCategories: [],
    })).resolves.toEqual({
      ok: false,
      status: 409,
      error: "Notes changed; reload the latest version",
      currentRevision: 4,
    });
  });

  describe("final Challenge Category checks", () => {
    const finalWrite = (
      overrides: Partial<Parameters<typeof saveHolisticNotes>[0]>,
      existingState = overrides.mode === "edit" ? "submitted" : "draft",
    ) => {
      const client = { query: vi.fn()
        .mockResolvedValueOnce(planLock)
        .mockResolvedValueOnce({ rows: [{ mapping_id: "300", mentor_user_id: "9", phase_revision: 5, phase_state: "open" , ...currentPlan }] })
        .mockResolvedValueOnce(activePhase73)
        .mockResolvedValueOnce({ rows: [{ id: "91" }] })
        .mockResolvedValueOnce({ rows: [{ id: "501", author_user_id: "9", state: existingState, revision: 2, has_content: true }] }) };
      mockWithTransaction.mockImplementation(async (work) => work(client as never));
      return saveHolisticNotes({
        programId: 1,
        mode: "submit",
        studentId: 41,
        phaseId: 73,
        schoolId: 4,
        academicYear: "2026-2027",
        actorUserId: 9,
        expectedRevision: 2,
        expectedMappingId: 300,
        expectedPhaseRevision: 5,
        confirmed: true,
        answers: [{ questionId: 91, answer: "A weekly plan" }],
        challengeCategories: ["academic.exam_related"],
        ...overrides,
      });
    };

    it.each(["submit", "edit"] as const)("rejects %s without a Category in each group", async (mode) => {
      await expect(finalWrite({ mode })).resolves.toEqual({
        ok: false,
        status: 422,
        error: "Choose at least one Academic and one Non-academic Challenge Category",
      });
    });

    it("rejects a blank answer before a missing Category group", async () => {
      await expect(finalWrite({ answers: [{ questionId: 91, answer: " " }] })).resolves.toEqual({
        ok: false, status: 422, error: "Answer every Question before submitting",
      });
    });

    it("rejects a stale Mapping before a missing Category group", async () => {
      await expect(finalWrite({ expectedMappingId: 299 })).resolves.toMatchObject({
        ok: false, status: 409, error: "Mapping or Phase changed; reload before saving",
      });
    });

    it("rejects Submit of already submitted Notes before a missing Category group", async () => {
      await expect(finalWrite({ challengeCategories: [] }, "submitted")).resolves.toEqual({
        ok: false, status: 422, error: "Save a draft before submitting",
      });
    });
  });

  it("returns the safe current revision without replacing a stale draft", async () => {
    const client = { query: vi.fn()
      .mockResolvedValueOnce(planLock)
      .mockResolvedValueOnce({ rows: [{ mapping_id: "300", mentor_user_id: "9", phase_revision: 5, phase_state: "open" , ...currentPlan }] })
      .mockResolvedValueOnce(activePhase73)
      .mockResolvedValueOnce({ rows: [{ id: "91" }] })
      .mockResolvedValueOnce({ rows: [{ id: "501", author_user_id: "9", state: "draft", revision: 3 }] }) };
    mockWithTransaction.mockImplementation(async (work) => work(client as never));

    await expect(saveHolisticNotes({
      programId: 1,
      mode: "draft",
      studentId: 41,
      phaseId: 73,
      schoolId: 4,
      academicYear: "2026-2027",
      actorUserId: 9,
      expectedRevision: 2,
      answers: [{ questionId: 91, answer: "Stale answer" }],
      challengeCategories: [],
    })).resolves.toEqual({
      ok: false,
      status: 409,
      error: "Notes changed; reload the latest version",
      currentRevision: 3,
    });
    expect(client.query).toHaveBeenCalledTimes(5);
  });

  it("returns 409 when concurrent first drafts race on the logical Notes set", async () => {
    mockWithTransaction.mockRejectedValueOnce(Object.assign(new Error("duplicate"), { code: "23505" }));
    mockQuery.mockResolvedValueOnce([{ revision: 1 }]);

    await expect(saveHolisticNotes({
      programId: 1,
      mode: "draft",
      studentId: 41,
      phaseId: 73,
      schoolId: 4,
      academicYear: "2026-2027",
      actorUserId: 9,
      expectedRevision: 0,
      answers: [{ questionId: 91, answer: "First writer" }],
      challengeCategories: [],
    })).resolves.toEqual({
      ok: false,
      status: 409,
      error: "Notes changed; reload the latest version",
      currentRevision: 1,
    });
  });
});
