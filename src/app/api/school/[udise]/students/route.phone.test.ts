import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import officeCrypto from "officecrypto-tool";

const {
  mockGetServerSession,
  mockQuery,
  mockRequireStudentAdditionAccess,
} = vi.hoisted(() => ({
  mockGetServerSession: vi.fn(),
  mockQuery: vi.fn(),
  mockRequireStudentAdditionAccess: vi.fn(),
}));

vi.mock("next-auth", () => ({ getServerSession: mockGetServerSession }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/db", () => ({ query: mockQuery }));
vi.mock("@/lib/student-addition-access", () => ({
  requireStudentAdditionAccess: mockRequireStudentAdditionAccess,
}));
import { GET, POST } from "./route";
import { G10_BOARD_ROWS } from "@/lib/__test-utils__/g10-boards";
import { PROGRAM_IDS } from "@/lib/constants";
import { jsonRequest, routeParams, ADMIN_SESSION } from "../../../__test-utils__/api-test-helpers";

const school = {
  id: "school-1",
  code: "JNV001",
  udise_code: "12345678901",
  region: "South",
  af_school_category: "JNV",
};

const phoneModeBody = {
  grade: "12",
  student_name: " asha  k kumar ",
  date_of_birth: "02/01/2010",
  gender: "Female",
  category: "Gen",
  physically_handicapped: "No",
  g10_board: "CBSE",
  percentage_in_grade_10_math: "85",
  percentage_in_grade_10_science: "72",
  board_stream: "PCM",
  stream: "Engineering",
  father_name: "Ravi Kumar",
  phone: " 6876543210 ",
  annual_family_income: "Less than Rs. 1,00,000",
};

const phoneUploadHeaders = [
  "Grade",
  "Student Name",
  "Date of Birth",
  "Gender",
  "Category",
  "CWSN",
  "G10 board",
  "Board Stream",
  "Primary Exam preparing for",
  "Father Name",
  "Parents Phone Number",
];

async function workbookBuffer(rows: unknown[][]) {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet("Template").addRows(rows);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function multipartUploadRequest(filename: string, data: Buffer, action: string | null = "upload") {
  const file = {
    name: filename,
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    size: data.byteLength,
    arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
  };
  return {
    headers: new Headers({ "content-type": "multipart/form-data; boundary=test" }),
    formData: async () => ({
      get: (key: string) => key === "action" ? action : key === "file" ? file : null,
    }),
  };
}

describe("POST /api/school/[udise]/students in Phone Registration Mode", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-01T03:00:00Z"));
    vi.resetAllMocks();
    process.env.DB_SERVICE_URL = "https://db.example.test/api";
    process.env.DB_SERVICE_TOKEN = "token";
    vi.stubGlobal("fetch", vi.fn());
    mockGetServerSession.mockResolvedValue(ADMIN_SESSION);
    mockQuery.mockImplementation(async (sql: string) =>
      sql.includes("g10_boards") ? G10_BOARD_ROWS : [school],
    );
    mockRequireStudentAdditionAccess.mockResolvedValue({
      ok: true,
      programId: PROGRAM_IDS.NVS,
      permission: { role: "admin" },
      actor: {
        user_id: 501,
        email: "admin@avantifellows.org",
        login_type: "google",
        role: "admin",
      },
    });
  });

  it("accepts a Grade 12 row and proxies the normalized phone as the Student ID", async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(
        JSON.stringify({
          totals: { total: 1, created: 1, duplicate_in_file: 0, already_exists: 0, rejected: 0 },
          results: [{ row_number: 1, status: "created", generated_student_id: "6876543210" }],
        }),
        { status: 200 },
      ),
    );

    const response = await POST(
      jsonRequest("http://localhost/api/school/12345678901/students", {
        method: "POST",
        body: phoneModeBody,
      }) as never,
      routeParams({ udise: "12345678901" }),
    );

    expect(response.status).toBe(200);
    const payload = JSON.parse(vi.mocked(fetch).mock.calls[0][1]?.body as string);
    expect(payload).toMatchObject({
      registration_mode: "phone",
      registration_mode_version: "1",
      academic_year: "2026-2027",
      start_date: "2026-07-01",
      rows: [{
        grade: 12,
        phone: "6876543210",
        student_id: "6876543210",
      }],
    });
    expect(payload.rows[0]).not.toHaveProperty("pen_number");
    expect(payload.rows[0]).not.toHaveProperty("g10_roll_no");
  });

  it("canonicalizes case-insensitive choice labels in a Phone-mode payload", async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(JSON.stringify({ results: [{ status: "created" }] }), { status: 200 }),
    );

    const response = await POST(
      jsonRequest("http://localhost/api/school/12345678901/students", {
        method: "POST",
        body: {
          ...phoneModeBody,
          gender: "fEmAlE",
          category: "gEn-EwS",
          physically_handicapped: "nO",
          g10_board: "dGe tN",
          annual_family_income: "lEsS tHaN rS. 1,00,000",
          board_stream: "pCmB",
          stream: "eNgInEeRiNg",
        },
      }) as never,
      routeParams({ udise: "12345678901" }),
    );

    expect(response.status).toBe(200);
    const payload = JSON.parse(vi.mocked(fetch).mock.calls[0][1]?.body as string);
    expect(payload.rows[0]).toMatchObject({
      gender: "Female",
      category: "Gen-EWS",
      physically_handicapped: false,
      g10_board: "DGE TN",
      annual_family_income: "Less than Rs. 1,00,000",
      board_stream: "PCMB",
      stream: "engineering",
      phone: "6876543210",
      student_id: "6876543210",
    });
  });

  it("accepts the HQ 11-column workbook and forwards only Phone-mode fields", async () => {
    vi.useRealTimers();
    vi.mocked(fetch).mockResolvedValue(
      new Response(JSON.stringify({
        totals: { total: 1, created: 1, duplicate_in_file: 0, already_exists: 0, rejected: 0 },
        results: [{ row_number: 2, status: "created", generated_student_id: "6876543210" }],
      }), { status: 200 }),
    );
    const response = await POST(
      multipartUploadRequest("students.xlsx", await workbookBuffer([
        phoneUploadHeaders,
        ["12", "Asha Kumar", "02/01/2010", "Female", "Gen", "No", "Others", "PCM", "Engineering", "Ravi Kumar", "6876543210"],
      ])) as never,
      routeParams({ udise: "12345678901" }),
    );

    expect(response.status).toBe(200);
    const payload = JSON.parse(vi.mocked(fetch).mock.calls[0][1]?.body as string);
    expect(payload).toMatchObject({
      registration_mode: "phone",
      registration_mode_version: "1",
      rows: [{
        row_number: 2,
        grade: 12,
        phone: "6876543210",
        student_id: "6876543210",
      }],
    });
    expect(payload.rows[0]).not.toHaveProperty("pen_number");
    expect(payload.rows[0]).not.toHaveProperty("g10_roll_no");
    expect(payload.rows[0]).not.toHaveProperty("annual_family_income");
  });

  it("returns a Phone-mode preview without restricted fields or a DB Service call", async () => {
    vi.useRealTimers();
    const response = await POST(
      multipartUploadRequest("students.xlsx", await workbookBuffer([
        phoneUploadHeaders,
        ["12", "Asha Kumar", "02/01/2010", "Female", "Gen", "No", "Others", "PCM", "Engineering", "Ravi Kumar", "6876543210"],
      ]), "validate") as never,
      routeParams({ udise: "12345678901" }),
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({
      stage: "checked",
      summary: { total: 1, ready: 1, rejected: 0 },
      rows: [{ status: "ready", original: { "Parents Phone Number": "6876543210" } }],
    });
    expect(JSON.stringify(body)).not.toContain("pen_number");
    expect(JSON.stringify(body)).not.toContain("g10_roll_no");
    expect(JSON.stringify(body)).not.toContain("annual_family_income");
    expect(JSON.stringify(body)).not.toContain("apaar_id");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("checks an automatically encrypted workbook and rejects a user password without DB calls", async () => {
    vi.useRealTimers();
    const workbook = await workbookBuffer([
      phoneUploadHeaders,
      ["12", "Asha Kumar", "02/01/2010", "Female", "Gen", "No", "Others", "PCM", "Engineering", "Ravi Kumar", "6876543210"],
    ]);
    for (const password of ["VelvetSweatshop", "synthetic-user-password"]) {
      const data = await officeCrypto.encrypt(workbook, { password, type: "standard" });
      const response = await POST(
        multipartUploadRequest("students.xlsx", data, "validate") as never,
        routeParams({ udise: "12345678901" }),
      );
      const body = await response.json();
      if (password === "VelvetSweatshop") {
        expect(response.status).toBe(200);
        expect(body.summary).toEqual({ total: 1, ready: 1, rejected: 0 });
      } else {
        expect(response.status).toBe(400);
        expect(body.error).toContain("Password-protected uploads are not supported");
      }
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("shows duplicate phones during Check and forwards only unique rows during Add", async () => {
    vi.useRealTimers();
    const row = ["12", "Asha Kumar", "02/01/2010", "Female", "Gen", "No", "Others", "PCM", "Engineering", "Ravi Kumar", "6876543210"];
    const data = await workbookBuffer([
      phoneUploadHeaders, row, row, [...row.slice(0, 10), "7876543210"],
    ]);
    const check = await POST(
      multipartUploadRequest("students.xlsx", data, "validate") as never,
      routeParams({ udise: "12345678901" }),
    );
    expect(await check.json()).toMatchObject({
      stage: "checked",
      summary: { total: 3, ready: 1, rejected: 2 },
      rows: [
        { row_number: 2, status: "rejected", row_errors: [expect.stringContaining("repeated")] },
        { row_number: 3, status: "rejected", row_errors: [expect.stringContaining("repeated")] },
        { row_number: 4, status: "ready" },
      ],
    });
    expect(fetch).not.toHaveBeenCalled();

    vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({
      totals: { total: 1, created: 1, duplicate_in_file: 0, already_exists: 0, rejected: 0 },
      results: [{ row_number: 4, status: "created" }],
    }), { status: 200 }));
    const added = await POST(
      multipartUploadRequest("students.xlsx", data, "upload") as never,
      routeParams({ udise: "12345678901" }),
    );
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(vi.mocked(fetch).mock.calls[0][1]?.body as string).rows).toEqual([
      expect.objectContaining({ row_number: 4, phone: "7876543210" }),
    ]);
    expect(await added.json()).toMatchObject({ totals: { total: 3, created: 1, rejected: 2 } });
  });

  it.each(["validate", "upload"])("never calls DB Service for an all-duplicate file with action %s", async (action) => {
    vi.useRealTimers();
    const row = ["12", "Asha Kumar", "02/01/2010", "Female", "Gen", "No", "Others", "PCM", "Engineering", "Ravi Kumar", "6876543210"];
    const response = await POST(
      multipartUploadRequest("duplicates.xlsx", await workbookBuffer([phoneUploadHeaders, row, row]), action) as never,
      routeParams({ udise: "12345678901" }),
    );
    const body = await response.json();
    const rows = action === "validate" ? body.rows : body.results;
    expect(rows).toHaveLength(2);
    expect(rows.every((result: { status: string }) => result.status === "rejected")).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects a full-mode workbook before any Phone-mode row is forwarded", async () => {
    vi.useRealTimers();
    const response = await POST(
      multipartUploadRequest("students.xlsx", await workbookBuffer([
        [
          "Grade", "Student Name", "Date of Birth", "Gender", "Category", "CWSN",
          "PEN Number", "G10 board", "Grade 10 Roll no", "Board Stream",
          "Primary Exam preparing for", "Father Name", "Parents Phone Number",
          "Yearly / Annual Family Income",
        ],
        ["12", "Example Student", "not a date", "Female", "Gen", "No", "01234567890", "CBSE", "12345678", "PCM", "Engineering", "Ravi Kumar", "6876543210", "Less than Rs. 1,00,000"],
      ])) as never,
      routeParams({ udise: "12345678901" }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error:
        "This upload does not match the active Phone Registration Mode template. Download the current template and upload it again.",
      template_mismatch: {
        missing: [],
        unexpected: ["PEN Number", "Grade 10 Roll no", "Yearly / Annual Family Income"],
        duplicate: [],
      },
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("returns safe duplicate context from a successful bulk response", async () => {
    vi.useRealTimers();
    vi.mocked(fetch).mockResolvedValue(
      new Response(JSON.stringify({
        results: [{
          row_number: 2,
          status: "already_exists",
          existing_match: {
            student_id: "6876543210",
            school_code: "JNV001",
            pen_number: "01234567890",
            apaar_id: "legacy-id",
            private_token: "must-not-leak",
          },
          field_errors: { phone: "Enter a valid phone number", pen_number: "must-not-leak" },
          duplicate_identifiers: ["Phone", "PEN Number"],
          private_result: "must-not-leak",
        }],
      }), { status: 200 }),
    );

    const response = await POST(
      multipartUploadRequest("students.xlsx", await workbookBuffer([
        phoneUploadHeaders,
        ["12", "Asha Kumar", "02/01/2010", "Female", "Gen", "No", "Others", "PCM", "Engineering", "Ravi Kumar", "6876543210"],
      ])) as never,
      routeParams({ udise: "12345678901" }),
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({
      results: [{
        status: "already_exists",
        existing_match: { student_id: "6876543210", school_code: "JNV001" },
        field_errors: { phone: "Enter a valid phone number" },
        duplicate_identifiers: ["Phone"],
      }],
    });
    expect(JSON.stringify(body)).not.toContain("must-not-leak");
  });

  it("presents duplicate and existing-match results while preserving unrelated success", async () => {
    vi.useRealTimers();
    vi.mocked(fetch).mockResolvedValue(
      new Response(JSON.stringify({
        results: [
          {
            row_number: 4,
            status: "already_exists",
            existing_match: { student_id: "6876543212", school_code: "JNV001" },
          },
          {
            row_number: 5,
            status: "rejected",
            row_errors: ["Student already belongs to another school"],
            existing_match: {
              student_id: "6876543213",
              student_name: "Existing Student",
              school_name: "JNV Other",
              school_code: "JNV999",
              udise_code: "99999999999",
            },
          },
          { row_number: 6, status: "created", generated_student_id: "6876543214" },
        ],
      }), { status: 200 }),
    );
    const rows = [
      ["12", "Duplicate One", "02/01/2010", "Female", "Gen", "No", "Others", "PCM", "Engineering", "Ravi Kumar", "6876543211"],
      ["12", "Duplicate Two", "02/01/2010", "Female", "Gen", "No", "Others", "PCM", "Engineering", "Ravi Kumar", "6876543211"],
      ["12", "Same School", "02/01/2010", "Female", "Gen", "No", "Others", "PCM", "Engineering", "Ravi Kumar", "6876543212"],
      ["12", "Other School", "02/01/2010", "Female", "Gen", "No", "Others", "PCM", "Engineering", "Ravi Kumar", "6876543213"],
      ["12", "Other Auth Group", "02/01/2010", "Female", "Gen", "No", "Others", "PCM", "Engineering", "Ravi Kumar", "6876543214"],
    ];

    const response = await POST(
      multipartUploadRequest("students.xlsx", await workbookBuffer([phoneUploadHeaders, ...rows])) as never,
      routeParams({ udise: "12345678901" }),
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.totals).toEqual({
      total: 5,
      created: 1,
      duplicate_in_file: 0,
      already_exists: 1,
      rejected: 3,
    });
    expect(body.results.map((result: { status: string }) => result.status)).toEqual([
      "rejected",
      "rejected",
      "already_exists",
      "rejected",
      "created",
    ]);
    expect(body.results[2]).toMatchObject({
      original: { "Parents Phone Number": "6876543212" },
      existing_match: { school_code: "JNV001" },
    });
    expect(body.results[3]).toMatchObject({
      existing_match: { school_code: "JNV999", udise_code: "99999999999" },
    });
    const payload = JSON.parse(vi.mocked(fetch).mock.calls[0][1]?.body as string);
    expect(payload.rows.map((row: { row_number: number }) => row.row_number)).toEqual([4, 5, 6]);
  });

  it("also accepts Grade 11 in Phone mode", async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(JSON.stringify({ results: [{ row_number: 1, status: "created" }] }), { status: 200 }),
    );

    const response = await POST(
      jsonRequest("http://localhost/api/school/12345678901/students", {
        method: "POST",
        body: { ...phoneModeBody, grade: "11" },
      }) as never,
      routeParams({ udise: "12345678901" }),
    );

    expect(response.status).toBe(200);
    const payload = JSON.parse(vi.mocked(fetch).mock.calls[0][1]?.body as string);
    expect(payload.rows[0]).toMatchObject({ grade: 11, student_id: "6876543210" });
  });

  it("rejects a phone outside the Phone-mode 6-9 range before forwarding", async () => {
    const response = await POST(
      jsonRequest("http://localhost/api/school/12345678901/students", {
        method: "POST",
        body: { ...phoneModeBody, phone: "5876543210" },
      }) as never,
      routeParams({ udise: "12345678901" }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      results: [{ status: "rejected", field_errors: { phone: "Enter a valid phone number" } }],
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});

// One Student added with the Add Student form: every Required Detail (#645).
const addStudentBody = {
  grade: "12",
  student_name: "asha kumar",
  date_of_birth: "2010-01-02",
  gender: "Female",
  category: "Gen-EWS",
  physically_handicapped: "Yes",
  g10_board: "RBSE",
  percentage_in_grade_10_math: "85",
  percentage_in_grade_10_science: "0",
  board_stream: "PCM",
  stream: "Engineering",
  father_name: "",
  phone: "6876543210",
  annual_family_income: "Rs. 1,00,000-2,00,000",
};

describe("POST /api/school/[udise]/students asks one added Student for every Required Detail", () => {
  let boards = G10_BOARD_ROWS;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-01T03:00:00Z"));
    vi.resetAllMocks();
    process.env.DB_SERVICE_URL = "https://db.example.test/api";
    process.env.DB_SERVICE_TOKEN = "token";
    vi.stubGlobal("fetch", vi.fn());
    boards = G10_BOARD_ROWS;
    mockGetServerSession.mockResolvedValue(ADMIN_SESSION);
    mockQuery.mockImplementation(async (sql: string) =>
      sql.includes("g10_boards") ? boards : [school],
    );
    mockRequireStudentAdditionAccess.mockResolvedValue({
      ok: true,
      programId: PROGRAM_IDS.NVS,
      permission: { role: "admin" },
      actor: { user_id: 501, email: "admin@avantifellows.org", login_type: "google", role: "admin" },
    });
    vi.mocked(fetch).mockImplementation(async () =>
      new Response(JSON.stringify({ results: [{ row_number: 1, status: "created" }] }), { status: 200 }),
    );
  });

  const add = (body: Record<string, unknown>) =>
    POST(
      jsonRequest("http://localhost/api/school/12345678901/students", { method: "POST", body }) as never,
      routeParams({ udise: "12345678901" }),
    );
  const sentPayload = () => JSON.parse(vi.mocked(fetch).mock.calls[0][1]?.body as string);

  it("forwards a full row with the new details", async () => {
    const response = await add(addStudentBody);

    expect(response.status).toBe(200);
    expect(sentPayload()).toMatchObject({
      registration_mode: "phone",
      registration_mode_version: "1",
      rows: [{
        row_number: 1,
        grade: 12,
        student_name: "Asha Kumar",
        date_of_birth: "2010-01-02",
        gender: "Female",
        category: "PWD-EWS",
        physically_handicapped: true,
        g10_board: "RBSE",
        percentage_in_grade_10_math: "85",
        percentage_in_grade_10_science: "0",
        board_stream: "PCM",
        stream: "engineering",
        father_name: "",
        phone: "6876543210",
        annual_family_income: "Rs. 1,00,000-2,00,000",
        student_id: "6876543210",
      }],
    });
  });

  it.each([
    "student_name",
    "grade",
    "date_of_birth",
    "gender",
    "category",
    "phone",
    "stream",
    "physically_handicapped",
    "annual_family_income",
    "board_stream",
    "g10_board",
    "percentage_in_grade_10_math",
    "percentage_in_grade_10_science",
  ])("refuses a body with %s blank or left out, and names only that field", async (field) => {
    const without = Object.fromEntries(
      Object.entries(addStudentBody).filter(([key]) => key !== field),
    );
    for (const body of [{ ...addStudentBody, [field]: " " }, without]) {
      const response = await add(body);

      expect(response.status).toBe(400);
      const [result] = (await response.json()).results;
      expect(result.status).toBe("rejected");
      expect(Object.keys(result.field_errors)).toEqual([field]);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["annual_family_income", "Annual Family Income is required"],
    ["g10_board", "G10 board is required"],
    ["percentage_in_grade_10_math", "Grade 10 % in Maths is required"],
    ["percentage_in_grade_10_science", "Grade 10 % in Science is required"],
  ])("says that a blank %s is required", async (field, message) => {
    const response = await add({ ...addStudentBody, [field]: "" });

    expect((await response.json()).results[0].field_errors).toEqual({ [field]: message });
  });

  it.each(["Others", "others", "Rajasthan Board", "BSER"])("refuses %s as a G10 board", async (g10_board) => {
    const response = await add({ ...addStudentBody, g10_board });

    expect(response.status).toBe(400);
    expect((await response.json()).results[0].field_errors).toEqual({
      g10_board: "G10 board is not on the board list",
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("refuses a deactivated G10 board", async () => {
    boards = G10_BOARD_ROWS.map((board) => ({ ...board, is_active: board.code !== "RBSE" }));

    const response = await add(addStudentBody);

    expect(response.status).toBe(400);
    expect((await response.json()).results[0].field_errors).toEqual({
      g10_board: "G10 board is not on the board list",
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["101", "-1", "85.5", "A1", 101])("refuses %s as a Grade 10 percentage", async (value) => {
    for (const field of ["percentage_in_grade_10_math", "percentage_in_grade_10_science"]) {
      const response = await add({ ...addStudentBody, [field]: value });

      expect(response.status).toBe(400);
      expect((await response.json()).results[0].field_errors).toEqual({
        [field]: "Enter a whole number from 0 to 100",
      });
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["2 lakh", 200000])("refuses %s as Annual Family Income", async (annual_family_income) => {
    const response = await add({ ...addStudentBody, annual_family_income });

    expect(response.status).toBe(400);
    expect((await response.json()).results[0].field_errors).toEqual({
      annual_family_income: "Annual Family Income is not valid",
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("still refuses PEN and Grade 10 Roll no", async () => {
    const response = await add({ ...addStudentBody, pen_number: "01234567890", g10_roll_no: "12345678" });

    expect(response.status).toBe(400);
    expect((await response.json()).results[0].field_errors).toEqual({
      pen_number: "PEN Number is not accepted in Phone Registration Mode",
      g10_roll_no: "Grade 10 Roll no is not accepted in Phone Registration Mode",
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("asks a Bulk Upload row for none of it", async () => {
    vi.useRealTimers();
    const response = await POST(
      multipartUploadRequest("students.xlsx", await workbookBuffer([
        phoneUploadHeaders,
        ["12", "Asha Kumar", "02/01/2010", "Female", "Gen", "No", "CBSE", "PCM", "Engineering", "Ravi Kumar", "6876543210"],
        ["11", "Ravi Das", "03/01/2010", "Male", "SC", "Yes", "Others", "PCB", "Medical", "", "7876543210"],
      ])) as never,
      routeParams({ udise: "12345678901" }),
    );

    expect(response.status).toBe(200);
    expect(sentPayload().rows).toEqual([
      {
        row_number: 2,
        grade: 12,
        student_name: "Asha Kumar",
        date_of_birth: "2010-01-02",
        gender: "Female",
        category: "Gen",
        physically_handicapped: false,
        g10_board: "CBSE",
        board_stream: "PCM",
        stream: "engineering",
        father_name: "Ravi Kumar",
        phone: "6876543210",
        student_id: "6876543210",
      },
      {
        row_number: 3,
        grade: 11,
        student_name: "Ravi Das",
        date_of_birth: "2010-01-03",
        gender: "Male",
        category: "PWD-SC",
        physically_handicapped: true,
        g10_board: "Others",
        board_stream: "PCB",
        stream: "medical",
        father_name: "",
        phone: "7876543210",
        student_id: "7876543210",
      },
    ]);
  });
});

describe("GET /api/school/[udise]/students template in Phone Registration Mode", () => {
  beforeEach(() => {
    vi.useRealTimers();
    vi.resetAllMocks();
    mockGetServerSession.mockResolvedValue(ADMIN_SESSION);
    mockQuery.mockResolvedValue([school]);
    mockRequireStudentAdditionAccess.mockResolvedValue({
      ok: true,
      programId: PROGRAM_IDS.NVS,
      permission: { role: "admin" },
      actor: {
        user_id: 501,
        email: "admin@avantifellows.org",
        login_type: "google",
        role: "admin",
      },
    });
  });

  it("serves the HQ workbook byte-for-byte with its raw x14 dropdown validations", async () => {
    const response = await GET(
      new Request("http://localhost/api/school/12345678901/students") as never,
      routeParams({ udise: "12345678901" }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="NVS_Lakshya_Data_Template_updated_19th_August_2026.xlsx"',
    );

    const workbookBytes = Buffer.from(await response.arrayBuffer());
    expect(createHash("sha256").update(workbookBytes).digest("hex")).toBe(
      "657f236c35bda1d01375126394091a68ff7a4e3753c8036a030835762739c6e7",
    );

    const zip = await JSZip.loadAsync(workbookBytes);
    const workbookXml = await zip.file("xl/workbook.xml")?.async("string");
    const templateXml = await zip.file("xl/worksheets/sheet1.xml")?.async("string");
    expect(workbookXml).toContain('name="Template"');
    expect(workbookXml).toContain('name="Dropdown values"');
    expect(templateXml).toContain('<x14:dataValidations count="7"');
  });
});
