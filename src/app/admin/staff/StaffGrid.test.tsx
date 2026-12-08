import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import StaffGrid from "./StaffGrid";

// Date inputs default to today in the viewer's timezone.
const TODAY = new Date().toLocaleDateString("en-CA");
import type {
  StaffRosterFilters,
  StaffRosterRow,
  StaffRosterSummary,
} from "@/lib/staff-shared";

const FILTERS: StaffRosterFilters = {
  search: "",
  kind: "all",
  code: "all",
  exited: "exclude",
  centreId: null,
};

const SUMMARY: StaffRosterSummary = {
  total: 3,
  teachers: 2,
  staff: 0,
  pending: 1,
  missingCode: 2,
  exited: 0,
  vacantSeats: 4,
};

const ROWS: StaffRosterRow[] = [
  {
    kind: "teacher",
    recordId: 10,
    userId: 70,
    name: "Asha Teacher",
    email: "asha@avantifellows.org",
    employeeCode: "AF101",
    subjectName: "Physics",
    staffType: null,
    designation: "Senior Teacher",
    exitDate: null,
    seats: [{ id: 44, centreId: 8, centreName: "JNV Adilabad - CoE", role: "physics" }],
  },
  {
    kind: "teacher",
    recordId: 11,
    userId: 71,
    name: "Binu Codeless",
    email: "binu@avantifellows.org",
    employeeCode: null,
    subjectName: null,
    staffType: null,
    designation: null,
    exitDate: null,
    seats: [],
  },
  {
    kind: "pending_pm",
    recordId: 5,
    userId: null,
    name: "Pending Pm",
    email: "pm@avantifellows.org",
    employeeCode: null,
    subjectName: null,
    staffType: "program_manager",
    designation: null,
    exitDate: null,
    seats: [],
  },
];

function stubFetch(
  handler?: (url: string, init?: RequestInit) => Response | undefined
) {
  const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const handled = handler?.(url, init);
    if (handled) return handled;
    if (url.startsWith("/api/admin/centres")) {
      return new Response(
        JSON.stringify({
          rows: [
            { id: 8, name: "JNV Adilabad - CoE" },
            { id: 3, name: "JNV Bengaluru" },
          ],
        }),
        { status: 200 }
      );
    }
    if (url.startsWith("/api/admin/subjects")) {
      return new Response(
        JSON.stringify({
          subjects: [
            { id: 4, name: "Physics" },
            { id: 2, name: "Chemistry" },
          ],
        }),
        { status: 200 }
      );
    }
    if (url.startsWith("/api/admin/staff?")) {
      return new Response(JSON.stringify({ rows: ROWS, summary: SUMMARY }), {
        status: 200,
      });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  });
  vi.stubGlobal("fetch", mockFetch);
  return mockFetch;
}

function renderGrid() {
  return render(
    <StaffGrid
      initialRows={ROWS}
      initialSummary={SUMMARY}
      initialFilters={FILTERS}
    />
  );
}

describe("StaffGrid", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("renders summary stats and groups rows by centre", () => {
    stubFetch();
    renderGrid();
    expect(screen.getByText("Missing AF ID")).toBeTruthy();
    // Appears as the group header and as the card's Centre field
    expect(screen.getAllByText("JNV Adilabad - CoE").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("No Centre assigned")).toBeTruthy();
    expect(screen.getByText("Asha Teacher")).toBeTruthy();
    expect(screen.getByText("AF101")).toBeTruthy();
    expect(screen.getAllByText("No AF ID")).toHaveLength(2);
    expect(screen.getByText("PM (no staff record)")).toBeTruthy();
  });

  it("shows labeled fields on the card", () => {
    stubFetch();
    renderGrid();
    expect(screen.getAllByText("Role").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Centre").length).toBeGreaterThan(0);
    expect(screen.getByText("Physics")).toBeTruthy();
  });

  it("shows the staff seat tier at a centre, not the generic PM", () => {
    const phRows: StaffRosterRow[] = [
      {
        kind: "staff",
        recordId: 20,
        userId: 80,
        name: "Subramanya A",
        email: "subramanya@avantifellows.org",
        employeeCode: "AF183",
        subjectName: null,
        staffType: "program_manager",
        designation: "Director, Operations",
        exitDate: null,
        seats: [
          { id: 99, centreId: 8, centreName: "JNV Adilabad - CoE", role: "ph" },
        ],
      },
    ];
    stubFetch();
    render(
      <StaffGrid
        initialRows={phRows}
        initialSummary={SUMMARY}
        initialFilters={FILTERS}
      />
    );
    expect(screen.getByText("Subramanya A")).toBeTruthy();
    // Role column reflects the seat tier (PH), not the kind-derived "PM".
    expect(screen.getByText("PH")).toBeTruthy();
    expect(screen.queryByText("PM")).toBeNull();
  });

  it("shows APC in the Role field for a teacher seated as APC", () => {
    const apcRows: StaffRosterRow[] = [
      {
        kind: "teacher",
        recordId: 30,
        userId: 90,
        name: "Yogita Yadav",
        email: "yogita@avantifellows.org",
        employeeCode: "AF201",
        // Leftover from an earlier subject seat — APC is not a subject, so the
        // Subject column can't be relied on to reveal the role.
        subjectName: "Chemistry",
        staffType: null,
        designation: null,
        exitDate: null,
        seats: [
          { id: 77, centreId: 8, centreName: "JNV Adilabad - CoE", role: "apc" },
        ],
      },
    ];
    stubFetch();
    render(
      <StaffGrid
        initialRows={apcRows}
        initialSummary={SUMMARY}
        initialFilters={FILTERS}
      />
    );
    expect(screen.getByText("APC")).toBeTruthy();
    expect(screen.queryByText("Teacher")).toBeNull();
    // The subject still shows in its own column.
    expect(screen.getByText("Chemistry")).toBeTruthy();
  });

  it("offers a Centre filter fed by the centres API", async () => {
    stubFetch();
    renderGrid();
    const select = screen.getByLabelText("Filter by Centre");
    await waitFor(() => {
      expect(select.querySelectorAll("option").length).toBe(3); // All + 2 centres
    });
  });

  it("saves an AF code for a teacher via PATCH from the edit modal", async () => {
    const mockFetch = stubFetch((url, init) => {
      if (url.startsWith("/api/admin/staff/teachers/") && init?.method === "PATCH") {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return undefined;
    });

    renderGrid();
    fireEvent.click(screen.getByLabelText("Edit Binu Codeless"));
    fireEvent.change(screen.getByLabelText("Employee code"), {
      target: { value: "af202" },
    });
    fireEvent.click(screen.getByText("Save"));

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith(
        "/api/admin/staff/teachers/11",
        expect.objectContaining({
          method: "PATCH",
          body: JSON.stringify({ teacher_id: "AF202" }),
        })
      );
    });
    // Modal closes after a successful save
    await waitFor(() => {
      expect(screen.queryByLabelText("Employee code")).toBeNull();
    });
  });

  it("saves a changed name for a linked person via PATCH /name with user_id", async () => {
    const mockFetch = stubFetch((url, init) => {
      if (url === "/api/admin/staff/name" && init?.method === "PATCH") {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return undefined;
    });

    renderGrid();
    fireEvent.click(screen.getByLabelText("Edit Asha Teacher"));
    fireEvent.change(screen.getByLabelText("Full name"), {
      target: { value: "  Asha T  " },
    });
    fireEvent.click(screen.getByText("Save"));

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith(
        "/api/admin/staff/name",
        expect.objectContaining({
          method: "PATCH",
          body: JSON.stringify({ full_name: "Asha T", user_id: 70 }),
        })
      );
    });
    // The AF code didn't change, so no code PATCH is sent.
    expect(
      mockFetch.mock.calls.some(([url]) => String(url).startsWith("/api/admin/staff/teachers/"))
    ).toBe(false);
  });

  it("saves a pending PM's name on the permission (permission_id, no user_id)", async () => {
    const mockFetch = stubFetch((url, init) => {
      if (url === "/api/admin/staff/name" && init?.method === "PATCH") {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return undefined;
    });

    renderGrid();
    fireEvent.click(screen.getByLabelText("Edit Pending Pm"));
    fireEvent.change(screen.getByLabelText("Full name"), {
      target: { value: "Pending Person" },
    });
    fireEvent.click(screen.getByText("Save"));

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith(
        "/api/admin/staff/name",
        expect.objectContaining({
          method: "PATCH",
          body: JSON.stringify({ full_name: "Pending Person", permission_id: 5 }),
        })
      );
    });
  });

  it("shows a name-save field error and stops before saving the code", async () => {
    const mockFetch = stubFetch((url, init) => {
      if (url === "/api/admin/staff/name" && init?.method === "PATCH") {
        return new Response(
          JSON.stringify({ error: "Validation failed", fields: { full_name: "Name is too long" } }),
          { status: 422 }
        );
      }
      return undefined;
    });

    renderGrid();
    fireEvent.click(screen.getByLabelText("Edit Binu Codeless"));
    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Binu C" } });
    fireEvent.change(screen.getByLabelText("Employee code"), { target: { value: "AF202" } });
    fireEvent.click(screen.getByText("Save"));

    await waitFor(() => {
      expect(screen.getByText("Name is too long")).toBeTruthy();
    });
    expect(
      mockFetch.mock.calls.some(([url]) => String(url).startsWith("/api/admin/staff/teachers/"))
    ).toBe(false);
  });

  it("creates a staff record for a pending PM via POST", async () => {
    const mockFetch = stubFetch((url, init) => {
      if (url === "/api/admin/staff/members" && init?.method === "POST") {
        return new Response(JSON.stringify({ ok: true }), { status: 201 });
      }
      return undefined;
    });

    renderGrid();
    fireEvent.click(screen.getByLabelText("Edit Pending Pm"));
    fireEvent.change(screen.getByLabelText("Employee code"), {
      target: { value: "AF300" },
    });
    fireEvent.click(screen.getByText("Save"));

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith(
        "/api/admin/staff/members",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({
            user_permission_id: 5,
            employee_code: "AF300",
          }),
        })
      );
    });
  });

  it("surfaces action errors inside the modal", async () => {
    stubFetch((url, init) => {
      if (url.startsWith("/api/admin/staff/teachers/") && init?.method === "PATCH") {
        return new Response(
          JSON.stringify({ error: "Employee code AF1 is already used" }),
          { status: 409 }
        );
      }
      return undefined;
    });

    renderGrid();
    fireEvent.click(screen.getByLabelText("Edit Binu Codeless"));
    fireEvent.change(screen.getByLabelText("Employee code"), {
      target: { value: "AF1" },
    });
    fireEvent.click(screen.getByText("Save"));

    await waitFor(() => {
      expect(screen.getByText("Employee code AF1 is already used")).toBeTruthy();
    });
  });

  it("vacates a seat from the edit modal via PATCH with user_id null and the chosen effective date", async () => {
    const mockFetch = stubFetch((url, init) => {
      if (url === "/api/admin/staff/positions/44" && init?.method === "PATCH") {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return undefined;
    });

    renderGrid();
    fireEvent.click(screen.getByLabelText("Edit Asha Teacher"));
    // Defaults to today; the admin backdates the move.
    const dateInput = screen.getByLabelText("Change effective date") as HTMLInputElement;
    expect(dateInput.value).toBe(TODAY);
    fireEvent.change(dateInput, { target: { value: "2026-11-15" } });
    fireEvent.click(
      screen.getByLabelText("Remove Physics assignment at JNV Adilabad - CoE")
    );

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith(
        "/api/admin/staff/positions/44",
        expect.objectContaining({
          method: "PATCH",
          body: JSON.stringify({ user_id: null, effective_on: "2026-11-15" }),
        })
      );
    });
  });

  it("shows a refused date (422 field error) when vacating a seat, and caps the date at today", async () => {
    const message = "The date can't be before this seat's last recorded change (2026-12-01)";
    stubFetch((url, init) => {
      if (url === "/api/admin/staff/positions/44" && init?.method === "PATCH") {
        return new Response(
          JSON.stringify({ error: message, fields: { effective_on: message } }),
          { status: 422 }
        );
      }
      return undefined;
    });

    renderGrid();
    fireEvent.click(screen.getByLabelText("Edit Asha Teacher"));
    const dateInput = screen.getByLabelText("Change effective date") as HTMLInputElement;
    expect(dateInput.max).toBe(TODAY);
    fireEvent.change(dateInput, { target: { value: "2026-11-15" } });
    fireEvent.click(
      screen.getByLabelText("Remove Physics assignment at JNV Adilabad - CoE")
    );

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toBe(message);
    });
  });

  it("changes a person's org tier across all seats via PATCH /positions", async () => {
    const pmRow: StaffRosterRow[] = [
      {
        kind: "staff",
        recordId: 20,
        userId: 80,
        name: "Rupesh PM",
        email: "rupesh@avantifellows.org",
        employeeCode: "AF462",
        subjectName: null,
        staffType: "program_manager",
        designation: null,
        exitDate: null,
        seats: [
          { id: 99, centreId: 8, centreName: "JNV Adilabad - CoE", role: "pm" },
          { id: 100, centreId: 9, centreName: "JNV Nirmal - CoE", role: "pm" },
        ],
      },
    ];
    const mockFetch = stubFetch((url, init) => {
      if (url === "/api/admin/staff/positions" && init?.method === "PATCH") {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return undefined;
    });

    render(
      <StaffGrid
        initialRows={pmRow}
        initialSummary={SUMMARY}
        initialFilters={FILTERS}
      />
    );
    // The person appears under each of their centres; open from the first card.
    fireEvent.click(screen.getAllByLabelText("Edit Rupesh PM")[0]);
    const roleSelect = screen.getByLabelText("Edit role") as HTMLSelectElement;
    expect(roleSelect.value).toBe("pm");
    fireEvent.change(roleSelect, { target: { value: "spm" } });

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith(
        "/api/admin/staff/positions",
        expect.objectContaining({
          method: "PATCH",
          body: JSON.stringify({ user_id: 80, role: "spm", effective_on: TODAY }),
        })
      );
    });
  });

  it("edits a teacher via Role + Subject selects — subject change PATCHes /positions", async () => {
    const mockFetch = stubFetch((url, init) => {
      if (url === "/api/admin/staff/positions" && init?.method === "PATCH") {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return undefined;
    });

    renderGrid();
    fireEvent.click(screen.getByLabelText("Edit Asha Teacher"));
    const roleSelect = screen.getByLabelText("Edit role") as HTMLSelectElement;
    expect(roleSelect.value).toBe("teacher");
    // Role offers only the teacher band — no PM tiers.
    expect(
      Array.from(roleSelect.options).map((option) => option.value)
    ).toEqual(["teacher", "apc"]);
    const subjectSelect = screen.getByLabelText(
      "Edit subject"
    ) as HTMLSelectElement;
    expect(subjectSelect.value).toBe("physics");

    fireEvent.change(subjectSelect, { target: { value: "chemistry" } });
    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith(
        "/api/admin/staff/positions",
        expect.objectContaining({
          method: "PATCH",
          body: JSON.stringify({ user_id: 70, role: "chemistry", effective_on: TODAY }),
        })
      );
    });
  });

  it("switches an APC back to Teacher using the record subject as the seat role", async () => {
    const apcRow: StaffRosterRow[] = [
      {
        ...ROWS[0],
        name: "Arun APC",
        seats: [
          { id: 45, centreId: 8, centreName: "JNV Adilabad - CoE", role: "apc" },
        ],
      },
    ];
    const mockFetch = stubFetch((url, init) => {
      if (url === "/api/admin/staff/positions" && init?.method === "PATCH") {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return undefined;
    });

    render(
      <StaffGrid
        initialRows={apcRow}
        initialSummary={SUMMARY}
        initialFilters={FILTERS}
      />
    );
    fireEvent.click(screen.getByLabelText("Edit Arun APC"));
    const roleSelect = screen.getByLabelText("Edit role") as HTMLSelectElement;
    expect(roleSelect.value).toBe("apc");
    // An APC has no subject seat — the Subject select is hidden.
    expect(screen.queryByLabelText("Edit subject")).toBeNull();

    // subjectName is "Physics" (from ROWS[0]), so Teacher lands on 'physics'.
    fireEvent.change(roleSelect, { target: { value: "teacher" } });
    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith(
        "/api/admin/staff/positions",
        expect.objectContaining({
          method: "PATCH",
          body: JSON.stringify({ user_id: 70, role: "physics", effective_on: TODAY }),
        })
      );
    });
  });

  it("assigns a teacher to a new centre without a role picker — the seat inherits the subject", async () => {
    const mockFetch = stubFetch((url, init) => {
      if (url === "/api/admin/staff/positions" && init?.method === "POST") {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return undefined;
    });

    renderGrid();
    fireEvent.click(screen.getByLabelText("Edit Asha Teacher"));
    expect(screen.queryByLabelText("Assign role")).toBeNull();
    // The centre options load async — wait for them before selecting.
    await waitFor(() => {
      expect(
        (
          screen.getByLabelText("Assign centre") as HTMLSelectElement
        ).querySelectorAll("option").length
      ).toBe(3); // placeholder + 2 centres
    });
    fireEvent.change(screen.getByLabelText("Assign centre"), {
      target: { value: "3" },
    });
    fireEvent.click(screen.getByText("Assign"));

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith(
        "/api/admin/staff/positions",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({
            centre_id: 3,
            role: "physics",
            user_id: 70,
            effective_on: TODAY,
          }),
        })
      );
    });
  });

  it("offers only PM tiers when assigning a staff row to a new centre", async () => {
    const pmRow: StaffRosterRow[] = [
      {
        kind: "staff",
        recordId: 20,
        userId: 80,
        name: "Rupesh PM",
        email: "rupesh@avantifellows.org",
        employeeCode: "AF462",
        subjectName: null,
        staffType: "program_manager",
        designation: null,
        exitDate: null,
        seats: [
          { id: 99, centreId: 8, centreName: "JNV Adilabad - CoE", role: "pm" },
        ],
      },
    ];
    stubFetch();

    render(
      <StaffGrid
        initialRows={pmRow}
        initialSummary={SUMMARY}
        initialFilters={FILTERS}
      />
    );
    fireEvent.click(screen.getByLabelText("Edit Rupesh PM"));
    const assignRole = screen.getByLabelText("Assign role") as HTMLSelectElement;
    expect(
      Array.from(assignRole.options).map((option) => option.value)
    ).toEqual(["apm", "pm", "spm", "ph"]);
  });

  it("requires arming before marking exited", async () => {
    const mockFetch = stubFetch((url, init) => {
      if (url.startsWith("/api/admin/staff/teachers/") && init?.method === "PATCH") {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return undefined;
    });

    renderGrid();
    fireEvent.click(screen.getByLabelText("Edit Asha Teacher"));
    expect(screen.queryByText("Confirm exit")).toBeNull();
    fireEvent.click(screen.getByText("Mark exited…"));
    fireEvent.click(screen.getByText("Confirm exit"));

    await waitFor(() => {
      const exitCall = mockFetch.mock.calls.find(
        (call) => String(call[0]) === "/api/admin/staff/teachers/10"
      );
      expect(exitCall).toBeTruthy();
      expect(String((exitCall![1] as RequestInit).body)).toContain("exit_date");
    });
  });

  it("adds a new teacher from scratch via POST /api/admin/staff", async () => {
    const mockFetch = stubFetch((url, init) => {
      if (url === "/api/admin/staff" && init?.method === "POST") {
        return new Response(JSON.stringify({ ok: true }), { status: 201 });
      }
      return undefined;
    });

    renderGrid();
    fireEvent.click(screen.getByLabelText("Add user")); // header button opens modal

    // Subject + centre dropdowns are fed by the mount fetches.
    await waitFor(() => {
      expect(
        (screen.getByLabelText("Subject") as HTMLSelectElement).querySelectorAll(
          "option"
        ).length
      ).toBe(3); // placeholder + 2 subjects
    });
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "new@avantifellows.org" },
    });
    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "4" } });
    fireEvent.change(screen.getByLabelText("Centre"), { target: { value: "8" } });
    // The modal's submit button (distinct from the header's "Add user").
    fireEvent.click(screen.getByRole("button", { name: "Add User" }));

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith(
        "/api/admin/staff",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({
            email: "new@avantifellows.org",
            kind: "teacher",
            centre_id: 8,
            subject_id: 4,
            effective_on: TODAY,
          }),
        })
      );
    });
  });

  it("adds an APC from scratch — subject omitted, kind 'apc'", async () => {
    const mockFetch = stubFetch((url, init) => {
      if (url === "/api/admin/staff" && init?.method === "POST") {
        return new Response(JSON.stringify({ ok: true }), { status: 201 });
      }
      return undefined;
    });

    renderGrid();
    fireEvent.click(screen.getByLabelText("Add user"));

    // Centre options arrive from the mount fetch — wait before selecting one.
    await waitFor(() => {
      expect(
        (screen.getByLabelText("Centre") as HTMLSelectElement).querySelectorAll(
          "option"
        ).length
      ).toBe(3); // placeholder + 2 centres
    });
    fireEvent.change(screen.getByLabelText("Role"), { target: { value: "apc" } });
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "apc@avantifellows.org" },
    });
    fireEvent.change(screen.getByLabelText("Centre"), { target: { value: "8" } });
    // Subject stays available but optional — submit is enabled without it.
    expect(screen.getByLabelText("Subject")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add User" }));

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith(
        "/api/admin/staff",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({
            email: "apc@avantifellows.org",
            kind: "apc",
            centre_id: 8,
            effective_on: TODAY,
          }),
        })
      );
    });
  });

  it("adds an SPM from the flat role list — kind 'staff', role 'spm', no subject field, AF id required", async () => {
    const mockFetch = stubFetch((url, init) => {
      if (url === "/api/admin/staff" && init?.method === "POST") {
        return new Response(JSON.stringify({ ok: true }), { status: 201 });
      }
      return undefined;
    });

    renderGrid();
    fireEvent.click(screen.getByLabelText("Add user"));

    await waitFor(() => {
      expect(
        (screen.getByLabelText("Centre") as HTMLSelectElement).querySelectorAll(
          "option"
        ).length
      ).toBe(3); // placeholder + 2 centres
    });
    // Every role is directly pickable — no Type detour (#249). PM tiers hide
    // the subject field entirely.
    const roleSelect = screen.getByLabelText("Role") as HTMLSelectElement;
    expect(
      Array.from(roleSelect.querySelectorAll("option")).map((o) => o.value)
    ).toEqual(["teacher", "apc", "apm", "pm", "spm", "ph"]);
    fireEvent.change(roleSelect, { target: { value: "spm" } });
    expect(screen.queryByLabelText("Subject")).toBeNull();
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "spm@avantifellows.org" },
    });
    fireEvent.change(screen.getByLabelText("Centre"), { target: { value: "8" } });
    // Staff rows need an AF id (staff.employee_code is NOT NULL): the field is
    // marked required and Add stays disabled until it is filled.
    expect(screen.getByText("AF id")).toBeInTheDocument();
    expect(screen.queryByText("AF id (optional)")).toBeNull();
    expect(screen.getByRole("button", { name: "Add User" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("AF id"), { target: { value: "AF1014" } });
    fireEvent.click(screen.getByRole("button", { name: "Add User" }));

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith(
        "/api/admin/staff",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({
            email: "spm@avantifellows.org",
            kind: "staff",
            centre_id: 8,
            role: "spm",
            af_id: "AF1014",
            effective_on: TODAY,
          }),
        })
      );
    });
  });

  it("completes a pending_teacher via POST /staff/teachers (subject + centre + optional AF)", async () => {
    const mockFetch = stubFetch((url, init) => {
      if (url === "/api/admin/staff/teachers" && init?.method === "POST") {
        return new Response(JSON.stringify({ ok: true }), { status: 201 });
      }
      return undefined;
    });

    render(
      <StaffGrid
        initialRows={[
          {
            ...ROWS[1],
            kind: "pending_teacher",
            recordId: 88, // user_permission id for pending rows
            userId: null,
            name: "Pending Teacher",
          },
        ]}
        initialSummary={SUMMARY}
        initialFilters={FILTERS}
      />
    );

    // pending_teacher is now editable — open the create-teacher modal.
    fireEvent.click(screen.getByLabelText("Edit Pending Teacher"));

    // "Create teacher" stays disabled until subject + centre are chosen.
    const createBtn = screen.getByText("Create teacher");
    expect((createBtn as HTMLButtonElement).disabled).toBe(true);

    // Subject dropdown is fed by /api/admin/subjects (fetched on mount).
    await waitFor(() => {
      expect(
        (screen.getByLabelText("Subject") as HTMLSelectElement).querySelectorAll(
          "option"
        ).length
      ).toBe(3); // placeholder + 2 subjects
    });
    fireEvent.change(screen.getByLabelText("Subject"), {
      target: { value: "4" },
    });
    fireEvent.change(screen.getByLabelText("Centre"), {
      target: { value: "8" },
    });
    fireEvent.change(screen.getByLabelText("Employee code"), {
      target: { value: "af777" },
    });
    fireEvent.click(screen.getByText("Create teacher"));

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith(
        "/api/admin/staff/teachers",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({
            user_permission_id: 88,
            subject_id: 4,
            centre_id: 8,
            teacher_id: "AF777",
            effective_on: TODAY,
          }),
        })
      );
    });
  });
});

describe("StaffGrid read-only viewer (D116)", () => {
  it("hides Add User and every row Edit control, showing a Read-only marker instead", () => {
    render(
      <StaffGrid
        initialRows={ROWS}
        initialSummary={SUMMARY}
        initialFilters={FILTERS}
        viewerReadOnly
      />
    );
    expect(screen.queryByLabelText("Add user")).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/^Edit /)).not.toBeInTheDocument();
    expect(screen.getAllByText("Read-only").length).toBe(ROWS.length);
    expect(screen.getByText("Read-only view of centre staff and their seats.")).toBeInTheDocument();
  });
});
