import { test, expect } from "@playwright/test";

import { getTestPool } from "../helpers/db";

// The 43 G10 Boards in table order, typed by hand from the board table at the
// end of #645 (group, full name, short form, older short forms). Edit Student,
// Add Student and Download List read this table directly.
const BOARDS: ReadonlyArray<[string, string, string, string[]]> = [
  ["National", "Central Board of Secondary Education", "CBSE", []],
  ["National", "Council for the Indian School Certificate Examinations", "CISCE", ["ICSE"]],
  ["State", "Assam State School Education Board", "ASSEB", ["SEBA"]],
  ["State", "Bihar School Examination Board", "BSEB", []],
  ["State", "Board of High School and Intermediate Education, Uttar Pradesh", "UPMSP", []],
  ["State", "Board of School Education Haryana", "BSEH", ["HBSE"]],
  ["State", "Board of Secondary Education, Andhra Pradesh", "BSEAP", []],
  ["State", "Board of Secondary Education, Madhya Pradesh", "MPBSE", []],
  ["State", "Board of Secondary Education, Manipur", "BOSEM", []],
  ["State", "Board of Secondary Education, Odisha", "BSE Odisha", []],
  ["State", "Board of Secondary Education, Rajasthan", "RBSE", ["BSER"]],
  ["State", "Board of Secondary Education, Telangana", "BSE Telangana", []],
  ["State", "Chhattisgarh Board of Secondary Education", "CGBSE", []],
  ["State", "Delhi Board of School Education", "DBSE", []],
  ["State", "Goa Board of Secondary and Higher Secondary Education", "GBSHSE", []],
  ["State", "Gujarat Secondary and Higher Secondary Education Board", "GSEB", ["GSHSEB"]],
  ["State", "H.P. Board of School Education", "HPBOSE", []],
  ["State", "J&K Board of School Education", "JKBOSE", []],
  ["State", "Jharkhand Academic Council", "JAC", []],
  ["State", "Karnataka School Examination and Assessment Board", "KSEAB", ["KSEEB"]],
  ["State", "Kerala Board of Public Examination", "KBPE", []],
  ["State", "Maharashtra State Board of Secondary and Higher Secondary Education", "MSBSHSE", []],
  ["State", "Meghalaya Board of School Education", "MBOSE", []],
  ["State", "Mizoram Board of School Education", "MBSE", []],
  ["State", "Nagaland Board of School Education", "NBSE", []],
  ["State", "Punjab School Education Board", "PSEB", []],
  ["State", "State Board of School Examinations (Secondary), Tamil Nadu", "DGE TN", []],
  ["State", "Tripura Board of Secondary Education", "TBSE", []],
  ["State", "Uttarakhand Board of School Education", "UBSE", []],
  ["State", "West Bengal Board of Secondary Education", "WBBSE", []],
  ["Open schooling", "A.P. Open School Society", "APOSS", []],
  ["Open schooling", "Bihar Board of Open Schooling & Examination", "BBOSE", []],
  ["Open schooling", "Board of Open Schooling & Skill Education", "BOSSE", []],
  ["Open schooling", "Chhattisgarh State Open School", "CGSOS", []],
  ["Open schooling", "Gujarat State Open School", "GSOS", []],
  ["Open schooling", "Haryana Open School", "HOS", []],
  ["Open schooling", "Himachal Pradesh State Open School", "HPSOS", []],
  ["Open schooling", "M.P. State Open School Education Board", "MPSOS", []],
  ["Open schooling", "National Institute of Open Schooling", "NIOS", []],
  ["Open schooling", "Punjab Open School", "Punjab Open School", []],
  ["Open schooling", "Rajasthan State Open School", "RSOS", []],
  ["Open schooling", "Telangana Open School Society", "TOSS", []],
  ["Open schooling", "The West Bengal Council of Rabindra Open Schooling", "WBCROS", []],
];

test.describe("G10 Board fixture table", () => {
  test("a fresh reset holds the 43 active boards in table order", async () => {
    const pool = getTestPool();
    try {
      const { rows } = await pool.query<{
        code: string;
        name: string;
        board_group: string;
        sort_order: number;
        is_active: boolean;
        search_aliases: string[];
      }>(
        `SELECT code, name, board_group, sort_order, is_active, search_aliases
           FROM g10_boards
          ORDER BY sort_order`
      );

      expect(rows).toEqual(
        BOARDS.map(([boardGroup, name, code, aliases], index) => ({
          code,
          name,
          board_group: boardGroup,
          sort_order: index + 1,
          is_active: true,
          search_aliases: aliases,
        }))
      );

      const groups = await pool.query<{ board_group: string; boards: number }>(
        `SELECT board_group, COUNT(*)::int AS boards
           FROM g10_boards
          WHERE is_active
          GROUP BY board_group
          ORDER BY MIN(sort_order)`
      );
      expect(groups.rows).toEqual([
        { board_group: "National", boards: 2 },
        { board_group: "State", boards: 28 },
        { board_group: "Open schooling", boards: 13 },
      ]);
    } finally {
      await pool.end();
    }
  });
});
