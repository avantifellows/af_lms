// NVS Performance (#553, ADR 0015): the Paper Series rule and the year's Paper
// catalogue. A Paper's Paper Series is its grade plus the label in its
// `session` name, `NVS G<grade> <label> <Month> Test`, matched against a fixed
// label list; a name that does not fit, or an unknown label, is a Paper Series
// of its own, keyed by its session. This is the only module that knows the
// rule, so a real series field can replace it later. Pure and client-safe.
//
// Checked on production, 30 Nov 2026: all 60 Papers of the year (July to
// November) fit the pattern with a label below; one ("CUET Engineering")
// carries trailing spaces, and the CUET Commerce Paper is spelt "Commerece".

import { earliestTime, latestTime } from "@/lib/test-attendance-rules";
import type { NvsPaperSession, Paper, PaperCatalogue, PaperSeries } from "@/types/nvs-performance";

const MONTH_WORDS =
  "January|February|March|April|May|June|July|August|September|October|November|December";

/** `NVS G<grade> <label> <Month> Test`, after trimming and collapsing whitespace. */
const NAME_PATTERN = new RegExp(`^NVS G(\\d+) (.+) (?:${MONTH_WORDS}) Test$`);

/**
 * The known labels, as written in session names, and the label each one
 * shows as. Both spellings of CUET Commerce are one Paper Series, so fixing
 * the spelling does not split it.
 */
const KNOWN_LABELS: ReadonlyMap<string, string> = new Map([
  ["JEE", "JEE"],
  ["Engineering", "Engineering"],
  ["NEET", "NEET"],
  ["NDA", "NDA"],
  ["CLAT", "CLAT"],
  ["CA Maths & LR", "CA Maths & LR"],
  ["CA Eco & BCK", "CA Eco & BCK"],
  ["CUET Commerce", "CUET Commerce"],
  ["CUET Commerece", "CUET Commerce"],
  ["CUET Medical", "CUET Medical"],
  ["CUET Humanities", "CUET Humanities"],
  ["CUET Engineering", "CUET Engineering"],
]);

function collapse(text: string): string {
  return text.trim().replace(/\s+/g, " ");
}

/** The Paper Series a session belongs to: its grade and known label, else its own. */
function seriesOf(row: NvsPaperSession): { key: string; label: string } {
  const name = collapse(row.name);
  const match = NAME_PATTERN.exec(name);
  const label = match ? KNOWN_LABELS.get(match[2]) : undefined;
  if (label) return { key: `G${row.grade} ${label}`, label };
  return { key: `session ${row.sessionId}`, label: name || `Session ${row.sessionId}` };
}

/**
 * The exam whose chapter priority a Paper shows (PF-D3, PF-D5): JEE for the
 * JEE label, NEET for the NEET label; none for every other Paper.
 */
export function priorityExamOf(paper: Pick<Paper, "seriesKey" | "grade">): "JEE" | "NEET" | null {
  for (const exam of ["JEE", "NEET"] as const) if (paper.seriesKey === `G${paper.grade} ${exam}`) return exam;
  return null;
}

/**
 * The year's catalogue from the reader's rows (in start-time order): one
 * Paper per month and Paper Series, oldest month first, and each Paper Series
 * with its Papers oldest first. Sessions of one month with the same grade and
 * label are one Paper, open from the earliest opening to the latest closing.
 */
export function buildPaperCatalogue(rows: NvsPaperSession[]): PaperCatalogue {
  const papers = new Map<string, Paper>();
  const series = new Map<string, PaperSeries>();
  for (const row of rows) {
    const { key: seriesKey, label } = seriesOf(row);
    const key = `${row.month}/${seriesKey}`;
    let paper = papers.get(key);
    if (!paper) {
      paper = {
        key,
        month: row.month,
        seriesKey,
        seriesLabel: `Grade ${row.grade} · ${label}`,
        grade: row.grade,
        sessions: [],
        opensAt: row.opensAt,
        closesAt: row.closesAt,
      };
      papers.set(key, paper);
      let line = series.get(seriesKey);
      if (!line) {
        line = { key: seriesKey, grade: row.grade, label, papers: [] };
        series.set(seriesKey, line);
      }
      line.papers.push(paper);
    }
    paper.sessions.push({
      quizId: row.quizId,
      sessionId: row.sessionId,
      sessionKey: row.sessionKey,
      name: row.name,
      cmsTestId: row.cmsTestId,
    });
    paper.opensAt = earliestTime([paper.opensAt, row.opensAt]);
    paper.closesAt = latestTime([paper.closesAt, row.closesAt]);
  }
  return { papers: [...papers.values()], series: [...series.values()] };
}

/**
 * A Paper's previous sitting: the same Paper Series' Paper in the most recent
 * earlier month it was held; null for the series' first sitting.
 */
export function previousSitting(catalogue: PaperCatalogue, paper: Paper): Paper | null {
  const line = catalogue.series.find((candidate) => candidate.key === paper.seriesKey);
  let previous: Paper | null = null;
  for (const candidate of line?.papers ?? []) {
    if (candidate.month < paper.month && (previous == null || candidate.month > previous.month)) previous = candidate;
  }
  return previous;
}

/**
 * The one attempt a student counts with on a Paper, from their attempts on
 * any quiz ids: the submitted attempt; if both or neither were submitted, the
 * attempt on the later session (sessions are in start-time order). Null when
 * none of the attempts is on this Paper.
 */
export function countedOnceAttempt<A extends { quizId: string; submitted: boolean }>(
  paper: Paper,
  attempts: A[],
): A | null {
  const order = new Map(paper.sessions.map((paperSession, index) => [paperSession.quizId, index]));
  let chosen: A | null = null;
  for (const attempt of attempts) {
    const index = order.get(attempt.quizId);
    if (index === undefined) continue;
    if (
      chosen == null ||
      (attempt.submitted && !chosen.submitted) ||
      (attempt.submitted === chosen.submitted && index > order.get(chosen.quizId)!)
    ) {
      chosen = attempt;
    }
  }
  return chosen;
}
