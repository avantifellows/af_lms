import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MenteeDetail } from "@/lib/blended-learning-mentee-detail";

const {
  mockGetServerSession,
  mockGetBlendedLearningAccess,
  mockGetMenteeDetail,
  mockGetDraftStatus,
  mockDraftStatus,
  mockRedirect,
  mockNotFound,
  mockLoadDashboardChrome,
  mockGetJeeForm,
} = vi.hoisted(() => ({
  mockGetJeeForm: vi.fn(),
  mockLoadDashboardChrome: vi.fn(),
  mockGetServerSession: vi.fn(),
  mockGetBlendedLearningAccess: vi.fn(),
  mockGetMenteeDetail: vi.fn(),
  mockGetDraftStatus: vi.fn(),
  mockDraftStatus: vi.fn(),
  mockRedirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
  mockNotFound: vi.fn(() => {
    throw new Error("NOT_FOUND");
  }),
}));

vi.mock("next-auth", () => ({ getServerSession: mockGetServerSession }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("next/navigation", () => ({ redirect: mockRedirect, notFound: mockNotFound }));
vi.mock("@/lib/blended-learning-access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/blended-learning-access")>()),
  getBlendedLearningAccess: mockGetBlendedLearningAccess,
}));
vi.mock("@/lib/blended-learning-mentee-detail", () => ({ getMenteeDetail: mockGetMenteeDetail }));
vi.mock("@/lib/blended-learning-drafts", () => ({ getDraftStatus: mockGetDraftStatus }));
vi.mock("@/lib/dashboard-chrome", () => ({ loadDashboardChrome: mockLoadDashboardChrome }));
vi.mock("@/lib/blended-learning-jee-form", () => ({ getJeeFormLine: mockGetJeeForm }));
// DraftStatus polls and has its own tests; here only the props it gets matter.
vi.mock("./DraftStatus", () => ({
  DraftStatus: (props: Record<string, unknown>) => {
    mockDraftStatus(props);
    return <div data-testid="draft-status" />;
  },
}));

import MenteeDetailPage from "./page";

const MENTOR = {
  kind: "mentor", role: "blended_mentor", readOnly: false,
  actorEmail: "faizan@avantifellows.org", mentorUserId: 9001,
};
const BLENDED_ADMIN = {
  kind: "admin", role: "blended_admin", readOnly: false,
  actorEmail: "juned@avantifellows.org",
};
const READ_ONLY_ADMIN = { ...BLENDED_ADMIN, readOnly: true, actorEmail: "viewer@avantifellows.org" };

const MENTEE: MenteeDetail = {
  studentId: 501,
  name: "Ira Sharma",
  gender: "Female",
  grade: 12,
  programName: "STP Voucher Delhi",
  phone: "+91 98765 43210",
  whatsappPhone: null,
  profileDocUrl: null,
  screenerUrl: null,
  screenerFeedbackDue: false,
  openDraft: null,
  history: [],
  openActionItems: [],
  mentor: { userId: 9001, firstName: "Faizan" },
  viewOnly: false,
};

type Conversation = Extract<MenteeDetail["history"][number], { kind: "conversation" }>;

function conversation(overrides: Partial<Conversation> = {}): Conversation {
  return {
    kind: "conversation", id: 12, occurredOn: "2026-10-20", mode: "call", spokeWith: "student", durationMinutes: 20,
    summary: "Planned the week.", hasNotes: false, hasRecording: false, hasTranscript: false, photoCount: 0,
    actionItems: [], flags: [], screenerUsed: null, screenerFeedback: null,
    ...overrides,
  };
}

const JEE_FORM = { current: null, earlier: [], reminderItems: [], passwordSaved: false, sessionsApplied: [] };

function signedInAs(access: { actorEmail: string }) {
  mockGetServerSession.mockResolvedValue({ user: { email: access.actorEmail } });
  mockGetBlendedLearningAccess.mockResolvedValue(access);
}

function renderPage(id = "501", from?: string) {
  return MenteeDetailPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({ from }) }).then((page) =>
    render(page)
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockGetMenteeDetail.mockResolvedValue(MENTEE);
  mockGetDraftStatus.mockResolvedValue(null);
  mockLoadDashboardChrome.mockResolvedValue(null);
  mockGetJeeForm.mockResolvedValue(JEE_FORM);
  // ConversationPhotos loads its photos as it mounts.
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ photos: [] }))));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("MenteeDetailPage", () => {
  it("sends a signed-out visitor to sign-in", async () => {
    mockGetServerSession.mockResolvedValue(null);
    await expect(renderPage()).rejects.toThrow("REDIRECT:/");
  });

  it("shows the not-found page for a non-numeric id, without reading", async () => {
    signedInAs(MENTOR);
    await expect(renderPage("abc")).rejects.toThrow("NOT_FOUND");
    expect(mockGetMenteeDetail).not.toHaveBeenCalled();
  });

  it("shows the not-found page for a Mentee out of scope", async () => {
    signedInAs(MENTOR);
    mockGetMenteeDetail.mockResolvedValue(null);

    await expect(renderPage("601")).rejects.toThrow("NOT_FOUND");
    expect(mockGetMenteeDetail).toHaveBeenCalledWith(MENTOR, 601);
    expect(mockGetDraftStatus).not.toHaveBeenCalled();
  });

  it("shows a Mentor the name, profile line, contact and links, with the way to log", async () => {
    signedInAs(MENTOR);
    mockGetMenteeDetail.mockResolvedValue({
      ...MENTEE,
      whatsappPhone: "91234 56789",
      profileDocUrl: "https://docs.example/ira",
      screenerUrl: "https://forms.example/screener",
    });

    await renderPage();

    expect(screen.getByRole("heading", { level: 1, name: "Ira Sharma" })).toBeInTheDocument();
    expect(screen.getByText("Grade 12")).toBeInTheDocument();
    expect(screen.getByText("Voucher DL")).toBeInTheDocument();
    expect(screen.getByText("Female")).toBeInTheDocument();
    const contact = screen.getByRole("region", { name: "Contact" });
    expect(within(contact).getByRole("link", { name: "+91 98765 43210" })).toHaveAttribute("href", "tel:+91 98765 43210");
    expect(within(contact).getByText("WhatsApp 91234 56789")).toBeInTheDocument();
    const profileDoc = screen.getByRole("link", { name: "Profile doc (opens in a new tab)" });
    expect(profileDoc).toHaveAttribute("href", "https://docs.example/ira");
    expect(profileDoc).toHaveAttribute("target", "_blank");
    expect(screen.getByRole("link", { name: "Screener form (opens in a new tab)" })).toHaveAttribute(
      "href",
      "https://forms.example/screener"
    );
    expect(screen.getByRole("link", { name: "Log conversation" })).toHaveAttribute(
      "href",
      "/blended-learning/students/501/log"
    );
    expect(screen.getByRole("link", { name: "Back to students" })).toHaveAttribute("href", "/blended-learning");
    expect(screen.queryByText(/Mentee/)).not.toBeInTheDocument();
    expect(screen.queryByTestId("draft-status")).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Open Action Items" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Conversations in app (0)" })).toBeInTheDocument();
    expect(screen.getByText("No conversations yet")).toBeInTheDocument();
    expect(screen.getByText("Log the first one to start this student's history.")).toBeInTheDocument();
  });

  it("shows a sparse profile without a grade, contact number or links", async () => {
    signedInAs(MENTOR);
    mockGetMenteeDetail.mockResolvedValue({
      ...MENTEE, grade: null, programName: null, gender: null, phone: null, screenerUrl: "https://forms.example/s",
    });

    await renderPage();

    expect(screen.queryByText(/Grade/)).not.toBeInTheDocument();
    expect(screen.getByText("No contact number")).toBeInTheDocument();
    expect(screen.queryByText(/WhatsApp/)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Profile doc/ })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Screener form/ })).toBeInTheDocument();
  });

  it("gives a Mentor an open draft they can manage and review, with its retry offer", async () => {
    signedInAs(MENTOR);
    mockGetMenteeDetail.mockResolvedValue({ ...MENTEE, openDraft: { id: 41, state: "failed" } });
    mockGetDraftStatus.mockResolvedValue({ id: 41, state: "failed", retryOffered: true });

    await renderPage();

    expect(mockGetDraftStatus).toHaveBeenCalledWith(MENTOR, 41);
    expect(mockDraftStatus).toHaveBeenCalledWith({
      draftId: 41,
      initialState: "failed",
      initialRetryOffered: true,
      canManage: true,
      reviewHref: "/blended-learning/students/501/log",
      hideActions: false,
    });
  });

  it("sends a Mentor back to their own list, or to their Flags tab when they came from it", async () => {
    signedInAs(MENTOR);

    await renderPage("501", "elsewhere");
    expect(screen.getByRole("link", { name: "Back to students" })).toHaveAttribute("href", "/blended-learning");
    expect(mockLoadDashboardChrome).toHaveBeenCalledWith(MENTOR);

    await renderPage("501", "flags");
    expect(screen.getByRole("link", { name: "Back to flags" })).toHaveAttribute("href", "/blended-learning?tab=flags");
  });

  it.each([
    ["no origin", undefined],
    ["an unknown origin", "elsewhere"],
  ])("sends an admin with %s back to the Student's Mentor's list", async (_case, from) => {
    signedInAs(BLENDED_ADMIN);

    await renderPage("501", from);

    expect(screen.getByRole("link", { name: "Back to Faizan's students" })).toHaveAttribute(
      "href",
      "/blended-learning/mentors/9001"
    );
    expect(screen.queryByRole("link", { name: "Back to students" })).not.toBeInTheDocument();
  });

  describe("a supervisor on a supervised Mentor's Mentee", () => {
    const SUPERVISOR = { ...MENTOR, actorEmail: "lead@test.local", supervisedMentorUserIds: [9002] };
    const SUPERVISED: MenteeDetail = {
      ...MENTEE,
      studentId: 502,
      openDraft: { id: 42, state: "failed" },
      mentor: { userId: 9002, firstName: "Reportee" },
      viewOnly: true,
    };

    beforeEach(() => {
      signedInAs(SUPERVISOR);
      mockGetMenteeDetail.mockResolvedValue(SUPERVISED);
      mockGetDraftStatus.mockResolvedValue({ id: 42, state: "failed", retryOffered: false });
    });

    it("shows the page view only: no way to log, review or manage the draft, not even disabled", async () => {
      await renderPage("502");

      expect(screen.getByRole("heading", { level: 1, name: "Ira Sharma" })).toBeInTheDocument();
      expect(screen.getByRole("note")).toHaveTextContent("View only. Reportee mentors this student");
      expect(screen.queryByRole("link", { name: "Log conversation" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Log conversation" })).not.toBeInTheDocument();
      expect(screen.queryByText("Log the first one to start this student's history.")).not.toBeInTheDocument();
      expect(mockDraftStatus).toHaveBeenCalledWith(
        expect.objectContaining({ canManage: false, reviewHref: null, initialRetryOffered: false, hideActions: true })
      );
    });

    it("shows the JEE status only: Filled or Not filled with its reasons and date, nothing to record or reveal", async () => {
      mockGetMenteeDetail.mockResolvedValue({
        ...SUPERVISED,
        openActionItems: [
          { id: 130, text: "JEE Form Filling (Reminder)", owner: "student", agreedOn: "2026-10-25", source: "common", jeeReminder: true },
        ],
      });
      mockGetJeeForm.mockResolvedValue({
        statusOnly: true,
        current: { status: "not_filled", reasons: ["not_aware"], recordedOn: "2026-11-10" },
      });

      await renderPage("502");

      expect(mockGetJeeForm).toHaveBeenCalledWith(SUPERVISOR, 502);
      const line = screen.getByRole("region", { name: "JEE Main 2027 form" });
      expect(within(line).getByText("Not filled")).toBeInTheDocument();
      expect(within(line).getByText("Not aware about the exam")).toBeInTheDocument();
      expect(within(line).getByText(/^Recorded/)).toHaveTextContent("Recorded 10 Nov 2026");
      expect(within(line).getByRole("link", { name: "View in JEE tab" })).toHaveAttribute(
        "href",
        "/blended-learning/jee-form?student=502"
      );
      expect(within(line).queryByRole("button")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /password/i })).not.toBeInTheDocument();
      const items = screen.getByRole("region", { name: "Open Action Items" });
      expect(within(items).getByRole("link", { name: "View in JEE tab" })).toBeInTheDocument();
    });

    it("shows a supervised Mentee's Filled status with no application number", async () => {
      mockGetJeeForm.mockResolvedValue({ statusOnly: true, current: { status: "filled", reasons: [], recordedOn: "2026-11-10" } });

      await renderPage("502");

      const line = screen.getByRole("region", { name: "JEE Main 2027 form" });
      expect(within(line).getByText("Filled")).toBeInTheDocument();
      expect(within(line).queryByText(/App no\./)).not.toBeInTheDocument();
      expect(within(line).queryByText(/Session/)).not.toBeInTheDocument();
    });

    it("sends them back to the supervised Mentor's list, or to Flags when they came from it", async () => {
      await renderPage("502");
      expect(screen.getByRole("link", { name: "Back to Reportee's students" })).toHaveAttribute(
        "href",
        "/blended-learning/mentors/9002"
      );

      await renderPage("502", "flags");
      expect(screen.getByRole("link", { name: "Back to flags" })).toHaveAttribute("href", "/blended-learning?tab=flags");
    });
  });

  it("sends a team lead back to their My Students tab from their own Mentee", async () => {
    signedInAs({ ...MENTOR, actorEmail: "lead@test.local", supervisedMentorUserIds: [9002] });

    await renderPage();

    expect(screen.queryByRole("note")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to students" })).toHaveAttribute("href", "/blended-learning?tab=students");
  });

  it("sends an admin who came from the Flags tab back to it", async () => {
    signedInAs(BLENDED_ADMIN);

    await renderPage("501", "flags");

    expect(screen.getByRole("link", { name: "Back to flags" })).toHaveAttribute("href", "/blended-learning?tab=flags");
  });

  it("shows an LMS admin the Student inside the dashboard, Blended Learning tab selected", async () => {
    const access = { ...BLENDED_ADMIN, role: "admin", actorEmail: "admin@avantifellows.org" };
    signedInAs(access);
    mockLoadDashboardChrome.mockResolvedValue({
      email: "admin@avantifellows.org",
      permission: { email: "admin@avantifellows.org", level: 3, role: "admin" },
      totalCount: 0,
      features: { hasPMAccess: true, canViewVisitSummary: false, showCurriculumSummary: false, canViewHolisticAdmin: false },
      view: "centres",
      showViews: true,
    });

    await renderPage();

    expect(mockLoadDashboardChrome).toHaveBeenCalledWith(access);
    expect(screen.getByRole("banner")).toHaveTextContent("Admin access");
    expect(screen.queryByText("Blended Learning Admin")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Blended Learning" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Physical Centres" })).toHaveAttribute("href", "/dashboard?view=centres");
    expect(screen.getByRole("heading", { level: 1, name: "Ira Sharma" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Faizan's students" })).toBeInTheDocument();
  });

  // Every Blended Learning Admin is view only, read-only or not.
  it.each([
    ["a Blended Learning Admin", BLENDED_ADMIN],
    ["an LMS admin", { ...BLENDED_ADMIN, role: "admin" }],
    ["a read-only Blended Learning Admin", READ_ONLY_ADMIN],
  ])("shows %s the draft without controls or the way to log", async (_case, access) => {
    signedInAs(access);
    mockGetMenteeDetail.mockResolvedValue({ ...MENTEE, openDraft: { id: 41, state: "ready" } });

    await renderPage();

    // The status read found nothing, so no retry is offered.
    expect(mockDraftStatus).toHaveBeenCalledWith({
      draftId: 41,
      initialState: "ready",
      initialRetryOffered: false,
      canManage: false,
      reviewHref: null,
      hideActions: false,
    });
    // The Mentor's layout, view only: Log conversation stays in place, disabled.
    expect(screen.queryByRole("link", { name: "Log conversation" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Log conversation" })).toBeDisabled();
    expect(screen.getByText("No conversations yet")).toBeInTheDocument();
    expect(screen.queryByText(/Log the first one/)).not.toBeInTheDocument();
  });

  it.each([
    ["a Mentor", MENTOR],
    ["a Blended Learning Admin", BLENDED_ADMIN],
  ])("shows %s the Open Action Items above the Conversations, after any draft", async (_case, access) => {
    signedInAs(access);
    mockGetMenteeDetail.mockResolvedValue({
      ...MENTEE,
      openDraft: { id: 41, state: "ready" },
      openActionItems: [{ id: 120, text: "Revise optics", owner: "student", agreedOn: "2026-10-20", source: "conversation" }],
    });

    await renderPage();

    const draft = screen.getByTestId("draft-status");
    const items = screen.getByRole("region", { name: "Open Action Items" });
    const history = screen.getByRole("region", { name: "History" });
    expect(draft.compareDocumentPosition(items) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(items.compareDocumentPosition(history) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  describe("the Profile Doc's latest entry", () => {
    const PROFILE_DOC_ENTRY = {
      kind: "profile_doc" as const,
      id: 0 as const,
      occurredOn: "2026-09-17",
      summary: "Synthetic: planned the mocks.",
      actionItems: [
        { id: 201, text: "Synthetic: revise optics", owner: "student" as const, status: "open" as const },
        { id: 202, text: "Synthetic: pay the hostel fee", owner: "parent" as const, status: "done" as const },
      ],
      profileDocUrl: "https://docs.example/ira",
    };

    it.each([
      ["a Mentor", MENTOR],
      ["a read-only Blended Learning Admin", READ_ONLY_ADMIN],
    ])("shows %s the entry in the history at its date, laid out as a Conversation, not counted as one", async (_label, access) => {
      signedInAs(access);
      mockGetMenteeDetail.mockResolvedValue({
        ...MENTEE,
        history: [conversation({ id: 12 }), PROFILE_DOC_ENTRY],
        openActionItems: [
          { id: 201, text: "Synthetic: revise optics", owner: "student", agreedOn: "2026-09-17", source: "profile_doc" },
        ],
      });

      await renderPage();

      expect(screen.queryByRole("region", { name: /Profile Doc/ })).not.toBeInTheDocument();
      const history = screen.getByRole("region", { name: "History" });
      expect(within(history).getByRole("heading", { level: 2, name: "Conversations in app (1)" })).toBeInTheDocument();
      const entries = within(history).getAllByRole("article");
      expect(entries).toHaveLength(2);
      const entry = within(entries[1]);
      expect(entry.getByRole("heading", { level: 3, name: "17 Sept 2026" })).toBeInTheDocument();
      expect(entry.getByText("From Profile Doc")).toBeInTheDocument();
      expect(entry.getAllByRole("heading", { level: 4 }).map((heading) => heading.textContent)).toEqual([
        "Summary",
        "Action items",
      ]);
      expect(entry.getByText("Synthetic: planned the mocks.")).toBeInTheDocument();
      const items = within(entry.getByRole("list", { name: "Action Items" })).getAllByRole("listitem");
      expect(items.map((item) => item.textContent)).toEqual([
        "StudentSynthetic: revise opticsOpen",
        "ParentSynthetic: pay the hostel feeDone",
      ]);
      expect(entry.queryByRole("checkbox")).not.toBeInTheDocument();
      expect(entry.getByRole("link", { name: "Open Profile Doc (opens in a new tab)" })).toHaveAttribute(
        "href",
        "https://docs.example/ira"
      );
      const open = screen.getByRole("region", { name: "Open Action Items" });
      expect(within(open).getByText("From Profile Doc · 17 Sept 2026")).toBeInTheDocument();
    });

    it("leaves out the summary and link when the entry has none", async () => {
      signedInAs(MENTOR);
      mockGetMenteeDetail.mockResolvedValue({
        ...MENTEE,
        history: [{ ...PROFILE_DOC_ENTRY, summary: null, profileDocUrl: null }],
      });

      await renderPage();

      const history = screen.getByRole("region", { name: "History" });
      expect(within(history).getByRole("heading", { level: 2, name: "Conversations in app (0)" })).toBeInTheDocument();
      const entry = within(within(history).getByRole("article"));
      expect(entry.getAllByRole("heading", { level: 4 }).map((heading) => heading.textContent)).toEqual(["Action items"]);
      expect(entry.queryByRole("link")).not.toBeInTheDocument();
    });
  });

  it("lists Open Action Items with their owner and when they were agreed", async () => {
    signedInAs(MENTOR);
    mockGetMenteeDetail.mockResolvedValue({
      ...MENTEE,
      openActionItems: [
        { id: 120, text: "Revise optics", owner: "student", agreedOn: "2026-10-20", source: "conversation" },
      ],
    });

    await renderPage();

    const section = screen.getByRole("region", { name: "Open Action Items" });
    expect(within(section).getByText("Student")).toBeInTheDocument();
    expect(within(section).getByText("Revise optics")).toBeInTheDocument();
    expect(within(section).getByText("From 20 Oct 2026")).toBeInTheDocument();
    expect(within(section).queryByText(/Due/)).not.toBeInTheDocument();
    expect(within(section).queryByText("From program")).not.toBeInTheDocument();
  });

  it("tags an Open Action Item pushed by an admin as From program, dated when it was added", async () => {
    signedInAs(MENTOR);
    mockGetMenteeDetail.mockResolvedValue({
      ...MENTEE,
      openActionItems: [
        { id: 130, text: "Fill in the scholarship form", owner: "student", agreedOn: "2026-10-25", source: "common" },
        { id: 120, text: "Revise optics", owner: "student", agreedOn: "2026-10-20", source: "conversation" },
      ],
    });

    await renderPage();

    const [pushed, agreed] = within(screen.getByRole("region", { name: "Open Action Items" })).getAllByRole("listitem");
    expect(within(pushed).getByText("From program")).toBeInTheDocument();
    expect(pushed).toHaveTextContent("Fill in the scholarship formFrom programAdded 25 Oct 2026");
    expect(within(agreed).queryByText("From program")).not.toBeInTheDocument();
    expect(agreed).toHaveTextContent("From 20 Oct 2026");
  });

  it("shows the history newest first: Attempts with their note, Conversations with labelled sections", async () => {
    signedInAs(MENTOR);
    mockGetMenteeDetail.mockResolvedValue({
      ...MENTEE,
      history: [
        conversation({
          id: 12,
          mode: "in_person",
          spokeWith: "both",
          durationMinutes: 35,
          hasNotes: true,
          hasRecording: true,
          hasTranscript: true,
          photoCount: 2,
          actionItems: [
            { id: 120, text: "Revise optics", owner: "student", status: "open" },
            { id: 121, text: "Share notes", owner: "mentor", status: "done" },
          ],
          flags: [
            { recipient: "emotional_wellbeing", comment: "Seemed anxious" },
            { recipient: "physics", comment: null },
          ],
        }),
        { kind: "attempt", id: 11, occurredOn: "2026-10-18", note: "No answer" },
        { kind: "attempt", id: 10, occurredOn: "2026-10-17", note: null },
      ],
    });

    await renderPage();

    const history = screen.getByRole("region", { name: "History" });
    // Only Conversations count; Attempts are still listed.
    expect(within(history).getByRole("heading", { level: 2, name: "Conversations in app (1)" })).toBeInTheDocument();
    const entries = within(history).getAllByRole("article");
    expect(entries).toHaveLength(3);

    const latest = within(entries[0]);
    expect(latest.getByRole("heading", { level: 3, name: "20 Oct 2026" })).toBeInTheDocument();
    expect(latest.getByText("In person · 35 min · Spoke with student and parent")).toBeInTheDocument();
    expect(latest.getAllByRole("heading", { level: 4 }).map((heading) => heading.textContent)).toEqual([
      "Summary",
      "Action items",
      "Photos",
      "Flag note for Shalini",
    ]);
    expect(latest.getByText("Planned the week.")).toBeInTheDocument();
    const items = within(latest.getByRole("list", { name: "Action Items" })).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual(["StudentRevise opticsOpen", "MentorShare notesDone"]);
    expect(items[0]).not.toHaveTextContent(/Due/);
    expect(latest.getByText("Share notes")).toHaveClass("line-through");
    // Flags are chips in the entry header; only commented flags get a note.
    const chips = within(latest.getByRole("list", { name: "Mentor Flags" })).getAllByRole("listitem");
    expect(chips.map((chip) => chip.textContent)).toEqual(["Flagged to Shalini", "Flagged to Physics teacher"]);
    expect(latest.getByRole("list", { name: "Mentor Flags" }).closest("header")).not.toBeNull();
    expect(latest.getByText("Seemed anxious")).toBeInTheDocument();
    expect(latest.queryByText(/Flag note for the Physics teacher/)).not.toBeInTheDocument();
    expect(latest.getByText("Loading photos…")).toBeInTheDocument();
    expect(latest.getByRole("button", { name: "Show notes" })).toBeInTheDocument();
    // A Mentor never gets the Call Recording.
    expect(latest.queryByRole("region", { name: "Call Recording" })).not.toBeInTheDocument();

    const attempt = within(entries[1]);
    expect(attempt.getByRole("heading", { level: 3, name: "18 Oct 2026" })).toBeInTheDocument();
    expect(attempt.getByText("Attempt")).toBeInTheDocument();
    expect(attempt.getByText("Unreachable")).toBeInTheDocument();
    expect(attempt.getByText("No answer")).toBeInTheDocument();
    // An Attempt without a note shows only its header.
    expect(entries[2].querySelectorAll("p")).toHaveLength(1);
  });

  it("shows a done Common Action Item in the Conversation that ticked it, tagged From program", async () => {
    signedInAs(MENTOR);
    mockGetMenteeDetail.mockResolvedValue({
      ...MENTEE,
      history: [
        conversation({
          actionItems: [
            { id: 120, text: "Revise optics", owner: "student", status: "open" },
            { id: 132, text: "Fill in the scholarship form", owner: "parent", status: "done", source: "common" },
          ],
        }),
      ],
    });

    await renderPage();

    const [agreed, pushed] = within(within(screen.getByRole("article")).getByRole("list", { name: "Action Items" })).getAllByRole(
      "listitem"
    );
    expect(pushed).toHaveTextContent("ParentFill in the scholarship formFrom programDone");
    expect(within(pushed).getByText("Fill in the scholarship form")).toHaveClass("line-through");
    // The tag sits under the text, not struck through.
    expect(within(pushed).getByText("From program").closest(".line-through")).toBeNull();
    expect(within(agreed).queryByText("From program")).not.toBeInTheDocument();
  });

  it("shows a plain Conversation with None agreed and no flag, photo or notes sections", async () => {
    signedInAs(MENTOR);
    mockGetMenteeDetail.mockResolvedValue({ ...MENTEE, history: [conversation()] });

    await renderPage();

    const entry = within(screen.getByRole("article"));
    expect(entry.getByText("Call · 20 min · Spoke with student")).toBeInTheDocument();
    expect(entry.getByRole("heading", { level: 4, name: "Action items" })).toBeInTheDocument();
    expect(entry.getByText("None agreed.")).toBeInTheDocument();
    expect(entry.queryByRole("list", { name: "Action Items" })).not.toBeInTheDocument();
    expect(entry.queryByRole("list", { name: "Mentor Flags" })).not.toBeInTheDocument();
    expect(entry.queryByRole("heading", { name: "Photos" })).not.toBeInTheDocument();
    expect(entry.queryByText(/Flag note/)).not.toBeInTheDocument();
    expect(entry.queryByText("Loading photos…")).not.toBeInTheDocument();
    expect(entry.queryByRole("button", { name: "Show notes" })).not.toBeInTheDocument();
  });

  it.each([
    ["a Mentor", MENTOR],
    ["a read-only Blended Learning Admin", READ_ONLY_ADMIN],
  ])("shows %s that the screener was used, with the ratings on the Conversation that gave them", async (_who, who) => {
    signedInAs(who);
    mockGetMenteeDetail.mockResolvedValue({
      ...MENTEE,
      history: [
        conversation({ id: 14, screenerUsed: true }),
        conversation({ id: 13, screenerUsed: true, screenerFeedback: { helpedUnderstand: 4, moreComfortable: 1 } }),
        conversation({ id: 12, screenerUsed: false }),
      ],
    });

    await renderPage();

    const [later, gave, unused] = screen.getAllByRole("article").map((article) => within(article));
    expect(later.getByText("Screener form used")).toBeInTheDocument();
    expect(later.queryAllByRole("term")).toHaveLength(0);
    expect(gave.getByText("Screener form used")).toBeInTheDocument();
    const ratings = gave.getAllByRole("term").map((term) => [term.textContent, term.nextElementSibling?.textContent]);
    expect(ratings).toEqual([
      ["Did the screener help you understand this student better?", "4 / 5"],
      ["Did the student seem more comfortable talking to you than before?", "1 / 5"],
    ]);
    expect(unused.queryByText("Screener form used")).not.toBeInTheDocument();
    expect(unused.queryByRole("heading", { name: "Screener" })).not.toBeInTheDocument();
  });

  it("gives a Blended Learning Admin the recording or transcript of a Conversation that has one", async () => {
    signedInAs(BLENDED_ADMIN);
    mockGetMenteeDetail.mockResolvedValue({
      ...MENTEE,
      history: [
        conversation({ id: 14, hasTranscript: true }),
        conversation({ id: 13, hasRecording: true }),
        conversation({ id: 12 }),
      ],
    });

    await renderPage();

    const [transcriptOnly, recordingOnly, neither] = screen.getAllByRole("article").map((article) => within(article));
    expect(transcriptOnly.getByRole("button", { name: "Show transcript" })).toBeInTheDocument();
    expect(transcriptOnly.queryByRole("button", { name: "Play recording" })).not.toBeInTheDocument();
    expect(recordingOnly.getByRole("button", { name: "Play recording" })).toBeInTheDocument();
    expect(recordingOnly.queryByRole("button", { name: "Show transcript" })).not.toBeInTheDocument();
    expect(neither.queryByRole("region", { name: "Call Recording" })).not.toBeInTheDocument();
  });

  describe("the JEE form status line", () => {
    const FILLED = {
      id: 3, status: "filled" as const, applicationNumber: "270310000001", hasConfirmation: false, reasons: [],
      details: null, recordedOn: "2026-11-10", flagRaised: false,
    };
    const NOT_FILLED = {
      ...FILLED, status: "not_filled" as const, applicationNumber: null, reasons: ["not_aware" as const, "other" as const],
      details: "Moving", flagRaised: true,
    };
    const line = () => screen.getByRole("region", { name: "JEE Main 2027 form" });

    it.each([
      ["a Mentor", MENTOR, "Fill in JEE tab"],
      ["a team lead on their own Mentee", { ...MENTOR, actorEmail: "lead@test.local", supervisedMentorUserIds: [9002] }, "Fill in JEE tab"],
      ["a Blended Learning Admin", BLENDED_ADMIN, "View in JEE tab"],
      ["a read-only Blended Learning Admin", READ_ONLY_ADMIN, "View in JEE tab"],
    ] as const)("shows %s Not recorded and links to the Student's row in the JEE Form tab", async (_who, access, link) => {
      signedInAs(access);

      await renderPage();

      expect(mockGetJeeForm).toHaveBeenCalledWith(access, 501);
      expect(within(line()).getByText("Not recorded")).toBeInTheDocument();
      expect(within(line()).getByRole("link", { name: link })).toHaveAttribute("href", "/blended-learning/jee-form?student=501");
      // The form itself lives in the JEE Form tab.
      expect(within(line()).queryByRole("radio")).not.toBeInTheDocument();
      expect(within(line()).queryByRole("button")).not.toBeInTheDocument();
    });

    it("shows Filled with the application number and the sessions applied, and Update for a recorder", async () => {
      signedInAs(MENTOR);
      mockGetJeeForm.mockResolvedValue({
        current: FILLED,
        earlier: [],
        reminderItems: [],
        passwordSaved: false,
        sessionsApplied: [1, 2],
      });

      await renderPage();

      expect(within(line()).getByText("Filled")).toBeInTheDocument();
      expect(within(line()).getByText("270310000001")).toHaveClass("font-mono");
      expect(within(line()).getByText("1, 2")).toHaveClass("font-mono");
      expect(within(line()).getByText("1, 2").previousElementSibling).toHaveTextContent("Sessions");
      expect(within(line()).getByText(/^Recorded/)).toHaveTextContent("Recorded 10 Nov 2026");
      expect(within(line()).getByRole("link", { name: "Update in JEE tab" })).toBeInTheDocument();
    });

    it("shows Not filled with its reasons", async () => {
      signedInAs(MENTOR);
      mockGetJeeForm.mockResolvedValue({
        current: NOT_FILLED,
        earlier: [],
        reminderItems: [],
        passwordSaved: false,
        sessionsApplied: [1],
      });

      await renderPage();

      expect(within(line()).getByText("Not filled")).toBeInTheDocument();
      expect(within(line()).getByText("Not aware about the exam; Other")).toBeInTheDocument();
      // Sessions are a Filled detail only.
      expect(within(line()).queryByText(/Session/)).not.toBeInTheDocument();
    });

    it("still renders the page when the status fails to load, without logging what failed", async () => {
      signedInAs(MENTOR);
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      mockGetJeeForm.mockRejectedValue(Object.assign(new Error("relation does not exist"), { name: "DatabaseError" }));

      await renderPage();

      expect(screen.getByRole("heading", { name: "Ira Sharma" })).toBeInTheDocument();
      expect(within(line()).getByText("Can't be shown right now")).toBeInTheDocument();
      expect(within(line()).getByRole("link", { name: "Fill in JEE tab" })).toBeInTheDocument();
      expect(error).toHaveBeenCalledWith("Failed to load the JEE form status:", "DatabaseError");
      error.mockRestore();
    });

    it.each([
      ["a Mentor", MENTOR, "Fill in JEE tab"],
      ["a Blended Learning Admin", BLENDED_ADMIN, "View in JEE tab"],
    ] as const)("links the JEE Form Filling (Reminder) Open Action Item to the JEE Form tab for %s", async (_who, access, link) => {
      signedInAs(access);
      mockGetMenteeDetail.mockResolvedValue({
        ...MENTEE,
        openActionItems: [
          { id: 130, text: "JEE Form Filling (Reminder)", owner: "student", agreedOn: "2026-10-25", source: "common", jeeReminder: true },
          { id: 120, text: "Revise optics", owner: "student", agreedOn: "2026-10-20", source: "conversation" },
        ],
      });

      await renderPage();

      const [reminder, other] = within(screen.getByRole("region", { name: "Open Action Items" })).getAllByRole("listitem");
      expect(within(reminder).getByRole("link", { name: link })).toHaveAttribute(
        "href",
        "/blended-learning/jee-form?student=501"
      );
      expect(within(other).queryByRole("link")).not.toBeInTheDocument();
    });
  });

  it("renders ConversationTestInsight inside a Conversation with a linked Test Insight and omits it otherwise", async () => {
    signedInAs(MENTOR);
    mockGetMenteeDetail.mockResolvedValue({
      ...MENTEE,
      history: [
        conversation({
          id: 21,
          testInsight: { requestKey: "bl-req-21", requestedAt: "2026-12-16T05:30:00Z", testCount: 3 },
        }),
        conversation({ id: 20, testInsight: null }),
      ],
    });

    await renderPage();

    const [withInsight, withoutInsight] = screen.getAllByRole("article").map((article) => within(article));
    expect(withInsight.getByText("Test Insight")).toBeInTheDocument();
    expect(withInsight.getByText("Made 16 Dec 2026 · from 3 tests")).toBeInTheDocument();
    expect(withInsight.getByRole("button", { name: "View" })).toBeInTheDocument();
    expect(withoutInsight.queryByText("Test Insight")).not.toBeInTheDocument();
  });
});
