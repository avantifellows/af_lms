// @vitest-environment node
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import type { PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const { mockGetServerSession } = vi.hoisted(() => ({ mockGetServerSession: vi.fn() }));
vi.mock("next-auth", () => ({ getServerSession: mockGetServerSession }));
vi.mock("./auth", () => ({ authOptions: {} }));

import { CURRENT_ACADEMIC_YEAR } from "./constants";
import {
  HOLISTIC_REPLACE_CONFIRMATION_STALE_ERROR,
  HOLISTIC_REPLACEMENT_ALREADY_EXISTS_ERROR,
  HOLISTIC_REPLACEMENT_LOCK_ERROR,
  HOLISTIC_UNDONE_DRAFT_GRADE_ERROR,
  HOLISTIC_UNDONE_DRAFT_LOCK_ERROR,
  HOLISTIC_UNDONE_DRAFT_UNDO_ERROR,
  HOLISTIC_WAITING_DRAFT_GRADE_ERROR,
  HOLISTIC_WAITING_DRAFT_LOCK_ERROR,
  HOLISTIC_WAITING_DRAFT_UNDO_ERROR,
  holisticReplaceTargetNotActiveError,
} from "./holistic-phase-messages";

// Issue #614: replace a Grade's Active Phase with a new one and archive the old.
// Runs against real Postgres to verify DB constraints, two-statement shifts,
// transitions, impact counts, and Plan-lock concurrency.
// HOLISTIC_NOTES_TEST_DATABASE=dbservice_test_lms614 DATABASE_HOST=localhost \
// DATABASE_USER=postgres DATABASE_PASSWORD=postgres \
// npx vitest run src/lib/holistic-phase-replacement.integration.test.ts
const database = process.env.HOLISTIC_NOTES_TEST_DATABASE;
const academicYear = CURRENT_ACADEMIC_YEAR;
const priorAcademicYear = `${Number(academicYear.slice(0, 4)) - 1}-${academicYear.slice(0, 4)}`;
const runId = randomUUID();
const ADMIN_EMAIL = "issue614-admin@example.test";
const CATEGORIES = ["academic.exam_related", "non_academic.time_management"];

let db: typeof import("./db");
let plans: typeof import("./holistic-phase-plans");
let saveNotes: typeof import("./holistic-notes").saveHolisticNotes;
let addFollowUp: typeof import("./holistic-follow-up-notes").addHolisticFollowUpNote;
let mentorId: number;
let schoolId: number;
let grade11Id: number;
let grade12Id: number;

type Program = {
  programId: number;
  programName: string;
  planId: number;
  schoolGroupId: number;
  batchGroupId: number;
};
type Phase = { phaseId: number; questionId: number };
type Mentee = { studentId: number; mappingId: number };

async function insertId(client: PoolClient, sql: string, params: unknown[] = []) {
  const result = await client.query<{ id: string | number }>(sql, params);
  return Number(result.rows[0].id);
}

async function seedProgram(options: { withPlan?: boolean; name?: string } = {}): Promise<Program> {
  const programName = options.name ?? `Issue614 Program ${randomUUID().slice(0, 8)}`;
  return db.withTransaction(async (client) => {
    const productId = await insertId(client,
      "INSERT INTO product (name, inserted_at, updated_at) VALUES ('Issue614 synthetic', now(), now()) RETURNING id");
    const programId = await insertId(client,
      "INSERT INTO program (name, product_id, inserted_at, updated_at) VALUES ($1, $2, now(), now()) RETURNING id",
      [programName, productId]);
    const schoolGroupId = await insertId(client,
      `INSERT INTO "group" (type, child_id, inserted_at, updated_at)
       VALUES ('school', $1, now(), now()) RETURNING id`, [schoolId]);
    const batchId = await insertId(client,
      `INSERT INTO batch (name, program_id, inserted_at, updated_at)
       VALUES ('Issue614 synthetic', $1, now(), now()) RETURNING id`, [programId]);
    const batchGroupId = await insertId(client,
      `INSERT INTO "group" (type, child_id, inserted_at, updated_at)
       VALUES ('batch', $1, now(), now()) RETURNING id`, [batchId]);
    await client.query(
      `INSERT INTO centres (name, school_id, program_id, is_physical, is_active)
       VALUES ('Issue614 synthetic', $1, $2, true, true)`, [schoolId, programId]);
    const planId = options.withPlan === false
      ? 0
      : await insertId(client,
          "INSERT INTO holistic_mentorship_phase_plans (program_id, academic_year) VALUES ($1, $2) RETURNING id",
          [programId, academicYear]);
    return { programId, programName, planId, schoolGroupId, batchGroupId };
  });
}

async function seedPhase(
  planId: number,
  position: number,
  options: {
    state?: "open" | "locked" | "archived" | "replacement_draft";
    gradeId?: number;
    title?: string;
    replacesPhaseId?: number | null;
  } = {},
): Promise<Phase> {
  return db.withTransaction(async (client) => {
    const phaseId = await insertId(client,
      `INSERT INTO holistic_mentorship_phases
         (phase_plan_id, grade_id, title, position, state, replaces_phase_id, guidance_markdown, revision)
       VALUES ($1, $2, $3, $4, $5, $6, 'Synthetic guidance', 1) RETURNING id`,
      [
        planId,
        options.gradeId ?? grade12Id,
        options.title ?? `Synthetic phase ${position}`,
        position,
        options.state ?? "open",
        options.replacesPhaseId ?? null,
      ]);
    const questionId = await insertId(client,
      `INSERT INTO holistic_mentorship_phase_questions (phase_id, text, position)
       VALUES ($1, 'What did you discuss?', 1) RETURNING id`, [phaseId]);
    return { phaseId, questionId };
  });
}

async function seedMentee(program: Program, gradeId = grade12Id): Promise<Mentee> {
  return db.withTransaction(async (client) => {
    const userId = await insertId(client,
      `INSERT INTO "user" (first_name, inserted_at, updated_at)
       VALUES ('Issue614 synthetic', now(), now()) RETURNING id`);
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
       VALUES ($1, $2, $3, $4, $5, now() - interval '1 day', 'issue614_test') RETURNING id`,
      [studentId, mentorId, schoolId, program.programId, academicYear]);
    return { studentId, mappingId };
  });
}

async function phaseQuestionId(phaseId: number): Promise<number> {
  const [row] = await db.query<{ id: string | number }>(
    "SELECT id FROM holistic_mentorship_phase_questions WHERE phase_id = $1 ORDER BY position LIMIT 1",
    [phaseId],
  );
  return Number(row.id);
}

async function saveDraft(program: Program, mentee: Mentee, phaseId: number, answer: string) {
  const questionId = await phaseQuestionId(phaseId);
  return saveNotes({
    studentId: mentee.studentId, phaseId, schoolId, programId: program.programId,
    academicYear, actorUserId: mentorId, mode: "draft", expectedRevision: 0,
    answers: [{ questionId, answer }], challengeCategories: CATEGORIES,
  });
}

async function submitNotes(
  program: Program, mentee: Mentee, phaseId: number, answer: string, expectedPhaseRevision = 1,
) {
  const questionId = await phaseQuestionId(phaseId);
  const drafted = await saveDraft(program, mentee, phaseId, answer);
  expect(drafted).toMatchObject({ ok: true });
  return saveNotes({
    studentId: mentee.studentId, phaseId, schoolId, programId: program.programId,
    academicYear, actorUserId: mentorId, mode: "submit", expectedRevision: 1,
    expectedMappingId: mentee.mappingId, expectedPhaseRevision, confirmed: true,
    answers: [{ questionId, answer }], challengeCategories: CATEGORIES,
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

describe.skipIf(!database)("Holistic Phase replacement against disposable Postgres (#614)", () => {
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
    const [connection] = await db.query<{ name: string; address: string }>(
      "SELECT current_database() AS name, host(inet_server_addr()) AS address");
    expect(connection.name).toBe(database);
    expect(["127.0.0.1", "::1"]).toContain(connection.address);

    await db.withTransaction(async (client) => {
      mentorId = await insertId(client,
        `INSERT INTO "user" (first_name, email, inserted_at, updated_at)
         VALUES ('Issue614 mentor', $1, now(), now()) RETURNING id`, [`issue614-mentor-${runId}@example.test`]);
      await client.query(
        `INSERT INTO grade (number, inserted_at, updated_at)
         SELECT needed.number, now(), now() FROM (VALUES (11), (12)) AS needed(number)
         WHERE NOT EXISTS (SELECT 1 FROM grade WHERE grade.number = needed.number)`);
      const grades = await client.query<{ number: number; id: string }>(
        "SELECT number, MIN(id) AS id FROM grade WHERE number IN (11, 12) GROUP BY number");
      grade11Id = Number(grades.rows.find((row) => row.number === 11)!.id);
      grade12Id = Number(grades.rows.find((row) => row.number === 12)!.id);
      schoolId = await insertId(client,
        "INSERT INTO school (name, inserted_at, updated_at) VALUES ('Issue614 synthetic', now(), now()) RETURNING id");
    });
  }, 20000);

  afterAll(async () => {
    if (!db) return;
    await db.default.end();
    delete (globalThis as { pool?: unknown }).pool;
  });

  it("prepares a Replacement Draft in a full Grade without changing other numbers or revisions, and refuses a second Prepare with 409", async () => {
    const program = await seedProgram();
    const g12p4 = await seedPhase(program.planId, 1, { gradeId: grade12Id, state: "open", title: "P4" });
    const g12p5 = await seedPhase(program.planId, 2, { gradeId: grade12Id, state: "open", title: "P5" });
    const g11p1 = await seedPhase(program.planId, 3, { gradeId: grade11Id, state: "open", title: "G11 P1" });
    const g12p6 = await seedPhase(program.planId, 4, { gradeId: grade12Id, state: "locked", title: "P6" });

    // Grade 12 already has 3 Phases (full), yet Prepare succeeds.
    const prepared = await plans.prepareHolisticPhaseReplacement({
      programId: program.programId, phaseId: g12p5.phaseId, expectedRevision: 1,
      title: "Wellbeing", guidanceMarkdown: "", questions: [{ text: "How are you?" }],
      actorEmail: ADMIN_EMAIL,
    });
    expect(prepared).toMatchObject({ ok: true, revision: 1 });
    const draftId = (prepared as { ok: true; id: number }).id;

    const plan = await plans.getHolisticPhasePlan(academicYear, program.programId);
    expect(plan?.phases.map(({ id, position, number, state, revision, replacesPhaseId }) => ({
      id, position, number, state, revision, replacesPhaseId,
    }))).toEqual([
      { id: g12p4.phaseId, position: 1, number: 4, state: "open", revision: 1, replacesPhaseId: null },
      { id: g12p5.phaseId, position: 2, number: 5, state: "open", revision: 1, replacesPhaseId: null },
      { id: draftId, position: 3, number: 5, state: "replacement_draft", revision: 1, replacesPhaseId: g12p5.phaseId },
      { id: g11p1.phaseId, position: 4, number: 1, state: "open", revision: 1, replacesPhaseId: null },
      { id: g12p6.phaseId, position: 5, number: 6, state: "locked", revision: 1, replacesPhaseId: null },
    ]);

    // No reordered audit rows were written for shifted Phases.
    const audits = await db.query<{ phase_id: string; action: string }>(
      "SELECT phase_id, action FROM holistic_mentorship_phase_mutation_audits WHERE phase_plan_id = $1",
      [program.planId],
    );
    expect(audits).toEqual([{ phase_id: String(draftId), action: "created" }]);

    // A second Prepare on the same Phase is refused with 409.
    const second = await plans.prepareHolisticPhaseReplacement({
      programId: program.programId, phaseId: g12p5.phaseId, expectedRevision: 1,
      title: "Second", guidanceMarkdown: "", questions: [{ text: "Again?" }],
      actorEmail: ADMIN_EMAIL,
    });
    expect(second).toEqual({ ok: false, status: 409, error: HOLISTIC_REPLACEMENT_ALREADY_EXISTS_ERROR });
  });

  it("replaces an Active Phase atomically, records both transitions, and refuses unready, stale, or superseded Replaces", async () => {
    const program = await seedProgram();
    const p4 = await seedPhase(program.planId, 1, { gradeId: grade12Id, state: "open", title: "P4" });
    const p5 = await seedPhase(program.planId, 2, { gradeId: grade12Id, state: "open", title: "Career" });
    const p6 = await seedPhase(program.planId, 3, { gradeId: grade12Id, state: "locked", title: "P6" });

    const prepared = await plans.prepareHolisticPhaseReplacement({
      programId: program.programId, phaseId: p5.phaseId, expectedRevision: 1,
      title: "Wellbeing", guidanceMarkdown: "", questions: [{ text: "How are you?" }],
      actorEmail: ADMIN_EMAIL,
    });
    const draftId = (prepared as { ok: true; id: number }).id;

    // Unready (empty Guidance) -> 422.
    expect(await plans.replaceHolisticPhase({
      programId: program.programId, phaseId: draftId, expectedRevision: 1,
      expectedArchivingPhaseId: p5.phaseId, confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: false, status: 422, error: "Complete Grade, title, Guidance, and Questions before opening" });

    // Stale confirmation (names p4 instead of p5) -> 409.
    expect(await plans.replaceHolisticPhase({
      programId: program.programId, phaseId: draftId, expectedRevision: 1,
      expectedArchivingPhaseId: p4.phaseId, confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: false, status: 409, error: HOLISTIC_REPLACE_CONFIRMATION_STALE_ERROR });

    // Fill Guidance so the draft is ready.
    expect(await plans.updateHolisticPhase({
      programId: program.programId, phaseId: draftId, expectedRevision: 1,
      grade: 12, title: "Wellbeing", guidanceMarkdown: "Focus on wellbeing",
      questions: [{ text: "How are you?" }], confirmed: false, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: true, id: draftId, revision: 2 });

    // Replace succeeds: p5 -> archived, draft -> open (Active, Phase 5).
    expect(await plans.replaceHolisticPhase({
      programId: program.programId, phaseId: draftId, expectedRevision: 2,
      expectedArchivingPhaseId: p5.phaseId, confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: true, id: draftId, revision: 3 });

    const plan = await plans.getHolisticPhasePlan(academicYear, program.programId);
    const oldPhase = plan?.phases.find((phase) => phase.id === p5.phaseId);
    const newPhase = plan?.phases.find((phase) => phase.id === draftId);
    expect(oldPhase).toMatchObject({
      state: "archived", number: 5, active: false, revision: 2, archivedBy: ADMIN_EMAIL,
    });
    expect(oldPhase?.archivedAt).toEqual(expect.any(String));
    expect(newPhase).toMatchObject({
      state: "open", number: 5, active: true, revision: 3, replacesPhaseId: p5.phaseId,
      archivedAt: null, archivedBy: null,
    });

    const transitions = await db.query<{ phase_id: string; from_state: string; to_state: string; actor_email: string }>(
      `SELECT phase_id, from_state, to_state, actor_email
       FROM holistic_mentorship_phase_state_transitions
       WHERE phase_id = ANY($1::bigint[])
       ORDER BY id`,
      [[p5.phaseId, draftId]],
    );
    expect(transitions).toEqual([
      { phase_id: String(p5.phaseId), from_state: "open", to_state: "archived", actor_email: ADMIN_EMAIL },
      { phase_id: String(draftId), from_state: "replacement_draft", to_state: "open", actor_email: ADMIN_EMAIL },
    ]);

    // Prepare another draft on the new Phase 5, then open Phase 6 so Phase 5 is no longer Active.
    const nextDraft = await plans.prepareHolisticPhaseReplacement({
      programId: program.programId, phaseId: draftId, expectedRevision: 3,
      title: "Too late", guidanceMarkdown: "Ready", questions: [{ text: "Q" }], actorEmail: ADMIN_EMAIL,
    });
    const nextDraftId = (nextDraft as { ok: true; id: number }).id;
    expect(await plans.setHolisticPhaseState({
      programId: program.programId, phaseId: p6.phaseId, expectedRevision: 1,
      state: "open", confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toMatchObject({ ok: true });

    expect(await plans.replaceHolisticPhase({
      programId: program.programId, phaseId: nextDraftId, expectedRevision: 1,
      expectedArchivingPhaseId: draftId, confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: false, status: 409, error: holisticReplaceTargetNotActiveError(5) });
  });

  it("undoes an unused replacement, allows editing the undone draft with empty Guidance, and refuses Undo with a waiting draft or Mentor notes", async () => {
    const program = await seedProgram();
    const p4 = await seedPhase(program.planId, 1, { gradeId: grade12Id, state: "open", title: "Original" });
    const mentee = await seedMentee(program, grade12Id);

    const prepared = await plans.prepareHolisticPhaseReplacement({
      programId: program.programId, phaseId: p4.phaseId, expectedRevision: 1,
      title: "Replacement", guidanceMarkdown: "Ready guidance", questions: [{ text: "Q1" }],
      actorEmail: ADMIN_EMAIL,
    });
    const draftId = (prepared as { ok: true; id: number }).id;

    expect(await plans.replaceHolisticPhase({
      programId: program.programId, phaseId: draftId, expectedRevision: 1,
      expectedArchivingPhaseId: p4.phaseId, confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: true, id: draftId, revision: 2 });

    // Waiting draft on the new Phase blocks Undo.
    const chainedDraft = await plans.prepareHolisticPhaseReplacement({
      programId: program.programId, phaseId: draftId, expectedRevision: 2,
      title: "Chained", guidanceMarkdown: "G", questions: [{ text: "Q" }], actorEmail: ADMIN_EMAIL,
    });
    const chainedDraftId = (chainedDraft as { ok: true; id: number }).id;
    expect(await plans.undoHolisticPhaseReplacement({
      programId: program.programId, phaseId: draftId, expectedRevision: 2,
      confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: false, status: 422, error: HOLISTIC_WAITING_DRAFT_UNDO_ERROR });

    // Delete the never-live chained draft; Undo now succeeds.
    expect(await plans.deleteHolisticPhase({
      programId: program.programId, phaseId: chainedDraftId, expectedRevision: 1, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: true, id: chainedDraftId });

    expect(await plans.undoHolisticPhaseReplacement({
      programId: program.programId, phaseId: draftId, expectedRevision: 2,
      confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: true, id: draftId, revision: 3 });

    const afterUndo = await plans.getHolisticPhasePlan(academicYear, program.programId);
    expect(afterUndo?.phases.find((p) => p.id === p4.phaseId)).toMatchObject({
      state: "open", active: true, archivedAt: null, archivedBy: null, revision: 3,
    });
    expect(afterUndo?.phases.find((p) => p.id === draftId)).toMatchObject({
      state: "replacement_draft", active: false, everOpened: true, revision: 3,
    });

    // Undone draft cannot be deleted, but can be saved with empty Guidance and no confirmation.
    expect(await plans.deleteHolisticPhase({
      programId: program.programId, phaseId: draftId, expectedRevision: 3, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: false, status: 422, error: "A Replacement Draft that has been live cannot be deleted" });

    expect(await plans.updateHolisticPhase({
      programId: program.programId, phaseId: draftId, expectedRevision: 3,
      grade: 12, title: "Edited after undo", guidanceMarkdown: "",
      questions: [{ text: "Updated Q" }], confirmed: false, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: true, id: draftId, revision: 4 });

    // Restore Guidance, Replace again, save a Mentor draft, then verify Undo is refused.
    expect(await plans.updateHolisticPhase({
      programId: program.programId, phaseId: draftId, expectedRevision: 4,
      grade: 12, title: "Edited after undo", guidanceMarkdown: "Ready again",
      questions: [{ text: "Updated Q" }], confirmed: false, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: true, id: draftId, revision: 5 });

    expect(await plans.replaceHolisticPhase({
      programId: program.programId, phaseId: draftId, expectedRevision: 5,
      expectedArchivingPhaseId: p4.phaseId, confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: true, id: draftId, revision: 6 });

    expect(await saveDraft(program, mentee, draftId, "Mentor started writing")).toMatchObject({ ok: true });

    expect(await plans.undoHolisticPhaseReplacement({
      programId: program.programId, phaseId: draftId, expectedRevision: 6,
      confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: false, status: 422, error: "Replacement cannot be undone after Mentor notes exist" });
  });

  it("enforces frozen and waiting-draft guards, allows reordering other Phases, and deletes never-live drafts even before an opened Phase", async () => {
    const program = await seedProgram();
    const g12Active = await seedPhase(program.planId, 1, { gradeId: grade12Id, state: "open", title: "G12 Active" });
    const g11Open = await seedPhase(program.planId, 2, { gradeId: grade11Id, state: "open", title: "G11 Open" });
    const g11LockA = await seedPhase(program.planId, 3, { gradeId: grade11Id, state: "locked", title: "G11 A" });
    const g11LockB = await seedPhase(program.planId, 4, { gradeId: grade11Id, state: "locked", title: "G11 B" });

    const draft = await plans.prepareHolisticPhaseReplacement({
      programId: program.programId, phaseId: g12Active.phaseId, expectedRevision: 1,
      title: "G12 Draft", guidanceMarkdown: "Ready", questions: [{ text: "Q" }], actorEmail: ADMIN_EMAIL,
    });
    const draftId = (draft as { ok: true; id: number }).id;

    // Waiting draft blocks Return to Locked and Grade change on its target.
    expect(await plans.setHolisticPhaseState({
      programId: program.programId, phaseId: g12Active.phaseId, expectedRevision: 1,
      state: "locked", confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: false, status: 422, error: HOLISTIC_WAITING_DRAFT_LOCK_ERROR });

    expect(await plans.updateHolisticPhase({
      programId: program.programId, phaseId: g12Active.phaseId, expectedRevision: 1,
      grade: 11, title: "G12 Active", guidanceMarkdown: "G", questions: [{ text: "Q" }],
      confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: false, status: 422, error: HOLISTIC_WAITING_DRAFT_GRADE_ERROR });

    // Never-live draft delete works even though g11Open (an opened Phase) sits after it,
    // and leaves later Phases' revisions untouched with no reordered audit rows.
    expect(await plans.deleteHolisticPhase({
      programId: program.programId, phaseId: draftId, expectedRevision: 1, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: true, id: draftId });

    const afterDelete = await plans.getHolisticPhasePlan(academicYear, program.programId);
    expect(afterDelete?.phases.map(({ id, position, revision }) => ({ id, position, revision }))).toEqual([
      { id: g12Active.phaseId, position: 1, revision: 1 },
      { id: g11Open.phaseId, position: 2, revision: 1 },
      { id: g11LockA.phaseId, position: 3, revision: 1 },
      { id: g11LockB.phaseId, position: 4, revision: 1 },
    ]);
    const reorderedAfterDelete = await db.query(
      "SELECT 1 FROM holistic_mentorship_phase_mutation_audits WHERE phase_plan_id = $1 AND action = 'reordered'",
      [program.planId],
    );
    expect(reorderedAfterDelete).toHaveLength(0);

    // Prepare again, Replace g12Active (now archived), then Prepare another draft on the live replacement.
    const rep = await plans.prepareHolisticPhaseReplacement({
      programId: program.programId, phaseId: g12Active.phaseId, expectedRevision: 1,
      title: "G12 Live", guidanceMarkdown: "Ready", questions: [{ text: "Q" }], actorEmail: ADMIN_EMAIL,
    });
    const repId = (rep as { ok: true; id: number }).id;
    expect(await plans.replaceHolisticPhase({
      programId: program.programId, phaseId: repId, expectedRevision: 1,
      expectedArchivingPhaseId: g12Active.phaseId, confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: true, id: repId, revision: 2 });

    const waitingOnRep = await plans.prepareHolisticPhaseReplacement({
      programId: program.programId, phaseId: repId, expectedRevision: 2,
      title: "G12 Next Draft", guidanceMarkdown: "Ready", questions: [{ text: "Q" }], actorEmail: ADMIN_EMAIL,
    });
    const waitingOnRepId = (waitingOnRep as { ok: true; id: number }).id;

    // Live replacement refuses Return to Locked.
    expect(await plans.setHolisticPhaseState({
      programId: program.programId, phaseId: repId, expectedRevision: 2,
      state: "locked", confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: false, status: 422, error: HOLISTIC_REPLACEMENT_LOCK_ERROR });

    // Archived Phase (even unused!) refuses edit, open, lock, delete, and reorder.
    expect(await plans.updateHolisticPhase({
      programId: program.programId, phaseId: g12Active.phaseId, expectedRevision: 2,
      grade: 12, title: "Changed", guidanceMarkdown: "G", questions: [{ text: "Q" }],
      confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: false, status: 422, error: "Archived Phases are read-only" });

    for (const state of ["open", "locked"] as const) {
      expect(await plans.setHolisticPhaseState({
        programId: program.programId, phaseId: g12Active.phaseId, expectedRevision: 2,
        state, confirmed: true, actorEmail: ADMIN_EMAIL,
      })).toEqual({ ok: false, status: 422, error: "Archived Phases cannot change state" });
    }

    expect(await plans.deleteHolisticPhase({
      programId: program.programId, phaseId: g12Active.phaseId, expectedRevision: 2, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: false, status: 422, error: "Only never-opened, unused Locked Phases can be deleted" });

    // Reorder including the Archived Phase or the waiting draft is refused (409: not in sequence).
    expect(await plans.reorderHolisticPhases({
      programId: program.programId, academicYear, actorEmail: ADMIN_EMAIL,
      phases: [
        { id: g12Active.phaseId, expectedRevision: 2 },
        { id: repId, expectedRevision: 2 },
        { id: g11Open.phaseId, expectedRevision: 1 },
        { id: g11LockB.phaseId, expectedRevision: 1 },
        { id: g11LockA.phaseId, expectedRevision: 1 },
      ],
    })).toEqual({ ok: false, status: 409, error: "Phase order changed" });

    expect(await plans.reorderHolisticPhases({
      programId: program.programId, academicYear, actorEmail: ADMIN_EMAIL,
      phases: [
        { id: repId, expectedRevision: 2 },
        { id: waitingOnRepId, expectedRevision: 1 },
        { id: g11Open.phaseId, expectedRevision: 1 },
        { id: g11LockB.phaseId, expectedRevision: 1 },
        { id: g11LockA.phaseId, expectedRevision: 1 },
      ],
    })).toEqual({ ok: false, status: 409, error: "Phase order changed" });

    // Reordering the in-sequence Phases works while an Archived Phase and a draft exist,
    // leaving Archived and draft at their exact positions.
    expect(await plans.reorderHolisticPhases({
      programId: program.programId, academicYear, actorEmail: ADMIN_EMAIL,
      phases: [
        { id: repId, expectedRevision: 2 },
        { id: g11Open.phaseId, expectedRevision: 1 },
        { id: g11LockB.phaseId, expectedRevision: 1 },
        { id: g11LockA.phaseId, expectedRevision: 1 },
      ],
    })).toEqual({ ok: true });

    const afterReorder = await plans.getHolisticPhasePlan(academicYear, program.programId);
    expect(afterReorder?.phases.map(({ id, position, state }) => ({ id, position, state }))).toEqual([
      { id: g12Active.phaseId, position: 1, state: "archived" },
      { id: repId, position: 2, state: "open" },
      { id: waitingOnRepId, position: 3, state: "replacement_draft" },
      { id: g11Open.phaseId, position: 4, state: "open" },
      { id: g11LockB.phaseId, position: 5, state: "locked" },
      { id: g11LockA.phaseId, position: 6, state: "locked" },
    ]);
  });

  it("numbers chained replacements (replace the replacement) identically in JS and SQL", async () => {
    const program = await seedProgram();
    const p4 = await seedPhase(program.planId, 1, { gradeId: grade12Id, state: "open", title: "P4" });
    const p5a = await seedPhase(program.planId, 2, { gradeId: grade12Id, state: "open", title: "P5 v1" });
    const p6 = await seedPhase(program.planId, 3, { gradeId: grade12Id, state: "locked", title: "P6" });

    const prepB = await plans.prepareHolisticPhaseReplacement({
      programId: program.programId, phaseId: p5a.phaseId, expectedRevision: 1,
      title: "P5 v2", guidanceMarkdown: "G2", questions: [{ text: "Q" }], actorEmail: ADMIN_EMAIL,
    });
    const p5bId = (prepB as { ok: true; id: number }).id;
    expect(await plans.replaceHolisticPhase({
      programId: program.programId, phaseId: p5bId, expectedRevision: 1,
      expectedArchivingPhaseId: p5a.phaseId, confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: true, id: p5bId, revision: 2 });

    const prepC = await plans.prepareHolisticPhaseReplacement({
      programId: program.programId, phaseId: p5bId, expectedRevision: 2,
      title: "P5 v3", guidanceMarkdown: "G3", questions: [{ text: "Q" }], actorEmail: ADMIN_EMAIL,
    });
    const p5cId = (prepC as { ok: true; id: number }).id;
    expect(await plans.replaceHolisticPhase({
      programId: program.programId, phaseId: p5cId, expectedRevision: 1,
      expectedArchivingPhaseId: p5bId, confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: true, id: p5cId, revision: 2 });

    const plan = await plans.getHolisticPhasePlan(academicYear, program.programId);
    expect(plan?.phases.map(({ id, state, number, active }) => ({ id, state, number, active }))).toEqual([
      { id: p4.phaseId, state: "open", number: 4, active: false },
      { id: p5a.phaseId, state: "archived", number: 5, active: false },
      { id: p5bId, state: "archived", number: 5, active: false },
      { id: p5cId, state: "open", number: 5, active: true },
      { id: p6.phaseId, state: "locked", number: 6, active: false },
    ]);
  });

  it("counts every Notes row on the target Phase for getHolisticPhaseReplaceImpact", async () => {
    const program = await seedProgram({ name: "Punjab CoE Synthetic" });
    await seedPhase(program.planId, 1, { gradeId: grade12Id, state: "open", title: "P4" });
    const p5 = await seedPhase(program.planId, 2, { gradeId: grade12Id, state: "open", title: "Career Clarity" });
    const submitted = await seedMentee(program, grade12Id);
    const endedSubmitted = await seedMentee(program, grade12Id);
    const drafted = await seedMentee(program, grade12Id);
    const emptyDraft = await seedMentee(program, grade12Id);

    expect(await submitNotes(program, submitted, p5.phaseId, "Submitted answer")).toMatchObject({ ok: true });
    expect(await addFollowUp({
      studentId: submitted.studentId, phaseId: p5.phaseId, schoolId, programId: program.programId,
      academicYear, actorUserId: mentorId, actorEmail: "mentor@example.test",
      answers: { challenges: "Follow-up 1", solutions: null, action_plan: null },
    })).toMatchObject({ ok: true });
    expect(await addFollowUp({
      studentId: submitted.studentId, phaseId: p5.phaseId, schoolId, programId: program.programId,
      academicYear, actorUserId: mentorId, actorEmail: "mentor@example.test",
      answers: { challenges: "Follow-up 2", solutions: null, action_plan: null },
    })).toMatchObject({ ok: true });

    // Ended Mapping still counts in Replace impact (every Notes row on the Phase).
    expect(await submitNotes(program, endedSubmitted, p5.phaseId, "Ended student")).toMatchObject({ ok: true });
    await db.query(
      `UPDATE holistic_mentorship_mentor_mentee_mappings
       SET ended_at = now(), end_source = 'issue614_test', end_reason = 'ended' WHERE id = $1`,
      [endedSubmitted.mappingId],
    );

    // Draft with content counts; empty draft row with no answers/challenges does not.
    expect(await saveDraft(program, drafted, p5.phaseId, "In progress")).toMatchObject({ ok: true });
    await db.query(
      `INSERT INTO holistic_mentorship_post_session_notes
         (student_id, phase_id, author_user_id, state, revision, first_drafted_at, last_edited_at)
       VALUES ($1, $2, $3, 'draft', 1, now(), now())`,
      [emptyDraft.studentId, p5.phaseId, mentorId],
    );

    const prep = await plans.prepareHolisticPhaseReplacement({
      programId: program.programId, phaseId: p5.phaseId, expectedRevision: 1,
      title: "Wellbeing", guidanceMarkdown: "G", questions: [{ text: "Q" }], actorEmail: ADMIN_EMAIL,
    });
    const draftId = (prep as { ok: true; id: number }).id;

    expect(await plans.getHolisticPhaseReplaceImpact(program.programId, draftId)).toEqual({
      programName: "Punjab CoE Synthetic",
      archiving: {
        id: p5.phaseId,
        number: 5,
        title: "Career Clarity",
        submittedNotes: 2,
        unsubmittedDrafts: 1,
        followUpNotes: 2,
      },
    });
    // Non-draft or wrong Program -> null.
    expect(await plans.getHolisticPhaseReplaceImpact(program.programId, p5.phaseId)).toBeNull();
    expect(await plans.getHolisticPhaseReplaceImpact(program.programId + 999999, draftId)).toBeNull();
  });

  it("copies only Phases in the sequence when copying the prior year's Plan", async () => {
    const program = await seedProgram({ withPlan: false });
    const [priorPlan] = await db.query<{ id: string }>(
      "INSERT INTO holistic_mentorship_phase_plans (program_id, academic_year) VALUES ($1, $2) RETURNING id",
      [program.programId, priorAcademicYear],
    );
    const priorPlanId = Number(priorPlan.id);
    const p4 = await seedPhase(priorPlanId, 1, { gradeId: grade12Id, state: "open", title: "P4" });
    const p5Old = await seedPhase(priorPlanId, 2, { gradeId: grade12Id, state: "archived", title: "P5 Archived" });
    const p5Live = await seedPhase(priorPlanId, 3, {
      gradeId: grade12Id, state: "open", title: "P5 Live", replacesPhaseId: p5Old.phaseId,
    });
    await seedPhase(priorPlanId, 4, {
      gradeId: grade12Id, state: "replacement_draft", title: "P5 Draft", replacesPhaseId: p5Live.phaseId,
    });
    const p6 = await seedPhase(priorPlanId, 5, { gradeId: grade12Id, state: "locked", title: "P6" });

    // Grade 12 has 3 in-sequence + 1 archived + 1 draft = 5 total rows, but only 3 in sequence,
    // so overfullGrade allows the copy and skips the archived and draft rows.
    expect(await plans.createHolisticPhasePlan({
      programId: program.programId,
      academicYear,
      copyFromAcademicYear: priorAcademicYear,
      actorEmail: ADMIN_EMAIL,
    })).toMatchObject({ ok: true });

    const copied = await plans.getHolisticPhasePlan(academicYear, program.programId);
    expect(copied?.phases.map(({ title, position, number, state, replacesPhaseId }) => ({
      title, position, number, state, replacesPhaseId,
    }))).toEqual([
      { title: "P4", position: 1, number: 4, state: "locked", replacesPhaseId: null },
      { title: "P5 Live", position: 2, number: 5, state: "locked", replacesPhaseId: null },
      { title: "P6", position: 3, number: 6, state: "locked", replacesPhaseId: null },
    ]);
    expect(copied?.phases.every((phase) => phase.questions.length === 1)).toBe(true);
    expect(p4.phaseId).toBeGreaterThan(0);
    expect(p6.phaseId).toBeGreaterThan(0);
  });

  it("serializes concurrent Replace and Undo against a Mentor's first save so a non-Active Phase never receives notes", async () => {
    const program = await seedProgram();
    const p4 = await seedPhase(program.planId, 1, { gradeId: grade12Id, state: "open", title: "Old P4" });
    const mentee = await seedMentee(program, grade12Id);

    const prep = await plans.prepareHolisticPhaseReplacement({
      programId: program.programId, phaseId: p4.phaseId, expectedRevision: 1,
      title: "New P4", guidanceMarkdown: "Ready", questions: [{ text: "Q" }], actorEmail: ADMIN_EMAIL,
    });
    const draftId = (prep as { ok: true; id: number }).id;

    // Race 1: Replace acquires Plan lock and pauses on the held draft row while
    // the Mentor tries to save on p4 (waits on Plan lock).
    const [replaced, writeOld] = await holdingPhaseRow(draftId, async (blockerPid, release) => {
      const replacing = plans.replaceHolisticPhase({
        programId: program.programId, phaseId: draftId, expectedRevision: 1,
        expectedArchivingPhaseId: p4.phaseId, confirmed: true, actorEmail: ADMIN_EMAIL,
      });
      const adminPid = await waitForBlockedBy(blockerPid);
      const saving = saveDraft(program, mentee, p4.phaseId, "Saved during replace");
      await waitForBlockedBy(adminPid);
      await release();
      return Promise.all([replacing, saving]);
    });

    expect(replaced).toEqual({ ok: true, id: draftId, revision: 2 });
    expect(writeOld).toMatchObject({ ok: false, status: 422 });
    const oldNotes = await db.query(
      "SELECT 1 FROM holistic_mentorship_post_session_notes WHERE phase_id = $1", [p4.phaseId],
    );
    expect(oldNotes).toHaveLength(0);

    // Race 2: Undo acquires Plan lock and pauses on the held archived row (p4) while
    // the Mentor tries to save a first draft on draftId (now Active).
    const [undone, writeNew] = await holdingPhaseRow(p4.phaseId, async (blockerPid, release) => {
      const undoing = plans.undoHolisticPhaseReplacement({
        programId: program.programId, phaseId: draftId, expectedRevision: 2,
        confirmed: true, actorEmail: ADMIN_EMAIL,
      });
      const adminPid = await waitForBlockedBy(blockerPid);
      const saving = saveDraft(program, mentee, draftId, "Saved during undo");
      await waitForBlockedBy(adminPid);
      await release();
      return Promise.all([undoing, saving]);
    });

    expect(undone).toEqual({ ok: true, id: draftId, revision: 3 });
    expect(writeNew).toMatchObject({ ok: false, status: 422 });
    const newNotes = await db.query(
      "SELECT 1 FROM holistic_mentorship_post_session_notes WHERE phase_id = $1", [draftId],
    );
    expect(newNotes).toHaveLength(0);
  });

  it("explains that an undone waiting draft cannot be deleted instead of telling the Admin to delete it", async () => {
    const program = await seedProgram();
    const pA = await seedPhase(program.planId, 1, { gradeId: grade12Id, state: "open", title: "Phase A" });

    // Never-live draft -> tells the Admin to delete it.
    const prepB = await plans.prepareHolisticPhaseReplacement({
      programId: program.programId, phaseId: pA.phaseId, expectedRevision: 1,
      title: "Phase B", guidanceMarkdown: "Ready B", questions: [{ text: "Q" }], actorEmail: ADMIN_EMAIL,
    });
    const pBId = (prepB as { ok: true; id: number }).id;

    expect(await plans.setHolisticPhaseState({
      programId: program.programId, phaseId: pA.phaseId, expectedRevision: 1,
      state: "locked", confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: false, status: 422, error: HOLISTIC_WAITING_DRAFT_LOCK_ERROR });

    // Replace A with B, then Undo -> B is now an undone waiting draft on A (unused).
    expect(await plans.replaceHolisticPhase({
      programId: program.programId, phaseId: pBId, expectedRevision: 1,
      expectedArchivingPhaseId: pA.phaseId, confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: true, id: pBId, revision: 2 });
    expect(await plans.undoHolisticPhaseReplacement({
      programId: program.programId, phaseId: pBId, expectedRevision: 2,
      confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: true, id: pBId, revision: 3 });

    expect(await plans.setHolisticPhaseState({
      programId: program.programId, phaseId: pA.phaseId, expectedRevision: 3,
      state: "locked", confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: false, status: 422, error: HOLISTIC_UNDONE_DRAFT_LOCK_ERROR });

    expect(await plans.updateHolisticPhase({
      programId: program.programId, phaseId: pA.phaseId, expectedRevision: 3,
      grade: 11, title: "Phase A", guidanceMarkdown: "G", questions: [{ text: "Q" }],
      confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: false, status: 422, error: HOLISTIC_UNDONE_DRAFT_GRADE_ERROR });

    // Chain A -> B -> C, then Undo C -> C is an undone waiting draft on B, so Undo B
    // gets the undone-draft message rather than telling the Admin to delete C.
    expect(await plans.replaceHolisticPhase({
      programId: program.programId, phaseId: pBId, expectedRevision: 3,
      expectedArchivingPhaseId: pA.phaseId, confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: true, id: pBId, revision: 4 });

    const prepC = await plans.prepareHolisticPhaseReplacement({
      programId: program.programId, phaseId: pBId, expectedRevision: 4,
      title: "Phase C", guidanceMarkdown: "Ready C", questions: [{ text: "Q" }], actorEmail: ADMIN_EMAIL,
    });
    const pCId = (prepC as { ok: true; id: number }).id;

    // Before C goes live, Undo B gets the normal delete-first message.
    expect(await plans.undoHolisticPhaseReplacement({
      programId: program.programId, phaseId: pBId, expectedRevision: 4,
      confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: false, status: 422, error: HOLISTIC_WAITING_DRAFT_UNDO_ERROR });

    expect(await plans.replaceHolisticPhase({
      programId: program.programId, phaseId: pCId, expectedRevision: 1,
      expectedArchivingPhaseId: pBId, confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: true, id: pCId, revision: 2 });
    expect(await plans.undoHolisticPhaseReplacement({
      programId: program.programId, phaseId: pCId, expectedRevision: 2,
      confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: true, id: pCId, revision: 3 });

    expect(await plans.undoHolisticPhaseReplacement({
      programId: program.programId, phaseId: pBId, expectedRevision: 6,
      confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: false, status: 422, error: HOLISTIC_UNDONE_DRAFT_UNDO_ERROR });
  });

  it("counts only Phases in the sequence toward the 3-per-Grade limit", async () => {
    const program = await seedProgram();
    await seedPhase(program.planId, 1, { gradeId: grade12Id, state: "open", title: "P4" });
    const p5 = await seedPhase(program.planId, 2, { gradeId: grade12Id, state: "open", title: "P5 old" });

    // Replace P5 and prepare a second draft so Grade 12 holds 4 rows total
    // (2 in-sequence + 1 archived + 1 replacement_draft).
    const prep1 = await plans.prepareHolisticPhaseReplacement({
      programId: program.programId, phaseId: p5.phaseId, expectedRevision: 1,
      title: "P5 live", guidanceMarkdown: "Ready", questions: [{ text: "Q" }], actorEmail: ADMIN_EMAIL,
    });
    const p5LiveId = (prep1 as { ok: true; id: number }).id;
    expect(await plans.replaceHolisticPhase({
      programId: program.programId, phaseId: p5LiveId, expectedRevision: 1,
      expectedArchivingPhaseId: p5.phaseId, confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: true, id: p5LiveId, revision: 2 });

    await plans.prepareHolisticPhaseReplacement({
      programId: program.programId, phaseId: p5LiveId, expectedRevision: 2,
      title: "P5 waiting draft", guidanceMarkdown: "Ready", questions: [{ text: "Q" }], actorEmail: ADMIN_EMAIL,
    });

    // Adding a 3rd in-sequence Grade 12 Phase succeeds (Phase 6).
    const addedThird = await plans.addHolisticPhase({
      programId: program.programId, academicYear, grade: 12, title: "P6",
      guidanceMarkdown: "", questions: [{ text: "Q" }], actorEmail: ADMIN_EMAIL,
    });
    expect(addedThird).toMatchObject({ ok: true, revision: 1 });

    // Adding a 4th in-sequence Grade 12 Phase is refused.
    expect(await plans.addHolisticPhase({
      programId: program.programId, academicYear, grade: 12, title: "P7",
      guidanceMarkdown: "", questions: [{ text: "Q" }], actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: false, status: 422, error: "Grade 12 already has 3 Phases" });
  });

  it("returns null from getHolisticPhaseReplaceImpact for non-draft states (even with replaces_phase_id set) and for prior-year drafts", async () => {
    const program = await seedProgram();
    const p4 = await seedPhase(program.planId, 1, { gradeId: grade12Id, state: "open", title: "P4" });
    const locked = await seedPhase(program.planId, 2, { gradeId: grade12Id, state: "locked", title: "P5" });

    // Live replacement (open, with replaces_phase_id set) and archived replacement
    // (archived, with replaces_phase_id set) must both return null.
    const prep1 = await plans.prepareHolisticPhaseReplacement({
      programId: program.programId, phaseId: p4.phaseId, expectedRevision: 1,
      title: "P4 v2", guidanceMarkdown: "Ready", questions: [{ text: "Q" }], actorEmail: ADMIN_EMAIL,
    });
    const v2Id = (prep1 as { ok: true; id: number }).id;
    expect(await plans.replaceHolisticPhase({
      programId: program.programId, phaseId: v2Id, expectedRevision: 1,
      expectedArchivingPhaseId: p4.phaseId, confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: true, id: v2Id, revision: 2 });

    expect(await plans.getHolisticPhaseReplaceImpact(program.programId, v2Id)).toBeNull();
    expect(await plans.getHolisticPhaseReplaceImpact(program.programId, locked.phaseId)).toBeNull();

    const prep2 = await plans.prepareHolisticPhaseReplacement({
      programId: program.programId, phaseId: v2Id, expectedRevision: 2,
      title: "P4 v3", guidanceMarkdown: "Ready", questions: [{ text: "Q" }], actorEmail: ADMIN_EMAIL,
    });
    const v3Id = (prep2 as { ok: true; id: number }).id;
    expect(await plans.replaceHolisticPhase({
      programId: program.programId, phaseId: v3Id, expectedRevision: 1,
      expectedArchivingPhaseId: v2Id, confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: true, id: v3Id, revision: 2 });

    // v2Id is now archived with replaces_phase_id still pointing at p4.
    expect(await plans.getHolisticPhaseReplaceImpact(program.programId, v2Id)).toBeNull();

    // A replacement_draft in a prior-year Plan must also return null.
    const [priorPlan] = await db.query<{ id: string }>(
      "INSERT INTO holistic_mentorship_phase_plans (program_id, academic_year) VALUES ($1, $2) RETURNING id",
      [program.programId, priorAcademicYear],
    );
    const priorTarget = await seedPhase(Number(priorPlan.id), 1, {
      gradeId: grade12Id, state: "open", title: "Prior P4",
    });
    const priorDraft = await seedPhase(Number(priorPlan.id), 2, {
      gradeId: grade12Id, state: "replacement_draft", title: "Prior Draft", replacesPhaseId: priorTarget.phaseId,
    });
    expect(await plans.getHolisticPhaseReplaceImpact(program.programId, priorDraft.phaseId)).toBeNull();
  });

  it("refuses Undo when the Phase it points at is not archived", async () => {
    const program = await seedProgram();
    const target = await seedPhase(program.planId, 1, { gradeId: grade12Id, state: "open", title: "Still open" });
    const replacement = await seedPhase(program.planId, 2, {
      gradeId: grade12Id, state: "open", title: "Live replacement", replacesPhaseId: target.phaseId,
    });

    expect(await plans.undoHolisticPhaseReplacement({
      programId: program.programId, phaseId: replacement.phaseId, expectedRevision: 1,
      confirmed: true, actorEmail: ADMIN_EMAIL,
    })).toEqual({ ok: false, status: 422, error: "The replaced Phase is no longer Archived" });

    const states = await db.query<{ id: string; state: string }>(
      "SELECT id, state FROM holistic_mentorship_phases WHERE id = ANY($1::bigint[]) ORDER BY position",
      [[target.phaseId, replacement.phaseId]],
    );
    expect(states).toEqual([
      { id: String(target.phaseId), state: "open" },
      { id: String(replacement.phaseId), state: "open" },
    ]);
  });

  it("denies Phase Setup, replace-impact GET, and replacement actions with 403 for read-only roles and read_only Admins", async () => {
    const route = await import("@/app/api/holistic-mentorship/phase-plans/route");
    const tag = randomUUID().slice(0, 8);
    const actors = [
      { email: `issue614-pm-${tag}@example.test`, role: "program_manager", level: 2, readOnly: false },
      { email: `issue614-pa-${tag}@example.test`, role: "program_admin", level: 2, readOnly: false },
      { email: `issue614-teacher-${tag}@example.test`, role: "teacher", level: 1, readOnly: false },
      { email: `issue614-ro-admin-${tag}@example.test`, role: "admin", level: 3, readOnly: true },
      { email: `issue614-ro-hma-${tag}@example.test`, role: "holistic_mentorship_admin", level: 3, readOnly: true },
    ] as const;

    try {
      for (const actor of actors) {
        await db.query(
          `INSERT INTO user_permission (email, level, role, program_ids, read_only, inserted_at, updated_at)
           VALUES ($1, $2, $3, ARRAY[1], $4, now(), now())`,
          [actor.email, actor.level, actor.role, actor.readOnly],
        );
      }

      const callActions = async (email: string) => {
        mockGetServerSession.mockResolvedValue({ user: { email } });
        const setupGet = await route.GET(new NextRequest(
          `http://localhost/api/holistic-mentorship/phase-plans?program_id=1&academic_year=${academicYear}`,
        ));
        const impactGet = await route.GET(new NextRequest(
          "http://localhost/api/holistic-mentorship/phase-plans?program_id=1&replace_impact_phase_id=1",
        ));
        const preparePost = await route.POST(new NextRequest(
          "http://localhost/api/holistic-mentorship/phase-plans",
          {
            method: "POST",
            body: JSON.stringify({
              action: "prepare_replacement",
              program_id: 1,
              phase_id: 1,
              expected_revision: 1,
              title: "Blocked draft",
              guidance_markdown: "Blocked",
              questions: [{ text: "Q1" }],
            }),
          },
        ));
        const replacePatch = await route.PATCH(new NextRequest(
          "http://localhost/api/holistic-mentorship/phase-plans",
          {
            method: "PATCH",
            body: JSON.stringify({
              action: "replace",
              program_id: 1,
              phase_id: 2,
              expected_revision: 1,
              expected_archiving_phase_id: 1,
              confirmed: true,
            }),
          },
        ));
        const undoPatch = await route.PATCH(new NextRequest(
          "http://localhost/api/holistic-mentorship/phase-plans",
          {
            method: "PATCH",
            body: JSON.stringify({
              action: "undo_replacement",
              program_id: 1,
              phase_id: 2,
              expected_revision: 2,
              confirmed: true,
            }),
          },
        ));
        return {
          setupGet: setupGet.status,
          impactGet: impactGet.status,
          preparePost: preparePost.status,
          replacePatch: replacePatch.status,
          undoPatch: undoPatch.status,
        };
      };

      // Program Manager, Program Admin, and Teacher have no Phase Setup access at all.
      for (const actor of actors.filter((item) => !item.readOnly)) {
        expect(await callActions(actor.email)).toEqual({
          setupGet: 403,
          impactGet: 403,
          preparePost: 403,
          replacePatch: 403,
          undoPatch: 403,
        });
      }

      // read_only Admin and read_only Holistic Mentorship Admin get 403 on all three write actions
      // (while Phase Setup GET stays read-only 200).
      for (const actor of actors.filter((item) => item.readOnly)) {
        const statuses = await callActions(actor.email);
        expect(statuses.setupGet).toBe(200);
        expect(statuses.preparePost).toBe(403);
        expect(statuses.replacePatch).toBe(403);
        expect(statuses.undoPatch).toBe(403);
      }
    } finally {
      await db.query(
        "DELETE FROM user_permission WHERE email = ANY($1::text[])",
        [actors.map((actor) => actor.email)],
      );
    }
  });
});
