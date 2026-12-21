// Student support reads (Teacher View v2, af_lms #324): the Score journey for a
// grade and one student's report. BigQuery for results, Postgres for PYQ links.
// Every rule lives in student-support-rules.ts; this file only fetches and shapes.
import {
  DIM_STUDENT_TABLE,
  FACT_QUESTION_LEVEL_TABLE,
  FACT_TABLE,
  MAJOR_TEST_FORMATS,
  SUBMITTED_ONLY,
  getBigQueryClient,
  getCumulativeALData,
} from "./bigquery";
import { getRetestSessionIds } from "./quiz-session-retests";
import legacyChapterMap from "./data/legacy-chapter-map.json";
import { isAdvancedTest } from "./academic-level";
import { CURRENT_ACADEMIC_YEAR } from "./constants";
import { query } from "./db";
import { schoolPartitionSql } from "./school-partitions";
import { ttlCache } from "./ttl-cache";
import {
  type JourneySitting,
  academicYearStart,
  previousAcademicYearStart,
  alStatus,
  byDateThenSession,
  chapterFlag,
  examName,
  latestChange,
  latestLevel,
  levelForTest,
  listedSessions,
  passMark,
  questionsToNext,
  scoreTrend,
  sittingChanges,
  studentRetests,
  inTestCohort,
  studentExamStream,
  testInStream,
  topicFlag,
} from "./student-support-rules";
import type {
  ChapterRow,
  CutoffRow,
  JourneyTest,
  TopicRow,
  SubjectScore,
  TestResult,
  ExamChapters,
  ScoreJourneyData,
  ScoreJourneyRow,
  StudentReportData,
  TestChange,
  TestHistoryRow,
  TestScore,
} from "@/types/student-support";
import type { ProgressionEntry, ProgressionTest } from "@/types/quiz";

// Question -> live new-CMS chapter, both CMS generations (etl-next bridge_question_chapter).
const QUESTION_CHAPTER_TABLE = "`avantifellows.production_dbt_final.bridge_question_chapter`";
const CHAPTER_DIM_TABLE = "`avantifellows.production_dbt_final.dim_chapter`";
// Question -> topic: a new-CMS question's tagged topics, or an old-CMS
// question's topics in Vishal's per-question tags. Topic codes are per exam
// (JM-/JA-/NE-), so the topic of the test's own exam wins, then the primary
// or most confident tag, as in the prototype.
const QUESTION_TOPIC_TABLE = "`avantifellows.production_dbt_final.bridge_question_topic`";
// Old-CMS chapter name (lower-cased) + subject -> this year's chapter code, for
// old-CMS questions with no per-question tag: the curated "Legacy Chapter Map"
// of the AY 2026-27 question tagging (Sep 2026): 417 legacy spellings onto 115
// chapters; names that aren't chapters, like "MOCK PAPERS", are left out.
const LEGACY_CHAPTERS: { name: string; subject: string; code: string }[] = legacyChapterMap;
const TOPIC_DIM_TABLE = "`avantifellows.production_dbt_final.dim_topic`";
const LEGACY_TOPIC_TAGS_TABLE = "`avantifellows.curriculum.legacy_question_topic_tags`";
const CUTOFF_TABLE = "`avantifellows.production_dbt_final.dim_test_cutoffs`";

// Chapter competency counts answers from chapter tests as well as full tests.
const COMPETENCY_FORMATS = [...MAJOR_TEST_FORMATS, "chapter_test"];

// Baselines and dummy tests say nothing about chapters taught: left out of
// competency, as in the prototype. Matched by name; there is no flag for them.
const NOT_COMPETENCY = /baseline|dummy/i;

// Each stream sees only its own exams: NEET ↔ medical, JEE ↔ engineering.
const COURSES: Record<"engineering" | "medical", string[]> = {
  engineering: ["JEE Mains", "JEE Advanced"],
  medical: ["NEET"],
};

const num = (v: unknown): number | null => {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const round1 = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10);

// The warehouse changes only when the ETL runs, so views are kept for 15
// minutes per server instance; cutoffs and PYQ links, which change far less
// often, for an hour.
const VIEW_TTL_MS = 15 * 60 * 1000;
const REFERENCE_TTL_MS = 60 * 60 * 1000;
const journeyCache = ttlCache<ScoreJourneyData>(VIEW_TTL_MS);
const reportCache = ttlCache<StudentReportData | null>(VIEW_TTL_MS);
const cutoffCache = ttlCache<CutoffRow[]>(REFERENCE_TTL_MS, 1);
const pyqCache = ttlCache<Map<string, string[]>>(REFERENCE_TTL_MS, 1);
const pct = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : null);
const dateString = (v: unknown) =>
  typeof v === "string" ? v : ((v as { value?: string } | null)?.value ?? "");

interface StudentRaw {
  uid: string;
  student_id: string | null;
  name: string | null;
  gender: string | null;
  stream: string | null;
  category: string | null;
  mode_al: string | null;
  predicted_al: string | null;
}

/** Enrolled students of one School + grade + program, from dim_student. */
async function getStudents(
  udise: string,
  grade: number,
  program: string,
  opts: { stream?: string; uid?: string } = {}
): Promise<StudentRaw[]> {
  const params: Record<string, string | number> = { udise, grade, program };
  if (opts.stream) params.stream = opts.stream;
  if (opts.uid) params.uid = Number(opts.uid);
  const sql = `
    SELECT
      CAST(enrollment_user_id AS STRING) AS uid,
      MAX(pk_student_id) AS student_id,
      ANY_VALUE(student_full_name) AS name,
      ANY_VALUE(student_gender) AS gender,
      ANY_VALUE(student_stream) AS stream,
      ANY_VALUE(student_category) AS category,
      MAX(academic_level) AS mode_al,
      MAX(predicted_academic_level) AS predicted_al
    FROM ${DIM_STUDENT_TABLE}
    WHERE student_school_udise_code = @udise
      AND student_grade = @grade
      AND student_program = @program
      AND academic_year = '${CURRENT_ACADEMIC_YEAR}'
      AND student_status = 'Enrolled'
      ${opts.stream ? "AND LOWER(student_stream) = @stream" : ""}
      ${opts.uid ? "AND enrollment_user_id = @uid" : ""}
    GROUP BY enrollment_user_id
  `;
  const [rows] = await getBigQueryClient().query({ query: sql, params });
  return rows as StudentRaw[];
}

/**
 * Cutoff marks per stream + category + level, for the current year or the
 * latest earlier year that has them (the warehouse's own carry-forward rule).
 */
async function getCutoffs(): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  for (const r of await getCutoffTable()) map.set(cutoffKey(r.stream, r.category, r.level), r.marks);
  return map;
}

/** The AL cutoff table the Student support "AL score table" shows: every
 *  stream + category + level with its cutoff marks and year. */
export function getCutoffTable(): Promise<CutoffRow[]> {
  return cutoffCache("cutoffs", loadCutoffs);
}

async function loadCutoffs(): Promise<CutoffRow[]> {
  const sql = `
    SELECT academic_year, test_stream, category, academic_level, cutoff_marks
    FROM ${CUTOFF_TABLE}
    WHERE academic_year <= '${CURRENT_ACADEMIC_YEAR}'
      AND exam_name IN ('JEE Mains', 'NEET')
    QUALIFY academic_year = MAX(academic_year) OVER (PARTITION BY test_stream, exam_name)
  `;
  const [rows] = await getBigQueryClient().query({ query: sql });
  return (
    rows as { academic_year: string; test_stream: string; category: string; academic_level: string; cutoff_marks: number }[]
  ).map((r) => ({
    year: r.academic_year,
    stream: r.test_stream,
    category: r.category.trim(),
    level: r.academic_level,
    marks: Number(r.cutoff_marks),
  }));
}

const cutoffKey = (stream: string, category: string, level: string) =>
  `${stream.toLowerCase()}|${category.trim().toLowerCase()}|${level}`;

/** Score % on the newest sitting with marks, retests included. */
function latestPct(sittings: JourneySitting[]): number | null {
  for (let i = sittings.length - 1; i >= 0; i--) {
    const { marks, max } = sittings[i];
    if (marks !== null && max) return round1((marks / max) * 100);
  }
  return null;
}

function journeyRow(
  s: StudentRaw,
  sittings: JourneySitting[],
  cutoffs: Map<string, number>
): Omit<ScoreJourneyRow, "results"> {
  const stream = studentExamStream(s.stream);
  const latest = latestLevel(sittings);
  return {
    uid: s.uid,
    studentId: s.student_id,
    name: s.name?.trim() || s.uid,
    gender: s.gender,
    category: s.category,
    stream: s.stream,
    examStream: stream,
    predicted: s.predicted_al,
    mode: s.mode_al,
    status: alStatus(s.predicted_al, s.mode_al),
    latestAl: latest,
    toNext: questionsToNext(latest, (level) =>
      s.category ? (cutoffs.get(cutoffKey(stream, s.category, level)) ?? null) : null
    ),
    trend: scoreTrend(sittings),
    change: latestChange(sittings),
    latestPct: latestPct(sittings),
  };
}

const YEAR_START = academicYearStart(CURRENT_ACADEMIC_YEAR);
const COMPETENCY_START = previousAcademicYearStart(CURRENT_ACADEMIC_YEAR);

/** One levelled-test sitting as the cumulative AL read gives it. */
interface Sitting {
  sessionId: string;
  date: string;
  testStream: string | null;
  testName: string;
  exam: string | null;
  /** A retest: a sitting of a session flagged as a retest (meta_data.is_retest),
   *  or the student's own repeat of a test name (see studentRetests). */
  retest: boolean;
  level: string;
  marks: number | null;
  max: number | null;
}

/** A student's in-year sittings, oldest first, each marked if it is a
 *  retest: a session flagged as one (`retestSessions`), or the student's own
 *  repeat of a test name. */
function studentSittings(
  progression: ProgressionEntry[],
  tests: Map<string, ProgressionTest>,
  retestSessions: Set<string>
): Sitting[] {
  const sittings: Sitting[] = [];
  for (const p of progression) {
    const test = tests.get(p.session_id);
    if (!test || test.start_date < YEAR_START) continue;
    sittings.push({
      sessionId: p.session_id,
      date: test.start_date,
      testStream: test.stream,
      testName: test.test_name,
      exam: test.course,
      retest: false,
      level: p.academic_level,
      marks: p.marks_scored,
      max: p.max_marks_possible,
    });
  }
  const retests = studentRetests(sittings.map((t) => ({ ...t, name: t.testName, stream: t.testStream })));
  for (const t of sittings) t.retest = retests.has(t.sessionId) || retestSessions.has(t.sessionId);
  return sittings.sort(byDateThenSession);
}

/** The subjects the Score journey's filter can show, in its order. */
const JOURNEY_SUBJECTS = ["Physics", "Chemistry", "Maths", "Biology"];

/**
 * Each student's marks per subject on the grade's full tests this academic
 * year, by uid, then session id, then subject. Read beside the cumulative AL
 * read and joined to the sessions it lists.
 */
async function getSubjectMarks(
  udise: string,
  grade: number,
  program: string
): Promise<Map<string, Map<string, Record<string, SubjectScore>>>> {
  const formats = MAJOR_TEST_FORMATS.map((f) => `'${f}'`).join(",");
  const client = getBigQueryClient();
  const partitions = await schoolPartitionSql(client, udise, { grade, program });
  const sql = `
    WITH subject_marks AS (
      SELECT CAST(enrollment_user_id AS STRING) AS uid, session_id, section,
             ANY_VALUE(marks_scored) AS marks_scored, ANY_VALUE(max_marks_possible) AS max_marks_possible
      FROM ${FACT_TABLE}
      WHERE student_school_udise_code = @udise
        AND student_grade = @grade
        AND student_program = @program
        AND academic_year = '${CURRENT_ACADEMIC_YEAR}'
        AND test_format IN (${formats})
        AND section IN UNNEST(@subjects)
        AND enrollment_user_id IS NOT NULL
        AND session_id IS NOT NULL
        ${SUBMITTED_ONLY}
        ${partitions.sql}
      GROUP BY uid, session_id, section
    )
    SELECT * FROM subject_marks
  `;
  const [rows] = await client.query({
    query: sql,
    params: { udise, grade, program, subjects: JOURNEY_SUBJECTS, ...partitions.params },
  });
  const byStudent = new Map<string, Map<string, Record<string, SubjectScore>>>();
  for (const r of rows as { uid: string; session_id: string; section: string; marks_scored: unknown; max_marks_possible: unknown }[]) {
    const sessions = byStudent.get(r.uid) ?? new Map<string, Record<string, SubjectScore>>();
    const subjects = sessions.get(r.session_id) ?? {};
    subjects[r.section] = { marks: num(r.marks_scored), max: num(r.max_marks_possible) };
    sessions.set(r.session_id, subjects);
    byStudent.set(r.uid, sessions);
  }
  return byStudent;
}

/**
 * Per student: their in-year levelled full-test sittings (Advanced excluded,
 * the same tests that decide dim_student.academic_level), plus their result
 * on each listed test for the per-test columns. The cumulative AL read
 * already returns exactly these and applies the test-grade filter. The
 * columns are the sessions `listedSessions` keeps, ordered by date, then
 * session id, each with its maximum marks and whether it is a retest column
 * (flagged as a retest, or every sitting of it a student's own repeat).
 */
async function getProgressions(
  udise: string,
  grade: number,
  program: string,
  stream?: string,
  testGrade?: number
): Promise<{ tests: JourneyTest[]; byStudent: Map<string, { sittings: Sitting[]; results: Record<string, TestResult> }> }> {
  const [data, subjectMarks] = await Promise.all([
    getCumulativeALData(udise, grade, program, stream, testGrade),
    getSubjectMarks(udise, grade, program),
  ]);
  const flagged = await getRetestSessionIds(data.tests.map((t) => t.session_id));
  const testsById = new Map(data.tests.map((t) => [t.session_id, t]));
  const byStudent = new Map<string, { sittings: Sitting[]; results: Record<string, TestResult> }>();
  for (const s of data.students) {
    byStudent.set(s.student_id, { sittings: studentSittings(s.progression, testsById, flagged), results: {} });
  }
  const all = [...byStudent].flatMap(([uid, { sittings }]) => sittings.map((t) => ({ uid, t })));
  const listed = listedSessions(
    all.map(({ uid, t }) => ({ uid, sessionId: t.sessionId, date: t.date, stream: t.testStream })),
    YEAR_START
  );
  const stats = new Map<string, { max: number; sat: number; retests: number }>();
  for (const { uid, t } of all.filter(({ t }) => listed.has(t.sessionId))) {
    const subjects = subjectMarks.get(uid)?.get(t.sessionId);
    byStudent.get(uid)!.results[t.sessionId] = {
      level: t.level,
      marks: t.marks,
      max: t.max,
      retest: t.retest,
      ...(subjects ? { subjects } : {}),
    };
    const st = stats.get(t.sessionId) ?? { max: 0, sat: 0, retests: 0 };
    stats.set(t.sessionId, {
      max: Math.max(st.max, t.max ?? 0),
      sat: st.sat + 1,
      retests: st.retests + (t.retest ? 1 : 0),
    });
  }
  const tests: JourneyTest[] = data.tests
    .filter((t) => listed.has(t.session_id))
    .map((t) => {
      const st = stats.get(t.session_id)!;
      return {
        sessionId: t.session_id,
        name: t.test_name,
        date: t.start_date,
        stream: t.stream,
        max: st.max || null,
        retest: flagged.has(t.session_id) || st.retests === st.sat,
      };
    })
    .sort(byDateThenSession);
  return { tests, byStudent };
}

/** A student's journey from their sittings: only tests of their exam stream
 *  (as in the report), oldest first, with each level as the mode reads it. */
function journeySittings(sittings: Sitting[], stream: "engineering" | "medical"): JourneySitting[] {
  return sittings
    .filter((t) => testInStream(t.testStream, stream))
    .map((t) => ({
      sessionId: t.sessionId,
      test: t.testName,
      exam: t.exam,
      level: levelForTest(t.level, stream),
      marks: t.marks,
      max: t.max,
      retest: t.retest,
    }));
}

export function getScoreJourney(
  udise: string,
  grade: number,
  program: string,
  stream?: string,
  testGrade?: number
): Promise<ScoreJourneyData> {
  const key = JSON.stringify([udise, grade, program, stream ?? null, testGrade ?? null]);
  return journeyCache(key, () => loadScoreJourney(udise, grade, program, stream, testGrade));
}

async function loadScoreJourney(
  udise: string,
  grade: number,
  program: string,
  stream?: string,
  testGrade?: number
): Promise<ScoreJourneyData> {
  const [students, progressions, cutoffs] = await Promise.all([
    getStudents(udise, grade, program, { stream }),
    getProgressions(udise, grade, program, stream, testGrade),
    getCutoffs(),
  ]);
  // A student's per-test scores follow the test cohort (inTestCohort, as the
  // card and Academic Levels count): every test they sat, except at a physical
  // centre a NEET test for a JEE student or the other way round. So a student
  // with no stream keeps a NEET test, and JNV NVS keeps CA and CLAT tests. A
  // test nobody in its cohort sat gets no column. The journey line and levels
  // (journeySittings) stay with the student's own exam stream.
  const rows = students.map((s) => {
    const p = progressions.byStudent.get(s.uid);
    const stream = studentExamStream(s.stream);
    const own = new Set(
      (p?.sittings ?? []).filter((t) => inTestCohort(s.stream, t.testStream, program)).map((t) => t.sessionId)
    );
    const results = Object.fromEntries(Object.entries(p?.results ?? {}).filter(([id]) => own.has(id)));
    return { ...journeyRow(s, journeySittings(p?.sittings ?? [], stream), cutoffs), results };
  });
  const shown = new Set(rows.flatMap((r) => Object.keys(r.results)));
  return { tests: progressions.tests.filter((t) => shown.has(t.sessionId)), students: rows };
}

interface ChapterRaw {
  test_course: string;
  section: string;
  chapter_key: string;
  chapter_name: string | null;
  chapter_code: string | null;
  priority: string | null;
  topic_code: string | null;
  topic_name: string | null;
  n: number;
  attempted: number;
  correct: number;
  marks: number;
  max_marks: number;
  sessions: string[];
}

/**
 * One student's answers per exam × subject × chapter × topic, summed across tests.
 * Each question's chapter comes from bridge_question_chapter: the new-CMS
 * question's own chapter, or for an old-CMS question its chapter in Vishal's
 * per-question tags. An old-CMS question without a tag falls back to the
 * chapter NAME the old CMS gave it (the fact's chapter_name; its old-CMS
 * chapter ids use an older numbering), mapped to this year's chapter code by
 * LEGACY_CHAPTERS. Its name and priority then come from dim_chapter (one row
 * per code: the one with a priority). On a legacy chapter this year splits in
 * two, the map names the first. A question with neither is left out. The
 * topic comes from the matching topic source; a question without one stays
 * in its chapter under a null topic.
 * The question table is partitioned on hashed_session_id: naming the
 * student's own sessions reads only those partitions.
 */
async function getChapterRows(
  uid: string,
  stream: "engineering" | "medical",
  sessions: { id: string; hash: number }[]
): Promise<ChapterRaw[]> {
  if (sessions.length === 0) return [];
  const priority = stream === "medical" ? "priority_medical" : "priority_engineering";
  const sql = `
    WITH answers AS (
      SELECT session_id, question_id, test_course, section, question_source, question_source_id,
             is_answered, is_correct, marks_obtained, marking_scheme_correct,
             LOWER(TRIM(chapter_name)) AS legacy_chapter, start_date
      FROM ${FACT_QUESTION_LEVEL_TABLE}
      WHERE hashed_session_id IN UNNEST(@hashes)
        AND session_id IN UNNEST(@sessions)
        AND enrollment_user_id = @uid
        AND test_course IN UNNEST(@courses)
        AND test_format IN UNNEST(@formats)
        AND section IS NOT NULL
      QUALIFY ROW_NUMBER() OVER (PARTITION BY session_id, question_id ORDER BY inserted_at_timestamp DESC) = 1
    ),
    -- A question the student met again in another paper (a paper re-used
    -- under another name, or questions shared between papers) counts once, at
    -- its first sitting, so the same question never counts twice.
    first_answers AS (
      SELECT * EXCEPT (start_date) FROM answers
      QUALIFY ROW_NUMBER() OVER (
        PARTITION BY IF(question_source_id IS NULL, CONCAT(session_id, '|', question_id),
                        CONCAT(IFNULL(question_source, ''), '|', question_source_id))
        ORDER BY start_date, session_id
      ) = 1
    ),
    candidate_topics AS (
      SELECT 'nex-gen-cms' AS question_source, CAST(q.fk_question_id AS STRING) AS question_source_id,
             t.topic_code, t.topic_name, q.is_primary, 1.0 AS confidence, t.fk_chapter_id, t.pk_topic_id
      FROM ${QUESTION_TOPIC_TABLE} q
      JOIN ${TOPIC_DIM_TABLE} t ON t.pk_topic_id = q.fk_topic_id
      UNION ALL
      SELECT 'cms', tags.problem_id, t.topic_code, t.topic_name, FALSE, tags.confidence, t.fk_chapter_id, t.pk_topic_id
      FROM ${LEGACY_TOPIC_TAGS_TABLE} tags
      JOIN ${TOPIC_DIM_TABLE} t ON t.pk_topic_id = tags.topic_row_id
    ),
    answer_topics AS (
      SELECT a.*, tp.topic_code, tp.topic_name
      FROM first_answers a
      LEFT JOIN candidate_topics tp
        ON tp.question_source = a.question_source AND tp.question_source_id = a.question_source_id
      QUALIFY ROW_NUMBER() OVER (
        PARTITION BY a.session_id, a.question_id
        ORDER BY STARTS_WITH(tp.topic_code, CASE a.test_course WHEN 'JEE Mains' THEN 'JM-'
                   WHEN 'JEE Advanced' THEN 'JA-' WHEN 'NEET' THEN 'NE-' END) DESC,
                 tp.is_primary DESC, tp.confidence DESC, tp.fk_chapter_id, tp.pk_topic_id
      ) = 1
    ),
    legacy_chapters AS (
      SELECT name, LOWER(subject) AS subject, code FROM UNNEST(@legacy_chapters)
    ),
    chapter_by_code AS (
      SELECT chapter_code, chapter_name, ${priority} AS priority
      FROM ${CHAPTER_DIM_TABLE}
      QUALIFY ROW_NUMBER() OVER (PARTITION BY chapter_code ORDER BY ${priority} IS NULL, pk_chapter_id) = 1
    ),
    resolved AS (
      SELECT a.*, COALESCE(b.chapter_code, l.code) AS chapter_code,
             b.chapter_name AS tagged_name, c.${priority} AS tagged_priority
      FROM answer_topics a
      LEFT JOIN ${QUESTION_CHAPTER_TABLE} b
        ON b.question_source = a.question_source AND b.question_source_id = a.question_source_id
      LEFT JOIN ${CHAPTER_DIM_TABLE} c ON c.pk_chapter_id = b.fk_chapter_id
      -- Matched in the question's own subject only, so a Chemistry question
      -- named "Biomolecules" never lands on the Biology chapter.
      LEFT JOIN legacy_chapters l
        ON b.question_source IS NULL AND l.name = a.legacy_chapter AND l.subject = LOWER(a.section)
      QUALIFY ROW_NUMBER() OVER (PARTITION BY a.session_id, a.question_id ORDER BY b.fk_chapter_id) = 1
    )
    SELECT
      a.test_course,
      a.section,
      a.chapter_code AS chapter_key,
      ANY_VALUE(COALESCE(a.tagged_name, d.chapter_name)) AS chapter_name,
      a.chapter_code,
      ANY_VALUE(COALESCE(a.tagged_priority, d.priority)) AS priority,
      a.topic_code,
      ANY_VALUE(a.topic_name) AS topic_name,
      COUNT(*) AS n,
      COUNTIF(a.is_answered) AS attempted,
      COUNTIF(a.is_correct = 1) AS correct,
      SUM(a.marks_obtained) AS marks,
      SUM(a.marking_scheme_correct) AS max_marks,
      ARRAY_AGG(DISTINCT a.session_id) AS sessions
    FROM resolved a
    LEFT JOIN chapter_by_code d ON d.chapter_code = a.chapter_code
    WHERE a.chapter_code IS NOT NULL
    GROUP BY a.test_course, a.section, a.chapter_code, a.topic_code
  `;
  const [rows] = await getBigQueryClient().query({
    query: sql,
    params: {
      uid: Number(uid),
      courses: COURSES[stream],
      formats: COMPETENCY_FORMATS,
      hashes: [...new Set(sessions.map((x) => x.hash))],
      sessions: sessions.map((x) => x.id),
      legacy_chapters: LEGACY_CHAPTERS,
    },
  });
  return rows as ChapterRaw[];
}

/** Every PYQ document link per chapter code, from the CMS tables in Postgres
 *  (a few hundred rows, so read whole and kept). */
function getPyqLinks(): Promise<Map<string, string[]>> {
  return pyqCache("pyq", async () => {
    const rows = await query<{ code: string; url: string }>(
      `SELECT c.code, r.type_params->>'src_link' AS url
         FROM resource r
         JOIN resource_chapter rc ON rc.resource_id = r.id
         JOIN chapter c ON c.id = rc.chapter_id
        WHERE r.subtype = 'Previous Year Questions'
          AND r.type_params->>'src_link' IS NOT NULL`
    );
    const map = new Map<string, string[]>();
    for (const r of rows) map.set(r.code, [...(map.get(r.code) ?? []), r.url]);
    return map;
  });
}

/** Answers, attempt %, accuracy % and score % over some topic rows. */
function stats(rows: ChapterRaw[]) {
  const sum = (f: (r: ChapterRaw) => number) => rows.reduce((a, r) => a + (Number(f(r)) || 0), 0);
  const n = sum((r) => r.n);
  const att = sum((r) => r.attempted);
  return {
    n,
    attempt: round1(pct(att, n)),
    accuracy: round1(pct(sum((r) => r.correct), att)),
    score: round1(pct(sum((r) => r.marks), sum((r) => r.max_marks))),
  };
}

// The report's exam order, so the Exam choices read the same on every load.
const EXAM_ORDER = ["JEE Main", "NEET", "JEE Advanced"];
const examRank = (exam: string) => (EXAM_ORDER.includes(exam) ? EXAM_ORDER.indexOf(exam) : EXAM_ORDER.length);

function shapeChapters(rows: ChapterRaw[], pyq: Map<string, string[]>): ExamChapters[] {
  const exams = new Map<string, Map<string, ChapterRaw[]>>();
  for (const r of rows) {
    const exam = examName(r.test_course) ?? r.test_course;
    const subjects = exams.get(exam) ?? new Map<string, ChapterRaw[]>();
    subjects.set(r.section, [...(subjects.get(r.section) ?? []), r]);
    exams.set(exam, subjects);
  }
  const ordered = [...exams.entries()].sort(([a], [b]) => examRank(a) - examRank(b) || a.localeCompare(b));
  return ordered.map(([exam, subjects]) => ({
    exam,
    subjects: [...subjects.entries()]
      .map(([subject, raws]) => {
        const pass = passMark(exam, subject);
        const byChapter = new Map<string, ChapterRaw[]>();
        for (const r of raws) byChapter.set(r.chapter_key, [...(byChapter.get(r.chapter_key) ?? []), r]);
        const chapters: ChapterRow[] = [...byChapter.values()].map((topicRaws) => {
          const first = topicRaws[0];
          const c = stats(topicRaws);
          const flag = chapterFlag(c, pass);
          const topics: TopicRow[] = topicRaws
            .filter((r) => r.topic_code)
            .map((r) => {
              const t = stats([r]);
              return { code: r.topic_code!, name: r.topic_name ?? r.topic_code!, ...t, flag: topicFlag(t, flag, pass) };
            })
            .sort((a, b) => (a.score ?? Infinity) - (b.score ?? Infinity));
          return {
            key: first.chapter_key,
            code: first.chapter_code,
            name: first.chapter_name ?? first.chapter_key,
            priority: first.priority,
            ...c,
            tests: new Set(topicRaws.flatMap((r) => r.sessions ?? [])).size,
            flag,
            pyq: first.chapter_code ? (pyq.get(first.chapter_code) ?? []) : [],
            topics,
          };
        });
        const all = stats(raws);
        return {
          subject,
          passMark: pass,
          answers: all.n,
          attempt: all.attempt,
          accuracy: all.accuracy,
          chapters,
        };
      })
      .sort((a, b) => a.subject.localeCompare(b.subject)),
  }));
}

interface TestRaw {
  session_id: string;
  test_name: string;
  start_date: unknown;
  test_course: string | null;
  test_format: string | null;
  test_stream: string | null;
  hashed_session_id: number | null;
  section: string | null;
  marks_scored: number | null;
  max_marks_possible: number | null;
  percentage: number | null;
  num_correct: number | null;
  num_wrong: number | null;
  num_partially_correct: number | null;
  num_skipped: number | null;
  academic_level: string | null;
  centre_rank: number | null;
  takers: number | null;
  /** Everyone at the School + grade + program who sat the session (uids). */
  taker_uids: string[] | null;
}

/**
 * Every full or chapter test the student's School + grade + program sat, in
 * every stream, with the student's result per section (none = absent) and
 * their rank among the School's students. The caller keeps the student's
 * stream: not filtering here lets this read start before the student's stream
 * is known. Full tests make the test history; the sessions the student sat
 * also scope the chapter read. Each row carries the session's takers, for
 * `listedSessions`.
 *
 * Assumption: the warehouse files a student's earlier sittings (grade 11,
 * back to 2025) under the current academic year, so this one-year read still
 * returns them. The chapter map's reach back to COMPETENCY_START and the
 * report's full test history both rely on it: if the warehouse ever files
 * those sittings under their own year instead, they drop out silently and
 * this read needs to cover the previous academic year too.
 */
async function getTestRows(udise: string, grade: number, program: string, uid: string): Promise<TestRaw[]> {
  const formats = COMPETENCY_FORMATS.map((f) => `'${f}'`).join(",");
  const client = getBigQueryClient();
  const partitions = await schoolPartitionSql(client, udise, { grade, program });
  const sql = `
    WITH results AS (
      SELECT
        CAST(enrollment_user_id AS STRING) AS uid, session_id, hashed_session_id, test_name,
        start_date, test_course, test_format, test_stream, section, marks_scored, max_marks_possible, percentage,
        num_correct, num_wrong, num_partially_correct, num_skipped, academic_level
      FROM ${FACT_TABLE}
      WHERE student_school_udise_code = @udise
        AND student_grade = @grade
        AND student_program = @program
        AND academic_year = '${CURRENT_ACADEMIC_YEAR}'
        AND test_format IN (${formats})
        AND session_id IS NOT NULL
        ${SUBMITTED_ONLY}
        ${partitions.sql}
    ),
    tests AS (
      SELECT session_id, ANY_VALUE(hashed_session_id) AS hashed_session_id,
             ANY_VALUE(test_name) AS test_name, MIN(start_date) AS start_date,
             ANY_VALUE(test_course) AS test_course, ANY_VALUE(test_format) AS test_format,
             ANY_VALUE(test_stream) AS test_stream,
             ARRAY_AGG(DISTINCT IF(LOWER(section) = 'overall', uid, NULL) IGNORE NULLS) AS taker_uids
      FROM results GROUP BY session_id
    ),
    ranked AS (
      SELECT uid, session_id,
             RANK() OVER (PARTITION BY session_id ORDER BY marks_scored DESC) AS centre_rank,
             COUNT(*) OVER (PARTITION BY session_id) AS takers
      FROM results WHERE LOWER(section) = 'overall'
    )
    SELECT t.session_id, t.hashed_session_id, t.test_name, t.start_date, t.test_course, t.test_format, t.test_stream,
           r.section, r.marks_scored, r.max_marks_possible, r.percentage, r.num_correct,
           r.num_wrong, r.num_partially_correct, r.num_skipped, r.academic_level,
           k.centre_rank, k.takers, t.taker_uids
    FROM tests t
    LEFT JOIN results r ON r.session_id = t.session_id AND r.uid = @uid
    LEFT JOIN ranked k ON k.session_id = t.session_id AND k.uid = @uid
    ORDER BY t.start_date DESC
  `;
  const [rows] = await client.query({
    query: sql,
    params: { udise, grade, program, uid, ...partitions.params },
  });
  return rows as TestRaw[];
}

function score(r: TestRaw): TestScore {
  return {
    marks: num(r.marks_scored),
    max: num(r.max_marks_possible),
    pct: round1(num(r.percentage)),
    correct: num(r.num_correct),
    wrong: num(r.num_wrong),
    partial: num(r.num_partially_correct),
    skipped: num(r.num_skipped),
  };
}

const isFullTest = (r: TestRaw) => MAJOR_TEST_FORMATS.includes(r.test_format ?? "");
const isOverall = (r: TestRaw) => r.section?.toLowerCase() === "overall";

/** The full tests the report's history lists (see listedSessions): any
 *  date, sat by ≥ 20% of the cohort or by the student. The Score journey's
 *  columns stay this year's; a student's own history goes back as far as
 *  the warehouse files their tests. */
function listedFullTests(rows: TestRaw[], uid: string): Set<string> {
  const seen = new Set<string>();
  const takers = [];
  for (const r of rows.filter(isFullTest)) {
    if (seen.has(r.session_id)) continue;
    seen.add(r.session_id);
    const date = dateString(r.start_date);
    for (const u of r.taker_uids ?? []) takers.push({ uid: u, sessionId: r.session_id, date, stream: r.test_stream });
  }
  return listedSessions(takers, "", uid);
}

function emptyHistoryRow(r: TestRaw): TestHistoryRow {
  return {
    sessionId: r.session_id,
    name: r.test_name,
    date: dateString(r.start_date),
    exam: examName(r.test_course),
    absent: true,
    retest: false,
    level: null,
    rank: null,
    takers: null,
    overall: null,
    subjects: [],
    change: null,
  };
}

/** The history, newest first. `retests` and `changes` come from the
 *  student's sittings, so each row agrees with the Score journey. */
function shapeTests(rows: TestRaw[], retests: Set<string>, changes: Map<string, TestChange>): TestHistoryRow[] {
  const bySession = new Map<string, TestHistoryRow>();
  for (const r of rows.filter(isFullTest)) {
    const row = bySession.get(r.session_id) ?? emptyHistoryRow(r);
    if (r.section) {
      row.absent = false;
      if (isOverall(r)) {
        row.overall = score(r);
        row.level = r.academic_level;
        row.rank = num(r.centre_rank);
        row.takers = num(r.takers);
      } else {
        row.subjects.push({ subject: r.section, ...score(r) });
      }
    }
    bySession.set(r.session_id, row);
  }
  const tests = [...bySession.values()].sort((a, b) => byDateThenSession(b, a));
  for (const t of tests) {
    t.retest = retests.has(t.sessionId);
    t.change = changes.get(t.sessionId)?.change ?? null;
    t.subjects.sort((a, b) => a.subject.localeCompare(b.subject));
  }
  return tests;
}

/** Ids of the student's own repeats among every full or chapter test they
 *  sat in `rows` (one sitting per session), for the chapter map. */
function satRetests(rows: TestRaw[]): Set<string> {
  const sittings = new Map<string, { sessionId: string; name: string; date: string; stream: string | null }>();
  for (const r of rows) {
    if (r.section && !sittings.has(r.session_id)) {
      sittings.set(r.session_id, { sessionId: r.session_id, name: r.test_name, date: dateString(r.start_date), stream: r.test_stream });
    }
  }
  return studentRetests([...sittings.values()]);
}

/** Ids of the student's own retests among the full tests they sat. */
function reportRetests(rows: TestRaw[]): Set<string> {
  return studentRetests(
    rows
      .filter((r) => isFullTest(r) && isOverall(r))
      .map((r) => ({ sessionId: r.session_id, name: r.test_name, date: dateString(r.start_date), stream: r.test_stream }))
  );
}

/**
 * The student's levelled full tests, oldest first: the same tests the
 * cumulative AL read gives the Score journey (Advanced excluded), taken from
 * rows the report already has rather than a second scan.
 */
function sittingsFromTests(
  rows: TestRaw[],
  retests: Set<string>,
  stream: "engineering" | "medical"
): JourneySitting[] {
  return rows
    .filter((r) => isFullTest(r) && !isAdvancedTest(r.test_name) && isOverall(r) && r.academic_level)
    .map((r) => ({ r, date: dateString(r.start_date), sessionId: r.session_id }))
    .sort(byDateThenSession)
    .map(({ r }) => ({
      sessionId: r.session_id,
      test: r.test_name,
      exam: r.test_course,
      level: levelForTest(r.academic_level!, stream),
      marks: num(r.marks_scored),
      max: num(r.max_marks_possible),
      retest: retests.has(r.session_id),
    }));
}

/** One student's report, or null when they are not an enrolled student of
 *  this School + grade + program (the caller answers 404). */
export function getStudentReport(
  udise: string,
  grade: number,
  program: string,
  uid: string
): Promise<StudentReportData | null> {
  return reportCache(JSON.stringify([udise, grade, program, uid]), () => loadStudentReport(udise, grade, program, uid));
}

async function loadStudentReport(
  udise: string,
  grade: number,
  program: string,
  uid: string
): Promise<StudentReportData | null> {
  // Two rounds of reads: everything that needs only the request, then the
  // chapter answers, which need the sessions the student sat.
  const [[student], cutoffs, allTestRows, pyq] = await Promise.all([
    getStudents(udise, grade, program, { uid }),
    getCutoffs(),
    getTestRows(udise, grade, program, uid),
    getPyqLinks(),
  ]);
  if (!student) return null;
  const stream = studentExamStream(student.stream);
  const listed = listedFullTests(allTestRows, uid);
  // The history lists tests of any date; the header (Mode AL, Latest AL, the
  // score graph) reads this year's only, so it agrees with the Score journey.
  const historyRows = allTestRows.filter(
    (r) => testInStream(r.test_stream, stream) && (!isFullTest(r) || listed.has(r.session_id))
  );
  const testRows = historyRows.filter((r) => dateString(r.start_date) >= YEAR_START);
  // Chapter competency reaches back a year further than the test lists: every
  // full or chapter test in the student's stream since COMPETENCY_START (the
  // warehouse files a student's earlier sittings under this academic year).
  // Old questions land on chapters through the live question → chapter map.
  const competencyRows = allTestRows.filter(
    (r) => testInStream(r.test_stream, stream) && dateString(r.start_date) >= COMPETENCY_START
  );
  const lastYearRows = competencyRows.filter((r) => dateString(r.start_date) < YEAR_START);
  // Retests first: a retest is a paper the student already sat, so its
  // answers would count the same questions twice in the chapter map. Repeats
  // by name are looked for within each year, so a test name reused across
  // years is not taken for a retest.
  const flagged = await getRetestSessionIds([...new Set([...historyRows, ...competencyRows].map((r) => r.session_id))]);
  const retests = new Set([
    ...reportRetests(historyRows.filter((r) => dateString(r.start_date) < YEAR_START)),
    ...reportRetests(testRows),
    ...flagged,
  ]);
  const thisYearRows = competencyRows.filter((r) => dateString(r.start_date) >= YEAR_START);
  const competencyRetests = new Set([...retests, ...satRetests(lastYearRows), ...satRetests(thisYearRows)]);
  const sat = new Map<string, number>();
  for (const r of competencyRows) {
    if (
      r.section &&
      r.hashed_session_id !== null &&
      !NOT_COMPETENCY.test(r.test_name) &&
      !competencyRetests.has(r.session_id)
    ) {
      sat.set(r.session_id, Number(r.hashed_session_id));
    }
  }
  const chapterRows = await getChapterRows(uid, stream, [...sat].map(([id, hash]) => ({ id, hash })));
  const sittings = sittingsFromTests(testRows, retests, stream);
  return {
    student: { ...journeyRow(student, sittings, cutoffs), results: {} },
    chapters: shapeChapters(chapterRows, pyq),
    tests: shapeTests(historyRows, retests, sittingChanges(sittingsFromTests(historyRows, retests, stream))),
  };
}
