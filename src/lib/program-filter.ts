/**
 * Which students' rows a Performance read covers, by program (#607):
 * - a program name: only that program's rows (as before);
 * - `{ exclude }`: every row except that program's; rows with no program
 *   stay, as they show today without a program;
 * - undefined (or ""): every row.
 *
 * `{ exclude: "JNV NVS" }` is what the Performance gate sends for a caller who
 * names no program and may not read JNV NVS (`performance-program.ts`).
 */
export type ProgramFilter = string | { exclude: string } | undefined;

/**
 * The filter as a BigQuery `AND …` clause plus its params (`@program` or
 * `@excludeProgram`); empty when it keeps every row. `column` is a fixed
 * column reference from the caller, never user input.
 */
export function programFilterSql(
  filter: ProgramFilter,
  column = "student_program",
): { sql: string; params: Record<string, string> } {
  if (typeof filter === "string") {
    return filter ? { sql: `AND ${column} = @program`, params: { program: filter } } : { sql: "", params: {} };
  }
  if (filter) {
    return {
      sql: `AND (${column} IS NULL OR ${column} != @excludeProgram)`,
      params: { excludeProgram: filter.exclude },
    };
  }
  return { sql: "", params: {} };
}

/** The one program the filter keeps, or undefined when it keeps several. */
export function keptProgram(filter: ProgramFilter): string | undefined {
  return typeof filter === "string" && filter ? filter : undefined;
}

/** Whether a row of `program` passes the filter. */
export function matchesProgram(program: string | null | undefined, filter: ProgramFilter): boolean {
  if (typeof filter === "string") return !filter || program === filter;
  if (filter) return program !== filter.exclude;
  return true;
}
