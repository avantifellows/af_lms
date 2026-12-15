import type { BigQuery } from "@google-cloud/bigquery";
import { beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.fn();
const client = { query } as unknown as BigQuery;

const SESSIONS = [
  { program: "JNV CoE", grade: 11, partition: 7 },
  { program: "JNV CoE", grade: 12, partition: 8 },
  { program: "JNV NVS", grade: 12, partition: 9 },
  { program: null, grade: 12, partition: 10 },
  // Two sessions can share a partition.
  { program: "JNV CoE", grade: 12, partition: 8 },
];
const answer = (is_current: boolean | null, sessions = SESSIONS) => query.mockResolvedValue([[{ is_current, sessions }]]);

let schoolPartitionSql: typeof import("./school-partitions").schoolPartitionSql;

beforeEach(async () => {
  vi.restoreAllMocks();
  query.mockReset();
  // The cache lives in the module: a fresh copy per test.
  vi.resetModules();
  ({ schoolPartitionSql } = await import("./school-partitions"));
});

describe("schoolPartitionSql", () => {
  it.each([
    ["the whole School", {}, [7, 8, 9, 10]],
    ["a grade", { grade: 12 }, [8, 9, 10]],
    ["a grade and program", { grade: 12, program: "JNV CoE" }, [8]],
    // A row with no program stays, as in programFilterSql.
    ["a program left out", { grade: 12, program: { exclude: "JNV NVS" } }, [8, 10]],
  ])("names the partitions of %s", async (_name, scope, partitions) => {
    answer(true);
    await expect(schoolPartitionSql(client, "1122", scope)).resolves.toEqual({
      sql: "AND hashed_session_id IN UNNEST(@partitions)",
      params: { partitions },
    });
    expect(query.mock.calls[0][0].params).toEqual({ udise: "1122" });
  });

  it("matches nothing when the School has no session in scope", async () => {
    answer(true);
    await expect(schoolPartitionSql(client, "1122", { grade: 13 })).resolves.toEqual({ sql: "AND FALSE", params: {} });
  });

  // Never hide a test: without a list known to be complete, read everything.
  it.each([false, null])("does not narrow the read when the session list is not current (%s)", async (current) => {
    answer(current);
    await expect(schoolPartitionSql(client, "1122", { grade: 12 })).resolves.toEqual({ sql: "", params: {} });
  });

  it("does not narrow the read when the lookup fails, and tries again next time", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    query.mockRejectedValueOnce(new Error("BQ down"));
    await expect(schoolPartitionSql(client, "1122")).resolves.toEqual({ sql: "", params: {} });
    answer(true);
    await expect(schoolPartitionSql(client, "1122")).resolves.toMatchObject({ params: { partitions: [7, 8, 9, 10] } });
  });

  it("looks a School up once for a page's reads, and each School apart", async () => {
    answer(true);
    await Promise.all([schoolPartitionSql(client, "1122", { grade: 11 }), schoolPartitionSql(client, "1122", { grade: 12 })]);
    expect(query).toHaveBeenCalledTimes(1);
    await schoolPartitionSql(client, "3344");
    expect(query).toHaveBeenCalledTimes(2);
  });

  it("counts the list as current only when it was written after the results", async () => {
    answer(true);
    await schoolPartitionSql(client, "1122");
    const sql = query.mock.calls[0][0].query.replace(/\s+/g, " ");
    expect(sql).toContain(
      "MAX(IF(table_id = 'fact_school_test_session', last_modified_time, NULL)) > MAX(IF(table_id = 'fact_student_test_results_overall', last_modified_time, NULL))",
    );
  });
});
