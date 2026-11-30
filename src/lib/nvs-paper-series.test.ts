import { describe, expect, it } from "vitest";

import type { NvsPaperSession } from "@/types/nvs-performance";

import { buildPaperCatalogue, countedOnceAttempt, previousSitting } from "./nvs-paper-series";

// Hand-built `session` rows, named the way production names them (checked 30 Nov 2026).
function session(overrides: Partial<NvsPaperSession> & Pick<NvsPaperSession, "sessionId" | "name">): NvsPaperSession {
  return {
    quizId: `quiz-${overrides.sessionId}`,
    grade: 12,
    month: "2026-11",
    opensAt: "2026-11-20T03:30:00.000Z",
    closesAt: "2026-11-20T18:25:00.000Z",
    sessionKey: `key-${overrides.sessionId}`,
    cmsTestId: null,
    ...overrides,
  };
}

describe("buildPaperCatalogue: Paper Series from the session name", () => {
  it.each([
    ["NVS G12 JEE November Test", "JEE"],
    ["NVS G12 Engineering November Test", "Engineering"],
    ["NVS G12 NEET November Test", "NEET"],
    ["NVS G12 NDA November Test", "NDA"],
    ["NVS G12 CLAT November Test", "CLAT"],
    ["NVS G12 CA Maths & LR November Test", "CA Maths & LR"],
    ["NVS G12 CA Eco & BCK November Test", "CA Eco & BCK"],
    ["NVS G12 CUET Commerece November Test", "CUET Commerce"],
    ["NVS G12 CUET Medical November Test", "CUET Medical"],
    ["NVS G12 CUET Humanities November Test", "CUET Humanities"],
    ["NVS G12 CUET Engineering November Test", "CUET Engineering"],
  ])("reads %j as the %s series of its grade", (name, label) => {
    const { series } = buildPaperCatalogue([session({ sessionId: "1", name })]);
    expect(series).toHaveLength(1);
    expect(series[0]).toMatchObject({ grade: 12, label });
    expect(series[0].papers[0].seriesLabel).toBe(`Grade 12 · ${label}`);
  });
});

describe("buildPaperCatalogue: names that need tolerance", () => {
  it("still matches a name with trailing or doubled spaces", () => {
    const { series } = buildPaperCatalogue([
      session({ sessionId: "22167", name: "NVS G12 CUET Engineering November Test        " }),
      session({ sessionId: "2", name: "  NVS  G12 CA  Maths &  LR   October Test", month: "2026-10" }),
    ]);
    expect(series.map((line) => [line.key, line.label])).toEqual([
      ["G12 CUET Engineering", "CUET Engineering"],
      ["G12 CA Maths & LR", "CA Maths & LR"],
    ]);
  });

  it("puts a session with an unknown label in a Paper Series of its own, keyed by the session", () => {
    const { series } = buildPaperCatalogue([
      session({ sessionId: "501", name: "NVS G12 JEE Mains November Test" }),
      session({ sessionId: "502", name: "NVS G12 JEE Mains November Test" }),
    ]);
    expect(series.map((line) => [line.key, line.label])).toEqual([
      ["session 501", "NVS G12 JEE Mains November Test"],
      ["session 502", "NVS G12 JEE Mains November Test"],
    ]);
  });

  it("puts a session whose name does not fit the pattern in a Paper Series of its own", () => {
    const { papers } = buildPaperCatalogue([
      session({ sessionId: "601", name: "Cypress Quiz Session Edit", grade: 11 }),
    ]);
    expect(papers).toEqual([
      expect.objectContaining({
        key: "2026-11/session 601",
        seriesKey: "session 601",
        seriesLabel: "Grade 11 · Cypress Quiz Session Edit",
        grade: 11,
      }),
    ]);
  });
});

describe("buildPaperCatalogue: Papers", () => {
  // October 2026: the Grade 12 JEE paper was set up twice (once for the NDA batch), same CMS test.
  const octoberJee = [
    session({
      sessionId: "20797",
      sessionKey: "p8Xk2mQ1",
      quizId: "6ac393c2d2cafc33fec8d367",
      name: "NVS G12 JEE October Test",
      month: "2026-10",
      opensAt: "2026-10-24T03:30:00.000Z",
      closesAt: "2026-10-24T12:30:00.000Z",
      cmsTestId: "69117c203562d90cd0000084",
    }),
    session({
      sessionId: "20825",
      sessionKey: "Zr41wTq9",
      quizId: "6ac46bee0179d737bfb60848",
      name: "NVS G12 JEE October Test",
      month: "2026-10",
      opensAt: "2026-10-24T04:30:00.000Z",
      closesAt: "2026-10-25T12:30:00.000Z",
      cmsTestId: "69117c203562d90cd0000084",
    }),
  ];

  it("merges two sessions of one month with the same grade and label into one Paper", () => {
    expect(buildPaperCatalogue(octoberJee).papers).toEqual([
      {
        key: "2026-10/G12 JEE",
        month: "2026-10",
        seriesKey: "G12 JEE",
        seriesLabel: "Grade 12 · JEE",
        grade: 12,
        sessions: [
          {
            quizId: "6ac393c2d2cafc33fec8d367",
            sessionId: "20797",
            sessionKey: "p8Xk2mQ1",
            name: "NVS G12 JEE October Test",
            cmsTestId: "69117c203562d90cd0000084",
          },
          {
            quizId: "6ac46bee0179d737bfb60848",
            sessionId: "20825",
            sessionKey: "Zr41wTq9",
            name: "NVS G12 JEE October Test",
            cmsTestId: "69117c203562d90cd0000084",
          },
        ],
        opensAt: "2026-10-24T03:30:00.000Z",
        closesAt: "2026-10-25T12:30:00.000Z",
      },
    ]);
  });

  it("opens a merged Paper at its earliest known opening and closes it at its latest known closing", () => {
    const [paper] = buildPaperCatalogue([
      { ...octoberJee[0], opensAt: null, closesAt: "2026-10-26T12:30:00.000Z" },
      { ...octoberJee[1], closesAt: null },
    ]).papers;
    expect([paper.opensAt, paper.closesAt]).toEqual(["2026-10-24T04:30:00.000Z", "2026-10-26T12:30:00.000Z"]);
  });

  it("keeps the same label in different grades or months as different Papers", () => {
    const { papers } = buildPaperCatalogue([
      session({ sessionId: "20794", name: "NVS G11 JEE October Test", grade: 11, month: "2026-10" }),
      session({ sessionId: "20797", name: "NVS G12 JEE October Test", month: "2026-10" }),
      session({ sessionId: "22155", name: "NVS G12 JEE November Test", month: "2026-11" }),
    ]);
    expect(papers.map((paper) => paper.key)).toEqual(["2026-10/G11 JEE", "2026-10/G12 JEE", "2026-11/G12 JEE"]);
  });
});

describe("previousSitting", () => {
  // Grade 12 NDA held in July and September (not August); Grade 12 JEE held in August and September.
  const catalogue = buildPaperCatalogue([
    session({ sessionId: "17716", name: "NVS G12 NDA July Test", month: "2026-07" }),
    session({ sessionId: "18527", name: "NVS G12 JEE August Test", month: "2026-08" }),
    session({ sessionId: "19914", name: "NVS G12 JEE September Test", month: "2026-09" }),
    session({ sessionId: "19917", name: "NVS G12 NDA September Test", month: "2026-09" }),
  ]);
  const paper = (key: string) => catalogue.papers.find((candidate) => candidate.key === key)!;

  it("is the same Paper Series' Paper in the most recent earlier month it was held, across a gap month", () => {
    expect(previousSitting(catalogue, paper("2026-09/G12 NDA"))?.key).toBe("2026-07/G12 NDA");
  });

  it("is the month just before when the Paper Series was held then", () => {
    expect(previousSitting(catalogue, paper("2026-09/G12 JEE"))?.key).toBe("2026-08/G12 JEE");
  });

  it("is none for a Paper Series' first sitting", () => {
    expect(previousSitting(catalogue, paper("2026-07/G12 NDA"))).toBeNull();
  });
});

describe("countedOnceAttempt", () => {
  // Session 20797 starts before session 20825; both are the October Grade 12 JEE Paper.
  const [paper] = buildPaperCatalogue([
    session({ sessionId: "20797", quizId: "quiz-early", name: "NVS G12 JEE October Test", month: "2026-10" }),
    session({ sessionId: "20825", quizId: "quiz-late", name: "NVS G12 JEE October Test", month: "2026-10" }),
  ]).papers;

  it("takes the submitted attempt when only one of the two was submitted", () => {
    const early = { quizId: "quiz-early", submitted: true, marks: 40 };
    const late = { quizId: "quiz-late", submitted: false, marks: 12 };
    expect(countedOnceAttempt(paper, [late, early])).toBe(early);
  });

  it("takes the later session's attempt when both were submitted", () => {
    const early = { quizId: "quiz-early", submitted: true, marks: 40 };
    const late = { quizId: "quiz-late", submitted: true, marks: 12 };
    expect(countedOnceAttempt(paper, [late, early])).toBe(late);
  });

  it("takes the later session's attempt when neither was submitted", () => {
    const early = { quizId: "quiz-early", submitted: false, marks: 40 };
    const late = { quizId: "quiz-late", submitted: false, marks: 12 };
    expect(countedOnceAttempt(paper, [early, late])).toBe(late);
  });

  it("takes the only attempt on the Paper, ignoring attempts on other Papers", () => {
    const early = { quizId: "quiz-early", submitted: false, marks: 40 };
    const elsewhere = { quizId: "quiz-other-paper", submitted: true, marks: 90 };
    expect(countedOnceAttempt(paper, [elsewhere, early])).toBe(early);
  });

  it("is none when the student has no attempt on the Paper", () => {
    expect(countedOnceAttempt(paper, [{ quizId: "quiz-other-paper", submitted: true }])).toBeNull();
  });
});
