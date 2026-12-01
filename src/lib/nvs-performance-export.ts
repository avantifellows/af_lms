// NVS Performance downloads (#553, PF-J3): every NVS Excel file is built in
// the browser from data the tab already loaded, one worksheet per sheet the
// rules module gives (`NvsSheet`: one per depth, as on screen). The Test
// Attendance export approach: ExcelJS is imported only when a file is built,
// sheet names pass `excelSheetName`, the header row is bold and frozen, and
// the file is saved with `saveBlob`. There is no export route, so the read
// gate is the only gate. Client-safe.

import { saveBlob } from "@/lib/file-download";
import type { NvsCell, NvsNumberCell, NvsSheet } from "@/lib/nvs-performance-rules";
import { addWorksheet, excelSheetName } from "@/lib/test-attendance-export";

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/**
 * The Excel number format of each kind of figure: whole percentages; whole
 * counts; a time (a day fraction) as "45m" under an hour, else "1h 30m", as
 * on screen. (`[m]` is elapsed minutes; the threshold sits just under one
 * hour, 1/24 of a day.)
 */
const NVS_NUMBER_FORMATS: Record<NvsNumberCell["format"], string> = {
  percent: "0%",
  integer: "0",
  duration: '[<0.04166][m]"m";[h]"h "m"m"',
};

const isNumberCell = (cell: NvsCell): cell is NvsNumberCell => typeof cell === "object";

/**
 * The sheets as one .xlsx workbook, in order; ExcelJS loads here, on the first
 * download. A figure cell is written as its number with its number format, so
 * it sorts as a number; text stays text.
 */
export async function nvsWorkbook(sheets: NvsSheet[]): Promise<ArrayBuffer> {
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  for (const sheet of sheets) {
    const rows = sheet.rows.map((row) => row.map((cell) => (isNumberCell(cell) ? cell.number : cell)));
    const worksheet = addWorksheet(workbook, excelSheetName(sheet.name), { header: sheet.header, rows }, (index) => index === 0);
    sheet.rows.forEach((row, rowIndex) =>
      row.forEach((cell, columnIndex) => {
        // Row 1 is the header; ExcelJS counts rows and cells from 1.
        if (isNumberCell(cell)) worksheet.getRow(rowIndex + 2).getCell(columnIndex + 1).numFmt = NVS_NUMBER_FORMATS[cell.format];
      }),
    );
  }
  return workbook.xlsx.writeBuffer();
}

/** A file-name part: lower case, runs of anything but letters and digits as one "-". */
const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/**
 * Downloads the sheets as `nvs-performance-<school code>-<scope>.xlsx`, the
 * scope (such as a Paper's key) made file-name safe. Rejects when the file
 * cannot be built; the caller says so beside its button.
 */
export async function downloadNvsWorkbook(sheets: NvsSheet[], schoolCode: string, scope: string): Promise<void> {
  const file = await nvsWorkbook(sheets);
  saveBlob(new Blob([file], { type: XLSX_TYPE }), `nvs-performance-${schoolCode}-${slug(scope)}.xlsx`);
}
