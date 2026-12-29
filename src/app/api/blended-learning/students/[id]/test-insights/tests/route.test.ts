import { beforeEach, describe, expect, it, vi } from "vitest";
import { routeParams } from "@/app/api/__test-utils__/api-test-helpers";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/db", () => ({ query: vi.fn(), withTransaction: vi.fn() }));
vi.mock("@/lib/blended-learning-access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/blended-learning-access")>()),
  getBlendedLearningAccess: vi.fn(),
}));
vi.mock("@/lib/ai-test-insights-tests", () => ({ readAiTestInsightsTests: vi.fn() }));

import { readAiTestInsightsTests } from "@/lib/ai-test-insights-tests";
import type { BlendedLearningAccess } from "@/lib/blended-learning-access";
import { ADMIN, MENTOR, READ_ONLY_ADMIN, SUPERVISOR, mockBlendedDb, signedInAs } from "@/app/api/blended-learning/test-db";
import { GET } from "./route";

const READ_ONLY_MENTOR: BlendedLearningAccess = { ...MENTOR, readOnly: true };
const LMS_ADMIN: BlendedLearningAccess = { ...ADMIN, role: "admin" };

let dbQuery: ReturnType<typeof mockBlendedDb>["query"];

async function getTests(studentId: string) {
  const res = await GET(
    new Request(`http://localhost/api/blended-learning/students/${studentId}/test-insights/tests`),
    routeParams({ id: studentId }),
  );
  return { status: res.status, body: await res.json() };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  ({ query: dbQuery } = mockBlendedDb());
  signedInAs(MENTOR);
});

describe("GET /api/blended-learning/students/[id]/test-insights/tests", () => {
  it("returns 401 when signed out", async () => {
    signedInAs(null);
    expect(await getTests("501")).toEqual({ status: 401, body: { error: "Unauthorized" } });
    expect(dbQuery).not.toHaveBeenCalled();
  });

  it.each([
    ["non-Blended role", "no access" as const],
    ["read-only Mentor", READ_ONLY_MENTOR],
    ["Blended Admin", ADMIN],
    ["read-only Blended Admin", READ_ONLY_ADMIN],
    ["LMS Admin", LMS_ADMIN],
  ])("returns 403 to %s before querying data", async (_label, who) => {
    signedInAs(who);
    expect(await getTests("501")).toEqual({ status: 403, body: { error: "Forbidden" } });
    expect(dbQuery).not.toHaveBeenCalled();
    expect(readAiTestInsightsTests).not.toHaveBeenCalled();
  });

  it("returns 404 for malformed id, another Mentor's Student, hidden Student, or team lead's view_only Mentee", async () => {
    expect((await getTests("abc")).status).toBe(404);

    // Another Mentor's Student (not supervised, not own).
    dbQuery.mockResolvedValueOnce([{ mentor_user_id: 9999 }]);
    expect(await getTests("601")).toEqual({ status: 404, body: { error: "Not found" } });

    // Hidden Grade 10 / dropout Student (activeBlendedMappingSql returns 0 rows).
    dbQuery.mockResolvedValueOnce([]);
    expect(await getTests("701")).toEqual({ status: 404, body: { error: "Not found" } });

    // Team lead viewing reportee's Mentee (scope = view_only, not full).
    signedInAs(SUPERVISOR);
    dbQuery.mockResolvedValueOnce([{ mentor_user_id: 9001 }]);
    expect(await getTests("501")).toEqual({ status: 404, body: { error: "Not found" } });
    expect(readAiTestInsightsTests).not.toHaveBeenCalled();
  });

  it("returns 200 with the Student's warehouse tests for their assigned editable Mentor", async () => {
    const tests = [{ id: "T9", name: "Major Test 9", date: "2026-12-10", format: "major_test" as const }];
    dbQuery.mockResolvedValueOnce([{ mentor_user_id: 9001 }]).mockResolvedValueOnce([{ user_id: "8801" }]);
    vi.mocked(readAiTestInsightsTests).mockResolvedValueOnce(tests);

    expect(await getTests("501")).toEqual({ status: 200, body: { tests } });
    expect(readAiTestInsightsTests).toHaveBeenCalledWith(8801);
  });

  it("returns 502 when BigQuery fails", async () => {
    dbQuery.mockResolvedValueOnce([{ mentor_user_id: 9001 }]).mockResolvedValueOnce([{ user_id: "8801" }]);
    vi.mocked(readAiTestInsightsTests).mockRejectedValueOnce(new Error("warehouse down"));

    expect(await getTests("501")).toEqual({ status: 502, body: { error: "Tests could not be loaded" } });
  });
});
