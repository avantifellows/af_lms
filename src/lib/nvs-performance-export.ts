// NVS Performance downloads (#553, PF-J3): every NVS Excel file is built in
// the browser from data the tab already loaded, one worksheet per sheet the
// rules module gives (`NvsSheet`: one per depth, as on screen). The Test
// Attendance export approach: ExcelJS is imported only when a file is built,
// sheet names pass `excelSheetName`, the header row is bold and frozen, and
// the file is saved with `saveBlob`. There is no export route, so the read
// gate is the only gate. Client-safe.

import { saveBlob } from "@/lib/file-download";
import type { NvsSheet } from "@/lib/nvs-performance-rules";
import { excelSheetName } from "@/lib/test-attendance-export";

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** The sheets as one .xlsx workbook, in order; ExcelJS loads here, on the first download. */
export async function nvsWorkbook(sheets: NvsSheet[]): Promise<ArrayBuffer> {
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  for (const sheet of sheets) {
    const worksheet = workbook.addWorksheet(excelSheetName(sheet.name), { views: [{ state: "frozen", ySplit: 1 }] });
    worksheet.addRow(sheet.header);
    sheet.rows.forEach((values) => worksheet.addRow(values));
    worksheet.getRow(1).font = { bold: true };
    worksheet.columns.forEach((column, index) => {
      column.width = index === 0 ? 28 : 16;
    });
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
