import type { ExamAcknowledgement } from "@/lib/exam-acknowledgements";

// The competitive exams the Exams tab offers, and the rules around them. No
// server-only imports here — the picker, the card and the server validation
// all read this list, so what a teacher can pick can never drift from what the
// API accepts.

// Exact `exam.name` values in the shared database, in the order the picker
// offers them: the exams almost every Student sits first, then the national
// ones, then the state CETs, then the rest. A name not in this list is never
// offered — the `exam` table also holds internal rows (Baseline, Selection,
// Hiring Test, TET, Board Exam, Miscellaneous) that are not applications a
// Student makes. Its generic "State CET" row is left out as well: the state
// CETs worth recording are each named below, so offering it too would only
// invite an ambiguous answer.
export const COMPETITIVE_EXAM_NAMES = [
  "JEE Mains",
  "NEET",
  "JEE Advanced",
  "CUET",
  "NDA",
  "CLAT",
  "CA",
  "IPMAT",
  "IISER Aptitude Test",
  "NEST",
  "NIFTEE",
  "NCHMJEE",
  "MHT CET",
  "KCET",
  "WBJEE",
  "AP EAPCET",
  "TS EAMCET",
  "GUJCET",
  "KEAM",
  "BCECE",
  "JCECE",
  "CG PET",
  "TNEA",
  "Assam CEE",
  "OJEE",
  "UPCET",
  "TJEE",
  "GCET",
] as const;

export type CompetitiveExamName = (typeof COMPETITIVE_EXAM_NAMES)[number];

// Rank in the picker, so a list built from database rows (which come back in
// id order) can be sorted without respelling the order above.
const EXAM_NAME_ORDER = new Map<string, number>(
  COMPETITIVE_EXAM_NAMES.map((name, index) => [name, index]),
);

export function compareExamNames(a: string, b: string): number {
  const rankA = EXAM_NAME_ORDER.get(a) ?? Number.MAX_SAFE_INTEGER;
  const rankB = EXAM_NAME_ORDER.get(b) ?? Number.MAX_SAFE_INTEGER;
  return rankA === rankB ? a.localeCompare(b) : rankA - rankB;
}

// The exams a Student on this Board Stream is expected to apply for. They open
// on the Exams tab with their fields ready, but they are only suggestions —
// nothing is stored until a teacher fills one in, and any of them can be
// removed. Streams that lead to neither exam (Commerce, Arts/Humanities) are
// absent rather than mapped to an empty list, so a missing key and "no
// required exams" are the same thing.
const REQUIRED_EXAMS_BY_BOARD_STREAM: Record<string, readonly CompetitiveExamName[]> = {
  PCM: ["JEE Mains"],
  PCB: ["NEET"],
  PCMB: ["JEE Mains", "NEET"],
};

export function requiredExamNamesForBoardStream(
  boardStream: string | null | undefined,
): readonly CompetitiveExamName[] {
  const key = typeof boardStream === "string" ? boardStream.trim().toUpperCase() : "";
  return REQUIRED_EXAMS_BY_BOARD_STREAM[key] ?? [];
}

/**
 * Every exam some Board Stream calls for, in picker order. The Enrollment
 * tab's Data completeness table (#468) walks this list, so an exam no Student
 * in scope is expected to sit can say so rather than simply be absent.
 */
export const STREAM_EXPECTED_EXAM_NAMES: readonly CompetitiveExamName[] = [
  ...new Set(Object.values(REQUIRED_EXAMS_BY_BOARD_STREAM).flat()),
].sort(compareExamNames);

/** The Board Streams that call for this exam, e.g. "JEE Mains" → PCM, PCMB. */
export function boardStreamsExpecting(examName: string): string[] {
  return Object.entries(REQUIRED_EXAMS_BY_BOARD_STREAM)
    .filter(([, names]) => (names as readonly string[]).includes(examName))
    .map(([stream]) => stream);
}

// Exams that run the same paper more than once a year, with the sittings a
// Student can apply for. Only these exams show the "Sessions applied"
// checkboxes, and only these session numbers are accepted.
const EXAM_SESSIONS: Record<string, readonly number[]> = {
  "JEE Mains": [1, 2],
};

export function examSessionsFor(examName: string): readonly number[] {
  return EXAM_SESSIONS[examName] ?? [];
}

/**
 * The latest exam year currently being registered for. Shared by the Exams tab
 * (default year for new/edited registrations) and the Blended Learning JEE form
 * (`JEE_FORM_EXAM.examYear`) so the two can never drift.
 */
export const LATEST_EXAM_YEAR = 2027 as const;

/** Matches db-service `StudentExamRecord.@earliest_exam_year`. */
export const DB_EARLIEST_EXAM_YEAR = 1990;

/**
 * Allowed exam year range for new or changed registrations.
 * The maximum is capped at `min(LATEST_EXAM_YEAR + 1, current UTC year + 1)`
 * so the LMS never offers or accepts a year that db-service (`Date.utc_today().year + 1`)
 * would reject with 422.
 */
export function examYearRange(now: Date = new Date()): { min: number; max: number } {
  const max = Math.min(LATEST_EXAM_YEAR + 1, now.getUTCFullYear() + 1);
  const min = Math.max(DB_EARLIEST_EXAM_YEAR, Math.min(LATEST_EXAM_YEAR - 1, max));
  return { min, max };
}

/** Ordered list of exam years offered in the Exams tab dropdown. */
export function examYearOptions(now: Date = new Date()): number[] {
  const { min, max } = examYearRange(now);
  const years: number[] = [];
  for (let year = min; year <= max; year += 1) years.push(year);
  return years;
}

/** Default year for new rows or legacy NULL-year rows being edited. */
export function defaultExamYear(now: Date = new Date()): number {
  return Math.min(LATEST_EXAM_YEAR, examYearRange(now).max);
}

/** True if `value` is an integer within the LMS selectable exam year range. */
export function isAllowedExamYear(value: unknown, now: Date = new Date()): value is number {
  const { min, max } = examYearRange(now);
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= min &&
    value <= max
  );
}

/**
 * True if `value` is within db-service's accepted bounds (`1990 .. UTC year + 1`).
 * Used when updating another field on an existing row whose stored year was not changed.
 */
export function isDbServiceExamYear(value: unknown, now: Date = new Date()): value is number {
  const dbMax = now.getUTCFullYear() + 1;
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= DB_EARLIEST_EXAM_YEAR &&
    value <= dbMax
  );
}

/** An exam a teacher can pick, as the `exam` table stores it. */
export interface ExamOption {
  id: number;
  name: string;
}

/**
 * One exam registration as the roster card and the Exams tab see it. Neither
 * carries the password, only whether one is stored: the password is a KMS
 * ciphertext, decrypted one registration at a time by
 * `POST /api/students/[id]/exam-records/[recordId]/password`.
 */
export interface StudentExamSummary {
  /** `student_exam_record.id`. */
  id: number;
  exam_id: number;
  exam_name: string;
  application_number: string | null;
  has_password: boolean;
  sessions_applied: number[] | null;
  /** `student_exam_record.exam_year`, or null for legacy rows created before year was captured. */
  exam_year?: number | null;
}

/**
 * The Exams tab's registration: the card's shape plus its current application
 * acknowledgements (one per session for JEE Mains, one otherwise). The roster
 * card doesn't read acknowledgements.
 */
export interface StudentExamRecord extends StudentExamSummary {
  acknowledgements: ExamAcknowledgement[];
}

export const APPLICATION_NUMBER_MAX_LENGTH = 255;
export const APPLICATION_PASSWORD_MAX_LENGTH = 255;

/** The mask the card shows in place of a stored password. */
export const MASKED_PASSWORD = "••••••••";

/**
 * Label for a set of sittings, e.g. [1, 2] → "Session 1, Session 2". Empty or
 * absent sittings give "", so a caller can fall back to a dash.
 */
export function formatSessionsApplied(sessions: number[] | null | undefined): string {
  if (!sessions?.length) return "";
  return [...sessions]
    .sort((a, b) => a - b)
    .map((session) => `Session ${session}`)
    .join(", ");
}
