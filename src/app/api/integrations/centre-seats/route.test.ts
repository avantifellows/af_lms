import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { mockQuery } = vi.hoisted(() => ({ mockQuery: vi.fn() }));
vi.mock("@/lib/db", () => ({ query: mockQuery }));

import { GET } from "./route";

const TOKEN = "test-token-0123456789abcdef";

function req(path = "/api/integrations/centre-seats", auth?: string) {
  return new NextRequest(`http://localhost${path}`, {
    headers: auth ? { authorization: auth } : {},
  });
}

const seatRow = {
  id: "11",
  role: "physics",
  centre_id: "5",
  centre_name: "JNV Adilabad CoE",
  centre_is_active: true,
  program_id: "2",
  program_name: "JNV CoE",
  user_id: "99",
  first_name: "Asha",
  last_name: " Rao ",
  teacher_code: "AF123",
  staff_code: null,
  subject: "Physics",
  hr_code: "HR-1",
  notes: null,
  inserted_at: "2026-06-12T10:00:00Z",
  updated_at: "2026-12-07T13:01:10Z",
  deleted_at: null,
  history: [
    { action: "assigned", user_id: 99, effective_on: "2026-12-07", by: "pm@avantifellows.org", source: "af_lms_staff_management", reason: null },
    { action: "vacated", user_id: 98, effective_on: "2026-12-01", by: "admin@avantifellows.org", reason: "exit" },
  ],
};

describe("GET /api/integrations/centre-seats", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("INTEGRATION_CENTRE_SEATS_TOKEN", TOKEN);
    mockQuery.mockResolvedValue([seatRow, { ...seatRow, id: "12", user_id: null, first_name: null, last_name: null, teacher_code: null, subject: null }]);
  });
  afterEach(() => vi.unstubAllEnvs());

  it("answers 503 and reads nothing when the token isn't configured", async () => {
    vi.stubEnv("INTEGRATION_CENTRE_SEATS_TOKEN", "");
    const res = await GET(req(undefined, `Bearer ${TOKEN}`));
    expect(res.status).toBe(503);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("answers 503 when the token is only whitespace", async () => {
    vi.stubEnv("INTEGRATION_CENTRE_SEATS_TOKEN", "   ");
    expect((await GET(req(undefined, `Bearer ${TOKEN}`))).status).toBe(503);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("answers 401 and reads nothing without a token or with a wrong one", async () => {
    const sameLength = "x".repeat(TOKEN.length);
    for (const auth of [undefined, "Bearer nope", `Bearer ${sameLength}`, TOKEN, `Basic ${TOKEN}`, "Bearer "]) {
      const res = await GET(req(undefined, auth));
      expect(res.status).toBe(401);
      expect(res.headers.get("www-authenticate")).toBe("Bearer");
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("accepts the scheme in any case and a token with surrounding spaces", async () => {
    expect((await GET(req(undefined, `bearer ${TOKEN}`))).status).toBe(200);
    expect((await GET(req(undefined, `Bearer   ${TOKEN}  `))).status).toBe(200);
  });

  it("returns a JSON 500, logged, when the database read fails", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    mockQuery.mockRejectedValue(new Error("connection refused"));
    const res = await GET(req(undefined, `Bearer ${TOKEN}`));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Internal error" });
    expect(err).toHaveBeenCalledWith("[integrations/centre-seats]", expect.any(Error));
    err.mockRestore();
  });

  it("picks one teacher row per person, so no seat is duplicated", async () => {
    await GET(req(undefined, `Bearer ${TOKEN}`));
    const sql = mockQuery.mock.calls[0][0] as string;
    expect(sql).toMatch(/LEFT JOIN LATERAL \(\s*SELECT tt\.teacher_id, tt\.subject_id FROM teacher tt[\s\S]*LIMIT 1\) t ON true/);
    expect(sql).not.toMatch(/LEFT JOIN teacher t\s/);
  });

  it("maps a seat with no program, and falls back to the staff code", async () => {
    mockQuery.mockResolvedValue([{ ...seatRow, program_id: null, program_name: null, teacher_code: null, staff_code: "AF900", subject: null, history: null }]);
    const body = await (await GET(req(undefined, `Bearer ${TOKEN}`))).json();
    expect(body.seats[0].centre.program).toBeNull();
    expect(body.seats[0].occupant).toEqual({ user_id: 99, name: "Asha Rao", af_code: "AF900", subject: null });
    expect(body.seats[0].history).toEqual([]);
  });

  it("returns active seats with centre, occupant and history; occupants carry no email", async () => {
    const res = await GET(req(undefined, `Bearer ${TOKEN}`));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(mockQuery).toHaveBeenCalledWith(expect.stringContaining("centre_positions"), [false]);
    const body = await res.json();
    expect(body.seats[0]).toEqual({
      id: 11,
      role: "physics",
      centre: { id: 5, name: "JNV Adilabad CoE", is_active: true, program: { id: 2, name: "JNV CoE" } },
      occupant: { user_id: 99, name: "Asha Rao", af_code: "AF123", subject: "Physics" },
      hr_code: "HR-1",
      notes: null,
      inserted_at: "2026-06-12T10:00:00Z",
      updated_at: "2026-12-07T13:01:10Z",
      deleted_at: null,
      history: [
        { action: "assigned", user_id: 99, effective_on: "2026-12-07", source: "af_lms_staff_management", reason: null },
        { action: "vacated", user_id: 98, effective_on: "2026-12-01", reason: "exit" },
      ],
    });
    // no admin email anywhere in the payload
    expect(JSON.stringify(body)).not.toContain("@avantifellows.org");
    expect(body.seats[1].occupant).toBeNull();
    expect(Object.keys(body.seats[0].occupant)).not.toContain("email");
  });

  it("leaves out inactive centres unless the historical view is asked for", async () => {
    await GET(req(undefined, `Bearer ${TOKEN}`));
    expect(mockQuery.mock.calls[0][0]).toContain("c.is_active IS TRUE");
    expect(mockQuery.mock.calls[0][1]).toEqual([false]);
    mockQuery.mockResolvedValue([{ ...seatRow, centre_is_active: false }]);
    const body = await (await GET(req("/api/integrations/centre-seats?include_deleted=1", `Bearer ${TOKEN}`))).json();
    expect(mockQuery.mock.calls[1][1]).toEqual([true]);
    expect(body.seats[0].centre.is_active).toBe(false);
  });

  it("includes deleted seats only when asked", async () => {
    mockQuery.mockResolvedValue([{ ...seatRow, deleted_at: "2026-12-01T05:00:00Z" }]);
    for (const v of ["1", "true", "TRUE"]) {
      mockQuery.mockClear();
      const res = await GET(req(`/api/integrations/centre-seats?include_deleted=${v}`, `Bearer ${TOKEN}`));
      expect(res.status).toBe(200);
      expect(mockQuery).toHaveBeenCalledWith(expect.any(String), [true]);
      expect((await res.json()).seats[0].deleted_at).toBe("2026-12-01T05:00:00Z");
    }
    mockQuery.mockClear();
    await GET(req("/api/integrations/centre-seats?include_deleted=0", `Bearer ${TOKEN}`));
    expect(mockQuery).toHaveBeenCalledWith(expect.any(String), [false]);
  });

  it("refuses an unrecognised include_deleted value instead of ignoring it", async () => {
    const res = await GET(req("/api/integrations/centre-seats?include_deleted=yes", `Bearer ${TOKEN}`));
    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });
});
