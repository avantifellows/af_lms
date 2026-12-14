import { describe, expect, it } from "vitest";

import { PROGRAM_IDS } from "./constants";
import {
  buildHolisticProfileSourceEvidence,
  buildHolisticProfileSourceQuery,
  runHolisticReleasePreflight,
} from "./holistic-release";
import {
  applyHolisticDbServiceSchema,
  HOLISTIC_FIXTURE_MANIFEST,
  seedHolisticFixtures,
} from "./holistic-fixtures";

describe("Holistic release preflight", () => {
  it("builds the approved Form query without exposing the Form registry", () => {
    const sourceQuery = buildHolisticProfileSourceQuery("avantifellows", "assessments");

    expect(sourceQuery.query).toContain("`avantifellows.assessments.all_responses_form_level`");
    expect(sourceQuery.params).toEqual({
      form0: "6a44a83d1184e717b920c499",
      session0: "EnableStudents_6a44a83d1184e717b920c499",
      form1: "6a4deca8e030ebe34669fb0f",
      session1: "EnableStudents_6a4deca8e030ebe34669fb0f",
      form2: "6a76d43e24402e7cb501f34f",
      session2: "EMRSStudents_6a76d43e24402e7cb501f34f",
      form3: "6a8843143834e2f94dd88f5d",
      session3: "MaharashtraStudents_6a8843143834e2f94dd88f5d",
    });
    expect(() => buildHolisticProfileSourceQuery("bad.project", "assessments"))
      .toThrow("Invalid BigQuery project or dataset");
  });

  it("blocks unsafe identity and form evidence without writing while Profile gaps remain non-blocking", async () => {
    const calls: string[] = [];
    const db = async (sql: string) => {
      calls.push(sql);
      if (sql.includes("preflight_profile_tables")) return [{ profile_tables_ready: true }];
      if (sql.includes("preflight_program_schools")) return [{ school_id: 10 }];
      if (sql.includes("preflight_roster")) {
        return [
          { student_id: 101, user_id: "1001", grade: 11, has_profile: true },
          { student_id: 102, user_id: "1002", grade: 12, has_profile: false },
        ];
      }
      if (sql.includes("preflight_actors")) {
        return [
          { actor_class: "teacher", actor_count: 1 },
          { actor_class: "holistic_admin", actor_count: 1 },
          { actor_class: "global_admin", actor_count: 1 },
        ];
      }
      if (sql.includes("preflight_identity")) {
        return [
          { source_user_id: "1001", student_id: 101, eligible: true },
          { source_user_id: "1002", student_id: 102, eligible: true },
          { source_user_id: "duplicate", student_id: 201, eligible: true },
          { source_user_id: "duplicate", student_id: 202, eligible: true },
          {
            source_user_id: "other-program",
            student_id: 301,
            eligible: false,
            eligible_in_other_program: true,
          },
        ];
      }
      if (sql.includes("preflight_historical")) {
        return [{ safe_candidates: 42, excluded_rows: 11 }];
      }
      throw new Error(`Unexpected query: ${sql}`);
    };

    const questionSetTitles = [
      ...Array(3).fill("Set 1"),
      ...Array(6).fill("Set 2"),
      ...Array(7).fill("Set 3"),
      ...Array(8).fill("Set 4"),
      ...Array(10).fill("Set 5"),
    ];
    const questions = Array.from({ length: 34 }, (_, index) => ({
      questionId: `q${index + 1}`,
      position: index,
      questionSetTitle: questionSetTitles[index],
    }));
    const result = await runHolisticReleasePreflight({
      db,
      academicYear: "2026-2027",
      programId: 1,
      profileSource: {
        forms: [
          {
            grade: 11,
            formId: "6a44a83d1184e717b920c499",
            sessionId: "EnableStudents_6a44a83d1184e717b920c499",
            questions,
          },
          {
            grade: 12,
            formId: "6a4deca8e030ebe34669fb0f",
            sessionId: "EnableStudents_6a4deca8e030ebe34669fb0f",
            questions: questions.slice(0, 33),
          },
        ],
        sourceUserIds: ["1001", "1002", "missing", "duplicate", "other-program"],
      },
    });

    expect(result.ok).toBe(false);
    expect(result.blockers).toEqual([
      "Approved Grade 12 Profile Form 6a4deca8e030ebe34669fb0f structure is invalid",
      "Approved Grade 11 Profile Form 6a76d43e24402e7cb501f34f structure is invalid",
      "Approved Grade 11 Profile Form 6a8843143834e2f94dd88f5d structure is invalid",
      "1 BigQuery User identity is missing from LMS",
      "1 BigQuery User identity is ambiguous in LMS",
    ]);
    expect(result.counts).toMatchObject({
      programSchools: 1,
      eligibleStudents: 2,
      grade11Students: 1,
      grade12Students: 1,
      eligibleTeachers: 1,
      holisticAdmins: 1,
      globalAdmins: 1,
      incompleteProfiles: 1,
      historicalCandidates: 42,
      excludedHistoricalRows: 11,
    });
    expect(result.warnings).toEqual(["1 eligible Student has no successful Active-configuration Profile"]);
    expect(calls.every((sql) => /^\s*(?:\/\*[\s\S]*?\*\/\s*)?(?:WITH\b|SELECT\b)/i.test(sql))).toBe(true);
    expect(calls.every((sql) => !/\b(?:insert|update|delete|alter|drop|create)\b/i.test(sql))).toBe(true);
    expect(calls.find((sql) => sql.includes("preflight_historical"))).toContain("COUNT(DISTINCT student.id)");
  });

  it("checks the supplied EMRS historical cohort against Program 78", async () => {
    let historicalParams: unknown[] | undefined;
    const db = async (sql: string, params?: unknown[]) => {
      if (sql.includes("preflight_profile_tables")) {
        return [{ profile_tables_ready: false }];
      }
      if (sql.includes("preflight_historical")) {
        historicalParams = params;
        return [{ safe_candidates: 1, excluded_rows: 0 }];
      }
      return [];
    };

    await runHolisticReleasePreflight({
      db,
      academicYear: "2026-2027",
      programId: PROGRAM_IDS.EMRS_COE,
      profileSource: {
        forms: [],
        sourceUserIds: [],
        historicalBusinessStudentIds: ["EMRS-1"],
      },
    });

    expect(historicalParams).toEqual([
      ["EMRS-1"],
      PROGRAM_IDS.EMRS_COE,
      "2026-2027",
    ]);
  });

  it("runs before the Profile migrations exist", async () => {
    let rosterQuery = "";
    const db = async (sql: string) => {
      if (sql.includes("preflight_profile_tables")) return [{ profile_tables_ready: false }];
      if (sql.includes("preflight_roster")) {
        rosterQuery = sql;
        return [{ student_id: 101, user_id: "1001", grade: 11, has_profile: false }];
      }
      if (sql.includes("preflight_historical")) {
        return [{ safe_candidates: 0, excluded_rows: 0 }];
      }
      return [];
    };

    const result = await runHolisticReleasePreflight({
      db,
      academicYear: "2026-2027",
      programId: 1,
      profileSource: { forms: [], sourceUserIds: [] },
    });

    expect(result.counts.incompleteProfiles).toBe(1);
    expect(result.warnings).toEqual([
      "1 eligible Student has no successful Active-configuration Profile",
    ]);
    expect(rosterQuery).toContain("FALSE AS has_profile");
    expect(rosterQuery).not.toContain("holistic_mentorship_profile_journeys");
  });

  it("uses db-service migrations and declares the complete synthetic local fixture", () => {
    const calls: Array<{ command: string; args: string[]; cwd: string }> = [];
    applyHolisticDbServiceSchema({
      dbServicePath: "/work/db-service",
      databaseUrl: "ecto://postgres:postgres@localhost/af_lms_test",
      run(command, args, options) {
        calls.push({ command, args, cwd: options.cwd });
      },
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      command: "mix",
      args: ["run", "--no-start", "-e", expect.stringContaining("Ecto.Migrator.up")],
      cwd: "/work/db-service",
    });
    expect(HOLISTIC_FIXTURE_MANIFEST).toEqual({
      academicYear: "2026-2027",
      grades: [11, 12],
      actorClasses: [
        "teacher",
        "former_mentor",
        "holistic_mentorship_admin",
        "admin",
        "program_manager",
        "program_admin",
        "read_only",
        "pmu_manager",
        "pmu_govt_school_user",
        "blended_mentor",
        "blended_admin",
        "blended_admin_read_only",
        "alumni_manager",
        "comms",
      ],
      states: ["locked", "open", "active", "skipped", "pending", "completed"],
      content: ["mapping", "profile", "historical_notes", "draft_notes", "submitted_notes"],
      syntheticOnly: true,
    });
  });

  it("normalizes only approved BigQuery Form and Session rows", () => {
    const rows = [
      {
        user_id: "1002",
        test_id: "6a4deca8e030ebe34669fb0f",
        session_id: "EnableStudents_6a4deca8e030ebe34669fb0f",
        question_id: "g12-q1",
        question_position_index: 1,
        question_set_title: "Background",
      },
      {
        user_id: "1001",
        test_id: "6a44a83d1184e717b920c499",
        session_id: "EnableStudents_6a44a83d1184e717b920c499",
        question_id: "g11-q1",
        question_position_index: 1,
        question_set_title: "Background",
      },
      {
        user_id: "excluded",
        test_id: "6a4f2714271be5caf8cf4ccd",
        session_id: "excluded-baseline",
        question_id: "q1",
        question_position_index: 1,
        question_set_title: "Excluded",
      },
    ];

    expect(buildHolisticProfileSourceEvidence(rows, ["H-1"])).toEqual({
      sourceUserIds: ["1001", "1002"],
      historicalBusinessStudentIds: ["H-1"],
      forms: [
        {
          grade: 11,
          formId: "6a44a83d1184e717b920c499",
          sessionId: "EnableStudents_6a44a83d1184e717b920c499",
          questions: [{ questionId: "g11-q1", position: 1, questionSetTitle: "Background" }],
        },
        {
          grade: 12,
          formId: "6a4deca8e030ebe34669fb0f",
          sessionId: "EnableStudents_6a4deca8e030ebe34669fb0f",
          questions: [{ questionId: "g12-q1", position: 1, questionSetTitle: "Background" }],
        },
        { grade: 11, formId: "6a76d43e24402e7cb501f34f", sessionId: "EMRSStudents_6a76d43e24402e7cb501f34f", questions: [] },
        { grade: 11, formId: "6a8843143834e2f94dd88f5d", sessionId: "MaharashtraStudents_6a8843143834e2f94dd88f5d", questions: [] },
      ],
    });
  });

  it("seeds deterministic fixture coverage without exposing fixture content in its report", async () => {
    let actorId = 500;
    let fixtureScopeQuery = "";
    let fixtureStudentsQuery = "";
    const query = async (sql: string) => {
      if (sql.includes("fixture_scope")) {
        fixtureScopeQuery = sql;
        return { rows: [{ centre_id: 9, school_id: 10, school_code: "E2E-P74", grade_11_id: 11, grade_12_id: 12 }] };
      }
      if (sql.includes("fixture_students")) {
        fixtureStudentsQuery = sql;
        return { rows: [
          { student_id: 101, user_id: 1001, grade: 11, batch_group_id: 801 },
          { student_id: 102, user_id: 1002, grade: 11, batch_group_id: 801 },
          { student_id: 103, user_id: 1003, grade: 11, batch_group_id: 801 },
          { student_id: 201, user_id: 2001, grade: 12, batch_group_id: 802 },
          { student_id: 202, user_id: 2002, grade: 12, batch_group_id: 802 },
          { student_id: 203, user_id: 2003, grade: 12, batch_group_id: 802 },
        ] };
      }
      if (sql.includes("fixture_jnv_school")) return { rows: [{ code: "JNV-70705" }] };
      if (sql.includes("fixture_actor")) return { rows: [{ id: actorId++ }] };
      if (sql.includes("fixture_plan")) return { rows: [{ id: 30 }] };
      if (sql.includes("fixture_phases")) {
        return { rows: Array.from({ length: 6 }, (_, index) => ({ id: 40 + index, position: index + 1 })) };
      }
      if (sql.includes("fixture_questions")) {
        return { rows: Array.from({ length: 6 }, (_, index) => ({ id: 60 + index, phase_id: 40 + index })) };
      }
      if (sql.includes("fixture_configuration")) return { rows: [{ id: 70 }] };
      return { rows: [] };
    };

    await expect(seedHolisticFixtures({ query } as never, PROGRAM_IDS.PUNJAB_COE)).resolves.toEqual({
      schoolCode: "E2E-P74",
      programId: PROGRAM_IDS.PUNJAB_COE,
      academicYear: "2026-2027",
      students: 6,
      mappings: 5,
      profiles: 2,
      historicalNotes: 0,
      draftNotes: 1,
      submittedNotes: 2,
      categorizedNotes: 1,
      phases: 6,
    });
    expect(fixtureScopeQuery).not.toContain("school.program_ids");
    expect(fixtureScopeQuery).toContain("FROM centre_students roster_student");
    expect(fixtureStudentsQuery).toContain(
      "WHERE batch_member.user_id = canonical_roster.user_id AND batch.program_id = $3"
    );
    expect(fixtureStudentsQuery).toContain("roster_student.program_id = $3");
    expect(fixtureStudentsQuery).toContain("SELECT batch.id AS batch_group_id");
  });

  it("seeds a Category-bearing submitted Note beside the pre-release one without Categories", async () => {
    const categoryWrites: unknown[][] = [];
    const query = async (sql: string, params: unknown[] = []) => {
      if (sql.includes("fixture_scope")) {
        return { rows: [{ centre_id: 9, school_id: 10, school_code: "E2E-P74", grade_11_id: 11, grade_12_id: 12 }] };
      }
      if (sql.includes("fixture_students")) {
        return { rows: [
          { student_id: 101, user_id: 1001, grade: 11, batch_group_id: 801 },
          { student_id: 102, user_id: 1002, grade: 11, batch_group_id: 801 },
          { student_id: 103, user_id: 1003, grade: 11, batch_group_id: 801 },
          { student_id: 201, user_id: 2001, grade: 12, batch_group_id: 802 },
          { student_id: 202, user_id: 2002, grade: 12, batch_group_id: 802 },
          { student_id: 203, user_id: 2003, grade: 12, batch_group_id: 802 },
        ] };
      }
      if (sql.includes("fixture_jnv_school")) return { rows: [{ code: "JNV-70705" }] };
      if (sql.includes("fixture_actor")) return { rows: [{ id: 500 }] };
      if (sql.includes("fixture_plan")) return { rows: [{ id: 30 }] };
      if (sql.includes("fixture_phases")) {
        return { rows: Array.from({ length: 6 }, (_, index) => ({ id: 40 + index, position: index + 1 })) };
      }
      if (sql.includes("fixture_questions")) {
        return { rows: Array.from({ length: 6 }, (_, index) => ({ id: 60 + index, phase_id: 40 + index })) };
      }
      if (sql.includes("fixture_configuration")) return { rows: [{ id: 70 }] };
      if (sql.includes("holistic_mentorship_post_session_note_challenges")) categoryWrites.push(params);
      return { rows: [] };
    };

    await seedHolisticFixtures({ query } as never, PROGRAM_IDS.PUNJAB_COE);

    // A separate submitted Note for the second Grade 12 Student on Phase 4 (id 43); the
    // first Grade 11 Student's Phase 1 Note stays without Challenge Categories as the pre-release Note.
    expect(categoryWrites).toEqual([
      [202, 43, ["academic.exam_related", "non_academic.time_management"]],
    ]);
  });

  it("seeds both PMU Dev Login actors at a JNV School, pinned to JNV NVS with level 1 and no regions", async () => {
    const actorCalls: { sql: string; params: unknown[] }[] = [];
    let jnvSchoolQuery = "";
    const query = async (sql: string, params: unknown[] = []) => {
      if (sql.includes("fixture_scope")) {
        return { rows: [{ centre_id: 9, school_id: 10, school_code: "E2E-P74", grade_11_id: 11, grade_12_id: 12 }] };
      }
      if (sql.includes("fixture_students")) {
        return { rows: [
          { student_id: 101, user_id: 1001, grade: 11, batch_group_id: 801 },
          { student_id: 102, user_id: 1002, grade: 11, batch_group_id: 801 },
          { student_id: 103, user_id: 1003, grade: 11, batch_group_id: 801 },
          { student_id: 201, user_id: 2001, grade: 12, batch_group_id: 802 },
          { student_id: 202, user_id: 2002, grade: 12, batch_group_id: 802 },
          { student_id: 203, user_id: 2003, grade: 12, batch_group_id: 802 },
        ] };
      }
      if (sql.includes("fixture_jnv_school")) {
        jnvSchoolQuery = sql;
        return { rows: [{ code: "JNV-70705" }] };
      }
      if (sql.includes("fixture_actor")) {
        actorCalls.push({ sql, params });
        return { rows: [{ id: 500 + actorCalls.length }] };
      }
      if (sql.includes("fixture_plan")) return { rows: [{ id: 30 }] };
      if (sql.includes("fixture_phases")) {
        return { rows: Array.from({ length: 6 }, (_, index) => ({ id: 40 + index, position: index + 1 })) };
      }
      if (sql.includes("fixture_questions")) {
        return { rows: Array.from({ length: 6 }, (_, index) => ({ id: 60 + index, phase_id: 40 + index })) };
      }
      if (sql.includes("fixture_configuration")) return { rows: [{ id: 70 }] };
      return { rows: [] };
    };

    await seedHolisticFixtures({ query } as never, PROGRAM_IDS.PUNJAB_COE);

    expect(jnvSchoolQuery).toContain("af_school_category = 'JNV'");
    const pmuCalls = actorCalls.filter(({ params }) => String(params[2]).startsWith("pmu_"));
    expect(pmuCalls.map(({ params }) => ({
      email: params[0],
      role: params[2],
      level: params[3],
      programIds: params[4],
      schoolCode: params[5],
    }))).toEqual([
      { email: "e2e-pmu-manager@test.local", role: "pmu_manager", level: 1, programIds: [64], schoolCode: "JNV-70705" },
      {
        email: "e2e-pmu-govt-school-user@test.local",
        role: "pmu_govt_school_user",
        level: 1,
        programIds: [64],
        schoolCode: "JNV-70705",
      },
    ]);
    // Regions are only derived for program_manager / program_admin rows.
    expect(pmuCalls[0].sql).toContain("WHEN $3 IN ('program_manager', 'program_admin')");

    // The Alumni Manager persona has no Programs and sits at the fixture School.
    const alumniCall = actorCalls.find(({ params }) => params[2] === "alumni_manager");
    expect(alumniCall?.params.slice(0, 6)).toEqual([
      "e2e-dev-alumni-manager@test.local", "alumni manager", "alumni_manager", 1, [], "E2E-P74",
    ]);
  });

  it("seeds the three Blended Learning Dev Login actors with no School scope and no Programs", async () => {
    const blendedCalls: { sql: string; params: unknown[] }[] = [];
    const query = async (sql: string, params: unknown[] = []) => {
      if (sql.includes("fixture_scope")) {
        return { rows: [{ centre_id: 9, school_id: 10, school_code: "E2E-P74", grade_11_id: 11, grade_12_id: 12 }] };
      }
      if (sql.includes("fixture_students")) {
        return { rows: [
          { student_id: 101, user_id: 1001, grade: 11, batch_group_id: 801 },
          { student_id: 102, user_id: 1002, grade: 11, batch_group_id: 801 },
          { student_id: 103, user_id: 1003, grade: 11, batch_group_id: 801 },
          { student_id: 201, user_id: 2001, grade: 12, batch_group_id: 802 },
          { student_id: 202, user_id: 2002, grade: 12, batch_group_id: 802 },
          { student_id: 203, user_id: 2003, grade: 12, batch_group_id: 802 },
        ] };
      }
      if (sql.includes("fixture_jnv_school")) return { rows: [{ code: "JNV-70705" }] };
      if (sql.includes("fixture_blended_actor")) {
        blendedCalls.push({ sql, params });
        return { rows: [{ id: 900 + blendedCalls.length }] };
      }
      if (sql.includes("fixture_actor")) return { rows: [{ id: 500 }] };
      if (sql.includes("fixture_plan")) return { rows: [{ id: 30 }] };
      if (sql.includes("fixture_phases")) {
        return { rows: Array.from({ length: 6 }, (_, index) => ({ id: 40 + index, position: index + 1 })) };
      }
      if (sql.includes("fixture_questions")) {
        return { rows: Array.from({ length: 6 }, (_, index) => ({ id: 60 + index, phase_id: 40 + index })) };
      }
      if (sql.includes("fixture_configuration")) return { rows: [{ id: 70 }] };
      return { rows: [] };
    };

    await seedHolisticFixtures({ query } as never, PROGRAM_IDS.PUNJAB_COE);

    expect(blendedCalls.map(({ params }) => params)).toEqual([
      ["e2e-blended-mentor@test.local", "Blended Mentor", "blended_mentor", false],
      ["e2e-blended-admin@test.local", "Blended Admin", "blended_admin", false],
      ["e2e-blended-admin-read-only@test.local", "Blended Admin Read Only", "blended_admin", true],
      ["e2e-dev-comms@test.local", "Comms", "comms", false],
    ]);
    // Level 1, no Programs, no School codes, no regions.
    expect(blendedCalls[0].sql).toContain("SELECT $1, 1, $3, '{}'::int[], NULL, NULL,");
  });

  it("uses the canonical Centre roster before resolving a selected Program batch", async () => {
    let fixtureStudentsQuery = "";
    const query = async (sql: string) => {
      if (sql.includes("fixture_scope")) {
        return { rows: [{ centre_id: 9, school_id: 10, school_code: "E2E-P74", grade_11_id: 11, grade_12_id: 12 }] };
      }
      if (sql.includes("fixture_students")) {
        fixtureStudentsQuery = sql;

        // A student can have a Program 74 batch while centre_students attributes
        // their active Centre roster to another Program. Only rows attributed to
        // the selected Program may reach the fixture batch lookup.
        return { rows: [
          { student_id: 101, user_id: 1001, grade: 11, batch_group_id: 801 },
          { student_id: 102, user_id: 1002, grade: 11, batch_group_id: 801 },
          { student_id: 103, user_id: 1003, grade: 11, batch_group_id: 801 },
          { student_id: 201, user_id: 2001, grade: 12, batch_group_id: 802 },
          { student_id: 202, user_id: 2002, grade: 12, batch_group_id: 802 },
          { student_id: 203, user_id: 2003, grade: 12, batch_group_id: 802 },
        ] };
      }
      if (sql.includes("fixture_jnv_school")) return { rows: [{ code: "JNV-70705" }] };
      if (sql.includes("fixture_actor")) return { rows: [{ id: 500 }] };
      if (sql.includes("fixture_plan")) return { rows: [{ id: 30 }] };
      if (sql.includes("fixture_phases")) {
        return { rows: Array.from({ length: 6 }, (_, index) => ({ id: 40 + index, position: index + 1 })) };
      }
      if (sql.includes("fixture_questions")) {
        return { rows: Array.from({ length: 6 }, (_, index) => ({ id: 60 + index, phase_id: 40 + index })) };
      }
      if (sql.includes("fixture_configuration")) return { rows: [{ id: 70 }] };
      return { rows: [] };
    };

    await expect(seedHolisticFixtures({ query } as never, PROGRAM_IDS.PUNJAB_COE)).resolves.toMatchObject({
      students: 6,
    });

    expect(fixtureStudentsQuery).toContain("WITH canonical_roster AS (");
    expect(fixtureStudentsQuery).toContain("FROM centre_students roster_student");
    expect(fixtureStudentsQuery).toContain("roster_student.centre_id = $1");
    expect(fixtureStudentsQuery).toContain("roster_student.program_id = $3");
    expect(fixtureStudentsQuery).toContain("roster_student.academic_year = $2");
    expect(fixtureStudentsQuery).toContain("roster_student.grade IN (11, 12)");
    expect(fixtureStudentsQuery).toContain(
      "WHERE batch_member.user_id = canonical_roster.user_id AND batch.program_id = $3"
    );
    expect(fixtureStudentsQuery).not.toContain('JOIN "group" school_group');
  });

  it("rejects an active Centre whose selected Program roster lacks three Students in a Grade", async () => {
    const query = async (sql: string) => {
      if (sql.includes("fixture_scope")) {
        return { rows: [{ centre_id: 9, school_id: 10, school_code: "E2E-P74", grade_11_id: 11, grade_12_id: 12 }] };
      }
      if (sql.includes("fixture_students")) {
        return { rows: [
          { student_id: 101, user_id: 1001, grade: 11, batch_group_id: 801 },
          { student_id: 102, user_id: 1002, grade: 11, batch_group_id: 801 },
          { student_id: 103, user_id: 1003, grade: 11, batch_group_id: 801 },
          { student_id: 201, user_id: 2001, grade: 12, batch_group_id: 802 },
          { student_id: 202, user_id: 2002, grade: 12, batch_group_id: 802 },
        ] };
      }
      return { rows: [] };
    };

    await expect(seedHolisticFixtures({ query } as never, PROGRAM_IDS.PUNJAB_COE))
      .rejects.toThrow("Holistic fixtures require three eligible Students in each Grade at one School");
  });
});


describe("catalog-based questionnaire sections", () => {
  it("groups both EMRS background headings without changing source identities", () => {
    const forms = buildHolisticProfileSourceEvidence([
      { user_id: "123", test_id: "6a76d43e24402e7cb501f34f", session_id: "EMRSStudents_6a76d43e24402e7cb501f34f", question_id: "q1", question_position_index: 0, question_set_title: "Student & Family Background\nछात्र और पारिवारिक पृष्ठभूमि" },
      { user_id: "123", test_id: "6a76d43e24402e7cb501f34f", session_id: "EMRSStudents_6a76d43e24402e7cb501f34f", question_id: "q2", question_position_index: 1, question_set_title: "Student & Family Background\n छात्र और पारिवारिक पृष्ठभूमि" },
    ]).forms;
    expect(forms[2].questions.map(q => q.questionSetTitle)).toEqual(["Student & Family Background", "Student & Family Background"]);
    expect(forms[2].questions.map(q => q.questionId)).toEqual(["q1", "q2"]);
    expect(forms[2].formId).toBe("6a76d43e24402e7cb501f34f");
  });
});
