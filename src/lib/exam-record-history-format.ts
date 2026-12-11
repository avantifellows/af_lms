// Client-safe formatter for `student_exam_record_history` rows. Shared so
// both the Exams tab and the Blended Learning JEE form (PR 4) render the
// exact same history lines.
//
// Security: never render an unknown key's value from `changes`. Only the
// explicit allowlist of known non-secret fields is read, and
// `application_password` is only ever rendered as "Password changed".
//
// The Exam Data Tab's fields (db-service#915): `application_status` reads
// Applied / Not applied, and is left out of added and removed registrations
// where it is just "applied"; `session_not_applied` leaves the server only as
// whole-number session keys with a reason, and is shown as
// "Session 1 (reason), Session 2", never as the stored map.

import { formatSessionsApplied } from "@/lib/competitive-exams";

/**
 * Cap per Student. A Student typically has 1–5 competitive exam registrations
 * with a handful of edits/uploads each; 50 rows covers the full practical
 * lifecycle while bounding query cost and response payload size.
 */
export const EXAM_RECORD_HISTORY_LIMIT = 50;

export type ExamRecordHistoryAction =
  | "created"
  | "updated"
  | "deleted"
  | "document_added"
  | "document_replaced"
  | "document_retired"
  | "document_removed";

export interface ExamRecordHistoryEntry {
  id: number;
  student_exam_record_id: number;
  action: ExamRecordHistoryAction | string;
  source: string | null;
  actor_email: string | null;
  changes: Record<string, unknown>;
  document_id: number | null;
  inserted_at: string;
  /** Resolved exam name for this registration (live or from history), if known. */
  exam_name: string | null;
}

export interface FormattedExamHistoryEntry {
  id: number;
  when: string;
  who: string;
  source: string;
  summary: string;
}

const SOURCE_LABELS: Readonly<Record<string, string>> = {
  exams_tab: "Exams tab",
  bl_jee_form: "Blended Learning JEE form",
  nvs_exam_data: "Exam Data tab",
};

const RETIREMENT_REASON_LABELS: Readonly<Record<string, string>> = {
  session_unticked: "the session was unticked",
  exam_changed: "the exam changed",
  year_changed: "the exam year changed",
  application_number_changed: "the application number changed",
  registration_deleted: "the registration was removed",
  marked_not_applied: "the Student was marked as not applied",
};

// Explicit allowlist of non-secret tracked fields, in display order.
// Shared between the server-side history reader (`sanitizeExamHistoryChanges`)
// and the client formatter so unknown or secret keys never leave the server.
const KNOWN_FIELD_LABELS: ReadonlyArray<readonly [string, string]> = [
  ["exam_id", "Exam"],
  ["exam_year", "Exam year"],
  ["application_status", "Status"],
  ["not_applied_reason", "Reason not applied"],
  ["application_number", "Application number"],
  ["sessions_applied", "Sessions"],
  ["session_not_applied", "Sessions not applied"],
  ["exam_roll_no", "Roll number"],
  ["exam_email", "Exam email"],
  ["exam_phone", "Exam phone"],
  ["date", "Exam date"],
  ["score", "Score"],
  ["percentile", "Percentile"],
  ["all_india_rank", "All India rank"],
  ["category_rank", "Category rank"],
];

// Document event metadata written by db-service `StudentExamRecordHistory`.
const DOCUMENT_CHANGE_KEYS: readonly string[] = [
  "document_id",
  "exam_session",
  "reason",
  "replaced_document_id",
];

const ALLOWED_CHANGE_KEYS: ReadonlySet<string> = new Set([
  ...KNOWN_FIELD_LABELS.map(([key]) => key),
  ...DOCUMENT_CHANGE_KEYS,
]);

/**
 * Filter a raw `student_exam_record_history.changes` object down to the shared
 * allowlist before sending it to the browser. `application_password` is reduced
 * to the fixed string `"changed"`; every unknown or secret key is dropped.
 */
export function sanitizeExamHistoryChanges(
  raw: Record<string, unknown>,
): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const key of Object.keys(raw)) {
    if (key === "application_password") {
      clean.application_password = "changed";
    } else if (key === "session_not_applied") {
      const pair = raw[key];
      if (isPair(pair)) {
        clean[key] = [cleanSessionNotApplied(pair[0]), cleanSessionNotApplied(pair[1])];
      }
    } else if (ALLOWED_CHANGE_KEYS.has(key)) {
      clean[key] = raw[key];
    }
  }
  return clean;
}

/** One side of a `session_not_applied` change, keeping only what is read. */
function cleanSessionNotApplied(value: unknown): Record<string, { reason: string | null }> | null {
  if (value === null || value === undefined) return null;
  return Object.fromEntries(
    sessionsNotApplied(value).map(({ session, reason }) => [String(session), { reason }]),
  );
}

/** Format a UTC ISO timestamp in IST, matching AlumniHistory / InterventionFlagModal. */
export function formatExamHistoryTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  });
}

export function formatExamHistorySource(source: string | null | undefined): string {
  if (!source) return "Other";
  return SOURCE_LABELS[source] ?? "Other";
}

function formatExamIdValue(
  value: unknown,
  examNamesById: Readonly<Record<number, string>>,
): string {
  const id = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(id)) return "Unknown";
  return examNamesById[id] || `Exam #${id}`;
}

// `student_exam_record.application_status` (db-service#915).
const APPLICATION_STATUS_LABELS: Readonly<Record<string, string>> = {
  applied: "Applied",
  not_applied: "Not applied",
};

function formatSessionsValue(value: unknown): string {
  if (!Array.isArray(value)) return "None";
  const sessions = value.map(Number).filter((n) => Number.isInteger(n));
  return formatSessionsApplied(sessions) || "None";
}

/**
 * `session_not_applied` as stored (db-service#915): `{"2": {"reason": "…"}}`,
 * keyed by session. Only whole-number session keys and a string reason are
 * read, sorted by session; anything else in the map is ignored.
 */
function sessionsNotApplied(value: unknown): Array<{ session: number; reason: string | null }> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return [];
  return Object.entries(value as Record<string, unknown>)
    .filter(([key]) => /^\d+$/.test(key))
    .map(([key, detail]) => {
      const reason = (detail as { reason?: unknown } | null)?.reason;
      return {
        session: Number(key),
        reason: typeof reason === "string" && reason.trim() ? reason.trim() : null,
      };
    })
    .sort((a, b) => a.session - b.session);
}

/** "Session 1 (Fee not paid), Session 2" — never the stored map. */
function formatSessionNotAppliedValue(value: unknown): string {
  const sessions = sessionsNotApplied(value);
  if (sessions.length === 0) return "None";
  return sessions
    .map(({ session, reason }) => (reason ? `Session ${session} (${reason})` : `Session ${session}`))
    .join(", ");
}

function formatFieldValue(
  key: string,
  value: unknown,
  examNamesById: Readonly<Record<number, string>>,
): string {
  if (value === null || value === undefined || value === "") return "None";
  if (key === "exam_id") return formatExamIdValue(value, examNamesById);
  if (key === "sessions_applied") return formatSessionsValue(value);
  if (key === "session_not_applied") return formatSessionNotAppliedValue(value);
  if (key === "application_status" && typeof value === "string") {
    return APPLICATION_STATUS_LABELS[value] ?? value;
  }
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return "Updated";
}

function isJustApplied(key: string, value: unknown): boolean {
  return key === "application_status" && value === "applied";
}

function isPair(value: unknown): value is [unknown, unknown] {
  return Array.isArray(value) && value.length === 2;
}

function formatOneFieldChange(
  action: string,
  key: string,
  label: string,
  raw: unknown,
  examNamesById: Readonly<Record<number, string>>,
): string | null {
  if (!isPair(raw)) return null;
  const [oldVal, newVal] = raw;

  // On created/deleted, showing the recorded value (and old → new on update)
  // keeps every tracked detail visible and unambiguous — except a status that
  // is just "applied", which every registration has.
  if (action === "created") {
    return newVal == null || isJustApplied(key, newVal)
      ? null
      : `${label}: ${formatFieldValue(key, newVal, examNamesById)}`;
  }
  if (action === "deleted") {
    return oldVal == null || isJustApplied(key, oldVal)
      ? null
      : `${label}: ${formatFieldValue(key, oldVal, examNamesById)}`;
  }
  return `${label}: ${formatFieldValue(key, oldVal, examNamesById)} → ${formatFieldValue(key, newVal, examNamesById)}`;
}

function formatFieldChanges(
  action: string,
  changes: Record<string, unknown>,
  examNamesById: Readonly<Record<number, string>>,
): string[] {
  const parts: string[] = [];

  for (const [key, label] of KNOWN_FIELD_LABELS) {
    if (!(key in changes)) continue;
    const line = formatOneFieldChange(action, key, label, changes[key], examNamesById);
    if (line) parts.push(line);
  }

  // Never render the password key's value — only the fixed label.
  if ("application_password" in changes) {
    parts.push("Password changed");
  }

  return parts;
}

function ackPrefix(changes: Record<string, unknown>): string {
  const raw = changes.exam_session;
  const session =
    typeof raw === "number" && Number.isInteger(raw)
      ? raw
      : typeof raw === "string" && /^\d+$/.test(raw)
        ? Number(raw)
        : null;
  return session !== null ? `Session ${session} acknowledgement` : "Acknowledgement";
}

function formatDocumentAction(entry: ExamRecordHistoryEntry): string {
  const prefix = ackPrefix(entry.changes);
  const examTag = entry.exam_name ? `${entry.exam_name}: ` : "";
  switch (entry.action) {
    case "document_added":
      return `${examTag}${prefix} uploaded`;
    case "document_replaced":
      return `${examTag}${prefix} replaced`;
    case "document_removed":
      return `${examTag}${prefix} removed`;
    case "document_retired": {
      const reasonKey = typeof entry.changes.reason === "string" ? entry.changes.reason : "";
      const reason = RETIREMENT_REASON_LABELS[reasonKey] ?? "the registration changed";
      return `${examTag}${prefix} removed because ${reason}`;
    }
    default:
      return `${examTag}${prefix} updated`;
  }
}

const DOCUMENT_HISTORY_ACTIONS: ReadonlySet<string> = new Set([
  "document_added",
  "document_replaced",
  "document_removed",
  "document_retired",
]);

function withParenthesizedFields(headline: string, fields: string[]): string {
  return fields.length > 0 ? `${headline} (${fields.join("; ")})` : headline;
}

function formatRecordSummary(entry: ExamRecordHistoryEntry, fields: string[]): string {
  const examPrefix = entry.exam_name ? `${entry.exam_name} ` : "";
  if (entry.action === "created") {
    return withParenthesizedFields(`Added ${examPrefix}registration`, fields);
  }
  if (entry.action === "deleted") {
    return withParenthesizedFields(`Removed ${examPrefix}registration`, fields);
  }
  const headline = entry.exam_name ? `Updated ${entry.exam_name}` : "Updated registration";
  if (entry.action === "updated" && fields.length > 0) {
    return `${headline}: ${fields.join("; ")}`;
  }
  return headline;
}

function formatSummary(
  entry: ExamRecordHistoryEntry,
  examNamesById: Readonly<Record<number, string>>,
): string {
  if (DOCUMENT_HISTORY_ACTIONS.has(entry.action)) {
    return formatDocumentAction(entry);
  }
  const fields = formatFieldChanges(entry.action, entry.changes ?? {}, examNamesById);
  return formatRecordSummary(entry, fields);
}

/** Turn a history row into display-ready IST timestamp, actor, source and change summary. */
export function formatExamRecordHistoryEntry(
  entry: ExamRecordHistoryEntry,
  examNamesById: Readonly<Record<number, string>> = {},
): FormattedExamHistoryEntry {
  return {
    id: entry.id,
    when: formatExamHistoryTime(entry.inserted_at),
    who: entry.actor_email?.trim() || "Unknown",
    source: formatExamHistorySource(entry.source),
    summary: formatSummary(entry, examNamesById),
  };
}
