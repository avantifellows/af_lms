import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

vi.mock("@/lib/api-auth", () => ({ authorizeSchoolAccess: vi.fn() }));
vi.mock("@/lib/cumulative-report-tests", () => ({ getCumulativeTests: vi.fn() }));
vi.mock("@/lib/cumulative-report", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/cumulative-report")>()),
  cumulativeStudents: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ query: vi.fn() }));
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));

import { getServerSession } from "next-auth";
import { authorizeSchoolAccess } from "@/lib/api-auth";
import { cumulativeStudents } from "@/lib/cumulative-report";
import { getCumulativeTests } from "@/lib/cumulative-report-tests";
import { query } from "@/lib/db";
import {
  ADMIN_PERMISSION,
  PMU_MANAGER_PERMISSION,
  getRequest,
  jsonRequest,
  routeParams,
} from "../../../__test-utils__/api-test-helpers";
import { GET, POST } from "./route";

const SCHOOL = { id: "1", code: "34054", udise_code: "27361106702", name: "EMRS Test", region: "West" };
const URL = "http://localhost/api/quiz-analytics/27361106702/cumulative-reports";
const PARAMS = routeParams({ udise: "27361106702" });

const test = (id: string) => ({
  cms_test_id: id,
  session_ids: [`s${id}`],
  test_ids: [`t${id}`],
  name: `AIAT-0${id}`,
  label: `AIAT-0${id}`,
  date: `2026-0${id}-10`,
});
const TESTS = [test("7"), test("8")];
const STUDENTS = [{ user_id: "1", student_id: "S1", apaar_id: null, mentor_name: "Ritika W" }];

/** The engine: every list answers `jobs` (or `status`), every submit a new job. */
function engine({ jobs = [], status = 200 }: { jobs?: object[]; status?: number } = {}) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") return Response.json({ job_id: "new", status: "queued" }, { status: 202 });
    return Response.json(status === 200 ? { jobs } : { detail: "x" }, { status });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const authorize = (over: object = {}) =>
  vi.mocked(authorizeSchoolAccess).mockResolvedValue({
    authorized: true,
    school: SCHOOL,
    readOnly: false,
    permission: ADMIN_PERMISSION,
    ...over,
  } as never);

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("REPORTING_SERVICE_URL", "http://engine");
  vi.stubEnv("REPORTING_SERVICE_API_KEY", "key");
  authorize();
  vi.mocked(query).mockResolvedValue([]);
  vi.mocked(getCumulativeTests).mockResolvedValue({ jee: TESTS, neet: [] });
  vi.mocked(cumulativeStudents).mockResolvedValue(STUDENTS);
  vi.mocked(getServerSession).mockResolvedValue({ user: { email: "t@avantifellows.org" } });
});

const get = (params: Record<string, string> = {}) =>
  GET(getRequest(URL, { grade: "12", program: "EMRS CoE", ...params }), PARAMS);
const post = (body: object = {}) =>
  POST(jsonRequest(URL, { method: "POST", body: { grade: 12, program: "EMRS CoE", design: "jee", ...body } }), PARAMS);

describe("GET cumulative-reports", () => {
  it("gives the exams the cohort writes, with their tests, jobs and verdict", async () => {
    const fetchMock = engine();
    const body = await (await get()).json();
    expect(body.reports).toEqual([
      {
        design: "jee",
        tests: TESTS,
        jobs: [],
        session_end_time: null,
        can_generate: true,
        blocked_reason: null,
        blocked_message: null,
      },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(
      "http://engine/reports/cumulative?school_code=34054&program=EMRS+CoE&grade=12&design=jee&academic_year=2026-2027"
    );
  });

  it("lets a read-only caller see reports, not generate them", async () => {
    authorize({ readOnly: true });
    engine({ jobs: [{ job_id: "a", status: "done", tests: TESTS }] });
    const { reports } = await (await get()).json();
    expect(reports[0]).toMatchObject({ can_generate: false, blocked_reason: "read_only", jobs: [{ job_id: "a" }] });
  });

  it("offers nothing while the engine has no cumulative endpoint", async () => {
    engine({ status: 404 });
    const res = await get();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ reports: [] });
  });

  it("answers 502 when the engine or the warehouse fails", async () => {
    engine({ status: 500 });
    expect((await get()).status).toBe(502);
    engine();
    vi.mocked(getCumulativeTests).mockRejectedValue(new Error("bq"));
    expect((await get()).status).toBe(502);
  });

  it("offers nothing outside physical centres' grades 11 and 12, with no reads", async () => {
    expect(await (await get({ grade: "10" })).json()).toEqual({ reports: [] });
    expect(await (await get({ program: "Gujarat Test Series" })).json()).toEqual({ reports: [] });
    expect(getCumulativeTests).not.toHaveBeenCalled();
  });

  it("refuses JNV NVS, PMU roles and a missing program", async () => {
    expect((await get({ program: "JNV NVS" })).status).toBe(403);
    expect((await get({ program: "" })).status).toBe(400);
    authorize({ permission: PMU_MANAGER_PERMISSION });
    expect((await get()).status).toBe(403);
  });
});

describe("POST cumulative-reports", () => {
  it("asks for edit rights and sends the engine the tests, roster and mentors", async () => {
    const fetchMock = engine();
    const res = await post();
    expect(res.status).toBe(202);
    expect(authorizeSchoolAccess).toHaveBeenCalledWith("27361106702", { requireEdit: true, feature: "performance" });
    expect(getCumulativeTests).toHaveBeenCalledWith("27361106702", 12, "EMRS CoE", { fresh: true });
    expect(cumulativeStudents).toHaveBeenCalledWith("1", 12, "EMRS CoE", "jee");
    const submit = fetchMock.mock.calls.find(([, init]) => init?.method === "POST")!;
    expect(submit[0]).toBe("http://engine/reports/cumulative");
    expect(JSON.parse(String(submit[1]?.body))).toEqual({
      anchor_session_id: "s8",
      tests: TESTS,
      design: "jee",
      grade: 12,
      program: "EMRS CoE",
      academic_year: "2026-2027",
      chapter_scope: "high_only",
      school: { udise: "27361106702", code: "34054", name: "EMRS Test" },
      students: STUDENTS,
      requested_by: "t@avantifellows.org",
    });
  });

  it("refuses with the auth layer's answer", async () => {
    const fetchMock = engine();
    vi.mocked(authorizeSchoolAccess).mockResolvedValue({
      authorized: false,
      response: NextResponse.json({ error: "Read-only" }, { status: 403 }),
    });
    expect((await post()).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("409s a report that already covers these tests, unless regenerating", async () => {
    engine({ jobs: [{ job_id: "a", status: "done", tests: TESTS }] });
    const res = await post();
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ reason: "already_generated" });
    expect((await post({ regenerate: true })).status).toBe(202);
  });

  it("409s an exam with too few tests", async () => {
    engine();
    expect(await (await post({ design: "neet" })).json()).toMatchObject({ reason: "not_enough_tests" });
  });

  it("400s a bad design, program type, grade or program, and an empty roster", async () => {
    engine();
    expect((await post({ design: "cet" })).status).toBe(400);
    expect((await post({ program: { exclude: "x" } })).status).toBe(400);
    expect((await post({ grade: "abc" })).status).toBe(400);
    expect((await post({ grade: 10 })).status).toBe(400);
    expect((await POST(new Request(URL, { method: "POST", body: "nope" }), PARAMS)).status).toBe(400);
    vi.mocked(cumulativeStudents).mockResolvedValue([]);
    expect((await post()).status).toBe(400);
  });

  it("submits nothing when the roster or mentor read fails", async () => {
    const fetchMock = engine();
    vi.mocked(cumulativeStudents).mockRejectedValue(new Error("db"));
    expect((await post()).status).toBe(502);
    expect(fetchMock.mock.calls.every(([, init]) => init?.method !== "POST")).toBe(true);
  });
});
