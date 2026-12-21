import { beforeEach, describe, expect, it, vi } from "vitest";
import { routeParams } from "@/app/api/__test-utils__/api-test-helpers";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/db", () => ({ query: vi.fn(), withTransaction: vi.fn() }));
vi.mock("@/lib/blended-learning-access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/blended-learning-access")>()),
  getBlendedLearningAccess: vi.fn(),
}));
vi.mock("@/lib/ai-test-insights-artifacts", () => ({ presignTestInsightPdf: vi.fn() }));

import { presignTestInsightPdf } from "@/lib/ai-test-insights-artifacts";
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

async function getPdf(studentId: string, requestKey: string, accept?: string) {
  return GET(
    new Request(
      `http://localhost/api/blended-learning/students/${studentId}/test-insights/requests/${requestKey}/pdf`,
      accept ? { headers: { Accept: accept } } : undefined,
    ),
    routeParams({ id: studentId, requestKey }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  ({ query: dbQuery } = mockBlendedDb());
  vi.mocked(presignTestInsightPdf).mockResolvedValue({
    status: "signed",
    url: "https://s3.example.test/signed-pdf",
    fileName: "ai-summary-501-2026-12-16.pdf",
  });
  signedInAs(MENTOR);
});

describe("GET /api/blended-learning/students/[id]/test-insights/requests/[requestKey]/pdf", () => {
  it("returns 401 when signed out and 403 without Blended Learning access", async () => {
    signedInAs(null);
    expect((await getPdf("501", "req-1")).status).toBe(401);

    signedInAs("no access");
    expect((await getPdf("501", "req-1")).status).toBe(403);
    expect(presignTestInsightPdf).not.toHaveBeenCalled();
  });

  it("returns 200 JSON { url } for Accept: application/json and 302 redirect otherwise", async () => {
    dbQuery.mockResolvedValueOnce([{ mentor_user_id: 9001 }]).mockResolvedValueOnce([{ found: 1 }]);
    const jsonRes = await getPdf("501", "req-bl-1", "application/json");
    expect(jsonRes.status).toBe(200);
    expect(jsonRes.headers.get("Cache-Control")).toBe("no-store");
    expect(await jsonRes.json()).toEqual({ url: "https://s3.example.test/signed-pdf" });

    dbQuery.mockResolvedValueOnce([{ mentor_user_id: 9001 }]).mockResolvedValueOnce([{ found: 1 }]);
    const redirectRes = await getPdf("501", "req-bl-1");
    expect(redirectRes.status).toBe(302);
    expect(redirectRes.headers.get("Location")).toBe("https://s3.example.test/signed-pdf");
    expect(redirectRes.headers.get("Content-Disposition")).toBe('attachment; filename="ai-summary-501-2026-12-16.pdf"');
    expect(redirectRes.headers.get("Cache-Control")).toBe("no-store");
  });

  it.each([
    ["read-only Mentor", READ_ONLY_MENTOR],
    ["team lead on reportee's Mentee (view_only)", SUPERVISOR],
    ["Blended Admin", ADMIN],
    ["read-only Blended Admin", READ_ONLY_ADMIN],
    ["LMS Admin", LMS_ADMIN],
  ])("restricts %s to Conversation-linked Blended Test Insights", async (_label, who) => {
    signedInAs(who);
    dbQuery.mockResolvedValueOnce([{ mentor_user_id: 9001 }]).mockResolvedValueOnce([{ found: 1 }]);

    const res = await getPdf("501", "req-bl-1", "application/json");
    expect(res.status).toBe(200);
    const [checkSql] = dbQuery.mock.calls[1];
    expect(checkSql).toContain("r.source = 'blended_learning'");
    expect(checkSql).toContain("blended_learning_conversations");
  });

  it("refuses physical-centre requests, out-of-scope students, and missing migration (42703) with 404 before presigning", async () => {
    dbQuery.mockResolvedValueOnce([{ mentor_user_id: 9001 }]).mockResolvedValueOnce([]);
    expect((await getPdf("501", "phys-1", "application/json")).status).toBe(404);

    dbQuery.mockResolvedValueOnce([]);
    expect((await getPdf("701", "req-bl-1", "application/json")).status).toBe(404);

    dbQuery.mockResolvedValueOnce([{ mentor_user_id: 9001 }]).mockRejectedValueOnce(pgError("42703"));
    expect((await getPdf("501", "req-bl-1", "application/json")).status).toBe(404);
    expect(presignTestInsightPdf).not.toHaveBeenCalled();
  });

  it("maps signer outcomes (no_file -> 404, not_configured -> 503, unreadable -> 502)", async () => {
    for (const [outcome, expectedStatus] of [
      [{ status: "no_file" as const }, 404],
      [{ status: "not_configured" as const }, 503],
      [{ status: "unreadable" as const, reason: "sign_failed" as const, errorName: "S3Error" }, 502],
    ] as const) {
      dbQuery.mockResolvedValueOnce([{ mentor_user_id: 9001 }]).mockResolvedValueOnce([{ found: 1 }]);
      vi.mocked(presignTestInsightPdf).mockResolvedValueOnce(outcome);
      const res = await getPdf("501", "req-bl-1", "application/json");
      expect(res.status).toBe(expectedStatus);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
    }
  });
});
