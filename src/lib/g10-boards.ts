// The G10 Board list for JNV NVS (#645): searching it, grouping it and writing
// a board's name. No server-only imports, so client components can use it; the
// rows come from `getG10Boards` in `g10-boards-read.ts`.

/** A row of `g10_boards`, which db-service owns. */
export interface G10Board {
  /** The short form, which is what a Student's record stores. */
  code: string;
  name: string;
  board_group: "National" | "State" | "Open schooling";
  sort_order: number;
  /** An inactive board still names a stored code but is no longer offered. */
  is_active: boolean;
  /** Older short forms people still know the board by. */
  search_aliases: string[];
}

/** The short forms that can be picked: the codes of the active boards. */
export function activeBoardCodes(boards: readonly G10Board[]): string[] {
  return boards.filter((board) => board.is_active).map(({ code }) => code);
}

const GROUP_HEADINGS: ReadonlyArray<[G10Board["board_group"], string]> = [
  ["National", "National boards"],
  ["State", "State boards"],
  ["Open schooling", "Open schooling boards"],
];

/** "Full name (SHORT)", or the name once for a board with no short form. */
export function g10BoardLabel({ code, name }: Pick<G10Board, "code" | "name">): string {
  return code === name ? name : `${name} (${code})`;
}

/**
 * The boards every typed word is found in: in the full name, the short form or
 * an older short form, ignoring case. All of them when nothing is typed.
 */
export function searchG10Boards(boards: readonly G10Board[], text: string): G10Board[] {
  // Parentheses separate words too, so a board is found by its own label.
  const words = text.toLowerCase().split(/[\s()]+/).filter(Boolean);
  return boards.filter(({ code, name, search_aliases }) => {
    const searched = [name, code, ...search_aliases].join(" ").toLowerCase();
    return words.every((word) => searched.includes(word));
  });
}

/** The boards under their headings, in the order given; no empty headings. */
export function groupG10Boards(
  boards: readonly G10Board[],
): Array<{ heading: string; boards: G10Board[] }> {
  return GROUP_HEADINGS.map(([group, heading]) => ({
    heading,
    boards: boards.filter(({ board_group }) => board_group === group),
  })).filter((group) => group.boards.length > 0);
}
