import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import EditStudentModal from "./EditStudentModal";
import StudentTable, { type Grade, type Student } from "./StudentTable";
import { PHONE_REGISTRATION_MODE } from "@/lib/registration-mode";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

// Edit Student under the JNV NVS Program (#645, slice #656): its own form,
// observed through the DOM and the request Save Changes sends.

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
  vi.unstubAllGlobals();
});

function renderEdit(
  overrides: Partial<Student> = {},
  props: { programId?: number; isPhoneRegistrationStudent?: boolean } = {},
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
      {...props}
    />,
  );
  return { onSave, onClose };
}

const ALL_FILLED = "Every required detail is filled.";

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
];

/** Labels of the fields a screen reader hears as "Missing". */
function fieldsTaggedMissing() {
  return REQUIRED_FIELD_LABELS.filter((label) => {
    const id = screen.getByLabelText(label).getAttribute("aria-describedby");
    return id !== null && document.getElementById(id)?.textContent === "Missing";
  });
}

/** Labels of the fields with a red border, on the input or around the tick box. */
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
    ]);
    expect(sectionLabels("Locked Identity")).toEqual([
      "Student ID",
      "PEN",
      "APAAR ID",
      "Grade 10 Roll no",
      "Program",
    ]);
  });

  it("asks a phone-registered Student for Annual Family Income and saves it", async () => {
    const user = userEvent.setup();
    const { onSave, onClose } = renderEdit(
      { annual_family_income: null },
      { isPhoneRegistrationStudent: true },
    );

    await user.selectOptions(
      screen.getByLabelText("Yearly / Annual Family Income"),
      "Rs. 1,00,000-2,00,000",
    );
    expect(mockFetch).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch.mock.calls[0][0]).toBe("/api/student/123");
    expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toEqual({
      annual_family_income: "Rs. 1,00,000-2,00,000",
      program_id: 64,
    });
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

  it("tags every empty Required Detail that has a field, and gives it a red border", () => {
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
    expect(screen.getAllByText("Missing")).toHaveLength(10);
  });

  it("marks only the empty ones: a filled field shows neither", () => {
    renderEdit({ gender: null, category: "PWD-OBC", physically_handicapped: null });

    // A PWD- Category is filled; only the stored CWSN answers CWSN.
    const empty = ["Gender", "Children with Special Needs (CWSN)"];
    expect(fieldsTaggedMissing()).toEqual(empty);
    expect(fieldsWithRedBorder()).toEqual(empty);
  });

  it("keeps the marks until the detail is saved, not while it is being filled", async () => {
    const user = userEvent.setup();
    renderEdit({ gender: null });

    await user.selectOptions(screen.getByLabelText("Gender"), "Female");

    expect(banner()).toMatch(/^1 required detail is missing: Gender\./);
    expect(fieldsTaggedMissing()).toEqual(["Gender"]);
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
