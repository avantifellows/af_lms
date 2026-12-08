/**
 * Change history for LMS staff rows (db-service migration
 * 20261207115635_add_history_to_user_permission_and_centre_positions).
 *
 * Both `user_permission` and `centre_positions` carry an append-only jsonb
 * `history` array plus `updated_by`. Every LMS write to either table records
 * its entry on the same transaction client, so a change and its record commit
 * or roll back together.
 *
 * - Seats (`centre_positions`): who sat where, from when. Payroll splits salary
 *   across centres by `effective_on` (the date it actually happened; `at` is
 *   only when it was recorded). `source` is `lms_ui` today and `org_sync` once
 *   the org tool (HR's record) feeds seats through this same helper.
 * - Access (`user_permission`): who granted, changed or revoked LMS access.
 *   `changes` holds only the fields that changed, with their new values.
 */

import type { PoolClient } from "pg";

export type HistorySource = "lms_ui" | "org_sync" | "script";

export interface HistoryActor {
  /** Lower-cased email of the person acting, or "system". */
  by: string;
  source: HistorySource;
}

export function historyActor(
  email: string | null | undefined,
  source: HistorySource = "lms_ui"
): HistoryActor {
  const by = (email ?? "").trim().toLowerCase();
  return { by: by || "system", source };
}

export const SYSTEM_SCRIPT_ACTOR: HistoryActor = { by: "system", source: "script" };

const AT_SQL = `to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
// Payroll dates are Indian calendar dates.
const TODAY_IST_SQL = `(clock_timestamp() AT TIME ZONE 'Asia/Kolkata')::date`;

// --- Effective date (seat changes) ---

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
// Catches typos (year 0001) without blocking real backdating.
const EARLIEST_EFFECTIVE_ON = "2015-01-01";
const IST_OFFSET_MS = 330 * 60_000;

function todayIst(): string {
  return new Date(Date.now() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Parse an optional `effective_on` from a request body. Absent/blank means
 * "today" (resolved in SQL, IST). Returns an error string for a bad value.
 * Future dates are refused: the change itself (seat emptied, access revoked)
 * happens now, so the record can't say it happens later.
 */
export function parseEffectiveOn(
  raw: unknown
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === "") return { ok: true, value: null };
  if (typeof raw !== "string" || !ISO_DATE.test(raw)) {
    return { ok: false, error: "Effective date must be YYYY-MM-DD" };
  }
  const parsed = new Date(`${raw}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== raw) {
    return { ok: false, error: "Effective date must be a real date" };
  }
  if (raw > todayIst()) {
    return { ok: false, error: "Effective date can't be in the future" };
  }
  if (raw < EARLIEST_EFFECTIVE_ON) {
    return { ok: false, error: `Effective date can't be before ${EARLIEST_EFFECTIVE_ON}` };
  }
  return { ok: true, value: raw };
}

// --- Seats ---

export type SeatHistoryAction = "assigned" | "vacated" | "role_changed" | "deleted";

export interface SeatHistoryEntry {
  action: SeatHistoryAction;
  /** The person the entry is about: the new occupant, or the one who left. */
  userId: number | null;
  /** YYYY-MM-DD; null means today (IST). */
  effectiveOn?: string | null;
  /**
   * Record the later of `effectiveOn` and the seat's last recorded date, for
   * writes that have no date check of their own (Admin → Users remove), so a
   * period never ends before it starts.
   */
  notBeforeLast?: boolean;
  reason?: string | null;
}

/**
 * Append one entry to each seat in `seatIds`. `role` and `hr_code` are read
 * from the row as it stands after the caller's write, so call this after it.
 */
export async function appendSeatHistory(
  client: PoolClient,
  seatIds: number[],
  entry: SeatHistoryEntry,
  actor: HistoryActor
): Promise<void> {
  if (seatIds.length === 0) return;
  const effectiveOn = `COALESCE($6::date, ${TODAY_IST_SQL})`;
  const recorded = entry.notBeforeLast
    ? `GREATEST(${effectiveOn}, (history->-1->>'effective_on')::date)`
    : effectiveOn;
  await client.query(
    `UPDATE centre_positions
     SET history = history || jsonb_build_array(jsonb_build_object(
           'at', ${AT_SQL},
           'by', $2::text,
           'source', $3::text,
           'action', $4::text,
           'user_id', $5::bigint,
           'role', role,
           'hr_code', hr_code,
           'effective_on', to_char(${recorded}, 'YYYY-MM-DD'),
           'reason', $7::text
         )),
         updated_by = $2
     WHERE id = ANY($1::bigint[])`,
    [
      seatIds,
      actor.by,
      actor.source,
      entry.action,
      entry.userId,
      entry.effectiveOn ?? null,
      entry.reason ?? null,
    ]
  );
}

type SeatDateQuery = (
  sql: string,
  params: unknown[]
) => Promise<{ last: string | null }[]>;

/**
 * A change can't be dated before the seat's last recorded change: payroll reads
 * consecutive entries as intervals, and a back-dated one would make a negative
 * interval. Returns that last date when `effectiveOn` (null = today IST) is
 * earlier than it, else null. Backfilled entries have no date and never block.
 */
export async function seatDateConflict(
  run: SeatDateQuery,
  seats: { seatId: number } | { userId: number },
  effectiveOn: string | null
): Promise<string | null> {
  const rows = await run(
    `SELECT to_char(max((history->-1->>'effective_on')::date), 'YYYY-MM-DD') AS last
     FROM centre_positions
     WHERE ${"seatId" in seats ? "id" : "user_id"} = $1 AND deleted_at IS NULL
       AND (history->-1->>'effective_on')::date > COALESCE($2::date, ${TODAY_IST_SQL})`,
    ["seatId" in seats ? seats.seatId : seats.userId, effectiveOn]
  );
  return rows[0]?.last ?? null;
}

/**
 * The same rule for a person taking a seat at a centre: the date can't be
 * before their latest recorded change at that centre on any seat row,
 * including vacated and deleted ones, or a re-add would overlap their earlier
 * stint. Returns that latest date when `effectiveOn` is earlier, else null.
 */
export async function personCentreDateConflict(
  run: SeatDateQuery,
  person: { userId: number; centreId: number },
  effectiveOn: string | null
): Promise<string | null> {
  const rows = await run(
    `SELECT to_char(max((entry->>'effective_on')::date), 'YYYY-MM-DD') AS last
     FROM centre_positions cp
     CROSS JOIN LATERAL jsonb_array_elements(cp.history) entry
     WHERE cp.centre_id = $1 AND (entry->>'user_id')::bigint = $2
       AND (entry->>'effective_on')::date > COALESCE($3::date, ${TODAY_IST_SQL})`,
    [person.centreId, person.userId, effectiveOn]
  );
  return rows[0]?.last ?? null;
}

// --- Access (user_permission) ---

const PERMISSION_TRACKED_FIELDS = [
  "email",
  "level",
  "role",
  "school_codes",
  "regions",
  "program_ids",
  "read_only",
  "full_name",
  "user_id",
  "revoked_at",
] as const;

type PermissionField = (typeof PERMISSION_TRACKED_FIELDS)[number];
type PermissionSnapshot = { id: number } & Partial<Record<PermissionField, unknown>>;

type PermissionHistoryAction = "granted" | "updated" | "revoked" | "regranted";

export type PermissionSelector =
  | { ids: number[] }
  | { userId: number; liveOnly?: boolean };

const SNAPSHOT_COLUMNS = ["id", ...PERMISSION_TRACKED_FIELDS].join(", ");

function selectorSql(selector: PermissionSelector): { where: string; params: unknown[] } {
  if ("ids" in selector) {
    return { where: "id = ANY($1::bigint[])", params: [selector.ids] };
  }
  return {
    where: selector.liveOnly ? "user_id = $1 AND revoked_at IS NULL" : "user_id = $1",
    params: [selector.userId],
  };
}

async function snapshot(
  client: PoolClient,
  where: string,
  params: unknown[],
  lock: boolean
): Promise<Map<number, PermissionSnapshot>> {
  const rows = await client.query<PermissionSnapshot>(
    `SELECT ${SNAPSHOT_COLUMNS} FROM user_permission WHERE ${where}${lock ? " FOR UPDATE" : ""}`,
    params
  );
  return new Map(rows.rows.map((row) => [Number(row.id), row]));
}

function normalise(field: PermissionField, value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  // pg returns bigint as a string; store user_id as a number, as seat history does.
  if (field === "user_id" && value !== null && value !== undefined) return Number(value);
  return value ?? null;
}

function changedFields(
  before: PermissionSnapshot | undefined,
  after: PermissionSnapshot
): Record<string, unknown> {
  const changes: Record<string, unknown> = {};
  for (const field of PERMISSION_TRACKED_FIELDS) {
    const next = normalise(field, after[field]);
    if (before && JSON.stringify(normalise(field, before[field])) === JSON.stringify(next)) continue;
    changes[field] = next;
  }
  return changes;
}

function actionFor(
  before: PermissionSnapshot | undefined,
  changes: Record<string, unknown>
): PermissionHistoryAction {
  if (!before) return "granted";
  if ("revoked_at" in changes) return changes.revoked_at === null ? "regranted" : "revoked";
  return "updated";
}

async function appendPermissionEntries(
  client: PoolClient,
  entries: { id: number; action: PermissionHistoryAction; changes: Record<string, unknown> }[],
  actor: HistoryActor,
  reason: string | null
): Promise<void> {
  for (const entry of entries) {
    await client.query(
      `UPDATE user_permission
       SET history = history || jsonb_build_array(jsonb_build_object(
             'at', ${AT_SQL},
             'by', $2::text,
             'source', $3::text,
             'action', $4::text,
             'changes', $5::jsonb,
             'reason', $6::text
           )),
           updated_by = $2
       WHERE id = $1`,
      [entry.id, actor.by, actor.source, entry.action, JSON.stringify(entry.changes), reason]
    );
  }
}

/**
 * Run `write` against the user_permission rows picked by `selector`, then
 * append a history entry to every row whose tracked fields changed. The rows
 * are locked first so the before/after diff can't interleave with another
 * writer. Rows the write leaves untouched get no entry, so conditional syncs
 * (role/program re-derivation) only log when they actually change something.
 */
export async function withPermissionHistory<T>(
  client: PoolClient,
  selector: PermissionSelector,
  actor: HistoryActor,
  write: () => Promise<T>,
  reason: string | null = null
): Promise<T> {
  const { where, params } = selectorSql(selector);
  const before = await snapshot(client, where, params, true);
  const result = await write();
  if (before.size === 0) return result;
  const after = await snapshot(client, "id = ANY($1::bigint[])", [[...before.keys()]], false);
  const entries = [...after.values()]
    .map((row) => {
      const prior = before.get(Number(row.id));
      const changes = changedFields(prior, row);
      return { id: Number(row.id), action: actionFor(prior, changes), changes };
    })
    .filter((entry) => Object.keys(entry.changes).length > 0);
  await appendPermissionEntries(client, entries, actor, reason);
  return result;
}

/**
 * Serialise adds of the same person (any email case) for the rest of the
 * transaction, so the "does a row exist?" check and the INSERT/re-grant that
 * follows can't interleave with another admin's add. The unique index on email
 * is case-sensitive, so it can't do this on its own.
 */
export async function lockPermissionEmail(client: PoolClient, email: string): Promise<void> {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
    `user_permission_email:${email.trim().toLowerCase()}`,
  ]);
}

/**
 * Record a freshly inserted user_permission row: one `granted` entry holding
 * every tracked field. Call on the same client, after the INSERT.
 */
export async function recordPermissionGranted(
  client: PoolClient,
  id: number,
  actor: HistoryActor,
  reason: string | null = null
): Promise<void> {
  const rows = await snapshot(client, "id = $1", [id], false);
  const row = rows.get(id);
  if (!row) return;
  await appendPermissionEntries(
    client,
    [{ id, action: "granted", changes: changedFields(undefined, row) }],
    actor,
    reason
  );
}
