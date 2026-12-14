import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ query: vi.fn() }));

import { query } from "@/lib/db";
import type { UserPermission } from "@/lib/permissions";
import { cohortParams, findAlumni, listAlumniForSchool, listPendingForSchool, searchDigits } from "./students";

const mockQuery = vi.mocked(query);
const SCHOOL = { id: "7", code: "59525" };

beforeEach(() => {
  mockQuery.mockReset();
});

describe("cohortParams", () => {
  it("uses the current academic year, Grade 12 and the alumni programs in attribution order", () => {
    const [year, grade, programs] = cohortParams();
    expect(year).toMatch(/^\d{4}-\d{4}$/);
    expect(grade).toBe(12);
    expect(programs).toEqual([1, 86, 87, 74, 2, 94]);
  });
});

describe("listPendingForSchool", () => {
  it("narrows to the School's members and maps rows, newest pass-out year first then by name", async () => {
    mockQuery.mockResolvedValue([
      { user_id: "3", afid: null, first_name: "Zara", last_name: null, passout_year: "2025-2026", program: "JNV CoE", gender: null, stream: null },
      { user_id: "1", afid: "A1", first_name: "  Asha ", last_name: "Rao", passout_year: "2025-2026", program: "JNV CoE", gender: "Female", stream: "engineering" },
      { user_id: "2", afid: "A2", first_name: null, last_name: null, passout_year: "2019-2020", program: "JNV Nodal", gender: null, stream: null },
    ] as never);

    const rows = await listPendingForSchool(SCHOOL);

    expect(rows.map((r) => r.name)).toEqual(["Asha Rao", "Zara", "(no name)"]);
    expect(rows[0]).toEqual({
      userId: "1", afid: "A1", name: "Asha Rao", cohortYear: "2025-2026", program: "JNV CoE", gender: "Female", stream: "engineering",
    });
    expect(rows[1]).toMatchObject({ afid: "", gender: "", stream: "" });
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain("e2.group_type = 'school' AND e2.group_id = $4");
    expect(sql).toContain("NOT is_alumni AND COALESCE(status, '') <> 'dropout'");
    expect(params?.slice(3)).toEqual(["7", "59525"]);
  });
});

describe("listAlumniForSchool", () => {
  it("keeps alumni whose latest School is this one, newest cohort first", async () => {
    mockQuery.mockResolvedValue([
      { alumni_id: "95", user_id: "5", afid: "B1", first_name: "Ravi", last_name: "Kumar", cohort_year: "2018-2019", ug_status: "Graduated", current_status: null, college_ug: " NIT  Calicut " },
      { alumni_id: "96", user_id: "6", afid: null, first_name: "Meena", last_name: null, cohort_year: null, ug_status: null, current_status: "Employed", college_ug: null },
      { alumni_id: "94", user_id: "4", afid: "B2", first_name: "Anil", last_name: null, cohort_year: "2019-2020", ug_status: null, current_status: null, college_ug: null },
    ] as never);

    const rows = await listAlumniForSchool(SCHOOL);

    expect(rows.map((r) => r.name)).toEqual(["Anil", "Ravi Kumar", "Meena"]);
    expect(rows[1]).toEqual({
      alumniId: "95", userId: "5", afid: "B1", name: "Ravi Kumar", cohortYear: "2018-2019", ugStatus: "Graduated", currentStatus: "", collegeUg: "NIT Calicut",
    });
    expect(rows[2]).toMatchObject({ afid: "", cohortYear: "", currentStatus: "Employed", collegeUg: "" });
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain("WHERE school_code = $2");
    expect(params).toEqual(["7", "59525"]);
  });
});

describe("findAlumni", () => {
  const scoped = { level: 1, role: "alumni_manager", school_codes: ["59525"], regions: null, read_only: false } as unknown as UserPermission;
  const everywhere = { ...scoped, level: 3, school_codes: null } as unknown as UserPermission;
  const ROWS = [
    { alumni_id: "1", afid: "2632401171", first_name: "Asha", last_name: "Rao", cohort_year: "2019-2020", school_code: "59525", school_name: " JNV  Adilabad", school_region: null },
    { alumni_id: "2", afid: "2632401172", first_name: "Asha", last_name: "Devi", cohort_year: null, school_code: "11111", school_name: "Other", school_region: null },
    { alumni_id: "3", afid: "2632401173", first_name: "Asha", last_name: "K", cohort_year: null, school_code: null, school_name: null, school_region: null },
  ];

  it("searches the AFID, phone and WhatsApp by prefix when the query is digits, within the School codes", async () => {
    mockQuery.mockResolvedValue([] as never);
    await findAlumni(scoped, " 26324 ");
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain(
      "(s.student_id LIKE $1 OR u.phone LIKE $1 OR u.whatsapp_phone LIKE $1) AND (sch.code = ANY($2::text[]) OR sch.region = ANY($3::text[]))",
    );
    expect(params).toEqual(["26324%", ["59525"], []]);
    await findAlumni(scoped, "+91 98765-43210");
    expect(mockQuery.mock.calls[1][1]).toEqual(["9876543210%", ["59525"], []]);
  });

  it("reads a typed number as stored: digits only, without +91 or 0 before a phone", () => {
    expect(searchDigits("+91 98765 43210")).toBe("9876543210");
    expect(searchDigits("098765-43210")).toBe("9876543210");
    expect(searchDigits("(987) 654 3210")).toBe("9876543210");
    expect(searchDigits("2631108292")).toBe("2631108292");
    expect(searchDigits("987")).toBeNull();
    expect(searchDigits("asha 98765")).toBeNull();
  });

  it("matches every name word, with % and _ taken literally", async () => {
    mockQuery.mockResolvedValue([] as never);
    await findAlumni(everywhere, "asha 50%_x");
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toMatch(/ILIKE \$1 AND [^]*ILIKE \$2 AND TRUE/);
    expect(params).toEqual(["%asha%", "%50\\%\\_x%"]);
  });

  it("doesn't query for a too-short search", async () => {
    expect(await findAlumni(scoped, " a ")).toEqual([]);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("applies the scope in SQL before the LIMIT, so out-of-scope matches can't crowd out the person's own", async () => {
    mockQuery.mockResolvedValue([ROWS[0]] as never);
    expect((await findAlumni(scoped, "kumar")).map((a) => a.alumniId)).toEqual(["1"]);
    const [sql] = mockQuery.mock.calls[0];
    const where = sql.lastIndexOf("WHERE");
    expect(sql.indexOf("sch.code = ANY(", where)).toBeGreaterThan(where);
    expect(sql.indexOf("LIMIT 20", where)).toBeGreaterThan(sql.indexOf("sch.code = ANY(", where));
  });

  it("maps rows (no-School alumni come back blank) for all-schools access", async () => {
    mockQuery.mockResolvedValue(ROWS as never);
    const all = await findAlumni(everywhere, "asha");
    expect(all.map((a) => a.alumniId)).toEqual(["1", "2", "3"]);
    expect(all[0]).toEqual({
      alumniId: "1", afid: "2632401171", name: "Asha Rao", cohortYear: "2019-2020", schoolCode: "59525", schoolName: "JNV Adilabad",
    });
    expect(all[2]).toMatchObject({ schoolCode: "", schoolName: "", cohortYear: "" });
  });
});
