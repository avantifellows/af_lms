// Server-only. Which part of the LMS an `ai_test_insight_requests` row belongs
// to. The physical-centre tab and Blended Learning share the table and never
// show each other's requests, so every read of it names its source.
export type InsightRequestSource = "ai_test_insights" | "blended_learning";

/**
 * A request row's source in SQL. Read through the row's JSON so it also works,
 * as `ai_test_insights`, on a database without the `source` column yet.
 */
export function insightRequestSourceSql(alias: string): string {
  return `COALESCE(to_jsonb(${alias})->>'source', 'ai_test_insights')`;
}

/** SQL that keeps only the physical-centre tab's own requests. */
export function physicalCentreRequestSql(alias: string): string {
  return `${insightRequestSourceSql(alias)} = 'ai_test_insights'`;
}
