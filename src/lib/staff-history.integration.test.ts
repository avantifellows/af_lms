// @vitest-environment node
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// The staff history helpers against real Postgres: the jsonb appends, the
// `history->-1` date checks, the IST default and the CHECK constraint, none of
// which the mocked unit tests run. Opt in with a migrated, disposable local DB
// that includes db-service #908. Synthetic rows remain; drop the DB to remove
// them.
// STAFF_HISTORY_TEST_DATABASE=dbservice_test_lms_history DATABASE_HOST=localhost \
// DATABASE_USER=postgres DATABASE_PASSWORD=postgres \
// npx vitest run src/lib/staff-history.integration.test.ts
const database = process.env.STAFF_HISTORY_TEST_DATABASE;
const runId = randomUUID();
const ACTOR = { by: "admin@example.test", source: "lms_ui" as const };

let db: typeof import("./db");
let history: typeof import("./staff-history");
let centreId: number;
let userId: number;

async function insertId(client: PoolClient, sql: string, params: unknown[] = []) {
  const result = await client.query<{ id: string | number }>(sql, params);
  return Number(result.rows[0].id);
}

function run(sql: string, params: unknown[]) {
  return db.query<{ last: string | null }>(sql, params);
}

async function seatHistory(seatId: number) {
  const [row] = await db.query<{ history: Record<string, unknown>[] }>(
    "SELECT history FROM centre_positions WHERE id = $1",
    [seatId]
  );
  return row.history;
}

async function newSeat(client: PoolClient, occupant: number | null, role = "pm") {
  return insertId(
    client,
    `INSERT INTO centre_positions (centre_id, role, user_id, inserted_at, updated_at)
     VALUES ($1, $2, $3, now(), now()) RETURNING id`,
    [centreId, role, occupant]
  );
}

describe.skipIf(!database)("staff history against disposable Postgres (#619)", () => {
  beforeAll(async () => {
    const host = process.env.DATABASE_HOST || "localhost";
    if (!database || !/^dbservice_test_[a-z0-9_]+$/.test(database)
      || !["localhost", "127.0.0.1"].includes(host)) {
      throw new Error("Integration tests require a localhost/127.0.0.1 host and dbservice_test_ database name");
    }
    if ((globalThis as { pool?: unknown }).pool) {
      throw new Error("Integration tests must start before the database singleton is initialized");
    }
    process.env.DATABASE_HOST = host;
    process.env.DATABASE_NAME = database;
    process.env.DATABASE_SSL = "false";
    db = await import("./db");
    history = await import("./staff-history");
    const [connection] = await db.query<{ name: string }>("SELECT current_database() AS name");
    expect(connection.name).toBe(database);
    await db.query("SELECT history, updated_by FROM centre_positions LIMIT 0");

    await db.withTransaction(async (client) => {
      centreId = await insertId(client,
        "INSERT INTO centres (name, inserted_at, updated_at) VALUES ($1, now(), now()) RETURNING id",
        [`History ${runId}`]);
      userId = await insertId(client,
        `INSERT INTO "user" (first_name, email, inserted_at, updated_at)
         VALUES ('History', $1, now(), now()) RETURNING id`, [`history-${runId}@example.test`]);
    });
  }, 20000);

  afterAll(async () => {
    if (!db) return;
    await db.default.end();
    delete (globalThis as { pool?: unknown }).pool;
  });

  it("appends a seat entry with the row's role, today's IST date by default, and updated_by", async () => {
    const seatId = await db.withTransaction(async (client) => {
      const id = await newSeat(client, userId, "spm");
      await history.appendSeatHistory(client, [id], { action: "assigned", userId }, ACTOR);
      await history.appendSeatHistory(client, [id], { action: "vacated", userId, effectiveOn: "2026-11-30", reason: "exit" }, ACTOR);
      return id;
    });
    const [{ today }] = await db.query<{ today: string }>(
      "SELECT to_char((now() AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS today");
    const entries = await seatHistory(seatId);
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      action: "assigned", by: ACTOR.by, source: "lms_ui", user_id: userId, role: "spm", effective_on: today,
    });
    expect(entries[1]).toMatchObject({ action: "vacated", effective_on: "2026-11-30", reason: "exit" });
    const [row] = await db.query<{ updated_by: string }>(
      "SELECT updated_by FROM centre_positions WHERE id = $1", [seatId]);
    expect(row.updated_by).toBe(ACTOR.by);
  });

  it("refuses a date before the seat's last change, but not after a backfilled (undated) entry", async () => {
    const [dated, backfilled] = await db.withTransaction(async (client) => {
      const a = await newSeat(client, userId);
      await history.appendSeatHistory(client, [a], { action: "assigned", userId, effectiveOn: "2026-11-10" }, ACTOR);
      const b = await newSeat(client, userId, "apm");
      await client.query(
        `UPDATE centre_positions SET history = jsonb_build_array(jsonb_build_object(
           'action', 'assigned', 'user_id', user_id, 'effective_on', NULL, 'reason', 'backfill'))
         WHERE id = $1`, [b]);
      return [a, b];
    });
    expect(await history.seatDateConflict(run, { seatId: dated }, "2026-11-01")).toBe("2026-11-10");
    expect(await history.seatDateConflict(run, { seatId: dated }, "2026-11-10")).toBeNull();
    expect(await history.seatDateConflict(run, { seatId: backfilled }, "2020-01-01")).toBeNull();
  });

  it("finds a person's earlier stint at the centre on a deleted seat row", async () => {
    const person = await db.withTransaction(async (client) => {
      const id = await insertId(client,
        `INSERT INTO "user" (first_name, email, inserted_at, updated_at)
         VALUES ('Returning', $1, now(), now()) RETURNING id`, [`back-${runId}@example.test`]);
      const seat = await newSeat(client, id);
      await history.appendSeatHistory(client, [seat], { action: "assigned", userId: id, effectiveOn: "2026-11-01" }, ACTOR);
      await client.query(
        "UPDATE centre_positions SET user_id = NULL, deleted_at = now() WHERE id = $1", [seat]);
      await history.appendSeatHistory(client, [seat], { action: "deleted", userId: id, effectiveOn: "2026-11-30" }, ACTOR);
      return id;
    });
    expect(await history.personCentreDateConflict(run, { userId: person, centreId }, "2026-11-20")).toBe("2026-11-30");
    expect(await history.personCentreDateConflict(run, { userId: person, centreId }, "2026-11-30")).toBeNull();
    expect(await history.personCentreDateConflict(run, { userId: userId + 100000, centreId }, "2020-01-01")).toBeNull();
  });

  it("records no earlier than the seat's last entry when asked to", async () => {
    const seatId = await db.withTransaction(async (client) => {
      const id = await newSeat(client, userId, "ph");
      await client.query(
        `UPDATE centre_positions SET history = jsonb_build_array(jsonb_build_object(
           'action', 'assigned', 'user_id', user_id, 'effective_on', '2099-01-01'))
         WHERE id = $1`, [id]);
      await history.appendSeatHistory(client, [id], { action: "deleted", userId, notBeforeLast: true }, ACTOR);
      return id;
    });
    const entries = await seatHistory(seatId);
    expect(entries[1]).toMatchObject({ action: "deleted", effective_on: "2099-01-01" });
  });

  it("records only changed access fields, and names a revoke and a re-grant", async () => {
    const id = await db.withTransaction(async (client) => {
      const permissionId = await insertId(client,
        `INSERT INTO user_permission (email, level, role, program_ids, inserted_at, updated_at)
         VALUES ($1, 1, 'teacher', '{1}', now(), now()) RETURNING id`, [`perm-${runId}@example.test`]);
      await history.recordPermissionGranted(client, permissionId, ACTOR, "added");
      await history.withPermissionHistory(client, { ids: [permissionId] }, ACTOR, () =>
        client.query("UPDATE user_permission SET role = 'program_manager' WHERE id = $1", [permissionId]));
      await history.withPermissionHistory(client, { ids: [permissionId] }, ACTOR, () =>
        client.query("UPDATE user_permission SET role = role WHERE id = $1", [permissionId]));
      await history.withPermissionHistory(client, { ids: [permissionId] }, ACTOR, () =>
        client.query("UPDATE user_permission SET revoked_at = now() WHERE id = $1", [permissionId]));
      await history.withPermissionHistory(client, { ids: [permissionId] }, ACTOR, () =>
        client.query("UPDATE user_permission SET revoked_at = NULL WHERE id = $1", [permissionId]));
      return permissionId;
    });
    const [row] = await db.query<{ history: { action: string; changes: Record<string, unknown> }[] }>(
      "SELECT history FROM user_permission WHERE id = $1", [id]);
    expect(row.history.map((entry) => entry.action)).toEqual(["granted", "updated", "revoked", "regranted"]);
    expect(row.history[1].changes).toEqual({ role: "program_manager" });
    expect(row.history[3].changes).toEqual({ revoked_at: null });
  });

  it("holds one email lock per person, whatever the case", async () => {
    await db.withTransaction(async (client) => {
      await history.lockPermissionEmail(client, `Lock-${runId}@Example.test`);
      const [other] = await db.query<{ got: boolean }>(
        "SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS got",
        [`user_permission_email:lock-${runId}@example.test`]);
      expect(other.got).toBe(false);
    });
  });

  it("refuses a history that isn't an array", async () => {
    await expect(
      db.query("UPDATE centre_positions SET history = '{}'::jsonb WHERE centre_id = $1", [centreId])
    ).rejects.toThrow(/centre_positions_history_is_array/);
  });
});
