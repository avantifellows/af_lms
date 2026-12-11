import { describe, expect, it } from "vitest";
import {
  canonicalSchoolUdise,
  hasPerformanceProgramAccess,
  hidesNvs,
  performancePrograms,
  programFilterFor,
  resolvePerformanceProgram,
} from "./performance-program";

describe("performancePrograms", () => {
  it("gives admins (read-only too) and a caller with no row every program", () => {
    expect(performancePrograms({ role: "admin", program_ids: [1] } as never)).toBe("all");
    expect(performancePrograms(null)).toBe("all");
  });

  it("pins PMU roles to JNV NVS, whatever their program_ids", () => {
    expect(performancePrograms({ role: "pmu_manager", program_ids: [1, 64] } as never)).toEqual(new Set(["JNV NVS"]));
  });

  it("gives everyone else the labels of their program_ids, dropping unknown ids", () => {
    expect(performancePrograms({ role: "teacher", program_ids: [1, 74, 999] } as never)).toEqual(new Set(["JNV CoE", "Punjab CoE"]));
    expect(performancePrograms({ role: "program_manager", program_ids: null } as never)).toEqual(new Set());
  });

  it("never gives JNV NVS to a caller without nvs_performance (#553)", () => {
    for (const role of ["teacher", "program_manager", "program_admin"]) {
      expect(performancePrograms({ role, program_ids: [1, 64] } as never)).toEqual(new Set(["JNV CoE"]));
    }
  });

  it("adds the program of each centre seat, as getProgramContextSync does", () => {
    const seated = (program_ids: number[] | null) =>
      ({ role: "teacher", program_ids, scope: { schools: new Set(), centres: new Set([9]), programs: new Set([74]) } }) as never;
    expect(performancePrograms(seated(null))).toEqual(new Set(["Punjab CoE"]));
    expect(performancePrograms(seated([1]))).toEqual(new Set(["JNV CoE", "Punjab CoE"]));
  });
});

describe("hidesNvs (#607)", () => {
  const JNV = { af_school_category: "JNV" };

  it("is true only for a caller without nvs_performance at a JNV School", () => {
    for (const role of ["teacher", "program_manager", "program_admin"]) {
      expect(hidesNvs({ role, program_ids: [1] } as never, JNV)).toBe(true);
      expect(hidesNvs({ role, program_ids: [1] } as never, { af_school_category: "Punjab CoE" })).toBe(false);
      expect(hidesNvs({ role, program_ids: [1] } as never, {})).toBe(false);
    }
    for (const role of ["admin", "pmu_manager", "pmu_govt_school_user"]) {
      expect(hidesNvs({ role, program_ids: [64] } as never, JNV)).toBe(false);
    }
    expect(hidesNvs(null, JNV)).toBe(false);
  });
});

describe("programFilterFor (#607)", () => {
  it("keeps a named program, and leaves out JNV NVS only when none is named and the caller hides it", () => {
    expect(programFilterFor("JNV CoE", true)).toBe("JNV CoE");
    expect(programFilterFor("JNV CoE", false)).toBe("JNV CoE");
    expect(programFilterFor(undefined, true)).toEqual({ exclude: "JNV NVS" });
    expect(programFilterFor(undefined, false)).toBeUndefined();
  });
});

describe("resolvePerformanceProgram: a program that isn't a string (#610 review 3)", () => {
  const roles = ["teacher", "program_manager", "program_admin", "admin", "pmu_manager", "pmu_govt_school_user"];

  it.each([{ exclude: "x" }, { exclude: "JNV NVS" }, ["JNV CoE"], 7, 0, false, true, null])("refuses %j with 400 for every role", async (program) => {
    for (const role of [...roles, null]) {
      const permission = role == null ? null : ({ role, program_ids: [1] } as never);
      const pinned = resolvePerformanceProgram(permission, program);
      expect(pinned.ok).toBe(false);
      if (pinned.ok) continue;
      expect(pinned.response.status).toBe(400);
      expect(await pinned.response.json()).toEqual({ error: "program must be a string" });
    }
  });

  it("still reads a missing or empty program as none, and passes a named one", () => {
    const teacher = { role: "teacher", program_ids: [1] } as never;
    expect(resolvePerformanceProgram(teacher, undefined)).toEqual({ ok: true, program: undefined });
    expect(resolvePerformanceProgram(teacher, "")).toEqual({ ok: true, program: undefined });
    expect(resolvePerformanceProgram(teacher, "JNV CoE")).toEqual({ ok: true, program: "JNV CoE" });
  });

  it("refuses a non-admin/non-PMU caller with zero readable performance programs (NVS-only or empty)", async () => {
    for (const role of ["teacher", "program_manager", "program_admin"]) {
      for (const program_ids of [[64], [], null]) {
        const permission = { role, program_ids } as never;
        expect(hasPerformanceProgramAccess(permission)).toBe(false);
        for (const requested of [undefined, "", "JNV CoE", "JNV NVS"]) {
          const resolved = resolvePerformanceProgram(permission, requested);
          expect(resolved.ok).toBe(false);
          if (!resolved.ok) expect(resolved.response.status).toBe(403);
        }
      }
    }
  });

  it("allows admins, PMU roles, null permission, and non-admins with a physical-centre program or seat", () => {
    expect(hasPerformanceProgramAccess(null)).toBe(true);
    expect(hasPerformanceProgramAccess({ role: "admin", program_ids: [] } as never)).toBe(true);
    expect(hasPerformanceProgramAccess({ role: "admin", program_ids: [64], read_only: true } as never)).toBe(true);
    expect(hasPerformanceProgramAccess({ role: "pmu_manager", program_ids: [64] } as never)).toBe(true);
    expect(hasPerformanceProgramAccess({ role: "pmu_govt_school_user", program_ids: [64] } as never)).toBe(true);
    expect(hasPerformanceProgramAccess({ role: "teacher", program_ids: [1, 64] } as never)).toBe(true);
    expect(
      hasPerformanceProgramAccess({
        role: "teacher",
        program_ids: [64],
        scope: { schools: new Set(["70705"]), centres: new Set([9]), programs: new Set([1]) },
      } as never),
    ).toBe(true);
  });
});

describe("canonicalSchoolUdise", () => {
  it("prefers trimmed school.udise_code over the URL param", () => {
    expect(canonicalSchoolUdise({ udise_code: "  24120100101  " }, "70705")).toBe("24120100101");
  });

  it("falls back to the URL param when udise_code is absent or blank", () => {
    expect(canonicalSchoolUdise({}, "70705")).toBe("70705");
    expect(canonicalSchoolUdise({ udise_code: null }, "70705")).toBe("70705");
    expect(canonicalSchoolUdise({ udise_code: "   " }, "70705")).toBe("70705");
  });
});
