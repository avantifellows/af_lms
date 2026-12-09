import { describe, expect, it } from "vitest";

import {
  holisticGradeFullError,
  holisticPhaseInSequenceSql,
  holisticPhaseNumber,
  isHolisticPhaseInSequence,
  orderHolisticPhaseOptions,
  withHolisticPhaseNumbers,
  type HolisticPhaseState,
} from "./holistic-phase-number";

describe("Holistic Phase numbers (issues #516, #614)", () => {
  it("numbers Grade 11 Phases 1 to 3 and Grade 12 Phases 4 to 6", () => {
    expect([1, 2, 3].map((place) => holisticPhaseNumber(11, place))).toEqual([1, 2, 3]);
    expect([1, 2, 3].map((place) => holisticPhaseNumber(12, place))).toEqual([4, 5, 6]);
  });

  it("identifies Phases in the sequence (locked and open only) in JS and SQL", () => {
    expect(isHolisticPhaseInSequence("locked")).toBe(true);
    expect(isHolisticPhaseInSequence("open")).toBe(true);
    expect(isHolisticPhaseInSequence("replacement_draft")).toBe(false);
    expect(isHolisticPhaseInSequence("archived")).toBe(false);
    expect(holisticPhaseInSequenceSql("p")).toBe("p.state IN ('locked', 'open')");
  });

  it("numbers each Grade by its own order in a Plan that mixes Grades", () => {
    const plan = [
      { id: 1, grade: 11 as const, position: 1, state: "open" as const },
      { id: 2, grade: 12 as const, position: 2, state: "open" as const },
      { id: 15, grade: 11 as const, position: 3, state: "locked" as const },
      { id: 16, grade: 12 as const, position: 4, state: "locked" as const },
    ];

    expect(withHolisticPhaseNumbers(plan).map(({ id, number }) => [id, number]))
      .toEqual([[1, 1], [2, 4], [15, 2], [16, 5]]);
  });

  it("numbers the 8-row chained replacement worked example from issue #614", () => {
    const plan: Array<{ id: string; grade: 11 | 12; position: number; state: HolisticPhaseState }> = [
      { id: "G11 A", grade: 11, position: 1, state: "open" },
      { id: "G12 A", grade: 12, position: 2, state: "open" },
      { id: "G12 B", grade: 12, position: 3, state: "archived" },
      { id: "G12 C", grade: 12, position: 4, state: "archived" },
      { id: "G12 D", grade: 12, position: 5, state: "open" },
      { id: "G12 E", grade: 12, position: 6, state: "replacement_draft" },
      { id: "G11 B", grade: 11, position: 7, state: "open" },
      { id: "G12 F", grade: 12, position: 8, state: "locked" },
    ];

    expect(withHolisticPhaseNumbers(plan).map(({ id, number }) => [id, number])).toEqual([
      ["G11 A", 1],
      ["G12 A", 4],
      ["G12 B", 5],
      ["G12 C", 5],
      ["G12 D", 5],
      ["G12 E", 5],
      ["G11 B", 2],
      ["G12 F", 6],
    ]);
  });

  it("numbers replacing the first Phase of a Grade (issue #614 second worked example)", () => {
    const plan: Array<{ id: string; grade: 11 | 12; position: number; state: HolisticPhaseState }> = [
      { id: "G12 A", grade: 12, position: 1, state: "archived" },
      { id: "G12 B", grade: 12, position: 2, state: "open" },
      { id: "G12 C", grade: 12, position: 3, state: "replacement_draft" },
    ];

    expect(withHolisticPhaseNumbers(plan).map(({ id, number }) => [id, number])).toEqual([
      ["G12 A", 4],
      ["G12 B", 4],
      ["G12 C", 4],
    ]);
  });

  it("does not depend on the order the Phases are given in, or on gaps in position", () => {
    const plan = [
      { id: 16, grade: 12 as const, position: 40, state: "locked" as const },
      { id: 15, grade: 11 as const, position: 30, state: "open" as const },
      { id: 2, grade: 12 as const, position: 7, state: "open" as const },
      { id: 1, grade: 11 as const, position: 2, state: "open" as const },
    ];

    expect(withHolisticPhaseNumbers(plan).map(({ id, number }) => [id, number]))
      .toEqual([[16, 5], [15, 2], [2, 4], [1, 1]]);
  });

  it("numbers a Grade 12 Phase 4 when the Plan has no Grade 11 Phase, and an empty Plan gives nothing", () => {
    expect(withHolisticPhaseNumbers([{ grade: 12 as const, position: 1, state: "locked" as const }])).toEqual([
      { grade: 12, position: 1, state: "locked", number: 4 },
    ]);
    expect(withHolisticPhaseNumbers([])).toEqual([]);
  });

  it("orders Phase options with in-sequence Phases by number first, then Archived Phases in Plan order", () => {
    const numbered = withHolisticPhaseNumbers([
      { id: 20, grade: 12 as const, position: 2, state: "open" as const },
      { id: 21, grade: 12 as const, position: 3, state: "archived" as const },
      { id: 10, grade: 11 as const, position: 1, state: "open" as const },
      { id: 22, grade: 12 as const, position: 4, state: "archived" as const },
      { id: 23, grade: 12 as const, position: 5, state: "open" as const },
      { id: 11, grade: 11 as const, position: 7, state: "open" as const },
      { id: 24, grade: 12 as const, position: 8, state: "locked" as const },
    ]);

    expect(orderHolisticPhaseOptions(numbered).map(({ id, number, state }) => [id, number, state])).toEqual([
      [10, 1, "open"],
      [11, 2, "open"],
      [20, 4, "open"],
      [23, 5, "open"],
      [24, 6, "locked"],
      [21, 5, "archived"],
      [22, 5, "archived"],
    ]);
  });

  it("names the full Grade in the refusal", () => {
    expect(holisticGradeFullError(12)).toBe("Grade 12 already has 3 Phases");
  });
});
