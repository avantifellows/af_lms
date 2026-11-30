import type { Page } from "@playwright/test";

import { test, expect, signInAs } from "../fixtures/auth";
import { getTestPool } from "../helpers/db";
import {
  emptyMonthDetail,
  NVS_NOVEMBER_DETAIL,
  NVS_PERFORMANCE_BY_PAPER_RESPONSE,
  NVS_PERFORMANCE_EMPTY_RESPONSE,
  NVS_PERFORMANCE_RESPONSE,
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

async function answerNvsPerformance(page: Page, body: unknown = NVS_PERFORMANCE_RESPONSE) {
  await page.route("**/api/school/*/nvs-performance", (route) => route.fulfill({ json: body }));
  await answerMonthDetail(page);
}

/** The month detail route: November's chapters, an empty detail for any other month. */
async function answerMonthDetail(page: Page) {
  await page.route("**/api/school/*/nvs-performance/months/*", (route) => {
    const month = new URL(route.request().url()).pathname.split("/").pop()!;
    return route.fulfill({ json: month === "2026-11" ? NVS_NOVEMBER_DETAIL : emptyMonthDetail(month) });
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
const JEE_ROW = "Grade 11 · JEE 2 26% 45% 60% 1h 30m 1 of 3 1 of 2";
const NEET_ROW = "Grade 12 · NEET 1 — 100% 25% 1h 30m 1 of 2 0 of 1";
const NDA_ROW = "Grade 11 · NDA Results arrive after the test closes";
const CLAT_ROW = "Grade 12 · CLAT No students attempted";

/** The old Performance tab's programs list, which decides the Admin's program tabs. */
async function answerPrograms(page: Page, programs: string[]) {
  await page.route("**/api/quiz-analytics/*/grades*", (route) => route.fulfill({ json: { grades: [], programs } }));
}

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
    await expect(period.getByRole("button")).toHaveText(["November", "October"]);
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
      ["Time spent", "TIME SPENT 1m"],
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

  test("an Admin at a School with no other program sees the NVS view as the whole tab", async ({ adminPage }) => {
    await answerNvsPerformance(adminPage);
    await answerPrograms(adminPage, []);
    await openPerformance(adminPage);

    await expect(adminPage.getByRole("region", { name: "Attempted" })).toBeVisible();
    await expect(adminPage.getByRole("button", { name: "JNV NVS" })).toHaveCount(0);
  });

  test("an Admin at a School with other programs keeps the program tabs, and JNV NVS shows the NVS view", async ({ adminPage }) => {
    await answerNvsPerformance(adminPage);
    await answerPrograms(adminPage, ["JNV CoE"]);
    await openPerformance(adminPage);

    await expect(adminPage.getByRole("button", { name: "JNV CoE" })).toBeVisible();
    await adminPage.getByRole("button", { name: "JNV NVS" }).click();
    await expect(adminPage.getByRole("region", { name: "Attempted" })).toContainText("3 of 5 enrolled");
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
    await expect(page.getByRole("table", { name: "By paper" }).getByRole("link")).toHaveCount(0);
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

    await expect(page.getByText("How to read this table")).toBeVisible();
    await expect(definition).toBeHidden();
    await page.getByText("How to read this table").click();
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
});
