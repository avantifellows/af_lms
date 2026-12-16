import { beforeEach, describe, expect, it, vi } from "vitest";

import { EXAM_DATA_EXPORT_HEADER, readExamDataWorkbook } from "@/lib/__test-utils__/exam-data-workbook";
import { downloadExamData } from "./exam-data-export";
import { ALL_EXAM_STUDENTS } from "./nvs-exam-rules";
import type { ExamApplication, ExamDataStudent } from "@/types/exam-data";

// The Exam Data download (#613): the file is built for real and read back, so
// every expected header and row below is the literal content of the workbook.

const { saveBlob } = vi.hoisted(() => ({ saveBlob: vi.fn() }));
vi.mock("@/lib/file-download", () => ({ saveBlob }));

const NEET = { id: 8, name: "NEET" };
const OTHER_EXAMS = [
  { id: 1, name: "JEE Mains Session 1" },
  { id: 5, name: "KCET" },
];

const applied = (applicationNumber: string): ExamApplication => ({ status: "applied", applicationNumber, reason: null });
const notApplied = (reason: string | null = null): ExamApplication => ({ status: "not_applied", applicationNumber: null, reason });

const student = (id: number, name: string, overrides: Partial<ExamDataStudent> = {}): ExamDataStudent => ({
  id,
  name,
  studentId: null,
  apaarId: null,
  category: null,
  gender: null,
  examPreparingFor: null,
  applications: {},
  sharedNumbers: {},
  ...overrides,
});

// Five listed Students. For NEET (NVS Exam 8): Asha applied, Bhavin not applied
// with a reason, Chirag has nothing saved; Diya and Esha have a saved entry.
const students = [
  student(1, "Asha Patel", {
    studentId: "2401001",
    apaarId: "111122223333",
    category: "OBC",
    gender: "Female",
    examPreparingFor: "Engineering",
    // Other visible applied exams show in list order under Other exams applied.
    applications: { 8: applied("0012345"), 5: applied("KCET-1"), 1: applied("JEE-1") },
  }),
  student(2, "Bhavin Shah", {
    apaarId: "999988887777",
    category: "Gen",
    gender: "Male",
    examPreparingFor: "Medical",
    // Not applied for KCET is not listed under Other exams applied.
    applications: { 8: notApplied("Chose engineering"), 5: notApplied("Out of state") },
  }),
  student(3, "Chirag Dave", { gender: "Male", applications: { 5: applied("KCET-3") } }),
  student(4, "Diya Mehta", { studentId: "2401004", examPreparingFor: "Medical", applications: { 8: applied("NEET-4") } }),
  student(5, "Esha Rao", { examPreparingFor: "CA", applications: { 8: notApplied("Fee not paid") } }),
];

/** The one saved file, read back: its name, its sheet names and every row as the text of its eleven cells. */
async function savedFile() {
  expect(saveBlob).toHaveBeenCalledTimes(1);
  const [blob, filename] = saveBlob.mock.calls[0] as [Blob, string];
  return { blob, filename, ...(await readExamDataWorkbook(blob)) };
}

beforeEach(() => {
  saveBlob.mockReset();
});

describe("downloadExamData", () => {
  it("saves every listed Student for the exam as one sheet with the eleven columns", async () => {
    await downloadExamData({ exam: NEET, otherExams: OTHER_EXAMS, students, filters: ALL_EXAM_STUDENTS }, "24120100101");

    const { blob, filename, sheets, rows, worksheet } = await savedFile();
    expect(filename).toBe("exam-data-24120100101-neet.xlsx");
    expect(blob.type).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(sheets).toEqual(["NEET"]);
    expect(rows).toEqual([
      EXAM_DATA_EXPORT_HEADER,
      ["Asha Patel", "2401001", "111122223333", "OBC", "Female", "Engineering", "NEET", "Applied", "0012345", "", "JEE Mains Session 1, KCET"],
      ["Bhavin Shah", "", "999988887777", "Gen", "Male", "Medical", "NEET", "Not applied", "", "Chose engineering", ""],
      ["Chirag Dave", "", "", "", "Male", "Not set", "NEET", "Not recorded", "", "", "KCET"],
      ["Diya Mehta", "2401004", "", "", "", "Medical", "NEET", "Applied", "NEET-4", "", ""],
      ["Esha Rao", "", "", "", "", "CA", "NEET", "Not applied", "", "Fee not paid", ""],
    ]);
    // An application number is text, so its leading zeros survive.
    expect(worksheet.getRow(2).getCell(9).value).toBe("0012345");
    expect(worksheet.getRow(1).font?.bold).toBe(true);
    expect(worksheet.views[0]).toMatchObject({ state: "frozen", ySplit: 1 });
  });

  it("writes a draft as Not recorded with no number and no reason, whatever is saved for that Student", async () => {
    const drafts = new Set([4, 5]);

    await downloadExamData(
      { exam: NEET, otherExams: OTHER_EXAMS, students, filters: ALL_EXAM_STUDENTS, isDraft: (listed) => drafts.has(listed.id) },
      "24120100101",
    );

    const { rows } = await savedFile();
    expect(rows.slice(4)).toEqual([
      ["Diya Mehta", "2401004", "", "", "", "Medical", "NEET", "Not recorded", "", "", ""],
      ["Esha Rao", "", "", "", "", "CA", "NEET", "Not recorded", "", "", ""],
    ]);
  });

  it("holds only the Students matching the filters and the search", async () => {
    const drafts = new Set([4]);

    await downloadExamData(
      {
        exam: NEET,
        otherExams: OTHER_EXAMS,
        students,
        // Not recorded, Medical: Diya (a draft) is; Bhavin (Medical) is saved as Not applied; Chirag has no stream.
        filters: { status: "not_recorded", examPreparingFor: "Medical", search: "" },
        isDraft: (listed) => drafts.has(listed.id),
      },
      "24120100101",
    );

    expect((await savedFile()).rows).toEqual([
      EXAM_DATA_EXPORT_HEADER,
      ["Diya Mehta", "2401004", "", "", "", "Medical", "NEET", "Not recorded", "", "", ""],
    ]);
  });

  it("applies the search to the file as well", async () => {
    await downloadExamData({ exam: NEET, otherExams: OTHER_EXAMS, students, filters: { ...ALL_EXAM_STUDENTS, search: "9999" } }, "24120100101");

    expect((await savedFile()).rows).toEqual([
      EXAM_DATA_EXPORT_HEADER,
      ["Bhavin Shah", "", "999988887777", "Gen", "Male", "Medical", "NEET", "Not applied", "", "Chose engineering", ""],
    ]);
  });

  it("saves a file with only the header row when no Student matches", async () => {
    await downloadExamData({ exam: NEET, students, filters: { ...ALL_EXAM_STUDENTS, search: "nobody" } }, "24120100101");

    expect((await savedFile()).rows).toEqual([EXAM_DATA_EXPORT_HEADER]);
  });

  it.each([
    ["JEE Mains Session 1", "JEE Mains Session 1", "exam-data-24120100101-jee-mains-session-1.xlsx"],
    ["B.Arch / NATA: Paper 1", "B.Arch NATA Paper 1", "exam-data-24120100101-b-arch-nata-paper-1.xlsx"],
    ["National Entrance Screening Test (NEST) 2027", "National Entrance Screening Tes", "exam-data-24120100101-national-entrance-screening-test-nest-2027.xlsx"],
    ["***", "Exam Data", "exam-data-24120100101-exam.xlsx"],
  ])("names the sheet and the file after the exam %j, within what Excel and file names accept", async (name, sheet, filename) => {
    await downloadExamData({ exam: { id: 8, name }, students, filters: ALL_EXAM_STUDENTS }, "24120100101");

    const saved = await savedFile();
    expect(saved.sheets).toEqual([sheet]);
    expect(saved.filename).toBe(filename);
  });
});
