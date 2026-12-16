// Which tests a cumulative student report covers: the last few AIATs, AIETs and
// mock tests a School + grade + program wrote this academic year, JEE Main or NEET.
import { FACT_TABLE, SUBMITTED_ONLY, getBigQueryClient, testCohort } from "./bigquery";
import { isAdvancedTest } from "./academic-level";
import { CURRENT_ACADEMIC_YEAR } from "./constants";
import { getRetestSessionIds } from "./quiz-session-retests";
import { academicYearStart, listedSessions } from "./student-support-rules";
import { ttlCache } from "./ttl-cache";
import type { CumulativeDesign, CumulativeTest } from "@/types/cumulative-report";

// AIATs and AIETs are major, part or full-syllabus tests. Matched by format, not
// by name: Punjab, Uttarakhand and statewide papers of the same series are named
// "MT-03" or "FST-01" with no "AIAT" in them.
// Past-year JEE/NEET papers sat as mocks count too. The same formats as the
// per-student cumulative report Gurukul links to (reporting cumulative_report.py).
const FORMATS = ["major_test", "part_test", "full_syllabus_test", "mock_test", "previous_year_test"];
/** How many tests a report covers, as in Gurukul's cumulative report. */
const MAX_TESTS = 3;
const DESIGN_BY_COURSE: Record<string, CumulativeDesign> = { "JEE Mains": "jee", NEET: "neet" };

// Filed under the same formats, but not part of the series. There is no flag for them.
const NOT_IN_SERIES = /baseline|dummy|selection/i;
// Some retests are only marked in the name, with no is_retest on the session.
const NAMED_RETEST = /(^|[^a-z])re[-\s]?test/i;

const YEAR_START = academicYearStart(CURRENT_ACADEMIC_YEAR);

/** One session, with the students of the cohort who submitted it. */
export interface TestSessionRow {
  session_id: string;
  test_id: string;
  cms_test_id: string | null;
  test_name: string;
  test_course: string;
  date: string;
  uids: string[];
}

const pad = (n: string) => n.padStart(2, "0");

/** "JNV-G12-FST-01-JEE Main (AIAT-05)" → "AIAT-05"; the whole name when it has no test number. */
export function testLabel(name: string): string {
  const series = name.match(/(AIAT|AIET)[\s_-]*0*(\d+)/i);
  if (series) return `${series[1].toUpperCase()}-${pad(series[2])}`;
  const mock = name.match(/(?:Mock[\s_-]*Test|MoT)[\s_-]*0*(\d+)/i);
  if (mock) return `${/PYQ/i.test(name) ? "PYQ " : ""}Mock Test-${pad(mock[1])}`;
  const other = name.match(/(?:^|[^a-z])(MT|FST)[\s_-]*0*(\d+)/i);
  if (other) return `${other[1].toUpperCase()}-${pad(other[2])}`;
  return name.trim();
}

const paperKey = (r: TestSessionRow) => `${r.test_course}|${r.cms_test_id ?? r.session_id}`;

/** The sessions of one paper as one test. Its name and date are those of the
 *  first main sitting, not of one or two students who sat it early. */
function mergeSessions(sessions: TestSessionRow[]): CumulativeTest {
  const ordered = [...sessions].sort((a, b) => a.date.localeCompare(b.date) || a.session_id.localeCompare(b.session_id));
  const most = Math.max(...ordered.map((s) => s.uids.length));
  const main = ordered.find((s) => s.uids.length * 2 >= most)!;
  return {
    cms_test_id: main.cms_test_id,
    session_ids: ordered.map((s) => s.session_id),
    test_ids: ordered.map((s) => s.test_id),
    name: main.test_name,
    label: testLabel(main.test_name),
    date: main.date,
  };
}

/** Without the retests of a test the cohort also sat the first time. A session
 *  flagged as a retest with no such sitting is the cohort's only one, so it stays. */
function withoutRetests(rows: TestSessionRow[], retestSessions: Set<string>): TestSessionRow[] {
  const testKey = (r: TestSessionRow) => `${r.test_course}|${testLabel(r.test_name)}`;
  const isRetest = (r: TestSessionRow) => retestSessions.has(r.session_id) || NAMED_RETEST.test(r.test_name);
  const firstSittings = rows.filter((r) => !isRetest(r));
  const papers = new Set(firstSittings.map(paperKey));
  const tests = new Set(firstSittings.map(testKey));
  return rows.filter((r) => !isRetest(r) || (!papers.has(paperKey(r)) && !tests.has(testKey(r))));
}

/**
 * The last MAX_TESTS tests per design, oldest first. Left out: baselines,
 * selection tests, JEE Advanced, retests, and a paper under 20% of the cohort
 * sat (the Score journey's rule, counted over all of the paper's sessions).
 */
export function cumulativeTests(
  rows: TestSessionRow[],
  retestSessions: Set<string>
): Record<CumulativeDesign, CumulativeTest[]> {
  const series = rows.filter((r) => !NOT_IN_SERIES.test(r.test_name) && !isAdvancedTest(r.test_name));
  const counted = withoutRetests(series, retestSessions);
  const listed = listedSessions(
    counted.flatMap((r) => r.uids.map((uid) => ({ uid, sessionId: paperKey(r), date: r.date, stream: r.test_course }))),
    YEAR_START
  );
  const papers = new Map<string, TestSessionRow[]>();
  for (const r of counted) {
    const key = paperKey(r);
    if (listed.has(key)) papers.set(key, [...(papers.get(key) ?? []), r]);
  }
  const tests: Record<CumulativeDesign, CumulativeTest[]> = { jee: [], neet: [] };
  for (const sessions of papers.values()) {
    tests[DESIGN_BY_COURSE[sessions[0].test_course]].push(mergeSessions(sessions));
  }
  const lastTests = (list: CumulativeTest[]) =>
    list.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name)).slice(-MAX_TESTS);
  return { jee: lastTests(tests.jee), neet: lastTests(tests.neet) };
}

const cache = ttlCache<Record<CumulativeDesign, CumulativeTest[]>>(15 * 60 * 1000);

/** `fresh` skips the cache, so a report being generated never misses a test that just came in. */
export function getCumulativeTests(udise: string, grade: number, program: string, { fresh = false } = {}) {
  return cache(JSON.stringify([udise, grade, program]), () => loadCumulativeTests(udise, grade, program), { fresh });
}

async function loadCumulativeTests(udise: string, grade: number, program: string) {
  // test_grade: a grade-12 student's April tests were grade-11 papers.
  const sql = `
    SELECT session_id, ANY_VALUE(test_id) AS test_id, ANY_VALUE(cms_test_id) AS cms_test_id,
           ANY_VALUE(test_name) AS test_name, ANY_VALUE(test_course) AS test_course,
           CAST(MIN(start_date) AS STRING) AS date,
           ARRAY_AGG(DISTINCT CAST(enrollment_user_id AS STRING)) AS uids
    FROM ${FACT_TABLE}
    WHERE student_school_udise_code = @udise
      AND student_grade = @grade
      AND test_grade = @grade
      AND student_program = @program
      AND academic_year = '${CURRENT_ACADEMIC_YEAR}'
      AND start_date >= '${YEAR_START}'
      AND section = 'overall'
      AND test_course IN UNNEST(@courses)
      AND test_format IN UNNEST(@formats)
      AND session_id IS NOT NULL
      AND enrollment_user_id IS NOT NULL
      ${SUBMITTED_ONLY}
      AND ${testCohort(program)}
    GROUP BY session_id
  `;
  const [rows] = await getBigQueryClient().query({
    query: sql,
    params: { udise, grade, program, courses: Object.keys(DESIGN_BY_COURSE), formats: FORMATS },
  });
  const sessions = rows as TestSessionRow[];
  return cumulativeTests(sessions, await getRetestSessionIds(sessions.map((r) => r.session_id)));
}
