import { query } from "@/lib/db";
import type { G10Board } from "@/lib/g10-boards";

/**
 * Every G10 Board in table order, the deactivated ones included, because a
 * Student may still have one stored (#645). db-service owns the table; LMS only
 * reads it. Server-only: everything else about boards is in `g10-boards.ts`.
 */
export async function getG10Boards(): Promise<G10Board[]> {
  return query<G10Board>(
    `SELECT code, name, board_group, sort_order, is_active, search_aliases
     FROM g10_boards
     ORDER BY sort_order`,
  );
}
