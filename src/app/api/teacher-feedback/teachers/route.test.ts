import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/quiz-session-access", () => ({ canAccessQuizSessionSchool: vi.fn() }));
vi.mock("@/lib/teacher-feedback-access", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/teacher-feedback-access")>();
  // requireCentreScope stays real: it is a pure permission check, and stubbing it
  // would make these suites pass regardless of whether the routes enforce it.
  return { ...actual, authenticateTeacherFeedback: vi.fn() };
});
vi.mock("@/lib/db", () => ({ query: vi.fn() }));

import { NextRequest } from "next/server";
import { canAccessQuizSessionSchool } from "@/lib/quiz-session-access";
import { authenticateTeacherFeedback } from "@/lib/teacher-feedback-access";
import { query } from "@/lib/db";
import { GET } from "./route";

const mockAuth = vi.mocked(authenticateTeacherFeedback);
const mockSchool = vi.mocked(canAccessQuizSessionSchool);
const mockQuery = vi.mocked(query);

const PERMISSION = { email: "pm@avantifellows.org", level: 3 } as never;
const denied = (status: number) => ({
  ok: false as const,
  response: Response.json({ error: "x" }, { status }) as never,
});

function req(centreId?: string) {
  const url = centreId
    ? `http://localhost/api/teacher-feedback/teachers?centre_id=${centreId}`
    : "http://localhost/api/teacher-feedback/teachers";
  return new NextRequest(new URL(url));
}

beforeEach(() => {
  vi.resetAllMocks();
  mockAuth.mockResolvedValue({ ok: true, permission: PERMISSION });
  mockSchool.mockResolvedValue(true);
});

describe("GET /api/teacher-feedback/teachers", () => {
  it("401 when unauthenticated", async () => {
    mockAuth.mockResolvedValue(denied(401));
    expect((await GET(req("40"))).status).toBe(401);
  });

  it("403 when lacking edit access", async () => {
    mockAuth.mockResolvedValue(denied(403));
    expect((await GET(req("40"))).status).toBe(403);
  });

  it("400 when centre_id missing", async () => {
    expect((await GET(req())).status).toBe(400);
  });

  it("404 when centre not found / unlinked", async () => {
    mockQuery.mockResolvedValueOnce([] as never); // centre lookup
    expect((await GET(req("999"))).status).toBe(404);
  });

  it("403 when the PM can't access the centre's school", async () => {
    mockQuery.mockResolvedValueOnce([{ school_id: 408, code: "34054", region: "MH" }] as never);
    mockSchool.mockResolvedValue(false);
    expect((await GET(req("40"))).status).toBe(403);
  });

  it("returns centre-seat teachers when present", async () => {
    mockQuery
      .mockResolvedValueOnce([{ school_id: 408, code: "34054", region: "MH" }] as never) // centre
      .mockResolvedValueOnce([
        { hr_code: "AF836", teacher_id: "AF836", first_name: "Manjit", last_name: "Kumar", role: "maths", subject: null },
        { hr_code: "AF400", teacher_id: "AF400", first_name: "Sanjeet", last_name: "Pal", role: "chemistry", subject: "Chemistry" },
      ] as never); // centre seats (subject roles)

    const res = await GET(req("40"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.source).toBe("centre_seat");
    expect(json.teachers).toHaveLength(2);
    expect(json.teachers[0]).toMatchObject({ id: "AF836", name: "Manjit Kumar", role: "maths" });
  });

  it("falls back to user_permission when the centre has no seated teachers", async () => {
    mockQuery
      .mockResolvedValueOnce([{ school_id: 408, code: "34054", region: "MH" }] as never) // centre
      .mockResolvedValueOnce([] as never) // no centre seats
      .mockResolvedValueOnce([{ email: "t1@avantifellows.org", full_name: "Teacher One" }] as never); // user_permission

    const json = await (await GET(req("40"))).json();
    expect(json.source).toBe("user_permission");
    expect(json.teachers[0]).toMatchObject({ id: "t1@avantifellows.org", name: "Teacher One" });
    // Revoked (exited/deleted) teachers are not offered for feedback.
    expect(String(mockQuery.mock.calls[2][0])).toContain("revoked_at IS NULL");
  });

  it("falls back when centre tables are absent (relation does not exist)", async () => {
    mockQuery
      .mockResolvedValueOnce([{ school_id: 408, code: "34054", region: "MH" }] as never) // centre
      .mockRejectedValueOnce(new Error('relation "centre_positions" does not exist')) // seat query throws
      .mockResolvedValueOnce([{ email: "t1@avantifellows.org", full_name: "T1" }] as never); // fallback

    const json = await (await GET(req("40"))).json();
    expect(json.source).toBe("user_permission");
    expect(json.teachers).toHaveLength(1);
  });
});
