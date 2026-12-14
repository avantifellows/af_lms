import type { Pool } from "pg";

import { fixtureIdReader } from "./fixture-ids";

// SQL helpers the seeded-School fixtures share (Test Attendance, Exam Data).
// Each fixture names itself, so a missing row says which fixture it broke.

export function fixtureSql(fixture: string) {
  /** The id of the one row `sql` answers; throws when there is none. */
  const oneId = fixtureIdReader(fixture);

  /** Inserts a `user` row and answers its id. */
  async function insertUser(
    pool: Pool,
    email: string,
    role: string,
    first: string | null,
    last: string | null,
    gender: string | null = null,
  ): Promise<number> {
    return oneId(
      pool,
      `INSERT INTO "user" (first_name, last_name, email, role, gender, inserted_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC'))
       RETURNING id`,
      [first, last, email, role, gender],
      "inserted user",
    );
  }

  return { oneId, insertUser };
}
