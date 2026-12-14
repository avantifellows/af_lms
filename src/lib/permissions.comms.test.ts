import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  canAccessSchool,
  getCommsPhotosPermission,
  getFeatureAccess,
  getResolvedPermission,
  getUserPermission,
  isAdmin,
  isUserRole,
  type Feature,
  type UserPermission,
} from "./permissions";
import { COMMS_ROLE, isCommsRole } from "./constants";

vi.mock("./db", () => ({ query: vi.fn() }));

import { query } from "./db";
const mockQuery = vi.mocked(query);

beforeEach(() => {
  mockQuery.mockReset();
});

const OTHER_FEATURES: Feature[] = [
  "students",
  "visits",
  "curriculum",
  "holistic_mentorship",
  "performance",
  "summary_stats",
  "pm_dashboard",
  "quiz_sessions",
  "teacher_feedback",
  "ai_test_insights",
  "blended_learning",
  "alumni",
];

function permission(role: string, overrides: Partial<UserPermission> = {}): UserPermission {
  return {
    email: `${role}@avantifellows.org`,
    level: 1,
    role,
    school_codes: null,
    regions: null,
    program_ids: [],
    read_only: false,
    ...overrides,
  } as UserPermission;
}

function withRow(role: string, readOnly = false) {
  mockQuery.mockImplementation(async (sql: string) => {
    if (sql.includes("FROM user_permission")) {
      return [
        {
          email: "comms@avantifellows.org",
          level: 1,
          role,
          school_codes: null,
          regions: null,
          program_ids: [],
          read_only: readOnly,
          user_id: 801,
        },
      ];
    }
    return [];
  });
}

describe("comms role", () => {
  it("is a known role with a client-safe constant", () => {
    expect(COMMS_ROLE).toBe("comms");
    expect(isCommsRole("comms")).toBe(true);
    expect(isCommsRole("admin")).toBe(false);
    expect(isCommsRole(undefined)).toBe(false);
    expect(isUserRole("comms")).toBe(true);
  });

  it("gets comms_photos and nothing else", () => {
    expect(getFeatureAccess(permission("comms"), "comms_photos").access).toBe("edit");
    for (const feature of OTHER_FEATURES) {
      expect(getFeatureAccess(permission("comms"), feature).access).toBe("none");
    }
  });

  it("read-only comms can view photos but not edit", () => {
    expect(getFeatureAccess(permission("comms", { read_only: true }), "comms_photos").access).toBe("view");
  });

  it("is denied by the shared lookup, so no School or admin gate opens", async () => {
    withRow("comms");
    expect(await getUserPermission("comms@avantifellows.org")).toBeNull();
    expect(await getResolvedPermission("comms@avantifellows.org")).toBeNull();
    expect(await canAccessSchool("comms@avantifellows.org", "70705")).toBe(false);
    expect(await isAdmin("comms@avantifellows.org")).toBe(false);
  });

  it("comms photos code reads the comms row through its own lookup", async () => {
    withRow("comms");
    const row = await getCommsPhotosPermission("comms@avantifellows.org");
    expect(row?.role).toBe("comms");
  });
});

describe("comms_photos feature matrix", () => {
  it.each([
    ["teacher", "edit"],
    ["program_manager", "edit"],
    ["program_admin", "edit"],
    ["admin", "edit"],
    // PMU roles hold no centre seats, and photos are reached only through seats.
    ["pmu_manager", "none"],
    ["pmu_govt_school_user", "none"],
    ["comms", "edit"],
    ["holistic_mentorship_admin", "none"],
    ["blended_mentor", "none"],
    ["blended_admin", "none"],
    ["alumni_manager", "none"],
  ])("%s → %s", (role, expected) => {
    // PMU rows are pinned to the NVS program; others carry a CoE program.
    const programIds = role.startsWith("pmu") ? [64] : [1];
    expect(getFeatureAccess(permission(role, { program_ids: programIds }), "comms_photos").access).toBe(expected);
  });
});
