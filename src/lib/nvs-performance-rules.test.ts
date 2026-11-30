import { describe, expect, it } from "vitest";

import {
  byPaperRows,
  defaultMonth,
  durationText,
  monthTiles,
  monthsWithResults,
  paperResultsFrom,
  paperHeader,
  paperSittings,
  paperTiles,
  percentText,
  scopeLine,
} from "@/lib/nvs-performance-rules";
import type {
  NvsChapterResult,
  NvsMeasures,
  NvsMonthResponse,
  NvsPaperResult,
  NvsPaperStatus,
  NvsPerformancePaper,
  NvsPerformanceResponse,
} from "@/types/nvs-performance";

// Hand-built fixtures. Every expected value below is worked out by hand in
// the comment beside it, never by re-running the rules' own formulas.

const paper = (month: string, series: string, grade: number, status: NvsPaperStatus, quizIds = [`${month}-${series}`]): NvsPerformancePaper => ({
  key: `${month}/${series}`,
  month,
  seriesKey: series,
  seriesLabel: `Grade ${grade} · ${series}`,
  grade,
  sessions: quizIds.map((quizId, index) => ({ quizId, sessionId: `${quizId}-${index}`, sessionKey: `key-${quizId}`, name: quizId, cmsTestId: null })),
  opensAt: `${month}-10T00:00:00.000Z`,
  closesAt: `${month}-15T00:00:00.000Z`,
  status,
});

const measures = (values: Partial<NvsMeasures>): NvsMeasures => ({
  marks: null,
  maxMarks: null,
  correct: null,
  attempted: null,
  questions: null,
  timeSpent: null,
  ...values,
});

const result = (userId: string, paperKey: string, overall: Partial<NvsMeasures>, submitted = true): NvsPaperResult => ({
  userId,
  paperKey,
  quizId: paperKey,
  submitted,
  overall: measures(overall),
  subjects: [],
});

const response = (over: Partial<NvsPerformanceResponse>): NvsPerformanceResponse => ({
  papers: [],
  enrolled: [],
  students: [],
  results: [],
  region: "South",
  serverTime: "2026-11-30T08:30:00.000Z",
  ...over,
});

// November: Grade 11 JEE and Grade 12 NEET have results; Grade 11 NDA is
// still waiting. October: one Paper with results. December: waiting only.
const NOV_JEE = paper("2026-11", "G11 JEE", 11, "results");
const NOV_NEET = paper("2026-11", "G12 NEET", 12, "results");
const NOV_NDA = paper("2026-11", "G11 NDA", 11, "awaiting_results");
const OCT_JEE = paper("2026-10", "G11 JEE", 11, "results");
const DEC_JEE = paper("2026-12", "G11 JEE", 11, "awaiting_results");

// A and B sat November JEE (B opened it and did not submit, and is not on the
// enrolled list); C sat November NEET, whose maximum marks are recorded as 0.
// D (Grade 11) and E (Grade 12) are enrolled and sat nothing.
const NOVEMBER = response({
  papers: [OCT_JEE, NOV_JEE, NOV_NEET, NOV_NDA, DEC_JEE],
  enrolled: [
    { month: "2026-11", grade: 11, userIds: ["A", "D"] },
    { month: "2026-11", grade: 12, userIds: ["C", "E"] },
  ],
  results: [
    result("A", NOV_JEE.key, { marks: -3, maxMarks: 300, correct: 12, attempted: 40, questions: 75, timeSpent: 3600 }),
    result("B", NOV_JEE.key, { marks: 159, maxMarks: 300, correct: 30, attempted: 50, questions: 75, timeSpent: 7200 }, false),
    result("C", NOV_NEET.key, { marks: 90, maxMarks: 0, correct: 20, attempted: 20, questions: 80, timeSpent: 5400 }),
    result("A", OCT_JEE.key, { marks: 300, maxMarks: 300, correct: 75, attempted: 75, questions: 75, timeSpent: 100 }),
  ],
});

describe("percentText", () => {
  it("shows marks −3 of 300 as −1%", () => {
    expect(percentText(-3 / 300)).toBe("−1%");
  });

  it("shows a value that rounds to −0 as 0%", () => {
    // −1 of 300 = −0.33% → rounds to −0.
    expect(percentText(-1 / 300)).toBe("0%");
  });

  it("shows whole numbers, and — for no value", () => {
    expect(percentText(0.6333)).toBe("63%");
    expect(percentText(null)).toBe("—");
  });
});

describe("durationText", () => {
  it("shows hours and minutes", () => {
    expect(durationText(5400)).toBe("1h 30m");
    expect(durationText(45 * 60 + 29)).toBe("45m");
    expect(durationText(null)).toBe("—");
  });
});

describe("months on the strip", () => {
  it("lists months that have a Paper with results, newest first", () => {
    // December has only a Paper waiting for results, so it does not appear.
    expect(monthsWithResults(NOVEMBER.papers)).toEqual(["2026-11", "2026-10"]);
  });

  it("counts a Paper nobody here attempted as having results", () => {
    const papers = [paper("2026-09", "G12 CLAT", 12, "no_attempts")];
    expect(monthsWithResults(papers)).toEqual(["2026-09"]);
  });

  it("opens on the latest month with results, or none", () => {
    expect(defaultMonth(NOVEMBER.papers)).toBe("2026-11");
    expect(defaultMonth([DEC_JEE])).toBeNull();
  });
});

describe("monthTiles (whole school)", () => {
  it("combines every Paper with results in the month", () => {
    expect(monthTiles(NOVEMBER, "2026-11", "all")).toEqual({
      // A, B and C attempted. Base = enrolled {A, D, C, E} ∪ attempted {A, B, C} = 5.
      attempted: 3,
      base: 5,
      // A −1%, B 53%; C's maximum is 0, so C is left out: (−1 + 53) / 2 = 26%.
      score: expect.closeTo(0.26, 10),
      // 12/40 = 0.3, 30/50 = 0.6, 20/20 = 1 → 1.9 / 3.
      accuracy: expect.closeTo(1.9 / 3, 10),
      // 40/75, 50/75, 20/80 = 0.5333 + 0.6667 + 0.25 = 1.45 → / 3.
      attemptRate: expect.closeTo(1.45 / 3, 10),
      // (3600 + 7200 + 5400) / 3 = 5400 s.
      timeSpent: 5400,
    });
  });

  it("formats to the tile texts", () => {
    const tiles = monthTiles(NOVEMBER, "2026-11", "all");
    expect([percentText(tiles.attempted / tiles.base), percentText(tiles.score), percentText(tiles.accuracy), percentText(tiles.attemptRate), durationText(tiles.timeSpent)]).toEqual([
      "60%", // 3 of 5
      "26%",
      "63%", // 0.6333
      "48%", // 0.4833
      "1h 30m",
    ]);
  });

  it("narrows to one grade: Attempted out of that grade's enrolled", () => {
    // Grade 11: A and B attempted; base = {A, D} ∪ {A, B} = 3.
    expect(monthTiles(NOVEMBER, "2026-11", 11)).toEqual({
      attempted: 2,
      base: 3,
      score: expect.closeTo(0.26, 10),
      accuracy: expect.closeTo(0.45, 10), // (0.3 + 0.6) / 2
      attemptRate: expect.closeTo(0.6, 10), // (0.5333 + 0.6667) / 2
      timeSpent: 5400, // (3600 + 7200) / 2
    });
    // Grade 12: only C, whose score is unknown (maximum 0).
    expect(monthTiles(NOVEMBER, "2026-11", 12)).toEqual({
      attempted: 1,
      base: 2,
      score: null,
      accuracy: 1,
      attemptRate: 0.25,
      timeSpent: 5400,
    });
  });

  it("leaves out an unknown maximum, and an unknown time or no attempted question", () => {
    const data = response({
      papers: [NOV_JEE],
      results: [
        result("A", NOV_JEE.key, { marks: 30, maxMarks: null, correct: 0, attempted: 0, questions: 75, timeSpent: null }),
        result("B", NOV_JEE.key, { marks: 150, maxMarks: 300, correct: 10, attempted: 20, questions: 75, timeSpent: 600 }),
      ],
    });
    expect(monthTiles(data, "2026-11", "all")).toEqual({
      attempted: 2,
      base: 2, // nobody enrolled: "of y" never falls below Attempted
      score: 0.5, // A's maximum is unknown: only B's 150/300
      accuracy: 0.5, // A attempted no question: only B's 10/20
      attemptRate: expect.closeTo((0 + 20 / 75) / 2, 10), // A's 0/75 counts
      timeSpent: 600, // A's time is unknown
    });
  });

  it("counts an opened-not-submitted student in Attempted and the averages", () => {
    const data = response({
      papers: [NOV_JEE],
      enrolled: [{ month: "2026-11", grade: 11, userIds: ["A", "B"] }],
      results: [
        result("A", NOV_JEE.key, { marks: 0, maxMarks: 300, correct: 0, attempted: 5, questions: 75, timeSpent: 600 }, false),
        result("B", NOV_JEE.key, { marks: 150, maxMarks: 300, correct: 5, attempted: 10, questions: 75, timeSpent: 1800 }),
      ],
    });
    // A: 0%, B: 50% → 25%. Accuracy (0 + 0.5) / 2. Time (600 + 1800) / 2.
    expect(monthTiles(data, "2026-11", "all")).toMatchObject({ attempted: 2, base: 2, score: 0.25, accuracy: 0.25, timeSpent: 1200 });
  });

  it("counts a student who sat both sessions of a merged Paper once", () => {
    const merged = paper("2026-11", "G11 JEE", 11, "results", ["nov-a", "nov-b"]);
    const results = paperResultsFrom([merged], [
      { userId: "A", quizId: "nov-a", section: "overall", submitted: false, measures: measures({ marks: 0, maxMarks: 300, timeSpent: 60 }) },
      { userId: "A", quizId: "nov-b", section: "overall", submitted: true, measures: measures({ marks: 150, maxMarks: 300, timeSpent: 600 }) },
    ]);
    const tiles = monthTiles(response({ papers: [merged], results }), "2026-11", "all");
    // Only the submitted attempt counts: 1 student, 50%, 600 s.
    expect(tiles).toMatchObject({ attempted: 1, base: 1, score: 0.5, timeSpent: 600 });
  });
});

describe("scopeLine", () => {
  it("names the month, counts only Papers with results and says when some are waiting", () => {
    expect(scopeLine(NOVEMBER.papers, "2026-11", "all")).toBe(
      "November · 2 papers · whole school · 1 more paper waiting for results",
    );
    expect(scopeLine(NOVEMBER.papers, "2026-10", "all")).toBe("October · 1 paper · whole school");
  });

  it("follows the Grade filter", () => {
    expect(scopeLine(NOVEMBER.papers, "2026-11", 12)).toBe("November · 1 paper · Grade 12");
    expect(scopeLine(NOVEMBER.papers, "2026-11", 11)).toBe("November · 1 paper · Grade 11 · 1 more paper waiting for results");
  });
});

// One student's chapter row on a Paper (only marks and maximum matter to By paper).
const chapterResult = (userId: string, paperKey: string, subject: string, chapter: string, marks: number, maxMarks: number): NvsChapterResult => ({
  userId,
  paperKey,
  subject,
  chapter,
  ...measures({ marks, maxMarks }),
  chapterOrder: null,
  priority: { engineering: null, medical: null },
});

const monthDetail = (chapters: NvsChapterResult[]): NvsMonthResponse => ({ month: "2026-11", chapters, questions: [] });

describe("byPaperRows (By paper)", () => {
  it("lists every Paper of the month, with a status row for one nobody here opened or still waiting", () => {
    const NOV_CLAT = paper("2026-11", "G12 CLAT", 12, "no_attempts");
    const data = response({ ...NOVEMBER, papers: [...NOVEMBER.papers, NOV_CLAT] });

    const rows = byPaperRows(data, "2026-11", "all", null);

    expect(rows.map((row) => [row.label, row.status])).toEqual([
      ["Grade 11 · G11 JEE", "results"],
      ["Grade 12 · G12 NEET", "results"],
      ["Grade 11 · G11 NDA", "awaiting_results"],
      ["Grade 12 · G12 CLAT", "no_attempts"],
    ]);
    expect(rows[2]).toMatchObject({ attempted: 0, score: null, accuracy: null, attemptRate: null, timeSpent: null, struggled: 0, chapters: null });
  });

  it("lists a Paper of two sessions once", () => {
    const merged = paper("2026-11", "G11 JEE", 11, "results", ["nov-a", "nov-b"]);

    expect(byPaperRows(response({ papers: [merged] }), "2026-11", "all", null)).toHaveLength(1);
  });

  it("narrows to the chosen grade", () => {
    expect(byPaperRows(NOVEMBER, "2026-11", 12, null).map((row) => row.paperKey)).toEqual([NOV_NEET.key]);
  });

  it("gives each Paper's own figures", () => {
    const [jee] = byPaperRows(NOVEMBER, "2026-11", "all", null);

    expect(jee).toMatchObject({
      paperKey: NOV_JEE.key,
      attempted: 2, // A and B (B opened without submitting)
      score: expect.closeTo(0.26, 10), // (−3/300 + 159/300) / 2 = 156/600
      accuracy: expect.closeTo(0.45, 10), // (12/40 + 30/50) / 2
      attemptRate: expect.closeTo(0.6, 10), // (40/75 + 50/75) / 2
      timeSpent: 5400, // (3600 + 7200) / 2
    });
  });

  it("counts Struggled: opened and marks 0 or below, submitted or not", () => {
    const data = response({
      papers: [NOV_JEE],
      results: [
        result("zero", NOV_JEE.key, { marks: 0, maxMarks: 300 }),
        result("negative", NOV_JEE.key, { marks: -4, maxMarks: 300 }),
        result("open-zero", NOV_JEE.key, { marks: 0, maxMarks: 300 }, false),
        result("open-scored", NOV_JEE.key, { marks: 30, maxMarks: 300 }, false),
        result("scored", NOV_JEE.key, { marks: 1, maxMarks: 300 }),
      ],
    });

    const [row] = byPaperRows(data, "2026-11", "all", null);

    // zero, negative and open-zero: "3 of 5".
    expect([row.struggled, row.attempted]).toEqual([3, 5]);
  });

  it("counts Chapters to focus on by the School average under 20%, decided on the rounded value", () => {
    const detail = monthDetail([
      // Optics: (97/250 + 0/250) / 2 = 0.194 → "19%": to focus on.
      chapterResult("A", NOV_JEE.key, "Physics", "Optics", 97, 250),
      chapterResult("B", NOV_JEE.key, "Physics", "Optics", 0, 250),
      // Waves: 49/250 = 0.196 → "20%": not.
      chapterResult("A", NOV_JEE.key, "Physics", "Waves", 49, 250),
      // Heat: (1/4 + 3/4) / 2 = 50%: not.
      chapterResult("A", NOV_JEE.key, "Physics", "Heat", 1, 4),
      chapterResult("B", NOV_JEE.key, "Physics", "Heat", 3, 4),
      // Optics in Chemistry is another chapter: 0% → to focus on.
      chapterResult("A", NOV_JEE.key, "Chemistry", "Optics", 0, 4),
    ]);

    const [jee] = byPaperRows(NOVEMBER, "2026-11", "all", detail);

    expect(jee.chapters).toEqual({ toFocusOn: 2, total: 4 });
  });

  it("shows no chapter count for a Paper whose questions carry no chapter", () => {
    const detail = monthDetail([chapterResult("A", NOV_JEE.key, "Physics", "Optics", 0, 4)]);

    const rows = byPaperRows(NOVEMBER, "2026-11", "all", detail);

    // NEET has results, but no chapter rows.
    expect(rows.find((row) => row.paperKey === NOV_NEET.key)?.chapters).toBeNull();
  });
});

describe("paperTiles (a Paper's page)", () => {
  it("uses the Paper's students only, Attempted a plain count, a merged Paper counting each student once", () => {
    const merged = paper("2026-11", "G11 JEE", 11, "results", ["nov-a", "nov-b"]);
    const other = paper("2026-11", "G11 NDA", 11, "results");
    const results = paperResultsFrom([merged, other], [
      // A sat both sessions: only the submitted one (nov-b) counts.
      { userId: "A", quizId: "nov-a", section: "overall", submitted: false, measures: measures({ marks: 0, maxMarks: 300, correct: 0, attempted: 10, questions: 75, timeSpent: 60 }) },
      { userId: "A", quizId: "nov-b", section: "overall", submitted: true, measures: measures({ marks: 150, maxMarks: 300, correct: 20, attempted: 40, questions: 75, timeSpent: 3600 }) },
      // B sat only the first session, without submitting.
      { userId: "B", quizId: "nov-a", section: "overall", submitted: false, measures: measures({ marks: -3, maxMarks: 300, correct: 1, attempted: 4, questions: 75, timeSpent: 1800 }) },
      // C sat only the other Paper: not on this Paper's page.
      { userId: "C", quizId: other.sessions[0].quizId, section: "overall", submitted: true, measures: measures({ marks: 300, maxMarks: 300, correct: 75, attempted: 75, questions: 75, timeSpent: 100 }) },
    ]);
    const data = response({
      papers: [merged, other],
      enrolled: [{ month: "2026-11", grade: 11, userIds: ["A", "B", "C", "D"] }],
      results,
    });
    // A 150/300 = 50%, B −3/300 = −1% → 24.5%. Accuracy (20/40 + 1/4) / 2 = 37.5%.
    // Attempt rate (40/75 + 4/75) / 2 = 44/150. Time (3600 + 1800) / 2 = 2700 s.
    const tiles = paperTiles(data, merged.key);
    expect(tiles.attempted).toBe(2);
    expect(tiles.score).toBeCloseTo(0.245);
    expect(tiles.accuracy).toBeCloseTo(0.375);
    expect(tiles.attemptRate).toBeCloseTo(44 / 150);
    expect(tiles.timeSpent).toBe(2700);
  });
});

describe("a Paper's page: sittings and header", () => {
  // Grade 11 JEE: September nobody here opened, October and November with
  // results, December still waiting. Grade 12 NEET is another series.
  const SEP_JEE = paper("2026-09", "G11 JEE", 11, "no_attempts");
  const PAPERS = [SEP_JEE, OCT_JEE, NOV_JEE, NOV_NEET, NOV_NDA, DEC_JEE];

  it("strips only this Paper Series' sittings with results here, newest first", () => {
    expect(paperSittings(PAPERS, OCT_JEE.key).map((sitting) => sitting.key)).toEqual([NOV_JEE.key, OCT_JEE.key]);
    expect(paperSittings(PAPERS, NOV_NEET.key).map((sitting) => sitting.key)).toEqual([NOV_NEET.key]);
  });

  it("names the Paper, its questions and marks (as most students had them) and the months the series was held", () => {
    const data = response({
      papers: PAPERS,
      results: [
        result("A", NOV_JEE.key, { questions: 75, maxMarks: 300 }),
        result("B", NOV_JEE.key, { questions: 75, maxMarks: 300 }),
        result("C", NOV_JEE.key, { questions: 90, maxMarks: 0 }),
        result("D", OCT_JEE.key, { questions: 60, maxMarks: 240 }),
      ],
    });
    expect(paperHeader(data, NOV_JEE.key)).toEqual({
      label: "Grade 11 · G11 JEE",
      month: "2026-11",
      questions: 75,
      maxMarks: 300,
      // September counts as held (results exist elsewhere); December is still waiting.
      monthsHeld: ["2026-09", "2026-10", "2026-11"],
    });
  });

  it("has no questions or marks when no result says", () => {
    const data = response({ papers: PAPERS, results: [result("A", NOV_NEET.key, { maxMarks: 0 })] });
    expect(paperHeader(data, NOV_NEET.key)).toMatchObject({ questions: null, maxMarks: null, monthsHeld: ["2026-11"] });
  });
});
