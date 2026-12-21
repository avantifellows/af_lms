// Server-only persistence for `ai_test_insight_requests` (direct Postgres via
// `@/lib/db` per ADR 0015). All timestamps are written and compared with
// `now() AT TIME ZONE 'UTC'` so connection local time never shifts stall or
// throttle windows.
import { randomUUID } from "node:crypto";

import type { AiTestInsightsStudentContext } from "@/lib/ai-test-insights-access";
import { aiTestInsightsDeliverySettings, deliverInsightRequest } from "@/lib/ai-test-insights-delivery";
import {
  isInsightRequestInProgress,
  type AiTestInsightsRequestState,
  type InsightRequestView,
} from "@/lib/ai-test-insights-shared";
import {
  insightRequestSourceSql,
  physicalCentreRequestSql,
  type InsightRequestSource,
} from "@/lib/ai-test-insights-source";
import { notesCopySql } from "@/lib/ai-test-insights-session-notes";
import { CURRENT_ACADEMIC_YEAR } from "@/lib/constants";
import { query, withTransaction } from "@/lib/db";

const UTC_NOW = "(now() AT TIME ZONE 'UTC')";
/**
 * The UTC clock rounded to the second, as `requested_at` (`timestamp(0)`) is
 * stored. The stall rule compares with this, in the reads and in the guards,
 * so a request is never read as made in the future and both agree.
 */
const UTC_NOW_SECONDS = `${UTC_NOW}::timestamp(0)`;
/** A stored UTC timestamp as ISO 8601 with a `Z`, so no layer reads it as local time. */
const isoUtc = (column: string) => `to_char(${column}, 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
/** The unique index that allows one `queued` or `running` request per Student. */
const ACTIVE_STUDENT_INDEX = "ati_requests_active_student_unique";
/** Each delivery call's limit when a Teacher presses Generate. */
const GENERATE_DELIVERY_TIMEOUT_MS = 10_000;
/** Each delivery call's limit when a status poll re-delivers a request. */
const REDELIVERY_TIMEOUT_MS = 5_000;
/**
 * The stall limit: a `queued` or `running` request this old or older, counted
 * from `requested_at`, has stalled. Not a setting.
 */
const STALL_MINUTES = 20;
/** SQL: the request was made at least the stall limit ago. */
export const INSIGHT_REQUEST_STALLED_SQL = `requested_at <= ${UTC_NOW_SECONDS} - interval '${STALL_MINUTES} minutes'`;
const STALLED = INSIGHT_REQUEST_STALLED_SQL;
/** The outcome code of a request shown, and at the next Generate closed, as stalled. */
const TIMED_OUT = "timed_out";

/** Minimal Student/School/Program target for physical-centre Insight Requests (schoolId required). */
export type PhysicalInsightRequestTarget =
  | { studentId: number; schoolId: number; programId: number }
  | Pick<AiTestInsightsStudentContext, "studentId" | "school" | "programId">;

/** Minimal Student/School/Program target for Blended Learning Insight Requests (schoolId optional). */
export type BlendedInsightRequestTarget = {
  studentId: number;
  schoolId: number | null;
  programId: number;
};

function resolveTarget(
  target: PhysicalInsightRequestTarget | BlendedInsightRequestTarget,
): { studentId: number; schoolId: number | null; programId: number } {
  return {
    studentId: target.studentId,
    schoolId: "schoolId" in target ? target.schoolId : target.school.id,
    programId: target.programId,
  };
}

export type InsightRequestRow = {
  request_key: string;
  state: AiTestInsightsRequestState;
  outcome_code: string | null;
  selected_test_ids: string[];
  requested_at: string;
  requested_by_name: string | null;
  finished_at: string | null;
  /** The database's UTC clock at the read, which the stall rule compares with. */
  read_at: string;
};

type RequestRow = InsightRequestRow;

/** The view columns of a request row `r` joined to its requester `u`. */
export const INSIGHT_REQUEST_VIEW_COLUMNS = `r.request_key,
       r.state,
       r.outcome_code,
       r.selected_test_ids,
       ${isoUtc("r.requested_at")} AS requested_at,
       COALESCE(NULLIF(BTRIM(CONCAT_WS(' ', BTRIM(u.first_name), BTRIM(u.last_name))), ''), u.email) AS requested_by_name,
       ${isoUtc("r.finished_at")} AS finished_at,
       ${isoUtc(UTC_NOW_SECONDS)} AS read_at`;
const VIEW_COLUMNS = INSIGHT_REQUEST_VIEW_COLUMNS;
const PHYSICAL_CENTRE_ONLY = physicalCentreRequestSql("r");

/**
 * The one rule for a Blended Learning Test Insight that can still go with a
 * Conversation: `completed`, not saved with one, and asked for since the
 * Student's latest saved Conversation (an older one has not read it). The log
 * page, the save and Generate's same-tests check all use it.
 */
export const USABLE_BLENDED_INSIGHT_SQL = `r.source = 'blended_learning'
       AND r.state = 'completed'
       AND NOT EXISTS (
         SELECT 1 FROM blended_learning_conversations c
         WHERE c.insight_request_id = r.id
       )
       AND r.requested_at >= COALESCE(
         (SELECT MAX(c.inserted_at)
          FROM blended_learning_conversations c
          WHERE c.student_id = r.student_id AND c.kind = 'conversation'),
         '-infinity'::timestamp
       )`;

/**
 * The stall rule, the one place that decides how a request is shown: a
 * `queued` or `running` request whose `requestedAt` is 20 minutes or more
 * before `nowUtc` reads `failed` with `timed_out`. Any other request is shown
 * as stored. Only the shown copy changes; the row is closed by the next
 * Generate (`createRequest`), and nothing else closes it.
 */
export function insightRequestAsShown(request: InsightRequestView, nowUtc: Date): InsightRequestView {
  if (request.state !== "queued" && request.state !== "running") return request;
  const age = nowUtc.getTime() - Date.parse(request.requestedAt);
  if (!(age >= STALL_MINUTES * 60_000)) return request;
  return { ...request, state: "failed", outcomeCode: TIMED_OUT };
}

/** A row as every read shows it: the stall rule applied against the database's UTC clock at the read. */
export function insightRequestRowToView(row: InsightRequestRow): InsightRequestView {
  return insightRequestAsShown(
    {
      requestKey: row.request_key,
      state: row.state,
      outcomeCode: row.outcome_code,
      selectedTestIds: row.selected_test_ids,
      requestedAt: row.requested_at,
      requestedByName: row.requested_by_name ?? "",
      finishedAt: row.finished_at,
    },
    new Date(row.read_at),
  );
}
const toView = insightRequestRowToView;

/** The Student's newest physical-centre request by `requested_at`, then id; null when there is none. */
export async function latestRequest(studentId: number): Promise<InsightRequestView | null> {
  const rows = await query<RequestRow>(
    `SELECT ${VIEW_COLUMNS}
     FROM ai_test_insight_requests r
     JOIN "user" u ON u.id = r.requested_by_user_id
     WHERE r.student_id = $1 AND ${PHYSICAL_CENTRE_ONLY}
     ORDER BY r.requested_at DESC, r.id DESC
     LIMIT 1`,
    [studentId],
  );
  return rows[0] ? toView(rows[0]) : null;
}

/** One physical-centre request, only if it belongs to that Student; null otherwise. */
export async function requestByKey(studentId: number, requestKey: string): Promise<InsightRequestView | null> {
  const rows = await query<RequestRow>(
    `SELECT ${VIEW_COLUMNS}
     FROM ai_test_insight_requests r
     JOIN "user" u ON u.id = r.requested_by_user_id
     WHERE r.student_id = $1 AND r.request_key = $2 AND ${PHYSICAL_CENTRE_ONLY}`,
    [studentId, requestKey],
  );
  return rows[0] ? toView(rows[0]) : null;
}

/**
 * Every `completed` physical-centre request of a Student, in any academic year and under any
 * School or Program, each with its `id`: the History timeline's Test Insights
 * (#576), in no order (the timeline orders them).
 */
export async function listCompletedRequests(studentId: number): Promise<Array<{ id: number; request: InsightRequestView }>> {
  const rows = await query<RequestRow & { id: string | number }>(
    `SELECT r.id, ${VIEW_COLUMNS}
     FROM ai_test_insight_requests r
     JOIN "user" u ON u.id = r.requested_by_user_id
     WHERE r.student_id = $1 AND r.state = 'completed' AND ${PHYSICAL_CENTRE_ONLY}`,
    [studentId],
  );
  return rows.map((row) => ({ id: Number(row.id), request: toView(row) }));
}

/**
 * The Student's `queued` or `running` request, if any (at most one, by the
 * unique index), with who it belongs to: a run of the other part of the LMS
 * holds the Student's one slot but is never shown to this caller.
 */
async function inProgressRequest(
  studentId: number,
): Promise<{ view: InsightRequestView; source: InsightRequestSource } | null> {
  const rows = await query<RequestRow & { source: InsightRequestSource }>(
    `SELECT ${VIEW_COLUMNS}, ${insightRequestSourceSql("r")} AS source
     FROM ai_test_insight_requests r
     JOIN "user" u ON u.id = r.requested_by_user_id
     WHERE r.student_id = $1 AND r.state IN ('queued', 'running')
     ORDER BY r.requested_at DESC, r.id DESC
     LIMIT 1`,
    [studentId],
  );
  return rows[0] ? { view: toView(rows[0]), source: rows[0].source } : null;
}

/**
 * The Student's newest `completed` request of exactly these tests, in any
 * order, if any. Each array holds the other (jsonb `@>` both ways); the ids
 * are distinct (the route refuses repeats), so that is the same set. Order
 * is not compared: the picker lists tests by their newest sitting, so a
 * re-sat test moves up and the same tests can come in another order than the
 * stored newest-first one.
 *
 * Each part of the LMS matches only its own requests. For Blended Learning only
 * a still usable one counts, so Generate before a later Conversation never
 * brings back one that has not read the Conversations since.
 */
async function completedRequestOfTests(
  studentId: number,
  selectedTestIds: string[],
  source: InsightRequestSource,
): Promise<InsightRequestView | null> {
  const sourceFilter = source === "blended_learning" ? USABLE_BLENDED_INSIGHT_SQL : PHYSICAL_CENTRE_ONLY;
  const rows = await query<RequestRow>(
    `SELECT ${VIEW_COLUMNS}
     FROM ai_test_insight_requests r
     JOIN "user" u ON u.id = r.requested_by_user_id
     WHERE r.student_id = $1 AND r.state = 'completed'
       AND ${sourceFilter}
       AND r.selected_test_ids @> $2::jsonb AND r.selected_test_ids <@ $2::jsonb
     ORDER BY r.requested_at DESC, r.id DESC
     LIMIT 1`,
    [studentId, JSON.stringify(selectedTestIds)],
  );
  return rows[0] ? toView(rows[0]) : null;
}

export type CreateRequestResult =
  | { outcome: "created"; request: InsightRequestView }
  | { outcome: "already_running"; request: InsightRequestView }
  | { outcome: "other_source_running" }
  | { outcome: "existing"; request: InsightRequestView }
  | { outcome: "not_configured" };

/** A run the caller may see, or only that the other part of the LMS has one. */
function runningResult(
  running: { view: InsightRequestView; source: InsightRequestSource },
  caller: InsightRequestSource,
): CreateRequestResult {
  return running.source === caller
    ? { outcome: "already_running", request: running.view }
    : { outcome: "other_source_running" };
}

function isActiveStudentConflict(error: unknown): boolean {
  const pgError = error as { code?: string; constraint?: string } | null;
  return pgError?.code === "23505" && pgError.constraint === ACTIVE_STUDENT_INDEX;
}

/**
 * Asks for a Summary of the Student's ticked tests. The PRD's steps, in
 * order:
 *
 * 1. A fresh (not stalled) `queued` or `running` request exists for the
 *    Student: `already_running` with it (or `other_source_running` when the
 *    run belongs to the other part of the LMS, so nothing about it is exposed).
 * 2. A `completed` request of the Student with the same `selected_test_ids`
 *    (the same ids in any order) exists and `generateAgain` is not true: `existing` with
 *    the newest such request, and nothing is written. With `generateAgain` a
 *    new request is made and the earlier one is left as it is.
 * 3. Generation is not configured (`@/lib/ai-test-insights-delivery`):
 *    `not_configured`, and nothing is written.
 * 4. In one transaction, close the Student's stalled request (`failed`,
 *    `timed_out`; it still holds the one running slot), then insert the new
 *    row, whose `notes_snapshot` the same statement reads from the caller's
 *    notes copy (Session Notes by default for physical centres) and nothing
 *    updates afterwards. This is the only place a stalled request is closed.
 *    A unique violation on the one-running-request index is not an error:
 *    `already_running` with the row that won (or `other_source_running`).
 * 5. Deliver to AI Mentorship Guide, then return `created` with the row as it
 *    reads after delivery.
 */
type CreateRequestBaseParams = {
  actorUserId: number;
  /** Newest first, as the picker sent them. */
  selectedTestIds: string[];
  /** Make a new request even when a completed one of the same tests exists. */
  generateAgain?: boolean;
  /**
   * SQL expression for `notes_snapshot`, given the `$2` student_id and `$5`
   * academic_year placeholders. Defaults to physical-centre Session Notes for
   * `ai_test_insights`, and `'[]'::jsonb` for `blended_learning` if omitted.
   */
  notesSnapshotSql?: (studentIdParam: string, academicYearParam: string) => string;
};

export type CreateRequestParams =
  | (CreateRequestBaseParams & {
      student: PhysicalInsightRequestTarget;
      source?: "ai_test_insights";
    })
  | (CreateRequestBaseParams & {
      student: BlendedInsightRequestTarget;
      source: "blended_learning";
    });

/** Chooses the `notes_snapshot` SQL expression for the caller's source. */
function resolveNotesSnapshotSql(
  source: InsightRequestSource,
  notesSnapshotSql?: (studentIdParam: string, academicYearParam: string) => string,
): string {
  if (notesSnapshotSql) return notesSnapshotSql("$2", "$5");
  return source === "blended_learning" ? "'[]'::jsonb" : notesCopySql("$2", "$5");
}

/**
 * Closes a stalled request and inserts the new `queued` row in one transaction.
 * Physical centres omit `source` so the column default applies and pre-migration
 * databases stay working.
 */
async function insertQueuedRequest(params: {
  requestKey: string;
  target: { studentId: number; schoolId: number | null; programId: number };
  actorUserId: number;
  selectedTestIds: string[];
  source: InsightRequestSource;
  snapshotExpr: string;
}): Promise<{ inserted: RequestRow } | { conflict: CreateRequestResult }> {
  const { requestKey, target, actorUserId, selectedTestIds, source, snapshotExpr } = params;
  const sourceColumn = source === "blended_learning" ? ", source" : "";
  const sourceValue = source === "blended_learning" ? ", 'blended_learning'" : "";
  try {
    const inserted = await withTransaction(async (client) => {
      await client.query(
        `UPDATE ai_test_insight_requests
         SET state = 'failed', outcome_code = '${TIMED_OUT}', finished_at = ${UTC_NOW}, updated_at = ${UTC_NOW}
         WHERE student_id = $1
           AND state IN ('queued', 'running')
           AND ${STALLED}`,
        [target.studentId],
      );
      const result = await client.query<RequestRow>(
        `WITH r AS (
           INSERT INTO ai_test_insight_requests
             (request_key, student_id, school_id, program_id, academic_year, requested_by_user_id,
              selected_test_ids, notes_snapshot, state, requested_at, inserted_at, updated_at${sourceColumn})
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, ${snapshotExpr}, 'queued', ${UTC_NOW}, ${UTC_NOW}, ${UTC_NOW}${sourceValue})
           RETURNING *
         )
         SELECT ${VIEW_COLUMNS}
         FROM r
         JOIN "user" u ON u.id = r.requested_by_user_id`,
        [
          requestKey,
          target.studentId,
          target.schoolId,
          target.programId,
          CURRENT_ACADEMIC_YEAR,
          actorUserId,
          JSON.stringify(selectedTestIds),
        ],
      );
      return result.rows[0];
    });
    return { inserted };
  } catch (error) {
    if (!isActiveStudentConflict(error)) throw error;
    const winner = await inProgressRequest(target.studentId);
    if (!winner) throw error;
    return { conflict: runningResult(winner, source) };
  }
}

export async function createRequest(params: CreateRequestParams): Promise<CreateRequestResult> {
  const { actorUserId, selectedTestIds, generateAgain, notesSnapshotSql } = params;
  const source: InsightRequestSource = params.source ?? "ai_test_insights";
  const target = resolveTarget(params.student);

  // 1. One running request per Student. A stalled one reads `failed`, so it
  //    does not count.
  const running = await inProgressRequest(target.studentId);
  if (running && isInsightRequestInProgress(running.view)) return runningResult(running, source);

  // 2. The same tests already have a Summary: show it, unless asked again.
  if (generateAgain !== true) {
    const existing = await completedRequestOfTests(target.studentId, selectedTestIds, source);
    if (existing) return { outcome: "existing", request: existing };
  }

  // 3. Generation must be configured before anything is written.
  const delivery = aiTestInsightsDeliverySettings();
  if (!delivery) return { outcome: "not_configured" };

  // 4. Close a stalled request, then insert. Physical centres omit `source`
  //    so the column default applies and pre-migration databases stay working.
  const requestKey = randomUUID();
  const snapshotExpr = resolveNotesSnapshotSql(source, notesSnapshotSql);
  const insertResult = await insertQueuedRequest({
    requestKey,
    target,
    actorUserId,
    selectedTestIds,
    source,
    snapshotExpr,
  });
  if ("conflict" in insertResult) return insertResult.conflict;
  const { inserted } = insertResult;

  // 5. Deliver. A rejected request will never run, so it ends `failed`.
  const outcome = await deliverInsightRequest(delivery, requestKey, GENERATE_DELIVERY_TIMEOUT_MS);
  if (outcome === "rejected") await markEnqueueRejected(requestKey);
  const current = await query<RequestRow>(
    `SELECT ${VIEW_COLUMNS}
     FROM ai_test_insight_requests r
     JOIN "user" u ON u.id = r.requested_by_user_id
     WHERE r.student_id = $1 AND r.request_key = $2`,
    [target.studentId, requestKey],
  );
  return { outcome: "created", request: toView(current[0] ?? inserted) };
}

/**
 * Ends a request the generator refused (`enqueue_rejected`). Guarded by
 * `state = 'queued'`, so a request the generator already claimed is left alone.
 */
async function markEnqueueRejected(requestKey: string): Promise<void> {
  await query(
    `UPDATE ai_test_insight_requests
     SET state = 'failed', outcome_code = 'enqueue_rejected', finished_at = ${UTC_NOW}, updated_at = ${UTC_NOW}
     WHERE request_key = $1 AND state = 'queued'`,
    [requestKey],
  );
}

/**
 * Repeats wake and enqueue for a request that is still `queued`, in case the
 * first enqueue call was missed while the generator booted. Called by the
 * status route for a caller with edit access, after it has checked that the
 * request belongs to the Student.
 *
 * At most once every 30 seconds per request: one conditional update stamps
 * `updated_at` where the request is `queued`, not stalled, and `updated_at`
 * is at least 30 seconds old, and only the caller whose update changed the
 * row delivers. A stalled request is never delivered again.
 * The outcome is handled as on Generate, each call limited to 5 seconds.
 * Returns whether this call delivered. Not configured: nothing happens.
 */
export async function redeliver(requestKey: string): Promise<boolean> {
  const delivery = aiTestInsightsDeliverySettings();
  if (!delivery) return false;

  const claimed = await query<{ request_key: string }>(
    `UPDATE ai_test_insight_requests
     SET updated_at = ${UTC_NOW}
     WHERE request_key = $1
       AND state = 'queued'
       AND NOT (${STALLED})
       AND updated_at <= ${UTC_NOW} - interval '30 seconds'
     RETURNING request_key`,
    [requestKey],
  );
  if (claimed.length === 0) return false;

  const outcome = await deliverInsightRequest(delivery, requestKey, REDELIVERY_TIMEOUT_MS);
  if (outcome === "rejected") await markEnqueueRejected(requestKey);
  return true;
}
