import { test, expect } from "@playwright/test";

import { G10_BOARD_ROWS } from "../../src/lib/__test-utils__/g10-boards";
import type { G10Board } from "../../src/lib/g10-boards";
import { getTestPool } from "../helpers/db";

test.describe("G10 Board fixture table", () => {
  test("a fresh reset holds the 43 active boards in table order", async () => {
    const pool = getTestPool();
    try {
      const { rows } = await pool.query<G10Board>(
        `SELECT code, name, board_group, sort_order, is_active, search_aliases
           FROM g10_boards
          ORDER BY sort_order`
      );

      // Typed by hand from the board table at the end of #645. Edit Student, Add
      // Student and Download List read this table directly.
      expect(rows).toEqual(G10_BOARD_ROWS);

      const groups = await pool.query<{ board_group: string; boards: number }>(
        `SELECT board_group, COUNT(*)::int AS boards
           FROM g10_boards
          WHERE is_active
          GROUP BY board_group
          ORDER BY MIN(sort_order)`
      );
      expect(groups.rows).toEqual([
        { board_group: "National", boards: 2 },
        { board_group: "State", boards: 28 },
        { board_group: "Open schooling", boards: 13 },
      ]);
    } finally {
      await pool.end();
    }
  });
});
