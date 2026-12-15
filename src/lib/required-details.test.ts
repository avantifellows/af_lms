import { describe, it, expect } from "vitest";
import type { Student } from "@/components/StudentTable";
import {
  missingRequiredDetails,
  requiredDetailsApply,
} from "./required-details";

// An active Grade 11 JNV NVS Student with all 13 Required Details filled;
// override a field to blank it out.
function student(overrides: Partial<Student> = {}): Student {
  return {
    group_user_id: "gu-1",
    user_id: "u-1",
    student_pk_id: "1",
    first_name: "Aarav",
    last_name: "Sharma",
    phone: "9876543210",
    email: null,
    date_of_birth: "2009-05-15",
    student_id: null,
    pen_number: null,
    apaar_id: null,
    category: "OBC",
    physically_handicapped: false,
    stream: "engineering",
    gender: "Male",
    annual_family_income: "1 - 3 Lakhs",
    board_stream: "PCM",
    g10_board: "CBSE",
    g10_roll_no: null,
    father_name: null,
    percentage_in_grade_10_math: "88",
    percentage_in_grade_10_science: "91",
    program_name: "JNV NVS",
    program_id: 64,
    grade: 11,
    grade_id: "g-11",
    status: null,
    updated_at: null,
    ...overrides,
  } as Student;
}

const labels = (s: Student) => missingRequiredDetails(s).map((d) => d.label);

describe("missingRequiredDetails", () => {
  it("reports nothing for a Student with every Required Detail", () => {
    expect(missingRequiredDetails(student())).toEqual([]);
  });

  it("reports a blank CWSN as missing", () => {
    expect(missingRequiredDetails(student({ physically_handicapped: null }))).toEqual([
      { key: "physically_handicapped", label: "CWSN" },
    ]);
  });

  it("counts CWSN No as an answer", () => {
    expect(labels(student({ physically_handicapped: false }))).toEqual([]);
  });

  it("reports blank CWSN even when the Category starts with PWD-, and counts that Category as filled", () => {
    expect(
      labels(student({ category: "PWD-OBC", physically_handicapped: null })),
    ).toEqual(["CWSN"]);
  });

  it("reports a blank Category as missing", () => {
    expect(labels(student({ category: "  " }))).toEqual(["Category"]);
  });

  it.each([null, "", "Others", "others"])(
    "reports G10 board %j as missing",
    (g10_board) => {
      expect(labels(student({ g10_board }))).toEqual(["G10 board"]);
    },
  );

  it.each(["CBSE", "RBSE", "BSE Odisha", "Punjab Open School"])(
    "counts G10 board %j as filled",
    (g10_board) => {
      expect(labels(student({ g10_board }))).toEqual([]);
    },
  );

  it.each(["0", "100", " 75 "])("counts a Grade 10 %% of %j as filled", (value) => {
    expect(
      labels(
        student({
          percentage_in_grade_10_math: value,
          percentage_in_grade_10_science: value,
        }),
      ),
    ).toEqual([]);
  });

  it.each([null, "", "101", "85.5", "-5", "eighty", "1000"])(
    "reports a Grade 10 %% of %j as missing",
    (value) => {
      expect(
        labels(
          student({
            percentage_in_grade_10_math: value,
            percentage_in_grade_10_science: value,
          }),
        ),
      ).toEqual(["Grade 10 % in Maths", "Grade 10 % in Science"]);
    },
  );

  it("lists every missing detail in the Decision Summary's order", () => {
    const blank = student({
      first_name: null,
      last_name: " ",
      date_of_birth: null,
      gender: "",
      category: null,
      phone: null,
      stream: null,
      physically_handicapped: null,
      annual_family_income: null,
      board_stream: "",
      g10_board: "Others",
      percentage_in_grade_10_math: null,
      percentage_in_grade_10_science: "abc",
      grade: 12,
    });
    expect(labels(blank)).toEqual([
      "Student Name",
      "Date of Birth",
      "Gender",
      "Category",
      "Parents Phone Number",
      "Exam Preparing For",
      "CWSN",
      "Annual Family Income",
      "Board Stream",
      "G10 board",
      "Grade 10 % in Maths",
      "Grade 10 % in Science",
    ]);
  });

  it("does not ask for Student ID, PEN, APAAR ID, Father Name or Grade 10 Roll no", () => {
    expect(
      labels(
        student({
          student_id: null,
          pen_number: null,
          apaar_id: null,
          father_name: null,
          g10_roll_no: null,
        }),
      ),
    ).toEqual([]);
  });

  it.each([9, 10, null])("reports nothing for a Student in grade %j", (grade) => {
    expect(
      missingRequiredDetails(student({ grade, physically_handicapped: null, phone: null })),
    ).toEqual([]);
  });

  it("reports nothing for a dropout", () => {
    expect(
      missingRequiredDetails(
        student({ status: "dropout", physically_handicapped: null, phone: null }),
      ),
    ).toEqual([]);
  });
});

describe("requiredDetailsApply", () => {
  it.each([
    [11, null, true],
    [12, "active", true],
    [10, null, false],
    [12, "dropout", false],
  ] as const)("grade %j with status %j → %j", (grade, status, expected) => {
    expect(requiredDetailsApply(student({ grade, status }))).toBe(expected);
  });
});
