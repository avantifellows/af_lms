import { describe, expect, it } from "vitest";
import { G10_BOARD_ROWS } from "@/lib/__test-utils__/g10-boards";
import { g10BoardLabel, groupG10Boards, searchG10Boards } from "./g10-boards";

const found = (text: string) => searchG10Boards(G10_BOARD_ROWS, text).map(({ code }) => code);
const board = (code: string) => G10_BOARD_ROWS.find((row) => row.code === code)!;

describe("g10BoardLabel", () => {
  it.each([
    ["CISCE", "Council for the Indian School Certificate Examinations (CISCE)"],
    ["BSE Odisha", "Board of Secondary Education, Odisha (BSE Odisha)"],
    [
      "DGE TN",
      "State Board of School Examinations (Secondary), Tamil Nadu (DGE TN)",
    ],
    // No short form: its name is not repeated.
    ["Punjab Open School", "Punjab Open School"],
  ])("writes %s as its full name and short form", (code, label) => {
    expect(g10BoardLabel(board(code))).toBe(label);
  });
});

describe("searchG10Boards", () => {
  it("finds a board by its full name, ignoring case", () => {
    expect(found("jharkhand ACADEMIC council")).toEqual(["JAC"]);
  });

  it("finds a board by its short form", () => {
    expect(found("wbbse")).toEqual(["WBBSE"]);
    expect(found("DGE")).toEqual(["DGE TN"]);
  });

  it.each([
    ["ICSE", "CISCE"],
    ["BSER", "RBSE"],
    ["GSHSEB", "GSEB"],
    ["HBSE", "BSEH"],
    ["KSEEB", "KSEAB"],
    ["SEBA", "ASSEB"],
  ])("finds a board by its older short form: %s is %s", (older, code) => {
    expect(found(older)).toEqual([code]);
    expect(found(older.toLowerCase())).toEqual([code]);
  });

  it("needs every typed word, in any order and across name and short forms", () => {
    expect(found("rajasthan  secondary board")).toEqual(["RBSE"]);
    expect(found("open punjab")).toEqual(["Punjab Open School"]);
    expect(found("BSER rajasthan")).toEqual(["RBSE"]);
    expect(found("punjab")).toEqual(["PSEB", "Punjab Open School"]);
  });

  it("finds a board by the label it is shown with", () => {
    expect(found("Central Board of Secondary Education (CBSE)")).toEqual(["CBSE"]);
  });

  it("finds nothing when a word fits no board", () => {
    expect(found("rajasthan xyz")).toEqual([]);
    expect(found("Others")).toEqual([]);
  });

  it("offers all 43 for a blank search, in table order", () => {
    expect(found("  ")).toEqual(G10_BOARD_ROWS.map(({ code }) => code));
    expect(found("  ")).toHaveLength(43);
  });
});

describe("groupG10Boards", () => {
  it("puts the boards under the three headings, in table order", () => {
    const groups = groupG10Boards(G10_BOARD_ROWS);
    expect(groups.map(({ heading, boards }) => [heading, boards.length])).toEqual([
      ["National boards", 2],
      ["State boards", 28],
      ["Open schooling boards", 13],
    ]);
    expect(groups[0].boards.map(({ code }) => code)).toEqual(["CBSE", "CISCE"]);
    expect(groups[1].boards[0].code).toBe("ASSEB");
    expect(groups[2].boards.at(-1)?.code).toBe("WBCROS");
  });

  it("leaves out a heading with no boards", () => {
    expect(groupG10Boards([board("NIOS")])).toEqual([
      { heading: "Open schooling boards", boards: [board("NIOS")] },
    ]);
  });
});
