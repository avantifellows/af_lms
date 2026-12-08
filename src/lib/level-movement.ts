// Academic Levels for one full test, from Poojita's AIAT report: how many students
// are at each level, how that compares with earlier tests, and who moved. Built
// from the Score journey's data (per student, per test: the warehouse's AL and
// marks), so the levels are exactly BigQuery's. Pure and client-safe.
import { crossOverStream } from "@/lib/constants";
import { levelForTest } from "@/lib/student-support-rules";
import type { JourneyTest, ScoreJourneyData, ScoreJourneyRow } from "@/types/student-support";

type ExamStream = "engineering" | "medical" | "ca" | "clat";

/** Best first. CA Foundation and CLAT (JNV NVS) have one level above Not Qualified. */
const LEVELS: Record<ExamStream, string[]> = {
  engineering: ["M1", "M2", "M3"],
  medical: ["B1", "B2", "B3"],
  ca: ["Cf1", "Not Qualified"],
  clat: ["L1", "Not Qualified"],
};

const RANK: Record<string, number> = { M1: 3, B1: 3, M2: 2, B2: 2, M3: 1, B3: 1, Cf1: 2, L1: 2, "Not Qualified": 1 };

/** The test's level scale: its own stream's, engineering when it has none, and
 *  null for a stream with no levels of its own (CET, CUET, NDA: "Not Eligible"). */
function streamOf(test: JourneyTest): ExamStream | null {
  const s = (test.stream ?? "").trim().toLowerCase();
  if (s === "") return "engineering";
  return s in LEVELS ? (s as ExamStream) : null;
}

/** A test with no stream counts for every stream, any other only for its own. */
const inStream = (t: JourneyTest, stream: ExamStream) => !t.stream || t.stream.trim().toLowerCase() === stream;

/** The warehouse's level as this scale reads it ("Not Qualified" is M3/B3 for
 *  JEE/NEET); null for a level on another scale (a B level on a JEE test). */
function levelOn(al: string, stream: ExamStream): string | null {
  const level = stream === "engineering" || stream === "medical" ? levelForTest(al, stream) : al;
  return level && LEVELS[stream].includes(level) ? level : null;
}

export interface LevelSitting {
  test: JourneyTest;
  level: string;
  marks: number | null;
}

export interface Mover {
  uid: string;
  name: string;
  /** The student's own previous test: the latest earlier one they sat. */
  from: LevelSitting;
  to: LevelSitting;
  /** Marks on this test minus marks on `from`; null when either is missing. */
  change: number | null;
}

export interface LevelMovement {
  stream: ExamStream;
  levels: string[];
  test: JourneyTest;
  /** The test before this one in the stream, for the level cards' change. */
  previous: JourneyTest | null;
  /** Students at each level, per test, oldest first, ending with this test. */
  history: { test: JourneyTest; counts: Record<string, number> }[];
  movedUp: Mover[];
  movedDown: Mover[];
  /** One group per level, best first, each sorted biggest gain to biggest drop. */
  stayed: { level: string; students: Mover[] }[];
  /** Students who sat this test but no earlier one: not in the movement lists. */
  firstTest: string[];
}

function sitting(
  student: ScoreJourneyRow,
  test: JourneyTest,
  stream: ExamStream,
): LevelSitting | null {
  const result = student.results[test.sessionId];
  if (!result || result.retest) return null;
  const level = levelOn(result.level, stream);
  return level ? { test, level, marks: result.marks } : null;
}

function countLevels(students: ScoreJourneyRow[], test: JourneyTest, stream: ExamStream): Record<string, number> {
  const counts = Object.fromEntries(LEVELS[stream].map((l) => [l, 0]));
  for (const s of students) {
    const sat = sitting(s, test, stream);
    if (sat) counts[sat.level] += 1;
  }
  return counts;
}

const diff = (to: number | null, from: number | null) =>
  to == null || from == null ? null : Math.round((to - from) * 10) / 10;

/** By change in marks: `dir` 1 biggest gain first, -1 biggest drop first; an
 *  unknown change last either way, then by name. */
const byChange = (dir: 1 | -1) => (a: Mover, b: Mover) => {
  const unknown = Number(a.change == null) - Number(b.change == null);
  const gap = unknown || a.change == null || b.change == null ? 0 : dir * (b.change - a.change);
  return unknown || gap || a.name.localeCompare(b.name);
};

/**
 * The Academic Levels view of one test, or null when the test is not a levelled
 * test in the journey (not a major test, a retest, a stream with no levels, or no
 * student levelled on it). Counts the test's cohort, as the rest of the report
 * does: at a physical centre, not the other of JEE/NEET (bigquery.ts testCohort).
 */
export function levelMovement(
  journey: ScoreJourneyData,
  sessionId: string,
  program?: string,
): LevelMovement | null {
  const test = journey.tests.find((t) => t.sessionId === sessionId);
  if (!test || test.retest) return null;
  const stream = streamOf(test);
  if (!stream) return null;
  const left = crossOverStream(test.stream, program);
  const students = journey.students.filter((s) => !left || (s.stream ?? "").trim().toLowerCase() !== left);
  // Journey tests arrive oldest first; retests are shown greyed there and never counted.
  const tests = journey.tests.filter((t) => !t.retest && inStream(t, stream));
  const upTo = tests.slice(0, tests.findIndex((t) => t.sessionId === sessionId) + 1);
  const earlier = upTo.slice(0, -1);

  const movers: Mover[] = [];
  const firstTest: string[] = [];
  for (const s of students) {
    const to = sitting(s, test, stream);
    if (!to) continue;
    const from = [...earlier].reverse().map((t) => sitting(s, t, stream)).find(Boolean) ?? null;
    if (!from) firstTest.push(s.name);
    else movers.push({ uid: s.uid, name: s.name, from, to, change: diff(to.marks, from.marks) });
  }
  if (movers.length === 0 && firstTest.length === 0) return null;

  const rank = (m: Mover, side: "from" | "to") => RANK[m[side].level];
  const movedUp = movers
    .filter((m) => rank(m, "to") > rank(m, "from"))
    .sort((a, b) => rank(b, "to") - rank(a, "to") || rank(a, "from") - rank(b, "from") || byChange(1)(a, b));
  const movedDown = movers
    .filter((m) => rank(m, "to") < rank(m, "from"))
    .sort((a, b) => rank(b, "from") - rank(a, "from") || rank(b, "to") - rank(a, "to") || byChange(-1)(a, b));
  const stayed = LEVELS[stream]
    .map((level) => ({
      level,
      students: movers.filter((m) => m.from.level === level && m.to.level === level).sort(byChange(1)),
    }))
    .filter((g) => g.students.length > 0);

  return {
    stream,
    levels: LEVELS[stream],
    test,
    previous: earlier[earlier.length - 1] ?? null,
    history: upTo.map((t) => ({ test: t, counts: countLevels(students, t, stream) })),
    movedUp,
    movedDown,
    stayed,
    firstTest: firstTest.sort((a, b) => a.localeCompare(b)),
  };
}
