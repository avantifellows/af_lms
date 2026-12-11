import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

vi.mock("@/lib/api-auth", () => ({ authorizeSchoolAccess: vi.fn() }));
vi.mock("@/lib/performance-session-pin", () => ({
  refusePmuSessionOr502: vi.fn(),
  refuseNvsMonthlyTestSession: vi.fn(),
}));

import { authorizeSchoolAccess } from "@/lib/api-auth";
import { refuseNvsMonthlyTestSession, refusePmuSessionOr502 } from "@/lib/performance-session-pin";
import { withSessionRead } from "./performance-session-request";
import { PMU_MANAGER_PERMISSION, getRequest, routeParams } from "@/app/api/__test-utils__/api-test-helpers";

const mockAuth = vi.mocked(authorizeSchoolAccess);
const mockRefusePmu = vi.mocked(refusePmuSessionOr502);
const mockRefuseNvs = vi.mocked(refuseNvsMonthlyTestSession);
const handler = vi.fn(async () => NextResponse.json({ ok: true }));
const GET = withSessionRead("Test", "Failed", handler);

const call = (udise: string, params: Record<string, string> = {}) =>
  GET(
    getRequest(`http://localhost/api/quiz-analytics/${udise}/test-questions`, {
      grade: "12",
      sessionId: "sess-1",
      ...params,
    }),
    routeParams({ udise }),
  );

beforeEach(() => {
  vi.resetAllMocks();
  handler.mockImplementation(async () => NextResponse.json({ ok: true }));
  mockRefusePmu.mockResolvedValue(null);
  mockRefuseNvs.mockResolvedValue(null);
});

describe("withSessionRead", () => {
  it("resolves canonical auth.school.udise_code for both PMU session checks and the handler", async () => {
    mockAuth.mockResolvedValue({
      authorized: true,
      school: { id: "1", code: "70705", udise_code: " 24120100101 ", name: "JNV", region: "West", af_school_category: "JNV" },
      readOnly: false,
      permission: PMU_MANAGER_PERMISSION as never,
    });

    const res = await call("70705");

    expect(res.status).toBe(200);
    expect(mockRefusePmu).toHaveBeenCalledWith(PMU_MANAGER_PERMISSION, "24120100101", "sess-1");
    expect(handler).toHaveBeenCalledWith(
      expect.objectContaining({ schoolUdise: "24120100101", program: "JNV NVS", grade: 12, sessionId: "sess-1" }),
      "24120100101",
    );
  });

  it("falls back to the URL param when auth.school.udise_code is absent or blank", async () => {
    mockAuth.mockResolvedValue({
      authorized: true,
      school: { id: "1", code: "70705", udise_code: "  ", name: "JNV", region: "West", af_school_category: "JNV" },
      readOnly: false,
      permission: { role: "admin", program_ids: [1, 64] } as never,
    });

    const res = await call("70705");

    expect(res.status).toBe(200);
    expect(handler).toHaveBeenCalledWith(expect.objectContaining({ schoolUdise: "70705" }), "70705");
  });

  it("refuses an NVS-only non-admin (program_ids: [64]) with 403 before session checks or handler", async () => {
    mockAuth.mockResolvedValue({
      authorized: true,
      school: { id: "1", code: "70705", udise_code: "24120100101", name: "JNV", region: "West", af_school_category: "JNV" },
      readOnly: false,
      permission: { role: "teacher", program_ids: [64] } as never,
    });

    const res = await call("70705");

    expect(res.status).toBe(403);
    expect(mockRefusePmu).not.toHaveBeenCalled();
    expect(mockRefuseNvs).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });
});
