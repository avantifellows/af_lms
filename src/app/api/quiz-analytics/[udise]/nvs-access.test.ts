import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// NVS Performance (#553): teachers, program managers and program admins no
// longer read JNV NVS results on the old Performance (quiz-analytics) routes;
// Admin and PMU roles are unchanged. Through the real gate and permission
// layer: only the session, the Postgres `query()` boundary and the BigQuery
// client are stubbed, so the matrix, School scope, the PMU pin (ADR 0007) and
// the program refusal run as in production.
const { mockQuery, mockGetServerSession, mockBigQuery } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockGetServerSession: vi.fn(),
  mockBigQuery: vi.fn(),
}));
vi.mock("next-auth", () => ({ getServerSession: mockGetServerSession }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/db", () => ({ query: mockQuery }));
vi.mock("@google-cloud/bigquery", () => ({
  BigQuery: class {
    query = mockBigQuery;
  },
}));

import { GET as gradesGET } from "./grades/route";
import { GET as batchOverviewGET } from "./batch-overview/route";
import { GET as combinedReportsGET, POST as combinedReportsPOST } from "./combined-reports/route";
import { GET as testDeepDiveGET } from "./test-deep-dive/route";
import { GET as testQuestionsGET } from "./test-questions/route";
import { GET as studentQuestionsGET } from "./student-questions/route";
import { GET as chapterTestReportGET } from "./chapter-test-report/route";
import { GET as questionContentGET } from "./question-content/route";
import { GET as testPdfGET } from "./test-pdf/route";
import { GET as studentSupportGET } from "./student-support/route";
import { GET as studentReportGET } from "./student-report/route";
import { GET as studentSupportNotesGET } from "./student-support/notes/route";

const email = "viewer@avantifellows.org";

type SchoolKind = "nvs-only" | "mixed" | "non-jnv";

// What the warehouse holds for each School this year, by program.
const SCHOOLS: Record<SchoolKind, { row: Record<string, unknown>; programs: string[] }> = {
  "nvs-only": {
    row: { id: "1", code: "JNV001", name: "JNV NVS Only", region: "South", af_school_category: "JNV" },
    programs: ["JNV NVS"],
  },
  mixed: {
    row: { id: "2", code: "JNV002", name: "JNV Mixed", region: "South", af_school_category: "JNV" },
    programs: ["JNV CoE", "JNV NVS"],
  },
  "non-jnv": {
    row: { id: "3", code: "PB001", name: "Punjab School", region: "North", af_school_category: "Punjab CoE" },
    programs: ["Punjab CoE"],
  },
};

const ROLES = [
  "teacher",
  "program_manager",
  "program_admin",
  "holistic_mentorship_admin",
  "admin",
  "pmu_manager",
  "pmu_govt_school_user",
  "blended_mentor",
  "blended_admin",
  "alumni_manager",
] as const;
type Role = (typeof ROLES)[number];

const LOSE_NVS = ["teacher", "program_manager", "program_admin"] as const;
const PMU = ["pmu_manager", "pmu_govt_school_user"] as const;

let school: Record<string, unknown>;
let warehousePrograms: string[];
let permissionRow: Record<string, unknown> | null;

// Every role is scoped to the School under test, with every program it could
// hold, so only the matrix and the program rules decide the answers.
function permissionFor(role: Role, kind: SchoolKind) {
  const pmu = (PMU as readonly string[]).includes(role);
  return {
    email,
    level: role === "admin" ? 3 : 1,
    role,
    school_codes: role === "admin" ? null : [SCHOOLS[kind].row.code],
    regions: null,
    program_ids: pmu ? [64] : [1, 2, 64, 74],
    read_only: false,
    user_id: 777,
  };
}

function signInAs(role: Role, kind: SchoolKind) {
  school = SCHOOLS[kind].row;
  warehousePrograms = SCHOOLS[kind].programs;
  permissionRow = permissionFor(role, kind);
}

beforeEach(() => {
  vi.resetAllMocks();
  mockGetServerSession.mockResolvedValue({ user: { email } });
  signInAs("admin", "mixed");
  mockQuery.mockImplementation(async (sql: string) => {
    if (sql.includes("FROM user_permission")) return permissionRow ? [permissionRow] : [];
    if (sql.includes("FROM school WHERE")) return [school];
    return [];
  });
  mockBigQuery.mockImplementation(async ({ query }: { query: string }) => {
    if (query.includes("DISTINCT student_program")) {
      return [warehousePrograms.map((student_program) => ({ student_program }))];
    }
    if (query.includes("DISTINCT student_grade")) return [[{ student_grade: 11 }, { student_grade: 12 }]];
    return [[]];
  });
});

function request(path: string, search: Record<string, string>) {
  const udise = String(school.code);
  const url = new URL(`http://localhost/api/quiz-analytics/${udise}/${path}`);
  for (const [key, value] of Object.entries(search)) url.searchParams.set(key, value);
  return { request: new NextRequest(url), context: { params: Promise.resolve({ udise }) } };
}

async function grades(search: Record<string, string> = {}) {
  const { request: req, context } = request("grades", search);
  return gradesGET(req, context);
}

async function batchOverview(program: string) {
  const { request: req, context } = request("batch-overview", { program, grade: "11" });
  return batchOverviewGET(req, context);
}

// Every quiz-analytics route that takes a program, asked for JNV NVS.
const NVS_SESSION = { program: "JNV NVS", grade: "11", sessionId: "s-1" };
const PROGRAM_ROUTES: Array<[string, () => Promise<Response>]> = [
  ["grades", () => grades({ program: "JNV NVS" })],
  ["batch-overview", () => batchOverview("JNV NVS")],
  [
    "combined-reports GET",
    () => {
      const { request: req, context } = request("combined-reports", { program: "JNV NVS", session_id: "s-1" });
      return combinedReportsGET(req, context);
    },
  ],
  [
    "combined-reports POST",
    () => {
      const udise = String(school.code);
      const req = new NextRequest(`http://localhost/api/quiz-analytics/${udise}/combined-reports`, {
        method: "POST",
        body: JSON.stringify({ session_id: "s-1", program: "JNV NVS", grade: 11 }),
      });
      return combinedReportsPOST(req, { params: Promise.resolve({ udise }) });
    },
  ],
  ...(
    [
      ["test-deep-dive", testDeepDiveGET],
      ["test-questions", testQuestionsGET],
      ["student-questions", studentQuestionsGET],
      ["chapter-test-report", chapterTestReportGET],
      ["question-content", questionContentGET],
      ["test-pdf", testPdfGET],
      ["student-support", studentSupportGET],
      ["student-report", studentReportGET],
      ["student-support/notes", studentSupportNotesGET],
    ] as const
  ).map(([path, handler]): [string, () => Promise<Response>] => [
    path,
    () => {
      const { request: req, context } = request(path, { ...NVS_SESSION, student: "100", questionId: "1" });
      return (handler as (r: NextRequest, c: typeof context) => Promise<Response>)(req, context);
    },
  ]),
];

describe("quiz-analytics routes asked for JNV NVS", () => {
  describe.each(LOSE_NVS)("as %s", (role) => {
    it.each(["nvs-only", "mixed"] as const)("refuse every program-taking route with 403 at a %s JNV School, before any read", async (kind) => {
      for (const [name, call] of PROGRAM_ROUTES) {
        signInAs(role, kind);
        mockBigQuery.mockClear();

        const response = await call();

        expect({ name, status: response.status }).toEqual({ name, status: 403 });
        expect(mockBigQuery).not.toHaveBeenCalled();
      }
    });
  });

  it.each(["admin", ...PMU] as const)("still answer %s on grades and batch-overview", async (role) => {
    for (const kind of ["nvs-only", "mixed"] as const) {
      signInAs(role, kind);

      const gradesResponse = await grades({ program: "JNV NVS" });
      const overviewResponse = await batchOverview("JNV NVS");

      expect(gradesResponse.status).toBe(200);
      expect(await gradesResponse.json()).toEqual({
        grades: [11, 12],
        programs: role === "admin" && kind === "mixed" ? ["JNV CoE", "JNV NVS"] : ["JNV NVS"],
      });
      expect(overviewResponse.status).toBe(200);
    }
  });

  it.each(LOSE_NVS)("still answer %s for their physical-centre program at a mixed School", async (role) => {
    signInAs(role, "mixed");

    const response = await batchOverview("JNV CoE");

    expect(response.status).toBe(200);
  });
});

// Each of the ten roles × NVS-only, mixed and non-JNV School, on the grades
// route the Performance tab (and MCP's program guard) reads its program list
// from. `null` = refused with 403.
const EXPECTED_PROGRAMS: Record<Role, Record<SchoolKind, string[] | null>> = {
  teacher: { "nvs-only": [], mixed: ["JNV CoE"], "non-jnv": ["Punjab CoE"] },
  program_manager: { "nvs-only": [], mixed: ["JNV CoE"], "non-jnv": ["Punjab CoE"] },
  program_admin: { "nvs-only": [], mixed: ["JNV CoE"], "non-jnv": ["Punjab CoE"] },
  holistic_mentorship_admin: { "nvs-only": null, mixed: null, "non-jnv": null },
  admin: { "nvs-only": ["JNV NVS"], mixed: ["JNV CoE", "JNV NVS"], "non-jnv": ["Punjab CoE"] },
  pmu_manager: { "nvs-only": ["JNV NVS"], mixed: ["JNV NVS"], "non-jnv": null },
  pmu_govt_school_user: { "nvs-only": ["JNV NVS"], mixed: ["JNV NVS"], "non-jnv": null },
  blended_mentor: { "nvs-only": null, mixed: null, "non-jnv": null },
  blended_admin: { "nvs-only": null, mixed: null, "non-jnv": null },
  alumni_manager: { "nvs-only": null, mixed: null, "non-jnv": null },
};

describe("GET grades: the programs each role is offered", () => {
  const cases = ROLES.flatMap((role) =>
    (["nvs-only", "mixed", "non-jnv"] as const).map((kind) => [role, kind, EXPECTED_PROGRAMS[role][kind]] as const),
  );

  it.each(cases)("%s at a %s School → %j", async (role, kind, expected) => {
    signInAs(role, kind);

    const response = await grades();

    if (expected === null) {
      expect(response.status).toBe(403);
      return;
    }
    expect(response.status).toBe(200);
    expect((await response.json()).programs).toEqual(expected);
  });
});
