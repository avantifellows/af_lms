import { beforeEach, describe, expect, it, vi } from "vitest";

// MCP's program guard (#553): a program-scoped view may only be asked for a
// program the caller's own grades view lists. Teachers, Program Managers and
// program admins no longer get JNV NVS there, so the guard refuses it for
// them. Proven through the real grades route, gate and permission layer:
// only the NextAuth session, the Postgres `query()` boundary and the BigQuery
// client are stubbed.
const { mockQuery, mockBigQuery } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockBigQuery: vi.fn(),
}));
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/db", () => ({ query: mockQuery }));
vi.mock("@google-cloud/bigquery", () => ({
  BigQuery: class {
    query = mockBigQuery;
  },
}));

import { runAsMcpCaller } from "@/lib/session";
import { matchView, programGuard } from "./views";

const email = "caller@avantifellows.org";
const UDISE = "JNV002";

let role: string;
let warehousePrograms: string[];

beforeEach(() => {
  vi.resetAllMocks();
  mockQuery.mockImplementation(async (sql: string) => {
    if (sql.includes("FROM user_permission")) {
      const pmu = role.startsWith("pmu_");
      return [
        {
          email,
          level: role === "admin" ? 3 : 1,
          role,
          school_codes: role === "admin" ? null : [UDISE],
          regions: null,
          program_ids: pmu ? [64] : [1, 2, 64],
          read_only: false,
          user_id: 777,
        },
      ];
    }
    if (sql.includes("FROM school WHERE")) {
      return [{ id: "2", code: UDISE, name: "JNV Mixed", region: "South", af_school_category: "JNV" }];
    }
    return [];
  });
  mockBigQuery.mockImplementation(async ({ query }: { query: string }) => {
    if (query.includes("DISTINCT student_program")) {
      return [warehousePrograms.map((student_program) => ({ student_program }))];
    }
    return [[{ student_grade: 11 }]];
  });
});

async function guard(asRole: string, programs: string[], program: string) {
  role = asRole;
  warehousePrograms = programs;
  const match = matchView(`/api/quiz-analytics/${UDISE}/batch-overview`);
  if (!match) throw new Error("batch-overview is not an MCP view");
  return runAsMcpCaller(email, () => programGuard(match, { program, grade: 11 }, "http://localhost"));
}

describe("MCP programGuard and JNV NVS", () => {
  it.each(["teacher", "program_manager", "program_admin"])(
    "refuses JNV NVS for %s at a mixed School, and still allows their physical-centre program",
    async (asRole) => {
      const refusal = await guard(asRole, ["JNV CoE", "JNV NVS"], "JNV NVS");

      expect(refusal).toBe("`program` is required and must be one of: JNV CoE.");
      await expect(guard(asRole, ["JNV CoE", "JNV NVS"], "JNV CoE")).resolves.toBeNull();
    },
  );

  it.each(["teacher", "program_manager", "program_admin"])(
    "refuses JNV NVS for %s at an NVS-only School",
    async (asRole) => {
      await expect(guard(asRole, ["JNV NVS"], "JNV NVS")).resolves.toBe(
        "No test-result programs at this school are available to you.",
      );
    },
  );

  it.each(["admin", "pmu_manager", "pmu_govt_school_user"])("still allows JNV NVS for %s", async (asRole) => {
    await expect(guard(asRole, ["JNV CoE", "JNV NVS"], "JNV NVS")).resolves.toBeNull();
  });
});
