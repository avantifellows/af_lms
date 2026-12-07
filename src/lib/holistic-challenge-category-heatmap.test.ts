import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./db", () => ({ query: vi.fn() }));
vi.mock("./holistic-progress", async (importOriginal) => ({
  ...await importOriginal<typeof import("./holistic-progress")>(),
  getHolisticProgressAcademicYears: vi.fn(),
}));

import { query } from "./db";
import { getHolisticChallengeCategoryHeatmap } from "./holistic-challenge-category-heatmap";
import { getHolisticProgressAcademicYears } from "./holistic-progress";
import type { UserPermission } from "./permissions";

const mockQuery = vi.mocked(query);
const mockAcademicYears = vi.mocked(getHolisticProgressAcademicYears);

const admin: UserPermission = { email: "admin@example.com", level: 3, role: "admin" };
const programManager: UserPermission = {
  email: "pm@example.com", level: 1, role: "program_manager", school_codes: ["SCH001"],
};

const phaseRows = [
  { id: "70", position: 1, title: "Kick-off", state: "locked" },
  { id: "71", position: 2, title: "Check-in", state: "open" },
  { id: "72", position: 4, title: "Review", state: "open" },
];

// Total rows (no School), School rows, and a hidden School, in database order.
const gridRows = [
  { row_kind: "total", school_id: null, school_code: null, school_name: null, category_code: null, students: "5" },
  { row_kind: "total", school_id: null, school_code: null, school_name: null, category_code: "academic.exam_related", students: "3" },
  { row_kind: "total", school_id: null, school_code: null, school_name: null, category_code: "retired.category", students: "9" },
  { row_kind: "school", school_id: "2", school_code: "SCH002", school_name: "Beta School", category_code: null, students: 2 },
  { row_kind: "school", school_id: "2", school_code: "SCH002", school_name: "Beta School", category_code: "non_academic.financial", students: 1 },
  { row_kind: "school", school_id: "3", school_code: "SCH003", school_name: "Alpha School", category_code: null, students: "2" },
  { row_kind: "school", school_id: "1", school_code: "SCH001", school_name: "Alpha School", category_code: "academic.exam_related", students: "1" },
  { row_kind: "school", school_id: "9", school_code: "SCH009", school_name: null, category_code: null, students: "1" },
  { row_kind: "hidden", school_id: "4", school_code: "SCH004", school_name: "Delta School", category_code: null, students: 0 },
  { row_kind: "hidden", school_id: "5", school_code: "SCH005", school_name: "Echo School", category_code: null, students: 0 },
];

const filters = (overrides: Partial<Parameters<typeof getHolisticChallengeCategoryHeatmap>[0]> = {}) => ({
  programIds: [1],
  allPrograms: false,
  academicYear: "2026-2027",
  grade: 11 as const,
  phaseId: null,
  ...overrides,
});

const gridCall = () => mockQuery.mock.calls.find(([sql]) => sql.includes("WITH heatmap_phases"));

describe("getHolisticChallengeCategoryHeatmap", () => {
  beforeEach(() => {
    mockQuery.mockReset();
    mockQuery.mockImplementation(async (sql: string) =>
      (sql.includes("WITH heatmap_phases") ? gridRows : phaseRows) as never);
    mockAcademicYears.mockReset();
    mockAcademicYears.mockResolvedValue(["2025-2026"]);
  });

  it("builds the All Schools row, Schools by name then code, and the hidden School count", async () => {
    const heatmap = await getHolisticChallengeCategoryHeatmap(filters(), admin);

    expect(heatmap?.total.studentCount).toBe(5);
    expect(heatmap?.total.counts["academic.exam_related"]).toBe(3);
    expect(heatmap?.total.counts["academic.subject_concept"]).toBe(0);
    expect(heatmap?.total.counts).not.toHaveProperty("retired.category");
    expect(heatmap?.schools.map(({ id, code, name, studentCount }) => [id, code, name, studentCount])).toEqual([
      [1, "SCH001", "Alpha School", 0],
      [3, "SCH003", "Alpha School", 2],
      [2, "SCH002", "Beta School", 2],
      [9, "SCH009", "SCH009", 1],
    ]);
    expect(heatmap?.schools[0].counts["academic.exam_related"]).toBe(1);
    expect(heatmap?.schools[2].counts["non_academic.financial"]).toBe(1);
    expect(heatmap?.hiddenSchoolCount).toBe(2);
  });

  it("keeps Schools that share a code, or have none, as separate rows", async () => {
    mockQuery.mockImplementation(async (sql: string) => (sql.includes("WITH heatmap_phases") ? [
      { row_kind: "school", school_id: "11", school_code: "SHARED", school_name: "Kilo School", category_code: null, students: "2" },
      { row_kind: "school", school_id: "12", school_code: "SHARED", school_name: "Kilo School", category_code: null, students: "1" },
      { row_kind: "school", school_id: "12", school_code: "SHARED", school_name: "Kilo School", category_code: "academic.other", students: "1" },
      { row_kind: "school", school_id: "13", school_code: null, school_name: "Lima School", category_code: null, students: "3" },
      { row_kind: "school", school_id: "14", school_code: null, school_name: "Lima School", category_code: null, students: "4" },
    ] : phaseRows) as never);

    const heatmap = await getHolisticChallengeCategoryHeatmap(filters(), admin);

    expect(heatmap?.schools.map(({ id, code, studentCount }) => [id, code, studentCount])).toEqual([
      [11, "SHARED", 2],
      [12, "SHARED", 1],
      [13, "", 3],
      [14, "", 4],
    ]);
    expect(heatmap?.schools[0].counts["academic.other"]).toBe(0);
    expect(heatmap?.schools[1].counts["academic.other"]).toBe(1);
  });

  it("lists the Grade's Phases in Plan order and defaults to the latest Open Phase", async () => {
    const heatmap = await getHolisticChallengeCategoryHeatmap(filters(), admin);

    expect(heatmap).toMatchObject({
      programIds: [1], academicYear: "2026-2027", grade: 11, phaseId: null, defaultPhaseId: 72,
    });
    expect(heatmap?.phases).toEqual([
      { id: 70, number: 1, title: "Kick-off", state: "locked" },
      { id: 71, number: 2, title: "Check-in", state: "open" },
      { id: 72, number: 3, title: "Review", state: "open" },
    ]);
    expect(mockQuery.mock.calls[0][1]).toEqual([1, "2026-2027", 11]);
  });

  // Issue #516: Grade 12 Phases are numbered from 4, whatever their Plan positions.
  it("numbers a Grade 12 heatmap's Phases 4 and 5", async () => {
    mockQuery.mockImplementation(async (sql: string) => (sql.includes("WITH heatmap_phases") ? gridRows : [
      { id: "2", position: 2, title: "Better Stress Management", state: "open" },
      { id: "16", position: 4, title: "Strategic Preparation", state: "locked" },
    ]) as never);

    const heatmap = await getHolisticChallengeCategoryHeatmap(filters({ grade: 12 }), admin);

    expect(heatmap?.phases).toEqual([
      { id: 2, number: 4, title: "Better Stress Management", state: "open" },
      { id: 16, number: 5, title: "Strategic Preparation", state: "locked" },
    ]);
  });

  it("defaults to All Phases when the Grade has no Open Phase", async () => {
    mockQuery.mockImplementation(async (sql: string) =>
      (sql.includes("WITH heatmap_phases") ? [] : [phaseRows[0]]) as never);

    const heatmap = await getHolisticChallengeCategoryHeatmap(filters({ grade: 12 }), admin);

    expect(heatmap?.defaultPhaseId).toBeNull();
    expect(heatmap?.total).toEqual(expect.objectContaining({ studentCount: 0 }));
    expect(heatmap?.schools).toEqual([]);
    expect(heatmap?.hiddenSchoolCount).toBe(0);
  });

  it("passes a selected Phase of the Plan through to the aggregation without a School scope for Admins", async () => {
    const heatmap = await getHolisticChallengeCategoryHeatmap(filters({ phaseId: 71 }), admin);

    expect(heatmap?.phaseId).toBe(71);
    const [sql, params] = gridCall()!;
    expect(params).toEqual([[1], "2026-2027", 11, 71]);
    expect(sql).not.toContain("mapping_school.code = ANY");
  });

  it("rejects a Phase outside the Program's Plan without running the aggregation", async () => {
    await expect(getHolisticChallengeCategoryHeatmap(filters({ phaseId: 99 }), admin)).resolves.toBeNull();
    expect(gridCall()).toBeUndefined();
  });

  it("skips Phases for All Programs and scopes a PM to their Schools", async () => {
    mockAcademicYears.mockImplementation(async (programId) =>
      (programId === 1 ? ["2025-2026"] : ["2024-2025", "2025-2026"]));

    const heatmap = await getHolisticChallengeCategoryHeatmap(
      filters({ programIds: [1, 2], allPrograms: true }), programManager);

    expect(heatmap).toMatchObject({ programIds: [1, 2], phases: [], defaultPhaseId: null });
    expect(heatmap?.academicYears).toEqual(["2026-2027", "2025-2026", "2024-2025"]);
    expect(mockAcademicYears).toHaveBeenCalledWith(2, programManager);
    expect(mockQuery).toHaveBeenCalledTimes(1);
    const [sql, params] = gridCall()!;
    expect(sql).toContain("AND mapping_school.code = ANY($5::text[])");
    expect(params).toEqual([[1, 2], "2026-2027", 11, null, ["SCH001"]]);
  });

  it("rejects any Phase for All Programs", async () => {
    await expect(getHolisticChallengeCategoryHeatmap(
      filters({ programIds: [1, 2], allPrograms: true, phaseId: 71 }), admin)).resolves.toBeNull();
    expect(mockQuery).not.toHaveBeenCalled();
  });

  // Issue #614: All Phases excludes Archived/drafts, Phase list uses shared numbering and puts Archived last.
  describe("Phase replacement (#614)", () => {
    const chainedGrade12PhasesWithDraft = [
      { id: "20", position: 2, title: "G12 A", state: "open" },
      { id: "21", position: 3, title: "G12 B first 5", state: "archived" },
      { id: "22", position: 4, title: "G12 C second 5", state: "archived" },
      { id: "23", position: 5, title: "G12 D live 5", state: "open" },
      { id: "25", position: 6, title: "G12 E draft", state: "replacement_draft" },
      { id: "24", position: 8, title: "G12 F", state: "locked" },
    ];
    const mockPhaseQuery = async (sql: string) => {
      if (sql.includes("WITH heatmap_phases")) return gridRows as never;
      return (sql.includes("phase.state <> 'replacement_draft'")
        ? chainedGrade12PhasesWithDraft.filter(({ state }) => state !== "replacement_draft")
        : chainedGrade12PhasesWithDraft) as never;
    };

    it("restricts All Phases to in-sequence Phases, orders Archived last, and numbers via shared rule", async () => {
      mockQuery.mockImplementation(mockPhaseQuery);

      const heatmap = await getHolisticChallengeCategoryHeatmap(filters({ grade: 12 }), admin);

      expect(String(mockQuery.mock.calls[0][0])).toContain("AND phase.state <> 'replacement_draft'");
      const gridSql = String(gridCall()![0]).replace(/\s+/g, " ");
      expect(gridSql).toContain("($4::bigint IS NULL AND phase.state IN ('locked', 'open'))");
      expect(gridSql).toContain("OR (phase.id = $4 AND phase.state <> 'replacement_draft')");
      expect(heatmap?.phases).toEqual([
        { id: 20, number: 4, title: "G12 A", state: "open" },
        { id: 23, number: 5, title: "G12 D live 5", state: "open" },
        { id: 24, number: 6, title: "G12 F", state: "locked" },
        { id: 21, number: 5, title: "G12 B first 5", state: "archived" },
        { id: 22, number: 5, title: "G12 C second 5", state: "archived" },
      ]);
      expect(heatmap?.defaultPhaseId).toBe(23);
    });

    it("accepts an Archived Phase id and passes it to the aggregation query", async () => {
      mockQuery.mockImplementation(mockPhaseQuery);

      const heatmap = await getHolisticChallengeCategoryHeatmap(filters({ grade: 12, phaseId: 21 }), admin);

      expect(heatmap?.phaseId).toBe(21);
      expect(gridCall()![1]).toEqual([[1], "2026-2027", 12, 21]);
    });

    it("rejects a Replacement Draft id because the SQL query filters out replacement_draft", async () => {
      mockQuery.mockImplementation(mockPhaseQuery);

      await expect(
        getHolisticChallengeCategoryHeatmap(filters({ grade: 12, phaseId: 25 }), admin),
      ).resolves.toBeNull();
      expect(gridCall()).toBeUndefined();
    });
  });
});
