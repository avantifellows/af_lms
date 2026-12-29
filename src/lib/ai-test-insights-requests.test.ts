import { beforeEach, describe, expect, it, vi } from "vitest";

// The Insight Request module's reads (#560) with the Postgres boundary
// stubbed: each read asks for one Student's rows and returns the one view
// shape. Creating a request is covered through the create route's tests.
const { mockQuery, mockClientQuery, mockWithTransaction, mockDeliverySettings, mockDeliver } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockClientQuery: vi.fn(),
  mockWithTransaction: vi.fn(),
  mockDeliverySettings: vi.fn(),
  mockDeliver: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ query: mockQuery, withTransaction: mockWithTransaction }));
vi.mock("@/lib/ai-test-insights-delivery", () => ({
  aiTestInsightsDeliverySettings: mockDeliverySettings,
  deliverInsightRequest: mockDeliver,
}));

import { createRequest, insightRequestAsShown, latestRequest, requestByKey } from "./ai-test-insights-requests";

const ROW = {
  request_key: "key-1",
  state: "completed",
  outcome_code: null,
  selected_test_ids: ["T9", "T4"],
  requested_at: "2026-11-27T05:30:00Z",
  requested_by_name: "Asha Teacher",
  finished_at: "2026-11-27T05:34:10Z",
  read_at: "2026-11-27T06:00:00Z",
};

const VIEW = {
  requestKey: "key-1",
  state: "completed",
  outcomeCode: null,
  selectedTestIds: ["T9", "T4"],
  requestedAt: "2026-11-27T05:30:00Z",
  requestedByName: "Asha Teacher",
  finishedAt: "2026-11-27T05:34:10Z",
};

beforeEach(() => {
  vi.resetAllMocks();
});

describe("latestRequest", () => {
  it("returns the Student's newest request in the view shape", async () => {
    mockQuery.mockResolvedValue([ROW]);

    expect(await latestRequest(1001)).toEqual(VIEW);
    const [sql, params] = mockQuery.mock.calls[0];
    expect(params).toEqual([1001]);
    expect(sql).toMatch(/ORDER BY r\.requested_at DESC, r\.id DESC\s+LIMIT 1/);
  });

  it("returns null when the Student has no request", async () => {
    mockQuery.mockResolvedValue([]);

    expect(await latestRequest(1001)).toBeNull();
  });
});

describe("requestByKey", () => {
  it("looks the key up within the Student's own requests", async () => {
    mockQuery.mockResolvedValue([ROW]);

    expect(await requestByKey(1001, "key-1")).toEqual(VIEW);
    expect(mockQuery.mock.calls[0][1]).toEqual([1001, "key-1"]);
  });

  it("returns null for a key that is not that Student's", async () => {
    mockQuery.mockResolvedValue([]);

    expect(await requestByKey(1001, "someone-elses")).toBeNull();
  });
});

describe("insightRequestAsShown, the stall rule", () => {
  // The test's own UTC clock: the request was made at 05:30:00Z.
  const made = { ...VIEW, state: "queued" as const, finishedAt: null, requestedAt: "2026-11-27T05:30:00Z" };

  it.each(["queued", "running"] as const)("keeps a %s request in progress one second under 20 minutes", (state) => {
    expect(insightRequestAsShown({ ...made, state }, new Date("2026-11-27T05:49:59Z"))).toEqual({ ...made, state });
  });

  it.each(["queued", "running"] as const)("reads a %s request failed with timed_out at exactly 20 minutes", (state) => {
    expect(insightRequestAsShown({ ...made, state }, new Date("2026-11-27T05:50:00Z"))).toEqual({
      ...made,
      state: "failed",
      outcomeCode: "timed_out",
    });
  });

  it("reads a request made hours ago failed with timed_out", () => {
    expect(insightRequestAsShown({ ...made, state: "running" }, new Date("2026-11-27T09:00:00Z"))).toMatchObject({
      state: "failed",
      outcomeCode: "timed_out",
    });
  });

  it.each([
    ["completed", null],
    ["no_data", "missing_category_for_cutoff"],
    ["failed", "interrupted"],
  ] as const)("never changes a %s request", (state, outcomeCode) => {
    const ended = { ...made, state, outcomeCode, finishedAt: "2026-11-27T05:58:00Z" };

    expect(insightRequestAsShown(ended, new Date("2026-11-27T09:00:00Z"))).toEqual(ended);
  });
});

describe("every read applies the stall rule against the database's UTC clock", () => {
  it("reads a queued request made 20 minutes before the database's now as failed with timed_out", async () => {
    mockQuery.mockResolvedValue([{ ...ROW, state: "queued", finished_at: null, read_at: "2026-11-27T05:50:00Z" }]);

    expect(await latestRequest(1001)).toEqual({ ...VIEW, state: "failed", outcomeCode: "timed_out", finishedAt: null });
    expect(mockQuery.mock.calls[0][0]).toContain("(now() AT TIME ZONE 'UTC')");
  });

  it("reads a running request made under 20 minutes before the database's now as running", async () => {
    mockQuery.mockResolvedValue([{ ...ROW, state: "running", finished_at: null, read_at: "2026-11-27T05:49:59Z" }]);

    expect(await requestByKey(1001, "key-1")).toEqual({ ...VIEW, state: "running", finishedAt: null });
  });

  it("reads the clock rounded to the second, as requested_at (timestamp(0)) is stored", async () => {
    // A request read in the second it was made is 0 seconds old, never -1, so
    // one back-dated by exactly 20 minutes reads as stalled at once.
    mockQuery.mockResolvedValue([]);

    await latestRequest(1001);

    expect(mockQuery.mock.calls[0][0]).toContain("(now() AT TIME ZONE 'UTC')::timestamp(0)");
  });

  it("asks only for the view, never changing the row", async () => {
    mockQuery.mockResolvedValue([{ ...ROW, state: "queued", finished_at: null, read_at: "2026-11-27T07:00:00Z" }]);

    await latestRequest(1001);
    await requestByKey(1001, "key-1");

    for (const [sql] of mockQuery.mock.calls) expect(sql).not.toMatch(/UPDATE|INSERT/);
  });
});

describe("createRequest with source = blended_learning", () => {
  const TARGET = { studentId: 501, schoolId: 14, programId: 80 };
  const DELIVERY = {
    enqueueUrl: "https://guide.example/enqueue",
    enqueueSecret: "secret",
    wakeUrl: "https://wake.example",
    environment: "staging" as const,
  };

  beforeEach(() => {
    mockWithTransaction.mockImplementation(async (fn: (client: { query: typeof mockClientQuery }) => Promise<unknown>) =>
      fn({ query: mockClientQuery }),
    );
    mockDeliverySettings.mockReturnValue(DELIVERY);
    mockDeliver.mockResolvedValue("accepted");
  });

  it("writes source = blended_learning and custom notesSnapshotSql with minimal target", async () => {
    mockQuery
      .mockResolvedValueOnce([]) // inProgressRequest
      .mockResolvedValueOnce([]) // completedRequestOfTests (unlinked blended)
      .mockResolvedValueOnce([{ ...ROW, state: "queued", finished_at: null }]); // the row after delivery
    mockClientQuery
      .mockResolvedValueOnce({ rows: [] }) // close stalled
      .mockResolvedValueOnce({ rows: [{ ...ROW, state: "queued", finished_at: null }] }); // INSERT

    const customSnapshot = (studentParam: string, yearParam: string) =>
      `(SELECT '[]'::jsonb WHERE ${studentParam} > 0 AND ${yearParam} <> '')`;

    const result = await createRequest({
      student: TARGET,
      actorUserId: 9001,
      selectedTestIds: ["T9", "T4"],
      source: "blended_learning",
      notesSnapshotSql: customSnapshot,
    });

    expect(result.outcome).toBe("created");
    const [existingSql] = mockQuery.mock.calls[1];
    expect(existingSql).toContain("r.source = 'blended_learning'");
    expect(existingSql).toContain("NOT EXISTS");
    expect(existingSql).toContain("blended_learning_conversations");

    const [insertSql, insertParams] = mockClientQuery.mock.calls[1];
    expect(insertSql).toContain(", source)");
    expect(insertSql).toContain("'blended_learning'");
    expect(insertSql).toContain("SELECT '[]'::jsonb WHERE $2 > 0 AND $5 <> ''");
    expect(insertSql).not.toContain("ai_test_insight_sessions");
    expect(insertParams.slice(1)).toEqual([501, 14, 80, "2026-2027", 9001, '["T9","T4"]']);
  });

  it("defaults notes_snapshot to [] (never physical Session Notes) when notesSnapshotSql is omitted for blended_learning", async () => {
    mockQuery
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ ...ROW, state: "queued", finished_at: null }]);
    mockClientQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ ...ROW, state: "queued", finished_at: null }] });

    await createRequest({
      student: TARGET,
      actorUserId: 9001,
      selectedTestIds: ["T9"],
      source: "blended_learning",
    });

    const [insertSql] = mockClientQuery.mock.calls[1];
    expect(insertSql).toContain("'[]'::jsonb");
    expect(insertSql).not.toContain("ai_test_insight_sessions");
  });

  it("writes NULL school_id for blended_learning when schoolId is null", async () => {
    mockQuery
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ ...ROW, state: "queued", finished_at: null }]);
    mockClientQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ ...ROW, state: "queued", finished_at: null }] });

    const result = await createRequest({
      student: { studentId: 501, schoolId: null, programId: 80 },
      actorUserId: 9001,
      selectedTestIds: ["T9"],
      source: "blended_learning",
    });

    expect(result.outcome).toBe("created");
    expect(mockClientQuery.mock.calls[1][1][2]).toBeNull();
  });

  it("returns other_source_running without exposing the physical-centre request when one is active", async () => {
    mockQuery.mockResolvedValueOnce([
      {
        ...ROW,
        state: "running",
        finished_at: null,
        requested_at: "2026-11-27T05:30:00Z",
        read_at: "2026-11-27T05:32:00Z",
        source: "ai_test_insights",
      },
    ]);

    const result = await createRequest({
      student: TARGET,
      actorUserId: 9001,
      selectedTestIds: ["T9"],
      source: "blended_learning",
    });

    expect(result).toEqual({ outcome: "other_source_running" });
    expect(mockClientQuery).not.toHaveBeenCalled();
  });

  it("returns already_running with the request when a Blended Learning run is already active", async () => {
    mockQuery.mockResolvedValueOnce([
      {
        ...ROW,
        state: "running",
        finished_at: null,
        requested_at: "2026-11-27T05:30:00Z",
        read_at: "2026-11-27T05:32:00Z",
        source: "blended_learning",
      },
    ]);

    const result = await createRequest({
      student: TARGET,
      actorUserId: 9001,
      selectedTestIds: ["T9"],
      source: "blended_learning",
    });

    expect(result).toEqual({
      outcome: "already_running",
      request: { ...VIEW, state: "running", finishedAt: null },
    });
  });

  it("returns other_source_running when a racing INSERT loses to a physical-centre run", async () => {
    mockQuery
      .mockResolvedValueOnce([]) // initial inProgress
      .mockResolvedValueOnce([]) // existing completed
      .mockResolvedValueOnce([
        {
          ...ROW,
          state: "queued",
          finished_at: null,
          requested_at: "2026-11-27T05:30:00Z",
          read_at: "2026-11-27T05:31:00Z",
          source: "ai_test_insights",
        },
      ]);
    mockClientQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockRejectedValueOnce(Object.assign(new Error("dup"), { code: "23505", constraint: "ati_requests_active_student_unique" }));

    const result = await createRequest({
      student: TARGET,
      actorUserId: 9001,
      selectedTestIds: ["T9"],
      source: "blended_learning",
    });

    expect(result).toEqual({ outcome: "other_source_running" });
  });
});

describe("Blended Learning requests in the physical-centre tab", () => {
  it("are left out of its latest request and its request by key", async () => {
    mockQuery.mockResolvedValue([]);
    await latestRequest(1001);
    await requestByKey(1001, "key-1");
    for (const [sql] of mockQuery.mock.calls) {
      expect(sql).toContain("COALESCE(to_jsonb(r)->>'source', 'ai_test_insights') = 'ai_test_insights'");
    }
  });
});
