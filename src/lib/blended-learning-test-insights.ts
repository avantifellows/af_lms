// Server-only persistence and isolation helpers for Blended Learning Test
// Insights. Keeps Blended Learning reads/writes strictly scoped to
// `source = 'blended_learning'` and falls back cleanly on Postgres 42703
// (`undefined_column`) when the db-service migration has not been applied yet.
import {
  createRequest,
  INSIGHT_REQUEST_STALLED_SQL,
  INSIGHT_REQUEST_VIEW_COLUMNS,
  insightRequestRowToView,
  USABLE_BLENDED_INSIGHT_SQL,
  type CreateRequestResult,
  type InsightRequestRow,
} from "@/lib/ai-test-insights-requests";
import {
  isInsightRequestInProgress,
  NO_CURRENT_PROGRAM_CODE,
  type InsightRequestView,
} from "@/lib/ai-test-insights-shared";
import { activeBlendedMappingSql } from "@/lib/blended-learning-access";
import { CURRENT_ACADEMIC_YEAR } from "@/lib/constants";
import { query } from "@/lib/db";

/** The most recent Conversations included in a Blended Test Insight's notes copy. */
const BLENDED_NOTES_COPY_LIMIT = 5;

/** Postgres SQLSTATE 42703 (`undefined_column`): migration not applied yet. */
export function isMissingTestInsightColumnError(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === "42703";
}

/**
 * SQL for a Blended Learning Student's `notes_snapshot` (embedded directly in
 * the `ai_test_insight_requests` INSERT so snapshot and request are one write).
 *
 * Newest 5 `blended_learning_conversations` (`kind = 'conversation'`, current
 * academic year, ordered `occurred_on DESC, id DESC`), each with the exact
 * 4-key contract AI Mentorship Guide validates:
 * - `session_date`: `YYYY-MM-DD`
 * - `areas_of_concern`: `null`
 * - `immediate_actions`: that Conversation's own Action Items
 *   (`conversation_id = conv.id`, never Profile Doc or Common Action Items),
 *   one per line as `"Student: text (done)"` / `"Mentor: text (open)"` /
 *   `"Parent: text (open)"`, or `null` when none
 * - `other_notes`: `conv.summary`
 *
 * Never reads `notes_html`, transcripts, photos, flags, screener answers,
 * Profile Doc entries or common program items. Empty list -> `'[]'::jsonb`.
 */
export function blendedNotesCopySql(studentIdParam: string, academicYearParam: string): string {
  return `(SELECT COALESCE(
             jsonb_agg(
               jsonb_build_object(
                 'session_date', to_char(c.occurred_on, 'YYYY-MM-DD'),
                 'areas_of_concern', NULL::text,
                 'immediate_actions', c.immediate_actions,
                 'other_notes', c.summary
               )
               ORDER BY c.occurred_on DESC, c.id DESC
             ),
             '[]'::jsonb
           )
           FROM (
             SELECT conv.id,
                    conv.occurred_on,
                    conv.summary,
                    (SELECT string_agg(
                       CASE ai.owner
                         WHEN 'student' THEN 'Student'
                         WHEN 'mentor' THEN 'Mentor'
                         WHEN 'parent' THEN 'Parent'
                         ELSE initcap(ai.owner)
                       END || ': ' || ai.text || ' (' || ai.status || ')',
                       chr(10)
                       ORDER BY ai.position ASC, ai.id ASC
                     )
                     FROM blended_learning_action_items ai
                     WHERE ai.conversation_id = conv.id) AS immediate_actions
             FROM blended_learning_conversations conv
             WHERE conv.student_id = ${studentIdParam}
               AND conv.kind = 'conversation'
               AND conv.academic_year = ${academicYearParam}
             ORDER BY conv.occurred_on DESC, conv.id DESC
             LIMIT ${BLENDED_NOTES_COPY_LIMIT}
           ) c)`;
}

/** The Student's `user.id` for BigQuery test lookups; null when missing. */
export async function readBlendedStudentUserId(studentId: number): Promise<number | null> {
  const rows = await query<{ user_id: string | number | null }>(
    `SELECT user_id FROM student WHERE id = $1 LIMIT 1`,
    [studentId],
  );
  const userId = rows[0]?.user_id;
  return userId === null || userId === undefined ? null : Number(userId);
}

export type BlendedInsightTargetResult =
  | { ok: true; target: { studentId: number; schoolId: number | null; programId: number } }
  | { ok: false; code: "not_found" }
  | { ok: false; code: typeof NO_CURRENT_PROGRAM_CODE; error: string };

/**
 * Resolves `program_id` (Student's current batch's active Program, preferring
 * their Mapping's Program) and `school_id` (Student's newest current School
 * enrolment, or `null` when none — a missing School never blocks Blended
 * Learning) before writing any Insight Request.
 */
export async function resolveBlendedInsightTarget(studentId: number): Promise<BlendedInsightTargetResult> {
  const rows = await query<{
    program_id: string | number | null;
    school_id: string | number | null;
  }>(
    `SELECT (SELECT b.program_id
             FROM enrollment_record er
             JOIN batch b ON b.id = er.group_id
             JOIN program p ON p.id = b.program_id
             WHERE er.user_id = s.user_id
               AND er.group_type = 'batch'
               AND er.is_current IS TRUE
               AND p.is_current IS TRUE
             ORDER BY (b.program_id = mapping.program_id) DESC NULLS LAST,
                      er.updated_at DESC NULLS LAST,
                      er.id DESC
             LIMIT 1) AS program_id,
            (SELECT sch.id
             FROM enrollment_record er
             JOIN school sch ON sch.id = er.group_id
             WHERE er.user_id = s.user_id
               AND er.group_type = 'school'
               AND er.is_current IS TRUE
             ORDER BY er.updated_at DESC NULLS LAST, er.id DESC
             LIMIT 1) AS school_id
     FROM student s
     LEFT JOIN blended_learning_mentor_mentee_mappings mapping
       ON mapping.student_id = s.id AND ${activeBlendedMappingSql("mapping", "$2")}
     WHERE s.id = $1
     LIMIT 1`,
    [studentId, CURRENT_ACADEMIC_YEAR],
  );
  const row = rows[0];
  if (!row) return { ok: false, code: "not_found" };
  if (row.program_id === null || row.program_id === undefined) {
    return {
      ok: false,
      code: NO_CURRENT_PROGRAM_CODE,
      error: "This student is not in a current batch of an active program.",
    };
  }
  return {
    ok: true,
    target: {
      studentId,
      programId: Number(row.program_id),
      schoolId: row.school_id === null || row.school_id === undefined ? null : Number(row.school_id),
    },
  };
}

export type CreateBlendedTestInsightResult =
  | CreateRequestResult
  | { outcome: "not_found" }
  | { outcome: "no_current_program"; error: string }
  | { outcome: "schema_unavailable" };

/**
 * Creates a Blended Learning Test Insight Request for a Student already
 * verified to be in the acting Mentor's full scope.
 */
export async function createBlendedTestInsightRequest(params: {
  studentId: number;
  actorUserId: number;
  selectedTestIds: string[];
  generateAgain: boolean;
}): Promise<CreateBlendedTestInsightResult> {
  const resolved = await resolveBlendedInsightTarget(params.studentId);
  if (!resolved.ok) {
    if (resolved.code === "not_found") return { outcome: "not_found" };
    return { outcome: resolved.code, error: resolved.error };
  }

  try {
    return await createRequest({
      student: resolved.target,
      actorUserId: params.actorUserId,
      selectedTestIds: params.selectedTestIds,
      generateAgain: params.generateAgain,
      source: "blended_learning",
      notesSnapshotSql: blendedNotesCopySql,
    });
  } catch (error) {
    if (isMissingTestInsightColumnError(error)) return { outcome: "schema_unavailable" };
    throw error;
  }
}

/**
 * One Blended Learning Insight Request of this Student; null when missing,
 * another Student's, a physical-centre request (`source != 'blended_learning'`),
 * or when the migration has not been applied yet.
 */
export async function readBlendedTestInsightRequestByKey(
  studentId: number,
  requestKey: string,
): Promise<InsightRequestView | null> {
  try {
    const rows = await query<InsightRequestRow>(
      `SELECT ${INSIGHT_REQUEST_VIEW_COLUMNS}
       FROM ai_test_insight_requests r
       JOIN "user" u ON u.id = r.requested_by_user_id
       WHERE r.student_id = $1
         AND r.request_key = $2
         AND r.source = 'blended_learning'`,
      [studentId, requestKey],
    );
    return rows[0] ? insightRequestRowToView(rows[0]) : null;
  } catch (error) {
    if (isMissingTestInsightColumnError(error)) return null;
    throw error;
  }
}

/**
 * Whether a Blended Learning viewer may read the Summary/PDF of `requestKey`
 * for `studentId`:
 * - Never allows a physical-centre request (`source != 'blended_learning'`).
 * - When `allowUnlinked` is true (assigned editable Mentor on their own
 *   Mentee), allows any `blended_learning` request of this Student (waiting
 *   on `/log` or already linked in history).
 * - Otherwise (read-only Mentor, team lead viewing a reportee's Mentee, or
 *   Blended Learning Admin), requires the request to be linked to a
 *   `blended_learning_conversations` row of this Student.
 */
export async function canViewBlendedTestInsightRequest(
  studentId: number,
  requestKey: string,
  options: { allowUnlinked: boolean },
): Promise<boolean> {
  const linkedClause = options.allowUnlinked
    ? ""
    : `AND EXISTS (
         SELECT 1 FROM blended_learning_conversations c
         WHERE c.insight_request_id = r.id AND c.student_id = r.student_id
       )`;
  try {
    const rows = await query<{ found: number }>(
      `SELECT 1 AS found
       FROM ai_test_insight_requests r
       WHERE r.student_id = $1
         AND r.request_key = $2
         AND r.source = 'blended_learning'
         ${linkedClause}
       LIMIT 1`,
      [studentId, requestKey],
    );
    return rows.length > 0;
  } catch (error) {
    if (isMissingTestInsightColumnError(error)) return false;
    throw error;
  }
}

export type BlendedLogTestInsightState =
  | { available: true; request: InsightRequestView | null; previous: InsightRequestView | null }
  | { available: false };

type LogInsightRow = InsightRequestRow & { after_latest_conversation: boolean };

/** The newest Test Insight that can still go with a Conversation (`USABLE_BLENDED_INSIGHT_SQL`). */
async function readUsableBlendedTestInsight(studentId: number): Promise<InsightRequestView | null> {
  const rows = await query<InsightRequestRow>(
    `SELECT ${INSIGHT_REQUEST_VIEW_COLUMNS}
     FROM ai_test_insight_requests r
     JOIN "user" u ON u.id = r.requested_by_user_id
     WHERE r.student_id = $1
       AND ${USABLE_BLENDED_INSIGHT_SQL}
     ORDER BY r.requested_at DESC, r.id DESC
     LIMIT 1`,
    [studentId],
  );
  return rows[0] ? insightRequestRowToView(rows[0]) : null;
}

/**
 * The Test Insight state of `/blended-learning/students/[id]/log` (never a
 * physical-centre request): for the page, and again whenever its card opens,
 * the tab is returned to or a save is refused.
 *
 * - `request`: the run in progress; else the newest request if it was made
 *   since the Student's latest saved Conversation and is not saved with one.
 * - `previous`: beside a run in progress, or one that `failed` or had
 *   `no_data`, the earlier Test Insight that is still usable.
 *
 * Returns `{ available: false }` on Postgres 42703 so `/log` hides the card
 * before the migration is applied.
 */
export async function loadBlendedLogTestInsight(studentId: number): Promise<BlendedLogTestInsightState> {
  try {
    const rows = await query<LogInsightRow>(
      `SELECT ${INSIGHT_REQUEST_VIEW_COLUMNS},
              (r.requested_at >= COALESCE(
                (SELECT MAX(c.inserted_at)
                 FROM blended_learning_conversations c
                 WHERE c.student_id = r.student_id AND c.kind = 'conversation'),
                '-infinity'::timestamp
              )) AS after_latest_conversation
       FROM ai_test_insight_requests r
       JOIN "user" u ON u.id = r.requested_by_user_id
       WHERE r.student_id = $1
         AND r.source = 'blended_learning'
       ORDER BY CASE
                  WHEN r.state IN ('queued', 'running') AND NOT (${INSIGHT_REQUEST_STALLED_SQL}) THEN 0
                  ELSE 1
                END,
                r.requested_at DESC,
                r.id DESC
       LIMIT 1`,
      [studentId],
    );
    const row = rows[0];
    if (!row) return { available: true, request: null, previous: null };

    const view = insightRequestRowToView(row);
    if (!isInsightRequestInProgress(view) && !row.after_latest_conversation) {
      return { available: true, request: null, previous: null };
    }
    const usable = await readUsableBlendedTestInsight(studentId);
    if (view.state !== "completed") return { available: true, request: view, previous: usable };
    return { available: true, request: usable, previous: null };
  } catch (error) {
    if (isMissingTestInsightColumnError(error)) return { available: false };
    throw error;
  }
}
