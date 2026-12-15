import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { PROGRAM_IDS } from "@/lib/constants";
import type { Student } from "@/components/StudentTable";
import EnrollmentTabContent from "./EnrollmentTabContent";

// A missing-detail chip pressed while the Dropout list is open (#667), with the
// real Student table under the real Data completeness section.

const { mockReplace } = vi.hoisted(() => ({ mockReplace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: mockReplace }),
  useSearchParams: () => new URLSearchParams("tab=enrollment&students=dropout"),
}));

function student(id: string, first_name: string, programId: number, overrides: Partial<Student> = {}): Student {
  return {
    group_user_id: `gu-${id}`,
    user_id: `u-${id}`,
    student_pk_id: id,
    first_name,
    last_name: null,
    phone: "9876543210",
    email: null,
    date_of_birth: "2009-05-15",
    student_id: `2028${id}`,
    apaar_id: null,
    category: "OBC",
    physically_handicapped: false,
    stream: "engineering",
    gender: "Female",
    annual_family_income: "Less than Rs. 1,00,000",
    board_stream: "PCM",
    g10_board: "CBSE",
    percentage_in_grade_10_math: "88",
    percentage_in_grade_10_science: "91",
    program_name: null,
    program_id: programId,
    student_program_ids: [programId],
    grade: 11,
    grade_id: "g-11",
    status: "active",
    updated_at: null,
    ...overrides,
  };
}

function renderTab(programId: number, label: string) {
  render(
    <EnrollmentTabContent
      programs={[{ id: programId, label, total: 2, byGrade: [], byGender: [], byCategory: [] }]}
      activeStudents={[
        student("1", "Asha", programId),
        student("2", "Bina", programId, { gender: null }),
      ]}
      dropoutStudents={[
        student("3", "Gita", programId, {
          status: "dropout",
          student_program_ids: [],
          dropout_program_ids: [programId],
        }),
      ]}
      canEdit
      canEditStudent
      canAddStudent={false}
      userProgramIds={[programId]}
      isAdmin={false}
      grades={[]}
      batches={[]}
      nvsStreams={[]}
      schoolUdise="12345678901"
      schoolCode="JNV001"
    />,
  );
}

const cards = () => screen.getAllByRole("heading", { level: 3 }).map(({ textContent }) => textContent);
const section = () => within(screen.getByTestId("data-completeness"));

beforeEach(() => {
  mockReplace.mockReset();
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ documents: {}, flags: [] }) })));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("EnrollmentTabContent - a chip pressed on the Dropout tab", () => {
  it.each([
    ["a chip", "1 of 2 students missing Gender"],
    ["Incomplete", "Incomplete: 1 of 2 students"],
  ])("JNV NVS: %s opens the Active list it narrows", async (_label, name) => {
    const user = userEvent.setup();
    renderTab(PROGRAM_IDS.NVS, "JNV NVS");
    expect(cards()).toContain("Gita");

    await user.click(section().getByRole("button", { name }));

    expect(screen.getByTestId("completeness-filter-bar")).toHaveTextContent("1 of 2 students");
    expect(cards()).toContain("Bina");
    expect(cards()).not.toContain("Asha");
    expect(cards()).not.toContain("Gita");
    // As if Active had been pressed: a reload stays on it.
    expect(mockReplace).toHaveBeenLastCalledWith("?tab=enrollment", { scroll: false });
  });

  it("JNV NVS: Clear leaves the Dropout list open", async () => {
    const user = userEvent.setup();
    renderTab(PROGRAM_IDS.NVS, "JNV NVS");
    await user.click(section().getByRole("button", { name: "1 of 2 students missing Gender" }));
    await user.click(screen.getByRole("button", { name: "Dropout (1)" }));

    await user.click(section().getByRole("button", { name: "Clear" }));
    expect(cards()).toContain("Gita");
  });

  it("a physical centre keeps the Dropout list open", async () => {
    const user = userEvent.setup();
    renderTab(PROGRAM_IDS.COE, "JNV CoE");

    await user.click(section().getByRole("button", { name: "1 of 2 students missing Gender" }));

    expect(screen.getByTestId("completeness-filter-bar")).toBeInTheDocument();
    expect(cards()).toContain("Gita");
    expect(mockReplace).not.toHaveBeenCalled();
  });
});
