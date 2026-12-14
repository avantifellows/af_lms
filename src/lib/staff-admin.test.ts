import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockQuery, mockWithTransaction, mockClientQuery, mockGetUserPermission } =
  vi.hoisted(() => {
    const mockClientQuery = vi.fn();
    return {
      mockQuery: vi.fn(),
      mockClientQuery,
      mockWithTransaction: vi.fn(
        async (fn: (client: { query: typeof mockClientQuery }) => Promise<unknown>) =>
          fn({ query: mockClientQuery })
      ),
      mockGetUserPermission: vi.fn(),
    };
  });

// Staff Add's "is this email a returning person?" lookup is answered here, so
// it doesn't consume the per-test query sequences. Tests set `returningUserId`.
let returningUserId: number | null = null;
function poolQuery(sql: unknown, params?: unknown) {
  if (String(sql).includes(`SELECT id FROM "user" WHERE LOWER(email) = LOWER($1) ORDER BY id LIMIT 1`)) {
    return Promise.resolve(returningUserId === null ? [] : [{ id: returningUserId }]);
  }
  return mockQuery(sql, params);
}
vi.mock("./db", () => ({
  query: (sql: unknown, params?: unknown) => poolQuery(sql, params),
  withTransaction: mockWithTransaction,
}));
vi.mock("./permissions", () => ({
  getUserPermission: mockGetUserPermission,
}));

// History writes are covered in staff-history.test.ts; here they are recorded
// calls so the query sequences below stay about the staff writes themselves.
const {
  mockAppendSeatHistory,
  mockWithPermissionHistory,
  mockRecordPermissionGranted,
  mockSeatDateConflict,
  mockPersonCentreDateConflict,
} = vi.hoisted(() => ({
  mockAppendSeatHistory: vi.fn(),
  mockWithPermissionHistory: vi.fn(),
  mockRecordPermissionGranted: vi.fn(),
  mockSeatDateConflict: vi.fn(),
  mockPersonCentreDateConflict: vi.fn(),
}));
vi.mock("./staff-history", async () => {
  const actual = await vi.importActual<typeof import("./staff-history")>("./staff-history");
  return {
    ...actual,
    appendSeatHistory: mockAppendSeatHistory,
    withPermissionHistory: mockWithPermissionHistory,
    recordPermissionGranted: mockRecordPermissionGranted,
    seatDateConflict: mockSeatDateConflict,
    personCentreDateConflict: mockPersonCentreDateConflict,
  };
});

const ACTOR = { by: "admin@avantifellows.org", source: "lms_ui" as const };

import {
  STAFF_REQUIRED_COLUMNS,
  createPosition,
  createSeatedUser,
  createStaffMember,
  createTeacher,
  deletePosition,
  getSubjectOptions,
  getStaffRoster,
  isSeatRole,
  normalizeEmployeeCode,
  normalizeStaffRosterParams,
  requireStaffAdmin,
  resetStaffSchemaCheckForTests,
  setUserRole,
  updatePosition,
  updateStaffMember,
  updateStaffName,
  updateTeacherRecord,
  validateTeacherUpdateBody,
} from "./staff-admin";

const SCHEMA_ROWS = STAFF_REQUIRED_COLUMNS.map((c) => ({
  table_name: c.table,
  column_name: c.column,
}));

// Seat writes RETURN rows the history needs: a new seat's id, and the occupant
// read under lock. Tests set `seatOccupant` to who held the seat being changed.
let seatOccupant: number | null = null;
function seatWriteRows(sql: string): { rows: unknown[] } | undefined {
  if (sql.includes("INSERT INTO centre_positions")) return { rows: [{ id: 900 }] };
  if (sql.includes("RETURNING prior.prior_user_id")) return { rows: [{ prior_user_id: seatOccupant }] };
  if (sql.includes("SET deleted_at = now()") && sql.includes("RETURNING user_id")) {
    return { rows: [{ user_id: seatOccupant }] };
  }
  return undefined;
}

// The email lock and the in-transaction "does this person already have a
// permission row?" check (Staff Add) are answered here, so they don't consume
// the per-test client query sequences. Tests set `permissionRowInTx`.
let permissionRowInTx: { id: number; revoked: boolean } | null = null;
// An exit's live access rows (matched by user_id or email). Tests set them.
let livePermissionIds: number[] = [];
function transactionClientQuery(sql: unknown, params?: unknown) {
  const text = String(sql);
  if (String(params).startsWith("user_permission_email:")) return Promise.resolve({ rows: [] });
  if (text.includes("OR LOWER(up.email) = (SELECT LOWER(u.email)")) {
    return Promise.resolve({ rows: livePermissionIds.map((id) => ({ id })) });
  }
  if (text.includes("revoked_at IS NOT NULL AS revoked") && text.includes("LIMIT 1")) {
    return Promise.resolve({ rows: permissionRowInTx ? [permissionRowInTx] : [] });
  }
  return mockClientQuery(sql, params);
}

function mockSchemaReady() {
  mockQuery.mockResolvedValueOnce(SCHEMA_ROWS);
}

beforeEach(() => {
  vi.resetAllMocks();
  seatOccupant = null;
  permissionRowInTx = null;
  livePermissionIds = [500];
  returningUserId = null;
  resetStaffSchemaCheckForTests();
  mockWithTransaction.mockImplementation(
    async (fn: (client: { query: typeof mockClientQuery }) => Promise<unknown>) =>
      fn({ query: transactionClientQuery as unknown as typeof mockClientQuery })
  );
  mockClientQuery.mockImplementation(async (sql: unknown) => seatWriteRows(String(sql)) ?? { rows: [] });
  mockAppendSeatHistory.mockResolvedValue(undefined);
  mockRecordPermissionGranted.mockResolvedValue(undefined);
  mockSeatDateConflict.mockResolvedValue(null);
  mockPersonCentreDateConflict.mockResolvedValue(null);
  mockWithPermissionHistory.mockImplementation(
    (_client: unknown, _selector: unknown, _actor: unknown, write: () => Promise<unknown>) => write()
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("requireStaffAdmin", () => {
  it("rejects missing sessions and non-admins", async () => {
    expect(await requireStaffAdmin(null)).toMatchObject({ ok: false, status: 401 });
    mockGetUserPermission.mockResolvedValueOnce({ role: "program_manager" });
    expect(
      await requireStaffAdmin({ user: { email: "pm@avantifellows.org" } })
    ).toMatchObject({ ok: false, status: 403 });
  });

  it("accepts admins", async () => {
    mockGetUserPermission.mockResolvedValueOnce({ role: "admin" });
    expect(
      await requireStaffAdmin({ user: { email: "admin@avantifellows.org" } })
    ).toMatchObject({ ok: true, email: "admin@avantifellows.org" });
  });

  it("rejects a read-only admin on forWrite but admits them on reads", async () => {
    mockGetUserPermission.mockResolvedValueOnce({ role: "admin", read_only: true });
    expect(
      await requireStaffAdmin(
        { user: { email: "ro@avantifellows.org" } },
        { forWrite: true }
      )
    ).toMatchObject({ ok: false, status: 403 });
    mockGetUserPermission.mockResolvedValueOnce({ role: "admin", read_only: true });
    expect(
      await requireStaffAdmin({ user: { email: "ro@avantifellows.org" } })
    ).toMatchObject({ ok: true, email: "ro@avantifellows.org" });
  });

  it("still admits a read-write admin on forWrite", async () => {
    mockGetUserPermission.mockResolvedValueOnce({ role: "admin", read_only: false });
    expect(
      await requireStaffAdmin(
        { user: { email: "admin@avantifellows.org" } },
        { forWrite: true }
      )
    ).toMatchObject({ ok: true, email: "admin@avantifellows.org" });
  });
});

describe("normalizeEmployeeCode / isSeatRole", () => {
  it("normalizes codes and rejects junk", () => {
    expect(normalizeEmployeeCode(" af55 ")).toBe("AF55");
    expect(normalizeEmployeeCode("MT005")).toBeNull();
    expect(normalizeEmployeeCode(42)).toBeNull();
  });

  it("knows the seat roles", () => {
    expect(isSeatRole("pm")).toBe(true);
    expect(isSeatRole("apc")).toBe(true);
    expect(isSeatRole("principal")).toBe(false);
  });
});

describe("normalizeStaffRosterParams", () => {
  it("defaults and validates filter params", () => {
    expect(normalizeStaffRosterParams({})).toEqual({
      search: "",
      kind: "all",
      code: "all",
      exited: "exclude",
      centreId: null,
    });
    expect(
      normalizeStaffRosterParams({
        search: " asha ",
        kind: "pending_pm",
        code: "missing",
        exited: "include",
        centre: "8",
      })
    ).toEqual({
      search: "asha",
      kind: "pending_pm",
      code: "missing",
      exited: "include",
      centreId: 8,
    });
    expect(
      normalizeStaffRosterParams({ kind: "bogus", code: "bogus", centre: "abc" })
    ).toMatchObject({
      kind: "all",
      code: "all",
      centreId: null,
    });
  });
});

describe("validateTeacherUpdateBody", () => {
  it("collects payload and field errors", () => {
    expect(validateTeacherUpdateBody({ teacher_id: "af9" })).toEqual({
      payload: { teacher_id: "AF9" },
      fields: {},
    });
    expect(validateTeacherUpdateBody({ teacher_id: "nope" }).fields).toHaveProperty(
      "teacher_id"
    );
    expect(validateTeacherUpdateBody({ exit_date: "12-06-2026" }).fields).toHaveProperty(
      "exit_date"
    );
    expect(validateTeacherUpdateBody({ exit_date: "2026-06-12" }).payload).toEqual({
      exit_date: "2026-06-12",
    });
  });
});

describe("getStaffRoster", () => {
  it("returns 503 when the schema is missing", async () => {
    mockQuery.mockResolvedValueOnce([]);
    const result = await getStaffRoster({ searchParams: {} });
    expect(result).toMatchObject({ ok: false, status: 503 });
  });

  it("maps roster rows, summary, and seats", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([
      {
        kind: "teacher",
        record_id: "10",
        user_id: "70",
        name: "Asha Teacher",
        email: "asha@avantifellows.org",
        employee_code: "AF101",
        subject_name: "Physics",
        staff_type: null,
        designation: "Senior",
        exit_date: null,
      },
      {
        kind: "pending_pm",
        record_id: "5",
        user_id: null,
        name: "Pending Pm",
        email: "pm@avantifellows.org",
        employee_code: null,
        subject_name: null,
        staff_type: "program_manager",
        designation: null,
        exit_date: null,
      },
    ]);
    mockQuery.mockResolvedValueOnce([
      {
        total: "2",
        teachers: "1",
        staff: "0",
        pending: "1",
        missing_code: "1",
        exited: "0",
      },
    ]);
    mockQuery.mockResolvedValueOnce([{ vacant: "3" }]);
    mockQuery.mockResolvedValueOnce([
      {
        id: "44",
        centre_id: "8",
        centre_name: "JNV Adilabad - CoE",
        role: "physics",
        user_id: "70",
      },
    ]);

    const result = await getStaffRoster({
      searchParams: { code: "all" },
    });
    if (!result.ok) throw new Error("expected ok");
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({
      kind: "teacher",
      recordId: 10,
      userId: 70,
      employeeCode: "AF101",
      seats: [
        { id: 44, centreId: 8, centreName: "JNV Adilabad - CoE", role: "physics" },
      ],
    });
    expect(result.rows[1]).toMatchObject({
      kind: "pending_pm",
      userId: null,
      seats: [],
    });
    expect(result.summary).toEqual({
      total: 2,
      teachers: 1,
      staff: 0,
      pending: 1,
      missingCode: 1,
      exited: 0,
      vacantSeats: 3,
    });
  });

  it("lists only teacher and program_manager rows as pending, so PMU users never appear", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([]);
    mockQuery.mockResolvedValueOnce([]);
    mockQuery.mockResolvedValueOnce([]);

    await getStaffRoster({ searchParams: { kind: "pending_pm" } });

    const [sql] = mockQuery.mock.calls[1];
    expect(sql).toContain("WHERE up.role IN ('teacher', 'program_manager')");
    expect(sql).not.toContain("pmu_");
  });

  it("applies search/kind/code filters in the WHERE clause", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([]);
    mockQuery.mockResolvedValueOnce([]);
    mockQuery.mockResolvedValueOnce([]);

    await getStaffRoster({
      searchParams: { search: "asha", kind: "teacher", code: "missing" },
    });

    const [sql, values] = mockQuery.mock.calls[1];
    expect(sql).toContain("ILIKE $1");
    expect(sql).toContain("roster.kind = $2");
    expect(sql).toContain("employee_code IS NULL");
    expect(sql).toContain("exit_date IS NULL");
    expect(values).toEqual(["%asha%", "teacher"]);
  });

  it("filters by centre via an EXISTS on seats", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([]);
    mockQuery.mockResolvedValueOnce([]);
    mockQuery.mockResolvedValueOnce([]);

    await getStaffRoster({ searchParams: { centre: "8" } });

    const [sql, values] = mockQuery.mock.calls[1];
    expect(sql).toContain("EXISTS");
    expect(sql).toContain("cp.centre_id = $1");
    expect(values).toEqual([8]);
  });
});

// Parity tests for Teacher exit: the database mock answers by SQL text (any
// query it doesn't recognise gets no rows), so adding or removing a read never
// shifts the answers the other reads get.
describe("updateTeacherRecord — Teacher exit and access revoke", () => {
  const EXIT_DATE = "2026-06-12";
  let teacherRows: { id: number; user_id: number | null }[];
  let clashRows: { id: number }[];
  let mockFetch: ReturnType<typeof vi.fn>;

  function rowsForSql(sql: unknown): unknown[] {
    const text = String(sql);
    if (text.includes("information_schema.columns")) return SCHEMA_ROWS;
    if (text.includes("FROM teacher WHERE id = $1")) return teacherRows;
    if (text.includes("FROM teacher WHERE teacher_id = $1")) return clashRows;
    if (text.includes("RETURNING mapping.student_id")) return [{ student_id: 41 }];
    if (text.includes("UPDATE centre_positions SET user_id = NULL")) return [{ id: 44 }];
    return [];
  }

  function transactionStatements() {
    return mockClientQuery.mock.calls.map(([sql, params]) => ({
      sql: String(sql).replace(/\s+/g, " "),
      params,
    }));
  }

  function patchedBody() {
    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    return JSON.parse(String(init.body));
  }

  beforeEach(() => {
    teacherRows = [{ id: 1, user_id: 70 }];
    clashRows = [];
    mockQuery.mockImplementation(async (sql: unknown) => rowsForSql(sql));
    mockClientQuery.mockImplementation(async (sql: unknown) => ({ rows: rowsForSql(sql) }));
    mockFetch = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", mockFetch);
    vi.stubEnv("DB_SERVICE_URL", "https://db.example/api");
    vi.stubEnv("DB_SERVICE_TOKEN", "token");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("exits the Teacher, then ends Holistic Mappings, vacates seats and revokes access in one transaction", async () => {
    const result = await updateTeacherRecord({
      actor: ACTOR,
      id: 1,
      body: { exit_date: EXIT_DATE },
    });

    expect(result).toEqual({ ok: true });
    expect(mockFetch).toHaveBeenCalledOnce();
    expect(mockFetch.mock.calls[0][0]).toBe("https://db.example/api/teacher/1");
    expect(mockFetch.mock.calls[0][1]).toMatchObject({ method: "PATCH" });
    expect(patchedBody()).toEqual({ exit_date: EXIT_DATE });

    expect(mockWithTransaction).toHaveBeenCalledOnce();
    const statements = transactionStatements();
    const clientSql = statements.map((s) => s.sql).join("\n");
    expect(clientSql).toContain("pg_advisory_xact_lock");
    expect(clientSql).toContain("end_reason = $3");
    expect(clientSql).toContain("holistic_mentorship_post_session_answers");
    expect(clientSql).toContain("holistic_mentorship_post_session_note_audits");
    expect(statements).toContainEqual({
      sql: expect.stringContaining("UPDATE holistic_mentorship_mentor_mentee_mappings"),
      params: [70, "af_lms_staff_management", "mentor_exit", true, expect.any(Array)],
    });
    expect(statements).toContainEqual({
      sql: expect.stringContaining("UPDATE centre_positions SET user_id = NULL"),
      params: [70],
    });
    expect(statements).toContainEqual({
      sql: expect.stringContaining("UPDATE user_permission SET revoked_at = now()"),
      params: [[500]],
    });
    expect(mockAppendSeatHistory).toHaveBeenCalledWith(
      expect.anything(),
      [44],
      { action: "vacated", userId: 70, effectiveOn: EXIT_DATE, reason: "exit" },
      ACTOR
    );
    expect(mockWithPermissionHistory).toHaveBeenCalledWith(
      expect.anything(),
      { ids: [500] },
      ACTOR,
      expect.any(Function),
      "exit"
    );
  });

  it("refuses a Teacher exit dated before a seat's last recorded change", async () => {
    mockSeatDateConflict.mockResolvedValueOnce("2026-06-20");

    const result = await updateTeacherRecord({
      actor: ACTOR,
      id: 1,
      body: { exit_date: EXIT_DATE },
    });

    expect(result).toMatchObject({
      ok: false,
      status: 422,
      fields: { exit_date: expect.stringContaining("2026-06-20") },
    });
    expect(mockSeatDateConflict).toHaveBeenCalledWith(
      expect.any(Function),
      { userId: 70 },
      EXIT_DATE
    );
    expect(mockFetch).not.toHaveBeenCalled();
    expect(mockWithTransaction).not.toHaveBeenCalled();
  });

  it("exits a Teacher with no linked user without opening a transaction", async () => {
    teacherRows = [{ id: 1, user_id: null }];

    const result = await updateTeacherRecord({
      actor: ACTOR,
      id: 1,
      body: { exit_date: EXIT_DATE },
    });

    expect(result).toEqual({ ok: true });
    expect(patchedBody()).toEqual({ exit_date: EXIT_DATE });
    expect(mockWithTransaction).not.toHaveBeenCalled();
  });

  it("updates a non-clashing employee code without opening a transaction", async () => {
    const result = await updateTeacherRecord({
      actor: ACTOR,
      id: 1,
      body: { teacher_id: "af1" },
    });

    expect(result).toEqual({ ok: true });
    expect(patchedBody()).toEqual({ teacher_id: "AF1" });
    expect(mockWithTransaction).not.toHaveBeenCalled();
  });

  it("returns validation errors without exiting the Teacher", async () => {
    expect(
      await updateTeacherRecord({ actor: ACTOR, id: 1, body: { exit_date: "12-06-2026" } })
    ).toEqual({
      ok: false,
      status: 422,
      error: "Validation failed",
      fields: { exit_date: "Exit date must be YYYY-MM-DD" },
    });
    expect(await updateTeacherRecord({ actor: ACTOR, id: 1, body: {} })).toEqual({
      ok: false,
      status: 422,
      error: "Nothing to update",
    });
    expect(mockFetch).not.toHaveBeenCalled();
    expect(mockWithTransaction).not.toHaveBeenCalled();
  });

  it("returns 404 for an unknown Teacher without exiting anyone", async () => {
    teacherRows = [];

    expect(
      await updateTeacherRecord({ actor: ACTOR, id: 1, body: { exit_date: EXIT_DATE } })
    ).toEqual({ ok: false, status: 404, error: "Teacher not found" });
    expect(mockFetch).not.toHaveBeenCalled();
    expect(mockWithTransaction).not.toHaveBeenCalled();
  });

  it("returns 409 when the new employee code belongs to another Teacher, without exiting", async () => {
    clashRows = [{ id: 2 }];

    expect(
      await updateTeacherRecord({
        actor: ACTOR,
        id: 1,
        body: { teacher_id: "af55", exit_date: EXIT_DATE },
      })
    ).toEqual({
      ok: false,
      status: 409,
      error: "Employee code AF55 is already used by another teacher",
    });
    expect(mockFetch).not.toHaveBeenCalled();
    expect(mockWithTransaction).not.toHaveBeenCalled();
  });

  it("returns 422 when the DB Service rejects the exit, and revokes nothing", async () => {
    mockFetch.mockResolvedValue(new Response("changeset error", { status: 422 }));

    expect(
      await updateTeacherRecord({ actor: ACTOR, id: 1, body: { exit_date: EXIT_DATE } })
    ).toEqual({
      ok: false,
      status: 422,
      error: "DB service rejected the teacher update: changeset error",
    });
    expect(mockWithTransaction).not.toHaveBeenCalled();
  });

  it("returns 502 when the DB Service is unreachable or not configured, and revokes nothing", async () => {
    mockFetch.mockRejectedValue(new Error("down"));
    expect(
      await updateTeacherRecord({ actor: ACTOR, id: 1, body: { exit_date: EXIT_DATE } })
    ).toEqual({ ok: false, status: 502, error: "DB service is unreachable" });

    vi.stubEnv("DB_SERVICE_TOKEN", "");
    expect(
      await updateTeacherRecord({ actor: ACTOR, id: 1, body: { exit_date: EXIT_DATE } })
    ).toEqual({
      ok: false,
      status: 502,
      error: "DB service is not configured (DB_SERVICE_URL / DB_SERVICE_TOKEN)",
    });
    expect(mockWithTransaction).not.toHaveBeenCalled();
  });
});

describe("createStaffMember", () => {
  it("validates the body", async () => {
    mockSchemaReady();
    const result = await createStaffMember({ actor: ACTOR, body: {} });
    expect(result).toMatchObject({ ok: false, status: 422 });
    if (!result.ok && result.status === 422) {
      expect(result.fields).toHaveProperty("user_permission_id");
      expect(result.fields).toHaveProperty("employee_code");
    }
  });

  it("404s when the permission row is not a PM", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([
      { id: 5, email: "t@x.org", full_name: "T", role: "teacher", user_id: null },
    ]);
    expect(
      await createStaffMember({ actor: ACTOR,
        body: { user_permission_id: 5, employee_code: "AF7" },
      })
    ).toMatchObject({ ok: false, status: 404 });
  });

  it("creates a user when the PM has none, then the staff row", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([
      {
        id: 5,
        email: "pm@avantifellows.org",
        full_name: "Pending Pm Person",
        role: "program_manager",
        user_id: null,
      },
    ]);
    mockQuery.mockResolvedValueOnce([]); // code clash check
    mockQuery.mockResolvedValueOnce([]); // existing-user-by-email lookup (none)
    mockClientQuery.mockResolvedValueOnce({ rows: [{ id: "99" }] }); // user insert

    const result = await createStaffMember({ actor: ACTOR,
      body: { user_permission_id: 5, employee_code: "af7" },
    });
    expect(result).toEqual({ ok: true });

    const calls = mockClientQuery.mock.calls;
    expect(calls[0][0]).toContain(`INSERT INTO "user"`);
    expect(calls[0][1]).toEqual(["Pending", "Pm Person", "pm@avantifellows.org"]);
    expect(calls[1][0]).toContain("UPDATE user_permission SET user_id");
    expect(calls[2][0]).toContain("INSERT INTO staff");
    expect(calls[2][1]).toEqual([99, "AF7", null]);
  });

  it("reuses an existing user found by email instead of inserting a duplicate", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([
      {
        id: 5,
        email: "pm@avantifellows.org",
        full_name: "Pending Pm Person",
        role: "program_manager",
        user_id: null,
      },
    ]);
    mockQuery.mockResolvedValueOnce([]); // code clash check
    mockQuery.mockResolvedValueOnce([{ id: "70" }]); // existing user found by email
    mockQuery.mockResolvedValueOnce([]); // staff clash check (none)

    const result = await createStaffMember({ actor: ACTOR,
      body: { user_permission_id: 5, employee_code: "AF7" },
    });
    expect(result).toEqual({ ok: true });

    const calls = mockClientQuery.mock.calls;
    // No "user" INSERT — the existing id 70 is reused.
    expect(calls.some(([sql]) => String(sql).includes(`INSERT INTO "user"`))).toBe(
      false
    );
    expect(calls[0][0]).toContain("UPDATE user_permission SET user_id");
    expect(calls[0][1]).toEqual([70, 5]);
    expect(calls[1][0]).toContain("INSERT INTO staff");
    expect(calls[1][1]).toEqual([70, "AF7", null]);
  });

  it("409s when the code or person already exists", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([
      {
        id: 5,
        email: "pm@avantifellows.org",
        full_name: "P",
        role: "program_manager",
        user_id: 70,
      },
    ]);
    mockQuery.mockResolvedValueOnce([{ id: 1 }]); // code clash
    expect(
      await createStaffMember({ actor: ACTOR,
        body: { user_permission_id: 5, employee_code: "AF7" },
      })
    ).toMatchObject({ ok: false, status: 409 });
  });
});

describe("updateStaffMember", () => {
  it("updates fields and vacates on exit", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 3, user_id: 70 }]);
    const result = await updateStaffMember({ actor: ACTOR,
      id: 3,
      body: { exit_date: "2026-06-30" },
    });
    expect(result).toEqual({ ok: true });
    const clientSql = mockClientQuery.mock.calls.map((call) => call[0]).join("\n");
    expect(clientSql).toContain("UPDATE staff SET exit_date = $1");
    expect(clientSql).toContain("UPDATE centre_positions SET user_id = NULL");
  });

  it("404s for unknown staff and 409s on code clash", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([]);
    expect(
      await updateStaffMember({ actor: ACTOR, id: 3, body: { employee_code: "AF7" } })
    ).toMatchObject({ ok: false, status: 404 });

    resetStaffSchemaCheckForTests();
    mockQuery.mockResolvedValueOnce(SCHEMA_ROWS);
    mockQuery.mockResolvedValueOnce([{ id: 3, user_id: 70 }]);
    mockQuery.mockResolvedValueOnce([{ id: 9 }]); // clash
    expect(
      await updateStaffMember({ actor: ACTOR, id: 3, body: { employee_code: "AF7" } })
    ).toMatchObject({ ok: false, status: 409 });
  });
});

describe("updateStaffName", () => {
  it("rejects a blank name", async () => {
    mockSchemaReady();
    expect(
      await updateStaffName({ actor: ACTOR, body: { user_id: 70, full_name: "   " } })
    ).toMatchObject({ ok: false, status: 422 });
  });

  it("requires an identifier", async () => {
    mockSchemaReady();
    expect(
      await updateStaffName({ actor: ACTOR, body: { full_name: "Jane Doe" } })
    ).toMatchObject({ ok: false, status: 422 });
  });

  it("writes the user table (split) and mirrors full_name for a linked user", async () => {
    mockSchemaReady();
    mockClientQuery
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // UPDATE "user"
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }); // UPDATE user_permission
    const result = await updateStaffName({ actor: ACTOR,
      body: { user_id: 70, full_name: "  Jane  Kumari Doe " },
    });
    expect(result).toEqual({ ok: true });
    const calls = mockClientQuery.mock.calls;
    expect(calls[0][0]).toContain('UPDATE "user" SET first_name = $1');
    expect(calls[0][1]).toEqual(["Jane", "Kumari Doe", 70]);
    expect(calls[1][0]).toContain("UPDATE user_permission SET full_name = $1");
    expect(calls[1][1]).toEqual(["Jane Kumari Doe", 70]);
  });

  it("updates user_permission.full_name for a pending row", async () => {
    mockSchemaReady();
    mockClientQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 });
    const result = await updateStaffName({ actor: ACTOR,
      body: { permission_id: 12, full_name: "Asha" },
    });
    expect(result).toEqual({ ok: true });
    const call = mockClientQuery.mock.calls[0];
    expect(call[0]).toContain("UPDATE user_permission SET full_name = $1");
    expect(call[1]).toEqual(["Asha", 12]);
  });

  it("404s when nothing matched", async () => {
    mockSchemaReady();
    mockClientQuery
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 });
    expect(
      await updateStaffName({ actor: ACTOR, body: { user_id: 999, full_name: "Ghost" } })
    ).toMatchObject({ ok: false, status: 404 });
  });
});

describe("positions", () => {
  it("createPosition validates role and centre", async () => {
    mockSchemaReady();
    expect(
      await createPosition({ actor: ACTOR, body: { centre_id: 1, role: "principal" } })
    ).toMatchObject({ ok: false, status: 422 });

    resetStaffSchemaCheckForTests();
    mockQuery.mockResolvedValueOnce(SCHEMA_ROWS);
    mockQuery.mockResolvedValueOnce([]); // centre lookup
    expect(
      await createPosition({ actor: ACTOR, body: { centre_id: 1, role: "pm" } })
    ).toMatchObject({ ok: false, status: 404 });
  });

  it("createPosition inserts a vacant seat (no scope clear)", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 8 }]); // centre
    expect(
      await createPosition({ actor: ACTOR, body: { centre_id: 8, role: "physics" } })
    ).toEqual({ ok: true });
    // A vacant seat goes through the transaction client; no occupant → no clear.
    const insertCall = mockClientQuery.mock.calls.at(-1)!;
    expect(insertCall[0]).toContain("INSERT INTO centre_positions");
    expect(insertCall[1]).toEqual([8, "physics", null]);
    expect(
      mockClientQuery.mock.calls.some(([sql]) =>
        String(sql).includes("SET school_codes = NULL")
      )
    ).toBe(false);
  });

  it("createPosition clears the occupant's explicit school scope (strict per-user)", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 8 }]); // centre
    mockQuery.mockResolvedValueOnce([{ id: 70 }]); // user
    mockQuery.mockResolvedValueOnce([{ level: 1 }]); // region-level guard (not level 2)
    mockQuery.mockResolvedValueOnce([]); // duplicate check (none)
    expect(
      await createPosition({ actor: ACTOR, body: { centre_id: 8, role: "physics", user_id: 70 } })
    ).toEqual({ ok: true });
    const insertCall = mockClientQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO centre_positions")
    )!;
    expect(insertCall[1]).toEqual([8, "physics", 70]);
    const clearCall = mockClientQuery.mock.calls.find(([sql]) =>
      String(sql).includes("SET school_codes = NULL, regions = NULL")
    )!;
    expect(clearCall[1]).toEqual([70]);
  });

  it("createPosition syncs teacher.subject_id when seated with a subject role", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 8 }]); // centre
    mockQuery.mockResolvedValueOnce([{ id: 70 }]); // user
    mockQuery.mockResolvedValueOnce([{ level: 1 }]); // region-level guard
    mockQuery.mockResolvedValueOnce([]); // duplicate check (none)
    mockClientQuery.mockResolvedValueOnce({ rows: [{ id: 900 }] }); // INSERT centre_positions
    mockClientQuery.mockResolvedValueOnce({ rows: [{ id: 2 }] }); // subject lookup → Chemistry
    expect(
      await createPosition({ actor: ACTOR, body: { centre_id: 8, role: "chemistry", user_id: 70 } })
    ).toEqual({ ok: true });
    const subjectLookup = mockClientQuery.mock.calls.find(([sql]) =>
      String(sql).includes("FROM subject WHERE LOWER(name")
    )!;
    expect(subjectLookup[1]).toEqual(["chemistry"]);
    const teacherUpdate = mockClientQuery.mock.calls.find(([sql]) =>
      String(sql).includes("UPDATE teacher SET subject_id")
    )!;
    expect(teacherUpdate[1]).toEqual([2, 70]);
  });

  it("createPosition does NOT touch teacher.subject_id for a PM-tier seat", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 8 }]); // centre
    mockQuery.mockResolvedValueOnce([{ id: 70 }]); // user
    mockQuery.mockResolvedValueOnce([{ level: 1 }]); // region-level guard
    mockQuery.mockResolvedValueOnce([]); // duplicate check (none)
    expect(
      await createPosition({ actor: ACTOR, body: { centre_id: 8, role: "pm", user_id: 70 } })
    ).toEqual({ ok: true });
    expect(
      mockClientQuery.mock.calls.some(([sql]) =>
        String(sql).includes("UPDATE teacher SET subject_id")
      )
    ).toBe(false);
  });

  it("createPosition rejects duplicate occupied seats", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 8 }]); // centre
    mockQuery.mockResolvedValueOnce([{ id: 70 }]); // user
    mockQuery.mockResolvedValueOnce([{ level: 1 }]); // region-level guard (not level 2)
    mockQuery.mockResolvedValueOnce([{ id: 44 }]); // duplicate
    expect(
      await createPosition({ actor: ACTOR, body: { centre_id: 8, role: "physics", user_id: 70 } })
    ).toMatchObject({ ok: false, status: 409 });
  });

  it("createPosition rejects seating a region-level (level-2) user", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 8 }]); // centre
    mockQuery.mockResolvedValueOnce([{ id: 70 }]); // user
    mockQuery.mockResolvedValueOnce([{ level: 2 }]); // region-level user → blocked
    expect(
      await createPosition({ actor: ACTOR, body: { centre_id: 8, role: "physics", user_id: 70 } })
    ).toMatchObject({ ok: false, status: 422 });
    // No transaction / insert happened.
    expect(mockClientQuery).not.toHaveBeenCalled();
  });

  it.each(["pmu_manager", "pmu_govt_school_user"])(
    "createPosition refuses to seat a %s user (409, no seat written)",
    async (pmuRole) => {
      mockSchemaReady();
      mockQuery.mockResolvedValueOnce([{ id: 8 }]); // centre
      mockQuery.mockResolvedValueOnce([{ id: 70 }]); // user
      mockQuery.mockResolvedValueOnce([{ level: 3, role: pmuRole }]); // live permission row
      mockQuery.mockResolvedValueOnce([]); // duplicate check (none)
      const result = await createPosition({ actor: ACTOR,
        body: { centre_id: 8, role: "physics", user_id: 70 },
      });
      expect(result).toMatchObject({
        ok: false,
        status: 409,
        error: "PMU users can't hold centre seats — their access is pinned to JNV NVS.",
      });
      expect(mockWithTransaction).not.toHaveBeenCalled();
      expect(mockClientQuery).not.toHaveBeenCalled();
    }
  );

  it.each(["blended_mentor", "blended_admin"])(
    "createPosition refuses to seat a %s user (409, no seat written)",
    async (blendedRole) => {
      mockSchemaReady();
      mockQuery.mockResolvedValueOnce([{ id: 8 }]); // centre
      mockQuery.mockResolvedValueOnce([{ id: 70 }]); // user
      mockQuery.mockResolvedValueOnce([{ level: 1, role: blendedRole }]); // live permission row
      mockQuery.mockResolvedValueOnce([]); // duplicate check (none)
      const result = await createPosition({ actor: ACTOR,
        body: { centre_id: 8, role: "physics", user_id: 70 },
      });
      expect(result).toMatchObject({
        ok: false,
        status: 409,
        error: "Blended Learning users can't hold centre seats — they have no School or centre access.",
      });
      expect(mockWithTransaction).not.toHaveBeenCalled();
      expect(mockClientQuery).not.toHaveBeenCalled();
    }
  );

  it.each(["blended_mentor", "blended_admin"])(
    "updatePosition refuses to fill a seat with a %s user (409, no seat written)",
    async (blendedRole) => {
      mockSchemaReady();
      mockQuery.mockResolvedValueOnce([
        { id: 44, centre_id: 8, role: "pm", user_id: null },
      ]); // vacant position
      seatOccupant = null;
      mockQuery.mockResolvedValueOnce([{ id: 70 }]); // user
      mockQuery.mockResolvedValueOnce([{ level: 1, role: blendedRole }]); // live permission row
      mockQuery.mockResolvedValueOnce([]); // duplicate check (none)
      const result = await updatePosition({ actor: ACTOR, id: 44, body: { user_id: 70 } });
      expect(result).toMatchObject({ ok: false, status: 409 });
      expect(mockWithTransaction).not.toHaveBeenCalled();
      expect(mockClientQuery).not.toHaveBeenCalled();
    }
  );

  it("createPosition refuses to seat an alumni_manager (409, no seat written)", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 8 }]); // centre
    mockQuery.mockResolvedValueOnce([{ id: 70 }]); // user
    mockQuery.mockResolvedValueOnce([{ level: 1, role: "alumni_manager" }]); // live permission row
    mockQuery.mockResolvedValueOnce([]); // duplicate check (none)
    const result = await createPosition({ actor: ACTOR,
      body: { centre_id: 8, role: "physics", user_id: 70 },
    });
    expect(result).toMatchObject({
      ok: false,
      status: 409,
      error: "Alumni Managers can't hold centre seats — their access is set in Admin → Users.",
    });
    expect(mockWithTransaction).not.toHaveBeenCalled();
    expect(mockClientQuery).not.toHaveBeenCalled();
  });

  it.each(["pmu_manager", "pmu_govt_school_user"])(
    "updatePosition refuses to fill a seat with a %s user (409, no seat written)",
    async (pmuRole) => {
      mockSchemaReady();
      mockQuery.mockResolvedValueOnce([
        { id: 44, centre_id: 8, role: "pm", user_id: null },
      ]); // vacant position
      seatOccupant = null;
      mockQuery.mockResolvedValueOnce([{ id: 70 }]); // user
      mockQuery.mockResolvedValueOnce([{ level: 3, role: pmuRole }]); // live permission row
      mockQuery.mockResolvedValueOnce([]); // duplicate check (none)
      const result = await updatePosition({ actor: ACTOR, id: 44, body: { user_id: 70 } });
      expect(result).toMatchObject({ ok: false, status: 409 });
      expect(mockWithTransaction).not.toHaveBeenCalled();
      expect(mockClientQuery).not.toHaveBeenCalled();
    }
  );

  it("updatePosition refuses to fill a vacant seat with an alumni_manager (409, no seat written)", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([
      { id: 44, centre_id: 8, role: "pm", user_id: null },
    ]); // vacant position
    seatOccupant = null;
    mockQuery.mockResolvedValueOnce([{ id: 70 }]); // user
    mockQuery.mockResolvedValueOnce([{ level: 1, role: "alumni_manager" }]); // live permission row
    mockQuery.mockResolvedValueOnce([]); // duplicate check (none)
    const result = await updatePosition({ actor: ACTOR, id: 44, body: { user_id: 70 } });
    expect(result).toMatchObject({
      ok: false,
      status: 409,
      error: "Alumni Managers can't hold centre seats — their access is set in Admin → Users.",
    });
    expect(mockWithTransaction).not.toHaveBeenCalled();
    expect(mockClientQuery).not.toHaveBeenCalled();
  });

  describe("seat guard matches permission rows by user_id or email", () => {
    type PermissionRow = {
      user_id: number | null;
      email: string;
      level: number;
      role: string;
    };

    // Fakes the guard's WHERE (user_id = $1 OR LOWER(email) = LOWER($2)) over
    // `rows` and records the SQL so the predicate itself can be asserted.
    function mockSeatGuard(rows: PermissionRow[]) {
      const seen: { sql: string; args: unknown[] } = { sql: "", args: [] };
      mockQuery.mockImplementationOnce((async (sql: string, args: unknown[]) => {
        seen.sql = sql;
        seen.args = args;
        const [userId, email] = args as [number, string];
        return rows
          .filter(
            (r) =>
              r.user_id === userId || r.email.toLowerCase() === email.toLowerCase()
          )
          .map((r) => ({ level: r.level, role: r.role, email_only: r.user_id !== userId }));
      }) as never);
      return seen;
    }

    function seatUser70(rows: PermissionRow[]) {
      mockSchemaReady();
      mockQuery.mockResolvedValueOnce([{ id: 8 }]); // centre
      mockQuery.mockResolvedValueOnce([{ id: 70, email: "Pmu.Lead@Example.org" }]); // user
      const seen = mockSeatGuard(rows);
      mockQuery.mockResolvedValueOnce([]); // duplicate check (none)
      return seen;
    }

    it.each(["pmu_manager", "pmu_govt_school_user"])(
      "createPosition refuses a %s row linked only by email (different case)",
      async (pmuRole) => {
        const seen = seatUser70([
          { user_id: null, email: "pmu.lead@example.org", level: 3, role: pmuRole },
        ]);
        const result = await createPosition({ actor: ACTOR,
          body: { centre_id: 8, role: "pm", user_id: 70 },
        });
        expect(result).toMatchObject({ ok: false, status: 409 });
        expect(seen.sql).toContain("user_id = $1 OR LOWER(email) = LOWER($2)");
        expect(seen.args).toEqual([70, "Pmu.Lead@Example.org"]);
        expect(mockWithTransaction).not.toHaveBeenCalled();
        expect(mockClientQuery).not.toHaveBeenCalled();
      }
    );

    it("createPosition still refuses a PMU row linked by user_id", async () => {
      seatUser70([
        { user_id: 70, email: "someone.else@example.org", level: 1, role: "pmu_manager" },
      ]);
      const result = await createPosition({ actor: ACTOR,
        body: { centre_id: 8, role: "pm", user_id: 70 },
      });
      expect(result).toMatchObject({ ok: false, status: 409 });
      expect(mockClientQuery).not.toHaveBeenCalled();
    });

    it("updatePosition refuses a PMU row linked only by email", async () => {
      mockSchemaReady();
      mockQuery.mockResolvedValueOnce([
        { id: 44, centre_id: 8, role: "pm", user_id: null },
      ]); // vacant position
      seatOccupant = null;
      mockQuery.mockResolvedValueOnce([{ id: 70, email: "Pmu.Lead@Example.org" }]); // user
      mockSeatGuard([
        { user_id: null, email: "PMU.LEAD@example.org", level: 3, role: "pmu_manager" },
      ]);
      mockQuery.mockResolvedValueOnce([]); // duplicate check (none)
      const result = await updatePosition({ actor: ACTOR, id: 44, body: { user_id: 70 } });
      expect(result).toMatchObject({ ok: false, status: 409 });
      expect(mockClientQuery).not.toHaveBeenCalled();
    });

    it("createPosition still seats a non-PMU user linked only by email", async () => {
      seatUser70([
        { user_id: null, email: "pmu.lead@example.org", level: 1, role: "program_manager" },
      ]);
      expect(
        await createPosition({ actor: ACTOR, body: { centre_id: 8, role: "pm", user_id: 70 } })
      ).toEqual({ ok: true });
    });

    it("keeps the region-level rule on user_id links only", async () => {
      seatUser70([
        { user_id: null, email: "pmu.lead@example.org", level: 2, role: "program_manager" },
      ]);
      expect(
        await createPosition({ actor: ACTOR, body: { centre_id: 8, role: "pm", user_id: 70 } })
      ).toEqual({ ok: true });
    });
  });

  it("updatePosition still seats a Program Manager", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([
      { id: 44, centre_id: 8, role: "pm", user_id: null },
    ]); // vacant position
    seatOccupant = null;
    mockQuery.mockResolvedValueOnce([{ id: 70 }]); // user
    mockQuery.mockResolvedValueOnce([{ level: 3, role: "program_manager" }]);
    mockQuery.mockResolvedValueOnce([]); // duplicate check (none)
    expect(await updatePosition({ actor: ACTOR, id: 44, body: { user_id: 70 } })).toEqual({
      ok: true,
    });
    const updateCall = mockClientQuery.mock.calls.find(([sql]) =>
      String(sql).includes("UPDATE centre_positions cp SET user_id = $1")
    )!;
    expect(updateCall[1]).toEqual([70, 44]);
  });

  it("updatePosition vacates a seat without clearing scope", async () => {
    mockSchemaReady();
    // Occupant 70 has another active seat, so vacating this one isn't a strand.
    mockQuery.mockResolvedValueOnce([
      { id: 44, centre_id: 8, role: "physics", user_id: 70 },
    ]);
    seatOccupant = 70;
    mockQuery.mockResolvedValueOnce([{ id: 99 }]); // isLastActiveSeat → not last
    expect(await updatePosition({ actor: ACTOR, id: 44, body: { user_id: null } })).toEqual({
      ok: true,
    });
    const updateCall = mockClientQuery.mock.calls.find(([sql]) =>
      String(sql).includes("UPDATE centre_positions cp SET user_id = $1")
    )!;
    expect(updateCall[1]).toEqual([null, 44]);
    const holisticCleanup = mockClientQuery.mock.calls.find(([sql]) =>
      String(sql).includes("holistic_mentorship_mentor_mentee_mappings")
    );
    expect(holisticCleanup?.[1]).toEqual([
      70,
      "af_lms_staff_management",
      "mentor_seat_changed",
      false,
      expect.any(Array),
    ]);
    expect(String(holisticCleanup?.[0])).toContain("NOT EXISTS");
    const advisoryLockIndex = mockClientQuery.mock.calls.findIndex(([sql]) =>
      String(sql).includes("pg_advisory_xact_lock")
    );
    const holisticCleanupIndex = mockClientQuery.mock.calls.findIndex(([sql]) =>
      String(sql).includes("holistic_mentorship_mentor_mentee_mappings")
    );
    expect(advisoryLockIndex).toBeGreaterThanOrEqual(0);
    expect(advisoryLockIndex).toBeLessThan(holisticCleanupIndex);
    expect(
      mockClientQuery.mock.calls.some(([sql]) =>
        String(sql).includes("SET school_codes = NULL")
      )
    ).toBe(false);
  });

  it("updatePosition refuses to vacate an occupant's only seat unless forced", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([
      { id: 44, centre_id: 8, role: "physics", user_id: 70 },
    ]); // position
    seatOccupant = 70;
    mockQuery.mockResolvedValueOnce([]); // isLastActiveSeat → no other seats → last
    const blocked = await updatePosition({ actor: ACTOR, id: 44, body: { user_id: null } });
    expect(blocked).toMatchObject({ ok: false, status: 409, code: "last_seat" });
    expect(mockClientQuery).not.toHaveBeenCalled();

    // With force the vacate proceeds (no last-seat check query needed).
    resetStaffSchemaCheckForTests();
    mockQuery.mockResolvedValueOnce(SCHEMA_ROWS);
    mockQuery.mockResolvedValueOnce([
      { id: 44, centre_id: 8, role: "physics", user_id: 70 },
    ]);
    seatOccupant = 70;
    expect(
      await updatePosition({ actor: ACTOR, id: 44, body: { user_id: null }, force: true })
    ).toEqual({ ok: true });
    expect(
      mockClientQuery.mock.calls.some(([sql]) =>
        String(sql).includes("UPDATE centre_positions cp SET user_id = $1")
      )
    ).toBe(true);
  });

  it("updatePosition fills a seat and clears the occupant's explicit scope", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([
      { id: 44, centre_id: 8, role: "physics", user_id: null },
    ]); // position
    seatOccupant = null;
    mockQuery.mockResolvedValueOnce([{ id: 70 }]); // user lookup
    mockQuery.mockResolvedValueOnce([{ level: 1 }]); // region-level guard (not level 2)
    mockQuery.mockResolvedValueOnce([]); // duplicate check (none)
    expect(await updatePosition({ actor: ACTOR, id: 44, body: { user_id: 70 } })).toEqual({
      ok: true,
    });
    const updateCall = mockClientQuery.mock.calls[0];
    expect(updateCall[0]).toContain("SET user_id = $1");
    expect(updateCall[1]).toEqual([70, 44]);
    const clearCall = mockClientQuery.mock.calls[1];
    expect(clearCall[0]).toContain("SET school_codes = NULL, regions = NULL");
    expect(clearCall[1]).toEqual([70]);
  });

  it("setUserRole updates every active seat for the person", async () => {
    mockSchemaReady();
    mockClientQuery.mockResolvedValueOnce({
      rows: [{ id: 44, old_role: "pm" }, { id: 51, old_role: "spm" }],
    }); // 2 seats updated, one already spm
    expect(
      await setUserRole({ body: { user_id: 70, role: "spm" }, actor: ACTOR })
    ).toEqual({ ok: true });
    const updateCall = mockClientQuery.mock.calls.find(([sql]) =>
      String(sql).includes("UPDATE centre_positions cp SET role = $1")
    )!;
    expect(updateCall[0]).toContain("WHERE user_id = $2 AND deleted_at IS NULL");
    expect(updateCall[1]).toEqual(["spm", 70]);
    // Only the seat whose role actually changed gets a history entry.
    expect(mockAppendSeatHistory).toHaveBeenCalledWith(
      expect.anything(),
      [44],
      { action: "role_changed", userId: 70, effectiveOn: null },
      ACTOR
    );
    // spm is a PM tier, not a subject — no teacher.subject_id write.
    expect(
      mockClientQuery.mock.calls.some(([sql]) =>
        String(sql).includes("UPDATE teacher SET subject_id")
      )
    ).toBe(false);
  });

  it("setUserRole syncs teacher.subject_id when set to a subject role", async () => {
    mockSchemaReady();
    mockClientQuery.mockResolvedValueOnce({ rows: [{ id: 44 }] }); // seat updated
    mockClientQuery.mockResolvedValueOnce({ rows: [{ id: 1 }] }); // subject lookup → Maths
    expect(
      await setUserRole({ actor: ACTOR, body: { user_id: 70, role: "maths" } })
    ).toEqual({ ok: true });
    const teacherUpdate = mockClientQuery.mock.calls.find(([sql]) =>
      String(sql).includes("UPDATE teacher SET subject_id")
    )!;
    expect(teacherUpdate[1]).toEqual([1, 70]);
  });

  it("setUserRole validates user_id and role", async () => {
    mockSchemaReady();
    expect(
      await setUserRole({ actor: ACTOR, body: { user_id: 0, role: "spm" } })
    ).toMatchObject({ ok: false, status: 422, fields: { user_id: expect.any(String) } });
    resetStaffSchemaCheckForTests();
    mockQuery.mockResolvedValueOnce(SCHEMA_ROWS);
    expect(
      await setUserRole({ actor: ACTOR, body: { user_id: 70, role: "principal" } })
    ).toMatchObject({ ok: false, status: 422, fields: { role: expect.any(String) } });
  });

  it("setUserRole 404s when the person holds no active seats", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([]); // no seats updated
    expect(
      await setUserRole({ actor: ACTOR, body: { user_id: 70, role: "spm" } })
    ).toMatchObject({ ok: false, status: 404 });
  });

  // --- app-role sync (user_permission.role driven by centre seats) ---

  // Locate the syncAppRoleFromSeats UPDATE among the transaction's queries.
  const appRoleUpdate = () =>
    mockClientQuery.mock.calls.find(([sql]) =>
      String(sql).includes("UPDATE user_permission") &&
      String(sql).includes("SET role = $2")
    );

  it("createPosition promotes Teachers without overwriting manually elevated roles", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 8 }]); // centre
    mockQuery.mockResolvedValueOnce([{ id: 70 }]); // user
    mockQuery.mockResolvedValueOnce([{ level: 1 }]); // region-level guard
    mockQuery.mockResolvedValueOnce([]); // duplicate check (none)
    mockClientQuery.mockResolvedValueOnce({ rows: [{ id: 900 }] }); // INSERT centre_positions
    mockClientQuery.mockResolvedValueOnce({ rows: [] }); // clearExplicitSchoolScope
    mockClientQuery.mockResolvedValueOnce({ rows: [{ n: 1 }] }); // has a PM-tier seat
    expect(
      await createPosition({ actor: ACTOR, body: { centre_id: 8, role: "apm", user_id: 70 } })
    ).toEqual({ ok: true });
    const roleUpdate = appRoleUpdate()!;
    expect(roleUpdate[1]).toEqual([70, "program_manager"]);
    // The narrow role band also preserves holistic_mentorship_admin.
    expect(String(roleUpdate[0])).toContain(
      "role IN ('teacher', 'program_manager')"
    );
  });

  it("app-role sync only moves between teacher and program_manager, so a PMU row keeps its role", async () => {
    // A PMU user can still be a seat's prior occupant (a legacy seat being
    // removed); the role re-derive must not touch their pinned role.
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 44, user_id: 70 }]); // position
    seatOccupant = 70;
    mockQuery.mockResolvedValueOnce([{ id: 99 }]); // isLastActiveSeat → not last
    expect(await deletePosition({ actor: ACTOR, id: 44 })).toEqual({ ok: true });
    const sql = String(appRoleUpdate()![0]);
    expect(sql).toContain("role IN ('teacher', 'program_manager')");
    expect(sql).not.toContain("pmu_");
  });

  it("createPosition keeps role at teacher for a subject seat (no PM seat)", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 8 }]); // centre
    mockQuery.mockResolvedValueOnce([{ id: 70 }]); // user
    mockQuery.mockResolvedValueOnce([{ level: 1 }]); // region-level guard
    mockQuery.mockResolvedValueOnce([]); // duplicate check (none)
    // SELECT-has-PM-seat falls through to the default mock ({ rows: [] }) → none.
    expect(
      await createPosition({ actor: ACTOR, body: { centre_id: 8, role: "physics", user_id: 70 } })
    ).toEqual({ ok: true });
    expect(appRoleUpdate()![1]).toEqual([70, "teacher"]);
  });

  it("setUserRole promotes to program_manager when set to a PM tier", async () => {
    mockSchemaReady();
    mockClientQuery.mockResolvedValueOnce({ rows: [{ id: 44 }] }); // seats updated
    mockClientQuery.mockResolvedValueOnce({ rows: [{ n: 1 }] }); // has a PM-tier seat
    expect(
      await setUserRole({ actor: ACTOR, body: { user_id: 70, role: "spm" } })
    ).toEqual({ ok: true });
    expect(appRoleUpdate()![1]).toEqual([70, "program_manager"]);
  });

  it("setUserRole demotes to teacher when all seats become subject roles", async () => {
    mockSchemaReady();
    mockClientQuery.mockResolvedValueOnce({ rows: [{ id: 44 }] }); // seats updated
    mockClientQuery.mockResolvedValueOnce({ rows: [{ id: 4 }] }); // subject lookup (physics)
    // SELECT-has-PM-seat → default mock ({ rows: [] }) → no PM tier left.
    expect(
      await setUserRole({ actor: ACTOR, body: { user_id: 70, role: "physics" } })
    ).toEqual({ ok: true });
    expect(appRoleUpdate()![1]).toEqual([70, "teacher"]);
  });

  it("updatePosition re-derives the prior occupant's role when a seat is vacated", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([
      { id: 44, centre_id: 8, role: "pm", user_id: 70 },
    ]); // position (occupied by 70)
    seatOccupant = 70;
    mockQuery.mockResolvedValueOnce([{ id: 99 }]); // isLastActiveSeat → not last
    expect(await updatePosition({ actor: ACTOR, id: 44, body: { user_id: null } })).toEqual({
      ok: true,
    });
    // 70 lost this PM seat; with no PM seat left (default mock) → teacher.
    expect(appRoleUpdate()![1]).toEqual([70, "teacher"]);
  });

  it("deletePosition demotes the occupant when their last PM seat is removed", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 44, user_id: 70 }]); // position
    seatOccupant = 70;
    mockQuery.mockResolvedValueOnce([{ id: 99 }]); // isLastActiveSeat → not last (subject seat remains)
    expect(await deletePosition({ actor: ACTOR, id: 44 })).toEqual({ ok: true });
    expect(appRoleUpdate()![1]).toEqual([70, "teacher"]);
  });

  it("deletePosition of a vacant seat touches no app role", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 44, user_id: null }]); // vacant position
    seatOccupant = null;
    expect(await deletePosition({ actor: ACTOR, id: 44 })).toEqual({ ok: true });
    expect(appRoleUpdate()).toBeUndefined();
  });

  // --- program_ids sync (user_permission.program_ids = union of seat programs) ---

  const progUpdate = () =>
    mockClientQuery.mock.calls.find(([sql]) =>
      String(sql).includes("UPDATE user_permission") &&
      String(sql).includes("SET program_ids")
    );
  // Route the transaction's client queries by SQL so the program_id SELECT can
  // return a controlled set regardless of call order.
  const routeClient = (programIds: number[], hasPmSeat = true) =>
    mockClientQuery.mockImplementation((sql: unknown) => {
      const s = String(sql);
      if (s.includes("SELECT DISTINCT c.program_id"))
        return Promise.resolve({ rows: programIds.map((program_id: number) => ({ program_id })) });
      if (s.includes("role = ANY")) return Promise.resolve({ rows: hasPmSeat ? [{ n: 1 }] : [] });
      return Promise.resolve(seatWriteRows(s) ?? { rows: [] });
    });

  it("createPosition sets program_ids to the union of the person's seat programs", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 8 }]); // centre
    mockQuery.mockResolvedValueOnce([{ id: 70 }]); // user
    mockQuery.mockResolvedValueOnce([{ level: 1 }]); // region-level guard
    mockQuery.mockResolvedValueOnce([]); // duplicate check
    routeClient([2, 1]); // active seats now span programs 1 and 2 (unsorted)
    expect(
      await createPosition({ actor: ACTOR, body: { centre_id: 8, role: "pm", user_id: 70 } })
    ).toEqual({ ok: true });
    const upd = progUpdate()!;
    expect(upd[1].slice(0, 2)).toEqual([70, [1, 2]]); // sorted union
    // Seat sync never shrinks either manually elevated admin role's Program scope.
    expect(String(upd[0])).toContain("role <> ALL($3::text[])");
    expect(upd[1][2]).toEqual(expect.arrayContaining(["admin", "holistic_mentorship_admin"]));
    expect(String(upd[0])).toContain("revoked_at IS NULL");
  });

  it("program_ids sync skips PMU, Blended Learning and Alumni Manager rows so their fixed scope survives", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 44, user_id: 70 }]); // position
    seatOccupant = 70;
    mockQuery.mockResolvedValueOnce([{ id: 99 }]); // isLastActiveSeat → not last
    routeClient([1]); // a remaining (legacy) seat in program 1
    expect(await deletePosition({ actor: ACTOR, id: 44 })).toEqual({ ok: true });
    const upd = progUpdate()!;
    expect(String(upd[0])).toContain("role <> ALL($3::text[])");
    expect(upd[1][2]).toEqual([
      "admin",
      "holistic_mentorship_admin",
      "pmu_manager",
      "pmu_govt_school_user",
      "blended_mentor",
      "blended_admin",
      "alumni_manager",
      "comms",
    ]);
  });

  it("deletePosition recomputes program_ids from the remaining seats", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 44, user_id: 70 }]); // position
    seatOccupant = 70;
    mockQuery.mockResolvedValueOnce([{ id: 99 }]); // isLastActiveSeat → not last
    routeClient([1]); // after removal only a program-1 seat remains
    expect(await deletePosition({ actor: ACTOR, id: 44 })).toEqual({ ok: true });
    expect(progUpdate()![1].slice(0, 2)).toEqual([70, [1]]);
  });

  it("does not touch program_ids when the person has no active seat", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 44, user_id: 70 }]); // position
    seatOccupant = 70;
    mockQuery.mockResolvedValueOnce([{ id: 99 }]); // isLastActiveSeat → not last
    routeClient([]); // no seats resolve to a program
    expect(await deletePosition({ actor: ACTOR, id: 44 })).toEqual({ ok: true });
    expect(progUpdate()).toBeUndefined();
  });

  it("createTeacher creates the user, teacher record, and seat", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([
      { id: 88, email: "t@x.org", full_name: "Pending Teacher", role: "teacher", level: 1, user_id: null },
    ]); // permission
    mockQuery.mockResolvedValueOnce([{ id: 4 }]); // subject exists
    mockQuery.mockResolvedValueOnce([{ id: 8 }]); // centre exists
    mockQuery.mockResolvedValueOnce([]); // teacher_id clash (none)
    mockQuery.mockResolvedValueOnce([]); // reuse-by-email (no existing user)
    mockClientQuery.mockResolvedValueOnce({ rows: [{ id: 500 }] }); // INSERT user
    expect(
      await createTeacher({ actor: ACTOR,
        body: { user_permission_id: 88, subject_id: 4, centre_id: 8, teacher_id: "af777" },
      })
    ).toEqual({ ok: true });
    const teacherInsert = mockClientQuery.mock.calls.find((c) =>
      String(c[0]).includes("INSERT INTO teacher")
    );
    expect(teacherInsert![1]).toEqual([500, 4, "AF777"]);
    const seatInsert = mockClientQuery.mock.calls.find((c) =>
      String(c[0]).includes("INSERT INTO centre_positions")
    );
    expect(seatInsert![1]).toEqual([8, "subject_tbd", 500]);
    // seat-as-source-of-truth: explicit scope cleared on seat creation
    expect(
      mockClientQuery.mock.calls.some((c) =>
        String(c[0]).includes("school_codes = NULL")
      )
    ).toBe(true);
  });

  it("createTeacher allows a blank AF id (not-yet-hired) and reuses an existing user", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([
      { id: 88, email: "t@x.org", full_name: "T", role: "teacher", level: 1, user_id: 70 },
    ]); // permission (already linked to a user)
    mockQuery.mockResolvedValueOnce([{ id: 4 }]); // subject
    mockQuery.mockResolvedValueOnce([{ id: 8 }]); // centre
    mockQuery.mockResolvedValueOnce([]); // teacher clash (none)
    expect(
      await createTeacher({ actor: ACTOR, body: { user_permission_id: 88, subject_id: 4, centre_id: 8 } })
    ).toEqual({ ok: true });
    const teacherInsert = mockClientQuery.mock.calls.find((c) =>
      String(c[0]).includes("INSERT INTO teacher")
    );
    expect(teacherInsert![1]).toEqual([70, 4, null]); // teacher_id null
  });

  it("createTeacher requires subject and centre", async () => {
    mockSchemaReady();
    expect(
      await createTeacher({ actor: ACTOR, body: { user_permission_id: 88 } })
    ).toMatchObject({
      ok: false,
      status: 422,
      fields: { subject_id: expect.any(String), centre_id: expect.any(String) },
    });
    expect(mockClientQuery).not.toHaveBeenCalled();
  });

  it("createTeacher rejects region-level users", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([
      { id: 88, email: "t@x.org", full_name: "T", role: "teacher", level: 2, user_id: 70 },
    ]);
    expect(
      await createTeacher({ actor: ACTOR, body: { user_permission_id: 88, subject_id: 4, centre_id: 8 } })
    ).toMatchObject({ ok: false, status: 422 });
    expect(mockClientQuery).not.toHaveBeenCalled();
  });

  it("createTeacher 409s when the person already has a teacher record", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([
      { id: 88, email: "t@x.org", full_name: "T", role: "teacher", level: 1, user_id: 70 },
    ]);
    mockQuery.mockResolvedValueOnce([{ id: 4 }]); // subject
    mockQuery.mockResolvedValueOnce([{ id: 8 }]); // centre
    mockQuery.mockResolvedValueOnce([{ id: 999 }]); // teacher clash → exists
    expect(
      await createTeacher({ actor: ACTOR, body: { user_permission_id: 88, subject_id: 4, centre_id: 8 } })
    ).toMatchObject({ ok: false, status: 409 });
    expect(mockClientQuery).not.toHaveBeenCalled();
  });

  it("createSeatedUser creates a teacher + permission + seat atomically", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 8, program_id: 2 }]); // centre + program
    mockQuery.mockResolvedValueOnce([]); // existing permission (none)
    mockQuery.mockResolvedValueOnce([]); // AF clash (none)
    mockClientQuery
      .mockResolvedValueOnce({ rows: [{ id: 600 }] }) // INSERT user_permission
      .mockResolvedValueOnce({ rows: [] }) // SELECT user (none)
      .mockResolvedValueOnce({ rows: [{ id: 700 }] }); // INSERT user
    expect(
      await createSeatedUser({ actor: ACTOR,
        body: {
          email: "new@x.org",
          full_name: "New Teach",
          kind: "teacher",
          centre_id: 8,
          subject_id: 4,
          af_id: "af9",
        },
      })
    ).toEqual({ ok: true });
    const permInsert = mockClientQuery.mock.calls.find((c) =>
      String(c[0]).includes("INSERT INTO user_permission")
    );
    expect(permInsert![1]).toEqual(["new@x.org", "teacher", [2], "New Teach"]);
    const teacherInsert = mockClientQuery.mock.calls.find((c) =>
      String(c[0]).includes("INSERT INTO teacher")
    );
    expect(teacherInsert![1]).toEqual([700, 4, "AF9"]);
    const seatInsert = mockClientQuery.mock.calls.find((c) =>
      String(c[0]).includes("INSERT INTO centre_positions")
    );
    expect(seatInsert![1]).toEqual([8, "subject_tbd", 700]);
  });

  it("createSeatedUser creates a PM/staff member + tier seat with their AF id", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 8, program_id: 2 }]); // centre
    mockQuery.mockResolvedValueOnce([]); // existing permission (none)
    mockQuery.mockResolvedValueOnce([]); // AF clash (none)
    mockClientQuery
      .mockResolvedValueOnce({ rows: [{ id: 601 }] }) // INSERT user_permission
      .mockResolvedValueOnce({ rows: [] }) // SELECT user (none)
      .mockResolvedValueOnce({ rows: [{ id: 701 }] }); // INSERT user
    expect(
      await createSeatedUser({ actor: ACTOR,
        body: { email: "pm@x.org", kind: "staff", role: "spm", centre_id: 8, af_id: "af1014" },
      })
    ).toEqual({ ok: true });
    const permInsert = mockClientQuery.mock.calls.find((c) =>
      String(c[0]).includes("INSERT INTO user_permission")
    );
    expect(permInsert![1]).toEqual(["pm@x.org", "program_manager", [2], null]);
    const staffInsert = mockClientQuery.mock.calls.find((c) =>
      String(c[0]).includes("INSERT INTO staff")
    );
    expect(staffInsert![1]).toEqual([701, "AF1014"]);
    const seatInsert = mockClientQuery.mock.calls.find((c) =>
      String(c[0]).includes("INSERT INTO centre_positions")
    );
    expect(seatInsert![1]).toEqual([8, "spm", 701]);
  });

  it("createSeatedUser re-adds a deleted PM with their own AF id (reactivates the dormant staff row)", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 8, program_id: 2 }]); // centre
    mockQuery.mockResolvedValueOnce([]); // existing permission (none — was deleted)
    // AF clash: the only staff row holding AF123 is this person's own dormant
    // one, which the query must exclude by the email's user.
    mockQuery.mockImplementationOnce(async (sql: string, params: unknown[]) =>
      sql.includes('FROM "user" WHERE LOWER(email) = LOWER($2)') &&
      params[1] === "back@x.org"
        ? []
        : [{ id: 55 }]
    );
    mockClientQuery
      .mockResolvedValueOnce({ rows: [{ id: 606 }] }) // INSERT user_permission
      .mockResolvedValueOnce({ rows: [{ id: 246197 }] }) // SELECT user (exists by email)
      .mockResolvedValueOnce({ rows: [] }) // UPDATE user_permission user_id
      .mockResolvedValueOnce({ rows: [{ id: 55 }] }); // dormant staff row exists
    expect(
      await createSeatedUser({ actor: ACTOR,
        body: { email: "back@x.org", kind: "staff", role: "apm", centre_id: 8, af_id: "AF123" },
      })
    ).toEqual({ ok: true });
    const staffUpdate = mockClientQuery.mock.calls.find((c) =>
      String(c[0]).includes("UPDATE staff SET")
    );
    expect(staffUpdate![1]).toEqual(["AF123", 55]);
  });

  it("createSeatedUser requires an AF id for PM/staff roles (staff.employee_code is NOT NULL)", async () => {
    mockSchemaReady();
    expect(
      await createSeatedUser({ actor: ACTOR,
        body: { email: "apm@x.org", kind: "staff", role: "apm", centre_id: 8 },
      })
    ).toMatchObject({
      ok: false,
      status: 422,
      fields: { af_id: "AF id is required for PM and staff roles" },
    });
    expect(mockClientQuery).not.toHaveBeenCalled();
  });

  it("createSeatedUser creates an APC: teacher record, 'apc' seat, no subject", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 8, program_id: 2 }]); // centre
    mockQuery.mockResolvedValueOnce([]); // existing permission (none)
    mockClientQuery
      .mockResolvedValueOnce({ rows: [{ id: 603 }] }) // INSERT user_permission
      .mockResolvedValueOnce({ rows: [] }) // SELECT user (none)
      .mockResolvedValueOnce({ rows: [{ id: 702 }] }); // INSERT user
    expect(
      await createSeatedUser({ actor: ACTOR,
        body: {
          email: "apc@x.org",
          full_name: "Apc Person",
          kind: "apc",
          centre_id: 8,
        },
      })
    ).toEqual({ ok: true });
    // An APC is a teacher record with role 'teacher' on the permission.
    const permInsert = mockClientQuery.mock.calls.find((c) =>
      String(c[0]).includes("INSERT INTO user_permission")
    );
    expect(permInsert![1]).toEqual(["apc@x.org", "teacher", [2], "Apc Person"]);
    const teacherInsert = mockClientQuery.mock.calls.find((c) =>
      String(c[0]).includes("INSERT INTO teacher")
    );
    expect(teacherInsert![1]).toEqual([702, null, null]); // subject + AF both blank
    const seatInsert = mockClientQuery.mock.calls.find((c) =>
      String(c[0]).includes("INSERT INTO centre_positions")
    );
    expect(seatInsert![1]).toEqual([8, "apc", 702]);
  });

  it("createSeatedUser keeps a subject on an APC when one is chosen", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 8, program_id: 2 }]); // centre
    mockQuery.mockResolvedValueOnce([]); // existing permission (none)
    mockClientQuery
      .mockResolvedValueOnce({ rows: [{ id: 604 }] }) // INSERT user_permission
      .mockResolvedValueOnce({ rows: [] }) // SELECT user (none)
      .mockResolvedValueOnce({ rows: [{ id: 703 }] }); // INSERT user
    expect(
      await createSeatedUser({ actor: ACTOR,
        body: { email: "apc2@x.org", kind: "apc", centre_id: 8, subject_id: 2 },
      })
    ).toEqual({ ok: true });
    const teacherInsert = mockClientQuery.mock.calls.find((c) =>
      String(c[0]).includes("INSERT INTO teacher")
    );
    expect(teacherInsert![1]).toEqual([703, 2, null]);
    const seatInsert = mockClientQuery.mock.calls.find((c) =>
      String(c[0]).includes("INSERT INTO centre_positions")
    );
    expect(seatInsert![1]).toEqual([8, "apc", 703]); // still an APC seat
  });

  it("createSeatedUser refuses an email that already exists", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 8, program_id: 2 }]); // centre
    mockQuery.mockResolvedValueOnce([{ id: 593 }]); // existing permission → conflict
    expect(
      await createSeatedUser({ actor: ACTOR,
        body: { email: "dup@x.org", kind: "teacher", centre_id: 8, subject_id: 4 },
      })
    ).toMatchObject({ ok: false, status: 409 });
    expect(mockClientQuery).not.toHaveBeenCalled();
  });

  it("createSeatedUser reactivates a dormant teacher record instead of duplicating (re-add after delete)", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 8, program_id: 2 }]); // centre
    mockQuery.mockResolvedValueOnce([]); // existing permission (none — was deleted)
    mockClientQuery
      .mockResolvedValueOnce({ rows: [{ id: 602 }] }) // INSERT user_permission
      .mockResolvedValueOnce({ rows: [{ id: 246195 }] }) // SELECT user (exists by email)
      .mockResolvedValueOnce({ rows: [] }) // UPDATE user_permission user_id
      .mockResolvedValueOnce({ rows: [{ id: 3098 }] }); // dormant teacher row exists
    expect(
      await createSeatedUser({ actor: ACTOR,
        body: { email: "orphan@x.org", kind: "teacher", centre_id: 8, subject_id: 4 },
      })
    ).toEqual({ ok: true });
    // Reuses the dormant row — no duplicate teacher inserted.
    expect(
      mockClientQuery.mock.calls.some((c) =>
        String(c[0]).includes("UPDATE teacher SET")
      )
    ).toBe(true);
    expect(
      mockClientQuery.mock.calls.some((c) =>
        String(c[0]).includes("INSERT INTO teacher")
      )
    ).toBe(false);
  });

  it("createSeatedUser preserves a dormant subject for a subject-less APC", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 8, program_id: 2 }]); // centre
    mockQuery.mockResolvedValueOnce([]); // existing permission (none — was deleted)
    mockClientQuery
      .mockResolvedValueOnce({ rows: [{ id: 605 }] }) // INSERT user_permission
      .mockResolvedValueOnce({ rows: [{ id: 246196 }] }) // SELECT user (exists by email)
      .mockResolvedValueOnce({ rows: [] }) // UPDATE user_permission user_id
      .mockResolvedValueOnce({ rows: [{ id: 3099 }] }); // dormant teacher row exists

    expect(
      await createSeatedUser({ actor: ACTOR,
        body: { email: "dormant-apc@x.org", kind: "apc", centre_id: 8 },
      })
    ).toEqual({ ok: true });

    const teacherUpdate = mockClientQuery.mock.calls.find((c) =>
      String(c[0]).includes("UPDATE teacher SET")
    );
    expect(teacherUpdate![0]).toContain(
      "subject_id = COALESCE($1, subject_id)"
    );
    expect(teacherUpdate![1]).toEqual([null, null, 3099]);
    const seatInsert = mockClientQuery.mock.calls.find((c) =>
      String(c[0]).includes("INSERT INTO centre_positions")
    );
    expect(seatInsert![1]).toEqual([8, "apc", 246196]);
  });

  it("createSeatedUser blocks a centre with no program", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 8, program_id: null }]); // no program
    expect(
      await createSeatedUser({ actor: ACTOR,
        body: { email: "x@x.org", kind: "teacher", centre_id: 8, subject_id: 4 },
      })
    ).toMatchObject({ ok: false, status: 422, fields: { centre_id: expect.any(String) } });
    expect(mockClientQuery).not.toHaveBeenCalled();
  });

  it("createSeatedUser requires a subject for teachers and a valid tier for staff", async () => {
    mockSchemaReady();
    expect(
      await createSeatedUser({ actor: ACTOR, body: { email: "x@x.org", kind: "teacher", centre_id: 8 } })
    ).toMatchObject({ ok: false, status: 422, fields: { subject_id: expect.any(String) } });
    resetStaffSchemaCheckForTests();
    mockQuery.mockResolvedValueOnce(SCHEMA_ROWS);
    expect(
      await createSeatedUser({ actor: ACTOR,
        body: { email: "x@x.org", kind: "staff", role: "principal", centre_id: 8 },
      })
    ).toMatchObject({ ok: false, status: 422, fields: { role: expect.any(String) } });
    expect(mockClientQuery).not.toHaveBeenCalled();
  });

  it("getSubjectOptions returns id + English label", async () => {
    mockQuery.mockResolvedValueOnce([
      { id: 4, name: "Physics" },
      { id: 2, name: "Chemistry" },
    ]);
    expect(await getSubjectOptions()).toEqual([
      { id: 4, name: "Physics" },
      { id: 2, name: "Chemistry" },
    ]);
  });

  it("deletePosition soft-deletes a vacant seat", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 44, user_id: null }]); // vacant seat
    seatOccupant = null;
    expect(await deletePosition({ actor: ACTOR, id: 44 })).toEqual({ ok: true });
    // Soft-delete now runs inside the transaction (so the role re-derive is atomic).
    expect(
      mockClientQuery.mock.calls.some(([sql]) =>
        String(sql).includes("SET deleted_at = now()")
      )
    ).toBe(true);
  });

  it("deletePosition refuses to delete an occupant's only seat unless forced", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 44, user_id: 70 }]); // occupied seat
    seatOccupant = 70;
    mockQuery.mockResolvedValueOnce([]); // isLastActiveSeat → last
    expect(await deletePosition({ actor: ACTOR, id: 44 })).toMatchObject({
      ok: false,
      status: 409,
      code: "last_seat",
    });

    resetStaffSchemaCheckForTests();
    mockQuery.mockResolvedValueOnce(SCHEMA_ROWS);
    mockQuery.mockResolvedValueOnce([{ id: 44, user_id: 70 }]); // occupied seat (force skips the last-seat check)
    seatOccupant = 70;
    expect(await deletePosition({ actor: ACTOR, id: 44, force: true })).toEqual({ ok: true });
    expect(
      mockClientQuery.mock.calls.some(([sql]) =>
        String(sql).includes("SET deleted_at = now()")
      )
    ).toBe(true);
  });
});

describe("change history", () => {
  it("records a seat swap as vacated (leaver) then assigned (new occupant) on the effective date", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([
      { id: 44, centre_id: 8, role: "physics", user_id: 60 },
    ]); // position, held by 60
    seatOccupant = 60;
    mockQuery.mockResolvedValueOnce([{ id: 70 }]); // user lookup
    mockQuery.mockResolvedValueOnce([{ level: 1 }]); // region-level guard
    mockQuery.mockResolvedValueOnce([]); // duplicate check
    expect(
      await updatePosition({
        id: 44,
        body: { user_id: 70, effective_on: "2026-11-15" },
        actor: ACTOR,
      })
    ).toEqual({ ok: true });
    expect(mockAppendSeatHistory.mock.calls.map((c) => c.slice(1))).toEqual([
      [[44], { action: "vacated", userId: 60, effectiveOn: "2026-11-15" }, ACTOR],
      [[44], { action: "assigned", userId: 70, effectiveOn: "2026-11-15" }, ACTOR],
    ]);
  });

  it("refuses a malformed effective date before writing anything", async () => {
    mockSchemaReady();
    expect(
      await updatePosition({ id: 44, body: { user_id: 70, effective_on: "15/11/2026" }, actor: ACTOR })
    ).toMatchObject({ ok: false, status: 422, fields: { effective_on: expect.any(String) } });
    expect(mockWithTransaction).not.toHaveBeenCalled();
    expect(mockAppendSeatHistory).not.toHaveBeenCalled();
  });

  it("createPosition records the new occupant as assigned; a vacant seat gets no entry", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 8 }]); // centre
    expect(
      await createPosition({ body: { centre_id: 8, role: "physics", user_id: null }, actor: ACTOR })
    ).toEqual({ ok: true });
    expect(mockAppendSeatHistory).not.toHaveBeenCalled();

    // Schema check is cached after the first call.
    mockQuery.mockResolvedValueOnce([{ id: 8 }]); // centre
    mockQuery.mockResolvedValueOnce([{ id: 70 }]); // user
    mockQuery.mockResolvedValueOnce([{ level: 1 }]); // region-level guard
    mockQuery.mockResolvedValueOnce([]); // duplicate check
    expect(
      await createPosition({
        body: { centre_id: 8, role: "physics", user_id: 70, effective_on: "2026-12-01" },
        actor: ACTOR,
      })
    ).toEqual({ ok: true });
    expect(mockAppendSeatHistory).toHaveBeenCalledWith(
      expect.anything(),
      [900],
      { action: "assigned", userId: 70, effectiveOn: "2026-12-01" },
      ACTOR
    );
  });

  it("deletePosition records the deletion with the occupant", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 44, user_id: 70 }]); // position
    seatOccupant = 70;
    mockQuery.mockResolvedValueOnce([{ id: 45 }]); // not the last seat
    expect(await deletePosition({ id: 44, actor: ACTOR })).toEqual({ ok: true });
    expect(mockAppendSeatHistory).toHaveBeenCalledWith(
      expect.anything(),
      [44],
      { action: "deleted", userId: 70, effectiveOn: null },
      ACTOR
    );
  });

  it("refuses (422) a seat change dated before the seat's last recorded change", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 44, centre_id: 8, role: "physics", user_id: 60 }]); // position
    mockQuery.mockResolvedValueOnce([{ id: 70 }]); // user lookup
    mockQuery.mockResolvedValueOnce([{ level: 1 }]); // region-level guard
    mockQuery.mockResolvedValueOnce([]); // duplicate check
    mockSeatDateConflict.mockResolvedValueOnce("2026-12-01");
    expect(
      await updatePosition({ id: 44, body: { user_id: 70, effective_on: "2026-11-01" }, actor: ACTOR })
    ).toMatchObject({ ok: false, status: 422, fields: { effective_on: expect.stringContaining("2026-12-01") } });
    expect(mockSeatDateConflict).toHaveBeenCalledWith(expect.any(Function), { seatId: 44 }, "2026-11-01");
    expect(mockWithTransaction).not.toHaveBeenCalled();
  });

  it("refuses an exit dated before a seat's last change, or outside the allowed range", async () => {
    mockSchemaReady();
    expect(
      await updateStaffMember({ id: 5, body: { exit_date: "2999-01-01" }, actor: ACTOR })
    ).toMatchObject({ ok: false, status: 422, fields: { exit_date: expect.stringContaining("Exit date") } });

    mockQuery.mockResolvedValueOnce([{ id: 5, user_id: 70 }]); // staff row
    mockSeatDateConflict.mockResolvedValueOnce("2026-12-01");
    expect(
      await updateStaffMember({ id: 5, body: { exit_date: "2026-11-30" }, actor: ACTOR })
    ).toMatchObject({ ok: false, status: 422, fields: { exit_date: expect.stringContaining("2026-12-01") } });
    expect(mockSeatDateConflict).toHaveBeenCalledWith(expect.any(Function), { userId: 70 }, "2026-11-30");
    expect(mockWithTransaction).not.toHaveBeenCalled();
  });

  it("updatePosition returns 404 when the seat is gone by the time it is locked", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 44, centre_id: 8, role: "physics", user_id: null }]); // position
    mockQuery.mockResolvedValueOnce([{ id: 70 }]); // user lookup
    mockQuery.mockResolvedValueOnce([{ level: 1 }]); // region-level guard
    mockQuery.mockResolvedValueOnce([]); // duplicate check
    mockClientQuery.mockImplementation(async () => ({ rows: [] })); // locked write matched no live seat
    expect(
      await updatePosition({ id: 44, body: { user_id: 70 }, actor: ACTOR })
    ).toMatchObject({ ok: false, status: 404 });
    expect(mockAppendSeatHistory).not.toHaveBeenCalled();
  });

  it("deletePosition returns 404 when the seat was already deleted", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 44, user_id: 70 }]); // position
    mockQuery.mockResolvedValueOnce([{ id: 45 }]); // not the last seat
    mockClientQuery.mockImplementation(async () => ({ rows: [] })); // soft-delete matched nothing
    expect(await deletePosition({ id: 44, actor: ACTOR })).toMatchObject({ ok: false, status: 404 });
    expect(mockAppendSeatHistory).not.toHaveBeenCalled();
  });

  it("setUserRole records the role change on the chosen date", async () => {
    mockSchemaReady();
    mockClientQuery.mockResolvedValueOnce({ rows: [{ id: 44, old_role: "pm" }] });
    expect(
      await setUserRole({ body: { user_id: 70, role: "spm", effective_on: "2026-11-01" }, actor: ACTOR })
    ).toEqual({ ok: true });
    expect(mockAppendSeatHistory).toHaveBeenCalledWith(
      expect.anything(),
      [44],
      { action: "role_changed", userId: 70, effectiveOn: "2026-11-01" },
      ACTOR
    );
  });

  it("createStaffMember and createTeacher only complete a live (not revoked) permission row", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([]); // revoked row is not found
    expect(
      await createStaffMember({ body: { user_permission_id: 600, employee_code: "AF123" }, actor: ACTOR })
    ).toMatchObject({ ok: false, status: 404 });
    mockQuery.mockResolvedValueOnce([]);
    expect(
      await createTeacher({ body: { user_permission_id: 600, subject_id: 4, centre_id: 8 }, actor: ACTOR })
    ).toMatchObject({ ok: false, status: 404 });
    const lookups = mockQuery.mock.calls.filter(([sql]) =>
      String(sql).includes("FROM user_permission WHERE id = $1")
    );
    expect(lookups).toHaveLength(2);
    for (const [sql] of lookups) expect(String(sql)).toContain("revoked_at IS NULL");
    expect(mockWithTransaction).not.toHaveBeenCalled();
  });

  it("a staff exit vacates every seat as of the exit date and revokes access with history", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 5, user_id: 70 }]); // staff row
    mockClientQuery.mockImplementation(async (sql: unknown) =>
      String(sql).includes("UPDATE centre_positions SET user_id = NULL")
        ? { rows: [{ id: 44 }, { id: 45 }] }
        : { rows: [] }
    );
    expect(
      await updateStaffMember({ id: 5, body: { exit_date: "2026-11-30" }, actor: ACTOR })
    ).toEqual({ ok: true });
    expect(mockAppendSeatHistory).toHaveBeenCalledWith(
      expect.anything(),
      [44, 45],
      { action: "vacated", userId: 70, effectiveOn: "2026-11-30", reason: "exit" },
      ACTOR
    );
    expect(mockWithPermissionHistory).toHaveBeenCalledWith(
      expect.anything(),
      { ids: [500] },
      ACTOR,
      expect.any(Function),
      "exit"
    );
  });

  it("an exit also revokes an access row matched only by email, and skips history when none is live", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 5, user_id: 70 }]); // staff row
    livePermissionIds = [500, 501]; // 501: added in Admin → Users, user_id NULL
    await updateStaffMember({ id: 5, body: { exit_date: "2026-11-30" }, actor: ACTOR });
    const revoke = mockClientQuery.mock.calls.find(([sql]) =>
      String(sql).includes("SET revoked_at = now()")
    );
    expect(revoke?.[0]).toContain("WHERE id = ANY($1::bigint[]) AND revoked_at IS NULL");
    expect(revoke?.[1]).toEqual([[500, 501]]);

    vi.clearAllMocks();
    resetStaffSchemaCheckForTests();
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 5, user_id: 70 }]);
    livePermissionIds = [];
    await updateStaffMember({ id: 5, body: { exit_date: "2026-11-30" }, actor: ACTOR });
    expect(mockWithPermissionHistory).not.toHaveBeenCalled();
  });

  it("createSeatedUser re-grants a revoked permission row instead of refusing or inserting", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 8, program_id: 2 }]); // centre
    mockQuery.mockResolvedValueOnce([{ id: 600, revoked: true }]); // revoked row for this email
    permissionRowInTx = { id: 600, revoked: true };
    mockClientQuery
      .mockResolvedValueOnce({ rows: [] }) // re-grant UPDATE (inside withPermissionHistory)
      .mockResolvedValueOnce({ rows: [{ id: 700 }] }); // SELECT user (found)
    expect(
      await createSeatedUser({
        body: { email: "back@x.org", full_name: "Back Again", kind: "teacher", centre_id: 8, subject_id: 4 },
        actor: ACTOR,
      })
    ).toEqual({ ok: true });
    expect(
      mockClientQuery.mock.calls.some((c) => String(c[0]).includes("INSERT INTO user_permission"))
    ).toBe(false);
    const regrant = mockClientQuery.mock.calls.find((c) =>
      String(c[0]).includes("revoked_at = NULL")
    );
    expect(regrant![1]).toEqual(["teacher", [2], "Back Again", 600]);
    expect(mockRecordPermissionGranted).not.toHaveBeenCalled();
  });

  it("createSeatedUser still refuses an email with a live permission row", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 8, program_id: 2 }]); // centre
    mockQuery.mockResolvedValueOnce([{ id: 600, revoked: false }]); // live row
    expect(
      await createSeatedUser({
        body: { email: "live@x.org", full_name: "Live", kind: "teacher", centre_id: 8, subject_id: 4 },
        actor: ACTOR,
      })
    ).toMatchObject({ ok: false, status: 409 });
  });

  it("createSeatedUser returns 409, writing nothing, when someone added the person meanwhile", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 8, program_id: 2 }]); // centre
    mockQuery.mockResolvedValueOnce([{ id: 600, revoked: true }]); // revoked when checked
    permissionRowInTx = { id: 600, revoked: false }; // re-granted by another admin before the lock
    expect(
      await createSeatedUser({
        body: { email: "back@x.org", full_name: "Back", kind: "teacher", centre_id: 8, subject_id: 4 },
        actor: ACTOR,
      })
    ).toMatchObject({ ok: false, status: 409 });
    expect(mockClientQuery).not.toHaveBeenCalled();
    expect(mockAppendSeatHistory).not.toHaveBeenCalled();
  });

  it("createSeatedUser records a brand-new permission row as granted", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 8, program_id: 2 }]); // centre
    mockQuery.mockResolvedValueOnce([]); // no permission row
    mockClientQuery
      .mockResolvedValueOnce({ rows: [{ id: 600 }] }) // INSERT user_permission
      .mockResolvedValueOnce({ rows: [] }) // SELECT user (none)
      .mockResolvedValueOnce({ rows: [{ id: 700 }] }); // INSERT user
    expect(
      await createSeatedUser({
        body: { email: "new@x.org", full_name: "New", kind: "teacher", centre_id: 8, subject_id: 4 },
        actor: ACTOR,
      })
    ).toEqual({ ok: true });
    expect(mockRecordPermissionGranted).toHaveBeenCalledWith(
      expect.anything(),
      600,
      ACTOR,
      "added in Staff Management"
    );
  });
  it("refuses (422) seating a person before their last recorded change at that centre", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 8 }]); // centre
    mockQuery.mockResolvedValueOnce([{ id: 70 }]); // user
    mockQuery.mockResolvedValueOnce([{ level: 1 }]); // region-level guard
    mockQuery.mockResolvedValueOnce([]); // duplicate check
    mockPersonCentreDateConflict.mockResolvedValueOnce("2026-11-30");
    expect(
      await createPosition({
        actor: ACTOR,
        body: { centre_id: 8, role: "pm", user_id: 70, effective_on: "2026-11-20" },
      })
    ).toMatchObject({
      ok: false,
      status: 422,
      fields: { effective_on: expect.stringContaining("at this centre (2026-11-30)") },
    });
    expect(mockPersonCentreDateConflict).toHaveBeenCalledWith(
      expect.any(Function),
      { userId: 70, centreId: 8 },
      "2026-11-20"
    );
    expect(mockWithTransaction).not.toHaveBeenCalled();
  });

  it("checks a returning person's earlier stint when Staff Add re-adds them", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 8, program_id: 2 }]); // centre
    mockQuery.mockResolvedValueOnce([{ id: 600, revoked: true }]); // revoked row for this email
    mockQuery.mockResolvedValueOnce([]); // AF id clash (none)
    returningUserId = 70;
    mockPersonCentreDateConflict.mockResolvedValueOnce("2026-11-30");
    expect(
      await createSeatedUser({
        body: { email: "back@x.org", full_name: "Back", kind: "staff", role: "pm", centre_id: 8, af_id: "AF123", effective_on: "2026-11-20" },
        actor: ACTOR,
      })
    ).toMatchObject({ ok: false, status: 422 });
    expect(mockPersonCentreDateConflict).toHaveBeenCalledWith(
      expect.any(Function),
      { userId: 70, centreId: 8 },
      "2026-11-20"
    );
    expect(mockWithTransaction).not.toHaveBeenCalled();
  });

  it("checks the new occupant's earlier stint when a seat is filled, but not when it is vacated", async () => {
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 44, centre_id: 8, role: "pm", user_id: null }]); // position
    mockQuery.mockResolvedValueOnce([{ id: 70 }]); // user lookup
    mockQuery.mockResolvedValueOnce([{ level: 1 }]); // region-level guard
    mockQuery.mockResolvedValueOnce([]); // duplicate check
    mockPersonCentreDateConflict.mockResolvedValueOnce("2026-11-30");
    expect(
      await updatePosition({ id: 44, body: { user_id: 70, effective_on: "2026-11-20" }, actor: ACTOR })
    ).toMatchObject({ ok: false, status: 422 });

    resetStaffSchemaCheckForTests();
    mockPersonCentreDateConflict.mockClear();
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 44, centre_id: 8, role: "pm", user_id: 70 }]); // position
    mockQuery.mockResolvedValueOnce([{ id: 45 }]); // not the last seat
    seatOccupant = 70;
    expect(await updatePosition({ id: 44, body: { user_id: null }, actor: ACTOR })).toEqual({ ok: true });
    expect(mockPersonCentreDateConflict).not.toHaveBeenCalled();
  });

  it("names a person-wide date conflict as the person's, not one seat's", async () => {
    mockSchemaReady();
    mockSeatDateConflict.mockResolvedValueOnce("2026-12-01");
    expect(
      await setUserRole({ body: { user_id: 70, role: "spm", effective_on: "2026-11-01" }, actor: ACTOR })
    ).toMatchObject({ status: 422, error: expect.stringContaining("this person's seats'") });
  });

  it("only re-scopes and renames live access rows", async () => {
    mockSchemaReady();
    mockClientQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    expect(
      await updateStaffName({ actor: ACTOR, body: { permission_id: 12, full_name: "Asha" } })
    ).toMatchObject({ status: 404 });
    expect(mockClientQuery.mock.calls[0][0]).toContain("WHERE id = $2 AND revoked_at IS NULL");

    resetStaffSchemaCheckForTests();
    mockSchemaReady();
    mockQuery.mockResolvedValueOnce([{ id: 8 }]); // centre
    mockQuery.mockResolvedValueOnce([{ id: 70 }]); // user
    mockQuery.mockResolvedValueOnce([{ level: 1 }]); // region-level guard
    mockQuery.mockResolvedValueOnce([]); // duplicate check
    await createPosition({ actor: ACTOR, body: { centre_id: 8, role: "physics", user_id: 70 } });
    expect(mockWithPermissionHistory).toHaveBeenCalledWith(
      expect.anything(),
      { userId: 70, liveOnly: true },
      ACTOR,
      expect.any(Function),
      "seated: school scope comes from seats"
    );
  });
});
