import { describe, expect, it } from "vitest";

import {
  byPaperRows,
  comparisonMonthTiles,
  comparisonPaperTiles,
  defaultMonth,
  durationText,
  enrolledByMonth,
  filterStudentRows,
  hasChapterLevel,
  hasStudentFilters,
  marksText,
  monthDetailFrom,
  monthStudentRows,
  papersWithStatus,
  studentNotes,
  NO_STUDENT_FILTERS,
  monthTiles,
  monthsWithResults,
  paperBreakdown,
  paperResultsFrom,
  paperHeader,
  paperSittings,
  paperStudentRows,
  paperTiles,
  percentText,
  previousMonthTiles,
  previousPaperTiles,
  scopeLine,
  studentsInTab,
  studentSheetNames,
  studentSheets,
  studentSubjectRows,
  subjectLabel,
  studentFilterOptions,
  studentTabCounts,
  teacherSheets,
  shortMonthName,
  yearChartComparison,
  yearChartGist,
  yearChartGistText,
  yearChartMonths,
  yearPaperOptions,
  yearScopeLine,
  NO_WEAK_SUBJECT_FILTERS,
  weakSubjectComparison,
  weakSubjectCounts,
  weakSubjectFilterOptions,
  weakSubjectSheet,
  weakSubjects,
  weakSubjectsShown,
  weakSubjectVerdict,
  directionText,
  studentDirection,
  struggledInText,
  yearCellText,
  yearStudents,
  yearStudentCounts,
  yearStudentFilterOptions,
  yearStudentsShown,
  yearStudentSubjectRows,
  yearStudentSheets,
  NO_YEAR_STUDENT_FILTERS,
  changeText,
  reportNotes,
  studentReport,
  type NvsChartFigure,
  type NvsYearStudentFilters,
  type NvsYearStudentRow,
  type NvsStudentFilters,
  type NvsWeakSubjectRow,
  type NvsStudentRow,
  type NvsCell,
  type NvsSheet,
} from "@/lib/nvs-performance-rules";
import type {
  NvsChapterResult,
  NvsComparisonPaper,
  NvsComparisonSubject,
  NvsExamPreparingFor,
  NvsMeasures,
  NvsMonthResponse,
  NvsPaperResult,
  NvsPaperStatus,
  NvsPerformancePaper,
  NvsPerformanceResponse,
  NvsPerformanceStudent,
  NvsQuestionResult,
} from "@/types/nvs-performance";

// Hand-built fixtures. Every expected value below is worked out by hand in
// the comment beside it, never by re-running the rules' own formulas.

const paper = (month: string, series: string, grade: number, status: NvsPaperStatus, quizIds = [`${month}-${series}`]): NvsPerformancePaper => ({
  key: `${month}/${series}`,
  month,
  seriesKey: series,
  seriesLabel: `Grade ${grade} · ${series}`,
  grade,
  sessions: quizIds.map((quizId, index) => ({ quizId, sessionId: `${quizId}-${index}`, sessionKey: `key-${quizId}`, name: quizId })),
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
  comparisons: null,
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

/** A download sheet as the screen shows it: figure cells back to their text (counts stay numbers). */
const cellShown = (cell: NvsCell) => {
  if (typeof cell !== "object") return cell;
  if (cell.format === "percent") return percentText(cell.number);
  if (cell.format === "duration") return durationText(cell.number * 24 * 60 * 60);
  return cell.number;
};
const shownRows = (sheet: NvsSheet) => sheet.rows.map((row) => row.map(cellShown));
const sheetShown = (sheet: NvsSheet) => ({ ...sheet, rows: shownRows(sheet) });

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

describe("marksText", () => {
  it("shows marks of the maximum, negatives with a minus sign, at most 2 decimals", () => {
    expect(marksText(-3, 300)).toBe("−3 / 300");
    expect(marksText(12.5, 300)).toBe("12.5 / 300");
    expect(marksText(1 / 3, 4)).toBe("0.33 / 4");
  });

  it("shows marks alone when the maximum is unknown or 0, and — for no marks", () => {
    expect(marksText(90, 0)).toBe("90");
    expect(marksText(90, null)).toBe("90");
    expect(marksText(null, 300)).toBe("—");
  });
});

describe("subjectLabel (#553 browser check 3)", () => {
  it("puts a space where a lower-case letter meets an upper-case one", () => {
    expect(subjectLabel("QuantitativeAptitude")).toBe("Quantitative Aptitude");
    expect(subjectLabel("LogicalReasoning")).toBe("Logical Reasoning");
    expect(subjectLabel("CurrentAffair")).toBe("Current Affair");
    expect(subjectLabel("BusinessEco")).toBe("Business Eco");
    expect(subjectLabel("GeneralAbility")).toBe("General Ability");
    expect(subjectLabel("LegalReasoning")).toBe("Legal Reasoning");
  });

  it("leaves acronyms and names already spaced or in one word as they are", () => {
    expect(subjectLabel("GK")).toBe("GK");
    expect(subjectLabel("General Knowledge")).toBe("General Knowledge");
    expect(subjectLabel("Physics")).toBe("Physics");
    expect(subjectLabel("Maths")).toBe("Maths");
  });
});

describe("durationText", () => {
  it("shows hours and minutes", () => {
    expect(durationText(5400)).toBe("1h 30m");
    expect(durationText(45 * 60 + 29)).toBe("45m");
    expect(durationText(null)).toBe("—");
  });

  it("rounds to the nearest minute (#553 browser check 4)", () => {
    expect(durationText(1788)).toBe("30m");
    expect(durationText(29 * 60 + 29)).toBe("29m");
    expect(durationText(29 * 60 + 30)).toBe("30m");
    expect(durationText(59 * 60 + 45)).toBe("1h 0m");
    expect(durationText(0)).toBe("0m");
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

describe("Compare → Previous (PF-B3)", () => {
  // Grade 11 JEE sat in August, October and November; Grade 12 NEET in August
  // and November. September had no Paper at all (a gap month); October had
  // no Grade 12 Paper.
  const AUG_JEE = paper("2026-08", "G11 JEE", 11, "results");
  const AUG_NEET = paper("2026-08", "G12 NEET", 12, "results");
  const CMP_OCT_JEE = paper("2026-10", "G11 JEE", 11, "results");
  const CMP_NOV_JEE = paper("2026-11", "G11 JEE", 11, "results");
  const CMP_NOV_NEET = paper("2026-11", "G12 NEET", 12, "results");
  const DATA = response({
    papers: [AUG_JEE, AUG_NEET, CMP_OCT_JEE, CMP_NOV_JEE, CMP_NOV_NEET],
    enrolled: [
      { month: "2026-08", grade: 11, userIds: ["A", "D"] },
      { month: "2026-08", grade: 12, userIds: ["C"] },
      { month: "2026-10", grade: 11, userIds: ["A", "D"] },
    ],
    results: [
      // A, August JEE: 150/300 = 50%, 30/60 = 50% accuracy, 60/75 = 80% attempt rate, 6000 s.
      result("A", AUG_JEE.key, { marks: 150, maxMarks: 300, correct: 30, attempted: 60, questions: 75, timeSpent: 6000 }),
      // C, August NEET: 72/720 = 10%, 18/36 = 50% accuracy, 36/180 = 20% attempt rate, 5400 s.
      result("C", AUG_NEET.key, { marks: 72, maxMarks: 720, correct: 18, attempted: 36, questions: 180, timeSpent: 5400 }),
      // A, October JEE: 60/300 = 20%, 15/50 = 30%, 50/75, 3000 s.
      result("A", CMP_OCT_JEE.key, { marks: 60, maxMarks: 300, correct: 15, attempted: 50, questions: 75, timeSpent: 3000 }),
      result("A", CMP_NOV_JEE.key, { marks: 90, maxMarks: 300, correct: 20, attempted: 50, questions: 75, timeSpent: 4000 }),
      result("C", CMP_NOV_NEET.key, { marks: 144, maxMarks: 720, correct: 30, attempted: 60, questions: 180, timeSpent: 6000 }),
    ],
  });

  describe("whole school: the last month with results, all Papers combined", () => {
    it("skips a gap month to the most recent earlier month with results", () => {
      // October's previous: September had no Paper, so August, both Papers combined.
      // A 50% and C 10% → 30%; accuracy (50% + 50%) / 2; attempt rate (80% + 20%) / 2;
      // time (6000 + 5400) / 2 = 5700 s; base = enrolled {A, D, C} ∪ attempted {A, C} = 3.
      expect(previousMonthTiles(DATA, "2026-10", "all")).toEqual({
        month: "2026-08",
        tiles: {
          attempted: 2,
          base: 3,
          score: expect.closeTo(0.3, 10),
          accuracy: expect.closeTo(0.5, 10),
          attemptRate: expect.closeTo(0.5, 10),
          timeSpent: 5700,
        },
      });
    });

    it("follows the Grade filter: the grade's last month with results", () => {
      // November, all grades → October. Grade 12 had no October Paper → August, C alone.
      expect(previousMonthTiles(DATA, "2026-11", "all")?.month).toBe("2026-10");
      expect(previousMonthTiles(DATA, "2026-11", 12)).toEqual({
        month: "2026-08",
        tiles: { attempted: 1, base: 1, score: expect.closeTo(0.1, 10), accuracy: 0.5, attemptRate: 0.2, timeSpent: 5400 },
      });
      // Grade 11 in November → October: A alone, 20%, 30%, 50/75, 3000 s; base {A, D} = 2.
      expect(previousMonthTiles(DATA, "2026-11", 11)).toEqual({
        month: "2026-10",
        tiles: { attempted: 1, base: 2, score: expect.closeTo(0.2, 10), accuracy: expect.closeTo(0.3, 10), attemptRate: expect.closeTo(50 / 75, 10), timeSpent: 3000 },
      });
    });

    it("has no previous month for the year's first month with results", () => {
      expect(previousMonthTiles(DATA, "2026-08", "all")).toBeNull();
      expect(previousMonthTiles(DATA, "2026-08", 12)).toBeNull();
    });

    it("never counts a month whose Papers are all waiting for results", () => {
      const waiting = paper("2026-09", "G11 JEE", 11, "awaiting_results");
      const data = { ...DATA, papers: [...DATA.papers, waiting] };
      expect(previousMonthTiles(data, "2026-10", "all")?.month).toBe("2026-08");
    });
  });

  describe("a Paper's page: its previous sitting", () => {
    it("is the same Paper Series' Paper in the most recent earlier month it was held, across a gap month", () => {
      // November NEET's previous sitting is August (no NEET in September or October): C, 10%, 50%, 20%, 5400 s.
      expect(previousPaperTiles(DATA, CMP_NOV_NEET.key)).toEqual({
        paperKey: AUG_NEET.key,
        month: "2026-08",
        tiles: { attempted: 1, score: expect.closeTo(0.1, 10), accuracy: 0.5, attemptRate: 0.2, timeSpent: 5400 },
      });
      // November JEE's is October: A alone, 20%, 30%, 50/75, 3000 s.
      expect(previousPaperTiles(DATA, CMP_NOV_JEE.key)).toEqual({
        paperKey: CMP_OCT_JEE.key,
        month: "2026-10",
        tiles: { attempted: 1, score: expect.closeTo(0.2, 10), accuracy: expect.closeTo(0.3, 10), attemptRate: expect.closeTo(50 / 75, 10), timeSpent: 3000 },
      });
    });

    it("is none for a series' first sitting (the page says First sitting)", () => {
      expect(previousPaperTiles(DATA, AUG_JEE.key)).toBeNull();
      expect(previousPaperTiles(DATA, AUG_NEET.key)).toBeNull();
    });

    it("counts an earlier sitting nobody here opened, with no figures", () => {
      const sepNeet = paper("2026-09", "G12 NEET", 12, "no_attempts");
      const data = { ...DATA, papers: [...DATA.papers, sepNeet] };
      expect(previousPaperTiles(data, CMP_NOV_NEET.key)).toEqual({
        paperKey: sepNeet.key,
        month: "2026-09",
        tiles: { attempted: 0, score: null, accuracy: null, attemptRate: null, timeSpent: null },
      });
    });
  });
});

describe("Compare → All JNVs and JNVs in our region (PF-B3)", () => {
  // Pooled sums for one quiz id and group, as the nightly summary table holds them.
  const pooled = (
    quizId: string,
    scope: "all" | "region",
    [scoreStudentCount, sumScore]: [number, number],
    [accuracyStudentCount, sumAccuracy]: [number, number],
    [attemptRateStudentCount, sumAttemptRate]: [number, number],
    [timeStudentCount, sumTimeSpentSeconds]: [number, number],
  ): NvsComparisonPaper => ({
    quizId,
    scope,
    scoreStudentCount,
    sumScore,
    accuracyStudentCount,
    sumAccuracy,
    attemptRateStudentCount,
    sumAttemptRate,
    timeStudentCount,
    sumTimeSpentSeconds,
  });
  const JEE = NOV_JEE.sessions[0].quizId;
  const NEET = NOV_NEET.sessions[0].quizId;
  const OCT = OCT_JEE.sessions[0].quizId;

  // November, every JNV: Grade 11 JEE pooled over 9 students (50% each on
  // average) and Grade 12 NEET sat by a single student at a tiny School (10%).
  // October JEE must never leak into November.
  const ALL_NOVEMBER = [
    pooled(JEE, "all", [9, 4.5], [8, 4.0], [9, 7.2], [9, 54000]),
    pooled(NEET, "all", [1, 0.1], [1, 0.9], [1, 0.3], [1, 1800]),
    pooled(OCT, "all", [5, 5], [5, 5], [5, 5], [5, 500]),
    // The region: JEE 2 students (0.4 → 20%), NEET 1 student (−0.05).
    pooled(JEE, "region", [2, 0.4], [2, 1.0], [2, 1.2], [2, 9000]),
    pooled(NEET, "region", [1, -0.05], [0, 0], [1, 0.1], [1, 600]),
  ];
  const DATA = response({
    ...NOVEMBER,
    comparisons: {
      papers: ALL_NOVEMBER,
      months: [
        { month: "2026-11", grade: null, scope: "all", attemptedStudentCount: 890, enrolledOrAttemptedStudentCount: 1000 },
        { month: "2026-11", grade: 11, scope: "all", attemptedStudentCount: 450, enrolledOrAttemptedStudentCount: 500 },
        { month: "2026-11", grade: 12, scope: "all", attemptedStudentCount: 440, enrolledOrAttemptedStudentCount: 500 },
        { month: "2026-11", grade: null, scope: "region", attemptedStudentCount: 70, enrolledOrAttemptedStudentCount: 80 },
        { month: "2026-11", grade: 11, scope: "region", attemptedStudentCount: 40, enrolledOrAttemptedStudentCount: null },
        { month: "2026-10", grade: null, scope: "all", attemptedStudentCount: 1, enrolledOrAttemptedStudentCount: 1 },
      ],
      subjects: [],
    },
  });

  describe("whole school: pooled over the month's Papers with results, following the Grade filter", () => {
    it("adds the Papers' sums and counts first, so a tiny School's Paper does not weigh like a big one", () => {
      // Score (4.5 + 0.1) / (9 + 1) = 46% (averaging the two Papers' 50% and
      // 10% would wrongly give 30%). Accuracy (4.0 + 0.9) / 9 = 54.4%. Attempt
      // rate (7.2 + 0.3) / 10 = 75%. Time (54000 + 1800) / 10 = 5580 s.
      // Attempted: 890 of 1000 enrolled or attempted = 89%.
      expect(comparisonMonthTiles(DATA, "2026-11", "all", "all")).toEqual({
        attempted: 0.89,
        score: expect.closeTo(0.46, 10),
        accuracy: expect.closeTo(4.9 / 9, 10),
        attemptRate: expect.closeTo(0.75, 10),
        timeSpent: 5580,
      });
    });

    it("follows the Grade filter: only the grade's Papers and the grade's Attempted row", () => {
      // Grade 11: JEE alone, 4.5 / 9 = 50%, 4.0 / 8 = 50%, 7.2 / 9 = 80%, 6000 s; 450 / 500 = 90%.
      expect(comparisonMonthTiles(DATA, "2026-11", 11, "all")).toEqual({
        attempted: 0.9,
        score: expect.closeTo(0.5, 10),
        accuracy: expect.closeTo(0.5, 10),
        attemptRate: expect.closeTo(0.8, 10),
        timeSpent: 6000,
      });
    });

    it("reads the School's region rows for JNVs in our region", () => {
      // Score (0.4 − 0.05) / 3 = 11.7%. Accuracy 1.0 / 2 = 50% (NEET has no
      // student with an accuracy). Attempt rate (1.2 + 0.1) / 3. Time 9600 / 3 = 3200 s. 70 / 80 = 87.5%.
      expect(comparisonMonthTiles(DATA, "2026-11", "all", "region")).toEqual({
        attempted: 0.875,
        score: expect.closeTo(0.35 / 3, 10),
        accuracy: expect.closeTo(0.5, 10),
        attemptRate: expect.closeTo(1.3 / 3, 10),
        timeSpent: 3200,
      });
    });

    it("has no figure where the group has no students or no known base", () => {
      // Grade 11, region: the base is unknown; Grade 12, region: no Attempted row at all.
      expect(comparisonMonthTiles(DATA, "2026-11", 11, "region")?.attempted).toBeNull();
      expect(comparisonMonthTiles(DATA, "2026-11", 12, "region")).toEqual({
        attempted: null,
        score: expect.closeTo(-0.05, 10),
        accuracy: null,
        attemptRate: expect.closeTo(0.1, 10),
        timeSpent: 600,
      });
    });

    it("pools only the Papers this School's students opened, so both sides cover the same Papers", () => {
      // Nobody here opened NEET: the comparison is JEE alone, 4.5 / 9 = 50%.
      const skipped = {
        ...DATA,
        papers: DATA.papers.map((paper) => (paper.key === NOV_NEET.key ? { ...paper, status: "no_attempts" as const } : paper)),
      };
      expect(comparisonMonthTiles(skipped, "2026-11", "all", "all")?.score).toBeCloseTo(0.5, 10);
    });

    it("is not available when the comparison figures could not be read, or the School has no region", () => {
      expect(comparisonMonthTiles({ ...DATA, comparisons: null }, "2026-11", "all", "all")).toBeNull();
      expect(comparisonMonthTiles({ ...DATA, region: null }, "2026-11", "all", "region")).toBeNull();
      expect(comparisonMonthTiles({ ...DATA, region: null }, "2026-11", "all", "all")).not.toBeNull();
    });
  });

  describe("a Paper's page: that Paper, each student counted once over its sessions", () => {
    it("pools a Paper of two sessions from its one deduplicated row, keyed under its first quiz id (PR #610 review #9)", () => {
      const merged = paper("2026-11", "G11 JEE", 11, "results", ["jee-a", "jee-b"]);
      const data = response({
        papers: [merged],
        comparisons: {
          // Sessions A and B pooled by the warehouse with each student counted
          // once: 3 students (the one who opened both counts once), 0.9 (30%).
          // Summed per session it would have been 4 students, 1.0 (25%).
          papers: [pooled("jee-a", "all", [3, 0.9], [3, 1.5], [3, 2.4], [3, 21600])],
          months: [],
          subjects: [],
        },
      });
      // 0.9 / 3 = 30%; 1.5 / 3 = 50%; 2.4 / 3 = 80%; 21600 / 3 = 7200 s.
      expect(comparisonPaperTiles(data, merged.key, "all")).toEqual({
        score: expect.closeTo(0.3, 10),
        accuracy: expect.closeTo(0.5, 10),
        attemptRate: expect.closeTo(0.8, 10),
        timeSpent: 7200,
      });
    });

    it("pools a merged Paper's one row with single-session Papers on the month tiles and the year chart, never twice", () => {
      const merged = paper("2026-11", "G11 JEE", 11, "results", ["jee-a", "jee-b"]);
      const neet = paper("2026-11", "G12 NEET", 12, "results");
      const data = response({
        papers: [merged, neet],
        results: [
          result("A", merged.key, { marks: 30, maxMarks: 300, correct: 5, attempted: 10, questions: 75, timeSpent: 3600 }),
          result("C", neet.key, { marks: 72, maxMarks: 720, correct: 5, attempted: 10, questions: 180, timeSpent: 3600 }),
        ],
        comparisons: {
          papers: [
            // The merged Paper: 3 students counted once; NEET (single session): 1 student.
            pooled("jee-a", "all", [3, 0.9], [3, 1.5], [3, 2.4], [3, 21600]),
            pooled(neet.sessions[0].quizId, "all", [1, 0.1], [1, 0.5], [1, 0.2], [1, 3600]),
          ],
          months: [],
          subjects: [],
        },
      });
      // Score (0.9 + 0.1) / 4 = 25%; accuracy 2.0 / 4 = 50%; attempt rate 2.6 / 4 = 65%; time 25200 / 4 = 6300 s.
      const expected = { score: expect.closeTo(0.25, 10), accuracy: expect.closeTo(0.5, 10), attemptRate: expect.closeTo(0.65, 10), timeSpent: 6300 };
      expect(comparisonMonthTiles(data, "2026-11", "all", "all")).toEqual({ attempted: null, ...expected });
      expect(yearChartComparison(data, "all", "all", "all")).toEqual([{ month: "2026-11", point: expected }]);
    });

    it("gives the region's figures, and none when unavailable", () => {
      // November NEET, region: one student, −5%, no accuracy, 10%, 600 s.
      expect(comparisonPaperTiles(DATA, NOV_NEET.key, "region")).toEqual({ score: expect.closeTo(-0.05, 10), accuracy: null, attemptRate: expect.closeTo(0.1, 10), timeSpent: 600 });
      expect(comparisonPaperTiles({ ...DATA, comparisons: null }, NOV_NEET.key, "all")).toBeNull();
    });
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

describe("hasChapterLevel (PF-D0: a Paper with no chapter level)", () => {
  const JEE = paper("2026-11", "G11 JEE", 11, "results", ["jee-a", "jee-b"]);
  const name = (quizId: string, section: string, chapter: string) => ({ quizId, section, chapter });

  it("has a chapter level when a section has more than 2 chapter names", () => {
    const names = [
      name("jee-a", "Physics", "Kinematics"),
      name("jee-a", "Physics", "Optics"),
      name("jee-a", "Physics", "Waves"),
      name("jee-a", "Chemistry", "Chemistry"),
    ];

    expect(hasChapterLevel(JEE, names)).toBe(true);
  });

  it("has no chapter level on a placeholder Paper with one chapter per section, named after the subject", () => {
    const names = [name("jee-a", "English", "English"), name("jee-a", "NDA Maths", "NDA Maths")];

    expect(hasChapterLevel(JEE, names)).toBe(false);
  });

  it("has no chapter level on a placeholder Paper with 2 chapter names in a section", () => {
    const names = [
      name("jee-a", "Legal Reasoning", "Legal Reasoning"),
      name("jee-a", "Legal Reasoning", "NVS G11 CLAT November Test"),
      name("jee-a", "English", "English"),
    ];

    expect(hasChapterLevel(JEE, names)).toBe(false);
  });

  it("has no chapter level when the Paper has no chapter rows at all (other Papers' rows don't count)", () => {
    const names = ["Kinematics", "Optics", "Waves"].map((chapter) => name("other-quiz", "Physics", chapter));

    expect(hasChapterLevel(JEE, [])).toBe(false);
    expect(hasChapterLevel(JEE, names)).toBe(false);
  });

  it("counts a section's chapter names over all the sessions of a merged Paper, once each", () => {
    // Session a: Kinematics, Optics; session b: Optics again (one name), Waves → 3.
    const names = [
      name("jee-a", "Physics", "Kinematics"),
      name("jee-a", "Physics", "Optics"),
      name("jee-b", "Physics", "Optics"),
      name("jee-b", "Physics", "Waves"),
    ];

    expect(hasChapterLevel(JEE, names)).toBe(true);
    expect(hasChapterLevel(JEE, names.slice(0, 3))).toBe(false);
  });
});

describe("monthDetailFrom on a merged Paper (Item 13)", () => {
  const MERGED = paper("2026-11", "G11 JEE", 11, "results", ["jee-a", "jee-b"]);
  const names = ["Kinematics", "Optics", "Waves"].map((chapter) => ({ quizId: "jee-a", section: "Physics", chapter }));
  const priority = { engineering: null, medical: null };

  it("keeps the exact counted attempt chosen by paperResultsFrom even when detail rows disagree or omit the counted session", () => {
    // Student 10: year view (overall) picked jee-a (submitted: true) over jee-b (submitted: false).
    // Student 11: year view picked jee-b (later session), which has no chapter/question rows yet, while jee-a does.
    const counted = paperResultsFrom(
      [MERGED],
      [
        { userId: "10", quizId: "jee-a", section: "overall", submitted: true, measures: measures({ marks: 80, maxMarks: 100 }) },
        { userId: "10", quizId: "jee-b", section: "overall", submitted: false, measures: measures({ marks: 10, maxMarks: 100 }) },
        { userId: "11", quizId: "jee-a", section: "overall", submitted: false, measures: measures({ marks: 20, maxMarks: 100 }) },
        { userId: "11", quizId: "jee-b", section: "overall", submitted: false, measures: measures({ marks: 0, maxMarks: 100 }) },
      ],
    );
    expect(counted.map((r) => [r.userId, r.quizId])).toEqual([
      ["10", "jee-a"],
      ["11", "jee-b"],
    ]);

    const detail = monthDetailFrom(
      "2026-11",
      [MERGED],
      [
        // Detail rows say submitted: false on both jee-a and jee-b for student 10 (would pick jee-b without countedResults),
        // and only jee-a exists for student 11 (would pick jee-a without countedResults).
        { userId: "10", quizId: "jee-a", section: "Physics", chapter: "Kinematics", submitted: false, measures: measures({ marks: 12, maxMarks: 12 }), priority },
        { userId: "10", quizId: "jee-b", section: "Physics", chapter: "Kinematics", submitted: false, measures: measures({ marks: 0, maxMarks: 12 }), priority },
        { userId: "11", quizId: "jee-a", section: "Physics", chapter: "Kinematics", submitted: false, measures: measures({ marks: 4, maxMarks: 12 }), priority },
      ],
      [
        { userId: "10", quizId: "jee-a", section: "Physics", chapter: "Kinematics", questionId: "q1", position: 0, answered: true, correct: true, timeSpent: 60, submitted: false },
        { userId: "10", quizId: "jee-b", section: "Physics", chapter: "Kinematics", questionId: "q1", position: 0, answered: false, correct: false, timeSpent: 5, submitted: false },
        { userId: "11", quizId: "jee-a", section: "Physics", chapter: "Kinematics", questionId: "q1", position: 0, answered: true, correct: false, timeSpent: 30, submitted: false },
      ],
      names,
      counted,
    );

    // Student 10 gets jee-a (marks 12, time 60); student 11's uncounted jee-a row is excluded.
    expect(detail.chapters).toEqual([
      expect.objectContaining({ userId: "10", marks: 12, timeSpent: 60 }),
    ]);
    expect(detail.questions).toEqual([
      { paperKey: MERGED.key, subject: "Physics", chapter: "Kinematics", questionNumber: 1, tookTest: 1, correct: 1, incorrect: 0, notAttempted: 0 },
    ]);
  });
});

describe("paperBreakdown (a Paper's subjects → chapters → questions)", () => {
  const subjectResult = (userId: string, subjects: [string, number, number, Partial<NvsMeasures>?][]): NvsPaperResult => ({
    ...result(userId, NOV_JEE.key, { marks: 0, maxMarks: 300 }),
    subjects: subjects.map(([subject, marks, maxMarks, more]) => ({ subject, ...measures({ marks, maxMarks, ...more }) })),
  });
  const chapter = (
    userId: string,
    subject: string,
    name: string,
    values: Partial<NvsMeasures>,
    priority: NvsChapterResult["priority"] = { engineering: null, medical: null },
  ): NvsChapterResult => ({ userId, paperKey: NOV_JEE.key, subject, chapter: name, ...measures(values), chapterOrder: null, priority });
  const question = (subject: string, chapterName: string | null, questionNumber: number, counts: [number, number, number, number], paperKey = NOV_JEE.key): NvsQuestionResult => ({
    paperKey,
    subject,
    chapter: chapterName,
    questionNumber,
    tookTest: counts[0],
    correct: counts[1],
    incorrect: counts[2],
    notAttempted: counts[3],
  });

  // November Grade 11 JEE, students A and B.
  // Subjects: Physics (10/100 + 30/100) / 2 = 20%; Chemistry (60 + 40) / 2 = 50%.
  // Physics chapters: Optics (97/250 + 0/250) / 2 = 19.4% → "19%" (to focus on);
  //   Waves 49/250 = 19.6% → "20%" (not); Heat (1/4 + 3/4) / 2 = 50%.
  // Chemistry: Atoms 0/4 = 0% (to focus on).
  const data = response({
    papers: [NOV_JEE, NOV_NEET],
    results: [
      subjectResult("A", [["Physics", 10, 100, { correct: 5, attempted: 10, questions: 25 }], ["Chemistry", 60, 100]]),
      subjectResult("B", [["Physics", 30, 100, { correct: 0, attempted: 0, questions: 25 }], ["Chemistry", 40, 100]]),
    ],
  });
  const detail: NvsMonthResponse = {
    month: "2026-11",
    chapters: [
      chapter("A", "Physics", "Heat", { marks: 1, maxMarks: 4 }),
      chapter("B", "Physics", "Heat", { marks: 3, maxMarks: 4 }),
      // Optics accuracy: A 1 of 2 = 50%, B attempted none (no accuracy) → 50%;
      // attempt rate (2/4 + 0/4) / 2 = 25%.
      chapter("A", "Physics", "Optics", { marks: 97, maxMarks: 250, correct: 1, attempted: 2, questions: 4 }, { engineering: "High", medical: "Low" }),
      chapter("B", "Physics", "Optics", { marks: 0, maxMarks: 250, correct: 0, attempted: 0, questions: 4 }, { engineering: "High", medical: "Low" }),
      chapter("A", "Physics", "Waves", { marks: 49, maxMarks: 250 }),
      chapter("A", "Chemistry", "Atoms", { marks: 0, maxMarks: 4 }),
    ],
    questions: [],
  };

  it("gives subject and chapter School averages, weakest first, chapters to focus on decided on the rounded value", () => {
    const breakdown = paperBreakdown(data, detail, NOV_JEE.key);

    expect(breakdown.chapterLevel).toBe(true);
    expect(breakdown.subjects.map((s) => [s.subject, percentText(s.score)])).toEqual([
      ["Physics", "20%"],
      ["Chemistry", "50%"],
    ]);
    expect(breakdown.subjects[0].accuracy).toBeCloseTo(0.5); // A 5/10; B attempted none.
    expect(breakdown.subjects[0].attemptRate).toBeCloseTo(0.2); // (10/25 + 0/25) / 2.
    expect(breakdown.subjects.map((s) => s.chapters.map((c) => [c.chapter, percentText(c.score), c.toFocusOn]))).toEqual([
      [
        ["Optics", "19%", true],
        ["Waves", "20%", false],
        ["Heat", "50%", false],
      ],
      [["Atoms", "0%", true]],
    ]);
    const optics = breakdown.subjects[0].chapters[0];
    expect([optics.accuracy, optics.attemptRate]).toEqual([0.5, 0.25]);
  });

  it("lists the Chapters to focus on grouped by subject, with how many of the Paper's chapters they are", () => {
    const { focus } = paperBreakdown(data, detail, NOV_JEE.key);

    // Optics and Atoms of Optics, Waves, Heat and Atoms: "2 of 4".
    expect(focus).toMatchObject({ count: 2, total: 4 });
    expect(focus?.subjects.map((group) => [group.subject, group.chapters.map((c) => c.chapter)])).toEqual([
      ["Physics", ["Optics"]],
      ["Chemistry", ["Atoms"]],
    ]);
  });

  it("has no Chapters to focus on when no chapter is under 20%", () => {
    const strong: NvsMonthResponse = { ...detail, chapters: detail.chapters.filter((c) => c.chapter === "Waves" || c.chapter === "Heat") };

    expect(paperBreakdown(data, strong, NOV_JEE.key).focus).toEqual({ count: 0, total: 2, subjects: [] });
  });

  it("gives a JEE Paper's chapters the engineering priority and a NEET Paper's the medical one; other Papers none", () => {
    const neetDetail: NvsMonthResponse = { ...detail, chapters: detail.chapters.map((c) => ({ ...c, paperKey: NOV_NEET.key })) };
    const ndaDetail: NvsMonthResponse = { ...detail, chapters: detail.chapters.map((c) => ({ ...c, paperKey: NOV_NDA.key })) };
    const priorities = (key: string, monthDetail: NvsMonthResponse) => {
      const breakdown = paperBreakdown({ ...data, papers: [NOV_JEE, NOV_NEET, NOV_NDA] }, monthDetail, key);
      return [breakdown.priorityFor, breakdown.subjects[0].chapters.map((c) => c.priority)];
    };

    // Optics High / Low; Waves and Heat carry none (a blank priority, still chapters).
    expect(priorities(NOV_JEE.key, detail)).toEqual(["JEE", ["High", null, null]]);
    expect(priorities(NOV_NEET.key, neetDetail)).toEqual(["NEET", ["Low", null, null]]);
    expect(priorities(NOV_NDA.key, ndaDetail)).toEqual([null, [null, null, null]]);
  });

  it("lists each chapter's questions with their counts, most incorrect first", () => {
    const withQuestions: NvsMonthResponse = {
      ...detail,
      questions: [
        // [took the test, correct, incorrect, did not attempt]
        question("Physics", "Optics", 1, [2, 0, 1, 1]),
        question("Physics", "Optics", 2, [2, 0, 2, 0]),
        question("Physics", "Optics", 3, [2, 1, 1, 0]),
        question("Physics", "Waves", 4, [2, 2, 0, 0]),
        question("Physics", "Optics", 9, [1, 0, 1, 0], NOV_NEET.key),
      ],
    };

    const [physics] = paperBreakdown(data, withQuestions, NOV_JEE.key).subjects;

    // Q2 has 2 incorrect; Q1 and Q3 tie on 1, in question order.
    expect(physics.chapters[0].questions).toEqual([
      { questionNumber: 2, tookTest: 2, correct: 0, incorrect: 2, notAttempted: 0 },
      { questionNumber: 1, tookTest: 2, correct: 0, incorrect: 1, notAttempted: 1 },
      { questionNumber: 3, tookTest: 2, correct: 1, incorrect: 1, notAttempted: 0 },
    ]);
    expect(physics.chapters[1].questions.map((q) => q.questionNumber)).toEqual([4]);
    expect(physics.questions).toEqual([]);
  });

  describe("teacherSheets (Download for teachers, PF-D7)", () => {
    // The JEE detail above, with Optics and Waves questions.
    const withQuestions: NvsMonthResponse = {
      ...detail,
      questions: [
        question("Physics", "Optics", 1, [2, 0, 1, 1]),
        question("Physics", "Optics", 2, [2, 0, 2, 0]),
        question("Physics", "Optics", 3, [2, 1, 1, 0]),
        question("Physics", "Waves", 4, [2, 2, 0, 0]),
      ],
    };
    const sheets = () => teacherSheets(paperBreakdown(data, withQuestions, NOV_JEE.key));

    it("names one sheet per depth, each one level deeper", () => {
      expect(sheets().map((sheet) => sheet.name)).toEqual(["Subjects", "Subjects + chapters", "Subjects + chapters + questions"]);
    });

    it("writes figures as numbers that sort: percentages and counts (#553 browser check 6)", () => {
      const [subjects, , questions] = sheets();

      expect(subjects.rows[0]).toEqual(["Physics", { number: 0.2, format: "percent" }, { number: 0.5, format: "percent" }, { number: 0.2, format: "percent" }]);
      expect(subjects.rows[1][2]).toBe("—");
      expect(questions.rows.find((row) => row[2] === "Q1")?.slice(-4)).toEqual([2, 0, 1, 1].map((number) => ({ number, format: "integer" })));
    });

    it("lists the subjects, weakest first, as on screen", () => {
      const [subjects] = sheets();

      // Physics 20%, accuracy 50%, attempt rate 20%; Chemistry 50% with no accuracy or attempt rate.
      expect(subjects.header).toEqual(["Subject", "Avg score", "Accuracy", "Attempt rate"]);
      expect(shownRows(subjects)).toEqual([
        ["Physics", "20%", "50%", "20%"],
        ["Chemistry", "50%", "—", "—"],
      ]);
    });

    it("lists each subject then its chapters, with Under 20% and the JEE priority", () => {
      const [, chapters] = sheets();

      // Optics 19% (under 20% on the rounded value), accuracy 50%, attempt rate 25%, JEE High;
      // Waves 20% (not under); Heat 50%; Atoms 0% (under). Subject rows leave Chapter blank.
      expect(chapters.header).toEqual(["Subject", "Chapter", "Avg score", "Accuracy", "Attempt rate", "Under 20%", "Priority (JEE)"]);
      expect(shownRows(chapters)).toEqual([
        ["Physics", "", "20%", "50%", "20%", "", ""],
        ["Physics", "Optics", "19%", "50%", "25%", "Yes", "High"],
        ["Physics", "Waves", "20%", "—", "—", "No", ""],
        ["Physics", "Heat", "50%", "—", "—", "No", ""],
        ["Chemistry", "", "50%", "—", "—", "", ""],
        ["Chemistry", "Atoms", "0%", "—", "—", "Yes", ""],
      ]);
    });

    it("lists each chapter's questions under it, most incorrect first, with their counts", () => {
      const [, , questions] = sheets();

      // [took the test, correct, incorrect, did not attempt]: Optics Q2 (2 incorrect), then Q1 and Q3
      // (1 each, in question order); Waves Q4. Heat and Atoms have no questions recorded.
      expect(questions.header).toEqual([
        "Subject",
        "Chapter",
        "Question",
        "Avg score",
        "Accuracy",
        "Attempt rate",
        "Under 20%",
        "Priority (JEE)",
        "Took the test",
        "Correct",
        "Incorrect",
        "Did not attempt",
      ]);
      expect(shownRows(questions)).toEqual([
        ["Physics", "", "", "20%", "50%", "20%", "", "", "", "", "", ""],
        ["Physics", "Optics", "", "19%", "50%", "25%", "Yes", "High", "", "", "", ""],
        ["Physics", "Optics", "Q2", "", "", "", "", "", 2, 0, 2, 0],
        ["Physics", "Optics", "Q1", "", "", "", "", "", 2, 0, 1, 1],
        ["Physics", "Optics", "Q3", "", "", "", "", "", 2, 1, 1, 0],
        ["Physics", "Waves", "", "20%", "—", "—", "No", "", "", "", "", ""],
        ["Physics", "Waves", "Q4", "", "", "", "", "", 2, 2, 0, 0],
        ["Physics", "Heat", "", "50%", "—", "—", "No", "", "", "", "", ""],
        ["Chemistry", "", "", "50%", "—", "—", "", "", "", "", "", ""],
        ["Chemistry", "Atoms", "", "0%", "—", "—", "Yes", "", "", "", "", ""],
      ]);
    });

    it("has no chapter sheet or chapter rows on a Paper with no chapter level", () => {
      // CLAT: Legal Reasoning 1/10 = 10%; English (2/10 + 4/10) / 2 = 30%. No accuracy or attempt rate recorded.
      const NOV_CLAT = paper("2026-11", "G12 CLAT", 12, "results");
      const clat = response({
        papers: [NOV_CLAT],
        results: [
          { ...subjectResult("A", [["English", 2, 10], ["Legal Reasoning", 1, 10]]), paperKey: NOV_CLAT.key },
          { ...subjectResult("B", [["English", 4, 10]]), paperKey: NOV_CLAT.key },
        ],
      });
      const clatDetail: NvsMonthResponse = {
        month: "2026-11",
        chapters: [],
        questions: [
          question("English", null, 1, [2, 1, 1, 0], NOV_CLAT.key),
          question("English", null, 2, [2, 0, 2, 0], NOV_CLAT.key),
          question("Legal Reasoning", null, 3, [1, 0, 0, 1], NOV_CLAT.key),
        ],
      };

      const clatSheets = teacherSheets(paperBreakdown(clat, clatDetail, NOV_CLAT.key));

      expect(clatSheets.map((sheet) => sheet.name)).toEqual(["Subjects", "Subjects + questions"]);
      expect(shownRows(clatSheets[0])).toEqual([
        ["Legal Reasoning", "10%", "—", "—"],
        ["English", "30%", "—", "—"],
      ]);
      expect(clatSheets[1].header).toEqual([
        "Subject",
        "Question",
        "Avg score",
        "Accuracy",
        "Attempt rate",
        "Took the test",
        "Correct",
        "Incorrect",
        "Did not attempt",
      ]);
      expect(shownRows(clatSheets[1])).toEqual([
        ["Legal Reasoning", "", "10%", "—", "—", "", "", "", ""],
        ["Legal Reasoning", "Q3", "", "", "", 1, 0, 0, 1],
        ["English", "", "30%", "—", "—", "", "", "", ""],
        ["English", "Q2", "", "", "", 2, 0, 2, 0],
        ["English", "Q1", "", "", "", 2, 1, 1, 0],
      ]);
    });

    it("has a Priority column only on JEE and NEET Papers", () => {
      const ndaDetail: NvsMonthResponse = { ...detail, chapters: detail.chapters.map((c) => ({ ...c, paperKey: NOV_NDA.key })) };
      const neetDetail: NvsMonthResponse = { ...detail, chapters: detail.chapters.map((c) => ({ ...c, paperKey: NOV_NEET.key })) };
      const chaptersHeader = (key: string, monthDetail: NvsMonthResponse) =>
        teacherSheets(paperBreakdown({ ...data, papers: [NOV_JEE, NOV_NEET, NOV_NDA] }, monthDetail, key))[1].header.slice(5);

      expect(chaptersHeader(NOV_NEET.key, neetDetail)).toEqual(["Under 20%", "Priority (NEET)"]);
      expect(chaptersHeader(NOV_NDA.key, ndaDetail)).toEqual(["Under 20%"]);
    });
  });

  it("goes straight from subjects to questions on a Paper with no chapter level, with no Chapters to focus on", () => {
    // CLAT: English (2/10 + 4/10) / 2 = 30%; Legal Reasoning 1/10 = 10%.
    const NOV_CLAT = paper("2026-11", "G12 CLAT", 12, "results");
    const clat = response({
      papers: [NOV_CLAT],
      results: [
        { ...subjectResult("A", [["English", 2, 10], ["Legal Reasoning", 1, 10]]), paperKey: NOV_CLAT.key },
        { ...subjectResult("B", [["English", 4, 10]]), paperKey: NOV_CLAT.key },
      ],
    });
    const clatDetail: NvsMonthResponse = {
      month: "2026-11",
      chapters: [],
      questions: [
        question("English", null, 1, [2, 1, 1, 0], NOV_CLAT.key),
        question("English", null, 2, [2, 0, 2, 0], NOV_CLAT.key),
        question("Legal Reasoning", null, 3, [1, 0, 0, 1], NOV_CLAT.key),
      ],
    };

    const breakdown = paperBreakdown(clat, clatDetail, NOV_CLAT.key);

    expect(breakdown.chapterLevel).toBe(false);
    expect(breakdown.focus).toBeNull();
    expect(breakdown.subjects.map((s) => [s.subject, percentText(s.score), s.chapters.length, s.questions.map((q) => q.questionNumber)])).toEqual([
      ["Legal Reasoning", "10%", 0, [3]],
      ["English", "30%", 0, [2, 1]],
    ]);
  });
});

describe("Students in a month (PF-E1, PF-E2, PF-E4–PF-E6)", () => {
  // November, Grade 11 JEE (maximum 300) and Grade 12 NEET (maximum 200), by hand:
  //   Asha   JEE  0 marks → 0%, submitted, 89:29 (5369 s, "1h 29m") → Struggled, Under 90 min
  //   Bala   JEE  −3 → −1%, submitted, exactly 90:00 (5400 s)     → Struggled only
  //   Chitra JEE  30 → 10%, not submitted, time unknown            → no tag, Not submitted
  //   Dev    JEE  −6 → −2%, not submitted, 100 min (6000 s)        → Struggled, Not submitted
  //   Esha   JEE  60 → 20%, submitted, 20 min (1200 s)             → Under 90 min
  //   Farah  NEET 50 of 200 → 25%, submitted, 2 h (7200 s)         → no tag
  // JEE class average: (0 − 1 − 2 + 10 + 20) / 5 = 27 / 5 = 5.4%.
  // Enrolled in November: Grade 11 Asha, Bala, Chitra, Dev, Esha, Gopal
  // (Gopal sat nothing: Absent); Grade 12 Farah, Hari (Hari sat nothing:
  // Absent). Ira joined in December: listed, but not enrolled in November.
  const JEE = paper("2026-11", "G11 JEE", 11, "results");
  const NEET = paper("2026-11", "G12 NEET", 12, "results");
  const student = (userId: string, name: string, grade: number, examPreparingFor: NvsExamPreparingFor | null, studentId: string | null = `ID-${userId}`): NvsPerformanceStudent => ({
    userId,
    name,
    studentId,
    grade,
    examPreparingFor,
  });
  const jee = (userId: string, marks: number, timeSpent: number | null, submitted = true) =>
    result(userId, JEE.key, { marks, maxMarks: 300, correct: 10, attempted: 20, questions: 75, timeSpent }, submitted);
  const MONTH = response({
    papers: [JEE, NEET],
    enrolled: [
      { month: "2026-11", grade: 11, userIds: ["asha", "bala", "chitra", "dev", "esha", "gopal"] },
      { month: "2026-11", grade: 12, userIds: ["farah", "hari"] },
    ],
    students: [
      student("asha", "Asha Bose", 11, "Engineering"),
      student("bala", "Bala Nair", 11, "Engineering"),
      student("chitra", "Chitra Rao", 11, "NDA"),
      student("dev", "Dev Shah", 11, "Engineering"),
      student("esha", "Esha Iyer", 11, null),
      student("farah", "Farah Khan", 12, "Medical"),
      student("gopal", "Gopal Das", 11, "Engineering"),
      student("hari", "Hari Menon", 12, "Medical"),
      student("ira", "Ira Sen", 11, "Engineering"),
    ],
    results: [
      jee("asha", 0, 5369),
      jee("bala", -3, 5400),
      jee("chitra", 30, null, false),
      jee("dev", -6, 6000, false),
      jee("esha", 60, 1200),
      result("farah", NEET.key, { marks: 50, maxMarks: 200, correct: 25, attempted: 50, questions: 100, timeSpent: 7200 }),
    ],
  });
  const ids = (rows: { userId: string }[]) => rows.map((row) => row.userId);

  it("opens Struggled on students who scored 0 or less, submitted or not, lowest score first", () => {
    const rows = monthStudentRows(MONTH, "2026-11", "all");

    expect(ids(studentsInTab(rows, "struggled"))).toEqual(["dev", "bala", "asha"]);
  });

  it("tags Under 90 min below a shown 1h 30m only (89:29 yes, 90:00 no, unknown time never), shortest time first", () => {
    const rows = monthStudentRows(MONTH, "2026-11", "all");

    expect(ids(studentsInTab(rows, "under90"))).toEqual(["esha", "asha"]);
    expect(rows.filter((row) => row.under90).map((row) => row.userId).sort()).toEqual(["asha", "esha"]);
  });

  it("decides Under 90 min on the shown, rounded minutes, so the tag never sits beside \"1h 30m\" (PR #610 review #6)", () => {
    const asha = monthStudentRows(MONTH, "2026-11", "all").find((row) => row.userId === "asha")!;
    expect(asha.timeSpent).toBe(5369);
    expect(durationText(asha.timeSpent)).toBe("1h 29m");
    expect(asha.under90).toBe(true);

    // 89 min 30 s (5,370 s) and 89 min 59 s round up to "1h 30m": not Under 90 min.
    for (const seconds of [5370, 5399]) {
      const rounded = response({ ...MONTH, results: [jee("asha", 0, seconds)] });
      const row = monthStudentRows(rounded, "2026-11", "all").find((candidate) => candidate.userId === "asha")!;
      expect(durationText(row.timeSpent)).toBe("1h 30m");
      expect(row.under90).toBe(false);
      expect(studentsInTab(monthStudentRows(rounded, "2026-11", "all"), "under90")).toEqual([]);
    }
  });

  it("lists All students lowest score first, with students enrolled and absent this month at the bottom, marked Absent", () => {
    const rows = monthStudentRows(MONTH, "2026-11", "all");
    const all = studentsInTab(rows, "all");

    // Dev −2%, Bala −1%, Asha 0%, Chitra 10%, Esha 20%, Farah 25%; then Gopal and Hari (A → Z).
    // Ira joined in December: not enrolled in November, so not Absent.
    expect(ids(all)).toEqual(["dev", "bala", "asha", "chitra", "esha", "farah", "gopal", "hari"]);
    expect(all.filter((row) => row.absent).map((row) => [row.userId, row.paperKey, row.score])).toEqual([
      ["gopal", null, null],
      ["hari", null, null],
    ]);
    expect(studentsInTab(rows, "struggled").some((row) => row.absent)).toBe(false);
    expect(studentsInTab(rows, "under90").some((row) => row.absent)).toBe(false);
  });

  it("narrows to the chosen grade, absent students included", () => {
    expect(ids(studentsInTab(monthStudentRows(MONTH, "2026-11", 12), "all"))).toEqual(["farah", "hari"]);
    expect(ids(studentsInTab(monthStudentRows(MONTH, "2026-11", 11), "all"))).toEqual(["dev", "bala", "asha", "chitra", "esha", "gopal"]);
  });

  it("gives each row its student, Paper and figures, with the Paper's class average", () => {
    const rows = monthStudentRows(MONTH, "2026-11", "all");
    const row = (userId: string) => rows.find((candidate) => candidate.userId === userId)!;
    const shown = (r: NvsStudentRow) => [
      r.name,
      r.studentId,
      r.grade,
      r.examPreparingFor,
      r.paperLabel,
      r.marks,
      r.maxMarks,
      percentText(r.score),
      percentText(r.classAverage),
      percentText(r.accuracy),
      percentText(r.attemptRate),
      durationText(r.timeSpent),
      r.submitted,
    ];

    // Dev: −6 of 300 = −2%; JEE class average 5.4% → 5%; 10 of 20 = 50%; 20 of 75 = 27%; 6000 s = 1h 40m.
    expect(shown(row("dev"))).toEqual(["Dev Shah", "ID-dev", 11, "Engineering", "Grade 11 · G11 JEE", -6, 300, "−2%", "5%", "50%", "27%", "1h 40m", false]);
    // Farah alone on NEET: 25% and class average 25%; 25 of 50 = 50%; 50 of 100 = 50%; 2h.
    expect(shown(row("farah"))).toEqual(["Farah Khan", "ID-farah", 12, "Medical", "Grade 12 · G12 NEET", 50, 200, "25%", "25%", "50%", "50%", "2h 0m", true]);
    expect(shown(row("gopal"))).toEqual(["Gopal Das", "ID-gopal", 11, "Engineering", null, null, null, "—", "—", "—", "—", "—", false]);
  });

  it("marks a student's score red when it is below the Paper's class average, on the shown values", () => {
    const rows = monthStudentRows(MONTH, "2026-11", "all");

    // JEE class average 5.4% → "5%": Dev −2%, Bala −1%, Asha 0% below; Chitra 10%, Esha 20% not.
    // Farah alone on NEET: 25% = 25%. Absent Gopal and Hari: no score.
    expect(rows.filter((row) => row.belowClassAverage).map((row) => row.userId).sort()).toEqual(["asha", "bala", "dev"]);
  });

  it("counts each tab", () => {
    // Struggled: Dev, Bala, Asha. Under 90 min: Esha, Asha. All: 6 with results + Gopal and Hari absent.
    expect(studentTabCounts(monthStudentRows(MONTH, "2026-11", "all"))).toEqual({ struggled: 3, under90: 2, all: 8 });
    expect(studentTabCounts(monthStudentRows(MONTH, "2026-11", 12))).toEqual({ struggled: 0, under90: 0, all: 2 });
  });

  it("lists on a Paper's page everyone who attempted it, and no absent students", () => {
    const rows = paperStudentRows(MONTH, JEE.key);

    expect(ids(studentsInTab(rows, "all"))).toEqual(["dev", "bala", "asha", "chitra", "esha"]);
    expect(studentTabCounts(rows)).toEqual({ struggled: 3, under90: 2, all: 5 });
  });

  it("does not count a mid-year joiner as absent before they joined", () => {
    // Ira (joined December) is listed but on no November enrolled list; in December she is enrolled and sat nothing.
    const DEC = paper("2026-12", "G11 JEE", 11, "results");
    const withDecember = response({
      ...MONTH,
      papers: [...MONTH.papers, DEC],
      enrolled: [...MONTH.enrolled, { month: "2026-12", grade: 11, userIds: ["asha", "ira"] }],
      results: [...MONTH.results, result("asha", DEC.key, { marks: 30, maxMarks: 300 })],
    });

    expect(monthStudentRows(withDecember, "2026-11", "all").some((row) => row.userId === "ira")).toBe(false);
    expect(monthStudentRows(withDecember, "2026-12", "all").filter((row) => row.absent).map((row) => row.userId)).toEqual(["ira"]);
  });

  describe("filters and search (PF-E4)", () => {
    const rows = monthStudentRows(MONTH, "2026-11", "all");
    const all = (filters: Partial<NvsStudentFilters>) => ids(studentsInTab(filterStudentRows(rows, { ...NO_STUDENT_FILTERS, ...filters }), "all"));

    it("keeps every row with no filter", () => {
      expect(all({})).toEqual(["dev", "bala", "asha", "chitra", "esha", "farah", "gopal", "hari"]);
    });

    it("narrows by Exam preparing for, absent students included; Not set finds students without one", () => {
      expect(all({ exam: "Engineering" })).toEqual(["dev", "bala", "asha", "gopal"]);
      expect(all({ exam: "not_set" })).toEqual(["esha"]);
    });

    it("narrows by Paper; absent students sat no Paper, so they leave the list", () => {
      expect(all({ paperKey: NEET.key })).toEqual(["farah"]);
    });

    it("searches names and student IDs, ignoring case and spaces around", () => {
      // "sha" is in Asha, Dev Shah and Esha.
      expect(all({ search: " SHA " })).toEqual(["dev", "asha", "esha"]);
      expect(all({ search: "id-hari" })).toEqual(["hari"]);
    });

    it("combines filters and search", () => {
      expect(all({ exam: "Engineering", paperKey: JEE.key, search: "a" })).toEqual(["dev", "bala", "asha"]);
      expect(all({ exam: "Medical", search: "asha" })).toEqual([]);
    });

    it("offers the exams and Papers in the list: exams in their fixed order then Not set, Papers in catalogue order", () => {
      expect(studentFilterOptions(rows)).toEqual({
        exams: ["Engineering", "Medical", "NDA", "not_set"],
        papers: [
          { key: JEE.key, label: "Grade 11 · G11 JEE" },
          { key: NEET.key, label: "Grade 12 · G12 NEET" },
        ],
      });
      // Grade 12 only: Farah and Hari are Medical; NEET is the only Paper.
      expect(studentFilterOptions(monthStudentRows(MONTH, "2026-11", 12))).toEqual({
        exams: ["Medical"],
        papers: [{ key: NEET.key, label: "Grade 12 · G12 NEET" }],
      });
    });

    it("says whether any filter is on", () => {
      expect(hasStudentFilters(NO_STUDENT_FILTERS)).toBe(false);
      expect(hasStudentFilters({ ...NO_STUDENT_FILTERS, search: "  " })).toBe(false);
      expect(hasStudentFilters({ ...NO_STUDENT_FILTERS, search: "a" })).toBe(true);
      expect(hasStudentFilters({ ...NO_STUDENT_FILTERS, exam: "CA" })).toBe(true);
      expect(hasStudentFilters({ ...NO_STUDENT_FILTERS, paperKey: JEE.key })).toBe(true);
    });
  });
});

describe("a student's subjects and chapters (PF-E3)", () => {
  // November Grade 11 JEE, by hand (subject maximum 100, except Chemistry 1000):
  //   Asha  Physics 30 → 30%   Chemistry 102 → 10.2% ("10%")   Maths −5 → −5%
  //   Bala  Physics 50 → 50%   Chemistry 106 → 10.6% ("11%")   Maths 20 → 20%
  // Class averages: Physics 40%; Chemistry 10.4% → "10%"; Maths 7.5% → "8%".
  // Red = the shown score below the shown class average: Asha Physics (30 < 40)
  // and Maths (−5 < 8); not Chemistry ("10%" = "10%", though 10.2 < 10.4).
  // Paper order from the month's questions: Maths Q1, Physics Q31, Chemistry Q61.
  // Chapters (Physics): Kinematics from Q31, Optics from Q40.
  //   Asha  Kinematics 2/20 → 10%   Optics 5/10 → 50%
  //   Bala  Kinematics 10/20 → 50%  Optics 3/10 → 30%
  // Class averages: Kinematics 30%, Optics 40%; Asha's Kinematics red.
  // NDA (no chapter level): no chapter rows in the month detail.
  const JEE = paper("2026-11", "G11 JEE", 11, "results");
  const NDA = paper("2026-11", "G11 NDA", 11, "results");
  const subject = (name: string, values: Partial<NvsMeasures>) => ({ subject: name, ...measures(values) });
  const withSubjects = (userId: string, paperKey: string, subjects: ReturnType<typeof subject>[]): NvsPaperResult => ({
    ...result(userId, paperKey, { marks: 0, maxMarks: 300 }),
    subjects,
  });
  const DATA = response({
    papers: [JEE, NDA],
    enrolled: [{ month: "2026-11", grade: 11, userIds: ["asha", "bala", "gopal"] }],
    students: [
      { userId: "asha", name: "Asha Bose", studentId: "ID-asha", grade: 11, examPreparingFor: "Engineering" },
      { userId: "bala", name: "Bala Nair", studentId: "ID-bala", grade: 11, examPreparingFor: "NDA" },
      { userId: "gopal", name: "Gopal Das", studentId: "ID-gopal", grade: 11, examPreparingFor: null },
    ],
    results: [
      withSubjects("asha", JEE.key, [
        subject("Physics", { marks: 30, maxMarks: 100, correct: 6, attempted: 10, questions: 25, timeSpent: 1800 }),
        subject("Chemistry", { marks: 102, maxMarks: 1000 }),
        subject("Maths", { marks: -5, maxMarks: 100 }),
      ]),
      withSubjects("bala", JEE.key, [
        subject("Physics", { marks: 50, maxMarks: 100 }),
        subject("Chemistry", { marks: 106, maxMarks: 1000 }),
        subject("Maths", { marks: 20, maxMarks: 100 }),
      ]),
      withSubjects("bala", NDA.key, [subject("GAT", { marks: 40, maxMarks: 200 }), subject("Maths", { marks: 10, maxMarks: 100 })]),
    ],
  });
  const chapter = (userId: string, name: string, marks: number, maxMarks: number, chapterOrder: number, timeSpent: number | null = null): NvsChapterResult => ({
    userId,
    paperKey: JEE.key,
    subject: "Physics",
    chapter: name,
    ...measures({ marks, maxMarks, correct: 1, attempted: 4, questions: 5, timeSpent }),
    chapterOrder,
    priority: { engineering: null, medical: null },
  });
  const question = (paperKey: string, subjectName: string, questionNumber: number): NvsQuestionResult => ({
    paperKey,
    subject: subjectName,
    chapter: null,
    questionNumber,
    tookTest: 2,
    correct: 1,
    incorrect: 1,
    notAttempted: 0,
  });
  const DETAIL: NvsMonthResponse = {
    month: "2026-11",
    chapters: [
      chapter("asha", "Optics", 5, 10, 40),
      chapter("asha", "Kinematics", 2, 20, 31, 600),
      chapter("bala", "Optics", 3, 10, 40),
      chapter("bala", "Kinematics", 10, 20, 31),
    ],
    questions: [
      question(JEE.key, "Chemistry", 61),
      question(JEE.key, "Physics", 31),
      question(JEE.key, "Maths", 1),
      question(NDA.key, "GAT", 1),
      question(NDA.key, "Maths", 51),
    ],
  };
  const rows = monthStudentRows(DATA, "2026-11", "all");
  const rowOf = (userId: string, paperKey: string | null) => rows.find((r) => r.userId === userId && r.paperKey === paperKey)!;
  const shown = (r: { name: string; score: number | null; classAverage: number | null; belowClassAverage: boolean }) => [
    r.name,
    percentText(r.score),
    percentText(r.classAverage),
    r.belowClassAverage,
  ];

  it("opens a student's Paper row to its subjects in paper order, each with its class average and red below it", () => {
    const subjects = studentSubjectRows(DATA, DETAIL, rowOf("asha", JEE.key));

    expect(subjects.map(shown)).toEqual([
      ["Maths", "−5%", "8%", true],
      ["Physics", "30%", "40%", true],
      ["Chemistry", "10%", "10%", false],
    ]);
    // Physics: 6 of 10 attempted correct = 60%; 10 of 25 attempted = 40%; 1800 s = 30m.
    const physics = subjects[1];
    expect([marksText(physics.marks, physics.maxMarks), percentText(physics.accuracy), percentText(physics.attemptRate), durationText(physics.timeSpent)]).toEqual([
      "30 / 100",
      "60%",
      "40%",
      "30m",
    ]);
  });

  it("opens a subject to its chapters in paper order, each with its class average and red below it", () => {
    const physics = studentSubjectRows(DATA, DETAIL, rowOf("asha", JEE.key)).find((s) => s.name === "Physics")!;

    expect(physics.chapters.map(shown)).toEqual([
      ["Kinematics", "10%", "30%", true],
      ["Optics", "50%", "40%", false],
    ]);
    // Kinematics: 2 / 20; 1 of 4 = 25%; 4 of 5 = 80%; 600 s = 10m.
    const kinematics = physics.chapters[0];
    expect([marksText(kinematics.marks, kinematics.maxMarks), percentText(kinematics.accuracy), percentText(kinematics.attemptRate), durationText(kinematics.timeSpent)]).toEqual([
      "2 / 20",
      "25%",
      "80%",
      "10m",
    ]);
    // Only Physics has chapters in the detail.
    expect(studentSubjectRows(DATA, DETAIL, rowOf("asha", JEE.key)).map((s) => [s.name, s.chapters.length])).toEqual([
      ["Maths", 0],
      ["Physics", 2],
      ["Chemistry", 0],
    ]);
  });

  it("gives a Paper with no chapter level subjects and no chapter rows", () => {
    const subjects = studentSubjectRows(DATA, DETAIL, rowOf("bala", NDA.key));

    // Bala alone on NDA: GAT 40/200 = 20%, Maths 10%, each its own class average.
    expect(subjects.map(shown)).toEqual([
      ["GAT", "20%", "20%", false],
      ["Maths", "10%", "10%", false],
    ]);
    expect(subjects.flatMap((s) => s.chapters)).toEqual([]);
  });

  it("gives an Absent row nothing to open, and keeps the results' order and no chapters before the month's detail loads", () => {
    expect(studentSubjectRows(DATA, DETAIL, rowOf("gopal", null))).toEqual([]);
    expect(studentSubjectRows(DATA, null, rowOf("asha", JEE.key)).map((s) => [s.name, s.chapters.length])).toEqual([
      ["Physics", 0],
      ["Chemistry", 0],
      ["Maths", 0],
    ]);
  });

  describe("studentSheets (the Students download, PF-E7)", () => {
    // The on-screen rows, in their on-screen order: Asha on JEE, Bala on NDA, Gopal absent.
    // Each overall result is 0 of 300 → 0%, class average 0%, Struggled; time unknown.
    const ON_SCREEN = [rowOf("asha", JEE.key), rowOf("bala", NDA.key), rowOf("gopal", null)];
    const ASHA = ["Asha Bose", "ID-asha", "Grade 11 · Engineering", "Grade 11 · G11 JEE"];
    const BALA = ["Bala Nair", "ID-bala", "Grade 11 · NDA", "Grade 11 · G11 NDA"];
    const GOPAL = ["Gopal Das", "ID-gopal", "Grade 11 · Not set", "—"];
    const OVERALL = ["0 / 300", "0%", "0%", "—", "—", "—", "Struggled"];
    const ABSENT = ["—", "—", "—", "—", "—", "—", "Absent"];
    const FIGURES = ["Marks", "Score", "Class avg", "Accuracy", "Attempt rate", "Time spent", "Notes"];

    it("gives Students, Students + subjects and Students + chapters, each one level deeper, rows as on screen", () => {
      const [students, subjects, chapters] = studentSheets(ON_SCREEN, DATA, DETAIL, "school");

      expect(sheetShown(students)).toEqual({
        name: "Students",
        header: ["Student", "Student ID", "Grade · Exam", "Paper", ...FIGURES],
        rows: [
          [...ASHA, ...OVERALL],
          [...BALA, ...OVERALL],
          [...GOPAL, ...ABSENT],
        ],
      });
      expect(sheetShown(subjects)).toEqual({
        name: "Students + subjects",
        header: ["Student", "Student ID", "Grade · Exam", "Paper", "Subject", ...FIGURES],
        rows: [
          [...ASHA, "", ...OVERALL],
          [...ASHA, "Maths", "−5 / 100", "−5%", "8%", "—", "—", "—", ""],
          [...ASHA, "Physics", "30 / 100", "30%", "40%", "60%", "40%", "30m", ""],
          [...ASHA, "Chemistry", "102 / 1000", "10%", "10%", "—", "—", "—", ""],
          [...BALA, "", ...OVERALL],
          [...BALA, "GAT", "40 / 200", "20%", "20%", "—", "—", "—", ""],
          [...BALA, "Maths", "10 / 100", "10%", "10%", "—", "—", "—", ""],
          [...GOPAL, "", ...ABSENT],
        ],
      });
      // NDA has no chapter level: Bala's subjects have no chapter rows.
      expect(sheetShown(chapters)).toEqual({
        name: "Students + chapters",
        header: ["Student", "Student ID", "Grade · Exam", "Paper", "Subject", "Chapter", ...FIGURES],
        rows: [
          [...ASHA, "", "", ...OVERALL],
          [...ASHA, "Maths", "", "−5 / 100", "−5%", "8%", "—", "—", "—", ""],
          [...ASHA, "Physics", "", "30 / 100", "30%", "40%", "60%", "40%", "30m", ""],
          [...ASHA, "Physics", "Kinematics", "2 / 20", "10%", "30%", "25%", "80%", "10m", ""],
          [...ASHA, "Physics", "Optics", "5 / 10", "50%", "40%", "25%", "80%", "—", ""],
          [...ASHA, "Chemistry", "", "102 / 1000", "10%", "10%", "—", "—", "—", ""],
          [...BALA, "", "", ...OVERALL],
          [...BALA, "GAT", "", "40 / 200", "20%", "20%", "—", "—", "—", ""],
          [...BALA, "Maths", "", "10 / 100", "10%", "10%", "—", "—", "—", ""],
          [...GOPAL, "", "", ...ABSENT],
        ],
      });
    });

    it("writes scores as percentages and times as whole minutes of a day, marks and notes as text (#553 browser check 6)", () => {
      const [, subjects] = studentSheets(ON_SCREEN, DATA, DETAIL, "school");
      const physics = subjects.rows.find((row) => row[4] === "Physics")!;

      // Physics: 30 / 100, 30%, class 40%, accuracy 60%, attempt rate 40%, 30 minutes.
      expect(physics.slice(5)).toEqual([
        "30 / 100",
        { number: 0.3, format: "percent" },
        { number: 0.4, format: "percent" },
        { number: 0.6, format: "percent" },
        { number: 0.4, format: "percent" },
        { number: 30 / 1440, format: "duration" },
        "",
      ]);
      const maths = subjects.rows.find((row) => row[4] === "Maths")!;
      expect(maths[6]).toEqual({ number: -0.05, format: "percent" });
    });

    it("on a Paper's page names the Exam in place of Grade · Exam and Paper", () => {
      const [students] = studentSheets([rowOf("asha", JEE.key)], DATA, DETAIL, "paper");

      expect(students.header).toEqual(["Student", "Student ID", "Exam", ...FIGURES]);
      expect(shownRows(students)).toEqual([["Asha Bose", "ID-asha", "Engineering", ...OVERALL]]);
    });

    it("has no chapter sheet when none of the listed Papers has a chapter level", () => {
      expect(studentSheets([rowOf("bala", NDA.key)], DATA, DETAIL, "paper").map((sheet) => sheet.name)).toEqual([
        "Students",
        "Students + subjects",
      ]);
    });

    it("names the sheets the download will hold, without building it", () => {
      expect(studentSheetNames(ON_SCREEN, DETAIL)).toEqual(["Students", "Students + subjects", "Students + chapters"]);
      expect(studentSheetNames([rowOf("bala", NDA.key)], DETAIL)).toEqual(["Students", "Students + subjects"]);
      // Before the month's detail loads no Paper is known to have chapters.
      expect(studentSheetNames(ON_SCREEN, null)).toEqual(["Students", "Students + subjects"]);
    });
  });
});

// All year (PF-A3, PF-A4, PF-F1, PF-F2, PF-F4). Grade 11 JEE was held in July,
// September and November; Grade 11 NDA in July (November's is still waiting);
// Grade 12 NEET in August, and in October nobody here opened it; Grade 12
// CLAT is still waiting for its only sitting.
const JUL_JEE = paper("2026-07", "G11 JEE", 11, "results");
const JUL_NDA = paper("2026-07", "G11 NDA", 11, "results");
const AUG_NEET = paper("2026-08", "G12 NEET", 12, "results");
const SEP_JEE = paper("2026-09", "G11 JEE", 11, "results");
const OCT_NEET = paper("2026-10", "G12 NEET", 12, "no_attempts");
const NOV_JEE_Y = paper("2026-11", "G11 JEE", 11, "results");
const NOV_NDA_Y = paper("2026-11", "G11 NDA", 11, "awaiting_results");
const NOV_CLAT_Y = paper("2026-11", "G12 CLAT", 12, "awaiting_results");
const YEAR_PAPERS = [JUL_JEE, JUL_NDA, AUG_NEET, SEP_JEE, OCT_NEET, NOV_JEE_Y, NOV_NDA_Y, NOV_CLAT_Y];

// July JEE: A 30/300 = 10%, 10/20 = 50%, 20/80 = 25%, 3600 s; B (not
// submitted) 90/300 = 30%, 15/30 = 50%, 30/80 = 37.5%, 5400 s.
// July NDA: A 60/120 = 50%, 6/8 = 75%, 8/10 = 80%, 1800 s.
// August NEET: C 72/720 = 10%, 18/36 = 50%, 36/180 = 20%, 7200 s.
// September JEE: A 150/300 = 50%, 40/50 = 80%, 50/80 = 62.5%, 6000 s.
// November JEE: A −3/300 = −1%, 12/40 = 30%, 40/80 = 50%, 3000 s.
const YEAR = response({
  papers: YEAR_PAPERS,
  results: [
    result("A", JUL_JEE.key, { marks: 30, maxMarks: 300, correct: 10, attempted: 20, questions: 80, timeSpent: 3600 }),
    result("B", JUL_JEE.key, { marks: 90, maxMarks: 300, correct: 15, attempted: 30, questions: 80, timeSpent: 5400 }, false),
    result("A", JUL_NDA.key, { marks: 60, maxMarks: 120, correct: 6, attempted: 8, questions: 10, timeSpent: 1800 }),
    result("C", AUG_NEET.key, { marks: 72, maxMarks: 720, correct: 18, attempted: 36, questions: 180, timeSpent: 7200 }),
    result("A", SEP_JEE.key, { marks: 150, maxMarks: 300, correct: 40, attempted: 50, questions: 80, timeSpent: 6000 }),
    result("A", NOV_JEE_Y.key, { marks: -3, maxMarks: 300, correct: 12, attempted: 40, questions: 80, timeSpent: 3000 }),
  ],
});

/** A chart month's figures as shown: score, accuracy, attempt rate, time; null when it has no point. */
const shown = (months: ReturnType<typeof yearChartMonths>) =>
  months.map((entry) => [
    entry.month,
    entry.point == null
      ? null
      : [percentText(entry.point.score), percentText(entry.point.accuracy), percentText(entry.point.attemptRate), durationText(entry.point.timeSpent)],
  ]);

describe("All year", () => {
  describe("yearScopeLine (PF-A4)", () => {
    it("names the first and last month with results", () => {
      expect(yearScopeLine(YEAR_PAPERS, "all")).toBe("All year · July to November");
    });

    it("follows the Grade filter", () => {
      // Grade 12: August (NEET) and October (NEET, held, nobody here opened it); November's CLAT is waiting.
      expect(yearScopeLine(YEAR_PAPERS, 12)).toBe("All year · August to October");
    });

    it("names a single month once", () => {
      expect(yearScopeLine([SEP_JEE, NOV_NDA_Y], "all")).toBe("All year · September");
    });
  });

  describe("yearChartMonths (PF-F1: one point per month with results, line breaks, never zero-filled)", () => {
    it("All papers: a point per month the School had results, every Paper of the month combined; a month without is no point", () => {
      // July: A, B on JEE and A on NDA — three student × Paper rows:
      //   score (10 + 30 + 50) / 3 = 30%; accuracy (50 + 50 + 75) / 3 = 58.3% → 58%;
      //   attempt rate (25 + 37.5 + 80) / 3 = 47.5% → 48%; time (3600 + 5400 + 1800) / 3 = 3600 s → 1h 0m.
      // October: NEET held but nobody here opened it → no point, not zero.
      expect(shown(yearChartMonths(YEAR, "all", "all"))).toEqual([
        ["2026-07", ["30%", "58%", "48%", "1h 0m"]],
        ["2026-08", ["10%", "50%", "20%", "2h 0m"]],
        ["2026-09", ["50%", "80%", "63%", "1h 40m"]],
        ["2026-10", null],
        ["2026-11", ["−1%", "30%", "50%", "50m"]],
      ]);
    });

    it("one Paper Series: its sittings only, the year's other months no point", () => {
      // Grade 11 JEE: July (10 + 30) / 2 = 20%, (50 + 50) / 2 = 50%, (25 + 37.5) / 2 = 31.25% → 31%, 4500 s → 1h 15m.
      expect(shown(yearChartMonths(YEAR, "all", "G11 JEE"))).toEqual([
        ["2026-07", ["20%", "50%", "31%", "1h 15m"]],
        ["2026-08", null],
        ["2026-09", ["50%", "80%", "63%", "1h 40m"]],
        ["2026-10", null],
        ["2026-11", ["−1%", "30%", "50%", "50m"]],
      ]);
    });

    it("a lone sitting is a single point between empty months", () => {
      // Grade 11 NDA: July only (November's is still waiting).
      expect(shown(yearChartMonths(YEAR, 11, "G11 NDA"))).toEqual([
        ["2026-07", ["50%", "75%", "80%", "30m"]],
        ["2026-08", null],
        ["2026-09", null],
        ["2026-10", null],
        ["2026-11", null],
      ]);
    });

    it("follows the Grade filter: its months and its Papers", () => {
      // Grade 12 had results in August and October (nobody here opened October's).
      expect(shown(yearChartMonths(YEAR, 12, "all"))).toEqual([
        ["2026-08", ["10%", "50%", "20%", "2h 0m"]],
        ["2026-09", null],
        ["2026-10", null],
      ]);
    });

    it("has no months before any results", () => {
      expect(yearChartMonths(response({ papers: [NOV_NDA_Y] }), "all", "all")).toEqual([]);
    });
  });

  describe("Papers held (PF-F4)", () => {
    const held = (months: ReturnType<typeof yearChartMonths>) => months.map((entry) => [shortMonthName(entry.month), entry.papersHeld]);

    it("counts each month's Papers held (results anywhere, even when nobody here opened one), not the ones still waiting", () => {
      // July JEE + NDA; August NEET; September JEE; October NEET (nobody here); November JEE (NDA and CLAT waiting).
      expect(held(yearChartMonths(YEAR, "all", "all"))).toEqual([
        ["Jul", 2],
        ["Aug", 1],
        ["Sep", 1],
        ["Oct", 1],
        ["Nov", 1],
      ]);
    });

    it("follows the Grade and Paper filters", () => {
      expect(held(yearChartMonths(YEAR, 11, "G11 JEE"))).toEqual([
        ["Jul", 1],
        ["Aug", 0],
        ["Sep", 1],
        ["Oct", 0],
        ["Nov", 1],
      ]);
      expect(held(yearChartMonths(YEAR, 12, "all"))).toEqual([
        ["Aug", 1],
        ["Sep", 0],
        ["Oct", 1],
      ]);
    });
  });

  describe("yearPaperOptions (PF-F2: the Paper filter)", () => {
    it("lists each Paper Series held this year, by grade, then label; a series still waiting for its first results is not listed", () => {
      expect(yearPaperOptions(YEAR_PAPERS, "all")).toEqual([
        { key: "G11 JEE", label: "Grade 11 · G11 JEE" },
        { key: "G11 NDA", label: "Grade 11 · G11 NDA" },
        { key: "G12 NEET", label: "Grade 12 · G12 NEET" },
      ]);
    });

    it("lists only the grade's Paper Series under the Grade filter", () => {
      expect(yearPaperOptions(YEAR_PAPERS, 12)).toEqual([{ key: "G12 NEET", label: "Grade 12 · G12 NEET" }]);
    });
  });
});

describe("All year charts: Compare → All JNVs and JNVs in our region (PF-F3)", () => {
  // Pooled score, accuracy, attempt rate and time sums for one quiz id and group, as the nightly summary table holds them.
  const sums = (
    quizId: string,
    scope: "all" | "region",
    count: number,
    [sumScore, sumAccuracy, sumAttemptRate, sumTimeSpentSeconds]: [number, number, number, number],
  ): NvsComparisonPaper => ({
    quizId,
    scope,
    scoreStudentCount: count,
    sumScore,
    accuracyStudentCount: count,
    sumAccuracy,
    attemptRateStudentCount: count,
    sumAttemptRate,
    timeStudentCount: count,
    sumTimeSpentSeconds,
  });
  const quiz = (p: NvsPerformancePaper) => p.sessions[0].quizId;

  // Every JNV, against YEAR's School figures (score, accuracy, attempt rate, time):
  //   July    JEE 10 students + NDA 5: score (2.0 + 2.5) / 15 = 30%; accuracy (6 + 3) / 15 = 60%;
  //           attempt rate (4 + 3) / 15 = 46.7% → 47%; time (36000 + 18000) / 15 = 3600 s → 1h 0m.
  //           (School: 30%, 58%, 48%, 1h 0m.)
  //   August  NEET 5: 0.52 / 5 = 10.4% → "10%"; 50%; 20%; 7200 s → 2h 0m. (School: 10%, 50%, 20%, 2h 0m.)
  //   Sept.   JEE 10: 40%; 90%; 60%; 66000 / 10 = 6600 s → 1h 50m. (School: 50%, 80%, 63%, 1h 40m.)
  //   October NEET 20: 50% — but nobody here opened it, so the School has no point and neither does the group.
  //   Nov.    JEE 10: 10%; 30%; 50%; 29990 / 10 = 2999 s → 49m. (School: −1%, 30%, 50%, 50m.)
  // JNVs in our region: July JEE only, 2 students: 0.6 / 2 = 30%, 1.0 / 2 = 50%, 0.6 / 2 = 30%, 7200 / 2 = 1h 0m.
  const DATA = response({
    ...YEAR,
    comparisons: {
      papers: [
        sums(quiz(JUL_JEE), "all", 10, [2.0, 6, 4, 36000]),
        sums(quiz(JUL_NDA), "all", 5, [2.5, 3, 3, 18000]),
        sums(quiz(AUG_NEET), "all", 5, [0.52, 2.5, 1, 36000]),
        sums(quiz(SEP_JEE), "all", 10, [4, 9, 6, 66000]),
        sums(quiz(OCT_NEET), "all", 20, [10, 10, 10, 72000]),
        sums(quiz(NOV_JEE_Y), "all", 10, [1, 3, 5, 29990]),
        sums(quiz(JUL_JEE), "region", 2, [0.6, 1.0, 0.6, 7200]),
      ],
      months: [],
      subjects: [],
    },
  });

  /** A comparison line's months as shown: score, accuracy, attempt rate, time; null where the line breaks. */
  const groupShown = (months: ReturnType<typeof yearChartComparison>) =>
    months?.map((entry) => [
      entry.month,
      entry.point == null
        ? null
        : [percentText(entry.point.score), percentText(entry.point.accuracy), percentText(entry.point.attemptRate), durationText(entry.point.timeSpent)],
    ]);

  it("pools the group over the same Papers as each School point, and breaks at the same months", () => {
    expect(groupShown(yearChartComparison(DATA, "all", "all", "all"))).toEqual([
      ["2026-07", ["30%", "60%", "47%", "1h 0m"]],
      ["2026-08", ["10%", "50%", "20%", "2h 0m"]],
      ["2026-09", ["40%", "90%", "60%", "1h 50m"]],
      // The group has October figures, but the School line breaks there, so the group's does too.
      ["2026-10", null],
      ["2026-11", ["10%", "30%", "50%", "50m"]],
    ]);
  });

  it("follows the Paper and Grade filters", () => {
    // Grade 11 JEE: July is JEE alone, 2.0 / 10 = 20%, 6 / 10 = 60%, 4 / 10 = 40%, 3600 s.
    expect(groupShown(yearChartComparison(DATA, "all", "G11 JEE", "all"))).toEqual([
      ["2026-07", ["20%", "60%", "40%", "1h 0m"]],
      ["2026-08", null],
      ["2026-09", ["40%", "90%", "60%", "1h 50m"]],
      ["2026-10", null],
      ["2026-11", ["10%", "30%", "50%", "50m"]],
    ]);
    expect(groupShown(yearChartComparison(DATA, 12, "all", "all"))).toEqual([
      ["2026-08", ["10%", "50%", "20%", "2h 0m"]],
      ["2026-09", null],
      ["2026-10", null],
    ]);
  });

  it("is never zero-filled: a month the group has no students for is no point", () => {
    // The region only has July's JEE.
    expect(groupShown(yearChartComparison(DATA, "all", "all", "region"))).toEqual([
      ["2026-07", ["30%", "50%", "30%", "1h 0m"]],
      ["2026-08", null],
      ["2026-09", null],
      ["2026-10", null],
      ["2026-11", null],
    ]);
  });

  it("has no group figure on a chart where the School's own figure is unknown", () => {
    // September's maximum marks unknown: the School has no score that month, so the Average score line breaks there for the group too.
    const data = response({
      ...DATA,
      results: DATA.results.map((r) => (r.paperKey === SEP_JEE.key ? { ...r, overall: { ...r.overall, maxMarks: null } } : r)),
    });
    expect(groupShown(yearChartComparison(data, "all", "G11 JEE", "all"))?.[2]).toEqual(["2026-09", ["—", "90%", "60%", "1h 50m"]]);
  });

  it("is not available when the figures could not be read, or the School has no region", () => {
    expect(yearChartComparison({ ...DATA, comparisons: null }, "all", "all", "all")).toBeNull();
    expect(yearChartComparison({ ...DATA, region: null }, "all", "all", "region")).toBeNull();
  });

  describe("the gist line", () => {
    const gist = (figure: NvsChartFigure, scope: "all" | "region" = "all", paperFilter = "all") =>
      yearChartGistText(
        scope,
        yearChartGist(yearChartMonths(DATA, "all", paperFilter), yearChartComparison(DATA, "all", paperFilter, scope)!, figure),
      );

    it("counts the months the School is at or above the group, on the rounded figures as shown", () => {
      // Average score: Jul 30% = 30%; Aug 10% vs 10.4% shown "10%" (at, as shown); Sep 50% > 40%; Nov −1% < 10%.
      expect(gist("score")).toBe("At or above the all-JNV average in 3 of 4 months");
      // Accuracy: Jul 58% < 60%; Aug 50% = 50%; Sep 80% < 90%; Nov 30% = 30%.
      expect(gist("accuracy")).toBe("At or above the all-JNV average in 2 of 4 months");
      // Attempt rate: Jul 48% > 47%; Aug 20% = 20%; Sep 63% > 60%; Nov 50% = 50%.
      expect(gist("attemptRate")).toBe("At or above the all-JNV average in 4 of 4 months");
      // Time spent: Jul 1h 0m = 1h 0m; Aug 2h 0m = 2h 0m; Sep 1h 40m < 1h 50m; Nov 50m > 49m (2999 s shows 49m).
      expect(gist("timeSpent")).toBe("At or above the all-JNV average in 3 of 4 months");
    });

    it("counts only months where both the School and the group have a figure", () => {
      // The region has July alone: School 30% vs region 30%.
      expect(gist("score", "region")).toBe("At or above the region average in 1 of 1 month");
    });

    it("says nothing when no month has both figures", () => {
      // Grade 11 NDA, region: nothing.
      expect(gist("score", "region", "G11 NDA")).toBeNull();
    });
  });
});

// Subjects weak again and again (PF-G1–PF-G3, PF-G5). Every student result
// carries per-subject marks of 100 (or 1000 for the rounding cases), so a
// subject's School average on a sitting is worked out beside it.
//
// Grade 12 NEET: July, September, November (August and October are gaps).
//   Physics   Jul 10%, Sep 15%, Nov 60%      → under 20% in Jul, Sep → weak
//   Chemistry Jul 5%,  Sep 5%,  Nov 5%       → under 20% in all three → weak
//   Biology   Jul 80%, Sep 5%,  Nov 10%      → under 20% in Sep, Nov → weak
//   3 weak subjects.
// Grade 12 JEE: August to November (four sittings; the last 3 are Sep–Nov);
// December is still waiting for results.
//   Physics     Aug 10%, Sep 50%, Oct (15 + 20) / 2 = 17.5% → "18%", Nov 19%
//               → under 20% in Oct, Nov → weak (August's 10% is outside the last 3)
//   Chemistry   Aug 50%, Sep 196/1000 = 19.6% → "20%" (not under), Oct 194/1000 = 19.4% → "19%", Nov 50%
//               → under 20% in Oct only → not weak
//   Mathematics Aug 50%, Sep 10%, Oct 50%, Nov 10% → under 20% in Sep, Nov → weak
//   2 weak subjects.
// Grade 11 JEE: October and November only; Physics 5% both → Not enough sittings.
const W_NEET = (month: string) => paper(month, "G12 NEET", 12, "results");
const W_JEE12 = (month: string) => paper(month, "G12 JEE", 12, "results");
const W_JEE11 = (month: string) => paper(month, "G11 JEE", 11, "results");
const W_PAPERS = [
  W_NEET("2026-07"),
  W_JEE12("2026-08"),
  W_NEET("2026-09"),
  W_JEE12("2026-09"),
  W_JEE12("2026-10"),
  W_JEE11("2026-10"),
  W_NEET("2026-11"),
  W_JEE12("2026-11"),
  W_JEE11("2026-11"),
  paper("2026-12", "G12 JEE", 12, "awaiting_results"),
];

/** A result whose subjects are [name, marks, max marks], in the order the warehouse happened to list them. */
const withSubjects = (userId: string, paperKey: string, subjects: [string, number, number][]): NvsPaperResult => ({
  ...result(userId, paperKey, { marks: 1, maxMarks: 1 }),
  subjects: subjects.map(([name, marks, maxMarks]) => ({ subject: name, ...measures({ marks, maxMarks }) })),
});

const WEAK = response({
  papers: W_PAPERS,
  results: [
    withSubjects("C", "2026-07/G12 NEET", [["Biology", 80, 100], ["Chemistry", 5, 100], ["Physics", 10, 100]]),
    withSubjects("C", "2026-09/G12 NEET", [["Biology", 5, 100], ["Chemistry", 5, 100], ["Physics", 15, 100]]),
    withSubjects("C", "2026-11/G12 NEET", [["Biology", 10, 100], ["Chemistry", 5, 100], ["Physics", 60, 100]]),
    withSubjects("A", "2026-08/G12 JEE", [["Mathematics", 50, 100], ["Chemistry", 50, 100], ["Physics", 10, 100]]),
    withSubjects("A", "2026-09/G12 JEE", [["Mathematics", 10, 100], ["Chemistry", 196, 1000], ["Physics", 50, 100]]),
    withSubjects("A", "2026-10/G12 JEE", [["Mathematics", 50, 100], ["Chemistry", 194, 1000], ["Physics", 15, 100]]),
    withSubjects("B", "2026-10/G12 JEE", [["Physics", 20, 100]]),
    withSubjects("A", "2026-11/G12 JEE", [["Mathematics", 10, 100], ["Chemistry", 50, 100], ["Physics", 19, 100]]),
    withSubjects("D", "2026-10/G11 JEE", [["Physics", 5, 100]]),
    withSubjects("D", "2026-11/G11 JEE", [["Physics", 5, 100]]),
  ],
});

/** A weak-subjects row as shown: Grade · Paper, subject, each cell ("18%", red as "18%!", "—"), and the verdict. */
const weakShown = (rows: NvsWeakSubjectRow[]) =>
  rows.map((row) => [
    row.seriesLabel,
    row.subject,
    ...row.cells.map((cell) => `${percentText(cell.score)}${cell.under20 ? "!" : ""}`),
    weakSubjectVerdict(row),
  ]);

describe("Subjects weak again and again (PF-G1–PF-G3, PF-G5)", () => {
  it("has a column per month with results and a row per Paper Series and subject, with each sitting's School average", () => {
    const table = weakSubjects(WEAK, "all");

    // December's Grade 12 JEE is still waiting: no column.
    expect(table.months).toEqual(["2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]);
    // Groups by weak-subject count (NEET 3, Grade 12 JEE 2, Grade 11 JEE 0); subjects in paper order.
    expect(weakShown(table.rows)).toEqual([
      ["Grade 12 · G12 NEET", "Physics", "10%!", "—", "15%!", "—", "60%", "Under 20% in Jul, Sep"],
      ["Grade 12 · G12 NEET", "Chemistry", "5%!", "—", "5%!", "—", "5%!", "Under 20% in Jul, Sep, Nov"],
      ["Grade 12 · G12 NEET", "Biology", "80%", "—", "5%!", "—", "10%!", "Under 20% in Sep, Nov"],
      ["Grade 12 · G12 JEE", "Physics", "—", "10%!", "50%", "18%!", "19%!", "Under 20% in Oct, Nov"],
      ["Grade 12 · G12 JEE", "Chemistry", "—", "50%", "20%", "19%!", "50%", "Under 20% in Oct"],
      ["Grade 12 · G12 JEE", "Mathematics", "—", "50%", "10%!", "50%", "10%!", "Under 20% in Sep, Nov"],
      ["Grade 11 · G11 JEE", "Physics", "—", "—", "—", "5%!", "5%!", "Not enough sittings"],
    ]);
  });

  it("is weak again and again at 2 of the last 3 sittings, not at 1 of 3, nor with fewer than 3 sittings", () => {
    const weak = Object.fromEntries(weakSubjects(WEAK, "all").rows.map((row) => [row.key, row.weak]));

    expect(weak).toEqual({
      // Jul, Sep, Nov are the last 3 sittings over the gap months: 2 of 3, 3 of 3, 2 of 3.
      "G12 NEET|Physics": true,
      "G12 NEET|Chemistry": true,
      "G12 NEET|Biology": true,
      // 2 of the last 3 (Sep–Nov); August, also under 20%, is a fourth sitting back.
      "G12 JEE|Physics": true,
      // 19.6% shows "20%", not under 20%; 19.4% shows "19%": 1 of 3.
      "G12 JEE|Chemistry": false,
      "G12 JEE|Mathematics": true,
      // Under 20% in both, but only 2 sittings.
      "G11 JEE|Physics": false,
    });
  });

  it("says Not under 20% when none of the last 3 sittings is under 20%", () => {
    const fine = response({
      papers: [W_JEE11("2026-09"), W_JEE11("2026-10"), W_JEE11("2026-11")],
      results: ["2026-09", "2026-10", "2026-11"].map((month) => withSubjects("D", `${month}/G11 JEE`, [["Physics", 20, 100]])),
    });

    expect(weakShown(weakSubjects(fine, "all").rows)).toEqual([
      ["Grade 11 · G11 JEE", "Physics", "20%", "20%", "20%", "Not under 20%"],
    ]);
  });

  it("counts the Paper Series' last 3 sittings, even one where the subject has no result", () => {
    // Grade 11 JEE: Aug, Sep, Oct, Nov. Biology is on August and September
    // only (5%, 10%): of the series' last 3 (Sep, Oct, Nov) it is under 20% in
    // Sep alone → not weak; August is outside the window. Physics has no result
    // in October: under 20% in Sep and Nov (2 of 3) → weak.
    const months = ["2026-08", "2026-09", "2026-10", "2026-11"];
    const gaps = response({
      papers: months.map(W_JEE11),
      results: [
        withSubjects("D", "2026-08/G11 JEE", [["Physics", 50, 100], ["Biology", 5, 100]]),
        withSubjects("D", "2026-09/G11 JEE", [["Physics", 10, 100], ["Biology", 10, 100]]),
        withSubjects("D", "2026-10/G11 JEE", [["Chemistry", 50, 100]]),
        withSubjects("D", "2026-11/G11 JEE", [["Physics", 15, 100], ["Chemistry", 50, 100]]),
      ],
    });

    expect(weakShown(weakSubjects(gaps, "all").rows)).toEqual([
      ["Grade 11 · G11 JEE", "Physics", "50%", "10%!", "—", "15%!", "Under 20% in Sep, Nov"],
      ["Grade 11 · G11 JEE", "Chemistry", "—", "—", "50%", "50%", "Not under 20%"],
      ["Grade 11 · G11 JEE", "Biology", "5%!", "10%!", "—", "—", "Under 20% in Sep"],
    ]);
    expect(weakSubjects(gaps, "all").rows.map((row) => [row.subject, row.weak])).toEqual([
      ["Physics", true],
      ["Chemistry", false],
      ["Biology", false],
    ]);
  });

  it("counts a sitting with results elsewhere that nobody here opened (no_attempts) in the last 3 sittings window (Item 5)", () => {
    // Grade 11 JEE held in Aug (results: 10%), Sep (results: 15%), Oct (results: 50%),
    // Nov (no_attempts: results exist elsewhere, nobody at this school opened it),
    // Dec (closed_no_results: not held), Jan (awaiting_results: not ready).
    // Last 3 sittings with results anywhere are Sep, Oct, Nov — Aug MUST NOT slide in!
    const data = response({
      papers: [
        paper("2026-08", "G11 JEE", 11, "results"),
        paper("2026-09", "G11 JEE", 11, "results"),
        paper("2026-10", "G11 JEE", 11, "results"),
        paper("2026-11", "G11 JEE", 11, "no_attempts"),
        paper("2026-12", "G11 JEE", 11, "closed_no_results"),
        paper("2027-01", "G11 JEE", 11, "awaiting_results"),
      ],
      results: [
        withSubjects("D", "2026-08/G11 JEE", [["Physics", 10, 100]]),
        withSubjects("D", "2026-09/G11 JEE", [["Physics", 15, 100]]),
        withSubjects("D", "2026-10/G11 JEE", [["Physics", 50, 100]]),
      ],
    });

    const table = weakSubjects(data, "all");
    expect(table.months).toEqual(["2026-08", "2026-09", "2026-10", "2026-11"]);
    expect(table.rows).toHaveLength(1);
    expect(table.rows[0].enoughSittings).toBe(true);
    expect(table.rows[0].under20Months).toEqual(["2026-09"]);
    expect(table.rows[0].weak).toBe(false);
    expect(weakSubjectVerdict(table.rows[0])).toBe("Under 20% in Sep");
  });

  it("follows the Grade filter: its Paper Series, over its months with results", () => {
    const table = weakSubjects(WEAK, 11);

    expect(table.months).toEqual(["2026-10", "2026-11"]);
    expect(weakShown(table.rows)).toEqual([["Grade 11 · G11 JEE", "Physics", "5%!", "5%!", "Not enough sittings"]]);
  });

  describe("Compare → All JNVs and JNVs in our region (PF-G4)", () => {
    const subjectSums = (quizId: string, scope: "all" | "region", subject: string, count: number, sumScore: number): NvsComparisonSubject => ({
      quizId,
      scope,
      subject,
      scoreStudentCount: count,
      sumScore,
    });
    // Grade 12 JEE Physics (School: Aug 10%, Sep 50%, Oct 18%, Nov 19%):
    //   All JNVs: no August row; Sep 4 students, −0.2 → −5%; Oct 100, 25 → 25%;
    //   Nov 50, 10.5 → 21% (the warehouse wrote " physics" — the same subject).
    //   Region: Oct 3 students, 0.3 → 10%.
    // An all-JNV row for July's NEET Physics (10%) must not leak into the G12 JEE row.
    const COMPARED = response({
      ...WEAK,
      comparisons: {
        papers: [],
        months: [],
        subjects: [
          subjectSums("2026-09-G12 JEE", "all", "Physics", 4, -0.2),
          subjectSums("2026-10-G12 JEE", "all", "Physics", 100, 25),
          subjectSums("2026-11-G12 JEE", "all", " physics", 50, 10.5),
          subjectSums("2026-10-G12 JEE", "region", "Physics", 3, 0.3),
          subjectSums("2026-07-G12 NEET", "all", "Physics", 10, 1),
          // Every JNV sat Chemistry on Grade 11 JEE, but nobody here did: no row, no figure.
          subjectSums("2026-10-G11 JEE", "all", "Chemistry", 10, 9),
        ],
      },
    });
    const figures = (scope: "all" | "region") => {
      const { rows } = weakSubjects(COMPARED, "all");
      const compared = weakSubjectComparison(COMPARED, rows, scope);
      return compared && Object.fromEntries(rows.map((row) => [row.key, compared.get(row.key)!.map(percentText)]));
    };

    it("gives the group's figure for the same sitting and subject under each cell the School has a figure in", () => {
      expect(figures("all")?.["G12 JEE|Physics"]).toEqual(["—", "—", "−5%", "25%", "21%"]);
      expect(figures("all")?.["G12 NEET|Physics"]).toEqual(["10%", "—", "—", "—", "—"]);
      expect(figures("region")?.["G12 JEE|Physics"]).toEqual(["—", "—", "—", "10%", "—"]);
      expect(Object.keys(figures("all")!)).not.toContain("G11 JEE|Chemistry");
    });

    it("reads a merged sitting's one deduplicated subject row, keyed under the Paper's first quiz id (PR #610 review #9)", () => {
      const twoSessions = response({
        ...WEAK,
        papers: WEAK.papers.map((p) =>
          p.key === "2026-10/G12 JEE" ? { ...p, sessions: [...p.sessions, { ...p.sessions[0], quizId: "2026-10-G12 JEE-b", sessionId: "b" }] } : p,
        ),
        comparisons: {
          papers: [],
          months: [],
          // October G12 JEE was set up as two sessions: one row, each student counted once (80 students, 20 → 25%).
          subjects: [subjectSums("2026-10-G12 JEE", "all", "Physics", 80, 20)],
        },
      });
      const { rows } = weakSubjects(twoSessions, "all");
      const compared = weakSubjectComparison(twoSessions, rows, "all")!;
      expect(compared.get("G12 JEE|Physics")!.map(percentText)).toEqual(["—", "—", "—", "25%", "—"]);
    });

    it("never changes what counts as weak: rows, verdicts and counts are the same with comparisons", () => {
      expect(weakSubjects(COMPARED, "all")).toEqual(weakSubjects(WEAK, "all"));
      expect(weakSubjectCounts(weakSubjects(COMPARED, "all").rows)).toEqual({ weak: 5, all: 7 });
    });

    it("is not available when the figures could not be read, or the School has no region", () => {
      const { rows } = weakSubjects(COMPARED, "all");
      expect(weakSubjectComparison({ ...COMPARED, comparisons: null }, rows, "all")).toBeNull();
      expect(weakSubjectComparison({ ...COMPARED, region: null }, rows, "region")).toBeNull();
    });
  });

  describe("views and filters (PF-G3)", () => {
    const { rows } = weakSubjects(WEAK, "all");
    const named = (shown: NvsWeakSubjectRow[]) => shown.map((row) => row.key);

    it("counts the subjects weak again and again and all subjects", () => {
      expect(weakSubjectCounts(rows)).toEqual({ weak: 5, all: 7 });
    });

    it("Weak again and again lists only those subjects, in the table's order; All subjects lists every row", () => {
      expect(named(weakSubjectsShown(rows, "weak", NO_WEAK_SUBJECT_FILTERS))).toEqual([
        "G12 NEET|Physics",
        "G12 NEET|Chemistry",
        "G12 NEET|Biology",
        "G12 JEE|Physics",
        "G12 JEE|Mathematics",
      ]);
      expect(weakSubjectsShown(rows, "all", NO_WEAK_SUBJECT_FILTERS)).toHaveLength(7);
    });

    it("narrows by Subject and by Paper", () => {
      expect(named(weakSubjectsShown(rows, "all", { subject: "Physics", seriesKey: "all" }))).toEqual([
        "G12 NEET|Physics",
        "G12 JEE|Physics",
        "G11 JEE|Physics",
      ]);
      expect(named(weakSubjectsShown(rows, "weak", { subject: "all", seriesKey: "G12 JEE" }))).toEqual([
        "G12 JEE|Physics",
        "G12 JEE|Mathematics",
      ]);
      expect(named(weakSubjectsShown(rows, "weak", { subject: "Physics", seriesKey: "G11 JEE" }))).toEqual([]);
    });

    it("offers each subject (paper order) and each Paper Series (by grade, then label) of the rows", () => {
      expect(weakSubjectFilterOptions(rows)).toEqual({
        subjects: ["Physics", "Chemistry", "Mathematics", "Biology"],
        papers: [
          { key: "G11 JEE", label: "Grade 11 · G11 JEE" },
          { key: "G12 JEE", label: "Grade 12 · G12 JEE" },
          { key: "G12 NEET", label: "Grade 12 · G12 NEET" },
        ],
      });
    });
  });

  describe("weakSubjectSheet (the download, PF-G5)", () => {
    it("writes run-together subject names with spaces (display only)", () => {
      const table = weakSubjects(WEAK, "all");
      const renamed = table.rows.slice(0, 1).map((row) => ({ ...row, subject: "LogicalReasoning" }));

      expect(weakSubjectSheet(table.months, renamed).rows[0][1]).toBe("Logical Reasoning");
    });

    it("is one sheet of the rows given (as filtered and sorted on screen, every row), figures as shown", () => {
      const table = weakSubjects(WEAK, "all");
      const onScreen = weakSubjectsShown(table.rows, "all", { subject: "Physics", seriesKey: "all" });

      const sheet = weakSubjectSheet(table.months, onScreen);

      expect(sheet.name).toBe("Subjects weak again and again");
      expect(sheet.header).toEqual(["Grade · Paper", "Subject", "Jul", "Aug", "Sep", "Oct", "Nov", "Last 3 sittings", "Weak again and again"]);
      expect(shownRows(sheet)).toEqual([
        ["Grade 12 · G12 NEET", "Physics", "10%", "—", "15%", "—", "60%", "Under 20% in Jul, Sep", "Yes"],
        ["Grade 12 · G12 JEE", "Physics", "—", "10%", "50%", "18%", "19%", "Under 20% in Oct, Nov", "Yes"],
        ["Grade 11 · G11 JEE", "Physics", "—", "—", "—", "5%", "5%", "Not enough sittings", "No"],
      ]);
    });
  });
});

// Students over the year (PF-H1, PF-H2, PF-H4).
describe("Students over the year", () => {
  // Grade 12 JEE is held July to November (December still waiting for
  // results); Grade 11 NEET in September and November only. Marks are out of
  // 100, so a score is the marks as a percentage.
  //
  //   Asha  (G12, Engineering; enrolled Jul–Nov) JEE: Jul 50, Aug —, Sep 0, Oct −5, Nov 30
  //         last 3 sittings Sep, Oct, Nov: struggled Sep, Oct → 2 of 3 → Struggling
  //         last 3 attempted 0, −5, 30 → down then up → Up and down
  //   Bala  (G12, Medical; joined in October: enrolled Oct, Nov) JEE: Oct 0, Nov −10
  //         Jul–Sep blank (before joining); struggled in both sittings since joining → Struggling;
  //         2 attempted → Not enough tests
  //   Chen  (G11, no exam; enrolled Sep, Nov) NEET: Sep 40, Nov 0
  //         Jul, Aug, Oct blank (NEET not held); 1 of 2 → not Struggling; Not enough tests
  //   Dev   (G12, Engineering; enrolled Jul–Nov) JEE: Jul 20, Aug 30, Sep 40, Oct —, Nov 0
  //         last 3 sittings Sep (no), Oct (not attempted: no), Nov (yes) → 1 of 3 → not Struggling
  //         last 3 attempted 30, 40, 0 → Up and down
  //   Esha  (G12, Engineering; on no enrolled list: joined with her first result, September) JEE: Sep 90, Oct 70, Nov 50
  //         Jul, Aug blank; strictly down → Declining
  //   Farid (G12, Engineering; enrolled Jul–Nov) JEE: Jul —, Aug —, Sep 10, Oct 30, Nov 60
  //         30 is 20 points off 10 → not Flat; strictly up → Improving
  const JEE = (month: string) => paper(month, "G12 JEE", 12, "results");
  const NEET = (month: string) => paper(month, "G11 NEET", 11, "results");
  const pct = (userId: string, p: NvsPerformancePaper, marks: number) => result(userId, p.key, { marks, maxMarks: 100 });
  const student = (userId: string, name: string, grade: number, examPreparingFor: NvsExamPreparingFor | null): NvsPerformanceStudent => ({
    userId,
    name,
    studentId: `S-${userId}`,
    grade,
    examPreparingFor,
  });
  const YEAR = response({
    papers: [
      JEE("2026-07"),
      JEE("2026-08"),
      JEE("2026-09"),
      NEET("2026-09"),
      JEE("2026-10"),
      JEE("2026-11"),
      NEET("2026-11"),
      paper("2026-12", "G12 JEE", 12, "awaiting_results"),
    ],
    students: [
      student("A", "Asha", 12, "Engineering"),
      student("B", "Bala", 12, "Medical"),
      student("C", "Chen", 11, null),
      student("D", "Dev", 12, "Engineering"),
      student("E", "Esha", 12, "Engineering"),
      student("F", "Farid", 12, "Engineering"),
    ],
    enrolled: [
      { month: "2026-07", grade: 12, userIds: ["A", "D", "F"] },
      { month: "2026-08", grade: 12, userIds: ["A", "D", "F"] },
      { month: "2026-09", grade: 11, userIds: ["C"] },
      { month: "2026-09", grade: 12, userIds: ["A", "D", "F"] },
      { month: "2026-10", grade: 12, userIds: ["A", "B", "D", "F"] },
      { month: "2026-11", grade: 11, userIds: ["C"] },
      { month: "2026-11", grade: 12, userIds: ["A", "B", "D", "F"] },
    ],
    results: [
      pct("A", JEE("2026-07"), 50),
      pct("A", JEE("2026-09"), 0),
      pct("A", JEE("2026-10"), -5),
      pct("A", JEE("2026-11"), 30),
      pct("B", JEE("2026-10"), 0),
      pct("B", JEE("2026-11"), -10),
      pct("C", NEET("2026-09"), 40),
      pct("C", NEET("2026-11"), 0),
      pct("D", JEE("2026-07"), 20),
      pct("D", JEE("2026-08"), 30),
      pct("D", JEE("2026-09"), 40),
      pct("D", JEE("2026-11"), 0),
      pct("E", JEE("2026-09"), 90),
      pct("E", JEE("2026-10"), 70),
      pct("E", JEE("2026-11"), 50),
      pct("F", JEE("2026-09"), 10),
      pct("F", JEE("2026-10"), 30),
      pct("F", JEE("2026-11"), 60),
    ],
  });

  /** A row as shown: name, Grade · Paper, Direction, each cell ("30%", red "−5%!", "—", blank ""), and Follow-up. */
  const shown = (rows: NvsYearStudentRow[]) =>
    rows.map((row) => [
      row.name,
      row.seriesLabel,
      directionText(row.direction),
      row.cells.map((cell) => yearCellText(cell) + (cell.struggled ? "!" : "")).join(" | "),
      [row.struggling ? "Struggling" : "", struggledInText(row) ?? ""].filter(Boolean).join(" · "),
    ]);

  describe("yearStudents", () => {
    it("has a row per student per Paper Series, months newest first, Struggling students first", () => {
      const { months, rows } = yearStudents(YEAR, "all");
      expect(months).toEqual(["2026-11", "2026-10", "2026-09", "2026-08", "2026-07"]);
      expect(shown(rows)).toEqual([
        ["Asha", "Grade 12 · G12 JEE", "Up and down", "30% | −5%! | 0%! | — | 50%", "Struggling · Struggled in Sep, Oct"],
        ["Bala", "Grade 12 · G12 JEE", "Not enough tests", "−10%! | 0%! |  |  | ", "Struggling · Struggled in Oct, Nov"],
        ["Chen", "Grade 11 · G11 NEET", "Not enough tests", "0%! |  | 40% |  | ", "Struggled in Nov"],
        ["Dev", "Grade 12 · G12 JEE", "Up and down", "0%! | — | 40% | 30% | 20%", "Struggled in Nov"],
        ["Esha", "Grade 12 · G12 JEE", "Declining", "50% | 70% | 90% |  | ", ""],
        ["Farid", "Grade 12 · G12 JEE", "Improving", "60% | 30% | 10% | — | —", ""],
      ]);
    });

    it("follows the Grade filter: only that grade's Paper Series and months", () => {
      // Grade 11 held only NEET, in September and November.
      const { months, rows } = yearStudents(YEAR, 11);
      expect(months).toEqual(["2026-11", "2026-09"]);
      expect(shown(rows)).toEqual([["Chen", "Grade 11 · G11 NEET", "Not enough tests", "0%! | 40%", "Struggled in Nov"]]);
    });
  });

  describe("views and filters", () => {
    const { rows } = yearStudents(YEAR, "all");
    const names = (list: NvsYearStudentRow[]) => list.map((row) => row.name);

    it("counts each view: Struggling (Asha, Bala), Declining (Esha), Improving (Farid), All students (6)", () => {
      expect(yearStudentCounts(rows)).toEqual({ struggling: 2, declining: 1, improving: 1, all: 6 });
    });

    it("shows each view's rows, matching its count", () => {
      expect(names(yearStudentsShown(rows, "struggling", NO_YEAR_STUDENT_FILTERS))).toEqual(["Asha", "Bala"]);
      expect(names(yearStudentsShown(rows, "declining", NO_YEAR_STUDENT_FILTERS))).toEqual(["Esha"]);
      expect(names(yearStudentsShown(rows, "improving", NO_YEAR_STUDENT_FILTERS))).toEqual(["Farid"]);
      expect(names(yearStudentsShown(rows, "all", NO_YEAR_STUDENT_FILTERS))).toEqual(["Asha", "Bala", "Chen", "Dev", "Esha", "Farid"]);
    });

    it("filters on Exam preparing for (or none recorded), Paper and a name / ID search", () => {
      const only = (over: Partial<NvsYearStudentFilters>) => names(yearStudentsShown(rows, "all", { ...NO_YEAR_STUDENT_FILTERS, ...over }));
      expect(only({ exam: "Engineering" })).toEqual(["Asha", "Dev", "Esha", "Farid"]);
      expect(only({ exam: "not_set" })).toEqual(["Chen"]);
      expect(only({ seriesKey: "G11 NEET" })).toEqual(["Chen"]);
      // "ash" is in Asha, not in Esha; "s-e" is Esha's student ID, any case.
      expect(only({ search: " ASH " })).toEqual(["Asha"]);
      expect(only({ search: "s-e" })).toEqual(["Esha"]);
      expect(names(yearStudentsShown(rows, "struggling", { ...NO_YEAR_STUDENT_FILTERS, exam: "Medical" }))).toEqual(["Bala"]);
    });

    it("offers the rows' exams (fixed order, then not set) and Paper Series (by grade, then label)", () => {
      expect(yearStudentFilterOptions(rows)).toEqual({
        exams: ["Engineering", "Medical", "not_set"],
        papers: [
          { key: "G11 NEET", label: "Grade 11 · G11 NEET" },
          { key: "G12 JEE", label: "Grade 12 · G12 JEE" },
        ],
      });
    });
  });

  describe("direction over the last 3 attempted sittings", () => {
    // Scores are fractions; each case's verdict is worked out by hand.
    it.each([
      // 40%, 45%, 48%: each within 10 points of 40% → Flat (before Improving).
      [[0.4, 0.45, 0.48], "Flat"],
      // 40% → 50% is exactly 10 points; 30% is exactly −10 → Flat.
      [[0.4, 0.5, 0.3], "Flat"],
      // 40%, 51%, 60%: 51% is 11 points off → not Flat; strictly up → Improving.
      [[0.4, 0.51, 0.6], "Improving"],
      // 60%, 45%, 20%: strictly down → Declining.
      [[0.6, 0.45, 0.2], "Declining"],
      // 20%, 60%, 30%: up then down → Up and down.
      [[0.2, 0.6, 0.3], "Up and down"],
      // 10%, 30%, 30%: equal neighbours are not strictly up → Up and down.
      [[0.1, 0.3, 0.3], "Up and down"],
      // 50%, 20%, 20%: equal neighbours are not strictly down → Up and down.
      [[0.5, 0.2, 0.2], "Up and down"],
      // Decided on the shown whole percentages: 39.6% and 50.4% show as 40% and 50% → Flat.
      [[0.396, 0.504, 0.45], "Flat"],
      // Negative scores count as they are: −5%, 10%, 30% → Improving.
      [[-0.05, 0.1, 0.3], "Improving"],
      // Fewer than 3 attempted sittings.
      [[0.4, 0.9], "Not enough tests"],
      [[], "Not enough tests"],
      // Attempted sitting with null score inside the last 3: never reach back to an older 4th sitting (Item 11).
      [[0, 0.4, null, 0.7], "Not enough tests"],
      [[0.1, null, 0.7], "Not enough tests"],
      [[null, 0.4, 0.7], "Not enough tests"],
      // Older 4th sitting with null score does not affect the last 3 valid attempted sittings.
      [[null, 0.1, 0.4, 0.7], "Improving"],
    ])("%j → %s", (scores, expected) => {
      expect(directionText(studentDirection(scores))).toBe(expected);
    });

    it("does not reach back past an attempted sitting with null score in yearStudents (0%, 40%, —, 70%)", () => {
      const sittings = ["2026-07", "2026-08", "2026-09", "2026-10"].map((m) => paper(m, "G12 JEE", 12, "results"));
      const data = response({
        papers: sittings,
        students: [student("u1", "Riya", 12, "Engineering")],
        enrolled: sittings.map((p) => ({ month: p.month, grade: 12, userIds: ["u1"] })),
        results: [
          result("u1", "2026-07/G12 JEE", { marks: 0, maxMarks: 100 }),
          result("u1", "2026-08/G12 JEE", { marks: 40, maxMarks: 100 }),
          // Attempted in September, but maxMarks unknown → score is null.
          result("u1", "2026-09/G12 JEE", { marks: 0, maxMarks: null }),
          result("u1", "2026-10/G12 JEE", { marks: 70, maxMarks: 100 }),
        ],
      });

      const [row] = yearStudents(data, 12).rows;
      expect(row.direction).toBe("not_enough");
    });
  });
});

// Students over the year opened (PF-H3) and its download (PF-H5).
describe("Students over the year: subjects sitting by sitting and the download", () => {
  // Grade 12 JEE is held July to October. Subject marks are out of 100 unless
  // said, so a score is the marks as a percentage.
  //
  //   Jul: Asha  Physics 30, Mathematics 50 (no Chemistry on anyone's July paper)
  //        Bala  Physics 50, Mathematics 50
  //        class: Physics 40%, Mathematics 50%
  //   Aug: Bala  Physics 20, Chemistry 30, Mathematics 40 (Asha didn't attempt)
  //   Sep: Asha  Physics 10, Mathematics 20 (no Chemistry row for her)
  //        Bala  Physics 30, Chemistry 40, Mathematics 20
  //        Chen  Physics 0
  //        class: Physics (10 + 30 + 0) / 3 = 13.3% → "13%", Chemistry 40%, Mathematics 20%
  //   Oct: Asha  Physics 60, Chemistry 196 of 1000 = 19.6% → "20%", Mathematics 50
  //        Bala  Physics 40, Chemistry 20, Mathematics 50 (Chen didn't attempt)
  //        class: Physics 50%, Chemistry (19.6 + 20) / 2 = 19.8% → "20%", Mathematics 50%
  // Chen joined in September (enrolled Sep, Oct).
  // Overall, every paper is 1 of 1 (100%) except Chen's September, 0 of 300 (Struggled):
  //   Asha Oct 100%, Sep 100%, Aug —, Jul 100% → Flat; Chen Oct —, Sep 0% → Not enough tests, "Struggled in Sep".
  const JEE = (month: string) => paper(month, "G12 JEE", 12, "results");
  const DATA = response({
    papers: [JEE("2026-07"), JEE("2026-08"), JEE("2026-09"), JEE("2026-10")],
    students: [
      { userId: "A", name: "Asha", studentId: "S-A", grade: 12, examPreparingFor: "Engineering" },
      { userId: "B", name: "Bala", studentId: "S-B", grade: 12, examPreparingFor: "Medical" },
      { userId: "C", name: "Chen", studentId: "S-C", grade: 12, examPreparingFor: null },
    ],
    enrolled: [
      { month: "2026-07", grade: 12, userIds: ["A", "B"] },
      { month: "2026-08", grade: 12, userIds: ["A", "B"] },
      { month: "2026-09", grade: 12, userIds: ["A", "B", "C"] },
      { month: "2026-10", grade: 12, userIds: ["A", "B", "C"] },
    ],
    results: [
      withSubjects("A", "2026-07/G12 JEE", [["Physics", 30, 100], ["Mathematics", 50, 100]]),
      withSubjects("B", "2026-07/G12 JEE", [["Physics", 50, 100], ["Mathematics", 50, 100]]),
      withSubjects("B", "2026-08/G12 JEE", [["Physics", 20, 100], ["Chemistry", 30, 100], ["Mathematics", 40, 100]]),
      withSubjects("A", "2026-09/G12 JEE", [["Mathematics", 20, 100], ["Physics", 10, 100]]),
      withSubjects("B", "2026-09/G12 JEE", [["Physics", 30, 100], ["Chemistry", 40, 100], ["Mathematics", 20, 100]]),
      // Chen's September paper: 0 of 300 overall → Struggled.
      { ...withSubjects("C", "2026-09/G12 JEE", [["Physics", 0, 100]]), overall: measures({ marks: 0, maxMarks: 300 }) },
      withSubjects("A", "2026-10/G12 JEE", [["Mathematics", 50, 100], ["Chemistry", 196, 1000], ["Physics", 60, 100]]),
      withSubjects("B", "2026-10/G12 JEE", [["Physics", 40, 100], ["Chemistry", 20, 100], ["Mathematics", 50, 100]]),
    ],
  });
  const { months, rows } = yearStudents(DATA, "all");
  const rowOf = (name: string) => rows.find((row) => row.name === name)!;

  /** Subject rows as shown: the subject, then each cell newest first ("10%", red as "10%!", "—", blank ""). */
  const opened = (name: string) =>
    yearStudentSubjectRows(DATA, rowOf(name)).map((subject) => [
      subject.subject,
      subject.cells.map((cell) => yearCellText(cell) + (cell.belowClassAverage ? "!" : "")).join(" | "),
    ]);

  describe("yearStudentSubjectRows (PF-H3)", () => {
    it("has the Paper Series' subjects in paper order, a cell per sitting, red below that sitting's class average", () => {
      expect(months).toEqual(["2026-10", "2026-09", "2026-08", "2026-07"]);
      expect(opened("Asha")).toEqual([
        // Oct 60% vs 50%; Sep 10% vs 13% (red); Aug not attempted; Jul 30% vs 40% (red).
        ["Physics", "60% | 10%! | — | 30%!"],
        // Oct "20%" vs "20%": not below on the shown values; Sep held, no result for her: "—";
        // Aug not attempted; Jul no Chemistry on the paper: blank.
        ["Chemistry", "20% | — | — | "],
        // Sep 20% vs 20%: not below.
        ["Mathematics", "50% | 20% | — | 50%"],
      ]);
    });

    it("keeps the row's blanks: before joining is blank, a sitting not attempted is \"—\"", () => {
      // Chen joined in September: Aug and Jul blank; Oct not attempted; Sep 0% vs 13% (red).
      expect(opened("Chen")).toEqual([["Physics", "— | 0%! |  | "]]);
    });
  });

  describe("yearStudentSheets (the download, PF-H5)", () => {
    it("is Students and Students + subjects, of the rows given in their order, figures as shown", () => {
      // The rows on screen, in their order (here Chen, then Asha); Bala is filtered out.
      const sheets = yearStudentSheets(DATA, months, [rowOf("Chen"), rowOf("Asha")]);
      const chen = ["Chen", "S-C", "Grade 12 · Not set", "Grade 12 · G12 JEE"];
      const asha = ["Asha", "S-A", "Grade 12 · Engineering", "Grade 12 · G12 JEE"];

      expect(sheets.map((sheet) => sheet.name)).toEqual(["Students", "Students + subjects"]);
      expect(sheets[0].header).toEqual(["Student", "Student ID", "Grade · Exam", "Paper", "Direction", "Oct", "Sep", "Aug", "Jul", "Follow-up"]);
      expect(shownRows(sheets[0])).toEqual([
        [...chen, "Not enough tests", "—", "0%", "", "", "Struggled in Sep"],
        [...asha, "Flat", "100%", "100%", "—", "100%", ""],
      ]);
      expect(sheets[1].header).toEqual(["Student", "Student ID", "Grade · Exam", "Paper", "Subject", "Direction", "Oct", "Sep", "Aug", "Jul", "Follow-up"]);
      expect(shownRows(sheets[1])).toEqual([
        [...chen, "", "Not enough tests", "—", "0%", "", "", "Struggled in Sep"],
        [...chen, "Physics", "", "—", "0%", "", "", ""],
        [...asha, "", "Flat", "100%", "100%", "—", "100%", ""],
        [...asha, "Physics", "", "60%", "10%", "—", "30%", ""],
        [...asha, "Chemistry", "", "20%", "—", "—", "", ""],
        [...asha, "Mathematics", "", "50%", "20%", "—", "50%", ""],
      ]);
    });

    it("writes Follow-up as on screen: \"Struggling · Struggled in Sep, Oct\"", () => {
      const struggling: NvsYearStudentRow = { ...rowOf("Asha"), struggling: true, struggledMonths: ["2026-09", "2026-10"] };
      const [students] = yearStudentSheets(DATA, months, [struggling]);
      expect(students.rows[0].at(-1)).toBe("Struggling · Struggled in Sep, Oct");
    });
  });
});

// The Student report (PF-I1–PF-I6): one student on one Paper Series, built
// from the year response. Every figure below is worked out by hand.
describe("Student report", () => {
  // Grade 12 JEE is held July to November; Grade 12 NEET in November. Every
  // paper has 50 questions and marks out of 100 (so a score is the marks as a
  // percentage); subjects are out of 50.
  //
  //   JEE   student  marks  correct/attempted  time     score  accuracy  attempt rate
  //   Jul   Asha      40     20/25             2h 00m    40%    80%       50%
  //         Chen      60     30/40             2h 30m    60%    75%       80%
  //   Aug   Chen      50     25/30             1h 40m    50%    83.3%     60%   (Asha didn't attempt)
  //   Sep   Asha      −5      5/25             50m       −5%    20%       50%   (Struggled, Under 90 min)
  //         Chen      45     20/30             1h 50m    45%    66.7%     60%
  //   Oct   Asha       0     10/20             1h 30m     0%    50%       40%   (not submitted; Struggled; exactly 90 min is not Under 90)
  //         Bala      30     15/25             1h 40m    30%    60%       50%
  //         Chen      60     30/35             2h 10m    60%    85.7%     70%
  //   Nov   Asha      35     20/30             1h 56m40s 35%    66.7%     60%
  //         Bala     −10      4/20             1h 06m40s −10%   20%       40%   (Struggled, Under 90 min)
  //         Chen      55     25/30             2h 13m20s 55%    83.3%     60%
  //   NEET Nov: Asha 20.
  //
  // Class (the School's students on that sitting), score / accuracy / attempt rate / time:
  //   Jul 50% / 77.5% / 65% / 2h 15m;  Aug 50% / 83.3% / 60% / 1h 40m;  Sep 20% / 43.3% / 55% / 1h 20m;
  //   Oct 30% / 65.2% / 53.3% / 1h 46m (6400 s);  Nov 26.7% / 56.7% / 53.3% / 1h 45m (6333 s).
  //
  // Asha (enrolled Jul–Nov) joined before July; Bala joined in October (enrolled Oct, Nov); Chen enrolled Jul–Nov.
  const JEE = (month: string) => paper(month, "G12 JEE", 12, "results");
  const NEET_NOV = paper("2026-11", "G12 NEET", 12, "results");
  const sat = (
    userId: string,
    p: NvsPerformancePaper,
    [marks, correct, attempted, timeSpent]: [number, number, number, number],
    subjects: [string, number][] = [],
    submitted = true,
  ): NvsPaperResult => ({
    ...result(userId, p.key, { marks, maxMarks: 100, correct, attempted, questions: 50, timeSpent }, submitted),
    subjects: subjects.map(([subject, marks]) => ({ subject, ...measures({ marks, maxMarks: 50 }) })),
  });
  const DATA = response({
    papers: [JEE("2026-07"), JEE("2026-08"), JEE("2026-09"), JEE("2026-10"), JEE("2026-11"), NEET_NOV],
    students: [
      { userId: "A", name: "Asha", studentId: "S-A", grade: 12, examPreparingFor: "Engineering" },
      { userId: "B", name: "Bala", studentId: "S-B", grade: 12, examPreparingFor: "Medical" },
      { userId: "C", name: "Chen", studentId: "S-C", grade: 12, examPreparingFor: null },
    ],
    enrolled: [
      ...["2026-07", "2026-08", "2026-09"].map((month) => ({ month, grade: 12, userIds: ["A", "C"] })),
      ...["2026-10", "2026-11"].map((month) => ({ month, grade: 12, userIds: ["A", "B", "C"] })),
    ],
    results: [
      sat("A", JEE("2026-07"), [40, 20, 25, 7200], [["Physics", 20], ["Mathematics", 20]]),
      sat("C", JEE("2026-07"), [60, 30, 40, 9000], [["Physics", 30], ["Mathematics", 30]]),
      sat("C", JEE("2026-08"), [50, 25, 30, 6000], [["Physics", 25], ["Mathematics", 25]]),
      sat("A", JEE("2026-09"), [-5, 5, 25, 3000], [["Mathematics", 0], ["Physics", -5]]),
      sat("C", JEE("2026-09"), [45, 20, 30, 6600], [["Physics", 20], ["Mathematics", 25]]),
      sat("A", JEE("2026-10"), [0, 10, 20, 5400], [["Physics", 0], ["Mathematics", 0]], false),
      sat("B", JEE("2026-10"), [30, 15, 25, 6000], [["Physics", 15], ["Mathematics", 15]]),
      sat("C", JEE("2026-10"), [60, 30, 35, 7800], [["Physics", 30], ["Mathematics", 30]]),
      sat("A", JEE("2026-11"), [35, 20, 30, 7000], [["Physics", 25], ["Mathematics", 10]]),
      sat("B", JEE("2026-11"), [-10, 4, 20, 4000], [["Physics", -5], ["Mathematics", -5]]),
      sat("C", JEE("2026-11"), [55, 25, 30, 8000], [["Physics", 25], ["Mathematics", 30]]),
      sat("A", NEET_NOV, [20, 10, 20, 6000]),
    ],
  });

  describe("header and tiles (PF-I2, PF-I3)", () => {
    it("names the student and paper, with direction, Struggling and the other Paper Series to switch to", () => {
      const report = studentReport(DATA, "A", "G12 JEE")!;
      expect(report.row).toMatchObject({
        name: "Asha",
        studentId: "S-A",
        grade: 12,
        examPreparingFor: "Engineering",
        seriesLabel: "Grade 12 · G12 JEE",
      });
      // Last 3 attempted: −5%, 0%, 35% → 0% is within 10 points, 35% is not; strictly up → Improving.
      expect(directionText(report.row.direction)).toBe("Improving");
      // Last 3 sittings Sep, Oct, Nov: Struggled in Sep and Oct → Struggling.
      expect(report.row.struggling).toBe(true);
      expect(report.otherSeries).toEqual([{ seriesKey: "G12 NEET", label: "Grade 12 · G12 NEET" }]);
    });

    it("gives Sittings attempted and the student's averages over the sittings attempted, each with the class figure", () => {
      const { tiles } = studentReport(DATA, "A", "G12 JEE")!;
      // Jul–Nov held since she joined; Aug not attempted.
      expect([tiles.attempted, tiles.held]).toEqual([4, 5]);
      // Class: Asha 4 of 5, Bala 2 of 2 (since joining), Chen 5 of 5 → (0.8 + 1 + 1) / 3 = 93%.
      expect(percentText(tiles.classAttemptedShare)).toBe("93%");
      // Asha: (40 − 5 + 0 + 35) / 4 = 17.5% → "18%"; (80 + 20 + 50 + 66.7) / 4 = 54.2%; (50 + 50 + 40 + 60) / 4 = 50%;
      // (7200 + 3000 + 5400 + 7000) / 4 = 5650 s → 1h 34m.
      expect([tiles.student.score, tiles.student.accuracy, tiles.student.attemptRate].map(percentText)).toEqual(["18%", "54%", "50%"]);
      expect(durationText(tiles.student.timeSpent)).toBe("1h 34m");
      // Class over the same sittings (Jul, Sep, Oct, Nov: 10 student rows): scores 310 / 10 = 31%;
      // accuracy 607.4 / 10 = 61%; attempt rate 560 / 10 = 56%; time 64000 / 10 = 6400 s = 106.7 min → 1h 47m (nearest minute).
      expect([tiles.class.score, tiles.class.accuracy, tiles.class.attemptRate].map(percentText)).toEqual(["31%", "61%", "56%"]);
      expect(durationText(tiles.class.timeSpent)).toBe("1h 47m");
    });
  });

  /** Sittings as shown: month, Marks, Score (red as "!"), Class avg, Change, Accuracy, Attempt rate, Time spent, Notes. */
  const sittingsShown = (userId: string) =>
    studentReport(DATA, userId, "G12 JEE")!.sittings.map((sitting) => [
      shortMonthName(sitting.month),
      marksText(sitting.marks, sitting.maxMarks),
      percentText(sitting.student.score) + (sitting.belowClassAverage ? "!" : ""),
      percentText(sitting.class.score),
      changeText(sitting.change),
      percentText(sitting.student.accuracy),
      percentText(sitting.student.attemptRate),
      durationText(sitting.student.timeSpent),
      reportNotes(sitting).join(", "),
    ]);

  describe("sitting by sitting (PF-I5)", () => {
    it("has a column per sitting since joining, newest first; Change since the previous attempted sitting; red below the class average", () => {
      expect(sittingsShown("A")).toEqual([
        // 35% − 0% = +35.
        ["Nov", "35 / 100", "35%", "27%", "+35 pts", "67%", "60%", "1h 57m", ""],
        // 0% − (−5%) = +5; opened, not submitted; 90 minutes exactly is not Under 90 min.
        ["Oct", "0 / 100", "0%!", "30%", "+5 pts", "50%", "40%", "1h 30m", "Struggled, Not submitted"],
        // August not attempted, so −5% − 40% (July) = −45.
        ["Sep", "−5 / 100", "−5%!", "20%", "−45 pts", "20%", "50%", "50m", "Struggled, Under 90 min"],
        ["Aug", "—", "—", "50%", "—", "—", "—", "—", "Not attempted"],
        // The first sitting has no Change.
        ["Jul", "40 / 100", "40%!", "50%", "—", "80%", "50%", "2h 0m", ""],
      ]);
    });

    it("gives each sitting the class's figures, for the charts against the class average (PF-I4)", () => {
      const classOf = studentReport(DATA, "A", "G12 JEE")!.sittings.map((sitting) => [
        shortMonthName(sitting.month),
        percentText(sitting.class.accuracy),
        percentText(sitting.class.attemptRate),
        durationText(sitting.class.timeSpent),
      ]);
      expect(classOf).toEqual([
        ["Nov", "57%", "53%", "1h 46m"],
        ["Oct", "65%", "53%", "1h 47m"],
        ["Sep", "43%", "55%", "1h 20m"],
        ["Aug", "83%", "60%", "1h 40m"],
        ["Jul", "78%", "65%", "2h 15m"],
      ]);
    });
  });

  /** Subject rows as shown: the subject, then each sitting newest first: month, score (red as "!"), change. */
  const subjectsShown = (userId: string) =>
    studentReport(DATA, userId, "G12 JEE")!.subjects.map((subject) => [
      subject.subject,
      subject.cells
        .map((cell) => `${shortMonthName(cell.month)} ${yearCellText(cell)}${cell.belowClassAverage ? "!" : ""} ${changeText(cell.change)}`)
        .join(" | "),
    ]);

  describe("subjects sitting by sitting (PF-I6)", () => {
    // Subjects out of 50. Class on Physics: Jul (40 + 60) / 2 = 50%, Aug 50%, Sep (−10 + 40) / 2 = 15%,
    // Oct (0 + 30 + 60) / 3 = 30%, Nov (50 − 10 + 50) / 3 = 30%. On Mathematics: Jul 50%, Aug 50%,
    // Sep (0 + 50) / 2 = 25%, Oct 30%, Nov (20 − 10 + 60) / 3 = 23.3% → "23%".

    it("has the paper's subjects in paper order, score and change since the previous sitting, red below the class average", () => {
      expect(subjectsShown("A")).toEqual([
        // Nov 50% vs Oct 0%: +50, not below 30%; Oct 0% vs Sep −10%: +10; Sep −10% vs Jul 40% (Aug not attempted): −50.
        ["Physics", "Nov 50% +50 pts | Oct 0%! +10 pts | Sep −10%! −50 pts | Aug — — | Jul 40%! —"],
        // Nov 20% below "23%"; Oct 0% vs Sep 0%: 0 points.
        ["Mathematics", "Nov 20%! +20 pts | Oct 0%! 0 pts | Sep 0%! −40 pts | Aug — — | Jul 40%! —"],
      ]);
    });
  });

  describe("a mid-year joiner", () => {
    // Bala joined in October: only October and November count.
    const report = studentReport(DATA, "B", "G12 JEE")!;

    it("counts only the sittings since joining", () => {
      expect([report.tiles.attempted, report.tiles.held]).toEqual([2, 2]);
      expect(sittingsShown("B")).toEqual([
        // −10% − 30% = −40.
        ["Nov", "−10 / 100", "−10%!", "27%", "−40 pts", "20%", "40%", "1h 7m", "Struggled, Under 90 min"],
        // 30% is not below the class's 30%.
        ["Oct", "30 / 100", "30%", "30%", "—", "60%", "50%", "1h 40m", ""],
      ]);
    });

    it("averages the student and the class over those sittings only", () => {
      const { student, class: classFigures } = report.tiles;
      // Bala: (30 − 10) / 2 = 10%; (60 + 20) / 2 = 40%; (50 + 40) / 2 = 45%; (6000 + 4000) / 2 s = 1h 23m.
      expect([student.score, student.accuracy, student.attemptRate].map(percentText)).toEqual(["10%", "40%", "45%"]);
      expect(durationText(student.timeSpent)).toBe("1h 23m");
      // Class on Oct and Nov (6 rows): 170 / 6 = 28.3%; 365.7 / 6 = 61%; 320 / 6 = 53.3%; 38200 / 6 s = 1h 46m.
      expect([classFigures.score, classFigures.accuracy, classFigures.attemptRate].map(percentText)).toEqual(["28%", "61%", "53%"]);
      expect(durationText(classFigures.timeSpent)).toBe("1h 46m");
    });

    it("judges direction and Struggling on those sittings only, with no other paper to switch to", () => {
      // 2 attempted → Not enough tests; Struggled in Nov only → not Struggling.
      expect(directionText(report.row.direction)).toBe("Not enough tests");
      expect(report.row.struggling).toBe(false);
      expect(report.otherSeries).toEqual([]);
      expect(subjectsShown("B")).toEqual([
        ["Physics", "Nov −10%! −40 pts | Oct 30% —"],
        ["Mathematics", "Nov −10%! −40 pts | Oct 30% —"],
      ]);
    });
  });

  it("has the same Direction and Struggling as the student's Students over the year row, on any Grade filter", () => {
    for (const grade of ["all", 12] as const) {
      for (const row of yearStudents(DATA, grade).rows) {
        const report = studentReport(DATA, row.userId, row.seriesKey)!;
        expect([report.row.direction, report.row.struggling, report.row.struggledMonths]).toEqual([row.direction, row.struggling, row.struggledMonths]);
      }
    }
  });

  it("is null for a student with no row on the Paper Series", () => {
    expect(studentReport(DATA, "C", "G12 NEET")).toBeNull();
    expect(studentReport(DATA, "nobody", "G12 JEE")).toBeNull();
  });
});

describe("a Paper with no results yet", () => {
  // The helper's Papers close on the 15th of their month.
  const NDA = paper("2026-11", "G11 NDA", 11, "awaiting_results");
  const status = (now: string) => papersWithStatus([NDA], [], [], new Date(now))[0].status;

  it("waits for results for one day after it closes, then counts as closed with no results", () => {
    expect(status("2026-11-14T00:00:00.000Z")).toBe("awaiting_results");
    expect(status("2026-11-16T00:00:00.000Z")).toBe("awaiting_results");
    expect(status("2026-11-16T00:00:00.001Z")).toBe("closed_no_results");
  });

  it("is attempted by nobody here, however long ago it closed, once results exist anywhere", () => {
    const later = new Date("2027-01-01T00:00:00.000Z");
    expect(papersWithStatus([NDA], [NDA.sessions[0].quizId], [], later)[0].status).toBe("no_attempts");
    expect(papersWithStatus([NDA], [NDA.sessions[0].quizId], [{ paperKey: NDA.key }], later)[0].status).toBe("results");
  });

  it("keeps waiting when its closing time is unknown", () => {
    expect(papersWithStatus([{ ...NDA, closesAt: null }], [], [], new Date("2027-01-01T00:00:00.000Z"))[0].status).toBe(
      "awaiting_results",
    );
  });

  it("shows a student without a result as Results awaited, not Absent, while a Paper of their grade waits", () => {
    const student = (userId: string, grade: number) => ({ userId, name: userId, studentId: null, grade, examPreparingFor: null });
    const data = {
      papers: [NDA],
      results: [],
      students: [student("g11", 11), student("g12", 12)],
      enrolled: [
        { month: "2026-11", grade: 11, userIds: ["g11"] },
        { month: "2026-11", grade: 12, userIds: ["g12"] },
      ],
    } as unknown as Parameters<typeof monthStudentRows>[0];
    const notes = Object.fromEntries(monthStudentRows(data, "2026-11", "all").map((row) => [row.userId, studentNotes(row)]));
    expect(notes).toEqual({ g11: ["Results awaited"], g12: ["Absent"] });

    const closed = { ...data, papers: [{ ...NDA, status: "closed_no_results" as const }] };
    expect(monthStudentRows(closed, "2026-11", "all").map(studentNotes)).toEqual([["Absent"], ["Absent"]]);
  });
});

describe("a Paper that closed with no result anywhere (closed_no_results)", () => {
  // Grade 11 JEE sat in August, September, October and December; November's
  // sitting closed long ago with no result anywhere, as did October's Grade 11
  // NDA. Neither was held: they show in By paper but count nowhere else.
  // A: August 150/300; September 0/300 (Struggled); October 150/300;
  // December −3/300 (Struggled). B sat October only. D is enrolled and sat nothing.
  const AUG = paper("2026-08", "G11 JEE", 11, "results");
  const SEP = paper("2026-09", "G11 JEE", 11, "results");
  const OCT = paper("2026-10", "G11 JEE", 11, "results");
  const OCT_NDA = paper("2026-10", "G11 NDA", 11, "closed_no_results");
  const NOV = paper("2026-11", "G11 JEE", 11, "closed_no_results");
  const DEC = paper("2026-12", "G11 JEE", 11, "results");
  const pupil = (userId: string): NvsPerformanceStudent => ({ userId, name: userId, studentId: null, grade: 11, examPreparingFor: null });
  const DATA = response({
    papers: [AUG, SEP, OCT, OCT_NDA, NOV, DEC],
    enrolled: ["2026-08", "2026-09", "2026-10", "2026-11", "2026-12"].map((month) => ({ month, grade: 11, userIds: ["A", "D"] })),
    students: [pupil("A"), pupil("B"), pupil("D")],
    results: [
      result("A", AUG.key, { marks: 150, maxMarks: 300 }),
      result("A", SEP.key, { marks: 0, maxMarks: 300 }),
      result("A", OCT.key, { marks: 150, maxMarks: 300 }),
      result("B", OCT.key, { marks: 60, maxMarks: 300 }),
      result("A", DEC.key, { marks: -3, maxMarks: 300 }),
    ],
  });
  // What fe0834af did: the same Papers counted as held by nobody here.
  const ASHELD = {
    ...DATA,
    papers: DATA.papers.map((candidate) => (candidate.status === "closed_no_results" ? { ...candidate, status: "no_attempts" as const } : candidate)),
  };

  it("never puts a month on the period strip, nor opens the tab on it", () => {
    const only = response({ papers: [OCT, NOV] });
    expect(monthsWithResults(only.papers)).toEqual(["2026-10"]);
    expect(defaultMonth(only.papers)).toBe("2026-10");
    expect(defaultMonth([NOV])).toBeNull();
    expect(monthsWithResults(DATA.papers)).toEqual(["2026-12", "2026-10", "2026-09", "2026-08"]);
    expect(monthsWithResults(ASHELD.papers)).toContain("2026-11");
  });

  it("is neither counted nor waiting on the month's scope line, and is not a Paper filter choice", () => {
    expect(scopeLine(DATA.papers, "2026-10", 11)).toBe("October · 1 paper · Grade 11");
    expect(yearPaperOptions(DATA.papers, 11)).toEqual([{ key: "G11 JEE", label: "Grade 11 · G11 JEE" }]);
    expect(yearScopeLine([OCT, NOV], 11)).toBe("All year · October");
  });

  it("is omitted from By paper altogether (never administered anywhere)", () => {
    expect(byPaperRows(DATA, "2026-10", 11, null).map((row) => [row.label, row.status, row.attempted])).toEqual([
      ["Grade 11 · G11 JEE", "results", 2],
    ]);
  });

  it("is skipped by Compare → Previous on the tiles and on a Paper's page", () => {
    expect(previousMonthTiles(DATA, "2026-12", 11)?.month).toBe("2026-10");
    expect(previousPaperTiles(DATA, DEC.key)?.paperKey).toBe(OCT.key);
    expect(previousMonthTiles(ASHELD, "2026-12", 11)?.month).toBe("2026-11");
  });

  it("is not a month its Paper Series was held, nor a Paper held on the year charts", () => {
    expect(paperHeader(DATA, DEC.key).monthsHeld).toEqual(["2026-08", "2026-09", "2026-10", "2026-12"]);
    expect(yearChartMonths(DATA, 11, "all").map(({ month, papersHeld, point }) => [month, papersHeld, point != null])).toEqual([
      ["2026-08", 1, true],
      ["2026-09", 1, true],
      ["2026-10", 1, true],
      ["2026-11", 0, false],
      ["2026-12", 1, true],
    ]);
  });

  it("takes no place in a student's last 3 sittings, so it never clears Struggling", () => {
    // Last 3 held: September (Struggled), October, December (Struggled) → 2 of 3 → Struggling.
    const [row] = yearStudents(DATA, 11).rows.filter((candidate) => candidate.userId === "A");
    expect(row.struggling).toBe(true);
    expect(row.struggledMonths).toEqual(["2026-09", "2026-12"]);
    expect(row.cells.map((cell) => cell.month)).toEqual(["2026-12", "2026-10", "2026-09", "2026-08"]);
    // Counted as held, November would push September out: October, November, December → 1 of 3.
    expect(yearStudents(ASHELD, 11).rows.find((candidate) => candidate.userId === "A")?.struggling).toBe(false);
    expect(studentReport(DATA, "A", "G11 JEE")?.sittings.map((sitting) => sitting.month)).toEqual(["2026-12", "2026-10", "2026-09", "2026-08"]);
    expect(weakSubjects(DATA, 11).months).toEqual(["2026-08", "2026-09", "2026-10", "2026-12"]);
  });

  it("leaves a student of its grade Absent, not Results awaited", () => {
    const rows = monthStudentRows(DATA, "2026-10", 11).filter((row) => row.absent);
    expect(rows.map((row) => [row.userId, studentNotes(row)])).toEqual([["D", ["Absent"]]]);
  });

  it("is ignored by enrolledByMonth (neither creating a month/grade group nor extending the joining cutoff)", () => {
    // October: Grade 11 JEE has results (closes 15 Oct 00:00 UTC = 15 Oct 05:30 IST);
    // Grade 11 NDA is closed_no_results and closed later (25 Oct); Grade 12 NEET is closed_no_results.
    // November: Grade 11 JEE is closed_no_results; Grade 12 NEET is awaiting_results.
    const octClosedLater = { ...OCT_NDA, closesAt: "2026-10-25T00:00:00.000Z" };
    const octG12Closed = paper("2026-10", "G12 NEET", 12, "closed_no_results");
    const novG12Awaiting = paper("2026-11", "G12 NEET", 12, "awaiting_results");
    const students = [
      { userId: "early-11", grade: 11 },
      { userId: "late-11", grade: 11 },
      { userId: "early-12", grade: 12 },
    ];
    // late-11 joined 20 Oct — after OCT (15 Oct) closed, before octClosedLater (25 Oct) closed.
    const joinedOn = new Map([
      ["early-11", "2026-04-01"],
      ["late-11", "2026-10-20"],
      ["early-12", "2026-04-01"],
    ]);

    const enrolled = enrolledByMonth(
      [OCT, octClosedLater, octG12Closed, NOV, novG12Awaiting],
      students,
      joinedOn,
      new Date("2026-11-16T00:00:00.000Z"),
    );

    expect(enrolled).toEqual([
      // October: only Grade 11 (OCT); octG12Closed ignored, and octClosedLater does not pull late-11 in.
      { month: "2026-10", grade: 11, userIds: ["early-11"] },
      // November: only Grade 12 (awaiting_results); NOV (Grade 11 closed_no_results) ignored.
      { month: "2026-11", grade: 12, userIds: ["early-12"] },
    ]);
  });
});
