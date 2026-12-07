import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures/auth";
import { collectBrowserHealth, expectBrowserHealth } from "../helpers/browser-health";
import { getTestPool } from "../helpers/db";

// Issue #614: replace a Grade's Active Phase with a new one and archive the old.
//
// Choice of fixture data and cleanup:
// This spec uses Program 1's seeded Grade 12 Active Phase ("Synthetic Grade 12 Active",
// Phase 5) because holisticTeacherPage, holisticPmPage, holisticProgramAdminPage, and
// holisticAdminPage are already wired to Program 1's School, Mentees, and Phase Plan
// (including Phase 4's existing Challenge Category Note for heatmap comparisons).
// `beforeAll` records a snapshot of the Plan's original rows and seeds one submitted Note
// (with distinctive Challenge Categories), one Follow-up Note, and one unsubmitted draft on
// Phase 5; `afterAll` deletes every row this spec created and restores the exact original
// Phase states, positions, revisions, and freeze metadata so later specs see the seeded DB
// unchanged.

const REPLACED_ERROR =
  "This Phase was replaced. Notes can be added or changed only in the current Phase.";
const LEAVE_UNSAVED_PROMPT = "Leave this page? What you typed here was not saved and will be gone.";
const REPLACEMENT_TITLE = "Synthetic Grade 12 Wellbeing";
const REPLACEMENT_GUIDANCE = "Focus on student wellbeing and exam readiness.";
const REPLACEMENT_QUESTION = "How is the student coping with exam preparation?";
const SEEDED_SUBMITTED_ANSWER = "E2E614 submitted answer on archived Phase 5";
const SEEDED_FOLLOW_UP_ANSWER = "E2E614 follow-up note on archived Phase 5";
const SEEDED_DRAFT_ANSWER = "E2E614 unsubmitted draft on old Phase 5";

const CATEGORY_CODES = [
  "academic.subject_concept",
  "academic.backlogs_workload",
  "academic.exam_related",
  "academic.test_preparation",
  "academic.other",
  "academic.no_major_issue",
  "non_academic.time_management",
  "non_academic.confidence_motivation",
  "non_academic.adjustment",
  "non_academic.wellness",
  "non_academic.emotional_social",
  "non_academic.career_uncertainty",
  "non_academic.financial",
  "non_academic.communication_language",
  "non_academic.other",
  "non_academic.no_major_issue",
] as const;

type Snapshot = {
  planId: number;
  schoolCode: string;
  schoolName: string;
  mentorUserId: number;
  oldPhaseId: number;
  oldPhaseRevision: number;
  oldPhaseFrozenAt: string | null;
  oldPhaseFrozenByUserId: number | null;
  lockedPhaseId: number;
  lockedPhasePosition: number;
  lockedPhaseRevision: number;
  submittedStudentId: number;
  draftStudentId: number;
  emptyStudentId: number;
  expectedSubmittedAnswer: string;
  archivedCategoryCellIndices: number[];
  expectedSubmittedCount: number;
  expectedDraftCount: number;
  expectedFollowUpCount: number;
  maxTransitionId: number;
  maxAuditId: number;
  seededNoteIds: number[];
  seededFollowUpId: number;
  replacementPhaseId: number;
};

let snapshot: Snapshot;

function studentQuery() {
  return `school_code=${snapshot.schoolCode}&program_id=1&academic_year=2026-2027`;
}

function studentPhaseUrl(studentId: number, phaseId: number) {
  return `/holistic-mentorship/students/${studentId}/phases/${phaseId}?${studentQuery()}`;
}

function installWebAudioMicrophone() {
  navigator.mediaDevices.getUserMedia = async () => {
    const audio = new AudioContext();
    const tone = audio.createOscillator();
    const microphone = audio.createMediaStreamDestination();
    tone.connect(microphone);
    tone.start();
    return microphone.stream;
  };
}

async function teacherDictationRecords() {
  const pool = getTestPool();
  try {
    const result = await pool.query<{ count: string }>(
      `SELECT COUNT(*) AS count FROM holistic_mentorship_dictation_usage_records record
       JOIN "user" mentor ON mentor.id = record.mentor_user_id
       WHERE LOWER(mentor.email) = 'e2e-holistic-teacher@test.local'`,
    );
    return Number(result.rows[0].count);
  } finally {
    await pool.end();
  }
}

async function readPhaseRevision(phaseId: number): Promise<number> {
  const pool = getTestPool();
  try {
    const result = await pool.query<{ revision: number }>(
      "SELECT revision FROM holistic_mentorship_phases WHERE id = $1",
      [phaseId],
    );
    return Number(result.rows[0].revision);
  } finally {
    await pool.end();
  }
}

async function replaceViaAdminApi(adminPage: Page, draftId: number) {
  const revision = await readPhaseRevision(draftId);
  const response = await adminPage.request.patch("/api/holistic-mentorship/phase-plans", {
    data: {
      action: "replace",
      program_id: 1,
      phase_id: draftId,
      expected_revision: revision,
      expected_archiving_phase_id: snapshot.oldPhaseId,
      confirmed: true,
    },
  });
  expect(response.status(), "Admin API replace").toBe(200);
}

async function undoViaAdminApi(adminPage: Page, replacementId: number) {
  const revision = await readPhaseRevision(replacementId);
  const response = await adminPage.request.patch("/api/holistic-mentorship/phase-plans", {
    data: {
      action: "undo_replacement",
      program_id: 1,
      phase_id: replacementId,
      expected_revision: revision,
      confirmed: true,
    },
  });
  expect(response.status(), "Admin API undo_replacement").toBe(200);
}

async function assertAdminOrPmArchivedViews(page: Page, roleLabel: string) {
  const health = collectBrowserHealth(page);

  // 1. Student page: "Phase 5 (archived)" tab, read-only, showing the old submitted Notes & Follow-up.
  await page.goto(studentPhaseUrl(snapshot.submittedStudentId, snapshot.oldPhaseId));
  const archivedTab = page.getByRole("tab", {
    name: /Phase 5 \(archived\).*Synthetic Grade 12 Active/,
  });
  await expect(archivedTab, `${roleLabel}: archived tab`).toBeVisible();
  await expect(archivedTab).toHaveAttribute("aria-selected", "true");
  await expect(
    page.getByRole("tab", { name: new RegExp(`Phase 5\\b.*${REPLACEMENT_TITLE}`) }),
    `${roleLabel}: live replacement tab`,
  ).toBeVisible();
  await expect(page.getByText(/This Phase is archived/i)).toBeVisible();
  await expect(page.getByText(snapshot.expectedSubmittedAnswer).first()).toBeVisible();
  await expect(page.getByText(SEEDED_FOLLOW_UP_ANSWER)).toBeVisible();
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Edit Notes" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add notes" })).toHaveCount(0);

  // 2. Students & Progress: Phase filter and Phase cell say "(archived)".
  await page.goto("/admin/holistic-mentorship?program_id=1");
  await expect(page.getByRole("heading", { name: "Holistic Mentorship" })).toBeVisible();
  const progressPhaseFilter = page.getByLabel("Phase lens", { exact: true });
  await expect(
    progressPhaseFilter.locator(`option[value="${snapshot.oldPhaseId}"]`),
  ).toHaveText("Phase 5 (archived): Synthetic Grade 12 Active (Grade 12)");
  await progressPhaseFilter.selectOption(String(snapshot.oldPhaseId));
  const progressTable = page.getByLabel("Student progress results");
  await expect(
    progressTable.getByText("Phase 5 (archived): Synthetic Grade 12 Active").first(),
  ).toBeVisible();
  await expect(progressTable.getByText("Archived", { exact: true }).first()).toBeVisible();

  // 3. Challenge Category Heatmap: "All Phases" omits Archived Notes; picking the Archived Phase shows them.
  await page.getByRole("tab", { name: "Challenge Categories" }).click();
  await expect(page.getByRole("heading", { name: "Challenge Categories" })).toBeVisible();
  await page.getByLabel("Program", { exact: true }).selectOption("1");
  await page.getByLabel("Grade", { exact: true }).selectOption("12");
  const heatmapPhase = page.getByLabel("Phase", { exact: true });
  await expect(
    heatmapPhase.locator(`option[value="${snapshot.oldPhaseId}"]`),
  ).toHaveText("Phase 5 (archived) - Synthetic Grade 12 Active");

  // Under "All Phases", Phase 4's seeded Note (Exam/Test related = 2, Time management = 6) counts (n = 1),
  // while Archived Phase 5's distinctive Challenge Categories are excluded.
  await heatmapPhase.selectOption("");
  const heatmap = page.getByRole("table", { name: "Challenge Category Heatmap" });
  const schoolRow = heatmap.locator("tbody tr", { hasText: snapshot.schoolName });
  await expect(schoolRow).toBeVisible();
  await expect(schoolRow.getByRole("rowheader")).toHaveText(new RegExp(`${snapshot.schoolName}\\s*n = 1`));
  await expect(schoolRow.getByRole("cell").nth(2)).toHaveText("100.0%");
  await expect(schoolRow.getByRole("cell").nth(6)).toHaveText("100.0%");
  for (const idx of snapshot.archivedCategoryCellIndices) {
    await expect(schoolRow.getByRole("cell").nth(idx)).toHaveText("0.0%");
  }

  // Picking the Archived Phase directly shows Archived Phase 5's Notes (n = 1) with its categories at 100%.
  await heatmapPhase.selectOption(String(snapshot.oldPhaseId));
  await expect(schoolRow).toBeVisible();
  await expect(schoolRow.getByRole("rowheader")).toHaveText(new RegExp(`${snapshot.schoolName}\\s*n = 1`));
  await expect(schoolRow.getByRole("cell").nth(2)).toHaveText("0.0%");
  await expect(schoolRow.getByRole("cell").nth(6)).toHaveText("0.0%");
  for (const idx of snapshot.archivedCategoryCellIndices) {
    await expect(schoolRow.getByRole("cell").nth(idx)).toHaveText("100.0%");
  }

  expectBrowserHealth(health);
}

test.describe.serial("Holistic Phase replacement (#614)", () => {
  test.beforeAll(async () => {
    const pool = getTestPool();
    try {
      const { rows: [meta] } = await pool.query<{
        plan_id: string;
        school_code: string;
        school_name: string;
        mentor_user_id: string;
        old_phase_id: string;
        old_phase_revision: number;
        old_phase_frozen_at: string | null;
        old_phase_frozen_by_user_id: string | null;
        locked_phase_id: string;
        locked_phase_position: number;
        locked_phase_revision: number;
        max_transition_id: string;
        max_audit_id: string;
      }>(
        `SELECT plan.id AS plan_id,
                school.code AS school_code,
                school.name AS school_name,
                mentor.id AS mentor_user_id,
                active_p5.id AS old_phase_id,
                active_p5.revision AS old_phase_revision,
                active_p5.frozen_at::text AS old_phase_frozen_at,
                active_p5.frozen_by_user_id AS old_phase_frozen_by_user_id,
                locked_p6.id AS locked_phase_id,
                locked_p6.position AS locked_phase_position,
                locked_p6.revision AS locked_phase_revision,
                COALESCE((SELECT MAX(id) FROM holistic_mentorship_phase_state_transitions), 0) AS max_transition_id,
                COALESCE((SELECT MAX(id) FROM holistic_mentorship_phase_mutation_audits), 0) AS max_audit_id
         FROM holistic_mentorship_phase_plans plan
         JOIN holistic_mentorship_phases active_p5
           ON active_p5.phase_plan_id = plan.id AND active_p5.title = 'Synthetic Grade 12 Active'
         JOIN holistic_mentorship_phases locked_p6
           ON locked_p6.phase_plan_id = plan.id AND locked_p6.title = 'Synthetic Grade 12 Locked'
         JOIN "user" mentor ON LOWER(mentor.email) = 'e2e-holistic-teacher@test.local'
         JOIN user_permission perm ON LOWER(perm.email) = 'e2e-holistic-teacher@test.local'
         JOIN school ON school.code = perm.school_codes[1]
         WHERE plan.program_id = 1 AND plan.academic_year = '2026-2027'
         LIMIT 1`,
      );
      expect(meta, "fixture Plan 1 needs Synthetic Grade 12 Active and Locked").toBeTruthy();

      const { rows: grade12Mentees } = await pool.query<{ student_id: string }>(
        `SELECT mapping.student_id
         FROM holistic_mentorship_mentor_mentee_mappings mapping
         JOIN student ON student.id = mapping.student_id
         JOIN enrollment_record enrollment
           ON enrollment.user_id = student.user_id AND enrollment.group_type = 'grade'
          AND enrollment.academic_year = '2026-2027' AND enrollment.is_current IS TRUE
         JOIN grade ON grade.id = enrollment.group_id AND grade.number = 12
         WHERE mapping.program_id = 1 AND mapping.academic_year = '2026-2027'
           AND mapping.ended_at IS NULL AND mapping.mentor_user_id = $1
         ORDER BY mapping.student_id`,
        [Number(meta.mentor_user_id)],
      );
      expect(grade12Mentees.length, "fixture needs 3 Grade 12 Mentees").toBeGreaterThanOrEqual(3);

      const submittedStudentId = Number(grade12Mentees[0].student_id);
      const draftStudentId = Number(grade12Mentees[1].student_id);
      const emptyStudentId = Number(grade12Mentees[2].student_id);
      const oldPhaseId = Number(meta.old_phase_id);
      const mentorUserId = Number(meta.mentor_user_id);

      const { rows: questions } = await pool.query<{ id: string }>(
        "SELECT id FROM holistic_mentorship_phase_questions WHERE phase_id = $1 ORDER BY position",
        [oldPhaseId],
      );
      expect(questions.length).toBeGreaterThan(0);

      // Reuse an existing submitted Note on Phase 5 if an earlier spec (holistic-mentorship.spec.ts)
      // already submitted one for grade12Mentees[0]; otherwise seed our own submitted Note with
      // distinctive Challenge Categories. Track only Note rows inserted here so afterAll leaves
      // prior specs' data untouched.
      const seededNoteIds: number[] = [];
      let expectedSubmittedAnswer = SEEDED_SUBMITTED_ANSWER;
      let archivedCategoryCellIndices: number[] = [0, 12];

      const { rows: [existingSub] } = await pool.query<{ id: string; state: string }>(
        `SELECT id, state FROM holistic_mentorship_post_session_notes
         WHERE student_id = $1 AND phase_id = $2`,
        [submittedStudentId, oldPhaseId],
      );
      if (existingSub && existingSub.state === "submitted") {
        const { rows: [ans] } = await pool.query<{ answer: string }>(
          "SELECT answer FROM holistic_mentorship_post_session_answers WHERE notes_id = $1 ORDER BY question_id LIMIT 1",
          [Number(existingSub.id)],
        );
        expectedSubmittedAnswer = ans.answer;
        const { rows: cats } = await pool.query<{ category_code: string }>(
          "SELECT category_code FROM holistic_mentorship_post_session_note_challenges WHERE notes_id = $1",
          [Number(existingSub.id)],
        );
        archivedCategoryCellIndices = cats
          .map(({ category_code }) => CATEGORY_CODES.indexOf(category_code as (typeof CATEGORY_CODES)[number]))
          .filter((idx) => idx >= 0 && idx !== 2 && idx !== 6);
        expect(archivedCategoryCellIndices.length).toBeGreaterThan(0);
      } else {
        const { rows: [subNote] } = await pool.query<{ id: string }>(
          `INSERT INTO holistic_mentorship_post_session_notes
             (student_id, phase_id, author_user_id, state, revision,
              first_drafted_at, first_submitted_at, last_edited_at, inserted_at, updated_at)
           VALUES ($1, $2, $3, 'submitted', 1, now() - interval '2 hours',
                   now() - interval '1 hour', now() - interval '1 hour', now(), now())
           RETURNING id`,
          [submittedStudentId, oldPhaseId, mentorUserId],
        );
        const subNoteId = Number(subNote.id);
        seededNoteIds.push(subNoteId);
        for (const question of questions) {
          await pool.query(
            `INSERT INTO holistic_mentorship_post_session_answers (notes_id, question_id, answer, inserted_at, updated_at)
             VALUES ($1, $2, $3, now(), now())`,
            [subNoteId, Number(question.id), SEEDED_SUBMITTED_ANSWER],
          );
        }
        await pool.query(
          `INSERT INTO holistic_mentorship_post_session_note_challenges (notes_id, category_code, inserted_at, updated_at)
           VALUES ($1, 'academic.subject_concept', now(), now()),
                  ($1, 'non_academic.financial', now(), now())`,
          [subNoteId],
        );
      }

      const { rows: [followUp] } = await pool.query<{ id: string }>(
        `INSERT INTO holistic_mentorship_follow_up_notes
           (student_id, phase_id, author_user_id, author_email,
            challenges_answer, solutions_answer, action_plan_answer, submitted_at, inserted_at, updated_at)
         VALUES ($1, $2, $3, 'e2e-holistic-teacher@test.local',
                 $4, 'Practice mock papers.', 'Follow daily schedule.', now() - interval '30 minutes', now(), now())
         RETURNING id`,
        [submittedStudentId, oldPhaseId, mentorUserId, SEEDED_FOLLOW_UP_ANSWER],
      );

      const { rows: [draftNote] } = await pool.query<{ id: string }>(
        `INSERT INTO holistic_mentorship_post_session_notes
           (student_id, phase_id, author_user_id, state, revision,
            first_drafted_at, last_edited_at, inserted_at, updated_at)
         VALUES ($1, $2, $3, 'draft', 1, now() - interval '15 minutes', now() - interval '15 minutes', now(), now())
         RETURNING id`,
        [draftStudentId, oldPhaseId, mentorUserId],
      );
      const draftNoteId = Number(draftNote.id);
      seededNoteIds.push(draftNoteId);
      await pool.query(
        `INSERT INTO holistic_mentorship_post_session_answers (notes_id, question_id, answer, inserted_at, updated_at)
         VALUES ($1, $2, $3, now(), now())`,
        [draftNoteId, Number(questions[0].id), SEEDED_DRAFT_ANSWER],
      );

      const { rows: [counts] } = await pool.query<{
        submitted: string;
        drafts: string;
        follow_ups: string;
      }>(
        `SELECT
           (SELECT COUNT(*) FROM holistic_mentorship_post_session_notes
            WHERE phase_id = $1 AND state = 'submitted') AS submitted,
           (SELECT COUNT(*) FROM holistic_mentorship_post_session_notes notes
            WHERE notes.phase_id = $1 AND notes.state = 'draft'
              AND (EXISTS (SELECT 1 FROM holistic_mentorship_post_session_answers a WHERE a.notes_id = notes.id AND a.answer ~ '[^[:space:]]')
                OR EXISTS (SELECT 1 FROM holistic_mentorship_post_session_note_challenges c WHERE c.notes_id = notes.id))) AS drafts,
           (SELECT COUNT(*) FROM holistic_mentorship_follow_up_notes WHERE phase_id = $1) AS follow_ups`,
        [oldPhaseId],
      );

      await pool.query(
        `UPDATE holistic_mentorship_phases
         SET frozen_at = COALESCE(frozen_at, now() - interval '2 hours'),
             frozen_by_user_id = COALESCE(frozen_by_user_id, $2)
         WHERE id = $1`,
        [oldPhaseId, mentorUserId],
      );

      snapshot = {
        planId: Number(meta.plan_id),
        schoolCode: meta.school_code,
        schoolName: meta.school_name,
        mentorUserId,
        oldPhaseId,
        oldPhaseRevision: Number(meta.old_phase_revision),
        oldPhaseFrozenAt: meta.old_phase_frozen_at,
        oldPhaseFrozenByUserId: meta.old_phase_frozen_by_user_id == null ? null : Number(meta.old_phase_frozen_by_user_id),
        lockedPhaseId: Number(meta.locked_phase_id),
        lockedPhasePosition: Number(meta.locked_phase_position),
        lockedPhaseRevision: Number(meta.locked_phase_revision),
        submittedStudentId,
        draftStudentId,
        emptyStudentId,
        expectedSubmittedAnswer,
        archivedCategoryCellIndices,
        expectedSubmittedCount: Number(counts.submitted),
        expectedDraftCount: Number(counts.drafts),
        expectedFollowUpCount: Number(counts.follow_ups),
        maxTransitionId: Number(meta.max_transition_id),
        maxAuditId: Number(meta.max_audit_id),
        seededNoteIds,
        seededFollowUpId: Number(followUp.id),
        replacementPhaseId: 0,
      };
    } finally {
      await pool.end();
    }
  });

  test.afterAll(async () => {
    if (!snapshot) return;
    const pool = getTestPool();
    try {
      await pool.query("BEGIN");
      await pool.query(
        "ALTER TABLE holistic_mentorship_follow_up_notes DISABLE TRIGGER hm_follow_up_notes_immutable",
      );
      await pool.query(
        "DELETE FROM holistic_mentorship_follow_up_notes WHERE id = $1",
        [snapshot.seededFollowUpId],
      );
      await pool.query(
        "ALTER TABLE holistic_mentorship_follow_up_notes ENABLE TRIGGER hm_follow_up_notes_immutable",
      );
      await pool.query(
        "DELETE FROM holistic_mentorship_post_session_note_challenges WHERE notes_id = ANY($1::bigint[])",
        [snapshot.seededNoteIds],
      );
      await pool.query(
        "DELETE FROM holistic_mentorship_post_session_answers WHERE notes_id = ANY($1::bigint[])",
        [snapshot.seededNoteIds],
      );
      await pool.query(
        "DELETE FROM holistic_mentorship_post_session_notes WHERE id = ANY($1::bigint[])",
        [snapshot.seededNoteIds],
      );
      await pool.query(
        "DELETE FROM holistic_mentorship_phase_state_transitions WHERE id > $1",
        [snapshot.maxTransitionId],
      );
      await pool.query(
        "DELETE FROM holistic_mentorship_phase_mutation_audits WHERE id > $1",
        [snapshot.maxAuditId],
      );
      // Remove any Replacement Draft / replacement Phase rows created during this spec.
      await pool.query(
        `DELETE FROM holistic_mentorship_phase_questions
         WHERE phase_id IN (
           SELECT id FROM holistic_mentorship_phases
           WHERE phase_plan_id = $1 AND replaces_phase_id IS NOT NULL
         )`,
        [snapshot.planId],
      );
      await pool.query(
        `DELETE FROM holistic_mentorship_phases
         WHERE phase_plan_id = $1 AND replaces_phase_id IS NOT NULL`,
        [snapshot.planId],
      );
      // Restore original Grade 12 Active and Locked Phases to their exact pre-spec state.
      await pool.query(
        `UPDATE holistic_mentorship_phases
         SET state = 'open',
             revision = $2,
             frozen_at = $3::timestamptz,
             frozen_by_user_id = $4
         WHERE id = $1`,
        [
          snapshot.oldPhaseId,
          snapshot.oldPhaseRevision,
          snapshot.oldPhaseFrozenAt,
          snapshot.oldPhaseFrozenByUserId,
        ],
      );
      await pool.query(
        `UPDATE holistic_mentorship_phases
         SET position = $2,
             revision = $3
         WHERE id = $1`,
        [snapshot.lockedPhaseId, snapshot.lockedPhasePosition, snapshot.lockedPhaseRevision],
      );
      await pool.query("COMMIT");
    } catch (error) {
      await pool.query("ROLLBACK");
      throw error;
    } finally {
      await pool.end();
    }
  });

  test("Admin prepares a replacement draft, replaces Phase 5, undoes it, and replaces again in Phase Setup", async ({
    holisticAdminPage: page,
  }) => {
    const health = collectBrowserHealth(page);
    await page.goto("/admin/holistic-mentorship?program_id=1");
    await page.getByRole("tab", { name: "Phase Setup" }).click();

    const phaseSetup = page.getByRole("region", { name: "Phase Setup" });
    const phasePlan = phaseSetup.getByRole("navigation", { name: "Ordered Phase Plan" });
    const grade12Section = phasePlan.getByRole("region", { name: "Grade 12 Phases" });

    // Select Grade 12 Active Phase (Phase 5) and click "Prepare a replacement".
    await grade12Section.getByRole("button", { name: /Synthetic Grade 12 Active/ }).click();
    await phaseSetup.getByRole("button", { name: "Prepare a replacement" }).click();

    await phaseSetup.getByRole("textbox", { name: "Title", exact: true }).fill(REPLACEMENT_TITLE);
    await phaseSetup.getByRole("textbox", { name: "Guidance Markdown", exact: true }).fill(REPLACEMENT_GUIDANCE);
    await phaseSetup.getByRole("textbox", { name: "Question 1", exact: true }).fill(REPLACEMENT_QUESTION);

    const prepareResponse = page.waitForResponse((response) =>
      response.request().method() === "POST" && response.url().includes("/api/holistic-mentorship/phase-plans"),
    );
    await phaseSetup.getByRole("button", { name: "Save draft" }).click();
    const prepared = (await (await prepareResponse).json()) as { ok: true; id: number };
    expect(prepared.ok).toBe(true);
    snapshot.replacementPhaseId = prepared.id;

    // Draft shows under its target, marked not visible to Mentors.
    const draftButton = grade12Section.getByRole("button", { name: new RegExp(REPLACEMENT_TITLE) });
    await expect(draftButton).toBeVisible();
    await expect(draftButton).toContainText("Replacement draft, not visible to Mentors");

    // Click "Replace Phase 5 now" and check confirmation prompt details (Program, Phase, counts).
    let replaceConfirmMessage = "";
    page.once("dialog", (dialog) => {
      replaceConfirmMessage = dialog.message();
      void dialog.accept();
    });
    const replaceDone = page.waitForResponse((response) =>
      response.request().method() === "PATCH" && response.url().includes("/api/holistic-mentorship/phase-plans"),
    );
    await phaseSetup.getByRole("button", { name: "Replace Phase 5 now" }).click();
    expect((await replaceDone).status()).toBe(200);

    expect(replaceConfirmMessage).toContain("Replace Phase 5 in JNV CoE now?");
    expect(replaceConfirmMessage).toContain("Phase 5 - Synthetic Grade 12 Active will be archived");
    expect(replaceConfirmMessage).toContain(
      snapshot.expectedSubmittedCount === 1
        ? "1 Student with submitted Notes"
        : `${snapshot.expectedSubmittedCount} Students with submitted Notes`,
    );
    expect(replaceConfirmMessage).toContain(
      snapshot.expectedDraftCount === 1
        ? "1 unsubmitted draft"
        : `${snapshot.expectedDraftCount} unsubmitted drafts`,
    );
    expect(replaceConfirmMessage).toContain(
      snapshot.expectedFollowUpCount === 1
        ? "1 Follow-up Note"
        : `${snapshot.expectedFollowUpCount} Follow-up Notes`,
    );
    expect(replaceConfirmMessage).toContain("Mentors will no longer see any of it.");

    // New Phase shows as Phase 5 Active; old Phase moves under "Archived".
    const liveReplacementButton = grade12Section.getByRole("button", { name: new RegExp(REPLACEMENT_TITLE) });
    await expect(liveReplacementButton).toContainText(/^5/);
    await expect(liveReplacementButton).toContainText("Active");
    await expect(phaseSetup.getByRole("heading", { name: `Phase 5 - ${REPLACEMENT_TITLE}` })).toBeVisible();
    await expect(grade12Section.getByRole("heading", { name: "Archived", exact: true })).toBeVisible();
    const archivedButton = grade12Section.getByRole("button", { name: /Synthetic Grade 12 Active/ });
    await expect(archivedButton).toContainText(/^5/);
    await expect(archivedButton).toContainText("Archived");
    await expect(archivedButton).toContainText("e2e-holistic-admin@test.local");

    // Undo replacement restores the old Phase as Active and puts the new one back as a draft.
    let undoConfirmMessage = "";
    page.once("dialog", (dialog) => {
      undoConfirmMessage = dialog.message();
      void dialog.accept();
    });
    const undoDone = page.waitForResponse((response) =>
      response.request().method() === "PATCH" && response.url().includes("/api/holistic-mentorship/phase-plans"),
    );
    await phaseSetup.getByRole("button", { name: "Undo replacement" }).click();
    expect((await undoDone).status()).toBe(200);
    expect(undoConfirmMessage).toContain("Undo replacement of Phase 5?");

    await expect(grade12Section.getByRole("button", { name: /Synthetic Grade 12 Active/ })).toContainText("Active");
    const restoredDraft = grade12Section.getByRole("button", { name: new RegExp(REPLACEMENT_TITLE) });
    await expect(restoredDraft).toContainText("Replacement draft, not visible to Mentors");
    await restoredDraft.click();
    await expect(phaseSetup.getByRole("button", { name: "Delete draft" })).toBeDisabled();

    // Replace again for the Mentor and Admin/PM journeys.
    page.once("dialog", (dialog) => void dialog.accept());
    const replaceAgain = page.waitForResponse((response) =>
      response.request().method() === "PATCH" && response.url().includes("/api/holistic-mentorship/phase-plans"),
    );
    await phaseSetup.getByRole("button", { name: "Replace Phase 5 now" }).click();
    expect((await replaceAgain).status()).toBe(200);
    await expect(grade12Section.getByRole("button", { name: new RegExp(REPLACEMENT_TITLE) })).toContainText("Active");

    expectBrowserHealth(health);
  });

  test("Mentor sees only the new Phase 5, has no Archived tab, and redirects from old and never-visible ids", async ({
    holisticTeacherPage: page,
  }) => {
    const health = collectBrowserHealth(page);

    await page.goto(studentPhaseUrl(snapshot.submittedStudentId, snapshot.replacementPhaseId));
    await expect(page.getByRole("tab", { name: new RegExp(`Phase 5\\b.*${REPLACEMENT_TITLE}`) })).toBeVisible();
    await expect(page.getByRole("tab", { name: /archived/i })).toHaveCount(0);
    await expect(page.getByText("Synthetic Grade 12 Active")).toHaveCount(0);
    await expect(page.getByText(snapshot.expectedSubmittedAnswer)).toHaveCount(0);

    // Direct link to the old (Archived) Phase redirects to the new Phase 5.
    await page.goto(studentPhaseUrl(snapshot.submittedStudentId, snapshot.oldPhaseId));
    await expect(page).toHaveURL(new RegExp(`/phases/${snapshot.replacementPhaseId}\\b`));
    await expect(page.getByRole("tab", { name: new RegExp(`Phase 5\\b.*${REPLACEMENT_TITLE}`) })).toBeVisible();

    // Direct link to a never-visible Phase id also redirects to the new Phase 5.
    await page.goto(studentPhaseUrl(snapshot.submittedStudentId, 999999999));
    await expect(page).toHaveURL(new RegExp(`/phases/${snapshot.replacementPhaseId}\\b`));

    expectBrowserHealth(health);
  });

  test("Mentor mid-typing Post-Session Notes freezes when replaced, keeps typed text, and links to the new Phase", async ({
    holisticAdminPage,
    holisticTeacherPage: page,
  }) => {
    // Undo so old Phase 5 is Active again while the Mentor opens the form; then Replace mid-typing.
    await undoViaAdminApi(holisticAdminPage, snapshot.replacementPhaseId);
    const typedText = "Typed while old Phase 5 was replaced";

    await page.goto(studentPhaseUrl(snapshot.emptyStudentId, snapshot.oldPhaseId));
    const answer = page.getByRole("textbox").first();
    await expect(answer).toBeVisible();
    await page.waitForLoadState("networkidle");

    await replaceViaAdminApi(holisticAdminPage, snapshot.replacementPhaseId);

    const refused = page.waitForResponse((response) =>
      response.request().method() === "PATCH" && response.url().includes(`/phases/${snapshot.oldPhaseId}`),
    );
    await answer.click();
    await answer.pressSequentially(typedText, { delay: 10 });
    const reply = await refused;
    expect(reply.status()).toBe(422);
    expect(await reply.json()).toEqual({
      error: REPLACED_ERROR,
      currentPhaseId: snapshot.replacementPhaseId,
    });

    const alert = page.getByRole("alert").filter({ hasText: "This Phase was replaced while you were writing." });
    await expect(alert).toBeVisible();
    await expect(alert).toContainText("Nothing more can be saved here. Copy anything you need, then open the current Phase.");
    // Typed text stays on screen; form does not redirect/refresh away.
    await expect(page).toHaveURL(new RegExp(`/phases/${snapshot.oldPhaseId}\\b`));
    await expect(page.getByText(typedText)).toBeVisible();
    await expect(page.getByRole("textbox")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Submit Notes" })).toHaveCount(0);

    // Text the server never accepted is on screen, so leaving asks once (#614).
    let leavePrompt = "";
    page.once("dialog", (dialog) => {
      leavePrompt = dialog.message();
      void dialog.accept();
    });
    await alert.getByRole("link", { name: "open the current Phase" }).click();
    await expect(page).toHaveURL(new RegExp(`/phases/${snapshot.replacementPhaseId}\\b`));
    expect(leavePrompt).toBe(LEAVE_UNSAVED_PROMPT);
  });

  test("Mentor mid-typing a Follow-up Note pop-up freezes when replaced, keeps typed text, and links to the new Phase", async ({
    holisticAdminPage,
    holisticTeacherPage: page,
  }) => {
    await undoViaAdminApi(holisticAdminPage, snapshot.replacementPhaseId);
    const typedFollowUp = "Follow-up typed while Phase 5 was replaced";

    await page.goto(studentPhaseUrl(snapshot.submittedStudentId, snapshot.oldPhaseId));
    await page.getByRole("region", { name: "Follow-up Notes" }).getByRole("button", { name: "Add notes" }).click();
    const dialog = page.getByRole("dialog", { name: "Add follow-up notes" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("textbox").first().fill(typedFollowUp);

    await replaceViaAdminApi(holisticAdminPage, snapshot.replacementPhaseId);

    const refused = page.waitForResponse((response) =>
      response.request().method() === "POST" && response.url().includes(`/phases/${snapshot.oldPhaseId}/follow-up-notes`),
    );
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    const reply = await refused;
    expect(reply.status()).toBe(422);
    expect(await reply.json()).toEqual({
      error: REPLACED_ERROR,
      currentPhaseId: snapshot.replacementPhaseId,
    });

    const alert = dialog.getByRole("alert").filter({ hasText: "This Phase was replaced while you were writing." });
    await expect(alert).toBeVisible();
    await expect(dialog.getByRole("textbox").first()).toHaveValue(typedFollowUp);
    await expect(dialog.getByRole("textbox").first()).toHaveAttribute("readonly", "");
    await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
    await expect(page).toHaveURL(new RegExp(`/phases/${snapshot.oldPhaseId}\\b`));

    // Text the server never accepted is on screen, so leaving asks once (#614).
    let leavePrompt = "";
    page.once("dialog", (dialog) => {
      leavePrompt = dialog.message();
      void dialog.accept();
    });
    await alert.getByRole("link", { name: "open the current Phase" }).click();
    await expect(page).toHaveURL(new RegExp(`/phases/${snapshot.replacementPhaseId}\\b`));
    expect(leavePrompt).toBe(LEAVE_UNSAVED_PROMPT);
  });

  test("Mentor dictating when replaced freezes with the replaced message, keeps text, writes no usage record, and links to the new Phase", async ({
    holisticAdminPage,
    holisticTeacherPage: page,
  }) => {
    await undoViaAdminApi(holisticAdminPage, snapshot.replacementPhaseId);
    const recordsBefore = await teacherDictationRecords();
    await page.addInitScript(installWebAudioMicrophone);
    await page.route("**/dictation?**", (route) => route.continue());

    // Open the Mentee who already has a seeded draft on old Phase 5 so text is present without triggering autosave first.
    await page.goto(studentPhaseUrl(snapshot.draftStudentId, snapshot.oldPhaseId));
    const answer = page.getByRole("textbox").first();
    await expect(answer).toHaveValue(SEEDED_DRAFT_ANSWER);
    await page.waitForLoadState("networkidle");

    await replaceViaAdminApi(holisticAdminPage, snapshot.replacementPhaseId);

    const mic = page.getByRole("button", { name: /^Dictate/ }).first();
    await mic.click();
    await expect(page.getByText("Recording 0:01", { exact: true })).toBeVisible();
    const refused = page.waitForResponse((response) => response.url().includes("/dictation?"));
    await mic.click();
    const reply = await refused;
    expect(reply.status()).toBe(422);
    expect(await reply.json()).toEqual({
      error: REPLACED_ERROR,
      currentPhaseId: snapshot.replacementPhaseId,
    });

    const alert = page.getByRole("alert").filter({ hasText: "This Phase was replaced while you were writing." });
    await expect(alert).toBeVisible();
    await expect(page.getByText(SEEDED_DRAFT_ANSWER)).toBeVisible();
    await expect(page.getByText("Couldn't send that recording. Reload the page and try again.")).toHaveCount(0);
    await expect(page.getByRole("textbox")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Dictate/ })).toHaveCount(0);
    expect(await teacherDictationRecords()).toBe(recordsBefore);

    await alert.getByRole("link", { name: "open the current Phase" }).click();
    await expect(page).toHaveURL(new RegExp(`/phases/${snapshot.replacementPhaseId}\\b`));
  });

  test("Admin sees the Archived tab read-only, Students & Progress (archived), and heatmap filtering", async ({
    holisticAdminPage,
  }) => {
    await assertAdminOrPmArchivedViews(holisticAdminPage, "Holistic Admin");
  });

  test("Scoped Program Manager (read-only) sees the Archived tab, Students & Progress (archived), and heatmap filtering", async ({
    holisticPmPage,
  }) => {
    await assertAdminOrPmArchivedViews(holisticPmPage, "Program Manager");
  });
});

