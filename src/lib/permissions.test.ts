import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  getFeatureAccess,
  ownsRecord,
  getProgramContextSync,
  resolveScope,
  getResolvedPermission,
  canAccessSchoolSync,
  canAccessCentreSync,
  canViewCentre,
  getCentreConfinement,
  isCentreSeated,
  hasMultipleSchools,
  getAccessibleSchoolCodes,
  PROGRAM_IDS,
  isUserRole,
  type Feature,
  type FeatureAccess,
  type UserPermission,
} from "./permissions";
import { PMU_PROGRAM_ID, PMU_ROLES, isPmuRole } from "./constants";

// Mock the DB module for async function tests
vi.mock("./db", () => ({
  query: vi.fn(),
}));

import { query } from "./db";
const mockQuery = vi.mocked(query);

// Helper to build a permission object with defaults
function makePermission(overrides: Partial<UserPermission> = {}): UserPermission {
  return {
    email: "test@example.com",
    level: 1,
    role: "teacher",
    school_codes: ["70705"],
    regions: null,
    program_ids: [PROGRAM_IDS.COE, PROGRAM_IDS.NVS],
    read_only: false,
    ...overrides,
  };
}

beforeEach(() => {
  mockQuery.mockReset();
});

describe("getProgramContextSync", () => {
  it("returns no access for null permission", () => {
    const ctx = getProgramContextSync(null);
    expect(ctx.hasAccess).toBe(false);
    expect(ctx.programIds).toEqual([]);
    expect(ctx.isNVSOnly).toBe(false);
    expect(ctx.hasCoEOrNodal).toBe(false);
  });

  it("gives admin full access regardless of program_ids", () => {
    const ctx = getProgramContextSync(makePermission({ role: "admin", program_ids: null }));
    expect(ctx.hasAccess).toBe(true);
    expect(ctx.hasCoEOrNodal).toBe(true);
    expect(ctx.isNVSOnly).toBe(false);
  });

  it("detects NVS-only user", () => {
    const ctx = getProgramContextSync(
      makePermission({ role: "teacher", program_ids: [PROGRAM_IDS.NVS] })
    );
    expect(ctx.hasAccess).toBe(true);
    expect(ctx.isNVSOnly).toBe(true);
    expect(ctx.hasCoEOrNodal).toBe(false);
  });

  it("detects CoE + NVS user as not NVS-only", () => {
    const ctx = getProgramContextSync(
      makePermission({ program_ids: [PROGRAM_IDS.COE, PROGRAM_IDS.NVS] })
    );
    expect(ctx.isNVSOnly).toBe(false);
    expect(ctx.hasCoEOrNodal).toBe(true);
  });

  it("detects Nodal user as having CoE/Nodal", () => {
    const ctx = getProgramContextSync(
      makePermission({ program_ids: [PROGRAM_IDS.NODAL] })
    );
    expect(ctx.hasCoEOrNodal).toBe(true);
    expect(ctx.isNVSOnly).toBe(false);
  });

  it("treats a Punjab CoE teacher as having CoE/Nodal (not NVS-only)", () => {
    const ctx = getProgramContextSync(
      makePermission({ role: "teacher", program_ids: [PROGRAM_IDS.PUNJAB_COE] })
    );
    expect(ctx.hasCoEOrNodal).toBe(true);
    expect(ctx.isNVSOnly).toBe(false);
  });

  it("treats Punjab Nodal and EMRS CoE as CoE/Nodal too", () => {
    expect(
      getProgramContextSync(
        makePermission({ role: "teacher", program_ids: [PROGRAM_IDS.PUNJAB_NODAL] })
      ).hasCoEOrNodal
    ).toBe(true);
    expect(
      getProgramContextSync(
        makePermission({ role: "teacher", program_ids: [PROGRAM_IDS.EMRS_COE] })
      ).hasCoEOrNodal
    ).toBe(true);
  });

  it("returns no access for non-admin with empty program_ids", () => {
    const ctx = getProgramContextSync(
      makePermission({ role: "teacher", program_ids: [] })
    );
    expect(ctx.hasAccess).toBe(false);
  });

  it("grants access via seat-derived programs when program_ids is empty", () => {
    // The pritamps@ case: a teacher whose explicit program_ids was cleared/empty
    // but who holds a centre seat. The seat's program (Nodal) must grant access.
    const ctx = getProgramContextSync(
      makePermission({
        role: "teacher",
        program_ids: [],
        scope: { schools: new Set(), centres: new Set([5]), programs: new Set([PROGRAM_IDS.NODAL]) },
      })
    );
    expect(ctx.hasAccess).toBe(true);
    expect(ctx.programIds).toEqual([PROGRAM_IDS.NODAL]);
    expect(ctx.hasCoEOrNodal).toBe(true);
    expect(ctx.isNVSOnly).toBe(false);
  });

  it("unions explicit program_ids with seat-derived programs", () => {
    // Explicit NVS + a seat at a CoE centre → reaches both, no longer NVS-only.
    const ctx = getProgramContextSync(
      makePermission({
        role: "teacher",
        program_ids: [PROGRAM_IDS.NVS],
        scope: { schools: new Set(), centres: new Set([5]), programs: new Set([PROGRAM_IDS.COE]) },
      })
    );
    expect(ctx.hasAccess).toBe(true);
    expect(new Set(ctx.programIds)).toEqual(new Set([PROGRAM_IDS.NVS, PROGRAM_IDS.COE]));
    expect(ctx.isNVSOnly).toBe(false);
    expect(ctx.hasCoEOrNodal).toBe(true);
  });

  it("scope.programs 'all' grants full program access", () => {
    const ctx = getProgramContextSync(
      makePermission({
        role: "teacher",
        program_ids: [],
        scope: { schools: "all", centres: "all", programs: "all" },
      })
    );
    expect(ctx.hasAccess).toBe(true);
    expect(ctx.hasCoEOrNodal).toBe(true);
  });

  it("still denies when both explicit and seat-derived programs are empty", () => {
    const ctx = getProgramContextSync(
      makePermission({
        role: "teacher",
        program_ids: [],
        scope: { schools: new Set(["70705"]), centres: new Set(), programs: new Set() },
      })
    );
    expect(ctx.hasAccess).toBe(false);
  });
});

describe("getFeatureAccess", () => {
  describe("null permission", () => {
    it("returns none for any feature", () => {
      expect(getFeatureAccess(null, "students").access).toBe("none");
      expect(getFeatureAccess(null, "visits").access).toBe("none");
    });
  });

  describe("role-based access", () => {
    it("gives teachers edit on students", () => {
      const perm = makePermission({ role: "teacher", program_ids: [PROGRAM_IDS.COE] });
      const result = getFeatureAccess(perm, "students");
      expect(result.canEdit).toBe(true);
    });

    it("gives teachers no access to visits", () => {
      const perm = makePermission({ role: "teacher", program_ids: [PROGRAM_IDS.COE] });
      const result = getFeatureAccess(perm, "visits");
      expect(result.access).toBe("none");
    });

    it("gives teachers edit on quiz sessions", () => {
      const perm = makePermission({ role: "teacher", program_ids: [PROGRAM_IDS.COE] });
      const result = getFeatureAccess(perm, "quiz_sessions");
      expect(result.access).toBe("edit");
      expect(result.canView).toBe(true);
      expect(result.canEdit).toBe(true);
    });

    it("gives PMs edit on visits", () => {
      const perm = makePermission({ role: "program_manager", program_ids: [PROGRAM_IDS.COE] });
      const result = getFeatureAccess(perm, "visits");
      expect(result.canEdit).toBe(true);
    });

    it("gives PMs edit on teacher feedback but teachers none", () => {
      const pm = makePermission({ role: "program_manager", program_ids: [PROGRAM_IDS.COE] });
      expect(getFeatureAccess(pm, "teacher_feedback").canEdit).toBe(true);

      const teacher = makePermission({ role: "teacher", program_ids: [PROGRAM_IDS.COE] });
      expect(getFeatureAccess(teacher, "teacher_feedback").access).toBe("none");

      const admin = makePermission({ role: "admin", program_ids: [PROGRAM_IDS.COE] });
      expect(getFeatureAccess(admin, "teacher_feedback").canEdit).toBe(true);
    });

    it("gives PMs view on quiz sessions", () => {
      const perm = makePermission({ role: "program_manager", program_ids: [PROGRAM_IDS.COE] });
      const result = getFeatureAccess(perm, "quiz_sessions");
      expect(result.access).toBe("view");
      expect(result.canView).toBe(true);
      expect(result.canEdit).toBe(false);
    });

    it("gives program_admin edit on visits", () => {
      const perm = makePermission({ role: "program_admin", program_ids: [PROGRAM_IDS.COE] });
      const result = getFeatureAccess(perm, "visits");
      expect(result.access).toBe("edit");
      expect(result.canView).toBe(true);
      expect(result.canEdit).toBe(true);
    });

    it("gives program_admin view on quiz sessions", () => {
      const perm = makePermission({ role: "program_admin", program_ids: [PROGRAM_IDS.COE] });
      const result = getFeatureAccess(perm, "quiz_sessions");
      expect(result.access).toBe("view");
      expect(result.canView).toBe(true);
      expect(result.canEdit).toBe(false);
    });

    it("gives admin edit on visits", () => {
      const perm = makePermission({ role: "admin" });
      const result = getFeatureAccess(perm, "visits");
      expect(result.canEdit).toBe(true);
    });

    it("gives admin view on quiz sessions", () => {
      const perm = makePermission({ role: "admin" });
      const result = getFeatureAccess(perm, "quiz_sessions");
      expect(result.access).toBe("view");
      expect(result.canView).toBe(true);
      expect(result.canEdit).toBe(false);
    });

    it.each([
      ["teacher", "edit"],
      ["holistic_mentorship_admin", "edit"],
      ["admin", "edit"],
      ["program_manager", "view"],
      ["program_admin", "view"],
    ] as const)("gives %s %s access to holistic mentorship", (role, access) => {
      const permission = makePermission({ role, program_ids: [PROGRAM_IDS.COE] });
      expect(getFeatureAccess(permission, "holistic_mentorship").access).toBe(access);
    });

    it("grants the dedicated role no other feature access", () => {
      const permission = makePermission({
        role: "holistic_mentorship_admin",
        level: 3,
        program_ids: [PROGRAM_IDS.COE],
      });
      expect(getFeatureAccess(permission, "holistic_mentorship").access).toBe("edit");
      expect(getFeatureAccess(permission, "students").access).toBe("none");
    });
  });

  describe("NVS-only gating", () => {
    it("blocks NVS-only user from visits", () => {
      const perm = makePermission({
        role: "program_manager",
        program_ids: [PROGRAM_IDS.NVS],
      });
      const result = getFeatureAccess(perm, "visits");
      expect(result.access).toBe("none");
    });

    it("blocks NVS-only user from quiz sessions", () => {
      const perm = makePermission({
        role: "program_manager",
        program_ids: [PROGRAM_IDS.NVS],
      });
      const result = getFeatureAccess(perm, "quiz_sessions");
      expect(result.access).toBe("none");
    });

    it("blocks NVS-only user from curriculum", () => {
      const perm = makePermission({
        role: "teacher",
        program_ids: [PROGRAM_IDS.NVS],
      });
      const result = getFeatureAccess(perm, "curriculum");
      expect(result.access).toBe("none");
    });

    it("does NOT gate a Punjab CoE teacher out of curriculum or quiz sessions", () => {
      const perm = makePermission({
        role: "teacher",
        program_ids: [PROGRAM_IDS.PUNJAB_COE],
      });
      expect(getFeatureAccess(perm, "curriculum").canView).toBe(true);
      expect(getFeatureAccess(perm, "quiz_sessions").canView).toBe(true);
    });

    it("allows CoE PM to access visits", () => {
      const perm = makePermission({
        role: "program_manager",
        program_ids: [PROGRAM_IDS.COE],
      });
      const result = getFeatureAccess(perm, "visits");
      expect(result.canEdit).toBe(true);
    });

    it("does not gate students (non-NVS-gated feature)", () => {
      const perm = makePermission({
        role: "teacher",
        program_ids: [PROGRAM_IDS.NVS],
      });
      const result = getFeatureAccess(perm, "students");
      expect(result.canEdit).toBe(true);
    });
  });

  describe("read_only downgrade", () => {
    it("downgrades edit to view for read_only users", () => {
      const perm = makePermission({ role: "teacher", read_only: true, program_ids: [PROGRAM_IDS.COE] });
      const result = getFeatureAccess(perm, "students");
      expect(result.access).toBe("view");
      expect(result.canView).toBe(true);
      expect(result.canEdit).toBe(false);
    });

    it("downgrades quiz session edit to view for read_only teachers", () => {
      const perm = makePermission({ role: "teacher", read_only: true, program_ids: [PROGRAM_IDS.COE] });
      const result = getFeatureAccess(perm, "quiz_sessions");
      expect(result.access).toBe("view");
      expect(result.canView).toBe(true);
      expect(result.canEdit).toBe(false);
    });

    it("downgrades program_admin visit access to view", () => {
      const perm = makePermission({
        role: "program_admin",
        read_only: true,
        program_ids: [PROGRAM_IDS.COE],
      });
      expect(getFeatureAccess(perm, "visits")).toEqual({
        access: "view",
        canView: true,
        canEdit: false,
      });
    });

    it("downgrades holistic mentorship writes to view", () => {
      const permission = makePermission({
        role: "holistic_mentorship_admin",
        read_only: true,
        program_ids: [PROGRAM_IDS.COE],
      });
      expect(getFeatureAccess(permission, "holistic_mentorship")).toEqual({
        access: "view",
        canView: true,
        canEdit: false,
      });
    });

    it("does not affect view-only features", () => {
      const perm = makePermission({ role: "teacher", read_only: true, program_ids: [PROGRAM_IDS.COE] });
      const result = getFeatureAccess(perm, "performance");
      expect(result.access).toBe("view");
    });
  });
});

describe("ownsRecord", () => {
  it("returns false for null permission", () => {
    expect(ownsRecord(null, 64)).toBe(false);
  });

  it("admins own all records", () => {
    const perm = makePermission({ role: "admin" });
    expect(ownsRecord(perm, 999)).toBe(true);
  });

  it("returns true for null programId (unassigned records)", () => {
    const perm = makePermission({ program_ids: [PROGRAM_IDS.COE] });
    expect(ownsRecord(perm, null)).toBe(true);
  });

  it("returns true when user has the program", () => {
    const perm = makePermission({ program_ids: [PROGRAM_IDS.COE, PROGRAM_IDS.NVS] });
    expect(ownsRecord(perm, PROGRAM_IDS.NVS)).toBe(true);
  });

  it("returns false when user lacks the program", () => {
    const perm = makePermission({ program_ids: [PROGRAM_IDS.COE] });
    expect(ownsRecord(perm, PROGRAM_IDS.NVS)).toBe(false);
  });

  it("returns false for empty program_ids", () => {
    const perm = makePermission({ program_ids: [] });
    expect(ownsRecord(perm, PROGRAM_IDS.NVS)).toBe(false);
  });

  // Regression: pg returns bigint columns (batch.program_id) as strings.
  // Before the coercion fix, [1].includes("1") was false and every non-admin
  // got 403 Forbidden on document upload/delete once getStudentSchool started
  // resolving real program ids (post-#162 batch join).
  it("owns the record when programId arrives as a bigint string", () => {
    const perm = makePermission({ program_ids: [PROGRAM_IDS.COE] });
    expect(ownsRecord(perm, String(PROGRAM_IDS.COE))).toBe(true);
  });

  it("still rejects a non-owned program passed as a string", () => {
    const perm = makePermission({ program_ids: [PROGRAM_IDS.COE] });
    expect(ownsRecord(perm, String(PROGRAM_IDS.NVS))).toBe(false);
  });
});

// --- Async function tests (DB-dependent) ---

describe("getUserPermission", () => {
  // Import dynamically to use the mocked db
  let getUserPermission: typeof import("./permissions").getUserPermission;

  beforeEach(async () => {
    const mod = await import("./permissions");
    getUserPermission = mod.getUserPermission;
  });

  it("returns permission object for valid email", async () => {
    mockQuery.mockResolvedValueOnce([
      {
        email: "pm@avantifellows.org",
        level: 3,
        role: "program_manager",
        school_codes: null,
        regions: ["West"],
        program_ids: [1, 64],
        read_only: false,
        user_id: "42",
      },
    ]);

    const result = await getUserPermission("pm@avantifellows.org");
    expect(result).toEqual({
      email: "pm@avantifellows.org",
      level: 3,
      role: "program_manager",
      school_codes: null,
      regions: ["West"],
      program_ids: [1, 64],
      read_only: false,
      user_id: 42,
    });
  });

  it("excludes revoked (exited) rows via revoked_at IS NULL", async () => {
    mockQuery.mockResolvedValueOnce([]); // revoked person -> no active row
    const result = await getUserPermission("exited@avantifellows.org");
    expect(result).toBeNull();

    const sql = mockQuery.mock.calls[0][0] as string;
    expect(sql).toContain("revoked_at IS NULL");
  });

  it("returns null when no rows found", async () => {
    mockQuery.mockResolvedValueOnce([]);
    const result = await getUserPermission("unknown@example.com");
    expect(result).toBeNull();
  });

  it("defaults role to 'teacher' when DB role is empty", async () => {
    mockQuery.mockResolvedValueOnce([
      {
        email: "user@example.com",
        level: 1,
        role: "",
        school_codes: ["70705"],
        regions: null,
        program_ids: null,
        read_only: false,
      },
    ]);

    const result = await getUserPermission("user@example.com");
    expect(result!.role).toBe("teacher");
  });

  it("casts level to AccessLevel", async () => {
    mockQuery.mockResolvedValueOnce([
      {
        email: "admin@avantifellows.org",
        level: 3,
        role: "admin",
        school_codes: null,
        regions: null,
        program_ids: [1, 2, 64],
        read_only: false,
      },
    ]);

    const result = await getUserPermission("admin@avantifellows.org");
    expect(result!.level).toBe(3);
  });
});

describe("resolveScope", () => {
  it("returns all/all for level 3 (short-circuit, no DB)", async () => {
    const scope = await resolveScope(makePermission({ level: 3, role: "admin" }));
    expect(scope.schools).toBe("all");
    expect(scope.centres).toBe("all");
    expect(scope.programs).toBe("all");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("seeds level-1 school_codes and unions seat-derived schools + programs", async () => {
    mockQuery
      .mockResolvedValueOnce([{ centre_id: 5 }, { centre_id: 6 }]) // centresForUser
      .mockResolvedValueOnce([{ code: "99999" }]) // schoolCodesForCentres
      .mockResolvedValueOnce([{ program_id: 2 }]); // programsForCentres
    const scope = await resolveScope(
      makePermission({ level: 1, school_codes: ["70705"], user_id: 42 })
    );
    expect(scope.schools).toEqual(new Set(["70705", "99999"]));
    expect(scope.centres).toEqual(new Set([5, 6]));
    expect(scope.programs).toEqual(new Set([2]));
  });

  // #291: APM/PM/SPM/PH seats make their centres' Schools visit-managed;
  // teaching seats only give school access.
  it("collects the Schools of active visit-manager seats into visitManagedSchools", async () => {
    mockQuery
      .mockResolvedValueOnce([
        { centre_id: 5, role: "spm", centre_active: true },
        { centre_id: 6, role: "apm", centre_active: true },
        { centre_id: 7, role: "physics", centre_active: true },
        { centre_id: 8, role: "pm", centre_active: false },
      ]) // seatsForUser
      .mockResolvedValueOnce([{ code: "11111" }, { code: "22222" }, { code: "33333" }, { code: "44444" }]) // seat schools
      .mockResolvedValueOnce([{ program_id: 1 }]) // seat programs
      .mockResolvedValueOnce([{ code: "11111" }, { code: "22222" }]); // visit-manager seat schools
    const scope = await resolveScope(makePermission({ level: 1, school_codes: [], user_id: 42 }));
    expect(scope.centres).toEqual(new Set([5, 6, 7, 8]));
    // The PM seat at inactive centre 8 manages nothing.
    expect(scope.visitManagedSchools).toEqual(new Set(["11111", "22222"]));
    const [managedSql, managedParams] = mockQuery.mock.calls[3] as [string, unknown[]];
    expect(managedSql).toContain("FROM centres c");
    expect(managedParams).toEqual([[5, 6]]);
  });

  it("makes an APM-only seat holder a visit manager of that centre's School", async () => {
    mockQuery
      .mockResolvedValueOnce([{ centre_id: 6, role: "apm", centre_active: true }])
      .mockResolvedValueOnce([{ code: "22222" }])
      .mockResolvedValueOnce([{ program_id: 1 }])
      .mockResolvedValueOnce([{ code: "22222" }]);
    const scope = await resolveScope(makePermission({ level: 1, school_codes: [], user_id: 42 }));
    expect(scope.visitManagedSchools).toEqual(new Set(["22222"]));
  });

  it("manages no Schools when the user holds no visit-manager seat", async () => {
    mockQuery
      .mockResolvedValueOnce([{ centre_id: 7, role: "physics", centre_active: true }])
      .mockResolvedValueOnce([{ code: "22222" }])
      .mockResolvedValueOnce([{ program_id: 1 }]);
    const scope = await resolveScope(makePermission({ level: 1, school_codes: [], user_id: 42 }));
    expect(scope.visitManagedSchools).toEqual(new Set());
    expect(mockQuery).toHaveBeenCalledTimes(3);
  });

  it("skips the seat lookup entirely when user_id is null", async () => {
    const scope = await resolveScope(
      makePermission({ level: 1, school_codes: ["70705"], user_id: null })
    );
    expect(scope.schools).toEqual(new Set(["70705"]));
    expect(scope.centres).toEqual(new Set());
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("does not seed school_codes for level 2 (regions are the mechanism)", async () => {
    const scope = await resolveScope(
      makePermission({ level: 2, school_codes: ["70705"], regions: ["West"], user_id: null })
    );
    expect(scope.schools).toEqual(new Set());
  });

  it("degrades to explicit-only scope when the centre tables are missing", async () => {
    // undefined_table (42P01): the seat migration hasn't run on this env.
    const missingTable = Object.assign(
      new Error("relation centre_positions does not exist"),
      { code: "42P01" }
    );
    mockQuery.mockRejectedValueOnce(missingTable);
    const scope = await resolveScope(
      makePermission({ level: 1, school_codes: ["70705"], user_id: 42 })
    );
    expect(scope.schools).toEqual(new Set(["70705"]));
    expect(scope.centres).toEqual(new Set());
  });

  it("propagates a transient centre-query error instead of silently emptying scope", async () => {
    // A non-schema error (e.g. connection reset) must not be swallowed — doing
    // so would hand a seated user an empty scope and lock them out silently.
    mockQuery.mockRejectedValueOnce(new Error("connection terminated"));
    await expect(
      resolveScope(
        makePermission({ level: 1, school_codes: ["70705"], user_id: 42 })
      )
    ).rejects.toThrow("connection terminated");
  });
});

describe("getResolvedPermission", () => {
  it("returns null when there is no active permission row", async () => {
    mockQuery.mockResolvedValueOnce([]); // getUserPermission
    expect(await getResolvedPermission("nobody@x.com")).toBeNull();
  });

  it("attaches resolved scope (explicit ∪ seats) to the permission", async () => {
    mockQuery
      .mockResolvedValueOnce([
        {
          email: "t@x.com",
          level: 1,
          role: "teacher",
          school_codes: ["70705"],
          regions: null,
          program_ids: [1],
          read_only: false,
          user_id: "42",
        },
      ]) // getUserPermission
      .mockResolvedValueOnce([{ centre_id: 5 }]) // centresForUser
      .mockResolvedValueOnce([{ code: "99999" }]) // schoolCodesForCentres
      .mockResolvedValueOnce([{ program_id: 1 }]); // programsForCentres
    const p = await getResolvedPermission("t@x.com");
    expect(p?.scope?.schools).toEqual(new Set(["70705", "99999"]));
    expect(p?.scope?.centres).toEqual(new Set([5]));
    expect(p?.scope?.programs).toEqual(new Set([1]));
  });
});

describe("canAccessSchoolSync (seat-derived scope)", () => {
  it("grants a seat-derived school not in school_codes (level 1)", () => {
    const p = makePermission({
      level: 1,
      school_codes: ["70705"],
      scope: { schools: new Set(["70705", "99999"]), centres: new Set([5]), programs: new Set([1]) },
    });
    expect(canAccessSchoolSync(p, "99999")).toBe(true); // seat school
    expect(canAccessSchoolSync(p, "70705")).toBe(true); // explicit
    expect(canAccessSchoolSync(p, "11111")).toBe(false); // neither
  });

  it("behaves exactly as before when scope is absent (bare permission)", () => {
    const p = makePermission({ level: 1, school_codes: ["70705"] });
    expect(canAccessSchoolSync(p, "70705")).toBe(true);
    expect(canAccessSchoolSync(p, "99999")).toBe(false);
  });

  it("level-2 region check is unaffected by an empty seat set", () => {
    const p = makePermission({
      level: 2,
      school_codes: null,
      regions: ["West"],
      scope: { schools: new Set(), centres: new Set(), programs: new Set() },
    });
    expect(canAccessSchoolSync(p, "70705", "West")).toBe(true);
    expect(canAccessSchoolSync(p, "70705", "East")).toBe(false);
  });
});

describe("canAccessCentreSync", () => {
  it("grants held centres, denies others, and short-circuits level-3", () => {
    const seated = makePermission({
      scope: { schools: new Set(), centres: new Set([5, 6]), programs: new Set() },
    });
    expect(canAccessCentreSync(seated, 5)).toBe(true);
    expect(canAccessCentreSync(seated, 7)).toBe(false);

    const admin = makePermission({
      level: 3,
      role: "admin",
      scope: { schools: "all", centres: "all", programs: "all" },
    });
    expect(canAccessCentreSync(admin, 999)).toBe(true);

    expect(canAccessCentreSync(makePermission(), 5)).toBe(false); // no scope
    expect(canAccessCentreSync(null, 5)).toBe(false);
  });
});

describe("seat-derived scope in getAccessibleSchoolCodes / hasMultipleSchools", () => {
  it("getAccessibleSchoolCodes unions seat schools for level 1 (scope present, no extra query)", async () => {
    const perm = makePermission({
      level: 1,
      school_codes: ["70705"],
      scope: { schools: new Set(["70705", "99999"]), centres: new Set([5]), programs: new Set([1]) },
    });
    const result = await getAccessibleSchoolCodes("t@af.org", perm);
    expect(new Set(result as string[])).toEqual(new Set(["70705", "99999"]));
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("hasMultipleSchools is true when the resolved scope spans >1 school", () => {
    const single = makePermission({
      level: 1,
      school_codes: ["70705"],
      scope: { schools: new Set(["70705"]), centres: new Set(), programs: new Set() },
    });
    expect(hasMultipleSchools(single)).toBe(false);

    const seatedElsewhere = makePermission({
      level: 1,
      school_codes: ["70705"],
      scope: { schools: new Set(["70705", "99999"]), centres: new Set([5]), programs: new Set([1]) },
    });
    expect(hasMultipleSchools(seatedElsewhere)).toBe(true);
  });
});

describe("canAccessSchool", () => {
  let canAccessSchool: typeof import("./permissions").canAccessSchool;

  beforeEach(async () => {
    const mod = await import("./permissions");
    canAccessSchool = mod.canAccessSchool;
  });

  it("returns false for null email", async () => {
    const result = await canAccessSchool(null, "70705");
    expect(result).toBe(false);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("returns false for unknown email", async () => {
    mockQuery.mockResolvedValueOnce([]);
    const result = await canAccessSchool("unknown@example.com", "70705");
    expect(result).toBe(false);
  });

  it("returns true for level 3 admin", async () => {
    mockQuery.mockResolvedValueOnce([
      { email: "admin@af.org", level: 3, role: "admin", school_codes: null, regions: null, program_ids: null, read_only: false },
    ]);
    const result = await canAccessSchool("admin@af.org", "70705");
    expect(result).toBe(true);
  });

  it("returns true for level 3 (all schools)", async () => {
    mockQuery.mockResolvedValueOnce([
      { email: "pm@af.org", level: 3, role: "program_manager", school_codes: null, regions: null, program_ids: null, read_only: false },
    ]);
    const result = await canAccessSchool("pm@af.org", "12345");
    expect(result).toBe(true);
  });

  it("returns true for level 2 with matching region", async () => {
    mockQuery.mockResolvedValueOnce([
      { email: "pm@af.org", level: 2, role: "program_manager", school_codes: null, regions: ["West"], program_ids: null, read_only: false },
    ]);
    const result = await canAccessSchool("pm@af.org", "12345", "West");
    expect(result).toBe(true);
  });

  it("returns false for level 2 with non-matching region", async () => {
    mockQuery.mockResolvedValueOnce([
      { email: "pm@af.org", level: 2, role: "program_manager", school_codes: null, regions: ["West"], program_ids: null, read_only: false },
    ]);
    const result = await canAccessSchool("pm@af.org", "12345", "East");
    expect(result).toBe(false);
  });

  it("level 2 queries DB for region when not provided", async () => {
    // First call: getUserPermission
    mockQuery.mockResolvedValueOnce([
      { email: "pm@af.org", level: 2, role: "program_manager", school_codes: null, regions: ["West"], program_ids: null, read_only: false },
    ]);
    // Second call: school region lookup
    mockQuery.mockResolvedValueOnce([{ region: "West" }]);

    const result = await canAccessSchool("pm@af.org", "12345");
    expect(result).toBe(true);
    expect(mockQuery).toHaveBeenCalledTimes(2);
  });

  it("returns true for level 1 with matching school_code", async () => {
    mockQuery.mockResolvedValueOnce([
      { email: "t@af.org", level: 1, role: "teacher", school_codes: ["70705", "14042"], regions: null, program_ids: null, read_only: false },
    ]);
    const result = await canAccessSchool("t@af.org", "70705");
    expect(result).toBe(true);
  });

  it("returns false for level 1 with non-matching school_code", async () => {
    mockQuery.mockResolvedValueOnce([
      { email: "t@af.org", level: 1, role: "teacher", school_codes: ["70705"], regions: null, program_ids: null, read_only: false },
    ]);
    const result = await canAccessSchool("t@af.org", "99999");
    expect(result).toBe(false);
  });

  it("returns false for level 1 with null school_codes", async () => {
    mockQuery.mockResolvedValueOnce([
      { email: "t@af.org", level: 1, role: "teacher", school_codes: null, regions: null, program_ids: null, read_only: false },
    ]);
    const result = await canAccessSchool("t@af.org", "70705");
    expect(result).toBe(false);
  });

  it("returns false for level 2 with null regions", async () => {
    mockQuery.mockResolvedValueOnce([
      { email: "pm@af.org", level: 2, role: "program_manager", school_codes: null, regions: null, program_ids: null, read_only: false },
    ]);
    const result = await canAccessSchool("pm@af.org", "12345", "West");
    expect(result).toBe(false);
  });

  it("returns false for unexpected permission level (default case)", async () => {
    mockQuery.mockResolvedValueOnce([
      { email: "t@af.org", level: 99, role: "teacher", school_codes: null, regions: null, program_ids: null, read_only: false },
    ]);
    const result = await canAccessSchool("t@af.org", "70705");
    expect(result).toBe(false);
  });
});

describe("getAccessibleSchoolCodes", () => {
  let getAccessibleSchoolCodes: typeof import("./permissions").getAccessibleSchoolCodes;

  beforeEach(async () => {
    const mod = await import("./permissions");
    getAccessibleSchoolCodes = mod.getAccessibleSchoolCodes;
  });

  it("returns 'all' for level 3 admin", async () => {
    const perm = makePermission({ level: 3, role: "admin" });
    const result = await getAccessibleSchoolCodes("admin@af.org", perm);
    expect(result).toBe("all");
  });

  it("returns 'all' for level 3", async () => {
    const perm = makePermission({ level: 3 });
    const result = await getAccessibleSchoolCodes("pm@af.org", perm);
    expect(result).toBe("all");
  });

  it("returns school_codes array for level 1", async () => {
    const perm = makePermission({ level: 1, school_codes: ["70705", "14042"] });
    const result = await getAccessibleSchoolCodes("t@af.org", perm);
    expect(result).toEqual(["70705", "14042"]);
  });

  it("returns empty array for level 1 with null school_codes", async () => {
    const perm = makePermission({ level: 1, school_codes: null });
    const result = await getAccessibleSchoolCodes("t@af.org", perm);
    expect(result).toEqual([]);
  });

  it("queries DB for level 2 with regions", async () => {
    const perm = makePermission({ level: 2, regions: ["West"] });
    mockQuery.mockResolvedValueOnce([{ code: "70705" }, { code: "14042" }]);
    const result = await getAccessibleSchoolCodes("pm@af.org", perm);
    expect(result).toEqual(["70705", "14042"]);
  });

  it("returns empty array for null permission", async () => {
    const result = await getAccessibleSchoolCodes("unknown@af.org", null);
    expect(result).toEqual([]);
  });

  it("returns empty array for level 2 with null regions", async () => {
    const perm = makePermission({ level: 2, regions: null });
    const result = await getAccessibleSchoolCodes("pm@af.org", perm);
    expect(result).toEqual([]);
  });

  it("returns empty array for level 2 with empty regions", async () => {
    const perm = makePermission({ level: 2, regions: [] });
    const result = await getAccessibleSchoolCodes("pm@af.org", perm);
    expect(result).toEqual([]);
  });

  it("fetches permission from DB when not provided", async () => {
    mockQuery.mockResolvedValueOnce([
      { email: "admin@af.org", level: 3, role: "admin", school_codes: null, regions: null, program_ids: null, read_only: false },
    ]);
    const result = await getAccessibleSchoolCodes("admin@af.org");
    expect(result).toBe("all");
  });
});

describe("isAdmin", () => {
  let isAdmin: typeof import("./permissions").isAdmin;

  beforeEach(async () => {
    const mod = await import("./permissions");
    isAdmin = mod.isAdmin;
  });

  it("returns true for admin role", async () => {
    mockQuery.mockResolvedValueOnce([
      { email: "admin@af.org", level: 3, role: "admin", school_codes: null, regions: null, program_ids: null, read_only: false },
    ]);
    expect(await isAdmin("admin@af.org")).toBe(true);
  });

  it("returns false for non-admin role", async () => {
    mockQuery.mockResolvedValueOnce([
      { email: "pm@af.org", level: 3, role: "program_manager", school_codes: null, regions: null, program_ids: null, read_only: false },
    ]);
    expect(await isAdmin("pm@af.org")).toBe(false);
  });

  it("returns false for unknown email", async () => {
    mockQuery.mockResolvedValueOnce([]);
    expect(await isAdmin("nobody@example.com")).toBe(false);
  });
});

describe("getProgramContext", () => {
  let getProgramContext: typeof import("./permissions").getProgramContext;

  beforeEach(async () => {
    const mod = await import("./permissions");
    getProgramContext = mod.getProgramContext;
  });

  it("delegates to getUserPermission + getProgramContextSync", async () => {
    mockQuery.mockResolvedValueOnce([
      { email: "pm@af.org", level: 2, role: "program_manager", school_codes: null, regions: ["West"], program_ids: [PROGRAM_IDS.COE, PROGRAM_IDS.NVS], read_only: false },
    ]);

    const result = await getProgramContext("pm@af.org");
    expect(result.hasAccess).toBe(true);
    expect(result.hasCoEOrNodal).toBe(true);
    expect(result.isNVSOnly).toBe(false);
    expect(result.programIds).toEqual([PROGRAM_IDS.COE, PROGRAM_IDS.NVS]);
  });

  it("returns no-access for unknown email", async () => {
    mockQuery.mockResolvedValueOnce([]);
    const result = await getProgramContext("unknown@example.com");
    expect(result.hasAccess).toBe(false);
    expect(result.programIds).toEqual([]);
  });
});

describe("getStudentSchool", () => {
  let getStudentSchool: typeof import("./permissions").getStudentSchool;

  beforeEach(async () => {
    const mod = await import("./permissions");
    getStudentSchool = mod.getStudentSchool;
  });

  it("returns the student's school code, region, and program_id", async () => {
    mockQuery.mockResolvedValueOnce([{ code: "70705", region: "West", program_id: 1 }]);
    const result = await getStudentSchool(42);
    expect(result).toEqual({ code: "70705", region: "West", program_id: 1 });
  });

  it("returns program_id null for an unassigned student", async () => {
    mockQuery.mockResolvedValueOnce([{ code: "70705", region: null, program_id: null }]);
    const result = await getStudentSchool(42);
    expect(result).toEqual({ code: "70705", region: null, program_id: null });
  });

  it("returns null when student has no school membership", async () => {
    mockQuery.mockResolvedValueOnce([]);
    const result = await getStudentSchool(999);
    expect(result).toBeNull();
  });

  // batch.program_id is a Postgres bigint, which pg returns as a string
  // unless cast. The ::int cast keeps program_id a number so ownsRecord's
  // includes() check matches. Regression pin for the post-#162 403s.
  it("casts program_id to int in the SQL", async () => {
    mockQuery.mockResolvedValueOnce([]);
    await getStudentSchool(42);
    expect(mockQuery.mock.calls[0][0]).toContain("b.program_id::int");
  });
});

describe("isPmuOnlyStudent", () => {
  let isPmuOnlyStudent: typeof import("./permissions").isPmuOnlyStudent;

  beforeEach(async () => {
    const mod = await import("./permissions");
    isPmuOnlyStudent = mod.isPmuOnlyStudent;
  });

  it("is true for a Student whose only current batch is JNV NVS", async () => {
    mockQuery.mockResolvedValueOnce([{ nvs: true, other: false }]);
    expect(await isPmuOnlyStudent(42)).toBe(true);
  });

  it("is false for a Student who also sits in a physical-centre Program", async () => {
    mockQuery.mockResolvedValueOnce([{ nvs: true, other: true }]);
    expect(await isPmuOnlyStudent(42)).toBe(false);
  });

  it("is false for a physical-centre Student, and for one with no batch at all", async () => {
    mockQuery.mockResolvedValueOnce([{ nvs: false, other: true }]);
    expect(await isPmuOnlyStudent(42)).toBe(false);

    mockQuery.mockResolvedValueOnce([{ nvs: false, other: false }]);
    expect(await isPmuOnlyStudent(42)).toBe(false);
  });

  it("is false for a Student id that matches no row", async () => {
    mockQuery.mockResolvedValueOnce([]);
    expect(await isPmuOnlyStudent(999)).toBe(false);
  });

  it("asks for current batches in the trusted PMU program id, never input", async () => {
    mockQuery.mockResolvedValueOnce([]);
    await isPmuOnlyStudent(42);
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain(`b_nvs.program_id = ${PMU_PROGRAM_ID}`);
    expect(sql).toContain(`b_other.program_id IS DISTINCT FROM ${PMU_PROGRAM_ID}`);
    expect(sql).toContain("er_other.is_current = true");
    expect(params).toEqual([42]);
  });
});

describe("canAccessStudent", () => {
  let canAccessStudent: typeof import("./permissions").canAccessStudent;

  beforeEach(async () => {
    const mod = await import("./permissions");
    canAccessStudent = mod.canAccessStudent;
  });

  it("returns false for null session", async () => {
    const result = await canAccessStudent(null, 1);
    expect(result).toBe(false);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("returns false when student has no school", async () => {
    mockQuery.mockResolvedValueOnce([]);
    const result = await canAccessStudent(
      { user: { email: "t@af.org" } },
      1,
    );
    expect(result).toBe(false);
  });

  it("Google user with level-3 admin gets access", async () => {
    // student-school lookup
    mockQuery.mockResolvedValueOnce([{ code: "12345", region: "West", program_id: 1 }]);
    // canAccessSchool → getUserPermission
    mockQuery.mockResolvedValueOnce([
      { email: "admin@af.org", level: 3, role: "admin", school_codes: null, regions: null, program_ids: null, read_only: false },
    ]);

    const result = await canAccessStudent(
      { user: { email: "admin@af.org" } },
      42,
    );
    expect(result).toBe(true);
  });

  it("Google user without permission row gets no access", async () => {
    mockQuery.mockResolvedValueOnce([{ code: "12345", region: null, program_id: null }]);
    mockQuery.mockResolvedValueOnce([]); // no permission row
    const result = await canAccessStudent(
      { user: { email: "unknown@af.org" } },
      42,
    );
    expect(result).toBe(false);
  });

  it("Google session with no email returns false", async () => {
    mockQuery.mockResolvedValueOnce([{ code: "12345", region: null, program_id: null }]);
    const result = await canAccessStudent({ user: null }, 42);
    expect(result).toBe(false);
  });

  describe("students feature gate (view)", () => {
    // Every role, all-schools scope, so only the feature matrix decides.
    const cases: Array<[string, boolean]> = [
      ["admin", true],
      ["program_admin", true],
      ["program_manager", true],
      ["teacher", true],
      ["holistic_mentorship_admin", false],
      ["blended_mentor", false],
      ["blended_admin", false],
      ["alumni_manager", false],
    ];
    it.each(cases)("%s → %s", async (role, expected) => {
      mockQuery.mockResolvedValueOnce([{ code: "12345", region: null, program_id: null }]);
      mockQuery.mockResolvedValueOnce([
        { email: "u@af.org", level: 3, role, school_codes: null, regions: null, program_ids: null, read_only: false },
      ]);
      expect(await canAccessStudent({ user: { email: "u@af.org" } }, 42)).toBe(expected);
    });

    it("a read-only user still gets view access", async () => {
      mockQuery.mockResolvedValueOnce([{ code: "12345", region: null, program_id: 1 }]);
      mockQuery.mockResolvedValueOnce([
        { email: "ro@af.org", level: 3, role: "program_admin", school_codes: null, regions: null, program_ids: [1], read_only: true },
      ]);
      expect(await canAccessStudent({ user: { email: "ro@af.org" } }, 42)).toBe(true);
    });
  });

  describe("requireEdit", () => {
    it("rejects a read-only user with school access (feature-edit gate)", async () => {
      mockQuery.mockResolvedValueOnce([{ code: "12345", region: null, program_id: 1 }]);
      mockQuery.mockResolvedValueOnce([
        { email: "ro@af.org", level: 3, role: "program_admin", school_codes: null, regions: null, program_ids: [1], read_only: true },
      ]);
      const result = await canAccessStudent(
        { user: { email: "ro@af.org" } },
        42,
        { requireEdit: true },
      );
      expect(result).toBe(false);
    });

    it("rejects a non-admin user whose program_ids don't include the student's program", async () => {
      mockQuery.mockResolvedValueOnce([{ code: "12345", region: null, program_id: 64 }]); // NVS student
      mockQuery.mockResolvedValueOnce([
        { email: "coe@af.org", level: 1, role: "teacher", school_codes: ["12345"], regions: null, program_ids: [1], read_only: false }, // CoE-only
      ]);
      const result = await canAccessStudent(
        { user: { email: "coe@af.org" } },
        42,
        { requireEdit: true },
      );
      expect(result).toBe(false);
    });

    it("allows a teacher when program_ids includes the student's program", async () => {
      mockQuery.mockResolvedValueOnce([{ code: "12345", region: null, program_id: 1 }]); // CoE student
      mockQuery.mockResolvedValueOnce([
        { email: "coe@af.org", level: 1, role: "teacher", school_codes: ["12345"], regions: null, program_ids: [1], read_only: false }, // CoE
      ]);
      const result = await canAccessStudent(
        { user: { email: "coe@af.org" } },
        42,
        { requireEdit: true },
      );
      expect(result).toBe(true);
    });

    it("allows a teacher for unassigned (program_id=null) students", async () => {
      mockQuery.mockResolvedValueOnce([{ code: "12345", region: null, program_id: null }]);
      mockQuery.mockResolvedValueOnce([
        { email: "coe@af.org", level: 1, role: "teacher", school_codes: ["12345"], regions: null, program_ids: [1], read_only: false },
      ]);
      const result = await canAccessStudent(
        { user: { email: "coe@af.org" } },
        42,
        { requireEdit: true },
      );
      expect(result).toBe(true);
    });

    it("allows admins regardless of program_ids", async () => {
      mockQuery.mockResolvedValueOnce([{ code: "12345", region: null, program_id: 64 }]); // NVS student
      mockQuery.mockResolvedValueOnce([
        { email: "admin@af.org", level: 3, role: "admin", school_codes: null, regions: null, program_ids: null, read_only: false },
      ]);
      const result = await canAccessStudent(
        { user: { email: "admin@af.org" } },
        42,
        { requireEdit: true },
      );
      expect(result).toBe(true);
    });
  });
});

describe("PMU roles (JNV NVS pinned)", () => {
  describe("role constants", () => {
    it("isUserRole accepts both PMU roles", () => {
      expect(isUserRole("pmu_manager")).toBe(true);
      expect(isUserRole("pmu_govt_school_user")).toBe(true);
    });

    it("isPmuRole / PMU_ROLES come from the client-safe constants module", () => {
      expect([...PMU_ROLES]).toEqual(["pmu_manager", "pmu_govt_school_user"]);
      expect(isPmuRole("pmu_manager")).toBe(true);
      expect(isPmuRole("pmu_govt_school_user")).toBe(true);
      expect(isPmuRole("program_manager")).toBe(false);
      expect(isPmuRole("admin")).toBe(false);
      expect(isPmuRole(null)).toBe(false);
      expect(PMU_PROGRAM_ID).toBe(64);
    });
  });

  describe("getProgramContextSync pinning", () => {
    const PINNED = { hasAccess: true, programIds: [64], isNVSOnly: true, hasCoEOrNodal: false };

    for (const role of ["pmu_manager", "pmu_govt_school_user"] as const) {
      it(`${role} with CoE/Nodal program_ids is pinned to NVS`, () => {
        expect(
          getProgramContextSync(makePermission({ role, program_ids: [1, 2] }))
        ).toEqual(PINNED);
      });

      it(`${role} with empty program_ids is pinned to NVS`, () => {
        expect(
          getProgramContextSync(makePermission({ role, program_ids: null }))
        ).toEqual(PINNED);
      });

      it(`${role} at level 3 with "all" scope is pinned to NVS`, () => {
        expect(
          getProgramContextSync(
            makePermission({
              role,
              level: 3,
              program_ids: [1],
              scope: { schools: "all", centres: "all", programs: "all" },
            })
          )
        ).toEqual(PINNED);
      });

      it(`${role} whose seats imply other programs is pinned to NVS`, () => {
        expect(
          getProgramContextSync(
            makePermission({
              role,
              program_ids: [64],
              scope: { schools: new Set(["70705"]), centres: new Set([5]), programs: new Set([1, 74]) },
            })
          )
        ).toEqual(PINNED);
      });
    }
  });

  describe("scope resolution and centres", () => {
    // A stale centre_positions row: seat → centre 5 at School 99999, program 1.
    function mockStaleSeat() {
      mockQuery.mockImplementation(async (sql: string) => {
        if (sql.includes("FROM centre_positions")) return [{ centre_id: 5 }];
        if (sql.includes("JOIN school s ON")) return [{ code: "99999" }];
        if (sql.includes("FROM centres")) return [{ program_id: 1 }];
        return [];
      });
    }

    for (const role of ["pmu_manager", "pmu_govt_school_user"] as const) {
      it(`${role} level 3 resolves to all Schools with no centres or programs`, async () => {
        mockStaleSeat();
        const permission = makePermission({ role, level: 3, school_codes: null, user_id: 42 });
        const scope = await resolveScope(permission);
        expect(scope).toEqual({ schools: "all", centres: new Set(), programs: new Set() });

        const resolved = { ...permission, scope };
        expect(isCentreSeated(resolved)).toBe(false);
        expect(canAccessCentreSync(resolved, 5)).toBe(false);
        expect(getCentreConfinement(resolved)).toEqual({ confined: false, centreIds: [] });
        expect(canViewCentre(resolved, { centreId: 5, schoolCode: "99999" })).toBe(false);
        expect(canAccessSchoolSync(resolved, "99999")).toBe(true);
      });

      it(`${role} level 1 with a stale seat gains no seat School, centre or program`, async () => {
        mockStaleSeat();
        const permission = makePermission({ role, level: 1, school_codes: ["70705"], user_id: 42 });
        const scope = await resolveScope(permission);
        expect(scope).toEqual({ schools: new Set(["70705"]), centres: new Set(), programs: new Set() });

        const resolved = { ...permission, scope };
        expect(canAccessSchoolSync(resolved, "70705")).toBe(true);
        expect(canAccessSchoolSync(resolved, "99999")).toBe(false);
        expect(isCentreSeated(resolved)).toBe(false);
        expect(canAccessCentreSync(resolved, 5)).toBe(false);
        expect(getCentreConfinement(resolved)).toEqual({ confined: false, centreIds: [] });
        expect(canViewCentre(resolved, { centreId: 5, schoolCode: "70705" })).toBe(false);
      });

      it(`${role} level 2 keeps lazy regions and gains no seat scope`, async () => {
        mockStaleSeat();
        const permission = makePermission({
          role, level: 2, school_codes: null, regions: ["West"], user_id: 42,
        });
        const scope = await resolveScope(permission);
        expect(scope).toEqual({ schools: new Set(), centres: new Set(), programs: new Set() });

        const resolved = { ...permission, scope };
        expect(canAccessSchoolSync(resolved, "70705", "West")).toBe(true);
        expect(canAccessSchoolSync(resolved, "99999", "East")).toBe(false);
        expect(canViewCentre(resolved, { centreId: 5, schoolCode: "70705", schoolRegion: "West" })).toBe(false);
      });
    }
  });

  describe("ownsRecord", () => {
    for (const role of ["pmu_manager", "pmu_govt_school_user"] as const) {
      it(`${role} owns only JNV NVS records`, () => {
        const permission = makePermission({ role, program_ids: [1, 64] });
        expect(ownsRecord(permission, null)).toBe(false);
        expect(ownsRecord(permission, 1)).toBe(false);
        expect(ownsRecord(permission, "1")).toBe(false);
        expect(ownsRecord(permission, 64)).toBe(true);
        expect(ownsRecord(permission, "64")).toBe(true);
      });
    }
  });

  describe("canAccessStudent NVS narrowing", () => {
    let canAccessStudent: typeof import("./permissions").canAccessStudent;

    beforeEach(async () => {
      canAccessStudent = (await import("./permissions")).canAccessStudent;
    });

    // Routes each permission-layer query to a fixture: a PMU row scoped to
    // School 70705 (with a stale seat elsewhere), and a Student at `schoolCode`
    // whose single LIMIT-1 batch program is `programId` and who does or doesn't
    // hold any current JNV NVS batch.
    function mockWorld(opts: {
      role: "pmu_manager" | "pmu_govt_school_user";
      readOnly?: boolean;
      schoolCode?: string;
      programId: number | null;
      hasCurrentNvsBatch: boolean;
    }) {
      mockQuery.mockImplementation(async (sql: string) => {
        if (sql.includes("FROM user_permission")) {
          return [{
            email: "pmu@af.org", level: 1, role: opts.role, school_codes: ["70705"],
            regions: null, program_ids: [64], read_only: opts.readOnly ?? false, user_id: 42,
          }];
        }
        if (sql.includes("has_current_nvs_batch")) {
          return [{ has_current_nvs_batch: opts.hasCurrentNvsBatch }];
        }
        if (sql.includes("FROM student s")) {
          return [{ code: opts.schoolCode ?? "70705", region: "West", program_id: opts.programId }];
        }
        if (sql.includes("FROM centre_positions")) return [{ centre_id: 5 }];
        if (sql.includes("JOIN school s ON")) return [{ code: "99999" }];
        if (sql.includes("FROM centres")) return [{ program_id: 1 }];
        return [];
      });
    }

    const session = { user: { email: "pmu@af.org" } };

    for (const role of ["pmu_manager", "pmu_govt_school_user"] as const) {
      it(`${role}: denies a CoE Student at an in-scope mixed School (view and edit)`, async () => {
        mockWorld({ role, programId: 1, hasCurrentNvsBatch: false });
        expect(await canAccessStudent(session, 7)).toBe(false);
        expect(await canAccessStudent(session, 7, { requireEdit: true })).toBe(false);
      });

      it(`${role}: denies an unassigned Student at an in-scope School (view and edit)`, async () => {
        mockWorld({ role, programId: null, hasCurrentNvsBatch: false });
        expect(await canAccessStudent(session, 7)).toBe(false);
        expect(await canAccessStudent(session, 7, { requireEdit: true })).toBe(false);
      });

      it(`${role}: denies a Student whose only current batch is Nodal`, async () => {
        mockWorld({ role, programId: 2, hasCurrentNvsBatch: false });
        expect(await canAccessStudent(session, 7)).toBe(false);
        expect(await canAccessStudent(session, 7, { requireEdit: true })).toBe(false);
      });

      it(`${role}: allows a Student with a current NVS batch at an in-scope School`, async () => {
        mockWorld({ role, programId: 64, hasCurrentNvsBatch: true });
        expect(await canAccessStudent(session, 7)).toBe(true);
        expect(await canAccessStudent(session, 7, { requireEdit: true })).toBe(true);
      });

      it(`${role}: allows an NVS Student even when the LIMIT-1 batch program is another`, async () => {
        mockWorld({ role, programId: 1, hasCurrentNvsBatch: true });
        expect(await canAccessStudent(session, 7)).toBe(true);
        expect(await canAccessStudent(session, 7, { requireEdit: true })).toBe(true);
      });

      it(`${role}: denies an NVS Student at an out-of-scope School`, async () => {
        mockWorld({ role, schoolCode: "99999", programId: 64, hasCurrentNvsBatch: true });
        expect(await canAccessStudent(session, 7)).toBe(false);
        expect(await canAccessStudent(session, 7, { requireEdit: true })).toBe(false);
      });

      it(`${role} read_only: may view but not edit an NVS Student`, async () => {
        mockWorld({ role, readOnly: true, programId: 64, hasCurrentNvsBatch: true });
        expect(await canAccessStudent(session, 7)).toBe(true);
        expect(await canAccessStudent(session, 7, { requireEdit: true })).toBe(false);
      });
    }
  });

  describe("getFeatureAccess matrix", () => {
    // Literal expectations from the PRD matrix — never derived from the code.
    const EXPECTED: Record<string, FeatureAccess> = {
      students: "edit",
      visits: "none",
      curriculum: "none",
      holistic_mentorship: "none",
      performance: "view",
      summary_stats: "none",
      pm_dashboard: "none",
      quiz_sessions: "none",
      teacher_feedback: "none",
      test_attendance: "view",
      nvs_performance: "view",
      exam_data: "edit",
      ai_test_insights: "none",
    };
    const EXPECTED_READ_ONLY: Record<string, FeatureAccess> = {
      ...EXPECTED,
      students: "view",
      exam_data: "view",
    };

    // Every role × level × read_only × feature combination, flattened.
    const cases = (["pmu_manager", "pmu_govt_school_user"] as const).flatMap((role) =>
      ([1, 2, 3] as const).flatMap((level) =>
        [false, true].flatMap((readOnly) =>
          Object.entries(readOnly ? EXPECTED_READ_ONLY : EXPECTED).map(([feature, access]) => ({
            role,
            level,
            readOnly,
            feature: feature as Feature,
            access,
          }))
        )
      )
    );

    for (const { role, level, readOnly, feature, access } of cases) {
      it(`${role} level ${level}${readOnly ? " read_only" : ""}: ${feature} → ${access}`, () => {
        // CoE/Nodal program_ids must not unlock anything for PMU roles.
        const permission = makePermission({
          role,
          level,
          read_only: readOnly,
          program_ids: [PROGRAM_IDS.COE, PROGRAM_IDS.NODAL, PROGRAM_IDS.NVS],
          school_codes: level === 1 ? ["70705"] : null,
          regions: level === 2 ? ["West"] : null,
        });
        expect(getFeatureAccess(permission, feature)).toEqual({
          access,
          canView: access !== "none",
          canEdit: access === "edit",
        });
      });
    }
  });
});

describe("alumni feature (admin-only first release)", () => {
  it("gives admins edit and read-only admins view", () => {
    expect(getFeatureAccess(makePermission({ role: "admin", level: 3 }), "alumni")).toEqual({
      access: "edit",
      canView: true,
      canEdit: true,
    });
    expect(getFeatureAccess(makePermission({ role: "admin", level: 3, read_only: true }), "alumni").access).toBe("view");
  });

  it.each(["teacher", "program_manager", "program_admin", "holistic_mentorship_admin", "pmu_manager", "pmu_govt_school_user"] as const)(
    "gives %s no alumni access, even at level 3",
    (role) => {
      expect(getFeatureAccess(makePermission({ role, level: 3 }), "alumni").access).toBe("none");
    },
  );
});

describe("test_attendance feature (Test Attendance tab, #517)", () => {
  // Literal expectations from the PRD: view for Admin and both PMU roles,
  // none for every other role. No edit level, so read_only changes nothing.
  const EXPECTED: Array<[UserPermission["role"], FeatureAccess]> = [
    ["admin", "view"],
    ["pmu_manager", "view"],
    ["pmu_govt_school_user", "view"],
    ["teacher", "none"],
    ["program_manager", "none"],
    ["program_admin", "none"],
    ["holistic_mentorship_admin", "none"],
    ["blended_mentor", "none"],
    ["blended_admin", "none"],
    ["alumni_manager", "none"],
  ];

  it.each(EXPECTED.flatMap(([role, access]) => [false, true].map((readOnly) => [role, readOnly, access] as const)))(
    "%s (read_only %s) → %s",
    (role, readOnly, access) => {
      const permission = makePermission({ role, level: 3, read_only: readOnly, school_codes: null });
      expect(getFeatureAccess(permission, "test_attendance")).toEqual({
        access,
        canView: access !== "none",
        canEdit: false,
      });
    },
  );

  it("is not NVS-gated: an NVS-only PMU Govt School User keeps view", () => {
    const permission = makePermission({ role: "pmu_govt_school_user", program_ids: [PROGRAM_IDS.NVS] });
    expect(getFeatureAccess(permission, "test_attendance").access).toBe("view");
  });
});

describe("exam_data feature (Exam Data Tab, #613)", () => {
  // Literal expectations from the PRD (§2): edit for Admin and both PMU roles,
  // none for every other role; the read-only rule turns edit into view.
  const EXPECTED: Array<[UserPermission["role"], FeatureAccess, FeatureAccess]> = [
    // role, access, access when read_only
    ["admin", "edit", "view"],
    ["pmu_manager", "edit", "view"],
    ["pmu_govt_school_user", "edit", "view"],
    ["teacher", "none", "none"],
    ["program_manager", "none", "none"],
    ["program_admin", "none", "none"],
    ["holistic_mentorship_admin", "none", "none"],
    ["blended_mentor", "none", "none"],
    ["blended_admin", "none", "none"],
    ["alumni_manager", "none", "none"],
  ];

  it.each(
    EXPECTED.flatMap(([role, access, readOnlyAccess]) => [
      [role, false, access] as const,
      [role, true, readOnlyAccess] as const,
    ]),
  )("%s (read_only %s) → %s", (role, readOnly, access) => {
    const permission = makePermission({ role, level: 3, read_only: readOnly, school_codes: null });
    expect(getFeatureAccess(permission, "exam_data")).toEqual({
      access,
      canView: access !== "none",
      canEdit: access === "edit",
    });
  });

  it("is not NVS-gated: an NVS-only PMU Govt School User keeps edit", () => {
    const permission = makePermission({ role: "pmu_govt_school_user", program_ids: [PROGRAM_IDS.NVS] });
    expect(getFeatureAccess(permission, "exam_data").access).toBe("edit");
  });
});

describe("nvs_performance feature (NVS Performance tab, #553)", () => {
  // Literal expectations from the PRD: view for Admin and both PMU roles,
  // none for every other role. No edit level, so read_only changes nothing.
  const EXPECTED: Array<[UserPermission["role"], FeatureAccess]> = [
    ["admin", "view"],
    ["pmu_manager", "view"],
    ["pmu_govt_school_user", "view"],
    ["teacher", "none"],
    ["program_manager", "none"],
    ["program_admin", "none"],
    ["holistic_mentorship_admin", "none"],
    ["blended_mentor", "none"],
    ["blended_admin", "none"],
    ["alumni_manager", "none"],
  ];

  it.each(EXPECTED.flatMap(([role, access]) => [false, true].map((readOnly) => [role, readOnly, access] as const)))(
    "%s (read_only %s) → %s",
    (role, readOnly, access) => {
      const permission = makePermission({ role, level: 3, read_only: readOnly, school_codes: null });
      expect(getFeatureAccess(permission, "nvs_performance")).toEqual({
        access,
        canView: access !== "none",
        canEdit: false,
      });
    },
  );

  it("is not NVS-gated: an NVS-only PMU Govt School User keeps view", () => {
    const permission = makePermission({ role: "pmu_govt_school_user", program_ids: [PROGRAM_IDS.NVS] });
    expect(getFeatureAccess(permission, "nvs_performance").access).toBe("view");
  });

  it("leaves performance unchanged: teachers, program managers and program admins keep view", () => {
    for (const role of ["teacher", "program_manager", "program_admin"] as const) {
      const permission = makePermission({ role, program_ids: [PROGRAM_IDS.COE, PROGRAM_IDS.NVS] });
      expect(getFeatureAccess(permission, "performance").access).toBe("view");
    }
  });

  it("every nvs_performance viewer also views performance (the reused combined-reports routes gate on it)", () => {
    for (const [role] of EXPECTED) {
      for (const readOnly of [false, true]) {
        const permission = makePermission({ role, level: 3, read_only: readOnly, school_codes: null });
        if (getFeatureAccess(permission, "nvs_performance").canView) {
          expect(getFeatureAccess(permission, "performance").canView).toBe(true);
        }
      }
    }
  });
});

describe("ai_test_insights feature (AI Test Insights tab, #550)", () => {
  // Literal expectations from the PRD (#550, Decision Summary): Teacher edit;
  // Program Manager, Program Admin and Admin view; every other role none.
  const EXPECTED: Array<[UserPermission["role"], FeatureAccess]> = [
    ["teacher", "edit"],
    ["program_manager", "view"],
    ["program_admin", "view"],
    ["admin", "view"],
    ["holistic_mentorship_admin", "none"],
    ["pmu_manager", "none"],
    ["pmu_govt_school_user", "none"],
    ["blended_mentor", "none"],
    ["blended_admin", "none"],
    ["alumni_manager", "none"],
  ];

  it.each(EXPECTED)("%s → %s", (role, access) => {
    const permission = makePermission({ role, level: 3, school_codes: null, program_ids: [PROGRAM_IDS.COE] });
    expect(getFeatureAccess(permission, "ai_test_insights")).toEqual({
      access,
      canView: access !== "none",
      canEdit: access === "edit",
    });
  });

  it("gives a read_only Teacher view", () => {
    const permission = makePermission({ role: "teacher", read_only: true, program_ids: [PROGRAM_IDS.COE] });
    expect(getFeatureAccess(permission, "ai_test_insights")).toEqual({
      access: "view",
      canView: true,
      canEdit: false,
    });
  });

  it.each(["teacher", "program_manager", "program_admin"] as const)(
    "is NVS-gated: an NVS-only %s gets none",
    (role) => {
      const permission = makePermission({ role, program_ids: [PROGRAM_IDS.NVS] });
      expect(getFeatureAccess(permission, "ai_test_insights").access).toBe("none");
    },
  );

  it("keeps view for an Admin, whose program context is never NVS-only", () => {
    const permission = makePermission({ role: "admin", level: 3, program_ids: [PROGRAM_IDS.NVS] });
    expect(getFeatureAccess(permission, "ai_test_insights").access).toBe("view");
  });

  it("gives a Punjab CoE Teacher edit", () => {
    const permission = makePermission({ role: "teacher", program_ids: [PROGRAM_IDS.PUNJAB_COE] });
    expect(getFeatureAccess(permission, "ai_test_insights").access).toBe("edit");
  });
});
