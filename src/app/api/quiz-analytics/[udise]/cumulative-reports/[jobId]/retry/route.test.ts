import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api-auth", () => ({ authorizeSchoolAccess: vi.fn() }));

import { authorizeSchoolAccess } from "@/lib/api-auth";
import { ADMIN_PERMISSION, jsonRequest, routeParams } from "../../../../../__test-utils__/api-test-helpers";
import { POST } from "./route";

const JOB = { job_id: "j 1", school_code: "34054", program: "EMRS CoE", grade: 12, status: "errored" };
const retry = (query = "grade=12&program=EMRS+CoE") =>
  POST(
    jsonRequest(`http://localhost/api/quiz-analytics/273/cumulative-reports/j/retry?${query}`, { method: "POST" }),
    routeParams({ udise: "273", jobId: "j 1" })
  );

/** The engine: the job on GET, `status` on the retry itself. */
function engine(job: object | null, status = 200) {
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
    init?.method === "POST" ? Response.json({ ...job, status: "queued" }, { status }) : Response.json(job, { status: job ? 200 : 404 })
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("REPORTING_SERVICE_URL", "http://engine");
  vi.stubEnv("REPORTING_SERVICE_API_KEY", "key");
  vi.mocked(authorizeSchoolAccess).mockResolvedValue({
    authorized: true,
    school: { id: "1", code: "34054", name: "EMRS Test" },
    readOnly: false,
    permission: ADMIN_PERMISSION,
  } as never);
});

describe("POST cumulative-reports/[jobId]/retry", () => {
  it("retries this cohort's job, with edit rights", async () => {
    const fetchMock = engine(JOB);
    expect(await (await retry()).json()).toMatchObject({ status: "queued" });
    expect(authorizeSchoolAccess).toHaveBeenCalledWith("273", { requireEdit: true, feature: "performance" });
    expect(fetchMock.mock.calls[1][0]).toBe("http://engine/reports/cumulative/j%201/retry");
  });

  it.each([{ school_code: "999" }, { program: "JNV Nodal" }, { grade: 11 }])(
    "404s a job of another cohort (%o) without retrying it",
    async (other) => {
      const fetchMock = engine({ ...JOB, ...other });
      expect((await retry()).status).toBe(404);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  );

  it("passes on not found and not errored, and 502s anything else", async () => {
    engine(null);
    expect((await retry()).status).toBe(404);
    engine(JOB, 409);
    expect((await retry()).status).toBe(409);
    engine(JOB, 500);
    expect((await retry()).status).toBe(502);
  });

  it("needs a program and grade", async () => {
    expect((await retry("")).status).toBe(400);
  });
});
