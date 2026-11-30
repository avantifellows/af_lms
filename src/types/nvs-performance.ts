// NVS Performance tab (#553): the Paper catalogue shapes the server reader,
// the Paper Series rule and (later) the routes and components share.
// Dependency-free and client-safe.

/**
 * One `session` row of an NVS Monthly Test Paper, as the server reader
 * (`readNvsPapers()` in `src/lib/test-set-list.ts`) returns it.
 */
export interface NvsPaperSession {
  /** `session.platform_id`, trimmed: the quiz id the warehouse joins on. */
  quizId: string;
  /** `session.id`. */
  sessionId: string;
  /** `session.name` as stored. */
  name: string;
  /** `session.meta_data.grade`: 11 or 12. */
  grade: number;
  /** IST calendar month the session starts in, `YYYY-MM`. */
  month: string;
  /** Opening time (UTC ISO), or null when missing or unreadable. */
  opensAt: string | null;
  /** Closing time (UTC ISO), or null when missing or unreadable. */
  closesAt: string | null;
  /** The CMS test the session was made from, or null when not recorded. */
  cmsTestId: string | null;
}

/** One session inside a Paper. */
export interface PaperSession {
  quizId: string;
  sessionId: string;
  name: string;
  cmsTestId: string | null;
}

/**
 * One Paper: the sessions of one month with the same grade and label (normally
 * one session). Its sessions are in start-time order, earliest first.
 */
export interface Paper {
  /** `<month>/<series key>`, unique in the catalogue. */
  key: string;
  /** IST calendar month, `YYYY-MM`. */
  month: string;
  seriesKey: string;
  /** "Grade 12 · JEE". */
  seriesLabel: string;
  grade: number;
  sessions: PaperSession[];
  /** Earliest opening of its sessions (UTC ISO), or null when none is known. */
  opensAt: string | null;
  /** Latest closing of its sessions (UTC ISO), or null when none is known. */
  closesAt: string | null;
}

/** The same Paper across Monthly Tests: one grade and one label. */
export interface PaperSeries {
  key: string;
  grade: number;
  /** The label, such as "JEE"; for a name that is not read, the name itself. */
  label: string;
  /** Its Papers, oldest month first. */
  papers: Paper[];
}

/** The year's Papers (oldest month first) and Paper Series. */
export interface PaperCatalogue {
  papers: Paper[];
  series: PaperSeries[];
}
