import { beforeEach, describe, expect, it, vi } from "vitest";
import { jsonRequest, routeParams } from "@/app/api/__test-utils__/api-test-helpers";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/db", () => ({ query: vi.fn(), withTransaction: vi.fn() }));
vi.mock("@/lib/blended-learning-access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/blended-learning-access")>()),
  getBlendedLearningAccess: vi.fn(),
}));
vi.mock("@/lib/ai-test-insights-delivery", () => ({
  aiTestInsightsDeliverySettings: vi.fn(),
  deliverInsightRequest: vi.fn(),
}));

import { aiTestInsightsDeliverySettings, deliverInsightRequest } from "@/lib/ai-test-insights-delivery";
import type { BlendedLearningAccess } from "@/lib/blended-learning-access";
import {
  ADMIN,
  MENTOR,
  READ_ONLY_ADMIN,
  SUPERVISOR,
  mockBlendedDb,
  pgError,
  rows,
  signedInAs,
} from "@/app/api/blended-learning/test-db";
import { GET, POST } from "./route";

const READ_ONLY_MENTOR: BlendedLearningAccess = { ...MENTOR, readOnly: true };
const LMS_ADMIN: BlendedLearningAccess = { ...ADMIN, role: "admin" };
const UNLINKED_MENTOR: BlendedLearningAccess = { ...MENTOR, mentorUserId: null };

const REQUEST_ROW = {
  request_key: "req-bl-1",
  state: "queued",
  outcome_code: null,
  selected_test_ids: ["T9", "T4"],
  requested_at: "2026-12-16T05:30:00Z",
  requested_by_name: "Faizan Mentor",
  finished_at: null,
  read_at: "2026-12-16T05:31:00Z",
};

const REQUEST_VIEW = {
  requestKey: "req-bl-1",
  state: "queued",
  outcomeCode: null,
  selectedTestIds: ["T9", "T4"],
  requestedAt: "2026-12-16T05:30:00Z",
  requestedByName: "Faizan Mentor",
  finishedAt: null,
};

let dbQuery: ReturnType<typeof mockBlendedDb>["query"];
let clientQuery: ReturnType<typeof mockBlendedDb>["clientQuery"];

async function postRequest(studentId: string, body: unknown) {
  const res = await POST(
    jsonRequest(`http://localhost/api/blended-learning/students/${studentId}/test-insights/requests`, {
      method: "POST",
      body,
    }),
    routeParams({ id: studentId }),
  );
  return { status: res.status, body: await res.json() };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  ({ query: dbQuery, clientQuery } = mockBlendedDb());
  vi.mocked(aiTestInsightsDeliverySettings).mockReturnValue({
    enqueueUrl: "https://guide.example/enqueue",
    enqueueSecret: "secret",
    wakeUrl: "https://wake.example",
    environment: "staging",
  });
  vi.mocked(deliverInsightRequest).mockResolvedValue("accepted");
  signedInAs(MENTOR);
});

describe("POST /api/blended-learning/students/[id]/test-insights/requests", () => {
  it("returns 401 when signed out", async () => {
    signedInAs(null);
    expect(await postRequest("501", { selectedTestIds: ["T9"] })).toEqual({
      status: 401,
      body: { error: "Unauthorized" },
    });
  });

  it.each([
    ["non-Blended role", "no access" as const],
    ["read-only Mentor", READ_ONLY_MENTOR],
    ["Blended Admin", ADMIN],
    ["read-only Blended Admin", READ_ONLY_ADMIN],
    ["LMS Admin", LMS_ADMIN],
  ])("returns 403 to %s before querying data", async (_label, who) => {
    signedInAs(who);
    expect(await postRequest("501", { selectedTestIds: ["T9"] })).toEqual({
      status: 403,
      body: { error: "Forbidden" },
    });
    expect(dbQuery).not.toHaveBeenCalled();
  });

  it("returns 409 no_linked_user when the Mentor has no linked User record", async () => {
    signedInAs(UNLINKED_MENTOR);
    expect(await postRequest("501", { selectedTestIds: ["T9"] })).toEqual({
      status: 409,
      body: { error: "Your login is not linked to a user record.", code: "no_linked_user" },
    });
    expect(dbQuery).not.toHaveBeenCalled();
  });

  it("returns 404 for a team lead's view_only Mentee or another Mentor's Student", async () => {
    signedInAs(SUPERVISOR);
    dbQuery.mockResolvedValueOnce([{ mentor_user_id: 9001 }]);
    expect(await postRequest("501", { selectedTestIds: ["T9"] })).toEqual({
      status: 404,
      body: { error: "Not found" },
    });

    signedInAs(MENTOR);
    dbQuery.mockResolvedValueOnce([]);
    expect(await postRequest("701", { selectedTestIds: ["T9"] })).toEqual({
      status: 404,
      body: { error: "Not found" },
    });
  });

  it("returns 422 for an invalid body without touching target resolution", async () => {
    dbQuery.mockResolvedValueOnce([{ mentor_user_id: 9001 }]);
    expect(await postRequest("501", { selectedTestIds: [] })).toEqual({
      status: 422,
      body: { error: "Invalid request body" },
    });
    expect(dbQuery).toHaveBeenCalledTimes(1);
  });

  it("returns 422 no_current_program and writes nothing when the Student has no current batch/program", async () => {
    dbQuery
      .mockResolvedValueOnce([{ mentor_user_id: 9001 }])
      .mockResolvedValueOnce([{ program_id: null, school_id: "14" }]);

    expect(await postRequest("501", { selectedTestIds: ["T9"] })).toEqual({
      status: 422,
      body: { error: "This student is not in a current batch of an active program.", code: "no_current_program" },
    });
    expect(clientQuery).not.toHaveBeenCalled();
  });

  it("creates a request with NULL school_id when the Student has no current school", async () => {
    dbQuery
      .mockResolvedValueOnce([{ mentor_user_id: 9001 }])
      .mockResolvedValueOnce([{ program_id: "80", school_id: null }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([REQUEST_ROW]);
    clientQuery.mockResolvedValueOnce(rows()).mockResolvedValueOnce(rows(REQUEST_ROW));

    const res = await postRequest("501", { selectedTestIds: ["T9", "T4"] });
    expect(res).toEqual({ status: 201, body: { outcome: "created", request: REQUEST_VIEW } });
    // Param index 2 is school_id (null when no current school enrolment).
    expect(clientQuery.mock.calls[1][1][2]).toBeNull();
  });

  it("returns 409 without exposing physical-centre request details when a physical-centre run is active", async () => {
    dbQuery
      .mockResolvedValueOnce([{ mentor_user_id: 9001 }])
      .mockResolvedValueOnce([{ program_id: "80", school_id: "14" }])
      .mockResolvedValueOnce([{ ...REQUEST_ROW, source: "ai_test_insights" }]);

    const res = await postRequest("501", { selectedTestIds: ["T9"] });
    expect(res).toEqual({
      status: 409,
      body: {
        error: "A Test Insight is already being generated for this student. Try again in a few minutes.",
        code: "already_running_other_source",
      },
    });
    expect(res.body).not.toHaveProperty("request");
  });

  it("returns 201 created with source = blended_learning and Blended past-conversation notes snapshot", async () => {
    dbQuery
      .mockResolvedValueOnce([{ mentor_user_id: 9001 }]) // scope
      .mockResolvedValueOnce([{ program_id: "80", school_id: "14" }]) // target
      .mockResolvedValueOnce([]) // inProgressRequest
      .mockResolvedValueOnce([]) // completedRequestOfTests
      .mockResolvedValueOnce([REQUEST_ROW]); // the row after delivery
    clientQuery.mockResolvedValueOnce(rows()).mockResolvedValueOnce(rows(REQUEST_ROW));

    const res = await postRequest("501", { selectedTestIds: ["T9", "T4"] });
    expect(res).toEqual({ status: 201, body: { outcome: "created", request: REQUEST_VIEW } });

    const [insertSql] = clientQuery.mock.calls[1];
    expect(insertSql).toContain("'blended_learning'");
    expect(insertSql).toContain("FROM blended_learning_conversations conv");
    expect(insertSql).not.toContain("ai_test_insight_sessions");
  });

  it("returns 200 existing when an unlinked completed Blended request of the same tests exists", async () => {
    const completed = { ...REQUEST_ROW, state: "completed", finished_at: "2026-12-16T05:33:00Z" };
    dbQuery
      .mockResolvedValueOnce([{ mentor_user_id: 9001 }])
      .mockResolvedValueOnce([{ program_id: "80", school_id: "14" }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([completed]);

    const res = await postRequest("501", { selectedTestIds: ["T9", "T4"] });
    expect(res).toEqual({
      status: 200,
      body: { outcome: "existing", request: { ...REQUEST_VIEW, state: "completed", finishedAt: "2026-12-16T05:33:00Z" } },
    });
    expect(clientQuery).not.toHaveBeenCalled();
  });

  it("returns 503 when delivery is not configured or the migration is not applied (42703)", async () => {
    vi.mocked(aiTestInsightsDeliverySettings).mockReturnValueOnce(null);
    dbQuery
      .mockResolvedValueOnce([{ mentor_user_id: 9001 }])
      .mockResolvedValueOnce([{ program_id: "80", school_id: "14" }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    expect(await postRequest("501", { selectedTestIds: ["T9"] })).toEqual({
      status: 503,
      body: { error: "Test Insight generation is not set up in this environment.", code: "not_configured" },
    });

    dbQuery
      .mockResolvedValueOnce([{ mentor_user_id: 9001 }])
      .mockResolvedValueOnce([{ program_id: "80", school_id: "14" }])
      .mockRejectedValueOnce(pgError("42703"));

    expect(await postRequest("501", { selectedTestIds: ["T9"] })).toEqual({
      status: 503,
      body: { error: "Test Insights are not available yet.", code: "not_configured" },
    });
  });
});

describe("GET /api/blended-learning/students/[id]/test-insights/requests", () => {
  async function getState(studentId: string) {
    const res = await GET(
      jsonRequest(`http://localhost/api/blended-learning/students/${studentId}/test-insights/requests`, { method: "GET" }),
      routeParams({ id: studentId }),
    );
    return { status: res.status, body: await res.json(), cache: res.headers.get("Cache-Control") };
  }

  it.each([
    ["read-only Mentor", READ_ONLY_MENTOR],
    ["team lead with no Mentees", { ...SUPERVISOR, readOnly: true }],
    ["Blended Admin", ADMIN],
    ["LMS Admin", LMS_ADMIN],
  ])("returns 403 to a %s before querying data", async (_label, who) => {
    signedInAs(who);
    expect((await getState("501")).status).toBe(403);
    expect(dbQuery).not.toHaveBeenCalled();
  });

  it("returns 404 for a Student who is not the Mentor's", async () => {
    dbQuery.mockResolvedValueOnce([]);
    expect((await getState("501")).status).toBe(404);
    expect(dbQuery).toHaveBeenCalledTimes(1);
  });

  it("returns the run in progress, never cached", async () => {
    dbQuery
      .mockResolvedValueOnce([{ mentor_user_id: 9001 }]) // scope
      .mockResolvedValueOnce([{ ...REQUEST_ROW, after_latest_conversation: true }])
      .mockResolvedValueOnce([]);
    expect(await getState("501")).toEqual({
      status: 200,
      body: { available: true, request: REQUEST_VIEW, previous: null },
      cache: "no-store",
    });
  });
});
