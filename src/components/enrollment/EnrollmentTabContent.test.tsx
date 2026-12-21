import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { PROGRAM_IDS } from "@/lib/constants";
import {
  APPROVED_REGISTRATION_MODE,
  PHONE_REGISTRATION_MODE,
} from "@/lib/registration-mode";
import EnrollmentTabContent from "./EnrollmentTabContent";
import type { Student } from "@/components/StudentTable";
import type { ProgramStats } from "@/lib/enrollment-stats";

const { mockRefresh, createdResult, urlState } = vi.hoisted(() => ({
  mockRefresh: vi.fn(),
  createdResult: { studentId: "202812345678" as string | null, penNumber: "12345678901" as string | null },
  urlState: { search: "" },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mockRefresh }),
  useSearchParams: () => new URLSearchParams(urlState.search),
}));

vi.mock("@/components/StudentTable", () => ({
  __esModule: true,
  default: (props: {
    canEdit?: boolean;
    canEditStudent?: boolean;
    selectedGrade?: string;
    selectedStream?: string;
    selectedProgramId?: number | null;
    searchQuery?: string;
    openFlagStudentIds?: Set<string>;
    onOpenInterventionFlag?: unknown;
    restrictToGroupUserIds?: ReadonlySet<string> | null;
  }) => (
    <div
      data-testid="student-table"
      data-flags-shown={String(Boolean(props.openFlagStudentIds || props.onOpenInterventionFlag))}
      data-can-edit={String(props.canEdit)}
      data-can-edit-student={String(props.canEditStudent)}
      data-grade={props.selectedGrade}
      data-stream={props.selectedStream}
      data-search={props.searchQuery ?? ""}
      data-restrict={
        props.restrictToGroupUserIds
          ? [...props.restrictToGroupUserIds].sort().join(",")
          : "none"
      }
      data-program={String(props.selectedProgramId)}
    />
  ),
}));

vi.mock("./AddStudentModal", () => ({
  __esModule: true,
  default: ({ open, onCreated }: { open: boolean; onCreated: (studentId: string | null, penNumber: string | null) => void }) =>
    open ? <button onClick={() => onCreated(createdResult.studentId, createdResult.penNumber)}>mock add modal</button> : null,
}));

vi.mock("./BulkStudentUploadModal", () => ({
  __esModule: true,
  default: ({ open, onUploaded }: { open: boolean; onUploaded: () => void }) =>
    open ? <button onClick={onUploaded}>mock bulk modal</button> : null,
}));

function program(id: number, label: string): ProgramStats {
  return {
    id,
    label,
    total: 0,
    byGrade: [],
    byGender: [],
    byCategory: [],
  };
}

const baseProps = {
  programs: [program(PROGRAM_IDS.NVS, "JNV NVS")],
  activeStudents: [],
  dropoutStudents: [],
  canEdit: true,
  canEditStudent: true,
  canAddStudent: true,
  userProgramIds: [PROGRAM_IDS.NVS],
  isAdmin: false,
  grades: [],
  batches: [],
  nvsStreams: [],
  schoolUdise: "12345678901",
  schoolCode: "JNV001",
  registrationMode: APPROVED_REGISTRATION_MODE,
};

/** Keeps what Download List sends, in place of the form submit jsdom does not have. */
function catchDownloads() {
  const requests: Array<{ url: string; method: string; target: string; body: Record<string, string> }> = [];
  const submit = vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(function (
    this: HTMLFormElement,
  ) {
    // A browser sends only a form that is on the page.
    expect(this.isConnected).toBe(true);
    requests.push({
      url: this.action,
      method: this.method,
      target: this.target,
      body: Object.fromEntries(new FormData(this)) as Record<string, string>,
    });
  });
  onTestFinished(() => submit.mockRestore());
  return requests;
}

const EXPORT_URL = "http://localhost:3000/api/school/12345678901/students/export";

describe("EnrollmentTabContent", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    urlState.search = "";
    createdResult.studentId = "202812345678";
    createdResult.penNumber = "12345678901";
  });

  it("shows the Student ID-only login instructions", async () => {
    createdResult.penNumber = null;
    const user = userEvent.setup();
    render(<EnrollmentTabContent {...baseProps} />);

    await user.click(screen.getByRole("button", { name: "Add Student" }));
    await user.click(screen.getByRole("button", { name: "mock add modal" }));

    expect(screen.getByText("Student successfully added with 202812345678")).toBeInTheDocument();
    expect(screen.getByText("Student can login using their Student ID + DoB")).toBeInTheDocument();
  });

  it("shows the PEN-only login instructions without a generated Student ID", async () => {
    createdResult.studentId = null;
    const user = userEvent.setup();
    render(<EnrollmentTabContent {...baseProps} />);

    await user.click(screen.getByRole("button", { name: "Add Student" }));
    await user.click(screen.getByRole("button", { name: "mock add modal" }));

    expect(screen.getByText("Student successfully added")).toBeInTheDocument();
    expect(screen.getByText("Student can login using their PEN + DoB")).toBeInTheDocument();
  });

  it("explains Phone-mode Student ID and Portal login after creation", async () => {
    createdResult.studentId = "6876543210";
    createdResult.penNumber = null;
    const user = userEvent.setup();
    render(<EnrollmentTabContent {...baseProps} registrationMode={PHONE_REGISTRATION_MODE} />);

    await user.click(screen.getByRole("button", { name: "Add Student" }));
    await user.click(screen.getByRole("button", { name: "mock add modal" }));

    expect(screen.getByText(/Parent phone number is the Student ID\./)).toBeInTheDocument();
    expect(screen.getByText(
      /Portal login remains Student ID \+ Date of Birth; enter the phone number as the Student ID\./,
    )).toBeInTheDocument();
  });

  it("shows the Add Student entry only for the selected NVS program and refreshes after create", async () => {
    const user = userEvent.setup();
    render(<EnrollmentTabContent {...baseProps} />);

    await user.click(screen.getByRole("button", { name: "Add Student" }));
    await user.click(screen.getByRole("button", { name: "mock add modal" }));

    expect(mockRefresh).toHaveBeenCalled();
    expect(screen.getByText("Student successfully added with 202812345678")).toBeInTheDocument();
    expect(screen.getByText("Student can login using either Student ID or PEN + DoB")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add another student" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "mock add modal" })).not.toBeInTheDocument();
  });

  it("shows the Bulk Upload entry only for the selected NVS program and refreshes after upload", async () => {
    const user = userEvent.setup();
    render(<EnrollmentTabContent {...baseProps} />);

    await user.click(screen.getByRole("button", { name: "Bulk Upload" }));
    await user.click(screen.getByRole("button", { name: "mock bulk modal" }));

    expect(mockRefresh).toHaveBeenCalled();
  });

  it("hides Add Student when the shared gate denies or a non-NVS program is selected", () => {
    const { rerender } = render(
      <EnrollmentTabContent {...baseProps} canAddStudent={false} />,
    );
    expect(screen.queryByRole("button", { name: "Add Student" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Bulk Upload" })).not.toBeInTheDocument();

    rerender(
      <EnrollmentTabContent
        {...baseProps}
        programs={[program(PROGRAM_IDS.COE, "JNV CoE")]}
      />,
    );
    expect(screen.queryByRole("button", { name: "Add Student" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Bulk Upload" })).not.toBeInTheDocument();
  });

  it("passes the existing-student edit gate separately from the dropout flag", () => {
    render(
      <EnrollmentTabContent
        {...baseProps}
        canEdit={true}
        canEditStudent={false}
      />,
    );

    const table = screen.getByTestId("student-table");
    expect(table).toHaveAttribute("data-can-edit", "true");
    expect(table).toHaveAttribute("data-can-edit-student", "false");
  });

  it("applies grade and stream filters together", async () => {
    const user = userEvent.setup();
    render(
      <EnrollmentTabContent
        {...baseProps}
        activeStudents={[
          { grade: 11, stream: "engineering", student_program_ids: [64] },
          { grade: 12, stream: "medical", student_program_ids: [64] },
        ] as never}
      />,
    );

    await user.selectOptions(screen.getByLabelText("Filter by Grade:"), "11");
    await user.selectOptions(screen.getByLabelText("Filter by Exam Preparing For:"), "engineering");

    expect(screen.getByTestId("student-table")).toHaveAttribute("data-grade", "11");
    expect(screen.getByTestId("student-table")).toHaveAttribute("data-stream", "engineering");
    expect(screen.getByText("Showing 1 of 2 students")).toBeInTheDocument();
  });

  it("offers a No stream option and groups streams ignoring case and whitespace", async () => {
    const user = userEvent.setup();
    render(
      <EnrollmentTabContent
        {...baseProps}
        activeStudents={[
          { grade: 11, stream: "Engineering", student_program_ids: [64] },
          { grade: 11, stream: " engineering ", student_program_ids: [64] },
          { grade: 12, stream: "ENGINEERING", student_program_ids: [64] },
          { grade: 12, stream: "medical", student_program_ids: [64] },
          { grade: 11, stream: null, student_program_ids: [64] },
          { grade: 11, stream: "", student_program_ids: [64] },
          { grade: 12, stream: "   ", student_program_ids: [64] },
        ] as never}
      />,
    );

    const streamFilter = screen.getByLabelText("Filter by Exam Preparing For:");
    expect(
      [...streamFilter.querySelectorAll("option")].map((option) => [option.value, option.textContent]),
    ).toEqual([
      ["all", "All Streams (7)"],
      ["engineering", "Engineering (3)"],
      ["medical", "Medical (1)"],
      ["__none__", "Not set (3)"],
    ]);
    expect(screen.getByTestId("enrollment-stats-total")).toHaveTextContent("7");

    await user.selectOptions(streamFilter, "__none__");
    expect(screen.getByTestId("student-table")).toHaveAttribute("data-stream", "__none__");
    expect(screen.getByText("Showing 3 of 7 students")).toBeInTheDocument();
    expect(screen.getByTestId("enrollment-stats-total")).toHaveTextContent("3");

    await user.selectOptions(streamFilter, "engineering");
    expect(screen.getByText("Showing 3 of 7 students")).toBeInTheDocument();
    expect(screen.getByTestId("enrollment-stats-total")).toHaveTextContent("3");

    await user.selectOptions(screen.getByLabelText("Filter by Grade:"), "11");
    expect(screen.getByText("Showing 2 of 7 students")).toBeInTheDocument();
    expect(screen.getByTestId("enrollment-stats-total")).toHaveTextContent("2");
  });

  it("labels the NVS stream filter Exam Preparing For with formatted options", () => {
    render(
      <EnrollmentTabContent
        {...baseProps}
        activeStudents={[
          { grade: 11, stream: "engineering", student_program_ids: [64] },
          { grade: 11, stream: " clat ", student_program_ids: [64] },
          { grade: 12, stream: "nda", student_program_ids: [64] },
          { grade: 12, stream: "Engineering", student_program_ids: [64] },
          { grade: 12, stream: null, student_program_ids: [64] },
        ] as never}
      />,
    );

    expect(screen.queryByLabelText("Filter by Stream:")).not.toBeInTheDocument();
    const filter = screen.getByLabelText("Filter by Exam Preparing For:");
    expect([...filter.querySelectorAll("option")].map((option) => option.textContent)).toEqual([
      "All Streams (5)",
      "CLAT (1)",
      "Engineering (2)",
      "NDA (1)",
      "Not set (1)",
    ]);
  });

  it("keeps the Stream label and raw option labels for other programs", () => {
    render(
      <EnrollmentTabContent
        {...baseProps}
        programs={[program(PROGRAM_IDS.COE, "JNV CoE")]}
        userProgramIds={[PROGRAM_IDS.COE]}
        activeStudents={[
          { grade: 11, stream: " clat ", program_id: PROGRAM_IDS.COE, student_program_ids: [PROGRAM_IDS.COE] },
          { grade: 11, stream: "nda", program_id: PROGRAM_IDS.COE, student_program_ids: [PROGRAM_IDS.COE] },
        ] as never}
      />,
    );

    expect(screen.queryByLabelText("Filter by Exam Preparing For:")).not.toBeInTheDocument();
    const filter = screen.getByLabelText("Filter by Stream:");
    expect([...filter.querySelectorAll("option")].map((option) => option.textContent)).toEqual([
      "All Streams (2)",
      "clat (1)",
      "nda (1)",
    ]);
  });

  it("hides the No stream option when every student has a stream", () => {
    render(
      <EnrollmentTabContent
        {...baseProps}
        activeStudents={[{ grade: 11, stream: "medical", student_program_ids: [64] }] as never}
      />,
    );

    expect(screen.queryByRole("option", { name: /No stream/ })).not.toBeInTheDocument();
  });

  it("carries the No stream sentinel into Download List", async () => {
    const downloads = catchDownloads();
    const user = userEvent.setup();
    render(
      <EnrollmentTabContent
        {...baseProps}
        activeStudents={[
          { grade: 11, stream: " ", student_program_ids: [64] },
          { grade: 11, stream: "medical", student_program_ids: [64] },
        ] as never}
      />,
    );

    await user.selectOptions(screen.getByLabelText("Filter by Exam Preparing For:"), "__none__");
    await user.click(screen.getByRole("button", { name: "Download List" }));

    expect(downloads).toEqual([{ url: EXPORT_URL, method: "post", target: "", body: { stream: "__none__" } }]);
  });

  it("offers only Download List when it may download but not add (read-only PMU)", async () => {
    const downloads = catchDownloads();
    const user = userEvent.setup();
    render(
      <EnrollmentTabContent {...baseProps} canEdit={false} canEditStudent={false} canAddStudent={false} canDownloadList />,
    );

    expect(screen.queryByRole("button", { name: "Add Student" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Bulk Upload" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Download List" }));

    expect(downloads).toEqual([{ url: EXPORT_URL, method: "post", target: "", body: {} }]);
  });

  it("hides Download List when it may neither add nor download", () => {
    render(<EnrollmentTabContent {...baseProps} canAddStudent={false} />);

    expect(screen.queryByRole("button", { name: "Download List" })).not.toBeInTheDocument();
  });

  it("keeps the action buttons in one group, in one order, while searching", async () => {
    const user = userEvent.setup();
    render(
      <EnrollmentTabContent
        {...baseProps}
        activeStudents={[
          { first_name: "Riya", grade: 11, stream: "engineering", student_program_ids: [64] },
          { first_name: "Kabir", grade: 11, stream: "engineering", student_program_ids: [64] },
        ] as never}
      />,
    );
    const actionNames = () =>
      within(screen.getByRole("group", { name: "Student actions" }))
        .getAllByRole("button")
        .map((button) => button.textContent);
    const group = screen.getByRole("group", { name: "Student actions" });
    const row = group.parentElement;
    const countLine = screen.getByTestId("enrollment-filtered-count");
    expect(actionNames()).toEqual(["Bulk Upload", "Download List", "Add Student"]);
    expect(countLine).toBeEmptyDOMElement();
    expect(row).not.toContainElement(countLine);

    await user.type(screen.getByRole("searchbox", { name: "Search students" }), "riya");

    expect(screen.getByRole("group", { name: "Student actions" })).toBe(group);
    expect(group.parentElement).toBe(row);
    expect(actionNames()).toEqual(["Bulk Upload", "Download List", "Add Student"]);
    expect(screen.getByTestId("enrollment-filtered-count")).toBe(countLine);
    expect(countLine).toHaveTextContent("Showing 1 of 2 students");
    expect(row).not.toContainElement(countLine);

    await user.clear(screen.getByRole("searchbox", { name: "Search students" }));
    expect(countLine).toBeEmptyDOMElement();
    expect(screen.queryByText(/Showing \d+ of \d+ students/)).not.toBeInTheDocument();
  });

  it("groups only Download List for a read-only PMU and no actions group without any", () => {
    const { rerender } = render(
      <EnrollmentTabContent {...baseProps} canEdit={false} canEditStudent={false} canAddStudent={false} canDownloadList />,
    );
    expect(
      within(screen.getByRole("group", { name: "Student actions" }))
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Download List"]);

    rerender(<EnrollmentTabContent {...baseProps} canAddStudent={false} />);
    expect(screen.queryByRole("group", { name: "Student actions" })).not.toBeInTheDocument();
  });

  it("shows the Showing X of Y line only while a filter is active", async () => {
    const user = userEvent.setup();
    render(
      <EnrollmentTabContent
        {...baseProps}
        activeStudents={[
          { grade: 11, stream: "engineering", student_program_ids: [64] },
          { grade: 12, stream: "medical", student_program_ids: [64] },
        ] as never}
      />,
    );
    const countLine = screen.getByTestId("enrollment-filtered-count");
    expect(countLine).toBeEmptyDOMElement();

    await user.selectOptions(screen.getByLabelText("Filter by Grade:"), "12");
    expect(countLine).toHaveTextContent("Showing 1 of 2 students");

    await user.selectOptions(screen.getByLabelText("Filter by Grade:"), "all");
    expect(countLine).toBeEmptyDOMElement();

    await user.selectOptions(screen.getByLabelText("Filter by Exam Preparing For:"), "medical");
    expect(countLine).toHaveTextContent("Showing 1 of 2 students");
  });

  it("shows the roster search only for NVS and passes the query to the table", async () => {
    const user = userEvent.setup();
    render(
      <EnrollmentTabContent
        {...baseProps}
        programs={[program(PROGRAM_IDS.NVS, "JNV NVS"), program(PROGRAM_IDS.COE, "JNV CoE")]}
      />,
    );

    await user.type(screen.getByRole("searchbox", { name: "Search students" }), "riya");
    expect(screen.getByTestId("student-table")).toHaveAttribute("data-search", "riya");

    await user.click(screen.getByRole("button", { name: "JNV CoE" }));
    expect(screen.queryByRole("searchbox", { name: "Search students" })).not.toBeInTheDocument();
    expect(screen.getByTestId("student-table")).toHaveAttribute("data-search", "");

    await user.click(screen.getByRole("button", { name: "JNV NVS" }));
    expect(screen.getByRole("searchbox", { name: "Search students" })).toHaveValue("");
    expect(screen.getByTestId("student-table")).toHaveAttribute("data-search", "");
  });

  it("counts the roster search in Showing X of Y and Download List but not in card counts", async () => {
    const downloads = catchDownloads();
    const user = userEvent.setup();
    render(
      <EnrollmentTabContent
        {...baseProps}
        activeStudents={[
          { first_name: "Riya", last_name: "Verma", student_id: "2028001", grade: 11, stream: "engineering", student_program_ids: [64] },
          { first_name: "Kabir", last_name: "Rao", student_id: "2028002", grade: 11, stream: "engineering", student_program_ids: [64] },
          { first_name: "Meera", last_name: "Iyer", student_id: "2028003", grade: 12, stream: null, student_program_ids: [64] },
        ] as never}
      />,
    );

    await user.selectOptions(screen.getByLabelText("Filter by Grade:"), "11");
    await user.type(screen.getByRole("searchbox", { name: "Search students" }), " RIYA ");

    expect(screen.getByText("Showing 1 of 3 students")).toBeInTheDocument();
    expect(screen.getByTestId("enrollment-stats-total")).toHaveTextContent("2");

    await user.click(screen.getByRole("button", { name: "Download List" }));
    expect(downloads).toEqual([{ url: EXPORT_URL, method: "post", target: "", body: { grade: "11", search: "RIYA" } }]);
  });

  it("counts flagged students within the grade and stream filters", async () => {
    const student = (id: string, stream: string) =>
      ({
        group_user_id: `gu-${id}`,
        student_pk_id: id,
        grade: 11,
        stream,
        program_id: PROGRAM_IDS.COE,
        student_program_ids: [PROGRAM_IDS.COE],
      }) as unknown as Student;
    const flag = (studentPkId: string) => ({
      id: Number(studentPkId),
      student_pk_id: studentPkId,
      status: "open",
      raised_by_email: "t@x",
      inserted_at: "2026-09-25T05:00:00Z",
      resolved_at: null,
      updates: [],
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => ({
        ok: true,
        json: async () =>
          url.includes("intervention-flags") ? { flags: [flag("1"), flag("3")] } : { consent: {} },
      })),
    );
    const user = userEvent.setup();
    render(
      <EnrollmentTabContent
        {...baseProps}
        programs={[program(PROGRAM_IDS.COE, "JNV CoE")]}
        userProgramIds={[PROGRAM_IDS.COE]}
        activeStudents={[student("1", "medical"), student("2", "medical"), student("3", "engineering")]}
      />,
    );

    expect(await screen.findByLabelText("Needs intervention only (2)")).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Filter by Stream:"), "medical");
    expect(screen.getByLabelText("Needs intervention only (1)")).toBeInTheDocument();
    await user.click(screen.getByLabelText("Needs intervention only (1)"));
    expect(screen.getByText("Showing 1 of 3 students")).toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it("hides Intervention Flags and skips the flags fetch while the NVS card is selected", async () => {
    const fetchMock = vi.fn(async (url: string) => ({
      ok: true,
      json: async () =>
        url.includes("intervention-flags")
          ? {
              flags: [
                {
                  id: 1,
                  student_pk_id: "1",
                  status: "open",
                  raised_by_email: "t@x",
                  inserted_at: "2026-09-25T05:00:00Z",
                  resolved_at: null,
                  updates: [],
                },
              ],
            }
          : { consent: {} },
    }));
    vi.stubGlobal("fetch", fetchMock);
    const flagsCalls = () =>
      fetchMock.mock.calls.filter(([url]) => url.includes("intervention-flags"));
    const user = userEvent.setup();
    render(
      <EnrollmentTabContent
        {...baseProps}
        programs={[program(PROGRAM_IDS.NVS, "JNV NVS"), program(PROGRAM_IDS.COE, "JNV CoE")]}
        userProgramIds={[PROGRAM_IDS.NVS, PROGRAM_IDS.COE]}
      />,
    );

    // render() flushes effects, so a flags fetch would have fired by now.
    expect(flagsCalls()).toHaveLength(0);
    expect(screen.queryByLabelText(/Needs intervention only/)).not.toBeInTheDocument();
    expect(screen.getByTestId("student-table")).toHaveAttribute("data-flags-shown", "false");

    await user.click(screen.getByRole("button", { name: "JNV CoE" }));

    expect(await screen.findByLabelText("Needs intervention only (0)")).toBeInTheDocument();
    expect(flagsCalls()).toHaveLength(1);
    expect(screen.getByTestId("student-table")).toHaveAttribute("data-flags-shown", "true");
    vi.unstubAllGlobals();
  });

  describe("flag deep link (?flag=<id>)", () => {
    const coeStudent = {
      group_user_id: "gu-11",
      student_pk_id: "11",
      first_name: "Asha",
      last_name: "Verma",
      grade: 11,
      program_id: PROGRAM_IDS.COE,
      student_program_ids: [PROGRAM_IDS.COE],
    } as unknown as Student;
    const nodalStudent = {
      group_user_id: "gu-22",
      student_pk_id: "22",
      first_name: "Bina",
      last_name: "Rao",
      grade: 12,
      program_id: PROGRAM_IDS.NODAL,
      student_program_ids: [PROGRAM_IDS.NODAL],
    } as unknown as Student;
    const nvsStudent = {
      group_user_id: "gu-33",
      student_pk_id: "33",
      first_name: "Chetan",
      last_name: "Das",
      grade: 11,
      program_id: PROGRAM_IDS.NVS,
      student_program_ids: [PROGRAM_IDS.NVS],
    } as unknown as Student;
    const flag = (id: number, studentPkId: string) => ({
      id,
      student_pk_id: studentPkId,
      status: "open",
      raised_by_email: "pm@example.com",
      inserted_at: "2026-09-25T05:00:00Z",
      resolved_at: null,
      updates: [],
    });

    function renderWithFlags(search: string) {
      urlState.search = search;
      window.history.replaceState(null, "", `/school/14061?${search}`);
      const fetchMock = vi.fn(async (url: string) => ({
        ok: true,
        json: async () =>
          url.includes("intervention-flags")
            ? { flags: [flag(501, "11"), flag(502, "22"), flag(503, "33")] }
            : { consent: {} },
      }));
      vi.stubGlobal("fetch", fetchMock);
      render(
        <EnrollmentTabContent
          {...baseProps}
          programs={[
            program(PROGRAM_IDS.COE, "JNV CoE"),
            program(PROGRAM_IDS.NODAL, "JNV Nodal"),
            program(PROGRAM_IDS.NVS, "JNV NVS"),
          ]}
          userProgramIds={[PROGRAM_IDS.COE, PROGRAM_IDS.NODAL, PROGRAM_IDS.NVS]}
          activeStudents={[coeStudent, nodalStudent, nvsStudent]}
        />,
      );
      return fetchMock;
    }

    afterEach(() => {
      vi.unstubAllGlobals();
      window.history.replaceState(null, "", "/");
    });

    it("opens the flagged Student's modal on their programme card once flags load", async () => {
      renderWithFlags("tab=enrollment&flag=502");

      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByRole("heading", { name: "Bina Rao" })).toBeInTheDocument();
      expect(screen.getByTestId("student-table")).toHaveAttribute(
        "data-program",
        String(PROGRAM_IDS.NODAL),
      );
    });

    it("drops `flag` from the URL once consumed, keeping the other params", async () => {
      renderWithFlags("tab=enrollment&grade=12&flag=502");

      await screen.findByRole("dialog");
      expect(window.location.pathname).toBe("/school/14061");
      expect(window.location.search).toBe("?tab=enrollment&grade=12");
    });

    it("does not reopen when the tab remounts after the dialog is closed", async () => {
      // SchoolTabs unmounts the Enrollment tab when another tab is shown and
      // mounts it afresh on the way back, reading the URL as it then stands.
      const user = userEvent.setup();
      const fetchMock = renderWithFlags("tab=enrollment&flag=502");
      const flagsCalls = () =>
        fetchMock.mock.calls.filter(([url]) => url.includes("intervention-flags"));

      const dialog = await screen.findByRole("dialog");
      await user.click(within(dialog).getByRole("button", { name: "Close" }));
      cleanup();

      urlState.search = window.location.search.slice(1);
      expect(urlState.search).toBe("tab=enrollment");
      render(
        <EnrollmentTabContent
          {...baseProps}
          programs={[
            program(PROGRAM_IDS.COE, "JNV CoE"),
            program(PROGRAM_IDS.NODAL, "JNV Nodal"),
            program(PROGRAM_IDS.NVS, "JNV NVS"),
          ]}
          userProgramIds={[PROGRAM_IDS.COE, PROGRAM_IDS.NODAL, PROGRAM_IDS.NVS]}
          activeStudents={[coeStudent, nodalStudent, nvsStudent]}
        />,
      );

      await vi.waitFor(() => expect(flagsCalls()).toHaveLength(2));
      expect(await screen.findByLabelText("Needs intervention only (1)")).toBeInTheDocument();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it.each([
      ["an unknown id (e.g. another School's flag)", "999"],
      ["a non-numeric id", "abc"],
      ["a partly numeric id", "502x"],
      ["the id of a flag on the hidden JNV NVS card", "503"],
    ])("ignores %s: no dialog, the tab renders normally, `flag` is dropped", async (_label, id) => {
      const fetchMock = renderWithFlags(`tab=enrollment&flag=${id}`);

      expect(await screen.findByLabelText("Needs intervention only (1)")).toBeInTheDocument();
      await vi.waitFor(() => expect(window.location.search).toBe("?tab=enrollment"));
      expect(
        fetchMock.mock.calls.filter(([url]) => url.includes("intervention-flags")),
      ).toHaveLength(1);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(screen.getByTestId("student-table")).toHaveAttribute(
        "data-program",
        String(PROGRAM_IDS.COE),
      );
    });

    it("stays closed after the dialog is closed, even when the flags reload", async () => {
      const user = userEvent.setup();
      const fetchMock = renderWithFlags("tab=enrollment&flag=502");
      const flagsCalls = () =>
        fetchMock.mock.calls.filter(([url]) => url.includes("intervention-flags"));

      const dialog = await screen.findByRole("dialog");
      await user.click(within(dialog).getByRole("button", { name: "Close" }));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

      // Leaving for the NVS card and coming back refetches the flags.
      await user.click(screen.getByRole("button", { name: "JNV NVS" }));
      await user.click(screen.getByRole("button", { name: "JNV Nodal" }));
      await vi.waitFor(() => expect(flagsCalls()).toHaveLength(2));
      expect(await screen.findByLabelText("Needs intervention only (1)")).toBeInTheDocument();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(screen.getByTestId("student-table")).toHaveAttribute(
        "data-program",
        String(PROGRAM_IDS.NODAL),
      );
    });
  });
});

// ─── Data completeness table (#468) ─────────────────────────────────────────

describe("EnrollmentTabContent - data completeness", () => {
  // Two CoE Students, one in Grade 11 and one in Grade 12: one missing an
  // Address, both missing every document. Only the Grade 12 Student is
  // expected to have registered for JEE Mains this year (#468 review).
  function centreStudent(overrides: Partial<Student> = {}): Student {
    return {
      group_user_id: `gu-${overrides.student_pk_id ?? "1"}`,
      user_id: `u-${overrides.student_pk_id ?? "1"}`,
      student_pk_id: "1",
      first_name: "Aarav",
      last_name: "Sharma",
      phone: "9876543210",
      email: null,
      date_of_birth: "2009-05-15",
      student_id: "STU001",
      pen_number: "12345678901",
      apaar_id: "APAAR001",
      // A reserved category and both uniform sizes, so these fixtures are
      // complete bar what each test blanks out.
      category: "OBC",
      stream: "science",
      gender: "Male",
      tshirt_size: "M",
      track_pant_size: "M",
      board_stream: "PCM",
      address: "12 Main Road",
      father_name: "Suresh",
      mother_name: "Sunita",
      annual_family_income: "1 - 3 Lakhs",
      exam_records: [],
      program_name: "JNV CoE",
      program_id: PROGRAM_IDS.COE,
      student_program_ids: [PROGRAM_IDS.COE],
      grade: 11,
      grade_id: "g-11",
      status: null,
      updated_at: null,
      ...overrides,
    } as Student;
  }

  const centreProps = {
    ...baseProps,
    programs: [program(PROGRAM_IDS.COE, "JNV CoE")],
    userProgramIds: [PROGRAM_IDS.COE],
    activeStudents: [
      centreStudent({ student_pk_id: "1", address: null }),
      centreStudent({ student_pk_id: "2", grade: 12 }),
    ],
  };

  function stubFetch(documents: Record<string, string[]> = { "1": [], "2": [] }) {
    const fetchMock = vi.fn(async (url: string) => ({
      ok: true,
      json: async () =>
        url.includes("document-status")
          ? { documents }
          : url.includes("intervention-flags")
            ? { flags: [] }
            : { consent: {} },
    }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("replaces the Admission row for a physical centre", async () => {
    stubFetch();
    render(<EnrollmentTabContent {...centreProps} />);

    expect(await screen.findByTestId("data-completeness")).toBeInTheDocument();
    expect(screen.queryByTestId("admission-stats-row")).not.toBeInTheDocument();
  });

  it("reads the School's documents once, not once per Student", async () => {
    const fetchMock = stubFetch();
    render(<EnrollmentTabContent {...centreProps} />);

    await screen.findByTestId("data-completeness");
    expect(
      fetchMock.mock.calls.filter(([url]) => url.includes("document-status")),
    ).toHaveLength(1);
    expect(
      fetchMock.mock.calls.filter(([url]) => url.includes("consent-status")),
    ).toHaveLength(0);
  });

  it("counts the Students missing each item", async () => {
    stubFetch();
    render(<EnrollmentTabContent {...centreProps} />);

    await screen.findByTestId("data-completeness");
    expect(
      screen.getByRole("button", { name: "1 of 2 students missing Address" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "2 of 2 students missing Signed undertaking - Parent",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "1 of 1 students missing JEE Mains" }),
    ).toBeInTheDocument();
  });

  it("narrows the roster to the Students behind a chip, then clears", async () => {
    stubFetch();
    const user = userEvent.setup();
    render(<EnrollmentTabContent {...centreProps} />);

    await screen.findByTestId("data-completeness");
    expect(screen.getByTestId("student-table")).toHaveAttribute("data-restrict", "none");

    await user.click(
      screen.getByRole("button", { name: "1 of 2 students missing Address" }),
    );

    expect(screen.getByTestId("student-table")).toHaveAttribute("data-restrict", "gu-1");
    expect(screen.getByTestId("enrollment-filtered-count")).toHaveTextContent(
      "Showing 1 of 2 students",
    );
    const bar = screen.getByTestId("completeness-filter-bar");
    expect(within(bar).getByText("Missing Address")).toBeInTheDocument();

    await user.click(within(bar).getByRole("button", { name: "Clear" }));
    expect(screen.getByTestId("student-table")).toHaveAttribute("data-restrict", "none");
  });

  it("opens a group label to everyone missing anything in it", async () => {
    stubFetch({ "1": [], "2": [] });
    const user = userEvent.setup();
    render(<EnrollmentTabContent {...centreProps} />);

    await screen.findByTestId("data-completeness");
    await user.click(screen.getByRole("button", { name: /^Info/ }));

    // Only the Student with no Address is missing any Info field.
    expect(screen.getByTestId("student-table")).toHaveAttribute("data-restrict", "gu-1");
    expect(
      within(screen.getByTestId("completeness-filter-bar")).getByText(
        "Any info missing",
      ),
    ).toBeInTheDocument();
  });

  it("recounts for the grade filter and clears a filter it empties", async () => {
    stubFetch();
    const user = userEvent.setup();
    render(<EnrollmentTabContent {...centreProps} />);

    await screen.findByTestId("data-completeness");
    await user.click(
      screen.getByRole("button", { name: "1 of 2 students missing Address" }),
    );
    expect(screen.getByTestId("student-table")).toHaveAttribute("data-restrict", "gu-1");

    // Grade 12 holds only the Student whose Address is filled in.
    await user.selectOptions(screen.getByLabelText("Filter by Grade:"), "12");

    expect(screen.queryByTestId("completeness-filter-bar")).not.toBeInTheDocument();
    expect(screen.getByTestId("student-table")).toHaveAttribute("data-restrict", "none");
    expect(
      screen.getByRole("button", {
        name: "1 of 1 students missing Signed undertaking - Parent",
      }),
    ).toBeInTheDocument();
  });

  it("passes a failed exam read through to the Exams row", async () => {
    stubFetch();
    render(<EnrollmentTabContent {...centreProps} examRecordsFailed />);

    await screen.findByTestId("data-completeness");
    expect(
      screen.getByText("Exams couldn't be loaded. Reload to try again."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /students missing JEE Mains/ }),
    ).not.toBeInTheDocument();
  });

  it("keeps a filter the grade change still leaves someone in", async () => {
    stubFetch();
    const user = userEvent.setup();
    render(<EnrollmentTabContent {...centreProps} />);

    await screen.findByTestId("data-completeness");
    await user.click(
      screen.getByRole("button", { name: "1 of 1 students missing JEE Mains" }),
    );
    await user.selectOptions(screen.getByLabelText("Filter by Grade:"), "12");

    expect(screen.getByTestId("student-table")).toHaveAttribute("data-restrict", "gu-2");
    expect(
      within(screen.getByTestId("completeness-filter-bar")).getByText(
        "1 of 1 Grade 12 students",
      ),
    ).toBeInTheDocument();
  });
});

// ─── Data completeness section for JNV NVS (#645) ───────────────────────────

describe("EnrollmentTabContent - NVS data completeness", () => {
  // An NVS Student with all 13 Required Details; each fixture blanks some out.
  function nvsStudent(
    id: string,
    first_name: string,
    grade: number,
    stream: string,
    blanks: Partial<Student> = {},
  ): Student {
    return {
      group_user_id: `gu-${id}`,
      user_id: `u-${id}`,
      student_pk_id: id,
      first_name,
      last_name: "Das",
      phone: "9876543210",
      date_of_birth: "2009-05-15",
      student_id: `2028${id}`,
      category: "OBC",
      physically_handicapped: false,
      stream,
      gender: "Female",
      annual_family_income: "1 - 3 Lakhs",
      board_stream: "PCM",
      g10_board: "CBSE",
      percentage_in_grade_10_math: "88",
      percentage_in_grade_10_science: "91",
      program_name: "JNV NVS",
      program_id: PROGRAM_IDS.NVS,
      student_program_ids: [PROGRAM_IDS.NVS],
      grade,
      grade_id: `g-${grade}`,
      status: null,
      updated_at: null,
      ...blanks,
    } as Student;
  }

  // Counted by hand. Six Students count (Farid is in Grade 10): two complete
  // (33%), four incomplete. CWSN 3, Gender 2, Board Stream 1 = 6 empty of
  // 6 x 13 = 78 slots, so 92% filled and ten details nobody is missing.
  const noCwsn = { physically_handicapped: null };
  const asha = nvsStudent("1", "Asha", 11, "engineering");
  const bina = nvsStudent("2", "Bina", 11, "engineering", { ...noCwsn, gender: null });
  const chetan = nvsStudent("3", "Chetan", 11, "medical", noCwsn);
  const dev = nvsStudent("4", "Dev", 12, "engineering", { gender: "", board_stream: null });
  const esha = nvsStudent("5", "Esha", 12, "medical", noCwsn);
  const gita = nvsStudent("6", "Gita", 12, "engineering");
  const farid = nvsStudent("7", "Farid", 10, "engineering", { gender: null });
  const roster = [asha, bina, chetan, dev, esha, gita, farid];

  const nvsProps = { ...baseProps, activeStudents: roster };

  const section = () => screen.getByTestId("data-completeness");
  const inSection = () => within(section());
  const restricted = () =>
    screen.getByTestId("student-table").getAttribute("data-restrict");

  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.resetAllMocks();
    urlState.search = "";
    fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({}) }));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("replaces the Admission row and reads neither consents nor documents", async () => {
    render(<EnrollmentTabContent {...nvsProps} />);

    expect(inSection().getByRole("heading", { name: "Data completeness" })).toBeInTheDocument();
    expect(
      inSection().getByText("All 13 details are required for every Grade 11 and 12 student."),
    ).toBeInTheDocument();
    expect(
      inSection().getByText(
        "The number on each detail is how many students are missing it. Click a detail to see those students.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("Admission")).not.toBeInTheDocument();
    expect(screen.queryByText("% Info")).not.toBeInTheDocument();
    expect(screen.queryByText("% Docs")).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // The chips in the Info row, as "label count", in the order shown.
  const chips = () =>
    within(screen.getByTestId("completeness-row-info"))
      .getAllByRole("button")
      .slice(1)
      .map((chip) => chip.textContent);
  const chip = (name: string) => inSection().getByRole("button", { name });

  it("counts the Grade 11 and 12 Students in view, worst detail first", () => {
    render(<EnrollmentTabContent {...nvsProps} />);

    expect(inSection().getByText("2 of 6 students have every detail (33%)")).toBeInTheDocument();
    expect(chip("Incomplete: 4 of 6 students")).toHaveTextContent("Incomplete4");
    expect(chips()).toEqual(["CWSN3", "Gender2", "Board Stream1"]);
    expect(inSection().getByRole("button", { name: /^Info/ })).toHaveTextContent("92%");
    expect(inSection().getByText("✓ 10 complete")).toHaveAttribute(
      "title",
      "Student Name, Grade, Date of Birth, Category, Parents Phone Number, Exam Preparing For, " +
        "Annual Family Income, G10 board, Grade 10 % in Maths, Grade 10 % in Science",
    );
    expect(screen.queryByTestId("completeness-row-documents")).not.toBeInTheDocument();
    expect(screen.queryByTestId("completeness-row-exams")).not.toBeInTheDocument();
  });

  it("says who is missing a detail on hover, and colours the count by share", () => {
    render(<EnrollmentTabContent {...nvsProps} />);

    const cwsn = chip("3 of 6 students missing CWSN");
    expect(cwsn).toHaveAttribute("title", "3 of 6 students missing CWSN");
    // Half is red, a third amber, a sixth grey.
    expect(within(cwsn).getByText("3")).toHaveClass("text-danger");
    expect(
      within(chip("2 of 6 students missing Gender")).getByText("2"),
    ).toHaveClass("text-warning-text");
    expect(
      within(chip("1 of 6 students missing Board Stream")).getByText("1"),
    ).toHaveClass("text-text-muted");
  });

  it("recounts for the grade, exam and search filters, leaving the summary card on grade and exam", async () => {
    const user = userEvent.setup();
    render(<EnrollmentTabContent {...nvsProps} />);
    const grade = screen.getByLabelText("Filter by Grade:");
    const exam = screen.getByLabelText("Filter by Exam Preparing For:");

    // Dev misses Gender and Board Stream, Esha CWSN: one each, in list order.
    await user.selectOptions(grade, "12");
    expect(
      inSection().getByText("1 of 3 Grade 12 students have every detail (33%)"),
    ).toBeInTheDocument();
    expect(chips()).toEqual(["Gender1", "CWSN1", "Board Stream1"]);

    await user.selectOptions(grade, "all");
    await user.selectOptions(exam, "engineering");
    expect(inSection().getByText("2 of 4 students have every detail (50%)")).toBeInTheDocument();
    expect(chips()).toEqual(["Gender2", "CWSN1", "Board Stream1"]);
    // Five engineering Students on the card: the section leaves Farid out.
    expect(screen.getByTestId("enrollment-stats-total")).toHaveTextContent("5");

    await user.type(screen.getByRole("searchbox", { name: "Search students" }), "bina");
    expect(inSection().getByText("0 of 1 students have every detail (0%)")).toBeInTheDocument();
    expect(chips()).toEqual(["Gender1", "CWSN1"]);
    expect(screen.getByTestId("enrollment-stats-total")).toHaveTextContent("5");
  });

  it("narrows the cards to a chip's Students; Clear and a second click undo it", async () => {
    const user = userEvent.setup();
    render(<EnrollmentTabContent {...nvsProps} />);

    await user.click(chip("3 of 6 students missing CWSN"));
    expect(restricted()).toBe("gu-2,gu-3,gu-5");
    const bar = () => screen.getByTestId("completeness-filter-bar");
    expect(bar()).toHaveTextContent("Missing CWSN·3 of 6 students");
    expect(chip("3 of 6 students missing CWSN")).toHaveAttribute("aria-pressed", "true");

    await user.click(within(bar()).getByRole("button", { name: "Clear" }));
    expect(restricted()).toBe("none");
    expect(screen.queryByTestId("completeness-filter-bar")).not.toBeInTheDocument();

    await user.click(chip("2 of 6 students missing Gender"));
    expect(restricted()).toBe("gu-2,gu-4");
    await user.click(chip("2 of 6 students missing Gender"));
    expect(restricted()).toBe("none");
  });

  it.each([
    ["Incomplete", /^Incomplete/],
    ["the Info label", /^Info/],
  ])("narrows the cards to everyone missing anything from %s", async (_label, name) => {
    const user = userEvent.setup();
    render(<EnrollmentTabContent {...nvsProps} />);

    await user.click(inSection().getByRole("button", { name }));
    expect(restricted()).toBe("gu-2,gu-3,gu-4,gu-5");
    expect(screen.getByTestId("completeness-filter-bar")).toHaveTextContent(
      "Incomplete·4 of 6 students",
    );

    await user.click(inSection().getByRole("button", { name }));
    expect(restricted()).toBe("none");
  });

  it("downloads the list on screen: grade, exam, search and the missing filter", async () => {
    const downloads = catchDownloads();
    const user = userEvent.setup();
    render(<EnrollmentTabContent {...nvsProps} />);
    const requested = async () => {
      await user.click(screen.getByRole("button", { name: "Download List" }));
      const { url, body } = downloads.at(-1)!;
      expect(url).toBe(EXPORT_URL);
      return body;
    };

    await user.selectOptions(screen.getByLabelText("Filter by Grade:"), "11");
    await user.selectOptions(
      screen.getByLabelText("Filter by Exam Preparing For:"),
      "engineering",
    );
    await user.type(screen.getByRole("searchbox", { name: "Search students" }), "bina das");
    await user.click(chip("1 of 1 students missing CWSN"));
    expect(await requested()).toEqual({
      grade: "11",
      stream: "engineering",
      search: "bina das",
      missing: "info:physically_handicapped",
    });

    await user.click(inSection().getByRole("button", { name: /^Incomplete/ }));
    expect(await requested()).toMatchObject({ missing: "group:info" });

    await user.click(
      within(screen.getByTestId("completeness-filter-bar")).getByRole("button", { name: "Clear" }),
    );
    await user.clear(screen.getByRole("searchbox", { name: "Search students" }));
    expect(await requested()).toEqual({ grade: "11", stream: "engineering" });
  });

  it("keeps a filter a grade change leaves someone in, and clears one it empties", async () => {
    const user = userEvent.setup();
    render(<EnrollmentTabContent {...nvsProps} />);
    const grade = screen.getByLabelText("Filter by Grade:");

    await user.click(chip("3 of 6 students missing CWSN"));
    await user.selectOptions(grade, "11");
    expect(restricted()).toBe("gu-2,gu-3");
    expect(screen.getByTestId("completeness-filter-bar")).toHaveTextContent(
      "Missing CWSN·2 of 3 Grade 11 students",
    );

    await user.selectOptions(grade, "12");
    await user.click(chip("1 of 3 students missing Board Stream"));
    await user.selectOptions(grade, "11");
    expect(restricted()).toBe("none");
    expect(screen.queryByTestId("completeness-filter-bar")).not.toBeInTheDocument();
  });

  it("clears a filter an exam change empties", async () => {
    const user = userEvent.setup();
    render(<EnrollmentTabContent {...nvsProps} />);

    await user.click(chip("1 of 6 students missing Board Stream"));
    await user.selectOptions(screen.getByLabelText("Filter by Exam Preparing For:"), "medical");

    expect(restricted()).toBe("none");
    expect(screen.queryByTestId("completeness-filter-bar")).not.toBeInTheDocument();
  });

  it("clears the filter when the Program changes", async () => {
    const user = userEvent.setup();
    render(
      <EnrollmentTabContent
        {...nvsProps}
        programs={[program(PROGRAM_IDS.NVS, "JNV NVS"), program(PROGRAM_IDS.COE, "JNV CoE")]}
      />,
    );

    await user.click(chip("3 of 6 students missing CWSN"));
    await user.click(screen.getByRole("button", { name: "JNV CoE" }));
    expect(restricted()).toBe("none");

    await user.click(screen.getByRole("button", { name: "JNV NVS" }));
    expect(restricted()).toBe("none");
    expect(screen.queryByTestId("completeness-filter-bar")).not.toBeInTheDocument();
  });

  it("clears the filter once refreshed roster data leaves it matching nobody", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<EnrollmentTabContent {...nvsProps} />);
    await user.click(chip("2 of 6 students missing Gender"));

    // Dev's Gender is filled in: Bina still holds the filter open.
    const devFilled = { ...dev, gender: "Male" };
    rerender(
      <EnrollmentTabContent
        {...nvsProps}
        activeStudents={[asha, bina, chetan, devFilled, esha, gita, farid]}
      />,
    );
    expect(restricted()).toBe("gu-2");

    rerender(
      <EnrollmentTabContent
        {...nvsProps}
        activeStudents={[asha, { ...bina, gender: "Female" }, chetan, devFilled, esha, gita, farid]}
      />,
    );
    expect(restricted()).toBe("none");
    expect(screen.queryByTestId("completeness-filter-bar")).not.toBeInTheDocument();
  });

  it("clears the filter when refreshed data takes the JNV NVS card away", async () => {
    const user = userEvent.setup();
    const coe = program(PROGRAM_IDS.COE, "JNV CoE");
    const { rerender } = render(
      <EnrollmentTabContent
        {...nvsProps}
        programs={[program(PROGRAM_IDS.NVS, "JNV NVS"), coe]}
      />,
    );
    await user.click(chip("3 of 6 students missing CWSN"));

    rerender(<EnrollmentTabContent {...nvsProps} programs={[coe]} activeStudents={[]} />);

    expect(restricted()).toBe("none");
    expect(screen.queryByTestId("completeness-filter-bar")).not.toBeInTheDocument();
  });

  it("keeps naming the filter at 0 while a search leaves it matching nobody", async () => {
    const user = userEvent.setup();
    render(<EnrollmentTabContent {...nvsProps} />);
    const search = screen.getByRole("searchbox", { name: "Search students" });

    await user.click(chip("3 of 6 students missing CWSN"));
    await user.type(search, "asha");
    expect(screen.getByTestId("completeness-filter-bar")).toHaveTextContent(
      "Missing CWSN·0 of 1 students",
    );

    await user.clear(search);
    expect(restricted()).toBe("gu-2,gu-3,gu-5");
  });

  it("shows no percentage and no chips without a Grade 11 or 12 Student in view", async () => {
    const user = userEvent.setup();
    render(<EnrollmentTabContent {...nvsProps} />);

    await user.selectOptions(screen.getByLabelText("Filter by Grade:"), "10");

    expect(
      inSection().getByText("All 13 details are required for every Grade 11 and 12 student."),
    ).toBeInTheDocument();
    expect(
      inSection().getByText(/^The number on each detail is how many students are missing it\./),
    ).toBeInTheDocument();
    expect(inSection().getByText("0 of 0 students have every detail")).toBeInTheDocument();
    expect(section()).not.toHaveTextContent("%");
    expect(
      inSection().getAllByRole("button").map((button) => button.textContent),
    ).toEqual(["Hide"]);
  });

  it("gives a view-only account the section and its chips", async () => {
    const user = userEvent.setup();
    render(
      <EnrollmentTabContent
        {...nvsProps}
        canEdit={false}
        canEditStudent={false}
        canAddStudent={false}
      />,
    );

    await user.click(chip("1 of 6 students missing Board Stream"));
    expect(restricted()).toBe("gu-4");
  });

  it("hides and shows the section's body", async () => {
    const user = userEvent.setup();
    render(<EnrollmentTabContent {...nvsProps} />);

    await user.click(inSection().getByRole("button", { name: "Hide" }));
    expect(inSection().queryByText(/have every detail/)).not.toBeInTheDocument();
    await user.click(inSection().getByRole("button", { name: "Show" }));
    expect(inSection().getByText(/have every detail/)).toBeInTheDocument();
  });
});

describe("EnrollmentTabContent - filter dropdown counts", () => {
  // Counted by hand. Grade 11: Asha and Bina engineering, Chetan medical.
  // Grade 12: Dev engineering, Esha with no exam.
  function rosterFor(programId: number): Student[] {
    return (
      [
        ["1", "Asha", 11, "engineering"],
        ["2", "Bina", 11, "Engineering "],
        ["3", "Chetan", 11, "medical"],
        ["4", "Dev", 12, "engineering"],
        ["5", "Esha", 12, null],
      ] as const
    ).map(
      ([id, first_name, grade, stream]) =>
        ({
          group_user_id: `gu-${id}`,
          student_pk_id: id,
          first_name,
          last_name: "Das",
          grade,
          stream,
          program_id: programId,
          student_program_ids: [programId],
        }) as Student,
    );
  }

  const nvsProps = { ...baseProps, activeStudents: rosterFor(PROGRAM_IDS.NVS) };

  const gradeFilter = () => screen.getByLabelText("Filter by Grade:");
  const examFilter = () => screen.getByLabelText("Filter by Exam Preparing For:");
  const optionTexts = (select: HTMLElement) =>
    within(select)
      .getAllByRole("option")
      .map((option) => option.textContent);

  beforeEach(() => {
    vi.resetAllMocks();
    urlState.search = "";
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({}) })));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("counts each NVS grade within the chosen exam", async () => {
    const user = userEvent.setup();
    render(<EnrollmentTabContent {...nvsProps} />);
    expect(optionTexts(gradeFilter())).toEqual(["All Grades (5)", "Grade 11 (3)", "Grade 12 (2)"]);

    await user.selectOptions(examFilter(), "engineering");
    expect(optionTexts(gradeFilter())).toEqual(["All Grades (3)", "Grade 11 (2)", "Grade 12 (1)"]);
    // The exam dropdown's own choice does not narrow its own counts.
    expect(optionTexts(examFilter())).toEqual([
      "All Streams (5)",
      "Engineering (3)",
      "Medical (1)",
      "Not set (1)",
    ]);
  });

  it("counts each NVS exam, and Not set, within the chosen grade", async () => {
    const user = userEvent.setup();
    render(<EnrollmentTabContent {...nvsProps} />);

    await user.selectOptions(gradeFilter(), "12");
    // Nobody in Grade 12 prepares for Medical: it stays listed at 0.
    expect(optionTexts(examFilter())).toEqual([
      "All Streams (2)",
      "Engineering (1)",
      "Medical (0)",
      "Not set (1)",
    ]);
    expect(optionTexts(gradeFilter())).toEqual(["All Grades (5)", "Grade 11 (3)", "Grade 12 (2)"]);

    await user.selectOptions(gradeFilter(), "11");
    expect(optionTexts(examFilter())).toEqual([
      "All Streams (3)",
      "Engineering (2)",
      "Medical (1)",
      "Not set (0)",
    ]);
  });

  it("narrows both NVS dropdowns' counts to the search, on top of each other's choice", async () => {
    const user = userEvent.setup();
    render(<EnrollmentTabContent {...nvsProps} />);
    const search = screen.getByRole("searchbox", { name: "Search students" });

    // "e" is in Chetan, Dev and Esha.
    await user.type(search, "e");
    expect(optionTexts(gradeFilter())).toEqual(["All Grades (3)", "Grade 11 (1)", "Grade 12 (2)"]);
    expect(optionTexts(examFilter())).toEqual([
      "All Streams (3)",
      "Engineering (1)",
      "Medical (1)",
      "Not set (1)",
    ]);

    await user.selectOptions(gradeFilter(), "12");
    await user.selectOptions(examFilter(), "engineering");
    expect(optionTexts(gradeFilter())).toEqual(["All Grades (1)", "Grade 11 (0)", "Grade 12 (1)"]);
    expect(optionTexts(examFilter())).toEqual([
      "All Streams (2)",
      "Engineering (1)",
      "Medical (0)",
      "Not set (1)",
    ]);
  });

  it("keeps an NVS option selected and listed when its count drops to 0", async () => {
    const user = userEvent.setup();
    render(<EnrollmentTabContent {...nvsProps} />);

    await user.selectOptions(gradeFilter(), "12");
    await user.selectOptions(examFilter(), "medical");
    expect(gradeFilter()).toHaveDisplayValue("Grade 12 (0)");
    expect(examFilter()).toHaveDisplayValue("Medical (0)");
    expect(screen.getByText("Showing 0 of 5 students")).toBeInTheDocument();

    await user.type(screen.getByRole("searchbox", { name: "Search students" }), "zzz");
    expect(optionTexts(gradeFilter())).toEqual(["All Grades (0)", "Grade 11 (0)", "Grade 12 (0)"]);
    expect(optionTexts(examFilter())).toEqual([
      "All Streams (0)",
      "Engineering (0)",
      "Medical (0)",
      "Not set (0)",
    ]);
    // The summary card follows the dropdowns only, never the search.
    await user.selectOptions(examFilter(), "engineering");
    expect(screen.getByTestId("enrollment-stats-total")).toHaveTextContent("1");
    expect(screen.getByText("Showing 0 of 5 students")).toBeInTheDocument();
  });

  it("keeps counting every Student in a physical centre's dropdowns", async () => {
    const user = userEvent.setup();
    render(
      <EnrollmentTabContent
        {...baseProps}
        programs={[program(PROGRAM_IDS.COE, "JNV CoE")]}
        userProgramIds={[PROGRAM_IDS.COE]}
        activeStudents={rosterFor(PROGRAM_IDS.COE)}
      />,
    );
    const streamFilter = screen.getByLabelText("Filter by Stream:");

    await user.selectOptions(gradeFilter(), "12");
    await user.selectOptions(streamFilter, "engineering");
    expect(screen.getByText("Showing 1 of 5 students")).toBeInTheDocument();
    expect(optionTexts(gradeFilter())).toEqual(["All Grades (5)", "Grade 11 (3)", "Grade 12 (2)"]);
    expect(optionTexts(streamFilter)).toEqual([
      "All Streams (5)",
      "engineering (3)",
      "medical (1)",
      "No stream (1)",
    ]);
  });
});
