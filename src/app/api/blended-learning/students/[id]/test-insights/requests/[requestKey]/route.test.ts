import { beforeEach, describe, expect, it, vi } from "vitest";
import { routeParams } from "@/app/api/__test-utils__/api-test-helpers";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/db", () => ({ query: vi.fn(), withTransaction: vi.fn() }));
vi.mock("@/lib/blended-learning-access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/blended-learning-access")>()),
  getBlendedLearningAccess: vi.fn(),
}));
vi.mock("@/lib/ai-test-insights-requests", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai-test-insights-requests")>()),
  redeliver: vi.fn(),
}));

import { redeliver } from "@/lib/ai-test-insights-requests";
import type { BlendedLearningAccess } from "@/lib/blended-learning-access";
import {
  ADMIN,
  MENTOR,
  READ_ONLY_ADMIN,
  SUPERVISOR,
  mockBlendedDb,
  pgError,
  signedInAs,
} from "@/app/api/blended-learning/test-db";
import { GET } from "./route";

const READ_ONLY_MENTOR: BlendedLearningAccess = { ...MENTOR, readOnly: true };
const LMS_ADMIN: BlendedLearningAccess = { ...ADMIN, role: "admin" };

const QUEUED_ROW = {
  request_key: "req-bl-1",
  state: "queued",
  outcome_code: null,
  selected_test_ids: ["T9"],
  requested_at: "2026-12-16T05:30:00Z",
  requested_by_name: "Faizan Mentor",
  finished_at: null,
  read_at: "2026-12-16T05:31:00Z",
};

let dbQuery: ReturnType<typeof mockBlendedDb>["query"];

async function getStatus(studentId: string, requestKey: string) {
  const res = await GET(
    new Request(`http://localhost/api/blended-learning/students/${studentId}/test-insights/requests/${requestKey}`),
    routeParams({ id: studentId, requestKey }),
  );
  return { status: res.status, body: await res.json() };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  ({ query: dbQuery } = mockBlendedDb());
  vi.mocked(redeliver).mockResolvedValue(false);
  signedInAs(MENTOR);
});

describe("GET /api/blended-learning/students/[id]/test-insights/requests/[requestKey]", () => {
  it("returns 401 when signed out", async () => {
    signedInAs(null);
    expect(await getStatus("501", "req-bl-1")).toEqual({ status: 401, body: { error: "Unauthorized" } });
  });

  it.each([
    ["non-Blended role", "no access" as const],
    ["read-only Mentor", READ_ONLY_MENTOR],
    ["Blended Admin", ADMIN],
    ["read-only Blended Admin", READ_ONLY_ADMIN],
    ["LMS Admin", LMS_ADMIN],
  ])("returns 403 to %s before querying data", async (_label, who) => {
    signedInAs(who);
    expect(await getStatus("501", "req-bl-1")).toEqual({ status: 403, body: { error: "Forbidden" } });
    expect(dbQuery).not.toHaveBeenCalled();
  });

  it("returns 404 for a team lead's view_only Mentee or a physical-centre / foreign request without calling redeliver", async () => {
    signedInAs(SUPERVISOR);
    dbQuery.mockResolvedValueOnce([{ mentor_user_id: 9001 }]);
    expect(await getStatus("501", "req-bl-1")).toEqual({ status: 404, body: { error: "Not found" } });

    signedInAs(MENTOR);
    dbQuery.mockResolvedValueOnce([{ mentor_user_id: 9001 }]).mockResolvedValueOnce([]);
    expect(await getStatus("501", "phys-req-1")).toEqual({ status: 404, body: { error: "Request not found" } });
    expect(dbQuery.mock.calls[2][0]).toContain("r.source = 'blended_learning'");
    expect(redeliver).not.toHaveBeenCalled();
  });

  it("triggers redeliver while queued and re-reads the updated request", async () => {
    dbQuery
      .mockResolvedValueOnce([{ mentor_user_id: 9001 }])
      .mockResolvedValueOnce([QUEUED_ROW])
      .mockResolvedValueOnce([{ ...QUEUED_ROW, state: "running" }]);
    vi.mocked(redeliver).mockResolvedValueOnce(true);

    const res = await getStatus("501", "req-bl-1");
    expect(res).toEqual({
      status: 200,
      body: {
        request: {
          requestKey: "req-bl-1",
          state: "running",
          outcomeCode: null,
          selectedTestIds: ["T9"],
          requestedAt: "2026-12-16T05:30:00Z",
          requestedByName: "Faizan Mentor",
          finishedAt: null,
        },
      },
    });
    expect(redeliver).toHaveBeenCalledWith("req-bl-1");
  });

  it("does not fail the status poll when redeliver throws", async () => {
    dbQuery.mockResolvedValueOnce([{ mentor_user_id: 9001 }]).mockResolvedValueOnce([QUEUED_ROW]);
    vi.mocked(redeliver).mockRejectedValueOnce(new Error("wake failed"));

    const res = await getStatus("501", "req-bl-1");
    expect(res.status).toBe(200);
    expect(res.body.request.state).toBe("queued");
  });

  it("returns 404 when the migration has not been applied (42703)", async () => {
    dbQuery.mockResolvedValueOnce([{ mentor_user_id: 9001 }]).mockRejectedValueOnce(pgError("42703"));
    expect(await getStatus("501", "req-bl-1")).toEqual({ status: 404, body: { error: "Request not found" } });
  });
});
