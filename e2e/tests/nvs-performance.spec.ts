import { promises as fs } from "node:fs";

import ExcelJS from "exceljs";
import type { Page } from "@playwright/test";

import { test, expect, signInAs } from "../fixtures/auth";
import { getTestPool } from "../helpers/db";
import {
  emptyMonthDetail,
  NVS_NOVEMBER_DETAIL,
  NVS_NOVEMBER_DETAIL_NO_JEE_CHAPTERS,
  NVS_PERFORMANCE_BY_PAPER_RESPONSE,
  NVS_PERFORMANCE_EMPTY_RESPONSE,
  NVS_PERFORMANCE_MERGED_RESPONSE,
  NVS_PERFORMANCE_REPORT_RESPONSE,
  NVS_PERFORMANCE_RESPONSE,
  NVS_PERFORMANCE_WEAK_RESPONSE,
  NVS_PERFORMANCE_COMPARE_YEAR_RESPONSE,
  NVS_PERFORMANCE_WEAK_COMPARE_RESPONSE,
  NVS_PERFORMANCE_YEAR_STUDENTS_RESPONSE,
} from "../helpers/nvs-performance-fixtures";
import {
  TEST_ATTENDANCE_PMU,
  TEST_ATTENDANCE_SCHOOL_CODE,
  removeTestAttendanceFixture,
  seedTestAttendanceFixture,
} from "../helpers/test-attendance-fixtures";

// NVS Performance tab (#553): NVS Schools only. The Test Attendance fixture
// seeds listed NVS students and a PMU Govt School User at JNV Bhavnagar
// (14042), so the School page shows the NVS view. The e2e server cannot read
// the warehouse, so the read route is answered in the browser with fixed
// responses whose tile figures are worked out by hand in the fixture.

const SCHOOL = TEST_ATTENDANCE_SCHOOL_CODE;

async function answerNvsPerformance(page: Page, body: unknown = NVS_PERFORMANCE_RESPONSE, november: unknown = NVS_NOVEMBER_DETAIL) {
  await page.route("**/api/school/*/nvs-performance", (route) => route.fulfill({ json: body }));
  await answerMonthDetail(page, november);
}

/** The month detail route: November's chapters, an empty detail for any other month. */
async function answerMonthDetail(page: Page, november: unknown = NVS_NOVEMBER_DETAIL) {
  await page.route("**/api/school/*/nvs-performance/months/*", (route) => {
    const month = new URL(route.request().url()).pathname.split("/").pop()!;
    return route.fulfill({ json: month === "2026-11" ? november : emptyMonthDetail(month) });
  });
}

/** The By paper table's rows as text, top to bottom. */
async function byPaperRows(page: Page) {
  const rows = page.getByRole("table", { name: "By paper" }).locator("tbody tr");
  return (await rows.allInnerTexts()).map((text) => text.replace(/\s+/g, " ").trim());
}

// November, by hand (fixture): JEE — Asha −3/300 and Bala 159/300 (not
// submitted): 2 attempted, (−1% + 53%) / 2 = 26%, (0.3 + 0.6) / 2 = 45%,
// (40 + 50) / 150 = 60%, (3600 + 7200) / 2 s = 1h 30m, Asha struggled.
// NEET — Chitra, maximum 0: score —, 100%, 20/80 = 25%, 1h 30m, nobody struggled.
const JEE_ROW = "Grade 11 · JEE 2 26% 45% 60% 1h 30m 1 of 3 1 of 2 Open";
const NEET_ROW = "Grade 12 · NEET 1 — 100% 25% 1h 30m 1 of 2 0 of 1 Open";
const NDA_ROW = "Grade 11 · NDA Results arrive after the test closes";
const CLAT_ROW = "Grade 12 · CLAT No students attempted";

/**
 * The combined student reports routes (the reused panel's): a finished report
 * for the first November JEE session, none yet for any other. Returns the
 * session ids listed and the bodies of reports asked for.
 */
async function answerCombinedReports(page: Page) {
  const listed: string[] = [];
  const generated: unknown[] = [];
  const ready = {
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
  };
  await page.route("**/api/quiz-analytics/*/combined-reports**", (route) => {
    const request = route.request();
    if (request.method() === "POST") {
      generated.push(request.postDataJSON());
      return route.fulfill({ status: 202, json: { job_id: "job-2" } });
    }
    const sessionId = new URL(request.url()).searchParams.get("session_id") ?? "";
    listed.push(sessionId);
    const done = sessionId === "key-nov-jee-a";
    return route.fulfill({
      json: {
        jobs: done ? [ready] : [],
        session_end_time: "2026-11-10T18:25:00.000Z",
        can_generate: !done,
        blocked_reason: done ? "already_generated" : null,
        blocked_message: done ? "A report has already been generated for this test." : null,
      },
    });
  });
  return { listed, generated };
}

/** The Open button on a By paper row. */
function openPaper(page: Page, label: string) {
  return page
    .getByRole("table", { name: "By paper" })
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader", { name: label, exact: true }) })
    .getByRole("button", { name: "Open" })
    .click();
}

/** The subjects → chapters table's subject and chapter names, top to bottom (not its nested questions). */
async function breakdownNames(page: Page) {
  const headers = page.getByRole("table", { name: "Subjects, chapters and questions" }).locator(":scope > tbody > tr > th");
  return (await headers.allInnerTexts()).map((text) => text.replace(/[▾▸]/g, "").trim());
}

/** A breakdown row's value cells as text: Avg score, Accuracy, Attempt rate, Priority. */
async function breakdownValues(page: Page, name: string) {
  const row = page
    .getByRole("table", { name: "Subjects, chapters and questions" })
    .locator(":scope > tbody > tr")
    .filter({ has: page.getByRole("rowheader", { name, exact: true }) });
  return (await row.locator(":scope > td").allInnerTexts()).map((text) => text.trim());
}

/** Clicks Download for teachers and reads every sheet of the saved file back as text. */
function downloadTeacherSheets(page: Page) {
  return downloadSheets(page, "Download for teachers");
}

/**
 * A cell as a spreadsheet shows it. Figures are numbers with a number format
 * (#553 browser check 6): a percentage ("0%") reads as "26%" ("−1%"), a time
 * (read back by ExcelJS as a time of 30 Dec 1899) as "1h 30m" / "45m".
 */
function shownCell(cell: ExcelJS.Cell): string {
  const { value, numFmt } = cell;
  if (typeof value === "number" && numFmt === "0%") {
    const whole = Math.round(value * 100);
    return whole < 0 ? `−${-whole}%` : `${whole}%`;
  }
  if (value instanceof Date) {
    const minutes = Math.round((value.getTime() - Date.UTC(1899, 11, 30)) / 60000);
    return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
  }
  return String(value ?? "");
}

/** Clicks a download button and reads every sheet of the saved file back as text, and each cell's number format. */
async function downloadSheets(page: Page, button: string) {
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: button }).click()]);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(await download.path());
  const sheets = workbook.worksheets.map((sheet) => {
    const rows: string[][] = [];
    const formats: (string | undefined)[][] = [];
    sheet.eachRow((row) => {
      const cells = Array.from({ length: sheet.columnCount }, (_, i) => row.getCell(i + 1));
      rows.push(cells.map(shownCell));
      formats.push(cells.map((cell) => (typeof cell.value === "string" ? undefined : cell.numFmt)));
    });
    return {
      name: sheet.name,
      header: rows[0],
      rows: rows.slice(1),
      formats: formats.slice(1),
      boldHeader: sheet.getRow(1).font?.bold === true,
      frozen: sheet.views[0]?.state === "frozen",
    };
  });
  return { filename: download.suggestedFilename(), sheets };
}

/**
 * The subjects → chapters → questions table as on screen, top to bottom: a
 * subject or chapter row as its name and value cells; an open chapter's
 * questions as one row per question (its cells).
 */
async function breakdownScreenRows(page: Page) {
  return page
    .getByRole("table", { name: "Subjects, chapters and questions" })
    .locator(":scope > tbody > tr")
    .evaluateAll((rows) =>
      rows.flatMap((row) => {
        const nested = row.querySelector("table");
        const text = (cell: Element) => (cell.textContent ?? "").replace(/[▾▸]/g, "").trim();
        if (nested) return Array.from(nested.querySelectorAll(":scope > tbody > tr")).map((q) => Array.from(q.querySelectorAll("th, td")).map(text));
        return [Array.from(row.querySelectorAll(":scope > th, :scope > td")).map(text)];
      }),
    );
}

/** The Students table's rows as text, top to bottom (open subject and chapter rows included, without the ▸ / ▾ toggles). */
async function studentRows(page: Page) {
  const rows = page.getByRole("table", { name: "Students" }).locator("tbody tr");
  return (await rows.allInnerTexts()).map((text) => text.replace(/[▾▸]/g, "").replace(/\s+/g, " ").trim());
}

/** The Students list's tab buttons. */
function studentTabs(page: Page) {
  return page.getByRole("group", { name: "Students list" });
}

// November's Students, by hand (fixture). JEE class average (−1% + 53%) / 2 = 26%.
// Asha: −3 of 300 = −1%; 12/40 = 30%; 40/75 = 53%; 3600 s = 1h 0m → Struggled, Under 90 min.
// Bala: 159 of 300 = 53%; 30/50 = 60%; 50/75 = 67%; 2h 0m; opened, not submitted.
// Chitra: NEET maximum 0 → no score, no class average; 20/20 = 100%; 20/80 = 25%;
// exactly 90:00 → not Under 90 min. Dev and Esha are enrolled and sat nothing: Esha is Absent;
// Dev is Results awaited, because November's Grade 11 NDA is still waiting for results.
const ASHA = "Asha Bose E2E-NP-1 Grade 11 · Engineering Grade 11 · JEE −3 / 300 −1% 26% 30% 53% 1h 0m Struggled Under 90 min";
const BALA = "Bala Nair E2E-NP-2 Grade 11 · Engineering Grade 11 · JEE 159 / 300 53% 26% 60% 67% 2h 0m Not submitted";
const CHITRA = "Chitra Rao E2E-NP-3 Grade 12 · Medical Grade 12 · NEET 90 — — 100% 25% 1h 30m";
const DEV = "Dev Shah E2E-NP-4 Grade 11 · NDA — — — — — — — Results awaited";
const ESHA = "Esha Iyer E2E-NP-5 Grade 12 · Medical — — — — — — — Absent";

/** Each All year chart's readable points, chart by chart: "Oct 100%". */
async function yearCharts(page: Page) {
  const names = ["Average score", "Accuracy", "Attempt rate", "Time spent"];
  return Promise.all(
    names.map(async (name) => {
      const points = page.getByRole("region", { name }).getByRole("listitem");
      return [name, (await points.allInnerTexts()).map((text) => text.replace(/\s+/g, " ").trim())];
    }),
  );
}

/** Subjects weak again and again's rows as text, top to bottom. */
async function weakSubjectRows(page: Page) {
  const rows = page.getByRole("table", { name: "Subjects weak again and again" }).locator("tbody tr");
  return (await rows.allInnerTexts()).map((text) => text.replace(/\s+/g, " ").trim());
}

// Subjects weak again and again, by hand (fixture NVS_PERFORMANCE_WEAK_RESPONSE).
const WEAK_ROWS = {
  jeePhysics: "Grade 11 · JEE Physics 10% 10% 50% Under 20% in Sep, Oct",
  jeeChemistry: "Chemistry 50% 20% 50% Not under 20%",
  jeeMathematics: "Mathematics 5% 50% 15% Under 20% in Sep, Nov",
  neetPhysics: "Grade 12 · NEET Physics 10% 10% 10% Under 20% in Sep, Oct, Nov",
  neetChemistry: "Chemistry 10% 50% 50% Under 20% in Sep",
  neetBiology: "Biology 5% 5% 50% Under 20% in Sep, Oct",
  clatEnglish: "Grade 12 · CLAT English 50% 50% 50% Not under 20%",
  clatLegal: "Legal Reasoning 10% 10% 10% Under 20% in Sep, Oct, Nov",
  clatLogical: "Logical Reasoning 50% 50% 50% Not under 20%",
  ndaMathematics: "Grade 11 · NDA Mathematics — 10% 10% Not enough sittings",
  ndaEnglish: "English — 5% 5% Not enough sittings",
  ndaGat: "GAT — 50% 50% Not enough sittings",
};

/** The old Performance tab's programs list, which decides the Admin's program tabs. */
async function answerPrograms(page: Page, programs: string[]) {
  await page.route("**/api/quiz-analytics/*/grades*", (route) => route.fulfill({ json: { grades: [], programs } }));
}

/** The Students over the year rows on screen, as text. */
async function yearStudentRows(page: Page) {
  const rows = page.getByRole("table", { name: "Students over the year" }).locator("tbody tr");
  return (await rows.allInnerTexts()).map((text) => text.replace(/[▾▸]/g, "").replace(/\s+/g, " ").trim());
}

// Students over the year, by hand (fixture NVS_PERFORMANCE_YEAR_STUDENTS_RESPONSE; columns Nov, Oct, Sep).
const YEAR_ROWS = {
  asha: "Asha Bose E2E-NP-1 Grade 12 · Engineering Grade 12 · JEE Up and down 40% −5% 0% Struggling Struggled in Sep, Oct Open report",
  // Joined in November: Oct and Sep blank.
  bala: "Bala Nair E2E-NP-2 Grade 12 · Medical Grade 12 · JEE Not enough tests 0% Struggled in Nov Open report",
  chitra: "Chitra Rao E2E-NP-3 Grade 11 · Medical Grade 11 · NEET Declining 30% 50% 70% Open report",
  dev: "Dev Shah E2E-NP-4 Grade 11 · Engineering Grade 11 · NEET Improving 50% 30% 10% Open report",
  // Held in October but not attempted: "—".
  esha: "Esha Iyer E2E-NP-5 Grade 12 · Not set Grade 12 · JEE Not enough tests 55% — 50% Open report",
  struggler: (n: string) => `Student ${n} E2E-NP-S${n} Grade 12 · Engineering Grade 12 · JEE Flat 0% 0% 0% Struggling Struggled in Sep, Oct, Nov Open report`,
};

async function openPerformance(page: Page) {
  await page.goto(`/school/${SCHOOL}`);
  await page.getByRole("tablist", { name: "School sections" }).getByRole("tab", { name: "Performance" }).click();
}

/** Each tile's big figure and its line below, in tile order. */
async function tiles(page: Page) {
  const names = ["Attempted", "Average score", "Accuracy", "Attempt rate", "Time spent"];
  return Promise.all(names.map(async (name) => [name, (await page.getByRole("region", { name }).innerText()).replace(/\s+/g, " ").trim()]));
}

test.describe("NVS Performance tab", () => {
  const pool = getTestPool();

  test.beforeAll(async () => {
    await seedTestAttendanceFixture(pool);
  });

  test.afterAll(async () => {
    await removeTestAttendanceFixture(pool);
    await pool.end();
  });

  test("a PMU Govt School User sees the NVS view as the Performance tab, opened on the latest month", async ({ page }) => {
    await answerNvsPerformance(page);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);

    await expect(page.getByText("Who missed a test or didn't submit it is on the Test Attendance tab.")).toBeVisible();
    const period = page.getByRole("group", { name: "Period" });
    await expect(period.getByRole("button")).toHaveText(["All year", "November", "October"]);
    await expect(period.getByRole("button", { name: "November" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("November · 2 papers · whole school · 1 more paper waiting for results")).toBeVisible();
    expect(await tiles(page)).toEqual([
      ["Attempted", "ATTEMPTED 60% 3 of 5 enrolled"],
      ["Average score", "AVERAGE SCORE 26%"],
      ["Accuracy", "ACCURACY 63%"],
      ["Attempt rate", "ATTEMPT RATE 48%"],
      ["Time spent", "TIME SPENT 1h 30m"],
    ]);
    await expect(page.getByRole("button", { name: "JNV NVS" })).toHaveCount(0);

    await period.getByRole("button", { name: "October" }).click();
    await expect(page.getByText("October · 1 paper · whole school")).toBeVisible();
    expect(await tiles(page)).toEqual([
      ["Attempted", "ATTEMPTED 50% 1 of 2 enrolled"],
      ["Average score", "AVERAGE SCORE 100%"],
      ["Accuracy", "ACCURACY 100%"],
      ["Attempt rate", "ATTEMPT RATE 100%"],
      ["Time spent", "TIME SPENT 2m"],
    ]);
  });

  test("the Grade filter narrows the tiles", async ({ page }) => {
    await answerNvsPerformance(page);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    const grade = page.getByRole("group", { name: "Grade" });

    await grade.getByRole("button", { name: "11" }).click();
    await expect(page.getByText("November · 1 paper · Grade 11 · 1 more paper waiting for results")).toBeVisible();
    expect(await tiles(page)).toEqual([
      ["Attempted", "ATTEMPTED 67% 2 of 3 enrolled"],
      ["Average score", "AVERAGE SCORE 26%"],
      ["Accuracy", "ACCURACY 45%"],
      ["Attempt rate", "ATTEMPT RATE 60%"],
      ["Time spent", "TIME SPENT 1h 30m"],
    ]);

    await grade.getByRole("button", { name: "12" }).click();
    expect(await tiles(page)).toEqual([
      ["Attempted", "ATTEMPTED 50% 1 of 2 enrolled"],
      ["Average score", "AVERAGE SCORE —"],
      ["Accuracy", "ACCURACY 100%"],
      ["Attempt rate", "ATTEMPT RATE 25%"],
      ["Time spent", "TIME SPENT 1h 30m"],
    ]);
  });

  test("Compare → Previous is off by default and adds last month's figure under every tile, following the Grade filter", async ({ page }) => {
    await answerNvsPerformance(page);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    const compare = page.getByRole("group", { name: "Compare" });
    const previous = compare.getByRole("checkbox", { name: "Previous" });
    const NOVEMBER_TILES = [
      ["Attempted", "ATTEMPTED 60% 3 of 5 enrolled"],
      ["Average score", "AVERAGE SCORE 26%"],
      ["Accuracy", "ACCURACY 63%"],
      ["Attempt rate", "ATTEMPT RATE 48%"],
      ["Time spent", "TIME SPENT 1h 30m"],
    ];
    const STUDENT_TABS = ["Struggled (1)", "Under 90 min (1)", "All students (5)"];

    await expect(previous).not.toBeChecked();
    expect(await tiles(page)).toEqual(NOVEMBER_TILES);

    await previous.check();
    // October, by hand (fixture): Asha alone, 1 of 2 enrolled, 300/300, 75 of 75, 100 s.
    expect(await tiles(page)).toEqual([
      ["Attempted", "ATTEMPTED 60% 3 of 5 enrolled Previous (October): 50% · 1 of 2 enrolled"],
      ["Average score", "AVERAGE SCORE 26% Previous (October): 100%"],
      ["Accuracy", "ACCURACY 63% Previous (October): 100%"],
      ["Attempt rate", "ATTEMPT RATE 48% Previous (October): 100%"],
      ["Time spent", "TIME SPENT 1h 30m Previous (October): 2m"],
    ]);
    // Comparing never changes a count or a tag.
    expect(await byPaperRows(page)).toEqual([JEE_ROW, NEET_ROW, NDA_ROW]);
    await expect(studentTabs(page).getByRole("button")).toHaveText(STUDENT_TABS);

    // Grade 12 had no October Paper and nothing earlier.
    await page.getByRole("group", { name: "Grade" }).getByRole("button", { name: "12" }).click();
    await expect(page.getByRole("region", { name: "Average score" })).toHaveText(/AVERAGE SCORE\s*—\s*Previous: No earlier month$/i);
    // October is the year's first month.
    await page.getByRole("group", { name: "Grade" }).getByRole("button", { name: "All grades" }).click();
    await page.getByRole("group", { name: "Period" }).getByRole("button", { name: "October" }).click();
    await expect(page.getByRole("region", { name: "Attempted" })).toHaveText(/ATTEMPTED\s*50%\s*1 of 2 enrolled\s*Previous: No earlier month$/i);

    await page.getByRole("group", { name: "Period" }).getByRole("button", { name: "November" }).click();
    await previous.uncheck();
    expect(await tiles(page)).toEqual(NOVEMBER_TILES);
    expect(await byPaperRows(page)).toEqual([JEE_ROW, NEET_ROW, NDA_ROW]);
    await expect(studentTabs(page).getByRole("button")).toHaveText(STUDENT_TABS);
  });

  test("Compare → Previous on a Paper's page shows its previous sitting, or First sitting", async ({ page }) => {
    await answerNvsPerformance(page);
    await answerCombinedReports(page);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    await openPaper(page, "Grade 11 · JEE");
    const previous = page.getByRole("group", { name: "Compare" }).getByRole("checkbox", { name: "Previous" });

    await expect(previous).not.toBeChecked();
    expect(await tiles(page)).toEqual([
      ["Attempted", "ATTEMPTED 2"],
      ["Average score", "AVERAGE SCORE 26%"],
      ["Accuracy", "ACCURACY 45%"],
      ["Attempt rate", "ATTEMPT RATE 60%"],
      ["Time spent", "TIME SPENT 1h 30m"],
    ]);

    await previous.check();
    // November JEE's previous sitting is October: Asha alone, 300/300, 75 of 75, 100 s.
    expect(await tiles(page)).toEqual([
      ["Attempted", "ATTEMPTED 2 Previous (October): 1"],
      ["Average score", "AVERAGE SCORE 26% Previous (October): 100%"],
      ["Accuracy", "ACCURACY 45% Previous (October): 100%"],
      ["Attempt rate", "ATTEMPT RATE 60% Previous (October): 100%"],
      ["Time spent", "TIME SPENT 1h 30m Previous (October): 2m"],
    ]);
    await expect(studentTabs(page).getByRole("button")).toHaveText(["Struggled (1)", "Under 90 min (1)", "All students (2)"]);

    // October is the series' first sitting.
    await page.getByRole("group", { name: "Sittings" }).getByRole("button", { name: "October" }).click();
    expect(await tiles(page)).toEqual([
      ["Attempted", "ATTEMPTED 1 Previous: First sitting"],
      ["Average score", "AVERAGE SCORE 100% Previous: First sitting"],
      ["Accuracy", "ACCURACY 100% Previous: First sitting"],
      ["Attempt rate", "ATTEMPT RATE 100% Previous: First sitting"],
      ["Time spent", "TIME SPENT 2m Previous: First sitting"],
    ]);

    await previous.uncheck();
    expect(await tiles(page)).toEqual([
      ["Attempted", "ATTEMPTED 1"],
      ["Average score", "AVERAGE SCORE 100%"],
      ["Accuracy", "ACCURACY 100%"],
      ["Attempt rate", "ATTEMPT RATE 100%"],
      ["Time spent", "TIME SPENT 2m"],
    ]);
  });

  test("Compare → All JNVs and JNVs in our region are off by default and add pooled figures under every whole-school tile, following the Grade filter", async ({ page }) => {
    await answerNvsPerformance(page);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    const compare = page.getByRole("group", { name: "Compare" });
    const allJnvs = compare.getByRole("checkbox", { name: "All JNVs" });
    const region = compare.getByRole("checkbox", { name: "JNVs in our region" });
    const BY_PAPER = [JEE_ROW, NEET_ROW, NDA_ROW];
    const STUDENT_TABS = ["Struggled (1)", "Under 90 min (1)", "All students (5)"];

    await expect(compare.getByRole("checkbox")).toHaveCount(3);
    await expect(allJnvs).not.toBeChecked();
    await expect(region).not.toBeChecked();

    await allJnvs.check();
    await region.check();
    // By hand (fixture NVS_COMPARISONS): a percentage only on Attempted.
    expect(await tiles(page)).toEqual([
      ["Attempted", "ATTEMPTED 60% 3 of 5 enrolled All JNVs: 89% attempted JNVs in our region: 88% attempted"],
      ["Average score", "AVERAGE SCORE 26% All JNVs: 46% JNVs in our region: 20%"],
      ["Accuracy", "ACCURACY 63% All JNVs: 54% JNVs in our region: 50%"],
      ["Attempt rate", "ATTEMPT RATE 48% All JNVs: 75% JNVs in our region: 60%"],
      ["Time spent", "TIME SPENT 1h 30m All JNVs: 1h 33m JNVs in our region: 1h 15m"],
    ]);
    // Comparing never changes a count or a tag.
    expect(await byPaperRows(page)).toEqual(BY_PAPER);
    await expect(studentTabs(page).getByRole("button")).toHaveText(STUDENT_TABS);

    // Grade 11: the JEE Paper only.
    await region.uncheck();
    await page.getByRole("group", { name: "Grade" }).getByRole("button", { name: "11" }).click();
    expect(await tiles(page)).toEqual([
      ["Attempted", "ATTEMPTED 67% 2 of 3 enrolled All JNVs: 90% attempted"],
      ["Average score", "AVERAGE SCORE 26% All JNVs: 50%"],
      ["Accuracy", "ACCURACY 45% All JNVs: 50%"],
      ["Attempt rate", "ATTEMPT RATE 60% All JNVs: 80%"],
      ["Time spent", "TIME SPENT 1h 30m All JNVs: 1h 40m"],
    ]);

    await page.getByRole("group", { name: "Grade" }).getByRole("button", { name: "All grades" }).click();
    await allJnvs.uncheck();
    expect(await tiles(page)).toEqual([
      ["Attempted", "ATTEMPTED 60% 3 of 5 enrolled"],
      ["Average score", "AVERAGE SCORE 26%"],
      ["Accuracy", "ACCURACY 63%"],
      ["Attempt rate", "ATTEMPT RATE 48%"],
      ["Time spent", "TIME SPENT 1h 30m"],
    ]);
    expect(await byPaperRows(page)).toEqual(BY_PAPER);
    await expect(studentTabs(page).getByRole("button")).toHaveText(STUDENT_TABS);
  });

  test("Compare → All JNVs and JNVs in our region on a Paper's page show that Paper, with no line on Attempted", async ({ page }) => {
    await answerNvsPerformance(page);
    await answerCombinedReports(page);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    await openPaper(page, "Grade 11 · JEE");
    const compare = page.getByRole("group", { name: "Compare" });

    await compare.getByRole("checkbox", { name: "All JNVs" }).check();
    await compare.getByRole("checkbox", { name: "JNVs in our region" }).check();
    // November JEE, by hand (fixture NVS_COMPARISONS).
    expect(await tiles(page)).toEqual([
      ["Attempted", "ATTEMPTED 2"],
      ["Average score", "AVERAGE SCORE 26% All JNVs: 50% JNVs in our region: 20%"],
      ["Accuracy", "ACCURACY 45% All JNVs: 50% JNVs in our region: 50%"],
      ["Attempt rate", "ATTEMPT RATE 60% All JNVs: 80% JNVs in our region: 60%"],
      ["Time spent", "TIME SPENT 1h 30m All JNVs: 1h 40m JNVs in our region: 1h 15m"],
    ]);
    await expect(studentTabs(page).getByRole("button")).toHaveText(["Struggled (1)", "Under 90 min (1)", "All students (2)"]);

    // The ticks carry back to the whole school.
    await page.getByRole("button", { name: "← Back to whole school" }).click();
    await expect(page.getByRole("region", { name: "Average score" })).toHaveText(/AVERAGE SCORE\s*26%\s*All JNVs: 46%\s*JNVs in our region: 20%$/i);
  });

  test("Compare says Comparison not available yet when the all-JNV figures can't be read, and the tab still loads", async ({ page }) => {
    await answerNvsPerformance(page, { ...NVS_PERFORMANCE_RESPONSE, comparisons: null });
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);

    await page.getByRole("group", { name: "Compare" }).getByRole("checkbox", { name: "All JNVs" }).check();
    expect(await tiles(page)).toEqual([
      ["Attempted", "ATTEMPTED 60% 3 of 5 enrolled All JNVs: Comparison not available yet"],
      ["Average score", "AVERAGE SCORE 26% All JNVs: Comparison not available yet"],
      ["Accuracy", "ACCURACY 63% All JNVs: Comparison not available yet"],
      ["Attempt rate", "ATTEMPT RATE 48% All JNVs: Comparison not available yet"],
      ["Time spent", "TIME SPENT 1h 30m All JNVs: Comparison not available yet"],
    ]);
  });

  test("an Admin at a School with no other program sees the NVS view as the whole tab", async ({ adminPage }) => {
    await answerNvsPerformance(adminPage);
    await answerPrograms(adminPage, []);
    await openPerformance(adminPage);

    await expect(adminPage.getByRole("region", { name: "Attempted" })).toBeVisible();
    await expect(adminPage.getByRole("button", { name: "JNV NVS" })).toHaveCount(0);
  });

  test("an Admin at a School with other programs keeps the program tabs, and JNV NVS shows the NVS view", async ({ adminPage }) => {
    // Seed a non-NVS (JNV CoE) student so 14042 is genuinely a mixed-program School
    // (`nvsOnlyRoster` is false) and the Admin sees the program tabs.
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
      await answerPrograms(adminPage, ["JNV CoE"]);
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

  test("says No tests yet this year when nothing has results", async ({ page }) => {
    await answerNvsPerformance(page, NVS_PERFORMANCE_EMPTY_RESPONSE);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);

    await expect(page.getByText("No tests yet this year")).toBeVisible();
    await expect(page.getByRole("region", { name: "Attempted" })).toHaveCount(0);
  });

  test("a failed load shows an error with Retry, never zeros", async ({ page }) => {
    // Every load fails until Retry is clicked (dev React mounts twice, so
    // "the first request" is not a reliable switch).
    let failing = true;
    await page.route("**/api/school/*/nvs-performance", (route) =>
      failing
        ? route.fulfill({ status: 500, json: { error: "Failed to load NVS Performance" } })
        : route.fulfill({ json: NVS_PERFORMANCE_RESPONSE }),
    );
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);

    const alert = page.getByRole("alert").filter({ hasText: "Couldn't load Performance" });
    await expect(alert).toBeVisible();
    await expect(page.getByRole("region", { name: "Attempted" })).toHaveCount(0);

    failing = false;
    await alert.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByRole("region", { name: "Attempted" })).toContainText("3 of 5 enrolled");
  });

  test("By paper lists every Paper of the month, with rows for Papers nobody opened or still waiting", async ({ page }) => {
    await answerNvsPerformance(page, NVS_PERFORMANCE_BY_PAPER_RESPONSE);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);

    await expect.poll(() => byPaperRows(page)).toEqual([JEE_ROW, NEET_ROW, NDA_ROW, CLAT_ROW]);
    // Open only on Papers with results here.
    const table = page.getByRole("table", { name: "By paper" });
    await expect(table.getByRole("button", { name: "Open" })).toHaveCount(2);
    await expect(table.getByRole("link")).toHaveCount(0);
  });

  test("By paper sorts on every column header, high to low then low to high, with an arrow", async ({ page }) => {
    await answerNvsPerformance(page, NVS_PERFORMANCE_BY_PAPER_RESPONSE);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    const table = page.getByRole("table", { name: "By paper" });
    await expect.poll(() => byPaperRows(page)).toEqual([JEE_ROW, NEET_ROW, NDA_ROW, CLAT_ROW]);
    const accuracy = table.getByRole("columnheader", { name: "Accuracy" });

    await accuracy.getByRole("button").click();
    await expect(accuracy).toHaveAttribute("aria-sort", "descending");
    await expect(accuracy).toContainText("↓");
    // 100% before 45%; Papers without results stay at the bottom.
    expect(await byPaperRows(page)).toEqual([NEET_ROW, JEE_ROW, NDA_ROW, CLAT_ROW]);

    await accuracy.getByRole("button").click();
    await expect(accuracy).toHaveAttribute("aria-sort", "ascending");
    await expect(accuracy).toContainText("↑");
    expect(await byPaperRows(page)).toEqual([JEE_ROW, NEET_ROW, NDA_ROW, CLAT_ROW]);

    const struggled = table.getByRole("columnheader", { name: "Students who struggled" });
    await struggled.getByRole("button").click();
    await expect(accuracy).toHaveAttribute("aria-sort", "none");
    expect(await byPaperRows(page)).toEqual([JEE_ROW, NEET_ROW, NDA_ROW, CLAT_ROW]);
    await struggled.getByRole("button").click();
    expect(await byPaperRows(page)).toEqual([NEET_ROW, JEE_ROW, NDA_ROW, CLAT_ROW]);

    await table.getByRole("columnheader", { name: "Paper" }).getByRole("button").click();
    expect(await byPaperRows(page)).toEqual([JEE_ROW, NDA_ROW, CLAT_ROW, NEET_ROW]);
  });

  test("By paper's How to read this table is collapsed until opened", async ({ page }) => {
    await answerNvsPerformance(page, NVS_PERFORMANCE_BY_PAPER_RESPONSE);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    const definition = page.getByText("Students who struggled: students who opened the paper and scored 0 or less");
    // By paper's comes first; the Students list below has its own.
    const howToRead = page.getByText("How to read this table").first();

    await expect(howToRead).toBeVisible();
    await expect(definition).toBeHidden();
    await howToRead.click();
    await expect(definition).toBeVisible();
  });

  test("the Grade filter narrows By paper", async ({ page }) => {
    await answerNvsPerformance(page, NVS_PERFORMANCE_BY_PAPER_RESPONSE);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    await expect.poll(() => byPaperRows(page)).toEqual([JEE_ROW, NEET_ROW, NDA_ROW, CLAT_ROW]);

    await page.getByRole("group", { name: "Grade" }).getByRole("button", { name: "12" }).click();
    await expect.poll(() => byPaperRows(page)).toEqual([NEET_ROW, CLAT_ROW]);
  });

  test("Open goes to a Paper's page, and ← Back to whole school returns to the same month and Grade", async ({ page }) => {
    await answerNvsPerformance(page);
    await answerCombinedReports(page);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    await page.getByRole("group", { name: "Grade" }).getByRole("button", { name: "11" }).click();
    await page.getByRole("group", { name: "Period" }).getByRole("button", { name: "October" }).click();

    await openPaper(page, "Grade 11 · JEE");

    await expect(page.getByRole("heading", { name: "Grade 11 · JEE" })).toBeVisible();
    await expect(page.getByText("75 questions · 300 marks · held in October and November")).toBeVisible();
    // No All year, no Grade filter, no month strip on a Paper's page.
    await expect(page.getByRole("group", { name: "Grade" })).toHaveCount(0);
    await expect(page.getByRole("group", { name: "Period" })).toHaveCount(0);
    const sittings = page.getByRole("group", { name: "Sittings" });
    await expect(sittings.getByRole("button")).toHaveText(["November", "October"]);
    await expect(sittings.getByRole("button", { name: "October" })).toHaveAttribute("aria-pressed", "true");
    // October, by hand: Asha alone, 300/300, 75 of 75 right, 100 s.
    expect(await tiles(page)).toEqual([
      ["Attempted", "ATTEMPTED 1"],
      ["Average score", "AVERAGE SCORE 100%"],
      ["Accuracy", "ACCURACY 100%"],
      ["Attempt rate", "ATTEMPT RATE 100%"],
      ["Time spent", "TIME SPENT 2m"],
    ]);

    await page.getByRole("button", { name: "← Back to whole school" }).click();

    await expect(page.getByRole("group", { name: "Grade" }).getByRole("button", { name: "11" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("group", { name: "Period" }).getByRole("button", { name: "October" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("October · 1 paper · Grade 11")).toBeVisible();
  });

  test("a Paper's sittings strip switches to another sitting's Paper, updating header and tiles", async ({ page }) => {
    await answerNvsPerformance(page);
    await answerCombinedReports(page);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    await page.getByRole("group", { name: "Period" }).getByRole("button", { name: "October" }).click();
    await openPaper(page, "Grade 11 · JEE");
    await expect(page.getByRole("region", { name: "Attempted" })).toHaveText(/ATTEMPTED\s*1$/i);

    await page.getByRole("group", { name: "Sittings" }).getByRole("button", { name: "November" }).click();

    await expect(page.getByRole("group", { name: "Sittings" }).getByRole("button", { name: "November" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("75 questions · 300 marks · held in October and November")).toBeVisible();
    // November JEE, by hand (as on By paper): Asha and Bala, the paper's students only.
    expect(await tiles(page)).toEqual([
      ["Attempted", "ATTEMPTED 2"],
      ["Average score", "AVERAGE SCORE 26%"],
      ["Accuracy", "ACCURACY 45%"],
      ["Attempt rate", "ATTEMPT RATE 60%"],
      ["Time spent", "TIME SPENT 1h 30m"],
    ]);

    // Back still goes to the month the Paper was opened from.
    await page.getByRole("button", { name: "← Back to whole school" }).click();
    await expect(page.getByRole("group", { name: "Period" }).getByRole("button", { name: "October" })).toHaveAttribute("aria-pressed", "true");
  });

  test("a Paper of two sessions shows a combined reports card per session, for a PMU viewer", async ({ page }) => {
    await answerNvsPerformance(page, NVS_PERFORMANCE_MERGED_RESPONSE);
    const reports = await answerCombinedReports(page);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    await openPaper(page, "Grade 11 · JEE");

    const cards = page.getByRole("region", { name: /Combined student reports/ });
    await expect(cards).toHaveCount(2);
    await expect(cards.nth(0)).toContainText("NVS G11 JEE November Test");
    await expect(cards.nth(0)).toContainText("Ready");
    await expect(cards.nth(0).getByRole("link", { name: "Download" })).toHaveAttribute("href", "https://reports.example.test/key-nov-jee-a.pdf");
    await expect(cards.nth(0).getByRole("button", { name: "Regenerate" })).toBeVisible();
    await expect(cards.nth(1)).toContainText("NVS G11 JEE November Test (NDA batch)");
    await expect(cards.nth(1)).toContainText("No reports generated yet for this test.");
    expect(new Set(reports.listed)).toEqual(new Set(["key-nov-jee-a", "key-nov-jee-b"]));

    await cards.nth(1).getByRole("button", { name: "Generate combined report" }).click();
    await expect.poll(() => reports.generated).toEqual([
      { session_id: "key-nov-jee-b", test_name: "NVS G11 JEE November Test (NDA batch)", grade: 11, program: "JNV NVS" },
    ]);
  });

  test("a Paper's page shows its combined reports card to an Admin", async ({ adminPage }) => {
    await answerNvsPerformance(adminPage);
    await answerPrograms(adminPage, []);
    const reports = await answerCombinedReports(adminPage);
    await openPerformance(adminPage);
    await openPaper(adminPage, "Grade 12 · NEET");

    const cards = adminPage.getByRole("region", { name: /Combined student reports/ });
    await expect(cards).toHaveCount(1);
    await expect(cards).toContainText("No reports generated yet for this test.");
    expect(reports.listed).toContain("key-2026-11-g12-neet");
  });

  test("a Paper's page shows Chapters to focus on and the subjects → chapters table, weakest first, red under 20%", async ({ page }) => {
    await answerNvsPerformance(page);
    await answerCombinedReports(page);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    await openPaper(page, "Grade 11 · JEE");

    // November JEE (fixture): Optics 0% of Kinematics 25%, Optics 0%, Atoms 19.6% → "1 of 3".
    const focus = page.getByRole("region", { name: /Chapters to focus on/ });
    await expect(focus.getByRole("heading", { name: "Chapters to focus on · 1 of 3" })).toBeVisible();
    await expect(focus.getByRole("heading", { level: 5 })).toHaveText(["Physics"]);
    await expect(focus.getByRole("button")).toHaveText([/Optics.*Score 0%.*JEE priority High/]);
    await expect(page.getByText(/reteach/i)).toHaveCount(0);

    // Chemistry 19.6% before Physics 20%; inside Physics, Optics 0% before Kinematics 25%.
    await expect.poll(() => breakdownNames(page)).toEqual(["Chemistry", "Atoms", "Physics", "Optics", "Kinematics"]);
    expect(await breakdownValues(page, "Optics")).toEqual(["0%", "—", "—", "High"]);
    expect(await breakdownValues(page, "Atoms")).toEqual(["20%", "—", "—", ""]);
    const table = page.getByRole("table", { name: "Subjects, chapters and questions" });
    await expect(table.getByRole("columnheader", { name: /Priority \(JEE\)/ })).toBeVisible();
    await expect(table.getByRole("row", { name: /^Optics/ }).getByText("0%")).toHaveClass(/text-danger/);
    await expect(table.getByRole("row", { name: /^Atoms/ }).getByText("20%")).not.toHaveClass(/text-danger/);
  });

  test("clicking a chapter tile opens and scrolls to its questions, most incorrect first", async ({ page }) => {
    await answerNvsPerformance(page);
    await answerCombinedReports(page);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    await openPaper(page, "Grade 11 · JEE");
    await expect(page.getByRole("table", { name: "Questions · Optics" })).toHaveCount(0);

    await page.getByRole("region", { name: /Chapters to focus on/ }).getByRole("button", { name: /Optics/ }).click();

    const questions = page.getByRole("table", { name: "Questions · Optics" });
    await expect(questions).toBeInViewport();
    // Q6: 2 incorrect; Q5: 1.
    const rows = (await questions.locator("tbody tr").allInnerTexts()).map((text) => text.replace(/\s+/g, " ").trim());
    expect(rows).toEqual(["Q6 2 0 2 0", "Q5 2 1 1 0"]);
    await expect(questions.getByRole("columnheader")).toHaveText([/Question/, /Took the test/, /Correct/, /Incorrect/, /Did not attempt/]);
  });

  test("opening a chapter shows its questions in place and never reorders the table", async ({ page }) => {
    await answerNvsPerformance(page);
    await answerCombinedReports(page);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    await openPaper(page, "Grade 11 · JEE");
    const table = page.getByRole("table", { name: "Subjects, chapters and questions" });

    // Avg score high → low: Physics 20% before Chemistry 19.6%; Kinematics 25% before Optics 0%.
    await table.getByRole("button", { name: "Avg score" }).click();
    await expect.poll(() => breakdownNames(page)).toEqual(["Physics", "Kinematics", "Optics", "Chemistry", "Atoms"]);

    await table.getByRole("button", { name: "Optics", exact: true }).click();

    await expect(page.getByRole("table", { name: "Questions · Optics" })).toBeVisible();
    await expect(table.getByRole("button", { name: "Optics", exact: true })).toHaveAttribute("aria-expanded", "true");
    expect(await breakdownNames(page)).toEqual(["Physics", "Kinematics", "Optics", "Chemistry", "Atoms"]);
    // The questions sit right under their chapter.
    const rowTexts = await table.locator(":scope > tbody > tr").allInnerTexts();
    const optics = rowTexts.findIndex((text) => text.includes("Optics"));
    expect(rowTexts[optics + 1]).toMatch(/Q6/);
  });

  test("Download for teachers saves one sheet per depth, each equal to the table opened to that depth", async ({ page }) => {
    await answerNvsPerformance(page);
    await answerCombinedReports(page);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    await openPaper(page, "Grade 11 · JEE");
    await expect.poll(() => breakdownNames(page)).toEqual(["Chemistry", "Atoms", "Physics", "Optics", "Kinematics"]);
    await expect(page.getByText("Subjects · Subjects + chapters · Subjects + chapters + questions")).toBeVisible();

    const file = await downloadTeacherSheets(page);

    expect(file.filename).toBe(`nvs-performance-${SCHOOL}-2026-11-g11-jee.xlsx`);
    expect(file.sheets.map((sheet) => sheet.name)).toEqual(["Subjects", "Subjects + chapters", "Subjects + chapters + questions"]);
    for (const sheet of file.sheets) expect([sheet.name, sheet.boldHeader, sheet.frozen]).toEqual([sheet.name, true, true]);
    const [subjects, chapters, questions] = file.sheets;
    // Figures are stored as numbers with a percentage format, so they sort as numbers.
    expect(subjects.formats.map((row) => row[1])).toEqual(subjects.rows.map((row) => (row[1] === "—" ? undefined : "0%")));

    // Subjects + chapters = the table as it opens (subjects open, chapters closed).
    // Screen: name, Avg score, Accuracy, Attempt rate, Priority; the file adds Subject and Under 20%.
    expect(chapters.header).toEqual(["Subject", "Chapter", "Avg score", "Accuracy", "Attempt rate", "Under 20%", "Priority (JEE)"]);
    const asScreen = ([subject, chapter, score, accuracy, attemptRate, , priority]: string[]) => [chapter || subject, score, accuracy, attemptRate, priority];
    expect(chapters.rows.map(asScreen)).toEqual(await breakdownScreenRows(page));
    // Under 20% by hand: Atoms 19.6% → "20%", no; Optics 0%, yes; Kinematics 25%, no.
    expect(chapters.rows.map((row) => [row[1], row[5]])).toEqual([
      ["", ""],
      ["Atoms", "No"],
      ["", ""],
      ["Optics", "Yes"],
      ["Kinematics", "No"],
    ]);

    // Subjects + chapters + questions = every chapter opened in place.
    const table = page.getByRole("table", { name: "Subjects, chapters and questions" });
    for (const name of ["Atoms", "Optics", "Kinematics"]) await table.getByRole("button", { name, exact: true }).click();
    await expect(page.getByRole("table", { name: "Questions · Kinematics" })).toBeVisible();
    const questionsAsScreen = (row: string[]) =>
      row[2] ? [row[2], ...row.slice(8)] : asScreen([row[0], row[1], ...row.slice(3, 8)]);
    expect(questions.rows.map(questionsAsScreen)).toEqual(await breakdownScreenRows(page));
    expect(questions.rows.filter((row) => row[2]).map((row) => [row[1], ...row.slice(2, 3), ...row.slice(8)])).toEqual([
      ["Atoms", "Q9", "1", "1", "0", "0"],
      ["Optics", "Q6", "2", "0", "2", "0"],
      ["Optics", "Q5", "2", "1", "1", "0"],
      ["Kinematics", "Q1", "2", "1", "1", "0"],
    ]);

    // Subjects = every subject closed.
    for (const name of ["Chemistry", "Physics"]) await table.getByRole("button", { name, exact: true }).click();
    await expect.poll(() => breakdownNames(page)).toEqual(["Chemistry", "Physics"]);
    expect(subjects.rows.map((row) => [...row, ""])).toEqual(await breakdownScreenRows(page));
  });

  test("Download for teachers says so beside the button when the file cannot be made", async ({ page }) => {
    await answerNvsPerformance(page);
    await answerCombinedReports(page);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    await openPaper(page, "Grade 11 · JEE");
    await expect(page.getByRole("button", { name: "Download for teachers" })).toBeVisible();
    // ExcelJS is not in the tab's first load: it arrives in its own chunk on the first download. Make that load fail.
    await page.route("**/_next/static/chunks/**", (route) => route.abort());

    await page.getByRole("button", { name: "Download for teachers" }).click();

    await expect(page.getByRole("alert").filter({ hasText: "Couldn't download this list. Please try again." })).toBeVisible();
  });
  test("Students opens on Struggled, lowest score first, with tab counts and a line defining the tags", async ({ page }) => {
    await answerNvsPerformance(page);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);

    const tabs = studentTabs(page);
    await expect(tabs.getByRole("button")).toHaveText(["Struggled (1)", "Under 90 min (1)", "All students (5)"]);
    await expect(tabs.getByRole("button", { name: "Struggled (1)" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("Struggled: opened the paper and scored 0 or less, submitted or not. Under 90 min: spent under 90 minutes on the paper.")).toBeVisible();
    await expect.poll(() => studentRows(page)).toEqual([ASHA]);
    const table = page.getByRole("table", { name: "Students" });
    await expect(table.getByRole("columnheader")).toHaveText([
      /Student/, /Grade · Exam/, /Paper/, /Marks/, /Score/, /Class avg/, /Accuracy/, /Attempt rate/, /Time spent/, /Notes/,
    ]);
    await expect(table.getByRole("columnheader", { name: /Student report/ })).toHaveCount(0);

    await tabs.getByRole("button", { name: "Under 90 min (1)" }).click();
    await expect.poll(() => studentRows(page)).toEqual([ASHA]);
    await expect(table.getByText("1h 0m")).toHaveClass(/text-warning-text/);

    // All students: lowest score first, no score after; absent students at the bottom, not clickable.
    await tabs.getByRole("button", { name: "All students (5)" }).click();
    await expect.poll(() => studentRows(page)).toEqual([ASHA, BALA, CHITRA, DEV, ESHA]);
    // Dev's grade still has a Paper waiting for results; Esha's has none.
    const absent = table.locator("tbody tr").filter({ hasText: /Absent|Results awaited/ });
    await expect(absent).toHaveCount(2);
    await expect(absent.filter({ hasText: "Results awaited" })).toHaveText([/^Dev Shah/]);
    await expect(absent.filter({ hasText: "Absent" })).toHaveText([/^Esha Iyer/]);
    await expect(absent.getByRole("button")).toHaveCount(0);
    await expect(absent.getByRole("link")).toHaveCount(0);
  });

  test("Students keeps absent students at the bottom under any sort", async ({ page }) => {
    await answerNvsPerformance(page);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    await studentTabs(page).getByRole("button", { name: /All students/ }).click();
    const table = page.getByRole("table", { name: "Students" });
    await expect.poll(() => studentRows(page)).toEqual([ASHA, BALA, CHITRA, DEV, ESHA]);

    const score = table.getByRole("columnheader", { name: "Score", exact: true });
    await score.getByRole("button").click();
    await expect(score).toHaveAttribute("aria-sort", "descending");
    expect(await studentRows(page)).toEqual([BALA, ASHA, CHITRA, DEV, ESHA]);

    const student = table.getByRole("columnheader", { name: "Student", exact: true });
    await student.getByRole("button").click();
    await expect(student).toHaveAttribute("aria-sort", "ascending");
    await student.getByRole("button").click();
    await expect(student).toHaveAttribute("aria-sort", "descending");
    // Z → A, and the absent students stay below, Z → A among themselves.
    expect(await studentRows(page)).toEqual([CHITRA, BALA, ASHA, ESHA, DEV]);
  });

  test("Students filters by exam and Paper and searches name or ID, with Showing x of y and Clear, inside the Grade filter", async ({ page }) => {
    await answerNvsPerformance(page);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    await studentTabs(page).getByRole("button", { name: /All students/ }).click();
    await expect.poll(() => studentRows(page)).toEqual([ASHA, BALA, CHITRA, DEV, ESHA]);
    await expect(page.getByText(/^Showing \d+ of \d+$/)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Clear" })).toHaveCount(0);

    await page.getByLabel("Exam preparing for").selectOption("Medical");
    await expect.poll(() => studentRows(page)).toEqual([CHITRA, ESHA]);
    await expect(page.getByText("Showing 2 of 5")).toBeVisible();

    await page.getByRole("button", { name: "Clear" }).click();
    await page.getByLabel("Paper", { exact: true }).selectOption({ label: "Grade 11 · JEE" });
    await expect.poll(() => studentRows(page)).toEqual([ASHA, BALA]);
    await page.getByLabel("Search name or student ID").fill("e2e-np-2");
    await expect.poll(() => studentRows(page)).toEqual([BALA]);
    await expect(page.getByText("Showing 1 of 5")).toBeVisible();

    await page.getByRole("button", { name: "Clear" }).click();
    await expect.poll(() => studentRows(page)).toEqual([ASHA, BALA, CHITRA, DEV, ESHA]);
    await expect(page.getByLabel("Search name or student ID")).toHaveValue("");
    await expect(page.getByText(/^Showing \d+ of \d+$/)).toHaveCount(0);

    // The Grade filter narrows the list, its counts and its choices; filters work inside it.
    await page.getByRole("group", { name: "Grade" }).getByRole("button", { name: "12" }).click();
    await expect(studentTabs(page).getByRole("button")).toHaveText(["Struggled (0)", "Under 90 min (0)", "All students (2)"]);
    await expect.poll(() => studentRows(page)).toEqual([CHITRA, ESHA]);
    await expect(page.getByLabel("Exam preparing for").locator("option")).toHaveText(["All", "Medical"]);
    await page.getByLabel("Search name or student ID").fill("esha");
    await expect.poll(() => studentRows(page)).toEqual([ESHA]);
    await expect(page.getByText("Showing 1 of 2")).toBeVisible();
  });

  test("a Paper's page lists the students who attempted it, with Exam in place of Grade and Paper", async ({ page }) => {
    await answerNvsPerformance(page);
    await answerCombinedReports(page);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    await openPaper(page, "Grade 11 · JEE");

    const tabs = studentTabs(page);
    await expect(tabs.getByRole("button")).toHaveText(["Struggled (1)", "Under 90 min (1)", "All students (2)"]);
    const table = page.getByRole("table", { name: "Students" });
    await expect(table.getByRole("columnheader")).toHaveText([
      /Student/, /Exam/, /Marks/, /Score/, /Class avg/, /Accuracy/, /Attempt rate/, /Time spent/, /Notes/,
    ]);
    await expect.poll(() => studentRows(page)).toEqual(["Asha Bose E2E-NP-1 Engineering −3 / 300 −1% 26% 30% 53% 1h 0m Struggled Under 90 min"]);

    await tabs.getByRole("button", { name: "All students (2)" }).click();
    await expect.poll(() => studentRows(page)).toEqual([
      "Asha Bose E2E-NP-1 Engineering −3 / 300 −1% 26% 30% 53% 1h 0m Struggled Under 90 min",
      "Bala Nair E2E-NP-2 Engineering 159 / 300 53% 26% 60% 67% 2h 0m Not submitted",
    ]);
    // No filters on a Paper's page.
    await expect(page.getByLabel("Exam preparing for")).toHaveCount(0);
    await expect(page.getByLabel("Search name or student ID")).toHaveCount(0);
  });

  test("a student's row opens in place to subjects in paper order, and a subject to chapters, never reordering; red below the class average", async ({ page }) => {
    await answerNvsPerformance(page);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    await studentTabs(page).getByRole("button", { name: /All students/ }).click();
    const table = page.getByRole("table", { name: "Students" });
    await table.getByRole("columnheader", { name: "Score", exact: true }).getByRole("button").click();
    await expect.poll(() => studentRows(page)).toEqual([BALA, ASHA, CHITRA, DEV, ESHA]);
    // Chitra's result has no subjects and absent students sat nothing: nothing to open.
    await expect(table.getByRole("button", { name: /Chitra Rao|Dev Shah|Esha Iyer/ })).toHaveCount(0);

    const asha = table.getByRole("button", { name: /^Asha Bose/ });
    await expect(asha).toHaveAttribute("aria-expanded", "false");
    await asha.click();
    await expect(asha).toHaveAttribute("aria-expanded", "true");
    // Physics (from Q1) before Chemistry (from Q9), under Asha's row; the list keeps its order.
    const PHYSICS = "Physics 5 / 100 5% 20% — — —";
    const CHEMISTRY = "Chemistry 49 / 250 20% 20% — — —";
    await expect.poll(() => studentRows(page)).toEqual([BALA, ASHA, PHYSICS, CHEMISTRY, CHITRA, DEV, ESHA]);
    await expect(table.getByRole("row", { name: /^Physics/ }).getByText("5%", { exact: true })).toHaveClass(/text-danger/);
    await expect(table.getByRole("row", { name: /^Chemistry/ }).getByText("20%").first()).not.toHaveClass(/text-danger/);

    await table.getByRole("button", { name: "Physics", exact: true }).click();
    await expect.poll(() => studentRows(page)).toEqual([
      BALA,
      ASHA,
      PHYSICS,
      "Kinematics 0 / 12 0% 25% — — —",
      "Optics −1 / 4 −25% 0% — — —",
      CHEMISTRY,
      CHITRA,
      DEV,
      ESHA,
    ]);
    await expect(table.getByRole("row", { name: /^Optics/ }).getByText("−25%")).toHaveClass(/text-danger/);

    // Closing the student closes its rows; the list never moved.
    await asha.click();
    await expect.poll(() => studentRows(page)).toEqual([BALA, ASHA, CHITRA, DEV, ESHA]);
  });

  test("a Paper with no chapter level opens a student to subjects only", async ({ page }) => {
    await answerNvsPerformance(page, NVS_PERFORMANCE_RESPONSE, NVS_NOVEMBER_DETAIL_NO_JEE_CHAPTERS);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    const table = page.getByRole("table", { name: "Students" });
    await table.getByRole("button", { name: /^Asha Bose/ }).click();

    await expect.poll(() => studentRows(page)).toEqual([ASHA, "Physics 5 / 100 5% 20% — — —", "Chemistry 49 / 250 20% 20% — — —"]);
    await expect(table.getByRole("button", { name: /Physics|Chemistry/ })).toHaveCount(0);
    await expect(page.getByText("Students · Students + subjects", { exact: true })).toBeVisible();
  });

  test("Download students saves Students, + subjects and + chapters, equal to the rows on screen under a filter and sort", async ({ page }) => {
    await answerNvsPerformance(page);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    await studentTabs(page).getByRole("button", { name: /All students/ }).click();
    await page.getByLabel("Paper", { exact: true }).selectOption({ label: "Grade 11 · JEE" });
    const table = page.getByRole("table", { name: "Students" });
    await table.getByRole("columnheader", { name: "Score", exact: true }).getByRole("button").click();
    await expect.poll(() => studentRows(page)).toEqual([BALA, ASHA]);
    await expect(page.getByText("Students · Students + subjects · Students + chapters", { exact: true })).toBeVisible();

    const file = await downloadSheets(page, "Download students");

    expect(file.filename).toBe(`nvs-performance-${SCHOOL}-2026-11-students-all-students.xlsx`);
    const who = { bala: ["Bala Nair", "E2E-NP-2", "Grade 11 · Engineering", "Grade 11 · JEE"], asha: ["Asha Bose", "E2E-NP-1", "Grade 11 · Engineering", "Grade 11 · JEE"] };
    const overall = {
      bala: ["159 / 300", "53%", "26%", "60%", "67%", "2h 0m", "Not submitted"],
      asha: ["−3 / 300", "−1%", "26%", "30%", "53%", "1h 0m", "Struggled, Under 90 min"],
    };
    const part = (marks: string, score: string, average: string) => [marks, score, average, "—", "—", "—", ""];
    const figures = ["Marks", "Score", "Class avg", "Accuracy", "Attempt rate", "Time spent", "Notes"];
    expect(file.sheets.map((sheet) => [sheet.name, sheet.boldHeader, sheet.frozen])).toEqual([
      ["Students", true, true],
      ["Students + subjects", true, true],
      ["Students + chapters", true, true],
    ]);
    // The on-screen rows, in the on-screen order (Score high → low): Bala, then Asha.
    expect(file.sheets[0].header).toEqual(["Student", "Student ID", "Grade · Exam", "Paper", ...figures]);
    expect(file.sheets[0].rows).toEqual([
      [...who.bala, ...overall.bala],
      [...who.asha, ...overall.asha],
    ]);
    expect(file.sheets[1].header).toEqual(["Student", "Student ID", "Grade · Exam", "Paper", "Subject", ...figures]);
    expect(file.sheets[1].rows).toEqual([
      [...who.bala, "", ...overall.bala],
      [...who.bala, "Physics", ...part("35 / 100", "35%", "20%")],
      [...who.asha, "", ...overall.asha],
      [...who.asha, "Physics", ...part("5 / 100", "5%", "20%")],
      [...who.asha, "Chemistry", ...part("49 / 250", "20%", "20%")],
    ]);
    expect(file.sheets[2].header).toEqual(["Student", "Student ID", "Grade · Exam", "Paper", "Subject", "Chapter", ...figures]);
    expect(file.sheets[2].rows).toEqual([
      [...who.bala, "", "", ...overall.bala],
      [...who.bala, "Physics", "", ...part("35 / 100", "35%", "20%")],
      [...who.bala, "Physics", "Kinematics", ...part("6 / 12", "50%", "25%")],
      [...who.bala, "Physics", "Optics", ...part("1 / 4", "25%", "0%")],
      [...who.asha, "", "", ...overall.asha],
      [...who.asha, "Physics", "", ...part("5 / 100", "5%", "20%")],
      [...who.asha, "Physics", "Kinematics", ...part("0 / 12", "0%", "25%")],
      [...who.asha, "Physics", "Optics", ...part("−1 / 4", "−25%", "0%")],
      [...who.asha, "Chemistry", "", ...part("49 / 250", "20%", "20%")],
      [...who.asha, "Chemistry", "Atoms", ...part("49 / 250", "20%", "20%")],
    ]);
  });

  test("All year shows four month-by-month charts, narrowed by the Grade and Paper filters", async ({ page }) => {
    await answerNvsPerformance(page);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    const period = page.getByRole("group", { name: "Period" });
    await period.getByRole("button", { name: "All year" }).click();

    // By hand (fixture): October — Asha alone, 300/300, 75/75, 75/75, 100 s.
    // November — the month tiles' figures: 26%, 63%, 48%, 1h 30m (NDA still waiting).
    await expect(period.getByRole("button", { name: "All year" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("All year · October to November")).toBeVisible();
    await expect(page.getByRole("region", { name: "Attempted" })).toHaveCount(0);
    await expect(page.getByRole("table", { name: "By paper" })).toHaveCount(0);
    expect(await yearCharts(page)).toEqual([
      ["Average score", ["Oct 100%", "Nov 26%"]],
      ["Accuracy", ["Oct 100%", "Nov 63%"]],
      ["Attempt rate", ["Oct 100%", "Nov 48%"]],
      ["Time spent", ["Oct 2m", "Nov 1h 30m"]],
    ]);
    await expect(page.getByText("Papers held: Oct 1 · Nov 2")).toBeVisible();

    // The Paper filter opens on All papers and lists the grade's Paper Series.
    // The charts' Paper filter comes first; Subjects weak again and again has its own below.
    const paperFilter = page.getByLabel("Paper", { exact: true }).first();
    await expect(paperFilter).toHaveValue("all");
    await expect(paperFilter.locator("option")).toHaveText(["All papers", "Grade 11 · JEE", "Grade 12 · NEET"]);

    // Grade 11 JEE: Asha in October; Asha and Bala in November — (−1% + 53%) / 2 = 26%,
    // (30% + 60%) / 2 = 45%, (40 + 50) / 150 = 60%, (3600 + 7200) / 2 s = 1h 30m.
    await paperFilter.selectOption({ label: "Grade 11 · JEE" });
    expect(await yearCharts(page)).toEqual([
      ["Average score", ["Oct 100%", "Nov 26%"]],
      ["Accuracy", ["Oct 100%", "Nov 45%"]],
      ["Attempt rate", ["Oct 100%", "Nov 60%"]],
      ["Time spent", ["Oct 2m", "Nov 1h 30m"]],
    ]);
    await expect(page.getByText("Papers held: Oct 1 · Nov 1")).toBeVisible();

    // Grade 12 held only November's NEET: JEE is no longer offered, so the charts show All papers of Grade 12.
    // Chitra: maximum 0 → no score (no point, not zero); 20/20 = 100%; 20/80 = 25%; 1h 30m.
    await page.getByRole("group", { name: "Grade" }).getByRole("button", { name: "12" }).click();
    await expect(page.getByText("All year · November")).toBeVisible();
    await expect(paperFilter).toHaveValue("all");
    await expect(paperFilter.locator("option")).toHaveText(["All papers", "Grade 12 · NEET"]);
    expect(await yearCharts(page)).toEqual([
      ["Average score", []],
      ["Accuracy", ["Nov 100%"]],
      ["Attempt rate", ["Nov 25%"]],
      ["Time spent", ["Nov 1h 30m"]],
    ]);
    await expect(page.getByText("Papers held: Nov 1")).toBeVisible();

    // Back to a month: its tiles again.
    await period.getByRole("button", { name: "November" }).click();
    await expect(page.getByText("November · 1 paper · Grade 12")).toBeVisible();
    await expect(page.getByRole("region", { name: "Average score" })).toContainText("—");
  });

  test("Subjects weak again and again opens on the weak subjects, with All subjects, filters, sort and Show all", async ({ page }) => {
    await answerNvsPerformance(page, NVS_PERFORMANCE_WEAK_RESPONSE);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    await page.getByRole("group", { name: "Period" }).getByRole("button", { name: "All year" }).click();
    const section = page.getByRole("region", { name: "Subjects weak again and again" });
    const views = section.getByRole("group", { name: "Subjects list" });

    // Opens on Weak again and again: 2 of the last 3 sittings under 20%; groups by weak-subject count.
    await expect(views.getByRole("button", { name: "Weak again and again (5)" })).toHaveAttribute("aria-pressed", "true");
    await expect(section.getByText("Weak again and again: under 20% in at least 2 of the paper's last 3 sittings with results.")).toBeVisible();
    await expect(section.getByRole("columnheader")).toHaveText(["Grade · Paper", "Subject", "Sep", "Oct", "Nov", "Last 3 sittings"]);
    expect(await weakSubjectRows(page)).toEqual([
      WEAK_ROWS.jeePhysics,
      WEAK_ROWS.jeeMathematics,
      WEAK_ROWS.neetPhysics,
      WEAK_ROWS.neetBiology,
      // The first CLAT row shown carries Grade · Paper.
      "Grade 12 · CLAT Legal Reasoning 10% 10% 10% Under 20% in Sep, Oct, Nov",
    ]);

    // All subjects: 10 rows, then Show all.
    await views.getByRole("button", { name: "All subjects (12)" }).click();
    expect(await weakSubjectRows(page)).toEqual([
      WEAK_ROWS.jeePhysics,
      WEAK_ROWS.jeeChemistry,
      WEAK_ROWS.jeeMathematics,
      WEAK_ROWS.neetPhysics,
      WEAK_ROWS.neetChemistry,
      WEAK_ROWS.neetBiology,
      WEAK_ROWS.clatEnglish,
      WEAK_ROWS.clatLegal,
      WEAK_ROWS.clatLogical,
      WEAK_ROWS.ndaMathematics,
    ]);
    await section.getByRole("button", { name: "Show all (12)" }).click();
    expect(await weakSubjectRows(page)).toHaveLength(12);
    await expect(section.getByRole("button", { name: /Show all/ })).toHaveCount(0);

    // Sorting on September sorts inside each paper (high to low); Grade · Paper stays on each group's first row.
    await section.getByRole("button", { name: "Sep" }).click();
    expect(await weakSubjectRows(page)).toEqual([
      "Grade 11 · JEE Chemistry 50% 20% 50% Not under 20%",
      "Physics 10% 10% 50% Under 20% in Sep, Oct",
      WEAK_ROWS.jeeMathematics,
      WEAK_ROWS.neetPhysics,
      WEAK_ROWS.neetChemistry,
      WEAK_ROWS.neetBiology,
      WEAK_ROWS.clatEnglish,
      "Logical Reasoning 50% 50% 50% Not under 20%",
      "Legal Reasoning 10% 10% 10% Under 20% in Sep, Oct, Nov",
      WEAK_ROWS.ndaMathematics,
      WEAK_ROWS.ndaEnglish,
      WEAK_ROWS.ndaGat,
    ]);

    // Subject and Paper filters.
    await section.getByLabel("Subject", { exact: true }).selectOption("Physics");
    await expect(section.getByText("Showing 2 of 12")).toBeVisible();
    expect(await weakSubjectRows(page)).toEqual(["Grade 11 · JEE Physics 10% 10% 50% Under 20% in Sep, Oct", WEAK_ROWS.neetPhysics]);
    await section.getByLabel("Paper", { exact: true }).selectOption({ label: "Grade 12 · NEET" });
    expect(await weakSubjectRows(page)).toEqual([WEAK_ROWS.neetPhysics]);
    // Clear: every row again (Show all stays on).
    await section.getByRole("button", { name: "Clear" }).click();
    expect(await weakSubjectRows(page)).toHaveLength(12);
  });

  test("All year charts: Compare → All JNVs and JNVs in our region are off by default, add figures under each month and a gist line, and follow the Paper filter", async ({ page }) => {
    await answerNvsPerformance(page, NVS_PERFORMANCE_COMPARE_YEAR_RESPONSE);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    await page.getByRole("group", { name: "Period" }).getByRole("button", { name: "All year" }).click();
    const compare = page.getByRole("group", { name: "Compare charts" });

    // Off by default; the charts' Compare has no Previous.
    await expect(compare.getByRole("checkbox")).toHaveCount(2);
    await expect(compare.getByRole("checkbox", { name: "All JNVs" })).not.toBeChecked();
    await expect(compare.getByRole("checkbox", { name: "JNVs in our region" })).not.toBeChecked();
    expect(await yearCharts(page)).toEqual([
      ["Average score", ["Oct 100%", "Nov 26%"]],
      ["Accuracy", ["Oct 100%", "Nov 63%"]],
      ["Attempt rate", ["Oct 100%", "Nov 48%"]],
      ["Time spent", ["Oct 2m", "Nov 1h 30m"]],
    ]);

    // By hand (fixture): All JNVs Oct 60%, 90%, 80%, 10m; Nov 46%, 54%, 75%, 1h 33m. West: Nov 20%, 50%, 60%, 1h 15m.
    await compare.getByRole("checkbox", { name: "All JNVs" }).check();
    expect(await yearCharts(page)).toEqual([
      ["Average score", ["Oct 100% All JNVs 60%", "Nov 26% All JNVs 46%"]],
      ["Accuracy", ["Oct 100% All JNVs 90%", "Nov 63% All JNVs 54%"]],
      ["Attempt rate", ["Oct 100% All JNVs 80%", "Nov 48% All JNVs 75%"]],
      ["Time spent", ["Oct 2m All JNVs 10m", "Nov 1h 30m All JNVs 1h 33m"]],
    ]);
    const chart = (name: string) => page.getByRole("region", { name });
    await expect(chart("Average score").getByText("Dashed: All JNVs")).toBeVisible();
    await expect(chart("Average score").getByText("At or above the all-JNV average in 1 of 2 months")).toBeVisible();
    await expect(chart("Accuracy").getByText("At or above the all-JNV average in 2 of 2 months")).toBeVisible();
    await expect(chart("Attempt rate").getByText("At or above the all-JNV average in 1 of 2 months")).toBeVisible();
    await expect(chart("Time spent").getByText("At or above the all-JNV average in 0 of 2 months")).toBeVisible();
    await expect(chart("Average score").locator(".nvs-line-allJnvs path[stroke-dasharray='6 4']").first()).toBeAttached();

    // JNVs in our region too: dotted, no October figure (never a zero), 1 of 1 month.
    await compare.getByRole("checkbox", { name: "JNVs in our region" }).check();
    expect((await yearCharts(page))[0]).toEqual(["Average score", ["Oct 100% All JNVs 60% Region —", "Nov 26% All JNVs 46% Region 20%"]]);
    await expect(chart("Average score").getByText("Dashed: All JNVs · Dotted: JNVs in our region")).toBeVisible();
    await expect(chart("Average score").getByText("At or above the region average in 1 of 1 month")).toBeVisible();
    await expect(chart("Average score").locator(".nvs-line-region path[stroke-dasharray='2 3']").first()).toBeAttached();

    // The Paper filter: Grade 11 JEE in November is JEE alone — All JNVs 50%, 50%, 80%, 1h 40m.
    await page.getByLabel("Paper", { exact: true }).first().selectOption({ label: "Grade 11 · JEE" });
    expect((await yearCharts(page))[1]).toEqual(["Accuracy", ["Oct 100% All JNVs 90% Region —", "Nov 45% All JNVs 50% Region 50%"]]);

    // Unticking All JNVs leaves the region only.
    await compare.getByRole("checkbox", { name: "All JNVs" }).uncheck();
    expect((await yearCharts(page))[1]).toEqual(["Accuracy", ["Oct 100% Region —", "Nov 45% Region 50%"]]);
    await expect(chart("Accuracy").getByText(/all-JNV/)).toHaveCount(0);
  });

  test("Subjects weak again and again: Compare adds the All JNVs figure under each cell and never changes what is weak", async ({ page }) => {
    await answerNvsPerformance(page, NVS_PERFORMANCE_WEAK_COMPARE_RESPONSE);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    await page.getByRole("group", { name: "Period" }).getByRole("button", { name: "All year" }).click();
    const section = page.getByRole("region", { name: "Subjects weak again and again" });
    const compare = section.getByRole("group", { name: "Compare subjects" });
    const before = await weakSubjectRows(page);

    await expect(compare.getByRole("checkbox", { name: "All JNVs" })).not.toBeChecked();
    await compare.getByRole("checkbox", { name: "All JNVs" }).check();

    // By hand (fixture): every JNV's Grade 11 JEE Physics — Sep 25%, Oct 7.5% → "8%", Nov none.
    await expect(section.getByRole("group", { name: "Subjects list" }).getByRole("button", { name: "Weak again and again (5)" })).toHaveAttribute("aria-pressed", "true");
    const after = await weakSubjectRows(page);
    expect(after[0]).toBe("Grade 11 · JEE Physics 10% All JNVs 25% 10% All JNVs 8% 50% All JNVs — Under 20% in Sep, Oct");
    // The same rows, in the same order, with the same verdicts.
    expect(after.map((row) => row.replace(/ All JNVs (\S+)/g, ""))).toEqual(before);

    await compare.getByRole("checkbox", { name: "All JNVs" }).uncheck();
    expect(await weakSubjectRows(page)).toEqual(before);
  });

  test("Download subjects saves one sheet with every filtered row, not only the first 10", async ({ page }) => {
    await answerNvsPerformance(page, NVS_PERFORMANCE_WEAK_RESPONSE);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    await page.getByRole("group", { name: "Period" }).getByRole("button", { name: "All year" }).click();
    const section = page.getByRole("region", { name: "Subjects weak again and again" });
    await section.getByRole("group", { name: "Subjects list" }).getByRole("button", { name: "All subjects (12)" }).click();
    expect(await weakSubjectRows(page)).toHaveLength(10);

    const file = await downloadSheets(page, "Download subjects");

    expect(file.filename).toBe(`nvs-performance-${SCHOOL}-year-weak-subjects-all-subjects.xlsx`);
    expect(file.sheets.map((sheet) => sheet.name)).toEqual(["Subjects weak again and again"]);
    const [sheet] = file.sheets;
    expect(sheet.boldHeader).toBe(true);
    expect(sheet.frozen).toBe(true);
    expect(sheet.header).toEqual(["Grade · Paper", "Subject", "Sep", "Oct", "Nov", "Last 3 sittings", "Weak again and again"]);
    expect(sheet.rows).toEqual([
      ["Grade 11 · JEE", "Physics", "10%", "10%", "50%", "Under 20% in Sep, Oct", "Yes"],
      ["Grade 11 · JEE", "Chemistry", "50%", "20%", "50%", "Not under 20%", "No"],
      ["Grade 11 · JEE", "Mathematics", "5%", "50%", "15%", "Under 20% in Sep, Nov", "Yes"],
      ["Grade 12 · NEET", "Physics", "10%", "10%", "10%", "Under 20% in Sep, Oct, Nov", "Yes"],
      ["Grade 12 · NEET", "Chemistry", "10%", "50%", "50%", "Under 20% in Sep", "No"],
      ["Grade 12 · NEET", "Biology", "5%", "5%", "50%", "Under 20% in Sep, Oct", "Yes"],
      ["Grade 12 · CLAT", "English", "50%", "50%", "50%", "Not under 20%", "No"],
      ["Grade 12 · CLAT", "Legal Reasoning", "10%", "10%", "10%", "Under 20% in Sep, Oct, Nov", "Yes"],
      ["Grade 12 · CLAT", "Logical Reasoning", "50%", "50%", "50%", "Not under 20%", "No"],
      ["Grade 11 · NDA", "Mathematics", "—", "10%", "10%", "Not enough sittings", "No"],
      ["Grade 11 · NDA", "English", "—", "5%", "5%", "Not enough sittings", "No"],
      ["Grade 11 · NDA", "GAT", "—", "50%", "50%", "Not enough sittings", "No"],
    ]);

    // As filtered: Weak again and again on Grade 12 · NEET.
    await section.getByRole("group", { name: "Subjects list" }).getByRole("button", { name: "Weak again and again (5)" }).click();
    await section.getByLabel("Paper", { exact: true }).selectOption({ label: "Grade 12 · NEET" });
    const filtered = await downloadSheets(page, "Download subjects");
    expect(filtered.filename).toBe(`nvs-performance-${SCHOOL}-year-weak-subjects-weak-again-and-again.xlsx`);
    expect(filtered.sheets[0].rows.map((row) => row[1])).toEqual(["Physics", "Biology"]);
  });

  test("Students over the year opens on Struggling, with Declining, Improving, All students, filters, sort and Show all", async ({ page }) => {
    await answerNvsPerformance(page, NVS_PERFORMANCE_YEAR_STUDENTS_RESPONSE);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    await page.getByRole("group", { name: "Period" }).getByRole("button", { name: "All year" }).click();
    const section = page.getByRole("region", { name: "Students over the year" });
    const views = section.getByRole("group", { name: "Students over the year list" });
    const strugglers = (from: number, to: number) =>
      Array.from({ length: to - from + 1 }, (_, index) => YEAR_ROWS.struggler(String(from + index).padStart(2, "0")));

    // Opens on Struggling (27): 25 rows, highlighted, then Show all.
    await expect(views.getByRole("button", { name: "Struggling (27)" })).toHaveAttribute("aria-pressed", "true");
    await expect(views.getByRole("button", { name: "Declining (1)" })).toHaveAttribute("aria-pressed", "false");
    await expect(views.getByRole("button", { name: "Improving (1)" })).toHaveAttribute("aria-pressed", "false");
    await expect(views.getByRole("button", { name: "All students (31)" })).toHaveAttribute("aria-pressed", "false");
    await expect(section.getByText(/^Struggling: Struggled \(scored 0 or less\) in at least 2 of the paper's last 3 sittings/)).toBeVisible();
    await expect(section.getByRole("columnheader")).toHaveText(["Student", "Grade · Exam", "Paper", "Direction", "Nov", "Oct", "Sep", "Follow-up", "Student report"]);
    expect(await yearStudentRows(page)).toEqual([YEAR_ROWS.asha, ...strugglers(1, 24)]);
    await expect(section.getByRole("row", { name: /Asha Bose/ })).toHaveClass(/bg-danger-bg/);
    await section.getByRole("button", { name: "Show all (27)" }).click();
    expect(await yearStudentRows(page)).toEqual([YEAR_ROWS.asha, ...strugglers(1, 26)]);
    await expect(section.getByRole("button", { name: /Show all/ })).toHaveCount(0);

    // Declining and Improving: counts equal the rows.
    await views.getByRole("button", { name: "Declining (1)" }).click();
    expect(await yearStudentRows(page)).toEqual([YEAR_ROWS.chitra]);
    await views.getByRole("button", { name: "Improving (1)" }).click();
    expect(await yearStudentRows(page)).toEqual([YEAR_ROWS.dev]);

    // All students: Struggling first, then by name; 25 rows, then Show all (31).
    await views.getByRole("button", { name: "All students (31)" }).click();
    expect(await yearStudentRows(page)).toEqual([YEAR_ROWS.asha, ...strugglers(1, 24)]);
    await section.getByRole("button", { name: "Show all (31)" }).click();
    expect(await yearStudentRows(page)).toEqual([YEAR_ROWS.asha, ...strugglers(1, 26), YEAR_ROWS.bala, YEAR_ROWS.chitra, YEAR_ROWS.dev, YEAR_ROWS.esha]);
    await expect(section.getByRole("row", { name: /Bala Nair/ })).not.toHaveClass(/bg-danger-bg/);

    // Exam preparing for, Paper and search, with Showing x of y and Clear.
    await section.getByLabel("Exam preparing for").selectOption("Medical");
    await expect(section.getByText("Showing 2 of 31")).toBeVisible();
    expect(await yearStudentRows(page)).toEqual([YEAR_ROWS.bala, YEAR_ROWS.chitra]);
    await section.getByLabel("Paper", { exact: true }).selectOption({ label: "Grade 11 · NEET" });
    expect(await yearStudentRows(page)).toEqual([YEAR_ROWS.chitra]);
    await section.getByRole("button", { name: "Clear" }).click();
    await section.getByLabel("Search name or student ID").fill("e2e-np-5");
    expect(await yearStudentRows(page)).toEqual([YEAR_ROWS.esha]);
    await section.getByRole("button", { name: "Clear" }).click();

    // The Grade filter applies: Grade 11 held only NEET.
    await page.getByRole("group", { name: "Grade" }).getByRole("button", { name: "11" }).click();
    await expect(views.getByRole("button", { name: "Struggling (0)" })).toBeVisible();
    await expect(views.getByRole("button", { name: "All students (2)" })).toHaveAttribute("aria-pressed", "true");
    expect(await yearStudentRows(page)).toEqual([YEAR_ROWS.chitra, YEAR_ROWS.dev]);

    // Sort on November: high to low, then low to high.
    await section.getByRole("button", { name: "Nov" }).click();
    expect(await yearStudentRows(page)).toEqual([YEAR_ROWS.dev, YEAR_ROWS.chitra]);
    await section.getByRole("button", { name: "Nov" }).click();
    expect(await yearStudentRows(page)).toEqual([YEAR_ROWS.chitra, YEAR_ROWS.dev]);
  });

  test("a student's name opens that paper's subjects sitting by sitting, in place, never reordering; red below the sitting's class average", async ({ page }) => {
    await answerNvsPerformance(page, NVS_PERFORMANCE_YEAR_STUDENTS_RESPONSE);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    await page.getByRole("group", { name: "Period" }).getByRole("button", { name: "All year" }).click();
    const section = page.getByRole("region", { name: "Students over the year" });
    await section.getByRole("group", { name: "Students over the year list" }).getByRole("button", { name: "All students (31)" }).click();
    await section.getByLabel("Paper", { exact: true }).selectOption({ label: "Grade 12 · JEE" });
    await section.getByLabel("Search name or student ID").fill("a");
    // Nov high → low: Esha 55%, Asha 40%, Bala 0%.
    await section.getByRole("button", { name: "Nov" }).click();
    expect(await yearStudentRows(page)).toEqual([YEAR_ROWS.esha, YEAR_ROWS.asha, YEAR_ROWS.bala]);
    // Bala has no subject results: nothing to open.
    await expect(section.getByRole("button", { name: /^Bala Nair/ })).toHaveCount(0);

    const asha = section.getByRole("button", { name: /^Asha Bose/ });
    await expect(asha).toHaveAttribute("aria-expanded", "false");
    await asha.click();
    await expect(asha).toHaveAttribute("aria-expanded", "true");
    // Under Asha (Nov, Oct, Sep), Physics before Chemistry; the list keeps its order.
    expect(await yearStudentRows(page)).toEqual([YEAR_ROWS.esha, YEAR_ROWS.asha, "Physics 60% −10% 0%", "Chemistry 20% 0% 0%", YEAR_ROWS.bala]);
    const physics = section.getByRole("row", { name: /^Physics/ });
    const chemistry = section.getByRole("row", { name: /^Chemistry/ });
    // Sep: 0% below the class's 25% (red); Oct: Asha alone, not below; Nov: 60% vs 50% not red, 20% vs 45% red.
    await expect(physics.getByRole("cell").nth(5)).toHaveText("0%");
    await expect(physics.getByRole("cell").nth(5).locator("span")).toHaveClass(/text-danger/);
    await expect(physics.getByText("−10%")).not.toHaveClass(/text-danger/);
    await expect(physics.getByText("60%")).not.toHaveClass(/text-danger/);
    await expect(chemistry.getByText("20%")).toHaveClass(/text-danger/);

    // Esha: "—" for October, held but not attempted; 40% below November's 50%.
    await section.getByRole("button", { name: /^Esha Iyer/ }).click();
    expect(await yearStudentRows(page)).toEqual([
      YEAR_ROWS.esha,
      "Physics 40% — 50%",
      "Chemistry 70% — 50%",
      YEAR_ROWS.asha,
      "Physics 60% −10% 0%",
      "Chemistry 20% 0% 0%",
      YEAR_ROWS.bala,
    ]);
    await expect(section.getByRole("row", { name: /^Physics/ }).first().getByText("40%")).toHaveClass(/text-danger/);

    // Closing Asha closes her rows; the list never moved.
    await asha.click();
    expect(await yearStudentRows(page)).toEqual([YEAR_ROWS.esha, "Physics 40% — 50%", "Chemistry 70% — 50%", YEAR_ROWS.asha, YEAR_ROWS.bala]);
  });

  test("Download students on All year saves Students and Students + subjects, equal to the rows on screen, every row", async ({ page }) => {
    await answerNvsPerformance(page, NVS_PERFORMANCE_YEAR_STUDENTS_RESPONSE);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    await page.getByRole("group", { name: "Period" }).getByRole("button", { name: "All year" }).click();
    const section = page.getByRole("region", { name: "Students over the year" });
    const views = section.getByRole("group", { name: "Students over the year list" });
    await expect(section.getByText("Students · Students + subjects", { exact: true })).toBeVisible();

    // Struggling: 27 rows, 25 on screen; the file has all 27.
    expect(await yearStudentRows(page)).toHaveLength(25);
    const struggling = await downloadSheets(page, "Download students");
    expect(struggling.filename).toBe(`nvs-performance-${SCHOOL}-year-students-struggling.xlsx`);
    expect(struggling.sheets[0].rows).toHaveLength(27);

    // All students on Grade 12 · JEE, "a", Nov high → low: Esha, Asha, Bala.
    await views.getByRole("button", { name: "All students (31)" }).click();
    await section.getByLabel("Paper", { exact: true }).selectOption({ label: "Grade 12 · JEE" });
    await section.getByLabel("Search name or student ID").fill("a");
    await section.getByRole("button", { name: "Nov" }).click();
    expect(await yearStudentRows(page)).toEqual([YEAR_ROWS.esha, YEAR_ROWS.asha, YEAR_ROWS.bala]);

    const file = await downloadSheets(page, "Download students");

    expect(file.filename).toBe(`nvs-performance-${SCHOOL}-year-students-all-students.xlsx`);
    expect(file.sheets.map((sheet) => [sheet.name, sheet.boldHeader, sheet.frozen])).toEqual([
      ["Students", true, true],
      ["Students + subjects", true, true],
    ]);
    const who = {
      esha: ["Esha Iyer", "E2E-NP-5", "Grade 12 · Not set", "Grade 12 · JEE"],
      asha: ["Asha Bose", "E2E-NP-1", "Grade 12 · Engineering", "Grade 12 · JEE"],
      bala: ["Bala Nair", "E2E-NP-2", "Grade 12 · Medical", "Grade 12 · JEE"],
    };
    const line = {
      esha: [["Not enough tests", "55%", "—", "50%"], ""],
      asha: [["Up and down", "40%", "−5%", "0%"], "Struggling · Struggled in Sep, Oct"],
      bala: [["Not enough tests", "0%", "", ""], "Struggled in Nov"],
    } as const;
    expect(file.sheets[0].header).toEqual(["Student", "Student ID", "Grade · Exam", "Paper", "Direction", "Nov", "Oct", "Sep", "Follow-up"]);
    expect(file.sheets[0].rows).toEqual(
      (["esha", "asha", "bala"] as const).map((name) => [...who[name], ...line[name][0], line[name][1]]),
    );
    expect(file.sheets[1].header).toEqual(["Student", "Student ID", "Grade · Exam", "Paper", "Subject", "Direction", "Nov", "Oct", "Sep", "Follow-up"]);
    expect(file.sheets[1].rows).toEqual([
      [...who.esha, "", ...line.esha[0], line.esha[1]],
      [...who.esha, "Physics", "", "40%", "—", "50%", ""],
      [...who.esha, "Chemistry", "", "70%", "—", "50%", ""],
      [...who.asha, "", ...line.asha[0], line.asha[1]],
      [...who.asha, "Physics", "", "60%", "−10%", "0%", ""],
      [...who.asha, "Chemistry", "", "20%", "0%", "0%", ""],
      [...who.bala, "", ...line.bala[0], line.bala[1]],
    ]);
  });

  test("All year → Student report → Switch paper → Back to All year keeps the list as it was", async ({ page }) => {
    await answerNvsPerformance(page, NVS_PERFORMANCE_REPORT_RESPONSE);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    await page.getByRole("group", { name: "Period" }).getByRole("button", { name: "All year" }).click();
    const section = page.getByRole("region", { name: "Students over the year" });
    const views = section.getByRole("group", { name: "Students over the year list" });
    // The list's state: All students, searched "asha".
    await views.getByRole("button", { name: "All students (4)" }).click();
    await section.getByLabel("Search name or student ID").fill("asha");
    await expect(section.getByText("Showing 2 of 4")).toBeVisible();
    await expect(section.getByRole("columnheader")).toHaveText(["Student", "Grade · Exam", "Paper", "Direction", "Nov", "Oct", "Sep", "Follow-up", "Student report"]);
    expect(await yearStudentRows(page)).toEqual([
      "Asha Bose E2E-NP-1 Grade 12 · Engineering Grade 12 · JEE Up and down 40% −5% 0% Struggling Struggled in Sep, Oct Open report",
      "Asha Bose E2E-NP-1 Grade 12 · Engineering Grade 12 · NEET Not enough tests — 30% Open report",
    ]);

    await section.getByRole("button", { name: "Open report: Asha Bose, Grade 12 · JEE" }).click();

    // The report: no period strip, no Grade filter, no list.
    const report = page.getByRole("region", { name: "Student report" });
    await expect(page.getByRole("group", { name: "Period" })).toHaveCount(0);
    await expect(page.getByRole("group", { name: "Grade" })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Students over the year" })).toHaveCount(0);
    await expect(report.getByRole("heading", { name: "Asha Bose" })).toBeVisible();
    await expect(report.getByRole("term")).toHaveText(["Grade", "Exam preparing for", "Student ID", "Paper", "Direction"]);
    await expect(report.getByRole("definition")).toHaveText(["12", "Engineering", "E2E-NP-1", "Grade 12 · JEE", "Up and down"]);
    await expect(report.getByText("Struggling", { exact: true })).toBeVisible();
    const tile = async (name: string) => (await report.getByRole("region", { name, exact: true }).innerText()).replace(/\s+/g, " ").trim();
    expect(await tile("Sittings attempted")).toBe("SITTINGS ATTEMPTED 3 of 3 Class: 100% of sittings");
    expect(await tile("Average score")).toBe("AVERAGE SCORE 12% Class: 14%");
    expect(await tile("Accuracy")).toBe("ACCURACY 50% Class: 50%");
    expect(await tile("Attempt rate")).toBe("ATTEMPT RATE 47% Class: 45%");
    expect(await tile("Time spent")).toBe("TIME SPENT 1h 30m Class: 1h 30m");
    const sittings = report.getByRole("table", { name: "Sitting by sitting", exact: true });
    await expect(sittings.getByRole("columnheader")).toHaveText(["Sitting", "Nov", "Oct", "Sep"]);
    const line = async (name: string) => (await sittings.getByRole("row", { name: new RegExp(`^${name}`) }).innerText()).replace(/\s+/g, " ").trim();
    expect(await line("Score")).toBe("Score 40% −5% 0%");
    expect(await line("Class avg")).toBe("Class avg 30% −5% 0%");
    expect(await line("Change")).toBe("Change +45 pts −5 pts —");
    expect(await line("Notes")).toBe("Notes Struggled Not submitted Struggled Under 90 min");
    const subjects = report.getByRole("table", { name: "Subjects sitting by sitting" });
    expect((await subjects.getByRole("row", { name: /^Physics/ }).innerText()).replace(/\s+/g, " ").trim()).toBe("Physics 60% +70 pts −10% −10 pts 0% —");

    // Switch to the student's other paper.
    await report.getByRole("button", { name: "Switch to Grade 12 · NEET paper" }).click();
    await expect(report.getByRole("definition").nth(3)).toHaveText("Grade 12 · NEET");
    expect(await tile("Sittings attempted")).toBe("SITTINGS ATTEMPTED 1 of 2 Class: 75% of sittings");
    await expect(sittings.getByRole("row", { name: /^Notes/ })).toContainText("Not attempted");
    await expect(report.getByRole("button", { name: "Switch to Grade 12 · JEE paper" })).toBeVisible();

    // Back: the list as it was left.
    await report.getByRole("button", { name: "← Back to All year" }).click();
    await expect(page.getByRole("region", { name: "Student report" })).toHaveCount(0);
    await expect(views.getByRole("button", { name: "All students (4)" })).toHaveAttribute("aria-pressed", "true");
    await expect(section.getByLabel("Search name or student ID")).toHaveValue("asha");
    await expect(section.getByText("Showing 2 of 4")).toBeVisible();
    await expect(page.getByRole("group", { name: "Period" }).getByRole("button", { name: "All year" })).toHaveAttribute("aria-pressed", "true");
  });
  test("Download PDF saves the Student report as a PDF named for the student and paper, loading the PDF library only on the click", async ({ page }) => {
    await answerNvsPerformance(page, NVS_PERFORMANCE_REPORT_RESPONSE);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    const scripts: string[] = [];
    page.on("request", (request) => {
      if (request.resourceType() === "script") scripts.push(request.url());
    });
    await openPerformance(page);
    await page.getByRole("group", { name: "Period" }).getByRole("button", { name: "All year" }).click();
    await page.getByRole("region", { name: "Students over the year" }).getByRole("button", { name: "Open report: Asha Bose, Grade 12 · JEE" }).click();
    const report = page.getByRole("region", { name: "Student report" });
    await expect(report.getByRole("heading", { name: "Asha Bose" })).toBeVisible();
    // The tab's first load (and the report) never asks for the PDF library.
    expect(scripts.filter((url) => /jspdf/i.test(url))).toEqual([]);

    const [download] = await Promise.all([page.waitForEvent("download"), report.getByRole("button", { name: "Download PDF" }).click()]);

    expect(download.suggestedFilename()).toBe("Asha Bose-Grade 12 · JEE.pdf");
    const bytes = await fs.readFile((await download.path())!);
    expect(bytes.subarray(0, 4).toString("latin1")).toBe("%PDF");
    const text = bytes.toString("latin1");
    for (const words of ["Asha Bose", "Sitting by sitting", "Subjects, sitting by sitting", "Class: 14%"]) expect(text).toContain(words);
    expect(scripts.filter((url) => /jspdf/i.test(url)).length).toBeGreaterThan(0);
  });

  test("Download PDF says so beside the button when the PDF cannot be made", async ({ page }) => {
    await answerNvsPerformance(page, NVS_PERFORMANCE_REPORT_RESPONSE);
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await openPerformance(page);
    await page.getByRole("group", { name: "Period" }).getByRole("button", { name: "All year" }).click();
    await page.getByRole("region", { name: "Students over the year" }).getByRole("button", { name: "Open report: Asha Bose, Grade 12 · JEE" }).click();
    const report = page.getByRole("region", { name: "Student report" });
    await expect(report.getByRole("button", { name: "Download PDF" })).toBeVisible();
    // The PDF library arrives in its own chunk on the click. Make that load fail.
    await page.route("**/_next/static/chunks/**", (route) => route.abort());

    await report.getByRole("button", { name: "Download PDF" }).click();

    await expect(report.getByRole("alert").filter({ hasText: "Couldn't download this report. Please try again." })).toBeVisible();
  });
});
