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

// NVS Performance tab (#553) fixture. The e2e server cannot read the
// warehouse, so the spec answers the read route in the browser with these
// responses (made-up students; they need not match the seeded roster). Every
// tile figure the spec expects is worked out by hand beside the data.

const paper = (month: string, label: string, grade: number, status: NvsPaperStatus): NvsPerformancePaper => ({
  key: `${month}/G${grade} ${label}`,
  month,
  seriesKey: `G${grade} ${label}`,
  seriesLabel: `Grade ${grade} · ${label}`,
  grade,
  sessions: [{ quizId: `${month}-g${grade}-${label.toLowerCase()}`, sessionId: `${month}-${grade}-${label}`, sessionKey: `key-${month}-g${grade}-${label.toLowerCase()}`, name: `NVS G${grade} ${label} Test`, cmsTestId: null }],
  opensAt: `${month}-06T23:30:00.000Z`,
  closesAt: `${month}-10T18:25:00.000Z`,
  status,
});

const OCT_JEE = paper("2026-10", "JEE", 11, "results");
const NOV_JEE = paper("2026-11", "JEE", 11, "results");
const NOV_NEET = paper("2026-11", "NEET", 12, "results");
// Closed on 29 Nov, the day before the fixture's serverTime: its results may still be on their way (2-day rule).
const NOV_NDA: NvsPerformancePaper = {
  ...paper("2026-11", "NDA", 11, "awaiting_results"),
  opensAt: "2026-11-24T23:30:00.000Z",
  closesAt: "2026-11-29T18:25:00.000Z",
};

const result = (userId: string, paperKey: string, overall: NvsMeasures, submitted = true, subjects: NvsSubjectResult[] = []) => ({
  userId,
  paperKey,
  quizId: paperKey,
  submitted,
  overall,
  subjects,
});

const subject = (name: string, marks: number, maxMarks: number): NvsSubjectResult => ({
  subject: name,
  marks,
  maxMarks,
  correct: null,
  attempted: null,
  questions: null,
  timeSpent: null,
});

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

/**
 * Compare → All JNVs / JNVs in our region (West), November.
 * All JNVs: Grade 11 JEE pooled over 9 students (sum of scores 4.5); Grade 12
 * NEET sat by one student at a tiny School (10%).
 * Whole school, all grades: score (4.5 + 0.1) / 10 = 46% (the two Papers'
 * averages 50% and 10% would wrongly give 30%); accuracy (4.0 + 0.9) / 9 =
 * 54%; attempt rate (7.2 + 0.3) / 10 = 75%; time (54000 + 1800) / 10 = 5580 s
 * = 1h 33m; Attempted 890 of 1000 = 89%.
 * Grade 11 (and the JEE Paper's page): 4.5 / 9 = 50%, 4.0 / 8 = 50%, 7.2 / 9 =
 * 80%, 54000 / 9 = 6000 s = 1h 40m; Attempted 450 of 500 = 90%.
 * West: JEE only, 2 students: 0.4 / 2 = 20%, 1.0 / 2 = 50%, 1.2 / 2 = 60%,
 * 9000 / 2 = 4500 s = 1h 15m; Attempted 70 of 80 = 87.5% → 88%.
 */
const NVS_COMPARISONS: NvsComparisons = {
  papers: [
    pooled(NOV_JEE.sessions[0].quizId, "all", [9, 4.5], [8, 4.0], [9, 7.2], [9, 54000]),
    pooled(NOV_NEET.sessions[0].quizId, "all", [1, 0.1], [1, 0.9], [1, 0.3], [1, 1800]),
    pooled(NOV_JEE.sessions[0].quizId, "region", [2, 0.4], [2, 1.0], [2, 1.2], [2, 9000]),
  ],
  months: [
    { month: "2026-11", grade: null, scope: "all", attemptedStudentCount: 890, enrolledOrAttemptedStudentCount: 1000 },
    { month: "2026-11", grade: 11, scope: "all", attemptedStudentCount: 450, enrolledOrAttemptedStudentCount: 500 },
    { month: "2026-11", grade: null, scope: "region", attemptedStudentCount: 70, enrolledOrAttemptedStudentCount: 80 },
  ],
  subjects: [],
};

/**
 * October: Asha alone, full marks in 100 s.
 * November (the latest month): Asha −3 of 300; Bala opened JEE without
 * submitting and is not on the enrolled list; Chitra sat NEET, whose maximum
 * is recorded as 0 (no score). Dev (Grade 11) and Esha (Grade 12) sat nothing.
 *
 * November, all grades: Attempted 3 of {Asha, Dev, Chitra, Esha} ∪ {Asha,
 * Bala, Chitra} = 5 → 60%. Score (−1% + 53%) / 2 = 26%. Accuracy (12/40 +
 * 30/50 + 20/20) / 3 = 63%. Attempt rate (40/75 + 50/75 + 20/80) / 3 = 48%.
 * Time (3600 + 7200 + 5400) / 3 s = 1h 30m.
 * Grade 11: 2 of 3 → 67%; 26%; (0.3 + 0.6) / 2 = 45%; (0.533 + 0.667) / 2 = 60%; 1h 30m.
 * Grade 12: 1 of 2 → 50%; —; 100%; 25%; 1h 30m.
 * October: 1 of 2 → 50%; 100%; 100%; 100%; 1m.
 *
 * November JEE subjects: Physics (5/100 + 35/100) / 2 = 20%; Chemistry, Asha
 * alone, 49/250 = 19.6% → "20%" (weaker, so listed first).
 * Asha's subjects on the Students list: Physics 5% (class average 20%, red),
 * Chemistry 20% (class average 20%, not red).
 */
export const NVS_PERFORMANCE_RESPONSE: NvsPerformanceResponse = {
  papers: [OCT_JEE, NOV_JEE, NOV_NEET, NOV_NDA],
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
      // Listed Chemistry first; the paper (Physics from Q1, Chemistry from Q9) puts Physics first.
      subject("Chemistry", 49, 250),
      subject("Physics", 5, 100),
    ]),
    result("bala", NOV_JEE.key, { marks: 159, maxMarks: 300, correct: 30, attempted: 50, questions: 75, timeSpent: 7200 }, false, [
      subject("Physics", 35, 100),
    ]),
    result("chitra", NOV_NEET.key, { marks: 90, maxMarks: 0, correct: 20, attempted: 20, questions: 80, timeSpent: 5400 }),
  ],
  region: "West",
  comparisons: NVS_COMPARISONS,
  serverTime: "2026-11-30T08:30:00.000Z",
};

/** A year whose only Paper is still waiting for results. */
export const NVS_PERFORMANCE_EMPTY_RESPONSE: NvsPerformanceResponse = {
  ...NVS_PERFORMANCE_RESPONSE,
  papers: [NOV_NDA],
  results: [],
};

/** A month with no chapter or question detail. */
export const emptyMonthDetail = (month: string): NvsMonthResponse => ({ month, chapters: [], questions: [] });

const NOV_CLAT = paper("2026-11", "CLAT", 12, "no_attempts");

/** The year above with a November Grade 12 CLAT Paper that nobody at the School opened. */
export const NVS_PERFORMANCE_BY_PAPER_RESPONSE: NvsPerformanceResponse = {
  ...NVS_PERFORMANCE_RESPONSE,
  papers: [...NVS_PERFORMANCE_RESPONSE.papers, NOV_CLAT],
};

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

/** One question's counts at the School: [took the test, correct, incorrect, did not attempt]. */
const question = (paperKey: string, subjectName: string, name: string, questionNumber: number, counts: [number, number, number, number]): NvsQuestionResult => ({
  paperKey,
  subject: subjectName,
  chapter: name,
  questionNumber,
  tookTest: counts[0],
  correct: counts[1],
  incorrect: counts[2],
  notAttempted: counts[3],
});

/**
 * November's chapter detail.
 * JEE: Kinematics (0/12 + 6/12) / 2 = 25%; Optics (−1/4 + 1/4) / 2 = 0% (to
 * focus on); Atoms 49/250 = 19.6% → "20%", not under 20% → "1 of 3".
 * NEET: Cells 1/10 = 10% (to focus on); Plants 9/10 = 90% → "1 of 2".
 * JEE's Optics has JEE (engineering) priority High. Optics questions: Q6 has
 * 2 incorrect, Q5 1, so Q6 comes first. Chapter order (first question):
 * Kinematics Q1, Optics Q5, Atoms Q9.
 * A student's chapters on the Students list, against the class average:
 * Asha Kinematics 0% (25%, red), Optics −25% (0%, red), Atoms 20% (20%);
 * Bala Kinematics 50% (25%), Optics 25% (0%).
 */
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

/**
 * November's detail with no chapter level on the Grade 11 JEE Paper (as on a
 * CA, CLAT, NDA or CUET Paper): no chapter rows, questions without a chapter.
 */
export const NVS_NOVEMBER_DETAIL_NO_JEE_CHAPTERS: NvsMonthResponse = {
  month: "2026-11",
  chapters: NVS_NOVEMBER_DETAIL.chapters.filter((row) => row.paperKey !== NOV_JEE.key),
  questions: NVS_NOVEMBER_DETAIL.questions.map((row) => (row.paperKey === NOV_JEE.key ? { ...row, chapter: null } : row)),
};

/**
 * The year above with November's Grade 11 JEE Paper held as two sessions (one
 * Paper, students combined): a reports card per session on its page.
 */
export const NVS_PERFORMANCE_MERGED_RESPONSE: NvsPerformanceResponse = {
  ...NVS_PERFORMANCE_RESPONSE,
  papers: NVS_PERFORMANCE_RESPONSE.papers.map((candidate) =>
    candidate.key === NOV_JEE.key
      ? {
          ...candidate,
          sessions: [
            { quizId: "nov-jee-a", sessionId: "701", sessionKey: "key-nov-jee-a", name: "NVS G11 JEE November Test", cmsTestId: null },
            { quizId: "nov-jee-b", sessionId: "702", sessionKey: "key-nov-jee-b", name: "NVS G11 JEE November Test (NDA batch)", cmsTestId: null },
          ],
        }
      : candidate,
  ),
};

const WEAK_MONTHS = ["2026-09", "2026-10", "2026-11"];

/** One student's result on a Paper with per-subject marks [name, marks, max marks]. */
const subjectsResult = (paperKey: string, subjects: [string, number, number][]) =>
  result("asha", paperKey, { marks: 50, maxMarks: 100, correct: 10, attempted: 20, questions: 40, timeSpent: 3600 }, true,
    subjects.map(([name, marks, maxMarks]) => subject(name, marks, maxMarks)));

/** A Paper Series' sittings, each with its subjects' marks of 100 (one column per sitting). */
const series = (label: string, grade: number, months: string[], subjects: [string, ...number[]][]) => {
  const papers = months.map((month) => paper(month, label, grade, "results"));
  const results = papers.map((p, index) =>
    subjectsResult(p.key, subjects.map(([name, ...marks]) => [name, marks[index] * 10, 1000] as [string, number, number])),
  );
  return { papers, results };
};

/**
 * Subjects weak again and again, by hand (each subject's School average is
 * its one student's marks of 100; 19.6 → "20%" is not under 20%):
 * Grade 11 JEE (Sep, Oct, Nov): Physics 10, 10, 50 → weak (Sep, Oct); Chemistry
 *   50, 19.6, 50 → Not under 20%; Mathematics 5, 50, 15 → weak (Sep, Nov). 2 weak.
 * Grade 12 NEET (Sep, Oct, Nov): Physics 10, 10, 10 → weak (Sep, Oct, Nov);
 *   Chemistry 10, 50, 50 → Under 20% in Sep, not weak; Biology 5, 5, 50 → weak (Sep, Oct). 2 weak.
 * Grade 12 CLAT (Sep, Oct, Nov): English 50s; Legal Reasoning 10s → weak; Logical Reasoning 50s. 1 weak.
 * Grade 11 NDA (Oct, Nov only): Mathematics 10, 10; English 5, 5; GAT 50, 50 → Not enough sittings.
 * 12 subjects, 5 weak again and again. Groups: JEE and NEET (2 each; by grade),
 * CLAT (1), NDA (0).
 */
const WEAK_SERIES = [
  series("JEE", 11, WEAK_MONTHS, [["Mathematics", 5, 50, 15], ["Chemistry", 50, 19.6, 50], ["Physics", 10, 10, 50]]),
  series("NEET", 12, WEAK_MONTHS, [["Biology", 5, 5, 50], ["Chemistry", 10, 50, 50], ["Physics", 10, 10, 10]]),
  series("CLAT", 12, WEAK_MONTHS, [["Logical Reasoning", 50, 50, 50], ["Legal Reasoning", 10, 10, 10], ["English", 50, 50, 50]]),
  series("NDA", 11, ["2026-10", "2026-11"], [["GAT", 50, 50], ["English", 5, 5], ["Mathematics", 10, 10]]),
];

export const NVS_PERFORMANCE_WEAK_RESPONSE: NvsPerformanceResponse = {
  ...NVS_PERFORMANCE_RESPONSE,
  papers: WEAK_SERIES.flatMap((entry) => entry.papers).sort((a, b) => a.month.localeCompare(b.month)),
  results: WEAK_SERIES.flatMap((entry) => entry.results),
};

/**
 * Compare on the All year charts (#598, PF-F3): NVS_PERFORMANCE_RESPONSE plus
 * every JNV's October JEE, 10 students: score 6.0 / 10 = 60%, accuracy 9 / 10
 * = 90%, attempt rate 8 / 10 = 80%, time 6000 / 10 = 600 s = 10m. November as
 * in NVS_COMPARISONS (All JNVs 46%, 54%, 75%, 1h 33m; Grade 11 JEE 50%, 50%,
 * 80%, 1h 40m; West, JEE only: 20%, 50%, 60%, 1h 15m; no October).
 * Against the School (Oct 100%, 100%, 100%, 1m; Nov 26%, 63%, 48%, 1h 30m):
 * at or above All JNVs — score 1 of 2 (Oct), accuracy 2 of 2, attempt rate 1
 * of 2 (Oct), time 0 of 2; at or above West — score 1 of 1 (Nov 26% ≥ 20%).
 */
export const NVS_PERFORMANCE_COMPARE_YEAR_RESPONSE: NvsPerformanceResponse = {
  ...NVS_PERFORMANCE_RESPONSE,
  comparisons: {
    ...NVS_COMPARISONS,
    papers: [...NVS_COMPARISONS.papers, pooled(OCT_JEE.sessions[0].quizId, "all", [10, 6.0], [10, 9.0], [10, 8.0], [10, 6000])],
  },
};

/**
 * Compare on Subjects weak again and again (#598, PF-G4): every JNV's Physics
 * on Grade 11 JEE in September, 20 students, sum 5 → 25%; in October 4
 * students, sum 0.3 → 7.5% → "8%"; nothing for November or the region.
 */
export const NVS_PERFORMANCE_WEAK_COMPARE_RESPONSE: NvsPerformanceResponse = {
  ...NVS_PERFORMANCE_WEAK_RESPONSE,
  comparisons: {
    ...NVS_COMPARISONS,
    subjects: [
      { quizId: "2026-09-g11-jee", scope: "all", subject: "Physics", scoreStudentCount: 20, sumScore: 5 },
      { quizId: "2026-10-g11-jee", scope: "all", subject: "Physics", scoreStudentCount: 4, sumScore: 0.3 },
    ],
  },
};

const YEAR_JEE = WEAK_MONTHS.map((month) => paper(month, "JEE", 12, "results"));
const YEAR_NEET = WEAK_MONTHS.map((month) => paper(month, "NEET", 11, "results"));

/** A result of marks out of 100 (so the score is the marks as a percentage). */
const outOf100 = (userId: string, p: NvsPerformancePaper, marks: number, subjects: [string, number][] = []) =>
  result(
    userId,
    p.key,
    { marks, maxMarks: 100, correct: null, attempted: null, questions: null, timeSpent: null },
    true,
    subjects.map(([name, subjectMarks]) => subject(name, subjectMarks, 50)),
  );

/** Twenty-six students who scored 0 in every Grade 12 JEE sitting: Struggling, Flat. */
const STRUGGLERS = Array.from({ length: 26 }, (_, index) => String(index + 1).padStart(2, "0"));

/**
 * Students over the year, by hand (marks of 100; Sep, Oct, Nov):
 * Grade 12 JEE —
 *   Asha (enrolled Sep–Nov): 0, −5, 40 → Struggled Sep, Oct: Struggling; 0 → −5 → 40: Up and down.
 *   Bala (joined in November): Sep, Oct blank; Nov 0 → Struggled in Nov; Not enough tests.
 *   Esha (enrolled Sep–Nov): 50, —, 55 → no Follow-up; Not enough tests.
 *   Student 01–26: 0, 0, 0 → Struggling; Flat.
 * Grade 11 NEET —
 *   Chitra: 70, 50, 30 → Declining. Dev: 10, 30, 50 → Improving.
 * Struggling 27 (Asha + 26), Declining 1, Improving 1, All students 31.
 *
 * Subjects (PF-H3), marks of 50, on Asha's and Esha's JEE papers only (no one
 * else has subject rows):
 *   Asha  Physics   Sep 0 → 0%,    Oct −5 → −10%, Nov 30 → 60%
 *         Chemistry Sep 0 → 0%,    Oct 0 → 0%,    Nov 10 → 20%
 *   Esha  Physics   Sep 25 → 50%,  Oct —,         Nov 20 → 40%
 *         Chemistry Sep 25 → 50%,  Oct —,         Nov 35 → 70%
 *   Class: Sep Physics (0 + 50) / 2 = 25%, Chemistry 25%; Oct Asha alone;
 *          Nov Physics (60 + 40) / 2 = 50%, Chemistry (20 + 70) / 2 = 45%.
 *   Red (below the sitting's class): Asha Sep Physics, Sep Chemistry, Nov Chemistry; Esha Nov Physics.
 */
export const NVS_PERFORMANCE_YEAR_STUDENTS_RESPONSE: NvsPerformanceResponse = {
  ...NVS_PERFORMANCE_RESPONSE,
  papers: [...YEAR_JEE, ...YEAR_NEET].sort((a, b) => a.month.localeCompare(b.month)),
  enrolled: [
    ...WEAK_MONTHS.map((month) => ({ month, grade: 11, userIds: ["chitra", "dev"] })),
    ...WEAK_MONTHS.map((month) => ({ month, grade: 12, userIds: month === "2026-11" ? ["asha", "bala", "esha"] : ["asha", "esha"] })),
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
    outOf100("asha", YEAR_JEE[0], 0, [["Physics", 0], ["Chemistry", 0]]),
    outOf100("asha", YEAR_JEE[1], -5, [["Chemistry", 0], ["Physics", -5]]),
    outOf100("asha", YEAR_JEE[2], 40, [["Physics", 30], ["Chemistry", 10]]),
    outOf100("bala", YEAR_JEE[2], 0),
    outOf100("esha", YEAR_JEE[0], 50, [["Physics", 25], ["Chemistry", 25]]),
    outOf100("esha", YEAR_JEE[2], 55, [["Physics", 20], ["Chemistry", 35]]),
    ...STRUGGLERS.flatMap((n) => YEAR_JEE.map((p) => outOf100(`s${n}`, p, 0))),
    ...[70, 50, 30].map((marks, index) => outOf100("chitra", YEAR_NEET[index], marks)),
    ...[10, 30, 50].map((marks, index) => outOf100("dev", YEAR_NEET[index], marks)),
  ],
};

const REPORT_JEE = WEAK_MONTHS.map((month) => paper(month, "JEE", 12, "results"));
const REPORT_NEET = ["2026-10", "2026-11"].map((month) => paper(month, "NEET", 12, "results"));

/** A result with every overall figure: marks of 100, 50 questions. */
const sitting = (userId: string, p: NvsPerformancePaper, [marks, correct, attempted, timeSpent]: number[], submitted = true, physics?: number) =>
  result(userId, p.key, { marks, maxMarks: 100, correct, attempted, questions: 50, timeSpent }, submitted, physics == null ? [] : [subject("Physics", physics, 50)]);

/**
 * The Student report (PF-I), by hand. Grade 12 JEE Sep–Nov, Grade 12 NEET Oct–Nov.
 *   Asha (enrolled Sep–Nov), JEE: Sep 0 (10/20 correct, 50m), Oct −5 (5/25, 1h 40m, not submitted), Nov 40 (20/25, 2h 0m)
 *         NEET: Oct 30 (15/30, 1h 50m), Nov not attempted.
 *   Bala (joined in November): JEE Nov 20 (10/20, 1h 30m); NEET Nov 50 (25/30, 2h 0m).
 * Asha on JEE: 3 of 3; Up and down (0 → −5 → 40); Struggled Sep, Oct → Struggling.
 *   Tiles: (0 − 5 + 40) / 3 = 12%, (50 + 20 + 80) / 3 = 50%, (40 + 50 + 50) / 3 = 47%, 5400 s = 1h 30m.
 *   Class over the same sittings (Asha ×3, Bala Nov): 55 / 4 = 14%, 50%, 45%, 1h 30m; sittings: Asha 3/3, Bala 1/1 → 100%.
 *   Sittings: Nov 40% (class (40 + 20) / 2 = 30%, +45 pts); Oct −5% (class −5%, −5 pts); Sep 0% (class 0%).
 *   Physics: Nov 30/50 = 60% (+70 pts; class (60 + 20) / 2 = 40%), Oct −10% (−10 pts), Sep 0%.
 * Asha on NEET: 1 of 2; Not enough tests; class: Asha 1/2, Bala 1/1 → 75%.
 * Students over the year: Struggling 1 (Asha · JEE), All students 4.
 */
export const NVS_PERFORMANCE_REPORT_RESPONSE: NvsPerformanceResponse = {
  ...NVS_PERFORMANCE_RESPONSE,
  papers: [...REPORT_JEE, ...REPORT_NEET].sort((a, b) => a.month.localeCompare(b.month)),
  enrolled: WEAK_MONTHS.map((month) => ({ month, grade: 12, userIds: month === "2026-11" ? ["asha", "bala"] : ["asha"] })),
  students: [
    { userId: "asha", name: "Asha Bose", studentId: "E2E-NP-1", grade: 12, examPreparingFor: "Engineering" },
    { userId: "bala", name: "Bala Nair", studentId: "E2E-NP-2", grade: 12, examPreparingFor: "Medical" },
  ],
  results: [
    sitting("asha", REPORT_JEE[0], [0, 10, 20, 3000], true, 0),
    sitting("asha", REPORT_JEE[1], [-5, 5, 25, 6000], false, -5),
    sitting("asha", REPORT_JEE[2], [40, 20, 25, 7200], true, 30),
    sitting("bala", REPORT_JEE[2], [20, 10, 20, 5400], true, 10),
    sitting("asha", REPORT_NEET[0], [30, 15, 30, 6600]),
    sitting("bala", REPORT_NEET[1], [50, 25, 30, 7200]),
  ],
};
