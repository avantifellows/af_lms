import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EditStudentModal from "./EditStudentModal";
import EnrollmentTabContent from "./enrollment/EnrollmentTabContent";
import StudentTable, { type Grade, type Student } from "./StudentTable";
import { G10_BOARD_ROWS } from "@/lib/__test-utils__/g10-boards";
import type { G10Board } from "@/lib/g10-boards";
import { APPROVED_REGISTRATION_MODE, PHONE_REGISTRATION_MODE, type RegistrationMode } from "@/lib/registration-mode";

const { mockRefresh } = vi.hoisted(() => ({ mockRefresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: mockRefresh, replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

// Edit Student under the JNV NVS Program (#645): its own form,
// observed through the DOM and the requests it sends.

const NVS_PROGRAM_ID = 64;
const CENTRE_PROGRAM_ID = 1;

/** A Grade 11 Student with all 13 Required Details. */
const completeStudent: Student = {
  group_user_id: "gu-1",
  user_id: "u-1",
  student_pk_id: "123",
  first_name: "Asha Devi",
  last_name: null,
  phone: "9876543210",
  email: null,
  date_of_birth: "2009-05-15",
  gender: "Female",
  student_id: "9876543210",
  pen_number: null,
  apaar_id: null,
  category: "OBC",
  physically_handicapped: false,
  stream: "engineering",
  board_stream: "PCM",
  g10_board: "CBSE",
  g10_roll_no: null,
  father_name: null,
  annual_family_income: "Less than Rs. 1,00,000",
  percentage_in_grade_10_math: "87",
  percentage_in_grade_10_science: "0",
  program_name: "JNV NVS",
  program_id: NVS_PROGRAM_ID,
  grade: 11,
  grade_id: "g-11",
  status: "active",
  updated_at: null,
};

const grades: Grade[] = [
  { id: "g-11", number: 11, group_id: "grp-11" },
  { id: "g-12", number: 12, group_id: "grp-12" },
];

let mockFetch: ReturnType<typeof vi.fn>;

beforeEach(() => {
  mockFetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ status: "updated" }) });
  vi.stubGlobal("fetch", mockFetch);
});

afterEach(() => {
  mockRefresh.mockReset();
  vi.unstubAllGlobals();
});

function renderEdit(
  overrides: Partial<Student> = {},
  props: {
    programId?: number;
    isPhoneRegistrationStudent?: boolean;
    registrationMode?: RegistrationMode;
    g10Boards?: G10Board[];
  } = {},
) {
  const onSave = vi.fn();
  const onClose = vi.fn();
  render(
    <EditStudentModal
      student={{ ...completeStudent, ...overrides }}
      isOpen
      onClose={onClose}
      onSave={onSave}
      grades={grades}
      programId={NVS_PROGRAM_ID}
      registrationMode={PHONE_REGISTRATION_MODE}
      g10Boards={G10_BOARD_ROWS}
      {...props}
    />,
  );
  return { onSave, onClose };
}

const ALL_FILLED = "Every required detail is filled.";
/** The whole footer note when a save gets no answer: never the browser's own words. */
const NO_CONNECTION = /^Not saved\. Check your connection and try again\.$/;

/** The banner's text, or null when the form shows none. */
function banner() {
  return screen.queryByText(/required details? (is|are) missing:|Every required detail/)?.textContent ?? null;
}

/** The fields Edit Student holds a Required Detail in, by their label. */
const REQUIRED_FIELD_LABELS = [
  "Student Name",
  "Date of Birth",
  "Gender",
  "Children with Special Needs (CWSN)",
  "Category",
  "Parents Phone Number",
  "Yearly / Annual Family Income",
  "Grade",
  "Primary Exam preparing for",
  "Board Stream",
  "G10 board",
  "Grade 10 % in Maths",
  "Grade 10 % in Science",
];

/** Labels of the fields a screen reader hears as "Missing". */
function fieldsTaggedMissing() {
  return REQUIRED_FIELD_LABELS.filter((label) => {
    const ids = screen.getByLabelText(label).getAttribute("aria-describedby")?.split(" ") ?? [];
    return ids.some((id) => document.getElementById(id)?.textContent === "Missing");
  });
}

/** Labels of the fields with a red border. */
function fieldsWithRedBorder() {
  return REQUIRED_FIELD_LABELS.filter(
    (label) => screen.getByLabelText(label).closest(".border-danger") !== null,
  );
}

function sectionLabels(heading: string) {
  const section = screen.getByRole("heading", { name: heading }).parentElement!;
  return [...section.querySelectorAll("label")].map((label) => label.textContent?.trim());
}

describe("Edit Student under JNV NVS", () => {
  it("lays the fields out in the NVS order", () => {
    renderEdit();

    expect(sectionLabels("Student Details")).toEqual([
      "Student Name",
      "Date of Birth",
      "Gender",
      "Children with Special Needs (CWSN)",
      "Category",
      "Parents Phone Number",
      "Father Name",
      "Yearly / Annual Family Income",
    ]);
    expect(sectionLabels("Academic")).toEqual([
      "Grade",
      "Primary Exam preparing for",
      "Board Stream",
      "G10 board",
      "Grade 10 % in Maths",
      "Grade 10 % in Science",
    ]);
    expect(sectionLabels("Locked Identity")).toEqual([
      "Student ID",
      "PEN",
      "APAAR ID",
      "Grade 10 Roll no",
      "Program",
    ]);
  });

  it("asks a phone-registered Student for Annual Family Income", () => {
    renderEdit({ annual_family_income: null }, { isPhoneRegistrationStudent: true });

    expect(screen.getByLabelText("Yearly / Annual Family Income")).toBeEnabled();
    // Neither identifier is collected while Phone Registration Mode is active.
    expect(document.querySelector('[name="pen_number"]')).toBeNull();
    expect(document.querySelector('[name="g10_roll_no"]')).toBeNull();
  });

  it("lists several missing details in a red banner, in the Required Details order", () => {
    renderEdit({
      percentage_in_grade_10_science: null,
      g10_board: null,
      physically_handicapped: null,
      category: null,
    });

    expect(banner()).toBe(
      "4 required details are missing: Category, CWSN, G10 board, Grade 10 % in Science. Fill them in here; each change saves on its own.",
    );
    expect(screen.getByText(/4 required details are missing/)).toHaveClass("text-danger");
  });

  it("names a single missing detail in the singular", () => {
    renderEdit({ annual_family_income: "" });

    expect(banner()).toBe(
      "1 required detail is missing: Annual Family Income. Fill it in here; each change saves on its own.",
    );
  });

  it("turns the banner green, with no tag or red border, when nothing is missing", () => {
    renderEdit();

    expect(banner()).toBe(ALL_FILLED);
    expect(screen.getByText(ALL_FILLED)).toHaveClass("text-success");
    expect(screen.queryByText("Missing")).not.toBeInTheDocument();
    expect(fieldsTaggedMissing()).toEqual([]);
    expect(fieldsWithRedBorder()).toEqual([]);
  });

  it("shows no banner, tag or red border for a Student in another grade", () => {
    renderEdit({ grade: 10, phone: null, category: null, physically_handicapped: null });

    expect(banner()).toBeNull();
    expect(fieldsTaggedMissing()).toEqual([]);
    expect(fieldsWithRedBorder()).toEqual([]);
  });

  it("tags every empty Required Detail, and gives it a red border", () => {
    renderEdit({
      first_name: null,
      date_of_birth: null,
      gender: null,
      category: null,
      phone: null,
      stream: null,
      physically_handicapped: null,
      annual_family_income: null,
      board_stream: null,
      g10_board: "Others",
      percentage_in_grade_10_math: "101",
      percentage_in_grade_10_science: null,
    });

    // All of them but Grade, which a Student the rule applies to always has.
    const empty = REQUIRED_FIELD_LABELS.filter((label) => label !== "Grade");
    expect(fieldsTaggedMissing()).toEqual(empty);
    expect(fieldsWithRedBorder()).toEqual(empty);
    // Father Name, PEN and the rest are not required, so nothing else is marked.
    expect(screen.getAllByText("Missing")).toHaveLength(12);
  });

  it("marks only the empty ones: a filled field shows neither", () => {
    renderEdit({ gender: null, category: "PWD-OBC", physically_handicapped: null });

    // A PWD- Category is filled; only the stored CWSN answers CWSN.
    const empty = ["Gender", "Children with Special Needs (CWSN)"];
    expect(fieldsTaggedMissing()).toEqual(empty);
    expect(fieldsWithRedBorder()).toEqual(empty);
  });

  it("names the same details as the card's Missing line, in the same order", async () => {
    const user = userEvent.setup();
    render(
      <StudentTable
        students={[
          {
            ...completeStudent,
            stream: null,
            date_of_birth: null,
            physically_handicapped: null,
            annual_family_income: null,
            percentage_in_grade_10_math: "87.5",
          },
        ]}
        grades={grades}
        isAdmin
        selectedProgramId={NVS_PROGRAM_ID}
      />,
    );

    const details =
      "Date of Birth, Exam Preparing For, CWSN, Annual Family Income, Grade 10 % in Maths";
    expect(screen.getByText(`Missing: ${details}`)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Edit" }));
    expect(banner()).toBe(
      `5 required details are missing: ${details}. Fill them in here; each change saves on its own.`,
    );
  });
});

/** The bodies of the requests sent so far, in order. */
function sentBodies() {
  return mockFetch.mock.calls.map(([, init]) => JSON.parse(init.body));
}

describe("Edit Student under JNV NVS saves each detail on its own", () => {
  it.each([
    ["Gender", "Male", { gender: "Male", program_id: 64 }],
    ["Board Stream", "PCB", { board_stream: "PCB", program_id: 64 }],
    [
      "Yearly / Annual Family Income",
      "Rs. 1,00,000-2,00,000",
      { annual_family_income: "Rs. 1,00,000-2,00,000", program_id: 64 },
    ],
  ])("sends %s alone when it is picked, and stays open", async (label, choice, body) => {
    const user = userEvent.setup();
    const { onSave, onClose } = renderEdit({}, { isPhoneRegistrationStudent: true });

    await user.selectOptions(screen.getByLabelText(label), choice);

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch.mock.calls[0][0]).toBe("/api/student/123");
    expect(mockFetch.mock.calls[0][1].method).toBe("PATCH");
    expect(sentBodies()).toEqual([body]);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("clears the marks and updates the banner once the detail is saved, not before", async () => {
    const user = userEvent.setup();
    let answer!: (response: unknown) => void;
    mockFetch.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    renderEdit({ gender: null, board_stream: null });

    await user.selectOptions(screen.getByLabelText("Gender"), "Female");
    expect(banner()).toMatch(/^2 required details are missing: Gender, Board Stream\./);
    expect(fieldsTaggedMissing()).toEqual(["Gender", "Board Stream"]);

    answer({ ok: true, json: async () => ({}) });
    await waitFor(() => expect(banner()).toMatch(/^1 required detail is missing: Board Stream\./));
    expect(fieldsTaggedMissing()).toEqual(["Board Stream"]);
    expect(fieldsWithRedBorder()).toEqual(["Board Stream"]);

    await user.selectOptions(screen.getByLabelText("Board Stream"), "PCM");
    await waitFor(() => expect(banner()).toBe(ALL_FILLED));
  });

  it.each([
    ["Student Name", "Asha Rani", { first_name: "Asha Rani", last_name: "", program_id: 64 }],
    ["Date of Birth", "2009-06-20", { date_of_birth: "2009-06-20", program_id: 64 }],
    ["Father Name", "K. Suresh", { father_name: "K. Suresh", program_id: 64 }],
  ])("sends %s alone when its field is left, not while it is typed", async (label, value, body) => {
    const { onSave, onClose } = renderEdit();
    const input = screen.getByLabelText(label);

    fireEvent.change(input, { target: { value } });
    expect(mockFetch).not.toHaveBeenCalled();
    fireEvent.blur(input);

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(sentBodies()).toEqual([body]);
    expect(onClose).not.toHaveBeenCalled();

    // Passing through it again changes nothing, so nothing is sent.
    fireEvent.focus(input);
    fireEvent.blur(input);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("sends nothing for a typed field that is left as it was", async () => {
    const user = userEvent.setup();
    renderEdit();

    for (const label of ["Student Name", "Date of Birth", "Father Name"]) {
      await user.click(screen.getByLabelText(label));
    }
    // A stray space is not a change of name.
    await user.type(screen.getByLabelText("Student Name"), " ");
    await user.tab();

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("sends two quick changes one after the other, in order", async () => {
    const user = userEvent.setup();
    const answers: Array<(response: unknown) => void> = [];
    mockFetch.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    const { onSave } = renderEdit();

    await user.selectOptions(screen.getByLabelText("Gender"), "Male");
    await user.selectOptions(screen.getByLabelText("Board Stream"), "PCB");
    expect(sentBodies()).toEqual([{ gender: "Male", program_id: 64 }]);

    answers[0]({ ok: true, json: async () => ({}) });
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
    expect(sentBodies()[1]).toEqual({ board_stream: "PCB", program_id: 64 });
    expect(onSave).toHaveBeenCalledTimes(1);

    answers[1]({ ok: true, json: async () => ({}) });
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
  });

  it("sends the change back too when a pick is undone before its save is answered", async () => {
    const user = userEvent.setup();
    const answers: Array<(response: unknown) => void> = [];
    mockFetch.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    renderEdit();

    await user.selectOptions(screen.getByLabelText("Gender"), "Male");
    await user.selectOptions(screen.getByLabelText("Gender"), "Female");
    answers[0]({ ok: true, json: async () => ({}) });

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
    expect(sentBodies()[1]).toEqual({ gender: "Female", program_id: 64 });
  });

  it("says in the footer what is saved: at first, while saving, and after", async () => {
    const user = userEvent.setup();
    let answer!: (response: unknown) => void;
    mockFetch.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    renderEdit();
    const note = screen.getByRole("status");
    expect(note).toHaveTextContent(/^Changes save automatically as you fill them in\.$/);

    await user.selectOptions(screen.getByLabelText("Gender"), "Male");
    expect(note).toHaveTextContent(/^Saving…$/);

    answer({ ok: true, json: async () => ({}) });
    await waitFor(() => expect(note).toHaveTextContent(/^✓ All changes saved$/));
  });

  it("does not claim everything is saved while a Grade change still needs Save Changes", async () => {
    const user = userEvent.setup();
    const { onSave } = renderEdit();

    await user.selectOptions(screen.getByLabelText("Grade"), "12");
    await user.selectOptions(screen.getByLabelText("Gender"), "Male");
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));

    expect(screen.getByRole("status")).toHaveTextContent(
      /^Press Save Changes to save your other changes\.$/,
    );
  });

  it("does not claim everything is saved while a typed value is not", async () => {
    const user = userEvent.setup();
    renderEdit();
    const note = screen.getByRole("status");
    await user.selectOptions(screen.getByLabelText("Gender"), "Male");
    await waitFor(() => expect(note).toHaveTextContent(/^✓ All changes saved$/));

    const father = screen.getByLabelText("Father Name");
    await user.type(father, "Suresh");
    expect(note).toHaveTextContent(/^Changes save automatically as you fill them in\.$/);

    await user.tab();
    await waitFor(() => expect(note).toHaveTextContent(/^✓ All changes saved$/));
  });

  it.each([
    ["Student Name", "Asha.Devi", "Student Name should not contain '.'"],
    ["Date of Birth", "2016-01-01", "Date of Birth must be between 2000 and 2015"],
    // Emptying a filled Required Detail is a wrong value too.
    ["Student Name", "  ", "Student Name is required"],
    ["Date of Birth", "", "Date of Birth is required"],
  ])("does not send a wrong %s (%j): error under the field, Save Changes blocked", async (label, value, message) => {
    const { onSave } = renderEdit();
    const input = screen.getByLabelText(label);

    fireEvent.change(input, { target: { value } });
    fireEvent.blur(input);

    expect(screen.getByText(message)).toBe(input.nextElementSibling);
    expect(screen.getByRole("status")).toHaveTextContent(`Not saved: ${message}`);
    expect(screen.getByRole("status")).toHaveClass("text-danger");
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeDisabled();
    // The stored value is still there, so nothing is missing.
    expect(banner()).toBe(ALL_FILLED);
    expect(mockFetch).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();

    // Typing again takes the error away and unblocks the button.
    fireEvent.change(input, { target: { value: label === "Student Name" ? "Asha" : "2009-06-20" } });
    expect(screen.queryByText(message)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeEnabled();
  });

  it("lets Father Name be cleared", async () => {
    const { onSave } = renderEdit({ father_name: "Suresh Kumar" });
    const input = screen.getByLabelText("Father Name");

    fireEvent.change(input, { target: { value: "" } });
    fireEvent.blur(input);

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(sentBodies()).toEqual([{ father_name: "", program_id: 64 }]);
  });

  it("shows a server refusal under the field it names and keeps the detail missing", async () => {
    const user = userEvent.setup();
    const reason = "Annual Family Income is not valid";
    mockFetch.mockResolvedValueOnce({
      ok: false,
      json: async () => ({ error: reason, field_errors: { annual_family_income: reason } }),
    });
    const { onSave, onClose } = renderEdit({ annual_family_income: null });
    const income = screen.getByLabelText("Yearly / Annual Family Income");

    await user.selectOptions(income, "Rs. 1,00,000-2,00,000");

    await waitFor(() => expect(income.nextElementSibling).toHaveTextContent(reason));
    expect(screen.getByRole("status")).toHaveTextContent(`Not saved: ${reason}`);
    expect(screen.getByRole("status")).toHaveClass("text-danger");
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeDisabled();
    expect(banner()).toMatch(/^1 required detail is missing: Annual Family Income\./);
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    // Another answer is tried afresh.
    await user.selectOptions(income, "Less than Rs. 1,00,000");
    await waitFor(() => expect(banner()).toBe(ALL_FILLED));
    expect(screen.queryByText(reason)).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/^✓ All changes saved$/);
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeEnabled();
  });

  it("keeps saying a change is not saved after a later one is, and Save Changes tries it again", async () => {
    const user = userEvent.setup();
    mockFetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { onSave, onClose } = renderEdit();

    await user.selectOptions(screen.getByLabelText("Gender"), "Male");
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(NO_CONNECTION),
    );
    await user.selectOptions(screen.getByLabelText("Board Stream"), "PCB");
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("status")).toHaveTextContent(NO_CONNECTION);

    // No field was named, so nothing blocks trying again.
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(sentBodies()).toEqual([
      { gender: "Male", program_id: 64 },
      { board_stream: "PCB", program_id: 64 },
      { gender: "Male", program_id: 64 },
    ]);
  });

  it("holds Parents Phone Number and Grade until Save Changes, then saves them and closes", async () => {
    const user = userEvent.setup();
    const { onSave, onClose } = renderEdit({}, { isPhoneRegistrationStudent: true });

    const phone = screen.getByLabelText("Parents Phone Number");
    await user.clear(phone);
    await user.type(phone, "9123456780");
    await user.selectOptions(screen.getByLabelText("Grade"), "12");
    await user.tab();
    expect(mockFetch).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(sentBodies()).toEqual([{ phone: "9123456780", grade: 12, program_id: 64 }]);
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("holds Primary Exam preparing for until Save Changes, then saves it and closes (#671)", async () => {
    const user = userEvent.setup();
    const { onSave, onClose } = renderEdit({ stream: null });
    const missing = "1 required detail is missing: Exam Preparing For.";
    expect(banner()).toContain(missing);

    await user.selectOptions(screen.getByLabelText("Primary Exam preparing for"), "medical");
    await user.tab();

    expect(mockFetch).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent(
      /^Press Save Changes to save your other changes\.$/,
    );
    // Still missing: what is picked is not saved yet.
    expect(banner()).toContain(missing);

    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(sentBodies()).toEqual([{ stream: "medical", program_id: 64 }]);
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("saves a pending phone, Grade and Primary Exam preparing for in one request (#671)", async () => {
    const user = userEvent.setup();
    const { onSave, onClose } = renderEdit({}, { isPhoneRegistrationStudent: true });

    const phone = screen.getByLabelText("Parents Phone Number");
    await user.clear(phone);
    await user.type(phone, "9123456780");
    await user.selectOptions(screen.getByLabelText("Grade"), "12");
    await user.selectOptions(screen.getByLabelText("Primary Exam preparing for"), "medical");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(sentBodies()).toEqual([
      { phone: "9123456780", grade: 12, stream: "medical", program_id: 64 },
    ]);
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["Close", (user: UserEvent) => user.click(screen.getByRole("button", { name: "Close" }))],
    ["Escape", (user: UserEvent) => user.keyboard("{Escape}")],
  ])("drops an unsaved Primary Exam preparing for on %s (#671)", async (_, close) => {
    const user = userEvent.setup();
    const { onSave, onClose } = renderEdit();

    await user.selectOptions(screen.getByLabelText("Primary Exam preparing for"), "medical");
    await close(user);

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(mockFetch).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("checks the phone on Save Changes as today, under the field, and stays open", async () => {
    const user = userEvent.setup();
    const { onClose } = renderEdit({}, { isPhoneRegistrationStudent: true });

    const phone = screen.getByLabelText("Parents Phone Number");
    await user.clear(phone);
    await user.type(phone, "5876543210");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    expect(
      await screen.findByText("Parents Phone Number must be exactly 10 digits and start with 6-9"),
    ).toBe(phone.nextElementSibling);
    expect(phone).toHaveFocus();
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeDisabled();
    expect(mockFetch).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("stays open when the server refuses the phone, with the reason under it", async () => {
    const user = userEvent.setup();
    const reason = "This phone number is already linked to a Student in this school.";
    mockFetch.mockResolvedValueOnce({
      ok: false,
      json: async () => ({ error: reason, field_errors: { phone: reason } }),
    });
    const { onSave, onClose } = renderEdit({}, { isPhoneRegistrationStudent: true });

    const phone = screen.getByLabelText("Parents Phone Number");
    await user.clear(phone);
    await user.type(phone, "9123456780");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    expect(await screen.findByText(reason)).toBe(phone.nextElementSibling);
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("just closes on Save Changes when nothing is pending", async () => {
    const user = userEvent.setup();
    const { onSave, onClose } = renderEdit();

    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(mockFetch).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("saves the detail still being typed before Save Changes closes", async () => {
    const user = userEvent.setup();
    const { onClose } = renderEdit();

    // Enter submits the form without leaving the field.
    await user.type(screen.getByLabelText("Father Name"), "Suresh{Enter}");

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(sentBodies()).toEqual([{ father_name: "Suresh", program_id: 64 }]);
  });

  it("does not close on Save Changes when a save still under way is refused", async () => {
    const user = userEvent.setup();
    let answer!: (response: unknown) => void;
    mockFetch.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const { onClose } = renderEdit();

    await user.selectOptions(screen.getByLabelText("Board Stream"), "PCB");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    const reason = "Board Stream is not valid";
    answer({ ok: false, json: async () => ({ error: reason, field_errors: { board_stream: reason } }) });

    expect(await screen.findByText(reason)).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("drops an unsaved phone or Grade change on Close, keeping what was already saved", async () => {
    const user = userEvent.setup();
    const { onClose } = renderEdit();
    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();

    const phone = screen.getByLabelText("Parents Phone Number");
    await user.clear(phone);
    await user.type(phone, "9123456780");
    await user.selectOptions(screen.getByLabelText("Grade"), "12");
    await user.type(screen.getByLabelText("Father Name"), "Suresh");
    await user.click(screen.getByRole("button", { name: "Close" }));

    expect(onClose).toHaveBeenCalledTimes(1);
    // Leaving Father Name for the button saved it; phone and Grade never go out.
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    expect(sentBodies()).toEqual([{ father_name: "Suresh", program_id: 64 }]);
  });

  it("saves the detail being typed when Escape closes the form", async () => {
    const user = userEvent.setup();
    const { onClose } = renderEdit();

    await user.type(screen.getByLabelText("Father Name"), "Suresh{Escape}");

    expect(onClose).toHaveBeenCalled();
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    expect(sentBodies()).toEqual([{ father_name: "Suresh", program_id: 64 }]);
  });

  /** Leaves the requests unanswered until the test answers them, oldest first. */
  function holdAnswers() {
    const held: Array<{ resolve: (response: unknown) => void; reject: (error: Error) => void }> = [];
    mockFetch.mockImplementation(
      () => new Promise((resolve, reject) => held.push({ resolve, reject })),
    );
    return {
      accept: () => held.shift()!.resolve({ ok: true, json: async () => ({}) }),
      refuse: (field: string, reason: string) =>
        held.shift()!.resolve({
          ok: false,
          json: async () => ({ error: reason, field_errors: { [field]: reason } }),
        }),
      drop: () => held.shift()!.reject(new TypeError("Failed to fetch")),
    };
  }

  it("locks every field while Save Changes runs, so nothing typed late is sent or lost", async () => {
    const user = userEvent.setup();
    const answers = holdAnswers();
    const { onClose } = renderEdit();
    await user.selectOptions(screen.getByLabelText("Gender"), "Male");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    for (const label of [...REQUIRED_FIELD_LABELS, "Father Name"]) {
      expect(screen.getByLabelText(label)).toBeDisabled();
    }
    const phone = screen.getByLabelText("Parents Phone Number");
    await user.type(phone, "1");
    expect(phone).toHaveValue("9876543210");

    answers.accept();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(sentBodies()).toEqual([{ gender: "Male", program_id: 64 }]);
  });

  it("unlocks the fields and goes to the one the server refused", async () => {
    const user = userEvent.setup();
    const answers = holdAnswers();
    const { onClose } = renderEdit();
    const phone = screen.getByLabelText("Parents Phone Number");
    await user.clear(phone);
    await user.type(phone, "9123456780");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    expect(phone).toBeDisabled();

    answers.refuse("phone", "Already linked to another Student");
    await waitFor(() => expect(phone).toHaveFocus());
    expect(screen.getByLabelText("Father Name")).toBeEnabled();
    expect(onClose).not.toHaveBeenCalled();
  });

  const WAYS_TO_CLOSE: Array<[string, (user: ReturnType<typeof userEvent.setup>) => Promise<void>]> = [
    ["Close", (user) => user.click(screen.getByRole("button", { name: "Close" }))],
    ["the ✕", (user) => user.click(screen.getByRole("button", { name: "Close edit modal" }))],
    ["Escape", (user) => user.keyboard("{Escape}")],
    ["a click outside", (user) => user.click(screen.getByRole("dialog").firstElementChild!)],
  ];

  it.each(WAYS_TO_CLOSE)("waits for a save under way before %s closes the form", async (_way, close) => {
    const user = userEvent.setup();
    const answers = holdAnswers();
    const { onClose } = renderEdit();
    await user.clear(screen.getByLabelText("Student Name"));
    await user.type(screen.getByLabelText("Student Name"), "Asha Rani");

    await close(user);
    expect(screen.getByRole("status")).toHaveTextContent(/^Saving…$/);
    expect(screen.getByLabelText("Father Name")).toBeDisabled();
    // Pressing again does not skip the wait.
    await close(user);
    expect(onClose).not.toHaveBeenCalled();

    answers.accept();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(sentBodies()).toEqual([{ first_name: "Asha Rani", last_name: "", program_id: 64 }]);
  });

  it.each(WAYS_TO_CLOSE)("stays open when a save fails after %s, and closes the next time", async (_way, close) => {
    const user = userEvent.setup();
    const answers = holdAnswers();
    const { onSave, onClose } = renderEdit();
    const name = screen.getByLabelText("Student Name");
    await user.clear(name);
    await user.type(name, "Asha Rani");

    await close(user);
    answers.drop();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(NO_CONNECTION));
    expect(name).toBeEnabled();
    expect(name).toHaveValue("Asha Rani");
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    // Told once, so a School with no connection is not kept in the form.
    mockFetch.mockRejectedValue(new TypeError("Failed to fetch"));
    await close(user);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it.each(WAYS_TO_CLOSE)("stays open when the save fails before %s is even finished", async (_way, close) => {
    const user = userEvent.setup();
    // With no connection the answer comes at once: pressing a button leaves the
    // field, and the save has failed by the time the press is a click.
    mockFetch.mockRejectedValue(new TypeError("Failed to fetch"));
    const { onClose } = renderEdit();
    await user.type(screen.getByLabelText("Father Name"), "Suresh");

    await close(user);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(NO_CONNECTION));
    expect(onClose).not.toHaveBeenCalled();

    await close(user);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it.each(WAYS_TO_CLOSE)("shows a wrong value's error before %s closes over it", async (_way, close) => {
    const user = userEvent.setup();
    const { onClose } = renderEdit({ percentage_in_grade_10_math: null });
    const maths = screen.getByLabelText("Grade 10 % in Maths");
    await user.type(maths, "850");

    await close(user);
    expect(await screen.findByText("Enter a whole number from 0 to 100")).toBe(maths.nextElementSibling);
    await waitFor(() => expect(maths).toHaveFocus());
    expect(onClose).not.toHaveBeenCalled();

    await close(user);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("tells of an earlier failure that the footer was still hiding behind Saving… when Close was pressed", async () => {
    const user = userEvent.setup();
    const answers = holdAnswers();
    const { onSave, onClose } = renderEdit();
    await user.selectOptions(screen.getByLabelText("Gender"), "Male");
    await user.selectOptions(screen.getByLabelText("Board Stream"), "PCB");
    answers.drop();
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("status")).toHaveTextContent(/^Saving…$/);

    await user.click(screen.getByRole("button", { name: "Close" }));
    answers.accept();
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(NO_CONNECTION));
    expect(screen.getByLabelText("Gender")).toHaveValue("Male");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("goes to the field a save is refused for after Close", async () => {
    const user = userEvent.setup();
    const answers = holdAnswers();
    const { onClose } = renderEdit();
    await user.selectOptions(screen.getByLabelText("Board Stream"), "PCB");
    await user.click(screen.getByRole("button", { name: "Close" }));

    answers.refuse("board_stream", "Board Stream is not valid");
    await waitFor(() => expect(screen.getByLabelText("Board Stream")).toHaveFocus());
    expect(screen.getByText("Board Stream is not valid")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes at once over a failure that was already on screen", async () => {
    const user = userEvent.setup();
    mockFetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { onClose } = renderEdit();
    await user.selectOptions(screen.getByLabelText("Gender"), "Male");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(NO_CONNECTION));

    await user.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("stays open when a newer value fails the same way as one already on screen", async () => {
    const user = userEvent.setup();
    mockFetch.mockRejectedValue(new TypeError("Failed to fetch"));
    const { onClose } = renderEdit();
    const father = screen.getByLabelText("Father Name");
    await user.type(father, "Suresh");
    await user.tab();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(NO_CONNECTION));

    await user.type(father, " Rao");
    await user.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(NO_CONNECTION));
    expect(father).toBeEnabled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("stops offering Select… once a dropdown is answered", async () => {
    const user = userEvent.setup();
    renderEdit({ gender: null });
    const offersBlank = (label: string) =>
      within(screen.getByLabelText(label)).queryByRole("option", { name: "Select..." }) !== null;

    for (const label of ["Category", "Yearly / Annual Family Income", "Grade", "Primary Exam preparing for", "Board Stream"]) {
      expect(offersBlank(label)).toBe(false);
    }
    expect(offersBlank("Gender")).toBe(true);
    await user.selectOptions(screen.getByLabelText("Gender"), "Female");
    expect(offersBlank("Gender")).toBe(false);
  });

  it("saves income with the first identifier in Approved mode, on Save Changes, as today", async () => {
    const user = userEvent.setup();
    const { onClose } = renderEdit(
      { annual_family_income: null },
      { isPhoneRegistrationStudent: true, registrationMode: APPROVED_REGISTRATION_MODE },
    );

    // The server refuses income on its own until a PEN or roll number is stored.
    await user.selectOptions(
      screen.getByLabelText("Yearly / Annual Family Income"),
      "Rs. 1,00,000-2,00,000",
    );
    expect(mockFetch).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent(
      /^Press Save Changes to save your other changes\.$/,
    );
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    expect(
      await screen.findAllByText("PEN or Grade 10 Roll no is required for phone-cohort backfill"),
    ).toHaveLength(2);

    await user.type(screen.getByLabelText("PEN"), "01234567890");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(sentBodies()).toEqual([
      {
        annual_family_income: "Rs. 1,00,000-2,00,000",
        pen_number: "01234567890",
        program_id: 64,
      },
    ]);
  });
});

describe("Edit Student under JNV NVS asks CWSN before Category", () => {
  const cwsn = () => screen.getByLabelText<HTMLSelectElement>("Children with Special Needs (CWSN)");
  const category = () => screen.getByLabelText<HTMLSelectElement>("Category");
  const choices = (select: HTMLElement) =>
    within(select).getAllByRole("option").map((option) => option.textContent);

  it.each(["OBC", "PWD-OBC"])(
    "starts CWSN empty and missing when it is blank, with Category %s",
    (category) => {
      renderEdit({ category, physically_handicapped: null });

      expect(cwsn()).toHaveDisplayValue("Select...");
      expect(choices(cwsn())).toEqual(["Select...", "Yes", "No"]);
      expect(fieldsTaggedMissing()).toEqual(["Children with Special Needs (CWSN)"]);
      expect(banner()).toMatch(/^1 required detail is missing: CWSN\./);
    },
  );

  it("locks Category until CWSN is answered, and says why", async () => {
    const user = userEvent.setup();
    renderEdit({ category: "PWD-SC", physically_handicapped: null });
    expect(category()).toBeDisabled();
    expect(category()).toHaveAccessibleDescription("Answer CWSN first.");
    // The stored Category shows without its prefix, locked or not.
    expect(category()).toHaveDisplayValue("SC");

    await user.selectOptions(cwsn(), "No");
    expect(category()).toBeEnabled();
    expect(screen.queryByText("Answer CWSN first.")).not.toBeInTheDocument();
  });

  it.each([
    ["answered Yes", "PWD-EWS", null, "Yes", { category: "Gen-EWS", physically_handicapped: true }],
    ["answered No", "PWD-OBC", null, "No", { category: "OBC", physically_handicapped: false }],
    ["changed to Yes", "Gen-EWS", false, "Yes", { category: "Gen-EWS", physically_handicapped: true }],
    ["changed to No", "PWD-EWS", true, "No", { category: "Gen-EWS", physically_handicapped: false }],
  ])("sends CWSN %s with the Category kept, in one request", async (_, stored, was, answer, pair) => {
    const user = userEvent.setup();
    const { onSave, onClose } = renderEdit({ category: stored, physically_handicapped: was });

    await user.selectOptions(cwsn(), answer);

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(sentBodies()).toEqual([{ ...pair, program_id: 64 }]);
    expect(cwsn()).toHaveDisplayValue(answer);
    expect(banner()).toBe(ALL_FILLED);
    expect(screen.getByRole("status")).toHaveTextContent(/^✓ All changes saved$/);
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each([
    ["Yes", "PWD-OBC", true],
    ["No", "OBC", false],
  ])("sends a Category change with CWSN %s unchanged", async (answer, stored, value) => {
    const user = userEvent.setup();
    const { onSave } = renderEdit({ category: stored, physically_handicapped: value });

    await user.selectOptions(category(), "ST");

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(sentBodies()).toEqual([
      { category: "ST", physically_handicapped: value, program_id: 64 },
    ]);
    expect(cwsn()).toHaveDisplayValue(answer);
  });

  it.each([
    ["PWD-OBC", "Saved as PWD-OBC because CWSN is Yes."],
    ["PWD-General", "Saved as PWD-Gen because CWSN is Yes."],
    // The stored spelling of Gen-EWS with CWSN Yes.
    ["PWD-EWS", "Saved as PWD-EWS because CWSN is Yes."],
  ])("says how Category %s is saved while CWSN is Yes", async (stored, hint) => {
    const user = userEvent.setup();
    renderEdit({ category: stored, physically_handicapped: true });
    expect(category()).toHaveAccessibleDescription(hint);

    await user.selectOptions(cwsn(), "No");
    expect(screen.queryByText(/^Saved as/)).not.toBeInTheDocument();
  });

  const HELD = "Choose a Category from the list to save your CWSN answer with it.";

  it.each([
    ["blank", null, ["Select...", "Gen", "Gen-EWS", "OBC", "SC", "ST"]],
    ["not one of the five", "Minority", ["Minority", "Gen", "Gen-EWS", "OBC", "SC", "ST"]],
  ])("holds the CWSN answer while Category is %s, and sends both with the pick", async (_, stored, offered) => {
    const user = userEvent.setup();
    const { onSave } = renderEdit({ category: stored, physically_handicapped: null });

    await user.selectOptions(cwsn(), "Yes");
    expect(choices(category())).toEqual(offered);
    expect(screen.getByText(HELD)).toBeInTheDocument();
    expect(category()).toHaveAccessibleDescription(expect.stringContaining(HELD));
    // Not saved, so still missing, and the footer must not call it safe to close.
    expect(banner()).toContain("CWSN");
    expect(screen.getByRole("status")).toHaveTextContent(
      /^CWSN is not saved yet: choose a Category\.$/,
    );
    expect(mockFetch).not.toHaveBeenCalled();

    await user.selectOptions(category(), "Gen");
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(sentBodies()).toEqual([
      { category: "Gen", physically_handicapped: true, program_id: 64 },
    ]);
    expect(screen.queryByText(HELD)).not.toBeInTheDocument();
    expect(banner()).toBe(ALL_FILLED);
  });

  it("saves a Grade change on Save Changes but stays open for a held CWSN answer", async () => {
    const user = userEvent.setup();
    const { onSave, onClose } = renderEdit({ category: null, physically_handicapped: null });

    await user.selectOptions(cwsn(), "No");
    await user.selectOptions(screen.getByLabelText("Grade"), "12");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(sentBodies()).toEqual([{ grade: 12, program_id: 64 }]);
    await waitFor(() => expect(category()).toHaveFocus());
    expect(screen.getByText(HELD)).toHaveClass("text-danger");
    expect(screen.getByRole("status")).toHaveTextContent(`Not saved: ${HELD}`);
    expect(onClose).not.toHaveBeenCalled();

    await user.selectOptions(category(), "SC");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(sentBodies()[1]).toEqual({
      category: "SC",
      physically_handicapped: false,
      program_id: 64,
    });
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("has nothing left to hold once CWSN is back to its stored answer", async () => {
    const user = userEvent.setup();
    const { onClose } = renderEdit({ category: "Minority", physically_handicapped: false });

    await user.selectOptions(cwsn(), "Yes");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    expect(await screen.findByText(HELD)).toHaveClass("text-danger");
    await user.selectOptions(cwsn(), "No");

    expect(screen.queryByText(HELD)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("stops offering an empty option for either once it is answered", async () => {
    const user = userEvent.setup();
    renderEdit({ category: null, physically_handicapped: null });

    await user.selectOptions(cwsn(), "No");
    expect(choices(cwsn())).toEqual(["Yes", "No"]);
    await user.selectOptions(category(), "OBC");
    expect(choices(category())).toEqual(["Gen", "Gen-EWS", "OBC", "SC", "ST"]);
  });

  it("shows a refusal of the pair under the field named, until either is changed", async () => {
    const user = userEvent.setup();
    const reason = "Category is not valid";
    mockFetch.mockResolvedValueOnce({
      ok: false,
      json: async () => ({ error: reason, field_errors: { category: reason } }),
    });
    renderEdit({ category: "OBC", physically_handicapped: false });

    await user.selectOptions(cwsn(), "Yes");
    await waitFor(() => expect(category().nextElementSibling).toHaveTextContent(reason));
    // Nothing was saved, so nothing is said to be.
    expect(screen.queryByText(/^Saved as/)).not.toBeInTheDocument();

    // Back to the stored answer: nothing to send, and nothing wrong any more.
    await user.selectOptions(cwsn(), "No");
    expect(screen.queryByText(reason)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeEnabled();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("lets a later save of the pair answer for an earlier one that was refused", async () => {
    const user = userEvent.setup();
    const answers: Array<(response: unknown) => void> = [];
    mockFetch.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    const { onSave } = renderEdit({ category: "OBC", physically_handicapped: false });

    await user.selectOptions(cwsn(), "Yes");
    await user.selectOptions(category(), "SC");
    answers[0]({ ok: false, json: async () => ({ error: "Failed to update student" }) });
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
    answers[1]({ ok: true, json: async () => ({}) });

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(sentBodies()).toEqual([
      { category: "OBC", physically_handicapped: true, program_id: 64 },
      { category: "SC", physically_handicapped: true, program_id: 64 },
    ]);
    expect(screen.getByRole("status")).toHaveTextContent(/^✓ All changes saved$/);
  });
});

describe.each([
  ["Grade 10 % in Maths", "percentage_in_grade_10_math"],
  ["Grade 10 % in Science", "percentage_in_grade_10_science"],
] as const)("Edit Student under JNV NVS asks %s", (label, field) => {
  const input = () => screen.getByLabelText<HTMLInputElement>(label);
  const WRONG = "Enter a whole number from 0 to 100";

  it("takes digits only", async () => {
    const user = userEvent.setup();
    renderEdit({ [field]: null });

    await user.type(input(), "a-b.%e ");
    expect(input()).toHaveValue("");
    await user.type(input(), "x7-2.");
    expect(input()).toHaveValue("72");
  });

  it.each(["0", "64", "100"])("sends %s alone when the field is left, and is no longer missing", async (value) => {
    const user = userEvent.setup();
    const { onSave, onClose } = renderEdit({ [field]: null });
    expect(banner()).toBe(
      `1 required detail is missing: ${label}. Fill it in here; each change saves on its own.`,
    );
    expect(fieldsTaggedMissing()).toEqual([label]);

    await user.type(input(), value);
    expect(mockFetch).not.toHaveBeenCalled();
    await user.tab();

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(sentBodies()).toEqual([{ [field]: value, program_id: 64 }]);
    expect(banner()).toBe(ALL_FILLED);
    expect(fieldsTaggedMissing()).toEqual([]);
    expect(screen.getByRole("status")).toHaveTextContent(/^✓ All changes saved$/);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("drops leading zeros, so 085 is 85", async () => {
    const user = userEvent.setup();
    const { onSave } = renderEdit({ [field]: null });

    await user.type(input(), "085");
    await user.tab();

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(sentBodies()).toEqual([{ [field]: "85", program_id: 64 }]);
    expect(input()).toHaveValue("85");
  });

  it.each(["101", "1000"])("does not send %s: the error shows, Save Changes is blocked, it stays missing", async (value) => {
    const user = userEvent.setup();
    const { onSave } = renderEdit({ [field]: null });

    await user.type(input(), value);
    await user.tab();

    expect(screen.getByText(WRONG)).toBe(input().nextElementSibling);
    expect(screen.getByRole("status")).toHaveTextContent(`Not saved: ${WRONG}`);
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeDisabled();
    expect(banner()).toContain(`missing: ${label}.`);
    expect(fieldsTaggedMissing()).toEqual([label]);
    expect(mockFetch).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();

    await user.clear(input());
    await user.type(input(), "91");
    expect(screen.queryByText(WRONG)).not.toBeInTheDocument();
    await user.tab();
    await waitFor(() => expect(banner()).toBe(ALL_FILLED));
    expect(sentBodies()).toEqual([{ [field]: "91", program_id: 64 }]);
  });

  it("does not close over a wrong value still being typed when Enter is pressed", async () => {
    const user = userEvent.setup();
    const { onClose } = renderEdit({ [field]: null });

    await user.type(input(), "101{Enter}");

    expect(await screen.findByText(WRONG)).toBeInTheDocument();
    expect(input()).toHaveFocus();
    expect(mockFetch).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each(["85.5", "101", "-5", "eighty", "A1"])("shows a stored %j as empty and missing", async (stored) => {
    const user = userEvent.setup();
    renderEdit({ [field]: stored });

    expect(input()).toHaveValue("");
    expect(fieldsTaggedMissing()).toEqual([label]);
    expect(fieldsWithRedBorder()).toEqual([label]);

    // Passing through it is not a change.
    await user.click(input());
    await user.tab();
    expect(mockFetch).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeEnabled();
  });

  it("lets a filled value be changed but not emptied", async () => {
    const user = userEvent.setup();
    const { onSave } = renderEdit({ [field]: "72" });
    expect(input()).toHaveValue("72");

    await user.clear(input());
    await user.tab();
    expect(screen.getByText(`${label} is required`)).toBe(input().nextElementSibling);
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeDisabled();
    expect(banner()).toBe(ALL_FILLED);
    expect(mockFetch).not.toHaveBeenCalled();

    await user.type(input(), "73");
    await user.tab();
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(sentBodies()).toEqual([{ [field]: "73", program_id: 64 }]);
  });

  it("shows a server refusal under the field", async () => {
    const user = userEvent.setup();
    const reason = `${label} must be a whole number from 0 to 100`;
    mockFetch.mockResolvedValueOnce({
      ok: false,
      json: async () => ({ error: reason, field_errors: { [field]: reason } }),
    });
    renderEdit({ [field]: null });

    await user.type(input(), "64");
    await user.tab();

    await waitFor(() => expect(input().nextElementSibling).toHaveTextContent(reason));
    expect(fieldsTaggedMissing()).toEqual([label]);
  });

  it("shows the saved value on the card and takes the detail off its Missing line", async () => {
    const user = userEvent.setup();
    const asha = { ...completeStudent, [field]: "85.5" };
    const table = (student: Student) => (
      <StudentTable students={[student]} grades={grades} isAdmin selectedProgramId={NVS_PROGRAM_ID} />
    );
    const { rerender } = render(table(asha));
    // What the server sends back once the roster is read again.
    mockRefresh.mockImplementation(() => rerender(table({ ...asha, [field]: "64" })));
    expect(screen.getByText(`Missing: ${label}`)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Edit" }));
    await user.type(input(), "64");
    await user.tab();

    await waitFor(() => expect(banner()).toBe(ALL_FILLED));
    expect(screen.queryByText(`Missing: ${label}`)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close" }));
    await user.click(screen.getByRole("button", { name: "Expand" }));
    expect(screen.getByText(label).nextElementSibling).toHaveTextContent(/^64$/);
  });

  it("is not on the physical-centre form", () => {
    renderEdit({ [field]: "72" }, { programId: CENTRE_PROGRAM_ID });

    expect(screen.getByLabelText("G10 board")).toBeInTheDocument();
    expect(screen.queryByText(/Grade 10 %/)).not.toBeInTheDocument();
    expect(document.querySelector(`[name="${field}"]`)).toBeNull();
  });
});

describe("G10 board under JNV NVS is picked from the board list", () => {
  const board = () => screen.getByRole<HTMLInputElement>("combobox", { name: "G10 board" });
  const list = () => screen.queryByRole("listbox", { name: "G10 boards" });
  const offered = () =>
    within(list()!)
      .queryAllByRole("option")
      .map((option) => option.textContent);
  const NO_MATCH = "No board matches. Check the spelling or try the short form.";
  const CISCE = "Council for the Indian School Certificate Examinations (CISCE)";
  const CBSE = "Central Board of Secondary Education (CBSE)";
  const RBSE = "Board of Secondary Education, Rajasthan (RBSE)";

  it("lists every board under three headings, in table order, as its full name and short form", async () => {
    const user = userEvent.setup();
    renderEdit();
    expect(list()).not.toBeInTheDocument();

    await user.click(board());

    const groups = within(list()!).getAllByRole("group");
    const options = groups.map((group) =>
      within(group)
        .getAllByRole("option")
        .map((option) => option.textContent),
    );
    expect(groups.map((group) => document.getElementById(group.getAttribute("aria-labelledby")!)?.textContent)).toEqual([
      "National boards",
      "State boards",
      "Open schooling boards",
    ]);
    expect(options.map((group) => group.length)).toEqual([2, 28, 13]);
    expect(options[0]).toEqual([CBSE, CISCE]);
    expect(options[1].slice(0, 3)).toEqual([
      "Assam State School Education Board (ASSEB)",
      "Bihar School Examination Board (BSEB)",
      "Board of High School and Intermediate Education, Uttar Pradesh (UPMSP)",
    ]);
    expect(options[1].at(-1)).toBe("West Bengal Board of Secondary Education (WBBSE)");
    expect(options[2].slice(8, 11)).toEqual([
      "National Institute of Open Schooling (NIOS)",
      "Punjab Open School",
      "Rajasthan State Open School (RSOS)",
    ]);
    expect(offered()).not.toContain("Others");
  });

  it("narrows the list as a board is typed, and says when none matches", async () => {
    const user = userEvent.setup();
    renderEdit({ g10_board: null });
    expect(board()).toHaveAttribute(
      "placeholder",
      "Type the board's name or short form, e.g. CBSE or Central Board",
    );

    await user.type(board(), "icse");
    expect(offered()).toEqual([CISCE]);
    expect(within(list()!).getByText("National boards")).toBeInTheDocument();
    expect(within(list()!).queryByText("State boards")).not.toBeInTheDocument();
    expect(screen.queryByText(NO_MATCH)).not.toBeInTheDocument();

    await user.type(board(), " xyz");
    expect(offered()).toEqual([]);
    expect(screen.getByText(NO_MATCH)).toBeInTheDocument();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("sends only the board's short form when it is picked, and shows the board", async () => {
    const user = userEvent.setup();
    const { onSave, onClose } = renderEdit({ g10_board: "Others" });

    await user.type(board(), "bser");
    await user.click(screen.getByRole("option", { name: RBSE }));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(sentBodies()).toEqual([{ g10_board: "RBSE", program_id: 64 }]);
    expect(board()).toHaveValue(RBSE);
    expect(list()).not.toBeInTheDocument();
    expect(banner()).toBe(ALL_FILLED);
    expect(onClose).not.toHaveBeenCalled();

    // The stored board again is no change.
    await user.click(board());
    expect(within(list()!).getByRole("option", { selected: true })).toHaveTextContent(RBSE);
    await user.click(screen.getByRole("option", { name: RBSE }));
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("types over the chosen board rather than after it", async () => {
    const user = userEvent.setup();
    renderEdit();

    await user.click(board());
    await user.keyboard("nios");

    expect(board()).toHaveValue("nios");
    expect(offered()).toEqual(["National Institute of Open Schooling (NIOS)"]);
  });

  it("clears only the typed text with the ✕, sends nothing and keeps the saved board", async () => {
    const user = userEvent.setup();
    renderEdit();
    expect(screen.queryByRole("button", { name: "Clear search" })).not.toBeInTheDocument();

    await user.click(board());
    await user.keyboard("rajasthan");
    await user.click(screen.getByRole("button", { name: "Clear search" }));

    expect(board()).toHaveValue(CBSE);
    expect(board()).toHaveFocus();
    expect(offered()).toHaveLength(43);
    expect(screen.queryByRole("button", { name: "Clear search" })).not.toBeInTheDocument();

    await user.tab();
    expect(list()).not.toBeInTheDocument();
    expect(board()).toHaveValue(CBSE);
    expect(banner()).toBe(ALL_FILLED);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("goes back to the saved board when a search is left without a pick", async () => {
    const user = userEvent.setup();
    const { onClose } = renderEdit();

    await user.click(board());
    await user.keyboard("{Backspace}");
    expect(board()).toHaveValue("");
    await user.click(screen.getByLabelText("Father Name"));

    expect(board()).toHaveValue(CBSE);
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([null, "", "Others"])("shows a stored %j as empty and missing", (stored) => {
    renderEdit({ g10_board: stored });

    expect(board()).toHaveValue("");
    expect(board()).toHaveAccessibleDescription("Missing");
    expect(fieldsWithRedBorder()).toEqual(["G10 board"]);
  });

  it("shows a deactivated stored board as chosen, with its name, but does not offer it", async () => {
    const user = userEvent.setup();
    renderEdit(
      { g10_board: "GSEB" },
      {
        g10Boards: G10_BOARD_ROWS.map((row) =>
          row.code === "GSEB" ? { ...row, is_active: false } : row,
        ),
      },
    );

    expect(board()).toHaveValue("Gujarat Secondary and Higher Secondary Education Board (GSEB)");
    expect(banner()).toBe(ALL_FILLED);
    await user.click(board());
    expect(offered()).toHaveLength(42);
    await user.keyboard("gujarat");
    expect(offered()).toEqual(["Gujarat State Open School (GSOS)"]);
  });

  it("shows a stored value that is not on the list as it is stored", () => {
    renderEdit({ g10_board: "RAJASTHAN BOARD" });

    expect(board()).toHaveValue("RAJASTHAN BOARD");
  });

  it.each(["Others", "RBSE"])("does not send a stored %s with another detail", async (stored) => {
    const user = userEvent.setup();
    const { onSave, onClose } = renderEdit({ g10_board: stored });

    await user.selectOptions(screen.getByLabelText("Gender"), "Male");
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    await user.selectOptions(screen.getByLabelText("Grade"), "12");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));

    expect(sentBodies()).toEqual([
      { gender: "Male", program_id: 64 },
      { grade: 12, program_id: 64 },
    ]);
  });

  it.each([
    ["CBSE", CBSE],
    [null, ""],
  ])("shows a refused board's reason under the field and keeps the stored %s", async (stored, shown) => {
    const user = userEvent.setup();
    const reason = "Grade 10 Roll no must be 4 to 10 characters";
    mockFetch.mockResolvedValueOnce({
      ok: false,
      json: async () => ({ error: reason, field_errors: { g10_board: reason } }),
    });
    const { onSave } = renderEdit({ g10_board: stored });

    await user.click(board());
    await user.keyboard("rbse");
    await user.click(screen.getByRole("option", { name: RBSE }));

    const field = screen.getByText("G10 board").closest("div.md\\:col-span-full") as HTMLElement;
    expect(await within(field).findByText(reason)).toBeInTheDocument();
    expect(board()).toBeInvalid();
    expect(board()).toHaveAccessibleDescription(expect.stringContaining(reason));
    expect(screen.getByRole("status")).toHaveTextContent(`Not saved: ${reason}`);
    expect(board()).toHaveValue(shown);
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeDisabled();

    // A new search starts over, so a refusal never locks the rest of the form.
    await user.click(board());
    await user.keyboard("c");
    expect(within(field).queryByText(reason)).not.toBeInTheDocument();
    expect(board()).toBeValid();
    expect(board()).not.toHaveAccessibleDescription(expect.stringContaining(reason));
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeEnabled();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("goes back to the board saved by then when an earlier and a later pick are refused (#668)", async () => {
    const user = userEvent.setup();
    const reason = "Grade 10 Roll no must be up to 8 digits";
    const refused = {
      ok: false,
      json: async () => ({ error: reason, field_errors: { g10_board: reason } }),
    };
    const answers: Array<(response: unknown) => void> = [];
    mockFetch.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    const { onSave, onClose } = renderEdit({ g10_board: "RBSE" });
    const GSEB = "Gujarat Secondary and Higher Secondary Education Board (GSEB)";
    const pick = async (name: string) => {
      await user.click(board());
      await user.click(screen.getByRole("option", { name }));
    };

    await pick(CBSE);
    await pick(GSEB);
    await pick(CBSE);

    await waitFor(() => expect(answers).toHaveLength(1));
    answers[0](refused);
    await waitFor(() => expect(answers).toHaveLength(2));
    // The last pick is still waiting for its own answer, so it stays chosen.
    expect(board()).toHaveValue(CBSE);
    answers[1]({ ok: true, json: async () => ({}) });
    await waitFor(() => expect(answers).toHaveLength(3));
    answers[2](refused);

    const field = screen.getByText("G10 board").closest("div.md\\:col-span-full") as HTMLElement;
    expect(await within(field).findByText(reason)).toBeInTheDocument();
    expect(board()).toHaveValue(GSEB);
    expect(screen.getByRole("status")).toHaveTextContent(`Not saved: ${reason}`);
    expect(onSave).toHaveBeenCalledTimes(1);

    // A new search takes the error away; left without a pick, nothing is pending.
    await user.click(board());
    await user.keyboard("c");
    await user.tab();
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(sentBodies()).toEqual([
      { g10_board: "CBSE", program_id: 64 },
      { g10_board: "GSEB", program_id: 64 },
      { g10_board: "CBSE", program_id: 64 },
    ]);
  });

  it("is used with the keyboard alone", async () => {
    const user = userEvent.setup();
    const { onSave, onClose } = renderEdit({ g10_board: null });
    const active = () =>
      document.getElementById(board().getAttribute("aria-activedescendant") ?? "")?.textContent;

    await user.click(screen.getByLabelText("Board Stream"));
    await user.tab();
    expect(board()).toHaveFocus();
    expect(board()).toHaveAttribute("aria-expanded", "false");

    await user.keyboard("{ArrowDown}");
    expect(board()).toHaveAttribute("aria-expanded", "true");
    expect(active()).toBe(CBSE);
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(active()).toBe("Assam State School Education Board (ASSEB)");
    await user.keyboard("{ArrowUp}");
    expect(active()).toBe(CISCE);

    // Escape leaves the list, not the form.
    await user.keyboard("{Escape}");
    expect(list()).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    // Typing points at the first match, and Enter picks it without submitting.
    await user.keyboard("bihar open");
    expect(active()).toBe("Bihar Board of Open Schooling & Examination (BBOSE)");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(sentBodies()).toEqual([{ g10_board: "BBOSE", program_id: 64 }]);
    expect(board()).toHaveFocus();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("does not submit the form on Enter when no board matches", async () => {
    const user = userEvent.setup();
    const { onClose } = renderEdit();

    await user.click(board());
    await user.keyboard("xyz{Enter}");

    expect(screen.getByText(NO_MATCH)).toBeInTheDocument();
    expect(mockFetch).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("Edit Student over the NVS Enrollment tab", () => {
  it("stays open when a save takes the Student out of the narrowed list", async () => {
    const user = userEvent.setup();
    const asha = { ...completeStudent, gender: null, board_stream: null };
    const bina = {
      ...completeStudent,
      group_user_id: "gu-2",
      user_id: "u-2",
      student_pk_id: "124",
      first_name: "Bina Rao",
      student_id: "9876543211",
      gender: null,
    };
    const tab = (students: Student[]) => (
      <EnrollmentTabContent
        programs={[
          { id: NVS_PROGRAM_ID, label: "JNV NVS", total: 2, byGrade: [], byGender: [], byCategory: [] },
        ]}
        activeStudents={students}
        dropoutStudents={[]}
        canEdit
        canEditStudent
        canAddStudent={false}
        userProgramIds={[NVS_PROGRAM_ID]}
        isAdmin={false}
        grades={grades}
        batches={[]}
        nvsStreams={[]}
        schoolUdise="12345678901"
        schoolCode="JNV001"
      />
    );
    const { rerender } = render(tab([asha, bina]));
    // What the server sends back once the roster is read again.
    mockRefresh.mockImplementation(() => rerender(tab([{ ...asha, gender: "Female" }, bina])));
    const cardOf = (name: string) => screen.queryByRole("heading", { name, level: 3 });

    await user.click(screen.getByRole("button", { name: "2 of 2 students missing Gender" }));
    await user.click(screen.getAllByRole("button", { name: "Edit" })[0]);
    expect(banner()).toMatch(/^2 required details are missing: Gender, Board Stream\./);
    await user.selectOptions(screen.getByLabelText("Gender"), "Female");

    await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1));
    expect(cardOf("Asha Devi")).not.toBeInTheDocument();
    expect(cardOf("Bina Rao")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(banner()).toMatch(/^1 required detail is missing: Board Stream\./);
    expect(screen.getByRole("status")).toHaveTextContent(/^✓ All changes saved$/);

    // Back to the whole list: the card reads as the form does.
    await user.click(screen.getByRole("button", { name: "Close" }));
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(cardOf("Asha Devi")).toBeInTheDocument();
    expect(screen.getByText("Missing: Board Stream")).toBeInTheDocument();
  });

  it("shows a picked G10 board's short form on the card", async () => {
    const user = userEvent.setup();
    const asha = { ...completeStudent, g10_board: null };
    const tab = (student: Student) => (
      <EnrollmentTabContent
        programs={[
          { id: NVS_PROGRAM_ID, label: "JNV NVS", total: 1, byGrade: [], byGender: [], byCategory: [] },
        ]}
        activeStudents={[student]}
        dropoutStudents={[]}
        canEdit
        canEditStudent
        canAddStudent={false}
        userProgramIds={[NVS_PROGRAM_ID]}
        isAdmin={false}
        grades={grades}
        g10Boards={G10_BOARD_ROWS}
        batches={[]}
        nvsStreams={[]}
        schoolUdise="12345678901"
        schoolCode="JNV001"
      />
    );
    const { rerender } = render(tab(asha));
    // What the server sends back once the roster is read again.
    mockRefresh.mockImplementation(() => rerender(tab({ ...asha, g10_board: "KSEAB" })));
    expect(screen.getByText("Missing: G10 board")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Edit" }));
    await user.type(screen.getByRole("combobox", { name: "G10 board" }), "kseeb");
    await user.click(
      screen.getByRole("option", {
        name: "Karnataka School Examination and Assessment Board (KSEAB)",
      }),
    );

    await waitFor(() => expect(banner()).toBe(ALL_FILLED));
    expect(screen.queryByText("Missing: G10 board")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close" }));
    await user.click(screen.getByRole("button", { name: "Expand" }));
    expect(screen.getByText("G10 board").nextElementSibling).toHaveTextContent(/^KSEAB$/);
  });

  it.each([
    ["Yes", true, "PWD-OBC"],
    ["No", false, "OBC"],
  ])("shows CWSN %s on the card once it is saved", async (answer, value, stored) => {
    const user = userEvent.setup();
    const asha = { ...completeStudent, category: "PWD-OBC", physically_handicapped: null };
    const table = (student: Student) => (
      <StudentTable students={[student]} grades={grades} isAdmin selectedProgramId={NVS_PROGRAM_ID} />
    );
    const { rerender } = render(table(asha));
    // What the server sends back once the roster is read again.
    mockRefresh.mockImplementation(() =>
      rerender(table({ ...asha, physically_handicapped: value, category: stored })),
    );
    expect(screen.getByText("Missing: CWSN")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Edit" }));
    expect(banner()).toMatch(/^1 required detail is missing: CWSN\./);
    await user.selectOptions(
      screen.getByLabelText("Children with Special Needs (CWSN)"),
      answer,
    );

    await waitFor(() => expect(banner()).toBe(ALL_FILLED));
    expect(screen.queryByText("Missing: CWSN")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close" }));
    await user.click(screen.getByRole("button", { name: "Expand" }));
    expect(screen.getByText("Children with Special Needs (CWSN)").nextElementSibling).toHaveTextContent(
      new RegExp(`^${answer}$`),
    );
  });
});

describe("Edit Student under a physical-centre Program", () => {
  it("keeps its own field order, CWSN tick box, CBSE / Others and Cancel", async () => {
    const user = userEvent.setup();
    const { onClose } = renderEdit({ g10_board: "RBSE" }, { programId: CENTRE_PROGRAM_ID });

    expect(sectionLabels("Student Details")).toEqual([
      "Student Name",
      "Date of Birth",
      "Gender",
      "Category",
      "Children with Special Needs (CWSN)",
      "Parents Phone Number",
    ]);
    expect(screen.getByRole("checkbox", { name: "Children with Special Needs (CWSN)" })).not.toBeChecked();
    const board = screen.getByLabelText("G10 board");
    expect(within(board).getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Select...",
      "CBSE",
      "Others",
    ]);

    fireEvent.change(board, { target: { value: "CBSE" } });
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("sends nothing until Save Changes, then every change at once, and closes", async () => {
    const user = userEvent.setup();
    const { onSave, onClose } = renderEdit({}, { programId: CENTRE_PROGRAM_ID });

    await user.selectOptions(screen.getByLabelText("Gender"), "Male");
    await user.selectOptions(screen.getByLabelText("Board Stream"), "PCB");
    fireEvent.change(screen.getByLabelText("Date of Birth"), { target: { value: "2009-06-20" } });
    await user.type(screen.getByLabelText("Father Name"), "Suresh");
    await user.tab();
    expect(mockFetch).not.toHaveBeenCalled();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(
      within(screen.getByLabelText("Gender")).getByRole("option", { name: "Select..." }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(sentBodies()).toEqual([
      {
        gender: "Male",
        board_stream: "PCB",
        date_of_birth: "2009-06-20",
        father_name: "Suresh",
        program_id: 1,
      },
    ]);
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("shows no banner, tag or red border, whatever is blank", () => {
    renderEdit(
      { phone: null, category: null, physically_handicapped: null },
      { programId: CENTRE_PROGRAM_ID },
    );

    expect(banner()).toBeNull();
    expect(screen.queryByText("Missing")).not.toBeInTheDocument();
    expect(document.querySelector("form .border-danger")).toBeNull();
  });

  it("still keeps Annual Family Income from a phone-registered Student", () => {
    renderEdit({}, { programId: CENTRE_PROGRAM_ID, isPhoneRegistrationStudent: true });

    expect(screen.queryByLabelText("Yearly / Annual Family Income")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Monthly Family Income")).toBeInTheDocument();
  });
});
