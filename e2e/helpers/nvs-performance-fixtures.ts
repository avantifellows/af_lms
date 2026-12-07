import type {
  NvsChapterResult,
  NvsComparisonPaper,
  NvsComparisons,
  NvsMeasures,
  NvsMonthResponse,
  NvsPaperStatus,
  NvsPerformancePaper,
  NvsPerformanceResponse,
  NvsQuestionResult,
  NvsSubjectResult,
} from "../../src/types/nvs-performance";

// NVS Performance tab (#553) e2e fixtures. The e2e server cannot read the
// warehouse, so the spec answers the read routes in the browser with these
// responses. Every expected figure is worked out by hand beside the data.

const paper = (month: string, label: string, grade: number, status: NvsPaperStatus): NvsPerformancePaper => ({
  key: `${month}/G${grade} ${label}`,
  month,
  seriesKey: `G${grade} ${label}`,
  seriesLabel: `Grade ${grade} · ${label}`,
  grade,
  sessions: [
    {
      quizId: `${month}-g${grade}-${label.toLowerCase()}`,
      sessionId: `${month}-${grade}-${label}`,
      sessionKey: `key-${month}-g${grade}-${label.toLowerCase()}`,
      name: `NVS G${grade} ${label} Test`,
    },
  ],
  opensAt: `${month}-06T23:30:00.000Z`,
  closesAt: `${month}-10T18:25:00.000Z`,
  status,
});

const result = (
  userId: string,
  paperKey: string,
  overall: NvsMeasures,
  submitted = true,
  subjects: NvsSubjectResult[] = [],
) => ({ userId, paperKey, quizId: paperKey, submitted, overall, subjects });

const subject = (name: string, marks: number, maxMarks: number): NvsSubjectResult => ({
  subject: name,
  marks,
  maxMarks,
  correct: null,
  attempted: null,
  questions: null,
  timeSpent: null,
});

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

const chapter = (
  userId: string,
  paperKey: string,
  subjectName: string,
  name: string,
  marks: number,
  maxMarks: number,
  engineering: string | null = null,
  chapterOrder: number | null = null,
): NvsChapterResult => ({
  userId,
  paperKey,
  subject: subjectName,
  chapter: name,
  marks,
  maxMarks,
  correct: null,
  attempted: null,
  questions: null,
  timeSpent: null,
  chapterOrder,
  priority: { engineering, medical: null },
});

const question = (
  paperKey: string,
  subjectName: string,
  name: string,
  questionNumber: number,
  [tookTest, correct, incorrect, notAttempted]: [number, number, number, number],
): NvsQuestionResult => ({
  paperKey,
  subject: subjectName,
  chapter: name,
  questionNumber,
  tookTest,
  correct,
  incorrect,
  notAttempted,
});

const OCT_JEE = paper("2026-10", "JEE", 11, "results");
// November Grade 11 JEE held as two sessions (one Paper, students combined): two combined-reports cards on its page.
const NOV_JEE: NvsPerformancePaper = {
  ...paper("2026-11", "JEE", 11, "results"),
  sessions: [
    { quizId: "nov-jee-a", sessionId: "701", sessionKey: "key-nov-jee-a", name: "NVS G11 JEE November Test" },
    { quizId: "nov-jee-b", sessionId: "702", sessionKey: "key-nov-jee-b", name: "NVS G11 JEE November Test (NDA batch)" },
  ],
};
const NOV_NEET = paper("2026-11", "NEET", 12, "results");
// Closed 29 Nov (day before serverTime): results may still arrive (waiting).
const NOV_NDA: NvsPerformancePaper = {
  ...paper("2026-11", "NDA", 11, "awaiting_results"),
  opensAt: "2026-11-24T23:30:00.000Z",
  closesAt: "2026-11-29T18:25:00.000Z",
};
const NOV_CLAT = paper("2026-11", "CLAT", 12, "no_attempts");

// November Compare (pooled): All JNVs 46% / 54% / 75% / 1h 33m (89% attempted);
// Grade 11 JEE 50% / 50% / 80% / 1h 40m (90% attempted); West 20% / 50% / 60% / 1h 15m (88% attempted).
const MONTH_COMPARISONS: NvsComparisons = {
  papers: [
    pooled("nov-jee-a", "all", [9, 4.5], [8, 4.0], [9, 7.2], [9, 54000]),
    pooled(NOV_NEET.sessions[0].quizId, "all", [1, 0.1], [1, 0.9], [1, 0.3], [1, 1800]),
    pooled("nov-jee-a", "region", [2, 0.4], [2, 1.0], [2, 1.2], [2, 9000]),
  ],
  months: [
    { month: "2026-11", grade: null, scope: "all", attemptedStudentCount: 890, enrolledOrAttemptedStudentCount: 1000 },
    { month: "2026-11", grade: 11, scope: "all", attemptedStudentCount: 450, enrolledOrAttemptedStudentCount: 500 },
    { month: "2026-11", grade: null, scope: "region", attemptedStudentCount: 70, enrolledOrAttemptedStudentCount: 80 },
  ],
  subjects: [],
};

/**
 * Month, Paper page & Students fixture.
 * October: Asha alone, 300/300 in 100 s (1 of 2 → 50%; 100%; 2m).
 * November: Asha −3/300 (3600 s, Struggled, Under 90 min); Bala 159/300 (7200 s, not submitted, not on enrolled list);
 * Chitra 90/0 (5400 s, no score); Dev (G11, Results awaited due to NDA); Esha (G12, Absent).
 * All grades: 3 of 5 (60%), 26%, 63%, 48%, 1h 30m. Grade 11: 2 of 3 (67%), 26%, 45%, 60%, 1h 30m. Grade 12: 1 of 2 (50%), —, 100%, 25%, 1h 30m.
 */
export const NVS_MONTH_FIXTURE: NvsPerformanceResponse = {
  papers: [OCT_JEE, NOV_JEE, NOV_NEET, NOV_NDA, NOV_CLAT],
  enrolled: [
    { month: "2026-10", grade: 11, userIds: ["asha", "dev"] },
    { month: "2026-11", grade: 11, userIds: ["asha", "dev"] },
    { month: "2026-11", grade: 12, userIds: ["chitra", "esha"] },
  ],
  students: [
    { userId: "asha", name: "Asha Bose", studentId: "E2E-NP-1", grade: 11, examPreparingFor: "Engineering" },
    { userId: "bala", name: "Bala Nair", studentId: "E2E-NP-2", grade: 11, examPreparingFor: "Engineering" },
    { userId: "chitra", name: "Chitra Rao", studentId: "E2E-NP-3", grade: 12, examPreparingFor: "Medical" },
    { userId: "dev", name: "Dev Shah", studentId: "E2E-NP-4", grade: 11, examPreparingFor: "NDA" },
    { userId: "esha", name: "Esha Iyer", studentId: "E2E-NP-5", grade: 12, examPreparingFor: "Medical" },
  ],
  results: [
    result("asha", OCT_JEE.key, { marks: 300, maxMarks: 300, correct: 75, attempted: 75, questions: 75, timeSpent: 100 }),
    result("asha", NOV_JEE.key, { marks: -3, maxMarks: 300, correct: 12, attempted: 40, questions: 75, timeSpent: 3600 }, true, [
      // Listed Chemistry first; the paper (Physics Q1, Chemistry Q9) puts Physics first.
      subject("Chemistry", 49, 250),
      subject("Physics", 5, 100),
    ]),
    result("bala", NOV_JEE.key, { marks: 159, maxMarks: 300, correct: 30, attempted: 50, questions: 75, timeSpent: 7200 }, false, [
      subject("Physics", 35, 100),
    ]),
    result("chitra", NOV_NEET.key, { marks: 90, maxMarks: 0, correct: 20, attempted: 20, questions: 80, timeSpent: 5400 }),
  ],
  region: "West",
  comparisons: MONTH_COMPARISONS,
  serverTime: "2026-11-30T08:30:00.000Z",
};

export const NVS_EMPTY_FIXTURE: NvsPerformanceResponse = {
  ...NVS_MONTH_FIXTURE,
  papers: [NOV_NDA],
  results: [],
};

export const emptyMonthDetail = (month: string): NvsMonthResponse => ({ month, chapters: [], questions: [] });

// JEE: Kinematics 25%, Optics 0% (to focus on, JEE High, Q6 2 wrong before Q5 1 wrong), Atoms 19.6% → "20%" (not under 20%) → "1 of 3".
export const NVS_NOVEMBER_DETAIL: NvsMonthResponse = {
  month: "2026-11",
  chapters: [
    chapter("asha", NOV_JEE.key, "Physics", "Kinematics", 0, 12, null, 1),
    chapter("bala", NOV_JEE.key, "Physics", "Kinematics", 6, 12, null, 1),
    chapter("asha", NOV_JEE.key, "Physics", "Optics", -1, 4, "High", 5),
    chapter("bala", NOV_JEE.key, "Physics", "Optics", 1, 4, "High", 5),
    chapter("asha", NOV_JEE.key, "Chemistry", "Atoms", 49, 250, null, 9),
    chapter("chitra", NOV_NEET.key, "Biology", "Cells", 1, 10),
    chapter("chitra", NOV_NEET.key, "Biology", "Plants", 9, 10),
  ],
  questions: [
    question(NOV_JEE.key, "Physics", "Kinematics", 1, [2, 1, 1, 0]),
    question(NOV_JEE.key, "Physics", "Optics", 5, [2, 1, 1, 0]),
    question(NOV_JEE.key, "Physics", "Optics", 6, [2, 0, 2, 0]),
    question(NOV_JEE.key, "Chemistry", "Atoms", 9, [1, 1, 0, 0]),
  ],
};

export const NVS_NOVEMBER_DETAIL_NO_JEE_CHAPTERS: NvsMonthResponse = {
  month: "2026-11",
  chapters: NVS_NOVEMBER_DETAIL.chapters.filter((row) => row.paperKey !== NOV_JEE.key),
  questions: NVS_NOVEMBER_DETAIL.questions.map((row) => (row.paperKey === NOV_JEE.key ? { ...row, chapter: null } : row)),
};

const YEAR_MONTHS = ["2026-09", "2026-10", "2026-11"];

const weakSeries = (label: string, grade: number, months: string[], subjects: [string, ...number[]][]) => {
  const papers = months.map((month) => paper(month, label, grade, "results"));
  const results = papers.map((p, index) =>
    result(
      "asha",
      p.key,
      { marks: 50, maxMarks: 100, correct: 10, attempted: 20, questions: 40, timeSpent: 3600 },
      true,
      subjects.map(([name, ...marks]) => subject(name, marks[index] * 10, 1000)),
    ),
  );
  return { papers, results };
};

const WEAK_SERIES = [
  weakSeries("JEE", 11, YEAR_MONTHS, [["Mathematics", 5, 50, 15], ["Chemistry", 50, 19.6, 50], ["Physics", 10, 10, 50]]),
  weakSeries("NEET", 12, YEAR_MONTHS, [["Biology", 5, 5, 50], ["Chemistry", 10, 50, 50], ["Physics", 10, 10, 10]]),
  weakSeries("CLAT", 12, YEAR_MONTHS, [["Logical Reasoning", 50, 50, 50], ["Legal Reasoning", 10, 10, 10], ["English", 50, 50, 50]]),
  weakSeries("NDA", 11, ["2026-10", "2026-11"], [["GAT", 50, 50], ["English", 5, 5], ["Mathematics", 10, 10]]),
];

/**
 * All year charts + Compare + Subjects weak again and again (12 subjects, 5 weak).
 * School charts: Sep/Oct/Nov all 50% score, 50% acc, 50% attempt rate, 1h 0m; Papers held: Sep 3 · Oct 4 · Nov 4.
 * All JNVs score: Sep 60%, Oct 40%, Nov 40% → at or above in 2 of 3 months; Region Nov 30% → 1 of 1 month.
 * Subject compare (G11 JEE Physics): All JNVs Sep 25%, Oct 8%, Nov —.
 */
export const NVS_WEAK_FIXTURE: NvsPerformanceResponse = {
  ...NVS_MONTH_FIXTURE,
  papers: WEAK_SERIES.flatMap((entry) => entry.papers).sort((a, b) => a.month.localeCompare(b.month)),
  results: WEAK_SERIES.flatMap((entry) => entry.results),
  comparisons: {
    papers: [
      pooled("2026-09-g11-jee", "all", [10, 6.0], [10, 8.0], [10, 7.0], [10, 36000]),
      pooled("2026-10-g11-jee", "all", [10, 4.0], [10, 5.0], [10, 5.0], [10, 36000]),
      pooled("2026-11-g11-jee", "all", [10, 4.0], [10, 5.0], [10, 5.0], [10, 36000]),
      pooled("2026-11-g11-jee", "region", [2, 0.6], [2, 1.0], [2, 1.2], [2, 5400]),
    ],
    months: [],
    subjects: [
      { quizId: "2026-09-g11-jee", scope: "all", subject: "Physics", scoreStudentCount: 20, sumScore: 5 },
      { quizId: "2026-10-g11-jee", scope: "all", subject: "Physics", scoreStudentCount: 4, sumScore: 0.3 },
    ],
  },
};

const YEAR_JEE = YEAR_MONTHS.map((month) => paper(month, "JEE", 12, "results"));
const YEAR_NEET11 = YEAR_MONTHS.map((month) => paper(month, "NEET", 11, "results"));
const YEAR_NEET12 = ["2026-10", "2026-11"].map((month) => paper(month, "NEET", 12, "results"));
const STRUGGLERS = Array.from({ length: 26 }, (_, index) => String(index + 1).padStart(2, "0"));

const yearSitting = (
  userId: string,
  p: NvsPerformancePaper,
  [marks, correct, attempted, timeSpent]: [number, number | null, number | null, number | null],
  submitted = true,
  subjects: [string, number][] = [],
) =>
  result(
    userId,
    p.key,
    { marks, maxMarks: 100, correct, attempted, questions: correct == null ? null : 50, timeSpent },
    submitted,
    subjects.map(([name, m]) => subject(name, m, 50)),
  );

/**
 * Students over the year + Student report + PDF fixture.
 * Struggling (27: Asha JEE + 26 strugglers), Declining (1: Chitra), Improving (1: Dev), All students (32: + Bala, Esha, Asha NEET).
 * Asha JEE: 3 of 3, Up and down (0 → −5 → 40, avg 12%), Struggled Sep/Oct, Physics 0% / −10% / 60% (+70 pts); switches to Grade 12 · NEET (1 of 2, Nov Not attempted).
 * Engineering filter: 29 rows (Asha ×2, Dev, 26 strugglers) → exercises Show all + state preservation on Back.
 */
export const NVS_YEAR_STUDENTS_FIXTURE: NvsPerformanceResponse = {
  ...NVS_MONTH_FIXTURE,
  papers: [...YEAR_JEE, ...YEAR_NEET11, ...YEAR_NEET12].sort((a, b) => a.month.localeCompare(b.month)),
  enrolled: [
    ...YEAR_MONTHS.map((month) => ({ month, grade: 11, userIds: ["chitra", "dev"] })),
    ...YEAR_MONTHS.map((month) => ({ month, grade: 12, userIds: month === "2026-11" ? ["asha", "bala", "esha"] : ["asha", "esha"] })),
  ],
  students: [
    { userId: "asha", name: "Asha Bose", studentId: "E2E-NP-1", grade: 12, examPreparingFor: "Engineering" },
    { userId: "bala", name: "Bala Nair", studentId: "E2E-NP-2", grade: 12, examPreparingFor: "Medical" },
    { userId: "chitra", name: "Chitra Rao", studentId: "E2E-NP-3", grade: 11, examPreparingFor: "Medical" },
    { userId: "dev", name: "Dev Shah", studentId: "E2E-NP-4", grade: 11, examPreparingFor: "Engineering" },
    { userId: "esha", name: "Esha Iyer", studentId: "E2E-NP-5", grade: 12, examPreparingFor: null },
    ...STRUGGLERS.map((n) => ({ userId: `s${n}`, name: `Student ${n}`, studentId: `E2E-NP-S${n}`, grade: 12, examPreparingFor: "Engineering" as const })),
  ],
  results: [
    yearSitting("asha", YEAR_JEE[0], [0, 10, 20, 3000], true, [["Physics", 0], ["Chemistry", 0]]),
    yearSitting("asha", YEAR_JEE[1], [-5, 5, 25, 6000], false, [["Chemistry", 0], ["Physics", -5]]),
    yearSitting("asha", YEAR_JEE[2], [40, 20, 25, 7200], true, [["Physics", 30], ["Chemistry", 10]]),
    yearSitting("asha", YEAR_NEET12[0], [30, 15, 30, 6600]),
    yearSitting("bala", YEAR_JEE[2], [0, null, null, null]),
    yearSitting("esha", YEAR_JEE[0], [50, null, null, null], true, [["Physics", 25], ["Chemistry", 25]]),
    yearSitting("esha", YEAR_JEE[2], [55, null, null, null], true, [["Physics", 20], ["Chemistry", 35]]),
    ...STRUGGLERS.flatMap((n) => YEAR_JEE.map((p) => yearSitting(`s${n}`, p, [0, null, null, null]))),
    ...[70, 50, 30].map((marks, index) => yearSitting("chitra", YEAR_NEET11[index], [marks, null, null, null])),
    ...[10, 30, 50].map((marks, index) => yearSitting("dev", YEAR_NEET11[index], [marks, null, null, null])),
  ],
};
