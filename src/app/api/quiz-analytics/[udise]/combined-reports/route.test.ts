import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/api-auth", () => ({
  authorizeSchoolAccess: vi.fn(),
}));
vi.mock("@/lib/reporting-service", () => ({
  submitCombinedReport: vi.fn(),
  listCombinedReportJobs: vi.fn(),
  ReportingServiceError: class extends Error {},
}));
vi.mock("@/lib/combined-report-eligibility", async (importOriginal) => {
  // Keep the real evaluator + messages; only the DB lookup is stubbed.
  const actual = await importOriginal<
    typeof import("@/lib/combined-report-eligibility")
  >();
  return { ...actual, getSessionWindow: vi.fn() };
});
vi.mock("@/lib/school-students", () => ({
  getSchoolRoster: vi.fn(),
  filterActiveRosterStudents: vi.fn(),
}));
vi.mock("@/lib/bigquery", () => ({ isSessionOnlyForProgram: vi.fn() }));
vi.mock("@/lib/test-set-list", () => ({ nvsMonthlyTestSessionKeys: vi.fn() }));
vi.mock("@/lib/nvs-performance-warehouse", () => ({ hasNvsStudentsInSession: vi.fn() }));
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));

import { authorizeSchoolAccess } from "@/lib/api-auth";
import {
  submitCombinedReport,
  listCombinedReportJobs,
} from "@/lib/reporting-service";
import type { CombinedReportJob } from "@/lib/reporting-service";
import { getSessionWindow } from "@/lib/combined-report-eligibility";
import { isSessionOnlyForProgram } from "@/lib/bigquery";
import { nvsMonthlyTestSessionKeys } from "@/lib/test-set-list";
import { hasNvsStudentsInSession } from "@/lib/nvs-performance-warehouse";
import {
  getSchoolRoster,
  filterActiveRosterStudents,
} from "@/lib/school-students";
import { GET, POST } from "./route";
import {
  ADMIN_PERMISSION,
  PMU_GOVT_PERMISSION,
  PMU_MANAGER_PERMISSION,
  jsonRequest,
  routeParams,
} from "../../../__test-utils__/api-test-helpers";

const mockAuth = vi.mocked(authorizeSchoolAccess);
const mockList = vi.mocked(listCombinedReportJobs);
const mockSubmit = vi.mocked(submitCombinedReport);
const mockWindow = vi.mocked(getSessionWindow);
const mockRoster = vi.mocked(getSchoolRoster);
const mockFilter = vi.mocked(filterActiveRosterStudents);
const mockSessionPin = vi.mocked(isSessionOnlyForProgram);

const SCHOOL = { id: "1", code: "34054", udise_code: "27361106702", name: "JNV Palghar", region: "West" };
const URL_BASE =
  "http://localhost/api/quiz-analytics/27361106702/combined-reports";
const SESSION = "EnableStudents_abc";

const ENDED = { endTimeUtcIso: "2026-06-23T18:03:00.000Z", hasEnded: true };
const OPEN = { endTimeUtcIso: "2026-12-31T18:03:00.000Z", hasEnded: false };

/** Only `status` drives the gate; the rest is filler to satisfy the job type. */
function job(status: CombinedReportJob["status"]): CombinedReportJob {
  return {
    job_id: `job-${status}`,
    session_id: SESSION,
    school_code: SCHOOL.code,
    test_name: null,
    status,
    student_count: 1,
    matched_count: 1,
    missing_count: 0,
    error: null,
    download_url: null,
    created_at: "2026-06-24T00:00:00.000Z",
    updated_at: "2026-06-24T00:00:00.000Z",
    retry_count: 0,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mockAuth.mockResolvedValue({ authorized: true, school: SCHOOL, readOnly: false });
  // Roster shapes are incidental to the gate; cast to keep the fixture small.
  mockRoster.mockResolvedValue({
    students: [{ user_id: 1, student_id: "S1", apaar_id: null }],
  } as unknown as Awaited<ReturnType<typeof getSchoolRoster>>);
  mockFilter.mockReturnValue([
    { user_id: 1, student_id: "S1", apaar_id: null },
  ] as unknown as ReturnType<typeof filterActiveRosterStudents>);
});

function postBody() {
  return jsonRequest(URL_BASE, {
    method: "POST",
    body: { session_id: SESSION, grade: 12 },
  });
}

describe("GET combined-reports", () => {
  it("reports can_generate false with read_only for a read-only caller, even when the test is eligible", async () => {
    mockAuth.mockResolvedValue({ authorized: true, school: SCHOOL, readOnly: true });
    mockList.mockResolvedValue([]);
    mockWindow.mockResolvedValue(ENDED);

    const res = await GET(
      new Request(`${URL_BASE}?session_id=${SESSION}`),
      routeParams({ udise: "27361106702" }),
    );
    // Listing still works (read-only means view, not none); only the verdict changes.
    await expect(res.json()).resolves.toMatchObject({
      jobs: [],
      can_generate: false,
      blocked_reason: "read_only",
      blocked_message: expect.stringMatching(/read-only/i),
    });
  });

  it("reports can_generate false with a reason while the session is open", async () => {
    mockList.mockResolvedValue([]);
    mockWindow.mockResolvedValue(OPEN);

    const res = await GET(
      new Request(`${URL_BASE}?session_id=${SESSION}`),
      routeParams({ udise: "27361106702" }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.can_generate).toBe(false);
    expect(body.blocked_reason).toBe("session_not_ended");
    expect(body.session_end_time).toBe(OPEN.endTimeUtcIso);
    expect(body.blocked_message).toMatch(/still open/i);
  });

  it("reports can_generate true once ended with no prior jobs", async () => {
    mockList.mockResolvedValue([]);
    mockWindow.mockResolvedValue(ENDED);

    const res = await GET(
      new Request(`${URL_BASE}?session_id=${SESSION}`),
      routeParams({ udise: "27361106702" }),
    );
    const body = await res.json();
    expect(body.can_generate).toBe(true);
    expect(body.blocked_reason).toBeNull();
  });

  it("reports already_generated when a done job exists", async () => {
    mockList.mockResolvedValue([job("done")]);
    mockWindow.mockResolvedValue(ENDED);

    const res = await GET(
      new Request(`${URL_BASE}?session_id=${SESSION}`),
      routeParams({ udise: "27361106702" }),
    );
    const body = await res.json();
    expect(body.can_generate).toBe(false);
    expect(body.blocked_reason).toBe("already_generated");
  });
});

describe("POST combined-reports gating", () => {
  it("409s and does not submit while the session is still open", async () => {
    mockWindow.mockResolvedValue(OPEN);
    mockList.mockResolvedValue([]);

    const res = await POST(postBody(), routeParams({ udise: "27361106702" }));
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.reason).toBe("session_not_ended");
    expect(mockSubmit).not.toHaveBeenCalled();
  });

  it("409s and does not submit when a report was already generated", async () => {
    mockWindow.mockResolvedValue(ENDED);
    mockList.mockResolvedValue([job("done")]);

    const res = await POST(postBody(), routeParams({ udise: "27361106702" }));
    expect(res.status).toBe(409);
    expect((await res.json()).reason).toBe("already_generated");
    expect(mockSubmit).not.toHaveBeenCalled();
  });

  it("409s while a job is still in flight", async () => {
    mockWindow.mockResolvedValue(ENDED);
    mockList.mockResolvedValue([job("processing")]);

    const res = await POST(postBody(), routeParams({ udise: "27361106702" }));
    expect(res.status).toBe(409);
    expect((await res.json()).reason).toBe("job_in_progress");
    expect(mockSubmit).not.toHaveBeenCalled();
  });

  it("submits once ended with no blocking job", async () => {
    mockWindow.mockResolvedValue(ENDED);
    mockList.mockResolvedValue([]);
    mockSubmit.mockResolvedValue({ job_id: "j1", status: "queued" });

    const res = await POST(postBody(), routeParams({ udise: "27361106702" }));
    expect(res.status).toBe(202);
    expect(mockSubmit).toHaveBeenCalledTimes(1);
  });

  it("still submits when previous jobs all errored", async () => {
    mockWindow.mockResolvedValue(ENDED);
    mockList.mockResolvedValue([job("errored")]);
    mockSubmit.mockResolvedValue({ job_id: "j2", status: "queued" });

    const res = await POST(postBody(), routeParams({ udise: "27361106702" }));
    expect(res.status).toBe(202);
    expect(mockSubmit).toHaveBeenCalledTimes(1);
  });

  it("asks auth for edit rights — read-only callers must 403 before any work", async () => {
    mockWindow.mockResolvedValue(ENDED);
    mockList.mockResolvedValue([]);
    mockSubmit.mockResolvedValue({ job_id: "j1", status: "queued" });

    await POST(postBody(), routeParams({ udise: "27361106702" }));
    expect(mockAuth).toHaveBeenCalledWith("27361106702", { requireEdit: true, feature: "performance" });
  });

  it("keeps auth ahead of the gate", async () => {
    const { NextResponse } = await import("next/server");
    mockAuth.mockResolvedValue({
      authorized: false,
      response: NextResponse.json({ error: "Access denied" }, { status: 403 }),
    });

    const res = await POST(postBody(), routeParams({ udise: "27361106702" }));
    expect(res.status).toBe(403);
    expect(mockWindow).not.toHaveBeenCalled();
  });
});

// PMU roles are pinned to JNV NVS (ADR 0007): the report cohort defaults to
// "JNV NVS" and any other program is refused before any work.
describe.each([
  ["PMU Manager", PMU_MANAGER_PERMISSION],
  ["PMU Govt School User", PMU_GOVT_PERMISSION],
])("combined-reports as %s", (_label, permission) => {
  beforeEach(() => {
    mockAuth.mockResolvedValue({ authorized: true, school: SCHOOL, readOnly: false, permission });
    mockWindow.mockResolvedValue(ENDED);
    mockList.mockResolvedValue([]);
    mockSubmit.mockResolvedValue({ job_id: "j1", status: "queued" });
    mockSessionPin.mockResolvedValue(true);
  });

  function pmuPost(program?: string) {
    return jsonRequest(URL_BASE, {
      method: "POST",
      body: { session_id: SESSION, grade: 12, ...(program ? { program } : {}) },
    });
  }

  it("POST builds the JNV NVS cohort when no program is given", async () => {
    const res = await POST(pmuPost(), routeParams({ udise: "27361106702" }));
    expect(res.status).toBe(202);
    expect(mockFilter).toHaveBeenCalledWith(expect.anything(), {
      grade: 12,
      program: "JNV NVS",
      stream: undefined,
    });
  });

  it("POST accepts program=JNV NVS", async () => {
    const res = await POST(pmuPost("JNV NVS"), routeParams({ udise: "27361106702" }));
    expect(res.status).toBe(202);
    expect(mockFilter).toHaveBeenCalledWith(expect.anything(), {
      grade: 12,
      program: "JNV NVS",
      stream: undefined,
    });
  });

  it("POST still asks auth for edit rights", async () => {
    await POST(pmuPost(), routeParams({ udise: "27361106702" }));
    expect(mockAuth).toHaveBeenCalledWith("27361106702", { requireEdit: true, feature: "performance" });
  });

  it.each(["JNV CoE", "JNV Nodal", "Punjab CoE"])("POST 403s program=%s", async (program) => {
    const res = await POST(pmuPost(program), routeParams({ udise: "27361106702" }));
    expect(res.status).toBe(403);
    expect(mockWindow).not.toHaveBeenCalled();
    expect(mockSubmit).not.toHaveBeenCalled();
  });

  it("GET lists jobs when no program is given", async () => {
    const res = await GET(
      new Request(`${URL_BASE}?session_id=${SESSION}`),
      routeParams({ udise: "27361106702" })
    );
    expect(res.status).toBe(200);
    expect(mockList).toHaveBeenCalledWith(SESSION, SCHOOL.code);
  });

  it.each(["JNV CoE", "JNV Nodal"])("GET 403s program=%s", async (program) => {
    const res = await GET(
      new Request(`${URL_BASE}?session_id=${SESSION}&program=${encodeURIComponent(program)}`),
      routeParams({ udise: "27361106702" })
    );
    expect(res.status).toBe(403);
    expect(mockList).not.toHaveBeenCalled();
  });

  it("GET checks the session is a JNV NVS test at this School", async () => {
    await GET(
      new Request(`${URL_BASE}?session_id=${SESSION}`),
      routeParams({ udise: "27361106702" })
    );
    expect(mockSessionPin).toHaveBeenCalledWith("27361106702", SESSION, "JNV NVS");
  });

  it("GET 403s a session that is not a JNV NVS test", async () => {
    mockSessionPin.mockResolvedValue(false);
    const res = await GET(
      new Request(`${URL_BASE}?session_id=CoE_session`),
      routeParams({ udise: "27361106702" })
    );
    expect(res.status).toBe(403);
    expect(mockSessionPin).toHaveBeenCalledWith("27361106702", "CoE_session", "JNV NVS");
    expect(mockList).not.toHaveBeenCalled();
    expect(mockWindow).not.toHaveBeenCalled();
  });

  it("POST 403s a session that is not a JNV NVS test", async () => {
    mockSessionPin.mockResolvedValue(false);
    const res = await POST(pmuPost(), routeParams({ udise: "27361106702" }));
    expect(res.status).toBe(403);
    expect(mockList).not.toHaveBeenCalled();
    expect(mockSubmit).not.toHaveBeenCalled();
  });

  it("GET 502s (fails closed) when the session lookup fails", async () => {
    mockSessionPin.mockRejectedValue(new Error("bq down"));
    const res = await GET(
      new Request(`${URL_BASE}?session_id=${SESSION}`),
      routeParams({ udise: "27361106702" })
    );
    expect(res.status).toBe(502);
    expect(mockList).not.toHaveBeenCalled();
  });
});

// Other roles never hit the session pin, whatever program the session is.
describe("combined-reports session pin for other roles", () => {
  const PM_PERMISSION = {
    email: "pm@avantifellows.org",
    level: 3 as const,
    role: "program_manager" as const,
    school_codes: null,
    regions: null,
    program_ids: [1],
    read_only: false,
  };

  beforeEach(() => {
    mockAuth.mockResolvedValue({
      authorized: true,
      school: SCHOOL,
      readOnly: false,
      permission: PM_PERMISSION,
    });
    mockWindow.mockResolvedValue(ENDED);
    mockList.mockResolvedValue([]);
    mockSubmit.mockResolvedValue({ job_id: "j1", status: "queued" });
    // Would refuse a PMU caller; must not matter here.
    mockSessionPin.mockResolvedValue(false);
  });

  it("GET lists a non-NVS session's jobs without a session lookup", async () => {
    const res = await GET(
      new Request(`${URL_BASE}?session_id=CoE_session`),
      routeParams({ udise: "27361106702" })
    );
    expect(res.status).toBe(200);
    expect(mockList).toHaveBeenCalledWith("CoE_session", SCHOOL.code);
    expect(mockSessionPin).not.toHaveBeenCalled();
  });

  it("POST submits for a non-NVS session without a session lookup", async () => {
    const res = await POST(
      jsonRequest(URL_BASE, {
        method: "POST",
        body: { session_id: "CoE_session", grade: 12, program: "JNV CoE" },
      }),
      routeParams({ udise: "27361106702" })
    );
    expect(res.status).toBe(202);
    expect(mockSubmit).toHaveBeenCalledTimes(1);
    expect(mockSessionPin).not.toHaveBeenCalled();
  });
});

// A `program` that isn't a string never reaches the program pin or the
// cohort (#610 review 3): `{"exclude":"x"}` would otherwise pass as a
// ProgramFilter and put JNV NVS Students back into a teacher's roster (#607).
describe("combined-reports POST with a program that isn't a string", () => {
  const TEACHER_PERMISSION = {
    email: "teacher@avantifellows.org",
    level: 1 as const,
    role: "teacher" as const,
    school_codes: [SCHOOL.code],
    regions: null,
    program_ids: [1],
    read_only: false,
  };
  const JNV = { ...SCHOOL, af_school_category: "JNV" };

  function post(body: unknown) {
    return jsonRequest(URL_BASE, { method: "POST", body });
  }

  function expectNoWork() {
    expect(mockSessionPin).not.toHaveBeenCalled();
    expect(nvsMonthlyTestSessionKeys).not.toHaveBeenCalled();
    expect(mockWindow).not.toHaveBeenCalled();
    expect(mockRoster).not.toHaveBeenCalled();
    expect(mockFilter).not.toHaveBeenCalled();
    expect(mockSubmit).not.toHaveBeenCalled();
  }

  beforeEach(() => {
    mockWindow.mockResolvedValue(ENDED);
    mockList.mockResolvedValue([]);
    mockSubmit.mockResolvedValue({ job_id: "j1", status: "queued" });
    mockSessionPin.mockResolvedValue(false);
  });

  it("400s a teacher's {\"program\":{\"exclude\":\"x\"}} at a JNV before any work", async () => {
    mockAuth.mockResolvedValue({ authorized: true, school: JNV, readOnly: false, permission: TEACHER_PERMISSION });

    const res = await POST(post({ session_id: "CoE_session", grade: 12, program: { exclude: "x" } }), routeParams({ udise: "27361106702" }));

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "program must be a string" });
    expectNoWork();
  });

  it.each([
    ["teacher", TEACHER_PERMISSION],
    ["PMU Manager", PMU_MANAGER_PERMISSION],
    ["admin", ADMIN_PERMISSION],
  ])("400s an object, array, number, boolean or null program for %s", async (_label, permission) => {
    mockAuth.mockResolvedValue({ authorized: true, school: JNV, readOnly: false, permission });
    for (const program of [{ exclude: "JNV NVS" }, ["JNV NVS"], 1, false, null]) {
      const res = await POST(post({ session_id: SESSION, grade: 12, program }), routeParams({ udise: "27361106702" }));
      expect(res.status).toBe(400);
    }
    expectNoWork();
  });

  it("400s a body that isn't an object", async () => {
    mockAuth.mockResolvedValue({ authorized: true, school: JNV, readOnly: false, permission: TEACHER_PERMISSION });
    for (const body of [null, ["x"], "x"]) {
      const res = await POST(post(body), routeParams({ udise: "27361106702" }));
      expect(res.status).toBe(400);
    }
    expectNoWork();
  });

  it("still leaves JNV NVS out of a teacher's cohort when no program is named", async () => {
    mockAuth.mockResolvedValue({ authorized: true, school: JNV, readOnly: false, permission: TEACHER_PERMISSION });
    vi.mocked(nvsMonthlyTestSessionKeys).mockResolvedValue(new Set());
    vi.mocked(hasNvsStudentsInSession).mockResolvedValue(false);

    const res = await POST(post({ session_id: "CoE_session", grade: 12 }), routeParams({ udise: "27361106702" }));

    expect(res.status).toBe(202);
    expect(mockFilter).toHaveBeenCalledWith(expect.anything(), { grade: 12, program: { exclude: "JNV NVS" }, stream: undefined });
  });
});

// Item 16: JNV NVS students also sit non-monthly sessions (practice, optional, mock).
// A caller who hides JNV NVS at a mixed JNV School must not list or generate
// combined reports for any non-monthly session that has JNV NVS student results.
describe("combined-reports non-monthly NVS session refusal at a JNV School", () => {
  const TEACHER_PERMISSION = {
    email: "teacher@avantifellows.org",
    level: 1 as const,
    role: "teacher" as const,
    school_codes: [SCHOOL.code],
    regions: null,
    program_ids: [1],
    read_only: false,
  };
  const JNV = { ...SCHOOL, af_school_category: "JNV" };
  const NON_MONTHLY_NVS = "EnableStudents_summer_opt";

  beforeEach(() => {
    mockAuth.mockResolvedValue({ authorized: true, school: JNV, readOnly: false, permission: TEACHER_PERMISSION });
    mockWindow.mockResolvedValue(ENDED);
    mockList.mockResolvedValue([job("done")]);
    mockSubmit.mockResolvedValue({ job_id: "j1", status: "queued" });
    vi.mocked(nvsMonthlyTestSessionKeys).mockResolvedValue(new Set());
  });

  it("GET 403s a non-monthly session sat by JNV NVS students without listing saved jobs", async () => {
    vi.mocked(hasNvsStudentsInSession).mockResolvedValue(true);

    const res = await GET(
      new Request(`${URL_BASE}?session_id=${NON_MONTHLY_NVS}`),
      routeParams({ udise: "27361106702" }),
    );

    expect(res.status).toBe(403);
    expect(hasNvsStudentsInSession).toHaveBeenCalledWith("27361106702", NON_MONTHLY_NVS);
    expect(mockList).not.toHaveBeenCalled();
  });

  it("POST 403s a non-monthly session sat by JNV NVS students without listing or submitting", async () => {
    vi.mocked(hasNvsStudentsInSession).mockResolvedValue(true);

    const res = await POST(
      jsonRequest(URL_BASE, { method: "POST", body: { session_id: NON_MONTHLY_NVS, grade: 12 } }),
      routeParams({ udise: "27361106702" }),
    );

    expect(res.status).toBe(403);
    expect(mockList).not.toHaveBeenCalled();
    expect(mockSubmit).not.toHaveBeenCalled();
  });

  it("GET 502s (fails closed) when the NVS student session check fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(hasNvsStudentsInSession).mockRejectedValue(new Error("bq down"));

    const res = await GET(
      new Request(`${URL_BASE}?session_id=${NON_MONTHLY_NVS}`),
      routeParams({ udise: "27361106702" }),
    );

    expect(res.status).toBe(502);
    expect(mockList).not.toHaveBeenCalled();
  });

  it("GET allows a non-monthly session with no JNV NVS students", async () => {
    vi.mocked(hasNvsStudentsInSession).mockResolvedValue(false);

    const res = await GET(
      new Request(`${URL_BASE}?session_id=CoE_only`),
      routeParams({ udise: "27361106702" }),
    );

    expect(res.status).toBe(200);
    expect(mockList).toHaveBeenCalledWith("CoE_only", SCHOOL.code);
  });

  it("uses canonical auth.school.udise_code (not raw school.code param) for GET and POST", async () => {
    const jnvByCode = { ...JNV, code: "34054", udise_code: "27360205901" };
    mockAuth.mockResolvedValue({ authorized: true, school: jnvByCode, readOnly: false, permission: TEACHER_PERMISSION });
    vi.mocked(hasNvsStudentsInSession).mockResolvedValue(true);

    const getRes = await GET(
      new Request(`http://localhost/api/quiz-analytics/34054/combined-reports?session_id=${NON_MONTHLY_NVS}`),
      routeParams({ udise: "34054" }),
    );
    expect(getRes.status).toBe(403);
    expect(hasNvsStudentsInSession).toHaveBeenCalledWith("27360205901", NON_MONTHLY_NVS);
    expect(mockList).not.toHaveBeenCalled();

    vi.mocked(hasNvsStudentsInSession).mockClear();
    const postRes = await POST(
      jsonRequest("http://localhost/api/quiz-analytics/34054/combined-reports", {
        method: "POST",
        body: { session_id: NON_MONTHLY_NVS, grade: 12 },
      }),
      routeParams({ udise: "34054" }),
    );
    expect(postRes.status).toBe(403);
    expect(hasNvsStudentsInSession).toHaveBeenCalledWith("27360205901", NON_MONTHLY_NVS);
    expect(mockSubmit).not.toHaveBeenCalled();
  });

  it.each([null, "", "   "])("fails closed (403) without calling BigQuery when auth.school.udise_code is %j", async (missingUdise) => {
    mockAuth.mockResolvedValue({
      authorized: true,
      school: { ...JNV, udise_code: missingUdise },
      readOnly: false,
      permission: TEACHER_PERMISSION,
    });

    const getRes = await GET(
      new Request(`${URL_BASE}?session_id=CoE_only`),
      routeParams({ udise: "27361106702" }),
    );
    expect(getRes.status).toBe(403);

    const postRes = await POST(
      jsonRequest(URL_BASE, { method: "POST", body: { session_id: "CoE_only", grade: 12 } }),
      routeParams({ udise: "27361106702" }),
    );
    expect(postRes.status).toBe(403);

    expect(hasNvsStudentsInSession).not.toHaveBeenCalled();
    expect(mockList).not.toHaveBeenCalled();
    expect(mockSubmit).not.toHaveBeenCalled();
  });
});
