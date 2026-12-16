import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./db", () => ({ query: vi.fn() }));
vi.mock("./school-students", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./school-students")>()),
  getSchoolRoster: vi.fn(),
}));

import { chapterScope, cumulativeEligibility, cumulativeStudents } from "./cumulative-report";
import { query } from "./db";
import { getSchoolRoster } from "./school-students";
import { hasCumulativeReport } from "./student-support-rules";
import type { CumulativeReportJob, CumulativeTest } from "@/types/cumulative-report";

const mockQuery = vi.mocked(query);

const test = (id: string, sessions = [`s${id}`]) => ({ session_ids: sessions }) as CumulativeTest;
const job = (status: string, tests: CumulativeTest[]) => ({ status, tests }) as CumulativeReportJob;
const TESTS = [test("1"), test("2")];

/** Session end times (IST wall-clock) by session id. */
function windows(ends: Record<string, string>) {
  mockQuery.mockImplementation(async (_sql, params) => {
    const end = ends[String(params?.[0])];
    return end ? [{ end_time: end }] : [];
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mockQuery.mockResolvedValue([]);
});

describe("hasCumulativeReport", () => {
  it("is for grades 11 and 12 of physical-centre programs", () => {
    expect(hasCumulativeReport("EMRS CoE", 12)).toBe(true);
    expect(hasCumulativeReport("Punjab Nodal", 11)).toBe(true);
    expect(hasCumulativeReport("JNV CoE", 10)).toBe(false);
    expect(hasCumulativeReport("JNV NVS", 12)).toBe(false);
    expect(hasCumulativeReport("Gujarat Test Series", 12)).toBe(false);
  });

  it("lists every chapter for grade 11, High ones only for grade 12", () => {
    expect(chapterScope(11)).toBe("all_with_priority");
    expect(chapterScope(12)).toBe("high_only");
  });
});

describe("cumulativeEligibility", () => {
  const reason = async (...args: Parameters<typeof cumulativeEligibility>) =>
    (await cumulativeEligibility(...args)).reason;

  it("allows two closed tests with no report yet", async () => {
    expect(await reason(TESTS, [])).toBeNull();
  });

  it("needs two tests, and an editor", async () => {
    expect(await reason([test("1")], [])).toBe("not_enough_tests");
    expect(await reason(TESTS, [], { readOnly: true })).toBe("read_only");
  });

  it("waits for every session of the latest test, not for earlier tests", async () => {
    windows({ s1: "2099-01-01 10:00:00" });
    expect(await reason(TESTS, [])).toBeNull();

    windows({ s2: "2026-01-01 10:00:00", s2b: "2099-01-01 10:00:00" });
    expect(await cumulativeEligibility([test("1"), test("2", ["s2", "s2b"])], [])).toEqual({
      reason: "session_not_ended",
      sessionEndTime: "2099-01-01T04:30:00.000Z",
    });
  });

  it("blocks a second report on the same tests unless regenerating", async () => {
    const jobs = [job("done", [test("2"), test("1")])];
    expect(await reason(TESTS, jobs)).toBe("already_generated");
    expect(await reason(TESTS, jobs, { regenerate: true })).toBeNull();
  });

  it("allows a new report once there is a newer test", async () => {
    expect(await reason([...TESTS, test("3")], [job("done", TESTS)])).toBeNull();
  });

  it("blocks while any report is being built, even regenerating", async () => {
    expect(await reason([...TESTS, test("3")], [job("processing", TESTS)], { regenerate: true })).toBe("job_in_progress");
    expect(mockQuery).not.toHaveBeenCalled(); // polled, so no session lookups
  });
});

describe("cumulativeStudents", () => {
  const student = (id: number, over: object = {}) => ({
    student_pk_id: String(id),
    user_id: id + 1000,
    student_id: `S${id}`,
    apaar_id: null,
    grade: 12,
    program_name: "EMRS CoE",
    stream: "pcm",
    status: null,
    ...over,
  });

  function roster(...students: object[]) {
    vi.mocked(getSchoolRoster).mockResolvedValue({ students } as never);
  }

  it("takes the design's active students, each with their mentor or null", async () => {
    roster(
      student(1),
      student(2),
      student(3, { stream: "pcb" }),
      student(4, { stream: null }),
      student(5, { status: "dropout" }),
      student(6, { grade: 11 }),
      student(7, { program_name: "JNV NVS" })
    );
    mockQuery.mockResolvedValue([
      { student_id: "1", mentor_name: "Ritika W" },
      { student_id: "2", mentor_name: null },
    ]);

    const students = await cumulativeStudents("9", 12, "EMRS CoE", "jee");
    expect(students.map((s) => [s.student_id, s.mentor_name])).toEqual([
      ["S1", "Ritika W"],
      ["S2", null],
      ["S4", null],
    ]);
    expect(students[0]).toEqual({ user_id: "1001", student_id: "S1", apaar_id: null, mentor_name: "Ritika W" });
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain("mapping.ended_at IS NULL");
    expect(params).toEqual([[1, 2, 4], "9", 78, "2026-2027"]);

    expect((await cumulativeStudents("9", 12, "EMRS CoE", "neet")).map((s) => s.student_id)).toEqual(["S3", "S4"]);
  });

  it("looks up no mentors for a program without Holistic Mentorship", async () => {
    roster(student(1, { program_name: "JNV Nodal" }));
    expect(await cumulativeStudents("9", 12, "JNV Nodal", "jee")).toMatchObject([{ mentor_name: null }]);
    expect(mockQuery).not.toHaveBeenCalled();
  });
});
