import ExcelJS from "exceljs";
import { getServerSession } from "next-auth";
import { NextRequest, NextResponse } from "next/server";

import { authOptions } from "@/lib/auth";
import { PROGRAM_IDS } from "@/lib/constants";
import { query } from "@/lib/db";
import { studentDroppedFromProgram, studentHasCurrentProgram } from "@/lib/enrollment-stats";
import { g10BoardLabel, type G10Board } from "@/lib/g10-boards";
import { getG10Boards } from "@/lib/g10-boards-read";
import {
  grade10Percentage,
  missingRequiredDetails,
  requiredDetailsFilterLabel,
  storedG10Board,
  studentMatchesRequiredDetailsFilter,
} from "@/lib/required-details";
import { getSchoolRoster } from "@/lib/school-students";
import {
  formatExamPreparingFor,
  matchesStreamFilter,
  matchesStudentSearch,
} from "@/lib/stream-rules";
import { requireStudentExportAccess } from "@/lib/student-addition-access";
import type { Student } from "@/components/StudentTable";

interface SchoolRow {
  id: string;
  code: string;
  udise_code: string | null;
  region: string | null;
  af_school_category: string | null;
}

const HEADERS = [
  "Grade",
  "Student Name",
  "Date of Birth",
  "Gender",
  "Category",
  "CWSN",
  "PEN Number",
  "G10 board",
  "Grade 10 Roll no",
  "Board Stream",
  "Primary Exam preparing for",
  "Father Name",
  "Parents Phone Number",
  "Yearly / Annual Family Income",
  "APAAR ID",
  "Student ID",
  "Grade 10 % in Maths",
  "Grade 10 % in Science",
  "Missing details",
];

// Wider than the heading needs, for what the column holds.
const COLUMN_WIDTHS: Record<string, number> = {
  "Student Name": 24,
  "G10 board": 44,
  "Father Name": 24,
  "Missing details": 60,
};

function displayCategory(value: string | null): string {
  const category = value?.replace(/^PWD-/, "") ?? "";
  return category === "EWS" ? "Gen-EWS" : category === "General" ? "Gen" : category;
}

/** The stored answer alone: a `PWD-` Category does not answer CWSN. */
function displayCwsn(value: boolean | null | undefined): "Yes" | "No" | "" {
  if (value == null) return "";
  return value ? "Yes" : "No";
}

function valueOrBlank<T>(value: T | null | undefined): T | "" {
  return value ?? "";
}

/**
 * The Date of Birth at midnight UTC, the day ExcelJS writes. pg reads a DATE as
 * midnight where the server is, which east of UTC is still the day before.
 */
function displayDob(value: unknown): Date | "" {
  if (value instanceof Date) {
    return new Date(Date.UTC(value.getFullYear(), value.getMonth(), value.getDate()));
  }
  if (typeof value !== "string" || !value) return "";
  return new Date(`${value.slice(0, 10)}T00:00:00Z`);
}

/** "Full name (SHORT)"; a stored board that is not in the table stays as stored. */
function displayBoard(value: string | null | undefined, boards: G10Board[]): string {
  const code = storedG10Board(value);
  if (code === null) return "";
  const board = boards.find((candidate) => candidate.code === code);
  return board ? g10BoardLabel(board) : code;
}

/** A stored Grade 10 %, blank when it is not one and so counts as missing. */
function displayPercentage(value: string | null | undefined): number | "" {
  const percentage = grade10Percentage(value);
  return percentage === null ? "" : Number(percentage);
}

function missingDetails(student: Student): string {
  return missingRequiredDetails(student).map(({ label }) => label).join(", ");
}

function rowValues(student: Student, boards: G10Board[], missing: string) {
  return [
    valueOrBlank(student.grade),
    [student.first_name, student.last_name].filter(Boolean).join(" "),
    displayDob(student.date_of_birth),
    valueOrBlank(student.gender),
    displayCategory(student.category),
    displayCwsn(student.physically_handicapped),
    valueOrBlank(student.pen_number),
    displayBoard(student.g10_board, boards),
    valueOrBlank(student.g10_roll_no),
    valueOrBlank(student.board_stream),
    formatExamPreparingFor(student.stream),
    valueOrBlank(student.father_name),
    valueOrBlank(student.phone),
    valueOrBlank(student.annual_family_income),
    valueOrBlank(student.apaar_id),
    valueOrBlank(student.student_id),
    displayPercentage(student.percentage_in_grade_10_math),
    displayPercentage(student.percentage_in_grade_10_science),
    missing,
  ];
}

function addSheet(
  workbook: ExcelJS.Workbook,
  name: string,
  rows: ReturnType<typeof rowValues>[],
) {
  const sheet = workbook.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.addRow(HEADERS);
  rows.forEach((row) => sheet.addRow(row));
  sheet.getRow(1).eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F4E78" } };
  });
  sheet.columns.forEach((column, index) => {
    const heading = HEADERS[index];
    // Room for the whole heading, in bold, beside its filter arrow.
    column.width = Math.max(COLUMN_WIDTHS[heading] ?? 14, heading.length + 5);
  });
  sheet.getColumn(3).numFmt = "dd/mm/yyyy";
  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: HEADERS.length },
  };
}

/**
 * A form post, so the filters travel in the body. The search text can be a
 * Student's name or a parent's phone number: never read it from the URL or log it.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ udise: string }> },
) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { udise } = await params;
  const [school] = await query<SchoolRow>(
    `SELECT id, code, udise_code, region, af_school_category
     FROM school WHERE udise_code = $1 OR code = $1 LIMIT 1`,
    [udise],
  );
  if (!school) return NextResponse.json({ error: "School not found" }, { status: 404 });

  const access = await requireStudentExportAccess(session, school);
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });

  const filters = new URLSearchParams(await request.text());
  const gradeParam = filters.get("grade");
  const grade = gradeParam ? Number(gradeParam) : null;
  if (grade != null && grade !== 11 && grade !== 12) {
    return NextResponse.json({ error: "Grade must be 11 or 12" }, { status: 400 });
  }
  const stream = filters.get("stream")?.trim() || "all";
  const search = filters.get("search") ?? "";
  const missing = filters.get("missing");
  if (missing && !requiredDetailsFilterLabel(missing)) {
    return NextResponse.json({ error: "Unknown missing filter" }, { status: 400 });
  }

  const [{ students }, boards] = await Promise.all([getSchoolRoster(school.id), getG10Boards()]);
  const active = students.filter((student) =>
    student.status !== "dropout" &&
    studentHasCurrentProgram(student, PROGRAM_IDS.NVS) &&
    (grade == null || student.grade === grade) &&
    matchesStreamFilter(student.stream, stream) &&
    matchesStudentSearch(student, search) &&
    (!missing || studentMatchesRequiredDetailsFilter(student, missing)),
  );
  const dropout = students.filter((student) =>
    studentDroppedFromProgram(student, PROGRAM_IDS.NVS),
  );

  const workbook = new ExcelJS.Workbook();
  addSheet(
    workbook,
    "Active",
    active.map((student) => rowValues(student, boards, missingDetails(student))),
  );
  // Nothing is asked of an NVS dropout, even one still active in another Program.
  addSheet(
    workbook,
    "Dropout",
    dropout.map((student) => rowValues(student, boards, "")),
  );
  const data = await workbook.xlsx.writeBuffer();

  return new NextResponse(new Uint8Array(data), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="nvs-students-${school.code}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
