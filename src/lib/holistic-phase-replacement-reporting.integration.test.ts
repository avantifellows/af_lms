// @vitest-environment node
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CURRENT_ACADEMIC_YEAR } from "./constants";
import type { UserPermission } from "./permissions";

// Issue #614 (Slice C): reporting on replaced and Archived Holistic Phases —
// Students & Progress (options, availability, Skipped/Pending SQL replay, Unassigned, CSV)
// and Challenge Category Heatmap (All Phases, Archived Phase, All Programs, chained numbering).
// Runs against disposable local Postgres with db-service#897 applied.
// HOLISTIC_NOTES_TEST_DATABASE=dbservice_test_lms614 DATABASE_HOST=localhost \
// DATABASE_USER=postgres DATABASE_PASSWORD=postgres \
// npx vitest run --fileParallelism=false src/lib/holistic-phase-replacement-reporting.integration.test.ts
const database = process.env.HOLISTIC_NOTES_TEST_DATABASE;
const academicYear = CURRENT_ACADEMIC_YEAR;
const priorAcademicYear = `${Number(academicYear.slice(0, 4)) - 1}-${academicYear.slice(0, 4)}`;
const runId = randomUUID();
const suffix = runId.slice(0, 8);
const ADMIN_EMAIL = `issue614-reporting-admin-${suffix}@example.test`;
const admin: UserPermission = { email: ADMIN_EMAIL, level: 3, role: "admin" };

let db: typeof import("./db");
let plans: typeof import("./holistic-phase-plans");
let progress: typeof import("./holistic-progress");
let heatmapMod: typeof import("./holistic-challenge-category-heatmap");
let studentPhaseMod: typeof import("./holistic-student-phase");
let mentorId: number;
let grade11Id: number;
let grade12Id: number;

type SchoolFixture = {
  schoolId: number;
  schoolCode: string;
  schoolName: string;
  schoolGroupId: number;
};

type ProgramFixture = SchoolFixture & {
  programId: number;
  planId: number;
  batchGroupId: number;
};

const setTransitionTime = async (phaseId: number, toState: string, occurredAt: string) => {
  await db.query(
    `UPDATE holistic_mentorship_phase_state_transitions
     SET occurred_at = $3::timestamp
     WHERE id = (
       SELECT id FROM holistic_mentorship_phase_state_transitions
       WHERE phase_id = $1 AND to_state = $2
       ORDER BY id DESC LIMIT 1
     )`,
    [phaseId, toState, occurredAt],
  );
};

async function insertId(client: PoolClient, sql: string, params: unknown[] = []) {
  const result = await client.query<{ id: string | number }>(sql, params);
  return Number(result.rows[0].id);
}

async function seedProgram(label: string, year = academicYear): Promise<ProgramFixture> {
  const tag = randomUUID().slice(0, 8);
  const schoolCode = `R614_${tag}`.toUpperCase();
  const schoolName = `Issue614 ${label} ${tag}`;
  return db.withTransaction(async (client) => {
    const productId = await insertId(
      client,
      "INSERT INTO product (name, inserted_at, updated_at) VALUES ($1, now(), now()) RETURNING id",
      [`Issue614 ${label} ${tag}`],
    );
    const programId = await insertId(
      client,
      "INSERT INTO program (name, product_id, inserted_at, updated_at) VALUES ($1, $2, now(), now()) RETURNING id",
      [`Issue614 ${label} ${tag}`, productId],
    );
    const schoolId = await insertId(
      client,
      "INSERT INTO school (name, code, inserted_at, updated_at) VALUES ($1, $2, now(), now()) RETURNING id",
      [schoolName, schoolCode],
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
       VALUES ($1, $2, now(), now()) RETURNING id`,
      [`Issue614 ${label} ${tag}`, programId],
    );
    const batchGroupId = await insertId(
      client,
      `INSERT INTO "group" (type, child_id, inserted_at, updated_at)
       VALUES ('batch', $1, now(), now()) RETURNING id`,
      [batchId],
    );
    await client.query(
      `INSERT INTO centres (name, school_id, program_id, is_physical, is_active)
       VALUES ($1, $2, $3, true, true)`,
      [`Issue614 ${label} ${tag}`, schoolId, programId],
    );
    const planId = await insertId(
      client,
      "INSERT INTO holistic_mentorship_phase_plans (program_id, academic_year) VALUES ($1, $2) RETURNING id",
      [programId, year],
    );
    return { programId, planId, schoolId, schoolCode, schoolName, schoolGroupId, batchGroupId };
  });
}

async function addSchoolToProgram(programId: number, label: string): Promise<SchoolFixture> {
  const tag = randomUUID().slice(0, 8);
  const schoolCode = `R614_${tag}`.toUpperCase();
  const schoolName = `Issue614 ${label} ${tag}`;
  return db.withTransaction(async (client) => {
    const schoolId = await insertId(
      client,
      "INSERT INTO school (name, code, inserted_at, updated_at) VALUES ($1, $2, now(), now()) RETURNING id",
      [schoolName, schoolCode],
    );
    const schoolGroupId = await insertId(
      client,
      `INSERT INTO "group" (type, child_id, inserted_at, updated_at)
       VALUES ('school', $1, now(), now()) RETURNING id`,
      [schoolId],
    );
    await client.query(
      `INSERT INTO centres (name, school_id, program_id, is_physical, is_active)
       VALUES ($1, $2, $3, true, true)`,
      [`Issue614 ${label} ${tag}`, schoolId, programId],
    );
    return { schoolId, schoolCode, schoolName, schoolGroupId };
  });
}

async function seedMapping(
  studentId: number,
  schoolId: number,
  programId: number,
  startedAt: string,
  endedAt: string | null = null,
  year = academicYear,
) {
  await db.query(
    `INSERT INTO holistic_mentorship_mentor_mentee_mappings
       (student_id, mentor_user_id, school_id, program_id, academic_year, started_at, assignment_source,
        ended_at, end_source, end_reason)
     VALUES ($1, $2, $3, $4, $5, $6::timestamp, 'issue614_reporting_test',
             $7::timestamp,
             CASE WHEN $7::timestamp IS NULL THEN NULL ELSE 'af_lms_admin' END,
             CASE WHEN $7::timestamp IS NULL THEN NULL ELSE 'Synthetic transfer' END)`,
    [studentId, mentorId, schoolId, programId, year, startedAt, endedAt],
  );
}

async function seedPhase(
  planId: number,
  position: number,
  options: {
    gradeId?: number;
    title?: string;
    state?: "locked" | "open" | "archived";
    replacesPhaseId?: number | null;
  } = {},
): Promise<number> {
  return db.withTransaction(async (client) => {
    const phaseId = await insertId(
      client,
      `INSERT INTO holistic_mentorship_phases
         (phase_plan_id, grade_id, title, position, state, replaces_phase_id, guidance_markdown, revision)
       VALUES ($1, $2, $3, $4, $5, $6, 'Synthetic guidance', 1) RETURNING id`,
      [
        planId,
        options.gradeId ?? grade12Id,
        options.title ?? `Phase pos ${position}`,
        position,
        options.state ?? "locked",
        options.replacesPhaseId ?? null,
      ],
    );
    await client.query(
      `INSERT INTO holistic_mentorship_phase_questions (phase_id, text, position)
       VALUES ($1, 'What did you discuss?', 1)`,
      [phaseId],
    );
    return phaseId;
  });
}

async function seedStudent(
  program: ProgramFixture,
  options: {
    name: string;
    gradeId?: number;
    year?: string;
    mapped?: boolean;
    startedAt?: string;
    endedAt?: string | null;
    school?: SchoolFixture;
  },
): Promise<number> {
  const year = options.year ?? academicYear;
  const gradeId = options.gradeId ?? grade12Id;
  const school = options.school ?? program;
  return db.withTransaction(async (client) => {
    const userId = await insertId(
      client,
      `INSERT INTO "user" (first_name, inserted_at, updated_at)
       VALUES ($1, now(), now()) RETURNING id`,
      [options.name],
    );
    const studentId = await insertId(
      client,
      `INSERT INTO student (user_id, student_id, inserted_at, updated_at)
       VALUES ($1, $2, now(), now()) RETURNING id`,
      [userId, `EXT-${randomUUID().slice(0, 6).toUpperCase()}`],
    );
    for (const groupId of [school.schoolGroupId, program.batchGroupId]) {
      await client.query("INSERT INTO group_user (user_id, group_id) VALUES ($1, $2)", [userId, groupId]);
    }
    await client.query(
      `INSERT INTO enrollment_record
         (user_id, group_type, group_id, academic_year, is_current, inserted_at, updated_at)
       VALUES ($1, 'grade', $2, $3, true, now(), now())`,
      [userId, gradeId, year],
    );
    if (options.mapped !== false) {
      await client.query(
        `INSERT INTO holistic_mentorship_mentor_mentee_mappings
           (student_id, mentor_user_id, school_id, program_id, academic_year, started_at, assignment_source,
            ended_at, end_source, end_reason)
         VALUES ($1, $2, $3, $4, $5, COALESCE($6::timestamp, now()), 'issue614_reporting_test',
                 $7::timestamp,
                 CASE WHEN $7::timestamp IS NULL THEN NULL ELSE 'af_lms_admin' END,
                 CASE WHEN $7::timestamp IS NULL THEN NULL ELSE 'Synthetic end' END)`,
        [
          studentId,
          mentorId,
          school.schoolId,
          program.programId,
          year,
          options.startedAt ?? null,
          options.endedAt ?? null,
        ],
      );
    }
    return studentId;
  });
}

async function seedNotes(
  studentId: number,
  phaseId: number,
  state: "draft" | "submitted",
  categories: string[],
  answer = "Synthetic discussion answer",
) {
  await db.withTransaction(async (client) => {
    const notesId = await insertId(
      client,
      `INSERT INTO holistic_mentorship_post_session_notes
         (student_id, phase_id, author_user_id, state, revision,
          first_drafted_at, first_submitted_at, last_edited_at)
       VALUES ($1, $2, $3, $4::text, 1, now(), CASE WHEN $4::text = 'submitted' THEN now() END, now())
       RETURNING id`,
      [studentId, phaseId, mentorId, state],
    );
    await client.query(
      `INSERT INTO holistic_mentorship_post_session_answers (notes_id, question_id, answer)
       SELECT $1, question.id, $2
       FROM holistic_mentorship_phase_questions question
       WHERE question.phase_id = $3
       ORDER BY question.position LIMIT 1`,
      [notesId, answer, phaseId],
    );
    for (const code of categories) {
      await client.query(
        `INSERT INTO holistic_mentorship_post_session_note_challenges (notes_id, category_code)
         VALUES ($1, $2)`,
        [notesId, code],
      );
    }
  });
}

async function openPhase(programId: number, phaseId: number, expectedRevision = 1) {
  const result = await plans.setHolisticPhaseState({
    programId,
    phaseId,
    expectedRevision,
    state: "open",
    confirmed: true,
    actorEmail: ADMIN_EMAIL,
  });
  expect(result).toMatchObject({ ok: true });
  return result.ok ? result.revision! : 0;
}

async function prepareReplacement(
  programId: number,
  targetPhaseId: number,
  expectedRevision: number,
  title: string,
): Promise<{ draftId: number; draftRevision: number }> {
  const result = await plans.prepareHolisticPhaseReplacement({
    programId,
    phaseId: targetPhaseId,
    expectedRevision,
    title,
    guidanceMarkdown: `Guidance for ${title}`,
    questions: [{ text: `Question for ${title}` }],
    actorEmail: ADMIN_EMAIL,
  });
  expect(result).toMatchObject({ ok: true });
  return {
    draftId: result.ok ? result.id! : 0,
    draftRevision: result.ok ? result.revision! : 0,
  };
}

async function goLiveReplacement(
  programId: number,
  draftId: number,
  draftRevision: number,
  expectedArchivingPhaseId: number,
): Promise<number> {
  const result = await plans.replaceHolisticPhase({
    programId,
    phaseId: draftId,
    expectedRevision: draftRevision,
    expectedArchivingPhaseId,
    confirmed: true,
    actorEmail: ADMIN_EMAIL,
  });
  expect(result).toMatchObject({ ok: true });
  return result.ok ? result.revision! : 0;
}

function progressFilters(
  programId: number,
  overrides: Partial<import("./holistic-progress").HolisticProgressFilters> = {},
): import("./holistic-progress").HolisticProgressFilters {
  return {
    programId,
    academicYear,
    phaseId: null,
    schoolCode: null,
    grade: null,
    mentorUserId: null,
    progress: null,
    search: "",
    sort: "student_name",
    direction: "asc",
    page: 1,
    ...overrides,
  };
}

describe.skipIf(!database)("Holistic Phase replacement reporting against disposable Postgres (#614)", () => {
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
    process.env.DATABASE_POOL_MAX = "10";
    db = await import("./db");
    plans = await import("./holistic-phase-plans");
    progress = await import("./holistic-progress");
    heatmapMod = await import("./holistic-challenge-category-heatmap");
    studentPhaseMod = await import("./holistic-student-phase");
    const [connection] = await db.query<{ name: string; address: string }>(
      "SELECT current_database() AS name, host(inet_server_addr()) AS address",
    );
    expect(connection.name).toBe(database);
    expect(["127.0.0.1", "::1"]).toContain(connection.address);

    await db.withTransaction(async (client) => {
      mentorId = await insertId(
        client,
        `INSERT INTO "user" (first_name, email, inserted_at, updated_at)
         VALUES ('Issue614 Mentor', $1, now(), now()) RETURNING id`,
        [`issue614-reporting-mentor-${suffix}@example.test`],
      );
      await client.query(
        `INSERT INTO grade (number, inserted_at, updated_at)
         SELECT needed.number, now(), now() FROM (VALUES (11), (12)) AS needed(number)
         WHERE NOT EXISTS (SELECT 1 FROM grade WHERE grade.number = needed.number)`,
      );
      const grades = await client.query<{ number: number; id: string }>(
        "SELECT number, MIN(id) AS id FROM grade WHERE number IN (11, 12) GROUP BY number",
      );
      grade11Id = Number(grades.rows.find((row) => row.number === 11)!.id);
      grade12Id = Number(grades.rows.find((row) => row.number === 12)!.id);
    });
  }, 20000);

  afterAll(async () => {
    if (!db) return;
    await db.default.end();
    delete (globalThis as { pool?: unknown }).pool;
  });

  it("orders options and heatmap Phases (in-sequence then Archived) and numbers chained replacements consistently", async () => {
    const program = await seedProgram("ChainedOrder");
    const g11A = await seedPhase(program.planId, 1, { gradeId: grade11Id, title: "G11 A" });
    const g12A = await seedPhase(program.planId, 2, { gradeId: grade12Id, title: "G12 A" });
    const g12B = await seedPhase(program.planId, 3, { gradeId: grade12Id, title: "G12 B first 5" });
    const g11B = await seedPhase(program.planId, 4, { gradeId: grade11Id, title: "G11 B" });
    const g12F = await seedPhase(program.planId, 5, { gradeId: grade12Id, title: "G12 F" });

    await openPhase(program.programId, g11A);
    await openPhase(program.programId, g11B);
    await openPhase(program.programId, g12A);
    const g12BRev = await openPhase(program.programId, g12B);

    // Chained replacement: B -> C -> D, plus a waiting draft E on D.
    const draftC = await prepareReplacement(program.programId, g12B, g12BRev, "G12 C second 5");
    const g12CRev = await goLiveReplacement(program.programId, draftC.draftId, draftC.draftRevision, g12B);
    const draftD = await prepareReplacement(program.programId, draftC.draftId, g12CRev, "G12 D live 5");
    const g12DRev = await goLiveReplacement(program.programId, draftD.draftId, draftD.draftRevision, draftC.draftId);
    const draftE = await prepareReplacement(program.programId, draftD.draftId, g12DRev, "G12 E waiting draft");

    const options = await progress.getHolisticProgressOptions(academicYear, program.programId, admin);
    expect(options.phases).toEqual([
      { id: g11A, number: 1, title: "G11 A", grade: 11, state: "open" },
      { id: g11B, number: 2, title: "G11 B", grade: 11, state: "open" },
      { id: g12A, number: 4, title: "G12 A", grade: 12, state: "open" },
      { id: draftD.draftId, number: 5, title: "G12 D live 5", grade: 12, state: "open" },
      { id: g12F, number: 6, title: "G12 F", grade: 12, state: "locked" },
      { id: g12B, number: 5, title: "G12 B first 5", grade: 12, state: "archived" },
      { id: draftC.draftId, number: 5, title: "G12 C second 5", grade: 12, state: "archived" },
    ]);
    expect(options.phases.some(({ id }) => id === draftE.draftId)).toBe(false);

    const g12Heatmap = await heatmapMod.getHolisticChallengeCategoryHeatmap(
      { programIds: [program.programId], allPrograms: false, academicYear, grade: 12, phaseId: null },
      admin,
    );
    expect(g12Heatmap?.phases).toEqual([
      { id: g12A, number: 4, title: "G12 A", state: "open" },
      { id: draftD.draftId, number: 5, title: "G12 D live 5", state: "open" },
      { id: g12F, number: 6, title: "G12 F", state: "locked" },
      { id: g12B, number: 5, title: "G12 B first 5", state: "archived" },
      { id: draftC.draftId, number: 5, title: "G12 C second 5", state: "archived" },
    ]);
    expect(g12Heatmap?.defaultPhaseId).toBe(draftD.draftId);
    expect(g12Heatmap?.phases.some(({ id }) => id === draftE.draftId)).toBe(false);
  });

  it("reports Archived Phase availability, population, statuses, CSV, new Active Phase, and past-year Archived", async () => {
    const program = await seedProgram("AssignedArchived");
    const p4 = await seedPhase(program.planId, 1, { gradeId: grade12Id, title: "Phase 4" });
    const oldP5 = await seedPhase(program.planId, 2, { gradeId: grade12Id, title: "Old Phase 5" });
    await openPhase(program.programId, p4);
    await setTransitionTime(p4, "open", "2026-07-01 10:00:00");
    const oldP5Rev = await openPhase(program.programId, oldP5);
    await setTransitionTime(oldP5, "open", "2026-07-02 10:00:00");

    // Mentees mapped while old Phase 5 was Active.
    const submittedId = await seedStudent(program, { name: "A Submitted", startedAt: "2026-07-02 12:00:00" });
    const draftId = await seedStudent(program, { name: "B Draft Only", startedAt: "2026-07-02 12:00:00" });
    const pendingId = await seedStudent(program, { name: "C Pending", startedAt: "2026-07-02 12:00:00" });
    const endedId = await seedStudent(program, {
      name: "D Ended Mapping",
      startedAt: "2026-07-02 12:00:00",
      endedAt: "2026-07-02 18:00:00",
    });
    await seedNotes(submittedId, oldP5, "submitted", ["academic.exam_related", "non_academic.wellness"], "Old P5 answer");
    await seedNotes(draftId, oldP5, "draft", ["academic.other", "non_academic.other"], "Unsubmitted draft");
    await seedNotes(endedId, oldP5, "submitted", ["academic.other", "non_academic.other"], "Ended student answer");

    const draftP5 = await prepareReplacement(program.programId, oldP5, oldP5Rev, "New Phase 5");
    await goLiveReplacement(program.programId, draftP5.draftId, draftP5.draftRevision, oldP5);
    await setTransitionTime(oldP5, "archived", "2026-07-03 10:00:00");
    await setTransitionTime(draftP5.draftId, "open", "2026-07-03 10:00:00");

    // Mentee mapped after the replacement went live: Skipped in old P5, Pending in new P5.
    const postReplaceId = await seedStudent(program, { name: "E Post Replace", startedAt: "2026-07-04 12:00:00" });

    // Assigned list for the Archived Phase: only currently assigned Mentees; status buckets match Closed Phase.
    const archivedList = await progress.listHolisticProgress(
      progressFilters(program.programId, { phaseId: oldP5 }),
      admin,
    );
    expect(archivedList.counts).toEqual({ total: 4, pending: 2, completed: 1, skipped: 1, noActivePhase: 0 });
    expect(archivedList.rows.map((row) =>
      row.progress === "unassigned"
        ? null
        : {
            studentId: row.studentId,
            phaseId: row.phaseId,
            phaseNumber: row.phaseNumber,
            phaseTitle: row.phaseTitle,
            phaseState: row.phaseState,
            progress: row.progress,
          },
    )).toEqual([
      { studentId: submittedId, phaseId: oldP5, phaseNumber: 5, phaseTitle: "Old Phase 5", phaseState: "archived", progress: "completed" },
      { studentId: draftId, phaseId: oldP5, phaseNumber: 5, phaseTitle: "Old Phase 5", phaseState: "archived", progress: "pending" },
      { studentId: pendingId, phaseId: oldP5, phaseNumber: 5, phaseTitle: "Old Phase 5", phaseState: "archived", progress: "pending" },
      { studentId: postReplaceId, phaseId: oldP5, phaseNumber: 5, phaseTitle: "Old Phase 5", phaseState: "archived", progress: "skipped" },
    ]);

    const archivedCsv = progress.formatHolisticProgressCsv(academicYear, program.programId, archivedList.rows);
    expect(archivedCsv).toContain(",Phase 5 (archived),Old Phase 5,archived,completed,");
    expect(archivedCsv).toContain(",Phase 5 (archived),Old Phase 5,archived,pending,");
    expect(archivedCsv).toContain(",Phase 5 (archived),Old Phase 5,archived,skipped,");

    // Default selection (no phase_id) and explicit new Phase 5 both show the live replacement as Active.
    const defaultList = await progress.listHolisticProgress(progressFilters(program.programId), admin);
    const explicitNewList = await progress.listHolisticProgress(
      progressFilters(program.programId, { phaseId: draftP5.draftId }),
      admin,
    );
    for (const list of [defaultList, explicitNewList]) {
      expect(list.counts).toEqual({ total: 4, pending: 4, completed: 0, skipped: 0, noActivePhase: 0 });
      expect(list.rows.every((row) =>
        row.progress !== "unassigned"
        && row.phaseId === draftP5.draftId
        && row.phaseNumber === 5
        && row.phaseTitle === "New Phase 5"
        && row.phaseState === "active"
        && row.progress === "pending",
      )).toBe(true);
    }
    const liveCsv = progress.formatHolisticProgressCsv(academicYear, program.programId, explicitNewList.rows);
    expect(liveCsv).toContain(",Phase 5,New Phase 5,active,pending,");
    expect(liveCsv).not.toContain("(archived)");

    // Past-year Archived Phase still reads `archived` (never `closed`), while past-year Open reads `closed`.
    const pastProgram = await seedProgram("PastYearArchived", priorAcademicYear);
    const pastOpenP4 = await seedPhase(pastProgram.planId, 1, {
      gradeId: grade12Id, title: "Past P4", state: "open",
    });
    const pastArchivedP5 = await seedPhase(pastProgram.planId, 2, {
      gradeId: grade12Id, title: "Past Old P5", state: "archived",
    });
    await seedPhase(pastProgram.planId, 3, {
      gradeId: grade12Id, title: "Past New P5", state: "open", replacesPhaseId: pastArchivedP5,
    });
    await seedStudent(pastProgram, { name: "Past Student", year: priorAcademicYear });

    const pastArchived = await progress.listHolisticProgress(
      progressFilters(pastProgram.programId, { academicYear: priorAcademicYear, phaseId: pastArchivedP5 }),
      admin,
    );
    expect(pastArchived.rows[0]).toMatchObject({
      phaseId: pastArchivedP5,
      phaseNumber: 5,
      phaseState: "archived",
    });
    const pastOpen = await progress.listHolisticProgress(
      progressFilters(pastProgram.programId, { academicYear: priorAcademicYear, phaseId: pastOpenP4 }),
      admin,
    );
    expect(pastOpen.rows[0]).toMatchObject({
      phaseId: pastOpenP4,
      phaseNumber: 4,
      phaseState: "closed",
    });
  });

  it("treats a replacement_draft id as unknown in assigned, Unassigned, and heatmap, while Archived narrows Unassigned by Grade", async () => {
    const program = await seedProgram("DraftUnknown");
    const g11P1 = await seedPhase(program.planId, 1, { gradeId: grade11Id, title: "G11 P1" });
    const g12OldP4 = await seedPhase(program.planId, 2, { gradeId: grade12Id, title: "G12 Old P4" });
    await openPhase(program.programId, g11P1);
    const oldP4Rev = await openPhase(program.programId, g12OldP4);

    // Need at least one active Mentee at the School so the School enters `holistic_mentee_schools`.
    await seedStudent(program, { name: "Assigned G12", gradeId: grade12Id, mapped: true });
    const unassignedG12 = await seedStudent(program, { name: "Unassigned G12", gradeId: grade12Id, mapped: false });
    await seedStudent(program, { name: "Unassigned G11", gradeId: grade11Id, mapped: false });

    const replaced = await prepareReplacement(program.programId, g12OldP4, oldP4Rev, "G12 Live P4");
    const liveRev = await goLiveReplacement(program.programId, replaced.draftId, replaced.draftRevision, g12OldP4);
    const waitingDraft = await prepareReplacement(program.programId, replaced.draftId, liveRev, "G12 Waiting Draft");

    const unknownPhaseId = 999_999_999;

    // Assigned list: draft id matches unknown id (empty rows, zero counts).
    const assignedDraft = await progress.listHolisticProgress(
      progressFilters(program.programId, { phaseId: waitingDraft.draftId }),
      admin,
    );
    const assignedUnknown = await progress.listHolisticProgress(
      progressFilters(program.programId, { phaseId: unknownPhaseId }),
      admin,
    );
    expect(assignedDraft.rows).toEqual([]);
    expect(assignedDraft.counts).toEqual({ total: 0, pending: 0, completed: 0, skipped: 0, noActivePhase: 0 });
    expect(assignedDraft).toEqual(assignedUnknown);

    // Unassigned list: draft id matches unknown id; Archived id keeps the Grade-only check.
    const unassignedDraft = await progress.listHolisticProgress(
      progressFilters(program.programId, { progress: "unassigned", phaseId: waitingDraft.draftId }),
      admin,
    );
    const unassignedUnknown = await progress.listHolisticProgress(
      progressFilters(program.programId, { progress: "unassigned", phaseId: unknownPhaseId }),
      admin,
    );
    expect(unassignedDraft.rows).toEqual([]);
    expect(unassignedDraft.counts.total).toBe(0);
    expect(unassignedDraft).toEqual(unassignedUnknown);

    const unassignedArchived = await progress.listHolisticProgress(
      progressFilters(program.programId, { progress: "unassigned", phaseId: g12OldP4 }),
      admin,
    );
    expect(unassignedArchived.rows).toEqual([
      expect.objectContaining({
        progress: "unassigned",
        studentId: unassignedG12,
        grade: 12,
        activePhaseId: replaced.draftId,
      }),
    ]);

    // Heatmap: draft id returns null just like an unknown id.
    expect(await heatmapMod.getHolisticChallengeCategoryHeatmap(
      { programIds: [program.programId], allPrograms: false, academicYear, grade: 12, phaseId: waitingDraft.draftId },
      admin,
    )).toBeNull();
    expect(await heatmapMod.getHolisticChallengeCategoryHeatmap(
      { programIds: [program.programId], allPrograms: false, academicYear, grade: 12, phaseId: unknownPhaseId },
      admin,
    )).toBeNull();
  });

  it("replays Skipped and Pending across all four timelines (before open, while Active, after replace, and during an undone replace)", async () => {
    // Timelines (a), (b), (c): replacement stays live.
    const liveProgram = await seedProgram("ReplayLive");
    const p4 = await seedPhase(liveProgram.planId, 1, { gradeId: grade12Id, title: "P4" });
    const oldP5 = await seedPhase(liveProgram.planId, 2, { gradeId: grade12Id, title: "Old P5" });

    await openPhase(liveProgram.programId, p4);
    await setTransitionTime(p4, "open", "2026-07-01 10:00:00");

    const oldP5Rev = await openPhase(liveProgram.programId, oldP5);
    await setTransitionTime(oldP5, "open", "2026-07-02 10:00:00");

    const draftP5 = await prepareReplacement(liveProgram.programId, oldP5, oldP5Rev, "New P5");
    await goLiveReplacement(liveProgram.programId, draftP5.draftId, draftP5.draftRevision, oldP5);
    await setTransitionTime(oldP5, "archived", "2026-07-03 10:00:00");
    await setTransitionTime(draftP5.draftId, "open", "2026-07-03 10:00:00");

    // (a) Mapped before old P5 opened; (b) while old P5 was Active; (c) after replacement.
    const studentA = await seedStudent(liveProgram, {
      name: "A Before Old Open",
      startedAt: "2026-07-01 12:00:00",
    });
    const studentB = await seedStudent(liveProgram, {
      name: "B While Old Active",
      startedAt: "2026-07-02 12:00:00",
    });
    const studentC = await seedStudent(liveProgram, {
      name: "C After Replace",
      startedAt: "2026-07-03 12:00:00",
    });

    const expectSqlAndJsProgressMatch = async (
      program: ProgramFixture,
      phaseId: number,
      expectedByStudent: Record<number, "pending" | "skipped">,
      { teacherVisible }: { teacherVisible: boolean },
    ) => {
      const result = await progress.listHolisticProgress(
        progressFilters(program.programId, { phaseId }),
        admin,
      );
      expect(Object.fromEntries(result.rows.map((row) => [row.studentId, row.progress]))).toEqual(
        expectedByStudent,
      );
      for (const [studentIdKey, expectedProgress] of Object.entries(expectedByStudent)) {
        const studentId = Number(studentIdKey);
        const adminDetail = await studentPhaseMod.getHolisticStudentPhase({
          studentId,
          phaseId,
          schoolId: program.schoolId,
          programId: program.programId,
          academicYear,
          role: "admin",
          canEdit: false,
        });
        expect(adminDetail?.selectedPhase).toMatchObject({ locked: false, progress: expectedProgress });

        const teacherDetail = await studentPhaseMod.getHolisticStudentPhase({
          studentId,
          phaseId,
          schoolId: program.schoolId,
          programId: program.programId,
          academicYear,
          actorUserId: mentorId,
          role: "teacher",
          canEdit: true,
        });
        if (teacherVisible) {
          expect(teacherDetail?.selectedPhase).toMatchObject({ locked: false, progress: expectedProgress });
        } else {
          expect(teacherDetail).toBeNull();
        }
      }
    };

    await expectSqlAndJsProgressMatch(liveProgram, p4, {
      [studentA]: "pending",
      [studentB]: "skipped",
      [studentC]: "skipped",
    }, { teacherVisible: true });
    await expectSqlAndJsProgressMatch(liveProgram, oldP5, {
      [studentA]: "pending",
      [studentB]: "pending",
      [studentC]: "skipped",
    }, { teacherVisible: false });
    await expectSqlAndJsProgressMatch(liveProgram, draftP5.draftId, {
      [studentA]: "pending",
      [studentB]: "pending",
      [studentC]: "pending",
    }, { teacherVisible: true });

    // Timeline (d): mapped while a replacement was live that was later undone.
    const undoProgram = await seedProgram("ReplayUndone");
    const uP4 = await seedPhase(undoProgram.planId, 1, { gradeId: grade12Id, title: "P4" });
    const uOldP5 = await seedPhase(undoProgram.planId, 2, { gradeId: grade12Id, title: "Old P5" });

    await openPhase(undoProgram.programId, uP4);
    await setTransitionTime(uP4, "open", "2026-07-01 10:00:00");

    const uOldP5Rev = await openPhase(undoProgram.programId, uOldP5);
    await setTransitionTime(uOldP5, "open", "2026-07-02 10:00:00");

    const uDraftP5 = await prepareReplacement(undoProgram.programId, uOldP5, uOldP5Rev, "Undone P5");
    const uLiveRev = await goLiveReplacement(undoProgram.programId, uDraftP5.draftId, uDraftP5.draftRevision, uOldP5);
    await setTransitionTime(uOldP5, "archived", "2026-07-03 10:00:00");
    await setTransitionTime(uDraftP5.draftId, "open", "2026-07-03 10:00:00");

    const undone = await plans.undoHolisticPhaseReplacement({
      programId: undoProgram.programId,
      phaseId: uDraftP5.draftId,
      expectedRevision: uLiveRev,
      confirmed: true,
      actorEmail: ADMIN_EMAIL,
    });
    expect(undone).toMatchObject({ ok: true });
    await setTransitionTime(uDraftP5.draftId, "replacement_draft", "2026-07-04 10:00:00");
    await setTransitionTime(uOldP5, "open", "2026-07-04 10:00:00");

    const studentD = await seedStudent(undoProgram, {
      name: "D During Undone Replace",
      startedAt: "2026-07-03 12:00:00",
    });

    // Phase before the replaced position stays Skipped; restored Phase 5 stays Pending (and Active).
    await expectSqlAndJsProgressMatch(undoProgram, uP4, { [studentD]: "skipped" }, { teacherVisible: true });
    await expectSqlAndJsProgressMatch(undoProgram, uOldP5, { [studentD]: "pending" }, { teacherVisible: true });
    const restoredDefault = await progress.listHolisticProgress(progressFilters(undoProgram.programId), admin);
    expect(restoredDefault.rows).toEqual([
      expect.objectContaining({
        studentId: studentD,
        phaseId: uOldP5,
        phaseNumber: 5,
        phaseState: "active",
        progress: "pending",
      }),
    ]);

    // Review M1: chained replacement timeline (B -> C -> D, waiting draft E, interleaved Grade 11 Phase).
    const chainProgram = await seedProgram("ReplayChained");
    const cP4 = await seedPhase(chainProgram.planId, 1, { gradeId: grade12Id, title: "P4" });
    const cPhaseB = await seedPhase(chainProgram.planId, 2, { gradeId: grade12Id, title: "Phase 5 B" });
    const cG11Mid = await seedPhase(chainProgram.planId, 3, { gradeId: grade11Id, title: "G11 Interleaved" });

    await openPhase(chainProgram.programId, cP4);
    await setTransitionTime(cP4, "open", "2026-07-01 10:00:00");
    const bRev = await openPhase(chainProgram.programId, cPhaseB);
    await setTransitionTime(cPhaseB, "open", "2026-07-02 10:00:00");

    // Grade 11 Phase opened in between must not affect Grade 12 replay.
    await openPhase(chainProgram.programId, cG11Mid);
    await setTransitionTime(cG11Mid, "open", "2026-07-04 10:00:00");

    const draftC = await prepareReplacement(chainProgram.programId, cPhaseB, bRev, "Phase 5 C");
    const cRev = await goLiveReplacement(chainProgram.programId, draftC.draftId, draftC.draftRevision, cPhaseB);
    await setTransitionTime(cPhaseB, "archived", "2026-07-05 10:00:00");
    await setTransitionTime(draftC.draftId, "open", "2026-07-05 10:00:00");

    const draftD = await prepareReplacement(chainProgram.programId, draftC.draftId, cRev, "Phase 5 D");
    const dRev = await goLiveReplacement(chainProgram.programId, draftD.draftId, draftD.draftRevision, draftC.draftId);
    await setTransitionTime(draftC.draftId, "archived", "2026-07-07 10:00:00");
    await setTransitionTime(draftD.draftId, "open", "2026-07-07 10:00:00");

    // Never-live draft waiting on D must not shift replay.
    await prepareReplacement(chainProgram.programId, draftD.draftId, dRev, "Phase 5 E Draft");

    const mB = await seedStudent(chainProgram, { name: "M Mapped While B Live", startedAt: "2026-07-03 12:00:00" });
    const mC = await seedStudent(chainProgram, { name: "M Mapped While C Live", startedAt: "2026-07-06 12:00:00" });
    const mD = await seedStudent(chainProgram, { name: "M Mapped While D Live", startedAt: "2026-07-08 12:00:00" });

    await expectSqlAndJsProgressMatch(chainProgram, cP4, {
      [mB]: "skipped",
      [mC]: "skipped",
      [mD]: "skipped",
    }, { teacherVisible: true });
    await expectSqlAndJsProgressMatch(chainProgram, cPhaseB, {
      [mB]: "pending",
      [mC]: "skipped",
      [mD]: "skipped",
    }, { teacherVisible: false });
    await expectSqlAndJsProgressMatch(chainProgram, draftC.draftId, {
      [mB]: "pending",
      [mC]: "pending",
      [mD]: "skipped",
    }, { teacherVisible: false });
    await expectSqlAndJsProgressMatch(chainProgram, draftD.draftId, {
      [mB]: "pending",
      [mC]: "pending",
      [mD]: "pending",
    }, { teacherVisible: true });
  });

  it("excludes Archived Notes from heatmap All Phases (single and All Programs) and includes them when Archived is picked", async () => {
    const programA = await seedProgram("HeatmapA");
    const g12P4A = await seedPhase(programA.planId, 1, { gradeId: grade12Id, title: "A P4" });
    const g12OldP5A = await seedPhase(programA.planId, 2, { gradeId: grade12Id, title: "A Old P5" });
    await openPhase(programA.programId, g12P4A);
    const oldP5ARev = await openPhase(programA.programId, g12OldP5A);

    const a1 = await seedStudent(programA, { name: "A1 P4 and Old P5" });
    const a2 = await seedStudent(programA, { name: "A2 Old P5 Only" });
    const a3 = await seedStudent(programA, { name: "A3 New P5 Only" });
    await seedNotes(a1, g12P4A, "submitted", ["academic.subject_concept", "non_academic.time_management"]);
    await seedNotes(a1, g12OldP5A, "submitted", ["academic.exam_related", "non_academic.financial"]);
    await seedNotes(a2, g12OldP5A, "submitted", ["academic.other", "non_academic.wellness"]);

    const draftP5A = await prepareReplacement(programA.programId, g12OldP5A, oldP5ARev, "A New P5");
    await goLiveReplacement(programA.programId, draftP5A.draftId, draftP5A.draftRevision, g12OldP5A);
    await seedNotes(a3, draftP5A.draftId, "submitted", ["academic.test_preparation", "non_academic.adjustment"]);

    const programB = await seedProgram("HeatmapB");
    const g12OldP4B = await seedPhase(programB.planId, 1, { gradeId: grade12Id, title: "B Old P4" });
    const oldP4BRev = await openPhase(programB.programId, g12OldP4B);
    const b1 = await seedStudent(programB, { name: "B1 Old P4 Only" });
    const b2 = await seedStudent(programB, { name: "B2 New P4 Only" });
    await seedNotes(b1, g12OldP4B, "submitted", ["academic.backlogs_workload", "non_academic.emotional_social"]);

    const draftP4B = await prepareReplacement(programB.programId, g12OldP4B, oldP4BRev, "B New P4");
    await goLiveReplacement(programB.programId, draftP4B.draftId, draftP4B.draftRevision, g12OldP4B);
    await seedNotes(b2, draftP4B.draftId, "submitted", ["academic.subject_concept", "non_academic.career_uncertainty"]);

    // Single Program, All Phases: only in-sequence Notes (A1 from P4, A3 from New P5).
    const allPhasesA = await heatmapMod.getHolisticChallengeCategoryHeatmap(
      { programIds: [programA.programId], allPrograms: false, academicYear, grade: 12, phaseId: null },
      admin,
    );
    expect(allPhasesA?.total.studentCount).toBe(2);
    expect(allPhasesA?.total.counts).toMatchObject({
      "academic.subject_concept": 1,
      "academic.test_preparation": 1,
      "academic.exam_related": 0,
      "academic.other": 0,
      "non_academic.time_management": 1,
      "non_academic.adjustment": 1,
      "non_academic.financial": 0,
      "non_academic.wellness": 0,
    });

    // Single Program, Archived Phase picked: returns Archived Phase's Notes (A1 and A2).
    const archivedA = await heatmapMod.getHolisticChallengeCategoryHeatmap(
      { programIds: [programA.programId], allPrograms: false, academicYear, grade: 12, phaseId: g12OldP5A },
      admin,
    );
    expect(archivedA?.phaseId).toBe(g12OldP5A);
    expect(archivedA?.total.studentCount).toBe(2);
    expect(archivedA?.total.counts).toMatchObject({
      "academic.exam_related": 1,
      "academic.other": 1,
      "academic.subject_concept": 0,
      "academic.test_preparation": 0,
      "non_academic.financial": 1,
      "non_academic.wellness": 1,
      "non_academic.time_management": 0,
      "non_academic.adjustment": 0,
    });

    // All Programs (All Phases): excludes Archived Notes in both Program A and Program B.
    const allPrograms = await heatmapMod.getHolisticChallengeCategoryHeatmap(
      {
        programIds: [programA.programId, programB.programId],
        allPrograms: true,
        academicYear,
        grade: 12,
        phaseId: null,
      },
      admin,
    );
    expect(allPrograms?.phases).toEqual([]);
    expect(allPrograms?.defaultPhaseId).toBeNull();
    expect(allPrograms?.total.studentCount).toBe(3);
    expect(allPrograms?.total.counts).toMatchObject({
      "academic.subject_concept": 2,
      "academic.test_preparation": 1,
      "academic.exam_related": 0,
      "academic.other": 0,
      "academic.backlogs_workload": 0,
      "non_academic.time_management": 1,
      "non_academic.adjustment": 1,
      "non_academic.career_uncertainty": 1,
      "non_academic.financial": 0,
      "non_academic.wellness": 0,
      "non_academic.emotional_social": 0,
    });
  });

  // Review M3: Skipped/Pending must use the Student's first Mapping across the whole Program and year,
  // before School scope or School filter, matching `getHolisticStudentPhase`.
  it("keeps Archived Phase Pending after a cross-School transfer when filtered or scoped to the new School", async () => {
    const program = await seedProgram("TransferSchoolX");
    const schoolY = await addSchoolToProgram(program.programId, "TransferSchoolY");
    const p4 = await seedPhase(program.planId, 1, { gradeId: grade12Id, title: "P4" });
    const oldP5 = await seedPhase(program.planId, 2, { gradeId: grade12Id, title: "Old P5" });

    await openPhase(program.programId, p4);
    await setTransitionTime(p4, "open", "2026-07-01 10:00:00");
    const oldP5Rev = await openPhase(program.programId, oldP5);
    await setTransitionTime(oldP5, "open", "2026-07-02 10:00:00");

    const draftP5 = await prepareReplacement(program.programId, oldP5, oldP5Rev, "New P5");
    await goLiveReplacement(program.programId, draftP5.draftId, draftP5.draftRevision, oldP5);
    await setTransitionTime(oldP5, "archived", "2026-07-05 10:00:00");
    await setTransitionTime(draftP5.draftId, "open", "2026-07-05 10:00:00");

    // Student currently enrolled and actively mapped at School Y after the replacement,
    // with an ended earlier Mapping at School X while Old P5 was Active.
    const transferredId = await seedStudent(program, {
      name: "Transferred Mentee",
      school: schoolY,
      mapped: false,
    });
    await seedMapping(transferredId, program.schoolId, program.programId, "2026-07-03 12:00:00", "2026-07-06 10:00:00");
    await seedMapping(transferredId, schoolY.schoolId, program.programId, "2026-07-06 12:00:00", null);

    const pmSchoolY: UserPermission = {
      email: `issue614-pm-y-${suffix}@example.test`,
      level: 1,
      role: "program_manager",
      school_codes: [schoolY.schoolCode],
      program_ids: [program.programId],
    };

    const studentPage = await studentPhaseMod.getHolisticStudentPhase({
      studentId: transferredId,
      phaseId: oldP5,
      schoolId: schoolY.schoolId,
      programId: program.programId,
      academicYear,
      role: "admin",
      canEdit: false,
    });
    expect(studentPage?.selectedPhase).toMatchObject({ locked: false, archived: true, progress: "pending" });

    const adminFilteredY = await progress.listHolisticProgress(
      progressFilters(program.programId, { phaseId: oldP5, schoolCode: schoolY.schoolCode }),
      admin,
    );
    expect(adminFilteredY.rows).toEqual([
      expect.objectContaining({
        studentId: transferredId,
        schoolCode: schoolY.schoolCode,
        phaseId: oldP5,
        phaseState: "archived",
        progress: "pending",
      }),
    ]);

    const pmScopedY = await progress.listHolisticProgress(
      progressFilters(program.programId, { phaseId: oldP5 }),
      pmSchoolY,
    );
    expect(pmScopedY.rows).toEqual([
      expect.objectContaining({
        studentId: transferredId,
        schoolCode: schoolY.schoolCode,
        phaseId: oldP5,
        phaseState: "archived",
        progress: "pending",
      }),
    ]);
  });

  // Review M2: School-code scoped Program Manager reads Archived Phase in Students & Progress (and CSV)
  // and in the Challenge Category Heatmap (picked Archived Phase and All Phases).
  it("scopes Archived Phase rows, CSV, and heatmap counts to a Program Manager's Schools", async () => {
    const program = await seedProgram("ScopedSchoolA");
    const schoolB = await addSchoolToProgram(program.programId, "ScopedSchoolB");
    const p4 = await seedPhase(program.planId, 1, { gradeId: grade12Id, title: "P4" });
    const oldP5 = await seedPhase(program.planId, 2, { gradeId: grade12Id, title: "Old P5" });

    await openPhase(program.programId, p4);
    await setTransitionTime(p4, "open", "2026-07-01 10:00:00");
    const oldP5Rev = await openPhase(program.programId, oldP5);
    await setTransitionTime(oldP5, "open", "2026-07-02 10:00:00");

    // In-scope School A: aDone mapped while Old P5 was Active; aPost mapped after Replace.
    const aDone = await seedStudent(program, { name: "A Done", startedAt: "2026-07-02 12:00:00" });
    await seedNotes(aDone, p4, "submitted", ["academic.subject_concept", "non_academic.time_management"]);
    await seedNotes(aDone, oldP5, "submitted", ["academic.exam_related", "non_academic.financial"]);

    // Out-of-scope School B: bDone has Notes in P4, Old P5, and New P5.
    const bDone = await seedStudent(program, {
      name: "B Done",
      school: schoolB,
      startedAt: "2026-07-02 12:00:00",
    });
    await seedNotes(bDone, p4, "submitted", ["academic.backlogs_workload", "non_academic.wellness"]);
    await seedNotes(bDone, oldP5, "submitted", ["academic.other", "non_academic.emotional_social"]);

    const draftP5 = await prepareReplacement(program.programId, oldP5, oldP5Rev, "New P5");
    await goLiveReplacement(program.programId, draftP5.draftId, draftP5.draftRevision, oldP5);
    await setTransitionTime(oldP5, "archived", "2026-07-03 10:00:00");
    await setTransitionTime(draftP5.draftId, "open", "2026-07-03 10:00:00");

    const aPost = await seedStudent(program, { name: "A Post Replace", startedAt: "2026-07-04 12:00:00" });
    await seedNotes(aPost, draftP5.draftId, "submitted", ["academic.test_preparation", "non_academic.adjustment"]);
    await seedNotes(bDone, draftP5.draftId, "submitted", ["academic.other", "non_academic.career_uncertainty"]);

    const pmSchoolA: UserPermission = {
      email: `issue614-pm-a-${suffix}@example.test`,
      level: 1,
      role: "program_manager",
      school_codes: [program.schoolCode],
      program_ids: [program.programId],
    };

    // Students & Progress (Archived Phase): restricted to School A, availability archived, CSV labelled.
    const pmProgress = await progress.listHolisticProgress(
      progressFilters(program.programId, { phaseId: oldP5 }),
      pmSchoolA,
    );
    expect(pmProgress.counts).toEqual({ total: 2, pending: 0, completed: 1, skipped: 1, noActivePhase: 0 });
    expect(pmProgress.rows.map((row) =>
      row.progress === "unassigned"
        ? null
        : {
            studentId: row.studentId,
            schoolCode: row.schoolCode,
            phaseId: row.phaseId,
            phaseState: row.phaseState,
            progress: row.progress,
          },
    )).toEqual([
      { studentId: aDone, schoolCode: program.schoolCode, phaseId: oldP5, phaseState: "archived", progress: "completed" },
      { studentId: aPost, schoolCode: program.schoolCode, phaseId: oldP5, phaseState: "archived", progress: "skipped" },
    ]);

    const pmCsv = progress.formatHolisticProgressCsv(academicYear, program.programId, pmProgress.rows);
    expect(pmCsv).toContain(",Phase 5 (archived),Old P5,archived,completed,");
    expect(pmCsv).toContain(",Phase 5 (archived),Old P5,archived,skipped,");
    expect(pmCsv).not.toContain(schoolB.schoolCode);
    expect(pmCsv).not.toContain("B Done");

    // Heatmap (picked Archived Phase): only School A's Archived Notes.
    const pmHeatmapArchived = await heatmapMod.getHolisticChallengeCategoryHeatmap(
      { programIds: [program.programId], allPrograms: false, academicYear, grade: 12, phaseId: oldP5 },
      pmSchoolA,
    );
    expect(pmHeatmapArchived?.schools.map(({ id, studentCount }) => ({ id, studentCount }))).toEqual([
      { id: program.schoolId, studentCount: 1 },
    ]);
    expect(pmHeatmapArchived?.total).toMatchObject({
      studentCount: 1,
      counts: {
        "academic.exam_related": 1,
        "non_academic.financial": 1,
        "academic.other": 0,
        "non_academic.emotional_social": 0,
      },
    });

    // Heatmap ("All Phases"): only School A's in-sequence Notes (P4 + New P5), no Archived or School B Notes.
    const pmHeatmapAll = await heatmapMod.getHolisticChallengeCategoryHeatmap(
      { programIds: [program.programId], allPrograms: false, academicYear, grade: 12, phaseId: null },
      pmSchoolA,
    );
    expect(pmHeatmapAll?.schools.map(({ id, studentCount }) => ({ id, studentCount }))).toEqual([
      { id: program.schoolId, studentCount: 2 },
    ]);
    expect(pmHeatmapAll?.total).toMatchObject({
      studentCount: 2,
      counts: {
        "academic.subject_concept": 1,
        "academic.test_preparation": 1,
        "non_academic.time_management": 1,
        "non_academic.adjustment": 1,
        "academic.exam_related": 0,
        "non_academic.financial": 0,
        "academic.backlogs_workload": 0,
        "academic.other": 0,
        "non_academic.wellness": 0,
        "non_academic.career_uncertainty": 0,
      },
    });
  });
});
