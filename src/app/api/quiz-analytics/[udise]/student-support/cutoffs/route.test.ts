import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/api-auth", () => ({
  authorizeSchoolAccess: vi.fn(),
}));
vi.mock("@/lib/student-support", () => ({
  getCutoffTable: vi.fn(),
}));

import { authorizeSchoolAccess } from "@/lib/api-auth";
import { getCutoffTable } from "@/lib/student-support";
import { GET } from "./route";
import { getRequest, routeParams } from "../../../../__test-utils__/api-test-helpers";

const mockAuth = vi.mocked(authorizeSchoolAccess);
const mockCutoffs = vi.mocked(getCutoffTable);

const SCHOOL = { id: "1", code: "70705", name: "Test School", region: "North" };
const ROW = { year: "2026-2027", stream: "engineering", category: "Gen", level: "M1", marks: 129 };

const request = (params: Record<string, string>) =>
  getRequest("http://localhost/api/quiz-analytics/1234/student-support/cutoffs", params);

beforeEach(() => {
  vi.resetAllMocks();
  mockAuth.mockResolvedValue({ authorized: true, school: SCHOOL } as never);
});

describe("GET /api/quiz-analytics/[udise]/student-support/cutoffs", () => {
  it("serves the AL cutoff table behind the Student support gate", async () => {
    mockCutoffs.mockResolvedValue([ROW]);
    const res = await GET(request({ grade: "12", program: "JNV CoE" }), routeParams({ udise: "1234" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ cutoffs: [ROW] });
  });

  it("refuses JNV NVS, like the rest of Student support", async () => {
    const res = await GET(request({ grade: "12", program: "JNV NVS" }), routeParams({ udise: "1234" }));
    expect(res.status).toBe(403);
    expect(mockCutoffs).not.toHaveBeenCalled();
  });

  it("answers 500 when the warehouse read fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockCutoffs.mockRejectedValue(new Error("boom"));
    const res = await GET(request({ grade: "12", program: "JNV CoE" }), routeParams({ udise: "1234" }));
    expect(res.status).toBe(500);
  });
});
