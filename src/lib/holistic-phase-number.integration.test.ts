// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  holisticPhaseNumberSql,
  withHolisticPhaseNumbers,
  type HolisticPhaseState,
} from "./holistic-phase-number";

// Runs the SQL form of the Phase number rule on real Postgres and compares it with
// the JS form. Opt in with a migrated, disposable local DB. It can be empty: the test
// inserts its own Program and any missing Grade row, and rolls everything back.
// HOLISTIC_PHASE_NUMBER_TEST_DATABASE=dbservice_test_lms614 DATABASE_HOST=localhost \
// DATABASE_USER=postgres DATABASE_PASSWORD=postgres \
// npx vitest run src/lib/holistic-phase-number.integration.test.ts
const database =
  process.env.HOLISTIC_PHASE_NUMBER_TEST_DATABASE ?? process.env.HOLISTIC_NOTES_TEST_DATABASE;
let db: typeof import("./db");

class RollBack extends Error {}

describe.skipIf(!database)("Holistic Phase number SQL against disposable Postgres", () => {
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
  }, 20000);

  afterAll(async () => {
    if (!db) return;
    await db.default.end();
    delete (globalThis as { pool?: unknown }).pool;
  });

  it("numbers a Plan that mixes Grades the same way as the JS rule", async () => {
    // Plan order: Grade 12, 11, 11, 12, 11, 12, with gaps between positions.
    const planned = [[12, 1], [11, 2], [11, 3], [12, 5], [11, 8], [12, 9]];
    let rows: Array<{ grade: 11 | 12; position: number; state: HolisticPhaseState; number: number }> = [];

    await db.withTransaction(async (client) => {
      const product = await client.query<{ id: string }>(
        "INSERT INTO product (name, inserted_at, updated_at) VALUES ('Issue 516 synthetic', now(), now()) RETURNING id"
      );
      const program = await client.query<{ id: string }>(
        `INSERT INTO program (name, product_id, inserted_at, updated_at)
         VALUES ('Issue 516 synthetic', $1, now(), now()) RETURNING id`,
        [product.rows[0].id]
      );
      await client.query(
        `INSERT INTO grade (number, inserted_at, updated_at)
         SELECT needed.number, now(), now() FROM (VALUES (11), (12)) AS needed(number)
         WHERE NOT EXISTS (SELECT 1 FROM grade WHERE grade.number = needed.number)`
      );
      const plan = await client.query<{ id: string }>(
        `INSERT INTO holistic_mentorship_phase_plans (program_id, academic_year, inserted_at, updated_at)
         VALUES ($1, '1990-1991', now(), now()) RETURNING id`,
        [program.rows[0].id]
      );
      for (const [grade, position] of planned) {
        // MIN(id): some disposable databases hold several rows for one Grade number.
        await client.query(
          `INSERT INTO holistic_mentorship_phases
             (phase_plan_id, grade_id, title, position, state, guidance_markdown, revision, inserted_at, updated_at)
           SELECT $1, MIN(grade.id), 'Issue 516 integration', $3, 'locked', '', 1, now(), now()
           FROM grade WHERE grade.number = $2`,
          [plan.rows[0].id, grade, position]
        );
      }
      const numbered = await client.query<{
        grade: number; position: number; state: HolisticPhaseState; number: number;
      }>(
        `SELECT phase_grade.number AS grade, phase.position, phase.state,
                ${holisticPhaseNumberSql("phase", "phase_grade.number")} AS number
         FROM holistic_mentorship_phases phase
         JOIN grade phase_grade ON phase_grade.id = phase.grade_id
         WHERE phase.phase_plan_id = $1
         ORDER BY phase.position`,
        [plan.rows[0].id]
      );
      rows = numbered.rows.map((row) => ({ ...row, grade: row.grade as 11 | 12 }));
      throw new RollBack();
    }).catch((error) => {
      if (!(error instanceof RollBack)) throw error;
    });

    expect(rows.map(({ grade, number }) => [grade, number])).toEqual([
      [12, 4], [11, 1], [11, 2], [12, 5], [11, 3], [12, 6],
    ]);
    expect(rows.map(({ number }) => number)).toEqual(
      withHolisticPhaseNumbers(rows.map(({ grade, position, state }) => ({ grade, position, state }))).map(({ number }) => number)
    );
  });

  it("numbers archived and replacement_draft rows identically in SQL and JS (#614)", async () => {
    // Both worked examples from issue #614: the 8-row chained replacement Plan
    // (positions 1..8) and replacing the first Phase of a Grade.
    const planned: Array<{ grade: 11 | 12; position: number; state: HolisticPhaseState; replacesIndex?: number }> = [
      { grade: 11, position: 1, state: "open" },
      { grade: 12, position: 2, state: "open" },
      { grade: 12, position: 3, state: "archived" },
      { grade: 12, position: 4, state: "archived", replacesIndex: 2 },
      { grade: 12, position: 5, state: "open", replacesIndex: 3 },
      { grade: 12, position: 6, state: "replacement_draft", replacesIndex: 4 },
      { grade: 11, position: 7, state: "open" },
      { grade: 12, position: 8, state: "locked" },
    ];
    let rows: Array<{ grade: 11 | 12; position: number; state: HolisticPhaseState; number: number }> = [];
    let firstReplacedRows: Array<{ grade: 11 | 12; position: number; state: HolisticPhaseState; number: number }> = [];

    await db.withTransaction(async (client) => {
      const product = await client.query<{ id: string }>(
        "INSERT INTO product (name, inserted_at, updated_at) VALUES ('Issue 614 synthetic', now(), now()) RETURNING id"
      );
      const program = await client.query<{ id: string }>(
        `INSERT INTO program (name, product_id, inserted_at, updated_at)
         VALUES ('Issue 614 synthetic', $1, now(), now()) RETURNING id`,
        [product.rows[0].id]
      );
      await client.query(
        `INSERT INTO grade (number, inserted_at, updated_at)
         SELECT needed.number, now(), now() FROM (VALUES (11), (12)) AS needed(number)
         WHERE NOT EXISTS (SELECT 1 FROM grade WHERE grade.number = needed.number)`
      );
      const plan = await client.query<{ id: string }>(
        `INSERT INTO holistic_mentorship_phase_plans (program_id, academic_year, inserted_at, updated_at)
         VALUES ($1, '1991-1992', now(), now()) RETURNING id`,
        [program.rows[0].id]
      );
      const insertedIds: string[] = [];
      for (const item of planned) {
        const replacesId = item.replacesIndex !== undefined ? insertedIds[item.replacesIndex] : null;
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO holistic_mentorship_phases
             (phase_plan_id, grade_id, title, position, state, replaces_phase_id,
              guidance_markdown, revision, inserted_at, updated_at)
           SELECT $1, MIN(grade.id), 'Issue 614 integration', $3, $4, $5, '', 1, now(), now()
           FROM grade WHERE grade.number = $2
           RETURNING id`,
          [plan.rows[0].id, item.grade, item.position, item.state, replacesId]
        );
        insertedIds.push(inserted.rows[0].id);
      }
      const numbered = await client.query<{
        grade: number; position: number; state: HolisticPhaseState; number: number;
      }>(
        `SELECT phase_grade.number AS grade, phase.position, phase.state,
                ${holisticPhaseNumberSql("phase", "phase_grade.number")} AS number
         FROM holistic_mentorship_phases phase
         JOIN grade phase_grade ON phase_grade.id = phase.grade_id
         WHERE phase.phase_plan_id = $1
         ORDER BY phase.position`,
        [plan.rows[0].id]
      );
      rows = numbered.rows.map((row) => ({ ...row, grade: row.grade as 11 | 12 }));

      // Second worked example: replacing the first Phase of Grade 12.
      const firstPlan = await client.query<{ id: string }>(
        `INSERT INTO holistic_mentorship_phase_plans (program_id, academic_year, inserted_at, updated_at)
         VALUES ($1, '1992-1993', now(), now()) RETURNING id`,
        [program.rows[0].id]
      );
      const firstA = await client.query<{ id: string }>(
        `INSERT INTO holistic_mentorship_phases
           (phase_plan_id, grade_id, title, position, state, guidance_markdown, revision, inserted_at, updated_at)
         SELECT $1, MIN(grade.id), 'G12 A', 1, 'archived', '', 1, now(), now()
         FROM grade WHERE grade.number = 12 RETURNING id`,
        [firstPlan.rows[0].id]
      );
      await client.query(
        `INSERT INTO holistic_mentorship_phases
           (phase_plan_id, grade_id, title, position, state, replaces_phase_id,
            guidance_markdown, revision, inserted_at, updated_at)
         SELECT $1, MIN(grade.id), 'G12 B', 2, 'open', $2, '', 1, now(), now()
         FROM grade WHERE grade.number = 12`,
        [firstPlan.rows[0].id, firstA.rows[0].id]
      );
      const numberedFirst = await client.query<{
        grade: number; position: number; state: HolisticPhaseState; number: number;
      }>(
        `SELECT phase_grade.number AS grade, phase.position, phase.state,
                ${holisticPhaseNumberSql("phase", "phase_grade.number")} AS number
         FROM holistic_mentorship_phases phase
         JOIN grade phase_grade ON phase_grade.id = phase.grade_id
         WHERE phase.phase_plan_id = $1
         ORDER BY phase.position`,
        [firstPlan.rows[0].id]
      );
      firstReplacedRows = numberedFirst.rows.map((row) => ({ ...row, grade: row.grade as 11 | 12 }));
      throw new RollBack();
    }).catch((error) => {
      if (!(error instanceof RollBack)) throw error;
    });

    expect(rows.map(({ state, number }) => [state, number])).toEqual([
      ["open", 1],
      ["open", 4],
      ["archived", 5],
      ["archived", 5],
      ["open", 5],
      ["replacement_draft", 5],
      ["open", 2],
      ["locked", 6],
    ]);
    expect(rows.map(({ number }) => number)).toEqual(
      withHolisticPhaseNumbers(rows).map(({ number }) => number)
    );
    expect(firstReplacedRows.map(({ state, number }) => [state, number])).toEqual([
      ["archived", 4],
      ["open", 4],
    ]);
    expect(firstReplacedRows.map(({ number }) => number)).toEqual(
      withHolisticPhaseNumbers(firstReplacedRows).map(({ number }) => number)
    );
  });
});
