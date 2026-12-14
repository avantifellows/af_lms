import { beforeEach, describe, expect, it, vi } from "vitest";

// `PATCH /api/admin/nvs-exams/[id]` (#613, PRD §7 "Switch state") through the
// real admin guard, permission layer, NVS exam list, rules and DB Service
// client. Only the session, the Postgres boundary (`query()` and the
// transaction's client) and global `fetch` (the DB Service) are stubbed. The
// stub database keeps the rows, so a test reads what was stored afterwards,
// and its transactions run one at a time, as the row lock makes them. Expected
// values are written by hand from the PRD's switch table, never recomputed.
const { mockQuery, mockWithTransaction, mockGetServerSession, mockFetch } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockWithTransaction: vi.fn(),
  mockGetServerSession: vi.fn(),
  mockFetch: vi.fn(),
}));
vi.mock("next-auth", () => ({ getServerSession: mockGetServerSession }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/db", () => ({ query: mockQuery, withTransaction: mockWithTransaction }));

import { PATCH } from "./route";

const email = "admin@avantifellows.org";

/** One NVS Exam as the stub database holds it: its config row joined to its occurrence and exam. */
interface StoredExam {
  id: number;
  exam_occurrence_id: number;
  exam_id: number;
  exam_name: string;
  exam_session: number | null;
  exam_preparing_for: string | null;
  year: number;
  opens_on: string | null;
  closes_on: string | null;
  visible: boolean;
  to_record_off: boolean;
  updated_by: string | null;
}

const stored = (overrides: Partial<StoredExam> = {}): StoredExam => ({
  id: 8,
  exam_occurrence_id: 508,
  exam_id: 108,
  exam_name: "NEET",
  exam_session: null,
  exam_preparing_for: "Medical",
  year: 2027,
  opens_on: null,
  closes_on: null,
  visible: true,
  to_record_off: false,
  updated_by: null,
  ...overrides,
});

let permissionRow: Record<string, unknown> | null;
let exams: StoredExam[];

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

const asRow = (exam: StoredExam) => ({
  ...exam,
  id: String(exam.id),
  exam_occurrence_id: String(exam.exam_occurrence_id),
  exam_id: String(exam.exam_id),
});

const isConfigWrite = (sql: string) => /UPDATE\s+lms_nvs_exam_config/i.test(sql);

/** The stub database: answers each statement the way Postgres would for the rows above. */
async function database(sql: string, params: unknown[] = []) {
  if (sql.includes("FROM user_permission")) return permissionRow ? [permissionRow] : [];
  if (isConfigWrite(sql)) {
    // UPDATE lms_nvs_exam_config SET visible = $2, to_record_off = $3, updated_by = $4 WHERE id = $1
    const [id, visible, toRecordOff, updatedBy] = params;
    const exam = exams.find((row) => row.id === Number(id));
    if (!exam) return [];
    Object.assign(exam, { visible, to_record_off: toRecordOff, updated_by: updatedBy });
    return [{ id: String(exam.id) }];
  }
  if (sql.includes("lms_nvs_exam_config")) {
    // The year's list, or one exam of it by id.
    const byId = /c\.id\s*=\s*\$/.test(sql);
    const year = Number(byId ? params[1] : params[0]);
    return exams
      .filter((exam) => exam.year === year && (!byId || exam.id === Number(params[0])))
      .map(asRow);
  }
  return [];
}

/** The transaction's client: the same stub database, answering as `pg` does. */
const transactionClient = {
  query: async (sql: string, params: unknown[] = []) => ({ rows: await mockQuery(sql, params) }),
};

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

/** The stub DB Service: an occurrence PATCH stores the dates sent. */
async function dbService(url: string, init: RequestInit) {
  const match = /\/exam_occurrence\/(\d+)$/.exec(url);
  if (match && init.method === "PATCH") {
    const body = JSON.parse(String(init.body));
    const exam = exams.find((row) => row.exam_occurrence_id === Number(match[1]));
    if (!exam) return new Response("not found", { status: 404 });
    exam.opens_on = body.registration_start_date;
    exam.closes_on = body.registration_end_date;
    return ok({ id: exam.exam_occurrence_id, ...body });
  }
  return new Response("unexpected", { status: 500 });
}

function patch(body: unknown, id = "8") {
  const request = new Request(`http://localhost/api/admin/nvs-exams/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return PATCH(request, { params: Promise.resolve({ id }) });
}

const examById = (id = 8) => exams.find((exam) => exam.id === id)!;

/** The exam as the answer gives it: the changed exam only. */
async function answered(res: Response, id = 8) {
  const body = await res.json();
  expect(body.exam.id).toBe(id);
  return body.exam;
}

const configWrites = () => mockQuery.mock.calls.filter(([sql]) => isConfigWrite(String(sql)));

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  // today = 10 Dec 2026 (IST): 12:00 noon IST.
  vi.setSystemTime(new Date("2026-12-10T06:30:00.000Z"));
  vi.stubEnv("DB_SERVICE_URL", "http://db-service.test/api");
  vi.stubEnv("DB_SERVICE_TOKEN", "test-token");
  mockGetServerSession.mockResolvedValue({ user: { email } });
  permissionRow = permission("admin");
  exams = [stored()];
  mockQuery.mockImplementation(database);
  // As withTransaction does, one transaction at a time on the exam's row (its
  // `FOR UPDATE` lock): COMMIT after the callback, ROLLBACK when it throws.
  let rowLock: Promise<unknown> = Promise.resolve();
  mockWithTransaction.mockImplementation((fn: (client: typeof transactionClient) => Promise<unknown>) => {
    const run = rowLock.then(() => fn(transactionClient));
    rowLock = run.catch(() => undefined);
    return run;
  });
  mockFetch.mockImplementation(dbService);
  vi.stubGlobal("fetch", mockFetch);
});

describe("PATCH /api/admin/nvs-exams/[id] — the In To record switch", () => {
  it("turns the switch off on an open, visible exam: to_record_off is stored and the answer shows it off", async () => {
    exams = [stored({ opens_on: "2026-12-01", closes_on: "2026-12-28" })];

    const res = await patch({ inToRecord: false });

    expect(res.status).toBe(200);
    expect(examById()).toMatchObject({ visible: true, to_record_off: true, updated_by: email });
    expect(await answered(res)).toMatchObject({ id: 8, windowState: "open", inToRecord: false, visible: true });
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

describe("PATCH /api/admin/nvs-exams/[id] — the switch table, today = 10 Dec 2026", () => {
  it("turns the switch back on: to_record_off becomes false", async () => {
    exams = [stored({ opens_on: "2026-11-01", closes_on: "2026-11-28", to_record_off: true })];

    const res = await patch({ inToRecord: true });

    expect(res.status).toBe(200);
    expect(examById()).toMatchObject({ to_record_off: false, updated_by: email });
    expect(await answered(res)).toMatchObject({ windowState: "closed", inToRecord: true });
  });

  it("can switch an exam off on its opening day", async () => {
    exams = [stored({ opens_on: "2026-12-10", closes_on: "2026-12-20" })];

    const res = await patch({ inToRecord: false });

    expect(res.status).toBe(200);
    expect(examById().to_record_off).toBe(true);
  });

  it.each([
    ["hidden, though open", { opens_on: "2026-12-01", closes_on: "2026-12-28", visible: false }],
    ["opening soon", { opens_on: "2026-12-11", closes_on: "2026-12-28" }],
    ["without a Closes date", { opens_on: "2026-12-01", closes_on: null }],
    ["without an Opens date", { opens_on: null, closes_on: "2026-12-28" }],
    ["without dates", {}],
  ])("refuses to toggle the switch of an exam %s with 409, and changes nothing", async (_label, overrides) => {
    exams = [stored(overrides)];
    const before = { ...examById() };

    for (const inToRecord of [true, false]) {
      const res = await patch({ inToRecord });
      expect(res.status).toBe(409);
    }

    expect(examById()).toEqual(before);
    expect(configWrites()).toEqual([]);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("turns on by itself at Opens: an exam with dates set ahead is on once today reaches Opens", async () => {
    exams = [stored()];

    let res = await patch({ opensOn: "2026-12-12", closesOn: "2026-12-31" });
    expect(await answered(res)).toMatchObject({ windowState: "opening_soon", inToRecord: false });

    // Two days later, on the opening day.
    vi.setSystemTime(new Date("2026-12-12T06:30:00.000Z"));
    res = await patch({ visible: true });
    expect(await answered(res)).toMatchObject({ windowState: "open", inToRecord: true });
    expect(examById().to_record_off).toBe(false);
  });

  it("keeps a manual off when Closes changes later", async () => {
    exams = [stored({ opens_on: "2026-12-01", closes_on: "2026-12-20", to_record_off: true })];

    const res = await patch({ opensOn: "2026-12-01", closesOn: "2027-01-15" });

    expect(res.status).toBe(200);
    expect(examById()).toMatchObject({ closes_on: "2027-01-15", to_record_off: true, updated_by: email });
    expect(await answered(res)).toMatchObject({ windowState: "open", inToRecord: false });
  });

  it("keeps a manual off when Opens moves earlier, still in the past", async () => {
    exams = [stored({ opens_on: "2026-12-01", closes_on: "2026-12-20", to_record_off: true })];

    await patch({ opensOn: "2026-11-25", closesOn: "2026-12-20" });

    expect(examById().to_record_off).toBe(true);
  });

  it("resets a manual off when Opens moves into the future", async () => {
    exams = [stored({ opens_on: "2026-12-01", closes_on: "2026-12-20", to_record_off: true })];

    const res = await patch({ opensOn: "2026-12-15", closesOn: "2026-12-20" });

    expect(examById()).toMatchObject({ opens_on: "2026-12-15", to_record_off: false });
    expect(await answered(res)).toMatchObject({ windowState: "opening_soon", inToRecord: false });

    // At the new Opens it turns on by itself.
    vi.setSystemTime(new Date("2026-12-15T06:30:00.000Z"));
    const later = await patch({ opensOn: "2026-12-15", closesOn: "2026-12-20" });
    expect(await answered(later)).toMatchObject({ windowState: "open", inToRecord: true });
  });

  it.each([
    ["Closes", { opensOn: "2026-12-01", closesOn: null }],
    ["Opens", { opensOn: null, closesOn: "2026-12-20" }],
    ["both dates", { opensOn: null, closesOn: null }],
  ])("resets a manual off when %s is cleared, and the exam is Dates not set", async (_label, dates) => {
    exams = [stored({ opens_on: "2026-12-01", closes_on: "2026-12-20", to_record_off: true })];

    const res = await patch(dates);

    expect(res.status).toBe(200);
    expect(examById()).toMatchObject({ opens_on: dates.opensOn, closes_on: dates.closesOn, to_record_off: false });
    expect(await answered(res)).toMatchObject({ windowState: "dates_not_set", inToRecord: false });
  });

  it("saves one date alone; the exam stays Dates not set", async () => {
    const res = await patch({ opensOn: "2026-12-01", closesOn: null });

    expect(res.status).toBe(200);
    expect(examById()).toMatchObject({ opens_on: "2026-12-01", closes_on: null, to_record_off: false });
    expect(await answered(res)).toMatchObject({ opensOn: "2026-12-01", closesOn: null, windowState: "dates_not_set" });
  });

  it("hides an exam without touching to_record_off, whether on or off", async () => {
    exams = [
      stored({ opens_on: "2026-12-01", closes_on: "2026-12-20", to_record_off: true }),
      stored({ id: 9, exam_occurrence_id: 509, exam_name: "CA", opens_on: "2026-12-01", closes_on: "2026-12-20" }),
    ];

    const off = await patch({ visible: false });
    const on = await patch({ visible: false }, "9");

    expect(examById(8)).toMatchObject({ visible: false, to_record_off: true, updated_by: email });
    expect(examById(9)).toMatchObject({ visible: false, to_record_off: false, updated_by: email });
    expect(await answered(off, 8)).toMatchObject({ visible: false, inToRecord: false });
    expect(await answered(on, 9)).toMatchObject({ visible: false, inToRecord: false });
  });

  it("leaves the switch off when an exam is made visible after it opened, until an Admin turns it on", async () => {
    // Hidden while on: to_record_off was false.
    exams = [stored({ opens_on: "2026-12-01", closes_on: "2026-12-20", visible: false })];

    const res = await patch({ visible: true });

    expect(examById()).toMatchObject({ visible: true, to_record_off: true, updated_by: email });
    expect(await answered(res)).toMatchObject({ visible: true, windowState: "open", inToRecord: false });

    const turnedOn = await patch({ inToRecord: true });
    expect(await answered(turnedOn)).toMatchObject({ inToRecord: true });
  });

  it("leaves the switch off when a closed exam is made visible", async () => {
    exams = [stored({ opens_on: "2026-11-01", closes_on: "2026-11-28", visible: false })];

    const res = await patch({ visible: true });

    expect(examById().to_record_off).toBe(true);
    expect(await answered(res)).toMatchObject({ windowState: "closed", inToRecord: false });
  });

  it("turns the switch on by itself when an exam made visible before it opens reaches Opens", async () => {
    // Hidden after a manual off.
    exams = [stored({ opens_on: "2026-12-15", closes_on: "2026-12-31", visible: false, to_record_off: true })];

    const res = await patch({ visible: true });

    expect(examById()).toMatchObject({ visible: true, to_record_off: false });
    expect(await answered(res)).toMatchObject({ windowState: "opening_soon", inToRecord: false });

    vi.setSystemTime(new Date("2026-12-15T06:30:00.000Z"));
    const later = await patch({ visible: true });
    expect(await answered(later)).toMatchObject({ windowState: "open", inToRecord: true });
  });

  it("makes a Dates not set exam visible with the override off", async () => {
    exams = [stored({ visible: false, to_record_off: true })];

    await patch({ visible: true });

    expect(examById()).toMatchObject({ visible: true, to_record_off: false });
  });

  it("changes nothing on the switch when an already visible exam is asked to be visible", async () => {
    exams = [stored({ opens_on: "2026-12-01", closes_on: "2026-12-20", to_record_off: true })];

    await patch({ visible: true });

    expect(examById()).toMatchObject({ visible: true, to_record_off: true });
  });
});

describe("PATCH /api/admin/nvs-exams/[id] — dates through the DB Service", () => {
  it("sends exactly one DB Service request: PATCH of the occurrence with both dates", async () => {
    await patch({ opensOn: "2026-12-01", closesOn: "2026-12-20" });

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe("http://db-service.test/api/exam_occurrence/508");
    expect(init.method).toBe("PATCH");
    expect(init.headers).toMatchObject({ Authorization: "Bearer test-token", "Content-Type": "application/json" });
    expect(JSON.parse(init.body)).toEqual({
      registration_start_date: "2026-12-01",
      registration_end_date: "2026-12-20",
    });
  });

  it("sends null to clear a date", async () => {
    exams = [stored({ opens_on: "2026-12-01", closes_on: "2026-12-20" })];

    await patch({ opensOn: "2026-12-01", closesOn: null });

    expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toEqual({
      registration_start_date: "2026-12-01",
      registration_end_date: null,
    });
  });

  it.each([
    ["refuses", () => mockFetch.mockResolvedValue(new Response('{"errors":{}}', { status: 422 }))],
    ["fails", () => mockFetch.mockResolvedValue(new Response("boom", { status: 500 }))],
    ["cannot be reached", () => mockFetch.mockRejectedValue(new TypeError("fetch failed"))],
  ])("answers 502 and leaves the config row as it was when the DB Service %s", async (_label, failDbService) => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    exams = [stored({ opens_on: "2026-12-01", closes_on: "2026-12-20", to_record_off: true, updated_by: "earlier@avantifellows.org" })];
    const before = { ...examById() };
    failDbService();

    const res = await patch({ opensOn: "2026-12-15", closesOn: "2026-12-20" });

    expect(res.status).toBe(502);
    expect(examById()).toEqual(before);
    expect(configWrites()).toEqual([]);
    // The error message only.
    for (const call of errorSpy.mock.calls) expect(call.join(" ")).not.toMatch(/2026-12-15|508/);
    errorSpy.mockRestore();
  });

  it.each([
    ["the day before Opens", { opensOn: "2026-12-20", closesOn: "2026-12-19" }],
    ["months before Opens", { opensOn: "2027-01-10", closesOn: "2026-12-01" }],
  ])("refuses Closes %s with 400 and no DB Service call", async (_label, dates) => {
    const res = await patch(dates);

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ error: "Closes cannot be before Opens" });
    expect(mockFetch).not.toHaveBeenCalled();
    expect(configWrites()).toEqual([]);
  });

  it("accepts Opens and Closes on the same day", async () => {
    const res = await patch({ opensOn: "2026-12-20", closesOn: "2026-12-20" });

    expect(res.status).toBe(200);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});

describe("PATCH /api/admin/nvs-exams/[id] — guard and request", () => {
  it("answers 401 when signed out, before any data read", async () => {
    mockGetServerSession.mockResolvedValue(null);

    const res = await patch({ visible: false });

    expect(res.status).toBe(401);
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes("lms_nvs_exam_config"))).toBe(false);
    expect(examById().visible).toBe(true);
  });

  it.each([
    ["a read-only admin", permission("admin", { read_only: true })],
    ["a PMU Manager", permission("pmu_manager")],
    ["a PMU Govt School User", permission("pmu_govt_school_user")],
    ["a teacher", permission("teacher")],
    ["an account with no permission row", null],
  ])("answers 403 to %s and changes nothing", async (_label, row) => {
    permissionRow = row;
    exams = [stored({ opens_on: "2026-12-01", closes_on: "2026-12-20" })];
    const before = { ...examById() };

    for (const body of [{ visible: false }, { inToRecord: false }, { opensOn: "2026-12-02", closesOn: "2026-12-20" }]) {
      const res = await patch(body);
      expect(res.status).toBe(403);
    }

    expect(examById()).toEqual(before);
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes("lms_nvs_exam_config"))).toBe(false);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("answers 404 for an exam that is not on this year's list", async () => {
    exams = [stored(), stored({ id: 20, exam_occurrence_id: 520, year: 2026 })];

    expect((await patch({ visible: false }, "99")).status).toBe(404);
    expect((await patch({ visible: false }, "20")).status).toBe(404);
    expect(configWrites()).toEqual([]);
  });

  it.each([
    ["no change", {}],
    ["two changes", { visible: false, inToRecord: false }],
    ["only Opens", { opensOn: "2026-12-01" }],
    ["a date that is not a date", { opensOn: "2026-02-30", closesOn: null }],
    ["a date with a time", { opensOn: "2026-12-01T00:00:00Z", closesOn: null }],
    // QA-06: partial years a date input reports while a year is typed, and years outside 2000–2100.
    ["a partial year 0002", { opensOn: "0002-01-15", closesOn: null }],
    ["a partial year 0202", { opensOn: "0202-01-15", closesOn: null }],
    ["a partial year 0202 as Closes", { opensOn: "2026-12-01", closesOn: "0202-01-31" }],
    ["a year before 2000", { opensOn: "1999-12-31", closesOn: null }],
    ["a year after 2100", { opensOn: null, closesOn: "2101-01-01" }],
    ["visible as text", { visible: "false" }],
    ["an unknown field", { examPreparingFor: "CA" }],
    ["not JSON", "{"],
  ])("answers 400 to %s", async (_label, body) => {
    const res = await patch(body);

    expect(res.status).toBe(400);
    expect(configWrites()).toEqual([]);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("answers 400 to an id that is not a number", async () => {
    expect((await patch({ visible: false }, "abc")).status).toBe(400);
  });
});

describe("PATCH /api/admin/nvs-exams/[id] — two Admins at once, and a half-finished save", () => {
  it("reads the exam under a row lock in the transaction that writes it", async () => {
    await patch({ visible: false });

    const read = mockQuery.mock.calls.map(([sql]) => String(sql)).find((sql) => /c\.id\s*=\s*\$1/.test(sql));
    expect(read).toMatch(/FOR UPDATE OF c/);
    expect(mockWithTransaction).toHaveBeenCalledTimes(1);
  });

  it("keeps a hide made while a dates change waits on the DB Service: the dates save never writes visible back", async () => {
    exams = [stored({ opens_on: "2026-12-01", closes_on: "2026-12-20", to_record_off: true })];
    let answerDbService!: () => void;
    mockFetch.mockImplementationOnce(
      (url: string, init: RequestInit) =>
        new Promise<Response>((resolve) => {
          answerDbService = () => void dbService(url, init).then(resolve);
        }),
    );

    // Admin A changes Closes; the DB Service is slow. Admin B hides the exam meanwhile.
    const datesSave = patch({ opensOn: "2026-12-01", closesOn: "2027-01-15" });
    await vi.waitFor(() => expect(answerDbService).toBeTypeOf("function"));
    const hide = patch({ visible: false });
    // Give the hide every chance to read and write before the DB Service answers.
    await new Promise((resolve) => setTimeout(resolve, 20));
    answerDbService();

    expect((await datesSave).status).toBe(200);
    expect((await hide).status).toBe(200);
    expect(examById()).toMatchObject({ closes_on: "2027-01-15", visible: false, to_record_off: true });
  });

  it("keeps both of two switch changes sent at once: In To record off, then hidden", async () => {
    exams = [stored({ opens_on: "2026-12-01", closes_on: "2026-12-20" })];

    const [off, hidden] = await Promise.all([patch({ inToRecord: false }), patch({ visible: false })]);

    expect(off.status).toBe(200);
    expect(hidden.status).toBe(200);
    expect(examById()).toMatchObject({ visible: false, to_record_off: true });
  });

  it("answers the changed exam as stored without reading the year's list again", async () => {
    exams = [
      stored({ opens_on: "2026-12-01", closes_on: "2026-12-20" }),
      stored({ id: 9, exam_occurrence_id: 509, exam_name: "CA" }),
    ];

    const res = await patch({ opensOn: "2026-12-01", closesOn: "2027-01-15" });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      exam: {
        id: 8,
        name: "NEET",
        examPreparingFor: "Medical",
        opensOn: "2026-12-01",
        closesOn: "2027-01-15",
        windowState: "open",
        inToRecord: true,
        visible: true,
      },
    });
    const listReads = mockQuery.mock.calls.filter(([sql]) => /eo\.year\s*=\s*\$1/.test(String(sql)));
    expect(listReads).toEqual([]);
  });

  it("says the dates were saved when the config write fails after the DB Service stored them", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    exams = [stored({ opens_on: "2026-12-01", closes_on: "2026-12-20", to_record_off: true })];
    mockQuery.mockImplementation(async (sql: string, params: unknown[] = []) => {
      if (isConfigWrite(sql)) throw new Error("connection terminated");
      return database(sql, params);
    });

    const res = await patch({ opensOn: "2026-12-15", closesOn: "2026-12-20" });

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      error: "The dates were saved, but In To record was not updated. Please save the dates again.",
      datesSaved: true,
    });
    // The DB Service holds the new dates; the config row is as it was.
    expect(examById()).toMatchObject({ opens_on: "2026-12-15", to_record_off: true, updated_by: null });
    expect(errorSpy).toHaveBeenCalledWith("NVS Exam change failed after its dates were saved:", "connection terminated");
    errorSpy.mockRestore();
  });

  it("answers 500 with nothing saved when a switch write fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockQuery.mockImplementation(async (sql: string, params: unknown[] = []) => {
      if (isConfigWrite(sql)) throw new Error("connection terminated");
      return database(sql, params);
    });

    const res = await patch({ visible: false });

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Failed to change the NVS Exam" });
    expect(examById().visible).toBe(true);
    errorSpy.mockRestore();
  });
});
