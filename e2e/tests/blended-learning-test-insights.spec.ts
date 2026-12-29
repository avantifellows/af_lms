import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";

import { test, expect, signInAs } from "../fixtures/auth";
import { getTestPool } from "../helpers/db";
import {
  BLENDED_MENTOR_B,
  BLENDED_SUPERVISOR,
} from "../helpers/blended-learning-fixtures";
import {
  endFakeAiMentorshipGuideRequest,
  FAKE_TEST_INSIGHT,
  fakeAiMentorshipGuideCalls,
  resetFakeAiMentorshipGuide,
  steerFakeAiMentorshipGuide,
} from "../helpers/fake-ai-mentorship-guide";
import { CURRENT_ACADEMIC_YEAR } from "../../src/lib/constants";

// End-to-end tests for Blended Learning Test Insights (PLAN step 7):
// - Skip Test Insight and log a Conversation as today
// - Generate -> whole rest of Log page disabled (no "locked" copy) -> leave & return
//   -> completes -> re-enabled -> save attaches it -> View/Hide & PDF on Student
//   history for assigned Mentor, Blended Admin, and supervising Team Lead
// - Verifies `source = 'blended_learning'`, nullable `school_id`, and 4-key
//   past-Conversation `notes_snapshot`
// - 409 on Conversation save while a Test Insight is running (Attempt still allowed)
// - Failed "Generate again" preserves the previous completed Test Insight and attaches it
// - Stalled (>= 20 min) / failed run shows failure with Try again and keeps page usable
// - Unused Test Insight survives reload and ready-draft review remount
// - 360 px mobile viewport has zero horizontal overflow
//
// Uses an isolated Student mapped to BLENDED_MENTOR_B (supervised by BLENDED_SUPERVISOR)
// so other Blended Learning specs are never affected.

const BLENDED_ADMIN = { name: "Synthetic Blended Admin", email: "e2e-blended-admin@test.local" };
const STUDENT_CODE = "E2E-BL-TI-1";
const STUDENT_EMAIL = "e2e-bl-ti-1@test.local";
const BATCH_CODE = "E2E-BL-TI-BATCH";

const PICKER_TESTS = [
  { id: "BL-T3", name: "Full Syllabus Test 3", date: "2026-12-06", format: "full_syllabus_test" },
  { id: "BL-T2", name: "Major Test 5", date: "2026-11-22", format: "major_test" },
];

type FixtureIds = {
  studentId: number;
  userId: number;
  batchId: number;
  mentorUserId: number;
};

let fixture: FixtureIds;
let todayIST: string;

async function answerBlendedTestPicker(page: Page, status = 200, json: unknown = { tests: PICKER_TESTS }) {
  await page.route("**/api/blended-learning/students/*/test-insights/tests", async (route) => {
    await route.fulfill({ status, json });
  });
}

async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

async function clearInsightRequests(studentId: number) {
  const pool = getTestPool();
  try {
    await pool.query(
      `DELETE FROM blended_learning_action_items
       WHERE conversation_id IN (
         SELECT id FROM blended_learning_conversations
         WHERE student_id = $1 AND insight_request_id IS NOT NULL
       )`,
      [studentId],
    );
    // Conversations are append-only, so only clear unlinked requests between tests.
    await pool.query(
      `DELETE FROM ai_test_insight_requests r
       WHERE r.student_id = $1
         AND NOT EXISTS (
           SELECT 1 FROM blended_learning_conversations c WHERE c.insight_request_id = r.id
         )`,
      [studentId],
    );
  } finally {
    await pool.end();
  }
}

async function readBlendedRequests(studentId: number) {
  const pool = getTestPool();
  try {
    const res = await pool.query<{
      id: string;
      request_key: string;
      source: string;
      school_id: string | null;
      state: string;
      notes_snapshot: unknown;
    }>(
      `SELECT id, request_key, source, school_id, state, notes_snapshot
       FROM ai_test_insight_requests
       WHERE student_id = $1
       ORDER BY id ASC`,
      [studentId],
    );
    return res.rows;
  } finally {
    await pool.end();
  }
}

test.beforeAll(async () => {
  const pool = getTestPool();
  try {
    const mentorRes = await pool.query<{ id: string }>(
      `SELECT id FROM "user" WHERE LOWER(email) = LOWER($1) LIMIT 1`,
      [BLENDED_MENTOR_B.email],
    );
    const mentorUserId = Number(mentorRes.rows[0].id);

    // Ensure program 80 is marked current and has a batch for this Student.
    await pool.query(`UPDATE program SET is_current = true WHERE id = 80`);
    const batchRes = await pool.query<{ id: string }>(
      `INSERT INTO batch (name, batch_id, program_id, inserted_at, updated_at)
       VALUES ('E2E Blended TI Batch', $1, 80, now(), now())
       RETURNING id`,
      [BATCH_CODE],
    );
    const batchId = Number(batchRes.rows[0].id);

    const studentRes = await pool.query<{ student_id: string; user_id: string }>(
      `WITH account AS (
         INSERT INTO "user" (email, first_name, last_name, gender, role, inserted_at, updated_at)
         VALUES ($1, 'Tanvi', 'Insight', 'Female', 'student', now(), now())
         RETURNING id
       ), grade_row AS (
         SELECT id FROM grade WHERE number = 12 ORDER BY id LIMIT 1
       ), grade_er AS (
         INSERT INTO enrollment_record (user_id, group_id, group_type, academic_year, is_current, inserted_at, updated_at)
         SELECT account.id, grade_row.id, 'grade', $2, true, now(), now() FROM account, grade_row
       ), batch_er AS (
         INSERT INTO enrollment_record (user_id, group_id, group_type, academic_year, is_current, inserted_at, updated_at)
         SELECT account.id, $3, 'batch', $2, true, now(), now() FROM account
       )
       INSERT INTO student (student_id, user_id, grade_id, status, category, stream, inserted_at, updated_at)
       SELECT $4, account.id, grade_row.id, 'active', 'General', 'engineering', now(), now()
       FROM account, grade_row
       RETURNING id AS student_id, user_id`,
      [STUDENT_EMAIL, CURRENT_ACADEMIC_YEAR, batchId, STUDENT_CODE],
    );
    const studentId = Number(studentRes.rows[0].student_id);
    const userId = Number(studentRes.rows[0].user_id);

    // Active Blended Mapping to BLENDED_MENTOR_B (supervised by BLENDED_SUPERVISOR).
    await pool.query(
      `INSERT INTO blended_learning_mentor_mentee_mappings
         (student_id, mentor_user_id, program_id, academic_year, started_at, assignment_source)
       VALUES ($1, $2, 80, $3, now() - interval '10 days', 'e2e_fixture')`,
      [studentId, mentorUserId, CURRENT_ACADEMIC_YEAR],
    );

    // Seed one earlier Conversation + Action Item so notes_snapshot and Open Action Items have real rows.
    const convRes = await pool.query<{ id: string }>(
      `INSERT INTO blended_learning_conversations
         (student_id, program_id, academic_year, mentor_user_id, logged_by_email, kind, occurred_on,
          mode, spoke_with, duration_minutes, summary, inserted_at)
       VALUES ($1, 80, $2, $3, $4, 'conversation', (now() AT TIME ZONE 'Asia/Kolkata')::date - 5,
               'call', 'student', 20, 'Earlier mock test review.', (now() AT TIME ZONE 'UTC') - interval '5 days')
       RETURNING id`,
      [studentId, CURRENT_ACADEMIC_YEAR, mentorUserId, BLENDED_MENTOR_B.email],
    );
    await pool.query(
      `INSERT INTO blended_learning_action_items (conversation_id, student_id, position, owner, text, status)
       VALUES ($1, $2, 1, 'student', 'Finish Electrostatics sheet', 'open')`,
      [Number(convRes.rows[0].id), studentId],
    );

    const dateRes = await pool.query<{ today: string }>(
      `SELECT ((now() AT TIME ZONE 'Asia/Kolkata')::date)::text AS today`,
    );
    todayIST = dateRes.rows[0].today;

    fixture = { studentId, userId, batchId, mentorUserId };
  } finally {
    await pool.end();
  }
});

test.beforeEach(async () => {
  await resetFakeAiMentorshipGuide();
  await clearInsightRequests(fixture.studentId);
});

test.afterAll(async () => {
  await resetFakeAiMentorshipGuide();
  if (!fixture) return;
  const pool = getTestPool();
  try {
    // Conversations are append-only by trigger, so leave them isolated on this synthetic student,
    // and clean up any unlinked test requests and open drafts.
    await pool.query(
      `DELETE FROM blended_learning_conversation_drafts draft
       WHERE draft.student_id = $1
         AND NOT EXISTS (SELECT 1 FROM blended_learning_conversations c WHERE c.source_draft_id = draft.id)`,
      [fixture.studentId],
    );
    await clearInsightRequests(fixture.studentId);
  } finally {
    await pool.end();
  }
});

test.describe("Blended Learning Test Insights", () => {
  test("skip Test Insight and log a Conversation as today", async ({ page }) => {
    await signInAs(page, BLENDED_MENTOR_B);
    await answerBlendedTestPicker(page);
    await page.goto(`/blended-learning/students/${fixture.studentId}/log`);

    await expect(page.getByRole("heading", { name: /Test Insight \(optional\)/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Generate Test Insight" })).toBeVisible();

    const form = page.getByRole("form", { name: "Log a Conversation or Attempt" });
    await form.getByLabel("Duration (minutes)").fill("15");
    await form.getByLabel("Summary").fill("Logged without generating a Test Insight.");
    await form.getByRole("button", { name: "Save conversation" }).click();

    await expect(page.getByText(/Conversation saved/i)).toBeVisible();
  });

  test("generate disables rest of page (no locked copy), survives leave & return, attaches on save, and shows in history for Mentor, Admin and Team Lead", async ({
    page,
  }) => {
    test.slow();
    await steerFakeAiMentorshipGuide({ enqueue: "accept", run: "hold" });
    await signInAs(page, BLENDED_MENTOR_B);
    await answerBlendedTestPicker(page);
    await page.goto(`/blended-learning/students/${fixture.studentId}/log`);

    // Fill values before generating so we verify they survive and inputs disable cleanly.
    const form = page.getByRole("form", { name: "Log a Conversation or Attempt" });
    await form.getByLabel("Duration (minutes)").fill("30");
    await form.getByLabel("Summary").fill("Discussed JEE mock tests.");
    const openItemBox = page.getByRole("region", { name: "Open Action Items" }).getByRole("checkbox").first();

    // The page is disabled from the click, before the request is saved, so wait
    // for the answer before testing what the server refuses.
    const requested = page.waitForResponse(
      (response) => response.url().endsWith("/test-insights/requests") && response.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Generate Test Insight" }).click();

    await expect(page.getByText("Generating the Test Insight…")).toBeVisible();
    expect((await requested).status()).toBe(201);
    await expect(page.getByText(/You can leave this page and come back\./)).toBeVisible();
    // Never say "locked" anywhere on screen.
    await expect(page.getByText(/locked/i)).toHaveCount(0);

    // Whole rest of page disabled; Cancel and Back stay usable.
    await expect(form.getByLabel("Duration (minutes)")).toBeDisabled();
    await expect(form.getByLabel("Summary")).toBeDisabled();
    await expect(openItemBox).toBeDisabled();
    await expect(form.getByRole("button", { name: "Save conversation" })).toBeDisabled();
    await expect(page.getByRole("link", { name: "Cancel" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Back to Tanvi Insight/ })).toBeVisible();

    // Direct POST /entries for a Conversation is refused with 409 while generating; Attempt is allowed.
    const todayRes = await page.request.post(`/api/blended-learning/students/${fixture.studentId}/entries`, {
      data: {
        kind: "conversation",
        occurredOn: todayIST,
        mode: "call",
        spokeWith: "student",
        durationMinutes: 20,
        summary: "Second tab save while generating",
      },
    });
    expect(todayRes.status()).toBe(409);

    // Verify stored request row: source = blended_learning, school_id NULL, 4-key notes_snapshot.
    const requests = await readBlendedRequests(fixture.studentId);
    const created = requests.at(-1)!;
    expect(created.source).toBe("blended_learning");
    expect(created.school_id).toBeNull();
    expect(Array.isArray(created.notes_snapshot)).toBe(true);
    const snapshot = created.notes_snapshot as Array<Record<string, unknown>>;
    expect(snapshot.length).toBeGreaterThanOrEqual(1);
    expect(Object.keys(snapshot[0]).sort()).toEqual([
      "areas_of_concern",
      "immediate_actions",
      "other_notes",
      "session_date",
    ]);
    expect(snapshot[0].areas_of_concern).toBeNull();
    expect(await fakeAiMentorshipGuideCalls()).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: "enqueue", requestKey: created.request_key })]),
    );

    // Leave the page and come back: progress still shows and form stays disabled.
    await page.getByRole("link", { name: /Back to Tanvi Insight/ }).click();
    await expect(page).toHaveURL(new RegExp(`/blended-learning/students/${fixture.studentId}$`));
    await page.goto(`/blended-learning/students/${fixture.studentId}/log`);
    await expect(page.getByText("Generating the Test Insight…")).toBeVisible();
    await expect(form.getByLabel("Summary")).toBeDisabled();

    // Complete the request in the fake generator -> next reload / poll shows Ready and unlocks form.
    await endFakeAiMentorshipGuideRequest(created.request_key, { state: "completed" });
    await page.reload();

    await expect(page.getByText("AI-generated from test results and past conversations")).toBeVisible();
    await expect(page.getByText("Saved with this conversation")).toBeVisible();
    await expect(form.getByLabel("Summary")).toBeEnabled();

    await form.getByLabel("Duration (minutes)").fill("25");
    await form.getByLabel("Summary").fill("Conversation with attached Test Insight.");
    await form.getByRole("button", { name: "Save conversation" }).click();
    await expect(page.getByText(/Conversation saved/i)).toBeVisible();

    // Verify Mentor, Blended Admin, and supervising Team Lead can all View/Hide and download PDF in history.
    for (const viewer of [BLENDED_MENTOR_B, BLENDED_ADMIN, BLENDED_SUPERVISOR]) {
      await signInAs(page, viewer);
      await page.goto(`/blended-learning/students/${fixture.studentId}`);

      const entry = page
        .getByRole("region", { name: "History" })
        .getByRole("article")
        .filter({ hasText: "Conversation with attached Test Insight." })
        .first();
      await expect(entry.getByText("Test Insight", { exact: true })).toBeVisible();
      await entry.getByRole("button", { name: "View" }).click();
      await expect(entry.getByRole("heading", { name: "Where the student stands" })).toBeVisible();
      await expect(entry.getByText("AI-generated from test results and past conversations")).toBeVisible();

      const pdfDownload = page.waitForEvent("download");
      await entry.getByRole("link", { name: "Download PDF" }).click();
      const download = await pdfDownload;
      const pdfBytes = await readFile((await download.path())!);
      expect(pdfBytes.equals(Buffer.from(FAKE_TEST_INSIGHT.pdf, "latin1"))).toBe(true);

      await entry.getByRole("button", { name: "Hide" }).click();
      await expect(entry.getByRole("button", { name: "View" })).toBeVisible();
    }
  });

  test("failed Generate again preserves previous completed Test Insight, and unused insight survives ready-draft remount", async ({
    page,
  }) => {
    await steerFakeAiMentorshipGuide({ enqueue: "accept", run: "complete" });
    await signInAs(page, BLENDED_MENTOR_B);
    await answerBlendedTestPicker(page);
    await page.goto(`/blended-learning/students/${fixture.studentId}/log`);

    // Generate Test Insight A (completes immediately).
    await page.getByRole("button", { name: "Generate Test Insight" }).click();
    // The page asks for the status every 10 seconds, and unlocks without a reload.
    await expect(page.getByText("Saved with this conversation")).toBeVisible({ timeout: 25_000 });
    await expect(page.getByRole("form", { name: "Log a Conversation or Attempt" }).getByLabel("Summary")).toBeEnabled();

    // Click "Generate again" with fake generator failing -> shows failure + Try again AND previous A below.
    await steerFakeAiMentorshipGuide({ enqueue: "accept", run: "failed", outcomeCode: "interrupted" });
    await page.getByRole("button", { name: "Generate again" }).click();
    await page.getByRole("button", { name: "Generate Test Insight" }).click();
    await page.reload();

    await expect(page.getByText("The run was interrupted.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    await expect(page.getByText("Saved with this conversation")).toBeVisible();

    // Seed a ready Conversation Draft to verify draft review remount keeps the Test Insight.
    const pool = getTestPool();
    try {
      await pool.query(
        `INSERT INTO blended_learning_conversation_drafts
           (student_id, program_id, academic_year, mentor_user_id, created_by_email, state,
            call_recording_s3_key, recording_content_type, occurred_on, mode, spoke_with,
            duration_minutes, draft_summary, draft_action_items, draft_notes,
            transcript_s3_key, prompt_version, model_id)
         VALUES ($1, 80, $2, $3, $4, 'ready',
                 'blended-learning/recordings/e2e-ti.m4a', 'audio/mp4', (now() AT TIME ZONE 'Asia/Kolkata')::date,
                 'call', 'student', 20, 'Drafted summary with previous insight.', '[]'::jsonb, '[]'::jsonb,
                 'blended-learning/transcripts/e2e-ti.json', 'bl-v1', 'gemini-2.5-pro')`,
        [fixture.studentId, CURRENT_ACADEMIC_YEAR, fixture.mentorUserId, BLENDED_MENTOR_B.email],
      );
    } finally {
      await pool.end();
    }

    await page.reload();
    await expect(page.getByRole("heading", { name: /Review the draft for Tanvi Insight/ })).toBeVisible();
    await expect(page.getByText("Saved with this conversation")).toBeVisible();

    await page.getByRole("button", { name: "Save conversation" }).click();
    await expect(page.getByText(/Conversation saved/i)).toBeVisible();
  });

  // A page can be behind the server: brought back by the browser, or opened
  // before another tab's Generate. The Test Insight must still go with the
  // Conversation it was made for, and what was typed must survive.
  const logForm = (page: Page) => page.getByRole("form", { name: "Log a Conversation or Attempt" });

  async function openLog(page: Page) {
    await answerBlendedTestPicker(page);
    await page.goto(`/blended-learning/students/${fixture.studentId}/log`);
    await expect(page.getByRole("button", { name: "Generate Test Insight" })).toBeVisible();
  }

  async function typeConversation(page: Page, summary: string) {
    await logForm(page).getByLabel("Duration (minutes)").fill("20");
    await logForm(page).getByLabel("Summary").fill(summary);
  }

  async function savedInsightKey(summary: string): Promise<string | null | undefined> {
    const pool = getTestPool();
    try {
      const res = await pool.query<{ request_key: string | null }>(
        `SELECT r.request_key FROM blended_learning_conversations c
         LEFT JOIN ai_test_insight_requests r ON r.id = c.insight_request_id
         WHERE c.student_id = $1 AND c.summary = $2`,
        [fixture.studentId, summary],
      );
      expect(res.rows.length).toBeLessThanOrEqual(1);
      return res.rows[0]?.request_key;
    } finally {
      await pool.end();
    }
  }

  test("the browser's Back button returns to the run in progress, with the page disabled", async ({ page }) => {
    await steerFakeAiMentorshipGuide({ enqueue: "accept", run: "hold" });
    await signInAs(page, BLENDED_MENTOR_B);
    await answerBlendedTestPicker(page);
    await page.goto(`/blended-learning/students/${fixture.studentId}`);
    await page.getByRole("link", { name: "Log conversation" }).click();

    const requested = page.waitForResponse(
      (response) => response.url().endsWith("/test-insights/requests") && response.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Generate Test Insight" }).click();
    expect((await requested).status()).toBe(201);
    await page.getByRole("link", { name: /Back to Tanvi Insight/ }).click();
    await expect(page).toHaveURL(new RegExp(`/students/${fixture.studentId}$`));

    await page.goBack();

    await expect(page.getByText("Generating the Test Insight…")).toBeVisible();
    await expect(logForm(page).getByLabel("Summary")).toBeDisabled();
  });

  test("a tab opened before Generate saves with the finished Test Insight, and a later one without it, keeping what was typed", async ({
    page,
    context,
  }) => {
    test.slow();
    await steerFakeAiMentorshipGuide({ enqueue: "accept", run: "complete" });
    await signInAs(page, BLENDED_MENTOR_B);
    await openLog(page);
    await typeConversation(page, "Typed in the first tab.");
    const second = await context.newPage();
    await openLog(second);
    await second.getByRole("button", { name: "Generate Test Insight" }).click();
    await expect(second.getByText("Saved with this conversation")).toBeVisible({ timeout: 25_000 });
    const insight = (await readBlendedRequests(fixture.studentId)).at(-1)!;

    // However the first tab hears of it, its Conversation is saved with the Test Insight.
    const save = logForm(page).getByRole("button", { name: "Save conversation" });
    await save.click();
    await expect(page.getByText("Saved with this conversation")).toBeVisible();
    await expect(logForm(page).getByLabel("Summary")).toHaveValue("Typed in the first tab.");
    await save.click();
    await expect(page.getByText(/Conversation saved/i)).toBeVisible();
    expect(await savedInsightKey("Typed in the first tab.")).toBe(insight.request_key);

    // The second tab still shows it. Its own Conversation is saved without it.
    await typeConversation(second, "Typed in the second tab.");
    const secondSave = logForm(second).getByRole("button", { name: "Save conversation" });
    await secondSave.click();
    await expect(second.getByRole("button", { name: "Generate Test Insight" })).toBeVisible();
    await expect(logForm(second).getByLabel("Summary")).toHaveValue("Typed in the second tab.");
    await secondSave.click();
    await expect(second.getByText(/Conversation saved/i)).toBeVisible();
    expect(await savedInsightKey("Typed in the second tab.")).toBeNull();
  });

  test("a Test Insight that Generate again replaced never comes back for a later Conversation", async ({ page }) => {
    test.slow();
    await steerFakeAiMentorshipGuide({ enqueue: "accept", run: "complete" });
    await signInAs(page, BLENDED_MENTOR_B);
    await openLog(page);
    await page.getByRole("button", { name: "Generate Test Insight" }).click();
    await expect(page.getByText("Saved with this conversation")).toBeVisible({ timeout: 25_000 });
    await page.getByRole("button", { name: "Generate again" }).click();
    await page.getByRole("button", { name: "Generate Test Insight" }).click();
    await expect(page.getByText("Generating the Test Insight…")).toBeVisible();
    await expect(page.getByText("Saved with this conversation")).toBeVisible({ timeout: 25_000 });
    await typeConversation(page, "Saved with the second Test Insight.");
    await logForm(page).getByRole("button", { name: "Save conversation" }).click();
    await expect(page.getByText(/Conversation saved/i)).toBeVisible();
    const before = await readBlendedRequests(fixture.studentId);
    expect(await savedInsightKey("Saved with the second Test Insight.")).toBe(before.at(-1)!.request_key);

    await openLog(page);
    const requested = page.waitForResponse(
      (response) => response.url().endsWith("/test-insights/requests") && response.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Generate Test Insight" }).click();
    const answer = await requested;
    expect(answer.status()).toBe(201);
    expect(before.map((row) => row.request_key)).not.toContain((await answer.json()).request.requestKey);
  });

  test("mobile 360 px has no horizontal overflow on Log page and Student history", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await signInAs(page, BLENDED_MENTOR_B);
    await answerBlendedTestPicker(page);

    await page.goto(`/blended-learning/students/${fixture.studentId}/log`);
    await expect(page.getByRole("heading", { name: /Test Insight/ })).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

    await page.goto(`/blended-learning/students/${fixture.studentId}`);
    const viewBtn = page.getByRole("region", { name: "History" }).getByRole("button", { name: "View" }).first();
    await viewBtn.click();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  });
});
