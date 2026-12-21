import { describe, expect, it, vi } from "vitest";

vi.mock("./bigquery", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./bigquery")>()),
  getBigQueryClient: vi.fn(),
}));
vi.mock("./quiz-session-retests", () => ({ getRetestSessionIds: vi.fn() }));

import { getBigQueryClient } from "./bigquery";
import { type TestSessionRow, cumulativeTests, getCumulativeTests, testLabel } from "./cumulative-report-tests";
import { getRetestSessionIds } from "./quiz-session-retests";

const uids = (n: number, from = 0) => Array.from({ length: n }, (_, i) => String(i + from));

function session(id: string, over: Partial<TestSessionRow> = {}): TestSessionRow {
  return {
    session_id: `s${id}`,
    test_id: `t${id}`,
    cms_test_id: `cms${id}`,
    test_name: `JNV-G12-MT-0${id}-JEE MAIN (AIAT-0${id})`,
    test_course: "JEE Mains",
    date: `2026-06-0${id}`,
    uids: uids(20),
    ...over,
  };
}

const labels = (rows: TestSessionRow[], retests: string[] = []) =>
  cumulativeTests(rows, new Set(retests)).jee.map((t) => t.label);

describe("testLabel", () => {
  it.each([
    ["JNV-G12-FST-01-JEE Main (AIAT-05)", "AIAT-05"],
    ["AIET-01-G12-PCM-EMRS (2027)", "AIET-01"],
    ["Pune FC & KA: 11 AIET 8", "AIET-08"],
    ["AIET-10-G11-PCM", "AIET-10"],
    ["Dadar 11 AIAT -1", "AIAT-01"],
    ["AF-G12-Mock Test-02-NEET", "Mock Test-02"],
    ["JEE_G12_MoT1_UK_COE", "Mock Test-01"],
    ["JEE Main PYQ Mock Test-2(April 4 Shift 1)", "PYQ Mock Test-02"],
    ["JEE_G12_MT 1_UK_COE", "MT-01"],
    ["PB COE-G12-FST-01-JEE Main", "FST-01"],
    [" JEE_G12_FST_UK_COE ", "JEE_G12_FST_UK_COE"],
  ])("names %s as %s", (name, label) => {
    expect(testLabel(name)).toBe(label);
  });
});

describe("cumulativeTests", () => {
  it("lists AIATs and mock tests together, oldest first, split by exam", () => {
    const tests = cumulativeTests(
      [
        session("7", { test_name: "AF-G12-Mock Test-01-JEE Main", date: "2026-12-07" }),
        session("5"),
        session("6", { test_course: "NEET", uids: uids(5, 100) }),
      ],
      new Set()
    );
    expect(tests.jee.map((t) => t.label)).toEqual(["AIAT-05", "Mock Test-01"]);
    expect(tests.neet.map((t) => t.label)).toEqual(["AIAT-06"]);
  });

  it("keeps the last 9 tests of each exam", () => {
    const neet = { test_course: "NEET", uids: uids(5, 100) };
    const late = (n: string) => session(n, { test_name: `JNV-G12-MT-${n}-JEE MAIN (AIAT-${n})`, date: `2026-06-${n}` });
    const rows = [late("11"), ..."8517692".split("").map((id) => session(id)), late("12"), late("10")];
    const tests = cumulativeTests([...rows, session("3", neet), session("4", neet)], new Set());
    // 10 JEE tests (1, 2, 5-12): the oldest, AIAT-01, drops out.
    expect(tests.jee.map((t) => t.label)).toEqual([
      "AIAT-02", "AIAT-05", "AIAT-06", "AIAT-07", "AIAT-08", "AIAT-09", "AIAT-10", "AIAT-11", "AIAT-12",
    ]);
    expect(tests.neet.map((t) => t.label)).toEqual(["AIAT-03", "AIAT-04"]);
  });

  it("leaves out baselines, selection tests, Advanced papers and retests", () => {
    const rows = [
      session("5"),
      session("6", { test_name: "G12-Baseline Test (JEE)" }),
      session("7", { test_name: "JEE Selection Test" }),
      session("8", { test_name: "AIET 09-G12-ADVANCED PAPER 2" }),
      session("1", { test_name: "PB COE-G12-MT-03-JEE Main", cms_test_id: "mt3" }),
      session("9", { test_name: "RETEST MT 3 PB COE-" }),
      session("4", { test_name: "Series A Re-test", cms_test_id: "mt3" }),
      session("3", { test_name: "JNV-G12-MT-05-JEE MAIN (AIAT-05)", date: "2026-11-01" }),
    ];
    expect(labels(rows, ["s3"])).toEqual(["MT-03", "AIAT-05"]);
    expect(cumulativeTests(rows, new Set(["s3"])).jee.map((t) => t.session_ids)).toEqual([["s1"], ["s5"]]);
  });

  it("keeps a session flagged as a retest when it is the cohort's only sitting of that test", () => {
    const rows = [session("3"), session("4"), session("5", { test_course: "NEET" }), session("6")];
    expect(labels(rows, ["s4"])).toEqual(["AIAT-03", "AIAT-04", "AIAT-06"]);
  });

  it("counts a paper sat in several sessions once, under its first main sitting", () => {
    const [test, ...rest] = cumulativeTests(
      [
        session("a", { cms_test_id: "p", date: "2026-07-02", test_name: "AIAT-01-G12-PCM", uids: uids(2) }),
        session("b", { cms_test_id: "p", date: "2026-08-05", test_name: "AIET-01-G12-PCM", uids: uids(18, 2) }),
        session("c", { cms_test_id: "p", date: "2026-08-19", test_name: "AIET-01-G12-PCM", uids: uids(20) }),
      ],
      new Set()
    ).jee;
    expect(rest).toEqual([]);
    expect(test).toEqual({
      cms_test_id: "p",
      session_ids: ["sa", "sb", "sc"],
      test_ids: ["ta", "tb", "tc"],
      name: "AIET-01-G12-PCM",
      label: "AIET-01",
      date: "2026-08-05",
    });
  });

  it("applies the 20% rule to a paper's sessions together", () => {
    const rows = [
      session("5"),
      session("6", { cms_test_id: "split", uids: uids(2) }),
      session("7", { cms_test_id: "split", uids: uids(2, 2) }),
      session("8", { uids: uids(3) }),
    ];
    expect(labels(rows)).toEqual(["AIAT-05", "AIAT-06"]);
  });

  it("keeps a paper with no CMS id apart from others", () => {
    expect(labels([session("5", { cms_test_id: null }), session("6", { cms_test_id: null })])).toHaveLength(2);
  });
});

describe("getCumulativeTests", () => {
  it("reads the cohort's own grade's papers, by format, and drops flagged retests", async () => {
    const query = vi.fn().mockResolvedValue([[session("5"), session("6", { test_name: "Resit (AIAT-05)" })]]);
    vi.mocked(getBigQueryClient).mockReturnValue({ query } as never);
    vi.mocked(getRetestSessionIds).mockResolvedValue(new Set(["s6"]));

    const tests = await getCumulativeTests("27361106702", 12, "JNV CoE");
    expect(tests.jee.map((t) => t.label)).toEqual(["AIAT-05"]);
    expect(getRetestSessionIds).toHaveBeenCalledWith(["s5", "s6"]);
    const { query: sql, params } = query.mock.calls[0][0];
    expect(sql).toContain("test_grade = @grade");
    expect(sql).toContain("has_quiz_ended IS NOT FALSE");
    expect(params).toEqual({
      udise: "27361106702",
      grade: 12,
      program: "JNV CoE",
      courses: ["JEE Mains", "NEET"],
      formats: ["major_test", "part_test", "full_syllabus_test", "mock_test", "previous_year_test"],
    });

    // Cached for the card, read again when a report is generated; the card then sees the new list.
    query.mockResolvedValue([[session("5"), session("7")]]);
    expect((await getCumulativeTests("27361106702", 12, "JNV CoE")).jee).toHaveLength(1);
    expect((await getCumulativeTests("27361106702", 12, "JNV CoE", { fresh: true })).jee).toHaveLength(2);
    expect((await getCumulativeTests("27361106702", 12, "JNV CoE")).jee).toHaveLength(2);
    expect(query).toHaveBeenCalledTimes(2);
  });
});
