import { beforeEach, describe, expect, it, vi } from "vitest";
import { routeParams } from "@/app/api/__test-utils__/api-test-helpers";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/db", () => ({ query: vi.fn(), withTransaction: vi.fn() }));
vi.mock("@/lib/blended-learning-access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/blended-learning-access")>()),
  getBlendedLearningAccess: vi.fn(),
}));
vi.mock("@/lib/ai-test-insights-artifacts", () => ({ readTestInsightText: vi.fn() }));

import { readTestInsightText } from "@/lib/ai-test-insights-artifacts";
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

let dbQuery: ReturnType<typeof mockBlendedDb>["query"];

async function getSummary(studentId: string, requestKey: string) {
  const res = await GET(
    new Request(
      `http://localhost/api/blended-learning/students/${studentId}/test-insights/requests/${requestKey}/summary`,
    ),
    routeParams({ id: studentId, requestKey }),
  );
  return { status: res.status, headers: res.headers, body: await res.json() };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  ({ query: dbQuery } = mockBlendedDb());
  vi.mocked(readTestInsightText).mockResolvedValue({ status: "read", markdown: "# Focus areas\n- Optics" });
  signedInAs(MENTOR);
});

describe("GET /api/blended-learning/students/[id]/test-insights/requests/[requestKey]/summary", () => {
  it("returns 401 when signed out and 403 without Blended Learning access", async () => {
    signedInAs(null);
    expect((await getSummary("501", "req-1")).status).toBe(401);

    signedInAs("no access");
    expect((await getSummary("501", "req-1")).status).toBe(403);
    expect(readTestInsightText).not.toHaveBeenCalled();
  });

  it("allows assigned editable Mentor to read unlinked Blended Test Insights, never physical-centre ones", async () => {
    dbQuery.mockResolvedValueOnce([{ mentor_user_id: 9001 }]).mockResolvedValueOnce([{ found: 1 }]);
    const res = await getSummary("501", "req-bl-1");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.body).toEqual({ markdown: "# Focus areas\n- Optics" });
    expect(dbQuery.mock.calls[1][0]).toContain("r.source = 'blended_learning'");
    expect(dbQuery.mock.calls[1][0]).not.toContain("blended_learning_conversations");

    // Physical-centre request -> 0 rows -> 404 before reading S3.
    vi.mocked(readTestInsightText).mockClear();
    dbQuery.mockResolvedValueOnce([{ mentor_user_id: 9001 }]).mockResolvedValueOnce([]);
    expect((await getSummary("501", "phys-1")).status).toBe(404);
    expect(readTestInsightText).not.toHaveBeenCalled();
  });

  it.each([
    ["read-only Mentor", READ_ONLY_MENTOR],
    ["team lead on reportee's Mentee (view_only)", SUPERVISOR],
    ["Blended Admin", ADMIN],
    ["read-only Blended Admin", READ_ONLY_ADMIN],
    ["LMS Admin", LMS_ADMIN],
  ])("allows %s to read ONLY Conversation-linked Blended Test Insights", async (_label, who) => {
    signedInAs(who);
    dbQuery.mockResolvedValueOnce([{ mentor_user_id: 9001 }]).mockResolvedValueOnce([{ found: 1 }]);

    const res = await getSummary("501", "req-bl-1");
    expect(res.status).toBe(200);
    const [checkSql] = dbQuery.mock.calls[1];
    expect(checkSql).toContain("r.source = 'blended_learning'");
    expect(checkSql).toContain("blended_learning_conversations");
  });

  it("returns 404 for out-of-scope or hidden Student, or missing migration (42703)", async () => {
    dbQuery.mockResolvedValueOnce([]);
    expect((await getSummary("701", "req-bl-1")).status).toBe(404);

    dbQuery.mockResolvedValueOnce([{ mentor_user_id: 9001 }]).mockRejectedValueOnce(pgError("42703"));
    expect((await getSummary("501", "req-bl-1")).status).toBe(404);
    expect(readTestInsightText).not.toHaveBeenCalled();
  });

  it("maps artifact reader outcomes (no_file -> 404, not_configured -> 503, unreadable -> 502)", async () => {
    for (const [outcome, expectedStatus] of [
      [{ status: "no_file" as const }, 404],
      [{ status: "not_configured" as const }, 503],
      [{ status: "unreadable" as const, reason: "store_failed" as const, errorName: "S3Error" }, 502],
    ] as const) {
      dbQuery.mockResolvedValueOnce([{ mentor_user_id: 9001 }]).mockResolvedValueOnce([{ found: 1 }]);
      vi.mocked(readTestInsightText).mockResolvedValueOnce(outcome);
      const res = await getSummary("501", "req-bl-1");
      expect(res.status).toBe(expectedStatus);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
    }
  });
});
