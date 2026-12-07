import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import PhasePlanSetup from "./PhasePlanSetup";
import {
  HOLISTIC_CLOSING_PHASE_CHANGED_ERROR,
  HOLISTIC_REPLACE_CONFIRMATION_STALE_ERROR,
  HOLISTIC_REPLACEMENT_ALREADY_EXISTS_ERROR,
  HOLISTIC_UNDONE_DRAFT_GRADE_ERROR,
  HOLISTIC_UNDONE_DRAFT_LOCK_ERROR,
  HOLISTIC_UNDONE_DRAFT_UNDO_ERROR,
  HOLISTIC_WAITING_DRAFT_GRADE_ERROR,
  HOLISTIC_WAITING_DRAFT_LOCK_ERROR,
  HOLISTIC_WAITING_DRAFT_UNDO_ERROR,
  holisticReplaceTargetNotActiveError,
} from "@/lib/holistic-phase-messages";

describe("PhasePlanSetup", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ plan: null }) }));
  });

  it("only offers a blank Plan when no prior-year Plan exists", async () => {
    render(<PhasePlanSetup />);

    expect(await screen.findByRole("button", { name: "Start blank" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Copy previous year" })).not.toBeInTheDocument();
    expect(screen.getByText("Start with no Phases and add them from this workspace.")).toBeInTheDocument();
    expect(screen.getByText(`Create the 2026-2027 Phase Plan`)).toBeInTheDocument();
  });

  it("offers to copy when a prior-year Plan exists", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ plan: null }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ plan: { id: 6 } }) });
    vi.stubGlobal("fetch", fetchMock);

    render(<PhasePlanSetup />);

    expect(await screen.findByRole("button", { name: "Copy previous year" })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "/api/holistic-mentorship/phase-plans?academic_year=2025-2026&program_id=1"
    );
    expect(screen.getByText(/copy last year's definitions/)).toBeInTheDocument();
  });

  it("ignores an old Phase Plan response after switching Programs", async () => {
    let finishJnv!: (response: unknown) => void;
    let finishEmrs!: (response: unknown) => void;
    const jnvResponse = new Promise((resolve) => { finishJnv = resolve; });
    const emrsResponse = new Promise((resolve) => { finishEmrs = resolve; });
    vi.stubGlobal("fetch", vi.fn()
      .mockReturnValueOnce(jnvResponse)
      .mockReturnValueOnce(emrsResponse));
    const plan = (title: string) => ({
      plan: {
        id: 7,
        academicYear: "2026-2027",
        editable: true,
        phases: [{
          id: 21,
          number: 1,
          grade: 11,
          title,
          state: "locked",
          guidanceMarkdown: "Guidance",
          revision: 1,
          frozen: false,
          everOpened: false,
          used: false,
          active: false,
          questions: [{ id: 41, text: "Question" }],
        }],
      },
    });
    const view = render(<PhasePlanSetup programId={1} />);
    view.rerender(<PhasePlanSetup programId={78} />);

    await act(async () => {
      finishEmrs({ ok: true, json: async () => plan("EMRS Plan") });
    });
    expect(await screen.findByRole("button", { name: /EMRS Plan/ })).toBeInTheDocument();

    await act(async () => {
      finishJnv({ ok: true, json: async () => plan("JNV Plan") });
    });
    expect(screen.getByRole("button", { name: /EMRS Plan/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /JNV Plan/ })).not.toBeInTheDocument();
  });

  it("edits and reorders questions on an opened unused Phase after confirmation", async () => {
    const user = userEvent.setup();
    const phase = {
      id: 21, number: 1, grade: 11, title: "Opened title", state: "open",
      guidanceMarkdown: "Opened Guidance", revision: 2, frozen: false,
      everOpened: true, used: false, active: true,
      questions: [{ id: 41, text: "First Question" }, { id: 42, text: "Second Question" }],
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ plan: {
        id: 7, academicYear: "2026-2027", editable: true, phases: [phase],
      } }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ plan: {
        id: 7, academicYear: "2026-2027", editable: true, phases: [phase],
      } }) });
    vi.stubGlobal("fetch", fetchMock);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<PhasePlanSetup />);

    await user.click(await screen.findByRole("button", { name: /Opened title/ }));
    // An Open Phase keeps its Grade (#536); the rest of its definition stays editable.
    expect(screen.getByRole("button", { name: "Grade 11" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Grade 12" })).toBeDisabled();
    expect(screen.getByText("Return this Phase to Locked to change its Grade.")).toBeInTheDocument();
    expect(screen.getByLabelText("Title")).toBeEnabled();
    expect(screen.getByLabelText("Question 1")).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Move Question 2 up" }));
    expect(screen.getByLabelText("Question 1")).toHaveValue("Second Question");
    expect(screen.getByRole("button", { name: "Move Question 1 up" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Save Phase" }));
    expect(confirm).toHaveBeenCalledWith("Save changes to this previously opened Phase?");
    expect(JSON.parse(fetchMock.mock.calls[1][1]?.body as string)).toMatchObject({
      action: "update",
      confirmed: true,
      questions: [{ id: 42, text: "Second Question" }, { id: 41, text: "First Question" }],
    });
  });

  it("allows more than four Questions", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ plan: {
      id: 7, academicYear: "2026-2027", editable: true, phases: [{
        id: 21, number: 1, grade: 11, title: "Saved title", state: "locked",
        guidanceMarkdown: "Saved Guidance", revision: 2, frozen: false,
        everOpened: false, used: false, active: false,
        questions: [1, 2, 3, 4].map((id) => ({ id, text: `Question ${id}` })),
      }],
    } }) }));
    render(<PhasePlanSetup />);

    await user.click(await screen.findByRole("button", { name: /Saved title/ }));
    await user.click(screen.getByRole("button", { name: "Add Question" }));

    expect(screen.getByLabelText("Question 5")).toBeEnabled();
    expect(screen.getByRole("button", { name: "Add Question" })).toBeEnabled();
  });

  it("disables Save and Discard until the draft has unsaved changes", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ plan: {
      id: 7, academicYear: "2026-2027", editable: true, phases: [{
        id: 21, number: 1, grade: 11, title: "Saved title", state: "locked",
        guidanceMarkdown: "Saved Guidance", revision: 2, frozen: false,
        everOpened: false, used: false, active: false,
        questions: [{ id: 41, text: "Saved Question" }],
      }],
    } }) }));
    render(<PhasePlanSetup />);

    await user.click(await screen.findByRole("button", { name: /Saved title/ }));
    expect(screen.getByRole("button", { name: "Save Phase" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Discard" })).toBeDisabled();
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("Title"), "!");
    expect(screen.getByRole("button", { name: "Save Phase" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Discard" })).toBeEnabled();
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(screen.getByLabelText("Title")).toHaveValue("Saved title");
    expect(screen.getByRole("button", { name: "Save Phase" })).toBeDisabled();
  });

  it("keeps the moved Phase selected after a reorder", async () => {
    const user = userEvent.setup();
    const lockedPhase = (id: number, number: number, title: string) => ({
      id, number, grade: 11, title, state: "locked",
      guidanceMarkdown: "Guidance", revision: 1, frozen: false,
      everOpened: false, used: false, active: false,
      questions: [{ id: id * 10, text: "Question" }],
    });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ plan: {
        id: 7, academicYear: "2026-2027", editable: true,
        phases: [lockedPhase(21, 1, "First title"), lockedPhase(22, 2, "Second title")],
      } }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ plan: {
        id: 7, academicYear: "2026-2027", editable: true,
        phases: [lockedPhase(22, 1, "Second title"), lockedPhase(21, 2, "First title")],
      } }) });
    vi.stubGlobal("fetch", fetchMock);
    render(<PhasePlanSetup />);

    await user.click(await screen.findByRole("button", { name: /Second title/ }));
    await user.click(screen.getByRole("button", { name: "Move Phase 2 up" }));

    expect(JSON.parse(fetchMock.mock.calls[1][1]?.body as string)).toMatchObject({
      action: "reorder",
      phases: [{ id: 22, expected_revision: 1 }, { id: 21, expected_revision: 1 }],
    });
    expect(await screen.findByRole("heading", { name: "Phase 1 - Second title" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Second title/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /First title/ })).toHaveAttribute("aria-pressed", "false");
  });

  it("preserves unsaved text when an optimistic save conflicts", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ plan: {
        id: 7, academicYear: "2026-2027", editable: true, phases: [{
          id: 21, number: 1, grade: 11, title: "Saved title", state: "locked",
          guidanceMarkdown: "Saved Guidance", revision: 2, frozen: false,
          everOpened: false, used: false, active: false,
          questions: [{ id: 41, text: "Saved Question" }],
        }],
      } }) })
      .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: "Phase changed", currentRevision: 3 }) });
    vi.stubGlobal("fetch", fetchMock);
    render(<PhasePlanSetup />);

    await user.click(await screen.findByRole("button", { name: /Saved title/ }));
    expect(screen.getByRole("button", { name: /Saved title/ })).toHaveAttribute("aria-pressed", "true");
    const title = screen.getByLabelText("Title");
    await user.clear(title);
    await user.type(title, "Unsaved title");
    await user.click(screen.getByRole("button", { name: "Save Phase" }));

    expect(title).toHaveValue("Unsaved title");
    expect(await screen.findByRole("alert")).toHaveTextContent("your unsaved text is preserved");
  });

  it("does not offer edits for a frozen Phase", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ plan: {
      id: 7, academicYear: "2026-2027", editable: true, phases: [{
        id: 21, number: 1, grade: 11, title: "Frozen title", state: "open",
        guidanceMarkdown: "Frozen Guidance", revision: 3, frozen: true,
        everOpened: true, used: true, active: true,
        questions: [{ id: 41, text: "Frozen Question" }],
      }],
    } }) }));
    const user = userEvent.setup();
    render(<PhasePlanSetup />);

    await user.click(await screen.findByRole("button", { name: /Frozen title/ }));

    expect(screen.getByLabelText("Guidance Markdown")).toHaveAttribute("readonly");
    expect(screen.getByRole("button", { name: "Save Phase" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Return to Locked" })).toBeDisabled();
  });

  it("renders an otherwise editable Phase Plan without mutation controls when access is read-only", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ plan: {
      id: 7, academicYear: "2026-2027", editable: true, phases: [{
        id: 21, number: 1, grade: 11, title: "Current title", state: "locked",
        guidanceMarkdown: "Current Guidance", revision: 2, frozen: false,
        everOpened: false, used: false, active: false,
        questions: [{ id: 41, text: "Current Question" }],
      }],
    } }) }));

    render(<PhasePlanSetup canEdit={false} />);

    expect(await screen.findByRole("button", { name: /Current title/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add Phase" })).not.toBeInTheDocument();
    expect(await screen.findByLabelText("Title")).toBeDisabled();
    expect(screen.getByLabelText("Guidance Markdown")).toHaveAttribute("readonly");
    expect(screen.queryByRole("button", { name: "Save Phase" })).not.toBeInTheDocument();
  });

  describe("Phase state changes", () => {
    const planWith = (state: "locked" | "open") => ({ plan: {
      id: 7, academicYear: "2026-2027", editable: true, phases: [{
        id: 21, number: 1, grade: 11, title: "Lifecycle title", state,
        guidanceMarkdown: "Guidance", revision: 4, frozen: false,
        everOpened: state === "open", used: false, active: state === "open",
        questions: [{ id: 41, text: "Question" }],
      }],
    } });

    it("opens a Locked Phase after confirmation and keeps it selected after the reload", async () => {
      const user = userEvent.setup();
      const fetchMock = vi.fn()
        .mockResolvedValueOnce({ ok: true, json: async () => planWith("locked") })
        // Every open asks the server which Phase, if any, it closes.
        .mockResolvedValueOnce({ ok: true, json: async () => ({ impact: { closing: null } }) })
        .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true }) })
        .mockResolvedValueOnce({ ok: true, json: async () => planWith("open") });
      vi.stubGlobal("fetch", fetchMock);
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
      render(<PhasePlanSetup />);

      await user.click(await screen.findByRole("button", { name: /Lifecycle title/ }));
      await user.click(screen.getByRole("button", { name: "Open Phase" }));

      await waitFor(() => expect(confirm).toHaveBeenCalledWith("Open Phase 1?"));
      expect(fetchMock.mock.calls[1][0]).toContain("open_impact_phase_id=21");
      expect(fetchMock.mock.calls[2][1]).toMatchObject({ method: "PATCH" });
      expect(JSON.parse(fetchMock.mock.calls[2][1]?.body as string)).toEqual({
        action: "state", phase_id: 21, expected_revision: 4, state: "open", confirmed: true, program_id: 1,
        // The server said no Phase closes; it refuses the open if that has changed.
        expected_closing_phase_id: null,
      });
      expect(fetchMock).toHaveBeenCalledTimes(4);
      expect(await screen.findByRole("button", { name: "Return to Locked" })).toBeInTheDocument();
      expect(screen.getByLabelText("Title")).toHaveValue("Lifecycle title");
    });

    it("leaves an Open Phase unchanged when the return to Locked is cancelled", async () => {
      const user = userEvent.setup();
      const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => planWith("open") });
      vi.stubGlobal("fetch", fetchMock);
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
      render(<PhasePlanSetup />);

      await user.click(await screen.findByRole("button", { name: /Lifecycle title/ }));
      await user.click(screen.getByRole("button", { name: "Return to Locked" }));

      expect(confirm).toHaveBeenCalledWith("Return to Locked Phase 1?");
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("keeps the Phase selected without reloading when the state change fails", async () => {
      const user = userEvent.setup();
      const fetchMock = vi.fn()
        .mockResolvedValueOnce({ ok: true, json: async () => planWith("open") })
        .mockResolvedValueOnce({ ok: false, status: 422, json: async () => ({ error: "Phase has Notes" }) });
      vi.stubGlobal("fetch", fetchMock);
      vi.spyOn(window, "confirm").mockReturnValue(true);
      render(<PhasePlanSetup />);

      await user.click(await screen.findByRole("button", { name: /Lifecycle title/ }));
      await user.click(screen.getByRole("button", { name: "Return to Locked" }));

      expect(JSON.parse(fetchMock.mock.calls[1][1]?.body as string)).toMatchObject({ state: "locked" });
      expect(await screen.findByText("Phase has Notes")).toBeInTheDocument();
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(screen.getByLabelText("Title")).toHaveValue("Lifecycle title");
    });
  });

  describe("closing the Grade's earlier Phase (#536)", () => {
    afterEach(() => vi.restoreAllMocks());

    type PhaseOverrides = { state?: "open" | "locked"; active?: boolean; used?: boolean; everOpened?: boolean };
    const phase = (id: number, number: number, grade: 11 | 12, overrides: PhaseOverrides = {}) => ({
      id, number, grade, title: `Title ${number}`, state: "locked", guidanceMarkdown: "Guidance",
      revision: 4, frozen: false, everOpened: false, used: false, active: false,
      questions: [{ id: 40 + id, text: "Question" }], ...overrides,
    });
    const planOf = (...phases: ReturnType<typeof phase>[]) =>
      ({ plan: { id: 7, academicYear: "2026-2027", editable: true, phases } });
    const ok = (body: unknown) => ({ ok: true, json: async () => body });
    // Phase 1 is Grade 11's Active Phase and Phase 3 is its next, still Locked.
    const beforeOpening = planOf(
      phase(21, 1, 11, { state: "open", active: true, used: true, everOpened: true }),
      phase(22, 2, 12, { state: "open", active: true, used: true, everOpened: true }),
      phase(23, 3, 11),
    );
    const afterOpening = planOf(
      phase(21, 1, 11, { state: "open", used: true, everOpened: true }),
      phase(22, 2, 12, { state: "open", active: true, used: true, everOpened: true }),
      phase(23, 3, 11, { state: "open", active: true, everOpened: true }),
    );

    async function clickOpenPhase3(impactResponse: unknown) {
      const user = userEvent.setup();
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(ok(beforeOpening))
        .mockResolvedValueOnce(impactResponse)
        .mockResolvedValueOnce(ok({ ok: true }))
        .mockResolvedValueOnce(ok(afterOpening));
      vi.stubGlobal("fetch", fetchMock);
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
      render(<PhasePlanSetup />);
      await user.click(await screen.findByRole("button", { name: /Title 3/ }));
      await user.click(screen.getByRole("button", { name: "Open Phase" }));
      return { fetchMock, confirm };
    }

    it("tells the Admin which Phase closes and how many Mentees are left without Notes", async () => {
      const { fetchMock, confirm } = await clickOpenPhase3(
        ok({ impact: { closing: { id: 21, number: 1, menteesWithoutNotes: 45, unsubmittedDrafts: 1 } } })
      );

      expect(fetchMock.mock.calls[1][0]).toBe(
        "/api/holistic-mentorship/phase-plans?program_id=1&open_impact_phase_id=23"
      );
      expect(confirm).toHaveBeenCalledWith([
        "Open Phase 3?",
        "Phase 1 will close for Grade 11. Mentors will still be able to read its Notes, but not add or change them.",
        "45 assigned Mentees have no submitted Notes in Phase 1 (1 with an unsubmitted draft). Their Notes cannot be added after this.",
      ].join("\n\n"));
      // What the Admin was told goes back with the open.
      expect(JSON.parse(fetchMock.mock.calls[2][1]?.body as string)).toMatchObject({
        action: "state", phase_id: 23, state: "open", confirmed: true, expected_closing_phase_id: 21,
      });
    });

    it("says so when every assigned Mentee already has submitted Notes", async () => {
      const { confirm } = await clickOpenPhase3(
        ok({ impact: { closing: { id: 21, number: 1, menteesWithoutNotes: 0, unsubmittedDrafts: 0 } } })
      );

      expect(confirm).toHaveBeenLastCalledWith(
        expect.stringContaining("No assigned Mentee is missing Notes in Phase 1.")
      );
    });

    it("counts one Mentee in the singular and leaves out drafts when there are none", async () => {
      const { confirm } = await clickOpenPhase3(
        ok({ impact: { closing: { id: 21, number: 1, menteesWithoutNotes: 1, unsubmittedDrafts: 0 } } })
      );

      expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining(
        "1 assigned Mentee has no submitted Notes in Phase 1. Their Notes cannot be added after this."
      ));
    });

    it("still warns that the Phase closes when the count cannot be loaded", async () => {
      const { fetchMock, confirm } = await clickOpenPhase3({ ok: false, status: 500, json: async () => ({ error: "boom" }) });

      expect(confirm).toHaveBeenCalledWith([
        "Open Phase 3?",
        "Phase 1 will close for Grade 11. Mentors will still be able to read its Notes, but not add or change them.",
        "Check Students & Progress for Mentees still pending in Phase 1.",
      ].join("\n\n"));
      // The prompt named this screen's copy, so that is what the server is asked to check.
      expect(JSON.parse(fetchMock.mock.calls[2][1]?.body as string)).toMatchObject({ expected_closing_phase_id: 21 });
    });

    it("keeps the Admin's unsaved edits to the Phase when the open is refused and the Plan reloads", async () => {
      const user = userEvent.setup();
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(ok(beforeOpening))
        .mockResolvedValueOnce(ok({ impact: { closing: { id: 21, number: 1, menteesWithoutNotes: 45, unsubmittedDrafts: 1 } } }))
        .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: HOLISTIC_CLOSING_PHASE_CHANGED_ERROR }) })
        .mockResolvedValueOnce(ok(beforeOpening));
      vi.stubGlobal("fetch", fetchMock);
      vi.spyOn(window, "confirm").mockReturnValue(true);
      render(<PhasePlanSetup />);
      await user.click(await screen.findByRole("button", { name: /Title 3/ }));
      await user.clear(screen.getByLabelText("Title"));
      await user.type(screen.getByLabelText("Title"), "Unsaved new title");
      await user.click(screen.getByRole("button", { name: "Open Phase" }));

      expect(await screen.findByText(HOLISTIC_CLOSING_PHASE_CHANGED_ERROR)).toBeInTheDocument();
      expect(screen.getByLabelText("Title")).toHaveValue("Unsaved new title");
    });

    it("does not say the Plan is up to date when the reload after a refused open fails", async () => {
      const user = userEvent.setup();
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(ok(beforeOpening))
        .mockResolvedValueOnce(ok({ impact: { closing: { id: 21, number: 1, menteesWithoutNotes: 45, unsubmittedDrafts: 1 } } }))
        .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: HOLISTIC_CLOSING_PHASE_CHANGED_ERROR }) })
        .mockRejectedValueOnce(new Error("offline"));
      vi.stubGlobal("fetch", fetchMock);
      vi.spyOn(window, "confirm").mockReturnValue(true);
      render(<PhasePlanSetup />);
      await user.click(await screen.findByRole("button", { name: /Title 3/ }));
      await user.click(screen.getByRole("button", { name: "Open Phase" }));

      expect(await screen.findByText(
        "The Open Phases for this Grade changed while you were confirming, so nothing was opened. The Plan could not be reloaded. Reload the page before trying again."
      )).toBeInTheDocument();
      expect(screen.queryByText(HOLISTIC_CLOSING_PHASE_CHANGED_ERROR)).not.toBeInTheDocument();
    });

    it("reloads the Plan and says so when another Admin changed the Open Phase before this one confirmed", async () => {
      const user = userEvent.setup();
      // Admin B opened Phase 2 for Grade 11 after Admin A was asked to confirm "Phase 1 will close".
      const afterOtherAdmin = planOf(
        phase(21, 1, 11, { state: "open", everOpened: true }),
        phase(22, 2, 11, { state: "open", active: true, everOpened: true }),
        phase(23, 3, 11),
      );
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(ok(beforeOpening))
        .mockResolvedValueOnce(ok({ impact: { closing: { id: 21, number: 1, menteesWithoutNotes: 45, unsubmittedDrafts: 1 } } }))
        .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: HOLISTIC_CLOSING_PHASE_CHANGED_ERROR }) })
        .mockResolvedValueOnce(ok(afterOtherAdmin));
      vi.stubGlobal("fetch", fetchMock);
      vi.spyOn(window, "confirm").mockReturnValue(true);
      render(<PhasePlanSetup />);
      await user.click(await screen.findByRole("button", { name: /Title 3/ }));
      await user.click(screen.getByRole("button", { name: "Open Phase" }));

      expect(await screen.findByText(HOLISTIC_CLOSING_PHASE_CHANGED_ERROR)).toBeInTheDocument();
      // Not the "Reload to review revision" text of an edit conflict.
      expect(screen.queryByText(/Reload to review revision/)).not.toBeInTheDocument();
      // The Plan was reloaded, Phase 3 is still selected and still Locked, and can be opened again.
      expect(fetchMock).toHaveBeenCalledTimes(4);
      expect(screen.getByLabelText("Title")).toHaveValue("Title 3");
      expect(screen.getByRole("button", { name: "Open Phase" })).toBeEnabled();
    });

    it("names the Phase the server says will close, when this screen's copy of the Plan is stale", async () => {
      // Another Admin opened Phase 2 for Grade 11 after this screen loaded: the
      // screen still shows Phase 1 as Active, the server counts Phase 2.
      const { confirm } = await clickOpenPhase3(
        ok({ impact: { closing: { id: 22, number: 2, menteesWithoutNotes: 7, unsubmittedDrafts: 0 } } })
      );

      expect(confirm).toHaveBeenCalledWith([
        "Open Phase 3?",
        "Phase 2 will close for Grade 11. Mentors will still be able to read its Notes, but not add or change them.",
        "7 assigned Mentees have no submitted Notes in Phase 2. Their Notes cannot be added after this.",
      ].join("\n\n"));
    });

    it("does not say a Phase will close when the server says none does", async () => {
      const { confirm } = await clickOpenPhase3(ok({ impact: { closing: null } }));

      expect(confirm).toHaveBeenCalledWith("Open Phase 3?");
    });

    it("does not open the Phase when the Admin cancels the warning", async () => {
      const user = userEvent.setup();
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(ok(beforeOpening))
        .mockResolvedValueOnce(ok({ impact: { closing: { id: 21, number: 1, menteesWithoutNotes: 45, unsubmittedDrafts: 1 } } }));
      vi.stubGlobal("fetch", fetchMock);
      vi.spyOn(window, "confirm").mockReturnValue(false);
      render(<PhasePlanSetup />);

      await user.click(await screen.findByRole("button", { name: /Title 3/ }));
      await user.click(screen.getByRole("button", { name: "Open Phase" }));

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(screen.getByRole("button", { name: "Open Phase" })).toBeEnabled();
    });

    it("labels the earlier Open Phase Closed and explains it", async () => {
      const user = userEvent.setup();
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(ok(afterOpening)));
      render(<PhasePlanSetup />);

      const closedPhase = await screen.findByRole("button", { name: /Title 1/ });
      expect(closedPhase).toHaveTextContent("Closed");
      expect(screen.getByRole("button", { name: /Title 3/ })).toHaveTextContent("Active");
      await user.click(closedPhase);

      expect(screen.getByText("Grade 11 - Closed - Started")).toBeInTheDocument();
      expect(screen.getByText("Closed for Mentors.")).toBeInTheDocument();
      expect(screen.getByText(
        "A later Phase is Active for Grade 11. Mentors can read this Phase's Notes but cannot add or change them."
      )).toBeInTheDocument();
    });

    it("blocks opening a Phase ordered before the Grade's Open Phase", async () => {
      const user = userEvent.setup();
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(ok(planOf(
        phase(21, 1, 11),
        phase(22, 2, 12),
        phase(23, 3, 11, { state: "open", active: true, everOpened: true }),
      ))));
      render(<PhasePlanSetup />);

      await user.click(await screen.findByRole("button", { name: /Title 1/ }));

      expect(screen.getByRole("button", { name: "Open Phase" })).toBeDisabled();
      expect(screen.getByText("This Phase cannot be opened.")).toBeInTheDocument();
      expect(screen.getByText(
        "This Phase cannot be opened while Phase 3, a later Phase for Grade 11, is Open. To run it now, add a new Phase after Phase 3."
      )).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Open Phase" })).toHaveAccessibleDescription(/This Phase cannot be opened\./);

      // The other Grade's Locked Phase is not blocked by it.
      await user.click(screen.getByRole("button", { name: /Title 2/ }));
      expect(screen.getByRole("button", { name: "Open Phase" })).toBeEnabled();
      expect(screen.queryByText("This Phase cannot be opened.")).not.toBeInTheDocument();
    });

    it("says which Phase becomes Active again when the unused Active Phase returns to Locked", async () => {
      const user = userEvent.setup();
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(ok(afterOpening)));
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
      render(<PhasePlanSetup />);

      await user.click(await screen.findByRole("button", { name: /Title 3/ }));
      await user.click(screen.getByRole("button", { name: "Return to Locked" }));

      expect(confirm).toHaveBeenCalledWith([
        "Return to Locked Phase 3?",
        "Phase 1 will become the Active Phase for Grade 11 again, and Mentors will be able to add and change Notes in it.",
      ].join("\n\n"));
    });
  });

  describe("Challenge Category placement hints", () => {
    const academicHint = "Academic Challenge Categories appear above this question";
    const nonAcademicHint = "Non-academic Challenge Categories appear above this question";
    const planWithQuestions = (questions: Array<{ id: number; text: string }>) => ({ plan: {
      id: 7, academicYear: "2026-2027", editable: true, phases: [{
        id: 21, number: 1, grade: 11, title: "Hint title", state: "locked",
        guidanceMarkdown: "Guidance", revision: 2, frozen: false,
        everOpened: false, used: false, active: false, questions,
      }],
    } });

    it("shows each group's hint on the first matching Question only", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => planWithQuestions([
        { id: 41, text: "How was the week?" },
        { id: 42, text: "Describe the academic challenges the student is facing." },
        { id: 43, text: "Describe any non-academic challenges the student mentioned." },
        { id: 44, text: "Any other academic challenges?" },
      ]) }));
      render(<PhasePlanSetup />);

      expect(await screen.findByLabelText("Question 2")).toHaveAccessibleDescription(academicHint);
      expect(screen.getByLabelText("Question 3")).toHaveAccessibleDescription(nonAcademicHint);
      expect(screen.getByLabelText("Question 1")).toHaveAccessibleDescription("");
      expect(screen.getByLabelText("Question 4")).toHaveAccessibleDescription("");
      expect(screen.getAllByText(academicHint)).toHaveLength(1);
      expect(screen.getAllByText(nonAcademicHint)).toHaveLength(1);
    });

    it("moves the hints live as unsaved Question text is edited", async () => {
      const user = userEvent.setup();
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => planWithQuestions([
        { id: 41, text: "How was the week?" },
        { id: 42, text: "Describe the academic challenges the student is facing." },
      ]) }));
      render(<PhasePlanSetup />);

      const first = await screen.findByLabelText("Question 1");
      expect(screen.getByLabelText("Question 2")).toHaveAccessibleDescription(academicHint);
      expect(screen.queryByText(nonAcademicHint)).not.toBeInTheDocument();

      await user.clear(first);
      await user.type(first, "Any NON-ACADEMIC CHALLENGES?");
      expect(first).toHaveAccessibleDescription(nonAcademicHint);

      const second = screen.getByLabelText("Question 2");
      await user.clear(second);
      await user.type(second, "What support did you agree on?");
      expect(second).toHaveAccessibleDescription("");
      expect(screen.queryByText(academicHint)).not.toBeInTheDocument();
      expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    });
  });

  // Issue #516: the list is grouped by Grade, numbered 1-3 and 4-6, and a Grade holds 3 Phases.
  describe("Grades", () => {
    const phase = (id: number, number: number, grade: 11 | 12, title: string, overrides = {}) => ({
      id, number, grade, title, state: "locked",
      guidanceMarkdown: "Guidance", revision: 1, frozen: false,
      everOpened: false, used: false, active: false,
      questions: [{ id: id * 10, text: "Question" }],
      ...overrides,
    });
    const planResponse = (phases: unknown[]) => ({
      ok: true, json: async () => ({ plan: { id: 7, academicYear: "2026-2027", editable: true, phases } }),
    });
    const listed = (grade: 11 | 12) =>
      within(screen.getByRole("region", { name: `Grade ${grade} Phases` })).getAllByRole("button")
        .map((button) => button.textContent);

    it("lists a mixed Plan in two groups, Grade 11 then Grade 12, each in Plan order", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(planResponse([
        phase(1, 1, 11, "Building Relationship"),
        phase(2, 4, 12, "Better Stress Management"),
        phase(15, 2, 11, "Improved Self-Discipline"),
        phase(16, 5, 12, "Strategic Preparation"),
      ])));
      render(<PhasePlanSetup />);

      await screen.findByRole("region", { name: "Grade 11 Phases" });
      expect(listed(11)).toEqual(["1Building RelationshipLocked", "2Improved Self-DisciplineLocked"]);
      expect(listed(12)).toEqual(["4Better Stress ManagementLocked", "5Strategic PreparationLocked"]);
      const groups = within(screen.getByRole("navigation", { name: "Ordered Phase Plan" }))
        .getAllByRole("region").map((group) => group.getAttribute("aria-label"));
      expect(groups).toEqual(["Grade 11 Phases", "Grade 12 Phases"]);
    });

    it("says so when one Grade has no Phases yet, and shows no groups for an empty Plan", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(planResponse([phase(1, 1, 11, "Building Relationship")])));
      const view = render(<PhasePlanSetup />);

      expect(await screen.findByText("No Grade 12 Phases yet.")).toBeInTheDocument();
      expect(screen.queryByText("No Grade 11 Phases yet.")).not.toBeInTheDocument();

      view.unmount();
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(planResponse([])));
      render(<PhasePlanSetup />);

      expect(await screen.findByText("No Phases configured.")).toBeInTheDocument();
      expect(screen.queryByRole("region", { name: "Grade 11 Phases" })).not.toBeInTheDocument();
    });

    it("moves a Phase past its Grade neighbour and leaves the other Grade's Phase in place", async () => {
      const user = userEvent.setup();
      const phases = [
        phase(21, 1, 11, "First Grade 11"), phase(31, 4, 12, "Only Grade 12"), phase(22, 2, 11, "Second Grade 11"),
      ];
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(planResponse(phases))
        .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true }) })
        .mockResolvedValueOnce(planResponse(phases));
      vi.stubGlobal("fetch", fetchMock);
      render(<PhasePlanSetup />);

      await user.click(await screen.findByRole("button", { name: /Second Grade 11/ }));
      await user.click(screen.getByRole("button", { name: "Move Phase 2 up" }));

      expect(JSON.parse(fetchMock.mock.calls[1][1]?.body as string)).toMatchObject({
        action: "reorder",
        phases: [{ id: 22 }, { id: 31 }, { id: 21 }],
      });
    });

    it("does not offer to move a Phase across the other Grade", async () => {
      const user = userEvent.setup();
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(planResponse([
        phase(21, 1, 11, "First Grade 11"), phase(31, 4, 12, "Only Grade 12"), phase(22, 2, 11, "Second Grade 11"),
      ])));
      render(<PhasePlanSetup />);

      await user.click(await screen.findByRole("button", { name: /Only Grade 12/ }));

      expect(screen.getByRole("button", { name: "Move Phase 4 up" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Move Phase 4 down" })).toBeDisabled();
    });

    // The Grade neighbour decides, not the Phase next to it in the Plan (a movable Grade 12 one here).
    it("does not move a Phase past a Grade neighbour that has been opened", async () => {
      const user = userEvent.setup();
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(planResponse([
        phase(21, 1, 11, "Opened Grade 11", { state: "open", everOpened: true }),
        phase(31, 4, 12, "Locked Grade 12"),
        phase(22, 2, 11, "Second Grade 11"),
      ])));
      render(<PhasePlanSetup />);

      await user.click(await screen.findByRole("button", { name: /Second Grade 11/ }));

      expect(screen.getByRole("button", { name: "Move Phase 2 up" })).toBeDisabled();
    });

    it("moves a Phase down past its Grade neighbour across an opened Phase of the other Grade", async () => {
      const user = userEvent.setup();
      const phases = [
        phase(21, 1, 11, "First Grade 11"),
        phase(31, 4, 12, "Opened Grade 12", { state: "open", everOpened: true, used: true, frozen: true }),
        phase(22, 2, 11, "Second Grade 11"),
      ];
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(planResponse(phases))
        .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true }) })
        .mockResolvedValueOnce(planResponse(phases));
      vi.stubGlobal("fetch", fetchMock);
      render(<PhasePlanSetup />);

      await user.click(await screen.findByRole("button", { name: /First Grade 11/ }));
      await user.click(screen.getByRole("button", { name: "Move Phase 1 down" }));

      expect(JSON.parse(fetchMock.mock.calls[1][1]?.body as string)).toMatchObject({
        action: "reorder",
        phases: [{ id: 22 }, { id: 31 }, { id: 21 }],
      });
    });

    it("opens on the first Phase in the list, Grade 11's, when a Grade 12 Phase leads the Plan", async () => {
      const user = userEvent.setup();
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(planResponse([
        phase(9, 4, 12, "Grade 12 created first"), phase(10, 1, 11, "Grade 11 created second"),
      ])));
      render(<PhasePlanSetup />);

      expect(await screen.findByRole("heading", { name: "Phase 1 - Grade 11 created second" })).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Add Phase" }));
      await user.click(screen.getByRole("button", { name: "Discard" }));

      expect(screen.getByRole("heading", { name: "Phase 1 - Grade 11 created second" })).toBeInTheDocument();
    });

    it("opens on Grade 12's first Phase when the Plan has no Grade 11 Phase", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(planResponse([phase(9, 4, 12, "Only Grade 12")])));
      render(<PhasePlanSetup />);

      expect(await screen.findByRole("heading", { name: "Phase 4 - Only Grade 12" })).toBeInTheDocument();
    });

    it("saves a Grade change and shows the server's refusal without losing the edit", async () => {
      const user = userEvent.setup();
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(planResponse([phase(21, 1, 11, "Locked first"), phase(22, 2, 11, "Opened later")]))
        .mockResolvedValueOnce({
          ok: false, status: 422,
          json: async () => ({ error: "Changing the Grade would renumber an opened or used Phase" }),
        });
      vi.stubGlobal("fetch", fetchMock);
      render(<PhasePlanSetup />);

      await screen.findByRole("heading", { name: "Phase 1 - Locked first" });
      await user.click(screen.getByRole("button", { name: "Grade 12" }));
      await user.click(screen.getByRole("button", { name: "Save Phase" }));

      expect(JSON.parse(fetchMock.mock.calls[1][1]?.body as string)).toMatchObject({
        action: "update", phase_id: 21, grade: 12,
      });
      expect(await screen.findByRole("alert"))
        .toHaveTextContent("Changing the Grade would renumber an opened or used Phase");
      expect(screen.getByRole("button", { name: "Grade 12" })).toHaveAttribute("aria-pressed", "true");
    });

    it("keeps a frozen Phase's Grade buttons at full strength, with no full-Grade hint", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(planResponse([
        phase(21, 1, 11, "Frozen", { state: "open", everOpened: true, used: true, frozen: true }),
        phase(31, 4, 12, "Four"), phase(32, 5, 12, "Five"), phase(33, 6, 12, "Six"),
      ])));
      render(<PhasePlanSetup />);

      await screen.findByRole("heading", { name: "Phase 1 - Frozen" });
      for (const grade of ["Grade 11", "Grade 12"]) {
        expect(screen.getByRole("button", { name: grade })).toBeDisabled();
        expect(screen.getByRole("button", { name: grade }).className).not.toContain("opacity-50");
      }
      expect(screen.queryByText("Grade 12 already has 3 Phases.")).not.toBeInTheDocument();
    });

    // A Plan that already has 4 Phases in a Grade (older data) must stay editable.
    it("does not block a saved Phase's own Grade when that Grade holds more than 3 Phases", async () => {
      const user = userEvent.setup();
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(planResponse([
        phase(21, 1, 11, "One"), phase(22, 2, 11, "Two"), phase(23, 3, 11, "Three"), phase(24, 4, 11, "Fourth"),
      ])));
      render(<PhasePlanSetup />);

      await user.click(await screen.findByRole("button", { name: /Fourth/ }));
      expect(screen.queryByText("Grade 11 already has 3 Phases.")).not.toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Grade 12" }));

      expect(screen.getByRole("button", { name: "Grade 11" })).toBeEnabled();
    });

    it("starts a new Phase in the Grade that still has room and blocks the full Grade", async () => {
      const user = userEvent.setup();
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(planResponse([
        phase(21, 1, 11, "One"), phase(22, 2, 11, "Two"), phase(23, 3, 11, "Three"), phase(31, 4, 12, "Four"),
      ])));
      render(<PhasePlanSetup />);

      await user.click(await screen.findByRole("button", { name: "Add Phase" }));

      expect(screen.getByRole("heading", { name: "New Phase" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Grade 12" })).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByRole("button", { name: "Grade 11" })).toBeDisabled();
      expect(screen.getByText("Grade 11 already has 3 Phases.")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Grade 11" }).parentElement)
        .toHaveAccessibleDescription("Grade 11 already has 3 Phases.");
    });

    it("lets a Phase stay in its own full Grade but not move into the other full Grade", async () => {
      const user = userEvent.setup();
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(planResponse([
        phase(21, 1, 11, "One"), phase(22, 2, 11, "Two"), phase(23, 3, 11, "Three"),
        phase(31, 4, 12, "Four"), phase(32, 5, 12, "Five"), phase(33, 6, 12, "Six"),
      ])));
      render(<PhasePlanSetup />);

      await user.click(await screen.findByRole("button", { name: /Three/ }));

      expect(screen.getByRole("button", { name: "Grade 11" })).toBeEnabled();
      expect(screen.getByRole("button", { name: "Grade 12" })).toBeDisabled();
      expect(screen.getByText("Grade 12 already has 3 Phases.")).toBeInTheDocument();
      expect(screen.queryByText("Grade 11 already has 3 Phases.")).not.toBeInTheDocument();
    });

    it("turns Add Phase off and says why when both Grades have 3 Phases", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(planResponse([
        phase(21, 1, 11, "One"), phase(22, 2, 11, "Two"), phase(23, 3, 11, "Three"),
        phase(31, 4, 12, "Four"), phase(32, 5, 12, "Five"), phase(33, 6, 12, "Six"),
      ])));
      render(<PhasePlanSetup />);

      expect(await screen.findByRole("button", { name: "Add Phase" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Add Phase" }))
        .toHaveAccessibleDescription("Each Grade already has 3 Phases.");
    });

    it("shows the server's refusal when a 4th Phase is saved anyway", async () => {
      const user = userEvent.setup();
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(planResponse([phase(21, 1, 11, "One")]))
        .mockResolvedValueOnce({
          ok: false, status: 422, json: async () => ({ error: "Grade 11 already has 3 Phases" }),
        });
      vi.stubGlobal("fetch", fetchMock);
      render(<PhasePlanSetup />);

      await user.click(await screen.findByRole("button", { name: "Add Phase" }));
      await user.type(screen.getByLabelText("Title"), "Late addition");
      await user.type(screen.getByLabelText("Question 1"), "What next?");
      await user.click(screen.getByRole("button", { name: "Save Phase" }));

      expect(await screen.findByRole("alert")).toHaveTextContent("Grade 11 already has 3 Phases");
      expect(screen.getByLabelText("Title")).toHaveValue("Late addition");
    });
  });

  // Issue #614: replace a Grade's Active Phase with a new one and archive the old.
  describe("Phase replacement (#614)", () => {
    afterEach(() => vi.restoreAllMocks());

    type PhaseOverrides = {
      state?: "locked" | "open" | "replacement_draft" | "archived";
      replacesPhaseId?: number | null;
      archivedAt?: string | null;
      archivedBy?: string | null;
      active?: boolean;
      used?: boolean;
      frozen?: boolean;
      everOpened?: boolean;
      guidanceMarkdown?: string;
      revision?: number;
      questions?: Array<{ id?: number; text: string }>;
    };

    const makePhase = (
      id: number,
      number: number,
      grade: 11 | 12,
      title: string,
      overrides: PhaseOverrides = {},
    ) => ({
      id,
      number,
      grade,
      title,
      state: "locked" as const,
      replacesPhaseId: null,
      archivedAt: null,
      archivedBy: null,
      guidanceMarkdown: "Guidance",
      revision: 1,
      frozen: false,
      everOpened: false,
      used: false,
      active: false,
      questions: [{ id: id * 10, text: "Question" }],
      ...overrides,
    });

    const planOf = (phases: ReturnType<typeof makePhase>[], editable = true) => ({
      ok: true,
      json: async () => ({ plan: { id: 7, academicYear: "2026-2027", editable, phases } }),
    });

    it("renders draft under its target, Archived under its heading, prefers in-sequence selection, and keeps Archived read-only", async () => {
      const user = userEvent.setup();
      // An Archived Grade 11 Phase leads the Plan array before the in-sequence Grade 11 Phase,
      // so old firstListedPhase (grade === 11 without checking state) would wrongly pick it.
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(planOf([
        makePhase(9, 1, 11, "Archived Grade 11", {
          state: "archived",
          archivedAt: "2026-12-06T09:00:00.000Z",
          archivedBy: "lead@avantifellows.org",
          everOpened: true,
        }),
        makePhase(10, 4, 12, "Old Phase 4", {
          state: "archived",
          archivedAt: "2026-12-07T10:30:00.000Z",
          archivedBy: "admin@avantifellows.org",
          everOpened: true,
        }),
        makePhase(11, 4, 12, "New Phase 4", {
          state: "open",
          replacesPhaseId: 10,
          active: true,
          everOpened: true,
        }),
        makePhase(12, 4, 12, "Draft for Phase 4", {
          state: "replacement_draft",
          replacesPhaseId: 11,
        }),
        makePhase(21, 1, 11, "Grade 11 Active", {
          state: "open",
          replacesPhaseId: 9,
          active: true,
          everOpened: true,
        }),
      ])));
      render(<PhasePlanSetup />);

      // Initial selection prefers the in-sequence Grade 11 Phase over the earlier Archived Grade 11 Phase.
      expect(await screen.findByRole("heading", { name: "Phase 1 - Grade 11 Active" })).toBeInTheDocument();

      // Grade 12 list has live Phase 4, its Replacement Draft directly under it, and Archived under "Archived".
      const grade12Region = screen.getByRole("region", { name: "Grade 12 Phases" });
      expect(within(grade12Region).getByRole("heading", { name: "Archived" })).toBeInTheDocument();
      const grade12Buttons = within(grade12Region).getAllByRole("button").map((button) => button.textContent);
      expect(grade12Buttons[0]).toContain("New Phase 4");
      expect(grade12Buttons[0]).toContain("Active");
      expect(grade12Buttons[1]).toContain("Draft for Phase 4");
      expect(grade12Buttons[1]).toContain("Replacement draft, not visible to Mentors");
      expect(grade12Buttons[2]).toContain("Old Phase 4");
      expect(grade12Buttons[2]).toContain("Archived");
      expect(grade12Buttons[2]).toContain("Archived by admin@avantifellows.org");

      // Selecting the Archived Phase (even when unused/unfrozen) is read-only with no actions and never says Closed or Locked.
      await user.click(within(grade12Region).getByRole("button", { name: /Old Phase 4/ }));
      expect(screen.getByRole("heading", { name: "Phase 4 (archived) - Old Phase 4" })).toBeInTheDocument();
      expect(screen.getByText("Grade 12 - Archived")).toBeInTheDocument();
      expect(screen.getByText("Archived Phase.")).toBeInTheDocument();
      expect(within(screen.getByRole("article")).getByText(/Archived by admin@avantifellows\.org/)).toBeInTheDocument();
      expect(screen.getByLabelText("Title")).toBeDisabled();
      expect(screen.getByLabelText("Guidance Markdown")).toHaveAttribute("readonly");
      expect(screen.getByLabelText("Question 1")).toBeDisabled();
      expect(screen.queryByRole("button", { name: "Open Phase" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Return to Locked" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Undo replacement" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Prepare a replacement" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Delete/ })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Save/ })).not.toBeInTheDocument();
      expect(screen.queryByText("Closed for Mentors.")).not.toBeInTheDocument();
    });

    it("counts only in-sequence Phases toward the 3-per-Grade limit in Add Phase and blockedGrades", async () => {
      const user = userEvent.setup();
      // Grade 11 has 3 in-sequence Phases (full); Grade 12 has 2 in-sequence + 1 Archived + 1 draft
      // (4 rows total, so counting every state would wrongly mark Grade 12 full too).
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(planOf([
        makePhase(1, 1, 11, "G11 One"),
        makePhase(2, 2, 11, "G11 Two"),
        makePhase(3, 3, 11, "G11 Three"),
        makePhase(10, 4, 12, "G12 Archived 4", { state: "archived", everOpened: true }),
        makePhase(11, 4, 12, "G12 Live 4", { state: "open", replacesPhaseId: 10, active: true, everOpened: true }),
        makePhase(12, 4, 12, "G12 Draft 4", { state: "replacement_draft", replacesPhaseId: 11 }),
        makePhase(13, 5, 12, "G12 Locked 5"),
      ])));
      render(<PhasePlanSetup />);

      await screen.findByRole("heading", { name: "Phase 1 - G11 One" });
      // Grade 12 still has room (2 of 3 in-sequence), so Grade 12 is not blocked on a Grade 11 Phase.
      expect(screen.getByRole("button", { name: "Grade 12" })).toBeEnabled();
      expect(screen.queryByText("Grade 12 already has 3 Phases.")).not.toBeInTheDocument();

      // Add Phase stays enabled and opens in Grade 12 (the only Grade with room).
      expect(screen.getByRole("button", { name: "Add Phase" })).toBeEnabled();
      await user.click(screen.getByRole("button", { name: "Add Phase" }));
      expect(screen.getByRole("heading", { name: "New Phase" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Grade 12" })).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByRole("button", { name: "Grade 11" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Grade 12" })).toBeEnabled();
    });

    it("prepares a replacement on a used Active Phase and saves via prepare_replacement", async () => {
      const user = userEvent.setup();
      const activePhase = makePhase(30, 5, 12, "Strategic Preparation", {
        state: "open",
        active: true,
        used: true,
        frozen: true,
        everOpened: true,
        revision: 3,
      });
      const createdDraft = makePhase(31, 5, 12, "Mental Wellbeing", {
        state: "replacement_draft",
        replacesPhaseId: 30,
        guidanceMarkdown: "Wellbeing guidance",
        questions: [{ id: 310, text: "How are you feeling?" }],
      });
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(planOf([activePhase]))
        .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, id: 31, revision: 1 }) })
        .mockResolvedValueOnce(planOf([activePhase, createdDraft]));
      vi.stubGlobal("fetch", fetchMock);
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
      render(<PhasePlanSetup />);

      await screen.findByRole("heading", { name: "Phase 5 - Strategic Preparation" });
      await user.click(screen.getByRole("button", { name: "Prepare a replacement" }));

      // Nothing stored yet; editor is in unsaved-replacement mode with Grade locked to Grade 12.
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("heading", { name: "New Replacement Draft for Phase 5" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Grade 11" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Grade 12" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Grade 12" })).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByText("Grade is fixed to the Phase being replaced.")).toBeInTheDocument();

      await user.type(screen.getByLabelText("Title"), "Mental Wellbeing");
      await user.type(screen.getByLabelText("Guidance Markdown"), "Wellbeing guidance");
      await user.type(screen.getByLabelText("Question 1"), "How are you feeling?");
      await user.click(screen.getByRole("button", { name: "Save draft" }));

      expect(confirm).not.toHaveBeenCalled();
      expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: "POST" });
      expect(JSON.parse(fetchMock.mock.calls[1][1]?.body as string)).toEqual({
        action: "prepare_replacement",
        program_id: 1,
        phase_id: 30,
        expected_revision: 3,
        title: "Mental Wellbeing",
        guidance_markdown: "Wellbeing guidance",
        questions: [{ text: "How are you feeling?" }],
      });
      expect(await screen.findByRole("heading", { name: "Phase 5 - Mental Wellbeing" })).toBeInTheDocument();
    });

    it("edits a saved undone draft without the previously-opened prompt and disables Delete draft", async () => {
      const user = userEvent.setup();
      const target = makePhase(30, 5, 12, "Old Phase 5", {
        state: "open",
        active: true,
        everOpened: true,
      });
      const undoneDraft = makePhase(31, 5, 12, "Undone Draft", {
        state: "replacement_draft",
        replacesPhaseId: 30,
        everOpened: true,
        revision: 4,
      });
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(planOf([target, undoneDraft]))
        .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, id: 31, revision: 5 }) })
        .mockResolvedValueOnce(planOf([target, { ...undoneDraft, title: "Undone Draft!", revision: 5 }]));
      vi.stubGlobal("fetch", fetchMock);
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
      render(<PhasePlanSetup />);

      await user.click(await screen.findByRole("button", { name: /Undone Draft/ }));

      // Undone draft cannot be deleted and says why.
      const deleteButton = screen.getByRole("button", { name: "Delete draft" });
      expect(deleteButton).toBeDisabled();
      expect(deleteButton).toHaveAccessibleDescription(/was live before and cannot be deleted/);

      // Editing disables Replace while dirty, and saving never triggers the previously-opened confirmation.
      await user.type(screen.getByLabelText("Title"), "!");
      const replaceButton = screen.getByRole("button", { name: "Replace Phase 5 now" });
      expect(replaceButton).toBeDisabled();
      expect(replaceButton).toHaveAccessibleDescription(/Save or discard your changes/);

      await user.click(screen.getByRole("button", { name: "Save draft" }));

      expect(confirm).not.toHaveBeenCalled();
      expect(JSON.parse(fetchMock.mock.calls[1][1]?.body as string)).toMatchObject({
        action: "update",
        phase_id: 31,
        expected_revision: 4,
        confirmed: false,
        grade: 12,
        title: "Undone Draft!",
      });
    });

    it("deletes a never-live Replacement Draft with confirmation naming it and returns selection to sequence", async () => {
      const user = userEvent.setup();
      const target = makePhase(30, 5, 12, "Active Phase 5", { state: "open", active: true, everOpened: true });
      const draft = makePhase(31, 5, 12, "Fresh Draft", { state: "replacement_draft", replacesPhaseId: 30, revision: 2 });
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(planOf([target, draft]))
        .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, id: 31 }) })
        .mockResolvedValueOnce(planOf([target]));
      vi.stubGlobal("fetch", fetchMock);
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
      render(<PhasePlanSetup />);

      await user.click(await screen.findByRole("button", { name: /Fresh Draft/ }));
      await user.click(screen.getByRole("button", { name: "Delete draft" }));

      expect(confirm).toHaveBeenCalledWith("Delete this Replacement Draft for Phase 5?");
      expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: "DELETE" });
      expect(JSON.parse(fetchMock.mock.calls[1][1]?.body as string)).toEqual({
        phase_id: 31,
        expected_revision: 2,
        program_id: 1,
      });
      expect(await screen.findByRole("heading", { name: "Phase 5 - Active Phase 5" })).toBeInTheDocument();
    });

    it("fetches impact, confirms with Program and counts, and sends replace request", async () => {
      const user = userEvent.setup();
      const target = makePhase(30, 5, 12, "Strategic Preparation", { state: "open", active: true, used: true, everOpened: true });
      const draft = makePhase(31, 5, 12, "Mental Wellbeing", { state: "replacement_draft", replacesPhaseId: 30, revision: 2 });
      const afterReplace = [
        makePhase(30, 5, 12, "Strategic Preparation", {
          state: "archived", archivedAt: "2026-12-07T11:00:00.000Z", archivedBy: "admin@avantifellows.org", used: true, everOpened: true,
        }),
        makePhase(31, 5, 12, "Mental Wellbeing", {
          state: "open", replacesPhaseId: 30, active: true, everOpened: true, revision: 3,
        }),
      ];
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(planOf([target, draft]))
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            impact: {
              programName: "JNV CoE",
              archiving: {
                id: 30,
                number: 5,
                title: "Strategic Preparation",
                submittedNotes: 11,
                unsubmittedDrafts: 1,
                followUpNotes: 8,
              },
            },
          }),
        })
        .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, id: 31, revision: 3 }) })
        .mockResolvedValueOnce(planOf(afterReplace));
      vi.stubGlobal("fetch", fetchMock);
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
      render(<PhasePlanSetup />);

      await user.click(await screen.findByRole("button", { name: /Mental Wellbeing/ }));
      await user.click(screen.getByRole("button", { name: "Replace Phase 5 now" }));

      expect(fetchMock.mock.calls[1][0]).toBe(
        "/api/holistic-mentorship/phase-plans?program_id=1&replace_impact_phase_id=31"
      );
      expect(confirm).toHaveBeenCalledWith(expect.stringContaining("JNV CoE"));
      expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Phase 5 - Strategic Preparation"));
      expect(confirm).toHaveBeenCalledWith(expect.stringContaining("11 Students with submitted Notes"));
      expect(confirm).toHaveBeenCalledWith(expect.stringContaining("1 unsubmitted draft"));
      expect(confirm).toHaveBeenCalledWith(expect.stringContaining("8 Follow-up Notes"));
      expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Mentors will no longer see any of it"));
      expect(JSON.parse(fetchMock.mock.calls[2][1]?.body as string)).toEqual({
        action: "replace",
        program_id: 1,
        phase_id: 31,
        expected_revision: 2,
        expected_archiving_phase_id: 30,
        confirmed: true,
      });
      // After reload, the now-live replacement shows Undo replacement, never Return to Locked.
      expect(await screen.findByRole("button", { name: "Undo replacement" })).toBeEnabled();
      expect(screen.queryByRole("button", { name: "Return to Locked" })).not.toBeInTheDocument();
    });

    it("disables Replace on a draft whose target is no longer Active, explains why, and still allows deleting a never-live draft", async () => {
      const user = userEvent.setup();
      const closedTarget = makePhase(30, 5, 12, "Closed Phase 5", { state: "open", active: false, everOpened: true });
      const orphanDraft = makePhase(31, 5, 12, "Orphaned Draft", { state: "replacement_draft", replacesPhaseId: 30, revision: 2 });
      const activePhase6 = makePhase(32, 6, 12, "Active Phase 6", { state: "open", active: true, everOpened: true });
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(planOf([closedTarget, orphanDraft, activePhase6]))
        .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, id: 31 }) })
        .mockResolvedValueOnce(planOf([closedTarget, activePhase6]));
      vi.stubGlobal("fetch", fetchMock);
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
      render(<PhasePlanSetup />);

      await user.click(await screen.findByRole("button", { name: /Orphaned Draft/ }));

      expect(screen.getByText("This draft can no longer go live.")).toBeInTheDocument();
      const replaceButton = screen.getByRole("button", { name: "Replace Phase 5 now" });
      expect(replaceButton).toBeDisabled();
      expect(replaceButton).toHaveAccessibleDescription(/Phase 5 is no longer the Active Phase for Grade 12/);

      // A never-live draft whose target is no longer Active can still be deleted.
      const deleteButton = screen.getByRole("button", { name: "Delete draft" });
      expect(deleteButton).toBeEnabled();
      await user.click(deleteButton);
      expect(confirm).toHaveBeenCalledWith("Delete this Replacement Draft for Phase 5?");
      expect(await screen.findByRole("heading", { name: "Phase 5 - Closed Phase 5" })).toBeInTheDocument();
    });

    it("reloads the Plan on stale-confirmation and target-no-longer-Active 409 answers from replace", async () => {
      const user = userEvent.setup();
      const target = makePhase(30, 5, 12, "Phase 5", { state: "open", active: true, everOpened: true });
      const draft = makePhase(31, 5, 12, "Draft 5", { state: "replacement_draft", replacesPhaseId: 30, revision: 2 });
      const impact = {
        ok: true,
        json: async () => ({
          impact: {
            programName: "JNV CoE",
            archiving: { id: 30, number: 5, title: "Phase 5", submittedNotes: 0, unsubmittedDrafts: 0, followUpNotes: 0 },
          },
        }),
      };

      const staleFetch = vi.fn()
        .mockResolvedValueOnce(planOf([target, draft]))
        .mockResolvedValueOnce(impact)
        .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: HOLISTIC_REPLACE_CONFIRMATION_STALE_ERROR }) })
        .mockResolvedValueOnce(planOf([target, draft]));
      vi.stubGlobal("fetch", staleFetch);
      vi.spyOn(window, "confirm").mockReturnValue(true);
      const view = render(<PhasePlanSetup />);

      await user.click(await screen.findByRole("button", { name: /Draft 5/ }));
      await user.click(screen.getByRole("button", { name: "Replace Phase 5 now" }));

      expect(await screen.findByText(HOLISTIC_REPLACE_CONFIRMATION_STALE_ERROR)).toBeInTheDocument();
      expect(screen.queryByText(/Reload to review revision/)).not.toBeInTheDocument();
      expect(staleFetch).toHaveBeenCalledTimes(4);

      view.unmount();

      const targetClosedError = holisticReplaceTargetNotActiveError(5);
      const closedTargetPlan = [
        makePhase(30, 5, 12, "Phase 5", { state: "open", active: false, everOpened: true }),
        draft,
        makePhase(32, 6, 12, "Phase 6", { state: "open", active: true, everOpened: true }),
      ];
      const notActiveFetch = vi.fn()
        .mockResolvedValueOnce(planOf([target, draft]))
        .mockResolvedValueOnce(impact)
        .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: targetClosedError }) })
        .mockResolvedValueOnce(planOf(closedTargetPlan));
      vi.stubGlobal("fetch", notActiveFetch);
      render(<PhasePlanSetup />);

      await user.click(await screen.findByRole("button", { name: /Draft 5/ }));
      await user.click(screen.getByRole("button", { name: "Replace Phase 5 now" }));

      expect(await screen.findByText(targetClosedError)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Replace Phase 5 now" })).toBeDisabled();
    });

    it("undoes a live unused replacement and disables Undo while a draft waits on it", async () => {
      const user = userEvent.setup();
      const archivedOld = makePhase(30, 5, 12, "Original Phase 5", { state: "archived", everOpened: true });
      const liveReplacement = makePhase(31, 5, 12, "Mental Wellbeing", {
        state: "open",
        replacesPhaseId: 30,
        active: true,
        everOpened: true,
        revision: 3,
      });
      const waitingDraft = makePhase(32, 5, 12, "Second Draft", {
        state: "replacement_draft",
        replacesPhaseId: 31,
      });

      // With a waiting draft: Undo is disabled with reason, Prepare is hidden, Grade is locked with waiting-draft reason.
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(planOf([archivedOld, liveReplacement, waitingDraft])));
      const view = render(<PhasePlanSetup />);

      await screen.findByRole("heading", { name: "Phase 5 - Mental Wellbeing" });
      const disabledUndo = screen.getByRole("button", { name: "Undo replacement" });
      expect(disabledUndo).toBeDisabled();
      expect(disabledUndo).toHaveAccessibleDescription(new RegExp(HOLISTIC_WAITING_DRAFT_UNDO_ERROR));
      expect(screen.queryByRole("button", { name: "Return to Locked" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Prepare a replacement" })).not.toBeInTheDocument();
      expect(screen.getByText(HOLISTIC_WAITING_DRAFT_GRADE_ERROR)).toBeInTheDocument();

      // With an undone waiting draft: shows the undone-draft refusal message.
      view.unmount();
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(planOf([
        archivedOld,
        liveReplacement,
        { ...waitingDraft, everOpened: true },
      ])));
      const view2 = render(<PhasePlanSetup />);
      await screen.findByRole("heading", { name: "Phase 5 - Mental Wellbeing" });
      expect(screen.getByRole("button", { name: "Undo replacement" })).toHaveAccessibleDescription(
        new RegExp(HOLISTIC_UNDONE_DRAFT_UNDO_ERROR),
      );
      expect(screen.getByText(HOLISTIC_UNDONE_DRAFT_GRADE_ERROR)).toBeInTheDocument();

      // Without a waiting draft: Undo confirms and sends undo_replacement, then selects the restored Active Phase.
      view2.unmount();
      const restoredOld = makePhase(30, 5, 12, "Original Phase 5", { state: "open", active: true, everOpened: true, revision: 4 });
      const revertedDraft = makePhase(31, 5, 12, "Mental Wellbeing", { state: "replacement_draft", replacesPhaseId: 30, everOpened: true, revision: 4 });
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(planOf([archivedOld, liveReplacement]))
        .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, id: 31, revision: 4 }) })
        .mockResolvedValueOnce(planOf([restoredOld, revertedDraft]));
      vi.stubGlobal("fetch", fetchMock);
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
      render(<PhasePlanSetup />);

      await screen.findByRole("heading", { name: "Phase 5 - Mental Wellbeing" });
      expect(screen.getByText("A replacement Phase cannot change Grade.")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Undo replacement" }));

      expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Original Phase 5"));
      expect(confirm).toHaveBeenCalledWith(expect.stringContaining("become the Active Phase"));
      expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Notes"));
      expect(JSON.parse(fetchMock.mock.calls[1][1]?.body as string)).toEqual({
        action: "undo_replacement",
        program_id: 1,
        phase_id: 31,
        expected_revision: 3,
        confirmed: true,
      });
      expect(await screen.findByRole("heading", { name: "Phase 5 - Original Phase 5" })).toBeInTheDocument();
    });

    it("disables Return to Locked and Grade with reason when a regular Phase has a waiting draft", async () => {
      const target = makePhase(30, 5, 12, "Active Phase 5", { state: "open", active: true, everOpened: true });
      const draft = makePhase(31, 5, 12, "Waiting Draft", { state: "replacement_draft", replacesPhaseId: 30 });
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(planOf([target, draft])));
      const view = render(<PhasePlanSetup />);

      await screen.findByRole("heading", { name: "Phase 5 - Active Phase 5" });
      const lockButton = screen.getByRole("button", { name: "Return to Locked" });
      expect(lockButton).toBeDisabled();
      expect(lockButton).toHaveAccessibleDescription(new RegExp(HOLISTIC_WAITING_DRAFT_LOCK_ERROR));
      expect(screen.getByText(HOLISTIC_WAITING_DRAFT_GRADE_ERROR)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Prepare a replacement" })).not.toBeInTheDocument();

      view.unmount();
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(planOf([target, { ...draft, everOpened: true }])));
      render(<PhasePlanSetup />);
      await screen.findByRole("heading", { name: "Phase 5 - Active Phase 5" });
      expect(screen.getByRole("button", { name: "Return to Locked" })).toHaveAccessibleDescription(
        new RegExp(HOLISTIC_UNDONE_DRAFT_LOCK_ERROR),
      );
      expect(screen.getByText(HOLISTIC_UNDONE_DRAFT_GRADE_ERROR)).toBeInTheDocument();
    });

    it("excludes Archived Phases and Replacement Drafts from the reorder request body", async () => {
      const user = userEvent.setup();
      const phases = [
        makePhase(10, 4, 12, "Archived 4", { state: "archived", everOpened: true }),
        makePhase(11, 4, 12, "Live 4", { state: "open", replacesPhaseId: 10, active: true, everOpened: true }),
        makePhase(12, 4, 12, "Draft 4", { state: "replacement_draft", replacesPhaseId: 11 }),
        makePhase(21, 5, 12, "Locked 5"),
        makePhase(22, 6, 12, "Locked 6"),
      ];
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(planOf(phases))
        .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true }) })
        .mockResolvedValueOnce(planOf(phases));
      vi.stubGlobal("fetch", fetchMock);
      render(<PhasePlanSetup />);

      await user.click(await screen.findByRole("button", { name: /Locked 6/ }));
      await user.click(screen.getByRole("button", { name: "Move Phase 6 up" }));

      expect(JSON.parse(fetchMock.mock.calls[1][1]?.body as string)).toEqual({
        action: "reorder",
        academic_year: "2026-2027",
        program_id: 1,
        phases: [
          { id: 11, expected_revision: 1 },
          { id: 22, expected_revision: 1 },
          { id: 21, expected_revision: 1 },
        ],
      });
    });

    it("disables Undo replacement with a reason on a used live replacement and hides it on a Closed one", async () => {
      const user = userEvent.setup();
      const archivedOld = makePhase(30, 5, 12, "Old Phase 5", { state: "archived", everOpened: true });
      const usedLiveReplacement = makePhase(31, 5, 12, "Used Replacement", {
        state: "open",
        replacesPhaseId: 30,
        active: true,
        used: true,
        frozen: true,
        everOpened: true,
      });
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(planOf([archivedOld, usedLiveReplacement])));
      const view = render(<PhasePlanSetup />);

      await screen.findByRole("heading", { name: "Phase 5 - Used Replacement" });
      const undoButton = screen.getByRole("button", { name: "Undo replacement" });
      expect(undoButton).toBeDisabled();
      expect(undoButton).toHaveAccessibleDescription(
        /A Mentor has saved Notes in this Phase, so the replacement can no longer be undone\./,
      );
      expect(screen.queryByRole("button", { name: "Return to Locked" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Prepare a replacement" })).toBeEnabled();

      // A Closed live replacement (even unused) never shows Return to Locked or Undo replacement.
      view.unmount();
      const closedLiveReplacement = makePhase(31, 5, 12, "Closed Replacement", {
        state: "open",
        replacesPhaseId: 30,
        active: false,
        used: false,
        frozen: false,
        everOpened: true,
      });
      const laterActive = makePhase(32, 6, 12, "Phase 6", { state: "open", active: true, everOpened: true });
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(planOf([archivedOld, closedLiveReplacement, laterActive])));
      render(<PhasePlanSetup />);

      await user.click(await screen.findByRole("button", { name: /Closed Replacement/ }));
      expect(screen.queryByRole("button", { name: "Return to Locked" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Undo replacement" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Prepare a replacement" })).not.toBeInTheDocument();
    });

    it("reloads the Plan on Undo 422 refusal so the Phase reflects Mentor work while keeping the refusal visible", async () => {
      const user = userEvent.setup();
      const archivedOld = makePhase(30, 5, 12, "Old Phase 5", { state: "archived", everOpened: true });
      const liveReplacement = makePhase(31, 5, 12, "New Phase 5", {
        state: "open", replacesPhaseId: 30, active: true, everOpened: true, revision: 3,
      });
      const nowUsedReplacement = makePhase(31, 5, 12, "New Phase 5", {
        state: "open", replacesPhaseId: 30, active: true, used: true, frozen: true, everOpened: true, revision: 3,
      });
      const undoFailFetch = vi.fn()
        .mockResolvedValueOnce(planOf([archivedOld, liveReplacement]))
        .mockResolvedValueOnce({
          ok: false, status: 422, json: async () => ({ error: "Replacement cannot be undone after Mentor notes exist" }),
        })
        .mockResolvedValueOnce(planOf([archivedOld, nowUsedReplacement]));
      vi.stubGlobal("fetch", undoFailFetch);
      vi.spyOn(window, "confirm").mockReturnValue(true);
      render(<PhasePlanSetup />);

      await screen.findByRole("heading", { name: "Phase 5 - New Phase 5" });
      await user.click(screen.getByRole("button", { name: "Undo replacement" }));

      expect(await screen.findByRole("alert")).toHaveTextContent("Replacement cannot be undone after Mentor notes exist");
      expect(undoFailFetch).toHaveBeenCalledTimes(3);
      const undoButton = screen.getByRole("button", { name: "Undo replacement" });
      expect(undoButton).toBeDisabled();
      expect(undoButton).toHaveAccessibleDescription(
        /A Mentor has saved Notes in this Phase, so the replacement can no longer be undone\./,
      );
      expect(screen.getByText("Definition frozen.")).toBeInTheDocument();
      expect(screen.getByLabelText("Title")).toBeDisabled();
    });

    it("handles Prepare refusals (409 Phase changed, 409 already exists, 422 target not Active) without losing typed text", async () => {
      const user = userEvent.setup();
      const activePhase = makePhase(30, 5, 12, "Active Phase 5", { state: "open", active: true, everOpened: true, revision: 3 });
      const refreshedTarget = { ...activePhase, revision: 4 };
      const createdDraft = makePhase(31, 5, 12, "My Replacement", {
        state: "replacement_draft", replacesPhaseId: 30, guidanceMarkdown: "New guidance", questions: [{ id: 310, text: "Q1" }],
      });

      // (a) 409 Phase changed while target is still Active with no waiting draft:
      // reloads Plan, keeps typed text, refreshes revision, and retry succeeds with revision 4.
      const changedFetch = vi.fn()
        .mockResolvedValueOnce(planOf([activePhase]))
        .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: "Phase changed", currentRevision: 4 }) })
        .mockResolvedValueOnce(planOf([refreshedTarget]))
        .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, id: 31, revision: 1 }) })
        .mockResolvedValueOnce(planOf([refreshedTarget, createdDraft]));
      vi.stubGlobal("fetch", changedFetch);
      const view = render(<PhasePlanSetup />);

      await screen.findByRole("heading", { name: "Phase 5 - Active Phase 5" });
      await user.click(screen.getByRole("button", { name: "Prepare a replacement" }));
      await user.type(screen.getByLabelText("Title"), "My Replacement");
      await user.type(screen.getByLabelText("Guidance Markdown"), "New guidance");
      await user.type(screen.getByLabelText("Question 1"), "Q1");
      await user.click(screen.getByRole("button", { name: "Save draft" }));

      expect(await screen.findByRole("alert")).toHaveTextContent(/Phase 5 changed while you were writing/);
      expect(screen.queryByText(/Reload to review revision/)).not.toBeInTheDocument();
      expect(screen.getByLabelText("Title")).toHaveValue("My Replacement");
      expect(screen.getByLabelText("Guidance Markdown")).toHaveValue("New guidance");
      expect(screen.getByLabelText("Question 1")).toHaveValue("Q1");

      // Retry uses fresh revision 4 and succeeds.
      await user.click(screen.getByRole("button", { name: "Save draft" }));
      expect(JSON.parse(changedFetch.mock.calls[1][1]?.body as string)).toMatchObject({ expected_revision: 3 });
      expect(JSON.parse(changedFetch.mock.calls[3][1]?.body as string)).toMatchObject({ expected_revision: 4 });
      expect(await screen.findByRole("heading", { name: "Phase 5 - My Replacement" })).toBeInTheDocument();

      // (b) 409 already exists: reloads Plan, keeps typed text copyable, disables Save with reason, never says "revision latest".
      view.unmount();
      const otherDraft = makePhase(39, 5, 12, "Other Admin Draft", { state: "replacement_draft", replacesPhaseId: 30 });
      const existsFetch = vi.fn()
        .mockResolvedValueOnce(planOf([activePhase]))
        .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: HOLISTIC_REPLACEMENT_ALREADY_EXISTS_ERROR }) })
        .mockResolvedValueOnce(planOf([activePhase, otherDraft]));
      vi.stubGlobal("fetch", existsFetch);
      const view2 = render(<PhasePlanSetup />);

      await screen.findByRole("heading", { name: "Phase 5 - Active Phase 5" });
      await user.click(screen.getByRole("button", { name: "Prepare a replacement" }));
      await user.type(screen.getByLabelText("Title"), "Typed Before Conflict");
      await user.type(screen.getByLabelText("Question 1"), "Typed Q");
      await user.click(screen.getByRole("button", { name: "Save draft" }));

      expect(await screen.findByRole("alert")).toHaveTextContent(HOLISTIC_REPLACEMENT_ALREADY_EXISTS_ERROR);
      expect(screen.queryByText(/revision latest/i)).not.toBeInTheDocument();
      expect(screen.getByLabelText("Title")).toHaveValue("Typed Before Conflict");
      expect(screen.getByLabelText("Title")).toBeEnabled();
      expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Save draft" })).toHaveAccessibleDescription(
        new RegExp(HOLISTIC_REPLACEMENT_ALREADY_EXISTS_ERROR),
      );
      expect(screen.getByRole("button", { name: "Discard" })).toBeEnabled();

      // (c) 422 target no longer Active: reloads Plan, keeps typed text copyable, disables Save with reason.
      view2.unmount();
      const closedTarget = { ...activePhase, active: false };
      const laterActive = makePhase(32, 6, 12, "Phase 6", { state: "open", active: true, everOpened: true });
      const notActiveFetch = vi.fn()
        .mockResolvedValueOnce(planOf([activePhase]))
        .mockResolvedValueOnce({ ok: false, status: 422, json: async () => ({ error: "Only a Grade's Active Phase can be replaced" }) })
        .mockResolvedValueOnce(planOf([closedTarget, laterActive]));
      vi.stubGlobal("fetch", notActiveFetch);
      render(<PhasePlanSetup />);

      await screen.findByRole("heading", { name: "Phase 5 - Active Phase 5" });
      await user.click(screen.getByRole("button", { name: "Prepare a replacement" }));
      await user.type(screen.getByLabelText("Title"), "Typed For Closed Target");
      await user.type(screen.getByLabelText("Question 1"), "Typed Q");
      await user.click(screen.getByRole("button", { name: "Save draft" }));

      expect(await screen.findByRole("alert")).toHaveTextContent("Only a Grade's Active Phase can be replaced");
      expect(screen.getByLabelText("Title")).toHaveValue("Typed For Closed Target");
      expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Save draft" })).toHaveAccessibleDescription(
        /Phase 5 is no longer the Active Phase/,
      );
    });

    it("reloads on replace-impact 404/409, Replace 409 Phase changed, and Delete-draft 422 refusal, while keeping 500 retryable", async () => {
      const user = userEvent.setup();
      const target = makePhase(30, 5, 12, "Active Phase 5", { state: "open", active: true, everOpened: true });
      const draft = makePhase(31, 5, 12, "Draft 5", { state: "replacement_draft", replacesPhaseId: 30, revision: 2 });

      // Impact 500 keeps "try again" without reloading.
      const impact500Fetch = vi.fn()
        .mockResolvedValueOnce(planOf([target, draft]))
        .mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({ error: "boom" }) });
      vi.stubGlobal("fetch", impact500Fetch);
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
      const view = render(<PhasePlanSetup />);

      await user.click(await screen.findByRole("button", { name: /Draft 5/ }));
      await user.click(screen.getByRole("button", { name: "Replace Phase 5 now" }));

      expect(await screen.findByRole("alert")).toHaveTextContent("Could not check the Phase being replaced. Please try again.");
      expect(confirm).not.toHaveBeenCalled();
      expect(impact500Fetch).toHaveBeenCalledTimes(2);

      // Impact 404 (draft was deleted by another Admin): reloads Plan, falls back to target Phase, removes stale Replace button.
      view.unmount();
      const impact404Fetch = vi.fn()
        .mockResolvedValueOnce(planOf([target, draft]))
        .mockResolvedValueOnce({ ok: false, status: 404, json: async () => ({ error: "Phase not found" }) })
        .mockResolvedValueOnce(planOf([target]));
      vi.stubGlobal("fetch", impact404Fetch);
      const view2 = render(<PhasePlanSetup />);

      await user.click(await screen.findByRole("button", { name: /Draft 5/ }));
      await user.click(screen.getByRole("button", { name: "Replace Phase 5 now" }));

      expect(await screen.findByRole("alert")).toHaveTextContent("This Replacement Draft changed. The Plan below is now up to date.");
      expect(screen.getByRole("heading", { name: "Phase 5 - Active Phase 5" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Replace Phase 5 now" })).not.toBeInTheDocument();

      // Replace 409 "Phase changed": reloads Plan and refreshes revision without "Reload to review revision latest".
      view2.unmount();
      const impactOk = {
        ok: true,
        json: async () => ({
          impact: {
            programName: "JNV CoE",
            archiving: { id: 30, number: 5, title: "Active Phase 5", submittedNotes: 0, unsubmittedDrafts: 0, followUpNotes: 0 },
          },
        }),
      };
      const updatedDraft = { ...draft, title: "Edited Draft 5", revision: 3 };
      const replace409Fetch = vi.fn()
        .mockResolvedValueOnce(planOf([target, draft]))
        .mockResolvedValueOnce(impactOk)
        .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: "Phase changed", currentRevision: 3 }) })
        .mockResolvedValueOnce(planOf([target, updatedDraft]));
      vi.stubGlobal("fetch", replace409Fetch);
      const view3 = render(<PhasePlanSetup />);

      await user.click(await screen.findByRole("button", { name: /Draft 5/ }));
      await user.click(screen.getByRole("button", { name: "Replace Phase 5 now" }));

      expect(await screen.findByRole("alert")).toHaveTextContent("Phase changed. The Plan below is now up to date.");
      expect(screen.queryByText(/Reload to review revision/)).not.toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "Phase 5 - Edited Draft 5" })).toBeInTheDocument();

      // Delete-draft 422 refusal reloads Plan and disables Delete draft.
      view3.unmount();
      const nowUndoneDraft = { ...draft, everOpened: true, revision: 4 };
      const delete422Fetch = vi.fn()
        .mockResolvedValueOnce(planOf([target, draft]))
        .mockResolvedValueOnce({
          ok: false, status: 422, json: async () => ({ error: "A Replacement Draft that has been live cannot be deleted" }),
        })
        .mockResolvedValueOnce(planOf([target, nowUndoneDraft]));
      vi.stubGlobal("fetch", delete422Fetch);
      render(<PhasePlanSetup />);

      await user.click(await screen.findByRole("button", { name: /Draft 5/ }));
      await user.click(screen.getByRole("button", { name: "Delete draft" }));

      expect(await screen.findByRole("alert")).toHaveTextContent("A Replacement Draft that has been live cannot be deleted");
      expect(screen.getByRole("button", { name: "Delete draft" })).toBeDisabled();
    });

    it("prompts before discarding typed unsaved-replacement text or Active Phase edits", async () => {
      const user = userEvent.setup();
      const grade11Active = makePhase(21, 1, 11, "Grade 11 Active", { state: "open", active: true, everOpened: true });
      const grade12Active = makePhase(30, 5, 12, "Grade 12 Active", { state: "open", active: true, everOpened: true });
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(planOf([grade11Active, grade12Active])));
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
      render(<PhasePlanSetup />);

      // Clicking Prepare while the Active Phase has unsaved edits prompts; Cancel keeps the edits.
      await screen.findByRole("heading", { name: "Phase 1 - Grade 11 Active" });
      await user.type(screen.getByLabelText("Title"), " edited");
      await user.click(screen.getByRole("button", { name: "Prepare a replacement" }));
      expect(confirm).toHaveBeenCalledWith("Discard your unsaved changes?");
      expect(screen.getByRole("heading", { name: "Phase 1 - Grade 11 Active" })).toBeInTheDocument();
      expect(screen.getByLabelText("Title")).toHaveValue("Grade 11 Active edited");

      // Confirming enters unsaved-replacement mode.
      confirm.mockReturnValue(true);
      await user.click(screen.getByRole("button", { name: "Prepare a replacement" }));
      expect(screen.getByRole("heading", { name: "New Replacement Draft for Phase 1" })).toBeInTheDocument();

      // Typing in unsaved-replacement mode guards clicking another Phase and clicking Add Phase.
      await user.type(screen.getByLabelText("Title"), "Unsaved replacement title");
      confirm.mockReturnValue(false);

      await user.click(screen.getByRole("button", { name: /Grade 12 Active/ }));
      expect(confirm).toHaveBeenLastCalledWith("Discard your unsaved changes?");
      expect(screen.getByRole("heading", { name: "New Replacement Draft for Phase 1" })).toBeInTheDocument();
      expect(screen.getByLabelText("Title")).toHaveValue("Unsaved replacement title");

      await user.click(screen.getByRole("button", { name: "Add Phase" }));
      expect(confirm).toHaveBeenLastCalledWith("Discard your unsaved changes?");
      expect(screen.getByLabelText("Title")).toHaveValue("Unsaved replacement title");

      // Confirming leaves unsaved-replacement mode; Discard returns to the target Phase.
      confirm.mockReturnValue(true);
      await user.click(screen.getByRole("button", { name: /Grade 12 Active/ }));
      expect(screen.getByRole("heading", { name: "Phase 5 - Grade 12 Active" })).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Prepare a replacement" }));
      expect(screen.getByRole("heading", { name: "New Replacement Draft for Phase 5" })).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Discard" }));
      expect(screen.getByRole("heading", { name: "Phase 5 - Grade 12 Active" })).toBeInTheDocument();
    });

    it.each([
      ["read-only viewer", { canEdit: false, academicYear: "2026-2027" }, true],
      ["past-year Plan", { canEdit: true, academicYear: "2025-2026" }, false],
    ])("hides all replacement mutation controls for a %s while keeping content readable", async (_, props, serverEditable) => {
      const user = userEvent.setup();
      const phases = [
        makePhase(10, 4, 12, "Archived Phase 4", {
          state: "archived", archivedAt: "2026-12-07T10:30:00.000Z", archivedBy: "admin@avantifellows.org", everOpened: true,
        }),
        makePhase(11, 4, 12, "Live Replacement 4", {
          state: "open", replacesPhaseId: 10, active: serverEditable, everOpened: true,
        }),
        makePhase(12, 4, 12, "Waiting Draft 4", {
          state: "replacement_draft", replacesPhaseId: 11,
        }),
      ];
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ plan: { id: 7, academicYear: props.academicYear, editable: serverEditable, phases } }),
      }));
      render(<PhasePlanSetup {...props} />);

      for (const label of [/Live Replacement 4/, /Waiting Draft 4/, /Archived Phase 4/]) {
        await user.click(await screen.findByRole("button", { name: label }));
        expect(screen.getByLabelText("Title")).toBeDisabled();
        expect(screen.getByLabelText("Guidance Markdown")).toHaveAttribute("readonly");
        expect(screen.queryByRole("button", { name: "Prepare a replacement" })).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /Replace Phase/ })).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Undo replacement" })).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Delete draft" })).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /Save/ })).not.toBeInTheDocument();
      }
    });

    it("stops Replace without publishing when edits are typed while replace impact is pending, and guards Undo and Delete draft", async () => {
      const user = userEvent.setup();
      const target = makePhase(30, 5, 12, "Active Phase 5", { state: "open", active: true, everOpened: true });
      const draft = makePhase(31, 5, 12, "Draft 5", { state: "replacement_draft", replacesPhaseId: 30, revision: 2 });
      let resolveImpact!: (value: unknown) => void;
      const pendingImpact = new Promise((resolve) => { resolveImpact = resolve; });
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(planOf([target, draft]))
        .mockReturnValueOnce(pendingImpact);
      vi.stubGlobal("fetch", fetchMock);
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
      const view = render(<PhasePlanSetup />);

      await user.click(await screen.findByRole("button", { name: /Draft 5/ }));
      await user.click(screen.getByRole("button", { name: "Replace Phase 5 now" }));

      // Admin types while the impact GET is still in flight; editor stays unlocked.
      const titleInput = screen.getByLabelText("Title");
      await user.type(titleInput, " updated");
      expect(titleInput).toHaveValue("Draft 5 updated");

      await act(async () => {
        resolveImpact({
          ok: true,
          json: async () => ({
            impact: {
              programName: "JNV CoE",
              archiving: { id: 30, number: 5, title: "Active Phase 5", submittedNotes: 2, unsubmittedDrafts: 0, followUpNotes: 0 },
            },
          }),
        });
      });

      expect(await screen.findByRole("alert")).toHaveTextContent("Save or discard your changes before replacing");
      expect(confirm).not.toHaveBeenCalled();
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(titleInput).toHaveValue("Draft 5 updated");

      // Delete draft also stops when unsaved edits exist.
      await user.click(screen.getByRole("button", { name: "Delete draft" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Save or discard your changes before deleting the draft");
      expect(confirm).not.toHaveBeenCalled();
      expect(fetchMock).toHaveBeenCalledTimes(2);

      // Undo replacement stops when unsaved edits exist on a live unused replacement.
      view.unmount();
      const archivedOld = makePhase(30, 5, 12, "Old Phase 5", { state: "archived", everOpened: true });
      const liveReplacement = makePhase(31, 5, 12, "Live Phase 5", {
        state: "open", replacesPhaseId: 30, active: true, everOpened: true, revision: 3,
      });
      const undoFetch = vi.fn().mockResolvedValueOnce(planOf([archivedOld, liveReplacement]));
      vi.stubGlobal("fetch", undoFetch);
      render(<PhasePlanSetup />);

      await screen.findByRole("heading", { name: "Phase 5 - Live Phase 5" });
      await user.type(screen.getByLabelText("Title"), " tweak");
      await user.click(screen.getByRole("button", { name: "Undo replacement" }));

      expect(await screen.findByRole("alert")).toHaveTextContent("Save or discard your changes before undoing the replacement");
      expect(confirm).not.toHaveBeenCalled();
      expect(undoFetch).toHaveBeenCalledTimes(1);
    });

    it("reloads the Plan on stale Save draft 409 when the draft went live (editable or read-only) without losing typed text", async () => {
      const user = userEvent.setup();
      const target = makePhase(30, 5, 12, "Old Phase 5", { state: "open", active: true, everOpened: true });
      const draft = makePhase(31, 5, 12, "Draft 5", { state: "replacement_draft", replacesPhaseId: 30, revision: 2 });
      const archivedOld = makePhase(30, 5, 12, "Old Phase 5", { state: "archived", everOpened: true });
      const liveEditable = makePhase(31, 5, 12, "Draft 5", {
        state: "open", replacesPhaseId: 30, active: true, everOpened: true, revision: 3,
      });

      // (a) Another Admin made the draft live (still unused/editable): reloads Plan, drops draft label,
      // keeps typed text, and next Save uses fresh revision 3.
      const editableFetch = vi.fn()
        .mockResolvedValueOnce(planOf([target, draft]))
        .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: "Phase changed", currentRevision: 3 }) })
        .mockResolvedValueOnce(planOf([archivedOld, liveEditable]))
        .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, id: 31, revision: 4 }) })
        .mockResolvedValueOnce(planOf([archivedOld, { ...liveEditable, title: "Draft 5 edited", revision: 4 }]));
      vi.stubGlobal("fetch", editableFetch);
      vi.spyOn(window, "confirm").mockReturnValue(true);
      const view = render(<PhasePlanSetup />);

      await user.click(await screen.findByRole("button", { name: /Draft 5/ }));
      await user.type(screen.getByLabelText("Title"), " edited");
      await user.click(screen.getByRole("button", { name: "Save draft" }));

      expect(await screen.findByRole("alert")).toHaveTextContent(/now live and no longer a Replacement Draft/);
      expect(screen.queryByText(/Replacement draft, not visible to Mentors/)).not.toBeInTheDocument();
      expect(screen.getByLabelText("Title")).toHaveValue("Draft 5 edited");
      expect(screen.getByRole("button", { name: "Save Phase" })).toBeEnabled();

      await user.click(screen.getByRole("button", { name: "Save Phase" }));
      expect(JSON.parse(editableFetch.mock.calls[3][1]?.body as string)).toMatchObject({
        action: "update", phase_id: 31, expected_revision: 3, confirmed: true, title: "Draft 5 edited",
      });

      // (b) Another Admin made the draft live AND a Mentor saved Notes (now read-only):
      // reloads Plan, keeps typed text readable/copyable, disables Save with reason, keeps Discard enabled.
      view.unmount();
      const liveUsed = makePhase(31, 5, 12, "Draft 5", {
        state: "open", replacesPhaseId: 30, active: true, used: true, frozen: true, everOpened: true, revision: 4,
      });
      const usedFetch = vi.fn()
        .mockResolvedValueOnce(planOf([target, draft]))
        .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: "Phase changed", currentRevision: 4 }) })
        .mockResolvedValueOnce(planOf([archivedOld, liveUsed]));
      vi.stubGlobal("fetch", usedFetch);
      render(<PhasePlanSetup />);

      await user.click(await screen.findByRole("button", { name: /Draft 5/ }));
      await user.type(screen.getByLabelText("Title"), " unsaved copy");
      await user.click(screen.getByRole("button", { name: "Save draft" }));

      expect(await screen.findByRole("alert")).toHaveTextContent(/now live and read-only because a Mentor has saved Notes/);
      expect(screen.queryByText(/Replacement draft, not visible to Mentors/)).not.toBeInTheDocument();
      const titleField = screen.getByLabelText("Title");
      expect(titleField).toHaveValue("Draft 5 unsaved copy");
      expect(titleField).toBeEnabled();
      expect(titleField).toHaveAttribute("readonly");
      const saveButton = screen.getByRole("button", { name: "Save Phase" });
      expect(saveButton).toBeDisabled();
      expect(saveButton).toHaveAccessibleDescription(/now live and read-only because a Mentor has saved Notes/);
      expect(screen.getByRole("button", { name: "Discard" })).toBeEnabled();
    });

    it("reloads the Plan on Save draft 404 when the draft was deleted, keeping typed text copyable and explaining why", async () => {
      const user = userEvent.setup();
      const target = makePhase(30, 5, 12, "Old Phase 5", { state: "open", active: true, everOpened: true });
      const draft = makePhase(31, 5, 12, "Draft 5", { state: "replacement_draft", replacesPhaseId: 30, revision: 2 });
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(planOf([target, draft]))
        .mockResolvedValueOnce({ ok: false, status: 404, json: async () => ({ error: "Phase not found" }) })
        .mockResolvedValueOnce(planOf([target]));
      vi.stubGlobal("fetch", fetchMock);
      render(<PhasePlanSetup />);

      await user.click(await screen.findByRole("button", { name: /Draft 5/ }));
      await user.type(screen.getByLabelText("Title"), " unsaved copy");
      await user.click(screen.getByRole("button", { name: "Save draft" }));

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "This Replacement Draft was deleted before your save. Copy any text you need, then discard this form.",
      );
      expect(screen.queryByRole("button", { name: /Draft 5/ })).not.toBeInTheDocument();
      expect(screen.queryByText(/Replacement draft, not visible to Mentors/)).not.toBeInTheDocument();
      const titleField = screen.getByLabelText("Title");
      expect(titleField).toHaveValue("Draft 5 unsaved copy");
      expect(titleField).toBeEnabled();
      expect(titleField).toHaveAttribute("readonly");
      const saveButton = screen.getByRole("button", { name: "Save Phase" });
      expect(saveButton).toBeDisabled();
      expect(saveButton).toHaveAccessibleDescription(/This Replacement Draft was deleted before your save/);
      expect(screen.getByRole("button", { name: "Discard" })).toBeEnabled();

      await user.click(screen.getByRole("button", { name: "Discard" }));
      expect(screen.getByRole("heading", { name: "Phase 5 - Old Phase 5" })).toBeInTheDocument();
    });
  });
});
