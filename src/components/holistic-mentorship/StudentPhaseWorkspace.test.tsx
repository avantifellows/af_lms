import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const { mockPush, mockRefresh } = vi.hoisted(() => ({
  mockPush: vi.fn(),
  mockRefresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, refresh: mockRefresh }),
}));

import {
  HOLISTIC_PHASE_CLOSED_ERROR,
  HOLISTIC_PHASE_REPLACED_ERROR,
} from "@/lib/holistic-phase-messages";
import type { HolisticStudentPhaseDetail } from "@/lib/holistic-student-phase";
import StudentPhaseWorkspace from "./StudentPhaseWorkspace";

type OpenPhase = Extract<HolisticStudentPhaseDetail["selectedPhase"], { guidanceMarkdown: string; archived?: false }>;
type ArchivedPhase = Extract<HolisticStudentPhaseDetail["selectedPhase"], { guidanceMarkdown: string; archived: true }>;

function stubBrowserNavigation() {
  const navigation = new EventTarget() as EventTarget & {
    traverseTo: ReturnType<typeof vi.fn>;
  };
  navigation.traverseTo = vi.fn(() => ({ committed: Promise.resolve() }));
  vi.stubGlobal("navigation", navigation);
  return navigation;
}

function dispatchTraverse(navigation: EventTarget, destinationKey: string) {
  const event = new Event("navigate", { cancelable: true }) as Event & {
    navigationType: string;
    destination: { key: string };
  };
  event.navigationType = "traverse";
  event.destination = { key: destinationKey };
  navigation.dispatchEvent(event);
  return event;
}

const adminDetail = (overrides: Partial<OpenPhase> = {}): HolisticStudentPhaseDetail => ({
  student: { id: 41, name: "Meera Singh", externalStudentId: "S41", grade: 12 as const },
  phases: [
    { phaseId: 70, number: 5, title: "Reconnecting", locked: false as const, active: false, closed: true, progress: "completed" as const, draftSaved: false, grade: 12 as const, academicYear: "2026-2027" },
    { phaseId: 73, number: 6, title: "Decision Making", locked: false as const, active: true, closed: false, progress: "pending" as const, draftSaved: false, grade: 12 as const, academicYear: "2026-2027" },
  ],
  selectedPhase: {
    phaseId: 73, number: 6, title: "Decision Making", locked: false as const, active: true, closed: false,
    progress: "pending" as const, draftSaved: false, grade: 12 as const, academicYear: "2026-2027",
    revision: 5, mappingId: 300, notesRevision: 0, canEditNotes: false,
    guidanceMarkdown: "## Prepare\nListen first.",
    context: {
      label: "From Phase 5 - Reconnecting",
      items: [{ label: "What changed?", content: "More settled" }],
      lastUpdatedAt: "2026-07-13T00:00:00Z",
    },
    questions: [{ questionId: 91, text: "Which decision is the student working through?", position: 1 }],
    notes: null,
    followUpNotes: [],
    ...overrides,
  },
  readOnly: true,
});

const teacherDetail = (notes: OpenPhase["notes"] = null): HolisticStudentPhaseDetail => ({
  student: { id: 41, name: "Asha Rao", externalStudentId: "S41", grade: 11 as const },
  phases: [{ phaseId: 73, number: 1, title: "Belonging", locked: false as const, active: true, closed: false, progress: "pending" as const, draftSaved: false, grade: 11 as const, academicYear: "2026-2027" }],
  selectedPhase: {
    phaseId: 73, number: 1, title: "Belonging", locked: false as const, active: true, closed: false,
    progress: "pending" as const, draftSaved: false, grade: 11 as const, academicYear: "2026-2027",
    revision: 5, mappingId: 300, notesRevision: notes?.revision ?? 0, canEditNotes: true, guidanceMarkdown: "Listen.",
    context: { label: null, items: [] as [], missing: "No previous session notes available" as const },
    questions: [{ questionId: 91, text: "What helped?", position: 1 }],
    notes,
    followUpNotes: [],
  },
  readOnly: false,
});

const completedTeacherDetail = (followUp: OpenPhase["followUpNotes"] = []): HolisticStudentPhaseDetail => {
  const detail = teacherDetail({
    state: "submitted",
    revision: 2,
    authorName: "Anita Sharma",
    firstSubmittedAt: "2026-07-03T00:00:00Z",
    lastEditedAt: "2026-07-03T00:00:00Z",
    answers: [{ questionId: 91, question: "What helped?", answer: "A plan" }],
  });
  Object.assign(detail.selectedPhase, { progress: "completed", followUpNotes: followUp });
  return detail;
};

const followUpNotes: OpenPhase["followUpNotes"] = [
  {
    id: 502,
    submittedAt: "2026-08-02T09:30:00Z",
    authorName: "Nila Sen",
    answers: [
      { key: "solutions", answer: "Try a timetable" },
      { key: "action_plan", answer: "Yes, mostly.\nMissed Sunday revision." },
    ],
  },
  {
    id: 501,
    submittedAt: "2026-08-01T10:00:00Z",
    authorName: "former.mentor@example.com",
    answers: [{ key: "challenges", answer: "Exam stress" }],
  },
];

const categoryGroup = (name: "Academic" | "Non-academic") =>
  screen.getByRole("group", { name: `${name} Challenge Categories` });
const categoryBox = (group: "Academic" | "Non-academic", label: string) =>
  within(categoryGroup(group)).getByRole("checkbox", { name: label });

function tickBothCategoryGroups() {
  fireEvent.click(categoryBox("Academic", "Exam/Test related issues"));
  fireEvent.click(categoryBox("Non-academic", "No major issue reported"));
}

// Current prod wording: each group sits above its matching Question.
const prodWordingDetail = (notes: OpenPhase["notes"] = null): HolisticStudentPhaseDetail => {
  const detail = teacherDetail(notes);
  Object.assign(detail.selectedPhase, {
    questions: [
      { questionId: 91, text: "Describe the academic challenges the student shared", position: 1 },
      { questionId: 92, text: "Describe any non-academic challenges the student shared", position: 2 },
      { questionId: 93, text: "What will you try next?", position: 3 },
    ],
  });
  return detail;
};

const follows = (earlier: Element, later: Element) =>
  Boolean(earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING);

describe("StudentPhaseWorkspace", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    window.sessionStorage.clear();
    mockPush.mockReset();
    mockRefresh.mockReset();
  });

  it("renders live Context and stable Phase navigation without authoring controls", () => {
    render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={{
      student: { id: 41, name: "Asha Rao", externalStudentId: "S41", grade: 12 },
      phases: [
        { phaseId: 70, number: 4, title: "Building confidence", locked: false, active: false, closed: true, progress: "completed", draftSaved: false, grade: 11, academicYear: "2025-2026" },
        { phaseId: 73, number: 5, title: "Next steps", locked: false, active: true, closed: false, progress: "pending", draftSaved: false, grade: 12, academicYear: "2026-2027" },
      ],
      selectedPhase: {
        phaseId: 73, number: 5, title: "Next steps", locked: false, active: true, closed: false,
        progress: "pending", draftSaved: false, grade: 12, academicYear: "2026-2027",
        guidanceMarkdown: "## Prepare\nListen first.",
        context: { label: "From Phase 4 - Building confidence", items: [{ label: "What helped?", content: "A weekly plan" }], lastUpdatedAt: "2026-05-03T00:00:00Z" },
        questions: [{ questionId: 91, text: "What will you try next?", position: 1 }],
        notes: null,
        followUpNotes: [],
      },
      readOnly: true,
    }} />);

    expect(screen.getByRole("heading", { name: "Asha Rao" })).toBeInTheDocument();
    const priorTab = screen.getByRole("tab", { name: /Phase 4/ });
    expect(priorTab).toHaveAttribute(
      "href",
      "/holistic-mentorship/students/41/phases/70?school_code=SCH001&academic_year=2026-2027&program_id=1"
    );
    const inactivePanel = document.getElementById(priorTab.getAttribute("aria-controls")!);
    expect(inactivePanel).toHaveAttribute("role", "tabpanel");
    expect(inactivePanel).toHaveAttribute("aria-labelledby", priorTab.id);
    expect(inactivePanel).toHaveAttribute("hidden");
    const selectedTab = screen.getByRole("tab", { name: /Phase 5/ });
    const phasePanel = screen.getByRole("tabpanel");
    expect(selectedTab).toHaveAttribute("aria-controls", phasePanel.id);
    expect(phasePanel).toHaveAttribute("aria-labelledby", selectedTab.id);
    expect(screen.getByText("From Phase 4 - Building confidence")).toBeInTheDocument();
    expect(screen.getByText("A weekly plan")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("shows the Admin read-only header with back navigation and underline Phase tabs", () => {
    render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
      backHref="/admin/holistic-mentorship" detail={adminDetail()} />);

    const back = screen.getByRole("link", { name: "Back to Students and Progress" });
    expect(back).toHaveAttribute("href", "/admin/holistic-mentorship");
    expect(screen.getByRole("heading", { name: "Meera Singh" })).toBeInTheDocument();
    expect(screen.getByText("Admin read-only view")).toBeInTheDocument();
    expect(screen.queryByText("Read-only")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Phase 6 - Decision Making" })).toBeInTheDocument();
    expect(screen.getByText("Active Phase - Pending")).toBeInTheDocument();
    const selectedTab = screen.getByRole("tab", { name: /Phase 6/ });
    expect(selectedTab).toHaveAttribute("aria-selected", "true");
    expect(selectedTab.className).toContain("border-accent");
    expect(screen.getByRole("tab", { name: /Phase 5/ })).toHaveAttribute("aria-selected", "false");
  });

  it("moves between enabled Phase tabs with the arrow, Home, and End keys", () => {
    const base = adminDetail();
    render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={{
      ...base,
      phases: [
        ...base.phases,
        { phaseId: 74, number: 7, title: "Looking ahead", locked: false, active: true, closed: false, progress: "pending", draftSaved: false, grade: 12, academicYear: "2026-2027" },
        { phaseId: 75, number: 8, title: "Wrap-up", locked: true },
      ],
    }} />);
    // Swallow the tab Link navigation; record which tab the keyboard activated.
    const clicked: string[] = [];
    const swallow = (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      clicked.push((event.target as HTMLElement).closest('[role="tab"]')?.textContent ?? "");
    };
    document.addEventListener("click", swallow, true);
    const tablist = screen.getByRole("tablist", { name: "Holistic Phases" });
    const tab = (number: number) => screen.getByRole("tab", { name: new RegExp(`Phase ${number}`) });

    try {
      // No tab focused yet: start from the selected Phase 6.
      fireEvent.keyDown(tablist, { key: "ArrowRight" });
      expect(tab(7)).toHaveFocus();
      fireEvent.keyDown(tab(7), { key: "ArrowRight" });
      expect(tab(5)).toHaveFocus();
      fireEvent.keyDown(tab(5), { key: "ArrowLeft" });
      expect(tab(7)).toHaveFocus();
      fireEvent.keyDown(tab(7), { key: "Home" });
      expect(tab(5)).toHaveFocus();
      fireEvent.keyDown(tab(5), { key: "End" });
      expect(tab(7)).toHaveFocus();
      fireEvent.keyDown(tab(7), { key: "Enter" });
      expect(clicked).toEqual(["Phase 7Open", "Phase 5Completed", "Phase 7Open", "Phase 5Completed", "Phase 7Open"]);
    } finally {
      document.removeEventListener("click", swallow, true);
    }
  });

  it.each(["school", "school-progress"] as const)("preserves %s while an Admin changes Phase", (source) => {
    render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
      source={source} backHref="/school/SCH001?tab=holistic_mentorship&program_id=1"
      detail={adminDetail()} />);

    expect(screen.getByRole("link", { name: "Back to Assignment Coverage" })).toHaveAttribute(
      "href",
      "/school/SCH001?tab=holistic_mentorship&program_id=1",
    );
    expect(screen.getByRole("tab", { name: /Phase 5/ })).toHaveAttribute(
      "href",
      `/holistic-mentorship/students/41/phases/70?school_code=SCH001&academic_year=2026-2027&program_id=1&source=${source}`
    );
  });

  it("keeps the coverage return view on Phase links", () => {
    render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
      source="school" returnQuery="centre_id=30&hm_grade=12&hm_mentor=9"
      backHref="/centre/30?tab=holistic_mentorship&hm_grade=12&hm_mentor=9"
      detail={adminDetail()} />);

    expect(screen.getByRole("tab", { name: /Phase 5/ })).toHaveAttribute(
      "href",
      "/holistic-mentorship/students/41/phases/70?school_code=SCH001&academic_year=2026-2027&program_id=1" +
        "&source=school&centre_id=30&hm_grade=12&hm_mentor=9",
    );
  });

  it("preserves the Progress source while a read-only viewer changes Phase", () => {
    render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
      source="progress" backHref="/admin/holistic-mentorship?program_id=1"
      detail={adminDetail()} />);

    expect(screen.getByRole("link", { name: "Back to Students and Progress" })).toHaveAttribute(
      "href",
      "/admin/holistic-mentorship?program_id=1",
    );
    expect(screen.getByRole("tab", { name: /Phase 5/ })).toHaveAttribute(
      "href",
      "/holistic-mentorship/students/41/phases/70?school_code=SCH001&academic_year=2026-2027&program_id=1&source=progress"
    );
  });

  it("shows submitted Notes with answers and an Admin read-only notice", () => {
    render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={adminDetail({
      notes: {
        state: "submitted",
        revision: 3,
        authorName: "Divya Menon",
        firstSubmittedAt: "2026-07-14T09:48:00Z",
        lastEditedAt: "2026-07-14T09:48:00Z",
        answers: [{
          questionId: 91,
          question: "Which decision is the student working through?",
          answer: "Comparing engineering pathways",
        }],
      },
    })} />);

    expect(screen.getByText(/Submitted by Divya Menon on/)).toBeInTheDocument();
    expect(screen.getByText("Comparing engineering pathways")).toBeInTheDocument();
    expect(screen.getByText("Read-only for Admins")).toBeInTheDocument();
    expect(screen.getByText("Only the author while currently assigned can edit submitted Notes."))
      .toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit Notes" })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("shows Admins the same Pending state whether or not a Mentor draft exists", () => {
    render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={adminDetail()} />);

    expect(screen.getByText("Pending")).toBeInTheDocument();
    expect(screen.getByText("Submitted Notes will appear here after the Mentor completes this Phase."))
      .toBeInTheDocument();
    expect(screen.queryByText(/Mentor draft/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Draft saved/)).not.toBeInTheDocument();
    expect(screen.queryByText("Divya Menon")).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("offers Profile regeneration when the Context source is the Student Profile", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(
      JSON.stringify({ requestKey: "request-1", state: "queued" }),
      { status: 202, headers: { "Content-Type": "application/json" } }
    ));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={adminDetail({
      context: { label: "Student Profile", items: [{ label: "Journey", content: "Summary" }] },
    })} />);

    expect(screen.getByText("Student Profile context")).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Request Profile regeneration" }));
    await screen.findByText("Regeneration queued.");
    expect(window.confirm).toHaveBeenCalledWith("Request Profile regeneration?");
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST")!;
    expect(post[0]).toBe("/api/holistic-mentorship/profiles/41?program_id=1");
    expect(JSON.parse(String(post[1].body))).toMatchObject({ force: true });
  });

  it("shows Profile context read-only without regeneration for a Program Manager", () => {
    render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
      viewerRole="program_manager" canRegenerateProfile={false} detail={adminDetail({
        context: {
          label: "Student Profile",
          items: [{ label: "Journey", content: "Patient problem solver" }],
          regeneration: {
            requestKey: "request-1",
            state: "failed",
            errorCode: "no_questionnaire_submission",
          },
        },
      })} />);

    expect(screen.getByText("Patient problem solver")).toBeInTheDocument();
    expect(screen.getByText("Listen first.")).toBeInTheDocument();
    expect(screen.getByText("Program Manager read-only view")).toBeInTheDocument();
    expect(screen.queryByText("Admin read-only view")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Request Profile regeneration" }))
      .not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("polls a queued Profile request and explains a missing questionnaire", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      regeneration: {
        requestKey: "request-1",
        state: "failed",
        errorCode: "no_questionnaire_submission",
      },
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={adminDetail({
      context: {
        label: "Student Profile",
        items: [{ label: "Journey", content: "Existing summary" }],
        regeneration: { requestKey: "request-1", state: "queued", errorCode: null },
      },
    })} />);

    expect(screen.getByText("Existing summary")).toBeInTheDocument();
    expect(screen.getByText("queued")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Request Profile regeneration" })).not.toBeInTheDocument();

    await act(async () => vi.advanceTimersByTimeAsync(2_000));

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/holistic-mentorship/profiles/41?academic_year=2026-2027&program_id=1&school_code=SCH001",
      { cache: "no-store" }
    );
    expect(screen.getByText("failed")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This Student has not submitted the profile questionnaire."
    );
    expect(screen.getByRole("button", { name: "Request Profile regeneration" })).toBeEnabled();
  });

  it("shows the same Profile failure reason to Mentors without an Admin action", () => {
    const detail = teacherDetail();
    (detail.selectedPhase as OpenPhase).context = {
      label: null,
      items: [],
      missing: "Profile unavailable",
      regeneration: {
        requestKey: "request-1",
        state: "failed",
        errorCode: "no_questionnaire_submission",
      },
    };

    render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={detail} />);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "This Student has not submitted the profile questionnaire."
    );
    expect(screen.queryByRole("button", { name: "Request Profile regeneration" })).not.toBeInTheDocument();
  });

  it("keeps the erased-content notice visible for a previously erased Student", () => {
    render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={adminDetail({
      context: {
        label: null,
        items: [],
        missing: "Profile unavailable",
        regeneration: {
          requestKey: "request-erased",
          state: "failed",
          errorCode: "privacy_erased",
        },
      },
    })} />);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "A Profile cannot be generated because this Student's Holistic Mentorship data was deleted."
    );
  });

  it("autosaves a partial answer only after a short pause", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ ok: true, changed: true, revision: 1 }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    ));
    vi.stubGlobal("fetch", fetchMock);
    render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={teacherDetail()} />);
    vi.useFakeTimers();

    fireEvent.change(screen.getByRole("textbox", { name: "What helped?" }), {
      target: { value: "A weekly plan" },
    });
    await act(async () => vi.advanceTimersByTimeAsync(749));
    expect(fetchMock).not.toHaveBeenCalled();

    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Saved")).toBeInTheDocument();
    expect(JSON.parse(window.sessionStorage.getItem("holistic-notes-refresh-urls") ?? "[]"))
      .toContain(window.location.href);
  });

  it("restores an authored draft after the page reloads", () => {
    render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={teacherDetail({
      state: "draft",
      revision: 2,
      authorName: "Anita Sharma",
      firstSubmittedAt: null,
      lastEditedAt: "2026-07-02T00:00:00Z",
      answers: [{ questionId: 91, question: "What helped?", answer: "Saved draft answer" }],
    })} />);

    expect(screen.getByRole("textbox", { name: "What helped?" })).toHaveValue("Saved draft answer");
    expect(screen.getByText("Prep material stays read-only. Complete Notes after the offline conversation."))
      .toBeInTheDocument();
    expect(screen.getByText("All answers and a Challenge Category in each group are required before submission."))
      .toBeInTheDocument();
    // One Question plus the two Challenge Category groups.
    expect(screen.getAllByText("*")).toHaveLength(3);
    expect(screen.getByText("Saved")).toBeInTheDocument();
  });

  it("rehydrates a saved draft when refreshed server props advance", async () => {
    const { rerender } = render(
      <StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={teacherDetail()} />
    );
    const refreshed = teacherDetail({
      state: "draft",
      revision: 1,
      authorName: "Anita Sharma",
      firstSubmittedAt: null,
      lastEditedAt: "2026-07-02T00:00:00Z",
      answers: [{ questionId: 91, question: "What helped?", answer: "Persisted after traversal" }],
    });

    rerender(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={refreshed} />);

    await waitFor(() => expect(screen.getByRole("textbox", { name: "What helped?" }))
      .toHaveValue("Persisted after traversal"));
  });

  it("reloads a saved draft when browser history restores a cached Phase", async () => {
    window.sessionStorage.setItem("holistic-notes-refresh-urls", JSON.stringify([window.location.href]));
    const refreshed = teacherDetail({
      state: "draft",
      revision: 1,
      authorName: "Anita Sharma",
      firstSubmittedAt: null,
      lastEditedAt: "2026-07-02T00:00:00Z",
      answers: [{ questionId: 91, question: "What helped?", answer: "Restored from the server" }],
    });
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(refreshed), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={teacherDetail()} />);

    await waitFor(() => expect(screen.getByRole("textbox", { name: "What helped?" }))
      .toHaveValue("Restored from the server"));
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/api/holistic-mentorship/students/41/phases/73"),
      expect.objectContaining({ cache: "no-store" }));
    expect(JSON.parse(window.sessionStorage.getItem("holistic-notes-refresh-urls") ?? "[]"))
      .toContain(window.location.href);
  });

  it("keeps the old revision token when newer server props arrive over a dirty draft", async () => {
    const revisionTwo = teacherDetail({
      state: "draft",
      revision: 2,
      authorName: "Anita Sharma",
      firstSubmittedAt: null,
      lastEditedAt: "2026-07-02T00:00:00Z",
      answers: [{ questionId: 91, question: "What helped?", answer: "Revision two" }],
    });
    const fetchMock = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ error: "Notes changed; reload the latest version" }),
      { status: 409 }
    ));
    vi.stubGlobal("fetch", fetchMock);
    const { rerender } = render(
      <StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={revisionTwo} />
    );
    vi.useFakeTimers();

    fireEvent.change(screen.getByRole("textbox", { name: "What helped?" }), {
      target: { value: "My unsaved local edit" },
    });
    expect(screen.getByRole("textbox", { name: "What helped?" })).toHaveValue("My unsaved local edit");
    const revisionThree = teacherDetail({
      state: "draft",
      revision: 3,
      authorName: "Anita Sharma",
      firstSubmittedAt: null,
      lastEditedAt: "2026-07-03T00:00:00Z",
      answers: [{ questionId: 91, question: "What helped?", answer: "Other tab won" }],
    });
    rerender(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={revisionThree} />);
    await act(async () => vi.advanceTimersByTimeAsync(750));

    expect(screen.getByRole("textbox", { name: "What helped?" })).toHaveValue("My unsaved local edit");
    const patchCall = fetchMock.mock.calls.find(([, init]) => init?.method === "PATCH");
    expect(patchCall).toBeDefined();
    expect(JSON.parse(String(patchCall![1]?.body)).expected_revision).toBe(2);
  });

  it("does not roll back a saved local revision when stale server props arrive", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ revision: 2 }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const { rerender } = render(
      <StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={teacherDetail()} />
    );
    vi.useFakeTimers();

    fireEvent.change(screen.getByRole("textbox", { name: "What helped?" }), {
      target: { value: "Locally saved revision two" },
    });
    await act(async () => vi.advanceTimersByTimeAsync(750));
    expect(screen.getByText("Saved")).toBeInTheDocument();

    rerender(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={teacherDetail({
      state: "draft",
      revision: 1,
      authorName: "Anita Sharma",
      firstSubmittedAt: null,
      lastEditedAt: "2026-07-02T00:00:00Z",
      answers: [{ questionId: 91, question: "What helped?", answer: "Stale revision one" }],
    })} />);

    expect(screen.getByRole("textbox", { name: "What helped?" })).toHaveValue("Locally saved revision two");
  });

  it("keeps one autosave in flight and sends the latest queued text next", async () => {
    let finishFirst!: (response: Response) => void;
    const first = new Promise<Response>((resolve) => { finishFirst = resolve; });
    const fetchMock = vi.fn()
      .mockReturnValueOnce(first)
      .mockResolvedValueOnce(new Response(JSON.stringify({ revision: 2 }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={teacherDetail()} />);
    vi.useFakeTimers();

    const textbox = screen.getByRole("textbox", { name: "What helped?" });
    fireEvent.change(textbox, { target: { value: "First" } });
    await act(async () => vi.advanceTimersByTimeAsync(750));
    fireEvent.change(textbox, { target: { value: "Latest" } });
    await act(async () => vi.advanceTimersByTimeAsync(750));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      finishFirst(new Response(JSON.stringify({ revision: 1 }), { status: 200 }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).answers).toEqual([
      { question_id: 91, answer: "Latest" },
    ]);
  });

  it("retains local text after a failed save and retries visibly", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "Could not save Notes" }), { status: 500 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ revision: 3 }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={teacherDetail()} />);
    vi.useFakeTimers();

    const textbox = screen.getByRole("textbox", { name: "What helped?" });
    fireEvent.change(textbox, { target: { value: "Keep this text" } });
    await act(async () => vi.advanceTimersByTimeAsync(750));

    expect(screen.getByText("Could not save Notes")).toBeInTheDocument();
    expect(textbox).toHaveValue("Keep this text");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Retry" })));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Saved")).toBeInTheDocument();
  });

  it("preserves local text without retrying over a stale server revision", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ error: "Notes changed; reload the latest version", currentRevision: 3 }),
      { status: 409 }
    ));
    vi.stubGlobal("fetch", fetchMock);
    render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={teacherDetail()} />);
    vi.useFakeTimers();

    const textbox = screen.getByRole("textbox", { name: "What helped?" });
    fireEvent.change(textbox, { target: { value: "Keep this text" } });
    await act(async () => vi.advanceTimersByTimeAsync(750));

    expect(screen.getByText("Notes changed; reload the latest version")).toBeInTheDocument();
    expect(textbox).toHaveValue("Keep this text");
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });

  it("edits submitted Notes only after confirmation and never autosaves the correction", async () => {
    const detail = teacherDetail({
      state: "submitted" as const,
      revision: 3,
      authorName: "Anita Sharma",
      firstSubmittedAt: "2026-07-02T00:00:00Z",
      lastEditedAt: "2026-07-02T00:00:00Z",
      answers: [{ questionId: 91, question: "What helped?", answer: "First answer" }],
      challengeCategories: ["academic.other", "non_academic.other"],
    });
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ revision: 4 }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={detail} />);
    vi.useFakeTimers();

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit Notes" }));
    const textbox = screen.getByRole("textbox", { name: "What helped?" });
    fireEvent.change(textbox, { target: { value: "Corrected answer" } });
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(fetchMock).not.toHaveBeenCalled();

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save Changes" })));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).action).toBe("edit");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Edit Notes" }));
    fireEvent.change(screen.getByRole("textbox", { name: "What helped?" }), {
      target: { value: "Discard this second edit" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText("Corrected answer")).toBeInTheDocument();
    expect(window.confirm).toHaveBeenCalledWith("Save changes to submitted Notes?");
    expect(window.confirm).toHaveBeenCalledWith("Discard unsaved Notes changes?");
  });

  it("freezes a correction while its final write is in flight", async () => {
    const detail = teacherDetail({
      state: "submitted",
      revision: 3,
      authorName: "Anita Sharma",
      firstSubmittedAt: "2026-07-02T00:00:00Z",
      lastEditedAt: "2026-07-02T00:00:00Z",
      answers: [{ questionId: 91, question: "What helped?", answer: "First answer" }],
      challengeCategories: ["academic.other", "non_academic.other"],
    });
    let finishEdit!: (response: Response) => void;
    const editResponse = new Promise<Response>((resolve) => { finishEdit = resolve; });
    const fetchMock = vi.fn().mockReturnValue(editResponse);
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={detail} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit Notes" }));
    const textbox = screen.getByRole("textbox", { name: "What helped?" });
    fireEvent.change(textbox, { target: { value: "Stable correction" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(textbox).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
      action: "edit",
      answers: [{ question_id: 91, answer: "Stable correction" }],
    });

    await act(async () => {
      finishEdit(new Response(JSON.stringify({ revision: 4 }), { status: 200 }));
      await editResponse;
    });
    expect(await screen.findByText("Submitted Notes updated.")).toBeInTheDocument();
  });

  it("shows configured phase tabs and keeps real locked tabs disabled", () => {
    const base = teacherDetail();
    const selected = base.selectedPhase as OpenPhase;
    const detail: HolisticStudentPhaseDetail = {
      ...base,
      student: { ...base.student, grade: 12 },
      phases: [
        // Phase 4 is the Active one; Phases 2 and 3 closed when it opened.
        { phaseId: 75, number: 2, title: "Start Grade 12", locked: false, active: false, closed: true, progress: "completed", draftSaved: false, grade: 12, academicYear: "2026-2027" },
        { phaseId: 76, number: 3, title: "Study choices", locked: false, active: false, closed: true, progress: "pending", draftSaved: false, grade: 12, academicYear: "2026-2027" },
        { phaseId: 77, number: 4, title: "Staying on track", locked: false, active: true, closed: false, progress: "skipped", draftSaved: false, grade: 12, academicYear: "2026-2027" },
        { phaseId: 78, number: 5, title: "Next steps", locked: true },
      ],
      selectedPhase: {
        ...selected,
        phaseId: 75,
        number: 2,
        title: "Start Grade 12",
        grade: 12,
        progress: "completed",
      },
    };

    render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={detail} />);

    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(4);
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      "Phase 2Completed", "Phase 3Closed", "Phase 4Skipped", "Phase 5Locked",
    ]);
    const selectedTab = screen.getByRole("tab", { name: "Phase 2 - Start Grade 12 - Completed" });
    expect(selectedTab)
      .toHaveAttribute("aria-selected", "true");
    expect(selectedTab).toHaveAttribute(
      "href",
      "/holistic-mentorship/students/41/phases/75?school_code=SCH001&academic_year=2026-2027&program_id=1",
    );
    expect(tabs[0]).not.toBeDisabled();
    expect(tabs[1]).not.toBeDisabled();
    expect(tabs[2]).not.toBeDisabled();
    expect(tabs[3]).toBeDisabled();
    expect(screen.getByRole("banner")).toHaveTextContent("Asha Rao");
    expect(screen.getByRole("banner")).not.toHaveTextContent("Grade 12");
  });

  it("flushes a pending draft before controlled Phase navigation", async () => {
    const base = teacherDetail();
    const detail: HolisticStudentPhaseDetail = {
      ...base,
      phases: [
        ...base.phases,
        { phaseId: 74, number: 2, title: "Follow up", locked: false, active: false, closed: true, progress: "pending", draftSaved: false, grade: 11, academicYear: "2026-2027" },
      ],
    };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ revision: 1 }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={detail} />);

    fireEvent.change(screen.getByRole("textbox", { name: "What helped?" }), {
      target: { value: "Save before leaving" },
    });
    fireEvent.click(screen.getByRole("tab", { name: /Phase 2/ }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith(
      "/holistic-mentorship/students/41/phases/74?school_code=SCH001&academic_year=2026-2027&program_id=1"
    ));
  });

  it("flushes a pending draft before browser Back navigation", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ revision: 1 }), { status: 200 }));
    const navigation = stubBrowserNavigation();
    vi.stubGlobal("fetch", fetchMock);
    render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={teacherDetail()} />);

    fireEvent.change(screen.getByRole("textbox", { name: "What helped?" }), {
      target: { value: "Save before browser Back" },
    });
    let navigateEvent!: Event;
    await act(async () => {
      navigateEvent = dispatchTraverse(navigation, "previous-entry");
      await Promise.resolve();
    });

    expect(navigateEvent.defaultPrevented).toBe(true);
    await waitFor(() => expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(1));
    await waitFor(() => expect(navigation.traverseTo).toHaveBeenCalledWith("previous-entry"));
    await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1));
    const patchCall = fetchMock.mock.calls.find(([, init]) => init?.method === "PATCH")!;
    expect(JSON.parse(patchCall[1].body).answers).toEqual([
      { question_id: 91, answer: "Save before browser Back" },
    ]);
  });

  it("keeps a dirty submitted correction when browser Back is cancelled", async () => {
    const detail = teacherDetail({
      state: "submitted",
      revision: 3,
      authorName: "Anita Sharma",
      firstSubmittedAt: "2026-07-02T00:00:00Z",
      lastEditedAt: "2026-07-02T00:00:00Z",
      answers: [{ questionId: 91, question: "What helped?", answer: "First answer" }],
      challengeCategories: ["academic.other", "non_academic.other"],
    });
    const navigation = stubBrowserNavigation();
    vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={detail} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit Notes" }));
    const textbox = screen.getByRole("textbox", { name: "What helped?" });
    fireEvent.change(textbox, { target: { value: "Do not lose this" } });
    let navigateEvent!: Event;
    await act(async () => {
      navigateEvent = dispatchTraverse(navigation, "previous-entry");
      await Promise.resolve();
    });

    expect(navigateEvent.defaultPrevented).toBe(true);
    expect(navigation.traverseTo).not.toHaveBeenCalled();
    expect(window.confirm).toHaveBeenCalledWith("Discard unsaved Notes changes?");
    expect(textbox).toHaveValue("Do not lose this");

    await act(async () => {
      dispatchTraverse(navigation, "previous-entry");
      await Promise.resolve();
    });
    await waitFor(() => expect(navigation.traverseTo).toHaveBeenCalledWith("previous-entry"));
    await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByText("First answer")).toBeInTheDocument();
  });

  it("submits immediately without racing its debounce and updates the Phase stage", async () => {
    const base = teacherDetail();
    const selected = base.selectedPhase as OpenPhase;
    const detail: HolisticStudentPhaseDetail = {
      ...base,
      selectedPhase: {
        ...selected,
        questions: [
          { questionId: 91, text: "What helped?", position: 1 },
          { questionId: 92, text: "What happens next?", position: 2 },
        ],
      },
    };
    const submittedDetail = teacherDetail({
      state: "submitted",
      revision: 2,
      authorName: "Anita Sharma",
      firstSubmittedAt: "2026-07-03T00:00:00Z",
      lastEditedAt: "2026-07-03T00:00:00Z",
      answers: [
        { questionId: 91, question: "What helped?", answer: "A plan" },
        { questionId: 92, question: "What happens next?", answer: "Review it" },
      ],
    });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ revision: 1 }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ revision: 2 }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(submittedDetail), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={detail} />);

    fireEvent.change(screen.getByRole("textbox", { name: "What helped?" }), { target: { value: "A plan" } });
    fireEvent.change(screen.getByRole("textbox", { name: "What happens next?" }), { target: { value: "Review it" } });
    tickBothCategoryGroups();
    fireEvent.click(screen.getByRole("button", { name: "Submit Notes" }));

    await screen.findByText("Notes submitted. Phase completed.");
    await screen.findByText(/Submitted by Anita Sharma on/);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(screen.getByRole("tab", { name: /Completed/ })).toBeInTheDocument();
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it("freezes the submitted answer while the final write is in flight", async () => {
    let finishSubmit!: (response: Response) => void;
    const submitResponse = new Promise<Response>((resolve) => { finishSubmit = resolve; });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ revision: 1 }), { status: 200 }))
      .mockReturnValueOnce(submitResponse);
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={teacherDetail()} />);

    const textbox = screen.getByRole("textbox", { name: "What helped?" });
    fireEvent.change(textbox, { target: { value: "Stable final answer" } });
    tickBothCategoryGroups();
    fireEvent.click(screen.getByRole("button", { name: "Submit Notes" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(textbox).toBeDisabled();
    expect(screen.getByRole("button", { name: "Submit Notes" })).toBeDisabled();
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).answers).toEqual([
      { question_id: 91, answer: "Stable final answer" },
    ]);

    await act(async () => {
      finishSubmit(new Response(JSON.stringify({ revision: 2 }), { status: 200 }));
      await submitResponse;
    });
    expect(await screen.findByText("Notes submitted. Phase completed.")).toBeInTheDocument();
  });

  it("focuses the first missing answer before Submit", () => {
    const base = teacherDetail();
    const selected = base.selectedPhase as OpenPhase;
    render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={{
      ...base,
      selectedPhase: {
        ...selected,
        questions: [
          { questionId: 91, text: "First answer", position: 1 },
          { questionId: 92, text: "Second answer", position: 2 },
        ],
      },
    }} />);

    fireEvent.click(screen.getByRole("button", { name: "Submit Notes" }));
    const first = screen.getByRole("textbox", { name: "First answer" });
    const second = screen.getByRole("textbox", { name: "Second answer" });
    const validation = screen.getByRole("alert");
    expect(first).toHaveFocus();
    expect(first).toHaveAttribute("aria-invalid", "true");
    expect(first).toHaveAttribute("aria-describedby", validation.id);
    expect(second).toHaveAttribute("aria-invalid", "true");
    expect(second).toHaveAttribute("aria-describedby", validation.id);

    fireEvent.change(first, { target: { value: "First response" } });
    expect(screen.getByRole("alert")).toHaveTextContent("Answer every Question before submitting");
    expect(first).toHaveAttribute("aria-invalid", "false");
    expect(first).not.toHaveAttribute("aria-describedby");
    expect(second).toHaveAttribute("aria-describedby", validation.id);

    fireEvent.change(second, { target: { value: "Second response" } });
    expect(screen.queryByText("Answer every Question before submitting")).not.toBeInTheDocument();
    expect(second).toHaveAttribute("aria-invalid", "false");
    expect(second).not.toHaveAttribute("aria-describedby");
  });

  it("shows prior-author submitted Notes read-only with submitter and timestamps", () => {
    const detail = teacherDetail({
      state: "submitted",
      revision: 3,
      authorName: "Divya Rao",
      firstSubmittedAt: "2026-07-02T00:00:00Z",
      lastEditedAt: "2026-07-03T00:00:00Z",
      answers: [{ questionId: 91, question: "What helped?", answer: "Prior Mentor answer" }],
    });
    (detail.selectedPhase as OpenPhase).canEditNotes = false;

    render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={detail} />);

    expect(screen.getByText(/Submitted by Divya Rao on/)).toBeInTheDocument();
    expect(screen.getByText("Prior Mentor answer")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit Notes" })).not.toBeInTheDocument();
  });

  it("keeps a Skipped Phase editable and switches preparation panels on mobile", () => {
    const detail = teacherDetail();
    (detail.phases[0] as Extract<HolisticStudentPhaseDetail["phases"][number], { locked: false }>).progress = "skipped";
    (detail.selectedPhase as OpenPhase).progress = "skipped";

    render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={detail} />);

    expect(screen.getByRole("textbox", { name: "What helped?" })).toBeInTheDocument();
    const guidance = screen.getByRole("button", { name: "Phase Guidance" });
    fireEvent.click(guidance);
    expect(guidance).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Student Context" })).toHaveAttribute("aria-pressed", "false");
  });

  it("uses a useful error for non-JSON failures and retains the draft", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("upstream unavailable", { status: 502 })));
    render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={teacherDetail()} />);
    vi.useFakeTimers();

    const textbox = screen.getByRole("textbox", { name: "What helped?" });
    fireEvent.change(textbox, { target: { value: "Keep this answer" } });
    await act(async () => vi.advanceTimersByTimeAsync(750));

    expect(screen.getByText("Could not save Notes")).toBeInTheDocument();
    expect(textbox).toHaveValue("Keep this answer");
  });

  describe("answer character counter", () => {
    const counter = (text: string) => screen.queryByText(text);

    it("shows the counter in a draft box from 9,000 characters", () => {
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={teacherDetail()} />);
      const textbox = screen.getByRole("textbox", { name: "What helped?" });

      fireEvent.change(textbox, { target: { value: "a".repeat(8_999) } });
      expect(screen.queryByText(/\/ 10,000$/)).not.toBeInTheDocument();

      fireEvent.change(textbox, { target: { value: "a".repeat(9_000) } });
      expect(counter("9,000 / 10,000")).toBeInTheDocument();
      expect(textbox).toHaveAccessibleDescription("9,000 / 10,000");
    });

    it("shows the counter in the author's Edit of submitted Notes", () => {
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={completedTeacherDetail()} />);
      expect(screen.queryByText(/\/ 10,000$/)).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Edit Notes" }));
      const textbox = screen.getByRole("textbox", { name: "What helped?" });
      fireEvent.change(textbox, { target: { value: "a".repeat(8_999) } });
      expect(screen.queryByText(/\/ 10,000$/)).not.toBeInTheDocument();

      fireEvent.change(textbox, { target: { value: "a".repeat(10_001) } });
      expect(counter("10,001 / 10,000")).toBeInTheDocument();
      expect(textbox).toHaveAccessibleDescription("10,001 / 10,000");
    });

    it("shows the counter in each Add Follow-up Note box beside the existing too-long message", () => {
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={completedTeacherDetail()} />);
      fireEvent.click(screen.getByRole("button", { name: "Add notes" }));
      const dialog = screen.getByRole("dialog", { name: "Add follow-up notes" });
      const [challenges, solutions, actionPlan] = within(dialog).getAllByRole("textbox");

      fireEvent.change(challenges, { target: { value: "a".repeat(8_999) } });
      fireEvent.change(solutions, { target: { value: "a".repeat(9_000) } });
      fireEvent.change(actionPlan, { target: { value: "a".repeat(10_001) } });

      expect(within(dialog).queryByText("8,999 / 10,000")).not.toBeInTheDocument();
      expect(challenges).not.toHaveAccessibleDescription();
      expect(within(dialog).getByText("9,000 / 10,000")).toBeInTheDocument();
      expect(solutions).toHaveAccessibleDescription("9,000 / 10,000");
      expect(within(dialog).getByText("10,001 / 10,000")).toBeInTheDocument();
      expect(actionPlan).toHaveAccessibleDescription(
        "Keep this answer to 10,000 characters or fewer 10,001 / 10,000");
      expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();
    });

    const longSubmittedNotes = (authorName: string): NonNullable<OpenPhase["notes"]> => ({
      state: "submitted",
      revision: 3,
      authorName,
      firstSubmittedAt: "2026-07-02T00:00:00Z",
      lastEditedAt: "2026-07-02T00:00:00Z",
      answers: [{ questionId: 91, question: "What helped?", answer: "a".repeat(9_500) }],
    });
    const longFollowUp: OpenPhase["followUpNotes"] = [{
      id: 503, submittedAt: "2026-08-02T09:30:00Z", authorName: "Nila Sen",
      answers: [{ key: "solutions", answer: "b".repeat(9_500) }],
    }];
    const mentorSubmitted = (canEditNotes: boolean) => {
      const detail = completedTeacherDetail(longFollowUp);
      Object.assign(detail.selectedPhase, { notes: longSubmittedNotes("Anita Sharma"), canEditNotes });
      return detail;
    };

    it.each([
      ["an Admin read-only workspace", adminDetail({
        progress: "completed", notes: longSubmittedNotes("Divya Menon"), followUpNotes: longFollowUp,
      })],
      ["the Mentor's submitted Notes before Edit", mentorSubmitted(true)],
      ["another author's submitted Notes", mentorSubmitted(false)],
    ])("shows no counter on long answers in %s", (_view, detail) => {
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={detail} />);

      expect(screen.getByText("a".repeat(9_500))).toBeInTheDocument();
      expect(screen.getByText("b".repeat(9_500))).toBeInTheDocument();
      expect(screen.queryByText(/\/ 10,000$/)).not.toBeInTheDocument();
    });
  });

  describe("Challenge Categories", () => {
    const okResponse = (revision: number) => new Response(JSON.stringify({ revision }), { status: 200 });
    const submittedNotes = (challengeCategories: string[]): OpenPhase["notes"] => ({
      state: "submitted",
      revision: 3,
      authorName: "Anita Sharma",
      firstSubmittedAt: "2026-07-02T00:00:00Z",
      lastEditedAt: "2026-07-02T00:00:00Z",
      answers: [{ questionId: 91, question: "What helped?", answer: "A plan" }],
      challengeCategories: challengeCategories as NonNullable<OpenPhase["notes"]>["challengeCategories"],
    });

    it("places each group directly above its matching Question", () => {
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={prodWordingDetail()} />);

      const academicQuestion = screen.getByRole("textbox", { name: /Describe the academic challenges/ });
      const nonAcademicQuestion = screen.getByRole("textbox", { name: /Describe any non-academic challenges/ });
      const lastQuestion = screen.getByRole("textbox", { name: "What will you try next?" });
      expect(follows(categoryGroup("Academic"), academicQuestion)).toBe(true);
      expect(follows(academicQuestion, categoryGroup("Non-academic"))).toBe(true);
      expect(follows(categoryGroup("Non-academic"), nonAcademicQuestion)).toBe(true);
      expect(follows(nonAcademicQuestion, lastQuestion)).toBe(true);
      const controls = screen.getAllByRole("group").concat(screen.getAllByRole("textbox"))
        .sort((a, b) => (follows(a, b) ? -1 : 1));
      expect(controls.indexOf(categoryGroup("Academic"))).toBe(controls.indexOf(academicQuestion) - 1);
      expect(controls.indexOf(categoryGroup("Non-academic"))).toBe(controls.indexOf(nonAcademicQuestion) - 1);
      expect(screen.queryByRole("heading", { name: "Challenge Categories" })).not.toBeInTheDocument();
      expect(within(categoryGroup("Academic")).getAllByRole("checkbox").map((box) => box.closest("label")?.textContent))
        .toEqual([
          "Subject/concept issues", "Backlogs, revision & workload", "Exam/Test related issues",
          "Test performance & preparation", "Other", "No major issue reported",
        ]);
      expect(within(categoryGroup("Non-academic")).getAllByRole("checkbox")).toHaveLength(10);
    });

    it("shows unmatched groups in a trailing Challenge Categories block after the last Question", () => {
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={teacherDetail()} />);

      const heading = screen.getByRole("heading", { name: "Challenge Categories" });
      expect(follows(screen.getByRole("textbox", { name: "What helped?" }), heading)).toBe(true);
      expect(follows(heading, categoryGroup("Academic"))).toBe(true);
      expect(follows(categoryGroup("Academic"), categoryGroup("Non-academic"))).toBe(true);
    });

    it("keeps No major issue reported exclusive within each group", () => {
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={prodWordingDetail()} />);

      fireEvent.click(categoryBox("Academic", "Subject/concept issues"));
      fireEvent.click(categoryBox("Non-academic", "Financial challenges"));
      fireEvent.click(categoryBox("Academic", "No major issue reported"));
      expect(categoryBox("Academic", "Subject/concept issues")).not.toBeChecked();
      expect(categoryBox("Academic", "No major issue reported")).toBeChecked();
      expect(categoryBox("Non-academic", "Financial challenges")).toBeChecked();

      fireEvent.click(categoryBox("Non-academic", "No major issue reported"));
      expect(categoryBox("Non-academic", "Financial challenges")).not.toBeChecked();
      fireEvent.click(categoryBox("Non-academic", "Career uncertainty"));
      expect(categoryBox("Non-academic", "No major issue reported")).not.toBeChecked();
      expect(categoryBox("Non-academic", "Career uncertainty")).toBeChecked();
      expect(categoryBox("Academic", "No major issue reported")).toBeChecked();
    });

    it("autosaves a Categories-only draft with the answers", async () => {
      const fetchMock = vi.fn().mockResolvedValue(okResponse(1));
      vi.stubGlobal("fetch", fetchMock);
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={prodWordingDetail()} />);
      vi.useFakeTimers();

      fireEvent.click(categoryBox("Non-academic", "Financial challenges"));
      fireEvent.click(categoryBox("Academic", "Other"));
      await act(async () => vi.advanceTimersByTimeAsync(750));

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
        action: "draft",
        answers: [
          { question_id: 91, answer: "" },
          { question_id: 92, answer: "" },
          { question_id: 93, answer: "" },
        ],
        challenge_categories: ["academic.other", "non_academic.financial"],
      });
      expect(screen.getByText("Saved")).toBeInTheDocument();
    });

    it("sends the current Categories with every answer autosave", async () => {
      const fetchMock = vi.fn().mockResolvedValue(okResponse(1));
      vi.stubGlobal("fetch", fetchMock);
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={teacherDetail()} />);
      vi.useFakeTimers();

      fireEvent.change(screen.getByRole("textbox", { name: "What helped?" }), { target: { value: "A plan" } });
      await act(async () => vi.advanceTimersByTimeAsync(750));

      expect(JSON.parse(fetchMock.mock.calls[0][1].body).challenge_categories).toEqual([]);
    });

    it("restores saved draft Categories after the page reloads", () => {
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={prodWordingDetail({
        state: "draft", revision: 2, authorName: null, firstSubmittedAt: null,
        lastEditedAt: "2026-07-02T00:00:00Z", answers: [],
        challengeCategories: ["academic.backlogs_workload", "non_academic.wellness"],
      })} />);

      expect(categoryBox("Academic", "Backlogs, revision & workload")).toBeChecked();
      expect(categoryBox("Non-academic", "Wellness (health, sleep etc.)")).toBeChecked();
      expect(categoryBox("Academic", "Other")).not.toBeChecked();
    });

    it("blocks Submit with a message naming the empty group, then submits both groups", async () => {
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(okResponse(1))
        .mockResolvedValueOnce(okResponse(2))
        .mockResolvedValue(new Response("{}", { status: 404 }));
      vi.stubGlobal("fetch", fetchMock);
      vi.spyOn(window, "confirm").mockReturnValue(true);
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={teacherDetail()} />);

      fireEvent.change(screen.getByRole("textbox", { name: "What helped?" }), { target: { value: "A plan" } });
      fireEvent.click(categoryBox("Academic", "Exam/Test related issues"));
      fireEvent.click(screen.getByRole("button", { name: "Submit Notes" }));

      const message = screen.getByText("Choose at least one Non-academic Challenge Category");
      expect(categoryGroup("Non-academic")).toHaveAttribute("aria-invalid", "true");
      expect(categoryGroup("Non-academic")).toHaveAttribute("aria-describedby", message.id);
      expect(categoryGroup("Academic")).not.toHaveAttribute("aria-describedby");
      expect(within(categoryGroup("Non-academic")).getAllByRole("checkbox")[0]).toHaveFocus();
      expect(fetchMock).not.toHaveBeenCalled();

      fireEvent.click(categoryBox("Non-academic", "Adjustment difficulties"));
      expect(screen.queryByText("Choose at least one Non-academic Challenge Category")).not.toBeInTheDocument();
      expect(categoryGroup("Non-academic")).not.toHaveAttribute("aria-invalid", "true");
      fireEvent.click(screen.getByRole("button", { name: "Submit Notes" }));

      await screen.findByText("Notes submitted. Phase completed.");
      expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({
        action: "submit",
        challenge_categories: ["academic.exam_related", "non_academic.adjustment"],
      });
      const section = screen.getByRole("region", { name: "Challenge Categories" });
      expect(within(section).getByRole("list", { name: "Academic" })).toHaveTextContent("Exam/Test related issues");
      expect(within(section).getByRole("list", { name: "Non-academic" })).toHaveTextContent("Adjustment difficulties");
    });

    it("names both groups when neither has a Category", () => {
      vi.stubGlobal("fetch", vi.fn());
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={teacherDetail()} />);

      fireEvent.change(screen.getByRole("textbox", { name: "What helped?" }), { target: { value: "A plan" } });
      fireEvent.click(screen.getByRole("button", { name: "Submit Notes" }));

      const message = screen.getByText("Choose at least one Academic and one Non-academic Challenge Category");
      expect(categoryGroup("Academic")).toHaveAttribute("aria-describedby", message.id);
      expect(categoryGroup("Non-academic")).toHaveAttribute("aria-describedby", message.id);
    });

    it("shows the server's Category message when Submit reaches it", async () => {
      vi.stubGlobal("fetch", vi.fn()
        .mockResolvedValueOnce(okResponse(1))
        .mockResolvedValueOnce(new Response(JSON.stringify({
          error: "Choose at least one Academic and one Non-academic Challenge Category",
        }), { status: 422 })));
      vi.spyOn(window, "confirm").mockReturnValue(true);
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={teacherDetail()} />);

      fireEvent.change(screen.getByRole("textbox", { name: "What helped?" }), { target: { value: "A plan" } });
      tickBothCategoryGroups();
      fireEvent.click(screen.getByRole("button", { name: "Submit Notes" }));

      expect(await screen.findByText("Choose at least one Academic and one Non-academic Challenge Category"))
        .toBeInTheDocument();
    });

    it("lists submitted Categories by group on the Mentor's submitted view", () => {
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={teacherDetail(
        submittedNotes(["academic.subject_concept", "academic.other", "non_academic.no_major_issue"])
      )} />);

      const section = screen.getByRole("region", { name: "Challenge Categories" });
      expect(within(within(section).getByRole("list", { name: "Academic" })).getAllByRole("listitem")
        .map((item) => item.textContent)).toEqual(["Subject/concept issues", "Other"]);
      expect(within(within(section).getByRole("list", { name: "Non-academic" })).getAllByRole("listitem")
        .map((item) => item.textContent)).toEqual(["No major issue reported"]);
      expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    });

    it("shows Categories not recorded for a submitted Note without Category rows", () => {
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
        detail={teacherDetail(submittedNotes([]))} />);

      const section = screen.getByRole("region", { name: "Challenge Categories" });
      expect(section).toHaveTextContent("Categories not recorded");
      expect(within(section).queryByRole("list")).not.toBeInTheDocument();
    });

    it("requires both groups before saving an edit to a pre-release submitted Note", async () => {
      const fetchMock = vi.fn().mockResolvedValue(okResponse(4));
      vi.stubGlobal("fetch", fetchMock);
      vi.spyOn(window, "confirm").mockReturnValue(true);
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
        detail={teacherDetail(submittedNotes([]))} />);

      fireEvent.click(screen.getByRole("button", { name: "Edit Notes" }));
      fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
      expect(screen.getByText("Choose at least one Academic and one Non-academic Challenge Category"))
        .toBeInTheDocument();
      fireEvent.click(categoryBox("Academic", "Backlogs, revision & workload"));
      fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
      expect(screen.getByText("Choose at least one Non-academic Challenge Category")).toBeInTheDocument();
      expect(fetchMock).not.toHaveBeenCalled();

      fireEvent.click(categoryBox("Non-academic", "Career uncertainty"));
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save Changes" })));

      expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
        action: "edit",
        challenge_categories: ["academic.backlogs_workload", "non_academic.career_uncertainty"],
      });
      expect(await screen.findByText("Submitted Notes updated.")).toBeInTheDocument();
      expect(within(screen.getByRole("region", { name: "Challenge Categories" }))
        .getByRole("list", { name: "Non-academic" })).toHaveTextContent("Career uncertainty");
    });
  });

  describe("Challenge Categories on read-only surfaces", () => {
    type Codes = NonNullable<OpenPhase["notes"]>["challengeCategories"];
    const listLabels = (section: HTMLElement, group: "Academic" | "Non-academic") =>
      within(within(section).getByRole("list", { name: group })).getAllByRole("listitem")
        .map((item) => item.textContent);
    const adminSubmittedNotes = (challengeCategories: string[]): OpenPhase["notes"] => ({
      state: "submitted",
      revision: 3,
      authorName: "Divya Menon",
      firstSubmittedAt: "2026-07-14T09:48:00Z",
      lastEditedAt: "2026-07-14T09:48:00Z",
      answers: [{ questionId: 91, question: "Which decision is the student working through?", answer: "Comparing pathways" }],
      challengeCategories: challengeCategories as Codes,
    });
    const notesContext = (challengeCategories: string[]): OpenPhase["context"] => ({
      label: "From Phase 5 - Reconnecting",
      items: [{ label: "What changed?", content: "More settled" }],
      lastUpdatedAt: "2026-07-13T00:00:00Z",
      challengeCategories: challengeCategories as Codes,
    });
    const mentorDetail = (context: OpenPhase["context"]) => {
      const detail = teacherDetail();
      Object.assign(detail.selectedPhase, { context });
      return detail;
    };

    it.each(["holistic_mentorship_admin", "program_manager"])(
      "lists submitted Notes' Categories by group in the read-only view for %s",
      (viewerRole) => {
        render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" viewerRole={viewerRole}
          detail={adminDetail({
            notes: adminSubmittedNotes(["non_academic.financial", "academic.test_preparation", "non_academic.wellness"]),
          })} />);

        const section = screen.getByRole("region", { name: "Challenge Categories" });
        expect(listLabels(section, "Academic")).toEqual(["Test performance & preparation"]);
        expect(listLabels(section, "Non-academic")).toEqual(["Wellness (health, sleep etc.)", "Financial challenges"]);
        expect(follows(screen.getByText("Comparing pathways"), section)).toBe(true);
      },
    );

    it("shows Categories not recorded for a pre-release submitted Note in the read-only view", () => {
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
        detail={adminDetail({ notes: adminSubmittedNotes([]) })} />);

      const section = screen.getByRole("region", { name: "Challenge Categories" });
      expect(section).toHaveTextContent("Categories not recorded");
      expect(within(section).queryByRole("list")).not.toBeInTheDocument();
    });

    it("shows no Categories while the read-only view is Pending", () => {
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={adminDetail()} />);

      expect(screen.queryByRole("region", { name: "Challenge Categories" })).not.toBeInTheDocument();
    });

    it("shows the earlier Notes' Categories in the Mentor's Student Context", () => {
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
        detail={mentorDetail(notesContext(["academic.backlogs_workload", "non_academic.no_major_issue"]))} />);

      const context = screen.getByRole("region", { name: "Student Context" });
      const section = within(context).getByRole("region", { name: "Challenge Categories" });
      expect(listLabels(section, "Academic")).toEqual(["Backlogs, revision & workload"]);
      expect(listLabels(section, "Non-academic")).toEqual(["No major issue reported"]);
      expect(follows(within(context).getByText("More settled"), section)).toBe(true);
    });

    it("shows Categories not recorded when the Mentor's context Notes have no Category rows", () => {
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
        detail={mentorDetail(notesContext([]))} />);

      const context = screen.getByRole("region", { name: "Student Context" });
      expect(within(context).getByRole("region", { name: "Challenge Categories" }))
        .toHaveTextContent("Categories not recorded");
    });

    it("shows the earlier Notes' Categories in the read-only Student Context", () => {
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" viewerRole="program_manager"
        detail={adminDetail({ context: notesContext(["academic.exam_related"]) })} />);

      const section = screen.getByRole("region", { name: "Challenge Categories" });
      expect(listLabels(section, "Academic")).toEqual(["Exam/Test related issues"]);
      expect(listLabels(section, "Non-academic")).toEqual(["None"]);
      expect(follows(screen.getByText("More settled"), section)).toBe(true);
    });

    it.each([
      ["Student Profile", { label: "Student Profile" as const, items: [{ label: "Journey", content: "Summary" }] }],
      ["Historical notes", { label: "Historical notes" as const, items: [{ label: "What worked?", content: "Peer study" }] }],
    ])("shows no Categories section on a %s context", (_source, context) => {
      const { unmount } = render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
        detail={mentorDetail(context)} />);
      expect(within(screen.getByRole("region", { name: "Student Context" })).getByText(context.items[0].content))
        .toBeInTheDocument();
      expect(screen.queryByRole("region", { name: "Challenge Categories" })).not.toBeInTheDocument();
      unmount();

      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" canRegenerateProfile={false}
        detail={adminDetail({ context })} />);
      expect(screen.getByText(context.items[0].content)).toBeInTheDocument();
      expect(screen.queryByRole("region", { name: "Challenge Categories" })).not.toBeInTheDocument();
    });
  });

  describe("Closed Phases (#536)", () => {
    const submittedNotes = {
      state: "submitted" as const, revision: 2, authorName: "Nila Sen",
      firstSubmittedAt: "2026-07-05T00:00:00Z", lastEditedAt: "2026-07-06T00:00:00Z",
      answers: [{ questionId: 91, question: "What helped?", answer: "A weekly plan" }],
      challengeCategories: [],
    };

    // The Mentor is on Phase 1, which closed when Phase 2 opened for the Grade.
    function closedTeacherDetail(notes: OpenPhase["notes"], progress: "completed" | "pending" | "skipped") {
      const detail = teacherDetail(notes);
      const firstPhase = detail.phases[0] as Extract<HolisticStudentPhaseDetail["phases"][number], { locked: false; archived?: false }>;
      const closedPhase = { ...firstPhase, active: false, closed: true, progress, draftSaved: notes?.state === "draft" };
      detail.phases = [
        closedPhase,
        { phaseId: 74, number: 2, title: "Follow up", locked: false, active: true, closed: false, progress: "pending", draftSaved: false, grade: 11, academicYear: "2026-2027" },
      ];
      Object.assign(detail.selectedPhase, closedPhase, { canEditNotes: false });
      return detail;
    }

    it("shows submitted Notes read-only with a closed notice and no way to edit or add", () => {
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
        detail={closedTeacherDetail(submittedNotes, "completed")} />);

      expect(screen.getByRole("note")).toHaveTextContent(
        "This Phase is closed. You can read its Notes. Notes can be added or changed only in Phase 2."
      );
      expect(screen.getByText("A weekly plan")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Edit Notes" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Submit Notes/ })).not.toBeInTheDocument();
      expect(screen.queryByRole("textbox")).not.toBeInTheDocument();

      const addFollowUp = within(screen.getByRole("region", { name: "Follow-up Notes" }))
        .getByRole("button", { name: "Add notes" });
      expect(addFollowUp).toBeDisabled();
      expect(addFollowUp).toHaveAccessibleDescription("This Phase is closed");
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("keeps a completed Closed Phase labelled Completed and the other Phase Open", () => {
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
        detail={closedTeacherDetail(submittedNotes, "completed")} />);

      expect(screen.getAllByRole("tab").map((tab) => tab.textContent))
        .toEqual(["Phase 1Completed", "Phase 2Open"]);
    });

    it.each(["pending", "skipped"] as const)(
      "labels a Closed Phase left %s as Closed and offers no Notes form",
      (progress) => {
        render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
          detail={closedTeacherDetail(null, progress)} />);

        expect(screen.getByRole("tab", { name: "Phase 1 - Belonging - Closed" })).toBeInTheDocument();
        expect(screen.getByRole("note")).toHaveTextContent("This Phase is closed.");
        expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /Submit Notes/ })).not.toBeInTheDocument();
        expect(screen.getByText("Not submitted")).toBeInTheDocument();
      }
    );

    it("shows the author their unsubmitted draft read-only, without autosaving", async () => {
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
        detail={closedTeacherDetail({ ...submittedNotes, state: "draft", firstSubmittedAt: null }, "pending")} />);

      expect(screen.getByText("A weekly plan")).toBeInTheDocument();
      // Not "Draft saved": it reads as reassurance, and this draft can never be submitted.
      expect(screen.getByText(/^Draft, not submitted before this Phase closed \| Last edited/)).toBeInTheDocument();
      expect(screen.queryByText(/Draft saved/)).not.toBeInTheDocument();
      expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Submit Notes/ })).not.toBeInTheDocument();
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("leaves out the Phase to use when the Grade has no Active Phase this year", () => {
      const detail = closedTeacherDetail(submittedNotes, "completed");
      detail.phases = [detail.phases[0]];
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={detail} />);

      expect(screen.getByRole("note")).toHaveTextContent(
        "This Phase is closed. You can read its Notes, but they can no longer be added or changed."
      );
    });

    describe("when the Phase closes while the Mentor has the form open", () => {
      const refusal = () => new Response(JSON.stringify({ error: HOLISTIC_PHASE_CLOSED_ERROR }), { status: 422 });

      async function typeAndAutosave(fetchMock: ReturnType<typeof vi.fn>) {
        vi.stubGlobal("fetch", fetchMock);
        render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={teacherDetail()} />);
        vi.useFakeTimers();
        fireEvent.change(screen.getByRole("textbox", { name: "What helped?" }), {
          target: { value: "Typed after the Phase closed" },
        });
        await act(async () => vi.advanceTimersByTimeAsync(750));
      }

      afterEach(() => vi.useRealTimers());

      it("says so, keeps what was typed readable, and stops offering to save", async () => {
        const fetchMock = vi.fn().mockImplementation(async () => refusal());
        await typeAndAutosave(fetchMock);

        expect(screen.getByRole("alert")).toHaveTextContent(
          "This Phase was closed while you were writing. Nothing more can be saved or submitted here. Copy anything you need from below, then open the current Phase."
        );
        // The page data is refreshed once, so the tabs and Follow-up section catch up.
        expect(mockRefresh).toHaveBeenCalledTimes(1);
        // The text is still on screen, read-only, so it can be copied.
        expect(screen.getByText("Typed after the Phase closed")).toBeInTheDocument();
        expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /Submit Notes/ })).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /Edit Notes/ })).not.toBeInTheDocument();
      });

      it("does not try to save again", async () => {
        const fetchMock = vi.fn().mockImplementation(async () => refusal());
        await typeAndAutosave(fetchMock);
        const saves = () => fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH").length;
        expect(saves()).toBe(1);

        await act(async () => vi.advanceTimersByTimeAsync(5_000));

        expect(saves()).toBe(1);
        expect(mockRefresh).toHaveBeenCalledTimes(1);
      });

      it("keeps the typed text when the refreshed page also brings a changed Phase definition", async () => {
        vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => refusal()));
        const view = render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={teacherDetail()} />);
        vi.useFakeTimers();
        fireEvent.change(screen.getByRole("textbox", { name: "What helped?" }), {
          target: { value: "Typed after the Phase closed" },
        });
        await act(async () => vi.advanceTimersByTimeAsync(750));
        expect(screen.getByRole("alert")).toHaveTextContent("This Phase was closed while you were writing.");

        // What the automatic refresh brings back: the Phase is Closed, and an Admin
        // had also reworded its Question (a new Phase revision) before it closed.
        const refreshed = teacherDetail();
        Object.assign(refreshed.phases[0], { active: false, closed: true });
        Object.assign(refreshed.selectedPhase, {
          active: false, closed: true, canEditNotes: false, revision: 6,
          questions: [{ questionId: 91, text: "What helped the most?", position: 1 }],
        });
        view.rerender(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={refreshed} />);

        // The editor is not rebuilt from the new revision: the text and the alert stay,
        // under the Question the Mentor was answering.
        expect(screen.getByRole("alert")).toHaveTextContent("This Phase was closed while you were writing.");
        expect(screen.getByText("Typed after the Phase closed")).toBeInTheDocument();
        expect(screen.getByText("What helped?")).toBeInTheDocument();
        expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
      });

      const categories = ["academic.exam_related" as const, "non_academic.time_management" as const];

      it("treats a refused Submit of an already saved draft the same way, without claiming changes were lost", async () => {
        const fetchMock = vi.fn().mockImplementation(async () => refusal());
        vi.stubGlobal("fetch", fetchMock);
        vi.spyOn(window, "confirm").mockReturnValue(true);
        render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={teacherDetail({
          ...submittedNotes, state: "draft", firstSubmittedAt: null, challengeCategories: categories,
        })} />);

        fireEvent.click(screen.getByRole("button", { name: /Submit Notes/ }));

        const alert = await screen.findByRole("alert");
        expect(alert).toHaveTextContent("This Phase was closed while you were writing. Nothing more can be saved or submitted here.");
        expect(alert).not.toHaveTextContent("not saved");
        // Only the Submit was sent: the draft itself was already saved.
        expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(1);
        expect(screen.getByText("A weekly plan")).toBeInTheDocument();
        expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /Submit Notes/ })).not.toBeInTheDocument();
      });

      it("does not show a refused correction as the submitted Notes", async () => {
        const fetchMock = vi.fn().mockImplementation(async () => refusal());
        vi.stubGlobal("fetch", fetchMock);
        vi.spyOn(window, "confirm").mockReturnValue(true);
        render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={teacherDetail({
          ...submittedNotes, challengeCategories: categories,
        })} />);
        expect(screen.getByText(/Submitted by Nila Sen on/)).toBeInTheDocument();
        const notesPanel = screen.getByRole("region", { name: "Post-Session Notes" });
        expect(within(notesPanel).getByText("Completed")).toBeInTheDocument();

        fireEvent.click(screen.getByRole("button", { name: /Edit Notes/ }));
        fireEvent.change(screen.getByRole("textbox", { name: "What helped?" }), { target: { value: "A correction typed too late" } });
        fireEvent.click(screen.getByRole("button", { name: /Save Changes/ }));

        expect(await screen.findByRole("alert")).toHaveTextContent("This Phase was closed while you were writing.");
        expect(screen.getByText("A correction typed too late")).toBeInTheDocument();
        // No Completed badge, "Submitted by" line or Edit button vouches for text the server never took.
        expect(within(notesPanel).queryByText("Completed")).not.toBeInTheDocument();
        expect(screen.queryByText(/Submitted by/)).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /Edit Notes/ })).not.toBeInTheDocument();
        expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
      });

      it("lets the Mentor leave without another save or a leave-page prompt", async () => {
        const fetchMock = vi.fn().mockImplementation(async () => refusal());
        await typeAndAutosave(fetchMock);
        const saves = () => fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH").length;

        const leaving = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(leaving);

        expect(leaving.defaultPrevented).toBe(false);
        expect(saves()).toBe(1);
      });

      it("still guards an unsaved draft when the save failed for another reason", async () => {
        const fetchMock = vi.fn().mockImplementation(async () =>
          new Response(JSON.stringify({ error: "Could not save Notes" }), { status: 500 }));
        await typeAndAutosave(fetchMock);

        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
        expect(screen.getByRole("textbox", { name: "What helped?" })).toHaveValue("Typed after the Phase closed");
        expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
        const leaving = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(leaving);
        expect(leaving.defaultPrevented).toBe(true);
      });
    });

    it("does not show the closed notice on the Active Phase", () => {
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={teacherDetail()} />);

      expect(screen.queryByRole("note")).not.toBeInTheDocument();
      expect(screen.getByRole("textbox", { name: "What helped?" })).toBeInTheDocument();
    });

    it("tells an Admin that a Closed Phase's submitted Notes are final", () => {
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={adminDetail({
        active: false, closed: true, progress: "completed",
        notes: { ...submittedNotes, answers: [{ questionId: 91, question: "Which decision is the student working through?", answer: "A weekly plan" }] },
      })} />);

      expect(screen.getByText("Closed Phase - Completed")).toBeInTheDocument();
      expect(screen.getByText("Notes in a Closed Phase cannot be changed, by the Mentor or anyone else."))
        .toBeInTheDocument();
      expect(screen.queryByText("Read-only for Admins")).not.toBeInTheDocument();
    });

    it("tells an Admin when a Phase closed without Notes", () => {
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
        detail={adminDetail({ active: false, closed: true, progress: "pending" })} />);

      expect(screen.getByText("Closed Phase - Pending")).toBeInTheDocument();
      expect(screen.getByText("Closed without Notes")).toBeInTheDocument();
      expect(screen.getByText("This Phase closed before the Mentor submitted Notes. Notes can no longer be added to it."))
        .toBeInTheDocument();
    });
  });

  describe("Follow-up Notes", () => {
    afterEach(() => vi.restoreAllMocks());

    function followUpSection() {
      return screen.getByRole("region", { name: "Follow-up Notes" });
    }

    it("lists Follow-up Notes below Post-Session Notes in the Mentor workspace", () => {
      const detail = teacherDetail();
      (detail.selectedPhase as OpenPhase).followUpNotes = followUpNotes;

      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={detail} />);

      const section = followUpSection();
      const cards = section.querySelectorAll("article");
      expect(cards).toHaveLength(2);
      expect(cards[0]).toHaveTextContent("Nila Sen");
      expect(cards[0]).toHaveTextContent("2 Aug 2026, 3:00 pm");
      expect(cards[1]).toHaveTextContent("former.mentor@example.com");
      const notesHeading = screen.getByRole("heading", { name: "Post-Session Notes" });
      expect(notesHeading.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it("lists Follow-up Notes below the read-only Post-Session Notes panel", () => {
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
        detail={adminDetail({ followUpNotes })} />);

      const section = followUpSection();
      expect(section.querySelectorAll("article")).toHaveLength(2);
      expect(section).toHaveTextContent("Exam stress");
      const notesHeading = screen.getByRole("heading", { name: "Post-Session Notes" });
      expect(notesHeading.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it.each([
      ["Mentor", teacherDetail()],
      ["read-only", adminDetail()],
    ])("shows the empty state in the %s workspace", (_viewer, detail) => {
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={detail} />);

      expect(followUpSection()).toHaveTextContent("No follow-up notes yet");
    });

    it("shows only answered questions in fixed order with multi-line answers preserved", () => {
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
        detail={adminDetail({ followUpNotes: [followUpNotes[0]] })} />);

      const card = followUpSection().querySelector("article")!;
      const questions = Array.from(card.querySelectorAll("h4")).map((heading) => heading.textContent);
      expect(questions).toEqual([
        "What solutions did you suggest?",
        "Was the student able to follow the action plan shared previously?",
      ]);
      expect(card).not.toHaveTextContent("What challenges did the student talk about?");
      const answer = screen.getByText((_, element) =>
        element?.textContent === "Yes, mostly.\nMissed Sunday revision." && element.tagName === "BLOCKQUOTE"
      );
      expect(answer).toHaveClass("whitespace-pre-wrap");
    });

    it.each([
      ["pending", { progress: "pending", draftSaved: false }],
      ["in progress", { progress: "pending", draftSaved: true }],
      ["skipped", { progress: "skipped", draftSaved: false }],
    ] as const)(
      "disables Add notes with a hint while the Phase is %s",
      (_state, progress) => {
        const detail = teacherDetail();
        Object.assign(detail.selectedPhase, progress);

        render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={detail} />);

        const button = within(followUpSection()).getByRole("button", { name: "Add notes" });
        expect(button).toBeDisabled();
        expect(button).toHaveAccessibleDescription("Submit Post-Session Notes first");
      }
    );

    it("enables Add notes once the Phase is completed", () => {
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={completedTeacherDetail()} />);

      const button = within(followUpSection()).getByRole("button", { name: "Add notes" });
      expect(button).toBeEnabled();
      expect(followUpSection()).not.toHaveTextContent("Submit Post-Session Notes first");
    });

    it("enables Add notes after Post-Session Notes are submitted in-page", async () => {
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ revision: 1 }), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ revision: 2 }), { status: 200 }))
        .mockResolvedValueOnce(new Response("{}", { status: 500 }));
      vi.stubGlobal("fetch", fetchMock);
      vi.spyOn(window, "confirm").mockReturnValue(true);
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={teacherDetail()} />);
      expect(within(followUpSection()).getByRole("button", { name: "Add notes" })).toBeDisabled();

      fireEvent.change(screen.getByRole("textbox", { name: "What helped?" }), { target: { value: "A plan" } });
      tickBothCategoryGroups();
      fireEvent.click(screen.getByRole("button", { name: "Submit Notes" }));

      await screen.findByText("Notes submitted. Phase completed.");
      expect(within(followUpSection()).getByRole("button", { name: "Add notes" })).toBeEnabled();
    });

    function openAddNotes() {
      fireEvent.click(within(followUpSection()).getByRole("button", { name: "Add notes" }));
      return screen.getByRole("dialog", { name: "Add follow-up notes" });
    }

    it("opens a modal with the three Follow-up questions and the immutability notice", () => {
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={completedTeacherDetail()} />);

      const dialog = openAddNotes();

      expect(dialog).toHaveAttribute("aria-modal", "true");
      expect(within(dialog).getAllByRole("textbox").map((box) => (box as HTMLTextAreaElement).labels?.[0]?.textContent))
        .toEqual([
          "What challenges did the student talk about?",
          "What solutions did you suggest?",
          "Was the student able to follow the action plan shared previously?",
        ]);
      expect(dialog).toHaveTextContent("Follow-up notes can't be edited after saving.");
      expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeEnabled();
      expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();
    });

    it("tells the Mentor when the Phase closed while a Follow-up Note was being written, and keeps the text", async () => {
      const fetchMock = vi.fn().mockResolvedValue(new Response(
        JSON.stringify({ error: HOLISTIC_PHASE_CLOSED_ERROR }), { status: 422 }));
      vi.stubGlobal("fetch", fetchMock);
      const view = render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" programId={2}
        detail={completedTeacherDetail(followUpNotes)} />);

      const dialog = openAddNotes();
      const solutions = within(dialog).getByRole("textbox", { name: "What solutions did you suggest?" });
      fireEvent.change(solutions, { target: { value: "Typed as the Phase closed" } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

      expect(await within(dialog).findByRole("alert")).toHaveTextContent(
        "This Phase was closed while you were writing. This follow-up note was not saved. Copy anything you need, then close this window."
      );
      // Still open with the text, read-only; Save is off; the page behind it is refreshed.
      expect(solutions).toHaveValue("Typed as the Phase closed");
      expect(solutions).toHaveAttribute("readonly");
      expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(mockRefresh).toHaveBeenCalledTimes(1);

      // What that refresh brings back: the Phase is now Closed. The pop-up and its text survive it.
      const refreshed = completedTeacherDetail(followUpNotes);
      Object.assign(refreshed.phases[0], { active: false, closed: true });
      Object.assign(refreshed.selectedPhase, { active: false, closed: true, canEditNotes: false });
      view.rerender(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" programId={2} detail={refreshed} />);
      expect(screen.getByRole("button", { name: "Add notes" })).toBeDisabled();
      expect(within(screen.getByRole("dialog")).getByRole("textbox", { name: "What solutions did you suggest?" }))
        .toHaveValue("Typed as the Phase closed");
    });

    it("saves a Follow-up Note, closes the modal, and refreshes the server data", async () => {
      const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: 503 }), { status: 201 }));
      vi.stubGlobal("fetch", fetchMock);
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" programId={2}
        detail={completedTeacherDetail(followUpNotes)} />);

      const dialog = openAddNotes();
      fireEvent.change(within(dialog).getByRole("textbox", { name: "What challenges did the student talk about?" }),
        { target: { value: "   " } });
      expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();
      fireEvent.change(within(dialog).getByRole("textbox", { name: "What solutions did you suggest?" }),
        { target: { value: "Daily check-in" } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe(
        "/api/holistic-mentorship/students/41/phases/73/follow-up-notes?school_code=SCH001&academic_year=2026-2027&program_id=2"
      );
      expect(init.method).toBe("POST");
      expect(JSON.parse(init.body)).toEqual({
        answers: { challenges: "   ", solutions: "Daily check-in", action_plan: "" },
      });
      expect(mockRefresh).toHaveBeenCalledTimes(1);

      expect(openAddNotes()).not.toHaveTextContent("Daily check-in");
      expect(within(screen.getByRole("dialog")).getByRole("textbox", { name: "What solutions did you suggest?" }))
        .toHaveValue("");
    });

    it("keeps the typed text and shows the server error when a save fails", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(
        JSON.stringify({ error: "Mentor Mapping changed" }), { status: 409 }
      )));
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={completedTeacherDetail()} />);

      const dialog = openAddNotes();
      const textbox = within(dialog).getByRole("textbox", { name: "What challenges did the student talk about?" });
      fireEvent.change(textbox, { target: { value: "Exam stress" } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

      expect(await within(dialog).findByRole("alert")).toHaveTextContent("Mentor Mapping changed");
      expect(textbox).toHaveValue("Exam stress");
      expect(textbox).not.toHaveAttribute("readonly");
      expect(mockRefresh).not.toHaveBeenCalled();
    });

    it.each([
      [
        "the request gets no response",
        () => vi.fn()
          .mockRejectedValueOnce(new TypeError("Failed to fetch"))
          .mockResolvedValueOnce(new Response("{}", { status: 200 })),
      ],
      [
        "the server answers 502",
        () => vi.fn()
          .mockResolvedValueOnce(new Response("Bad gateway", { status: 502 }))
          .mockResolvedValueOnce(new Response("{}", { status: 200 })),
      ],
    ])("refreshes the list and warns before a retry when %s", async (_label, fetchMock) => {
      vi.stubGlobal("fetch", fetchMock());
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={completedTeacherDetail()} />);

      const dialog = openAddNotes();
      const textbox = within(dialog).getByRole("textbox", { name: "What challenges did the student talk about?" });
      fireEvent.change(textbox, { target: { value: "Exam stress" } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

      expect(await within(dialog).findByRole("alert"))
        .toHaveTextContent("This note may have saved. Check the Follow-up Notes list before trying again.");
      await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1));
      expect(textbox).toHaveValue("Exam stress");
    });

    it("flags an answer over 10,000 characters inline and disables Save without sending a request", () => {
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={completedTeacherDetail()} />);

      const dialog = openAddNotes();
      fireEvent.change(within(dialog).getByRole("textbox", { name: "What challenges did the student talk about?" }),
        { target: { value: "Exam stress" } });
      const solutions = within(dialog).getByRole("textbox", { name: "What solutions did you suggest?" });
      fireEvent.change(solutions, { target: { value: "a".repeat(10_001) } });

      expect(solutions).toHaveAttribute("aria-invalid", "true");
      expect(solutions).toHaveAccessibleDescription(
        "Keep this answer to 10,000 characters or fewer 10,001 / 10,000");
      expect(within(dialog).getAllByText("Keep this answer to 10,000 characters or fewer")).toHaveLength(1);
      expect(within(dialog).getByRole("textbox", { name: "What challenges did the student talk about?" }))
        .not.toHaveAttribute("aria-invalid");
      const save = within(dialog).getByRole("button", { name: "Save" });
      expect(save).toBeDisabled();
      fireEvent.click(save);
      expect(fetchMock).not.toHaveBeenCalled();

      fireEvent.change(solutions, { target: { value: "a".repeat(10_000) } });
      expect(solutions).not.toHaveAttribute("aria-invalid");
      expect(dialog).not.toHaveTextContent("Keep this answer to 10,000 characters or fewer");
      expect(save).toBeEnabled();

      fireEvent.change(within(dialog).getByRole("textbox", { name: "What challenges did the student talk about?" }),
        { target: { value: "" } });
      fireEvent.change(solutions, { target: { value: " ".repeat(10_001) } });
      expect(solutions).toHaveAccessibleDescription(
        "Keep this answer to 10,000 characters or fewer 10,001 / 10,000");
      expect(save).toBeDisabled();
    });

    it("resets the Follow-up section when the selected Phase changes", () => {
      const { rerender } = render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
        detail={completedTeacherDetail()} />);
      fireEvent.change(within(openAddNotes()).getByRole("textbox", { name: "What challenges did the student talk about?" }),
        { target: { value: "Exam stress" } });

      const nextPhase = completedTeacherDetail();
      Object.assign(nextPhase.phases[0], { phaseId: 74 });
      Object.assign(nextPhase.selectedPhase, { phaseId: 74, mappingId: 301 });
      rerender(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={nextPhase} />);

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(within(openAddNotes()).getByRole("textbox", { name: "What challenges did the student talk about?" }))
        .toHaveValue("");
    });

    it("focuses the first answer on open and returns focus to Add notes on close", () => {
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={completedTeacherDetail()} />);
      const addNotes = within(followUpSection()).getByRole("button", { name: "Add notes" });
      addNotes.focus();

      const dialog = openAddNotes();
      expect(within(dialog).getByRole("textbox", { name: "What challenges did the student talk about?" }))
        .toHaveFocus();

      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(addNotes).toHaveFocus();
    });

    it.each([
      ["Cancel", (dialog: HTMLElement) => fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }))],
      ["Escape", () => fireEvent.keyDown(document, { key: "Escape" })],
      ["the backdrop", (dialog: HTMLElement) => fireEvent.click(dialog.querySelector("[aria-hidden='true']")!)],
    ])("confirms before discarding typed text via %s", (_trigger, close) => {
      const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={completedTeacherDetail()} />);

      let dialog = openAddNotes();
      const textbox = within(dialog).getByRole("textbox", { name: "What challenges did the student talk about?" });
      fireEvent.change(textbox, { target: { value: "Exam stress" } });

      close(dialog);
      expect(confirm).toHaveBeenCalledWith("Discard this follow-up note?");
      expect(textbox).toHaveValue("Exam stress");

      close(dialog);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      dialog = openAddNotes();
      expect(within(dialog).getByRole("textbox", { name: "What challenges did the student talk about?" }))
        .toHaveValue("");
    });

    it("closes an empty modal without confirming", () => {
      const confirm = vi.spyOn(window, "confirm");
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={completedTeacherDetail()} />);

      fireEvent.click(within(openAddNotes()).getByRole("button", { name: "Cancel" }));

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(confirm).not.toHaveBeenCalled();
    });

    it("disables Save, makes answers read-only, and ignores closing while the save is in flight", async () => {
      let finishSave!: (response: Response) => void;
      const saveResponse = new Promise<Response>((resolve) => { finishSave = resolve; });
      const fetchMock = vi.fn().mockReturnValue(saveResponse);
      vi.stubGlobal("fetch", fetchMock);
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={completedTeacherDetail()} />);

      const dialog = openAddNotes();
      fireEvent.change(within(dialog).getByRole("textbox", { name: "What challenges did the student talk about?" }),
        { target: { value: "Exam stress" } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

      await waitFor(() => expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled());
      for (const textbox of within(dialog).getAllByRole("textbox")) {
        expect(textbox).toHaveAttribute("readonly");
        expect(textbox).toBeEnabled();
      }
      expect(within(dialog).getByRole("textbox", { name: "What challenges did the student talk about?" }))
        .toHaveValue("Exam stress");
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      fireEvent.keyDown(document, { key: "Escape" });
      fireEvent.click(dialog.querySelector("[aria-hidden='true']")!);
      expect(screen.getByRole("dialog")).toBeInTheDocument();
      expect(confirm).not.toHaveBeenCalled();
      expect(fetchMock).toHaveBeenCalledTimes(1);

      await act(async () => {
        finishSave(new Response(JSON.stringify({ id: 504 }), { status: 201 }));
        await saveResponse;
      });
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(mockRefresh).toHaveBeenCalledTimes(1);
    });

    it("offers no Add notes button to read-only viewers", () => {
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
        detail={adminDetail({ progress: "completed", followUpNotes })} />);

      expect(within(followUpSection()).queryByRole("button", { name: "Add notes" })).not.toBeInTheDocument();
      expect(followUpSection().querySelectorAll("article")).toHaveLength(2);
    });
  });

  describe("Replaced Phases (#614)", () => {
    const REPLACED_ALERT =
      "This Phase was replaced while you were writing. Nothing more can be saved here. Copy anything you need, then open the current Phase.";
    const categories = ["academic.exam_related" as const, "non_academic.time_management" as const];
    const submittedNotes = {
      state: "submitted" as const,
      revision: 2,
      authorName: "Nila Sen",
      firstSubmittedAt: "2026-07-05T00:00:00Z",
      lastEditedAt: "2026-07-06T00:00:00Z",
      answers: [{ questionId: 91, question: "What helped?", answer: "A weekly plan" }],
      challengeCategories: categories,
    };

    const replacedRefusal = (currentPhaseId: number | null = 88) => new Response(
      JSON.stringify({ error: HOLISTIC_PHASE_REPLACED_ERROR, currentPhaseId }),
      { status: 422 }
    );

    const followUpSection = () => screen.getByRole("region", { name: "Follow-up Notes" });

    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    it("freezes Post-Session Notes on draft autosave without refreshing and links to currentPhaseId", async () => {
      const fetchMock = vi.fn().mockImplementation(async () => replacedRefusal(88));
      vi.stubGlobal("fetch", fetchMock);
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" programId={2}
        backHref="/school/SCH001?tab=holistic_mentorship" detail={teacherDetail()} />);
      vi.useFakeTimers();

      fireEvent.change(screen.getByRole("textbox", { name: "What helped?" }), {
        target: { value: "Typed before replace" },
      });
      await act(async () => vi.advanceTimersByTimeAsync(750));

      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent(REPLACED_ALERT);
      expect(within(alert).getByRole("link", { name: "open the current Phase" })).toHaveAttribute(
        "href",
        "/holistic-mentorship/students/41/phases/88?school_code=SCH001&academic_year=2026-2027&program_id=2"
      );
      expect(mockRefresh).not.toHaveBeenCalled();
      expect(screen.getByText("Typed before replace")).toBeInTheDocument();
      expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Submit Notes/ })).not.toBeInTheDocument();
      expect(within(followUpSection()).getByRole("button", { name: "Add notes" })).toBeDisabled();
      expect(within(followUpSection()).getByRole("button", { name: "Add notes" }))
        .toHaveAccessibleDescription("This Phase was replaced");

      await act(async () => vi.advanceTimersByTimeAsync(5_000));
      expect(fetchMock).toHaveBeenCalledTimes(1);
      vi.useRealTimers();
      // Tab close / reload warns and in-app navigation prompts once while unaccepted text is on screen.
      const leaving = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(leaving);
      expect(leaving.defaultPrevented).toBe(true);
      const confirmSpy = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
      const link = within(alert).getByRole("link", { name: "open the current Phase" });
      fireEvent.click(link);
      expect(confirmSpy).toHaveBeenCalledExactlyOnceWith(
        "Leave this page? What you typed here was not saved and will be gone."
      );
      expect(mockPush).not.toHaveBeenCalled();

      fireEvent.click(link);
      await waitFor(() => expect(mockPush).toHaveBeenCalledWith(
        "/holistic-mentorship/students/41/phases/88?school_code=SCH001&academic_year=2026-2027&program_id=2"
      ));
    });

    it("links to backHref when currentPhaseId is null on a replaced refusal", async () => {
      vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => replacedRefusal(null)));
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
        backHref="/school/SCH001?tab=holistic_mentorship" detail={teacherDetail()} />);
      vi.useFakeTimers();

      fireEvent.change(screen.getByRole("textbox", { name: "What helped?" }), {
        target: { value: "Typed when no Active Phase exists" },
      });
      await act(async () => vi.advanceTimersByTimeAsync(750));

      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent(REPLACED_ALERT);
      expect(within(alert).getByRole("link", { name: "open the current Phase" })).toHaveAttribute(
        "href",
        "/school/SCH001?tab=holistic_mentorship"
      );
      expect(mockRefresh).not.toHaveBeenCalled();
    });

    it("freezes Submit on replaced refusal without marking Completed or refreshing", async () => {
      const fetchMock = vi.fn().mockImplementation(async () => replacedRefusal(88));
      vi.stubGlobal("fetch", fetchMock);
      vi.spyOn(window, "confirm").mockReturnValue(true);
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
        backHref="/school/SCH001?tab=holistic_mentorship" detail={teacherDetail({
          ...submittedNotes, state: "draft", firstSubmittedAt: null,
        })} />);

      fireEvent.click(screen.getByRole("button", { name: /Submit Notes/ }));

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(REPLACED_ALERT);
      expect(within(alert).getByRole("link", { name: "open the current Phase" })).toHaveAttribute(
        "href",
        "/holistic-mentorship/students/41/phases/88?school_code=SCH001&academic_year=2026-2027&program_id=1"
      );
      expect(mockRefresh).not.toHaveBeenCalled();
      expect(screen.getByText("A weekly plan")).toBeInTheDocument();
      expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Submit Notes/ })).not.toBeInTheDocument();
      const notesPanel = screen.getByRole("region", { name: "Post-Session Notes" });
      expect(within(notesPanel).queryByText("Completed")).not.toBeInTheDocument();
      expect(within(followUpSection()).getByRole("button", { name: "Add notes" })).toBeDisabled();
    });

    it("freezes Edit-notes Save Changes on replaced refusal, hides Completed/Submitted, and disables Follow-up Add notes", async () => {
      vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => replacedRefusal(90)));
      vi.spyOn(window, "confirm").mockReturnValue(true);
      const detail = completedTeacherDetail();
      Object.assign((detail.selectedPhase as OpenPhase).notes!, { challengeCategories: categories });
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
        backHref="/school/SCH001?tab=holistic_mentorship" detail={detail} />);
      expect(within(followUpSection()).getByRole("button", { name: "Add notes" })).toBeEnabled();

      fireEvent.click(screen.getByRole("button", { name: /Edit Notes/ }));
      fireEvent.change(screen.getByRole("textbox", { name: "What helped?" }), {
        target: { value: "Edited after replacement" },
      });
      fireEvent.click(screen.getByRole("button", { name: /Save Changes/ }));

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(REPLACED_ALERT);
      expect(within(alert).getByRole("link", { name: "open the current Phase" })).toHaveAttribute(
        "href",
        "/holistic-mentorship/students/41/phases/90?school_code=SCH001&academic_year=2026-2027&program_id=1"
      );
      expect(mockRefresh).not.toHaveBeenCalled();
      expect(screen.getByText("Edited after replacement")).toBeInTheDocument();
      const notesPanel = screen.getByRole("region", { name: "Post-Session Notes" });
      expect(within(notesPanel).queryByText("Completed")).not.toBeInTheDocument();
      expect(screen.queryByText(/Submitted by/)).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Edit Notes/ })).not.toBeInTheDocument();
      expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
      const addNotes = within(followUpSection()).getByRole("button", { name: "Add notes" });
      expect(addNotes).toBeDisabled();
      expect(addNotes).toHaveAccessibleDescription("This Phase was replaced");
    });

    it("freezes the Follow-up modal and Post-Session Edit Notes on Follow-up save replaced refusal without refreshing", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(replacedRefusal(88)));
      vi.spyOn(window, "confirm").mockReturnValue(true);
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" programId={2}
        backHref="/school/SCH001?tab=holistic_mentorship" detail={completedTeacherDetail(followUpNotes)} />);
      expect(screen.getByRole("button", { name: /Edit Notes/ })).toBeInTheDocument();

      fireEvent.click(within(followUpSection()).getByRole("button", { name: "Add notes" }));
      const dialog = screen.getByRole("dialog", { name: "Add follow-up notes" });
      const solutions = within(dialog).getByRole("textbox", { name: "What solutions did you suggest?" });
      fireEvent.change(solutions, { target: { value: "Follow-up typed before replace" } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

      const alert = await within(dialog).findByRole("alert");
      expect(alert).toHaveTextContent(REPLACED_ALERT);
      expect(within(alert).getByRole("link", { name: "open the current Phase" })).toHaveAttribute(
        "href",
        "/holistic-mentorship/students/41/phases/88?school_code=SCH001&academic_year=2026-2027&program_id=2"
      );
      expect(mockRefresh).not.toHaveBeenCalled();
      expect(solutions).toHaveValue("Follow-up typed before replace");
      expect(solutions).toHaveAttribute("readonly");
      expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();
      // Both sections on the page are frozen: Edit Notes is gone and Add notes is disabled.
      expect(screen.queryByRole("button", { name: /Edit Notes/ })).not.toBeInTheDocument();
      const addNotes = within(followUpSection()).getByRole("button", { name: "Add notes" });
      expect(addNotes).toBeDisabled();
      expect(addNotes).toHaveAccessibleDescription("This Phase was replaced");

      // Closing the modal keeps Add notes disabled and surfaces the link on the page.
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(within(followUpSection()).getByRole("button", { name: "Add notes" })).toBeDisabled();
      expect(screen.queryByRole("button", { name: /Edit Notes/ })).not.toBeInTheDocument();
      expect(screen.getByRole("link", { name: "open the current Phase" })).toHaveAttribute(
        "href",
        "/holistic-mentorship/students/41/phases/88?school_code=SCH001&academic_year=2026-2027&program_id=2"
      );
    });

    it("falls back to backHref in the Follow-up modal when currentPhaseId is null", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(replacedRefusal(null)));
      render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
        backHref="/school/SCH001?tab=holistic_mentorship" detail={completedTeacherDetail()} />);

      fireEvent.click(within(followUpSection()).getByRole("button", { name: "Add notes" }));
      const dialog = screen.getByRole("dialog", { name: "Add follow-up notes" });
      fireEvent.change(within(dialog).getByRole("textbox", { name: "What solutions did you suggest?" }), {
        target: { value: "Follow-up when no Active Phase exists" },
      });
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

      const alert = await within(dialog).findByRole("alert");
      expect(within(alert).getByRole("link", { name: "open the current Phase" })).toHaveAttribute(
        "href",
        "/school/SCH001?tab=holistic_mentorship"
      );
      expect(mockRefresh).not.toHaveBeenCalled();
      const leaving = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(leaving);
      expect(leaving.defaultPrevented).toBe(true);
    });

    it("clears the frozen state when navigating to the replacement Phase in the same workspace (m3)", async () => {
      vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => replacedRefusal(88)));
      const view = render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
        backHref="/school/SCH001?tab=holistic_mentorship" detail={teacherDetail()} />);
      vi.useFakeTimers();

      fireEvent.change(screen.getByRole("textbox", { name: "What helped?" }), {
        target: { value: "Typed on old Phase" },
      });
      await act(async () => vi.advanceTimersByTimeAsync(750));
      expect(screen.getByRole("alert")).toHaveTextContent(REPLACED_ALERT);
      expect(screen.queryByRole("textbox")).not.toBeInTheDocument();

      const nextDetail = teacherDetail();
      Object.assign(nextDetail.phases[0], { phaseId: 88, title: "New Belonging" });
      Object.assign(nextDetail.selectedPhase, { phaseId: 88, title: "New Belonging", revision: 1 });
      view.rerender(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
        backHref="/school/SCH001?tab=holistic_mentorship" detail={nextDetail} />);

      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.getByRole("textbox", { name: "What helped?" })).toBeEnabled();
      expect(screen.getByRole("button", { name: /Submit Notes/ })).toBeEnabled();
    });

    describe("in-flight request races after a replaced freeze (M1)", () => {
      type Deferred = { resolve: (r: Response) => void; reject: (e: Error) => void; promise: Promise<Response> };
      function deferred(): Deferred {
        let resolve!: (r: Response) => void;
        let reject!: (e: Error) => void;
        const promise = new Promise<Response>((res, rej) => { resolve = res; reject = rej; });
        return { resolve, reject, promise };
      }

      function setupConcurrentFetch() {
        const notesPending: Deferred[] = [];
        const followUpPending: Deferred[] = [];
        const fetchMock = vi.fn((url: string, init?: RequestInit) => {
          if (url.includes("/follow-up-notes")) {
            const d = deferred();
            followUpPending.push(d);
            return d.promise;
          }
          if (init?.method === "PATCH") {
            const d = deferred();
            notesPending.push(d);
            return d.promise;
          }
          return Promise.resolve(new Response("{}", { status: 404 }));
        });
        vi.stubGlobal("fetch", fetchMock);
        return { notesPending, followUpPending, fetchMock };
      }

      function startEditAndFollowUp(detailOverrides?: Partial<OpenPhase>) {
        vi.spyOn(window, "confirm").mockReturnValue(true);
        const detail = completedTeacherDetail();
        Object.assign((detail.selectedPhase as OpenPhase).notes!, { challengeCategories: categories });
        if (detailOverrides) Object.assign(detail.selectedPhase, detailOverrides);
        render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
          backHref="/school/SCH001?tab=holistic_mentorship" detail={detail} />);
        fireEvent.click(screen.getByRole("button", { name: /Edit Notes/ }));
        fireEvent.change(screen.getByRole("textbox", { name: "What helped?" }), {
          target: { value: "Edited text to keep" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Save Changes/ }));

        fireEvent.click(within(followUpSection()).getByRole("button", { name: "Add notes" }));
        const dialog = screen.getByRole("dialog", { name: "Add follow-up notes" });
        fireEvent.change(within(dialog).getByRole("textbox", { name: "What solutions did you suggest?" }), {
          target: { value: "Follow-up text to keep" },
        });
        fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
        return dialog;
      }

      async function startSubmitAndFollowUp() {
        vi.spyOn(window, "confirm").mockReturnValue(true);
        const detail = teacherDetail({ ...submittedNotes, state: "draft", firstSubmittedAt: null });
        Object.assign(detail.selectedPhase, { progress: "completed" });
        render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
          backHref="/school/SCH001?tab=holistic_mentorship" detail={detail} />);
        await act(async () => {
          fireEvent.click(screen.getByRole("button", { name: /Submit Notes/ }));
        });

        fireEvent.click(within(followUpSection()).getByRole("button", { name: "Add notes" }));
        const dialog = screen.getByRole("dialog", { name: "Add follow-up notes" });
        fireEvent.change(within(dialog).getByRole("textbox", { name: "What solutions did you suggest?" }), {
          target: { value: "Follow-up text to keep" },
        });
        fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
        return dialog;
      }

      it("does not refresh or clear the Follow-up modal when Follow-up 201 arrives after replaced freeze", async () => {
        const { notesPending, followUpPending } = setupConcurrentFetch();
        const dialog = startEditAndFollowUp();
        expect(notesPending).toHaveLength(1);
        expect(followUpPending).toHaveLength(1);

        await act(async () => { notesPending[0].resolve(replacedRefusal(88)); });
        expect(screen.getAllByRole("alert")).toHaveLength(1);
        expect(within(dialog).getByRole("alert")).toHaveTextContent(REPLACED_ALERT);
        expect(mockRefresh).not.toHaveBeenCalled();

        await act(async () => {
          followUpPending[0].resolve(new Response(JSON.stringify({ id: 509 }), { status: 201 }));
        });
        expect(mockRefresh).not.toHaveBeenCalled();
        expect(screen.getByRole("dialog")).toBeInTheDocument();
        expect(within(dialog).getByRole("textbox", { name: "What solutions did you suggest?" }))
          .toHaveValue("Follow-up text to keep");
        expect(screen.getByText("Edited text to keep")).toBeInTheDocument();
        expect(dialog).not.toHaveTextContent(/Could not save/i);
      });

      it("keeps Notes text and defers refresh when Follow-up 201 arrives before replaced refusal", async () => {
        const { notesPending, followUpPending } = setupConcurrentFetch();
        startEditAndFollowUp();

        await act(async () => {
          followUpPending[0].resolve(new Response(JSON.stringify({ id: 509 }), { status: 201 }));
        });
        expect(mockRefresh).not.toHaveBeenCalled();
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

        await act(async () => { notesPending[0].resolve(replacedRefusal(88)); });
        expect(mockRefresh).not.toHaveBeenCalled();
        expect(screen.getByRole("alert")).toHaveTextContent(REPLACED_ALERT);
        expect(screen.getByText("Edited text to keep")).toBeInTheDocument();
        expect(within(followUpSection()).getByRole("button", { name: "Add notes" })).toBeDisabled();
      });

      it("keeps maybe-saved warning without refreshing when Follow-up 5xx/no-response arrives after replaced freeze", async () => {
        const { notesPending, followUpPending } = setupConcurrentFetch();
        const dialog = startEditAndFollowUp();

        await act(async () => { notesPending[0].resolve(replacedRefusal(88)); });
        expect(mockRefresh).not.toHaveBeenCalled();

        await act(async () => { followUpPending[0].reject(new TypeError("Failed to fetch")); });
        expect(mockRefresh).not.toHaveBeenCalled();
        expect(within(dialog).getByText(
          "This note may have saved. Check the Follow-up Notes list before trying again."
        )).toBeInTheDocument();
        expect(within(dialog).getByRole("alert")).toHaveTextContent(REPLACED_ALERT);
        expect(screen.getAllByRole("alert")).toHaveLength(1);
        expect(within(dialog).getByRole("textbox", { name: "What solutions did you suggest?" }))
          .toHaveValue("Follow-up text to keep");
        expect(screen.getByText("Edited text to keep")).toBeInTheDocument();
      });

      it("preserves maybe-saved warning and defers refresh when Follow-up 5xx arrives before replaced refusal", async () => {
        const { notesPending, followUpPending } = setupConcurrentFetch();
        const dialog = startEditAndFollowUp();

        await act(async () => {
          followUpPending[0].resolve(new Response("Bad gateway", { status: 502 }));
        });
        expect(mockRefresh).not.toHaveBeenCalled();
        expect(within(dialog).getByText(
          "This note may have saved. Check the Follow-up Notes list before trying again."
        )).toBeInTheDocument();

        await act(async () => { notesPending[0].resolve(replacedRefusal(88)); });
        expect(mockRefresh).not.toHaveBeenCalled();
        expect(within(dialog).getByText(
          "This note may have saved. Check the Follow-up Notes list before trying again."
        )).toBeInTheDocument();
        expect(within(dialog).getByRole("alert")).toHaveTextContent(REPLACED_ALERT);
        expect(screen.getAllByRole("alert")).toHaveLength(1);
        expect(screen.getByText("Edited text to keep")).toBeInTheDocument();
      });

      it("does not refresh when Notes Submit 200 arrives after replaced freeze", async () => {
        const { notesPending, followUpPending } = setupConcurrentFetch();
        const dialog = await startSubmitAndFollowUp();
        expect(notesPending).toHaveLength(1);
        expect(followUpPending).toHaveLength(1);

        await act(async () => { followUpPending[0].resolve(replacedRefusal(88)); });
        expect(mockRefresh).not.toHaveBeenCalled();

        await act(async () => {
          notesPending[0].resolve(new Response(JSON.stringify({ revision: 3 }), { status: 200 }));
        });
        expect(mockRefresh).not.toHaveBeenCalled();
        expect(screen.getByText("A weekly plan")).toBeInTheDocument();
        expect(within(dialog).getByRole("textbox", { name: "What solutions did you suggest?" }))
          .toHaveValue("Follow-up text to keep");
        expect(screen.queryByText(/Could not submit/i)).not.toBeInTheDocument();
      });

      it("defers refresh and freezes Follow-up when Notes Submit 200 arrives before replaced refusal", async () => {
        const { notesPending, followUpPending } = setupConcurrentFetch();
        const dialog = await startSubmitAndFollowUp();

        await act(async () => {
          notesPending[0].resolve(new Response(JSON.stringify({ revision: 3 }), { status: 200 }));
        });
        expect(mockRefresh).not.toHaveBeenCalled();

        await act(async () => { followUpPending[0].resolve(replacedRefusal(88)); });
        expect(mockRefresh).not.toHaveBeenCalled();
        expect(within(dialog).getByRole("alert")).toHaveTextContent(REPLACED_ALERT);
        expect(within(dialog).getByRole("textbox", { name: "What solutions did you suggest?" }))
          .toHaveValue("Follow-up text to keep");
        expect(screen.queryByRole("button", { name: /Edit Notes/ })).not.toBeInTheDocument();
        expect(within(followUpSection()).getByRole("button", { name: "Add notes" })).toBeDisabled();
      });

      it("does not refresh when Edit-notes 200 arrives after replaced freeze", async () => {
        const { notesPending, followUpPending } = setupConcurrentFetch();
        const dialog = startEditAndFollowUp();

        await act(async () => { followUpPending[0].resolve(replacedRefusal(88)); });
        expect(mockRefresh).not.toHaveBeenCalled();

        await act(async () => {
          notesPending[0].resolve(new Response(JSON.stringify({ revision: 3 }), { status: 200 }));
        });
        expect(mockRefresh).not.toHaveBeenCalled();
        expect(screen.getByText("Edited text to keep")).toBeInTheDocument();
        expect(within(dialog).getByRole("textbox", { name: "What solutions did you suggest?" }))
          .toHaveValue("Follow-up text to keep");
        expect(screen.queryByText(/Could not save Notes/i)).not.toBeInTheDocument();
      });

      it("defers refresh and freezes Follow-up when Edit-notes 200 arrives before replaced refusal", async () => {
        const { notesPending, followUpPending } = setupConcurrentFetch();
        const dialog = startEditAndFollowUp();

        await act(async () => {
          notesPending[0].resolve(new Response(JSON.stringify({ revision: 3 }), { status: 200 }));
        });
        expect(mockRefresh).not.toHaveBeenCalled();

        await act(async () => { followUpPending[0].resolve(replacedRefusal(88)); });
        expect(mockRefresh).not.toHaveBeenCalled();
        expect(within(dialog).getByRole("alert")).toHaveTextContent(REPLACED_ALERT);
        expect(within(dialog).getByRole("textbox", { name: "What solutions did you suggest?" }))
          .toHaveValue("Follow-up text to keep");
        expect(screen.queryByRole("button", { name: /Edit Notes/ })).not.toBeInTheDocument();
        expect(within(followUpSection()).getByRole("button", { name: "Add notes" })).toBeDisabled();
      });

      it("defers Follow-up 201 refresh while Edit Notes is merely dirty and runs it once Edit Notes saves cleanly", async () => {
        const { notesPending, followUpPending } = setupConcurrentFetch();
        vi.spyOn(window, "confirm").mockReturnValue(true);
        const detail = completedTeacherDetail();
        Object.assign((detail.selectedPhase as OpenPhase).notes!, { challengeCategories: categories });
        render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
          backHref="/school/SCH001?tab=holistic_mentorship" detail={detail} />);

        fireEvent.click(screen.getByRole("button", { name: /Edit Notes/ }));
        fireEvent.change(screen.getByRole("textbox", { name: "What helped?" }), {
          target: { value: "Dirty edit before Follow-up saves" },
        });
        fireEvent.click(within(followUpSection()).getByRole("button", { name: "Add notes" }));
        const dialog = screen.getByRole("dialog", { name: "Add follow-up notes" });
        fireEvent.change(within(dialog).getByRole("textbox", { name: "What solutions did you suggest?" }), {
          target: { value: "Quick follow-up" },
        });
        fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

        await act(async () => {
          followUpPending[0].resolve(new Response(JSON.stringify({ id: 510 }), { status: 201 }));
        });
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        expect(mockRefresh).not.toHaveBeenCalled();
        expect(screen.getByRole("textbox", { name: "What helped?" })).toHaveValue("Dirty edit before Follow-up saves");

        fireEvent.click(screen.getByRole("button", { name: /Save Changes/ }));
        await act(async () => {
          notesPending[0].resolve(new Response(JSON.stringify({ revision: 3 }), { status: 200 }));
        });
        expect(mockRefresh).toHaveBeenCalledTimes(1);
      });

      it("runs the owed Follow-up refresh when a dirty Edit Notes form is discarded", async () => {
        const { followUpPending } = setupConcurrentFetch();
        vi.spyOn(window, "confirm").mockReturnValue(true);
        const detail = completedTeacherDetail();
        Object.assign((detail.selectedPhase as OpenPhase).notes!, { challengeCategories: categories });
        render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
          backHref="/school/SCH001?tab=holistic_mentorship" detail={detail} />);

        fireEvent.click(screen.getByRole("button", { name: /Edit Notes/ }));
        fireEvent.change(screen.getByRole("textbox", { name: "What helped?" }), {
          target: { value: "Edit to discard" },
        });
        fireEvent.click(within(followUpSection()).getByRole("button", { name: "Add notes" }));
        const dialog = screen.getByRole("dialog", { name: "Add follow-up notes" });
        fireEvent.change(within(dialog).getByRole("textbox", { name: "What solutions did you suggest?" }), {
          target: { value: "Quick follow-up" },
        });
        fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

        await act(async () => {
          followUpPending[0].resolve(new Response(JSON.stringify({ id: 511 }), { status: 201 }));
        });
        expect(mockRefresh).not.toHaveBeenCalled();

        fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
        expect(mockRefresh).toHaveBeenCalledTimes(1);
      });

      it("defers Notes Edit 200 refresh while Follow-up holds typed text and runs it once Follow-up saves cleanly", async () => {
        const { notesPending, followUpPending } = setupConcurrentFetch();
        vi.spyOn(window, "confirm").mockReturnValue(true);
        const detail = completedTeacherDetail();
        Object.assign((detail.selectedPhase as OpenPhase).notes!, { challengeCategories: categories });
        render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
          backHref="/school/SCH001?tab=holistic_mentorship" detail={detail} />);

        fireEvent.click(screen.getByRole("button", { name: /Edit Notes/ }));
        fireEvent.change(screen.getByRole("textbox", { name: "What helped?" }), {
          target: { value: "Updated answer" },
        });
        fireEvent.click(within(followUpSection()).getByRole("button", { name: "Add notes" }));
        const dialog = screen.getByRole("dialog", { name: "Add follow-up notes" });
        fireEvent.change(within(dialog).getByRole("textbox", { name: "What solutions did you suggest?" }), {
          target: { value: "Unsaved follow-up text" },
        });

        fireEvent.click(screen.getByRole("button", { name: /Save Changes/ }));
        await act(async () => {
          notesPending[0].resolve(new Response(JSON.stringify({ revision: 3 }), { status: 200 }));
        });
        expect(mockRefresh).not.toHaveBeenCalled();
        expect(screen.getByText("Submitted Notes updated.")).toBeInTheDocument();
        expect(within(dialog).getByRole("textbox", { name: "What solutions did you suggest?" }))
          .toHaveValue("Unsaved follow-up text");

        fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
        await act(async () => {
          followUpPending[0].resolve(new Response(JSON.stringify({ id: 512 }), { status: 201 }));
        });
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        expect(mockRefresh).toHaveBeenCalledTimes(1);
      });

      it("cancels an owed Notes refresh when a dirty Follow-up modal later gets a replaced refusal", async () => {
        const { notesPending, followUpPending } = setupConcurrentFetch();
        vi.spyOn(window, "confirm").mockReturnValue(true);
        const detail = completedTeacherDetail();
        Object.assign((detail.selectedPhase as OpenPhase).notes!, { challengeCategories: categories });
        render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
          backHref="/school/SCH001?tab=holistic_mentorship" detail={detail} />);

        fireEvent.click(screen.getByRole("button", { name: /Edit Notes/ }));
        fireEvent.change(screen.getByRole("textbox", { name: "What helped?" }), {
          target: { value: "Updated answer" },
        });
        fireEvent.click(within(followUpSection()).getByRole("button", { name: "Add notes" }));
        const dialog = screen.getByRole("dialog", { name: "Add follow-up notes" });
        fireEvent.change(within(dialog).getByRole("textbox", { name: "What solutions did you suggest?" }), {
          target: { value: "Unsaved follow-up text" },
        });

        fireEvent.click(screen.getByRole("button", { name: /Save Changes/ }));
        await act(async () => {
          notesPending[0].resolve(new Response(JSON.stringify({ revision: 3 }), { status: 200 }));
        });
        expect(mockRefresh).not.toHaveBeenCalled();

        fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
        await act(async () => { followUpPending[0].resolve(replacedRefusal(88)); });
        expect(mockRefresh).not.toHaveBeenCalled();
        expect(within(dialog).getByRole("alert")).toHaveTextContent(REPLACED_ALERT);
        fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
        expect(mockRefresh).not.toHaveBeenCalled();
      });

      it("ignores a late closed refusal in Follow-up or Notes after a replaced freeze without refreshing", async () => {
        const { notesPending, followUpPending } = setupConcurrentFetch();
        const dialog = startEditAndFollowUp();

        await act(async () => { notesPending[0].resolve(replacedRefusal(88)); });
        expect(mockRefresh).not.toHaveBeenCalled();

        await act(async () => {
          followUpPending[0].resolve(new Response(JSON.stringify({ error: HOLISTIC_PHASE_CLOSED_ERROR }), { status: 422 }));
        });
        expect(mockRefresh).not.toHaveBeenCalled();
        expect(within(dialog).getByRole("alert")).toHaveTextContent(REPLACED_ALERT);
        expect(dialog).not.toHaveTextContent(/This Phase was closed while you were writing/);
      });

      it("ignores a late closed refusal in Notes after a Follow-up replaced freeze without refreshing", async () => {
        const { notesPending, followUpPending } = setupConcurrentFetch();
        const dialog = startEditAndFollowUp();

        await act(async () => { followUpPending[0].resolve(replacedRefusal(88)); });
        expect(mockRefresh).not.toHaveBeenCalled();

        await act(async () => {
          notesPending[0].resolve(new Response(JSON.stringify({ error: HOLISTIC_PHASE_CLOSED_ERROR }), { status: 422 }));
        });
        expect(mockRefresh).not.toHaveBeenCalled();
        expect(within(dialog).getByRole("alert")).toHaveTextContent(REPLACED_ALERT);
        expect(screen.queryByText(/This Phase was closed while you were writing/)).not.toBeInTheDocument();
      });
    });

    describe("probe-then-refresh while a section is busy (P2/P3)", () => {
      type Deferred = { resolve: (r: Response) => void; reject: (e: Error) => void; promise: Promise<Response> };

      function deferred(): Deferred {
        let resolve!: (r: Response) => void;
        let reject!: (e: Error) => void;
        const promise = new Promise<Response>((res, rej) => { resolve = res; reject = rej; });
        return { resolve, reject, promise };
      }

      function setupProbeFetch() {
        const notesPending: Deferred[] = [];
        const followUpPending: Deferred[] = [];
        const probePending: Deferred[] = [];
        const probeInits: Array<RequestInit | undefined> = [];
        const fetchMock = vi.fn((url: string, init?: RequestInit) => {
          if (url.includes("/follow-up-notes")) {
            const d = deferred();
            followUpPending.push(d);
            return d.promise;
          }
          if (init?.method === "PATCH") {
            const d = deferred();
            notesPending.push(d);
            return d.promise;
          }
          const d = deferred();
          probePending.push(d);
          probeInits.push(init);
          return d.promise;
        });
        vi.stubGlobal("fetch", fetchMock);
        return { notesPending, followUpPending, probePending, probeInits, fetchMock };
      }

      function renderCompletedWithCategories() {
        vi.spyOn(window, "confirm").mockReturnValue(true);
        const detail = completedTeacherDetail();
        Object.assign((detail.selectedPhase as OpenPhase).notes!, { challengeCategories: categories });
        render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
          backHref="/school/SCH001?tab=holistic_mentorship" detail={detail} />);
      }

      it("probes the Phase on Follow-up 201 while Edit Notes is dirty and refreshes immediately on 200 without duplicating on discard", async () => {
        const { followUpPending, probePending, probeInits } = setupProbeFetch();
        renderCompletedWithCategories();

        fireEvent.click(screen.getByRole("button", { name: /Edit Notes/ }));
        fireEvent.change(screen.getByRole("textbox", { name: "What helped?" }), {
          target: { value: "Unsaved edit kept across refresh" },
        });
        fireEvent.click(within(followUpSection()).getByRole("button", { name: "Add notes" }));
        const dialog = screen.getByRole("dialog", { name: "Add follow-up notes" });
        fireEvent.change(within(dialog).getByRole("textbox", { name: "What solutions did you suggest?" }), {
          target: { value: "Ordinary follow-up" },
        });
        fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

        await act(async () => {
          followUpPending[0].resolve(new Response(JSON.stringify({ id: 520 }), { status: 201 }));
        });
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        expect(probePending).toHaveLength(1);
        expect(probeInits[0]?.cache).toBe("no-store");
        expect(mockRefresh).not.toHaveBeenCalled();

        await act(async () => { probePending[0].resolve(new Response("{}", { status: 200 })); });
        expect(mockRefresh).toHaveBeenCalledTimes(1);
        expect(screen.getByRole("textbox", { name: "What helped?" }))
          .toHaveValue("Unsaved edit kept across refresh");

        // Refresh was already flushed by the 200 probe: discarding Edit Notes does not refresh again.
        fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
        expect(mockRefresh).toHaveBeenCalledTimes(1);
      });

      it("does not refresh when a probe answers 200 after the page froze as replaced while the probe was in flight", async () => {
        const { notesPending, followUpPending, probePending } = setupProbeFetch();
        renderCompletedWithCategories();

        fireEvent.click(screen.getByRole("button", { name: /Edit Notes/ }));
        fireEvent.change(screen.getByRole("textbox", { name: "What helped?" }), {
          target: { value: "Edited text" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Save Changes/ }));

        fireEvent.click(within(followUpSection()).getByRole("button", { name: "Add notes" }));
        const dialog = screen.getByRole("dialog", { name: "Add follow-up notes" });
        fireEvent.change(within(dialog).getByRole("textbox", { name: "What solutions did you suggest?" }), {
          target: { value: "Quick follow-up" },
        });
        fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

        await act(async () => {
          followUpPending[0].resolve(new Response(JSON.stringify({ id: 521 }), { status: 201 }));
        });
        expect(probePending).toHaveLength(1);

        // Page freezes as replaced before the probe returns.
        await act(async () => { notesPending[0].resolve(replacedRefusal(88)); });
        expect(screen.getByRole("alert")).toHaveTextContent(REPLACED_ALERT);

        await act(async () => { probePending[0].resolve(new Response("{}", { status: 200 })); });
        expect(mockRefresh).not.toHaveBeenCalled();
      });

      it("does not refresh a second time when an in-flight probe answers 200 after the busy section already became clean", async () => {
        const { followUpPending, probePending } = setupProbeFetch();
        renderCompletedWithCategories();

        fireEvent.click(screen.getByRole("button", { name: /Edit Notes/ }));
        fireEvent.change(screen.getByRole("textbox", { name: "What helped?" }), {
          target: { value: "Edit to discard while probe is in flight" },
        });
        fireEvent.click(within(followUpSection()).getByRole("button", { name: "Add notes" }));
        const dialog = screen.getByRole("dialog", { name: "Add follow-up notes" });
        fireEvent.change(within(dialog).getByRole("textbox", { name: "What solutions did you suggest?" }), {
          target: { value: "Follow-up" },
        });
        fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

        await act(async () => {
          followUpPending[0].resolve(new Response(JSON.stringify({ id: 522 }), { status: 201 }));
        });
        expect(probePending).toHaveLength(1);
        expect(mockRefresh).not.toHaveBeenCalled();

        // Discard Edit Notes while the probe is still pending -> flushes the owed refresh once.
        fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
        expect(mockRefresh).toHaveBeenCalledTimes(1);

        // Late 200 from the in-flight probe must not trigger a second refresh.
        await act(async () => { probePending[0].resolve(new Response("{}", { status: 200 })); });
        expect(mockRefresh).toHaveBeenCalledTimes(1);
      });

      it("keeps only one probe in flight when multiple deferred refreshes are requested", async () => {
        const { followUpPending, probePending } = setupProbeFetch();
        renderCompletedWithCategories();

        fireEvent.click(within(followUpSection()).getByRole("button", { name: "Add notes" }));
        const dialog = screen.getByRole("dialog", { name: "Add follow-up notes" });
        fireEvent.change(within(dialog).getByRole("textbox", { name: "What solutions did you suggest?" }), {
          target: { value: "Follow-up in modal" },
        });
        fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

        // First Follow-up 502 starts probe #1.
        await act(async () => {
          followUpPending[0].resolve(new Response("Bad gateway", { status: 502 }));
        });
        expect(probePending).toHaveLength(1);

        // A second deferred refresh while probe #1 is still in flight must not start a second probe.
        fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
        await act(async () => {
          followUpPending[1].resolve(new Response("Bad gateway", { status: 502 }));
        });
        expect(probePending).toHaveLength(1);

        await act(async () => { probePending[0].resolve(new Response("{}", { status: 200 })); });
        expect(mockRefresh).toHaveBeenCalledTimes(1);
      });

      it.each([
        ["answers 404 (Phase replaced)", (d: Deferred) => d.resolve(new Response("{}", { status: 404 }))],
        ["fails over the network", (d: Deferred) => d.reject(new TypeError("Failed to fetch"))],
      ])("defers Follow-up maybe-saved refresh even with clean Notes when the probe %s", async (_label, finishProbe) => {
        const { followUpPending, probePending } = setupProbeFetch();
        renderCompletedWithCategories();

        fireEvent.click(within(followUpSection()).getByRole("button", { name: "Add notes" }));
        const dialog = screen.getByRole("dialog", { name: "Add follow-up notes" });
        fireEvent.change(within(dialog).getByRole("textbox", { name: "What solutions did you suggest?" }), {
          target: { value: "Keep this follow-up text safe" },
        });
        fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

        await act(async () => {
          followUpPending[0].resolve(new Response("Bad gateway", { status: 502 }));
        });
        expect(within(dialog).getByRole("alert"))
          .toHaveTextContent("This note may have saved. Check the Follow-up Notes list before trying again.");
        expect(probePending).toHaveLength(1);
        expect(mockRefresh).not.toHaveBeenCalled();

        await act(async () => { finishProbe(probePending[0]); });
        expect(mockRefresh).not.toHaveBeenCalled();
        expect(within(dialog).getByRole("textbox", { name: "What solutions did you suggest?" }))
          .toHaveValue("Keep this follow-up text safe");
      });
    });

    describe("background hydration 404 after Replace (P2)", () => {
      function stubLocationReload() {
        const reload = vi.fn();
        const original = window.location;
        Object.defineProperty(window, "location", {
          configurable: true,
          value: { ...original, href: original.href, reload, assign: vi.fn() },
        });
        return {
          reload,
          restore: () => Object.defineProperty(window, "location", { configurable: true, value: original }),
        };
      }

      it("does not reload on a background 404 when the editor holds unsaved text, letting autosave freeze it", async () => {
        const loc = stubLocationReload();
        let resolveGet!: (r: Response) => void;
        const getPromise = new Promise<Response>((resolve) => { resolveGet = resolve; });
        const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
          if (init?.method === "PATCH") return Promise.resolve(replacedRefusal(88));
          return getPromise;
        });
        vi.stubGlobal("fetch", fetchMock);
        window.sessionStorage.setItem("holistic-notes-refresh-urls", JSON.stringify([window.location.href]));

        try {
          render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
            backHref="/school/SCH001?tab=holistic_mentorship" detail={teacherDetail()} />);
          vi.useFakeTimers();

          fireEvent.change(screen.getByRole("textbox", { name: "What helped?" }), {
            target: { value: "Typed before background 404" },
          });
          await act(async () => { resolveGet(new Response(JSON.stringify({ error: "Not found" }), { status: 404 })); });
          expect(loc.reload).not.toHaveBeenCalled();

          await act(async () => vi.advanceTimersByTimeAsync(750));
          expect(screen.getByRole("alert")).toHaveTextContent(REPLACED_ALERT);
          expect(screen.getByText("Typed before background 404")).toBeInTheDocument();
        } finally {
          loc.restore();
        }
      });

      it("still reloads on a background 404 when the editor is clean", async () => {
        const loc = stubLocationReload();
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
          new Response(JSON.stringify({ error: "Not found" }), { status: 404 })
        ));
        window.sessionStorage.setItem("holistic-notes-refresh-urls", JSON.stringify([window.location.href]));

        try {
          render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
            backHref="/school/SCH001?tab=holistic_mentorship" detail={teacherDetail()} />);

          await waitFor(() => expect(loc.reload).toHaveBeenCalledTimes(1));
        } finally {
          loc.restore();
        }
      });
    });

    describe("in-app leave prompt while frozen as replaced (P2)", () => {
      const LEAVE_CONFIRM = "Leave this page? What you typed here was not saved and will be gone.";

      function twoTabTeacherDetail() {
        const detail = teacherDetail();
        detail.phases = [
          {
            phaseId: 70, number: 1, title: "Earlier", locked: false, active: false, closed: true,
            progress: "completed", draftSaved: false, grade: 11, academicYear: "2026-2027",
          },
          {
            phaseId: 73, number: 2, title: "Belonging", locked: false, active: true, closed: false,
            progress: "pending", draftSaved: false, grade: 11, academicYear: "2026-2027",
          },
        ];
        Object.assign(detail.selectedPhase, { number: 2 });
        return detail;
      }

      async function freezeDraftWithText() {
        vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => replacedRefusal(88)));
        render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
          backHref="/school/SCH001?tab=holistic_mentorship" detail={twoTabTeacherDetail()} />);
        vi.useFakeTimers();
        fireEvent.change(screen.getByRole("textbox", { name: "What helped?" }), {
          target: { value: "Unaccepted text" },
        });
        await act(async () => vi.advanceTimersByTimeAsync(750));
        expect(screen.getByRole("alert")).toHaveTextContent(REPLACED_ALERT);
        vi.useRealTimers();
      }

      it("prompts once on Phase tab click, Back link click, notice link click, and browser Back, respecting cancel and accept", async () => {
        const navigation = stubBrowserNavigation();
        await freezeDraftWithText();
        const confirm = vi.spyOn(window, "confirm");

        // Phase tab: cancel stays, accept navigates, prompting exactly once per click.
        confirm.mockClear().mockReturnValueOnce(false);
        const tab = screen.getByRole("tab", { name: /Phase 1/ });
        fireEvent.click(tab);
        expect(confirm).toHaveBeenCalledExactlyOnceWith(LEAVE_CONFIRM);
        expect(mockPush).not.toHaveBeenCalled();

        confirm.mockClear().mockReturnValueOnce(true);
        fireEvent.click(tab);
        expect(confirm).toHaveBeenCalledExactlyOnceWith(LEAVE_CONFIRM);
        await waitFor(() => expect(mockPush).toHaveBeenCalledWith(
          "/holistic-mentorship/students/41/phases/70?school_code=SCH001&academic_year=2026-2027&program_id=1"
        ));
        mockPush.mockClear();

        // Back link: cancel stays, accept navigates, prompting exactly once per click.
        confirm.mockClear().mockReturnValueOnce(false);
        const back = screen.getByRole("link", { name: "Back to Holistic Mentorship" });
        fireEvent.click(back);
        expect(confirm).toHaveBeenCalledExactlyOnceWith(LEAVE_CONFIRM);
        expect(mockPush).not.toHaveBeenCalled();

        confirm.mockClear().mockReturnValueOnce(true);
        fireEvent.click(back);
        expect(confirm).toHaveBeenCalledExactlyOnceWith(LEAVE_CONFIRM);
        await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/school/SCH001?tab=holistic_mentorship"));
        mockPush.mockClear();

        // Notice link: cancel stays, accept navigates, prompting exactly once per click.
        confirm.mockClear().mockReturnValueOnce(false);
        const noticeLink = within(screen.getByRole("alert")).getByRole("link", { name: "open the current Phase" });
        fireEvent.click(noticeLink);
        expect(confirm).toHaveBeenCalledExactlyOnceWith(LEAVE_CONFIRM);
        expect(mockPush).not.toHaveBeenCalled();

        confirm.mockClear().mockReturnValueOnce(true);
        fireEvent.click(noticeLink);
        expect(confirm).toHaveBeenCalledExactlyOnceWith(LEAVE_CONFIRM);
        await waitFor(() => expect(mockPush).toHaveBeenCalledWith(
          "/holistic-mentorship/students/41/phases/88?school_code=SCH001&academic_year=2026-2027&program_id=1"
        ));
        mockPush.mockClear();

        // Browser Back: cancel stays, accept traverses, prompting exactly once per attempt.
        confirm.mockClear().mockReturnValueOnce(false);
        await act(async () => {
          dispatchTraverse(navigation, "prev-entry");
          await Promise.resolve();
        });
        expect(confirm).toHaveBeenCalledExactlyOnceWith(LEAVE_CONFIRM);
        expect(navigation.traverseTo).not.toHaveBeenCalled();

        confirm.mockClear().mockReturnValueOnce(true);
        await act(async () => {
          dispatchTraverse(navigation, "prev-entry");
          await Promise.resolve();
        });
        expect(confirm).toHaveBeenCalledExactlyOnceWith(LEAVE_CONFIRM);
        await waitFor(() => expect(navigation.traverseTo).toHaveBeenCalledWith("prev-entry"));
      });

      it("prompts while the Follow-up modal is open with typed text, and stops prompting once closed without unaccepted Notes", async () => {
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(replacedRefusal(88)));
        render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
          backHref="/school/SCH001?tab=holistic_mentorship" detail={completedTeacherDetail()} />);

        fireEvent.click(within(followUpSection()).getByRole("button", { name: "Add notes" }));
        const dialog = screen.getByRole("dialog", { name: "Add follow-up notes" });
        fireEvent.change(within(dialog).getByRole("textbox", { name: "What solutions did you suggest?" }), {
          target: { value: "Unaccepted follow-up" },
        });
        fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
        const modalAlert = await within(dialog).findByRole("alert");

        const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
        const modalLink = within(modalAlert).getByRole("link", { name: "open the current Phase" });
        fireEvent.click(modalLink);
        expect(confirm).toHaveBeenCalledExactlyOnceWith(LEAVE_CONFIRM);
        expect(mockPush).not.toHaveBeenCalled();

        fireEvent.click(modalLink);
        await waitFor(() => expect(mockPush).toHaveBeenCalledWith(
          "/holistic-mentorship/students/41/phases/88?school_code=SCH001&academic_year=2026-2027&program_id=1"
        ));
        mockPush.mockClear();

        // Close the modal (discard follow-up): submitted Notes were untouched, so leaving no longer prompts.
        confirm.mockReset().mockReturnValue(true);
        fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        confirm.mockClear();

        const leaving = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(leaving);
        expect(leaving.defaultPrevented).toBe(false);
        const pageLink = screen.getByRole("link", { name: "open the current Phase" });
        const linkClick = new MouseEvent("click", { bubbles: true, cancelable: true });
        pageLink.dispatchEvent(linkClick);
        expect(linkClick.defaultPrevented).toBe(false);
        expect(confirm).not.toHaveBeenCalled();
      });
    });

    describe("Archived Phases for non-Teacher viewers", () => {
      function archivedAdminDetail(overrides: Partial<ArchivedPhase> = {}): HolisticStudentPhaseDetail {
        const archivedTab = {
          phaseId: 70, number: 5, title: "Strategic Preparation", locked: false as const,
          archived: true as const, active: false as const, closed: false as const,
          progress: "completed" as const, draftSaved: false, grade: 12 as const, academicYear: "2026-2027",
        };
        const liveTab = {
          phaseId: 80, number: 5, title: "Mental Wellbeing", locked: false as const,
          archived: false as const, active: true, closed: false,
          progress: "pending" as const, draftSaved: false, grade: 12 as const, academicYear: "2026-2027",
        };
        return {
          student: { id: 41, name: "Meera Singh", externalStudentId: "S41", grade: 12 },
          phases: [archivedTab, liveTab],
          selectedPhase: {
            ...archivedTab,
            revision: 3,
            mappingId: 300,
            notesRevision: 2,
            canEditNotes: false,
            guidanceMarkdown: "## Archived guide\nCheck in gently.",
            context: {
              label: "From Phase 4 - Study Rhythm",
              items: [{ label: "What helped?", content: "Daily review" }],
              lastUpdatedAt: "2026-07-01T00:00:00Z",
            },
            questions: [{ questionId: 91, text: "How is exam prep going?", position: 1 }],
            notes: {
              state: "submitted",
              revision: 2,
              authorName: "Divya Menon",
              firstSubmittedAt: "2026-07-14T09:48:00Z",
              lastEditedAt: "2026-07-14T09:48:00Z",
              answers: [{ questionId: 91, question: "How is exam prep going?", answer: "Steady progress" }],
              challengeCategories: categories,
            },
            followUpNotes,
            ...overrides,
          },
          readOnly: true,
        };
      }

      it("renders the Archived tab and read-only panel with Archived wording and no edit controls", () => {
        render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
          detail={archivedAdminDetail()} />);

        const tabs = screen.getAllByRole("tab");
        expect(tabs.map((tab) => tab.textContent)).toEqual(["Phase 5 (archived)Completed", "Phase 5Open"]);
        expect(screen.getByRole("tab", { name: "Phase 5 (archived) - Strategic Preparation - Completed" }))
          .toHaveAttribute("aria-selected", "true");
        expect(screen.getByRole("heading", { name: "Phase 5 (archived) - Strategic Preparation" }))
          .toBeInTheDocument();
        expect(screen.getByText("Archived Phase - Completed")).toBeInTheDocument();
        expect(screen.getByRole("note")).toHaveTextContent(
          "This Phase is archived. It was replaced by a newer Phase, and Mentors no longer see it."
        );
        expect(screen.getByText("Check in gently.")).toBeInTheDocument();
        expect(screen.getByText("How is exam prep going?")).toBeInTheDocument();
        expect(screen.getByText("Steady progress")).toBeInTheDocument();
        expect(screen.getByText("Archived Phase")).toBeInTheDocument();
        expect(screen.getByText("Notes in an Archived Phase cannot be changed, by the Mentor or anyone else."))
          .toBeInTheDocument();
        expect(screen.queryByText(/Closed Phase/)).not.toBeInTheDocument();
        expect(within(followUpSection()).getAllByRole("article")).toHaveLength(2);
        expect(within(followUpSection()).queryByRole("button", { name: "Add notes" })).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /Edit Notes/ })).not.toBeInTheDocument();
        expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
      });

      it("shows Archived stage and Archived without Notes with read-only Questions when unsubmitted", () => {
        const detail = archivedAdminDetail({ progress: "pending", notes: null, followUpNotes: [] });
        Object.assign(detail.phases[0], { progress: "pending" });
        render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={detail} />);

        expect(screen.getByRole("tab", { name: "Phase 5 (archived) - Strategic Preparation - Archived" }))
          .toHaveTextContent("Phase 5 (archived)Archived");
        expect(screen.getByText("Archived Phase - Pending")).toBeInTheDocument();
        expect(screen.getByText("Archived without Notes")).toBeInTheDocument();
        expect(screen.getByText(
          "This Phase was archived before the Mentor submitted Notes. Notes can no longer be added to it."
        )).toBeInTheDocument();
        expect(screen.getByText("How is exam prep going?")).toBeInTheDocument();
        expect(screen.queryByText(/Closed without Notes/)).not.toBeInTheDocument();
        expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
      });

      it("hides the Regenerate control on an Archived entry-Grade first Phase with Student Profile context", () => {
        render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
          canRegenerateProfile={true}
          detail={archivedAdminDetail({
            context: {
              label: "Student Profile",
              items: [{ label: "Journey", content: "Thoughtful learner" }],
              canRegenerateProfile: false,
            },
          })} />);

        expect(screen.getByText("Archived Phase - Student Profile context")).toBeInTheDocument();
        expect(screen.getByText("Thoughtful learner")).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Request Profile regeneration" })).not.toBeInTheDocument();
      });

      it("hides the Regenerate control on an Archived Phase even when the server omits canRegenerateProfile (m2)", () => {
        render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
          canRegenerateProfile={true}
          detail={archivedAdminDetail({
            context: {
              label: "Student Profile",
              items: [{ label: "Journey", content: "Thoughtful learner" }],
            },
          })} />);

        expect(screen.getByText("Archived Phase - Student Profile context")).toBeInTheDocument();
        expect(screen.getByText("Thoughtful learner")).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Request Profile regeneration" })).not.toBeInTheDocument();
      });

      it("renders duplicate-title Archived and replacement tabs without React key collisions", () => {
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
        const detail = archivedAdminDetail();
        // Replacement kept the exact same Phase number and title.
        detail.phases = [
          {
            phaseId: 70, number: 5, title: "Strategic Preparation", locked: false,
            archived: true, active: false, closed: false,
            progress: "completed", draftSaved: false, grade: 12, academicYear: "2026-2027",
          },
          {
            phaseId: 80, number: 5, title: "Strategic Preparation", locked: false,
            archived: false, active: true, closed: false,
            progress: "pending", draftSaved: false, grade: 12, academicYear: "2026-2027",
          },
        ];

        render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027" detail={detail} />);

        const tabs = screen.getAllByRole("tab");
        expect(tabs).toHaveLength(2);
        expect(tabs[0]).toHaveAttribute("id", "holistic-phase-tab-41-70");
        expect(tabs[1]).toHaveAttribute("id", "holistic-phase-tab-41-80");
        expect(tabs[0]).toHaveAttribute(
          "href",
          "/holistic-mentorship/students/41/phases/70?school_code=SCH001&academic_year=2026-2027&program_id=1"
        );
        expect(tabs[1]).toHaveAttribute(
          "href",
          "/holistic-mentorship/students/41/phases/80?school_code=SCH001&academic_year=2026-2027&program_id=1"
        );
        const keyWarnings = errorSpy.mock.calls.filter((args) =>
          args.some((arg) => typeof arg === "string" && arg.includes("same key"))
        );
        expect(keyWarnings).toEqual([]);
      });

      it("never renders an Archived tab or panel for a Teacher even if present in data", () => {
        const detail = teacherDetail();
        detail.phases = [
          {
            phaseId: 70, number: 1, title: "Old Belonging", locked: false,
            archived: true, active: false, closed: false,
            progress: "completed", draftSaved: false, grade: 11, academicYear: "2026-2027",
          },
          ...detail.phases,
        ];
        render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
          viewerRole="teacher" detail={detail} />);

        expect(screen.getAllByRole("tab")).toHaveLength(1);
        expect(screen.queryByRole("tab", { name: /archived/i })).not.toBeInTheDocument();
        expect(screen.getByRole("tab", { name: "Phase 1 - Belonging - Open" })).toBeInTheDocument();
      });

      it("never renders an Archived tab or selected Archived panel for a read-only Teacher (m4)", () => {
        render(<StudentPhaseWorkspace schoolCode="SCH001" academicYear="2026-2027"
          viewerRole="teacher" detail={archivedAdminDetail()} />);

        expect(screen.getAllByRole("tab")).toHaveLength(1);
        expect(screen.queryByRole("tab", { name: /archived/i })).not.toBeInTheDocument();
        expect(screen.getByRole("tab", { name: "Phase 5 - Mental Wellbeing - Open" })).toBeInTheDocument();
        expect(screen.queryByRole("tabpanel")).not.toBeInTheDocument();
        expect(screen.queryByText("Check in gently.")).not.toBeInTheDocument();
        expect(screen.queryByText("Steady progress")).not.toBeInTheDocument();
      });
    });
  });
});
