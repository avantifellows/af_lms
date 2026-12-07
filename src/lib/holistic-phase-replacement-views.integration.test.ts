// @vitest-environment node
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import type { PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { CURRENT_ACADEMIC_YEAR } from "./constants";
import { HOLISTIC_PHASE_REPLACED_ERROR } from "./holistic-phase-messages";

// Mock only the auth/permission gates used by student-support-notes and the Student Phase
// JSON route so real Postgres queries run against each test's isolated synthetic data.
const { mockPermission, mockHolisticAccess, mockGetServerSession } = vi.hoisted(() => ({
  mockPermission: vi.fn(),
  mockHolisticAccess: vi.fn(),
  mockGetServerSession: vi.fn(),
}));
vi.mock("next-auth", () => ({ getServerSession: mockGetServerSession }));
vi.mock("./auth", () => ({ authOptions: {} }));
vi.mock("./permissions", () => ({ getResolvedPermission: mockPermission }));
vi.mock("./holistic-mentorship", () => ({ requireHolisticMentorshipAccess: mockHolisticAccess }));

// Issue #614 (Slice B): Mentor write refusals, Student Phase views (Teacher vs
// non-Teacher), Skipped/Pending replay across the four replacement timelines,
// Teacher redirect Active-Phase lookup, and Performance-tab notes against real Postgres.
// HOLISTIC_NOTES_TEST_DATABASE=dbservice_test_lms614 DATABASE_HOST=localhost \
// DATABASE_USER=postgres DATABASE_PASSWORD=postgres \
// npx vitest run --fileParallelism=false src/lib/holistic-phase-replacement-views.integration.test.ts
const database = process.env.HOLISTIC_NOTES_TEST_DATABASE;
const academicYear = CURRENT_ACADEMIC_YEAR;
const runId = randomUUID();
const ADMIN_EMAIL = "issue614-views-admin@example.test";
const MENTOR_EMAIL = "issue614-views-mentor@example.test";
const CATEGORIES = ["academic.exam_related", "non_academic.time_management"];

let db: typeof import("./db");
let plans: typeof import("./holistic-phase-plans");
let saveNotes: typeof import("./holistic-notes").saveHolisticNotes;
let addFollowUp: typeof import("./holistic-follow-up-notes").addHolisticFollowUpNote;
let checkDictationScope: typeof import("./holistic-dictation").checkHolisticDictationScope;
let readStudentPhase: typeof import("./holistic-student-phase").getHolisticStudentPhase;
let readActivePhaseId: typeof import("./holistic-student-phase").getHolisticStudentActivePhaseId;
let readNoteCounts: typeof import("./student-support-notes").getMentorNoteCounts;
let readNotes: typeof import("./student-support-notes").getMentorNotes;

let mentorId: number;
let schoolId: number;
let grade11Id: number;
let grade12Id: number;
let activePromptConfigId: number;

type Program = {
  programId: number;
  planId: number;
  schoolGroupId: number;
  batchGroupId: number;
};
type Phase = { phaseId: number; questionId: number };
type Mentee = { studentId: number; userId: number; mappingId: number };

async function insertId(client: PoolClient, sql: string, params: unknown[] = []) {
  const result = await client.query<{ id: string | number }>(sql, params);
  return Number(result.rows[0].id);
}

// Each test gets its own Program and Plan so Phases never leak across tests or workers.
async function seedProgram(): Promise<Program> {
  return db.withTransaction(async (client) => {
    const productId = await insertId(client,
      "INSERT INTO product (name, inserted_at, updated_at) VALUES ('Issue614 views', now(), now()) RETURNING id");
    const programId = await insertId(client,
      "INSERT INTO program (name, product_id, inserted_at, updated_at) VALUES ($1, $2, now(), now()) RETURNING id",
      [`Issue614 Views ${randomUUID().slice(0, 8)}`, productId]);
    const schoolGroupId = await insertId(client,
      `INSERT INTO "group" (type, child_id, inserted_at, updated_at)
       VALUES ('school', $1, now(), now()) RETURNING id`, [schoolId]);
    const batchId = await insertId(client,
      `INSERT INTO batch (name, program_id, inserted_at, updated_at)
       VALUES ('Issue614 views', $1, now(), now()) RETURNING id`, [programId]);
    const batchGroupId = await insertId(client,
      `INSERT INTO "group" (type, child_id, inserted_at, updated_at)
       VALUES ('batch', $1, now(), now()) RETURNING id`, [batchId]);
    await client.query(
      `INSERT INTO centres (name, school_id, program_id, is_physical, is_active)
       VALUES ('Issue614 views', $1, $2, true, true)`, [schoolId, programId]);
    const planId = await insertId(client,
      "INSERT INTO holistic_mentorship_phase_plans (program_id, academic_year) VALUES ($1, $2) RETURNING id",
      [programId, academicYear]);
    return { programId, planId, schoolGroupId, batchGroupId };
  });
}

async function seedPhase(
  program: Program,
  position: number,
  options: { state?: "open" | "locked"; gradeId?: number; title?: string; guidance?: string } = {},
): Promise<Phase> {
  return db.withTransaction(async (client) => {
    const phaseId = await insertId(client,
      `INSERT INTO holistic_mentorship_phases
         (phase_plan_id, grade_id, title, position, state, guidance_markdown, revision)
       VALUES ($1, $2, $3, $4, $5, $6, 1) RETURNING id`,
      [
        program.planId,
        options.gradeId ?? grade12Id,
        options.title ?? `Phase pos ${position}`,
        position,
        options.state ?? "open",
        options.guidance ?? `Guidance for pos ${position}`,
      ]);
    const questionId = await insertId(client,
      `INSERT INTO holistic_mentorship_phase_questions (phase_id, text, position)
       VALUES ($1, $2, 1) RETURNING id`,
      [phaseId, `Question for pos ${position}`]);
    return { phaseId, questionId };
  });
}

async function seedMentee(
  program: Program,
  options: { gradeId?: number; mappedAt?: string } = {},
): Promise<Mentee> {
  const gradeId = options.gradeId ?? grade12Id;
  return db.withTransaction(async (client) => {
    const userId = await insertId(client,
      `INSERT INTO "user" (first_name, last_name, inserted_at, updated_at)
       VALUES ('Asha', 'Student', now(), now()) RETURNING id`);
    const studentId = await insertId(client,
      "INSERT INTO student (user_id, inserted_at, updated_at) VALUES ($1, now(), now()) RETURNING id", [userId]);
    for (const groupId of [program.schoolGroupId, program.batchGroupId]) {
      await client.query("INSERT INTO group_user (user_id, group_id) VALUES ($1, $2)", [userId, groupId]);
    }
    await client.query(
      `INSERT INTO enrollment_record
         (user_id, group_type, group_id, academic_year, is_current, inserted_at, updated_at)
       VALUES ($1, 'grade', $2, $3, true, now(), now())`, [userId, gradeId, academicYear]);
    const mappingId = await insertId(client,
      `INSERT INTO holistic_mentorship_mentor_mentee_mappings
         (student_id, mentor_user_id, school_id, program_id, academic_year, started_at, assignment_source)
       VALUES ($1, $2, $3, $4, $5, COALESCE($6::timestamptz, now() - interval '1 day'), 'issue614_views_test')
       RETURNING id`,
      [studentId, mentorId, schoolId, program.programId, academicYear, options.mappedAt ?? null]);
    return { studentId, userId, mappingId };
  });
}

async function seedStudentProfile(studentId: number, entryGrade: 11 | 12) {
  const formId = entryGrade === 11 ? "6a44a83d1184e717b920c499" : "6a4deca8e030ebe34669fb0f";
  const sessionId = `EnableStudents_${formId}`;
  await db.withTransaction(async (client) => {
    const journeyId = await insertId(client,
      `INSERT INTO holistic_mentorship_profile_journeys
         (student_id, form_id, af_session_id, entry_grade, inserted_at, updated_at)
       VALUES ($1, $2, $3, $4, now(), now()) RETURNING id`,
      [studentId, formId, sessionId, entryGrade]);
    const profileId = await insertId(client,
      `INSERT INTO holistic_mentorship_student_profiles
         (profile_journey_id, prompt_configuration_id, schema_fingerprint, answer_fingerprint,
          warehouse_loaded_at, generated_at, revision, last_successful_etl_run_id, inserted_at, updated_at)
       VALUES ($1, $2, 'schema-v1', 'answer-v1', now(), now(), 1, 'run-1', now(), now()) RETURNING id`,
      [journeyId, activePromptConfigId]);
    for (let position = 1; position <= 5; position += 1) {
      await client.query(
        `INSERT INTO holistic_mentorship_student_profile_summaries
           (student_profile_id, position, question_set_title, summary, inserted_at, updated_at)
         VALUES ($1, $2, $3, $4, now(), now())`,
        [profileId, position, `Theme ${position}`, `Summary for theme ${position}`]);
    }
  });
}

async function phaseQuestionId(phaseId: number): Promise<number> {
  const [row] = await db.query<{ id: string | number }>(
    "SELECT id FROM holistic_mentorship_phase_questions WHERE phase_id = $1 ORDER BY position LIMIT 1",
    [phaseId],
  );
  return Number(row.id);
}

async function draft(program: Program, mentee: Mentee, phaseId: number, answer: string, expectedRevision = 0) {
  const questionId = await phaseQuestionId(phaseId);
  return saveNotes({
    studentId: mentee.studentId, phaseId, schoolId, programId: program.programId,
    academicYear, actorUserId: mentorId, mode: "draft", expectedRevision,
    answers: [{ questionId, answer }], challengeCategories: CATEGORIES,
  });
}

async function finalWrite(
  program: Program, mentee: Mentee, phaseId: number,
  mode: "submit" | "edit", expectedRevision: number, answer: string, expectedPhaseRevision = 1,
) {
  const questionId = await phaseQuestionId(phaseId);
  return saveNotes({
    studentId: mentee.studentId, phaseId, schoolId, programId: program.programId,
    academicYear, actorUserId: mentorId, mode, expectedRevision,
    expectedMappingId: mentee.mappingId, expectedPhaseRevision, confirmed: true,
    answers: [{ questionId, answer }], challengeCategories: CATEGORIES,
  });
}

function followUp(program: Program, mentee: Mentee, phaseId: number, challenges = "Exam stress") {
  return addFollowUp({
    studentId: mentee.studentId, phaseId, schoolId, programId: program.programId,
    academicYear, actorUserId: mentorId, actorEmail: MENTOR_EMAIL,
    answers: { challenges, solutions: null, action_plan: null },
  });
}

function dictationScope(program: Program, mentee: Mentee, phaseId: number, kind: "post_session" | "follow_up") {
  return checkDictationScope({
    studentId: mentee.studentId, phaseId, schoolId, programId: program.programId,
    academicYear, actorUserId: mentorId, kind,
  });
}

async function waitForBlockedBy(blockerPid: number): Promise<number> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const rows = await db.query<{ pid: number }>(
      `SELECT pid FROM pg_stat_activity
       WHERE datname = current_database() AND $1 = ANY(pg_blocking_pids(pid))`,
      [blockerPid],
    );
    if (rows.length > 0) return rows[0].pid;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Expected a session blocked by backend ${blockerPid}`);
}

async function holdingPhaseRow<T>(
  phaseId: number,
  during: (blockerPid: number, release: () => Promise<void>) => Promise<T>,
) {
  const blocker = await db.default.connect();
  let held = true;
  const release = async () => {
    if (!held) return;
    held = false;
    await blocker.query("ROLLBACK");
  };
  try {
    const pidResult = await blocker.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
    await blocker.query("BEGIN");
    await blocker.query("SELECT id FROM holistic_mentorship_phases WHERE id = $1 FOR UPDATE", [phaseId]);
    return await during(pidResult.rows[0].pid, release);
  } finally {
    await release();
    blocker.release();
  }
}

describe.skipIf(!database)("Holistic Phase replacement Mentor/Admin views against disposable Postgres (#614)", () => {
  beforeAll(async () => {
    const host = process.env.DATABASE_HOST || "localhost";
    if (!database || !/^dbservice_test_[a-z0-9_]+$/.test(database)
      || !["localhost", "127.0.0.1"].includes(host)) {
      throw new Error("Integration tests require a localhost/127.0.0.1 host and dbservice_test_ database name");
    }
    if ((globalThis as { pool?: unknown }).pool) {
      throw new Error("Integration tests must start before the database singleton is initialized");
    }
    process.env.DATABASE_HOST = host;
    process.env.DATABASE_NAME = database;
    process.env.DATABASE_SSL = "false";

    db = await import("./db");
    plans = await import("./holistic-phase-plans");
    saveNotes = (await import("./holistic-notes")).saveHolisticNotes;
    addFollowUp = (await import("./holistic-follow-up-notes")).addHolisticFollowUpNote;
    checkDictationScope = (await import("./holistic-dictation")).checkHolisticDictationScope;
    const studentPhase = await import("./holistic-student-phase");
    readStudentPhase = studentPhase.getHolisticStudentPhase;
    readActivePhaseId = studentPhase.getHolisticStudentActivePhaseId;
    const supportNotes = await import("./student-support-notes");
    readNoteCounts = supportNotes.getMentorNoteCounts;
    readNotes = supportNotes.getMentorNotes;

    const [connection] = await db.query<{ name: string; address: string }>(
      "SELECT current_database() AS name, host(inet_server_addr()) AS address");
    expect(connection.name).toBe(database);
    expect(["127.0.0.1", "::1"]).toContain(connection.address);

    await db.withTransaction(async (client) => {
      mentorId = await insertId(client,
        `INSERT INTO "user" (first_name, last_name, email, inserted_at, updated_at)
         VALUES ('Nila', 'Mentor', $1, now(), now()) RETURNING id`,
        [`issue614-views-mentor-${runId}@example.test`]);
      await client.query(
        `INSERT INTO grade (number, inserted_at, updated_at)
         SELECT needed.number, now(), now() FROM (VALUES (11), (12)) AS needed(number)
         WHERE NOT EXISTS (SELECT 1 FROM grade WHERE grade.number = needed.number)`);
      const grades = await client.query<{ number: number; id: string }>(
        "SELECT number, MIN(id) AS id FROM grade WHERE number IN (11, 12) GROUP BY number");
      grade11Id = Number(grades.rows.find((row) => row.number === 11)!.id);
      grade12Id = Number(grades.rows.find((row) => row.number === 12)!.id);
      schoolId = await insertId(client,
        "INSERT INTO school (name, inserted_at, updated_at) VALUES ('Issue614 views school', now(), now()) RETURNING id");

      // Reuse any existing active prompt configuration (single-active unique index).
      const existing = await client.query<{ id: string }>(
        "SELECT id FROM holistic_mentorship_prompt_configurations WHERE state = 'active' LIMIT 1");
      if (existing.rows[0]) {
        activePromptConfigId = Number(existing.rows[0].id);
      } else {
        const promptVersionId = await insertId(client,
          `INSERT INTO holistic_mentorship_prompt_versions (version, template_text, template_hash, inserted_at, updated_at)
           VALUES ($1, 'Summarize', 'hash-v1', now(), now()) RETURNING id`,
          [`issue614-views-${runId}`]);
        activePromptConfigId = await insertId(client,
          `INSERT INTO holistic_mentorship_prompt_configurations
             (prompt_version_id, model_id, state, inserted_at, updated_at)
           VALUES ($1, 'test-model', 'active', now(), now()) RETURNING id`,
          [promptVersionId]);
      }
    });
  }, 20000);

  afterAll(async () => {
    if (!db) return;
    await db.default.end();
    delete (globalThis as { pool?: unknown }).pool;
  });

  it("refuses writes on Archived and undone-draft Phases with currentPhaseId, and hides never-live drafts as 404", async () => {
    const program = await seedProgram();
    const p4 = await seedPhase(program, 1, { gradeId: grade12Id, title: "Goal setting" });
    const p5 = await seedPhase(program, 2, { gradeId: grade12Id, title: "Career clarity" });
    const done = await seedMentee(program);
    const drafting = await seedMentee(program);
    const pending = await seedMentee(program);

    // Mentor submits Notes + Follow-up on p5 for `done`, and saves a draft for `drafting`.
    expect(await draft(program, done, p5.phaseId, "Submitted in old P5")).toMatchObject({ ok: true, revision: 1 });
    expect(await finalWrite(program, done, p5.phaseId, "submit", 1, "Submitted in old P5")).toMatchObject({ ok: true, revision: 2 });
    expect(await followUp(program, done, p5.phaseId, "Old follow-up")).toMatchObject({ ok: true });
    expect(await draft(program, drafting, p5.phaseId, "Half written")).toMatchObject({ ok: true, revision: 1 });

    // Prepare a never-live Replacement Draft: every Mentor write against its id is 404 Not found.
    const prepared = await plans.prepareHolisticPhaseReplacement({
      programId: program.programId, phaseId: p5.phaseId, expectedRevision: 1,
      title: "Mental wellbeing", guidanceMarkdown: "Focus on wellbeing",
      questions: [{ text: "How is the student coping?" }], actorEmail: ADMIN_EMAIL,
    });
    const draftId = (prepared as { ok: true; id: number }).id;

    expect(await draft(program, pending, draftId, "Guessing draft id")).toEqual({ ok: false, status: 404, error: "Not found" });
    expect(await followUp(program, done, draftId)).toEqual({ ok: false, status: 404, error: "Not found" });
    expect(await dictationScope(program, pending, draftId, "post_session")).toEqual({ ok: false, status: 404, error: "Not found" });
    expect(await dictationScope(program, done, draftId, "follow_up")).toEqual({ ok: false, status: 404, error: "Not found" });

    // Replace goes live: p5 -> archived, draftId -> open.
    expect(await plans.replaceHolisticPhase({
      programId: program.programId, phaseId: draftId, expectedRevision: 1,
      expectedArchivingPhaseId: p5.phaseId, confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: true, id: draftId, revision: 2 });

    // Every Mentor write on the Archived Phase p5 is refused with 422 replaced + currentPhaseId = draftId.
    const replacedToNew = { ok: false, status: 422, error: HOLISTIC_PHASE_REPLACED_ERROR, currentPhaseId: draftId };
    expect(await finalWrite(program, done, p5.phaseId, "edit", 2, "Late edit", 2)).toEqual(replacedToNew);
    expect(await followUp(program, done, p5.phaseId)).toEqual(replacedToNew);
    expect(await draft(program, drafting, p5.phaseId, "More typing", 1)).toEqual(replacedToNew);
    expect(await finalWrite(program, drafting, p5.phaseId, "submit", 1, "Half written", 2)).toEqual(replacedToNew);
    expect(await draft(program, pending, p5.phaseId, "Late start", 0)).toEqual(replacedToNew);
    expect(await dictationScope(program, done, p5.phaseId, "post_session")).toEqual(replacedToNew);
    expect(await dictationScope(program, done, p5.phaseId, "follow_up")).toEqual(replacedToNew);

    // Undo replacement (no Mentor notes exist on draftId yet): p5 restored to open, draftId back to replacement_draft.
    expect(await plans.undoHolisticPhaseReplacement({
      programId: program.programId, phaseId: draftId, expectedRevision: 2,
      confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: true, id: draftId, revision: 3 });

    // Writes to the undone draft get 422 replaced + currentPhaseId = restored p5.
    const replacedToRestored = { ok: false, status: 422, error: HOLISTIC_PHASE_REPLACED_ERROR, currentPhaseId: p5.phaseId };
    expect(await draft(program, pending, draftId, "Writing on undone draft")).toEqual(replacedToRestored);
    expect(await followUp(program, done, draftId)).toEqual(replacedToRestored);
    expect(await dictationScope(program, pending, draftId, "post_session")).toEqual(replacedToRestored);
    expect(await dictationScope(program, done, draftId, "follow_up")).toEqual(replacedToRestored);

    // Restored p5 is writable again! (Revision bumped twice: archive -> 2, restore -> 3.)
    expect(await finalWrite(program, done, p5.phaseId, "edit", 2, "Edited after undo", 3)).toMatchObject({ ok: true, revision: 3 });
    expect(await followUp(program, done, p5.phaseId, "Follow-up after undo")).toMatchObject({ ok: true });
    expect(await dictationScope(program, done, p5.phaseId, "follow_up")).toBeNull();
    expect(p4.phaseId).toBeGreaterThan(0);
  });

  it("returns the replaced error with the right currentPhaseId when a Mentor write races Replace or Undo", async () => {
    const program = await seedProgram();
    const p4 = await seedPhase(program, 1, { gradeId: grade12Id, title: "Original P4" });
    const mentee = await seedMentee(program);

    const prep = await plans.prepareHolisticPhaseReplacement({
      programId: program.programId, phaseId: p4.phaseId, expectedRevision: 1,
      title: "Replacement P4", guidanceMarkdown: "Ready", questions: [{ text: "Q" }], actorEmail: ADMIN_EMAIL,
    });
    const draftId = (prep as { ok: true; id: number }).id;

    // Race 1: Mentor save on p4 waits behind Replace -> gets 422 replaced with currentPhaseId = draftId.
    const [replaced, writeOld] = await holdingPhaseRow(draftId, async (blockerPid, release) => {
      const replacing = plans.replaceHolisticPhase({
        programId: program.programId, phaseId: draftId, expectedRevision: 1,
        expectedArchivingPhaseId: p4.phaseId, confirmed: true, actorEmail: ADMIN_EMAIL,
      });
      const adminPid = await waitForBlockedBy(blockerPid);
      const saving = draft(program, mentee, p4.phaseId, "Racing Replace");
      await waitForBlockedBy(adminPid);
      await release();
      return Promise.all([replacing, saving]);
    });
    expect(replaced).toEqual({ ok: true, id: draftId, revision: 2 });
    expect(writeOld).toEqual({
      ok: false, status: 422, error: HOLISTIC_PHASE_REPLACED_ERROR, currentPhaseId: draftId,
    });

    // Race 2: Mentor save on draftId waits behind Undo -> gets 422 replaced with currentPhaseId = p4.phaseId.
    const [undone, writeNew] = await holdingPhaseRow(p4.phaseId, async (blockerPid, release) => {
      const undoing = plans.undoHolisticPhaseReplacement({
        programId: program.programId, phaseId: draftId, expectedRevision: 2,
        confirmed: true, actorEmail: ADMIN_EMAIL,
      });
      const adminPid = await waitForBlockedBy(blockerPid);
      const saving = draft(program, mentee, draftId, "Racing Undo");
      await waitForBlockedBy(adminPid);
      await release();
      return Promise.all([undoing, saving]);
    });
    expect(undone).toEqual({ ok: true, id: draftId, revision: 3 });
    expect(writeNew).toEqual({
      ok: false, status: 422, error: HOLISTIC_PHASE_REPLACED_ERROR, currentPhaseId: p4.phaseId,
    });
  });

  it("hides Archived Phases from Teachers, exposes them read-only to Admins with right context, and resolves Active Phase for redirect", async () => {
    const program = await seedProgram();
    const p4 = await seedPhase(program, 1, { gradeId: grade12Id, title: "Goal setting", guidance: "G4" });
    const p5Old = await seedPhase(program, 2, { gradeId: grade12Id, state: "locked", title: "Old Career", guidance: "Old P5 guidance" });
    const done = await seedMentee(program);
    const drafting = await seedMentee(program);

    // Submit Notes in p4 while p4 is Active, then open p5Old and write Notes + Follow-up + draft there.
    expect(await draft(program, done, p4.phaseId, "Phase 4 submitted answer")).toMatchObject({ ok: true });
    expect(await finalWrite(program, done, p4.phaseId, "submit", 1, "Phase 4 submitted answer")).toMatchObject({ ok: true });
    expect(await plans.setHolisticPhaseState({
      programId: program.programId, phaseId: p5Old.phaseId, expectedRevision: 1,
      state: "open", confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toMatchObject({ ok: true, revision: 2 });
    expect(await draft(program, done, p5Old.phaseId, "Archived Phase 5 answer")).toMatchObject({ ok: true });
    expect(await finalWrite(program, done, p5Old.phaseId, "submit", 1, "Archived Phase 5 answer", 2)).toMatchObject({ ok: true });
    expect(await followUp(program, done, p5Old.phaseId, "Archived follow-up note")).toMatchObject({ ok: true });
    expect(await draft(program, drafting, p5Old.phaseId, "Private mentor draft")).toMatchObject({ ok: true });

    // Prepare + Replace p5Old -> p5New, then prepare a waiting draft on p5New.
    const prepNew = await plans.prepareHolisticPhaseReplacement({
      programId: program.programId, phaseId: p5Old.phaseId, expectedRevision: 2,
      title: "Mental wellbeing", guidanceMarkdown: "Wellbeing guidance",
      questions: [{ text: "Wellbeing check?" }], actorEmail: ADMIN_EMAIL,
    });
    const p5NewId = (prepNew as { ok: true; id: number }).id;
    expect(await plans.replaceHolisticPhase({
      programId: program.programId, phaseId: p5NewId, expectedRevision: 1,
      expectedArchivingPhaseId: p5Old.phaseId, confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: true, id: p5NewId, revision: 2 });

    const prepWaiting = await plans.prepareHolisticPhaseReplacement({
      programId: program.programId, phaseId: p5NewId, expectedRevision: 2,
      title: "Waiting draft", guidanceMarkdown: "Secret draft",
      questions: [{ text: "Secret?" }], actorEmail: ADMIN_EMAIL,
    });
    const waitingDraftId = (prepWaiting as { ok: true; id: number }).id;

    // Teacher view: Archived and draft ids return null; live Phase 5 has no Archived tab and Context from Phase 4.
    expect(await readStudentPhase({
      studentId: done.studentId, phaseId: p5Old.phaseId, schoolId, programId: program.programId,
      academicYear, actorUserId: mentorId, role: "teacher", canEdit: true,
    })).toBeNull();
    expect(await readStudentPhase({
      studentId: done.studentId, phaseId: waitingDraftId, schoolId, programId: program.programId,
      academicYear, actorUserId: mentorId, role: "teacher", canEdit: true,
    })).toBeNull();

    const teacherLive = await readStudentPhase({
      studentId: done.studentId, phaseId: p5NewId, schoolId, programId: program.programId,
      academicYear, actorUserId: mentorId, role: "teacher", canEdit: true,
    });
    expect(teacherLive?.phases.map(({ phaseId, number }) => ({ phaseId, number }))).toEqual([
      { phaseId: p4.phaseId, number: 4 },
      { phaseId: p5NewId, number: 5 },
    ]);
    expect(teacherLive?.selectedPhase).toMatchObject({
      phaseId: p5NewId,
      number: 5,
      archived: false,
      active: true,
      canEditNotes: true,
      context: {
        label: "From Phase 4 - Goal setting",
        items: [{ label: "Question for pos 1", content: "Phase 4 submitted answer" }],
      },
    });

    // Teacher redirect Active-Phase lookup resolves to p5NewId.
    expect(await readActivePhaseId({
      studentId: done.studentId, schoolId, programId: program.programId,
    })).toBe(p5NewId);

    // Non-Teacher view: draft returns null; Archived tab shows Guidance, Questions, submitted Notes, Follow-up Notes, and Context from Phase 4.
    expect(await readStudentPhase({
      studentId: done.studentId, phaseId: waitingDraftId, schoolId, programId: program.programId,
      academicYear, role: "holistic_mentorship_admin", canEdit: true,
    })).toBeNull();

    for (const role of ["holistic_mentorship_admin", "program_manager", "program_admin"] as const) {
      const adminArchived = await readStudentPhase({
        studentId: done.studentId, phaseId: p5Old.phaseId, schoolId, programId: program.programId,
        academicYear, role, canEdit: role === "holistic_mentorship_admin",
      });
      expect(adminArchived?.readOnly).toBe(true);
      expect(adminArchived?.phases.map((phase) => ({
        phaseId: phase.phaseId,
        number: phase.number,
        archived: "archived" in phase ? phase.archived : undefined,
      }))).toEqual([
        { phaseId: p4.phaseId, number: 4, archived: false },
        { phaseId: p5Old.phaseId, number: 5, archived: true },
        { phaseId: p5NewId, number: 5, archived: false },
      ]);
      expect(adminArchived?.selectedPhase).toMatchObject({
        phaseId: p5Old.phaseId,
        number: 5,
        archived: true,
        active: false,
        closed: false,
        canEditNotes: false,
        draftSaved: false,
        guidanceMarkdown: "Old P5 guidance",
        questions: [{ text: "Question for pos 2", position: 1 }],
        notes: {
          state: "submitted",
          answers: [{ answer: "Archived Phase 5 answer" }],
        },
        followUpNotes: [{ answers: [{ key: "challenges", answer: "Archived follow-up note" }] }],
        context: {
          label: "From Phase 4 - Goal setting",
          items: [{ label: "Question for pos 1", content: "Phase 4 submitted answer" }],
        },
      });
    }

    // Non-Teacher viewing `drafting` Mentee on Archived Phase never sees the unsubmitted draft.
    const adminDrafting = await readStudentPhase({
      studentId: drafting.studentId, phaseId: p5Old.phaseId, schoolId, programId: program.programId,
      academicYear, role: "admin", canEdit: true,
    });
    expect(adminDrafting?.selectedPhase).toMatchObject({
      phaseId: p5Old.phaseId,
      archived: true,
      canEditNotes: false,
      draftSaved: false,
      notes: null,
    });
  });

  it("attaches Student Profile to the live first in-sequence Phase and to the replaced Archived first Phase without Regenerate", async () => {
    const program = await seedProgram();
    const p1Old = await seedPhase(program, 1, { gradeId: grade11Id, title: "Old First" });
    const mentee = await seedMentee(program, { gradeId: grade11Id });
    await seedStudentProfile(mentee.studentId, 11);

    // Submit Notes in p1Old so we verify p1New skips p1Old's Notes and shows Student Profile instead.
    expect(await draft(program, mentee, p1Old.phaseId, "Old first note")).toMatchObject({ ok: true });
    expect(await finalWrite(program, mentee, p1Old.phaseId, "submit", 1, "Old first note")).toMatchObject({ ok: true });

    const prep = await plans.prepareHolisticPhaseReplacement({
      programId: program.programId, phaseId: p1Old.phaseId, expectedRevision: 1,
      title: "New First", guidanceMarkdown: "Fresh guidance",
      questions: [{ text: "Fresh Q?" }], actorEmail: ADMIN_EMAIL,
    });
    const p1NewId = (prep as { ok: true; id: number }).id;
    expect(await plans.replaceHolisticPhase({
      programId: program.programId, phaseId: p1NewId, expectedRevision: 1,
      expectedArchivingPhaseId: p1Old.phaseId, confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: true, id: p1NewId, revision: 2 });

    // Teacher on live first in-sequence Phase sees Student Profile (not old Phase 1 Notes) with normal Regenerate eligibility.
    const teacherFirst = await readStudentPhase({
      studentId: mentee.studentId, phaseId: p1NewId, schoolId, programId: program.programId,
      academicYear, actorUserId: mentorId, role: "teacher", canEdit: true,
    });
    expect(teacherFirst?.selectedPhase).toMatchObject({
      phaseId: p1NewId,
      number: 1,
      context: {
        label: "Student Profile",
        items: expect.arrayContaining([{ label: "Theme 1", content: "Summary for theme 1" }]),
      },
    });
    expect((teacherFirst?.selectedPhase as { context: { canRegenerateProfile?: boolean } }).context.canRegenerateProfile)
      .toBeUndefined();

    // Admin on Archived first Phase sees Student Profile with canRegenerateProfile: false.
    const adminArchivedFirst = await readStudentPhase({
      studentId: mentee.studentId, phaseId: p1Old.phaseId, schoolId, programId: program.programId,
      academicYear, role: "holistic_mentorship_admin", canEdit: true,
    });
    expect(adminArchivedFirst?.selectedPhase).toMatchObject({
      phaseId: p1Old.phaseId,
      number: 1,
      archived: true,
      context: {
        label: "Student Profile",
        items: expect.arrayContaining([{ label: "Theme 1", content: "Summary for theme 1" }]),
        canRegenerateProfile: false,
      },
    });
  });

  it("derives identical Skipped / Pending progress for Teacher and Admin across all four replacement timelines", async () => {
    const program = await seedProgram();
    const p4 = await seedPhase(program, 1, { gradeId: grade12Id, state: "locked", title: "P4" });
    const p5Old = await seedPhase(program, 2, { gradeId: grade12Id, state: "locked", title: "P5 Old" });
    const p6 = await seedPhase(program, 3, { gradeId: grade12Id, state: "locked", title: "P6" });

    // Open P4, then P5 Old, then Prepare + Replace with P5 New, using real server actions
    // and distinct transition timestamps so each timeline falls cleanly in its window.
    expect(await plans.setHolisticPhaseState({
      programId: program.programId, phaseId: p4.phaseId, expectedRevision: 1,
      state: "open", confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toMatchObject({ ok: true });
    expect(await plans.setHolisticPhaseState({
      programId: program.programId, phaseId: p5Old.phaseId, expectedRevision: 1,
      state: "open", confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toMatchObject({ ok: true });

    const prep = await plans.prepareHolisticPhaseReplacement({
      programId: program.programId, phaseId: p5Old.phaseId, expectedRevision: 2,
      title: "P5 New", guidanceMarkdown: "Ready", questions: [{ text: "Q" }], actorEmail: ADMIN_EMAIL,
    });
    const p5NewId = (prep as { ok: true; id: number }).id;
    expect(await plans.replaceHolisticPhase({
      programId: program.programId, phaseId: p5NewId, expectedRevision: 1,
      expectedArchivingPhaseId: p5Old.phaseId, confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: true, id: p5NewId, revision: 2 });

    // Stamp clean, ordered timeline points on the real transition rows created above.
    await db.query(
      `UPDATE holistic_mentorship_phase_state_transitions SET occurred_at = '2026-06-01T00:00:00Z'
       WHERE phase_id = $1 AND to_state = 'open'`, [p4.phaseId]);
    await db.query(
      `UPDATE holistic_mentorship_phase_state_transitions SET occurred_at = '2026-06-10T00:00:00Z'
       WHERE phase_id = $1 AND to_state = 'open'`, [p5Old.phaseId]);
    await db.query(
      `UPDATE holistic_mentorship_phase_state_transitions SET occurred_at = '2026-06-20T00:00:00Z'
       WHERE (phase_id = $1 AND to_state = 'archived') OR (phase_id = $2 AND to_state = 'open')`,
      [p5Old.phaseId, p5NewId]);

    const mappedBeforeOld = await seedMentee(program, { mappedAt: "2026-06-05T00:00:00Z" }); // (a)
    const mappedDuringOld = await seedMentee(program, { mappedAt: "2026-06-15T00:00:00Z" }); // (b)
    const mappedAfterReplace = await seedMentee(program, { mappedAt: "2026-06-25T00:00:00Z" }); // (c)

    async function progressMap(mentee: Mentee, phaseId: number, role: "teacher" | "holistic_mentorship_admin") {
      const detail = await readStudentPhase({
        studentId: mentee.studentId, phaseId, schoolId, programId: program.programId,
        academicYear, actorUserId: role === "teacher" ? mentorId : undefined, role, canEdit: true,
      });
      return Object.fromEntries(
        detail!.phases
          .filter((phase): phase is Extract<typeof phase, { locked: false }> => "locked" in phase && !phase.locked)
          .map((phase) => [phase.phaseId, phase.progress])
      );
    }

    // (a) Before old Phase opened -> P4 pending, P5 Old pending, P5 New pending.
    expect(await progressMap(mappedBeforeOld, p5NewId, "teacher")).toEqual({ [p4.phaseId]: "pending", [p5NewId]: "pending" });
    expect(await progressMap(mappedBeforeOld, p5NewId, "holistic_mentorship_admin")).toEqual({
      [p4.phaseId]: "pending", [p5Old.phaseId]: "pending", [p5NewId]: "pending",
    });

    // (b) While old Phase was Active -> P4 skipped, P5 Old pending, P5 New pending (identical for Teacher and Admin!).
    expect(await progressMap(mappedDuringOld, p5NewId, "teacher")).toEqual({ [p4.phaseId]: "skipped", [p5NewId]: "pending" });
    expect(await progressMap(mappedDuringOld, p5NewId, "holistic_mentorship_admin")).toEqual({
      [p4.phaseId]: "skipped", [p5Old.phaseId]: "pending", [p5NewId]: "pending",
    });

    // (c) After replacement -> P4 skipped, P5 Old skipped, P5 New pending.
    expect(await progressMap(mappedAfterReplace, p5NewId, "teacher")).toEqual({ [p4.phaseId]: "skipped", [p5NewId]: "pending" });
    expect(await progressMap(mappedAfterReplace, p5NewId, "holistic_mentorship_admin")).toEqual({
      [p4.phaseId]: "skipped", [p5Old.phaseId]: "skipped", [p5NewId]: "pending",
    });

    // (d) Now Undo the replacement at June 30: mappedAfterReplace was mapped on June 25
    // while p5New was live, so P4 stays skipped and the restored p5Old stays pending!
    expect(await plans.undoHolisticPhaseReplacement({
      programId: program.programId, phaseId: p5NewId, expectedRevision: 2,
      confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: true, id: p5NewId, revision: 3 });
    await db.query(
      `UPDATE holistic_mentorship_phase_state_transitions SET occurred_at = '2026-06-30T00:00:00Z'
       WHERE (phase_id = $1 AND to_state = 'replacement_draft')
          OR (phase_id = $2 AND to_state = 'open' AND from_state = 'archived')`,
      [p5NewId, p5Old.phaseId]);

    expect(await progressMap(mappedAfterReplace, p5Old.phaseId, "teacher")).toEqual({
      [p4.phaseId]: "skipped", [p5Old.phaseId]: "pending",
    });
    expect(await progressMap(mappedAfterReplace, p5Old.phaseId, "holistic_mentorship_admin")).toEqual({
      [p4.phaseId]: "skipped", [p5Old.phaseId]: "pending",
    });
    expect(p6.phaseId).toBeGreaterThan(0);
  });

  it("excludes Archived Phase Notes from Performance-tab counts and list for Mentors, and appends (archived) for program readers", async () => {
    const program = await seedProgram();
    const p4 = await seedPhase(program, 1, { gradeId: grade12Id, title: "Goal setting" });
    const p5Old = await seedPhase(program, 2, { gradeId: grade12Id, state: "locked", title: "Career clarity" });
    const mentee = await seedMentee(program);

    // Submit Notes in P4 while Active, then open P5 Old, submit Notes there, and replace P5 Old with P5 New.
    expect(await draft(program, mentee, p4.phaseId, "P4 answer")).toMatchObject({ ok: true });
    expect(await finalWrite(program, mentee, p4.phaseId, "submit", 1, "P4 answer")).toMatchObject({ ok: true });
    expect(await plans.setHolisticPhaseState({
      programId: program.programId, phaseId: p5Old.phaseId, expectedRevision: 1,
      state: "open", confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toMatchObject({ ok: true, revision: 2 });
    expect(await draft(program, mentee, p5Old.phaseId, "Old P5 answer")).toMatchObject({ ok: true });
    expect(await finalWrite(program, mentee, p5Old.phaseId, "submit", 1, "Old P5 answer", 2)).toMatchObject({ ok: true });

    const prep = await plans.prepareHolisticPhaseReplacement({
      programId: program.programId, phaseId: p5Old.phaseId, expectedRevision: 2,
      title: "Mental wellbeing", guidanceMarkdown: "Ready", questions: [{ text: "Wellbeing?" }], actorEmail: ADMIN_EMAIL,
    });
    const p5NewId = (prep as { ok: true; id: number }).id;
    expect(await plans.replaceHolisticPhase({
      programId: program.programId, phaseId: p5NewId, expectedRevision: 1,
      expectedArchivingPhaseId: p5Old.phaseId, confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: true, id: p5NewId, revision: 2 });

    const uid = String(mentee.userId);
    const session = { user: { email: MENTOR_EMAIL } };

    // Mentor (teacher) reader: only P4 counts (1) and only P4 is listed.
    mockPermission.mockResolvedValue({ role: "teacher" });
    mockHolisticAccess.mockResolvedValue({
      ok: true,
      email: MENTOR_EMAIL,
      actorUserId: mentorId,
      programId: program.programId,
      school: { id: schoolId, code: "SYNTH", name: "Synth", region: null, programId: program.programId },
    });

    expect(await readNoteCounts(session, "SYNTH", "Punjab CoE", 12)).toEqual({ [uid]: 1 });
    expect(await readNotes(session, "SYNTH", "Punjab CoE", uid)).toEqual([
      expect.objectContaining({
        title: "Goal setting",
        answers: [{ question: "Question for pos 1", answer: "P4 answer" }],
      }),
    ]);

    // Program (admin / PM) reader: both P4 and Archived P5 count (2), and Archived P5 has " (archived)" appended.
    mockPermission.mockResolvedValue({ role: "program_manager" });
    mockHolisticAccess.mockResolvedValue({
      ok: true,
      email: ADMIN_EMAIL,
      programId: program.programId,
      school: { id: schoolId, code: "SYNTH", name: "Synth", region: null, programId: program.programId },
    });

    expect(await readNoteCounts(session, "SYNTH", "Punjab CoE", 12)).toEqual({ [uid]: 2 });
    const programList = await readNotes(session, "SYNTH", "Punjab CoE", uid);
    expect(programList).toHaveLength(2);
    expect(programList?.map((item) => item.title).sort()).toEqual([
      "Career clarity (archived)",
      "Goal setting",
    ]);
  });

  it("leaks no Archived or Replacement Draft content or Phase id anywhere in serialized Teacher responses", async () => {
    const program = await seedProgram();
    const p4 = await seedPhase(program, 1, { gradeId: grade12Id, title: "Visible Phase 4", guidance: "Visible G4" });
    const p5Old = await seedPhase(program, 2, {
      gradeId: grade12Id,
      state: "locked",
      title: "ARCHIVED_SECRET_TITLE_614",
      guidance: "ARCHIVED_SECRET_GUIDANCE_614",
    });
    const p6 = await seedPhase(program, 3, {
      gradeId: grade12Id,
      state: "locked",
      title: "Visible Locked Phase 6",
      guidance: "Visible Locked G6",
    });
    // Give the Archived Phase its own distinctive Question text before opening and submitting.
    await db.query(
      "UPDATE holistic_mentorship_phase_questions SET text = 'ARCHIVED_SECRET_QUESTION_614' WHERE id = $1",
      [p5Old.questionId],
    );

    const mentee = await seedMentee(program);

    // Submit Notes in P4 while Active, then open P5 Old, submit Notes + Follow-up there, and replace it.
    expect(await draft(program, mentee, p4.phaseId, "Visible P4 note")).toMatchObject({ ok: true });
    expect(await finalWrite(program, mentee, p4.phaseId, "submit", 1, "Visible P4 note")).toMatchObject({ ok: true });
    expect(await plans.setHolisticPhaseState({
      programId: program.programId, phaseId: p5Old.phaseId, expectedRevision: 1,
      state: "open", confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toMatchObject({ ok: true, revision: 2 });
    expect(await draft(program, mentee, p5Old.phaseId, "ARCHIVED_SECRET_NOTE_ANSWER_614")).toMatchObject({ ok: true });
    expect(await finalWrite(program, mentee, p5Old.phaseId, "submit", 1, "ARCHIVED_SECRET_NOTE_ANSWER_614", 2))
      .toMatchObject({ ok: true });
    expect(await followUp(program, mentee, p5Old.phaseId, "ARCHIVED_SECRET_FOLLOWUP_614")).toMatchObject({ ok: true });

    const prepNew = await plans.prepareHolisticPhaseReplacement({
      programId: program.programId, phaseId: p5Old.phaseId, expectedRevision: 2,
      title: "Visible Replacement Phase 5", guidanceMarkdown: "Visible Replacement Guidance",
      questions: [{ text: "Visible Replacement Question" }], actorEmail: ADMIN_EMAIL,
    });
    const p5NewId = (prepNew as { ok: true; id: number }).id;
    expect(await plans.replaceHolisticPhase({
      programId: program.programId, phaseId: p5NewId, expectedRevision: 1,
      expectedArchivingPhaseId: p5Old.phaseId, confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: true, id: p5NewId, revision: 2 });

    // Prepare a waiting Replacement Draft with distinctive title, Guidance and Question.
    const prepDraft = await plans.prepareHolisticPhaseReplacement({
      programId: program.programId, phaseId: p5NewId, expectedRevision: 2,
      title: "DRAFT_SECRET_TITLE_614", guidanceMarkdown: "DRAFT_SECRET_GUIDANCE_614",
      questions: [{ text: "DRAFT_SECRET_QUESTION_614" }], actorEmail: ADMIN_EMAIL,
    });
    const waitingDraftId = (prepDraft as { ok: true; id: number }).id;

    // Hidden Phase ids return null for a Teacher.
    for (const hiddenPhaseId of [p5Old.phaseId, waitingDraftId]) {
      expect(await readStudentPhase({
        studentId: mentee.studentId, phaseId: hiddenPhaseId, schoolId, programId: program.programId,
        academicYear, actorUserId: mentorId, role: "teacher", canEdit: true,
      })).toBeNull();
    }

    const forbiddenStrings = [
      "ARCHIVED_SECRET_TITLE_614",
      "ARCHIVED_SECRET_GUIDANCE_614",
      "ARCHIVED_SECRET_QUESTION_614",
      "ARCHIVED_SECRET_NOTE_ANSWER_614",
      "ARCHIVED_SECRET_FOLLOWUP_614",
      "DRAFT_SECRET_TITLE_614",
      "DRAFT_SECRET_GUIDANCE_614",
      "DRAFT_SECRET_QUESTION_614",
    ];
    const hiddenIds = [p5Old.phaseId, waitingDraftId];
    const phaseIdKeys = new Set(["phaseId", "replacesPhaseId", "currentPhaseId", "activePhaseId"]);
    const phaseIdForEntry = (key: string, entry: unknown, insidePhaseObject: boolean): number[] =>
      typeof entry === "number" && (phaseIdKeys.has(key) || (insidePhaseObject && key === "id"))
        ? [entry]
        : [];
    const collectPhaseIds = (value: unknown, insidePhaseObject = false): number[] => {
      if (Array.isArray(value)) {
        return value.flatMap((item) => collectPhaseIds(item, insidePhaseObject));
      }
      if (!value || typeof value !== "object") return [];
      return Object.entries(value as Record<string, unknown>).flatMap(([key, entry]) => [
        ...phaseIdForEntry(key, entry, insidePhaseObject),
        ...collectPhaseIds(entry, key === "phases" || key === "selectedPhase"),
      ]);
    };

    // Check every Phase id the Teacher can ask for: Closed (P4), Active (P5 New), and Locked (P6).
    for (const visiblePhaseId of [p4.phaseId, p5NewId, p6.phaseId]) {
      const detail = await readStudentPhase({
        studentId: mentee.studentId, phaseId: visiblePhaseId, schoolId, programId: program.programId,
        academicYear, actorUserId: mentorId, role: "teacher", canEdit: true,
      });
      expect(detail).not.toBeNull();
      const serialized = JSON.stringify(detail);
      for (const secret of forbiddenStrings) {
        expect(serialized).not.toContain(secret);
      }
      const returnedPhaseIds = collectPhaseIds(detail);
      expect(returnedPhaseIds).toContain(visiblePhaseId);
      for (const hiddenId of hiddenIds) {
        expect(returnedPhaseIds).not.toContain(hiddenId);
      }
    }
  });

  it("answers 404 with no Phase title on the Student Phase JSON GET route for a Teacher requesting an Archived or draft Phase", async () => {
    const route = await import("@/app/api/holistic-mentorship/students/[studentId]/phases/[phaseId]/route");
    // Use an allowlisted Program id (99) with a synthetic future Academic Year so the real
    // HTTP route handler + real Postgres queries run without touching CURRENT_ACADEMIC_YEAR.
    const routeProgramId = 99;
    const routeYear = "2098-2099";
    let planId = 0;
    let mentee!: Mentee;
    let p5OldId = 0;
    let p5NewId = 0;
    let draftId = 0;

    try {
      await db.withTransaction(async (client) => {
        const productId = await insertId(
          client,
          "INSERT INTO product (name, inserted_at, updated_at) VALUES ('Issue614 route', now(), now()) RETURNING id",
        );
        await client.query(
          `INSERT INTO program (id, name, product_id, inserted_at, updated_at)
           VALUES ($1, 'Issue614 Route Program', $2, now(), now())
           ON CONFLICT (id) DO NOTHING`,
          [routeProgramId, productId],
        );
        const schoolGroupId = await insertId(
          client,
          `INSERT INTO "group" (type, child_id, inserted_at, updated_at)
           VALUES ('school', $1, now(), now()) RETURNING id`,
          [schoolId],
        );
        const batchId = await insertId(
          client,
          `INSERT INTO batch (name, program_id, inserted_at, updated_at)
           VALUES ('Issue614 route', $1, now(), now()) RETURNING id`,
          [routeProgramId],
        );
        const batchGroupId = await insertId(
          client,
          `INSERT INTO "group" (type, child_id, inserted_at, updated_at)
           VALUES ('batch', $1, now(), now()) RETURNING id`,
          [batchId],
        );
        await client.query(
          `DELETE FROM holistic_mentorship_phase_questions
           WHERE phase_id IN (
             SELECT phase.id FROM holistic_mentorship_phases phase
             JOIN holistic_mentorship_phase_plans plan ON plan.id = phase.phase_plan_id
             WHERE plan.program_id = $1 AND plan.academic_year = $2
           )`,
          [routeProgramId, routeYear],
        );
        await client.query(
          `UPDATE holistic_mentorship_phases SET replaces_phase_id = NULL
           WHERE phase_plan_id IN (
             SELECT id FROM holistic_mentorship_phase_plans WHERE program_id = $1 AND academic_year = $2
           ) AND state <> 'replacement_draft'`,
          [routeProgramId, routeYear],
        );
        await client.query(
          `DELETE FROM holistic_mentorship_phases
           WHERE phase_plan_id IN (
             SELECT id FROM holistic_mentorship_phase_plans WHERE program_id = $1 AND academic_year = $2
           ) AND state = 'replacement_draft'`,
          [routeProgramId, routeYear],
        );
        await client.query(
          `DELETE FROM holistic_mentorship_phases
           WHERE phase_plan_id IN (
             SELECT id FROM holistic_mentorship_phase_plans WHERE program_id = $1 AND academic_year = $2
           )`,
          [routeProgramId, routeYear],
        );
        await client.query(
          "DELETE FROM holistic_mentorship_phase_plans WHERE program_id = $1 AND academic_year = $2",
          [routeProgramId, routeYear],
        );
        planId = await insertId(
          client,
          "INSERT INTO holistic_mentorship_phase_plans (program_id, academic_year) VALUES ($1, $2) RETURNING id",
          [routeProgramId, routeYear],
        );
        p5OldId = await insertId(
          client,
          `INSERT INTO holistic_mentorship_phases
             (phase_plan_id, grade_id, title, position, state, guidance_markdown, revision)
           VALUES ($1, $2, 'ARCHIVED_ROUTE_TITLE_614', 1, 'archived', 'Hidden archived guidance', 2) RETURNING id`,
          [planId, grade12Id],
        );
        p5NewId = await insertId(
          client,
          `INSERT INTO holistic_mentorship_phases
             (phase_plan_id, grade_id, title, position, state, replaces_phase_id, guidance_markdown, revision)
           VALUES ($1, $2, 'Visible Replacement Phase', 2, 'open', $3, 'Visible guidance', 2) RETURNING id`,
          [planId, grade12Id, p5OldId],
        );
        draftId = await insertId(
          client,
          `INSERT INTO holistic_mentorship_phases
             (phase_plan_id, grade_id, title, position, state, replaces_phase_id, guidance_markdown, revision)
           VALUES ($1, $2, 'DRAFT_ROUTE_TITLE_614', 3, 'replacement_draft', $3, 'Hidden draft guidance', 1) RETURNING id`,
          [planId, grade12Id, p5NewId],
        );
        for (const phaseId of [p5OldId, p5NewId, draftId]) {
          await client.query(
            "INSERT INTO holistic_mentorship_phase_questions (phase_id, text, position) VALUES ($1, 'Q1', 1)",
            [phaseId],
          );
        }
        const userId = await insertId(
          client,
          `INSERT INTO "user" (first_name, email, inserted_at, updated_at)
           VALUES ('Route Student', $1, now(), now()) RETURNING id`,
          [`issue614-route-student-${randomUUID().slice(0, 8)}@example.test`],
        );
        const studentId = await insertId(
          client,
          `INSERT INTO student (student_id, user_id, inserted_at, updated_at)
           VALUES ($1, $2, now(), now()) RETURNING id`,
          [`R614-${randomUUID().slice(0, 8)}`, userId],
        );
        for (const groupId of [schoolGroupId, batchGroupId]) {
          await client.query("INSERT INTO group_user (user_id, group_id) VALUES ($1, $2)", [userId, groupId]);
        }
        await client.query(
          `INSERT INTO enrollment_record (user_id, group_id, group_type, academic_year, is_current, inserted_at, updated_at)
           VALUES ($1, $2, 'grade', $3, true, now(), now())`,
          [userId, grade12Id, routeYear],
        );
        const mappingId = await insertId(
          client,
          `INSERT INTO holistic_mentorship_mentor_mentee_mappings
             (student_id, mentor_user_id, school_id, program_id, academic_year, started_at, assignment_source)
           VALUES ($1, $2, $3, $4, $5, now() - interval '1 day', 'issue614_views_test') RETURNING id`,
          [studentId, mentorId, schoolId, routeProgramId, routeYear],
        );
        mentee = { studentId, userId, mappingId };
      });

      mockGetServerSession.mockResolvedValue({ user: { email: MENTOR_EMAIL } });
      mockHolisticAccess.mockResolvedValue({
        ok: true,
        email: MENTOR_EMAIL,
        permission: { role: "teacher", email: MENTOR_EMAIL, level: 1 },
        canEdit: true,
        actorUserId: mentorId,
        programId: routeProgramId,
        school: { id: schoolId, code: "SYNTH", name: "Synth", region: null, programId: routeProgramId },
      });

      const callGet = (phaseId: number) =>
        route.GET(
          new NextRequest(
            `http://localhost/api/holistic-mentorship/students/${mentee.studentId}/phases/${phaseId}?school_code=SYNTH&academic_year=${routeYear}&program_id=${routeProgramId}`,
          ),
          { params: Promise.resolve({ studentId: String(mentee.studentId), phaseId: String(phaseId) }) },
        );

      // Visible Phase returns 200 (confirms the route + Plan + Mentee are wired up).
      const liveRes = await callGet(p5NewId);
      expect(liveRes.status).toBe(200);
      const liveText = await liveRes.text();
      expect(liveText).toContain("Visible Replacement Phase");
      expect(liveText).not.toContain("ARCHIVED_ROUTE_TITLE_614");
      expect(liveText).not.toContain("DRAFT_ROUTE_TITLE_614");

      // Archived and Replacement Draft Phase ids answer 404 with no title leaked.
      for (const hiddenPhaseId of [p5OldId, draftId]) {
        const res = await callGet(hiddenPhaseId);
        expect(res.status).toBe(404);
        const text = await res.text();
        expect(JSON.parse(text)).toEqual({ error: "Not found" });
        expect(text).not.toContain("ARCHIVED_ROUTE_TITLE_614");
        expect(text).not.toContain("DRAFT_ROUTE_TITLE_614");
      }
    } finally {
      if (planId > 0) {
        await db.withTransaction(async (client) => {
          await client.query(
            "DELETE FROM holistic_mentorship_phase_questions WHERE phase_id IN (SELECT id FROM holistic_mentorship_phases WHERE phase_plan_id = $1)",
            [planId],
          );
          await client.query(
            "DELETE FROM holistic_mentorship_phases WHERE phase_plan_id = $1 AND state = 'replacement_draft'",
            [planId],
          );
          await client.query(
            "UPDATE holistic_mentorship_phases SET replaces_phase_id = NULL WHERE phase_plan_id = $1",
            [planId],
          );
          await client.query("DELETE FROM holistic_mentorship_phases WHERE phase_plan_id = $1", [planId]);
          await client.query("DELETE FROM holistic_mentorship_phase_plans WHERE id = $1", [planId]);
        });
      }
    }
  });
});
