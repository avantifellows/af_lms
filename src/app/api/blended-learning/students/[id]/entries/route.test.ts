import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockClient } from "aws-sdk-client-mock";
import { HeadObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { jsonRequest, routeParams } from "@/app/api/__test-utils__/api-test-helpers";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/db", () => ({ query: vi.fn(), withTransaction: vi.fn() }));
vi.mock("@/lib/blended-learning-access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/blended-learning-access")>()),
  getBlendedLearningAccess: vi.fn(),
}));
// After commit: the notifier and the Mentee list read model have their own tests.
vi.mock("@/lib/blended-learning-wellbeing-notifier", () => ({ notifyWellbeingFlag: vi.fn() }));
vi.mock("@/lib/blended-learning-mentees", () => ({ listMentees: vi.fn() }));

import { withTransaction } from "@/lib/db";
import { notifyWellbeingFlag } from "@/lib/blended-learning-wellbeing-notifier";
import { listMentees } from "@/lib/blended-learning-mentees";
import {
  MAPPING,
  MENTOR,
  READ_ONLY_ADMIN,
  SUPERVISOR,
  mockBlendedDb,
  pgError,
  rows,
  signedInAs,
} from "@/app/api/blended-learning/test-db";
import { POST } from "./route";

const mockNotify = vi.mocked(notifyWellbeingFlag);
const s3 = mockClient(S3Client);

const PHOTO = "lms-documents/blended-learning/photos/501/0d6f1d8e-1b2c-4c1a-9f3e-5a6b7c8d9e01.jpg";
const RECORDING = "lms-documents/blended-learning/recordings/501/2b1f0c3e-7d4a-4e8b-9c1d-5f6a7b8c9d0e.m4a";
const TRANSCRIPT = "lms-documents/blended-learning/transcripts/501/2b1f0c3e.json";
const MENTEE_ROW = { studentId: 501, name: "Ira Sharma" };
const CONVERSATION = {
  kind: "conversation",
  occurredOn: "2026-10-21",
  mode: "call",
  spokeWith: "both",
  durationMinutes: 35,
  summary: "Talked through the mock test plan.",
};
const SAVED = rows({ id: 700, occurred_on: "2026-10-21" });

let clientQuery: ReturnType<typeof mockBlendedDb>["clientQuery"];

async function postEntry(studentId: string, body: unknown) {
  const res = await POST(
    jsonRequest(`http://localhost/api/blended-learning/students/${studentId}/entries`, { method: "POST", body }),
    routeParams({ id: studentId })
  );
  return { status: res.status, body: await res.json() };
}

// The Nth query inside the transaction, as SQL fragment and params.
function expectWrite(n: number, sql: string, params: unknown[]) {
  expect(clientQuery).toHaveBeenNthCalledWith(n, expect.stringContaining(sql), params);
}

beforeEach(() => {
  vi.clearAllMocks();
  // Today in IST is 2026-10-22.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-22T06:00:00Z"));
  vi.stubEnv("S3_DOCS_BUCKET", "test-bucket");
  vi.stubEnv("S3_DOCS_PREFIX", "lms-documents");
  ({ clientQuery } = mockBlendedDb());
  mockNotify.mockResolvedValue("sent");
  vi.mocked(listMentees).mockResolvedValue({ talkToFirst: [], everyoneElse: [MENTEE_ROW] } as never);
  s3.reset();
  s3.on(HeadObjectCommand).rejects(Object.assign(new Error("NotFound"), { name: "NotFound" }));
  s3.on(HeadObjectCommand, { Key: PHOTO }).resolves({ ContentLength: 412_345 });
  signedInAs(MENTOR);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("POST /api/blended-learning/students/[id]/entries", () => {
  it("returns 401 when signed out", async () => {
    signedInAs(null);
    expect((await postEntry("501", { kind: "attempt", occurredOn: "2026-10-20" })).status).toBe(401);
    expect(withTransaction).not.toHaveBeenCalled();
  });

  it.each([
    ["a user without Blended Learning access", "no access" as const],
    ["a read-only Blended Learning Admin", READ_ONLY_ADMIN],
  ])("returns 403 to %s", async (_case, who) => {
    signedInAs(who);
    expect((await postEntry("501", { kind: "attempt", occurredOn: "2026-10-20" })).status).toBe(403);
    expect(withTransaction).not.toHaveBeenCalled();
  });

  it("returns 404 for another Mentor's Mentee and for a malformed id", async () => {
    clientQuery.mockResolvedValueOnce(rows({ ...MAPPING, mentor_user_id: 9002 }));
    expect(await postEntry("601", { kind: "attempt", occurredOn: "2026-10-20" })).toEqual({
      status: 404,
      body: { error: "Not found" },
    });
    expect(clientQuery).toHaveBeenCalledTimes(1);

    expect((await postEntry("5x", { kind: "attempt", occurredOn: "2026-10-20" })).status).toBe(404);
  });

  it("returns 404 to a supervisor for a supervised Mentor's Mentee, and saves nothing: view only", async () => {
    signedInAs(SUPERVISOR);
    clientQuery.mockResolvedValueOnce(rows(MAPPING));

    expect(await postEntry("501", CONVERSATION)).toEqual({
      status: 404,
      body: { error: "Not found" },
    });
    expect(clientQuery).toHaveBeenCalledTimes(1);
    expect(clientQuery.mock.calls[0][0]).toContain("FOR SHARE");
    expect(mockNotify).not.toHaveBeenCalled();
  });

  it("passes validation errors through as 422 and saves nothing", async () => {
    const res = await postEntry("501", { kind: "attempt", occurredOn: "2026-10-23" });
    expect(res.status).toBe(422);
    expect(res.body.fieldErrors).toEqual({ occurredOn: expect.any(String) });
    expect(withTransaction).not.toHaveBeenCalled();
  });

  it("logs an Attempt, snapshotting the Mapping, and returns the Mentee's new list row", async () => {
    clientQuery.mockResolvedValueOnce(rows(MAPPING)).mockResolvedValueOnce(rows({ id: 700, occurred_on: "2026-10-22" }));

    const res = await postEntry("501", { kind: "attempt", occurredOn: "2026-10-22", note: "No answer twice" });

    expect(res).toEqual({
      status: 201,
      body: { entry: { id: 700, kind: "attempt", occurredOn: "2026-10-22" }, mentee: MENTEE_ROW },
    });
    expect(clientQuery).toHaveBeenNthCalledWith(1, expect.stringContaining("FOR SHARE"), [501, MAPPING.academic_year]);
    expectWrite(2, "INSERT INTO blended_learning_conversations", [
      501, 80, MAPPING.academic_year, 9001, MENTOR.actorEmail, "attempt", "2026-10-22",
      null, null, null, null, null, "No answer twice", null, null, null, null,
    ]);
    expect(clientQuery).toHaveBeenCalledTimes(2);
    expect(listMentees).toHaveBeenCalledWith({ access: MENTOR, mentorUserId: 9001, studentId: 501, today: "2026-10-22" });
  });

  it("saves a Conversation with its Action Items, photo, flags and ticks in one transaction, then emails", async () => {
    clientQuery
      .mockResolvedValueOnce(rows(MAPPING))
      .mockResolvedValueOnce(rows()) // no generating Test Insight
      .mockResolvedValueOnce(SAVED)
      .mockResolvedValueOnce(rows())
      .mockResolvedValueOnce(rows())
      .mockResolvedValueOnce(rows())
      .mockResolvedValueOnce(rows({ id: 41 }))
      .mockResolvedValueOnce(rows({ id: 42 }))
      .mockResolvedValueOnce(rows())
      .mockResolvedValueOnce(rows({ id: 802 }, { id: 803 }));

    const res = await postEntry("501", {
      ...CONVERSATION,
      actionItems: [{ owner: "student", text: "Revise optics" }, { owner: "parent", text: "Call back" }],
      photoKeys: [PHOTO],
      flags: [{ recipient: "emotional_wellbeing", comment: "Seemed anxious" }, { recipient: "physics" }],
      completeActionItemIds: [802, 803],
    });

    expect(res.status).toBe(201);
    expect(withTransaction).toHaveBeenCalledTimes(1);
    expectWrite(2, "FROM ai_test_insight_requests", [501]);
    expectWrite(3, "INSERT INTO blended_learning_conversations", [
      501, 80, MAPPING.academic_year, 9001, MENTOR.actorEmail, "conversation", "2026-10-21",
      "call", "both", 35, CONVERSATION.summary, null, null, null, null, null, null,
    ]);
    expectWrite(4, "INSERT INTO blended_learning_action_items", [700, 501, 1, "student", "Revise optics"]);
    expectWrite(5, "INSERT INTO blended_learning_action_items", [700, 501, 2, "parent", "Call back"]);
    expectWrite(6, "INSERT INTO blended_learning_conversation_photos", [700, PHOTO, "image/jpeg", 412_345, 1]);
    expectWrite(7, "INSERT INTO blended_learning_mentor_flags", [700, 501, "emotional_wellbeing", "Seemed anxious", MENTOR.actorEmail]);
    expectWrite(8, "INSERT INTO blended_learning_mentor_flags", [700, 501, "physics", null, MENTOR.actorEmail]);
    // None of the ticked items is the JEE form reminder.
    expectWrite(9, "JOIN blended_learning_common_action_items common", [[802, 803], 501, "jee_form_reminder"]);
    expectWrite(10, "UPDATE blended_learning_action_items", [700, MENTOR.actorEmail, [802, 803], 501]);
    // Only the Emotional Well-being flag emails, after commit.
    expect(mockNotify.mock.calls).toEqual([[41]]);
  });

  it("skips a ticked Action Item that no longer exists, like a removed Common Action Item's, and saves the rest", async () => {
    clientQuery
      .mockResolvedValueOnce(rows(MAPPING))
      .mockResolvedValueOnce(rows()) // no generating Test Insight
      .mockResolvedValueOnce(SAVED)
      .mockResolvedValueOnce(rows())
      .mockResolvedValueOnce(rows({ id: 802 }))
      .mockResolvedValueOnce(rows());

    const res = await postEntry("501", { ...CONVERSATION, completeActionItemIds: [801, 802] });

    expect(res.status).toBe(201);
    expectWrite(5, "UPDATE blended_learning_action_items", [700, MENTOR.actorEmail, [801, 802], 501]);
    expectWrite(6, "SELECT 1 FROM blended_learning_action_items", [[801]]);
  });

  it("returns 422 for a photo whose upload never reached S3, and saves nothing", async () => {
    const missing = PHOTO.replace("0d6f1d8e", "ffffffff");
    const res = await postEntry("501", { ...CONVERSATION, photoKeys: [missing] });
    expect(res.status).toBe(422);
    expect(res.body.fieldErrors).toEqual({ "photoKeys.0": expect.any(String) });
    expect(withTransaction).not.toHaveBeenCalled();
  });

  it("keeps the save when the email fails", async () => {
    clientQuery
      .mockResolvedValueOnce(rows(MAPPING))
      .mockResolvedValueOnce(rows())
      .mockResolvedValueOnce(SAVED)
      .mockResolvedValueOnce(rows({ id: 41 }));
    mockNotify.mockResolvedValueOnce("failed");

    const res = await postEntry("501", { ...CONVERSATION, flags: [{ recipient: "emotional_wellbeing" }] });

    expect(res.status).toBe(201);
    expect(mockNotify).toHaveBeenCalledWith(41);
  });

  describe("conflicts roll the save back and send no email (409)", () => {
    const WELLBEING = { ...CONVERSATION, flags: [{ recipient: "emotional_wellbeing" }] };

    it("a ticked Action Item that is already done or not this Mentee's", async () => {
      clientQuery
        .mockResolvedValueOnce(rows(MAPPING))
        .mockResolvedValueOnce(rows())
        .mockResolvedValueOnce(SAVED)
        .mockResolvedValueOnce(rows({ id: 41 }))
        .mockResolvedValueOnce(rows())
        .mockResolvedValueOnce(rows({ id: 802 }))
        .mockResolvedValueOnce(rows({ "?column?": 1 }));

      const res = await postEntry("501", { ...WELLBEING, completeActionItemIds: [801, 802] });

      expect(res).toEqual({ status: 409, body: { error: expect.stringContaining("already done") } });
      expectWrite(7, "SELECT 1 FROM blended_learning_action_items", [[801]]);
      expect(mockNotify).not.toHaveBeenCalled();
    });

    it("a ticked JEE Form Filling (Reminder): only the JEE Form tab ticks it", async () => {
      clientQuery
        .mockResolvedValueOnce(rows(MAPPING))
        .mockResolvedValueOnce(rows())
        .mockResolvedValueOnce(SAVED)
        .mockResolvedValueOnce(rows({ id: 41 }))
        .mockResolvedValueOnce(rows({ id: 805 }));

      const res = await postEntry("501", { ...WELLBEING, completeActionItemIds: [802, 805] });

      expect(res).toEqual({
        status: 409,
        body: { error: expect.stringContaining("ticked only by recording the JEE form as Filled in the JEE Form tab") },
      });
      // Found by the reminder's key, whatever its text now is.
      expectWrite(5, "AND common.key = $3", [[802, 805], 501, "jee_form_reminder"]);
      // Nothing was ticked, and the rolled-back save sends no email.
      expect(clientQuery.mock.calls.some(([sql]) => String(sql).includes("UPDATE blended_learning_action_items"))).toBe(false);
      expect(mockNotify).not.toHaveBeenCalled();
    });

    it.each([["23505"], ["23514"]])("a database conflict (%s)", async (code) => {
      clientQuery.mockResolvedValueOnce(rows(MAPPING)).mockResolvedValueOnce(rows()).mockRejectedValueOnce(pgError(code));

      const res = await postEntry("501", WELLBEING);

      expect(res).toEqual({ status: 409, body: { error: expect.stringContaining("conflicts") } });
      expect(mockNotify).not.toHaveBeenCalled();
    });
  });

  describe("the screener answer and the once-per-Student Screener Feedback", () => {
    const SCREENER_STATE = (hasLink: boolean, feedbackGiven: boolean) =>
      rows({ has_link: hasLink, feedback_given: feedbackGiven });
    const RATINGS = { helpedUnderstand: 4, moreComfortable: 2 };

    // Mapping, generating-insight check, the screener state, then the Conversation (with no parts).
    function scriptSave(hasLink: boolean, feedbackGiven: boolean) {
      clientQuery
        .mockResolvedValueOnce(rows(MAPPING))
        .mockResolvedValueOnce(rows())
        .mockResolvedValueOnce(SCREENER_STATE(hasLink, feedbackGiven))
        .mockResolvedValueOnce(SAVED);
    }

    it("saves the tick on the Conversation and the first feedback with it, in the same transaction", async () => {
      scriptSave(true, false);

      const res = await postEntry("501", { ...CONVERSATION, screenerUsed: true, screenerFeedback: RATINGS });

      expect(res.status).toBe(201);
      expect(withTransaction).toHaveBeenCalledTimes(1);
      expectWrite(3, "blended_learning_screener_feedback", [501]);
      expectWrite(4, "INSERT INTO blended_learning_conversations", [
        501, 80, MAPPING.academic_year, 9001, MENTOR.actorEmail, "conversation", "2026-10-21",
        "call", "both", 35, CONVERSATION.summary, null, null, null, null, null, true,
      ]);
      expectWrite(5, "INSERT INTO blended_learning_screener_feedback", [501, 700, 9001, 4, 2]);
      expect(clientQuery).toHaveBeenCalledTimes(5);
    });

    it.each([
      ["unticked", false, false],
      ["ticked after the Student's feedback was given", true, true],
    ])("records only the answer when %s", async (_case, used, feedbackGiven) => {
      scriptSave(true, feedbackGiven);

      const res = await postEntry("501", { ...CONVERSATION, screenerUsed: used });

      expect(res.status).toBe(201);
      expect(clientQuery.mock.calls[3][1].at(-1)).toBe(used);
      expect(clientQuery).toHaveBeenCalledTimes(4);
    });

    it("requires both ratings when the feedback is due (422, nothing saved)", async () => {
      scriptSave(true, false);

      const res = await postEntry("501", { ...CONVERSATION, screenerUsed: true });

      expect(res.status).toBe(422);
      expect(res.body.fieldErrors).toEqual({
        "screenerFeedback.helpedUnderstand": expect.stringContaining("1 (not at all) to 5 (a lot)"),
        "screenerFeedback.moreComfortable": expect.stringContaining("1 (not at all) to 5 (a lot)"),
      });
      expect(clientQuery).toHaveBeenCalledTimes(3);
    });

    // The Screener link can change while the form is open: what the form
    // asked no longer matches, so the Conversation saves as not asked.
    it("saves an answer for a Student whose Screener link is gone as not asked (NULL, no feedback)", async () => {
      scriptSave(false, false);

      const res = await postEntry("501", { ...CONVERSATION, screenerUsed: true, screenerFeedback: RATINGS });

      expect(res.status).toBe(201);
      expect(clientQuery.mock.calls[3][1].at(-1)).toBeNull();
      expect(clientQuery).toHaveBeenCalledTimes(4);
    });

    it("saves no answer for a Student given a Screener link meanwhile as not asked, without reading the link", async () => {
      // The link's state is scripted but never read.
      clientQuery
        .mockResolvedValueOnce(rows(MAPPING))
        .mockResolvedValueOnce(rows())
        .mockResolvedValueOnce(SAVED)
        .mockResolvedValueOnce(SCREENER_STATE(true, false));

      const res = await postEntry("501", CONVERSATION);

      expect(res.status).toBe(201);
      expectWrite(3, "INSERT INTO blended_learning_conversations", [
        501, 80, MAPPING.academic_year, 9001, MENTOR.actorEmail, "conversation", "2026-10-21",
        "call", "both", 35, CONVERSATION.summary, null, null, null, null, null, null,
      ]);
      expect(clientQuery).toHaveBeenCalledTimes(3);
    });

    it("rejects ratings once the Student's feedback is given (409, the form drops the questions)", async () => {
      scriptSave(true, true);

      const res = await postEntry("501", { ...CONVERSATION, screenerUsed: true, screenerFeedback: RATINGS });

      expect(res).toEqual({
        status: 409,
        body: {
          error: expect.stringContaining("already saved"),
          fieldErrors: { screenerFeedback: expect.stringContaining("Save again") },
        },
      });
      expect(clientQuery).toHaveBeenCalledTimes(3);
    });

    it("turns a racing second feedback (the UNIQUE student_id) into the same 409", async () => {
      scriptSave(true, false);
      clientQuery.mockRejectedValueOnce(
        Object.assign(pgError("23505"), { constraint: "bl_screener_feedback_student_unique" })
      );

      const res = await postEntry("501", { ...CONVERSATION, screenerUsed: true, screenerFeedback: RATINGS });

      expect(res.status).toBe(409);
      expect(res.body.fieldErrors).toEqual({ screenerFeedback: expect.stringContaining("already saved") });
    });

    it("rejects ratings with the box unticked, and an Attempt's screener answer, before the transaction", async () => {
      const unticked = await postEntry("501", { ...CONVERSATION, screenerUsed: false, screenerFeedback: RATINGS });
      expect(unticked.status).toBe(422);
      expect(unticked.body.fieldErrors).toEqual({ screenerFeedback: expect.any(String) });

      const attempt = await postEntry("501", { kind: "attempt", occurredOn: "2026-10-20", screenerUsed: false });
      expect(attempt.status).toBe(422);
      expect(attempt.body.fieldErrors).toEqual({ screenerUsed: expect.any(String) });
      expect(withTransaction).not.toHaveBeenCalled();
    });
  });

  describe("saving a reviewed Conversation Draft", () => {
    const READY = { id: 901, state: "ready", call_recording_s3_key: RECORDING, transcript_s3_key: TRANSCRIPT };

    it("moves the recording and transcript onto the Conversation and marks the draft saved", async () => {
      clientQuery
        .mockResolvedValueOnce(rows(MAPPING))
        .mockResolvedValueOnce(rows())
        .mockResolvedValueOnce(rows(READY))
        .mockResolvedValueOnce(SAVED)
        .mockResolvedValueOnce(rows({ id: 901 }));

      const res = await postEntry("501", { ...CONVERSATION, draftId: 901 });

      expect(res.status).toBe(201);
      expectWrite(3, "FOR UPDATE", [901, 501]);
      expectWrite(4, "INSERT INTO blended_learning_conversations", [
        501, 80, MAPPING.academic_year, 9001, MENTOR.actorEmail, "conversation", "2026-10-21",
        "call", "both", 35, CONVERSATION.summary, null, null, RECORDING, TRANSCRIPT, 901, null,
      ]);
      expectWrite(5, "SET state = 'saved'", [901]);
    });

    it("refuses a draft that is no longer ready (409)", async () => {
      clientQuery
        .mockResolvedValueOnce(rows(MAPPING))
        .mockResolvedValueOnce(rows())
        .mockResolvedValueOnce(rows({ ...READY, state: "saved" }));

      const res = await postEntry("501", { ...CONVERSATION, draftId: 901 });

      expect(res).toEqual({ status: 409, body: { error: expect.stringContaining("no longer ready") } });
      expect(clientQuery).toHaveBeenCalledTimes(3);
    });
  });

  describe("Test Insight enforcement and attachment", () => {
    it("refuses saving a Conversation with 409 while a Blended Test Insight is generating", async () => {
      clientQuery.mockResolvedValueOnce(rows(MAPPING)).mockResolvedValueOnce(rows({ "?column?": 1 }));

      const res = await postEntry("501", CONVERSATION);

      expect(res).toEqual({
        status: 409,
        body: { error: "A Test Insight is still generating for this student. Wait for it to finish before saving." },
      });
      expect(clientQuery.mock.calls[1][0]).toContain("source = 'blended_learning'");
      expect(clientQuery.mock.calls[1][0]).toContain("interval '20 minutes'");
      expect(clientQuery).toHaveBeenCalledTimes(2);
    });

    it("locks and attaches a completed, unlinked Blended Test Insight when insightRequestKey is sent", async () => {
      clientQuery
        .mockResolvedValueOnce(rows(MAPPING))
        .mockResolvedValueOnce(rows()) // none generating
        .mockResolvedValueOnce(rows({ id: 444, request_key: "bl-req-444" })) // lock completed insight
        .mockResolvedValueOnce(SAVED);

      const res = await postEntry("501", { ...CONVERSATION, insightRequestKey: "bl-req-444" });

      expect(res.status).toBe(201);
      expectWrite(3, "FOR UPDATE", [501]);
      expect(clientQuery.mock.calls[2][0]).toContain("MAX(c.inserted_at)");
      expect(clientQuery.mock.calls[2][0]).toContain("r.state = 'completed'");
      expect(clientQuery.mock.calls[2][0]).toContain("r.source = 'blended_learning'");
      expectWrite(4, "insight_request_id", [
        501, 80, MAPPING.academic_year, 9001, MENTOR.actorEmail, "conversation", "2026-10-21",
        "call", "both", 35, CONVERSATION.summary, null, null, null, null, null, null, 444,
      ]);
    });

    it("refuses a Test Insight that is missing, physical-centre, unfinished, already saved or replaced (409)", async () => {
      // Missing / wrong student / not completed / physical-centre -> 0 rows.
      clientQuery
        .mockResolvedValueOnce(rows(MAPPING))
        .mockResolvedValueOnce(rows())
        .mockResolvedValueOnce(rows());
      expect(await postEntry("501", { ...CONVERSATION, insightRequestKey: "phys-req-1" })).toEqual({
        status: 409,
        body: { error: "The Test Insight for this student has changed. Check it at the top of the page, then save again." },
      });

      // The page shows an earlier one than the Student's current one.
      clientQuery
        .mockResolvedValueOnce(rows(MAPPING))
        .mockResolvedValueOnce(rows())
        .mockResolvedValueOnce(rows({ id: 445, request_key: "bl-req-445" }));
      expect(await postEntry("501", { ...CONVERSATION, insightRequestKey: "bl-req-444" })).toEqual({
        status: 409,
        body: { error: "The Test Insight for this student has changed. Check it at the top of the page, then save again." },
      });

      // Unique-index race on bl_conversations_insight_request_unique.
      clientQuery
        .mockResolvedValueOnce(rows(MAPPING))
        .mockResolvedValueOnce(rows())
        .mockResolvedValueOnce(rows({ id: 444, request_key: "bl-req-444" }))
        .mockRejectedValueOnce(
          Object.assign(pgError("23505"), { constraint: "bl_conversations_insight_request_unique" })
        );
      expect(await postEntry("501", { ...CONVERSATION, insightRequestKey: "bl-req-444" })).toEqual({
        status: 409,
        body: { error: "The Test Insight for this student has changed. Check it at the top of the page, then save again." },
      });
    });

    it("refuses a page that shows no Test Insight while a finished one is waiting (409)", async () => {
      clientQuery
        .mockResolvedValueOnce(rows(MAPPING))
        .mockResolvedValueOnce(rows())
        .mockResolvedValueOnce(rows({ id: 444, request_key: "bl-req-444" }));

      const res = await postEntry("501", { ...CONVERSATION, insightRequestKey: null });

      expect(res.status).toBe(409);
      expect(res.body.error).toContain("has changed");
      expect(clientQuery).toHaveBeenCalledTimes(3);
    });

    it("saves with no Test Insight when the page shows none and none is waiting", async () => {
      clientQuery
        .mockResolvedValueOnce(rows(MAPPING))
        .mockResolvedValueOnce(rows())
        .mockResolvedValueOnce(rows())
        .mockResolvedValueOnce(SAVED);
      expect((await postEntry("501", { ...CONVERSATION, insightRequestKey: null })).status).toBe(201);
      expect(clientQuery.mock.calls[3][0]).not.toContain("insight_request_id");
    });

    it("keeps saving Conversations normally on Postgres 42703 when no Test Insight is sent", async () => {
      clientQuery
        .mockResolvedValueOnce(rows(MAPPING))
        .mockRejectedValueOnce(pgError("42703")) // first tx hits missing `source` column
        .mockResolvedValueOnce(rows(MAPPING)) // retry tx skips Test Insight check
        .mockResolvedValueOnce(SAVED);

      const res = await postEntry("501", CONVERSATION);

      expect(res.status).toBe(201);
      expect(withTransaction).toHaveBeenCalledTimes(2);
      expect(clientQuery.mock.calls[3][0]).not.toContain("insight_request_id");
    });

    it("returns 503 on Postgres 42703 when insightRequestKey is sent before the migration exists", async () => {
      clientQuery.mockResolvedValueOnce(rows(MAPPING)).mockRejectedValueOnce(pgError("42703"));

      const res = await postEntry("501", { ...CONVERSATION, insightRequestKey: "bl-req-444" });

      expect(res).toEqual({
        status: 503,
        body: { error: "Test Insights are not available yet." },
      });
      expect(withTransaction).toHaveBeenCalledTimes(1);
    });

    it("refuses insightRequestKey on an Attempt before touching the database (422)", async () => {
      const res = await postEntry("501", { kind: "attempt", occurredOn: "2026-10-20", insightRequestKey: "bl-req-1" });
      expect(res.status).toBe(422);
      expect(res.body.fieldErrors).toEqual({ insightRequestKey: expect.any(String) });
      expect(withTransaction).not.toHaveBeenCalled();
    });
  });
});
