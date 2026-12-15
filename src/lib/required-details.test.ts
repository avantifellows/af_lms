import { describe, it, expect } from "vitest";
import type { Student } from "@/components/StudentTable";
import {
  buildNvsDataCompleteness,
  missingRequiredDetails,
  requiredDetailsApply,
  requiredDetailsFilterLabel,
  studentMatchesRequiredDetailsFilter,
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

describe("buildNvsDataCompleteness", () => {
  // Five counted Students, worked out by hand:
  //   A  complete                              E  complete
  //   B  CWSN, Gender
  //   C  CWSN, G10 board, Grade 10 % in Maths
  //   D  CWSN, Gender, Grade 10 % in Maths
  // CWSN 3, Gender 2, Maths 2, G10 board 1 = 8 empty of 5 x 13 = 65 slots,
  // so 57 filled = 87.7%. Two of five complete = 40%.
  const roster = [
    student(),
    student({ physically_handicapped: null, gender: null }),
    student({
      physically_handicapped: null,
      g10_board: "Others",
      percentage_in_grade_10_math: "101",
      grade: 12,
    }),
    student({
      physically_handicapped: null,
      gender: " ",
      percentage_in_grade_10_math: null,
      grade: 12,
    }),
    student({ grade: 12 }),
    // Never counted: another grade, no grade, a dropout.
    student({ grade: 10, gender: null, phone: null }),
    student({ grade: null, gender: null }),
    student({ status: "dropout", gender: null }),
  ];

  it("counts a hand-counted roster, worst detail first and ties in list order", () => {
    const section = buildNvsDataCompleteness(roster);

    expect(section).toMatchObject({
      total: 5,
      completeCount: 2,
      completePct: 40,
      infoPct: 88,
    });
    expect(
      section.items.map(({ key, label, missing, expected, filterLabel }) => [
        key,
        label,
        missing,
        expected,
        filterLabel,
      ]),
    ).toEqual([
      ["info:physically_handicapped", "CWSN", 3, 5, "Missing CWSN"],
      ["info:gender", "Gender", 2, 5, "Missing Gender"],
      [
        "info:percentage_in_grade_10_math",
        "Grade 10 % in Maths",
        2,
        5,
        "Missing Grade 10 % in Maths",
      ],
      ["info:g10_board", "G10 board", 1, 5, "Missing G10 board"],
    ]);
    expect(section.completeLabels).toEqual([
      "Student Name",
      "Grade",
      "Date of Birth",
      "Category",
      "Parents Phone Number",
      "Exam Preparing For",
      "Annual Family Income",
      "Board Stream",
      "Grade 10 % in Science",
    ]);
  });

  it("has nothing to count without a Grade 11 or 12 Student", () => {
    expect(buildNvsDataCompleteness([student({ grade: 10, gender: null })])).toEqual({
      total: 0,
      completeCount: 0,
      completePct: 0,
      infoPct: 0,
      items: [],
      completeLabels: [],
    });
  });
});

describe("studentMatchesRequiredDetailsFilter", () => {
  const noCwsn = student({ physically_handicapped: null });
  const noGender = student({ gender: null });

  it("matches a detail's key only for a Student missing that detail", () => {
    const key = "info:physically_handicapped";
    expect(studentMatchesRequiredDetailsFilter(noCwsn, key)).toBe(true);
    expect(studentMatchesRequiredDetailsFilter(noGender, key)).toBe(false);
    expect(studentMatchesRequiredDetailsFilter(student(), key)).toBe(false);
  });

  it("matches Incomplete for a Student missing anything", () => {
    expect(studentMatchesRequiredDetailsFilter(noCwsn, "group:info")).toBe(true);
    expect(studentMatchesRequiredDetailsFilter(noGender, "group:info")).toBe(true);
    expect(studentMatchesRequiredDetailsFilter(student(), "group:info")).toBe(false);
  });

  it.each(["info:gender", "group:info"])(
    "never matches %s for a Student the rule does not cover",
    (key) => {
      expect(
        studentMatchesRequiredDetailsFilter(student({ grade: 10, gender: null }), key),
      ).toBe(false);
      expect(
        studentMatchesRequiredDetailsFilter(
          student({ status: "dropout", gender: null }),
          key,
        ),
      ).toBe(false);
    },
  );

  it.each(["gender", "info:address", "doc:caste_certificate", "group:documents", ""])(
    "matches nobody for the unknown key %j",
    (key) => {
      const blank = student({ gender: null, physically_handicapped: null });
      expect(studentMatchesRequiredDetailsFilter(blank, key)).toBe(false);
    },
  );
});

describe("requiredDetailsFilterLabel", () => {
  it.each([
    ["group:info", "Incomplete"],
    ["info:physically_handicapped", "Missing CWSN"],
    ["info:percentage_in_grade_10_science", "Missing Grade 10 % in Science"],
    ["info:address", null],
    ["group:documents", null],
  ])("names %s as %j", (key, label) => {
    expect(requiredDetailsFilterLabel(key)).toBe(label);
  });
});
