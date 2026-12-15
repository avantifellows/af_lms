import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
const {
  mockQuery,
  mockRequireStudentEditAccessFn,
  mockRequireStudentAdditionStudentAccessFn,
} = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockRequireStudentEditAccessFn: vi.fn(),
  mockRequireStudentAdditionStudentAccessFn: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ query: mockQuery }));
vi.mock("@/lib/student-addition-access", async () => {
  const actual = await vi.importActual<typeof import("@/lib/student-addition-access")>(
    "@/lib/student-addition-access",
  );
  return {
    ...actual,
    requireStudentEditAccess: mockRequireStudentEditAccessFn,
    requireStudentAdditionStudentAccess: mockRequireStudentAdditionStudentAccessFn,
  };
});
vi.mock("@/lib/lms-enrollment-date", () => ({
  deriveLmsEnrollmentPeriod: vi.fn(),
}));
vi.mock("@/lib/registration-mode", async () => {
  const actual = await vi.importActual<typeof import("@/lib/registration-mode")>(
    "@/lib/registration-mode",
  );
  return {
    ...actual,
    ACTIVE_REGISTRATION_MODE: actual.APPROVED_REGISTRATION_MODE,
    getRegistrationModeHandshake: () =>
      actual.getRegistrationModeHandshake(actual.APPROVED_REGISTRATION_MODE),
  };
});

import { getServerSession } from "next-auth";
import { PATCH } from "./route";
import {
  requireStudentAdditionStudentAccess,
  requireStudentEditAccess,
} from "@/lib/student-addition-access";
import { deriveLmsEnrollmentPeriod } from "@/lib/lms-enrollment-date";
import {
  jsonRequest,
  routeParams,
  NO_SESSION,
  ADMIN_SESSION,
} from "../../__test-utils__/api-test-helpers";
import { G10_BOARD_ROWS } from "@/lib/__test-utils__/g10-boards";

const mockSession = vi.mocked(getServerSession);
const mockRequireStudentEditAccess = vi.mocked(requireStudentEditAccess);
const mockRequireStudentAdditionStudentAccess = vi.mocked(requireStudentAdditionStudentAccess);
const mockDeriveLmsEnrollmentPeriod = vi.mocked(deriveLmsEnrollmentPeriod);
const mockFetch = vi.fn();

// The board table, with Gujarat's board deactivated.
const boardRows = G10_BOARD_ROWS.map((row) =>
  row.code === "GSEB" ? { ...row, is_active: false } : row,
);

beforeEach(() => {
  vi.resetAllMocks();
  process.env.DB_SERVICE_URL = "https://db.example.test/api";
  process.env.DB_SERVICE_TOKEN = "test-token";
  vi.stubGlobal("fetch", mockFetch);
  mockQuery.mockImplementation(async (sql: string) =>
    sql.includes("g10_boards")
      ? boardRows
      : [{
          has_jnv_nvs_membership: false,
          has_enable_students_membership: false,
          student_id_matches_phone: false,
        }],
  );
  mockRequireStudentEditAccess.mockResolvedValue({
    ok: true,
    programId: 64,
    permission: {} as never,
    actor: {
      user_id: 501,
      email: "pm@example.org",
      login_type: "google",
      role: "program_manager",
    },
    school: { code: "JNV001", udise_code: "12345678901" },
  });
  mockRequireStudentAdditionStudentAccess.mockResolvedValue({
    ok: true,
    programId: 64,
    permission: {} as never,
    actor: {
      user_id: 501,
      email: "pm@example.org",
      login_type: "google",
      role: "program_manager",
    },
    school: { code: "JNV001", udise_code: "12345678901" },
  });
  mockDeriveLmsEnrollmentPeriod.mockReturnValue({
    start_date: "2026-07-01",
    academic_year: "2026-2027",
  });
});

const params = routeParams({ id: "100" });

const phoneCohortWithBlankIdentifiers = {
  has_jnv_nvs_membership: true,
  has_enable_students_membership: true,
  student_id_matches_phone: true,
  pen_number: null,
  g10_roll_no: null,
  g10_board: "CBSE",
};

describe("PATCH /api/student/[id]", () => {
  it("returns 401 when not authenticated", async () => {
    mockSession.mockResolvedValue(NO_SESSION);
    const req = jsonRequest("http://localhost/api/student/100", {
      method: "PATCH",
      body: { first_name: "John" },
    });
    const res = await PATCH(req as never, params);
    expect(res.status).toBe(401);
  });

  it("proxies PRD-safe edits to the atomic LMS student update endpoint", async () => {
    mockSession.mockResolvedValue(ADMIN_SESSION);
    mockFetch.mockResolvedValue(
      new Response(JSON.stringify({ status: "updated" }), { status: 200 }),
    );

    const req = jsonRequest("http://localhost/api/student/100", {
      method: "PATCH",
      body: {
        program_id: 64,
        first_name: "  ravi  KUMAR ",
        last_name: "",
        father_name: "  K.  Suresh Kumar ",
        gender: "Others",
        category: "Gen-EWS",
        physically_handicapped: true,
        grade: 12,
        stream: "nda",
        g10_board: "RBSE",
        batch_group_id: "locked-client-value",
        student_id: "locked-client-value",
        pen_number: "locked-client-value",
        g10_roll_no: "locked-client-value",
        apaar_id: "locked-client-value",
      },
    });

    const res = await PATCH(req as never, params);

    expect(res.status).toBe(200);
    expect(mockRequireStudentEditAccess).toHaveBeenCalledWith(ADMIN_SESSION, "100", 64);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch).toHaveBeenCalledWith(
      "https://db.example.test/api/lms/students/100/update-with-enrollments",
      expect.objectContaining({
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer test-token",
        },
      }),
    );

    const payload = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(payload).toEqual({
      actor: {
        user_id: 501,
        email: "pm@example.org",
        login_type: "google",
        role: "program_manager",
      },
      school: { code: "JNV001", udise_code: "12345678901" },
      program_id: 64,
      start_date: "2026-07-01",
      academic_year: "2026-2027",
      registration_mode: "approved",
      registration_mode_version: "1",
      first_name: "Ravi Kumar",
      last_name: "",
      father_name: "K. Suresh Kumar",
      gender: "Other",
      category: "PWD-EWS",
      physically_handicapped: true,
      grade: 12,
      stream: "nda",
      g10_board: "RBSE",
    });
  });

  /** Re-authorize the next PATCH under a physical-centre program. */
  function authorizeCentreProgram() {
    mockRequireStudentEditAccess.mockResolvedValue({
      ok: true,
      programId: 1,
      permission: {} as never,
      actor: {
        user_id: 501,
        email: "pm@example.org",
        login_type: "google",
        role: "program_manager",
      },
      school: { code: "JNV001", udise_code: "12345678901" },
    });
  }

  it("proxies the contact and household details the card shows (#431)", async () => {
    mockSession.mockResolvedValue(ADMIN_SESSION);
    authorizeCentreProgram();
    mockFetch.mockResolvedValue(
      new Response(JSON.stringify({ status: "updated" }), { status: 200 }),
    );

    const req = jsonRequest("http://localhost/api/student/100", {
      method: "PATCH",
      body: {
        program_id: 1,
        email: " ravi@example.com ",
        whatsapp_phone: "9876543210",
        address: " 12 Main Road ",
        city: "Jaipur",
        district: "Jaipur",
        state: "Rajasthan",
        pincode: "302001",
        father_phone: "9876543211",
        father_education_level: "grades 6-10",
        mother_name: " Sunita Devi ",
        guardian_relation: "Uncle",
        guardian_phone: "",
        monthly_family_income: "Rs. 10,000-20,000",
      },
    });

    const res = await PATCH(req as never, params);

    expect(res.status).toBe(200);
    const payload = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(payload).toMatchObject({
      email: "ravi@example.com",
      whatsapp_phone: "9876543210",
      address: "12 Main Road",
      pincode: "302001",
      father_phone: "9876543211",
      father_education_level: "Grades 6-10",
      mother_name: "Sunita Devi",
      guardian_relation: "Uncle",
      // A blank clears the stored number.
      guardian_phone: "",
      monthly_family_income: "Rs. 10,000-20,000",
    });
  });

  it("rejects a malformed household phone or pincode before proxying (#431)", async () => {
    mockSession.mockResolvedValue(ADMIN_SESSION);
    authorizeCentreProgram();

    for (const [field, value, message] of [
      [
        "father_phone",
        "98765",
        "Father Phone must be exactly 10 digits and cannot start with zero",
      ],
      [
        "mother_phone",
        "0123456789",
        "Mother Phone must be exactly 10 digits and cannot start with zero",
      ],
      [
        "pincode",
        "30200",
        "Pincode must be exactly 6 digits and cannot start with zero",
      ],
      [
        "pincode",
        "012345",
        "Pincode must be exactly 6 digits and cannot start with zero",
      ],
    ] as const) {
      mockFetch.mockClear();
      const req = jsonRequest("http://localhost/api/student/100", {
        method: "PATCH",
        body: { program_id: 1, [field]: value },
      });

      const res = await PATCH(req as never, params);

      // Same 422 the other canonicalisation failures answer with.
      expect(res.status).toBe(422);
      expect(await res.json()).toMatchObject({
        error: message,
        field_errors: { [field]: message },
      });
      expect(mockFetch).not.toHaveBeenCalled();
    }
  });

  it("refuses the contact and household details for a JNV NVS edit (#431)", async () => {
    mockSession.mockResolvedValue(ADMIN_SESSION);

    const req = jsonRequest("http://localhost/api/student/100", {
      method: "PATCH",
      body: { program_id: 64, mother_name: "Sunita Devi", city: "Jaipur" },
    });

    const res = await PATCH(req as never, params);

    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error).toBe("These details are not collected for JNV NVS Students");
    expect(body.field_errors).toEqual({
      mother_name: "These details are not collected for JNV NVS Students",
      city: "These details are not collected for JNV NVS Students",
    });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  // What each blank Required Detail gets under a physical centre: the same
  // answer as before #645, when only JNV NVS started refusing them all.
  it.each([
    [{ first_name: "", last_name: "" }, 422, { first_name: "Student Name is required" }],
    [{ grade: null }, 422, { grade: "Grade must be 11 or 12" }],
    [{ date_of_birth: "" }, 422, { date_of_birth: "Date of Birth is not valid" }],
    [{ gender: "" }, 422, { gender: "Gender must be Female, Male, or Other" }],
    [{ category: "", physically_handicapped: false }, 422, { category: "Category is not valid" }],
    [{ phone: "" }, 422, { phone: "Parents Phone Number must be exactly 10 digits and cannot start with zero" }],
    [{ stream: "" }, 422, { stream: "Primary Exam preparing for is not valid" }],
    [{ category: "OBC", physically_handicapped: null }, 422, { physically_handicapped: "CWSN must be true or false" }],
    [{ annual_family_income: "" }, 200, undefined],
    [{ board_stream: "" }, 422, { board_stream: "Board Stream is not valid" }],
    [{ g10_board: "" }, 422, { g10_board: "G10 board must be CBSE or Others" }],
    [{ percentage_in_grade_10_math: "" }, 400, undefined],
    [{ percentage_in_grade_10_science: "" }, 400, undefined],
  ])("answers a blank %j as before under a physical-centre Program (#645)", async (blank, status, fieldErrors) => {
    mockSession.mockResolvedValue(ADMIN_SESSION);
    authorizeCentreProgram();
    mockFetch.mockResolvedValue(
      new Response(JSON.stringify({ status: "updated" }), { status: 200 }),
    );

    const req = jsonRequest("http://localhost/api/student/100", {
      method: "PATCH",
      body: { program_id: 1, ...blank },
    });
    const res = await PATCH(req as never, params);

    expect(res.status).toBe(status);
    expect((await res.json()).field_errors).toEqual(fieldErrors);
    expect(mockFetch).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
  });

  const PERCENTAGE_FIELDS = ["percentage_in_grade_10_math", "percentage_in_grade_10_science"] as const;

  describe.each(PERCENTAGE_FIELDS)("%s (#645)", (field) => {
    it.each([
      ["0", "0"],
      ["100", "100"],
      [" 64 ", "64"],
      ["085", "85"],
      ["000", "0"],
      [85, "85"],
      [0, "0"],
    ])("stores %j as %j under NVS", async (value, stored) => {
      mockSession.mockResolvedValue(ADMIN_SESSION);
      mockFetch.mockResolvedValue(
        new Response(JSON.stringify({ status: "updated" }), { status: 200 }),
      );

      const req = jsonRequest("http://localhost/api/student/100", {
        method: "PATCH",
        body: { program_id: 64, [field]: value },
      });
      const res = await PATCH(req as never, params);

      expect(res.status).toBe(200);
      expect(JSON.parse(mockFetch.mock.calls[0][1].body)[field]).toBe(stored);
    });

    it.each(["101", 101, "85.5", 85.5, "-5", -5, "eighty", "85%", true, [["85"]]])(
      "refuses %j under NVS",
      async (value) => {
        mockSession.mockResolvedValue(ADMIN_SESSION);
        const req = jsonRequest("http://localhost/api/student/100", {
          method: "PATCH",
          body: { program_id: 64, [field]: value },
        });
        const res = await PATCH(req as never, params);

        const message = "Enter a whole number from 0 to 100";
        expect(res.status).toBe(422);
        expect(await res.json()).toEqual({
          ok: false,
          error: message,
          field_errors: { [field]: message },
        });
        expect(mockFetch).not.toHaveBeenCalled();
      },
    );

    it("is refused under a physical-centre Program, even beside an editable field", async () => {
      mockSession.mockResolvedValue(ADMIN_SESSION);
      authorizeCentreProgram();
      for (const body of [{ [field]: "85" }, { gender: "Male", [field]: "85" }]) {
        const req = jsonRequest("http://localhost/api/student/100", {
          method: "PATCH",
          body: { program_id: 1, ...body },
        });
        const res = await PATCH(req as never, params);

        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({
          error: "Grade 10 % in Maths and Science are collected for JNV NVS Students only",
        });
      }
      expect(mockFetch).not.toHaveBeenCalled();
    });
  });

  // The prefix follows CWSN and the rest of the Category is kept (#645).
  it.each([
    ["Gen-EWS", true, "PWD-EWS"],
    ["Gen", true, "PWD-Gen"],
    ["OBC", true, "PWD-OBC"],
    ["SC", true, "PWD-SC"],
    ["ST", true, "PWD-ST"],
    ["Gen-EWS", false, "Gen-EWS"],
    ["OBC", false, "OBC"],
  ])("stores Category %s with CWSN %s as %s under NVS", async (category, cwsn, stored) => {
    mockSession.mockResolvedValue(ADMIN_SESSION);
    mockFetch.mockResolvedValue(
      new Response(JSON.stringify({ status: "updated" }), { status: 200 }),
    );

    const req = jsonRequest("http://localhost/api/student/100", {
      method: "PATCH",
      body: { program_id: 64, category, physically_handicapped: cwsn },
    });
    const res = await PATCH(req as never, params);

    expect(res.status).toBe(200);
    expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toMatchObject({
      category: stored,
      physically_handicapped: cwsn,
    });
  });

  describe("G10 board (#645)", () => {
    const editBoard = (g10_board: unknown, program_id: number) => {
      mockSession.mockResolvedValue(ADMIN_SESSION);
      mockFetch.mockResolvedValue(
        new Response(JSON.stringify({ status: "updated" }), { status: 200 }),
      );
      const req = jsonRequest("http://localhost/api/student/100", {
        method: "PATCH",
        body: { program_id, g10_board },
      });
      return PATCH(req as never, params);
    };
    const sentBoard = () => JSON.parse(mockFetch.mock.calls[0][1].body).g10_board;

    it.each(["CBSE", "CISCE", "BSE Odisha", "Punjab Open School", "WBCROS"])(
      "accepts the active board %s under NVS",
      async (code) => {
        const res = await editBoard(code, 64);

        expect(res.status).toBe(200);
        expect(sentBoard()).toBe(code);
      },
    );

    it.each([
      ["Others", "Others"],
      ["an unknown code", "XYZ"],
      ["an older short form", "ICSE"],
      ["a full name", "Board of Secondary Education, Rajasthan"],
      ["a deactivated board", "GSEB"],
      ["a value that is not text", 7],
    ])("refuses %s under NVS", async (_label, value) => {
      const res = await editBoard(value, 64);

      expect(res.status).toBe(422);
      expect(await res.json()).toEqual({
        ok: false,
        error: "G10 board is not on the board list",
        field_errors: { g10_board: "G10 board is not on the board list" },
      });
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it.each([
      ["CBSE", "CBSE"],
      ["oThErS", "Others"],
    ])("still accepts %s under a physical-centre Program", async (value, sent) => {
      authorizeCentreProgram();
      const res = await editBoard(value, 1);

      expect(res.status).toBe(200);
      expect(sentBoard()).toBe(sent);
    });

    it("still refuses any other board under a physical-centre Program", async () => {
      authorizeCentreProgram();
      const res = await editBoard("RBSE", 1);

      expect(res.status).toBe(422);
      expect((await res.json()).field_errors).toEqual({
        g10_board: "G10 board must be CBSE or Others",
      });
      expect(mockFetch).not.toHaveBeenCalled();
    });

    const backfillRoll = (g10_board: string | null, g10_roll_no: string) => {
      mockSession.mockResolvedValue(ADMIN_SESSION);
      mockQuery.mockResolvedValueOnce([{ ...phoneCohortWithBlankIdentifiers, g10_board }]);
      mockFetch.mockResolvedValue(
        new Response(JSON.stringify({ status: "updated" }), { status: 200 }),
      );
      const req = jsonRequest("http://localhost/api/student/100", {
        method: "PATCH",
        body: { program_id: 64, g10_roll_no },
      });
      return PATCH(req as never, params);
    };

    // A board picked from the list, and one deactivated since.
    it.each(["RBSE", "GSEB"])(
      "backfills a Grade 10 Roll no of letters and digits when the stored board is %s",
      async (stored) => {
        const res = await backfillRoll(stored, "RB-24");

        expect(res.status).toBe(200);
        const payload = JSON.parse(mockFetch.mock.calls[0][1].body);
        expect(payload.g10_roll_no).toBe("RB24");
        expect(payload).not.toHaveProperty("g10_board");
      },
    );

    it.each([
      ["CBSE", "RB24", "CBSE Grade 10 Roll no must be exactly 8 digits and cannot start with zero"],
      ["RBSE", "ABCDE123456", "Grade 10 Roll no must be 4 to 10 characters"],
    ])("refuses a Grade 10 Roll no that breaks the rule for a stored %s", async (stored, roll, message) => {
      const res = await backfillRoll(stored, roll);

      expect(res.status).toBe(422);
      expect((await res.json()).field_errors).toEqual({ g10_roll_no: message });
      expect(mockFetch).not.toHaveBeenCalled();
    });
  });

  it.each([[{ category: "OBC" }], [{ physically_handicapped: true }]])(
    "refuses %j without its partner under NVS",
    async (half) => {
      mockSession.mockResolvedValue(ADMIN_SESSION);
      const req = jsonRequest("http://localhost/api/student/100", {
        method: "PATCH",
        body: { program_id: 64, ...half },
      });
      const res = await PATCH(req as never, params);

      const message = "CWSN and Category must be updated together";
      expect(res.status).toBe(422);
      expect(await res.json()).toEqual({
        ok: false,
        error: message,
        field_errors: { physically_handicapped: message, category: message },
      });
      expect(mockFetch).not.toHaveBeenCalled();
    },
  );

  it("canonicalizes case-insensitive choice labels in an Approved-mode edit payload", async () => {
    mockSession.mockResolvedValue(ADMIN_SESSION);
    mockFetch.mockResolvedValue(
      new Response(JSON.stringify({ status: "updated" }), { status: 200 }),
    );

    const req = jsonRequest("http://localhost/api/student/100", {
      method: "PATCH",
      body: {
        program_id: 64,
        gender: "fEmAlE",
        category: "gEn-EwS",
        physically_handicapped: false,
        g10_board: "cBsE",
        board_stream: "cOmMeRcE (wItHoUt MaTh)",
        annual_family_income: "lEsS tHaN rS. 1,00,000",
      },
    });

    const res = await PATCH(req as never, params);

    expect(res.status).toBe(200);
    const payload = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(payload).toMatchObject({
      gender: "Female",
      category: "Gen-EWS",
      physically_handicapped: false,
      g10_board: "CBSE",
      board_stream: "Commerce (Without Math)",
      annual_family_income: "Less than Rs. 1,00,000",
    });
  });

  it("proxies Approved-mode phone-cohort backfill fields without changing Student ID", async () => {
    mockSession.mockResolvedValue(ADMIN_SESSION);
    mockQuery.mockResolvedValueOnce([phoneCohortWithBlankIdentifiers]);
    mockFetch.mockResolvedValue(
      new Response(JSON.stringify({ status: "updated" }), { status: 200 }),
    );

    const req = jsonRequest("http://localhost/api/student/100", {
      method: "PATCH",
      body: {
        program_id: 64,
        pen_number: "01234567890",
        g10_roll_no: "12345678",
        annual_family_income: "Less than Rs. 1,00,000",
      },
    });

    const res = await PATCH(req as never, params);

    expect(res.status).toBe(200);
    expect(mockRequireStudentAdditionStudentAccess).toHaveBeenCalledWith(ADMIN_SESSION, "100");
    const payload = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(payload).toMatchObject({
      program_id: 64,
      registration_mode: "approved",
      registration_mode_version: "1",
      pen_number: "01234567890",
      g10_roll_no: "12345678",
      annual_family_income: "Less than Rs. 1,00,000",
    });
    expect(payload).not.toHaveProperty("student_id");
  });

  it("uses Others to validate a backfilled roll when the persisted board is NULL", async () => {
    mockSession.mockResolvedValue(ADMIN_SESSION);
    mockQuery.mockResolvedValueOnce([{
      ...phoneCohortWithBlankIdentifiers,
      g10_board: null,
    }]);
    mockFetch.mockResolvedValue(
      new Response(JSON.stringify({ status: "updated" }), { status: 200 }),
    );

    const req = jsonRequest("http://localhost/api/student/100", {
      method: "PATCH",
      body: {
        program_id: 64,
        g10_roll_no: "RB-24",
      },
    });

    const res = await PATCH(req as never, params);

    expect(res.status).toBe(200);
    const payload = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(payload).toMatchObject({
      program_id: 64,
      registration_mode: "approved",
      registration_mode_version: "1",
      g10_roll_no: "RB24",
    });
    expect(payload).not.toHaveProperty("g10_board");
    expect(payload).not.toHaveProperty("student_id");
  });

  it("rejects an Approved-mode backfill with neither identifier", async () => {
    mockSession.mockResolvedValue(ADMIN_SESSION);
    mockQuery.mockResolvedValueOnce([phoneCohortWithBlankIdentifiers]);

    const req = jsonRequest("http://localhost/api/student/100", {
      method: "PATCH",
      body: {
        program_id: 64,
        annual_family_income: "Less than Rs. 1,00,000",
      },
    });

    const res = await PATCH(req as never, params);

    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({
      ok: false,
      error: "PEN or Grade 10 Roll no is required for phone-cohort backfill",
      field_errors: {
        pen_number: "PEN or Grade 10 Roll no is required for phone-cohort backfill",
        g10_roll_no: "PEN or Grade 10 Roll no is required for phone-cohort backfill",
      },
    });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("refuses a second write to an already-filled backfill identifier", async () => {
    mockSession.mockResolvedValue(ADMIN_SESSION);
    mockQuery.mockResolvedValueOnce([{
      ...phoneCohortWithBlankIdentifiers,
      pen_number: "01234567890",
    }]);

    const req = jsonRequest("http://localhost/api/student/100", {
      method: "PATCH",
      body: { program_id: 64, pen_number: "12345678901" },
    });

    const res = await PATCH(req as never, params);

    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({
      ok: false,
      error: "PEN can only be filled once and is already set",
      field_errors: {
        pen_number: "PEN can only be filled once and is already set",
      },
    });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("refuses a second write to an already-filled Grade 10 Roll no", async () => {
    mockSession.mockResolvedValue(ADMIN_SESSION);
    mockQuery.mockResolvedValueOnce([{
      ...phoneCohortWithBlankIdentifiers,
      g10_roll_no: "12345678",
    }]);

    const req = jsonRequest("http://localhost/api/student/100", {
      method: "PATCH",
      body: { program_id: 64, g10_roll_no: "87654321" },
    });

    const res = await PATCH(req as never, params);

    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({
      ok: false,
      error: "Grade 10 Roll no can only be filled once and is already set",
      field_errors: {
        g10_roll_no: "Grade 10 Roll no can only be filled once and is already set",
      },
    });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("keeps Annual Family Income editable after a phone-cohort identifier is filled", async () => {
    mockSession.mockResolvedValue(ADMIN_SESSION);
    mockQuery.mockResolvedValueOnce([{
      ...phoneCohortWithBlankIdentifiers,
      pen_number: "01234567890",
    }]);
    mockFetch.mockResolvedValue(
      new Response(JSON.stringify({ status: "updated" }), { status: 200 }),
    );

    const req = jsonRequest("http://localhost/api/student/100", {
      method: "PATCH",
      body: {
        program_id: 64,
        annual_family_income: "Rs. 1,00,000-2,00,000",
      },
    });

    const res = await PATCH(req as never, params);

    expect(res.status).toBe(200);
    const payload = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(payload).toMatchObject({
      annual_family_income: "Rs. 1,00,000-2,00,000",
      registration_mode: "approved",
      registration_mode_version: "1",
    });
    expect(payload).not.toHaveProperty("pen_number");
    expect(payload).not.toHaveProperty("student_id");
  });

  it("surfaces DB Service identifier conflicts as backfill field errors", async () => {
    mockSession.mockResolvedValue(ADMIN_SESSION);
    mockQuery.mockResolvedValueOnce([phoneCohortWithBlankIdentifiers]);
    mockFetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: {
            code: "pen_number_conflict",
            message: "PEN already belongs to another Student",
            fields: ["pen_number"],
          },
        }),
        { status: 409 },
      ),
    );

    const req = jsonRequest("http://localhost/api/student/100", {
      method: "PATCH",
      body: { program_id: 64, pen_number: "01234567890" },
    });

    const res = await PATCH(req as never, params);

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: "PEN already belongs to another Student",
      code: "pen_number_conflict",
      field_errors: { pen_number: "PEN already belongs to another Student" },
    });
  });

  it.each([
    [{ pen_number: "123" }, "PEN must be exactly 11 digits"],
    [{ g10_roll_no: "1234" }, "CBSE Grade 10 Roll no must be exactly 8 digits and cannot start with zero"],
  ])("validates Approved-mode backfill values using existing format rules", async (field, message) => {
    mockSession.mockResolvedValue(ADMIN_SESSION);
    mockQuery.mockResolvedValueOnce([phoneCohortWithBlankIdentifiers]);
    const req = jsonRequest("http://localhost/api/student/100", {
      method: "PATCH",
      body: { program_id: 64, ...field },
    });

    const res = await PATCH(req as never, params);

    expect(res.status).toBe(422);
    expect((await res.json()).error).toBe(message);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("uses the scoped phone-cohort gate for backfill and does not proxy when denied", async () => {
    mockSession.mockResolvedValue(ADMIN_SESSION);
    mockQuery.mockResolvedValueOnce([phoneCohortWithBlankIdentifiers]);
    mockRequireStudentAdditionStudentAccess.mockResolvedValue({
      ok: false,
      status: 403,
      error: "Forbidden",
    });

    const req = jsonRequest("http://localhost/api/student/100", {
      method: "PATCH",
      body: { program_id: 64, pen_number: "01234567890" },
    });

    const res = await PATCH(req as never, params);

    expect(res.status).toBe(403);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("returns 403 and does not proxy when the edit gate denies", async () => {
    mockSession.mockResolvedValue(ADMIN_SESSION);
    mockRequireStudentEditAccess.mockResolvedValue({
      ok: false,
      status: 403,
      error: "Forbidden",
    });

    const req = jsonRequest("http://localhost/api/student/100", {
      method: "PATCH",
      body: { program_id: 1, first_name: "Jane" },
    });

    const res = await PATCH(req as never, params);

    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toBe("Forbidden");
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("returns 400 (not 500) for a malformed JSON body", async () => {
    mockSession.mockResolvedValue(ADMIN_SESSION);

    const req = new Request("http://localhost/api/student/100", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: "{not json",
    });

    const res = await PATCH(req as never, params);

    expect(res.status).toBe(400);
    expect(mockRequireStudentEditAccess).not.toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("authorizes before revealing DB service configuration problems", async () => {
    // A denied caller must see 403, not a 500 about missing DB_SERVICE_URL —
    // config state is checked only after the gate passes.
    delete process.env.DB_SERVICE_URL;
    mockSession.mockResolvedValue(ADMIN_SESSION);
    mockRequireStudentEditAccess.mockResolvedValue({
      ok: false,
      status: 403,
      error: "Forbidden",
    });

    const req = jsonRequest("http://localhost/api/student/100", {
      method: "PATCH",
      body: { program_id: 1, first_name: "Jane" },
    });

    const res = await PATCH(req as never, params);

    expect(res.status).toBe(403);
  });

  it("passes a non-NVS program through to the edit gate", async () => {
    mockSession.mockResolvedValue(ADMIN_SESSION);
    mockFetch.mockResolvedValue(
      new Response(JSON.stringify({ status: "updated" }), { status: 200 }),
    );

    const req = jsonRequest("http://localhost/api/student/100", {
      method: "PATCH",
      body: { program_id: 1, first_name: "Ravi" },
    });

    const res = await PATCH(req as never, params);

    expect(res.status).toBe(200);
    // Program 1 (JNV CoE) is non-NVS: the gate is called with it, proving the
    // edit path is no longer NVS-only.
    expect(mockRequireStudentEditAccess).toHaveBeenCalledWith(ADMIN_SESSION, "100", 1);
  });

  it("returns 400 when program_id is missing", async () => {
    mockSession.mockResolvedValue(ADMIN_SESSION);
    mockRequireStudentEditAccess.mockResolvedValue({
      ok: false,
      status: 400,
      error: "Program is required",
    });

    const req = jsonRequest("http://localhost/api/student/100", {
      method: "PATCH",
      body: { first_name: "Jane" },
    });

    const res = await PATCH(req as never, params);

    expect(res.status).toBe(400);
    expect(mockRequireStudentEditAccess).toHaveBeenCalledWith(ADMIN_SESSION, "100", null);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("returns 400 when only locked legacy enrollment fields are provided", async () => {
    mockSession.mockResolvedValue(ADMIN_SESSION);

    const req = jsonRequest("http://localhost/api/student/100", {
      method: "PATCH",
      body: { group_id: "g1", batch_group_id: "bg1", user_id: "u1", student_id: "S1" },
    });
    const res = await PATCH(req as never, params);

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("No editable fields provided");
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([
    [{ first_name: { injected: true } }, "Student Name must be text"],
    [{ phone: "0123456789" }, "Parents Phone Number must be exactly 10 digits and cannot start with zero"],
    [{ date_of_birth: "2016-01-01" }, "Date of Birth must be between 2000 and 2015"],
    [{ date_of_birth: "2008-02-31" }, "Date of Birth is not valid"],
    [{ grade: 10 }, "Grade must be 11 or 12"],
    [{ gender: "Unknown" }, "Gender must be Female, Male, or Other"],
    [{ g10_board: "State Board" }, "G10 board is not on the board list"],
    [{ stream: "space" }, "Primary Exam preparing for is not valid"],
    [{ board_stream: "Science" }, "Board Stream is not valid"],
    [{ category: "Invalid", physically_handicapped: false }, "Category is not valid"],
    [{ physically_handicapped: "Yes" }, "CWSN must be true or false"],
    [{ annual_family_income: "A lot" }, "Annual Family Income is not valid"],
  ])("rejects invalid editable values", async (body, message) => {
    mockSession.mockResolvedValue(ADMIN_SESSION);
    const req = jsonRequest("http://localhost/api/student/100", { method: "PATCH", body });

    const res = await PATCH(req as never, params);

    expect(res.status).toBe(422);
    expect((await res.json()).error).toBe(message);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("returns 400 when id param is empty", async () => {
    mockSession.mockResolvedValue(ADMIN_SESSION);
    const req = jsonRequest("http://localhost/api/student/", {
      method: "PATCH",
      body: { first_name: "Jane" },
    });
    const res = await PATCH(req as never, routeParams({ id: "" }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("Student ID is required");
  });

  it("maps DB Service field errors for the edit modal", async () => {
    mockSession.mockResolvedValue(ADMIN_SESSION);
    mockFetch.mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: "invalid_g10_roll_for_board",
            message: "CBSE Grade 10 Roll no must be exactly 8 digits",
            fields: ["g10_board"],
          },
        }),
        { status: 422 },
      ),
    );

    const req = jsonRequest("http://localhost/api/student/100", {
      method: "PATCH",
      body: { g10_board: "CBSE" },
    });
    const res = await PATCH(req as never, params);

    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({
      error: "CBSE Grade 10 Roll no must be exactly 8 digits",
      code: "invalid_g10_roll_for_board",
      field_errors: {
        g10_board: "CBSE Grade 10 Roll no must be exactly 8 digits",
      },
    });
  });

  it("hides non-json DB Service errors while preserving their upstream status", async () => {
    mockSession.mockResolvedValue(ADMIN_SESSION);
    mockFetch.mockResolvedValue(new Response("Student not found", { status: 404 }));
    const req = jsonRequest("http://localhost/api/student/100", {
      method: "PATCH",
      body: { first_name: "Jane" },
    });

    const res = await PATCH(req as never, params);

    expect(res.status).toBe(404);
    const json = await res.json();
    expect(json.error).toBe("Failed to update student");
    expect(json.field_errors).toEqual({});
    expect(json).not.toHaveProperty("details");
  });

  it("returns 500 on fetch exception", async () => {
    mockSession.mockResolvedValue(ADMIN_SESSION);
    mockFetch.mockRejectedValue(new Error("network error"));

    const req = jsonRequest("http://localhost/api/student/100", {
      method: "PATCH",
      body: { first_name: "Jane" },
    });
    const res = await PATCH(req as never, params);
    expect(res.status).toBe(500);
  });
});
