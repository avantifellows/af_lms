import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";

import AddStudentModal from "./AddStudentModal";
import { G10_BOARD_ROWS } from "@/lib/__test-utils__/g10-boards";
import {
  APPROVED_REGISTRATION_MODE,
  PHONE_REGISTRATION_MODE,
} from "@/lib/registration-mode";

const baseProps = {
  open: true,
  schoolUdise: "12345678901",
  schoolCode: "JNV001",
  g10Boards: G10_BOARD_ROWS,
  onClose: vi.fn(),
  onCreated: vi.fn(),
  registrationMode: APPROVED_REGISTRATION_MODE,
};

const CBSE = "Central Board of Secondary Education (CBSE)";
const RBSE = "Board of Secondary Education, Rajasthan (RBSE)";
const BOARD_REQUIRED = "G10 board is required";

const board = () => screen.getByRole<HTMLInputElement>("combobox", { name: "G10 board" });
const submit = () => screen.getByRole("button", { name: "Add Student" });
const stillNeeded = () => screen.queryByText(/^Fill in or correct:/)?.textContent;
const sentBody = () => JSON.parse(vi.mocked(fetch).mock.calls[0][1]?.body as string);

async function pickBoard(user: UserEvent, label: string) {
  await user.click(board());
  await user.click(screen.getByRole("option", { name: label }));
}

/** Fills the fields both Registration Modes have, in form order, but for `skip`. */
async function fillSharedFields(user: UserEvent, skip?: string) {
  const type = async (label: string, value: string) => {
    if (label !== skip) await user.type(screen.getByLabelText(label), value);
  };
  const select = async (label: string, value: string) => {
    if (label !== skip) await user.selectOptions(screen.getByLabelText(label), value);
  };
  await type("Student Name", "asha k kumar");
  await type("Date of Birth", "2010-01-02");
  await select("Grade", "11");
  await select("Gender", "Female");
  await select("CWSN", "No");
  if (skip !== "CWSN") await select("Category", "Gen");
  if (skip !== "G10 board") await pickBoard(user, CBSE);
  await type("Grade 10 % in Maths", "85");
  await type("Grade 10 % in Science", "100");
  await select("Board Stream", "PCM");
  await select("Primary Exam preparing for", "Engineering");
  await type("Parents Phone Number", "9876543210");
  await select("Yearly / Annual Family Income", "Less than Rs. 1,00,000");
}

async function fillValidForm() {
  const user = userEvent.setup();
  await fillSharedFields(user);
  await user.type(screen.getByLabelText("PEN"), "01234567890");
  await user.type(screen.getByLabelText("Grade 10 Roll no"), "1234 5678");
  await user.type(screen.getByLabelText("Father Name"), "ravi kumar");
  return user;
}

// The Phone-mode form drops PEN and Grade 10 Roll no, and takes the parent
// phone as the Student ID.
async function fillValidPhoneForm(skip?: string) {
  const user = userEvent.setup();
  await fillSharedFields(user, skip);
  return user;
}

function answerCreated(generated_student_id: string) {
  vi.mocked(fetch).mockResolvedValue(
    new Response(
      JSON.stringify({
        totals: { total: 1, created: 1, duplicate_in_file: 0, already_exists: 0, rejected: 0 },
        results: [{ status: "created", generated_student_id }],
      }),
      { status: 200 },
    ),
  );
}

describe("AddStudentModal", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("fetch", vi.fn());
  });

  it("shows exactly the Phone-mode fields and phone-as-Student-ID guidance", () => {
    render(<AddStudentModal {...baseProps} registrationMode={PHONE_REGISTRATION_MODE} />);

    expect(screen.getByLabelText("Grade")).toBeInTheDocument();
    expect(screen.getByLabelText("Student Name")).toBeInTheDocument();
    expect(screen.getByLabelText("Date of Birth")).toBeInTheDocument();
    expect(screen.getByLabelText("Gender")).toBeInTheDocument();
    expect(screen.getByLabelText("Category")).toBeInTheDocument();
    expect(screen.getByLabelText("CWSN")).toBeInTheDocument();
    expect(board()).toBeInTheDocument();
    expect(screen.getByLabelText("Board Stream")).toBeInTheDocument();
    expect(screen.getByLabelText("Primary Exam preparing for")).toBeInTheDocument();
    expect(screen.getByLabelText("Father Name")).toBeInTheDocument();
    expect(screen.getByLabelText("Parents Phone Number")).toBeInTheDocument();
    expect(screen.queryByLabelText("PEN")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Grade 10 Roll no")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Yearly / Annual Family Income")).toBeInTheDocument();
    expect(screen.getByLabelText("Grade 10 % in Maths")).toBeInTheDocument();
    expect(screen.getByLabelText("Grade 10 % in Science")).toBeInTheDocument();
    expect(screen.getByText("Parent phone number will be the Student ID.")).toBeInTheDocument();
  });

  /** The section of the form under this heading. */
  const section = (name: string) =>
    within(screen.getByRole("heading", { name }).parentElement as HTMLElement);

  it("says under Parents Phone Number that it will be the Student ID, in Phone mode (#671)", async () => {
    render(<AddStudentModal {...baseProps} registrationMode={PHONE_REGISTRATION_MODE} />);
    const user = userEvent.setup();
    const phone = section("Family Details").getByLabelText("Parents Phone Number");

    expect(section("Family Details").getByText("Parent phone number will be the Student ID.")).toBe(
      phone.nextElementSibling,
    );
    expect(phone).toHaveAccessibleDescription("Parent phone number will be the Student ID.");
    expect(section("Grade 10 Info").queryByText(/Student ID/)).not.toBeInTheDocument();

    await user.type(phone, "98765");
    await user.tab();

    // The error joins the note; it does not replace it.
    expect(phone).toHaveAccessibleDescription(
      "Parent phone number will be the Student ID: 98765 Enter a valid phone number",
    );
    expect(section("Grade 10 Info").queryByText(/Student ID/)).not.toBeInTheDocument();
  });

  it("keeps the Student ID message in Grade 10 Info outside Phone mode (#671)", () => {
    render(<AddStudentModal {...baseProps} />);

    expect(
      section("Grade 10 Info").getByText("Student ID is generated as G12 passing year + Grade 10 Roll no."),
    ).toBeInTheDocument();
    expect(section("Family Details").queryByText(/Student ID/)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Parents Phone Number")).not.toHaveAccessibleDescription();
  });

  it("submits every Required Detail in Phone mode, with the board's short form and no PEN or roll", async () => {
    answerCreated("6876543210");
    render(<AddStudentModal {...baseProps} registrationMode={PHONE_REGISTRATION_MODE} />);
    const user = userEvent.setup();

    await user.type(screen.getByLabelText("Student Name"), "asha k kumar");
    await user.type(screen.getByLabelText("Date of Birth"), "2010-01-02");
    await user.selectOptions(screen.getByLabelText("Grade"), "12");
    await user.selectOptions(screen.getByLabelText("Gender"), "Female");
    await user.selectOptions(screen.getByLabelText("CWSN"), "Yes");
    await user.selectOptions(screen.getByLabelText("Category"), "OBC");
    await user.type(board(), "bser");
    await user.click(screen.getByRole("option", { name: RBSE }));
    await user.type(screen.getByLabelText("Grade 10 % in Maths"), "085");
    await user.type(screen.getByLabelText("Grade 10 % in Science"), "0");
    await user.selectOptions(screen.getByLabelText("Board Stream"), "PCM");
    await user.selectOptions(screen.getByLabelText("Primary Exam preparing for"), "Engineering");
    await user.type(screen.getByLabelText("Parents Phone Number"), "6876543210");
    await user.selectOptions(
      screen.getByLabelText("Yearly / Annual Family Income"),
      "Rs. 1,00,000-2,00,000",
    );

    expect(board()).toHaveValue(RBSE);
    expect(screen.getByText("Parent phone number will be the Student ID: 6876543210")).toBeInTheDocument();
    expect(stillNeeded()).toBeUndefined();
    await user.click(submit());

    await waitFor(() => expect(baseProps.onCreated).toHaveBeenCalledWith("6876543210", null));
    expect(sentBody()).toEqual({
      student_name: "Asha K Kumar",
      date_of_birth: "2010-01-02",
      grade: "12",
      gender: "Female",
      physically_handicapped: "Yes",
      category: "OBC",
      g10_board: "RBSE",
      percentage_in_grade_10_math: "85",
      percentage_in_grade_10_science: "0",
      board_stream: "PCM",
      stream: "Engineering",
      father_name: "",
      phone: "6876543210",
      annual_family_income: "Rs. 1,00,000-2,00,000",
    });
  });

  it.each([
    "Student Name",
    "Date of Birth",
    "Grade",
    "Gender",
    "Category",
    "G10 board",
    "Grade 10 % in Maths",
    "Grade 10 % in Science",
    "Board Stream",
    "Primary Exam preparing for",
    "Parents Phone Number",
    "Yearly / Annual Family Income",
  ])("cannot be submitted without %s, and names it", async (label) => {
    render(<AddStudentModal {...baseProps} registrationMode={PHONE_REGISTRATION_MODE} />);
    await fillValidPhoneForm(label);

    expect(submit()).toBeDisabled();
    expect(stillNeeded()).toBe(`Fill in or correct: ${label}`);
  });

  it("cannot be submitted without CWSN, which Category waits for", async () => {
    render(<AddStudentModal {...baseProps} registrationMode={PHONE_REGISTRATION_MODE} />);
    const user = await fillValidPhoneForm("CWSN");

    expect(submit()).toBeDisabled();
    expect(stillNeeded()).toBe("Fill in or correct: CWSN, Category");

    await user.selectOptions(screen.getByLabelText("CWSN"), "No");
    await user.selectOptions(screen.getByLabelText("Category"), "SC");
    expect(submit()).toBeEnabled();
  });

  it("names the first fields to fill and counts the rest", () => {
    render(<AddStudentModal {...baseProps} registrationMode={PHONE_REGISTRATION_MODE} />);

    expect(stillNeeded()).toBe("Fill in or correct: Student Name, Date of Birth, Grade and 10 more");
  });

  it("asks CWSN before Category, and locks Category until it is answered", async () => {
    render(<AddStudentModal {...baseProps} />);
    const user = userEvent.setup();
    const cwsn = screen.getByLabelText("CWSN");
    const category = screen.getByLabelText("Category");

    expect(cwsn.compareDocumentPosition(category)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(cwsn).toHaveValue("");
    expect(category).toBeDisabled();
    expect(category).toHaveAccessibleDescription("Answer CWSN first.");

    await user.selectOptions(cwsn, "No");
    expect(category).toBeEnabled();
    expect(screen.queryByText("Answer CWSN first.")).not.toBeInTheDocument();
  });

  it("offers the 43 boards to search, and no Others", async () => {
    render(<AddStudentModal {...baseProps} />);
    const user = userEvent.setup();
    const offered = () =>
      within(screen.getByRole("listbox", { name: "G10 boards" }))
        .getAllByRole("option")
        .map((option) => option.textContent);

    await user.click(board());
    expect(offered()).toHaveLength(43);
    expect(offered()).not.toContain("Others");

    await user.type(board(), "kseeb");
    expect(offered()).toEqual(["Karnataka School Examination and Assessment Board (KSEAB)"]);
  });

  it("takes typed text for no board, and says one is required when the field is left", async () => {
    render(<AddStudentModal {...baseProps} />);
    const user = userEvent.setup();

    await user.type(board(), "CBSE");
    expect(screen.queryByText(BOARD_REQUIRED)).not.toBeInTheDocument();
    await user.click(screen.getByLabelText("Student Name"));

    expect(board()).toHaveValue("");
    expect(screen.getByText(BOARD_REQUIRED)).toBeInTheDocument();
    expect(board()).toHaveAccessibleDescription(BOARD_REQUIRED);
    expect(board()).toBeInvalid();
  });

  it.each(["Grade 10 % in Maths", "Grade 10 % in Science"])(
    "takes only a whole number from 0 to 100 for %s",
    async (label) => {
      render(<AddStudentModal {...baseProps} registrationMode={PHONE_REGISTRATION_MODE} />);
      const user = await fillValidPhoneForm();
      const input = screen.getByLabelText(label);
      expect(submit()).toBeEnabled();

      await user.clear(input);
      await user.type(input, "1a0.1");

      expect(input).toHaveValue("101");
      expect(input).toHaveAccessibleDescription("Enter a whole number from 0 to 100");
      expect(submit()).toBeDisabled();

      await user.clear(input);
      await user.type(input, "007");
      expect(input).toHaveValue("7");
      expect(submit()).toBeEnabled();

      await user.clear(input);
      expect(input).toHaveAccessibleDescription(`${label} is required`);
      expect(submit()).toBeDisabled();
    },
  );

  it("uses the shared Phone-mode rule for the first digit and exact length", async () => {
    render(<AddStudentModal {...baseProps} registrationMode={PHONE_REGISTRATION_MODE} />);
    const user = userEvent.setup();

    await user.type(screen.getByLabelText("Parents Phone Number"), "5876543210");
    await user.tab();

    expect(screen.getByText("Enter a valid phone number")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add Student" })).toBeDisabled();
  });

  it.each([
    [PHONE_REGISTRATION_MODE, "09999999999"],
    [PHONE_REGISTRATION_MODE, "99999999999"],
    [APPROVED_REGISTRATION_MODE, "09999999999"],
    [APPROVED_REGISTRATION_MODE, "99999999999"],
  ] as const)("keeps invalid phone digits for %s validation", async (registrationMode, phone) => {
    render(<AddStudentModal {...baseProps} registrationMode={registrationMode} />);
    const user = userEvent.setup();
    const input = screen.getByLabelText("Parents Phone Number");

    await user.type(input, phone);

    expect(input).toHaveValue(phone);
    expect(screen.getByText("Enter a valid phone number")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add Student" })).toBeDisabled();
  });

  it("shows the revised NVS identity, CWSN, board, gender, and stream controls", () => {
    render(<AddStudentModal {...baseProps} />);

    expect(screen.getByLabelText("PEN")).toBeInTheDocument();
    expect(screen.queryByLabelText("APAAR ID")).not.toBeInTheDocument();
    expect(screen.getByLabelText("CWSN")).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Others" })).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Other" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "NDA" })).toBeInTheDocument();
  });

  it("keeps submit disabled until required fields are valid, previews generated ID, and refreshes after create", async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(
        JSON.stringify({
          totals: { total: 1, created: 1, duplicate_in_file: 0, already_exists: 0, rejected: 0 },
          results: [{ status: "created", generated_student_id: "202812345678", normalized: {} }],
        }),
        { status: 200 },
      ),
    );
    render(<AddStudentModal {...baseProps} />);

    expect(screen.getByRole("button", { name: "Add Student" })).toBeDisabled();
    const user = await fillValidForm();

    expect(screen.getByText("Student ID will be 202812345678")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add Student" }));

    await waitFor(() => expect(baseProps.onCreated).toHaveBeenCalledWith("202812345678", "01234567890"));
    expect(baseProps.onClose).toHaveBeenCalled();
    expect(screen.queryByText(/Student added/)).not.toBeInTheDocument();
    expect(sentBody()).toEqual({
      student_name: "Asha K Kumar",
      date_of_birth: "2010-01-02",
      grade: "11",
      gender: "Female",
      physically_handicapped: "No",
      category: "Gen",
      pen_number: "01234567890",
      g10_board: "CBSE",
      g10_roll_no: "12345678",
      percentage_in_grade_10_math: "85",
      percentage_in_grade_10_science: "100",
      board_stream: "PCM",
      stream: "Engineering",
      father_name: "ravi kumar",
      phone: "9876543210",
      annual_family_income: "Less than Rs. 1,00,000",
    });
    expect(fetch).toHaveBeenCalledWith(
      "/api/school/12345678901/students",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("shows same-school existing matches", async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(
        JSON.stringify({
          totals: { total: 1, created: 0, duplicate_in_file: 0, already_exists: 1, rejected: 0 },
          results: [
            {
              status: "already_exists",
              existing_match: { student_id: "202812345678", school_code: "JNV001" },
            },
          ],
        }),
        { status: 409 },
      ),
    );
    render(<AddStudentModal {...baseProps} />);
    const user = await fillValidForm();

    await user.click(screen.getByRole("button", { name: "Add Student" }));

    expect(
      await screen.findByText(
        "This student identifier is already part of this school. Student ID: 202812345678.",
      ),
    ).toBeInTheDocument();
    expect(baseProps.onCreated).not.toHaveBeenCalled();
  });

  it("shows rejected existing-school context and redacts restricted Phone-mode identities", async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(
        JSON.stringify({
          totals: { total: 1, created: 0, duplicate_in_file: 0, already_exists: 0, rejected: 1 },
          results: [
            {
              status: "rejected",
              row_errors: ["Student already belongs to another school"],
              existing_match: {
                student_id: "6876543210",
                pen_number: "12345678901",
                apaar_id: "123456789012",
                student_name: "Asha Kumar",
                school_name: "JNV Other",
                school_code: "JNV999",
                udise_code: "99999999999",
                district: "Jaipur",
                state: "Rajasthan",
                grade: 11,
                program: "JNV NVS",
                stream: "engineering",
              },
            },
          ],
        }),
        { status: 400 },
      ),
    );
    render(<AddStudentModal {...baseProps} registrationMode={PHONE_REGISTRATION_MODE} />);
    const user = await fillValidPhoneForm();
    await user.click(screen.getByRole("button", { name: "Add Student" }));

    expect(
      await screen.findByText(
        /This identifier already belongs to Asha Kumar at JNV Other \(JNV999, UDISE 99999999999\), Jaipur, Rajasthan/,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("Student already belongs to another school")).not.toBeInTheDocument();
    expect(screen.queryByText(/12345678901/)).not.toBeInTheDocument();
    expect(screen.queryByText(/123456789012/)).not.toBeInTheDocument();
  });

  it("shows safe upstream field errors", async () => {
    const scrollTo = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollTo", {
      configurable: true,
      value: scrollTo,
    });
    vi.mocked(fetch).mockResolvedValue(
      new Response(
        JSON.stringify({
          error: "Student could not be created",
          results: [{ field_errors: { pen_number: "PEN already belongs to another Student" } }],
        }),
        { status: 409 },
      ),
    );
    render(<AddStudentModal {...baseProps} />);
    const user = await fillValidForm();

    await user.click(screen.getByRole("button", { name: "Add Student" }));

    await waitFor(() =>
      expect(screen.getByLabelText("PEN")).toHaveAccessibleDescription(
        "PEN already belongs to another Student",
      ),
    );
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });
  });

  it("shows PEN-only rows do not generate Student ID", async () => {
    render(<AddStudentModal {...baseProps} />);
    const user = userEvent.setup();

    await user.selectOptions(screen.getByLabelText("Grade"), "11");
    await user.type(screen.getByLabelText("PEN"), "12345678901");

    expect(screen.getByText("PEN-only: no Student ID will be generated.")).toBeInTheDocument();
  });

  it("rejects periods in Student Name instead of silently removing them", async () => {
    render(<AddStudentModal {...baseProps} />);
    const user = userEvent.setup();
    const name = screen.getByLabelText("Student Name");

    await user.type(name, "aSHA. k  KUMAR");
    await user.tab();

    expect(name).toHaveValue("aSHA. k  KUMAR");
    expect(screen.getByText("Student Name should not contain '.'")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add Student" })).toBeDisabled();
  });

  it("filters non-digits while preserving extra phone digits for validation", async () => {
    render(<AddStudentModal {...baseProps} />);
    const user = userEvent.setup();

    await user.type(screen.getByLabelText("PEN"), "abc1234567890123");
    expect(screen.getByLabelText("PEN")).toHaveValue("12345678901");

    const rollInput = screen.getByLabelText("Grade 10 Roll no");
    expect(rollInput).toBeDisabled();
    await pickBoard(user, RBSE);
    await user.type(screen.getByLabelText("Grade 10 Roll no"), "abc12345678901");
    expect(rollInput).toHaveValue("ABC1234567");

    await user.clear(rollInput);
    await pickBoard(user, CBSE);
    await user.type(rollInput, "abc123456789");
    expect(rollInput).toHaveValue("12345678");

    await user.type(screen.getByLabelText("Parents Phone Number"), "adasd12345678901");
    expect(screen.getByLabelText("Parents Phone Number")).toHaveValue("12345678901");
    expect(screen.getByText("Enter a valid phone number")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Father Name"), "Ravi123 !");
    expect(screen.getByLabelText("Father Name")).toHaveValue("Ravi ");
  });

  it("shows G10 roll length errors for a board other than CBSE", async () => {
    render(<AddStudentModal {...baseProps} />);
    const user = userEvent.setup();

    await pickBoard(user, RBSE);

    await user.type(screen.getByLabelText("Grade 10 Roll no"), "ABC");
    expect(screen.getByLabelText("Grade 10 Roll no")).toHaveValue("ABC");
    expect(screen.getByText("Grade 10 Roll no must be 4 to 10 characters")).toBeInTheDocument();
  });

  it("shows CBSE roll errors when switching boards makes an existing roll invalid", async () => {
    render(<AddStudentModal {...baseProps} />);
    const user = userEvent.setup();

    await pickBoard(user, RBSE);
    await user.type(screen.getByLabelText("Grade 10 Roll no"), "ABC1234567");
    await pickBoard(user, CBSE);

    expect(screen.getByLabelText("Grade 10 Roll no")).toHaveValue("ABC1234567");
    expect(screen.getByText("CBSE Grade 10 Roll no must be exactly 8 digits and cannot start with zero")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add Student" })).toBeDisabled();
  });

  it("shows field-level validation for short numeric inputs", async () => {
    render(<AddStudentModal {...baseProps} />);
    const user = userEvent.setup();

    await user.type(screen.getByLabelText("PEN"), "123");
    expect(screen.getByText("PEN must be exactly 11 digits")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Parents Phone Number"), "12345");
    expect(screen.getByText("Enter a valid phone number")).toBeInTheDocument();
  });

  it("names PEN or Grade 10 Roll no when Approved mode has neither", async () => {
    render(<AddStudentModal {...baseProps} />);
    const user = userEvent.setup();
    await fillSharedFields(user);

    expect(screen.getByText(/Either PEN or Grade 10 Roll no is compulsory/)).toBeInTheDocument();
    expect(submit()).toBeDisabled();
    expect(stillNeeded()).toBe("Fill in or correct: PEN or Grade 10 Roll no");

    await user.type(screen.getByLabelText("PEN"), "01234567890");
    expect(submit()).toBeEnabled();
  });

  it("resets the form when reopened", async () => {
    const { rerender } = render(<AddStudentModal {...baseProps} />);
    const user = userEvent.setup();

    await user.type(screen.getByLabelText("Student Name"), "old value");
    expect(screen.getByLabelText("Student Name")).toHaveValue("old value");

    rerender(<AddStudentModal {...baseProps} open={false} />);
    rerender(<AddStudentModal {...baseProps} open />);

    expect(screen.getByLabelText("Student Name")).toHaveValue("");
  });

  it("shows different-school existing match details", async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(
        JSON.stringify({
          totals: { total: 1, created: 0, duplicate_in_file: 0, already_exists: 1, rejected: 0 },
          results: [
            {
              status: "already_exists",
              existing_match: {
                student_id: "202812345678",
                apaar_id: "123456789012",
                student_name: "Asha Kumar",
                school_name: "JNV Other",
                school_code: "JNV999",
                udise_code: "99999999999",
                district: "Jaipur",
                state: "Rajasthan",
                grade: 11,
                program: "JNV NVS",
                stream: "engineering",
              },
            },
          ],
        }),
        { status: 200 },
      ),
    );
    render(<AddStudentModal {...baseProps} />);
    const user = await fillValidForm();

    await user.click(screen.getByRole("button", { name: "Add Student" }));

    expect(
      await screen.findByText(
        /This identifier already belongs to Asha Kumar at JNV Other \(JNV999, UDISE 99999999999\), Jaipur, Rajasthan/,
      ),
    ).toBeInTheDocument();
  });

  // Sizes moved to Edit Student: physical centres never open this form, so collecting
  // them here reached only the online-centre cohort.
  it("does not collect uniform sizes in either registration mode", () => {
    const { unmount } = render(<AddStudentModal {...baseProps} />);

    expect(screen.queryByLabelText("T-shirt Size")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Track Pant Size")).not.toBeInTheDocument();

    unmount();
    render(<AddStudentModal {...baseProps} registrationMode={PHONE_REGISTRATION_MODE} />);

    expect(screen.queryByLabelText("T-shirt Size")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Track Pant Size")).not.toBeInTheDocument();
  });
});
