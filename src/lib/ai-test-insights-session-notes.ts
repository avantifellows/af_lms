// AI Test Insights (#551): the Session Notes module, the one place that reads
// and writes `ai_test_insight_sessions` (part 1's counts read included) and
// decides draft privacy. Server-only
// (uses `@/lib/db`). It does not import the Insight Request module.
//
// The table is db-service's (#884); the LMS writes it directly through its
// Postgres boundary with `$n` placeholders (ADR 0015). Times are written as
// `now() AT TIME ZONE 'UTC'`, and every update sets `updated_at`. Modelled on
// the Holistic notes save (`saveHolisticNotes`): one transaction per save,
// and a revision check on every update.
//
// Writes: `saveDraft`, `submitDraft`, and `editSubmitted` (author only) take
// notes already checked by the route's parser. Also lists a Student's submitted
// sessions for the History timeline, and builds the notes copy a new Insight
// Request carries (SQL the Insight Request module's insert embeds).
// A submit checks its open request key against `ai_test_insight_requests`
// in its own SQL.
import type { AiTestInsightsStudentContext } from "@/lib/ai-test-insights-access";
import {
  isBlankNote,
  SESSION_NOTES_TEXT_FIELDS,
  type SessionNotesDraft,
  type SessionNotesFields,
} from "@/lib/ai-test-insights-session-notes-rules";
import { physicalCentreRequestSql } from "@/lib/ai-test-insights-source";
import { CURRENT_ACADEMIC_YEAR } from "@/lib/constants";
import { query, withTransaction } from "@/lib/db";

const UTC_NOW = "(now() AT TIME ZONE 'UTC')";
/** The unique index that allows one draft per author per Student. */
const ONE_DRAFT_INDEX = "ati_sessions_author_student_draft_unique";

type DraftRow = {
  id: string | number;
  revision: number;
  session_date: string | null;
  areas_of_concern: string | null;
  immediate_actions: string | null;
  other_notes: string | null;
};

/**
 * The author's own draft of a Student, or null. The only read of a draft:
 * a draft is never returned to anyone but its author.
 */
export async function readOwnDraft(studentId: number, authorUserId: number): Promise<SessionNotesDraft | null> {
  const rows = await query<DraftRow>(
    `SELECT id,
            revision,
            to_char(session_date, 'YYYY-MM-DD') AS session_date,
            areas_of_concern,
            immediate_actions,
            other_notes
     FROM ai_test_insight_sessions
     WHERE student_id = $1 AND author_user_id = $2 AND state = 'draft'`,
    [studentId, authorUserId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    draftId: Number(row.id),
    revision: Number(row.revision),
    sessionDate: row.session_date,
    areasOfConcern: row.areas_of_concern,
    immediateActions: row.immediate_actions,
    otherNotes: row.other_notes,
  };
}

/**
 * Each Student's `submitted` Insight Sessions across all academic years: how
 * many, and the newest `session_date` (`YYYY-MM-DD`). Drafts never count. A
 * Student with none has no entry. Used by the roster counts
 * (`readAiTestInsightsCounts`) and the Student card.
 */
export async function readSubmittedSessionCounts(
  studentIds: number[],
): Promise<Array<{ studentId: number; completed: number; lastSessionDate: string | null }>> {
  const rows = await query<{ student_id: string | number; sessions_completed: string | number; last_session_date: string | null }>(
    `SELECT student_id,
            COUNT(*)::int AS sessions_completed,
            TO_CHAR(MAX(session_date), 'YYYY-MM-DD') AS last_session_date
     FROM ai_test_insight_sessions
     WHERE student_id = ANY($1::bigint[])
       AND state = 'submitted'
     GROUP BY student_id`,
    [studentIds],
  );
  return rows.map((row) => ({
    studentId: Number(row.student_id),
    completed: Number(row.sessions_completed),
    lastSessionDate: row.last_session_date,
  }));
}

/** A `submitted` Insight Session as the History timeline reads it. */
export interface SubmittedInsightSession {
  sessionId: number;
  revision: number;
  /** `YYYY-MM-DD`. */
  sessionDate: string;
  authorUserId: number;
  /** The author's name, by the same rule as an Insight Request's "Asked for by". */
  authorName: string;
  areasOfConcern: string;
  immediateActions: string;
  otherNotes: string | null;
  /** The `ai_test_insight_requests.id` of the Test Insight the session records, or null. */
  insightRequestId: number | null;
  /** UTC ISO 8601. */
  submittedAt: string;
  /** UTC ISO 8601: the newest `submitted_edited` audit row; null when never edited. */
  lastEditedAt: string | null;
}

type SubmittedSessionRow = {
  id: string | number;
  revision: number;
  session_date: string;
  author_user_id: string | number;
  author_name: string | null;
  areas_of_concern: string;
  immediate_actions: string;
  other_notes: string | null;
  insight_request_id: string | number | null;
  submitted_at: string;
  last_edited_at: string | null;
};

/** A stored UTC timestamp as ISO 8601 with a `Z`, as the Insight Request module writes its times. */
const isoUtc = (column: string) => `to_char(${column}, 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;

/**
 * Every `submitted` Insight Session of a Student, by any Teacher, in any
 * academic year and under any School or Program: the History timeline's
 * sessions (#576), in no order (the timeline orders them). Drafts never come
 * back. The author's name is the rule "Asked for by" uses (first and last
 * name, else email).
 */
export async function listSubmittedSessions(studentId: number): Promise<SubmittedInsightSession[]> {
  const rows = await query<SubmittedSessionRow>(
    `SELECT s.id,
            s.revision,
            to_char(s.session_date, 'YYYY-MM-DD') AS session_date,
            s.author_user_id,
            COALESCE(NULLIF(BTRIM(CONCAT_WS(' ', BTRIM(u.first_name), BTRIM(u.last_name))), ''), u.email) AS author_name,
            s.areas_of_concern,
            s.immediate_actions,
            s.other_notes,
            s.insight_request_id,
            ${isoUtc("s.submitted_at")} AS submitted_at,
            (SELECT ${isoUtc("MAX(a.occurred_at)")}
             FROM ai_test_insight_session_note_audits a
             WHERE a.session_id = s.id AND a.action = 'submitted_edited') AS last_edited_at
     FROM ai_test_insight_sessions s
     JOIN "user" u ON u.id = s.author_user_id
     WHERE s.student_id = $1 AND s.state = 'submitted'`,
    [studentId],
  );
  return rows.map((row) => ({
    sessionId: Number(row.id),
    revision: Number(row.revision),
    sessionDate: row.session_date,
    authorUserId: Number(row.author_user_id),
    authorName: row.author_name ?? "",
    areasOfConcern: row.areas_of_concern,
    immediateActions: row.immediate_actions,
    otherNotes: row.other_notes,
    insightRequestId: row.insight_request_id === null ? null : Number(row.insight_request_id),
    submittedAt: row.submitted_at,
    lastEditedAt: row.last_edited_at,
  }));
}

/** The most Insight Sessions a notes copy holds (#579). */
const NOTES_COPY_LIMIT = 5;

/**
 * SQL for the notes copy of a Student (#579): a `jsonb` array the Insight
 * Request module's insert writes as `notes_snapshot` in the same statement,
 * so the copy and the request row are one write. The placeholders are the
 * insert's own: `studentIdParam` the Student's `student.id`, and
 * `academicYearParam` the current academic year.
 *
 * The Student's `submitted` Insight Sessions of that academic year, by any
 * Teacher, newest first (`session_date`, then `submitted_at`, then id), at
 * most 5. Each element has exactly `session_date` (`YYYY-MM-DD` text),
 * `areas_of_concern`, `immediate_actions` and `other_notes` (null when
 * blank), so each value is a string or null by construction, as AI Mentorship
 * Guide checks. None gives `[]`, never null. Drafts and earlier years never
 * appear. The copy is never updated afterwards (ADR 0015).
 */
export function notesCopySql(studentIdParam: string, academicYearParam: string): string {
  return `(SELECT COALESCE(
             jsonb_agg(
               jsonb_build_object(
                 'session_date', to_char(c.session_date, 'YYYY-MM-DD'),
                 'areas_of_concern', c.areas_of_concern,
                 'immediate_actions', c.immediate_actions,
                 'other_notes', CASE WHEN c.other_notes ~ '[^[:space:]]' THEN c.other_notes END
               )
               ORDER BY c.session_date DESC, c.submitted_at DESC, c.id DESC
             ),
             '[]'::jsonb
           )
           FROM (
             SELECT s.id, s.session_date, s.submitted_at, s.areas_of_concern, s.immediate_actions, s.other_notes
             FROM ai_test_insight_sessions s
             WHERE s.student_id = ${studentIdParam}
               AND s.state = 'submitted'
               AND s.academic_year = ${academicYearParam}
             ORDER BY s.session_date DESC, s.submitted_at DESC, s.id DESC
             LIMIT ${NOTES_COPY_LIMIT}
           ) c)`;
}

/** A save refused because another tab saved first. */
type StaleRefusal = { outcome: "stale"; currentRevision: number };

/** A save the module refused: the route maps it to 409 `stale` or 422. */
export type SessionNotesRefusal =
  | StaleRefusal
  | { outcome: "invalid"; field: "openRequestKey"; error: string };

/** What a draft save did: the draft's id (null while nothing is stored) and revision now. */
type DraftSaveResult = { outcome: "saved"; draftId: number | null; revision: number } | StaleRefusal;
/** What a submit did. */
type SubmitResult = { outcome: "submitted"; sessionId: number; revision: number } | SessionNotesRefusal;
/**
 * What an edit did: saved (the revision now, and whether anything changed),
 * not found (no submitted session of this Student by that id), not the
 * author, or stale.
 */
type EditResult =
  | { outcome: "saved"; revision: number; changed: boolean }
  | { outcome: "not_found" }
  | { outcome: "not_author" }
  | StaleRefusal;

function isOneDraftConflict(error: unknown): boolean {
  const pgError = error as { code?: string; constraint?: string } | null;
  return pgError?.code === "23505" && pgError.constraint === ONE_DRAFT_INDEX;
}

async function stale(studentId: number, authorUserId: number): Promise<StaleRefusal> {
  return { outcome: "stale", currentRevision: (await readOwnDraft(studentId, authorUserId))?.revision ?? 0 };
}

type SaveBase = {
  student: AiTestInsightsStudentContext;
  actorUserId: number;
  notes: SessionNotesFields;
  expectedRevision: number;
};
/** `draftId`: the id of the draft the caller last saw (null with revision 0). */
type DraftParams = SaveBase & { draftId: number | null };
type SubmitParams = SaveBase & { draftId: number; openRequestKey: string | null };
type EditParams = SaveBase & { sessionId: number };

/** The three text fields as a submit or an edit stores them: trimmed, a blank one null. */
function trimmedText(notes: SessionNotesFields): Array<string | null> {
  return SESSION_NOTES_TEXT_FIELDS.map((field) => {
    const value = notes[field];
    return isBlankNote(value) ? null : (value as string).trim();
  });
}

/**
 * Saves the acting Teacher's draft for a Student, in one transaction.
 * Expects `notes` already checked by `parseSessionNotesRequest`.
 *
 * - `expectedRevision === 0`: inserts at revision 1 (or writes nothing while
 *   all three text fields are blank). A one-draft unique conflict returns stale.
 * - `expectedRevision >= 1`: updates the author's draft by `draftId` and
 *   revision; no matching row returns stale with the current revision.
 *
 * Text is stored as typed; a blank field is stored as null. No audit row.
 */
export async function saveDraft(params: DraftParams): Promise<DraftSaveResult> {
  const { student, actorUserId, notes, expectedRevision } = params;
  const { sessionDate } = notes;
  const text = SESSION_NOTES_TEXT_FIELDS.map((field) => {
    const value = notes[field];
    return isBlankNote(value) ? null : value;
  });

  if (expectedRevision === 0) {
    if (text.every((value) => value === null)) return { outcome: "saved", draftId: null, revision: 0 };
    try {
      const saved = await withTransaction(async (client) => {
        const inserted = await client.query<{ id: string | number; revision: number }>(
          `INSERT INTO ai_test_insight_sessions
             (student_id, school_id, program_id, academic_year, author_user_id, state, session_date,
              areas_of_concern, immediate_actions, other_notes, revision, inserted_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, 'draft', $6::date, $7, $8, $9, 1, ${UTC_NOW}, ${UTC_NOW})
           RETURNING id, revision`,
          [student.studentId, student.school.id, student.programId, CURRENT_ACADEMIC_YEAR, actorUserId, sessionDate, ...text],
        );
        return { draftId: Number(inserted.rows[0].id), revision: Number(inserted.rows[0].revision) };
      });
      return { outcome: "saved", ...saved };
    } catch (error) {
      if (!isOneDraftConflict(error)) throw error;
      return stale(student.studentId, actorUserId);
    }
  }

  const revision = await withTransaction(async (client) => {
    const updated = await client.query<{ revision: number }>(
      `UPDATE ai_test_insight_sessions
       SET session_date = $4::date,
           areas_of_concern = $5,
           immediate_actions = $6,
           other_notes = $7,
           revision = revision + 1,
           updated_at = ${UTC_NOW}
       WHERE id = $8 AND student_id = $1 AND author_user_id = $2 AND revision = $3 AND state = 'draft'
       RETURNING revision`,
      [student.studentId, actorUserId, expectedRevision, sessionDate, ...text, params.draftId],
    );
    return updated.rows[0] ? Number(updated.rows[0].revision) : null;
  });
  if (revision === null) return stale(student.studentId, actorUserId);
  return { outcome: "saved", draftId: params.draftId, revision };
}

/**
 * Submits the acting Teacher's draft as a `submitted` Insight Session, with
 * one `submitted` audit row. Expects `notes` already checked by
 * `parseSessionNotesSubmitRequest`. Checks `openRequestKey` against a
 * `completed` request of this Student inside the transaction.
 */
export async function submitDraft(params: SubmitParams): Promise<SubmitResult> {
  const { student, actorUserId, notes, expectedRevision, draftId, openRequestKey } = params;
  const text = trimmedText(notes);

  const result = await withTransaction(async (client): Promise<SubmitResult | null> => {
    let insightRequestId: number | null = null;
    if (openRequestKey !== null) {
      const found = await client.query<{ id: string | number }>(
        `SELECT r.id
         FROM ai_test_insight_requests r
         WHERE r.student_id = $1 AND r.request_key = $2 AND r.state = 'completed'
           AND ${physicalCentreRequestSql("r")}`,
        [student.studentId, openRequestKey],
      );
      if (!found.rows[0]) {
        return { outcome: "invalid", field: "openRequestKey", error: "The Summary these notes link to is not open." };
      }
      insightRequestId = Number(found.rows[0].id);
    }

    const updated = await client.query<{ id: string | number; revision: number }>(
      `UPDATE ai_test_insight_sessions
       SET state = 'submitted',
           session_date = $4::date,
           areas_of_concern = $5,
           immediate_actions = $6,
           other_notes = $7,
           insight_request_id = $8,
           school_id = $9,
           program_id = $10,
           academic_year = $11,
           submitted_at = ${UTC_NOW},
           revision = revision + 1,
           updated_at = ${UTC_NOW}
       WHERE id = $12 AND student_id = $1 AND author_user_id = $2 AND revision = $3 AND state = 'draft'
       RETURNING id, revision`,
      [
        student.studentId,
        actorUserId,
        expectedRevision,
        notes.sessionDate,
        ...text,
        insightRequestId,
        student.school.id,
        student.programId,
        CURRENT_ACADEMIC_YEAR,
        draftId,
      ],
    );
    const row = updated.rows[0];
    if (!row) return null;
    const sessionId = Number(row.id);
    const revision = Number(row.revision);
    await client.query(
      `INSERT INTO ai_test_insight_session_note_audits (session_id, actor_user_id, action, revision, occurred_at, inserted_at)
       VALUES ($1, $2, 'submitted', $3, ${UTC_NOW}, ${UTC_NOW})`,
      [sessionId, actorUserId, revision],
    );
    return { outcome: "submitted", sessionId, revision };
  });
  return result ?? stale(student.studentId, actorUserId);
}

type StoredSubmittedRow = Omit<DraftRow, "id"> & { author_user_id: string | number };

/**
 * Saves the author's edit of a `submitted` Insight Session at
 * `expectedRevision`, with one `submitted_edited` audit row (or writes nothing
 * when the trimmed fields are unchanged). Expects `notes` already checked by
 * `parseSessionNotesEditRequest`.
 */
export async function editSubmitted(params: EditParams): Promise<EditResult> {
  const { student, actorUserId, notes, expectedRevision, sessionId } = params;
  const text = trimmedText(notes);

  return withTransaction(async (client): Promise<EditResult> => {
    const found = await client.query<StoredSubmittedRow>(
      `SELECT author_user_id,
              revision,
              to_char(session_date, 'YYYY-MM-DD') AS session_date,
              areas_of_concern,
              immediate_actions,
              other_notes
       FROM ai_test_insight_sessions
       WHERE id = $1 AND student_id = $2 AND state = 'submitted'
       FOR UPDATE`,
      [sessionId, student.studentId],
    );
    const stored = found.rows[0];
    if (!stored) return { outcome: "not_found" };
    if (Number(stored.author_user_id) !== actorUserId) return { outcome: "not_author" };
    const currentRevision = Number(stored.revision);
    if (currentRevision !== expectedRevision) return { outcome: "stale", currentRevision };

    const storedValues = [stored.session_date, stored.areas_of_concern, stored.immediate_actions, stored.other_notes];
    const unchanged = [notes.sessionDate, ...text].every((value, index) => value === storedValues[index]);
    if (unchanged) return { outcome: "saved", revision: currentRevision, changed: false };

    const updated = await client.query<{ revision: number }>(
      `UPDATE ai_test_insight_sessions
       SET session_date = $5::date,
           areas_of_concern = $6,
           immediate_actions = $7,
           other_notes = $8,
           revision = revision + 1,
           updated_at = ${UTC_NOW}
       WHERE id = $1 AND student_id = $2 AND author_user_id = $3 AND revision = $4 AND state = 'submitted'
       RETURNING revision`,
      [sessionId, student.studentId, actorUserId, expectedRevision, notes.sessionDate, ...text],
    );
    // The row is locked above, so this only guards the revision check itself.
    if (!updated.rows[0]) return { outcome: "stale", currentRevision };
    const revision = Number(updated.rows[0].revision);
    await client.query(
      `INSERT INTO ai_test_insight_session_note_audits (session_id, actor_user_id, action, revision, occurred_at, inserted_at)
       VALUES ($1, $2, 'submitted_edited', $3, ${UTC_NOW}, ${UTC_NOW})`,
      [sessionId, actorUserId, revision],
    );
    return { outcome: "saved", revision, changed: true };
  });
}
