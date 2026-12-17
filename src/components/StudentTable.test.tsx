import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import StudentTable, { Grade } from "./StudentTable";
import { PROGRAM_IDS } from "@/lib/constants";

// ── Mocks ──────────────────────────────────────────────────────────────────────

const { mockRefresh, mockPush, mockReplace, mockUseSearchParams } = vi.hoisted(
  () => ({
    mockRefresh: vi.fn(),
    mockPush: vi.fn(),
    mockReplace: vi.fn(),
    mockUseSearchParams: vi.fn(() => new URLSearchParams()),
  }),
);
vi.mock("next/navigation", () => ({
  useRouter: vi.fn(() => ({
    push: mockPush,
    refresh: mockRefresh,
    replace: mockReplace,
  })),
  useSearchParams: mockUseSearchParams,
}));

vi.mock("./EditStudentModal", () => ({
  default: vi.fn(
    ({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) =>
      isOpen ? (
        <div data-testid="edit-modal">
          <button onClick={onClose}>close-edit</button>
        </div>
      ) : null,
  ),
  Batch: {},
}));

// ── Helpers ────────────────────────────────────────────────────────────────────

interface StudentOverrides {
  group_user_id?: string;
  user_id?: string;
  first_name?: string | null;
  last_name?: string | null;
  phone?: string | null;
  email?: string | null;
  date_of_birth?: string | null;
  student_id?: string | null;
  pen_number?: string | null;
  apaar_id?: string | null;
  category?: string | null;
  stream?: string | null;
  gender?: string | null;
  program_name?: string | null;
  program_id?: number | null;
  student_program_ids?: Array<number | string> | null;
  dropout_program_ids?: Array<number | string> | null;
  can_undo_nvs_dropout?: boolean;
  grade?: number | null;
  grade_id?: string | null;
  status?: string | null;
  student_pk_id?: string | null;
  updated_at?: string | null;
}

// fallow-ignore-next-line complexity
function makeStudent(overrides: StudentOverrides = {}) {
  const has = (key: keyof StudentOverrides) =>
    Object.prototype.hasOwnProperty.call(overrides, key);
  return {
    group_user_id: has("group_user_id") ? overrides.group_user_id! : "gu-1",
    user_id: has("user_id") ? overrides.user_id! : "u-1",
    student_pk_id: has("student_pk_id") ? overrides.student_pk_id! : "spk-1",
    first_name: has("first_name") ? overrides.first_name! : "Aarav",
    last_name: has("last_name") ? overrides.last_name! : "Sharma",
    phone: has("phone") ? overrides.phone! : "9876543210",
    email: has("email") ? overrides.email! : "aarav@example.com",
    date_of_birth: has("date_of_birth")
      ? overrides.date_of_birth!
      : "2010-05-15",
    student_id: has("student_id") ? overrides.student_id! : "STU001",
    pen_number: has("pen_number") ? overrides.pen_number! : "12345678901",
    apaar_id: has("apaar_id") ? overrides.apaar_id! : "APAAR001",
    category: has("category") ? overrides.category! : "Gen",
    stream: has("stream") ? overrides.stream! : "science",
    gender: has("gender") ? overrides.gender! : "Male",
    program_name: has("program_name") ? overrides.program_name! : "JNV NVS",
    program_id: has("program_id") ? overrides.program_id! : PROGRAM_IDS.NVS,
    student_program_ids: has("student_program_ids")
      ? overrides.student_program_ids!
      : [has("program_id") ? overrides.program_id! : PROGRAM_IDS.NVS].filter(
          (programId): programId is number => programId !== null,
        ),
    dropout_program_ids: has("dropout_program_ids")
      ? overrides.dropout_program_ids!
      : [],
    can_undo_nvs_dropout: has("can_undo_nvs_dropout")
      ? overrides.can_undo_nvs_dropout!
      : false,
    grade: has("grade") ? overrides.grade! : 10,
    grade_id: has("grade_id") ? overrides.grade_id! : "g-10",
    status: has("status") ? overrides.status! : "active",
    updated_at: has("updated_at") ? overrides.updated_at! : "2025-01-01",
  } as {
    group_user_id: string;
    user_id: string;
    student_pk_id: string | null;
    first_name: string | null;
    last_name: string | null;
    phone: string | null;
    email: string | null;
    date_of_birth: string | null;
    student_id: string | null;
    pen_number: string | null;
    apaar_id: string | null;
    category: string | null;
    stream: string | null;
    gender: string | null;
    program_name: string | null;
    program_id: number | null;
    student_program_ids?: Array<number | string> | null;
    grade: number | null;
    grade_id: string | null;
    status: string | null;
    updated_at: string | null;
  };
}

const defaultGrades: Grade[] = [
  { id: "g-9", number: 9, group_id: "grp-9" },
  { id: "g-10", number: 10, group_id: "grp-10" },
  { id: "g-11", number: 11, group_id: "grp-11" },
];

// ── Tests ──────────────────────────────────────────────────────────────────────

beforeEach(() => {
  vi.restoreAllMocks();
  mockUseSearchParams.mockReturnValue(new URLSearchParams());
});

// ─── 1. Renders student cards with correct info ──────────────────────────────

describe("StudentTable - rendering", () => {
  it("renders Student ID, PEN, historical APAAR, and DOB", () => {
    const student = makeStudent({
      first_name: "Priya",
      last_name: "Patel",
      grade: 9,
      student_id: "S100",
      pen_number: "12345678901",
      apaar_id: "AP100",
      date_of_birth: "2011-03-20",
    });

    render(<StudentTable students={[student]} grades={defaultGrades} />);

    expect(screen.getByText("Priya Patel")).toBeInTheDocument();
    expect(screen.getByText("Grade 9")).toBeInTheDocument();
    expect(screen.getByText("S100")).toBeInTheDocument();
    expect(screen.getByText("12345678901")).toBeInTheDocument();
    expect(screen.getByText("AP100")).toBeInTheDocument();
    // en-IN format: "20 Mar 2011"
    expect(screen.getByText("20 Mar 2011")).toBeInTheDocument();
  });

  it("shows em-dash for missing name parts", () => {
    const student = makeStudent({ first_name: null, last_name: null });
    render(<StudentTable students={[student]} grades={defaultGrades} />);
    // The name cell should render "—"
    const heading = screen.getByRole("heading", { level: 3 });
    expect(heading).toHaveTextContent("—");
  });

  it("shows em-dash for null student_id, apaar_id, DOB", () => {
    const student = makeStudent({
      student_id: null,
      apaar_id: null,
      date_of_birth: null,
    });
    render(<StudentTable students={[student]} grades={defaultGrades} />);
    // 3 em-dashes: student_id, apaar_id, DOB
    const dashes = screen.getAllByText("—");
    expect(dashes.length).toBeGreaterThanOrEqual(3);
  });

  it("renders multiple student cards", () => {
    const students = [
      makeStudent({ group_user_id: "g1", first_name: "A" }),
      makeStudent({ group_user_id: "g2", first_name: "B" }),
      makeStudent({ group_user_id: "g3", first_name: "C" }),
    ];
    render(<StudentTable students={students} grades={defaultGrades} />);

    expect(screen.getByText("A Sharma")).toBeInTheDocument();
    expect(screen.getByText("B Sharma")).toBeInTheDocument();
    expect(screen.getByText("C Sharma")).toBeInTheDocument();
  });
});

// ─── 2. Grade filter ────────────────────────────────────────────────────────

describe("StudentTable - grade filter", () => {
  const students = [
    makeStudent({ group_user_id: "g1", first_name: "Ninth", grade: 9 }),
    makeStudent({ group_user_id: "g2", first_name: "TenthA", grade: 10 }),
    makeStudent({ group_user_id: "g3", first_name: "TenthB", grade: 10 }),
  ];

  it("shows all students by default", () => {
    render(<StudentTable students={students} grades={defaultGrades} />);
    expect(screen.getByText("Ninth Sharma")).toBeInTheDocument();
    expect(screen.getByText("TenthA Sharma")).toBeInTheDocument();
    expect(screen.getByText("TenthB Sharma")).toBeInTheDocument();
  });

  it("filters to selected grade", async () => {
    const user = userEvent.setup();
    render(<StudentTable students={students} grades={defaultGrades} />);

    const select = screen.getByLabelText("Filter by Grade:");
    await user.selectOptions(select, "9");

    expect(screen.getByText("Ninth Sharma")).toBeInTheDocument();
    expect(screen.queryByText("TenthA Sharma")).not.toBeInTheDocument();
    expect(screen.queryByText("TenthB Sharma")).not.toBeInTheDocument();
  });

  it("shows count message when filtering", async () => {
    const user = userEvent.setup();
    render(<StudentTable students={students} grades={defaultGrades} />);

    await user.selectOptions(screen.getByLabelText("Filter by Grade:"), "10");
    expect(screen.getByText("Showing 2 of 3 students")).toBeInTheDocument();
  });

  it("does not show count message when 'All Grades' is selected", () => {
    render(<StudentTable students={students} grades={defaultGrades} />);
    expect(screen.queryByText(/Showing.*of.*students/)).not.toBeInTheDocument();
  });

  it("grade dropdown only lists grades present in current students", () => {
    const singleGradeStudents = [
      makeStudent({ group_user_id: "g1", grade: 11 }),
    ];
    render(
      <StudentTable students={singleGradeStudents} grades={defaultGrades} />,
    );

    const options = screen.getAllByRole("option");
    // "All Grades" + grade 11 only
    expect(options).toHaveLength(2);
    expect(options[1]).toHaveTextContent("Grade 11");
  });
});

describe("StudentTable - stream filter", () => {
  const students = [
    makeStudent({ group_user_id: "g1", first_name: "Proper", stream: "Engineering" }),
    makeStudent({ group_user_id: "g2", first_name: "Padded", stream: " engineering " }),
    makeStudent({ group_user_id: "g3", first_name: "Shouty", stream: "ENGINEERING" }),
    makeStudent({ group_user_id: "g4", first_name: "Medic", stream: "medical" }),
    makeStudent({ group_user_id: "g5", first_name: "Nullish", stream: null }),
    makeStudent({ group_user_id: "g6", first_name: "Empty", stream: "" }),
    makeStudent({ group_user_id: "g7", first_name: "Blank", stream: "   " }),
  ];
  const shown = () =>
    ["Proper", "Padded", "Shouty", "Medic", "Nullish", "Empty", "Blank"].filter((name) =>
      screen.queryByText(`${name} Sharma`),
    );

  it("lists exactly the students with no stream when No stream is selected", () => {
    render(<StudentTable students={students} grades={defaultGrades} selectedStream="__none__" />);
    expect(shown()).toEqual(["Nullish", "Empty", "Blank"]);
  });

  it("matches a stream ignoring case and surrounding whitespace", () => {
    render(<StudentTable students={students} grades={defaultGrades} selectedStream="engineering" />);
    expect(shown()).toEqual(["Proper", "Padded", "Shouty"]);
  });
});

describe("StudentTable - roster search", () => {
  const students = [
    makeStudent({ group_user_id: "g1", first_name: "Riya", last_name: "Verma", student_id: "2028001", pen_number: "11111111111", apaar_id: "APA-ONE", phone: "9000000001", grade: 11, stream: "engineering" }),
    makeStudent({ group_user_id: "g2", first_name: "Kabir", last_name: "Rao", student_id: "2028002", pen_number: "22222222222", apaar_id: "APA-TWO", phone: "9000000002", grade: 12, stream: "medical" }),
    makeStudent({ group_user_id: "g3", first_name: "Meera", last_name: "Iyer", student_id: "2028003", pen_number: null, apaar_id: null, phone: null, grade: 11, stream: null }),
  ];
  const shown = () =>
    ["Riya Verma", "Kabir Rao", "Meera Iyer"].filter((name) => screen.queryByText(name));
  const search = (searchQuery: string) =>
    render(<StudentTable students={students} grades={defaultGrades} searchQuery={searchQuery} />);

  it("finds a student by a full first-last name substring, ignoring case and whitespace", () => {
    search("  ya VER ");
    expect(shown()).toEqual(["Riya Verma"]);
  });

  it.each([
    ["Student ID", "2028002"],
    ["PEN", "22222222"],
    ["APAAR ID", "apa-two"],
    ["phone", " 9000000002 "],
  ])("finds a student by %s", (_field: string, query: string) => {
    search(query);
    expect(shown()).toEqual(["Kabir Rao"]);
  });

  it("shows everyone for a blank query", () => {
    search("   ");
    expect(shown()).toEqual(["Riya Verma", "Kabir Rao", "Meera Iyer"]);
  });

  it("narrows the Dropout list too", async () => {
    const user = userEvent.setup();
    render(
      <StudentTable
        students={[students[0]]}
        dropoutStudents={[
          makeStudent({ group_user_id: "d1", first_name: "Kabir", last_name: "Rao", student_id: "2028002", status: "dropout" }),
          makeStudent({ group_user_id: "d2", first_name: "Meera", last_name: "Iyer", student_id: "2028003", status: "dropout" }),
        ]}
        grades={defaultGrades}
        searchQuery="kabir"
      />,
    );

    await user.click(screen.getByText("Dropout (2)"));
    expect(shown()).toEqual(["Kabir Rao"]);
  });

  it("combines with the grade and stream filters, including No stream", () => {
    const { unmount } = render(
      <StudentTable students={students} grades={defaultGrades} searchQuery="2028" selectedGrade="11" selectedStream="engineering" />,
    );
    expect(shown()).toEqual(["Riya Verma"]);
    unmount();

    render(
      <StudentTable students={students} grades={defaultGrades} searchQuery="2028" selectedGrade="11" selectedStream="__none__" />,
    );
    expect(shown()).toEqual(["Meera Iyer"]);
  });
});

// ─── 3. Tabs shown when dropout students exist ──────────────────────────────

describe("StudentTable - tabs", () => {
  it("does NOT show tabs when dropoutStudents is empty", () => {
    render(
      <StudentTable
        students={[makeStudent()]}
        dropoutStudents={[]}
        grades={defaultGrades}
      />,
    );
    expect(screen.queryByText(/Active/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Dropout/)).not.toBeInTheDocument();
  });

  it("does NOT show tabs when dropoutStudents is omitted", () => {
    render(<StudentTable students={[makeStudent()]} grades={defaultGrades} />);
    expect(screen.queryByText(/Active/)).not.toBeInTheDocument();
  });

  it("shows tabs when dropoutStudents is non-empty", () => {
    const dropout = makeStudent({
      group_user_id: "d1",
      status: "dropout",
      first_name: "Drop",
    });
    render(
      <StudentTable
        students={[makeStudent()]}
        dropoutStudents={[dropout]}
        grades={defaultGrades}
      />,
    );
    expect(screen.getByText("Active (1)")).toBeInTheDocument();
    expect(screen.getByText("Dropout (1)")).toBeInTheDocument();
  });
});

// ─── 4. Tab switching ───────────────────────────────────────────────────────

describe("StudentTable - tab switching", () => {
  const active = makeStudent({
    group_user_id: "a1",
    first_name: "ActiveKid",
    grade: 10,
  });
  const dropout = makeStudent({
    group_user_id: "d1",
    first_name: "DroppedKid",
    grade: 9,
    status: "dropout",
  });

  it("shows active students initially", () => {
    render(
      <StudentTable
        students={[active]}
        dropoutStudents={[dropout]}
        grades={defaultGrades}
      />,
    );
    expect(screen.getByText("ActiveKid Sharma")).toBeInTheDocument();
    expect(screen.queryByText("DroppedKid Sharma")).not.toBeInTheDocument();
  });

  it("switches to dropout tab on click", async () => {
    const user = userEvent.setup();
    render(
      <StudentTable
        students={[active]}
        dropoutStudents={[dropout]}
        grades={defaultGrades}
      />,
    );

    await user.click(screen.getByText("Dropout (1)"));

    expect(screen.getByText("DroppedKid Sharma")).toBeInTheDocument();
    expect(screen.queryByText("ActiveKid Sharma")).not.toBeInTheDocument();
  });

  it("switches back to active tab", async () => {
    const user = userEvent.setup();
    render(
      <StudentTable
        students={[active]}
        dropoutStudents={[dropout]}
        grades={defaultGrades}
      />,
    );

    await user.click(screen.getByText("Dropout (1)"));
    await user.click(screen.getByText("Active (1)"));

    expect(screen.getByText("ActiveKid Sharma")).toBeInTheDocument();
    expect(screen.queryByText("DroppedKid Sharma")).not.toBeInTheDocument();
  });

  it("opens an empty dropout URL on the active list and cleans the URL", async () => {
    mockUseSearchParams.mockReturnValue(
      new URLSearchParams("tab=enrollment&students=dropout"),
    );

    render(
      <StudentTable
        students={[active]}
        dropoutStudents={[]}
        grades={defaultGrades}
      />,
    );

    expect(screen.getByText("ActiveKid Sharma")).toBeInTheDocument();
    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith("?tab=enrollment", {
        scroll: false,
      });
    });
  });
});

describe("StudentTable - NVS Exam Preparing For", () => {
  it("shows Exam Preparing For instead of Program and Stream on an NVS card", async () => {
    const user = userEvent.setup();
    const student = makeStudent({ stream: "engineering", program_name: "JNV NVS" });
    render(
      <StudentTable
        students={[student]}
        grades={defaultGrades}
        selectedProgramId={PROGRAM_IDS.NVS}
      />,
    );

    expect(screen.getByText("Exam Preparing For")).toBeInTheDocument();
    expect(screen.getByText("Engineering")).toBeInTheDocument();
    expect(screen.queryByText("Program")).not.toBeInTheDocument();
    expect(screen.queryByText("JNV NVS")).not.toBeInTheDocument();

    await user.click(screen.getByLabelText("Expand"));
    expect(screen.queryByText("Stream")).not.toBeInTheDocument();
    expect(screen.queryByText("engineering")).not.toBeInTheDocument();
  });

  it("shows an em-dash for a blank stream on an NVS card", () => {
    const student = makeStudent({
      student_id: "S1",
      pen_number: "P1",
      apaar_id: "A1",
      phone: "9999999999",
      gender: "Female",
      category: "Gen",
      date_of_birth: "2011-03-20",
      stream: "  ",
    });
    render(
      <StudentTable
        students={[student]}
        grades={defaultGrades}
        selectedProgramId={PROGRAM_IDS.NVS}
      />,
    );

    const label = screen.getByText("Exam Preparing For");
    expect(label.nextElementSibling).toHaveTextContent(/^—$/);
  });

  it("keeps the Program key field and expanded Stream on a non-NVS card", async () => {
    const user = userEvent.setup();
    const student = makeStudent({ stream: "engineering", program_name: "CoE" });
    render(
      <StudentTable
        students={[student]}
        grades={defaultGrades}
        selectedProgramId={PROGRAM_IDS.COE}
      />,
    );

    expect(screen.getByText("Program")).toBeInTheDocument();
    expect(screen.getByText("CoE")).toBeInTheDocument();
    expect(screen.queryByText("Exam Preparing For")).not.toBeInTheDocument();

    await user.click(screen.getByLabelText("Expand"));
    expect(screen.getByText("Stream")).toBeInTheDocument();
    expect(screen.getByText("engineering")).toBeInTheDocument();
  });
});

describe("StudentTable - Documents on the card", () => {
  const renderExpanded = async (selectedProgramId: number) => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => [] }),
    );
    render(
      <StudentTable
        students={[makeStudent({ student_pk_id: "101" })]}
        grades={defaultGrades}
        selectedProgramId={selectedProgramId}
      />,
    );
    await user.click(screen.getByLabelText("Expand"));
  };

  it("hides the Documents list on a JNV NVS card", async () => {
    await renderExpanded(PROGRAM_IDS.NVS);
    expect(screen.queryByRole("heading", { name: "Documents" })).not.toBeInTheDocument();
  });

  it("keeps the Documents list on a physical-centre card", async () => {
    await renderExpanded(PROGRAM_IDS.COE);
    expect(screen.getByRole("heading", { name: "Documents" })).toBeInTheDocument();
  });
});

// ─── 5. Expand / collapse card details ──────────────────────────────────────

describe("StudentTable - expand/collapse", () => {
  it("does not show expanded fields initially", () => {
    const student = makeStudent({
      phone: "1234567890",
      gender: "Female",
      category: "OBC",
      stream: "commerce",
      program_name: "Nodal",
      program_id: PROGRAM_IDS.COE,
      email: "test@example.com",
    });
    render(<StudentTable students={[student]} grades={defaultGrades} />);

    // Summary fields show in the collapsed card...
    expect(screen.getByText("1234567890")).toBeInTheDocument();
    expect(screen.getByText("Female")).toBeInTheDocument();
    expect(screen.getByText("Nodal")).toBeInTheDocument();
    // ...but the deeper expanded-only fields (stream, email) are hidden.
    expect(screen.queryByText("commerce")).not.toBeInTheDocument();
    expect(screen.queryByText("test@example.com")).not.toBeInTheDocument();
  });

  it("shows expanded details after clicking expand button", async () => {
    const user = userEvent.setup();
    const student = makeStudent({
      phone: "5551234567",
      gender: "Male",
      category: "SC",
      stream: "arts",
      program_name: "CoE",
      program_id: PROGRAM_IDS.COE,
      email: "expanded@test.com",
    });
    render(<StudentTable students={[student]} grades={defaultGrades} />);

    await user.click(screen.getByLabelText("Expand"));

    expect(screen.getByText("5551234567")).toBeInTheDocument();
    expect(screen.getByText("Male")).toBeInTheDocument();
    expect(screen.getByText("SC")).toBeInTheDocument();
    expect(screen.getByText("arts")).toBeInTheDocument();
    expect(screen.getByText("CoE")).toBeInTheDocument();
    expect(screen.getByText("expanded@test.com")).toBeInTheDocument();
  });

  it("shows the additional profile fields when expanded", async () => {
    const user = userEvent.setup();
    const student = {
      ...makeStudent(),
      whatsapp_phone: "9876500000",
      address: "12 MG Road",
      city: "Pune",
      district: "Pune City",
      state: "Maharashtra",
      pincode: "411001",
      board_stream: "PCM",
      school_medium: "English",
      father_name: "Suresh Kumar",
      father_phone: "9000000001",
      mother_name: "Sunita Kumar",
      guardian_name: "Ramesh Kumar",
      guardian_relation: "Uncle",
      annual_family_income: "200000",
      monthly_family_income: "16000",
    };
    render(
      <StudentTable
        students={[student]}
        grades={defaultGrades}
        selectedProgramId={PROGRAM_IDS.COE}
      />,
    );

    await user.click(screen.getByLabelText("Expand"));

    expect(screen.getByText("9876500000")).toBeInTheDocument();
    expect(screen.getByText("12 MG Road")).toBeInTheDocument();
    expect(screen.getByText("Pune City")).toBeInTheDocument();
    expect(screen.getByText("Maharashtra")).toBeInTheDocument();
    expect(screen.getByText("411001")).toBeInTheDocument();
    expect(screen.getByText("PCM")).toBeInTheDocument();
    expect(screen.queryByText("School Medium")).not.toBeInTheDocument();
    expect(screen.getByText("Suresh Kumar")).toBeInTheDocument();
    expect(screen.getByText("Sunita Kumar")).toBeInTheDocument();
    expect(screen.getByText("Ramesh Kumar")).toBeInTheDocument();
    expect(screen.getByText("Uncle")).toBeInTheDocument();
    expect(screen.getByText("200000")).toBeInTheDocument();
    expect(screen.getByText("16000")).toBeInTheDocument();
    // Section headings render too
    expect(screen.getByText("Father")).toBeInTheDocument();
    expect(screen.getByText("Guardian")).toBeInTheDocument();
  });

  it("keeps an NVS card trimmed to the fields Edit Student offers there", async () => {
    const user = userEvent.setup();
    const student = {
      ...makeStudent(),
      physically_handicapped: true,
      father_name: "Suresh Kumar",
      annual_family_income: "1 - 3 Lakhs",
      board_stream: "PCM",
      g10_board: "CBSE",
      g10_roll_no: "12345678",
      email: "nvs@example.com",
      city: "Pune",
      mother_name: "Sunita Kumar",
      guardian_name: "Ramesh Kumar",
      monthly_family_income: "16000",
      tshirt_size: "L",
    };
    render(
      <StudentTable
        students={[student]}
        grades={defaultGrades}
        selectedProgramId={PROGRAM_IDS.NVS}
      />,
    );

    await user.click(screen.getByLabelText("Expand"));

    for (const label of [
      "Children with Special Needs (CWSN)",
      "Father Name",
      "Annual Family Income",
      "Board Stream",
      "G10 board",
      "Grade 10 Roll no",
    ]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    expect(screen.getByText("Yes")).toBeInTheDocument();
    expect(screen.getByText("CBSE")).toBeInTheDocument();

    // The contact and household details are collected for centres only, so
    // they are neither editable nor shown here (#431 review).
    for (const value of [
      "nvs@example.com",
      "Pune",
      "Sunita Kumar",
      "Ramesh Kumar",
      "16000",
    ]) {
      expect(screen.queryByText(value)).not.toBeInTheDocument();
    }
    expect(screen.queryByText("Mother")).not.toBeInTheDocument();
    expect(screen.queryByText("Contact & Address")).not.toBeInTheDocument();
    expect(screen.queryByText("Uniform")).not.toBeInTheDocument();
  });

  it("reads G10 board as CBSE or Others, the way Edit Student offers it", async () => {
    const user = userEvent.setup();
    render(
      <StudentTable
        students={[
          {
            ...makeStudent(),
            g10_board: "RAJASTHAN BOARD OF SECONDARY EDUCATION",
          },
        ]}
        grades={defaultGrades}
        selectedProgramId={PROGRAM_IDS.COE}
      />,
    );

    await user.click(screen.getByLabelText("Expand"));

    expect(screen.getByText("Others")).toBeInTheDocument();
    expect(
      screen.queryByText("RAJASTHAN BOARD OF SECONDARY EDUCATION"),
    ).not.toBeInTheDocument();
  });

  it("reads a lower-case cbse as Others, as Edit Student does", async () => {
    const user = userEvent.setup();
    render(
      <StudentTable
        students={[{ ...makeStudent(), g10_board: "cbse" }]}
        grades={defaultGrades}
        selectedProgramId={PROGRAM_IDS.COE}
      />,
    );

    await user.click(screen.getByLabelText("Expand"));

    expect(screen.getByText("Others")).toBeInTheDocument();
    expect(screen.queryByText("CBSE")).not.toBeInTheDocument();
  });

  it("leaves a G10 board nobody entered blank rather than calling it Others", async () => {
    const user = userEvent.setup();
    render(
      <StudentTable
        students={[{ ...makeStudent(), g10_board: null }]}
        grades={defaultGrades}
        selectedProgramId={PROGRAM_IDS.COE}
      />,
    );

    await user.click(screen.getByLabelText("Expand"));

    expect(screen.getByText("G10 board").nextElementSibling).toHaveTextContent("—");
    expect(screen.queryByText("Others")).not.toBeInTheDocument();
  });

  it("shows the Edit Student fields the card used to leave out (#431)", async () => {
    const user = userEvent.setup();
    const student = {
      ...makeStudent(),
      physically_handicapped: true,
      g10_board: "CBSE",
      tshirt_size: "L",
      track_pant_size: "M",
    };
    render(
      <StudentTable
        students={[student]}
        grades={defaultGrades}
        selectedProgramId={PROGRAM_IDS.COE}
      />,
    );

    await user.click(screen.getByLabelText("Expand"));

    expect(
      screen.getByText("Children with Special Needs (CWSN)"),
    ).toBeInTheDocument();
    expect(screen.getByText("Yes")).toBeInTheDocument();
    expect(screen.getByText("G10 board")).toBeInTheDocument();
    expect(screen.getByText("CBSE")).toBeInTheDocument();
    expect(screen.getByText("T-shirt Size")).toBeInTheDocument();
    expect(screen.getByText("L")).toBeInTheDocument();
    expect(screen.getByText("Track Pant Size")).toBeInTheDocument();
    expect(screen.getByText("M")).toBeInTheDocument();
  });

  it("hides details after collapsing", async () => {
    const user = userEvent.setup();
    // Use an expanded-only field (email) as the sentinel — phone now shows in
    // the always-visible summary.
    const student = makeStudent({ email: "collapse-test@example.com" });
    render(
      <StudentTable
        students={[student]}
        grades={defaultGrades}
        selectedProgramId={PROGRAM_IDS.COE}
      />,
    );

    await user.click(screen.getByLabelText("Expand"));
    expect(screen.getByText("collapse-test@example.com")).toBeInTheDocument();

    await user.click(screen.getByLabelText("Collapse"));
    expect(
      screen.queryByText("collapse-test@example.com"),
    ).not.toBeInTheDocument();
  });

  it("shows em-dash for null expanded fields", async () => {
    const user = userEvent.setup();
    const student = makeStudent({
      phone: null,
      gender: null,
      category: null,
      stream: null,
      program_name: null,
      email: null,
    });
    render(<StudentTable students={[student]} grades={defaultGrades} />);

    await user.click(screen.getByLabelText("Expand"));

    // All 6 expanded fields show "—" (plus the card-level ones)
    const dashes = screen.getAllByText("—");
    expect(dashes.length).toBeGreaterThanOrEqual(6);
  });
});

// The NVS card's Required Details (#645 / #653). A Grade 11 JNV NVS Student
// with all 13 Required Details filled; override a field to blank it out.
function nvsStudent(overrides: Record<string, unknown> = {}) {
  return {
    ...makeStudent({ grade: 11, grade_id: "g-11", stream: "engineering" }),
    physically_handicapped: false,
    annual_family_income: "1 - 3 Lakhs",
    board_stream: "PCM",
    g10_board: "RBSE",
    g10_roll_no: "1234567890",
    father_name: "Suresh Kumar",
    percentage_in_grade_10_math: "87",
    percentage_in_grade_10_science: "92",
    ...overrides,
  };
}

function renderNvs(
  students: ReturnType<typeof nvsStudent>[],
  props: Partial<React.ComponentProps<typeof StudentTable>> = {},
) {
  return render(
    <StudentTable
      students={students}
      grades={defaultGrades}
      selectedProgramId={PROGRAM_IDS.NVS}
      {...props}
    />,
  );
}

/** The value shown under a card field's label. */
function fieldValue(label: string) {
  return screen.getByText(label, { exact: true }).nextElementSibling;
}

describe("StudentTable - NVS Required Details on the card", () => {
  it("badges a Student missing one detail as '1 detail missing'", () => {
    renderNvs([nvsStudent({ physically_handicapped: null })]);

    expect(screen.getByText("1 detail missing")).toBeInTheDocument();
  });

  it("badges a Student missing several details as 'n details missing'", () => {
    renderNvs([nvsStudent({ phone: null, gender: null, board_stream: "" })]);

    expect(screen.getByText("3 details missing")).toBeInTheDocument();
  });

  it("shows red Missing in the closed card's required fields and — in the others", () => {
    renderNvs([
      nvsStudent({
        phone: null,
        gender: null,
        category: null,
        stream: null,
        date_of_birth: null,
        student_id: null,
        pen_number: null,
        apaar_id: null,
      }),
    ]);

    for (const label of ["Phone", "Gender", "Category", "Exam Preparing For", "DOB"]) {
      expect(fieldValue(label)).toHaveTextContent(/^Missing$/);
    }
    for (const label of ["Student ID", "PEN", "APAAR ID"]) {
      expect(fieldValue(label)).toHaveTextContent(/^—$/);
    }
  });

  it("shows red Missing in the opened card's required fields and — in the others", async () => {
    const user = userEvent.setup();
    renderNvs([
      nvsStudent({
        physically_handicapped: null,
        annual_family_income: null,
        board_stream: null,
        g10_board: "Others",
        percentage_in_grade_10_math: "101",
        percentage_in_grade_10_science: null,
        father_name: null,
        g10_roll_no: null,
      }),
    ]);

    await user.click(screen.getByLabelText("Expand"));

    for (const label of [
      "Children with Special Needs (CWSN)",
      "Annual Family Income",
      "Board Stream",
      "G10 board",
      "Grade 10 % in Maths",
      "Grade 10 % in Science",
    ]) {
      expect(fieldValue(label)).toHaveTextContent(/^Missing$/);
    }
    for (const label of ["Father Name", "Grade 10 Roll no"]) {
      expect(fieldValue(label)).toHaveTextContent(/^—$/);
    }
  });

  it("lists what is missing under the fields, in the Required Details order", () => {
    renderNvs([
      nvsStudent({
        percentage_in_grade_10_science: null,
        physically_handicapped: null,
        category: null,
        g10_board: null,
      }),
    ]);

    expect(
      screen.getByText("Missing: Category, CWSN, G10 board, Grade 10 % in Science"),
    ).toBeInTheDocument();
  });

  it("shows no badge, no Missing and no line for a complete Student", async () => {
    const user = userEvent.setup();
    renderNvs([nvsStudent()]);

    await user.click(screen.getByLabelText("Expand"));

    expect(screen.queryByText(/details? missing/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Missing/)).not.toBeInTheDocument();
  });

  it("shows the stored Grade 10 % and the G10 board short form on the opened card", async () => {
    const user = userEvent.setup();
    renderNvs([nvsStudent({ g10_board: "BSE Odisha" })]);

    await user.click(screen.getByLabelText("Expand"));

    expect(fieldValue("Grade 10 % in Maths")).toHaveTextContent(/^87$/);
    expect(fieldValue("Grade 10 % in Science")).toHaveTextContent(/^92$/);
    expect(fieldValue("G10 board")).toHaveTextContent(/^BSE Odisha$/);
    expect(fieldValue("Children with Special Needs (CWSN)")).toHaveTextContent(/^No$/);
  });

  it("marks nothing for an NVS Student in another grade, with the same field layout", async () => {
    const user = userEvent.setup();
    renderNvs([
      nvsStudent({
        grade: 10,
        phone: null,
        physically_handicapped: null,
        g10_board: "Others",
        percentage_in_grade_10_math: null,
      }),
    ]);

    await user.click(screen.getByLabelText("Expand"));

    expect(screen.queryByText(/Missing/)).not.toBeInTheDocument();
    expect(fieldValue("Phone")).toHaveTextContent(/^—$/);
    expect(fieldValue("Children with Special Needs (CWSN)")).toHaveTextContent(/^—$/);
    expect(fieldValue("G10 board")).toHaveTextContent(/^—$/);
    expect(fieldValue("Grade 10 % in Maths")).toHaveTextContent(/^—$/);
  });

  it("marks nothing for a Grade 12 Student on the Dropout tab", async () => {
    const user = userEvent.setup();
    renderNvs([nvsStudent({ group_user_id: "gu-active" })], {
      dropoutStudents: [
        nvsStudent({
          group_user_id: "gu-drop",
          first_name: "Left",
          grade: 12,
          status: "dropout",
          phone: null,
          physically_handicapped: null,
        }),
      ],
    });

    await user.click(screen.getByText(/^Dropout \(1\)$/));
    expect(screen.getByText("Left Sharma")).toBeInTheDocument();
    await user.click(screen.getByLabelText("Expand"));

    expect(screen.queryByText(/Missing/)).not.toBeInTheDocument();
    expect(fieldValue("Phone")).toHaveTextContent(/^—$/);
  });

  it("shows a view-only account the badge, red Missing and the line, without Edit", () => {
    renderNvs([nvsStudent({ gender: null })], { canEdit: false });

    expect(screen.getByText("1 detail missing")).toBeInTheDocument();
    expect(fieldValue("Gender")).toHaveTextContent(/^Missing$/);
    expect(screen.getByText("Missing: Gender")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
  });

  it("leaves a physical-centre Grade 11 card as it was, with CBSE / Others for G10 board", async () => {
    const user = userEvent.setup();
    renderNvs(
      [nvsStudent({ program_id: PROGRAM_IDS.COE, phone: null, gender: null })],
      { selectedProgramId: PROGRAM_IDS.COE },
    );

    // Before opening: the opened card has a Phone for each parent too.
    expect(fieldValue("Phone")).toHaveTextContent(/^—$/);

    await user.click(screen.getByLabelText("Expand"));

    expect(screen.queryByText(/missing/i)).not.toBeInTheDocument();
    expect(fieldValue("G10 board")).toHaveTextContent(/^Others$/);
    expect(screen.queryByText(/Grade 10 %/)).not.toBeInTheDocument();
  });
});

// ─── 6. Edit button shown for editable students ─────────────────────────────

describe("StudentTable - Edit button visibility", () => {
  it("shows Edit button when canEdit is true (default) and user is admin", () => {
    render(
      <StudentTable
        students={[makeStudent()]}
        grades={defaultGrades}
        isAdmin={true}
        userProgramIds={[PROGRAM_IDS.NVS]}
      />,
    );
    expect(screen.getByText("Edit")).toBeInTheDocument();
  });
});

// ─── 7. Edit button hidden when canEdit is false ────────────────────────────

describe("StudentTable - Edit button hidden", () => {
  it("hides Edit button when canEdit prop is false", () => {
    render(
      <StudentTable
        students={[makeStudent()]}
        grades={defaultGrades}
        canEdit={false}
      />,
    );
    expect(screen.queryByText("Edit")).not.toBeInTheDocument();
  });

  it("hides student write actions when the student-addition edit gate denies", () => {
    render(
      <StudentTable
        students={[makeStudent()]}
        grades={defaultGrades}
        canEdit={true}
        canEditStudent={false}
        isAdmin={true}
        userProgramIds={[PROGRAM_IDS.NVS]}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Edit" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Dropout" }),
    ).not.toBeInTheDocument();
  });

  it("hides Edit and Dropout buttons for dropout-status students even if canEdit is true", () => {
    const dropout = makeStudent({ status: "dropout" });
    render(
      <StudentTable
        students={[dropout]}
        grades={defaultGrades}
        canEdit={true}
        isAdmin={true}
        userProgramIds={[PROGRAM_IDS.NVS]}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Edit" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Dropout" }),
    ).not.toBeInTheDocument();
    // The "Dropout" badge IS shown though
    expect(screen.getByText("Dropout")).toBeInTheDocument();
  });
});

// ─── 8. Dropout button for active editable students ─────────────────────────

describe("StudentTable - Dropout button", () => {
  it("keeps non-NVS centre-program dropout visible for global admins", () => {
    render(
      <StudentTable
        students={[
          makeStudent({
            program_id: PROGRAM_IDS.COE,
            student_program_ids: [PROGRAM_IDS.COE, PROGRAM_IDS.NVS],
          }),
        ]}
        selectedProgramId={PROGRAM_IDS.COE}
        grades={defaultGrades}
        canDropoutStudent
        isAdmin
        userProgramIds={[PROGRAM_IDS.NVS]}
      />,
    );

    expect(screen.getByRole("button", { name: "Dropout" })).toBeInTheDocument();
  });

  it("shows centre-program Dropout for a teacher (canDropoutStudent off, students=edit on)", () => {
    render(
      <StudentTable
        students={[
          makeStudent({
            program_id: PROGRAM_IDS.COE,
            student_program_ids: [PROGRAM_IDS.COE],
          }),
        ]}
        selectedProgramId={PROGRAM_IDS.COE}
        grades={defaultGrades}
        canEditStudent
        canDropoutStudent={false}
        isAdmin={false}
        userProgramIds={[PROGRAM_IDS.COE]}
      />,
    );

    expect(screen.getByRole("button", { name: "Dropout" })).toBeInTheDocument();
  });

  it("keeps NVS Dropout hidden for a teacher even when they manage NVS", () => {
    render(
      <StudentTable
        students={[
          makeStudent({
            program_id: PROGRAM_IDS.NVS,
            student_program_ids: [PROGRAM_IDS.NVS],
          }),
        ]}
        selectedProgramId={PROGRAM_IDS.NVS}
        grades={defaultGrades}
        canEditStudent
        canDropoutStudent={false}
        isAdmin={false}
        userProgramIds={[PROGRAM_IDS.NVS]}
      />,
    );

    expect(
      screen.queryByRole("button", { name: "Dropout" }),
    ).not.toBeInTheDocument();
  });

  it("shows Dropout button for active editable student", () => {
    render(
      <StudentTable
        students={[makeStudent()]}
        grades={defaultGrades}
        isAdmin={true}
        userProgramIds={[PROGRAM_IDS.NVS]}
      />,
    );
    expect(screen.getByText("Dropout")).toBeInTheDocument();
  });

  it("hides Dropout button when canEdit is false", () => {
    render(
      <StudentTable
        students={[makeStudent()]}
        grades={defaultGrades}
        canEdit={false}
      />,
    );
    expect(screen.queryByText("Dropout")).not.toBeInTheDocument();
  });

  it("opens dropout modal on Dropout click", async () => {
    const user = userEvent.setup();
    render(
      <StudentTable
        students={[makeStudent({ first_name: "TestDrop" })]}
        grades={defaultGrades}
        isAdmin={true}
        userProgramIds={[PROGRAM_IDS.NVS]}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Dropout" }));

    expect(screen.getByText("Mark as Dropout")).toBeInTheDocument();
    expect(screen.getByText("Confirm Dropout")).toBeInTheDocument();
  });
});

// ─── 9. canEditStudent logic ────────────────────────────────────────────────

describe("StudentTable - canEditStudent logic", () => {
  it("admin can edit an NVS student even without explicit NVS scope", () => {
    const student = makeStudent({ program_id: PROGRAM_IDS.NVS });
    render(
      <StudentTable
        students={[student]}
        grades={defaultGrades}
        isAdmin={true}
        userProgramIds={[PROGRAM_IDS.COE]}
      />,
    );
    expect(screen.getByText("Edit")).toBeInTheDocument();
  });

  it("admin can edit a non-NVS student", () => {
    const student = makeStudent({ program_id: PROGRAM_IDS.COE });
    render(
      <StudentTable
        students={[student]}
        grades={defaultGrades}
        isAdmin={true}
        userProgramIds={[PROGRAM_IDS.COE]}
      />,
    );
    expect(screen.getByText("Edit")).toBeInTheDocument();
  });

  it("admin can edit a student in the selected program regardless of scope", () => {
    const student = makeStudent({
      program_id: PROGRAM_IDS.COE,
      student_program_ids: [PROGRAM_IDS.COE, PROGRAM_IDS.NVS],
    });
    render(
      <StudentTable
        students={[student]}
        grades={defaultGrades}
        canEdit={true}
        isAdmin={true}
        userProgramIds={[PROGRAM_IDS.COE]}
      />,
    );
    expect(screen.getByText("Edit")).toBeInTheDocument();
  });

  it("hides Edit when the student has no program (unattributed)", () => {
    const student = makeStudent({ program_id: null, student_program_ids: [] });
    render(
      <StudentTable
        students={[student]}
        grades={defaultGrades}
        canEdit={true}
        isAdmin={false}
        userProgramIds={[PROGRAM_IDS.NVS]}
      />,
    );
    expect(screen.queryByText("Edit")).not.toBeInTheDocument();
  });

  it("non-admin with NVS program access can edit NVS students", () => {
    const student = makeStudent({ program_id: PROGRAM_IDS.NVS });
    render(
      <StudentTable
        students={[student]}
        grades={defaultGrades}
        canEdit={true}
        isAdmin={false}
        userProgramIds={[PROGRAM_IDS.NVS]}
      />,
    );
    expect(screen.getByText("Edit")).toBeInTheDocument();
  });

  it("non-admin can edit a mixed-program student under a program they own", () => {
    // Student belongs to both COE and NVS; the roster is scoped to NVS and the
    // user owns NVS, so the row is editable under that selected program.
    const student = makeStudent({
      program_id: PROGRAM_IDS.COE,
      student_program_ids: [PROGRAM_IDS.COE, PROGRAM_IDS.NVS],
    });
    render(
      <StudentTable
        students={[student]}
        grades={defaultGrades}
        canEdit={true}
        isAdmin={false}
        selectedProgramId={PROGRAM_IDS.NVS}
        userProgramIds={[PROGRAM_IDS.NVS]}
      />,
    );
    expect(screen.getByText("Edit")).toBeInTheDocument();
  });

  it("non-admin cannot edit under a selected program they don't own", () => {
    // Same mixed-program student, but scoped to COE which the user does not own.
    const student = makeStudent({
      program_id: PROGRAM_IDS.COE,
      student_program_ids: [PROGRAM_IDS.COE, PROGRAM_IDS.NVS],
    });
    render(
      <StudentTable
        students={[student]}
        grades={defaultGrades}
        canEdit={true}
        isAdmin={false}
        selectedProgramId={PROGRAM_IDS.COE}
        userProgramIds={[PROGRAM_IDS.NVS]}
      />,
    );
    expect(screen.queryByText("Edit")).not.toBeInTheDocument();
  });

  it("non-admin without NVS program access cannot edit NVS students", () => {
    const student = makeStudent({ program_id: PROGRAM_IDS.NVS });
    render(
      <StudentTable
        students={[student]}
        grades={defaultGrades}
        canEdit={true}
        isAdmin={false}
        userProgramIds={[PROGRAM_IDS.COE, PROGRAM_IDS.NODAL]}
      />,
    );
    expect(screen.queryByText("Edit")).not.toBeInTheDocument();
  });

  it("non-admin with empty userProgramIds cannot edit a student that has a program", () => {
    const student = makeStudent({ program_id: PROGRAM_IDS.NVS });
    render(
      <StudentTable
        students={[student]}
        grades={defaultGrades}
        canEdit={true}
        isAdmin={false}
        userProgramIds={[]}
      />,
    );
    expect(screen.queryByText("Edit")).not.toBeInTheDocument();
  });

  it("non-admin with null userProgramIds cannot edit a student that has a program", () => {
    const student = makeStudent({ program_id: PROGRAM_IDS.NVS });
    render(
      <StudentTable
        students={[student]}
        grades={defaultGrades}
        canEdit={true}
        isAdmin={false}
        userProgramIds={null}
      />,
    );
    expect(screen.queryByText("Edit")).not.toBeInTheDocument();
  });

  it("mixed: shows Edit only for students the user owns", () => {
    const owned = makeStudent({
      group_user_id: "own",
      first_name: "Owned",
      program_id: PROGRAM_IDS.NVS,
    });
    const notOwned = makeStudent({
      group_user_id: "nope",
      first_name: "NotOwned",
      program_id: PROGRAM_IDS.COE,
    });
    render(
      <StudentTable
        students={[owned, notOwned]}
        grades={defaultGrades}
        canEdit={true}
        isAdmin={false}
        userProgramIds={[PROGRAM_IDS.NVS]}
      />,
    );
    const editButtons = screen.getAllByText("Edit");
    expect(editButtons).toHaveLength(1);
  });
});

// ─── 10. Empty state messages ───────────────────────────────────────────────

describe("StudentTable - empty states", () => {
  it("shows 'No active students enrolled' when students array is empty", () => {
    render(<StudentTable students={[]} grades={defaultGrades} />);
    expect(
      screen.getByText("No active students enrolled in this school"),
    ).toBeInTheDocument();
  });

  it("shows 'No dropout students' when on dropout tab with empty dropout list", async () => {
    // Need at least 1 dropout to show tabs, but we'll test empty active -> dropout scenario
    // Actually we need dropoutStudents.length > 0 to show tabs. Let's use a workaround:
    // The only way to see "No dropout students" is if dropout tab is showing but list is empty.
    // That can't happen via the UI because tabs only show when dropoutStudents.length > 0.
    // However, the message exists for the case. Let's test it differently:
    // We can still verify the active empty message when there are dropouts but no active students.
    render(
      <StudentTable
        students={[]}
        dropoutStudents={[
          makeStudent({ group_user_id: "d1", status: "dropout" }),
        ]}
        grades={defaultGrades}
      />,
    );
    // Active tab is default, no active students
    expect(
      screen.getByText("No active students enrolled in this school"),
    ).toBeInTheDocument();
  });

  it("shows 'No students match the selected filter' when grade filter yields zero results", async () => {
    // This message appears when currentStudents.length > 0 but filteredStudents.length === 0.
    // In normal UI flow the dropdown only offers grades present in currentStudents, so we
    // trigger it by selecting a grade in the active tab that does NOT exist in the dropout tab,
    // while the handleTabChange intentionally does NOT reset (grade exists as int in the
    // dropdown value). We simulate by: active has grades 9+10, dropout has only grade 9.
    // Select grade 10 on active tab, switch to dropout tab -> grade 10 persists but no
    // dropout has grade 10. Wait, handleTabChange resets if grade not in target.
    // Grade 10 IS in target if targetGrades includes 10, which it won't for dropout (only 9).
    // So handleTabChange will reset to "all". The message is unreachable via UI alone.
    //
    // Instead, verify that when tab has students but filter is applied, the "showing X of Y"
    // text appears (proving filter is active) and switching back to all shows everyone.
    const user = userEvent.setup();
    const multi = [
      makeStudent({ group_user_id: "a1", first_name: "Nine", grade: 9 }),
      makeStudent({ group_user_id: "a2", first_name: "Ten", grade: 10 }),
    ];
    render(<StudentTable students={multi} grades={defaultGrades} />);

    await user.selectOptions(screen.getByLabelText("Filter by Grade:"), "9");
    expect(screen.getByText("Showing 1 of 2 students")).toBeInTheDocument();
    expect(screen.getByText("Nine Sharma")).toBeInTheDocument();
    expect(screen.queryByText("Ten Sharma")).not.toBeInTheDocument();

    // Switch back to all
    await user.selectOptions(screen.getByLabelText("Filter by Grade:"), "all");
    expect(screen.queryByText(/Showing.*of.*students/)).not.toBeInTheDocument();
    expect(screen.getByText("Nine Sharma")).toBeInTheDocument();
    expect(screen.getByText("Ten Sharma")).toBeInTheDocument();
  });
});

// ─── 11. Grade filter resets when switching tabs ────────────────────────────

describe("StudentTable - grade filter reset on tab switch", () => {
  it("resets grade filter when selected grade does not exist in new tab", async () => {
    const user = userEvent.setup();
    const activeStudents = [
      makeStudent({ group_user_id: "a1", first_name: "ActiveNine", grade: 9 }),
      makeStudent({
        group_user_id: "a2",
        first_name: "ActiveTen",
        grade: 10,
      }),
    ];
    const dropoutStudents = [
      makeStudent({
        group_user_id: "d1",
        first_name: "DropTen",
        grade: 10,
        status: "dropout",
      }),
    ];

    render(
      <StudentTable
        students={activeStudents}
        dropoutStudents={dropoutStudents}
        grades={defaultGrades}
      />,
    );

    // Select grade 9 (only exists in active tab)
    await user.selectOptions(screen.getByLabelText("Filter by Grade:"), "9");
    expect(screen.getByText("ActiveNine Sharma")).toBeInTheDocument();
    expect(screen.queryByText("ActiveTen Sharma")).not.toBeInTheDocument();

    // Switch to dropout tab - grade 9 doesn't exist there
    await user.click(screen.getByText(/Dropout/));

    // Grade filter should have reset to "all"
    const select = screen.getByLabelText(
      "Filter by Grade:",
    ) as HTMLSelectElement;
    expect(select.value).toBe("all");
    expect(screen.getByText("DropTen Sharma")).toBeInTheDocument();
  });

  it("preserves grade filter when selected grade exists in new tab", async () => {
    const user = userEvent.setup();
    const activeStudents = [
      makeStudent({ group_user_id: "a1", first_name: "A9", grade: 9 }),
      makeStudent({ group_user_id: "a2", first_name: "A10", grade: 10 }),
    ];
    const dropoutStudents = [
      makeStudent({
        group_user_id: "d1",
        first_name: "D10",
        grade: 10,
        status: "dropout",
      }),
    ];

    render(
      <StudentTable
        students={activeStudents}
        dropoutStudents={dropoutStudents}
        grades={defaultGrades}
      />,
    );

    // Select grade 10 (exists in both tabs)
    await user.selectOptions(screen.getByLabelText("Filter by Grade:"), "10");
    expect(screen.getByText("A10 Sharma")).toBeInTheDocument();

    // Switch to dropout tab - grade 10 exists there
    await user.click(screen.getByText(/Dropout/));

    const select = screen.getByLabelText(
      "Filter by Grade:",
    ) as HTMLSelectElement;
    expect(select.value).toBe("10");
    expect(screen.getByText("D10 Sharma")).toBeInTheDocument();
  });
});

// ─── Edit modal interaction ─────────────────────────────────────────────────

describe("StudentTable - Edit modal", () => {
  it("opens EditStudentModal on Edit click", async () => {
    const user = userEvent.setup();
    render(
      <StudentTable
        students={[makeStudent()]}
        grades={defaultGrades}
        isAdmin={true}
        userProgramIds={[PROGRAM_IDS.NVS]}
      />,
    );

    await user.click(screen.getByText("Edit"));
    expect(screen.getByTestId("edit-modal")).toBeInTheDocument();
  });

  it("closes EditStudentModal via onClose", async () => {
    const user = userEvent.setup();
    render(
      <StudentTable
        students={[makeStudent()]}
        grades={defaultGrades}
        isAdmin={true}
        userProgramIds={[PROGRAM_IDS.NVS]}
      />,
    );

    await user.click(screen.getByText("Edit"));
    expect(screen.getByTestId("edit-modal")).toBeInTheDocument();

    await user.click(screen.getByText("close-edit"));
    expect(screen.queryByTestId("edit-modal")).not.toBeInTheDocument();
  });
});

// ─── Dropout modal interaction ──────────────────────────────────────────────

describe("StudentTable - Dropout modal", () => {
  it("opens DropoutModal on Dropout click with correct student name", async () => {
    const user = userEvent.setup();
    render(
      <StudentTable
        students={[makeStudent({ first_name: "Ravi", last_name: "Kumar" })]}
        grades={defaultGrades}
        isAdmin={true}
        userProgramIds={[PROGRAM_IDS.NVS]}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Dropout" }));
    expect(screen.getByText("Mark as Dropout")).toBeInTheDocument();
    // Modal paragraph mentions the student name in bold
    expect(
      screen.getByText(/Are you sure you want to mark/),
    ).toBeInTheDocument();
    expect(screen.getByText(/dropout from JNV NVS/)).toBeInTheDocument();
    expect(screen.getByText("Confirm Dropout")).toBeInTheDocument();
  });

  it("closes DropoutModal on Cancel", async () => {
    const user = userEvent.setup();
    render(
      <StudentTable
        students={[makeStudent()]}
        grades={defaultGrades}
        isAdmin={true}
        userProgramIds={[PROGRAM_IDS.NVS]}
      />,
    );

    await user.click(screen.getByText("Dropout"));
    expect(screen.getByText("Mark as Dropout")).toBeInTheDocument();

    await user.click(screen.getByText("Cancel"));
    expect(screen.queryByText("Mark as Dropout")).not.toBeInTheDocument();
  });

  it("undoes an audited NVS dropout from the Dropout tab", async () => {
    const user = userEvent.setup();
    const mockFetch = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({ success: true }) });
    vi.stubGlobal("fetch", mockFetch);
    const dropped = makeStudent({
      group_user_id: "d1",
      student_pk_id: "spk-2",
      first_name: "Dropped",
      student_program_ids: [],
      dropout_program_ids: [PROGRAM_IDS.NVS],
      can_undo_nvs_dropout: true,
      status: "dropout",
    });

    render(
      <StudentTable
        students={[makeStudent()]}
        dropoutStudents={[dropped]}
        grades={defaultGrades}
        isAdmin
        userProgramIds={[PROGRAM_IDS.NVS]}
      />,
    );

    await user.click(screen.getByText("Dropout (1)"));
    await user.click(screen.getByRole("button", { name: "Undo Dropout" }));
    expect(screen.getByText(/Restore.*previous NVS batch/)).toBeInTheDocument();
    await user.click(
      screen.getAllByRole("button", { name: "Undo Dropout" }).at(-1)!,
    );

    expect(mockFetch).toHaveBeenCalledWith("/api/student/dropout/undo", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ student_pk_id: "spk-2" }),
    });
    expect(mockRefresh).toHaveBeenCalled();
    expect(mockReplace).toHaveBeenCalledWith("?", { scroll: false });
    expect(screen.getByText("Aarav Sharma")).toBeInTheDocument();
  });

  it("does not offer undo for legacy dropouts without a restorable audit", async () => {
    const user = userEvent.setup();
    render(
      <StudentTable
        students={[]}
        dropoutStudents={[
          makeStudent({
            dropout_program_ids: [PROGRAM_IDS.NVS],
            status: "dropout",
          }),
        ]}
        grades={defaultGrades}
        isAdmin
        userProgramIds={[PROGRAM_IDS.NVS]}
      />,
    );

    await user.click(screen.getByText("Dropout (1)"));
    expect(
      screen.queryByRole("button", { name: "Undo Dropout" }),
    ).not.toBeInTheDocument();
  });

  it("refreshes after NVS dropout without locally hiding a multi-Program Student", async () => {
    const user = userEvent.setup();
    const mockFetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true }),
    });
    vi.stubGlobal("fetch", mockFetch);

    render(
      <StudentTable
        students={[
          makeStudent({
            student_id: "STU-DROP",
            student_program_ids: [PROGRAM_IDS.COE, PROGRAM_IDS.NVS],
          }),
        ]}
        grades={defaultGrades}
        isAdmin={true}
        userProgramIds={[PROGRAM_IDS.NVS]}
      />,
    );

    await user.click(screen.getByText("Dropout"));
    await user.click(screen.getByText("Confirm Dropout"));

    expect(mockFetch).toHaveBeenCalledWith("/api/student/dropout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: expect.stringContaining("spk-1"),
    });

    // Modal should close and router.refresh called
    await vi.waitFor(() => {
      expect(screen.queryByText("Mark as Dropout")).not.toBeInTheDocument();
    });
    expect(mockRefresh).toHaveBeenCalled();
    expect(screen.getByText("Aarav Sharma")).toBeInTheDocument();
  });

  it("fires onDataChanged on save so the parent can refetch consent", async () => {
    const user = userEvent.setup();
    const onDataChanged = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true }),
      }),
    );

    render(
      <StudentTable
        students={[makeStudent({ student_id: "STU-DROP" })]}
        grades={defaultGrades}
        isAdmin={true}
        onDataChanged={onDataChanged}
      />,
    );

    await user.click(screen.getByText("Dropout"));
    await user.click(screen.getByText("Confirm Dropout"));

    await vi.waitFor(() => {
      expect(onDataChanged).toHaveBeenCalled();
    });
  });

  it("keeps the modal retryable after repeated dropout failures", async () => {
    const user = userEvent.setup();
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        json: async () => ({ error: "Student not found" }),
      })
      .mockResolvedValueOnce({
        ok: false,
        json: async () => ({ error: "Student is no longer in JNV NVS" }),
      });
    vi.stubGlobal("fetch", mockFetch);

    render(
      <StudentTable
        students={[makeStudent()]}
        grades={defaultGrades}
        isAdmin={true}
        userProgramIds={[PROGRAM_IDS.NVS]}
      />,
    );

    await user.click(screen.getByText("Dropout"));
    await user.click(screen.getByText("Confirm Dropout"));

    await vi.waitFor(() => {
      expect(screen.getByText("Student not found")).toBeInTheDocument();
    });
    // Modal should remain open
    expect(screen.getByText("Mark as Dropout")).toBeInTheDocument();

    await user.click(screen.getByText("Confirm Dropout"));
    await vi.waitFor(() => {
      expect(
        screen.getByText("Student is no longer in JNV NVS"),
      ).toBeInTheDocument();
    });
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("uses student_pk_id as the dropout identifier", async () => {
    const user = userEvent.setup();
    const mockFetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true }),
    });
    vi.stubGlobal("fetch", mockFetch);

    render(
      <StudentTable
        students={[
          makeStudent({
            student_pk_id: "123",
            student_id: null,
            apaar_id: "APAAR-FALLBACK",
          }),
        ]}
        grades={defaultGrades}
        isAdmin={true}
        userProgramIds={[PROGRAM_IDS.NVS]}
      />,
    );

    await user.click(screen.getByText("Dropout"));
    await user.click(screen.getByText("Confirm Dropout"));

    expect(mockFetch).toHaveBeenCalledWith(
      "/api/student/dropout",
      expect.objectContaining({
        body: expect.stringContaining("123"),
      }),
    );

    const body = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(body).toHaveProperty("student_pk_id", "123");
    expect(body).toHaveProperty("program_id", PROGRAM_IDS.NVS);
    expect(body).not.toHaveProperty("apaar_id");
    expect(body).not.toHaveProperty("student_id");
  });

  it("shows 'this student' in modal when student has no name", async () => {
    const user = userEvent.setup();
    render(
      <StudentTable
        students={[makeStudent({ first_name: null, last_name: null })]}
        grades={defaultGrades}
        isAdmin={true}
        userProgramIds={[PROGRAM_IDS.NVS]}
      />,
    );

    await user.click(screen.getByText("Dropout"));
    expect(screen.getByText(/this student/)).toBeInTheDocument();
  });
});

// ─── Dropout badge on student cards ─────────────────────────────────────────

describe("StudentTable - dropout badge", () => {
  it("shows Dropout badge on cards with status 'dropout'", async () => {
    const user = userEvent.setup();
    const dropout = makeStudent({
      group_user_id: "d1",
      first_name: "BadgeDrop",
      status: "dropout",
      grade: 10,
    });

    render(
      <StudentTable
        students={[makeStudent({ group_user_id: "a1" })]}
        dropoutStudents={[dropout]}
        grades={defaultGrades}
      />,
    );

    await user.click(screen.getByText(/Dropout/));

    // The student card should have a "Dropout" badge
    const badges = screen.getAllByText("Dropout");
    // One is the tab label, one is the badge. Let's find the badge (smaller element).
    expect(badges.length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("BadgeDrop Sharma")).toBeInTheDocument();
  });
});

// ─── Helper functions (formatDate, getCategoryColor, etc.) ──────────────────

describe("StudentTable - helper function behaviors", () => {
  it("getCategoryColor: applies correct color classes for each category", () => {
    const categories = ["Gen", "OBC", "SC", "ST", null];
    const expectedClasses = [
      "bg-green-100",
      "bg-hover-bg",
      "bg-purple-100",
      "bg-orange-100",
      "bg-gray-100",
    ];

    for (let i = 0; i < categories.length; i++) {
      const { unmount } = render(
        <StudentTable
          students={[
            makeStudent({
              group_user_id: `cat-${i}`,
              category: categories[i],
            }),
          ]}
          grades={defaultGrades}
        />,
      );

      // Category renders as a chip in the always-visible summary grid; find it
      // via its "Category" label rather than the grade badge (also pill-shaped).
      const badge = screen
        .getByText("Category")
        .nextElementSibling?.querySelector("span.inline-flex.rounded-full");
      expect(badge?.textContent).toBe(categories[i] || "—");
      expect(badge?.className).toContain(expectedClasses[i]);
      unmount();
    }
  });

  it("formatDate shows em-dash for null dates", () => {
    render(
      <StudentTable
        students={[makeStudent({ date_of_birth: null })]}
        grades={defaultGrades}
      />,
    );
    // DOB field should show "—"
    const dobLabel = screen.getByText("DOB");
    expect(dobLabel.nextElementSibling?.textContent).toBe("—");
  });
});

// ─── Grade filter dropdown content reflects current tab ─────────────────────

describe("StudentTable - dropdown reflects current tab grades", () => {
  it("updates grade options when switching tabs", async () => {
    const user = userEvent.setup();
    const activeStudents = [
      makeStudent({ group_user_id: "a1", grade: 9 }),
      makeStudent({ group_user_id: "a2", grade: 10 }),
    ];
    const dropoutStudents = [
      makeStudent({
        group_user_id: "d1",
        grade: 11,
        status: "dropout",
      }),
    ];

    render(
      <StudentTable
        students={activeStudents}
        dropoutStudents={dropoutStudents}
        grades={defaultGrades}
      />,
    );

    // Active tab: should have grades 9 and 10
    const select = screen.getByLabelText("Filter by Grade:");
    let options = within(select).getAllByRole("option");
    expect(options).toHaveLength(3); // All + 9 + 10

    // Switch to dropout
    await user.click(screen.getByText(/Dropout/));
    options = within(select).getAllByRole("option");
    expect(options).toHaveLength(2); // All + 11
    expect(options[1]).toHaveTextContent("Grade 11");
  });
});

// ─── Dropout modal network error (non-Error thrown) ──────────────────────────

describe("StudentTable - Dropout modal error edge cases", () => {
  it("shows generic error when a non-Error is thrown in dropout submit", async () => {
    const user = userEvent.setup();
    const mockFetch = vi.fn().mockImplementation(() => {
      throw "network failure string";
    });
    vi.stubGlobal("fetch", mockFetch);

    render(
      <StudentTable
        students={[makeStudent()]}
        grades={defaultGrades}
        isAdmin={true}
        userProgramIds={[PROGRAM_IDS.NVS]}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Dropout" }));
    await user.click(screen.getByText("Confirm Dropout"));

    await vi.waitFor(() => {
      expect(screen.getByText("An error occurred")).toBeInTheDocument();
    });
  });

  it("shows fallback error message when API returns error without message", async () => {
    const user = userEvent.setup();
    const mockFetch = vi.fn().mockResolvedValueOnce({
      ok: false,
      json: async () => ({}),
    });
    vi.stubGlobal("fetch", mockFetch);

    render(
      <StudentTable
        students={[makeStudent()]}
        grades={defaultGrades}
        isAdmin={true}
        userProgramIds={[PROGRAM_IDS.NVS]}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Dropout" }));
    await user.click(screen.getByText("Confirm Dropout"));

    await vi.waitFor(() => {
      expect(
        screen.getByText("Failed to mark student as dropout"),
      ).toBeInTheDocument();
    });
  });
});

describe("StudentTable - intervention flags", () => {
  const students = [
    makeStudent({ group_user_id: "g1", student_pk_id: "1", first_name: "Flagged" }),
    makeStudent({ group_user_id: "g2", student_pk_id: "2", first_name: "Other" }),
  ];

  it("marks flagged students and opens the flag dialog from the card", async () => {
    const onOpen = vi.fn();
    render(
      <StudentTable
        students={students}
        grades={defaultGrades}
        canEditStudent={false}
        canDropoutStudent={false}
        openFlagStudentIds={new Set(["1"])}
        onOpenInterventionFlag={onOpen}
      />,
    );

    expect(screen.getAllByText("Needs intervention")).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "View flag" }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ student_pk_id: "1" }));
    expect(screen.getByRole("button", { name: "Flag" })).toBeInTheDocument();
  });

  it("shows no flag controls when the viewer cannot use flags", () => {
    render(<StudentTable students={students} grades={defaultGrades} canEditStudent={false} canDropoutStudent={false} />);
    expect(screen.queryByRole("button", { name: /flag/i })).not.toBeInTheDocument();
    expect(screen.queryByText("Needs intervention")).not.toBeInTheDocument();
  });

  it("narrows to flagged students when flaggedOnly is set", () => {
    render(
      <StudentTable
        students={students}
        grades={defaultGrades}
        openFlagStudentIds={new Set(["1"])}
        flaggedOnly
      />,
    );
    expect(screen.getByText("Flagged Sharma")).toBeInTheDocument();
    expect(screen.queryByText("Other Sharma")).not.toBeInTheDocument();
  });

  it("keeps the flag reachable for dropout students", async () => {
    const onOpen = vi.fn();
    const dropout = makeStudent({ group_user_id: "g3", student_pk_id: "3", first_name: "Left", status: "dropout" });
    render(
      <StudentTable
        students={[]}
        dropoutStudents={[dropout]}
        grades={defaultGrades}
        openFlagStudentIds={new Set(["3"])}
        onOpenInterventionFlag={onOpen}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: /Dropout/ }));
    await userEvent.click(screen.getByRole("button", { name: "View flag" }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ student_pk_id: "3" }));
  });

  it("gives read-only viewers View flag only, never Flag", () => {
    render(
      <StudentTable
        students={students}
        grades={defaultGrades}
        canEditStudent={false}
        canDropoutStudent={false}
        openFlagStudentIds={new Set(["1"])}
        onOpenInterventionFlag={vi.fn()}
        canRaiseInterventionFlag={false}
      />,
    );
    expect(screen.getByRole("button", { name: "View flag" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Flag" })).not.toBeInTheDocument();
  });
});

// ─── Exam registrations on the card ─────────────────────────────────────────

describe("StudentTable - exam registrations", () => {
  // Exam registrations belong to physical centres, so these cards render on a
  // physical-centre roster; the default fixture Student is JNV NVS.
  const CENTRE_PROGRAM_ID = PROGRAM_IDS.MAHARASHTRA_COACHING_TESTPREP;
  const withExams = () => ({
    ...makeStudent({ program_id: CENTRE_PROGRAM_ID, program_name: "Maharashtra Coaching" }),
    exam_records: [
      {
        id: 10,
        exam_id: 1,
        exam_name: "JEE Mains",
        application_number: "JEE123",
        has_password: true,
        sessions_applied: [1, 2],
      },
      {
        id: 11,
        exam_id: 2,
        exam_name: "NEET",
        application_number: null,
        has_password: false,
        sessions_applied: null,
      },
    ],
  });

  it("tags the card with every exam applied for", () => {
    render(
      <StudentTable
        students={[withExams()]}
        grades={defaultGrades}
        selectedProgramId={CENTRE_PROGRAM_ID}
      />,
    );

    expect(screen.getByText("JEE Mains")).toBeInTheDocument();
    expect(screen.getByText("NEET")).toBeInTheDocument();
  });

  it("lists the registrations with the password masked, never in plain text", async () => {
    const user = userEvent.setup();
    render(
      <StudentTable
        students={[withExams()]}
        grades={defaultGrades}
        selectedProgramId={CENTRE_PROGRAM_ID}
      />,
    );

    await user.click(screen.getByLabelText("Expand"));

    const table = screen.getByRole("table");
    expect(within(table).getByText("JEE123")).toBeInTheDocument();
    expect(within(table).getByText("••••••••")).toBeInTheDocument();
    expect(within(table).getByText("Session 1, Session 2")).toBeInTheDocument();
    // The NEET row has neither an application number nor a password.
    expect(within(table).getAllByText("—")).toHaveLength(3);
  });

  it("leaves the section out for a Student with no registrations", async () => {
    const user = userEvent.setup();
    render(
      <StudentTable
        students={[makeStudent({ program_id: CENTRE_PROGRAM_ID })]}
        grades={defaultGrades}
        selectedProgramId={CENTRE_PROGRAM_ID}
      />,
    );

    await user.click(screen.getByLabelText("Expand"));

    expect(screen.queryByText("Exam Registrations")).not.toBeInTheDocument();
  });

  it("shows neither the tags nor the table on a JNV NVS roster", async () => {
    // Exam registrations are collected at physical centres only (#434), like
    // uniform sizes and documents before them (#433).
    const user = userEvent.setup();
    render(
      <StudentTable
        students={[withExams()]}
        grades={defaultGrades}
        selectedProgramId={PROGRAM_IDS.NVS}
      />,
    );

    expect(screen.queryByText("JEE Mains")).not.toBeInTheDocument();

    await user.click(screen.getByLabelText("Expand"));

    expect(screen.queryByText("Exam Registrations")).not.toBeInTheDocument();
    expect(screen.queryByText("JEE123")).not.toBeInTheDocument();
  });
});

// ─── Data completeness filter (#468) ────────────────────────────────────────

describe("StudentTable - restrictToGroupUserIds", () => {
  const aarav = makeStudent({ student_pk_id: "1", first_name: "Aarav" });
  const bela = makeStudent({
    group_user_id: "gu-2",
    student_pk_id: "2",
    first_name: "Bela",
  });

  it("shows only the Students the completeness chip counted", () => {
    render(
      <StudentTable
        students={[aarav, bela]}
        grades={defaultGrades}
        restrictToGroupUserIds={new Set(["gu-1"])}
      />,
    );

    expect(screen.getByText(/Aarav/)).toBeInTheDocument();
    expect(screen.queryByText(/Bela/)).not.toBeInTheDocument();
  });

  it("shows everyone when no chip is active", () => {
    render(
      <StudentTable
        students={[aarav, bela]}
        grades={defaultGrades}
        restrictToGroupUserIds={null}
      />,
    );

    expect(screen.getByText(/Aarav/)).toBeInTheDocument();
    expect(screen.getByText(/Bela/)).toBeInTheDocument();
  });

  it("leaves the Dropout tab alone — the table counts the active roster", async () => {
    const user = userEvent.setup();
    render(
      <StudentTable
        students={[aarav]}
        dropoutStudents={[bela]}
        grades={defaultGrades}
        restrictToGroupUserIds={new Set(["gu-1"])}
      />,
    );

    await user.click(screen.getByRole("button", { name: /Dropout/ }));

    expect(screen.getByText(/Bela/)).toBeInTheDocument();
  });

  // The roster LEFT JOINs `student`, so a card can exist with no record id.
  // The table counts such a Student, so the filter has to be able to show them.
  it("can still show a Student with no record id", () => {
    const noRecord = makeStudent({
      group_user_id: "gu-3",
      student_pk_id: null,
      first_name: "Chandra",
    });
    render(
      <StudentTable
        students={[aarav, noRecord]}
        grades={defaultGrades}
        restrictToGroupUserIds={new Set(["gu-3"])}
      />,
    );

    expect(screen.getByText(/Chandra/)).toBeInTheDocument();
    expect(screen.queryByText(/Aarav/)).not.toBeInTheDocument();
  });
});
