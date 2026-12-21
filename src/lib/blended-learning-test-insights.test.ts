import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockQuery, mockCreateRequest } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockCreateRequest: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ query: mockQuery }));
vi.mock("@/lib/ai-test-insights-requests", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai-test-insights-requests")>()),
  createRequest: mockCreateRequest,
}));

import {
  blendedNotesCopySql,
  canViewBlendedTestInsightRequest,
  createBlendedTestInsightRequest,
  loadBlendedLogTestInsight,
  readBlendedStudentUserId,
  readBlendedTestInsightRequestByKey,
  resolveBlendedInsightTarget,
} from "./blended-learning-test-insights";

const ROW = {
  request_key: "bl-req-1",
  state: "completed",
  outcome_code: null,
  selected_test_ids: ["T9", "T4"],
  requested_at: "2026-12-16T05:30:00Z",
  requested_by_name: "Faizan Mentor",
  finished_at: "2026-12-16T05:33:00Z",
  read_at: "2026-12-16T05:35:00Z",
};

const VIEW = {
  requestKey: "bl-req-1",
  state: "completed",
  outcomeCode: null,
  selectedTestIds: ["T9", "T4"],
  requestedAt: "2026-12-16T05:30:00Z",
  requestedByName: "Faizan Mentor",
  finishedAt: "2026-12-16T05:33:00Z",
};

function pg42703() {
  return Object.assign(new Error("column does not exist"), { code: "42703" });
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("blendedNotesCopySql", () => {
  it("snapshots newest 5 current-year Conversations with the exact 4-key contract and own Action Items only", () => {
    const sql = blendedNotesCopySql("$2", "$5");

    expect(sql).toContain("'session_date', to_char(c.occurred_on, 'YYYY-MM-DD')");
    expect(sql).toContain("'areas_of_concern', NULL::text");
    expect(sql).toContain("'immediate_actions', c.immediate_actions");
    expect(sql).toContain("'other_notes', c.summary");
    expect(sql).toContain("'[]'::jsonb");
    expect(sql).toContain("FROM blended_learning_conversations conv");
    expect(sql).toContain("conv.student_id = $2");
    expect(sql).toContain("conv.kind = 'conversation'");
    expect(sql).toContain("conv.academic_year = $5");
    expect(sql).toContain("ORDER BY conv.occurred_on DESC, conv.id DESC");
    expect(sql).toContain("LIMIT 5");
    expect(sql).toContain("FROM blended_learning_action_items ai");
    expect(sql).toContain("WHERE ai.conversation_id = conv.id");
    expect(sql).toContain("WHEN 'student' THEN 'Student'");
    expect(sql).toContain("WHEN 'mentor' THEN 'Mentor'");
    expect(sql).toContain("WHEN 'parent' THEN 'Parent'");
    expect(sql).toContain("|| ': ' || ai.text || ' (' || ai.status || ')'");
    expect(sql).toContain("chr(10)");

    // Must never read restricted or unrelated fields.
    for (const forbidden of [
      "notes_html",
      "transcript",
      "call_recording",
      "photo",
      "flag",
      "screener",
      "from_profile_doc",
      "common_action_item",
      "ai_test_insight_sessions",
    ]) {
      expect(sql).not.toContain(forbidden);
    }
  });
});

describe("readBlendedStudentUserId", () => {
  it("returns the numeric user_id or null when absent", async () => {
    mockQuery.mockResolvedValueOnce([{ user_id: "8801" }]);
    expect(await readBlendedStudentUserId(501)).toBe(8801);
    expect(mockQuery).toHaveBeenCalledWith(expect.stringContaining("FROM student"), [501]);

    mockQuery.mockResolvedValueOnce([]);
    expect(await readBlendedStudentUserId(501)).toBeNull();
  });
});

describe("resolveBlendedInsightTarget", () => {
  it("resolves program_id from current batch (program.is_current) and school_id from newest current school", async () => {
    mockQuery.mockResolvedValueOnce([{ program_id: "80", school_id: "14" }]);

    expect(await resolveBlendedInsightTarget(501)).toEqual({
      ok: true,
      target: { studentId: 501, programId: 80, schoolId: 14 },
    });
    const [sql, params] = mockQuery.mock.calls[0];
    expect(params).toEqual([501, "2026-2027"]);
    expect(sql).toContain("er.group_type = 'batch'");
    expect(sql).toContain("p.is_current IS TRUE");
    expect(sql).toContain("er.group_type = 'school'");
  });

  it("returns not_found when the Student row does not exist", async () => {
    mockQuery.mockResolvedValueOnce([]);
    expect(await resolveBlendedInsightTarget(501)).toEqual({ ok: false, code: "not_found" });
  });

  it("returns no_current_program when the Student has no current batch in an active Program", async () => {
    mockQuery.mockResolvedValueOnce([{ program_id: null, school_id: "14" }]);
    expect(await resolveBlendedInsightTarget(501)).toEqual({
      ok: false,
      code: "no_current_program",
      error: expect.stringContaining("current batch"),
    });
  });

  it("resolves schoolId as null when the Student has no current School enrolment (never blocks)", async () => {
    mockQuery.mockResolvedValueOnce([{ program_id: "80", school_id: null }]);
    expect(await resolveBlendedInsightTarget(501)).toEqual({
      ok: true,
      target: { studentId: 501, programId: 80, schoolId: null },
    });
  });
});

describe("createBlendedTestInsightRequest", () => {
  it("passes source blended_learning and blendedNotesCopySql to createRequest", async () => {
    mockQuery.mockResolvedValueOnce([{ program_id: "80", school_id: "14" }]);
    mockCreateRequest.mockResolvedValueOnce({ outcome: "created", request: VIEW });

    const res = await createBlendedTestInsightRequest({
      studentId: 501,
      actorUserId: 9001,
      selectedTestIds: ["T9", "T4"],
      generateAgain: false,
    });

    expect(res).toEqual({ outcome: "created", request: VIEW });
    expect(mockCreateRequest).toHaveBeenCalledWith({
      student: { studentId: 501, programId: 80, schoolId: 14 },
      actorUserId: 9001,
      selectedTestIds: ["T9", "T4"],
      generateAgain: false,
      source: "blended_learning",
      notesSnapshotSql: blendedNotesCopySql,
    });
  });

  it("proceeds with schoolId: null when the Student has no current School enrolment", async () => {
    mockQuery.mockResolvedValueOnce([{ program_id: "80", school_id: null }]);
    mockCreateRequest.mockResolvedValueOnce({ outcome: "created", request: VIEW });

    const res = await createBlendedTestInsightRequest({
      studentId: 501,
      actorUserId: 9001,
      selectedTestIds: ["T9"],
      generateAgain: false,
    });

    expect(res).toEqual({ outcome: "created", request: VIEW });
    expect(mockCreateRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        student: { studentId: 501, programId: 80, schoolId: null },
        source: "blended_learning",
      }),
    );
  });

  it("returns schema_unavailable on Postgres 42703", async () => {
    mockQuery.mockResolvedValueOnce([{ program_id: "80", school_id: "14" }]);
    mockCreateRequest.mockRejectedValueOnce(pg42703());

    expect(
      await createBlendedTestInsightRequest({
        studentId: 501,
        actorUserId: 9001,
        selectedTestIds: ["T9"],
        generateAgain: false,
      }),
    ).toEqual({ outcome: "schema_unavailable" });
  });
});

describe("readBlendedTestInsightRequestByKey", () => {
  it("scopes lookup to student_id, request_key and source = blended_learning", async () => {
    mockQuery.mockResolvedValueOnce([ROW]);

    expect(await readBlendedTestInsightRequestByKey(501, "bl-req-1")).toEqual(VIEW);
    const [sql, params] = mockQuery.mock.calls[0];
    expect(params).toEqual([501, "bl-req-1"]);
    expect(sql).toContain("r.source = 'blended_learning'");
  });

  it("returns null on Postgres 42703", async () => {
    mockQuery.mockRejectedValueOnce(pg42703());
    expect(await readBlendedTestInsightRequestByKey(501, "bl-req-1")).toBeNull();
  });
});

describe("canViewBlendedTestInsightRequest", () => {
  it("requires source = blended_learning and a Conversation link when allowUnlinked is false", async () => {
    mockQuery.mockResolvedValueOnce([{ found: 1 }]);
    expect(await canViewBlendedTestInsightRequest(501, "bl-req-1", { allowUnlinked: false })).toBe(true);
    const [sql, params] = mockQuery.mock.calls[0];
    expect(params).toEqual([501, "bl-req-1"]);
    expect(sql).toContain("r.source = 'blended_learning'");
    expect(sql).toContain("blended_learning_conversations");
  });

  it("allows unlinked blended_learning requests when allowUnlinked is true", async () => {
    mockQuery.mockResolvedValueOnce([{ found: 1 }]);
    expect(await canViewBlendedTestInsightRequest(501, "bl-req-1", { allowUnlinked: true })).toBe(true);
    const [sql] = mockQuery.mock.calls[0];
    expect(sql).toContain("r.source = 'blended_learning'");
    expect(sql).not.toContain("blended_learning_conversations");
  });

  it("returns false on Postgres 42703", async () => {
    mockQuery.mockRejectedValueOnce(pg42703());
    expect(await canViewBlendedTestInsightRequest(501, "bl-req-1", { allowUnlinked: true })).toBe(false);
  });
});

describe("loadBlendedLogTestInsight", () => {
  const PREV_ROW = {
    ...ROW,
    request_key: "bl-req-prev",
    requested_at: "2026-12-16T04:00:00Z",
    finished_at: "2026-12-16T04:04:00Z",
  };
  const PREV_VIEW = {
    ...VIEW,
    requestKey: "bl-req-prev",
    requestedAt: "2026-12-16T04:00:00Z",
    finishedAt: "2026-12-16T04:04:00Z",
  };

  it("returns null request and previous when the Student has no Blended Learning Test Insight", async () => {
    mockQuery.mockResolvedValueOnce([]);
    expect(await loadBlendedLogTestInsight(501)).toEqual({ available: true, request: null, previous: null });
    expect(mockQuery.mock.calls[0][0]).toContain("r.source = 'blended_learning'");
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("returns an in-progress non-stalled queued/running request along with any previous unused completed insight", async () => {
    mockQuery
      .mockResolvedValueOnce([
        { ...ROW, state: "running", finished_at: null, after_latest_conversation: true },
      ])
      .mockResolvedValueOnce([PREV_ROW]);

    expect(await loadBlendedLogTestInsight(501)).toEqual({
      available: true,
      request: { ...VIEW, state: "running", finishedAt: null },
      previous: PREV_VIEW,
    });
    const [prevSql] = mockQuery.mock.calls[1];
    expect(prevSql).toContain("r.state = 'completed'");
    expect(prevSql).toContain("r.source = 'blended_learning'");
    expect(prevSql).toContain("NOT EXISTS");
    expect(prevSql).toContain("MAX(c.inserted_at)");
  });

  it("returns the newest completed request when it is still usable, and nothing when it is saved with a Conversation", async () => {
    mockQuery.mockResolvedValueOnce([{ ...ROW, after_latest_conversation: true }]).mockResolvedValueOnce([ROW]);
    expect(await loadBlendedLogTestInsight(501)).toEqual({ available: true, request: VIEW, previous: null });

    mockQuery.mockResolvedValueOnce([{ ...ROW, after_latest_conversation: true }]).mockResolvedValueOnce([]);
    expect(await loadBlendedLogTestInsight(501)).toEqual({ available: true, request: null, previous: null });
  });

  it("never offers a completed request made before the latest saved Conversation", async () => {
    mockQuery.mockResolvedValueOnce([{ ...ROW, after_latest_conversation: false }]);
    expect(await loadBlendedLogTestInsight(501)).toEqual({ available: true, request: null, previous: null });
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("returns a failed, no_data, or stalled request with its previous unused completed insight when after latest Conversation", async () => {
    // Stalled running request (>= 20 min old) after latest Conversation -> shown as failed/timed_out + previous.
    mockQuery
      .mockResolvedValueOnce([
        {
          ...ROW,
          state: "running",
          finished_at: null,
          requested_at: "2026-12-16T05:00:00Z",
          read_at: "2026-12-16T05:25:00Z",
          after_latest_conversation: true,
        },
      ])
      .mockResolvedValueOnce([PREV_ROW]);
    expect(await loadBlendedLogTestInsight(501)).toEqual({
      available: true,
      request: {
        ...VIEW,
        state: "failed",
        outcomeCode: "timed_out",
        requestedAt: "2026-12-16T05:00:00Z",
        finishedAt: null,
      },
      previous: PREV_VIEW,
    });

    // Older failure from before the latest saved Conversation -> hidden (no second query).
    mockQuery.mockResolvedValueOnce([
      {
        ...ROW,
        state: "no_data",
        outcome_code: "unsupported_stream",
        after_latest_conversation: false,
      },
    ]);
    expect(await loadBlendedLogTestInsight(501)).toEqual({ available: true, request: null, previous: null });
    expect(mockQuery).toHaveBeenCalledTimes(3);
  });

  it("returns available: false on Postgres 42703 so the Log page hides the card before migration", async () => {
    mockQuery.mockRejectedValueOnce(pg42703());
    expect(await loadBlendedLogTestInsight(501)).toEqual({ available: false });
  });
});
