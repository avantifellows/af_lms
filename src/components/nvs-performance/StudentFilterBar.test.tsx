import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import StudentFilterBar, { clampStudentFilters } from "./StudentFilterBar";

const OPTIONS = {
  exams: ["Engineering", "Medical", "not_set"],
  papers: [
    { key: "G11 JEE", label: "Grade 11 · JEE" },
    { key: "G12 NEET", label: "Grade 12 · NEET" },
  ],
};

describe("StudentFilterBar", () => {
  it("renders exam, paper, and search controls with accessible labels and calls handlers on change", async () => {
    const user = userEvent.setup();
    const onExamChange = vi.fn();
    const onPaperChange = vi.fn();
    const onSearchChange = vi.fn();

    render(
      <StudentFilterBar
        options={OPTIONS}
        exam="all"
        paper="all"
        search=""
        onExamChange={onExamChange}
        onPaperChange={onPaperChange}
        onSearchChange={onSearchChange}
      />,
    );

    const examSelect = screen.getByLabelText("Exam preparing for");
    expect(examSelect.querySelectorAll("option")).toHaveLength(4);
    expect(screen.getByRole("option", { name: "Not set" })).toHaveValue("not_set");

    await user.selectOptions(examSelect, "Medical");
    expect(onExamChange).toHaveBeenCalledWith("Medical");

    await user.selectOptions(screen.getByLabelText("Paper"), "G11 JEE");
    expect(onPaperChange).toHaveBeenCalledWith("G11 JEE");

    const searchInput = screen.getByLabelText("Search name or student ID");
    expect(searchInput).toHaveAttribute("placeholder", "Name or student ID");
    await user.type(searchInput, "A");
    expect(onSearchChange).toHaveBeenCalledWith("A");
  });
});

describe("clampStudentFilters", () => {
  it("keeps offered choices and resets stale ones to all while preserving search", () => {
    expect(
      clampStudentFilters({ exam: "Engineering", paper: "G11 JEE", search: "asha" }, OPTIONS),
    ).toEqual({ exam: "Engineering", paper: "G11 JEE", search: "asha" });

    expect(
      clampStudentFilters({ exam: "NDA", paper: "G11 NDA", search: "asha" }, OPTIONS),
    ).toEqual({ exam: "all", paper: "all", search: "asha" });
  });
});
