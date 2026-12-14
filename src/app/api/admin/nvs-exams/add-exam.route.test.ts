import { beforeEach, describe, expect, it, vi } from "vitest";

// Add exam on `/admin/nvs-exams` (#613, PRD §7, #642): `GET /api/admin/nvs-exams`
// offers the competitive exams that can still be added, and `POST` adds one.
// Runs the real admin guard, permission layer, NVS exam list, rules and DB
// Service client. Only the session, the Postgres `query()` boundary and global
// `fetch` (the DB Service) are stubbed. The stub database keeps its rows, so a
// test reads what was stored afterwards. Expected values are written by hand
// from the PRD and the db-service#915 contract, never recomputed.
const { mockQuery, mockGetServerSession, mockFetch } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockGetServerSession: vi.fn(),
  mockFetch: vi.fn(),
}));
vi.mock("next-auth", () => ({ getServerSession: mockGetServerSession }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/db", () => ({ query: mockQuery }));

import { GET, POST } from "./route";

const email = "admin@avantifellows.org";

interface ExamRow {
  id: number;
  name: string;
}
interface OccurrenceRow {
  id: number;
  exam_id: number;
  year: number;
  exam_session: number | null;
  registration_start_date: string | null;
  registration_end_date: string | null;
}
interface ConfigRow {
  id: number;
  exam_occurrence_id: number;
  exam_preparing_for: string | null;
  visible: boolean;
  to_record_off: boolean;
  updated_by: string | null;
}

// The `exam` table: the 14 names the PRD §1 seed uses, two competitive exams
// that are not seeded (IPMAT, KEAM), and an internal row that is not a
// competitive exam (Baseline).
const EXAMS: ExamRow[] = [
  { id: 101, name: "JEE Mains" },
  { id: 102, name: "JEE Advanced" },
  { id: 103, name: "KCET" },
  { id: 104, name: "MHT CET" },
  { id: 105, name: "GUJCET" },
  { id: 106, name: "WBJEE" },
  { id: 107, name: "NEET" },
  { id: 108, name: "CA" },
  { id: 109, name: "CLAT" },
  { id: 110, name: "NDA" },
  { id: 111, name: "CUET" },
  { id: 112, name: "NIFTEE" },
  { id: 113, name: "NCHMJEE" },
  { id: 114, name: "NEST" },
  { id: 120, name: "IPMAT" },
  { id: 121, name: "KEAM" },
  { id: 130, name: "Baseline" },
];

// The PRD §1 seed: [exam id, session, Exam Preparing For].
const SEED: Array<[number, number | null, string | null]> = [
  [101, 1, "Engineering"],
  [101, 2, "Engineering"],
  [102, null, "Engineering"],
  [103, null, "Engineering"],
  [104, null, "Engineering"],
  [105, null, "Engineering"],
  [106, null, "Engineering"],
  [107, null, "Medical"],
  [108, null, "CA"],
  [109, null, "CLAT"],
  [110, null, "NDA"],
  [111, null, null],
  [112, null, null],
  [113, null, null],
  [114, null, null],
];

let permissionRow: Record<string, unknown> | null;
let occurrences: OccurrenceRow[];
let configs: ConfigRow[];

function permission(role: string, overrides: Record<string, unknown> = {}) {
  return {
    email,
    level: 3,
    role,
    school_codes: null,
    regions: null,
    program_ids: [1, 2, 64],
    read_only: false,
    user_id: 777,
    ...overrides,
  };
}

/** Seeds an occurrence (and, unless `withConfig` is false, its config row) for exam year 2027. */
function seedExam(
  examId: number,
  session: number | null,
  examPreparingFor: string | null,
  opts: { withConfig?: boolean; opensOn?: string | null; closesOn?: string | null; visible?: boolean } = {},
) {
  const occurrence: OccurrenceRow = {
    id: 500 + occurrences.length,
    exam_id: examId,
    year: 2027,
    exam_session: session,
    registration_start_date: opts.opensOn ?? null,
    registration_end_date: opts.closesOn ?? null,
  };
  occurrences.push(occurrence);
  if (opts.withConfig !== false) {
    configs.push({
      id: configs.length + 1,
      exam_occurrence_id: occurrence.id,
      exam_preparing_for: examPreparingFor,
      visible: opts.visible ?? true,
      to_record_off: false,
      updated_by: null,
    });
  }
  return occurrence;
}

const seedAll = () => SEED.forEach(([examId, session, preparingFor]) => seedExam(examId, session, preparingFor));

const isConfigInsert = (sql: string) => /INSERT\s+INTO\s+lms_nvs_exam_config/i.test(sql);

/** The stub database: answers each statement the way Postgres would for the rows above. */
async function database(sql: string, params: unknown[] = []) {
  if (sql.includes("FROM user_permission")) return permissionRow ? [permissionRow] : [];

  if (isConfigInsert(sql)) {
    // INSERT INTO lms_nvs_exam_config (exam_occurrence_id, exam_preparing_for, updated_by) ... ON CONFLICT DO NOTHING
    const [occurrenceId, examPreparingFor, updatedBy] = params;
    if (configs.some((config) => config.exam_occurrence_id === Number(occurrenceId))) return [];
    const row: ConfigRow = {
      id: Math.max(0, ...configs.map((config) => config.id)) + 1,
      exam_occurrence_id: Number(occurrenceId),
      exam_preparing_for: (examPreparingFor as string | null) ?? null,
      visible: true,
      to_record_off: false,
      updated_by: updatedBy as string,
    };
    configs.push(row);
    return [{ id: String(row.id) }];
  }

  if (/FROM\s+lms_nvs_exam_config\s+c/i.test(sql)) {
    // The year's list: config ⋈ occurrence ⋈ exam.
    const year = Number(params[0]);
    return configs.flatMap((config) => {
      const occurrence = occurrences.find((row) => row.id === config.exam_occurrence_id)!;
      if (occurrence.year !== year) return [];
      const exam = EXAMS.find((row) => row.id === occurrence.exam_id)!;
      return [
        {
          id: String(config.id),
          exam_occurrence_id: String(occurrence.id),
          exam_id: String(exam.id),
          exam_name: exam.name,
          exam_session: occurrence.exam_session,
          exam_preparing_for: config.exam_preparing_for,
          opens_on: occurrence.registration_start_date,
          closes_on: occurrence.registration_end_date,
          visible: config.visible,
          to_record_off: config.to_record_off,
        },
      ];
    });
  }

  if (/FROM\s+exam_occurrence\s+eo/i.test(sql)) {
    // One occurrence by exam, year and session (a missing session counts as 0), with its config row if any.
    const [examId, year, session] = params;
    return occurrences
      .filter(
        (row) =>
          row.exam_id === Number(examId) &&
          row.year === Number(year) &&
          (row.exam_session ?? 0) === Number(session ?? 0),
      )
      .map((row) => ({
        id: String(row.id),
        opens_on: row.registration_start_date,
        closes_on: row.registration_end_date,
        config_id: configs.find((config) => config.exam_occurrence_id === row.id)?.id ?? null,
      }));
  }

  if (/FROM\s+exam\s+WHERE\s+id\s*=\s*\$1/i.test(sql)) {
    return EXAMS.filter((row) => row.id === Number(params[0])).map((row) => ({ ...row, id: String(row.id) }));
  }

  if (/FROM\s+exam\s+WHERE\s+name\s*=\s*ANY/i.test(sql)) {
    const names = params[0] as string[];
    return EXAMS.filter((row) => names.includes(row.name)).map((row) => ({ ...row, id: String(row.id) }));
  }

  throw new Error(`Unexpected SQL in test: ${sql}`);
}

const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status });

/** The stub DB Service, following db-service#915 for `exam_occurrence` create and update. */
async function dbService(url: string, init: RequestInit) {
  const body = JSON.parse(String(init.body ?? "{}"));
  if (url === "http://db-service.test/api/exam_occurrence" && init.method === "POST") {
    const clash = occurrences.some(
      (row) =>
        row.exam_id === body.exam_id && row.year === body.year && (row.exam_session ?? 0) === (body.exam_session ?? 0),
    );
    if (clash) return json({ errors: { exam_id: ["already has an occurrence for this year and session"] } }, 422);
    const row: OccurrenceRow = {
      id: 900 + occurrences.length,
      exam_id: body.exam_id,
      year: body.year,
      exam_session: body.exam_session ?? null,
      registration_start_date: body.registration_start_date ?? null,
      registration_end_date: body.registration_end_date ?? null,
    };
    occurrences.push(row);
    return json({ ...row, session_date: null }, 201);
  }
  const match = /\/exam_occurrence\/(\d+)$/.exec(url);
  if (match && init.method === "PATCH") {
    const row = occurrences.find((occurrence) => occurrence.id === Number(match[1]));
    if (!row) return json({ errors: { detail: "Not Found" } }, 404);
    Object.assign(row, body);
    return json({ ...row, session_date: null }, 200);
  }
  return json({ errors: { detail: "unexpected" } }, 500);
}

function post(body: unknown) {
  return POST(
    new Request("http://localhost/api/admin/nvs-exams", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

const dbServiceCalls = () =>
  (mockFetch.mock.calls as Array<[string, RequestInit]>).map(([url, init]) => ({
    method: init.method,
    url,
    body: init.body == null ? undefined : JSON.parse(String(init.body)),
  }));

const configInserts = () => mockQuery.mock.calls.filter(([sql]) => isConfigInsert(String(sql)));

/** Every statement except the permission lookup: a refusal before any data read leaves this empty. */
const dataReads = () => mockQuery.mock.calls.filter(([sql]) => !String(sql).includes("FROM user_permission"));

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  // today = 10 Dec 2026 (IST): 12:00 noon IST.
  vi.setSystemTime(new Date("2026-12-10T06:30:00.000Z"));
  vi.stubEnv("DB_SERVICE_URL", "http://db-service.test/api");
  vi.stubEnv("DB_SERVICE_TOKEN", "test-token");
  mockGetServerSession.mockResolvedValue({ user: { email } });
  permissionRow = permission("admin");
  occurrences = [];
  configs = [];
  mockQuery.mockImplementation(database);
  mockFetch.mockImplementation(dbService);
  vi.stubGlobal("fetch", mockFetch);
});

describe("GET /api/admin/nvs-exams — the exams that can still be added", () => {
  it("with the 15 seeded exams, offers only the competitive exams not on the list: not JEE Mains, not Baseline", async () => {
    seedAll();

    const res = await GET();

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.addableExams).toEqual([
      { examId: 120, examSession: null, name: "IPMAT" },
      { examId: 121, examSession: null, name: "KEAM" },
    ]);
  });
});

describe("GET /api/admin/nvs-exams — sessions and hidden exams", () => {
  it("offers an exam that runs in sessions once per session not on the list", async () => {
    seedExam(101, 1, "Engineering");

    const body = await (await GET()).json();

    expect(body.addableExams.slice(0, 2)).toEqual([
      { examId: 101, examSession: 2, name: "JEE Mains Session 2" },
      { examId: 107, examSession: null, name: "NEET" },
    ]);
  });

  it("does not offer a hidden NVS Exam again: it is still on the list", async () => {
    seedAll();
    configs.find((config) => config.exam_preparing_for === "Medical")!.visible = false;

    const body = await (await GET()).json();

    expect(body.addableExams.map((exam: { name: string }) => exam.name)).toEqual(["IPMAT", "KEAM"]);
  });
});

describe("POST /api/admin/nvs-exams — adding an exam with no occurrence", () => {
  it("creates the occurrence through the DB Service and inserts one config row: visible, override off, updated_by set", async () => {
    seedAll();

    const res = await post({ examId: 120, examPreparingFor: "Engineering", opensOn: "2026-12-15", closesOn: "2027-01-10" });

    expect(res.status).toBe(201);
    expect(dbServiceCalls()).toEqual([
      {
        method: "POST",
        url: "http://db-service.test/api/exam_occurrence",
        body: {
          exam_id: 120,
          year: 2027,
          exam_session: null,
          registration_start_date: "2026-12-15",
          registration_end_date: "2027-01-10",
        },
      },
    ]);
    expect(mockFetch.mock.calls[0][1].headers).toMatchObject({ Authorization: "Bearer test-token" });
    expect(occurrences.filter((row) => row.exam_id === 120)).toHaveLength(1);
    const created = occurrences.find((row) => row.exam_id === 120)!;
    expect(configs.filter((config) => config.exam_occurrence_id === created.id)).toEqual([
      {
        id: 16,
        exam_occurrence_id: created.id,
        exam_preparing_for: "Engineering",
        visible: true,
        to_record_off: false,
        updated_by: email,
      },
    ]);
  });

  it("answers the whole list: the new exam in list order, the summary data and the offers updated", async () => {
    seedAll();

    const res = await post({ examId: 120, examPreparingFor: "Engineering", opensOn: "2026-12-01", closesOn: "2026-12-20" });

    const body = await res.json();
    // IPMAT comes after JEE Advanced and before MHT CET in the competitive-exam order.
    expect(body.exams.slice(0, 5).map((exam: { name: string }) => exam.name)).toEqual([
      "JEE Mains Session 1",
      "JEE Mains Session 2",
      "JEE Advanced",
      "IPMAT",
      "MHT CET",
    ]);
    expect(body.exams[3]).toEqual({
      id: 16,
      name: "IPMAT",
      examPreparingFor: "Engineering",
      opensOn: "2026-12-01",
      closesOn: "2026-12-20",
      windowState: "open",
      inToRecord: true,
      visible: true,
    });
    expect(body.exams).toHaveLength(16);
    expect(body.addableExams).toEqual([{ examId: 121, examSession: null, name: "KEAM" }]);
  });

  it("sends a create with no dates when none were sent, and the exam stays Dates not set", async () => {
    seedExam(101, 1, "Engineering");

    const res = await post({ examId: 101, examSession: 2, examPreparingFor: null });

    expect(res.status).toBe(201);
    expect(dbServiceCalls()).toEqual([
      {
        method: "POST",
        url: "http://db-service.test/api/exam_occurrence",
        body: { exam_id: 101, year: 2027, exam_session: 2, registration_start_date: null, registration_end_date: null },
      },
    ]);
    const body = await res.json();
    expect(body.exams.map((exam: { name: string; windowState: string; examPreparingFor: string | null }) => [
      exam.name,
      exam.examPreparingFor,
      exam.windowState,
    ])).toEqual([
      ["JEE Mains Session 1", "Engineering", "dates_not_set"],
      ["JEE Mains Session 2", null, "dates_not_set"],
    ]);
  });
});

describe("POST /api/admin/nvs-exams — reusing an existing occurrence", () => {
  it("makes no DB Service call when no dates are sent, keeps the stored dates and inserts the config row", async () => {
    const existing = seedExam(120, null, null, { withConfig: false, opensOn: "2026-12-01", closesOn: "2026-12-31" });

    const res = await post({ examId: 120, examPreparingFor: "CA" });

    expect(res.status).toBe(201);
    expect(mockFetch).not.toHaveBeenCalled();
    expect(occurrences).toHaveLength(1);
    expect(existing).toMatchObject({ registration_start_date: "2026-12-01", registration_end_date: "2026-12-31" });
    expect(configs).toEqual([
      {
        id: 1,
        exam_occurrence_id: existing.id,
        exam_preparing_for: "CA",
        visible: true,
        to_record_off: false,
        updated_by: email,
      },
    ]);
    const body = await res.json();
    expect(body.exams).toEqual([
      {
        id: 1,
        name: "IPMAT",
        examPreparingFor: "CA",
        opensOn: "2026-12-01",
        closesOn: "2026-12-31",
        windowState: "open",
        inToRecord: true,
        visible: true,
      },
    ]);
  });

  it("patches both dates when both are sent, with no create", async () => {
    const existing = seedExam(120, null, null, { withConfig: false });

    const res = await post({ examId: 120, examPreparingFor: null, opensOn: "2027-01-05", closesOn: "2027-02-05" });

    expect(res.status).toBe(201);
    expect(dbServiceCalls()).toEqual([
      {
        method: "PATCH",
        url: `http://db-service.test/api/exam_occurrence/${existing.id}`,
        body: { registration_start_date: "2027-01-05", registration_end_date: "2027-02-05" },
      },
    ]);
    expect(occurrences).toHaveLength(1);
    expect(configs).toHaveLength(1);
  });

  it("patches only the date sent, keeping the other stored one", async () => {
    const existing = seedExam(120, null, null, { withConfig: false, closesOn: "2027-02-05" });

    const res = await post({ examId: 120, examPreparingFor: null, opensOn: "2027-01-05" });

    expect(res.status).toBe(201);
    expect(dbServiceCalls()).toEqual([
      {
        method: "PATCH",
        url: `http://db-service.test/api/exam_occurrence/${existing.id}`,
        body: { registration_start_date: "2027-01-05" },
      },
    ]);
    expect(existing).toMatchObject({ registration_start_date: "2027-01-05", registration_end_date: "2027-02-05" });
  });

  it("refuses an Opens sent after the stored Closes with 400, and writes nothing", async () => {
    seedExam(120, null, null, { withConfig: false, closesOn: "2026-12-20" });

    const res = await post({ examId: 120, examPreparingFor: null, opensOn: "2026-12-25" });

    expect(res.status).toBe(400);
    expect(mockFetch).not.toHaveBeenCalled();
    expect(configInserts()).toEqual([]);
  });
});

describe("POST /api/admin/nvs-exams — completing a half-finished attempt", () => {
  it("a retry after the occurrence was created but the config row was not succeeds, leaving one of each", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    let failInsert = true;
    mockQuery.mockImplementation(async (sql: string, params: unknown[]) => {
      if (isConfigInsert(sql) && failInsert) {
        failInsert = false;
        throw new Error("connection reset");
      }
      return database(sql, params);
    });
    const body = { examId: 120, examPreparingFor: "Engineering", opensOn: "2026-12-15", closesOn: "2027-01-10" };

    const first = await post(body);
    expect(first.status).toBe(500);
    expect(occurrences.filter((row) => row.exam_id === 120)).toHaveLength(1);
    expect(configs).toEqual([]);

    mockFetch.mockClear();
    const retry = await post(body);

    expect(retry.status).toBe(201);
    // The occurrence exists now: the retry only writes the dates again, it creates nothing.
    expect(dbServiceCalls().map(({ method }) => method)).toEqual(["PATCH"]);
    expect(occurrences.filter((row) => row.exam_id === 120)).toHaveLength(1);
    expect(configs).toHaveLength(1);
    expect(configs[0]).toMatchObject({ exam_occurrence_id: occurrences[0].id, exam_preparing_for: "Engineering" });
    expect(errorSpy).toHaveBeenCalledWith("NVS Exam add failed:", "connection reset");
    errorSpy.mockRestore();
  });
});

describe("POST /api/admin/nvs-exams — refusals, without any write", () => {
  beforeEach(() => seedAll());

  it("refuses an exam already on the list with 409", async () => {
    const res = await post({ examId: 107, examPreparingFor: "Medical" });

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual({ error: "This exam is already on this year's list" });
    expect(mockFetch).not.toHaveBeenCalled();
    expect(configInserts()).toEqual([]);
  });

  it("refuses a hidden exam: it is still on the list (409)", async () => {
    configs.find((config) => config.exam_preparing_for === "Medical")!.visible = false;

    const res = await post({ examId: 107, examPreparingFor: "Medical" });

    expect(res.status).toBe(409);
    expect(configInserts()).toEqual([]);
  });

  it.each([
    ["an exam that is not a competitive exam (Baseline)", { examId: 130, examPreparingFor: null }],
    ["an exam id not in the exam table", { examId: 999, examPreparingFor: null }],
    ["an unknown session for JEE Mains", { examId: 101, examSession: 3, examPreparingFor: "Engineering" }],
    ["JEE Mains without a session", { examId: 101, examPreparingFor: "Engineering" }],
    ["a session for an exam that does not run in sessions", { examId: 120, examSession: 1, examPreparingFor: null }],
    ["an unknown Exam Preparing For", { examId: 120, examPreparingFor: "Science" }],
    ["no Exam Preparing For at all", { examId: 120 }],
    ["a free-text exam name", { examName: "IPMAT", examPreparingFor: null }],
    ["a free-text exam name next to an exam id", { examId: 120, examName: "IPMAT 2", examPreparingFor: null }],
    ["an exam id that is not a number", { examId: "120", examPreparingFor: null }],
    ["a date that is not a date", { examId: 120, examPreparingFor: null, opensOn: "2026-02-30" }],
    // QA-06: partial years a date input reports while a year is typed, and years outside 2000–2100.
    ["a partial year 0002", { examId: 120, examPreparingFor: null, opensOn: "0002-01-15" }],
    ["a partial year 0202", { examId: 120, examPreparingFor: null, closesOn: "0202-01-15" }],
    ["a year before 2000", { examId: 120, examPreparingFor: null, opensOn: "1999-12-31" }],
    ["a year after 2100", { examId: 120, examPreparingFor: null, closesOn: "2101-01-01" }],
    ["Closes before Opens", { examId: 120, examPreparingFor: null, opensOn: "2026-12-20", closesOn: "2026-12-19" }],
    ["a body that is not JSON", "not json"],
  ])("refuses %s with 400", async (_label, body) => {
    const res = await post(body);

    expect(res.status).toBe(400);
    expect(mockFetch).not.toHaveBeenCalled();
    expect(configInserts()).toEqual([]);
  });

  it("says Closes before Opens when that is the problem", async () => {
    const res = await post({ examId: 120, examPreparingFor: null, opensOn: "2026-12-20", closesOn: "2026-12-19" });

    await expect(res.json()).resolves.toEqual({ error: "Closes cannot be before Opens" });
  });
});

describe("POST /api/admin/nvs-exams — guard", () => {
  const body = { examId: 120, examPreparingFor: null };

  it("answers 401 when signed out, before any data read", async () => {
    mockGetServerSession.mockResolvedValue(null);

    const res = await post(body);

    expect(res.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("answers 403 to a read-only admin, before any data read or write", async () => {
    permissionRow = permission("admin", { read_only: true });

    const res = await post(body);

    expect(res.status).toBe(403);
    expect(dataReads()).toEqual([]);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([
    ["PMU Manager", "pmu_manager"],
    ["PMU Govt School User", "pmu_govt_school_user"],
    ["teacher", "teacher"],
    ["program admin", "program_admin"],
  ])("answers 403 to a %s, before any data read or write", async (_label, role) => {
    permissionRow = permission(role);

    const res = await post(body);

    expect(res.status).toBe(403);
    expect(dataReads()).toEqual([]);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

describe("POST /api/admin/nvs-exams — DB Service failure", () => {
  it("answers 502 when the create fails, inserts no config row, and logs the error message only", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockFetch.mockResolvedValue(json({ errors: { detail: "boom" } }, 500));

    const res = await post({ examId: 120, examPreparingFor: null, opensOn: "2026-12-15", closesOn: "2027-01-10" });

    expect(res.status).toBe(502);
    await expect(res.json()).resolves.toEqual({ error: "Couldn't save the exam's dates" });
    expect(configInserts()).toEqual([]);
    expect(configs).toEqual([]);
    expect(errorSpy).toHaveBeenCalledWith("NVS Exam occurrence save failed:", "createExamOccurrence failed (500)");
    errorSpy.mockRestore();
  });

  it("answers 502 when patching the dates of an existing occurrence fails, and inserts no config row", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    seedExam(120, null, null, { withConfig: false });
    mockFetch.mockResolvedValue(json({ errors: { detail: "boom" } }, 422));

    const res = await post({ examId: 120, examPreparingFor: null, opensOn: "2026-12-15" });

    expect(res.status).toBe(502);
    expect(configs).toEqual([]);
    errorSpy.mockRestore();
  });
});
