import ExcelJS from "exceljs";

/** Expected 11-column header of an Exam Data download (#613). */
export const EXAM_DATA_EXPORT_HEADER = [
  "Student Name",
  "Student ID",
  "APAAR ID",
  "Category",
  "Gender",
  "Exam Preparing For",
  "Exam",
  "Status",
  "Application number",
  "Reason not applied",
  "Other exams applied",
];

/** The bytes of a file the browser would save (jsdom's Blob is read through a FileReader). */
const blobBytes = (blob: Blob) =>
  new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });

/** Reads a downloaded `.xlsx` Blob back: its first worksheet, sheet names, and every row as cell text. */
export async function readExamDataWorkbook(blob: Blob) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await blobBytes(blob));
  const worksheet = workbook.worksheets[0];
  const rows: string[][] = [];
  worksheet.eachRow({ includeEmpty: true }, (row) => {
    rows.push(Array.from({ length: worksheet.columnCount }, (_, index) => row.getCell(index + 1).text));
  });
  return { worksheet, sheet: worksheet.name, sheets: workbook.worksheets.map((sheet) => sheet.name), rows };
}
