import ExcelJS from "exceljs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/db", () => ({ query: vi.fn() }));
vi.mock("@/lib/school-students", () => ({ getSchoolRoster: vi.fn() }));
vi.mock("@/lib/student-addition-access", () => ({ requireStudentExportAccess: vi.fn() }));

import { getServerSession } from "next-auth";
import { query } from "@/lib/db";
import { getSchoolRoster } from "@/lib/school-students";
import { requireStudentExportAccess } from "@/lib/student-addition-access";
import { G10_BOARD_ROWS } from "@/lib/__test-utils__/g10-boards";
import { POST } from "./route";

/** The request the Download List button sends: every filter in the body. */
const exportRequest = (filters: Record<string, string> = {}, queryString = "") =>
  new NextRequest(`http://localhost/api/school/123/students/export${queryString}`, {
    method: "POST",
    body: new URLSearchParams(filters),
  });

const student = (overrides: Record<string, unknown> = {}) => ({
  group_user_id: "1",
  user_id: "10",
  student_pk_id: "100",
  first_name: "Asha",
  last_name: "Kumar",
  phone: "9876543210",
  email: null,
  date_of_birth: "2010-01-02",
  student_id: "202812345678",
  pen_number: "12345678901",
  apaar_id: "123456789012",
  category: "PWD-EWS",
  physically_handicapped: true,
  stream: "engineering",
  gender: "Female",
  g10_board: "CBSE",
  g10_roll_no: "12345678",
  board_stream: "PCM",
  father_name: "Ravi Kumar",
  annual_family_income: "Less than Rs. 1,00,000",
  program_name: "JNV NVS",
  program_id: 64,
  student_program_ids: [64],
  dropout_program_ids: [],
  grade: 11,
  grade_id: "11",
  status: "enrolled",
  updated_at: null,
  ...overrides,
});

describe("POST NVS student export", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getServerSession).mockResolvedValue({ user: { email: "pm@example.org" } } as never);
    vi.mocked(query).mockResolvedValue([{
      id: "9",
      code: "JNV001",
      udise_code: "12345678901",
      region: "R1",
      af_school_category: "JNV",
    }]);
    vi.mocked(requireStudentExportAccess).mockResolvedValue({
      ok: true,
      programId: 64,
      permission: {} as never,
      actor: {} as never,
    });
    vi.mocked(getSchoolRoster).mockResolvedValue({
      issues: [],
      students: [
        student({ date_of_birth: new Date("2010-01-02T00:00:00Z") }),
        student({ group_user_id: "2", student_pk_id: "101", first_name: "Meera", grade: 12, stream: "medical" }),
        student({
          group_user_id: "3",
          student_pk_id: "102",
          first_name: "Dropped",
          grade: 12,
          stream: "medical",
          status: "dropout",
          student_program_ids: [],
          dropout_program_ids: [64],
        }),
      ] as never,
    });
  });

  it("filters Active but always includes every NVS dropout", async () => {
    const response = await POST(
      exportRequest({ grade: "11", stream: "engineering" }),
      { params: Promise.resolve({ udise: "123" }) },
    );

    expect(response.status).toBe(200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.from(await response.arrayBuffer()));
    const active = workbook.getWorksheet("Active")!;
    const dropout = workbook.getWorksheet("Dropout")!;

    expect(active.getRow(2).getCell(2).value).toBe("Asha Kumar");
    expect(active.rowCount).toBe(2);
    expect(dropout.getRow(2).getCell(2).value).toBe("Dropped Kumar");
    expect(dropout.rowCount).toBe(2);
    expect(active.getRow(1).values).toEqual([
      undefined,
      "Grade", "Student Name", "Date of Birth", "Gender", "Category", "CWSN",
      "PEN Number", "G10 board", "Grade 10 Roll no", "Board Stream",
      "Primary Exam preparing for", "Father Name", "Parents Phone Number",
      "Yearly / Annual Family Income", "APAAR ID", "Student ID",
      "Grade 10 % in Maths", "Grade 10 % in Science", "Missing details",
    ]);
    expect(active.getRow(2).getCell(5).value).toBe("Gen-EWS");
    expect(active.getRow(2).getCell(6).value).toBe("Yes");
  });

  it("writes the stored Date of Birth on a server that is not on UTC", async () => {
    // As pg reads a DATE: midnight where the server is (these tests run in IST).
    vi.mocked(getSchoolRoster).mockResolvedValue({
      issues: [],
      students: [student({ date_of_birth: new Date(2010, 1, 12) })] as never,
      examRecordsFailed: false,
    });
    const response = await POST(
      exportRequest(),
      { params: Promise.resolve({ udise: "123" }) },
    );
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.from(await response.arrayBuffer()));

    expect(workbook.getWorksheet("Active")!.getRow(2).getCell(3).value).toEqual(
      new Date("2010-02-12T00:00:00Z"),
    );
  });

  it("gives every column of both sheets room for its whole heading", async () => {
    const response = await POST(
      exportRequest(),
      { params: Promise.resolve({ udise: "123" }) },
    );
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.from(await response.arrayBuffer()));

    for (const name of ["Active", "Dropout"]) {
      const sheet = workbook.getWorksheet(name)!;
      const cutOff: string[] = [];
      sheet.getRow(1).eachCell((cell, column) => {
        const heading = String(cell.value);
        // A column's width is in characters; the filter arrow covers about three.
        if ((sheet.getColumn(column).width ?? 0) < heading.length + 3) cutOff.push(heading);
      });
      expect(cutOff, `${name} sheet`).toEqual([]);
      expect(sheet.columnCount).toBe(19);
    }
  });

  async function exportActive(filters: Record<string, string> = {}) {
    const response = await POST(
      exportRequest(filters),
      { params: Promise.resolve({ udise: "123" }) },
    );
    expect(response.status).toBe(200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.from(await response.arrayBuffer()));
    const active = workbook.getWorksheet("Active")!;
    return Array.from({ length: active.rowCount - 1 }, (_, index) => {
      const row = active.getRow(index + 2);
      return [row.getCell(2).value, row.getCell(11).value ?? ""];
    });
  }

  const streamRoster = () => ({
    issues: [],
    students: [
      student({ group_user_id: "1", first_name: "Padded", stream: " engineering " }),
      student({ group_user_id: "2", first_name: "Medic", stream: "medical" }),
      student({ group_user_id: "3", first_name: "Nullish", stream: null }),
      student({ group_user_id: "4", first_name: "Empty", stream: "" }),
      student({ group_user_id: "5", first_name: "Blank", stream: "   " }),
      student({ group_user_id: "6", first_name: "Law", stream: "clat" }),
      student({ group_user_id: "7", first_name: "Other", stream: "Humanities" }),
      student({
        group_user_id: "8",
        first_name: "Dropped",
        stream: null,
        status: "dropout",
        student_program_ids: [],
        dropout_program_ids: [64],
      }),
    ] as never,
  });

  it("exports exactly the active students with a blank stream for stream=__none__", async () => {
    vi.mocked(getSchoolRoster).mockResolvedValue(streamRoster());

    expect(await exportActive({ stream: "__none__" })).toEqual([
      ["Nullish Kumar", ""],
      ["Empty Kumar", ""],
      ["Blank Kumar", "   "],
    ]);
  });

  it("matches the stream filter ignoring case and surrounding whitespace", async () => {
    vi.mocked(getSchoolRoster).mockResolvedValue(streamRoster());

    expect(await exportActive({ stream: "Engineering" })).toEqual([["Padded Kumar", "Engineering"]]);
  });

  it("formats the Primary Exam preparing for column", async () => {
    vi.mocked(getSchoolRoster).mockResolvedValue(streamRoster());

    expect(await exportActive()).toEqual([
      ["Padded Kumar", "Engineering"],
      ["Medic Kumar", "Medical"],
      ["Nullish Kumar", ""],
      ["Empty Kumar", ""],
      ["Blank Kumar", "   "],
      ["Law Kumar", "CLAT"],
      ["Other Kumar", "Humanities"],
    ]);
  });

  it("exports Phone Registration Mode identity and leaves uncollected fields blank", async () => {
    vi.mocked(getSchoolRoster).mockResolvedValue({
      issues: [],
      students: [
        student({
          first_name: "Phone Cohort",
          phone: "6876543210",
          student_id: "6876543210",
          pen_number: null,
          g10_roll_no: null,
          annual_family_income: null,
          apaar_id: null,
        }),
        student({
          group_user_id: "4",
          student_pk_id: "103",
          first_name: "Approved Cohort",
        }),
      ] as never,
    });

    const response = await POST(
      exportRequest(),
      { params: Promise.resolve({ udise: "123" }) },
    );

    expect(response.status).toBe(200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.from(await response.arrayBuffer()));
    const active = workbook.getWorksheet("Active")!;
    const phoneRow = active.getRow(2);
    const approvedRow = active.getRow(3);

    expect(phoneRow.getCell(7).value ?? "").toBe("");
    expect(phoneRow.getCell(9).value ?? "").toBe("");
    expect(phoneRow.getCell(14).value ?? "").toBe("");
    expect(phoneRow.getCell(13).value).toBe("6876543210");
    expect(phoneRow.getCell(16).value).toBe("6876543210");
    expect(approvedRow.getCell(7).value).toBe("12345678901");
    expect(approvedRow.getCell(9).value).toBe("12345678");
    expect(approvedRow.getCell(14).value).toBe("Less than Rs. 1,00,000");
  });
});

// ─── Download List follows the list on screen (#645) ────────────────────────

describe("POST NVS student export - the list on screen", () => {
  // Every Required Detail filled; each Student below blanks some out.
  const complete = (id: string, first_name: string, overrides: Record<string, unknown> = {}) =>
    student({
      group_user_id: id,
      student_pk_id: `10${id}`,
      first_name,
      student_id: `20280${id}`,
      phone: `987654321${id}`,
      category: "OBC",
      physically_handicapped: false,
      percentage_in_grade_10_math: "88",
      percentage_in_grade_10_science: "91",
      ...overrides,
    });

  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getServerSession).mockResolvedValue({ user: { email: "pm@example.org" } } as never);
    vi.mocked(query).mockImplementation(async (sql: string) =>
      (sql.includes("FROM g10_boards")
        ? G10_BOARD_ROWS
        : [{ id: "9", code: "JNV001", udise_code: "12345678901", region: "R1", af_school_category: "JNV" }]) as never,
    );
    vi.mocked(requireStudentExportAccess).mockResolvedValue({
      ok: true,
      programId: 64,
      permission: {} as never,
      actor: {} as never,
    });
  });

  const roster = (...students: unknown[]) =>
    vi.mocked(getSchoolRoster).mockResolvedValue({ issues: [], students } as never);

  const request = (filters: Record<string, string> = {}, queryString = "") =>
    POST(exportRequest(filters, queryString), { params: Promise.resolve({ udise: "123" }) });

  /** Each sheet's rows as header → value, read back from the real workbook. */
  async function download(filters: Record<string, string> = {}, queryString = "") {
    const response = await request(filters, queryString);
    expect(response.status).toBe(200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.from(await response.arrayBuffer()));
    const rows = (name: string) => {
      const sheet = workbook.getWorksheet(name)!;
      const headers = (sheet.getRow(1).values as string[]).slice(1);
      return Array.from({ length: sheet.rowCount - 1 }, (_, index) =>
        Object.fromEntries(
          headers.map((header, column) => [
            header,
            sheet.getRow(index + 2).getCell(column + 1).value ?? "",
          ]),
        ),
      );
    };
    return { workbook, active: rows("Active"), dropout: rows("Dropout") };
  }

  const names = (rows: Array<Record<string, unknown>>) => rows.map((row) => row["Student Name"]);

  it.each([
    ["a name, ignoring case and outer spaces", "  bina KUM ", ["Bina Kumar"]],
    ["a Student ID", "202803", ["Chetan Kumar"]],
    ["a spaced phone number", "98765 43211", ["Asha Kumar"]],
    ["nobody", "zzz", []],
  ])("keeps only the Active Students the search finds: %s", async (_label, search, expected) => {
    roster(complete("1", "Asha"), complete("2", "Bina"), complete("3", "Chetan"));

    expect(names((await download({ search })).active)).toEqual(expected);
  });

  it("ignores a search text in the web address", async () => {
    roster(complete("1", "Asha"), complete("2", "Bina"), complete("3", "Chetan"));

    expect(names((await download({}, "?search=bina")).active)).toEqual([
      "Asha Kumar", "Bina Kumar", "Chetan Kumar",
    ]);
    expect(names((await download({ search: "asha" }, "?search=bina")).active)).toEqual(["Asha Kumar"]);
  });

  it("gives every Active Student to a request with no body at all", async () => {
    roster(complete("1", "Asha"), complete("2", "Bina"));

    const response = await POST(
      new NextRequest("http://localhost/api/school/123/students/export", { method: "POST" }),
      { params: Promise.resolve({ udise: "123" }) },
    );
    expect(response.status).toBe(200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await response.arrayBuffer());
    expect(workbook.getWorksheet("Active")!.rowCount).toBe(3);
  });

  it("sends the file as a named download that is not stored", async () => {
    roster(complete("1", "Asha"));

    const { headers } = await request({ search: "asha" });
    expect(headers.get("Cache-Control")).toBe("no-store");
    expect(headers.get("Content-Disposition")).toBe('attachment; filename="nvs-students-JNV001.xlsx"');
  });

  // Asha is complete; Farid is in Grade 10, where nothing is required.
  const mixedRoster = () =>
    roster(
      complete("1", "Asha"),
      complete("2", "Bina", { physically_handicapped: null, gender: null }),
      complete("3", "Chetan", { grade: 12, stream: "medical", physically_handicapped: null }),
      complete("4", "Dev", { g10_board: "Others" }),
      complete("5", "Farid", { grade: 10, physically_handicapped: null }),
    );

  it.each([
    ["one detail", "info:physically_handicapped", ["Bina Kumar", "Chetan Kumar"]],
    ["a board stored as Others", "info:g10_board", ["Dev Kumar"]],
    ["a detail nobody is missing", "info:category", []],
    ["Incomplete", "group:info", ["Bina Kumar", "Chetan Kumar", "Dev Kumar"]],
  ])("keeps only the Active Students a missing filter matches: %s", async (_label, missing, expected) => {
    mixedRoster();

    expect(names((await download({ missing })).active)).toEqual(expected);
  });

  it("applies grade, exam, search and the missing filter together", async () => {
    roster(
      complete("1", "Asha", { gender: null }),
      complete("2", "Asha", { last_name: "Twelve", gender: null, grade: 12 }),
      complete("3", "Asha", { last_name: "Medic", gender: null, stream: "medical" }),
      complete("4", "Asha", { last_name: "Complete" }),
      complete("5", "Bina", { gender: null }),
    );

    const { active } = await download({
      grade: "11",
      stream: "engineering",
      search: "asha",
      missing: "info:gender",
    });
    expect(names(active)).toEqual(["Asha Kumar"]);
  });

  it.each(["info:father_name", "group:documents", "gender"])(
    "refuses the unknown missing filter %s",
    async (missing) => {
      mixedRoster();

      const response = await request({ missing });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "Unknown missing filter" });
    },
  );

  it("still refuses a grade other than 11 or 12", async () => {
    mixedRoster();

    const response = await request({ grade: "10" });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Grade must be 11 or 12" });
  });

  const row = (rows: Array<Record<string, unknown>>, name: string) =>
    rows.find((candidate) => candidate["Student Name"] === name)!;

  it("names the missing details in list order, blank when nothing is required or missing", async () => {
    roster(
      complete("1", "Asha"),
      complete("2", "Bina", {
        percentage_in_grade_10_science: null,
        g10_board: null,
        physically_handicapped: null,
        category: null,
      }),
      complete("3", "Empty", {
        last_name: null,
        first_name: null,
        date_of_birth: null,
        gender: null,
        category: null,
        phone: null,
        stream: null,
        physically_handicapped: null,
        annual_family_income: null,
        board_stream: null,
        g10_board: null,
        percentage_in_grade_10_math: null,
        percentage_in_grade_10_science: null,
      }),
      complete("4", "Farid", { grade: 10, physically_handicapped: null }),
    );

    const { active } = await download();
    expect(row(active, "Asha Kumar")["Missing details"]).toBe("");
    expect(row(active, "Bina Kumar")["Missing details"]).toBe(
      "Category, CWSN, G10 board, Grade 10 % in Science",
    );
    expect(row(active, "")["Missing details"]).toBe(
      "Student Name, Date of Birth, Gender, Category, Parents Phone Number, Exam Preparing For, " +
        "CWSN, Annual Family Income, Board Stream, G10 board, Grade 10 % in Maths, Grade 10 % in Science",
    );
    expect(row(active, "Farid Kumar")["Missing details"]).toBe("");
  });

  it("writes Grade 10 % as a number, blank when it counts as missing", async () => {
    roster(
      complete("1", "Asha", { percentage_in_grade_10_math: "0", percentage_in_grade_10_science: "100" }),
      complete("2", "Bina", { percentage_in_grade_10_math: "87.5", percentage_in_grade_10_science: null }),
    );

    const { active } = await download();
    expect(row(active, "Asha Kumar")).toMatchObject({
      "Grade 10 % in Maths": 0,
      "Grade 10 % in Science": 100,
      "Missing details": "",
    });
    expect(row(active, "Bina Kumar")).toMatchObject({
      "Grade 10 % in Maths": "",
      "Grade 10 % in Science": "",
      "Missing details": "Grade 10 % in Maths, Grade 10 % in Science",
    });
  });

  it.each([
    ["CBSE", "Central Board of Secondary Education (CBSE)"],
    ["RBSE", "Board of Secondary Education, Rajasthan (RBSE)"],
    ["Punjab Open School", "Punjab Open School"],
    [null, ""],
    ["  ", ""],
    ["Others", ""],
    ["CENTRAL BOARD OF SECONDARY EDUCATION", "CENTRAL BOARD OF SECONDARY EDUCATION"],
    ["Old State Board", "Old State Board"],
  ])("writes the stored G10 board %j as %j on both sheets", async (g10_board, expected) => {
    roster(
      complete("1", "Asha", { g10_board }),
      complete("2", "Gone", { g10_board, status: "dropout", student_program_ids: [], dropout_program_ids: [64] }),
    );

    const { active, dropout } = await download();
    expect(row(active, "Asha Kumar")["G10 board"]).toBe(expected);
    expect(row(dropout, "Gone Kumar")["G10 board"]).toBe(expected);
  });

  it("names a deactivated board a Student still has stored", async () => {
    vi.mocked(query).mockImplementation(async (sql: string) =>
      (sql.includes("FROM g10_boards")
        ? G10_BOARD_ROWS.map((board) => (board.code === "TBSE" ? { ...board, is_active: false } : board))
        : [{ id: "9", code: "JNV001", udise_code: "12345678901", region: "R1", af_school_category: "JNV" }]) as never,
    );
    roster(complete("1", "Asha", { g10_board: "TBSE" }));

    expect(row((await download()).active, "Asha Kumar")["G10 board"]).toBe(
      "Tripura Board of Secondary Education (TBSE)",
    );
  });

  it.each([
    ["PWD-OBC", null, "OBC", ""],
    ["PWD-OBC", true, "OBC", "Yes"],
    ["PWD-OBC", false, "OBC", "No"],
    ["OBC", null, "OBC", ""],
    ["OBC", true, "OBC", "Yes"],
    ["EWS", false, "Gen-EWS", "No"],
    ["General", false, "Gen", "No"],
    [null, false, "", "No"],
  ])(
    "writes Category %j with stored CWSN %j as %j and %j",
    async (category, physically_handicapped, expectedCategory, expectedCwsn) => {
      roster(complete("1", "Asha", { category, physically_handicapped }));

      expect(row((await download()).active, "Asha Kumar")).toMatchObject({
        Category: expectedCategory,
        CWSN: expectedCwsn,
      });
    },
  );

  it("lists every NVS dropout whatever the filters, with Missing details blank", async () => {
    roster(
      complete("1", "Asha", { gender: null }),
      complete("2", "Gone", {
        grade: 12,
        stream: "medical",
        gender: null,
        status: "dropout",
        student_program_ids: [],
        dropout_program_ids: [64],
      }),
      // Dropped from NVS, still enrolled in another Program.
      complete("3", "Moved", {
        gender: null,
        physically_handicapped: null,
        program_id: 1,
        student_program_ids: [1],
        dropout_program_ids: [64],
      }),
    );

    const { workbook, active, dropout } = await download({
      grade: "11",
      stream: "engineering",
      search: "asha",
      missing: "info:gender",
    });
    expect(names(active)).toEqual(["Asha Kumar"]);
    expect(names(dropout)).toEqual(["Gone Kumar", "Moved Kumar"]);
    expect(dropout.map((dropped) => dropped["Missing details"])).toEqual(["", ""]);
    expect(workbook.getWorksheet("Dropout")!.getRow(1).values).toEqual(
      workbook.getWorksheet("Active")!.getRow(1).values,
    );
  });

  it("puts the header filter over every column, the last one included", async () => {
    roster(complete("1", "Asha"));

    const { workbook } = await download();
    for (const name of ["Active", "Dropout"]) {
      const sheet = workbook.getWorksheet(name)!;
      expect(sheet.autoFilter).toBe("A1:S1");
      expect(sheet.getCell("S1").value).toBe("Missing details");
      expect(sheet.getCell("T1").value).toBeNull();
    }
  });
});
