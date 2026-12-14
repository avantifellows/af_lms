import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import AddUserModal from "./AddUserModal";
import { PROGRAM_ID_TO_LABEL, USER_MANAGEMENT_PROGRAM_IDS } from "@/lib/constants";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const regions = ["North", "South", "East", "West"];

const schoolCodeToName: Record<string, string> = {
  SC001: "JNV Alpha",
  SC002: "JNV Beta",
};

const defaultProps = {
  user: null as ComponentProps<typeof AddUserModal>["user"],
  regions,
  schoolCodeToName,
  onClose: vi.fn(),
  onSave: vi.fn(),
};

const editUser = {
  id: 42,
  email: "existing@example.com",
  level: 2,
  role: "program_manager",
  school_codes: null,
  regions: ["North"],
  program_ids: [1, 2],
  read_only: false,
  full_name: null as string | null,
};

function renderModal(overrides: Partial<typeof defaultProps> = {}) {
  const props = { ...defaultProps, onClose: vi.fn(), onSave: vi.fn(), ...overrides };
  const result = render(<AddUserModal {...props} />);
  return { ...result, props };
}

// ---------------------------------------------------------------------------
// Mock fetch
// ---------------------------------------------------------------------------

let mockFetch: ReturnType<typeof vi.fn>;

beforeEach(() => {
  mockFetch = vi.fn();
  vi.stubGlobal("fetch", mockFetch);
});

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// Create mode rendering
// ---------------------------------------------------------------------------

describe("AddUserModal — create mode", () => {
  it("renders 'Add User' title when no user prop", () => {
    renderModal();
    // Title text appears in the heading
    expect(screen.getByRole("heading", { name: "Add User" })).toBeInTheDocument();
  });

  it("renders email input that is editable", () => {
    renderModal();
    const emailInput = document.querySelector('input[type="email"]') as HTMLInputElement;
    expect(emailInput).not.toBeDisabled();
    expect(emailInput.value).toBe("");
  });

  it("renders submit button as 'Add User'", () => {
    renderModal();
    expect(screen.getByRole("button", { name: "Add User" })).toBeInTheDocument();
  });

  it("renders Cancel button", () => {
    renderModal();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });

  it("renders role selector with default 'teacher'", () => {
    renderModal();
    const select = screen.getAllByRole("combobox")[0] as HTMLSelectElement;
    expect(select.value).toBe("teacher");
  });

  it("renders permission level selector with default '1'", () => {
    renderModal();
    const selects = screen.getAllByRole("combobox");
    const levelSelect = selects[1] as HTMLSelectElement;
    expect(levelSelect.value).toBe("1");
  });

  it("renders the shared program checkboxes", () => {
    renderModal();
    expect(screen.getByText("JNV CoE")).toBeInTheDocument();
    expect(screen.getByText("JNV Nodal")).toBeInTheDocument();
    expect(screen.getByText("JNV NVS")).toBeInTheDocument();
    expect(screen.getByText("Punjab CoE")).toBeInTheDocument();
    expect(screen.getByText("Punjab Nodal")).toBeInTheDocument();
    expect(screen.getByText("EMRS CoE")).toBeInTheDocument();
    expect(screen.getByText("Uttarakhand CoE")).toBeInTheDocument();
    expect(screen.getByText("Maharashtra Coaching Test Prep")).toBeInTheDocument();
  });

  it("renders assignable programs in the shared constant's order", () => {
    renderModal();

    const renderedProgramLabels = screen.getAllByRole("checkbox")
      .map((checkbox) => checkbox.closest("label")?.querySelector("span")?.textContent)
      .filter((label): label is string => Boolean(label));

    expect(renderedProgramLabels).toEqual(
      USER_MANAGEMENT_PROGRAM_IDS.map((id) => PROGRAM_ID_TO_LABEL[id]),
    );
  });

  it("shows no programs selected validation message initially", () => {
    renderModal();
    expect(screen.getByText("At least one program must be selected.")).toBeInTheDocument();
  });

  it("renders read-only checkbox unchecked by default", () => {
    renderModal();
    const checkbox = screen.getByRole("checkbox", { name: /read-only/i }) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Edit mode rendering
// ---------------------------------------------------------------------------

describe("AddUserModal — edit mode", () => {
  it("renders 'Edit User' title when user prop provided", () => {
    renderModal({ user: editUser });
    expect(screen.getByText("Edit User")).toBeInTheDocument();
  });

  it("renders email input as disabled with pre-filled value", () => {
    renderModal({ user: editUser });
    const emailInput = document.querySelector('input[type="email"]') as HTMLInputElement;
    expect(emailInput).toBeDisabled();
    expect(emailInput.value).toBe("existing@example.com");
  });

  it("renders submit button as 'Save Changes'", () => {
    renderModal({ user: editUser });
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeInTheDocument();
  });

  it("pre-fills role from user prop", () => {
    renderModal({ user: editUser });
    const select = screen.getAllByRole("combobox")[0] as HTMLSelectElement;
    expect(select.value).toBe("program_manager");
  });

  it("pre-fills level from user prop", () => {
    renderModal({ user: editUser });
    const selects = screen.getAllByRole("combobox");
    const levelSelect = selects[1] as HTMLSelectElement;
    expect(levelSelect.value).toBe("2");
  });

  it("pre-fills selected programs", () => {
    renderModal({ user: editUser });
    const checkboxes = screen.getAllByRole("checkbox");
    // CoE (id=1) checked, Nodal (id=2) checked, NVS (id=64) not, read-only not
    const programCheckboxes = checkboxes.filter(
      (cb) => (cb as HTMLInputElement).closest('label')?.textContent?.includes("JNV")
    );
    expect((programCheckboxes[0] as HTMLInputElement).checked).toBe(true); // CoE
    expect((programCheckboxes[1] as HTMLInputElement).checked).toBe(true); // Nodal
    expect((programCheckboxes[2] as HTMLInputElement).checked).toBe(false); // NVS
  });
});

// ---------------------------------------------------------------------------
// Level-based UI visibility
// ---------------------------------------------------------------------------

describe("AddUserModal — level-based UI", () => {
  it("shows school search when level is 1", () => {
    renderModal();
    expect(screen.getByPlaceholderText("Search schools by name or code...")).toBeInTheDocument();
  });

  it("shows region picker when level is 2", () => {
    renderModal({ user: { ...editUser, level: 2 } });
    expect(screen.getByText("Select Regions")).toBeInTheDocument();
    expect(screen.getByText("North")).toBeInTheDocument();
    expect(screen.getByText("South")).toBeInTheDocument();
  });

  it("hides school search when level is 2", () => {
    renderModal({ user: { ...editUser, level: 2 } });
    expect(screen.queryByPlaceholderText("Search schools by name or code...")).not.toBeInTheDocument();
  });

  it("hides both school and region pickers when level is 3", () => {
    renderModal({ user: { ...editUser, level: 3 } });
    expect(screen.queryByPlaceholderText("Search schools by name or code...")).not.toBeInTheDocument();
    expect(screen.queryByText("Select Regions")).not.toBeInTheDocument();
  });

  it("hides both school and region pickers when level is 4", () => {
    renderModal({ user: { ...editUser, level: 4 } });
    expect(screen.queryByPlaceholderText("Search schools by name or code...")).not.toBeInTheDocument();
    expect(screen.queryByText("Select Regions")).not.toBeInTheDocument();
  });

  it("switches from school picker to region picker when level changes from 1 to 2", async () => {
    const user = userEvent.setup();
    renderModal();
    // Initially level=1, should show school search
    expect(screen.getByPlaceholderText("Search schools by name or code...")).toBeInTheDocument();

    // Change level to 2
    const levelSelect = screen.getAllByRole("combobox")[1];
    await user.selectOptions(levelSelect, "2");

    expect(screen.queryByPlaceholderText("Search schools by name or code...")).not.toBeInTheDocument();
    expect(screen.getByText("Select Regions")).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// Region selection (level 2)
// ---------------------------------------------------------------------------

describe("AddUserModal — region selection", () => {
  it("toggles region checkbox on click", async () => {
    const user = userEvent.setup();
    renderModal({ user: { ...editUser, level: 2, regions: [] } });

    const northCheckbox = screen.getByRole("checkbox", { name: "North" });
    expect((northCheckbox as HTMLInputElement).checked).toBe(false);

    await user.click(northCheckbox);
    expect((northCheckbox as HTMLInputElement).checked).toBe(true);

    await user.click(northCheckbox);
    expect((northCheckbox as HTMLInputElement).checked).toBe(false);
  });

  it("shows selected regions text when regions are checked", () => {
    renderModal({ user: { ...editUser, level: 2, regions: ["North", "South"] } });
    expect(screen.getByText("Selected: North, South")).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// School search (level 1) with debounce
// ---------------------------------------------------------------------------

describe("AddUserModal — school search (debounce)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not fetch schools when search query is less than 2 chars", async () => {
    renderModal();
    const input = screen.getByPlaceholderText("Search schools by name or code...");

    await act(async () => {
      await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).type(input, "A");
    });

    await act(async () => {
      vi.advanceTimersByTime(400);
    });

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("fetches schools after debounce when query >= 2 chars", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve([{ code: "SC001", name: "Test School", region: "North" }]),
    });

    renderModal();
    const input = screen.getByPlaceholderText("Search schools by name or code...");

    await act(async () => {
      await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).type(input, "Te");
    });

    await act(async () => {
      vi.advanceTimersByTime(400);
    });

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith("/api/admin/schools?q=Te");
    });
  });

  it("searches every school category for an Alumni Manager (Punjab schools aren't JNV)", async () => {
    mockFetch.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve([]) });
    renderModal({ user: { ...editUser, role: "alumni_manager", level: 1 } });
    const input = screen.getByPlaceholderText("Search schools by name or code...");

    await act(async () => {
      await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).type(input, "RSMS");
    });
    await act(async () => {
      vi.advanceTimersByTime(400);
    });

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith("/api/admin/schools?q=RSMS&scope=alumni");
    });
  });

  it("displays search results and adds school on click", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve([{ code: "SC001", name: "Test School", region: "North" }]),
    });

    renderModal();
    const input = screen.getByPlaceholderText("Search schools by name or code...");

    await act(async () => {
      await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).type(input, "Test");
    });

    await act(async () => {
      vi.advanceTimersByTime(400);
    });

    await waitFor(() => {
      expect(screen.getByText("Test School")).toBeInTheDocument();
    });

    // Click to add the school
    await act(async () => {
      fireEvent.click(screen.getByText("Test School"));
    });

    // Chip uses the page-level schoolCodeToName map (which has SC001 = "JNV Alpha").
    // In production the search-result name and the map name come from the same
    // DB column so they agree; in the test the fixture map wins.
    expect(screen.getByText("JNV Alpha (SC001)")).toBeInTheDocument();
  });

  it("clears search results when level changes away from 1", async () => {
    renderModal();

    // Change level to 3 — school search should disappear
    const levelSelect = screen.getAllByRole("combobox")[1];
    await act(async () => {
      fireEvent.change(levelSelect, { target: { value: "3" } });
    });

    expect(screen.queryByPlaceholderText("Search schools by name or code...")).not.toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// School chip management
// ---------------------------------------------------------------------------

describe("AddUserModal — school chip management", () => {
  it("shows pre-filled schools as chips with name + code in edit mode", () => {
    renderModal({
      user: { ...editUser, level: 1, school_codes: ["SC001", "SC002"], regions: null },
    });
    expect(screen.getByText("JNV Alpha (SC001)")).toBeInTheDocument();
    expect(screen.getByText("JNV Beta (SC002)")).toBeInTheDocument();
  });

  it("falls back to bare code when the school isn't in the map", () => {
    renderModal({
      user: { ...editUser, level: 1, school_codes: ["SC001", "MISSING"], regions: null },
    });
    expect(screen.getByText("JNV Alpha (SC001)")).toBeInTheDocument();
    expect(screen.getByText("MISSING")).toBeInTheDocument();
  });

  it("removes school chip on × button click", async () => {
    const user = userEvent.setup();
    renderModal({
      user: { ...editUser, level: 1, school_codes: ["SC001", "SC002"], regions: null },
    });

    // Find the remove buttons (×)
    const removeButtons = screen.getAllByText("×");
    await user.click(removeButtons[0]);

    expect(screen.queryByText("JNV Alpha (SC001)")).not.toBeInTheDocument();
    expect(screen.getByText("JNV Beta (SC002)")).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// Program selection
// ---------------------------------------------------------------------------

describe("AddUserModal — program selection", () => {
  it("toggles program checkbox", async () => {
    const user = userEvent.setup();
    renderModal();

    // Find CoE checkbox
    const checkboxes = screen.getAllByRole("checkbox");
    const coeCheckbox = checkboxes.find(
      (cb) => (cb as HTMLInputElement).closest('label')?.textContent?.includes("JNV CoE")
    ) as HTMLInputElement;

    expect(coeCheckbox.checked).toBe(false);
    await user.click(coeCheckbox);
    expect(coeCheckbox.checked).toBe(true);
    await user.click(coeCheckbox);
    expect(coeCheckbox.checked).toBe(false);
  });

  it("shows NVS-only warning when only NVS is selected", async () => {
    const user = userEvent.setup();
    renderModal();

    // Select NVS only
    const checkboxes = screen.getAllByRole("checkbox");
    const nvsCheckbox = checkboxes.find(
      (cb) => (cb as HTMLInputElement).closest('label')?.textContent?.includes("JNV NVS")
    ) as HTMLInputElement;

    await user.click(nvsCheckbox);

    expect(screen.getByText(/NVS-only users have limited access/)).toBeInTheDocument();
  });

  it("hides NVS-only warning when another program is also selected", async () => {
    const user = userEvent.setup();
    renderModal();

    const checkboxes = screen.getAllByRole("checkbox");
    const nvsCheckbox = checkboxes.find(
      (cb) => (cb as HTMLInputElement).closest('label')?.textContent?.includes("JNV NVS")
    ) as HTMLInputElement;
    const coeCheckbox = checkboxes.find(
      (cb) => (cb as HTMLInputElement).closest('label')?.textContent?.includes("JNV CoE")
    ) as HTMLInputElement;

    await user.click(nvsCheckbox);
    await user.click(coeCheckbox);

    expect(screen.queryByText(/NVS-only users have limited access/)).not.toBeInTheDocument();
  });

  it("hides validation message once a program is selected", async () => {
    const user = userEvent.setup();
    renderModal();

    expect(screen.getByText("At least one program must be selected.")).toBeInTheDocument();

    const checkboxes = screen.getAllByRole("checkbox");
    const coeCheckbox = checkboxes.find(
      (cb) => (cb as HTMLInputElement).closest('label')?.textContent?.includes("JNV CoE")
    ) as HTMLInputElement;

    await user.click(coeCheckbox);

    expect(screen.queryByText("At least one program must be selected.")).not.toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// Role descriptions
// ---------------------------------------------------------------------------

describe("AddUserModal — role descriptions", () => {
  it("shows teacher description when role is teacher", () => {
    renderModal();
    // #553: Performance for physical-centre programs only — never JNV NVS.
    expect(screen.getByText(
      "Teachers can view and manage students, view Performance for physical-centre programs (not JNV NVS), and generate Test Insights and write Session Notes for the JEE students of their physical centres",
    )).toBeInTheDocument();
  });

  it("shows PM description when role is program_manager", async () => {
    const user = userEvent.setup();
    renderModal();

    const roleSelect = screen.getAllByRole("combobox")[0];
    await user.selectOptions(roleSelect, "program_manager");

    expect(screen.getByText(
      "Program Managers can conduct school visits, view all visits and the Visit Summary for centres where they hold an APM/PM/SPM/PH seat, view assigned schools and their Performance for physical-centre programs (not JNV NVS), monitor scoped Holistic Mentorship progress, and view Test Insights",
    )).toBeInTheDocument();
  });

  it("shows admin description when role is admin", async () => {
    const user = userEvent.setup();
    renderModal();

    const roleSelect = screen.getAllByRole("combobox")[0];
    await user.selectOptions(roleSelect, "admin");

    expect(screen.getByText(
      "Admins have access to all features, all schools, and all programs, including authoring Curriculum Plans — full edit unless marked read-only. Test Insights is view-only: only Teachers generate Summaries and write Session Notes",
    )).toBeInTheDocument();
  });

  it("offers the read-only checkbox for admins and sends read_only on submit", async () => {
    const user = userEvent.setup();
    mockFetch.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({}) });

    // Admin Read Only = role admin + read_only. The checkbox used to be
    // hidden for admins and forced to false in the payload; both are lifted.
    renderModal({ user: { ...editUser, role: "admin", level: 3 } });

    const readOnlyBox = screen.getByLabelText(/Read-only access/);
    await user.click(readOnlyBox);
    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      const callBody = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(callBody.role).toBe("admin");
      expect(callBody.read_only).toBe(true);
    });
  });

  it("shows program admin description when role is program_admin", async () => {
    const user = userEvent.setup();
    renderModal();

    const roleSelect = screen.getAllByRole("combobox")[0];
    await user.selectOptions(roleSelect, "program_admin");

    expect(
      screen.getByText(
        "Program Admins can oversee scoped schools and their Performance for physical-centre programs (not JNV NVS), manage their own school visits, monitor scoped Holistic Mentorship progress, and view Test Insights",
      ),
    ).toBeInTheDocument();
  });

  it("offers the dedicated Holistic Mentorship Admin role and all supported Programs", async () => {
    const user = userEvent.setup();
    renderModal();

    await user.selectOptions(
      screen.getAllByRole("combobox")[0],
      "holistic_mentorship_admin"
    );

    expect(
      screen.getByText(
        "Holistic Mentorship Admins can manage JNV CoE, Punjab CoE, Punjab Nodal, EMRS CoE, Uttarakhand CoE, and Maharashtra Coaching Test Prep mentorship",
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /all JNV CoE, Punjab CoE, Punjab Nodal, EMRS CoE, Uttarakhand CoE, and Maharashtra Coaching Test Prep Schools/,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("Assign Programs")).not.toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// Form submission — create mode
// ---------------------------------------------------------------------------

describe("AddUserModal — form submission (create)", () => {
  it("submits new user with correct payload", async () => {
    const user = userEvent.setup();
    mockFetch.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({}) });

    const { props } = renderModal();

    // Fill email
    const emailInput = document.querySelector('input[type="email"]') as HTMLInputElement;
    await user.type(emailInput, "new@example.com");

    // Select a program (CoE)
    const checkboxes = screen.getAllByRole("checkbox");
    const coeCheckbox = checkboxes.find(
      (cb) => (cb as HTMLInputElement).closest('label')?.textContent?.includes("JNV CoE")
    ) as HTMLInputElement;
    await user.click(coeCheckbox);

    // Submit
    await user.click(screen.getByRole("button", { name: "Add User" }));

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          level: 1,
          role: "teacher",
          read_only: false,
          program_ids: [1],
          full_name: null,
          email: "new@example.com",
          school_codes: [],
          regions: null,
        }),
      });
    });

    await waitFor(() => {
      expect(props.onSave).toHaveBeenCalled();
    });
  });

  it("shows 'Saving...' while submitting", async () => {
    const user = userEvent.setup();
    // Never-resolving fetch
    mockFetch.mockReturnValueOnce(new Promise(() => {}));

    renderModal();

    // Select a program
    const checkboxes = screen.getAllByRole("checkbox");
    const coeCheckbox = checkboxes.find(
      (cb) => (cb as HTMLInputElement).closest('label')?.textContent?.includes("JNV CoE")
    ) as HTMLInputElement;
    await user.click(coeCheckbox);

    // Fill email
    const emailInput = document.querySelector('input[type="email"]') as HTMLInputElement;
    await user.type(emailInput, "test@example.com");

    await user.click(screen.getByRole("button", { name: "Add User" }));

    expect(screen.getByRole("button", { name: "Saving..." })).toBeDisabled();
  });

  it("shows error when no programs selected on submit", async () => {
    const user = userEvent.setup();
    renderModal();

    // Fill email
    const emailInput = document.querySelector('input[type="email"]') as HTMLInputElement;
    await user.type(emailInput, "test@example.com");

    // Submit without selecting programs
    await user.click(screen.getByRole("button", { name: "Add User" }));

    await waitFor(() => {
      expect(screen.getByText("At least one program must be selected")).toBeInTheDocument();
    });
  });
});

// ---------------------------------------------------------------------------
// Form submission — edit mode
// ---------------------------------------------------------------------------

describe("AddUserModal — form submission (edit)", () => {
  it("submits edit with PATCH method and user ID in URL", async () => {
    const user = userEvent.setup();
    mockFetch.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({}) });

    const { props } = renderModal({ user: editUser });

    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith("/api/admin/users/42", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: expect.any(String),
      });
    });

    // Verify the body does NOT include email (editing mode)
    const callBody = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(callBody).not.toHaveProperty("email");
    expect(callBody.level).toBe(2);
    expect(callBody.role).toBe("program_manager");
    expect(callBody.regions).toEqual(["North"]);
    expect(callBody.school_codes).toBeNull();

    await waitFor(() => {
      expect(props.onSave).toHaveBeenCalled();
    });
  });

  it("sends school_codes for level 1 and regions=null", async () => {
    const user = userEvent.setup();
    mockFetch.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({}) });

    renderModal({
      user: { ...editUser, level: 1, school_codes: ["SC001"], regions: null },
    });

    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      const callBody = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(callBody.school_codes).toEqual(["SC001"]);
      expect(callBody.regions).toBeNull();
    });
  });

  it("sends null for both school_codes and regions at level 3+", async () => {
    const user = userEvent.setup();
    mockFetch.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({}) });

    renderModal({
      user: { ...editUser, level: 3, school_codes: null, regions: null },
    });

    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      const callBody = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(callBody.school_codes).toBeNull();
      expect(callBody.regions).toBeNull();
    });
  });
});

// ---------------------------------------------------------------------------
// Error handling
// ---------------------------------------------------------------------------

describe("AddUserModal — error handling", () => {
  it("displays API error message on failed save", async () => {
    const user = userEvent.setup();
    mockFetch.mockResolvedValueOnce({
      ok: false,
      json: () => Promise.resolve({ error: "Email already exists" }),
    });

    renderModal({ user: editUser });

    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(screen.getByText("Email already exists")).toBeInTheDocument();
    });
  });

  it("displays generic error when response has no error field", async () => {
    const user = userEvent.setup();
    mockFetch.mockResolvedValueOnce({
      ok: false,
      json: () => Promise.resolve({}),
    });

    renderModal({ user: editUser });

    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(screen.getByText("Failed to save user")).toBeInTheDocument();
    });
  });

  it("displays generic error when fetch throws", async () => {
    const user = userEvent.setup();
    mockFetch.mockRejectedValueOnce(new Error("Network error"));

    renderModal({ user: editUser });

    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(screen.getByText("Network error")).toBeInTheDocument();
    });
  });

  it("handles non-Error thrown values", async () => {
    const user = userEvent.setup();
    mockFetch.mockRejectedValueOnce("string error");

    renderModal({ user: editUser });

    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(screen.getByText("An error occurred")).toBeInTheDocument();
    });
  });

  it("re-enables button after error", async () => {
    const user = userEvent.setup();
    mockFetch.mockRejectedValueOnce(new Error("fail"));

    renderModal({ user: editUser });

    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Save Changes" })).not.toBeDisabled();
    });
  });
});

// ---------------------------------------------------------------------------
// Close / cancel behavior
// ---------------------------------------------------------------------------

describe("AddUserModal — close/cancel", () => {
  it("calls onClose when Cancel button is clicked", async () => {
    const user = userEvent.setup();
    const { props } = renderModal();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(props.onClose).toHaveBeenCalled();
  });

  it("calls onClose when X button is clicked", async () => {
    const user = userEvent.setup();
    const { props } = renderModal();

    // The X button is the one with the SVG, no accessible name besides the SVG
    const closeButtons = screen.getAllByRole("button");
    const xButton = closeButtons.find((btn) => btn.querySelector("svg"));
    expect(xButton).toBeDefined();

    await user.click(xButton!);
    expect(props.onClose).toHaveBeenCalled();
  });

  it("calls onClose when backdrop overlay is clicked", () => {
    const { props } = renderModal();

    // The backdrop is the div with aria-hidden="true" inside the Modal
    const backdrop = document.querySelector("[aria-hidden='true']");
    expect(backdrop).toBeTruthy();

    fireEvent.click(backdrop!);
    expect(props.onClose).toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Read-only checkbox
// ---------------------------------------------------------------------------

describe("AddUserModal — read-only toggle", () => {
  it("toggles read-only checkbox", async () => {
    const user = userEvent.setup();
    renderModal();

    const checkbox = screen.getByRole("checkbox", { name: /read-only/i }) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);

    await user.click(checkbox);
    expect(checkbox.checked).toBe(true);
  });

  it("submits read_only=true when checked", async () => {
    const user = userEvent.setup();
    mockFetch.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({}) });

    renderModal({ user: { ...editUser, read_only: true } });

    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      const callBody = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(callBody.read_only).toBe(true);
    });
  });
});

// ---------------------------------------------------------------------------
// PMU roles (pinned to JNV NVS)
// ---------------------------------------------------------------------------

describe("AddUserModal — PMU roles", () => {
  function mockSchoolSearch() {
    mockFetch.mockImplementation(async (url: string) => {
      if (url.startsWith("/api/admin/schools")) {
        return {
          ok: true,
          json: () => Promise.resolve([
            { code: "SC001", name: "Search Alpha", region: "North" },
            { code: "SC002", name: "Search Beta", region: "North" },
          ]),
        };
      }
      return { ok: true, json: () => Promise.resolve({}) };
    });
  }

  function submittedBody() {
    const call = mockFetch.mock.calls.find(([url]) => String(url).startsWith("/api/admin/users"));
    return call ? JSON.parse(call[1].body) : undefined;
  }

  async function pickSchool(user: ReturnType<typeof userEvent.setup>, query: string, name: string) {
    const input = screen.getByPlaceholderText("Search schools by name or code...");
    await user.clear(input);
    await user.type(input, query);
    await user.click(await screen.findByText(name));
  }

  it("offers both PMU roles with their descriptions and a fixed JNV NVS program note", async () => {
    const user = userEvent.setup();
    renderModal();
    const roleSelect = screen.getAllByRole("combobox")[0];

    await user.selectOptions(roleSelect, "pmu_manager");
    // The option label is short enough to show in full once selected; the description carries the detail.
    expect(screen.getByRole("option", { name: "PMU Manager - JNV NVS Schools" })).toHaveProperty("selected", true);
    expect(
      screen.getByText("PMU Managers can view and manage JNV NVS students, view the NVS Performance tab, view Test Attendance and record Exam Data in their assigned JNV Schools")
    ).toBeInTheDocument();
    expect(screen.getByText("JNV NVS")).toBeInTheDocument();
    expect(screen.getByText(/PMU roles are pinned to the JNV NVS program/)).toBeInTheDocument();
    expect(screen.queryByText("Assign Programs")).not.toBeInTheDocument();

    await user.selectOptions(roleSelect, "pmu_govt_school_user");
    expect(
      screen.getByText("PMU Govt School Users can view and manage JNV NVS students, view the NVS Performance tab, view Test Attendance and record Exam Data in their one JNV School")
    ).toBeInTheDocument();
    expect(screen.getByText(/PMU roles are pinned to the JNV NVS program/)).toBeInTheDocument();
    expect(screen.queryByText("Assign Programs")).not.toBeInTheDocument();
  });

  it("gives a PMU Manager the level picker with 'All JNV Schools' and submits [64]", async () => {
    const user = userEvent.setup();
    mockSchoolSearch();
    renderModal();
    await user.type(document.querySelector('input[type="email"]') as HTMLInputElement, "pmu@example.com");
    await user.selectOptions(screen.getAllByRole("combobox")[0], "pmu_manager");

    const levelSelect = screen.getAllByRole("combobox")[1];
    expect(screen.getByRole("option", { name: /All JNV Schools/ })).toBeInTheDocument();
    await user.selectOptions(levelSelect, "3");
    expect(screen.getByRole("checkbox", { name: /read-only/i })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Add User" }));

    await waitFor(() => expect(submittedBody()).toBeDefined());
    expect(submittedBody()).toEqual({
      level: 3,
      role: "pmu_manager",
      read_only: false,
      program_ids: [64],
      full_name: null,
      email: "pmu@example.com",
      school_codes: null,
      regions: null,
    });
  });

  it("gives a PMU Govt School User no level selector and one School that a new pick replaces", async () => {
    const user = userEvent.setup();
    mockSchoolSearch();
    renderModal();
    await user.type(document.querySelector('input[type="email"]') as HTMLInputElement, "principal@example.com");
    await user.selectOptions(screen.getAllByRole("combobox")[0], "pmu_govt_school_user");

    expect(screen.getAllByRole("combobox")).toHaveLength(1);
    expect(screen.getByRole("checkbox", { name: /read-only/i })).toBeInTheDocument();

    await pickSchool(user, "Search", "Search Alpha");
    await pickSchool(user, "Search", "Search Beta");
    expect(screen.queryByText("JNV Alpha (SC001)")).not.toBeInTheDocument();
    expect(screen.getByText("JNV Beta (SC002)")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Add User" }));

    await waitFor(() => expect(submittedBody()).toBeDefined());
    expect(submittedBody()).toEqual({
      level: 1,
      role: "pmu_govt_school_user",
      read_only: false,
      program_ids: [64],
      full_name: null,
      email: "principal@example.com",
      school_codes: ["SC002"],
      regions: null,
    });
  });

  const multiSchoolPm = { ...editUser, level: 1, school_codes: ["SC001", "SC002"], regions: null };
  const extraSchoolsError = "A PMU Govt School User must have exactly one School — remove the others";

  it("keeps every School and blocks Save when a multi-School user becomes a PMU Govt School User", async () => {
    const user = userEvent.setup();
    mockFetch.mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });
    const { props } = renderModal({ user: multiSchoolPm });

    await user.selectOptions(screen.getAllByRole("combobox")[0], "pmu_govt_school_user");
    expect(screen.getAllByRole("button", { name: /^Remove / })).toHaveLength(2);
    expect(screen.getByText(`${extraSchoolsError}.`)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    expect(await screen.findByText(extraSchoolsError)).toBeInTheDocument();
    expect(submittedBody()).toBeUndefined();
    expect(props.onSave).not.toHaveBeenCalled();
  });

  it("saves one School and [64] once the Admin removes the other Schools", async () => {
    const user = userEvent.setup();
    mockFetch.mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });
    const { props } = renderModal({ user: multiSchoolPm });

    await user.selectOptions(screen.getAllByRole("combobox")[0], "pmu_govt_school_user");
    await user.click(screen.getByRole("button", { name: "Remove JNV Alpha (SC001)" }));
    expect(screen.queryByText(`${extraSchoolsError}.`)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => expect(submittedBody()).toBeDefined());
    expect(mockFetch.mock.calls.find(([url]) => url === "/api/admin/users/42")?.[1].method).toBe("PATCH");
    expect(submittedBody()).toMatchObject({
      level: 1,
      role: "pmu_govt_school_user",
      program_ids: [64],
      school_codes: ["SC002"],
      regions: null,
    });
    expect(props.onSave).toHaveBeenCalled();
  });

  it("restores the original School list when the role is switched back", async () => {
    const user = userEvent.setup();
    mockFetch.mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });
    renderModal({ user: multiSchoolPm });
    const roleSelect = screen.getAllByRole("combobox")[0];

    await user.selectOptions(roleSelect, "pmu_govt_school_user");
    await user.selectOptions(roleSelect, "program_manager");
    expect(screen.getAllByRole("button", { name: /^Remove / })).toHaveLength(2);
    expect(screen.queryByText(`${extraSchoolsError}.`)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => expect(submittedBody()).toBeDefined());
    expect(submittedBody()).toMatchObject({ role: "program_manager", school_codes: ["SC001", "SC002"] });
  });

  it("blocks Save for a PMU Govt School User with no School", async () => {
    const user = userEvent.setup();
    renderModal();
    await user.type(document.querySelector('input[type="email"]') as HTMLInputElement, "principal@example.com");
    await user.selectOptions(screen.getAllByRole("combobox")[0], "pmu_govt_school_user");

    await user.click(screen.getByRole("button", { name: "Add User" }));

    expect(
      await screen.findByText("A PMU Govt School User must have exactly one School — pick one")
    ).toBeInTheDocument();
    expect(submittedBody()).toBeUndefined();
  });

  it("still shows the server's 400 error for a PMU Govt School User", async () => {
    const user = userEvent.setup();
    mockFetch.mockResolvedValue({
      ok: false,
      json: () => Promise.resolve({ error: "PMU Govt School User needs exactly one JNV School" }),
    });
    renderModal({ user: { ...multiSchoolPm, school_codes: ["SC001"] } });

    await user.selectOptions(screen.getAllByRole("combobox")[0], "pmu_govt_school_user");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    expect(await screen.findByText("PMU Govt School User needs exactly one JNV School")).toBeInTheDocument();
  });

  it("searches only the JNV School list for PMU roles", async () => {
    const user = userEvent.setup();
    mockSchoolSearch();
    renderModal();
    await user.selectOptions(screen.getAllByRole("combobox")[0], "pmu_govt_school_user");
    await user.type(screen.getByPlaceholderText("Search schools by name or code..."), "Se");

    await waitFor(() => expect(mockFetch).toHaveBeenCalledWith("/api/admin/schools?q=Se"));
  });
});

// ---------------------------------------------------------------------------
// Blended Learning roles (no School scope, no Programs)
// ---------------------------------------------------------------------------

describe("AddUserModal — Blended Learning roles", () => {
  function submittedBody() {
    const call = mockFetch.mock.calls.find(([url]) => String(url).startsWith("/api/admin/users"));
    return call ? JSON.parse(call[1].body) : undefined;
  }

  it("offers both Blended Learning roles with descriptions, and no School or Program pickers", async () => {
    const user = userEvent.setup();
    renderModal();
    const roleSelect = screen.getAllByRole("combobox")[0];

    await user.selectOptions(roleSelect, "blended_mentor");
    expect(
      screen.getByText("Blended Learning Mentors can see and log Conversations with only their own Mentees. They have no other LMS access")
    ).toBeInTheDocument();
    // Mentors never play recordings, read-only or not.
    expect(
      screen.getByLabelText("Read-only access (can view their own Mentees, cannot log or change anything)")
    ).toBeInTheDocument();
    expect(screen.queryByText(/play recordings/)).not.toBeInTheDocument();
    expect(screen.getByText(/Blended Learning users have no School or Program access/)).toBeInTheDocument();
    expect(screen.queryByText("School Access")).not.toBeInTheDocument();
    expect(screen.queryByText("Assign Programs")).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText("Search schools by name or code...")).not.toBeInTheDocument();

    await user.selectOptions(roleSelect, "blended_admin");
    expect(
      screen.getByText("Blended Learning Admins can see every Mentor's Mentees and Mentor Flags, play Call Recordings and read their transcripts, and manage Resources and Common Action Items. Only Mentors log. They have no other LMS access")
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText("Read-only access (view only: cannot manage Resources or Common Action Items)")
    ).toBeInTheDocument();
  });

  it("creates a read-only Blended Learning Admin with no School scope and no Programs", async () => {
    const user = userEvent.setup();
    mockFetch.mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });
    const { props } = renderModal();

    await user.type(document.querySelector('input[type="email"]') as HTMLInputElement, "shalinijha@avantifellows.org");
    await user.selectOptions(screen.getAllByRole("combobox")[0], "blended_admin");
    await user.click(screen.getByLabelText(/Read-only access/));
    await user.click(screen.getByRole("button", { name: "Add User" }));

    await waitFor(() => expect(props.onSave).toHaveBeenCalled());
    expect(submittedBody()).toEqual({
      email: "shalinijha@avantifellows.org",
      level: 1,
      role: "blended_admin",
      read_only: true,
      program_ids: [],
      school_codes: null,
      regions: null,
      full_name: null,
    });
  });

  it("edits a Blended Learning Mentor without asking for Programs", async () => {
    const user = userEvent.setup();
    mockFetch.mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });
    const { props } = renderModal({
      user: { ...editUser, role: "blended_mentor", level: 1, regions: null, program_ids: [] },
    });

    expect(screen.getAllByRole("combobox")[0]).toHaveValue("blended_mentor");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => expect(props.onSave).toHaveBeenCalled());
    expect(submittedBody()).toMatchObject({
      role: "blended_mentor",
      level: 1,
      program_ids: [],
      school_codes: null,
      regions: null,
    });
  });
});

// ---------------------------------------------------------------------------
// Alumni Manager (no Programs, alumni only)
// ---------------------------------------------------------------------------

describe("AddUserModal — Alumni Manager", () => {
  function submittedBody() {
    const call = mockFetch.mock.calls.find(([url]) => String(url).startsWith("/api/admin/users"));
    return call ? JSON.parse(call[1].body) : undefined;
  }

  const alumniManager = {
    ...editUser,
    role: "alumni_manager",
    level: 3,
    regions: null,
    program_ids: [] as number[],
  };

  it("hides the program picker and student wording for an Alumni Manager", async () => {
    const user = userEvent.setup();
    // An NVS-only user would show the NVS notice; it doesn't apply to alumni.
    renderModal({ user: { ...editUser, program_ids: [64] } });
    expect(screen.getByText(/NVS-only users have limited access/)).toBeInTheDocument();

    await user.selectOptions(screen.getAllByRole("combobox")[0], "alumni_manager");

    expect(
      screen.getByText("Alumni Managers can view and update alumni of their assigned schools only — no access to students or any other feature")
    ).toBeInTheDocument();
    expect(
      screen.getByRole("checkbox", { name: "Read-only access (can view alumni, cannot edit them)" })
    ).toBeInTheDocument();
    expect(screen.queryByText(/cannot edit students/)).not.toBeInTheDocument();
    expect(screen.queryByText("Assign Programs")).not.toBeInTheDocument();
    expect(screen.queryByText(/NVS-only users have limited access/)).not.toBeInTheDocument();
    expect(screen.queryByText(/PMU roles are pinned/)).not.toBeInTheDocument();
  });

  it("creates an Alumni Manager with no programs", async () => {
    const user = userEvent.setup();
    mockFetch.mockResolvedValue({ ok: true, json: () => Promise.resolve({ id: 1, success: true }) });
    const { props } = renderModal();
    await user.type(document.querySelector('input[type="email"]') as HTMLInputElement, "alumni@example.com");
    await user.selectOptions(screen.getAllByRole("combobox")[0], "alumni_manager");
    await user.selectOptions(screen.getAllByRole("combobox")[1], "3");

    await user.click(screen.getByRole("button", { name: "Add User" }));

    await waitFor(() => expect(props.onSave).toHaveBeenCalled());
    expect(submittedBody()).toEqual({
      level: 3,
      role: "alumni_manager",
      read_only: false,
      program_ids: [],
      full_name: null,
      email: "alumni@example.com",
      school_codes: null,
      regions: null,
    });
  });

  it("saves an existing Alumni Manager with no programs", async () => {
    const user = userEvent.setup();
    mockFetch.mockResolvedValue({ ok: true, json: () => Promise.resolve({ success: true }) });
    const { props } = renderModal({ user: alumniManager });

    await user.click(screen.getByRole("checkbox", { name: /read-only/i }));
    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => expect(props.onSave).toHaveBeenCalled());
    expect(mockFetch.mock.calls.find(([url]) => url === "/api/admin/users/42")?.[1].method).toBe("PATCH");
    expect(submittedBody()).toMatchObject({ role: "alumni_manager", read_only: true, program_ids: [] });
  });

  it("still requires a program when an Alumni Manager is moved to another role", async () => {
    const user = userEvent.setup();
    renderModal({ user: alumniManager });

    await user.selectOptions(screen.getAllByRole("combobox")[0], "teacher");
    expect(screen.getByText("Assign Programs")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    expect(await screen.findByText("At least one program must be selected")).toBeInTheDocument();
    expect(submittedBody()).toBeUndefined();
  });
});
