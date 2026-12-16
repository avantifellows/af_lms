import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./db", () => ({ query: vi.fn() }));
vi.mock("./permissions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./permissions")>();
  return { ...actual, getCommsPhotosPermission: vi.fn() };
});

import { query } from "./db";
import { getCommsPhotosPermission, type UserPermission } from "./permissions";
import {
  loadReach,
  reachablePlaces,
  reachesFiled,
  reachesPlace,
  resolveCommsPhotosAccess,
  resolveCommsPhotosUser,
  type Reach,
} from "./comms-photos-access";

const mockQuery = vi.mocked(query);
const mockPermission = vi.mocked(getCommsPhotosPermission);
const session = { user: { email: "someone@avantifellows.org" } };

// School 7 has centres 70 (the teacher's seat) and 71 (another centre).
// School 8 is elsewhere. City centre 90 has no School.
function perm(role: string, seats: number[] = [], managed: string[] = [], overrides: Partial<UserPermission> = {}) {
  return {
    email: "someone@avantifellows.org",
    level: 1,
    role,
    school_codes: ["70705"],
    regions: null,
    program_ids: [1],
    read_only: false,
    scope: { schools: new Set(["70705"]), centres: new Set(seats), programs: new Set([1]), visitManagedSchools: new Set(managed) },
    ...overrides,
  } as unknown as UserPermission;
}

const NONE: Reach = { all: false, centres: new Set(), seatSchools: new Set(), managedSchools: new Set() };
const teacherReach: Reach = { all: false, centres: new Set([70]), seatSchools: new Set([7]), managedSchools: new Set() };
const managerReach: Reach = { all: false, centres: new Set([70]), seatSchools: new Set([7]), managedSchools: new Set([7]) };
const filed = (school_id: number | null, centre_id: number | null, kind = "event", centre_school_id = centre_id ? 7 : null) => ({
  kind,
  school_id,
  centre_id,
  centre_school_id,
});

beforeEach(() => {
  mockQuery.mockReset();
  mockPermission.mockReset();
});

describe("loadReach", () => {
  it("gives comms and admins everything without a query", async () => {
    expect(await loadReach(perm("comms"))).toEqual({ all: true });
    expect(await loadReach(perm("admin"))).toEqual({ all: true });
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("gives nothing without a seat, whatever the School list or level", async () => {
    expect(await loadReach(perm("teacher"))).toEqual(NONE);
    expect(await loadReach(perm("program_admin", [], [], { level: 3 }))).toEqual(NONE);
  });

  it("reads seat Schools and visit-managed Schools", async () => {
    mockQuery.mockResolvedValueOnce([{ id: 7 }]).mockResolvedValueOnce([{ id: 7 }]);
    expect(await loadReach(perm("program_manager", [70], ["70705"]))).toEqual(managerReach);
  });
});

describe("reachesFiled", () => {
  it("lets a centre seat see its centre and its School's School-only photos", () => {
    expect(reachesFiled(teacherReach, filed(7, 70))).toBe(true);
    expect(reachesFiled(teacherReach, filed(7, null))).toBe(true);
  });

  it("keeps a centre seat out of another centre at the same School", () => {
    expect(reachesFiled(teacherReach, filed(7, 71))).toBe(false);
  });

  it("shows a centre seat only portraits filed under its centre", () => {
    expect(reachesFiled(teacherReach, filed(7, 70, "student_portrait"))).toBe(true);
    expect(reachesFiled(teacherReach, filed(7, null, "student_portrait"))).toBe(false);
  });

  it("lets a visit-manager seat see every photo at the School, as for visits", () => {
    expect(reachesFiled(managerReach, filed(7, 71))).toBe(true);
    expect(reachesFiled(managerReach, filed(7, null, "student_portrait"))).toBe(true);
    expect(reachesFiled(managerReach, filed(null, 71, "event", 7))).toBe(true);
    expect(reachesFiled(managerReach, filed(8, null))).toBe(false);
  });

  it("reaches a city centre only by its seat", () => {
    const city: Reach = { all: false, centres: new Set([90]), seatSchools: new Set(), managedSchools: new Set() };
    expect(reachesFiled(city, filed(null, 90, "event", null))).toBe(true);
    expect(reachesFiled(teacherReach, filed(null, 90, "event", null))).toBe(false);
  });

  it("reaches nothing with no seat", () => {
    expect(reachesFiled(NONE, filed(7, 70))).toBe(false);
    expect(reachesFiled(NONE, filed(7, null))).toBe(false);
  });
});

describe("reachesPlace", () => {
  it("opens a School page only to all-photo users and that School's visit managers", () => {
    const school = { kind: "school" as const, id: 7, name: "A", school_id: 7 };
    expect(reachesPlace({ all: true }, school)).toBe(true);
    expect(reachesPlace(managerReach, school)).toBe(true);
    expect(reachesPlace(teacherReach, school)).toBe(false);
  });

  it("opens a centre page to its seats and its School's visit managers", () => {
    const other = { kind: "centre" as const, id: 71, name: "B", school_id: 7 };
    expect(reachesPlace(teacherReach, { ...other, id: 70 })).toBe(true);
    expect(reachesPlace(teacherReach, other)).toBe(false);
    expect(reachesPlace(managerReach, other)).toBe(true);
  });
});

describe("resolveCommsPhotosAccess", () => {
  const SCHOOL_7 = { place: { kind: "school" as const, id: 7 } };

  it("refuses a signed-out caller", async () => {
    expect(await resolveCommsPhotosAccess(null, SCHOOL_7)).toMatchObject({ ok: false, status: 401 });
  });

  it("refuses a role without the feature, PMU roles included", async () => {
    mockPermission.mockResolvedValue(perm("alumni_manager"));
    expect(await resolveCommsPhotosAccess(session, SCHOOL_7)).toMatchObject({ status: 403 });
    mockPermission.mockResolvedValue(perm("pmu_manager"));
    expect(await resolveCommsPhotosAccess(session, SCHOOL_7)).toMatchObject({ status: 403 });
  });

  it("lets comms open any School page and edit", async () => {
    mockPermission.mockResolvedValue(perm("comms"));
    mockQuery.mockResolvedValueOnce([{ id: 7, name: "JNV A" }]);
    expect(await resolveCommsPhotosAccess(session, { ...SCHOOL_7, write: true })).toMatchObject({
      ok: true,
      canEdit: true,
      place: { kind: "school", id: 7, school_id: 7 },
    });
  });

  it("lets a seated teacher open their centre page, and not the School page", async () => {
    mockPermission.mockResolvedValue(perm("teacher", [70]));
    mockQuery.mockImplementation((async (sql: string) => {
      if (sql.includes("FROM centres WHERE id = $1")) return [{ id: 70, name: "Centre A", school_id: 7 }];
      if (sql.includes("FROM school WHERE id = $1")) return [{ id: 7, name: "JNV A" }];
      if (sql.includes("DISTINCT school_id")) return [{ id: 7 }];
      return [];
    }) as never);
    expect(await resolveCommsPhotosAccess(session, { place: { kind: "centre", id: 70 } })).toMatchObject({ ok: true });
    expect(await resolveCommsPhotosAccess(session, SCHOOL_7)).toMatchObject({ status: 404 });
  });

  it("refuses a teacher with no seat", async () => {
    mockPermission.mockResolvedValue(perm("teacher"));
    mockQuery.mockResolvedValue([{ id: 70, name: "Centre A", school_id: 7 }]);
    expect(await resolveCommsPhotosAccess(session, { place: { kind: "centre", id: 70 } })).toMatchObject({ status: 404 });
  });

  it("makes read_only users view-only", async () => {
    mockPermission.mockResolvedValue(perm("comms", [], [], { read_only: true }));
    expect(await resolveCommsPhotosAccess(session, { ...SCHOOL_7, write: true })).toMatchObject({ status: 403 });
  });

  it("is not found for a bad id", async () => {
    mockPermission.mockResolvedValue(perm("comms"));
    expect(await resolveCommsPhotosAccess(session, { place: { kind: "school", id: 0 } })).toMatchObject({ status: 404 });
  });
});

describe("resolveCommsPhotosUser and reachablePlaces", () => {
  it("needs a session and the feature", async () => {
    expect(await resolveCommsPhotosUser(null)).toEqual({ ok: false, status: 401 });
    mockPermission.mockResolvedValue(perm("blended_admin"));
    expect(await resolveCommsPhotosUser(session)).toEqual({ ok: false, status: 403 });
  });

  it("lists a manager's Schools and seat centres; every School for all-photo users", async () => {
    mockQuery.mockResolvedValueOnce([{ kind: "centre", id: 70 }]).mockResolvedValueOnce([{ kind: "school", id: 7 }]);
    expect(await reachablePlaces(managerReach)).toEqual([{ kind: "school", id: 7 }, { kind: "centre", id: 70 }]);
    mockQuery.mockResolvedValueOnce([{ kind: "school", id: 1 }]);
    expect(await reachablePlaces({ all: true })).toEqual([{ kind: "school", id: 1 }]);
    // All-photo users also get city centres, which no School page covers.
    expect(mockQuery.mock.calls.at(-1)![0]).toContain("FROM centres WHERE school_id IS NULL AND is_active");
    expect(await reachablePlaces(NONE)).toEqual([]);
  });
});
