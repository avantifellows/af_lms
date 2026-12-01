import ExcelJS from "exceljs";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { downloadNvsWorkbook, nvsWorkbook } from "@/lib/nvs-performance-export";
import type { NvsSheet } from "@/lib/nvs-performance-rules";

const { saveBlob } = vi.hoisted(() => ({ saveBlob: vi.fn() }));
vi.mock("@/lib/file-download", () => ({ saveBlob }));

const SHEETS: NvsSheet[] = [
  { name: "Subjects", header: ["Subject", "Avg score"], rows: [["Physics", "20%"], ["Chemistry", "50%"]] },
  { name: "Subjects + chapters", header: ["Subject", "Chapter", "Avg score"], rows: [["Physics", "", "20%"], ["Physics", "Optics", "19%"]] },
];

/** Reads a built workbook back: each sheet's name, rows as values, bold header, frozen header. */
async function readBack(buffer: ArrayBuffer) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  return workbook.worksheets.map((sheet) => {
    const rows: unknown[][] = [];
    sheet.eachRow({ includeEmpty: false }, (row) => {
      rows.push(Array.from({ length: sheet.columnCount }, (_, i) => row.getCell(i + 1).value ?? ""));
    });
    return { name: sheet.name, rows, bold: sheet.getRow(1).font?.bold, view: sheet.views[0] };
  });
}

describe("nvsWorkbook (every NVS download)", () => {
  it("writes one worksheet per sheet, in order, with a bold header row frozen at the top", async () => {
    const sheets = await readBack(await nvsWorkbook(SHEETS));

    expect(sheets.map((sheet) => sheet.name)).toEqual(["Subjects", "Subjects + chapters"]);
    expect(sheets[1].rows).toEqual([
      ["Subject", "Chapter", "Avg score"],
      ["Physics", "", "20%"],
      ["Physics", "Optics", "19%"],
    ]);
    for (const sheet of sheets) {
      expect(sheet.bold).toBe(true);
      expect(sheet.view).toMatchObject({ state: "frozen", ySplit: 1 });
    }
  });

  it("writes figure cells as numbers with a percent, count or time number format, text as text (#553 browser check 6)", async () => {
    const buffer = await nvsWorkbook([
      {
        name: "Students",
        header: ["Student", "Score", "Correct", "Time spent", "Accuracy"],
        rows: [
          ["Asha", { number: 0.14, format: "percent" }, { number: 3, format: "integer" }, { number: 90 / 1440, format: "duration" }, "—"],
          ["Bala", { number: -0.01, format: "percent" }, { number: 0, format: "integer" }, { number: 45 / 1440, format: "duration" }, "—"],
        ],
      },
    ]);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    const sheet = workbook.worksheets[0];
    const cell = (row: number, column: number) => sheet.getRow(row).getCell(column);

    expect([cell(2, 2).value, cell(2, 2).numFmt]).toEqual([0.14, "0%"]);
    expect([cell(3, 2).value, cell(3, 2).numFmt]).toEqual([-0.01, "0%"]);
    expect([cell(2, 3).value, cell(2, 3).numFmt]).toEqual([3, "0"]);
    // A time cell holds the day fraction 90 / 1440 = 0.0625; ExcelJS reads a number with a time format back as that time of 30 Dec 1899.
    expect(cell(2, 4).value).toEqual(new Date("1899-12-30T01:30:00.000Z"));
    expect(cell(2, 4).numFmt).toBe('[<0.04166][m]"m";[h]"h "m"m"');
    expect(cell(2, 5).value).toBe("—");
    expect(cell(1, 2).value).toBe("Score");
  });

  it("keeps numbers as numbers", async () => {
    const [sheet] = await readBack(await nvsWorkbook([{ name: "Questions", header: ["Question", "Correct"], rows: [["Q1", 2]] }]));

    expect(sheet.rows[1]).toEqual(["Q1", 2]);
  });
});

describe("downloadNvsWorkbook", () => {
  beforeEach(() => saveBlob.mockReset());

  it("saves the workbook as nvs-performance-<school code>-<scope>.xlsx", async () => {
    await downloadNvsWorkbook(SHEETS, "14042", "2026-11/G12 JEE");

    expect(saveBlob).toHaveBeenCalledTimes(1);
    const [blob, filename] = saveBlob.mock.calls[0] as [Blob, string];
    expect(filename).toBe("nvs-performance-14042-2026-11-g12-jee.xlsx");
    expect(blob.type).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect((await readBack(await blob.arrayBuffer())).map((sheet) => sheet.name)).toEqual(["Subjects", "Subjects + chapters"]);
  });

  it("rejects, saving nothing, when the workbook cannot be built", async () => {
    await expect(downloadNvsWorkbook([{ name: "A", header: [], rows: [] }, { name: "A", header: [], rows: [] }], "14042", "x")).rejects.toThrow();
    expect(saveBlob).not.toHaveBeenCalled();
  });
});
