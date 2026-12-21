// Which partitions of fact_student_test_results_overall hold a School's results,
// so a read by School and grade scans those instead of the whole table. The fact
// is partitioned on hashed_session_id; etl-next's fact_school_test_session lists
// the sessions each School sat, with that hash. Server-only (BigQuery).
import type { BigQuery } from "@google-cloud/bigquery";
import { CURRENT_ACADEMIC_YEAR } from "@/lib/constants";
import { matchesProgram, type ProgramFilter } from "@/lib/program-filter";
import { ttlCache } from "@/lib/ttl-cache";

const DATASET = "avantifellows.production_dbt_final";

export interface SchoolSession {
  program: string | null;
  grade: number | null;
  partition: number;
}

// One lookup serves every read of a page. A new session can show up to a minute
// after the hourly ETL has written it.
const sessionsCache = ttlCache<SchoolSession[] | null>(60 * 1000);

/**
 * The School's sessions this academic year, or null when the list may be missing
 * some: dbt rebuilds it seconds after the fact, but a manual update or a full
 * refresh of the fact can leave it behind for up to an hour. Not covered: a
 * second job writing to the fact while the list is being built (a few seconds)
 * leaves the list newer but short, until the next hourly rebuild. That did not
 * happen in the 45 days to 15 Dec 2026.
 */
async function loadSessions(client: BigQuery, udise: string): Promise<SchoolSession[] | null> {
  const [rows] = await client.query({
    query: `
      SELECT
        (SELECT MAX(IF(table_id = 'fact_school_test_session', last_modified_time, NULL))
              > MAX(IF(table_id = 'fact_student_test_results_overall', last_modified_time, NULL))
           FROM \`${DATASET}.__TABLES__\`
          WHERE table_id IN ('fact_school_test_session', 'fact_student_test_results_overall')) AS is_current,
        ARRAY(
          SELECT AS STRUCT student_program AS program, student_grade AS grade, hashed_session_id AS \`partition\`
            FROM \`${DATASET}.fact_school_test_session\`
           WHERE student_school_udise_code = @udise
             AND academic_year = '${CURRENT_ACADEMIC_YEAR}'
        ) AS sessions
    `,
    params: { udise },
  });
  const row = (rows as { is_current: boolean | null; sessions: SchoolSession[] }[])[0];
  return row?.is_current ? row.sessions : null;
}

/**
 * The School's sessions this academic year, or null when the list is behind the
 * fact or can't be read: the caller then reads the fact itself.
 */
export async function schoolSessions(client: BigQuery, udise: string): Promise<SchoolSession[] | null> {
  try {
    return await sessionsCache(udise, () => loadSessions(client, udise));
  } catch (error) {
    console.error("School session lookup failed; reading the whole results table:", error);
    return null;
  }
}

/**
 * An `AND …` clause (with its params) that narrows a read of the overall fact to
 * the School's partitions. It only narrows what is scanned: partitions are shared
 * between sessions, so the read keeps its own School, year, grade and program
 * filters. The clause is empty, and the read scans the whole table as it would
 * without this, when the session list is behind the fact or can't be read.
 */
export async function schoolPartitionSql(
  client: BigQuery,
  udise: string,
  scope: { grade?: number; program?: ProgramFilter } = {},
): Promise<{ sql: string; params: { partitions?: number[] } }> {
  const sessions = await schoolSessions(client, udise);
  if (!sessions) return { sql: "", params: {} };
  const partitions = new Set(
    sessions
      .filter((s) => (scope.grade == null || Number(s.grade) === scope.grade) && matchesProgram(s.program, scope.program))
      .map((s) => Number(s.partition)),
  );
  // BigQuery can't infer the type of an empty array param.
  if (partitions.size === 0) return { sql: "AND FALSE", params: {} };
  return { sql: "AND hashed_session_id IN UNNEST(@partitions)", params: { partitions: [...partitions] } };
}
