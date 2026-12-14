import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/bigquery", () => ({
  isSessionOnlyForProgram: vi.fn(),
  hasNvsStudentsInSession: vi.fn(),
}));
vi.mock("@/lib/test-set-list", () => ({
  nvsMonthlyTestSessionKeys: vi.fn(),
}));

import { hasNvsStudentsInSession, isSessionOnlyForProgram } from "@/lib/bigquery";
import { nvsMonthlyTestSessionKeys } from "@/lib/test-set-list";
import type { UserPermission } from "@/lib/permissions";
import {
  refuseCombinedReportSession,
  refuseOutsidePmuSession,
  refusePmuSessionOr502,
} from "./performance-session-pin";

const mockSessionPin = vi.mocked(isSessionOnlyForProgram);
const mockHasNvs = vi.mocked(hasNvsStudentsInSession);
const mockMonthlyKeys = vi.mocked(nvsMonthlyTestSessionKeys);

const perm = (role: UserPermission["role"]): UserPermission => ({
  email: `${role}@avantifellows.org`,
  level: 3,
  role,
  school_codes: null,
  regions: null,
  program_ids: [1],
  read_only: false,
});

const PMU = perm("pmu_manager");
const PMU_GOVT = perm("pmu_govt_school_user");
const PM = perm("program_manager");
const TEACHER = perm("teacher");
const ADMIN = perm("admin");
const JNV = { udise_code: "27360205901", af_school_category: "JNV" };
const NON_JNV = { udise_code: "27360205901", af_school_category: "Punjab CoE" };

beforeEach(() => {
  vi.resetAllMocks();
});

describe("refuseOutsidePmuSession", () => {
  it("returns null for other roles without a warehouse lookup", async () => {
    await expect(refuseOutsidePmuSession(PM, "1234", "s1")).resolves.toBeNull();
    await expect(refuseOutsidePmuSession(null, "1234", "s1")).resolves.toBeNull();
    expect(mockSessionPin).not.toHaveBeenCalled();
  });

  it("returns null for a PMU caller on a JNV NVS session", async () => {
    mockSessionPin.mockResolvedValue(true);
    await expect(refuseOutsidePmuSession(PMU, "1234", "s1")).resolves.toBeNull();
    expect(mockSessionPin).toHaveBeenCalledWith("1234", "s1", "JNV NVS");
  });

  it("403s a PMU caller on another session by default, 404s when asked", async () => {
    mockSessionPin.mockResolvedValue(false);
    const denied = await refuseOutsidePmuSession(PMU, "1234", "s1");
    expect(denied?.status).toBe(403);
    const hidden = await refuseOutsidePmuSession(PMU, "1234", "s1", 404);
    expect(hidden?.status).toBe(404);
  });
});

describe("refusePmuSessionOr502", () => {
  it("passes the 403 refusal through", async () => {
    mockSessionPin.mockResolvedValue(false);
    const res = await refusePmuSessionOr502(PMU, "1234", "s1");
    expect(res?.status).toBe(403);
  });

  it("502s when the lookup fails, logging the message only", async () => {
    mockSessionPin.mockRejectedValue(new Error("bq down"));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await refusePmuSessionOr502(PMU, "1234", "s1");
    expect(res?.status).toBe(502);
    expect(errorSpy).toHaveBeenCalledWith("PMU session pin lookup failed:", "bq down");
    errorSpy.mockRestore();
  });

  it("returns null for other roles without a warehouse lookup", async () => {
    await expect(refusePmuSessionOr502(PM, "1234", "s1")).resolves.toBeNull();
    expect(mockSessionPin).not.toHaveBeenCalled();
  });
});

describe("refuseCombinedReportSession", () => {
  it("returns null without any lookup for admins at a JNV and non-PMU roles at non-JNV schools", async () => {
    await expect(refuseCombinedReportSession({ permission: ADMIN, school: JNV }, "s1")).resolves.toBeNull();
    await expect(refuseCombinedReportSession({ permission: PM, school: NON_JNV }, "s1")).resolves.toBeNull();
    await expect(refuseCombinedReportSession({ permission: null, school: JNV }, undefined)).resolves.toBeNull();
    expect(mockSessionPin).not.toHaveBeenCalled();
    expect(mockMonthlyKeys).not.toHaveBeenCalled();
    expect(mockHasNvs).not.toHaveBeenCalled();
  });

  describe.each([
    ["PMU Manager", PMU],
    ["PMU Govt School User", PMU_GOVT],
  ])("for %s", (_label, permission) => {
    it("uses trimmed canonical school.udise_code and allows JNV NVS sessions", async () => {
      mockSessionPin.mockResolvedValue(true);
      await expect(
        refuseCombinedReportSession({ permission, school: { ...JNV, udise_code: " 27360205901 " } }, " nvs-1 "),
      ).resolves.toBeNull();
      expect(mockSessionPin).toHaveBeenCalledWith("27360205901", "nvs-1", "JNV NVS");
      expect(mockMonthlyKeys).not.toHaveBeenCalled();
      expect(mockHasNvs).not.toHaveBeenCalled();
    });

    it("refuses non-NVS sessions with 403 by default or 404 when asked", async () => {
      mockSessionPin.mockResolvedValue(false);
      expect((await refuseCombinedReportSession({ permission, school: JNV }, "coe-1"))?.status).toBe(403);
      expect((await refuseCombinedReportSession({ permission, school: JNV }, "coe-1", 404))?.status).toBe(404);
    });

    it("502s (fails closed) when BigQuery fails, logging message only", async () => {
      mockSessionPin.mockRejectedValue(new Error("bq down"));
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const res = await refuseCombinedReportSession({ permission, school: JNV }, "nvs-1");
      expect(res?.status).toBe(502);
      expect(errorSpy).toHaveBeenCalledWith("PMU session pin lookup failed:", "bq down");
      errorSpy.mockRestore();
    });

    it.each([null, undefined, "", "   "])("fails closed without querying BigQuery when udise_code is %j", async (udise_code) => {
      const res = await refuseCombinedReportSession({ permission, school: { ...JNV, udise_code } }, "nvs-1", 404);
      expect(res?.status).toBe(404);
      expect(mockSessionPin).not.toHaveBeenCalled();
    });

    it.each([null, undefined, "", "   "])("fails closed without querying BigQuery when sessionId is %j", async (sessionId) => {
      const res = await refuseCombinedReportSession({ permission, school: JNV }, sessionId);
      expect(res?.status).toBe(403);
      expect(mockSessionPin).not.toHaveBeenCalled();
    });
  });

  describe("for a caller who hides JNV NVS at a JNV School", () => {
    it("refuses NVS Monthly Test sessions via Postgres without calling BigQuery", async () => {
      mockMonthlyKeys.mockResolvedValue(new Set(["nvs-monthly"]));
      expect((await refuseCombinedReportSession({ permission: TEACHER, school: JNV }, "nvs-monthly"))?.status).toBe(403);
      expect((await refuseCombinedReportSession({ permission: PM, school: JNV }, "nvs-monthly", 404))?.status).toBe(404);
      expect(mockHasNvs).not.toHaveBeenCalled();
    });

    it("502s when the Postgres monthly-test lookup fails", async () => {
      mockMonthlyKeys.mockRejectedValue(new Error("pg down"));
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const res = await refuseCombinedReportSession({ permission: TEACHER, school: JNV }, "s1");
      expect(res?.status).toBe(502);
      expect(mockHasNvs).not.toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    it("refuses non-monthly sessions sat by JNV NVS students using canonical udise_code", async () => {
      mockMonthlyKeys.mockResolvedValue(new Set());
      mockHasNvs.mockResolvedValue(true);
      const res = await refuseCombinedReportSession({ permission: TEACHER, school: JNV }, "EnableStudents_opt");
      expect(res?.status).toBe(403);
      await expect(res?.json()).resolves.toEqual({
        error: "Access denied",
        code: "nvs_shared_session",
      });
      expect(mockHasNvs).toHaveBeenCalledWith("27360205901", "EnableStudents_opt");

      const hidden = await refuseCombinedReportSession({ permission: PM, school: JNV }, "EnableStudents_opt", 404);
      expect(hidden?.status).toBe(404);
      await expect(hidden?.json()).resolves.toEqual({ error: "Not found" });
    });

    it("allows non-monthly sessions with no JNV NVS students", async () => {
      mockMonthlyKeys.mockResolvedValue(new Set());
      mockHasNvs.mockResolvedValue(false);
      await expect(refuseCombinedReportSession({ permission: TEACHER, school: JNV }, "coe-only")).resolves.toBeNull();
    });

    it("502s (fails closed) when the BigQuery NVS student check fails", async () => {
      mockMonthlyKeys.mockResolvedValue(new Set());
      mockHasNvs.mockRejectedValue(new Error("bq down"));
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const res = await refuseCombinedReportSession({ permission: TEACHER, school: JNV }, "EnableStudents_opt");
      expect(res?.status).toBe(502);
      expect(errorSpy).toHaveBeenCalledWith("NVS session student lookup failed:", "bq down");
      errorSpy.mockRestore();
    });

    it.each([null, undefined, "", "   "])("fails closed without querying Postgres or BigQuery when udise_code is %j", async (udise_code) => {
      const res = await refuseCombinedReportSession({ permission: TEACHER, school: { ...JNV, udise_code } }, "coe-only");
      expect(res?.status).toBe(403);
      expect(mockMonthlyKeys).not.toHaveBeenCalled();
      expect(mockHasNvs).not.toHaveBeenCalled();
    });

    it.each([null, undefined, "", "   "])("fails closed without querying Postgres or BigQuery when sessionId is %j", async (sessionId) => {
      const res = await refuseCombinedReportSession({ permission: PM, school: JNV }, sessionId, 404);
      expect(res?.status).toBe(404);
      expect(mockMonthlyKeys).not.toHaveBeenCalled();
      expect(mockHasNvs).not.toHaveBeenCalled();
    });
  });
});
