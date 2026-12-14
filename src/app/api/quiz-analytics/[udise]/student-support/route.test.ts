import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextResponse } from "next/server";

vi.mock("@/lib/api-auth", () => ({
  authorizeSchoolAccess: vi.fn(),
}));
vi.mock("@/lib/student-support", () => ({
  getScoreJourney: vi.fn(),
  getStudentReport: vi.fn(),
}));
vi.mock("@/lib/bigquery", () => ({
  getSessionTestGrade: vi.fn(),
  getSessionAppeared: vi.fn(),
  isSessionOnlyForProgram: vi.fn(),
}));

import { authorizeSchoolAccess } from "@/lib/api-auth";
import { getScoreJourney, getStudentReport } from "@/lib/student-support";
import { getSessionAppeared, getSessionTestGrade, isSessionOnlyForProgram } from "@/lib/bigquery";
import { GET } from "./route";
import { GET as GET_REPORT } from "../student-report/route";
import { ADMIN_PERMISSION, PMU_MANAGER_PERMISSION, getRequest, routeParams } from "../../../__test-utils__/api-test-helpers";

const mockAuth = vi.mocked(authorizeSchoolAccess);
const mockJourney = vi.mocked(getScoreJourney);
const mockReport = vi.mocked(getStudentReport);

const SCHOOL = { id: "1", code: "70705", name: "Test School", region: "North" };
const TEACHER = { role: "teacher", program_ids: [1] };

const request = (path: string, params: Record<string, string>) =>
  getRequest(`http://localhost/api/quiz-analytics/1234/${path}`, params);

beforeEach(() => {
  vi.resetAllMocks();
  mockAuth.mockResolvedValue({ authorized: true, school: SCHOOL } as never);
});

describe("GET /api/quiz-analytics/[udise]/student-support", () => {
  it("passes an auth failure through", async () => {
    mockAuth.mockResolvedValue({
      authorized: false,
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    });
    const res = await GET(request("student-support", { grade: "12", program: "JNV CoE" }), routeParams({ udise: "1234" }));
    expect(res.status).toBe(401);
  });

  it("requires a program, so an NVS-only School can't skip the NVS check", async () => {
    const res = await GET(request("student-support", { grade: "12" }), routeParams({ udise: "1234" }));
    expect(res.status).toBe(400);
    expect(mockJourney).not.toHaveBeenCalled();
  });

  it("serves JNV NVS for Admin: a full test's Academic Levels read it", async () => {
    mockAuth.mockResolvedValue({ authorized: true, school: SCHOOL, permission: ADMIN_PERMISSION } as never);
    mockJourney.mockResolvedValue({ tests: [], students: [] });
    const res = await GET(request("student-support", { grade: "12", program: "JNV NVS" }), routeParams({ udise: "1234" }));
    expect(res.status).toBe(200);
    expect(mockJourney).toHaveBeenCalledWith("1234", 12, "JNV NVS", undefined, undefined);
  });

  it("refuses JNV NVS for a teacher (no nvs_performance access)", async () => {
    mockAuth.mockResolvedValue({ authorized: true, school: SCHOOL, permission: { role: "teacher", program_ids: [1, 64] } } as never);
    const res = await GET(request("student-support", { grade: "12", program: "JNV NVS" }), routeParams({ udise: "1234" }));
    expect(res.status).toBe(403);
    expect(mockJourney).not.toHaveBeenCalled();
  });

  it("reads the grade a session's test targets, scoped to the caller's program", async () => {
    mockAuth.mockResolvedValue({ authorized: true, school: SCHOOL, permission: ADMIN_PERMISSION } as never);
    mockJourney.mockResolvedValue({ tests: [], students: [] });
    vi.mocked(getSessionTestGrade).mockResolvedValue(11);
    const res = await GET(
      request("student-support", { grade: "12", program: "JNV NVS", sessionId: "s1" }),
      routeParams({ udise: "1234" }),
    );
    expect(res.status).toBe(200);
    expect(getSessionTestGrade).toHaveBeenCalledWith("1234", "s1", "JNV NVS");
    expect(mockJourney).toHaveBeenCalledWith("1234", 12, "JNV NVS", undefined, 11);
  });

  it("adds the session's appeared count when read for one test, and only then", async () => {
    mockAuth.mockResolvedValue({ authorized: true, school: SCHOOL, permission: ADMIN_PERMISSION } as never);
    mockJourney.mockResolvedValue({ tests: [], students: [] });
    vi.mocked(getSessionTestGrade).mockResolvedValue(12);
    vi.mocked(getSessionAppeared).mockResolvedValue(45);
    const one = await GET(
      request("student-support", { grade: "12", program: "EMRS CoE", sessionId: "s1", stream: "Engineering" }),
      routeParams({ udise: "1234" }),
    );
    expect(await one.json()).toEqual({ tests: [], students: [], appeared: 45 });
    expect(getSessionAppeared).toHaveBeenCalledWith("1234", 12, "s1", "EMRS CoE", "engineering");

    vi.mocked(getSessionAppeared).mockClear();
    const all = await GET(request("student-support", { grade: "12", program: "EMRS CoE" }), routeParams({ udise: "1234" }));
    expect(await all.json()).toEqual({ tests: [], students: [] });
    const explicit = await GET(
      request("student-support", { grade: "12", program: "EMRS CoE", sessionId: "s1", testGrade: "11" }),
      routeParams({ udise: "1234" }),
    );
    expect(await explicit.json()).toEqual({ tests: [], students: [] });
    expect(getSessionAppeared).not.toHaveBeenCalled();
  });

  it("enforces the PMU session pin when sessionId is passed (403 for non-NVS, 502 on BQ outage, 200 for NVS)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockAuth.mockResolvedValue({ authorized: true, school: SCHOOL, permission: PMU_MANAGER_PERMISSION } as never);
    mockJourney.mockResolvedValue({ tests: [], students: [] });

    vi.mocked(isSessionOnlyForProgram).mockResolvedValueOnce(false);
    const denied = await GET(request("student-support", { grade: "12", sessionId: "coe-s1" }), routeParams({ udise: "1234" }));
    expect(denied.status).toBe(403);
    expect(getSessionTestGrade).not.toHaveBeenCalled();
    expect(mockJourney).not.toHaveBeenCalled();

    vi.mocked(isSessionOnlyForProgram).mockRejectedValueOnce(new Error("bq down"));
    const outage = await GET(request("student-support", { grade: "12", sessionId: "s1" }), routeParams({ udise: "1234" }));
    expect(outage.status).toBe(502);
    expect(getSessionTestGrade).not.toHaveBeenCalled();
    expect(mockJourney).not.toHaveBeenCalled();

    vi.mocked(isSessionOnlyForProgram).mockResolvedValueOnce(true);
    vi.mocked(getSessionTestGrade).mockResolvedValueOnce(11);
    const allowed = await GET(request("student-support", { grade: "12", sessionId: "nvs-s1" }), routeParams({ udise: "1234" }));
    expect(allowed.status).toBe(200);
    expect(isSessionOnlyForProgram).toHaveBeenCalledWith("1234", "nvs-s1", "JNV NVS");
    expect(getSessionTestGrade).toHaveBeenCalledWith("1234", "nvs-s1", "JNV NVS");
    expect(mockJourney).toHaveBeenCalledWith("1234", 12, "JNV NVS", undefined, 11);
  });

  it("scopes sessionId testGrade lookup to the teacher's own program so other programs' sessions cannot be probed", async () => {
    mockAuth.mockResolvedValue({ authorized: true, school: SCHOOL, permission: TEACHER } as never);
    mockJourney.mockResolvedValue({ tests: [], students: [] });
    vi.mocked(getSessionTestGrade).mockResolvedValueOnce(null);
    const res = await GET(
      request("student-support", { grade: "12", program: "JNV CoE", sessionId: "nvs-s1" }),
      routeParams({ udise: "1234" }),
    );
    expect(res.status).toBe(200);
    expect(isSessionOnlyForProgram).not.toHaveBeenCalled();
    expect(getSessionTestGrade).toHaveBeenCalledWith("1234", "nvs-s1", "JNV CoE");
    expect(mockJourney).toHaveBeenCalledWith("1234", 12, "JNV CoE", undefined, undefined);
  });

  it("answers 500 when getSessionTestGrade fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(getSessionTestGrade).mockRejectedValueOnce(new Error("bq down"));
    const res = await GET(
      request("student-support", { grade: "12", program: "JNV CoE", sessionId: "s1" }),
      routeParams({ udise: "1234" }),
    );
    expect(res.status).toBe(500);
    expect(mockJourney).not.toHaveBeenCalled();
  });

  it("prefers an explicit testGrade to the session's", async () => {
    mockJourney.mockResolvedValue({ tests: [], students: [] });
    await GET(
      request("student-support", { grade: "12", program: "JNV CoE", sessionId: "s1", testGrade: "12" }),
      routeParams({ udise: "1234" }),
    );
    expect(getSessionTestGrade).not.toHaveBeenCalled();
    expect(mockJourney).toHaveBeenCalledWith("1234", 12, "JNV CoE", undefined, 12);
  });

  it("serves a PMU role its pinned NVS", async () => {
    mockAuth.mockResolvedValue({ authorized: true, school: SCHOOL, permission: PMU_MANAGER_PERMISSION } as never);
    mockJourney.mockResolvedValue({ tests: [], students: [] });
    const res = await GET(request("student-support", { grade: "12" }), routeParams({ udise: "1234" }));
    expect(res.status).toBe(200);
    expect(mockJourney).toHaveBeenCalledWith("1234", 12, "JNV NVS", undefined, undefined);
  });

  it("requires an integer grade", async () => {
    const res = await GET(request("student-support", { grade: "x", program: "JNV CoE" }), routeParams({ udise: "1234" }));
    expect(res.status).toBe(400);
  });

  it("returns the journey for a physical program, with the stream lowercased", async () => {
    mockJourney.mockResolvedValue({ tests: [], students: [] });
    const res = await GET(
      request("student-support", { grade: "12", program: "JNV CoE", stream: "Engineering" }),
      routeParams({ udise: "1234" })
    );
    expect(res.status).toBe(200);
    expect(mockJourney).toHaveBeenCalledWith("1234", 12, "JNV CoE", "engineering", undefined);
  });

  it("serves a teacher their own program and refuses them another", async () => {
    mockAuth.mockResolvedValue({ authorized: true, school: SCHOOL, permission: TEACHER } as never);
    mockJourney.mockResolvedValue({ tests: [], students: [] });
    const own = await GET(request("student-support", { grade: "12", program: "JNV CoE" }), routeParams({ udise: "1234" }));
    expect(own.status).toBe(200);
    const other = await GET(request("student-support", { grade: "12", program: "Punjab CoE" }), routeParams({ udise: "1234" }));
    expect(other.status).toBe(403);
    expect(mockJourney).toHaveBeenCalledTimes(1);
  });

  it("answers 500 when the read fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockJourney.mockRejectedValue(new Error("bq down"));
    const res = await GET(request("student-support", { grade: "12", program: "JNV CoE" }), routeParams({ udise: "1234" }));
    expect(res.status).toBe(500);
  });
});

describe("GET /api/quiz-analytics/[udise]/student-report", () => {
  it("requires a numeric student id", async () => {
    const res = await GET_REPORT(
      request("student-report", { grade: "12", program: "JNV CoE", student: "abc" }),
      routeParams({ udise: "1234" })
    );
    expect(res.status).toBe(400);
    expect(mockReport).not.toHaveBeenCalled();
  });

  it("refuses JNV NVS", async () => {
    const res = await GET_REPORT(
      request("student-report", { grade: "12", program: "JNV NVS", student: "5" }),
      routeParams({ udise: "1234" })
    );
    expect(res.status).toBe(403);
  });

  it("answers 404 for a student outside this School and grade", async () => {
    mockReport.mockResolvedValue(null);
    const res = await GET_REPORT(
      request("student-report", { grade: "12", program: "JNV CoE", student: "5" }),
      routeParams({ udise: "1234" })
    );
    expect(res.status).toBe(404);
    expect(mockReport).toHaveBeenCalledWith("1234", 12, "JNV CoE", "5");
  });

  it("refuses a program outside the caller's programs", async () => {
    mockAuth.mockResolvedValue({ authorized: true, school: SCHOOL, permission: TEACHER } as never);
    const res = await GET_REPORT(
      request("student-report", { grade: "12", program: "Punjab CoE", student: "5" }),
      routeParams({ udise: "1234" })
    );
    expect(res.status).toBe(403);
    expect(mockReport).not.toHaveBeenCalled();
  });

  it("returns the report", async () => {
    mockReport.mockResolvedValue({ student: {} as never, chapters: [], tests: [] });
    const res = await GET_REPORT(
      request("student-report", { grade: "12", program: "JNV CoE", student: "5" }),
      routeParams({ udise: "1234" })
    );
    expect(res.status).toBe(200);
  });
});
