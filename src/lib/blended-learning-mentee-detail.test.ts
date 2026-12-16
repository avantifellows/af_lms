import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockBlendedStudentScope } = vi.hoisted(() => ({ mockBlendedStudentScope: vi.fn() }));

vi.mock("./db", () => ({ query: vi.fn() }));
vi.mock("./s3", () => ({ getObjectText: vi.fn(), headObject: vi.fn(), presignDocumentPage: vi.fn() }));
vi.mock("./blended-learning-access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./blended-learning-access")>()),
  blendedStudentScope: mockBlendedStudentScope,
}));

import { query } from "./db";
import type { BlendedLearningAccess } from "./blended-learning-access";
import { getMenteeDetail } from "./blended-learning-mentee-detail";

const mockQuery = vi.mocked(query);

const MENTOR: BlendedLearningAccess = {
  kind: "mentor", role: "blended_mentor", readOnly: false,
  actorEmail: "faizan@avantifellows.org", mentorUserId: 9001,
};

type Rows = { profile: unknown[]; entries?: unknown[]; actionItems?: unknown[]; flags?: unknown[] };

// Answer each of getMenteeDetail's reads by the table it selects from.
function givenRows({ profile, entries = [], actionItems = [], flags = [] }: Rows) {
  mockQuery.mockImplementation(async (sql: string) => {
    if (sql.includes("FROM blended_learning_mentor_mentee_mappings")) return profile;
    if (sql.includes("FROM blended_learning_conversations")) return entries;
    if (sql.includes("FROM blended_learning_action_items")) return actionItems;
    if (sql.includes("FROM blended_learning_mentor_flags")) return flags;
    throw new Error(`Unexpected query: ${sql}`);
  });
}

const PROFILE = {
  first_name: "Ira", last_name: "Sharma", gender: "Female", grade: "12", program_name: "STP Voucher Delhi",
  phone: "+91 98765 43210", whatsapp_phone: "9876543210",
  profile_doc_url: "  https://docs.example/ira  ", screener_url: "   ",
  open_draft_id: null, open_draft_state: null,
  mentor_user_id: "9001", mentor_first_name: "Faizan",
};

function entry(overrides: Record<string, unknown>) {
  return {
    id: "1", kind: "conversation", occurred_on: "2026-10-20", mode: "call", spoke_with: "student",
    duration_minutes: "20", summary: "Summary", attempt_note: null,
    has_notes: false, has_recording: false, has_transcript: false, photo_count: "0",
    screener_used: null, helped_understand: null, more_comfortable: null,
    ...overrides,
  };
}

beforeEach(() => {
  mockQuery.mockReset();
  mockBlendedStudentScope.mockReset();
  mockBlendedStudentScope.mockResolvedValue("full");
});

describe("getMenteeDetail", () => {
  it("gives nothing for a Student out of the actor's scope, without reading", async () => {
    mockBlendedStudentScope.mockResolvedValue(null);

    expect(await getMenteeDetail(MENTOR, 601)).toBeNull();
    expect(mockBlendedStudentScope).toHaveBeenCalledWith(MENTOR, 601);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("marks a supervised Mentor's Mentee view only, with that Mentor named", async () => {
    mockBlendedStudentScope.mockResolvedValue("view_only");
    givenRows({ profile: [{ ...PROFILE, mentor_user_id: "9002", mentor_first_name: "Reportee" }] });

    expect(await getMenteeDetail(MENTOR, 502)).toMatchObject({
      viewOnly: true,
      mentor: { userId: 9002, firstName: "Reportee" },
    });
  });

  it("gives nothing when the Student has no active Mapping profile row", async () => {
    givenRows({ profile: [] });

    expect(await getMenteeDetail(MENTOR, 501)).toBeNull();
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(mockQuery.mock.calls[0][1]).toEqual([501, "2026-2027"]);
  });

  it("maps the profile: name, numeric grade, one contact number, trimmed links and no draft", async () => {
    givenRows({ profile: [PROFILE] });

    expect(await getMenteeDetail(MENTOR, 501)).toEqual({
      studentId: 501,
      name: "Ira Sharma",
      gender: "Female",
      grade: 12,
      programName: "STP Voucher Delhi",
      phone: "+91 98765 43210",
      // Same last ten digits as `phone`, so it is not shown twice.
      whatsappPhone: null,
      profileDocUrl: "https://docs.example/ira",
      screenerUrl: null,
      screenerFeedbackDue: false,
      openDraft: null,
      openActionItems: [],
      history: [],
      mentor: { userId: 9001, firstName: "Faizan" },
      viewOnly: false,
    });
  });

  describe("the Profile Doc's latest entry", () => {
    const LEGACY = {
      legacy_last_contact_on: "2026-09-17",
      legacy_conversation_summary: "  Synthetic: planned the mocks.  ",
    };
    const profileDocItem = (overrides: Record<string, unknown>) => ({
      conversation_id: null, from_profile_doc: true, owner: "student", status: "open", added_on: "2026-10-27",
      ...overrides,
    });
    const ITEMS = [
      profileDocItem({ id: "201", text: "Synthetic: revise optics" }),
      profileDocItem({ id: "202", text: "Synthetic: send the plan", owner: "mentor", status: "done" }),
    ];

    it("sits in the history at its date, after the app's entries of that date, and is not a Conversation", async () => {
      givenRows({
        profile: [{ ...PROFILE, ...LEGACY }],
        entries: [
          entry({ id: "12", occurred_on: "2026-10-01" }),
          entry({ id: "11", kind: "attempt", occurred_on: "2026-09-17", mode: null }),
          entry({ id: "10", occurred_on: "2026-09-01" }),
        ],
        actionItems: [
          { conversation_id: "10", from_profile_doc: false, id: "100", text: "Old", owner: "parent", status: "open", added_on: "2026-09-01" },
          ...ITEMS,
        ],
      });

      const detail = await getMenteeDetail(MENTOR, 501);

      expect(detail?.history.map((item) => `${item.kind}-${item.id}`)).toEqual([
        "conversation-12",
        "attempt-11",
        "profile_doc-0",
        "conversation-10",
      ]);
      expect(detail?.history[2]).toEqual({
        kind: "profile_doc",
        id: 0,
        occurredOn: "2026-09-17",
        summary: "Synthetic: planned the mocks.",
        actionItems: [
          { id: 201, text: "Synthetic: revise optics", owner: "student", status: "open" },
          { id: 202, text: "Synthetic: send the plan", owner: "mentor", status: "done" },
        ],
        profileDocUrl: "https://docs.example/ira",
      });
      // Its open items join the others, dated by the entry, newest first.
      expect(detail?.openActionItems).toEqual([
        { id: 201, text: "Synthetic: revise optics", owner: "student", agreedOn: "2026-09-17", source: "profile_doc" },
        { id: 100, text: "Old", owner: "parent", agreedOn: "2026-09-01", source: "conversation" },
      ]);
    });

    it("comes last when it is older than every entry, and alone without any", async () => {
      givenRows({ profile: [{ ...PROFILE, ...LEGACY }], entries: [entry({ id: "12", occurred_on: "2026-10-01" })], actionItems: ITEMS });
      expect((await getMenteeDetail(MENTOR, 501))?.history.map((item) => item.kind)).toEqual(["conversation", "profile_doc"]);

      givenRows({ profile: [{ ...PROFILE, ...LEGACY, profile_doc_url: null }] });
      expect((await getMenteeDetail(MENTOR, 501))?.history).toEqual([
        {
          kind: "profile_doc", id: 0, occurredOn: "2026-09-17", summary: "Synthetic: planned the mocks.",
          actionItems: [], profileDocUrl: null,
        },
      ]);
    });

    it("keeps items without a summary, and needs a date and a summary or an item", async () => {
      givenRows({ profile: [{ ...PROFILE, ...LEGACY, legacy_conversation_summary: null }], actionItems: ITEMS });
      expect((await getMenteeDetail(MENTOR, 501))?.history).toMatchObject([{ kind: "profile_doc", summary: null }]);

      givenRows({ profile: [{ ...PROFILE, ...LEGACY, legacy_conversation_summary: " " }] });
      expect((await getMenteeDetail(MENTOR, 501))?.history).toEqual([]);

      // Without a date, its open items are dated by when they were added.
      givenRows({ profile: [{ ...PROFILE, ...LEGACY, legacy_last_contact_on: null }], actionItems: ITEMS });
      const detail = await getMenteeDetail(MENTOR, 501);
      expect(detail?.history).toEqual([]);
      expect(detail?.openActionItems).toEqual([
        { id: 201, text: "Synthetic: revise optics", owner: "student", agreedOn: "2026-10-27", source: "profile_doc" },
      ]);
    });
  });

  it("keeps a different WhatsApp number, a missing grade and last name, and an open draft", async () => {
    givenRows({
      profile: [{
        ...PROFILE, last_name: null, grade: null, phone: null, whatsapp_phone: " 91234 56789 ",
        profile_doc_url: null, screener_url: "https://forms.example/screener",
        open_draft_id: "41", open_draft_state: "ready",
      }],
    });

    const detail = await getMenteeDetail(MENTOR, 501);

    expect(detail).toMatchObject({
      name: "Ira",
      grade: null,
      phone: null,
      whatsappPhone: "91234 56789",
      profileDocUrl: null,
      screenerUrl: "https://forms.example/screener",
      openDraft: { id: 41, state: "ready" },
    });
  });

  it("treats a draft id without a state as no open draft", async () => {
    givenRows({ profile: [{ ...PROFILE, open_draft_id: 41, open_draft_state: null }] });

    expect((await getMenteeDetail(MENTOR, 501))?.openDraft).toBeNull();
  });

  describe("the Screener", () => {
    const WITH_LINK = { ...PROFILE, screener_url: " https://forms.example/screener " };

    it("puts the answer on each Conversation and the one feedback on the Conversation that gave it", async () => {
      givenRows({
        profile: [WITH_LINK],
        entries: [
          entry({ id: "13", occurred_on: "2026-10-21", screener_used: true }),
          entry({ id: "12", occurred_on: "2026-10-20", screener_used: true, helped_understand: 4, more_comfortable: "2" }),
          entry({ id: "11", occurred_on: "2026-10-19", screener_used: false }),
        ],
      });

      const detail = await getMenteeDetail(MENTOR, 501);

      expect(detail?.history.map((item) => item.kind === "conversation" && [item.screenerUsed, item.screenerFeedback])).toEqual([
        [true, null],
        [true, { helpedUnderstand: 4, moreComfortable: 2 }],
        [false, null],
      ]);
      expect(detail?.screenerUrl).toBe("https://forms.example/screener");
      expect(detail?.screenerFeedbackDue).toBe(false);
      const [sql] = mockQuery.mock.calls.find(([text]) => String(text).includes("FROM blended_learning_conversations"))!;
      expect(sql).toContain("LEFT JOIN blended_learning_screener_feedback feedback ON feedback.conversation_id = c.id");
    });

    it("is due with a Screener link until the Student has feedback, and never without one", async () => {
      givenRows({ profile: [WITH_LINK], entries: [entry({ screener_used: false })] });
      expect((await getMenteeDetail(MENTOR, 501))?.screenerFeedbackDue).toBe(true);

      givenRows({ profile: [PROFILE], entries: [] });
      expect((await getMenteeDetail(MENTOR, 501))?.screenerFeedbackDue).toBe(false);
    });
  });

  it("interleaves Conversations and Attempts newest first with their items, flags and media", async () => {
    givenRows({
      profile: [PROFILE],
      entries: [
        entry({
          id: "12", occurred_on: "2026-10-20", mode: "in_person", spoke_with: "both", duration_minutes: "35",
          summary: "Planned the week.", has_notes: true, has_recording: true, has_transcript: true, photo_count: "2",
        }),
        entry({ id: "11", kind: "attempt", occurred_on: "2026-10-18", attempt_note: "No answer", mode: null }),
        entry({
          id: "10", occurred_on: "2026-10-12", mode: null, spoke_with: null, duration_minutes: 15, summary: null,
        }),
      ],
      actionItems: [
        { conversation_id: "10", from_profile_doc: false, id: "100", text: "Old open item", owner: "parent", status: "open", added_on: "2026-10-12" },
        { conversation_id: "12", from_profile_doc: false, id: "120", text: "Revise optics", owner: "student", status: "open", added_on: "2026-10-20" },
        { conversation_id: 12, from_profile_doc: false, id: 121, text: "Share notes", owner: "mentor", status: "done", added_on: "2026-10-20" },
      ],
      flags: [
        { conversation_id: "12", recipient: "emotional_wellbeing", comment: "Seemed anxious" },
        { conversation_id: "12", recipient: "physics", comment: null },
      ],
    });

    const detail = await getMenteeDetail(MENTOR, 501);

    expect(detail?.history).toEqual([
      {
        kind: "conversation",
        id: 12,
        occurredOn: "2026-10-20",
        mode: "in_person",
        spokeWith: "both",
        durationMinutes: 35,
        summary: "Planned the week.",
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
        screenerUsed: null,
        screenerFeedback: null,
        testInsight: null,
      },
      { kind: "attempt", id: 11, occurredOn: "2026-10-18", note: "No answer" },
      {
        // A Conversation row missing its session details reads with defaults.
        kind: "conversation",
        id: 10,
        occurredOn: "2026-10-12",
        mode: "call",
        spokeWith: "student",
        durationMinutes: 15,
        summary: "",
        hasNotes: false,
        hasRecording: false,
        hasTranscript: false,
        photoCount: 0,
        actionItems: [{ id: 100, text: "Old open item", owner: "parent", status: "open" }],
        flags: [],
        screenerUsed: null,
        screenerFeedback: null,
        testInsight: null,
      },
    ]);
    // Only open items, newest Conversation first, dated by the Conversation.
    expect(detail?.openActionItems).toEqual([
      { id: 120, text: "Revise optics", owner: "student", agreedOn: "2026-10-20", source: "conversation" },
      { id: 100, text: "Old open item", owner: "parent", agreedOn: "2026-10-12", source: "conversation" },
    ]);
  });

  it("lists open Action Items pushed from Common Action Items, tagged and dated when added; a done one joins the history of the Conversation that ticked it", async () => {
    givenRows({
      profile: [PROFILE],
      entries: [
        entry({ id: "12", occurred_on: "2026-10-20" }),
        entry({ id: "10", occurred_on: "2026-10-12" }),
      ],
      actionItems: [
        { conversation_id: "10", from_profile_doc: false, id: "100", text: "Old open item", owner: "parent", status: "open", added_on: "2026-10-12" },
        { conversation_id: "12", from_profile_doc: false, id: "120", text: "Revise optics", owner: "student", status: "open", added_on: "2026-10-20" },
        // Pushed: no Conversation. A done one shows in its ticking Conversation's history.
        { conversation_id: null, from_profile_doc: false, id: "130", text: "JEE Form Filling (Reminder)", owner: "student", status: "open", added_on: "2026-10-25", jee_reminder: true },
        { conversation_id: null, from_profile_doc: false, id: "131", text: "Same day push", owner: "mentor", status: "open", added_on: "2026-10-20" },
        { conversation_id: null, completed_by_conversation_id: "12", from_profile_doc: false, id: "132", text: "Already done", owner: "parent", status: "done", added_on: "2026-10-01" },
        // A done Profile Doc item stays with the Profile Doc entry, not its ticking Conversation.
        { conversation_id: null, completed_by_conversation_id: "10", from_profile_doc: true, id: "140", text: "Doc item", owner: "student", status: "done", added_on: "2026-09-01" },
      ],
    });

    const detail = await getMenteeDetail(MENTOR, 501);

    // Newest first by date; on the same day a Conversation's items come first.
    expect(detail?.openActionItems).toEqual([
      // The JEE form reminder is marked: it links to the JEE Form tab instead of a tick.
      { id: 130, text: "JEE Form Filling (Reminder)", owner: "student", agreedOn: "2026-10-25", source: "common", jeeReminder: true },
      { id: 120, text: "Revise optics", owner: "student", agreedOn: "2026-10-20", source: "conversation" },
      { id: 131, text: "Same day push", owner: "mentor", agreedOn: "2026-10-20", source: "common" },
      { id: 100, text: "Old open item", owner: "parent", agreedOn: "2026-10-12", source: "conversation" },
    ]);
    const conversationItems = (id: number) =>
      detail?.history.flatMap((item) => (item.kind === "conversation" && item.id === id ? item.actionItems : []));
    // After the items the Conversation agreed, tagged as pushed.
    expect(conversationItems(12)).toEqual([
      { id: 120, text: "Revise optics", owner: "student", status: "open" },
      { id: 132, text: "Already done", owner: "parent", status: "done", source: "common" },
    ]);
    expect(conversationItems(10)).toEqual([{ id: 100, text: "Old open item", owner: "parent", status: "open" }]);
    // Every Action Item of the Student is read, a pushed one included.
    const actionItemsSql = mockQuery.mock.calls.map(([sql]) => sql).find((sql) => sql.includes("FROM blended_learning_action_items"));
    expect(actionItemsSql).toMatch(/WHERE item\.student_id = \$1\s+ORDER BY/);
    expect(actionItemsSql).not.toMatch(/JOIN/);
    // The reminder is its Common Action Item's key, bound as $2 (not its text,
    // which the program team may rename; not removed_at, so a removed
    // reminder's items are still marked).
    const actionItemsCall = mockQuery.mock.calls.find(([sql]) => sql.includes("FROM blended_learning_action_items"));
    expect(actionItemsCall?.[1]).toEqual([501, "jee_form_reminder"]);
    expect(actionItemsSql).toMatch(/WHERE common\.id = item\.common_action_item_id AND common\.key = \$2\)\s+AS jee_reminder/);
  });

  describe("linked Test Insight on Conversation history", () => {
    it("reads requestKey, requestedAt and testCount when a Conversation has a linked Test Insight", async () => {
      givenRows({
        profile: [PROFILE],
        entries: [
          entry({
            id: "12",
            insight_request_key: "bl-req-1",
            insight_requested_at: "2026-12-16T05:30:00Z",
            insight_test_count: "3",
          }),
          entry({ id: "11", insight_request_key: null, insight_requested_at: null, insight_test_count: null }),
        ],
      });

      const detail = await getMenteeDetail(MENTOR, 501);
      expect(detail?.history.map((item) => (item.kind === "conversation" ? item.testInsight : null))).toEqual([
        { requestKey: "bl-req-1", requestedAt: "2026-12-16T05:30:00Z", testCount: 3 },
        null,
      ]);
      const entriesSql = mockQuery.mock.calls.map(([sql]) => sql).find((sql) => sql.includes("FROM blended_learning_conversations"));
      expect(entriesSql).toContain("LEFT JOIN ai_test_insight_requests insight ON insight.id = c.insight_request_id");
      expect(entriesSql).toContain("jsonb_array_length(insight.selected_test_ids)");
    });

    it("falls back to reading Conversations without the Test Insight join on Postgres 42703", async () => {
      let entriesCalls = 0;
      mockQuery.mockImplementation(async (sql: string) => {
        if (sql.includes("FROM blended_learning_mentor_mentee_mappings")) return [PROFILE];
        if (sql.includes("FROM blended_learning_conversations")) {
          entriesCalls += 1;
          if (entriesCalls === 1) {
            throw Object.assign(new Error("column c.insight_request_id does not exist"), { code: "42703" });
          }
          expect(sql).not.toContain("ai_test_insight_requests");
          return [entry({ id: "12" })];
        }
        if (sql.includes("FROM blended_learning_action_items")) return [];
        if (sql.includes("FROM blended_learning_mentor_flags")) return [];
        throw new Error(`Unexpected query: ${sql}`);
      });

      const detail = await getMenteeDetail(MENTOR, 501);
      expect(entriesCalls).toBe(2);
      expect(detail?.history[0]).toMatchObject({ kind: "conversation", id: 12, testInsight: null });
    });
  });
});
