import { promises as fs } from "node:fs";

import ExcelJS from "exceljs";
import type { Page } from "@playwright/test";

import { test, expect, signInAs } from "../fixtures/auth";
import { getTestPool } from "../helpers/db";
import {
  emptyMonthDetail,
  NVS_EMPTY_FIXTURE,
  NVS_MONTH_FIXTURE,
  NVS_NOVEMBER_DETAIL,
  NVS_NOVEMBER_DETAIL_NO_JEE_CHAPTERS,
  NVS_WEAK_FIXTURE,
  NVS_YEAR_STUDENTS_FIXTURE,
} from "../helpers/nvs-performance-fixtures";
import {
  TEST_ATTENDANCE_PMU,
  TEST_ATTENDANCE_SCHOOL_CODE,
  removeTestAttendanceFixture,
  seedTestAttendanceFixture,
} from "../helpers/test-attendance-fixtures";

// NVS Performance tab (#553) browser journeys. Math, rounding, sorting, and
// filter permutations are covered by Vitest unit/component tests; these specs
// verify real SSR/auth/DB routing, browser wiring, scroll, and downloads.

const SCHOOL = TEST_ATTENDANCE_SCHOOL_CODE;

async function answerNvsPerformance(page: Page, body: unknown = NVS_MONTH_FIXTURE, november: unknown = NVS_NOVEMBER_DETAIL) {
  await page.route("**/api/school/*/nvs-performance", (route) => route.fulfill({ json: body }));
  await page.route("**/api/school/*/nvs-performance/months/*", (route) => {
    const month = new URL(route.request().url()).pathname.split("/").pop()!;
    return route.fulfill({ json: month === "2026-11" ? november : emptyMonthDetail(month) });
  });
}

async function answerCombinedReports(page: Page) {
  const generated: unknown[] = [];
  await page.route("**/api/quiz-analytics/*/combined-reports**", (route) => {
    const request = route.request();
    if (request.method() === "POST") {
      generated.push(request.postDataJSON());
      return route.fulfill({ status: 202, json: { job_id: "job-2" } });
    }
    const sessionId = new URL(request.url()).searchParams.get("session_id") ?? "";
    const done = sessionId === "key-nov-jee-a";
    return route.fulfill({
      json: {
        jobs: done
          ? [
              {
                job_id: "job-1",
                status: "done",
                student_count: 2,
                matched_count: 2,
                missing_count: 0,
                error: null,
                download_url: "https://reports.example.test/key-nov-jee-a.pdf",
                created_at: "2026-11-20T10:00:00.000Z",
                updated_at: "2026-11-20T10:05:00.000Z",
                retry_count: 0,
              },
            ]
          : [],
        session_end_time: "2026-11-10T18:25:00.000Z",
        can_generate: !done,
        blocked_reason: done ? "already_generated" : null,
        blocked_message: done ? "A report has already been generated for this test." : null,
      },
    });
  });
  return { generated };
}

async function openPerformance(page: Page) {
  await page.goto(`/school/${SCHOOL}`);
  await page.getByRole("tablist", { name: "School sections" }).getByRole("tab", { name: "Performance" }).click();
}

const normalize = (text: string) => text.replace(/[▾▸]/g, "").replace(/\s+/g, " ").trim();

async function tableRows(page: Page, name: string) {
  return (await page.getByRole("table", { name }).locator("tbody tr").allInnerTexts()).map(normalize);
}

async function tiles(page: Page) {
  const names = ["Attempted", "Average score", "Accuracy", "Attempt rate", "Time spent"];
  return Promise.all(names.map(async (name) => [name, normalize(await page.getByRole("region", { name }).innerText())]));
}

const ASHA = "Asha Bose E2E-NP-1 Grade 11 · Engineering Grade 11 · JEE −3 / 300 −1% 26% 30% 53% 1h 0m Struggled Under 90 min";
const BALA = "Bala Nair E2E-NP-2 Grade 11 · Engineering Grade 11 · JEE 159 / 300 53% 26% 60% 67% 2h 0m Not submitted";
const CHITRA = "Chitra Rao E2E-NP-3 Grade 12 · Medical Grade 12 · NEET 90 — — 100% 25% 1h 30m";
const DEV = "Dev Shah E2E-NP-4 Grade 11 · NDA — — — — — — — Results awaited";
const ESHA = "Esha Iyer E2E-NP-5 Grade 12 · Medical — — — — — — — Absent";

test.describe("NVS Performance tab", () => {
  const pool = getTestPool();

  test.beforeAll(async () => {
    await seedTestAttendanceFixture(pool);
  });

  test.afterAll(async () => {
    await removeTestAttendanceFixture(pool);
    await pool.end();
  });

  test("PMU Govt School User sees NVS view on latest month with Grade filter and Compare (Previous, All JNVs, Region)", async ({ page }) => {
    await answerNvsPerformance(page);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);

    await expect(page.getByText("Who missed a test or didn't submit it is on the Test Attendance tab.")).toBeVisible();
    await expect(page.getByRole("button", { name: "JNV NVS" })).toHaveCount(0);
    const period = page.getByRole("group", { name: "Period" });
    await expect(period.getByRole("button")).toHaveText(["All year", "November", "October"]);
    await expect(period.getByRole("button", { name: "November" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("November · 3 papers · whole school · 1 more paper waiting for results")).toBeVisible();
    expect(await tiles(page)).toEqual([
      ["Attempted", "ATTEMPTED 60% 3 of 5 enrolled"],
      ["Average score", "AVERAGE SCORE 26%"],
      ["Accuracy", "ACCURACY 63%"],
      ["Attempt rate", "ATTEMPT RATE 48%"],
      ["Time spent", "TIME SPENT 1h 30m"],
    ]);

    // Switch month to October and back.
    await period.getByRole("button", { name: "October" }).click();
    await expect(page.getByText("October · 1 paper · whole school")).toBeVisible();
    await expect(page.getByRole("region", { name: "Average score" })).toContainText("100%");
    await period.getByRole("button", { name: "November" }).click();

    // Grade filter narrows tiles (Grade 12 has maxMarks 0 → score "—").
    const grade = page.getByRole("group", { name: "Grade" });
    await grade.getByRole("button", { name: "11" }).click();
    await expect(page.getByText("November · 1 paper · Grade 11 · 1 more paper waiting for results")).toBeVisible();
    await expect(page.getByRole("region", { name: "Attempted" })).toContainText("67%");
    await grade.getByRole("button", { name: "12" }).click();
    await expect(page.getByRole("region", { name: "Average score" })).toContainText("—");
    await grade.getByRole("button", { name: "All grades" }).click();

    // Compare: Previous, All JNVs, and JNVs in our region off by default; add lines under tiles and follow Grade.
    const compare = page.getByRole("group", { name: "Compare" });
    const previous = compare.getByRole("checkbox", { name: "Previous Month" });
    const allJnvs = compare.getByRole("checkbox", { name: "All JNVs" });
    const region = compare.getByRole("checkbox", { name: "JNVs in our region" });
    await expect(previous).not.toBeChecked();
    await expect(allJnvs).not.toBeChecked();
    await expect(region).not.toBeChecked();

    await previous.check();
    await allJnvs.check();
    await region.check();
    await expect(page.getByRole("region", { name: "Average score" })).toHaveText(
      /AVERAGE SCORE\s*26%\s*Previous \(October\): 100%\s*All JNVs: 46%\s*JNVs in our region: 20%$/i,
    );
    await expect(page.getByRole("region", { name: "Attempted" })).toContainText("All JNVs: 89% attempted");
    await grade.getByRole("button", { name: "11" }).click();
    await expect(page.getByRole("region", { name: "Average score" })).toContainText("All JNVs: 50%");
    await previous.uncheck();
    await allJnvs.uncheck();
    await region.uncheck();
    await expect(page.getByRole("region", { name: "Average score" })).toHaveText(/AVERAGE SCORE\s*26%$/i);
  });

  test("Compare shows Comparison not available yet when comparisons cannot be read", async ({ page }) => {
    await answerNvsPerformance(page, { ...NVS_MONTH_FIXTURE, comparisons: null });
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);

    await page.getByRole("group", { name: "Compare" }).getByRole("checkbox", { name: "All JNVs" }).check();
    await expect(page.getByRole("region", { name: "Average score" })).toHaveText(/AVERAGE SCORE\s*26%\s*All JNVs: Comparison not available yet$/i);
  });

  test("Admin sees NVS view directly at an NVS-only JNV, while Teacher, PM and Program Admin are refused", async ({
    adminPage,
    teacherPage,
    pmPage,
    programAdminPage,
  }) => {
    await answerNvsPerformance(adminPage);
    await adminPage.route("**/api/quiz-analytics/*/grades*", (route) => route.fulfill({ json: { grades: [], programs: [] } }));
    await openPerformance(adminPage);

    await expect(adminPage.getByRole("region", { name: "Attempted" })).toBeVisible();
    await expect(adminPage.getByRole("button", { name: "JNV NVS" })).toHaveCount(0);

    // Teacher at this NVS-only JNV gets no Performance tab, and all three non-NVS roles get 403 on the API.
    await teacherPage.goto(`/school/${SCHOOL}`);
    const teacherTabs = teacherPage.getByRole("tablist", { name: "School sections" });
    await expect(teacherTabs.getByRole("tab", { name: "Enrollment" })).toBeVisible();
    await expect(teacherTabs.getByRole("tab", { name: "Performance" })).toHaveCount(0);
    for (const deniedPage of [teacherPage, pmPage, programAdminPage]) {
      const res = await deniedPage.request.get(`/api/school/${SCHOOL}/nvs-performance`);
      expect(res.status()).toBe(403);
    }
  });

  test("Admin at a mixed-program JNV keeps program tabs and JNV NVS opens the NVS view", async ({ adminPage }) => {
    // Seed a temporary JNV CoE student so 14042 is genuinely mixed (`nvsOnlyRoster` is false).
    const coeEmail = "e2e-nvs-perf-coe@test.local";
    const schoolRes = await pool.query<{ id: number }>(`SELECT id FROM school WHERE code = $1`, [SCHOOL]);
    const schoolGroupRes = await pool.query<{ id: number }>(
      `SELECT id FROM "group" WHERE type = 'school' AND child_id = $1 ORDER BY id LIMIT 1`,
      [schoolRes.rows[0].id],
    );
    const gradeRes = await pool.query<{ id: number }>(`SELECT id FROM grade WHERE number = 11 LIMIT 1`);
    const batchRes = await pool.query<{ id: number }>(`SELECT id FROM batch WHERE program_id = 1 ORDER BY id LIMIT 1`);
    const userRes = await pool.query<{ id: number }>(
      `INSERT INTO "user" (first_name, last_name, email, role, inserted_at, updated_at)
       VALUES ('Coe', 'Student', $1, 'student', (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC'))
       RETURNING id`,
      [coeEmail],
    );
    const coeUserId = Number(userRes.rows[0].id);
    try {
      await pool.query(
        `INSERT INTO student (student_id, user_id, grade_id, status, stream, inserted_at, updated_at)
         VALUES ('E2E-NVS-COE-1', $1, $2, 'active', 'Engineering', (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC'))`,
        [coeUserId, gradeRes.rows[0].id],
      );
      await pool.query(
        `INSERT INTO group_user (group_id, user_id, inserted_at, updated_at)
         VALUES ($1, $2, (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC'))`,
        [schoolGroupRes.rows[0].id, coeUserId],
      );
      await pool.query(
        `INSERT INTO enrollment_record (user_id, group_id, group_type, academic_year, is_current, start_date, inserted_at, updated_at)
         VALUES ($1, $2, 'grade', '2026-2027', true, DATE '2026-04-01', (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC')),
                ($1, $3, 'batch', '2026-2027', true, DATE '2026-04-01', (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC'))`,
        [coeUserId, gradeRes.rows[0].id, batchRes.rows[0].id],
      );

      await answerNvsPerformance(adminPage);
      await adminPage.route("**/api/quiz-analytics/*/grades*", (route) => route.fulfill({ json: { grades: [], programs: ["JNV CoE"] } }));
      await openPerformance(adminPage);

      await expect(adminPage.getByRole("button", { name: "JNV CoE" })).toBeVisible();
      await adminPage.getByRole("button", { name: "JNV NVS" }).click();
      await expect(adminPage.getByRole("region", { name: "Attempted" })).toContainText("3 of 5 enrolled");
    } finally {
      await pool.query(`DELETE FROM enrollment_record WHERE user_id = $1`, [coeUserId]);
      await pool.query(`DELETE FROM group_user WHERE user_id = $1`, [coeUserId]);
      await pool.query(`DELETE FROM student WHERE user_id = $1`, [coeUserId]);
      await pool.query(`DELETE FROM "user" WHERE id = $1`, [coeUserId]);
    }
  });

  test("Empty state shows No tests yet this year, and main & month-detail errors recover via Retry", async ({ page }) => {
    let mode: "empty" | "fail-main" | "fail-detail" | "ok" = "empty";
    await page.route("**/api/school/*/nvs-performance", (route) => {
      if (mode === "empty") return route.fulfill({ json: NVS_EMPTY_FIXTURE });
      if (mode === "fail-main") return route.fulfill({ status: 500, json: { error: "Failed to load NVS Performance" } });
      return route.fulfill({ json: NVS_MONTH_FIXTURE });
    });
    await page.route("**/api/school/*/nvs-performance/months/*", (route) => {
      if (mode === "fail-detail") return route.fulfill({ status: 500, json: { error: "Failed to load NVS Performance" } });
      const month = new URL(route.request().url()).pathname.split("/").pop()!;
      return route.fulfill({ json: month === "2026-11" ? NVS_NOVEMBER_DETAIL : emptyMonthDetail(month) });
    });

    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    await expect(page.getByText("No tests yet this year")).toBeVisible();
    await expect(page.getByRole("region", { name: "Attempted" })).toHaveCount(0);

    // Main load error: shows Retry, never zeros.
    mode = "fail-main";
    await openPerformance(page);
    const mainAlert = page.getByRole("alert").filter({ hasText: "Couldn't load Performance" });
    await expect(mainAlert).toBeVisible();
    await expect(page.getByRole("region", { name: "Attempted" })).toHaveCount(0);

    // Retry loads year, then month detail fails → shows "Couldn't load" and chapter Retry.
    mode = "fail-detail";
    await mainAlert.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByRole("region", { name: "Attempted" })).toContainText("3 of 5 enrolled");
    const detailAlert = page.getByRole("alert").filter({ hasText: "Couldn't load chapter results. Please try again." });
    await expect(detailAlert).toBeVisible();
    await expect(page.getByRole("table", { name: "By paper" })).toContainText("Couldn't load");

    mode = "ok";
    await detailAlert.getByRole("button", { name: "Retry" }).click();
    await expect(detailAlert).toHaveCount(0);
    await expect(page.getByRole("table", { name: "By paper" })).toContainText("1 of 3");
  });

  test("Students tab shows tabs, pins Absent & Results awaited under sort, filters, and expands student → subjects → chapters", async ({ page }) => {
    await answerNvsPerformance(page);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);

    const tabs = page.getByRole("group", { name: "Students list" });
    await expect(tabs.getByRole("button")).toHaveText(["Struggled (1)", "Under 90 min (1)", "All students (5)"]);
    await expect.poll(() => tableRows(page, "Students")).toEqual([ASHA]);

    await tabs.getByRole("button", { name: "Under 90 min (1)" }).click();
    await expect.poll(() => tableRows(page, "Students")).toEqual([ASHA]);

    await tabs.getByRole("button", { name: "All students (5)" }).click();
    await expect.poll(() => tableRows(page, "Students")).toEqual([ASHA, BALA, CHITRA, DEV, ESHA]);
    const table = page.getByRole("table", { name: "Students" });
    const absent = table.locator("tbody tr").filter({ hasText: /Absent|Results awaited/ });
    await expect(absent).toHaveCount(2);
    await expect(absent.getByRole("button")).toHaveCount(0);

    // Text column aria-sort asc → desc, keeping Results awaited & Absent pinned at the bottom.
    const studentCol = table.getByRole("columnheader", { name: "Student", exact: true });
    await studentCol.getByRole("button").click();
    await expect(studentCol).toHaveAttribute("aria-sort", "ascending");
    await studentCol.getByRole("button").click();
    await expect(studentCol).toHaveAttribute("aria-sort", "descending");
    expect(await tableRows(page, "Students")).toEqual([CHITRA, BALA, ASHA, ESHA, DEV]);

    // Filter + search + Clear.
    await page.getByLabel("Exam preparing for").selectOption("Medical");
    await expect(page.getByText("Showing 2 of 5")).toBeVisible();
    await page.getByRole("button", { name: "Clear" }).click();
    await page.getByLabel("Search name or student ID").fill("e2e-np-2");
    await expect.poll(() => tableRows(page, "Students")).toEqual([BALA]);
    await page.getByRole("button", { name: "Clear" }).click();

    // Expand Asha in place → subjects (Physics red, Chemistry not red) → chapters.
    await table.getByRole("columnheader", { name: "Score", exact: true }).getByRole("button").click();
    await expect.poll(() => tableRows(page, "Students")).toEqual([BALA, ASHA, CHITRA, DEV, ESHA]);
    const ashaBtn = table.getByRole("button", { name: /^Asha Bose/ });
    await ashaBtn.click();
    await expect(ashaBtn).toHaveAttribute("aria-expanded", "true");
    await expect(table.getByRole("row", { name: /^Physics/ }).getByText("5%", { exact: true })).toHaveClass(/text-danger/);
    await expect(table.getByRole("row", { name: /^Chemistry/ }).getByText("20%").first()).not.toHaveClass(/text-danger/);

    await table.getByRole("button", { name: "Physics", exact: true }).click();
    await expect.poll(() => tableRows(page, "Students")).toEqual([
      BALA,
      ASHA,
      "Physics 5 / 100 5% 20% — — —",
      "Kinematics 0 / 12 0% 25% — — —",
      "Optics −1 / 4 −25% 0% — — —",
      "Chemistry 49 / 250 20% 20% — — —",
      CHITRA,
      DEV,
      ESHA,
    ]);
    await ashaBtn.click();
    await expect.poll(() => tableRows(page, "Students")).toEqual([BALA, ASHA, CHITRA, DEV, ESHA]);
  });

  test("Month → Paper page (sittings, combined reports, focus-chapter scroll, breakdown, Excel download) → Back keeps month & Grade", async ({
    page,
  }) => {
    await answerNvsPerformance(page);
    const reports = await answerCombinedReports(page);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);

    await expect(page.getByRole("table", { name: "By paper" })).toContainText("No students attempted");
    await page.getByRole("group", { name: "Grade" }).getByRole("button", { name: "11" }).click();
    await page
      .getByRole("table", { name: "By paper" })
      .getByRole("row")
      .filter({ has: page.getByRole("rowheader", { name: "Grade 11 · JEE", exact: true }) })
      .getByRole("button", { name: "Open" })
      .click();

    await expect(page.getByRole("heading", { name: "Grade 11 · JEE" })).toBeVisible();
    await expect(page.getByText("75 questions · 300 marks · held in October and November")).toBeVisible();
    await expect(page.getByRole("group", { name: "Grade" })).toHaveCount(0);
    await expect(page.getByRole("group", { name: "Period" })).toHaveCount(0);

    // Combined student reports panel: 1 card per session of the merged Paper.
    const cards = page.getByRole("region", { name: /Combined student reports/ });
    await expect(cards).toHaveCount(2);
    await expect(cards.nth(0).getByRole("link", { name: "Download" })).toHaveAttribute("href", "https://reports.example.test/key-nov-jee-a.pdf");
    await cards.nth(1).getByRole("button", { name: "Generate combined report" }).click();
    await expect.poll(() => reports.generated).toEqual([
      { session_id: "key-nov-jee-b", test_name: "NVS G11 JEE November Test (NDA batch)", grade: 11, program: "JNV NVS" },
    ]);

    // Focus-chapter tile opens & scrolls to its questions (most incorrect first: Q6 before Q5).
    const focus = page.getByRole("region", { name: /Chapters to focus on/ });
    await expect(focus.getByRole("heading", { name: "Chapters to focus on · 1 of 3" })).toBeVisible();
    await focus.getByRole("button", { name: /Optics/ }).click();
    const questions = page.getByRole("table", { name: "Questions · Optics" });
    await expect(questions).toBeInViewport();
    expect(await tableRows(page, "Questions · Optics")).toEqual(["Q6 2 0 2 0", "Q5 2 1 1 0"]);

    // One real browser Excel download check (sheets, bold/frozen headers, numeric percent format).
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Download for teachers" }).click(),
    ]);
    expect(download.suggestedFilename()).toBe(`nvs-performance-${SCHOOL}-2026-11-g11-jee.xlsx`);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile((await download.path())!);
    expect(workbook.worksheets.map((s) => s.name)).toEqual(["Subjects", "Subjects + chapters", "Subjects + chapters + questions"]);
    expect(workbook.worksheets[0].getRow(1).font?.bold).toBe(true);
    expect(workbook.worksheets[0].views[0]?.state).toBe("frozen");
    expect(workbook.worksheets[0].getRow(2).getCell(2).numFmt).toBe("0%");

    // Sittings strip switches sitting, and Back returns to November + Grade 11.
    const sittings = page.getByRole("group", { name: "Sittings" });
    await expect(sittings.getByRole("button")).toHaveText(["November", "October"]);
    await sittings.getByRole("button", { name: "October" }).click();
    await expect(page.getByRole("region", { name: "Attempted" })).toHaveText(/ATTEMPTED\s*1$/i);

    await page.getByRole("button", { name: "← Back to whole school" }).click();
    await expect(page.getByRole("group", { name: "Grade" }).getByRole("button", { name: "11" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("group", { name: "Period" }).getByRole("button", { name: "November" })).toHaveAttribute("aria-pressed", "true");
  });

  test("Chapter-free paper goes straight from subjects to questions with no Chapters to focus on", async ({ page }) => {
    await answerNvsPerformance(page, NVS_MONTH_FIXTURE, NVS_NOVEMBER_DETAIL_NO_JEE_CHAPTERS);
    await answerCombinedReports(page);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);

    const students = page.getByRole("table", { name: "Students" });
    await students.getByRole("button", { name: /^Asha Bose/ }).click();
    await expect(students.getByRole("button", { name: /Physics|Chemistry/ })).toHaveCount(0);
    await expect(page.getByText("Students · Students + subjects", { exact: true })).toBeVisible();

    await page
      .getByRole("table", { name: "By paper" })
      .getByRole("row")
      .filter({ has: page.getByRole("rowheader", { name: "Grade 11 · JEE", exact: true }) })
      .getByRole("button", { name: "Open" })
      .click();
    await expect(page.getByRole("region", { name: /Chapters to focus on/ })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Subjects and questions" })).toBeVisible();
    await expect(page.getByText("Subjects · Subjects + questions", { exact: true })).toBeVisible();
    await expect(page.getByRole("table", { name: "Questions · Physics" })).toBeVisible();
  });

  test("All year shows four charts with Compare markers & legend and Subjects weak again and again", async ({ page }) => {
    await answerNvsPerformance(page, NVS_WEAK_FIXTURE);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    await page.getByRole("group", { name: "Period" }).getByRole("button", { name: "All year" }).click();

    await expect(page.getByText("Papers held: Sep 3 · Oct 4 · Nov 4")).toBeVisible();
    const compareCharts = page.getByRole("group", { name: "Compare charts" });
    await compareCharts.getByRole("checkbox", { name: "All JNVs" }).check();
    await compareCharts.getByRole("checkbox", { name: "JNVs in our region" }).check();
    const scoreChart = page.getByRole("region", { name: "Average score" });
    await expect(scoreChart.getByText("Dashed: All JNVs · Dotted: JNVs in our region")).toBeVisible();
    await expect(scoreChart.getByText("At or above the all-JNV average in 2 of 3 months")).toBeVisible();
    await expect(scoreChart.getByText("At or above the region average in 1 of 1 month")).toBeVisible();
    await expect(scoreChart.locator(".nvs-line-allJnvs path[stroke-dasharray='6 4']").first()).toBeAttached();
    await expect(scoreChart.locator(".nvs-line-region path[stroke-dasharray='2 3']").first()).toBeAttached();

    // Subjects weak again and again: tabs, Compare (never changes weak count), Show all, filter & Clear.
    const weak = page.getByRole("region", { name: "Subjects weak again and again" });
    const views = weak.getByRole("group", { name: "Subjects list" });
    await expect(views.getByRole("button", { name: "Weak again and again (5)" })).toHaveAttribute("aria-pressed", "true");
    await weak.getByRole("group", { name: "Compare subjects" }).getByRole("checkbox", { name: "All JNVs" }).check();
    await expect(views.getByRole("button", { name: "Weak again and again (5)" })).toHaveAttribute("aria-pressed", "true");
    await expect(weak.getByRole("table", { name: "Subjects weak again and again" })).toContainText("All JNVs 25%");

    await views.getByRole("button", { name: "All subjects (12)" }).click();
    expect(await tableRows(page, "Subjects weak again and again")).toHaveLength(10);
    await weak.getByRole("button", { name: "Show all (12)" }).click();
    expect(await tableRows(page, "Subjects weak again and again")).toHaveLength(12);
    await weak.getByLabel("Subject", { exact: true }).selectOption("Physics");
    await expect(weak.getByText("Showing 2 of 12")).toBeVisible();
    await weak.getByRole("button", { name: "Clear" }).click();
    expect(await tableRows(page, "Subjects weak again and again")).toHaveLength(12);
  });

  test("Students over the year → Student report → Switch paper → Download PDF lazy-load → Back keeps list state", async ({ page }) => {
    await answerNvsPerformance(page, NVS_YEAR_STUDENTS_FIXTURE);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    const scripts: string[] = [];
    page.on("request", (request) => {
      if (request.resourceType() === "script") scripts.push(request.url());
    });
    await openPerformance(page);
    await page.getByRole("group", { name: "Period" }).getByRole("button", { name: "All year" }).click();

    const section = page.getByRole("region", { name: "Students over the year" });
    const views = section.getByRole("group", { name: "Students over the year list" });
    await expect(views.getByRole("button", { name: "Struggling (27)" })).toHaveAttribute("aria-pressed", "true");
    expect(await tableRows(page, "Students over the year")).toHaveLength(25);
    await section.getByRole("button", { name: "Show all (27)" }).click();
    expect(await tableRows(page, "Students over the year")).toHaveLength(27);

    await views.getByRole("button", { name: "Declining (1)" }).click();
    await expect(section.getByRole("table", { name: "Students over the year" })).toContainText("Chitra Rao");
    await views.getByRole("button", { name: "Improving (1)" }).click();
    await expect(section.getByRole("table", { name: "Students over the year" })).toContainText("Dev Shah");

    // Set rich list state (All students + Engineering filter + Show all + Nov descending) and expand Asha's subjects.
    await views.getByRole("button", { name: "All students (32)" }).click();
    await section.getByLabel("Exam preparing for").selectOption("Engineering");
    await expect(section.getByText("Showing 29 of 32")).toBeVisible();
    await section.getByRole("button", { name: "Show all (29)" }).click();
    expect(await tableRows(page, "Students over the year")).toHaveLength(29);
    const novCol = section.getByRole("columnheader", { name: "Nov" });
    await novCol.getByRole("button").click();
    await expect(novCol).toHaveAttribute("aria-sort", "descending");

    const ashaToggle = section.getByRole("button", { name: /^Asha Bose/ });
    await ashaToggle.click();
    await expect(section.getByRole("row", { name: /^Chemistry/ }).getByText("20%")).toHaveClass(/text-danger/);
    await ashaToggle.click();

    // Open Student report, switch paper, download PDF (verifying jsPDF loads lazily on click).
    await section.getByRole("button", { name: "Open report: Asha Bose, Grade 12 · JEE" }).click();
    const report = page.getByRole("region", { name: "Student report" });
    await expect(report.getByRole("heading", { name: "Asha Bose" })).toBeVisible();
    await expect(page.getByRole("group", { name: "Period" })).toHaveCount(0);
    await expect(report.getByRole("region", { name: "Sittings attempted", exact: true })).toContainText("3 of 3");
    await expect(report.getByRole("region", { name: "Average score", exact: true })).toContainText("12%");
    expect(scripts.filter((url) => /jspdf/i.test(url))).toEqual([]);

    await report.getByRole("button", { name: "Switch to Grade 12 · NEET paper" }).click();
    await expect(report.getByRole("region", { name: "Sittings attempted", exact: true })).toContainText("1 of 2");
    await expect(report.getByRole("table", { name: "Sitting by sitting", exact: true })).toContainText("Not attempted");
    await report.getByRole("button", { name: "Switch to Grade 12 · JEE paper" }).click();

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      report.getByRole("button", { name: "Download PDF" }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("Asha Bose-Grade 12 · JEE.pdf");
    const pdf = (await fs.readFile((await download.path())!)).toString("latin1");
    expect(pdf.startsWith("%PDF")).toBe(true);
    for (const words of ["Asha Bose", "Sitting by sitting", "Subjects, sitting by sitting"]) expect(pdf).toContain(words);
    expect(scripts.filter((url) => /jspdf/i.test(url)).length).toBeGreaterThan(0);

    // Back to All year preserves tab, filter, sort, and Show all.
    await report.getByRole("button", { name: "← Back to All year" }).click();
    await expect(page.getByRole("region", { name: "Student report" })).toHaveCount(0);
    await expect(views.getByRole("button", { name: "All students (32)" })).toHaveAttribute("aria-pressed", "true");
    await expect(section.getByLabel("Exam preparing for")).toHaveValue("Engineering");
    await expect(novCol).toHaveAttribute("aria-sort", "descending");
    await expect(section.getByRole("button", { name: /Show all/ })).toHaveCount(0);
    expect(await tableRows(page, "Students over the year")).toHaveLength(29);
  });

  test("Download PDF shows an error beside the button when the PDF chunk fails to load", async ({ page }) => {
    await answerNvsPerformance(page, NVS_YEAR_STUDENTS_FIXTURE);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    await page.getByRole("group", { name: "Period" }).getByRole("button", { name: "All year" }).click();
    await page
      .getByRole("region", { name: "Students over the year" })
      .getByRole("button", { name: "Open report: Asha Bose, Grade 12 · JEE" })
      .click();
    const report = page.getByRole("region", { name: "Student report" });
    await expect(report.getByRole("button", { name: "Download PDF" })).toBeVisible();

    await page.route("**/_next/static/chunks/**", (route) => route.abort());
    await report.getByRole("button", { name: "Download PDF" }).click();
    await expect(report.getByRole("alert").filter({ hasText: "Couldn't download this report. Please try again." })).toBeVisible();
  });
});
