import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/image-resize", () => ({
  downscaleImage: vi.fn(async (file: File) => file),
}));

import type { JeeFormUpdate, JeeFormView } from "@/lib/blended-learning-jee-form-input";
import type { ExamAcknowledgement } from "@/lib/exam-acknowledgements";

import { JeeFormPanel } from "./JeeFormPanel";

const REMINDER_OPEN = { id: 81, text: "JEE Form Filling (Reminder)", status: "open" as const };
const ACK_SESSION_1: ExamAcknowledgement = {
  id: 401,
  exam_session: 1,
  pages: [{ page_number: 1, mime_type: "application/pdf" }],
  uploaded_by: "mentor@example.org",
  uploaded_at: "2026-11-10T08:00:00.000Z",
};
const TEACHER_ACK_SESSION_2: ExamAcknowledgement = {
  id: 402,
  exam_session: 2,
  pages: [{ page_number: 1, mime_type: "image/jpeg" }],
  uploaded_by: "teacher@avantifellows.org",
  uploaded_at: "2026-11-12T09:30:00.000Z",
};
const EMPTY_HISTORY = { available: false, entries: [], examNamesById: {}, truncated: false };
const AVAILABLE_HISTORY = {
  available: true,
  entries: [
    {
      id: 91,
      student_exam_record_id: 77,
      action: "created",
      source: "bl_jee_form",
      actor_email: "mentor@example.org",
      changes: { exam_id: [null, 1], exam_year: [null, 2027], application_number: [null, "270310000001"] },
      document_id: null,
      inserted_at: "2026-11-10T08:00:00.000Z",
      exam_name: "JEE Mains",
    },
  ],
  examNamesById: { 1: "JEE Mains" },
  truncated: false,
};
const EMPTY: JeeFormView = {
  current: null,
  earlier: [],
  reminderItems: [REMINDER_OPEN],
  passwordSaved: false,
  sessionsApplied: [],
  recordId: null,
  recordExamYear: null,
  recordApplicationNumber: null,
  acknowledgements: [],
  acknowledgementsAvailable: true,
  history: EMPTY_HISTORY,
};
const FILLED: JeeFormUpdate = {
  id: 3,
  status: "filled",
  applicationNumber: "270310000001",
  reasons: [],
  details: null,
  recordedOn: "2026-11-10",
  flagRaised: false,
};
const NOT_FILLED: JeeFormUpdate = {
  id: 2,
  status: "not_filled",
  applicationNumber: null,
  reasons: ["certificate_not_available", "other"],
  details: "Waiting for the income certificate",
  recordedOn: "2026-11-03",
  flagRaised: true,
};
const SAVED_FILLED: JeeFormView = {
  current: FILLED,
  earlier: [NOT_FILLED],
  reminderItems: [{ ...REMINDER_OPEN, status: "done" }],
  passwordSaved: true,
  sessionsApplied: [1, 2],
  recordId: 77,
  recordExamYear: 2027,
  recordApplicationNumber: "270310000001",
  acknowledgements: [ACK_SESSION_1],
  acknowledgementsAvailable: true,
  history: AVAILABLE_HISTORY,
};
const TYPED = "fake-portal-pass-1";

let fetchMock: ReturnType<typeof vi.fn>;
const onSaved = vi.fn();
const onClose = vi.fn();

function sentForm(): FormData {
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe("/api/blended-learning/students/501/jee-form");
  expect(init.method).toBe("POST");
  return init.body as FormData;
}

function panel(form: JeeFormView, canRecord = true, canReveal = true) {
  return render(
    <JeeFormPanel studentId={501} form={form} canRecord={canRecord} canReveal={canReveal} onSaved={onSaved} onClose={onClose} />
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock = vi.fn(async () => new Response(JSON.stringify({ form: SAVED_FILLED }), { status: 201 }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("JeeFormPanel for a recorder", () => {
  it("opens straight to the choice; Filled asks for app number, sessions, password and shows the slot hint before Save", async () => {
    panel(EMPTY);

    const group = screen.getByRole("group", { name: "Has the student filled the form?" });
    expect(within(group).getAllByRole("radio").map((radio) => radio.closest("label")?.textContent)).toEqual([
      "Filled",
      "Not filled",
    ]);
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "Filled" }));
    expect(screen.getByLabelText("Application number")).toBeInTheDocument();
    expect(screen.getByText("Save the form with a session ticked to upload its confirmation page.")).toBeInTheDocument();
    const password = screen.getByLabelText("Exam portal password");
    expect(password).toBeRequired();
    expect(password).toHaveAttribute("type", "password");
    expect(password).toHaveAttribute("autocomplete", "new-password");
    await userEvent.click(screen.getByRole("button", { name: "Show typed password" }));
    expect(password).toHaveAttribute("type", "text");
  });

  it("is prefilled from what is saved, and Cancel closes the row", async () => {
    panel({ ...EMPTY, current: NOT_FILLED, reminderItems: [] });

    expect(screen.getByRole("radio", { name: "Not filled" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Other" })).toBeChecked();
    expect(screen.getByLabelText("Details")).toHaveValue("Waiting for the income certificate");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("posts Filled without any confirmation file, then shows saved status with per-session slots", async () => {
    const { rerender } = panel(EMPTY);
    await userEvent.click(screen.getByRole("radio", { name: "Filled" }));
    expect(screen.getByText(/Saving ticks the student's “JEE Form Filling \(Reminder\)” action item/)).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("Application number"), "270310000001");
    await userEvent.click(screen.getByRole("checkbox", { name: "Session 2" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Session 1" }));
    await userEvent.type(screen.getByLabelText("Exam portal password"), TYPED);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    const body = sentForm();
    expect([...new Set(body.keys())].sort()).toEqual(["applicationNumber", "password", "sessions", "status"]);
    expect(body.getAll("sessions")).toEqual(["1", "2"]);
    expect(body.get("status")).toBe("filled");
    expect(body.get("password")).toBe(TYPED);
    expect(body.get("applicationNumber")).toBe("270310000001");
    expect(onSaved).toHaveBeenCalledWith(SAVED_FILLED);

    rerender(<JeeFormPanel studentId={501} form={SAVED_FILLED} canRecord canReveal onSaved={onSaved} onClose={onClose} />);
    expect(screen.getByRole("status")).toHaveTextContent("Saved");
    expect(screen.getByText("270310000001")).toHaveClass("font-mono");
    expect(screen.getByText("Sessions applied").nextElementSibling).toHaveTextContent("Session 1, Session 2");
    expect(screen.getByText("JEE Form Filling (Reminder)")).toHaveClass("line-through");
    expect(screen.getByText("Done")).toBeInTheDocument();

    const slot1 = screen.getByTestId("jee-ack-slot-1");
    expect(within(slot1).getByRole("link", { name: "View" })).toHaveAttribute(
      "href",
      "/api/blended-learning/students/501/jee-form/confirmation?session=1",
    );
    expect(within(slot1).getByText(/10 Nov 2026 · mentor@example\.org/)).toBeInTheDocument();

    const slot2 = screen.getByTestId("jee-ack-slot-2");
    expect(within(slot2).getByText("Not uploaded")).toBeInTheDocument();
    expect(within(slot2).getByRole("button", { name: "Upload Session 2 confirmation page" })).toBeInTheDocument();
  });

  it("shows server field errors and network errors", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: "This application number is already saved for JEE Advanced.",
          fieldErrors: { applicationNumber: "This application number is already saved for JEE Advanced." },
        }),
        { status: 409 },
      ),
    );
    panel(EMPTY);
    await userEvent.click(screen.getByRole("radio", { name: "Filled" }));
    await userEvent.type(screen.getByLabelText("Application number"), "2703");
    await userEvent.click(screen.getByRole("checkbox", { name: "Session 1" }));
    await userEvent.type(screen.getByLabelText("Exam portal password"), TYPED);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("This application number is already saved for JEE Advanced.")).toBeInTheDocument();

    fetchMock.mockRejectedValueOnce(new TypeError("offline"));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't save. Check your connection and try again.");
  });
});

describe("JeeFormPanel per-session confirmation slots and warnings", () => {
  it("uploads a photo/PDF to a saved session slot, replaces it, and removes it behind a confirm step", async () => {
    const updatedAfterUpload: JeeFormView = {
      ...SAVED_FILLED,
      acknowledgements: [ACK_SESSION_1, TEACHER_ACK_SESSION_2],
    };
    const updatedAfterDelete: JeeFormView = {
      ...SAVED_FILLED,
      acknowledgements: [],
    };
    panel(SAVED_FILLED);

    // Upload a JPEG to Session 2
    const input2 = screen.getByLabelText("Choose Session 2 confirmation page");
    fireEvent.change(input2, {
      target: { files: [new File(["jpg"], "s2.jpg", { type: "image/jpeg" })] },
    });
    expect(await screen.findByText("s2.jpg")).toBeInTheDocument();

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ acknowledgement: TEACHER_ACK_SESSION_2, form: updatedAfterUpload }), { status: 201 }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Upload Session 2 confirmation page" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(updatedAfterUpload));
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/blended-learning/students/501/jee-form/confirmation?session=2",
      expect.objectContaining({ method: "POST" }),
    );

    // Remove Session 1 behind a confirm step: Keep cancels, Confirm remove sends DELETE
    const slot1 = screen.getByTestId("jee-ack-slot-1");
    await userEvent.click(within(slot1).getByRole("button", { name: "Remove Session 1 confirmation page" }));
    expect(within(slot1).getByRole("button", { name: "Confirm removing Session 1 confirmation page" })).toBeInTheDocument();
    await userEvent.click(within(slot1).getByRole("button", { name: "Keep" }));
    expect(within(slot1).queryByRole("button", { name: "Confirm removing Session 1 confirmation page" })).not.toBeInTheDocument();

    await userEvent.click(within(slot1).getByRole("button", { name: "Remove Session 1 confirmation page" }));
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ form: updatedAfterDelete }), { status: 200 }));
    await userEvent.click(within(slot1).getByRole("button", { name: "Confirm removing Session 1 confirmation page" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(updatedAfterDelete));
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/blended-learning/students/501/jee-form/confirmation?session=1",
      { method: "DELETE" },
    );
  });

  it("shows slot validation and server errors cleanly", async () => {
    panel(SAVED_FILLED);
    const input2 = screen.getByLabelText("Choose Session 2 confirmation page");

    // Unsupported file
    fireEvent.change(input2, {
      target: { files: [new File(["hi"], "note.txt", { type: "text/plain" })] },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(/Choose a photo/i);

    // Valid PDF then server 409
    fireEvent.change(input2, {
      target: { files: [new File(["%PDF-"], "ack.pdf", { type: "application/pdf" })] },
    });
    expect(await screen.findByText("ack.pdf")).toBeInTheDocument();
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: "Changed while uploading" }), { status: 409 }));
    await userEvent.click(screen.getByRole("button", { name: "Upload Session 2 confirmation page" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Changed while uploading");
  });

  it("warns 'Saving will also remove: …' when unticking a session, changing the application number, or taking over a set year", async () => {
    const { unmount } = panel(SAVED_FILLED);
    expect(screen.queryByTestId("jee-retire-warning")).not.toBeInTheDocument();

    // Unticking Session 2 (no file) -> no warning
    await userEvent.click(screen.getByRole("checkbox", { name: "Session 2" }));
    expect(screen.queryByTestId("jee-retire-warning")).not.toBeInTheDocument();

    // Unticking Session 1 (has file) -> warning
    await userEvent.click(screen.getByRole("checkbox", { name: "Session 1" }));
    expect(screen.getByTestId("jee-retire-warning")).toHaveTextContent(
      "Saving will also remove: Session 1 exam acknowledgement.",
    );

    // Re-tick Session 1 -> warning clears
    await userEvent.click(screen.getByRole("checkbox", { name: "Session 1" }));
    expect(screen.queryByTestId("jee-retire-warning")).not.toBeInTheDocument();

    // Real application number change -> warning
    const numInput = screen.getByLabelText("Application number");
    await userEvent.clear(numInput);
    await userEvent.type(numInput, "270310000099");
    expect(screen.getByTestId("jee-retire-warning")).toHaveTextContent(
      "Saving will also remove: Session 1 exam acknowledgement.",
    );
    unmount();

    // Takeover from set prior year (2026 -> 2027) -> warning immediately on Filled
    panel({ ...SAVED_FILLED, recordExamYear: 2026 });
    expect(screen.getByTestId("jee-retire-warning")).toHaveTextContent(
      "Saving will also remove: Session 1 exam acknowledgement.",
    );
  });

  it("shows a teacher's Exams-tab upload on the BL card before the Mentor's first save", () => {
    const withTeacherUpload: JeeFormView = {
      ...EMPTY,
      recordId: 55,
      recordExamYear: null,
      recordApplicationNumber: "270310000001",
      sessionsApplied: [2],
      acknowledgements: [TEACHER_ACK_SESSION_2],
    };

    // Viewer sees Not recorded yet + teacher's Session 2 upload (View, date, uploader)
    const { unmount } = panel(withTeacherUpload, false);
    expect(screen.getByText("Not recorded yet.")).toBeInTheDocument();
    const slot2 = screen.getByTestId("jee-ack-slot-2");
    expect(within(slot2).getByRole("link", { name: "View" })).toHaveAttribute(
      "href",
      "/api/blended-learning/students/501/jee-form/confirmation?session=2",
    );
    expect(within(slot2).getByText(/12 Nov 2026 · teacher@avantifellows\.org/)).toBeInTheDocument();
    expect(within(slot2).queryByRole("button")).not.toBeInTheDocument();
    unmount();

    // Mentor sees it immediately too, even before choosing Filled
    panel(withTeacherUpload, true);
    expect(screen.getByTestId("jee-ack-slot-2")).toBeInTheDocument();
  });
});

describe("JeeFormPanel for a viewer and shared History section", () => {
  it("shows an admin Filled with per-session View links, date, uploader, Not uploaded, and no edit buttons; renders shared History", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ password: "fake-revealed-4" }), { status: 200 }));
    panel(SAVED_FILLED, false);

    expect(screen.getByText("270310000001")).toHaveClass("font-mono");
    const slot1 = screen.getByTestId("jee-ack-slot-1");
    expect(within(slot1).getByRole("link", { name: "View" })).toHaveAttribute(
      "href",
      "/api/blended-learning/students/501/jee-form/confirmation?session=1",
    );
    expect(within(slot1).getByText(/10 Nov 2026 · mentor@example\.org/)).toBeInTheDocument();
    expect(within(slot1).queryByRole("button")).not.toBeInTheDocument();

    const slot2 = screen.getByTestId("jee-ack-slot-2");
    expect(within(slot2).getByText("Not uploaded")).toBeInTheDocument();
    expect(within(slot2).queryByRole("button")).not.toBeInTheDocument();

    const change = screen.getByRole("button", { name: "Change status" });
    expect(change).toBeDisabled();
    expect(change).toHaveAttribute("title", "View only");

    // Shared collapsible History section
    const historySection = screen.getByTestId("exam-history-section");
    await userEvent.click(within(historySection).getByRole("button", { name: /History/ }));
    expect(within(historySection).getByText(/Added JEE Mains registration/)).toBeInTheDocument();
    expect(within(historySection).getByText("Blended Learning JEE form")).toBeInTheDocument();

    // Show password still works for writable admin
    const show = screen.getByRole("button", { name: "Show password" });
    expect(show).toBeEnabled();
    await userEvent.click(show);
    expect(await screen.findByText("fake-revealed-4")).toBeInTheDocument();
  });

  it("hides the History section when history is unavailable, and disables Show password for read-only accounts", async () => {
    panel({ ...SAVED_FILLED, history: EMPTY_HISTORY }, false, false);
    expect(screen.queryByTestId("exam-history-section")).not.toBeInTheDocument();
    const show = screen.getByRole("button", { name: "Show password" });
    expect(show).toBeDisabled();
    expect(show).toHaveAttribute("title", "View only");
  });

  it("shows Not filled with its reasons, details and flag, and earlier updates", async () => {
    panel({ ...EMPTY, current: NOT_FILLED, earlier: [FILLED], reminderItems: [] }, false);
    expect(within(screen.getByRole("list", { name: "Reasons" })).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Certificate is not available",
      "Other",
    ]);
    expect(screen.getByText("Waiting for the income certificate")).toBeInTheDocument();
    expect(screen.getByText("Flagged to the program team")).toBeInTheDocument();
    await userEvent.click(screen.getByText("Earlier updates (1)"));
    expect(screen.getByText(/Filled · 270310000001/)).toBeInTheDocument();
  });
});
