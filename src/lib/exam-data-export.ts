// Exam Data download (#613): the Students list of a picked NVS Exam as one
// Excel sheet, built in the browser from the response the tab already loaded
// and the drafts in this browser. It holds every Student matching the filters
// and the search (not only the rows on screen), chosen by the same rule as
// the list, and a draft is written as Not recorded with no number. Client-safe;
// the workbook writer and the save helper are the Test Attendance download's,
// so ExcelJS is loaded only when a file is built.

import { saveBlob } from "@/lib/file-download";
import type { ExamDataExam, ExamDataStudent } from "@/types/exam-data";

import { examListStatus, filterExamStudents, type ExamListStatus, type ExamStudentFilters } from "./nvs-exam-rules";
import { excelSheetName, testAttendanceWorkbook } from "./test-attendance-export";

/** What `Download this list` asks for: the picked exam's list under its filters. */
export interface ExamDataExport {
  exam: Pick<ExamDataExam, "id" | "name">;
  /** Other visible NVS Exams in list order, for the `Other exams applied` column. */
  otherExams?: Array<Pick<ExamDataExam, "id" | "name">>;
  /** Every listed Student of the School. */
  students: ExamDataStudent[];
  filters: ExamStudentFilters;
  /** Whether a Student's row for this exam is a draft; none when left out. */
  isDraft?: (student: ExamDataStudent) => boolean;
  /** Whether that draft still needs an application number (the `Show them` list); every draft when left out. */
  needsNumber?: (student: ExamDataStudent) => boolean;
}

const HEADER = [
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

const STATUS_TEXT: Record<ExamListStatus, string> = {
  applied: "Applied",
  not_applied: "Not applied",
  not_recorded: "Not recorded",
};

/** The Student's other visible Applied exams in list order, comma-separated, or empty string when none. */
function otherExamsAppliedText(
  student: ExamDataStudent,
  examId: number,
  otherExams: ReadonlyArray<Pick<ExamDataExam, "id" | "name">>,
): string {
  return otherExams
    .filter((other) => other.id !== examId && student.applications[other.id]?.status === "applied")
    .map((other) => other.name)
    .join(", ");
}

/** The file's rows: the number only for Applied, the reason only for Not applied, neither for a draft. */
function examDataRows({ exam, otherExams = [], students, filters, isDraft, needsNumber }: ExamDataExport): string[][] {
  return filterExamStudents(students, exam.id, filters, isDraft, needsNumber).map((student) => {
    const status = examListStatus(student, exam.id, isDraft);
    const entry = student.applications[exam.id];
    return [
      student.name,
      student.studentId ?? "",
      student.apaarId ?? "",
      student.category ?? "",
      student.gender ?? "",
      student.examPreparingFor ?? "Not set",
      exam.name,
      STATUS_TEXT[status],
      status === "applied" ? (entry?.applicationNumber ?? "") : "",
      status === "not_applied" ? (entry?.reason ?? "") : "",
      otherExamsAppliedText(student, exam.id, otherExams),
    ];
  });
}

/** The exam's name as a file name part: lower case, letters and digits joined by hyphens. */
function fileSlug(examName: string): string {
  return (
    examName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "exam"
  );
}

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/**
 * Downloads the picked exam's list as `exam-data-<school UDISE>-<exam>.xlsx`:
 * one sheet named after the exam. Throws when the file cannot be built; the
 * caller shows it.
 */
export async function downloadExamData(request: ExamDataExport, schoolUdise: string): Promise<void> {
  const file = await testAttendanceWorkbook({
    name: excelSheetName(request.exam.name, "Exam Data"),
    header: HEADER,
    rows: examDataRows(request),
  });
  saveBlob(new Blob([file], { type: XLSX_TYPE }), `exam-data-${schoolUdise}-${fileSlug(request.exam.name)}.xlsx`);
}
