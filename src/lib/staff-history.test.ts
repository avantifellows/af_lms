import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PoolClient } from "pg";

import {
  appendSeatHistory,
  historyActor,
  lockPermissionEmail,
  parseEffectiveOn,
  personCentreDateConflict,
  recordPermissionGranted,
  seatDateConflict,
  withPermissionHistory,
} from "./staff-history";

const ACTOR = { by: "admin@avantifellows.org", source: "lms_ui" as const };

const mockClientQuery = vi.fn();
const client = { query: mockClientQuery } as unknown as PoolClient;

beforeEach(() => {
  mockClientQuery.mockReset();
  mockClientQuery.mockResolvedValue({ rows: [] });
});

function historyCalls() {
  return mockClientQuery.mock.calls.filter(([sql]) => String(sql).includes("SET history = history ||"));
}

describe("historyActor", () => {
  it("lower-cases and trims the email, and falls back to system", () => {
    expect(historyActor(" Admin@AvantiFellows.org ")).toEqual(ACTOR);
    expect(historyActor(null)).toEqual({ by: "system", source: "lms_ui" });
    expect(historyActor("x@y.org", "org_sync")).toEqual({ by: "x@y.org", source: "org_sync" });
  });
});

describe("parseEffectiveOn", () => {
  it("treats absent or blank as today (null)", () => {
    expect(parseEffectiveOn(undefined)).toEqual({ ok: true, value: null });
    expect(parseEffectiveOn(null)).toEqual({ ok: true, value: null });
    expect(parseEffectiveOn("")).toEqual({ ok: true, value: null });
  });

  it("accepts a real YYYY-MM-DD date", () => {
    expect(parseEffectiveOn("2026-02-28")).toEqual({ ok: true, value: "2026-02-28" });
  });

  it("rejects dates before 2015 or after today (IST)", () => {
    vi.useFakeTimers();
    // 20:00 UTC on 7 Dec is already 8 Dec in India.
    vi.setSystemTime(new Date("2026-12-07T20:00:00Z"));
    try {
      expect(parseEffectiveOn("0001-01-01").ok).toBe(false);
      expect(parseEffectiveOn("2015-01-01").ok).toBe(true);
      expect(parseEffectiveOn("2026-12-08")).toEqual({ ok: true, value: "2026-12-08" });
      expect(parseEffectiveOn("2026-12-09")).toEqual({ ok: false, error: "Effective date can't be in the future" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects other formats and impossible dates", () => {
    expect(parseEffectiveOn("28/02/2026").ok).toBe(false);
    expect(parseEffectiveOn("2026-02-30").ok).toBe(false);
    expect(parseEffectiveOn(20260228).ok).toBe(false);
  });
});

describe("appendSeatHistory", () => {
  it("appends one entry to the given seats, defaulting effective_on to today IST in SQL", async () => {
    await appendSeatHistory(client, [44, 45], { action: "vacated", userId: 70 }, ACTOR);
    const [sql, params] = mockClientQuery.mock.calls[0];
    expect(sql).toContain("UPDATE centre_positions");
    expect(sql).toContain("'role', role");
    expect(sql).toContain("'hr_code', hr_code");
    expect(sql).toContain("COALESCE($6::date, (clock_timestamp() AT TIME ZONE 'Asia/Kolkata')::date)");
    expect(params).toEqual([[44, 45], "admin@avantifellows.org", "lms_ui", "vacated", 70, null, null]);
  });

  it("can record no earlier than the seat's last entry, for writes with no date check", async () => {
    await appendSeatHistory(client, [44], { action: "deleted", userId: 70, notBeforeLast: true }, ACTOR);
    expect(mockClientQuery.mock.calls[0][0]).toContain(
      "GREATEST(COALESCE($6::date, (clock_timestamp() AT TIME ZONE 'Asia/Kolkata')::date), (history->-1->>'effective_on')::date)"
    );
  });

  it("does nothing for an empty seat list", async () => {
    await appendSeatHistory(client, [], { action: "vacated", userId: 70 }, ACTOR);
    expect(mockClientQuery).not.toHaveBeenCalled();
  });
});

describe("seatDateConflict", () => {
  it("returns the seat's last recorded date when the new date is earlier", async () => {
    const run = vi.fn(async () => [{ last: "2026-12-01" }]);
    expect(await seatDateConflict(run, { seatId: 44 }, "2026-11-01")).toBe("2026-12-01");
    const [sql, params] = run.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toContain("history->-1->>'effective_on'");
    expect(sql).toContain("WHERE id = $1 AND deleted_at IS NULL");
    expect(params).toEqual([44, "2026-11-01"]);
  });

  it("checks all of a person's seats, and passes when nothing is later", async () => {
    const run = vi.fn(async () => [{ last: null }]);
    expect(await seatDateConflict(run, { userId: 70 }, null)).toBeNull();
    const [sql, params] = run.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toContain("WHERE user_id = $1");
    expect(params).toEqual([70, null]);
  });
});

describe("personCentreDateConflict", () => {
  it("compares with the person's entries on every seat row at the centre", async () => {
    const run = vi.fn(async () => [{ last: "2026-11-30" }]);
    expect(await personCentreDateConflict(run, { userId: 70, centreId: 8 }, "2026-11-20")).toBe("2026-11-30");
    const [sql, params] = run.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toContain("jsonb_array_elements(cp.history)");
    expect(sql).toContain("cp.centre_id = $1 AND (entry->>'user_id')::bigint = $2");
    expect(sql).not.toContain("deleted_at");
    expect(params).toEqual([8, 70, "2026-11-20"]);
  });
});

describe("lockPermissionEmail", () => {
  it("takes one transaction lock per person, whatever the email's case", async () => {
    await lockPermissionEmail(client, " Re@X.org ");
    expect(mockClientQuery).toHaveBeenCalledWith(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
      ["user_permission_email:re@x.org"]
    );
  });
});

describe("withPermissionHistory", () => {
  function snapshots(before: object[], after: object[]) {
    let call = 0;
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (!sql.startsWith("SELECT id, email")) return { rows: [], rowCount: 1 };
      call += 1;
      return { rows: call === 1 ? before : after };
    });
  }

  it("locks the selected rows, runs the write, and records only the changed fields", async () => {
    snapshots(
      [{ id: 5, role: "teacher", program_ids: [1], full_name: "A" }],
      [{ id: 5, role: "program_manager", program_ids: [1], full_name: "A" }]
    );
    const write = vi.fn(async () => "done");
    expect(await withPermissionHistory(client, { userId: 70, liveOnly: true }, ACTOR, write, "role derived from seats")).toBe("done");
    expect(write).toHaveBeenCalledOnce();
    const [lockSql, lockParams] = mockClientQuery.mock.calls[0];
    expect(lockSql).toContain("WHERE user_id = $1 AND revoked_at IS NULL FOR UPDATE");
    expect(lockParams).toEqual([70]);
    const [, params] = historyCalls()[0];
    expect(params).toEqual([5, "admin@avantifellows.org", "lms_ui", "updated", '{"role":"program_manager"}', "role derived from seats"]);
  });

  it("writes no entry when nothing changed", async () => {
    snapshots([{ id: 5, role: "teacher" }], [{ id: 5, role: "teacher" }]);
    await withPermissionHistory(client, { ids: [5] }, ACTOR, async () => undefined);
    expect(historyCalls()).toHaveLength(0);
  });

  it("names a revoke and a re-grant from revoked_at", async () => {
    snapshots([{ id: 5, revoked_at: null }], [{ id: 5, revoked_at: new Date("2026-12-07T10:00:00Z") }]);
    await withPermissionHistory(client, { ids: [5] }, ACTOR, async () => undefined);
    expect(historyCalls()[0][1].slice(3, 5)).toEqual(["revoked", '{"revoked_at":"2026-12-07T10:00:00.000Z"}']);

    mockClientQuery.mockReset();
    snapshots([{ id: 5, revoked_at: new Date("2026-12-07T10:00:00Z") }], [{ id: 5, revoked_at: null }]);
    await withPermissionHistory(client, { ids: [5] }, ACTOR, async () => undefined);
    expect(historyCalls()[0][1].slice(3, 5)).toEqual(["regranted", '{"revoked_at":null}']);
  });

  it("skips the after-snapshot when no row matched", async () => {
    snapshots([], []);
    await withPermissionHistory(client, { userId: 70 }, ACTOR, async () => undefined);
    expect(mockClientQuery).toHaveBeenCalledTimes(1);
  });
});

describe("recordPermissionGranted", () => {
  it("records every tracked field of the new row", async () => {
    mockClientQuery.mockImplementation(async (sql: string) =>
      sql.startsWith("SELECT id, email")
        ? { rows: [{ id: 31, email: "new@x.org", level: 1, role: "teacher", school_codes: null, regions: null, program_ids: [2], read_only: false, full_name: "New", user_id: "700", revoked_at: null }] }
        : { rows: [] }
    );
    await recordPermissionGranted(client, 31, ACTOR, "added in Staff Management");
    const [, params] = historyCalls()[0];
    expect(params.slice(0, 4)).toEqual([31, "admin@avantifellows.org", "lms_ui", "granted"]);
    expect(JSON.parse(params[4])).toEqual({
      email: "new@x.org", level: 1, role: "teacher", school_codes: null, regions: null,
      program_ids: [2], read_only: false, full_name: "New", user_id: 700, revoked_at: null,
    });
    expect(params[5]).toBe("added in Staff Management");
  });
});
