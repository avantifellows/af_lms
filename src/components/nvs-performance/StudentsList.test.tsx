import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import StudentsList from "./StudentsList";
import type { NvsStudentRow } from "@/lib/nvs-performance-rules";

// Render details of the NVS Students list (#553, PF-E) the browser seam can't
// reach cheaply: the phone cards (below `sm`) and the text for a missing
// student ID or exam. Rows are made up; the rules that make them are tested in
// `nvs-performance-rules.test.ts`.
const row = (over: Partial<NvsStudentRow>): NvsStudentRow => ({
  key: `${over.userId}|paper`,
  userId: "u",
  name: "",
  studentId: null,
  grade: 11,
  examPreparingFor: null,
  paperKey: "2026-11/G11 JEE",
  paperLabel: "Grade 11 · JEE",
  absent: false,
  submitted: true,
  marks: null,
  maxMarks: null,
  score: null,
  classAverage: null,
  belowClassAverage: false,
  accuracy: null,
  attemptRate: null,
  timeSpent: null,
  struggled: false,
  under90: false,
  ...over,
});

// No subject results and no month detail: nothing to open, download off.
const NO_DETAIL = { data: { results: [] }, detail: null, onDownload: async () => {} };

const ROWS: NvsStudentRow[] = [
  row({ userId: "asha", name: "Asha Bose", studentId: "ID-1", examPreparingFor: "Engineering", marks: -3, maxMarks: 300, score: -0.01, struggled: true, under90: true, timeSpent: 3600 }),
  row({ userId: "bala", name: "Bala Nair", marks: 30, maxMarks: 300, score: 0.1, submitted: false, timeSpent: 7200 }),
  row({ key: "dev|absent", userId: "dev", name: "Dev Shah", studentId: "ID-4", examPreparingFor: "NDA", paperKey: null, paperLabel: null, absent: true, submitted: false }),
];

describe("StudentsList", () => {
  it("shows the same rows as phone cards, in the same order, absent students last", async () => {
    render(<StudentsList rows={ROWS} placement="school" {...NO_DETAIL} />);
    await userEvent.click(screen.getByRole("button", { name: "All students (3)" }));

    const cards = within(screen.getByRole("list", { name: "Students" })).getAllByRole("listitem");
    expect(cards.map((card) => card.textContent)).toEqual([
      expect.stringMatching(/^Asha Bose.*ID-1.*Grade 11 · Engineering.*−3 \/ 300.*−1%.*1h 0m.*Struggled.*Under 90 min$/),
      expect.stringMatching(/^Bala Nair.*Not submitted$/),
      expect.stringMatching(/^Dev Shah.*ID-4.*Grade 11 · NDA.*Absent$/),
    ]);
  });

  it("shows — for a missing student ID and Not set for a missing exam", async () => {
    render(<StudentsList rows={ROWS} placement="school" {...NO_DETAIL} />);
    await userEvent.click(screen.getByRole("button", { name: "All students (3)" }));

    const bala = within(screen.getByRole("table", { name: "Students" })).getByRole("row", { name: /Bala Nair/ });
    expect(within(bala).getByText("—", { selector: "span" })).toBeInTheDocument();
    expect(within(bala).getByText("Grade 11 · Not set")).toBeInTheDocument();
  });

  it("says why Download students is off while the month's chapter detail loads", () => {
    render(<StudentsList rows={ROWS} placement="school" {...NO_DETAIL} />);

    expect(screen.getByRole("button", { name: "Download students" })).toBeDisabled();
    expect(screen.getByText("Loading chapter details…")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });

  it("says when the chapter detail failed, and asks for it again on Retry", async () => {
    const onRetryDetail = vi.fn();
    render(<StudentsList rows={ROWS} placement="paper" {...NO_DETAIL} detailStatus="failed" onRetryDetail={onRetryDetail} />);

    expect(screen.getByRole("button", { name: "Download students" })).toBeDisabled();
    expect(screen.getByText("Couldn't load chapter details.")).toBeInTheDocument();
    expect(screen.queryByText("Loading chapter details…")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetryDetail).toHaveBeenCalledTimes(1);
  });

  it("has no note once the chapter detail is loaded", () => {
    render(<StudentsList rows={ROWS} placement="school" {...NO_DETAIL} detail={{ month: "2026-11", chapters: [], questions: [] }} />);

    expect(screen.getByRole("button", { name: "Download students" })).toBeEnabled();
    expect(screen.queryByText("Loading chapter details…")).not.toBeInTheDocument();
    expect(screen.queryByText("Couldn't load chapter details.")).not.toBeInTheDocument();
  });

  it("says so when a tab has no students", async () => {
    render(<StudentsList rows={ROWS.slice(1)} placement="paper" {...NO_DETAIL} />);

    expect(screen.getByRole("button", { name: "Struggled (0)" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("No students in this list.")).toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "Students" })).not.toBeInTheDocument();
  });
});
