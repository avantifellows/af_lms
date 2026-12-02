import { beforeEach, describe, expect, it, vi } from "vitest";

// The NVS Paper reader (#553) with its one edge stubbed: the Postgres `query()`.
const { mockQuery } = vi.hoisted(() => ({ mockQuery: vi.fn() }));
vi.mock("@/lib/db", () => ({ query: mockQuery }));

import { getNvsTestSets, readNvsPapers } from "./test-set-list";

beforeEach(() => {
  vi.resetAllMocks();
});

/** The SQL from `FROM session` on: the Monthly Test filters and their order. */
function filterOf(sql: string): string {
  return sql.slice(sql.indexOf("FROM session")).replace(/\s+/g, " ").trim();
}

describe("readNvsPapers", () => {
  it("reads the sessions under exactly the Monthly Test rule getNvsTestSets uses", async () => {
    mockQuery.mockResolvedValue([]);
    await readNvsPapers();
    await getNvsTestSets();
    expect(mockQuery).toHaveBeenCalledTimes(2);
    const [[paperSql, paperParams], [testSetSql, testSetParams]] = mockQuery.mock.calls;
    expect(paperParams).toEqual([
      "system_wide_mandated",
      "EnableStudents",
      ["11", "12"],
      "2026-04-01 00:00:00",
      "2027-04-01 00:00:00",
    ]);
    expect(paperParams).toEqual(testSetParams);
    expect(filterOf(paperSql)).toBe(filterOf(testSetSql));
  });

  it("binds every value as a $n parameter", async () => {
    mockQuery.mockResolvedValue([]);
    await readNvsPapers();
    const [sql] = mockQuery.mock.calls[0];
    expect(sql).not.toMatch(/system_wide_mandated|EnableStudents|2026-04-01/);
  });

  it("returns each session's quiz id, session id and key, name, grade, IST month, times (as UTC) and CMS test id", async () => {
    mockQuery.mockResolvedValue([
      {
        session_id: "20797",
        session_key: "p1Ab",
        platform_id: " 6ac393c2d2cafc33fec8d367 ",
        name: "NVS G12 JEE October Test",
        grade: "12",
        month: "2026-10",
        start_time: "2026-10-24 09:00:00",
        end_time: "2026-10-24 18:00:00",
        cms_test_id: "https://cms.peerlearning.com/tests/69117c203562d90cd0000084?test_set_name=A",
        cms_source_id: null,
      },
      {
        session_id: "22167",
        session_key: null,
        platform_id: "6afd3142b057585d519582aa",
        name: "NVS G12 CUET Engineering November Test        ",
        grade: "12",
        month: "2026-11",
        start_time: null,
        end_time: "not a time",
        cms_test_id: null,
        cms_source_id: " 1234 ",
      },
      {
        session_id: "19922",
        session_key: "p3Cd",
        platform_id: "6a9e52dee4707c285fdf1a45",
        name: "NVS G11 JEE September Test",
        grade: "11",
        month: "2026-09",
        start_time: "2026-09-26 09:00:00",
        end_time: "2026-09-26 23:55:00",
        cms_test_id: "",
        cms_source_id: null,
      },
    ]);
    expect(await readNvsPapers()).toEqual([
      {
        quizId: "6ac393c2d2cafc33fec8d367",
        sessionId: "20797",
        sessionKey: "p1Ab",
        name: "NVS G12 JEE October Test",
        grade: 12,
        month: "2026-10",
        opensAt: "2026-10-24T03:30:00.000Z",
        closesAt: "2026-10-24T12:30:00.000Z",
        cmsTestId: "69117c203562d90cd0000084",
      },
      {
        quizId: "6afd3142b057585d519582aa",
        sessionId: "22167",
        sessionKey: null,
        name: "NVS G12 CUET Engineering November Test        ",
        grade: 12,
        month: "2026-11",
        opensAt: null,
        closesAt: null,
        cmsTestId: "1234",
      },
      {
        quizId: "6a9e52dee4707c285fdf1a45",
        sessionId: "19922",
        sessionKey: "p3Cd",
        name: "NVS G11 JEE September Test",
        grade: 11,
        month: "2026-09",
        opensAt: "2026-09-26T03:30:00.000Z",
        closesAt: "2026-09-26T18:25:00.000Z",
        cmsTestId: null,
      },
    ]);
  });

  it("throws when the session read fails", async () => {
    mockQuery.mockRejectedValue(new Error("connection refused"));
    await expect(readNvsPapers()).rejects.toThrow("connection refused");
  });
});
