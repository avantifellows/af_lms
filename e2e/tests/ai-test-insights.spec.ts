import { readFile } from "node:fs/promises";

import type { Page } from "@playwright/test";

import { test, expect, signInAs } from "../fixtures/auth";
import { getTestPool } from "../helpers/db";
import { TEST_USERS } from "../helpers/test-users";
import {
  AI_TEST_INSIGHTS_ASHA_HISTORY,
  AI_TEST_INSIGHTS_CARDS,
  AI_TEST_INSIGHTS_COE_CENTRE_LIST,
  AI_TEST_INSIGHTS_NOT_LISTED_KEYS,
  AI_TEST_INSIGHTS_NO_CENTRE_SCHOOL,
  AI_TEST_INSIGHTS_NODAL_CENTRE_LIST,
  AI_TEST_INSIGHTS_NOTES_COPY,
  AI_TEST_INSIGHTS_PERSONAS,
  AI_TEST_INSIGHTS_ROWS,
  AI_TEST_INSIGHTS_SCHOOL,
  AI_TEST_INSIGHTS_SCHOOL_LIST,
  addCompletedInsightRequest,
  addInsightSessions,
  addSubmittedInsightSession,
  backdateInsightRequest,
  backdateInsightRequestUpdate,
  endInsightRequestWithoutSummary,
  markInsightRequestRunning,
  readInsightRequestItem,
  readInsightRequests,
  readInsightSessions,
  readSessionNoteAudits,
  removeAiTestInsightsFixture,
  removeInsightRequestsMadeBySpecs,
  removeInsightSessionsMadeBySpecs,
  seedAiTestInsightsFixture,
  setInsightRequestNotesCopy,
  type AiTestInsightsFixtureIds,
} from "../helpers/ai-test-insights-fixtures";
import {
  endFakeAiMentorshipGuideRequest,
  FAKE_TEST_INSIGHT,
  fakeAiMentorshipGuideCalls,
  resetFakeAiMentorshipGuide,
  steerFakeAiMentorshipGuide,
} from "../helpers/fake-ai-mentorship-guide";
import { CURRENT_ACADEMIC_YEAR, PROGRAM_IDS } from "../../src/lib/constants";

const TAB = "Test Insights";

function tabBar(page: Page) {
  return page.getByRole("tablist", { name: "School sections" });
}

/** The roster's tab names, once the page has rendered its tab bar. */
async function tabNames(page: Page): Promise<string[]> {
  await expect(tabBar(page).getByRole("tab", { name: "Enrollment" })).toBeVisible();
  return (await tabBar(page).getByRole("tab").allTextContents()).map((name) => name.trim());
}

/**
 * Opens the tab and reads its rows as [name, Student ID, Grade, Insight
 * Sessions completed, Test Insights generated, Last Insight Session]; the
 * Open column is left out.
 */
async function listedRows(page: Page): Promise<string[][]> {
  await tabBar(page).getByRole("tab", { name: TAB }).click();
  return shownRows(page);
}

async function shownRows(page: Page): Promise<string[][]> {
  const table = page.getByRole("table", { name: "Test Insights students" });
  await expect(table).toBeVisible();
  return table.locator("tbody tr").evaluateAll((rows) =>
    rows.map((row) => {
      const [student, ...rest] = Array.from(row.querySelectorAll("td")).slice(0, -1);
      const [name, code] = Array.from(student.querySelectorAll("div")).map((div) => div.textContent ?? "");
      return [name, code, ...rest.map((cell) => cell.textContent ?? "")];
    }),
  );
}

/** The Student card's heading and its fields as [label, value] pairs, once its newest test line has loaded. */
async function studentCard(page: Page): Promise<{ name: string; fields: string[][] }> {
  const card = page.getByRole("region", { name: "Student" });
  await expect(card).toBeVisible();
  await expect(card.locator("dt:text-is('Newest test') + dd")).not.toHaveText("Loading…");
  const name = (await card.getByRole("heading").textContent()) ?? "";
  const fields = await card.locator("dt").evaluateAll((terms) =>
    terms.map((term) => [term.textContent ?? "", term.nextElementSibling?.textContent ?? ""]),
  );
  return { name, fields };
}

/** The History section's entries, each as its lines of text, once it has loaded. */
async function historyEntries(page: Page): Promise<string[][]> {
  const history = page.getByRole("region", { name: "History" });
  await expect(history.getByText("Loading history…")).toHaveCount(0);
  await expect(history.getByRole("alert")).toHaveCount(0);
  return history
    .getByRole("listitem")
    .evaluateAll((items) =>
      items.map((item) => Array.from(item.querySelectorAll("h3, p, dt, dd")).map((line) => line.textContent ?? "")),
    );
}

async function expectNotFound(page: Page, url: string) {
  const response = await page.goto(url);
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("region", { name: "Student" })).toHaveCount(0);
}

// A Student Report written by hand. The warehouse is not available in e2e, so,
// as the Performance specs do, the browser's Student Report request is
// answered with it.
const STUDENT_REPORT = {
  student: {
    uid: "0", studentId: "E2E-ATI-ESHA", name: "Esha Ekka", gender: null, category: null, stream: "engineering",
    examStream: "engineering", predicted: "M1", mode: "M2", status: "Improving", latestAl: null,
    toNext: { kind: "none" }, change: null, latestPct: 45, results: {},
    trend: { points: [38, 45], direction: "Improving", slope: 7, recent: 2 },
  },
  chapters: [],
  tests: [
    {
      sessionId: "s3", name: "Major Test 2", date: "2026-10-12", exam: "JEE Main", absent: false, retest: false,
      level: "M2", rank: 4, takers: 38, change: 7,
      overall: { marks: 135, max: 300, pct: 45, correct: 36, wrong: 9, partial: 0, skipped: 30 },
      subjects: [{ subject: "Physics", marks: 40, max: 100, pct: 40, correct: 11, wrong: 4, partial: 0, skipped: 10 }],
    },
    {
      sessionId: "s2", name: "Part Test 3", date: "2026-09-20", exam: "JEE Main", absent: true, retest: false,
      level: null, rank: null, takers: null, change: null, overall: null, subjects: [],
    },
    {
      sessionId: "s1", name: "Major Test 1", date: "2026-08-10", exam: "JEE Main", absent: false, retest: false,
      level: "M3", rank: 9, takers: 40, change: null,
      overall: { marks: 114, max: 300, pct: 38, correct: 30, wrong: 6, partial: 0, skipped: 39 },
      subjects: [],
    },
  ],
};

/** Answers the browser's Student Report request; returns the URLs it asked for. */
async function answerStudentReport(page: Page, status: number, json: unknown): Promise<URL[]> {
  const asked: URL[] = [];
  await page.route("**/api/quiz-analytics/*/student-report?*", async (route) => {
    asked.push(new URL(route.request().url()));
    await route.fulfill({ status, json });
  });
  return asked;
}

// The test picker's answer, written by hand. The warehouse is not available
// in e2e, so the browser's picker request is answered with it.
const PICKER_TESTS = [
  { id: "T9", name: "Mock Test 1", date: "2026-11-02", format: "mock_test" },
  { id: "T7", name: "Full Syllabus Test 1", date: "2026-10-20", format: "full_syllabus_test" },
  { id: "T4", name: "Major Test 2", date: "2026-10-12", format: "major_test" },
];

/** Answers the browser's test picker request; returns the paths it asked for. */
async function answerTestPicker(page: Page, status: number, json: unknown): Promise<string[]> {
  const asked: string[] = [];
  await page.route("**/api/ai-test-insights/students/*/tests", async (route) => {
    asked.push(new URL(route.request().url()).pathname);
    await route.fulfill({ status, json });
  });
  return asked;
}

function expectAfterTeacherFeedback(names: string[]) {
  // Teacher Feedback is not a Teacher's tab; Quiz Sessions comes before it.
  const before = names.includes("Teacher Feedback") ? "Teacher Feedback" : "Quiz Sessions";
  expect(names[names.indexOf(before) + 1]).toBe(TAB);
}

// AI Test Insights Tab (#550, slices #555 and #556): physical centres only.
// The helper seeds a JNV School with an active CoE and Nodal centre, its listed
// Students and one of each kind the tab leaves out, a second School, a School
// with no active centre, the personas the e2e seed lacks, and Insight Sessions
// and Insight Requests whose counts it declares by hand.
/**
 * Fails unless `page` is signed in as the Admin test user. `adminPage` is the
 * test's own `page`, so a `signInAs(page, …)` in the same test would quietly
 * turn an Admin check into a check of that persona.
 */
async function expectAdmin(page: Page) {
  const session = (await (await page.request.get("/api/auth/session")).json()) as { user?: { email?: string } };
  expect(session.user?.email).toBe(TEST_USERS.admin.email);
}

test.describe("AI Test Insights tab", () => {
  const pool = getTestPool();
  let ids: AiTestInsightsFixtureIds;

  test.beforeAll(async () => {
    ids = await seedAiTestInsightsFixture(pool);
  });

  test.afterAll(async () => {
    await removeAiTestInsightsFixture(pool);
    await pool.end();
  });

  test("lists exactly the declared JEE Students on the School page and each Centre page", async ({ adminPage }) => {
    await adminPage.goto(`/school/${AI_TEST_INSIGHTS_SCHOOL.code}`);
    expect(await listedRows(adminPage)).toEqual(AI_TEST_INSIGHTS_SCHOOL_LIST);

    await adminPage.goto(`/centre/${ids.coeCentreId}`);
    expect(await listedRows(adminPage)).toEqual(AI_TEST_INSIGHTS_COE_CENTRE_LIST);

    await adminPage.goto(`/centre/${ids.nodalCentreId}?tab=ai_test_insights`);
    expect(await shownRows(adminPage)).toEqual(AI_TEST_INSIGHTS_NODAL_CENTRE_LIST);
  });

  test("shows each Student's Insight Sessions, Test Insights and last session, or 0, 0 and no date", async ({
    adminPage,
  }) => {
    await adminPage.goto(`/school/${AI_TEST_INSIGHTS_SCHOOL.code}`);
    const rows = await listedRows(adminPage);

    // Asha: 3 submitted sessions (a newer draft ignored), 2 completed requests
    // (failed, no-data and running ignored), newest submitted on 14 Nov 2026.
    expect(rows).toContainEqual(["Asha Atiq", "E2E-ATI-ASHA", "11", "3", "2", "14 Nov 2026"]);
    // Divya has only a draft and a failed request; Bhavya has nothing.
    expect(rows).toContainEqual(["Divya Dutt", "E2E-ATI-DIVYA", "12", "0", "0", "—"]);
    expect(rows).toContainEqual(["Bhavya Bose", "E2E-ATI-BHAVYA", "12", "0", "0", "—"]);
  });

  test("narrows the list by name, Student ID and Grade in the browser, and says when nothing matches", async ({
    adminPage,
  }) => {
    await adminPage.goto(`/school/${AI_TEST_INSIGHTS_SCHOOL.code}`);
    await listedRows(adminPage);
    let listRequests = 0;
    adminPage.on("request", (request) => {
      if (request.url().includes("/ai-test-insights")) listRequests++;
    });
    const search = adminPage.getByRole("searchbox", { name: "Search by name or Student ID" });
    const grade = adminPage.getByRole("combobox", { name: "Grade" });

    await search.fill("chirag");
    expect(await shownRows(adminPage)).toEqual([AI_TEST_INSIGHTS_ROWS.chirag]);

    await search.fill("e2e-ati-divya");
    expect(await shownRows(adminPage)).toEqual([AI_TEST_INSIGHTS_ROWS.divya]);

    await search.fill("");
    await grade.selectOption("12");
    expect(await shownRows(adminPage)).toEqual([AI_TEST_INSIGHTS_ROWS.bhavya, AI_TEST_INSIGHTS_ROWS.divya]);

    await grade.selectOption("11");
    expect(await shownRows(adminPage)).toEqual([
      AI_TEST_INSIGHTS_ROWS.asha,
      AI_TEST_INSIGHTS_ROWS.chirag,
      AI_TEST_INSIGHTS_ROWS.esha,
    ]);

    await search.fill("Divya");
    await expect(adminPage.getByText("No Students match your search.")).toBeVisible();
    await expect(adminPage.getByRole("table", { name: "Test Insights students" })).toHaveCount(0);
    await expect(adminPage.getByText("Couldn't load Test Insights")).toHaveCount(0);

    await search.fill("");
    await grade.selectOption("All");
    expect(await shownRows(adminPage)).toEqual(AI_TEST_INSIGHTS_SCHOOL_LIST);
    expect(listRequests).toBe(0);
  });

  test("opens straight onto the tab from ?tab=ai_test_insights on the School page", async ({ adminPage }) => {
    await adminPage.goto(`/school/${AI_TEST_INSIGHTS_SCHOOL.code}?tab=ai_test_insights`);

    await expect(tabBar(adminPage).getByRole("tab", { name: TAB })).toHaveAttribute("aria-selected", "true");
    expect(await shownRows(adminPage)).toEqual(AI_TEST_INSIGHTS_SCHOOL_LIST);
  });

  test("shows the tab after Teacher Feedback for Teacher, Program Manager, Program Admin and Admin", async ({
    browser,
    adminPage,
    pmPage,
    programAdminPage,
  }) => {
    // The Teacher signs in in a browser of their own: `adminPage` is the test's `page`.
    const teacherContext = await browser.newContext();
    const page = await signInAs(await teacherContext.newPage(), AI_TEST_INSIGHTS_PERSONAS.teacher);
    for (const viewer of [page, pmPage, programAdminPage, adminPage]) {
      await viewer.goto(`/school/${AI_TEST_INSIGHTS_SCHOOL.code}`);
      expectAfterTeacherFeedback(await tabNames(viewer));
      expect(await listedRows(viewer)).toEqual(AI_TEST_INSIGHTS_SCHOOL_LIST);

      await viewer.goto(`/centre/${ids.coeCentreId}`);
      expectAfterTeacherFeedback(await tabNames(viewer));
    }
    await expectAdmin(adminPage);
    await teacherContext.close();
  });

  test("hides the tab for both PMU roles and an NVS-only Teacher", async ({ page }) => {
    for (const persona of [
      AI_TEST_INSIGHTS_PERSONAS.pmuManager,
      AI_TEST_INSIGHTS_PERSONAS.pmuGovtSchoolUser,
      AI_TEST_INSIGHTS_PERSONAS.nvsOnlyTeacher,
    ]) {
      await signInAs(page, persona);
      await page.goto(`/school/${AI_TEST_INSIGHTS_SCHOOL.code}`);
      expect(await tabNames(page)).not.toContain(TAB);
    }
  });

  test("hides the tab for the Holistic Mentorship admin", async ({ holisticAdminPage }) => {
    await holisticAdminPage.goto(`/school/${AI_TEST_INSIGHTS_SCHOOL.code}`);
    await expect(holisticAdminPage.getByText(AI_TEST_INSIGHTS_SCHOOL.name).first()).toBeVisible();

    await expect(holisticAdminPage.getByRole("tab", { name: TAB })).toHaveCount(0);
  });

  test("hides the tab for every role at a School with no active centre", async ({
    browser,
    adminPage,
    pmPage,
    programAdminPage,
  }) => {
    // The Teacher signs in in a browser of their own: `adminPage` is the test's `page`.
    const teacherContext = await browser.newContext();
    const page = await signInAs(await teacherContext.newPage(), AI_TEST_INSIGHTS_PERSONAS.teacher);
    for (const viewer of [page, pmPage, programAdminPage, adminPage]) {
      await viewer.goto(`/school/${AI_TEST_INSIGHTS_NO_CENTRE_SCHOOL.code}`);
      expect(await tabNames(viewer)).not.toContain(TAB);
    }
    await expectAdmin(adminPage);
    await teacherContext.close();
  });

  test("refuses a Teacher of another School with 403 from the list route", async ({ page }) => {
    await signInAs(page, AI_TEST_INSIGHTS_PERSONAS.otherSchoolTeacher);

    const response = await page.request.get(`/api/school/${AI_TEST_INSIGHTS_SCHOOL.code}/ai-test-insights`);

    expect(response.status()).toBe(403);
  });

  test("keeps a seat-confined Teacher to their own centre", async ({ page }) => {
    await signInAs(page, AI_TEST_INSIGHTS_PERSONAS.seatedTeacher);

    await page.goto(`/centre/${ids.coeCentreId}`);
    expect(await listedRows(page)).toEqual(AI_TEST_INSIGHTS_COE_CENTRE_LIST);

    const base = `/api/school/${AI_TEST_INSIGHTS_SCHOOL.code}/ai-test-insights`;
    expect((await page.request.get(base)).status()).toBe(403);
    expect((await page.request.get(`${base}?centre_id=${ids.nodalCentreId}`)).status()).toBe(403);
    expect((await page.request.get(`${base}?centre_id=${ids.otherCentreId}`)).status()).toBe(403);
  });

  test.describe("Student page", () => {
    const studentUrl = (key: string, centreId?: number) =>
      `/ai-test-insights/students/${ids.studentIds[key]}${centreId === undefined ? "" : `?centre=${centreId}`}`;

    /** Opens Esha's page as the Teacher with the picker answered, and presses Generate. */
    async function generateForEsha(page: Page) {
      await signInAs(page, AI_TEST_INSIGHTS_PERSONAS.teacher);
      await answerTestPicker(page, 200, { tests: PICKER_TESTS });
      await page.goto(studentUrl("esha"));
      const summary = page.getByRole("region", { name: "Summary" });
      await expect(summary.getByRole("checkbox", { name: /Mock Test 1/ })).toBeChecked();
      await summary.getByRole("button", { name: "Generate" }).click();
      return summary;
    }

    test("opens from the School page and goes back to the School page's tab", async ({ adminPage }) => {
      await adminPage.goto(`/school/${AI_TEST_INSIGHTS_SCHOOL.code}`);
      await listedRows(adminPage);

      await adminPage.getByRole("link", { name: "Open Asha Atiq" }).click();
      await expect(adminPage).toHaveURL(new RegExp(`/ai-test-insights/students/${ids.studentIds.asha}$`));
      expect(await studentCard(adminPage)).toEqual(AI_TEST_INSIGHTS_CARDS.asha);

      await adminPage.getByRole("link", { name: "Back to Test Insights" }).click();
      await expect(adminPage).toHaveURL(new RegExp(`/school/${AI_TEST_INSIGHTS_SCHOOL.code}\\?tab=ai_test_insights$`));
      expect(await shownRows(adminPage)).toEqual(AI_TEST_INSIGHTS_SCHOOL_LIST);
    });

    test("opens from a Centre page with that centre, and goes back to the Centre page's tab", async ({ adminPage }) => {
      await adminPage.goto(`/centre/${ids.nodalCentreId}?tab=ai_test_insights`);
      await shownRows(adminPage);

      await adminPage.getByRole("link", { name: "Open Esha Ekka" }).click();
      await expect(adminPage).toHaveURL(
        new RegExp(`/ai-test-insights/students/${ids.studentIds.esha}\\?centre=${ids.nodalCentreId}$`),
      );
      // Esha is on both centres: the Nodal page's Batch is the Nodal one.
      expect(await studentCard(adminPage)).toEqual(AI_TEST_INSIGHTS_CARDS.eshaFromNodal);

      await adminPage.getByRole("link", { name: "Back to Test Insights" }).click();
      await expect(adminPage).toHaveURL(new RegExp(`/centre/${ids.nodalCentreId}\\?tab=ai_test_insights$`));
      expect(await shownRows(adminPage)).toEqual(AI_TEST_INSIGHTS_NODAL_CENTRE_LIST);
    });

    test("uses the lowest centre and the School page's tab when no valid centre is named", async ({ adminPage }) => {
      await adminPage.goto(studentUrl("esha"));
      expect(await studentCard(adminPage)).toEqual(AI_TEST_INSIGHTS_CARDS.eshaFromCoe);

      // A centre of another School lists no Student here; it changes nothing.
      await adminPage.goto(studentUrl("esha", ids.otherCentreId));
      expect(await studentCard(adminPage)).toEqual(AI_TEST_INSIGHTS_CARDS.eshaFromCoe);
      await expect(adminPage.getByRole("link", { name: "Back to Test Insights" })).toHaveAttribute(
        "href",
        `/school/${AI_TEST_INSIGHTS_SCHOOL.code}?tab=ai_test_insights`,
      );
    });

    test("shows the performance card from the Student Report of the Student's School, Grade and Program", async ({
      adminPage,
    }) => {
      const asked = await answerStudentReport(adminPage, 200, STUDENT_REPORT);
      await adminPage.goto(studentUrl("esha", ids.nodalCentreId));

      const performance = adminPage.getByRole("region", { name: "Performance" });
      const table = performance.getByRole("table");
      await expect(table.locator("tbody tr")).toHaveCount(3);
      expect(await table.locator("tbody tr td:first-child").allTextContents()).toEqual([
        "Major Test 2",
        "Part Test 3",
        "Major Test 1",
      ]);
      expect(await table.locator("tbody tr td:nth-child(2)").allTextContents()).toEqual([
        "12 Oct 2026",
        expect.stringMatching(/^20 Sept? 2026$/),
        "10 Aug 2026",
      ]);
      await expect(table.locator("tbody tr").nth(1)).toContainText("AB");
      await expect(performance.getByRole("img", { name: "Score trend: Improving over the last 2 tests" })).toBeVisible();
      await expect(performance.getByText("Predicted")).toHaveCount(0);

      await performance.getByRole("group", { name: "Scores" }).getByRole("button", { name: "Physics" }).click();
      await expect(table.locator("tbody tr").first()).toContainText("40/100");
      await expect(table.getByRole("columnheader", { name: "Rank in centre" })).toHaveCount(0);

      // Esha opened from the Nodal centre: its School, her Grade, the Nodal Program and her user id.
      const userId = (await pool.query<{ user_id: string }>("SELECT user_id FROM student WHERE id = $1", [ids.studentIds.esha]))
        .rows[0].user_id;
      expect(asked).toHaveLength(1);
      expect(asked[0].pathname).toBe(`/api/quiz-analytics/${AI_TEST_INSIGHTS_SCHOOL.udise}/student-report`);
      expect(Object.fromEntries(asked[0].searchParams)).toEqual({ grade: "11", program: "JNV Nodal", student: String(userId) });
    });

    test('shows "No test results yet" when the Student Report does not find the Student', async ({ adminPage }) => {
      await answerStudentReport(adminPage, 404, { error: "Student not found in this grade" });
      await adminPage.goto(studentUrl("asha"));

      await expect(adminPage.getByRole("region", { name: "Performance" }).getByText("No test results yet")).toBeVisible();
    });

    test("keeps the Student card when the Student Report fails, and Retry asks again", async ({ adminPage }) => {
      const asked = await answerStudentReport(adminPage, 500, { error: "Failed to fetch the student report" });
      await adminPage.goto(studentUrl("asha"));

      const performance = adminPage.getByRole("region", { name: "Performance" });
      await expect(performance.getByRole("alert")).toContainText("Test results could not be loaded");
      expect(await studentCard(adminPage)).toEqual(AI_TEST_INSIGHTS_CARDS.asha);

      await performance.getByRole("button", { name: "Retry" }).click();
      await expect.poll(() => asked.length).toBe(2);
      await expect(performance.getByRole("alert")).toBeVisible();
    });

    test("lists the Student's tests in the Summary card with every test ticked, and shows the newest as the newest test", async ({
      page,
    }) => {
      // Esha has no Insight Request, so nothing is in progress and the picker is free.
      await signInAs(page, AI_TEST_INSIGHTS_PERSONAS.teacher);
      const asked = await answerTestPicker(page, 200, { tests: PICKER_TESTS });
      await page.goto(studentUrl("esha"));

      const summary = page.getByRole("region", { name: "Summary" });
      await expect(summary.getByRole("listitem")).toHaveText([
        "Mock Test 12 Nov 2026 · Mock Test",
        "Full Syllabus Test 120 Oct 2026 · Full Syllabus Test",
        "Major Test 212 Oct 2026 · Major Test",
      ]);
      const mock = summary.getByRole("checkbox", { name: /Mock Test 1/ });
      const full = summary.getByRole("checkbox", { name: /Full Syllabus Test 1/ });
      const major = summary.getByRole("checkbox", { name: /Major Test 2/ });
      await expect(mock).toBeChecked();
      await expect(full).toBeChecked();
      await expect(major).toBeChecked();
      const card = await studentCard(page);
      expect(card.fields.find(([label]) => label === "Newest test")).toEqual(["Newest test", "Mock Test 1 · 2 Nov 2026"]);

      // Unticking down to one leaves the last ticked test disabled; once another is ticked it can go.
      await full.uncheck();
      await major.uncheck();
      await expect(mock).toBeDisabled();
      await major.check();
      await mock.uncheck();
      await expect(mock).not.toBeChecked();
      await expect(major).toBeDisabled();

      // One read feeds both the picker and the newest test line.
      expect(asked).toEqual([`/api/ai-test-insights/students/${ids.studentIds.esha}/tests`]);
    });

    test("shows a Program Manager the test picker read-only", async ({ pmPage }) => {
      await answerTestPicker(pmPage, 200, { tests: PICKER_TESTS });
      await pmPage.goto(studentUrl("esha"));

      const checkboxes = pmPage.getByRole("region", { name: "Summary" }).getByRole("checkbox");
      await expect(checkboxes).toHaveCount(3);
      for (const checkbox of await checkboxes.all()) {
        await expect(checkbox).toBeDisabled();
        await expect(checkbox).toBeChecked();
      }
    });

    test("says when the Student has no submitted Major, Full Syllabus or Mock test this year", async ({ adminPage }) => {
      await answerTestPicker(adminPage, 200, { tests: [] });
      await adminPage.goto(studentUrl("asha"));

      await expect(
        adminPage
          .getByRole("region", { name: "Summary" })
          .getByText("This student has no submitted Major, Full Syllabus or Mock test this year."),
      ).toBeVisible();
      const card = await studentCard(adminPage);
      expect(card.fields.find(([label]) => label === "Newest test")).toEqual(["Newest test", "—"]);
    });

    test('shows "Tests could not be loaded" when the warehouse is unavailable, and the rest of the page still works', async ({
      adminPage,
    }) => {
      // The picker route is left to the app, whose warehouse e2e does not have.
      await answerStudentReport(adminPage, 200, STUDENT_REPORT);
      await adminPage.goto(studentUrl("asha"));

      const summary = adminPage.getByRole("region", { name: "Summary" });
      await expect(summary.getByRole("alert")).toContainText("Tests could not be loaded");
      expect(await studentCard(adminPage)).toEqual(AI_TEST_INSIGHTS_CARDS.asha);
      const performance = adminPage.getByRole("region", { name: "Performance" });
      await expect(performance.getByRole("table").locator("tbody tr")).toHaveCount(3);

      const retried = adminPage.waitForResponse((response) => response.url().endsWith("/tests"));
      await summary.getByRole("button", { name: "Retry" }).click();
      expect((await retried).status()).toBe(502);
      await expect(summary.getByRole("alert")).toContainText("Tests could not be loaded");
    });

    test.describe("Generate", () => {
      const WAITING = "Waiting to start. This can take about 2 minutes if the server was asleep.";
      const WRITING = "Writing the Summary. This usually takes about 4 minutes.";
      const LEAVE = "You can leave this page and come back.";

      /** Opens Bhavya's page as this persona with the picker answered, ready to Generate. */
      async function openBhavya(page: Page) {
        await answerTestPicker(page, 200, { tests: PICKER_TESTS });
        await page.goto(studentUrl("bhavya"));
        const summary = page.getByRole("region", { name: "Summary" });
        await expect(summary.getByRole("checkbox", { name: /Mock Test 1/ })).toBeChecked();
        return summary;
      }

      test("records one queued request per Student, whoever clicks, and every page shows it", async ({
        page,
        browser,
      }) => {
        // Three pages open before anyone clicks: the Teacher twice, and a
        // second Teacher (seated at the CoE centre that lists Bhavya).
        await signInAs(page, AI_TEST_INSIGHTS_PERSONAS.teacher);
        const samePage = await page.context().newPage();
        const otherContext = await browser.newContext();
        const otherPage = await otherContext.newPage();
        await signInAs(otherPage, AI_TEST_INSIGHTS_PERSONAS.seatedTeacher);
        const summary = await openBhavya(page);
        const sameSummary = await openBhavya(samePage);
        const otherSummary = await openBhavya(otherPage);

        await summary.getByRole("button", { name: "Generate" }).click();
        await expect(summary.getByText(WAITING)).toBeVisible();
        await expect(summary.getByText(LEAVE)).toBeVisible();
        await expect(summary.getByText(/^\d+ s elapsed$/)).toBeVisible();
        await expect(summary.getByRole("button", { name: "Generate" })).toHaveCount(0);
        for (const checkbox of await summary.getByRole("checkbox").all()) await expect(checkbox).toBeDisabled();

        const nowSeconds = Date.now() / 1000;
        const rows = await readInsightRequests(pool, ids.studentIds.bhavya);
        expect(rows).toHaveLength(1);
        const [row] = rows;
        expect(row).toMatchObject({
          state: "queued",
          selectedTestIds: ["T9", "T7", "T4"],
          notesSnapshot: [],
          requestedByUserId: ids.personaUserIds[AI_TEST_INSIGHTS_PERSONAS.teacher.email],
          schoolId: ids.schoolId,
          programId: PROGRAM_IDS.COE,
          academicYear: CURRENT_ACADEMIC_YEAR,
        });
        expect(row.requestKey).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
        for (const time of [row.requestedAt, row.insertedAt, row.updatedAt]) {
          expect(Math.abs(time - nowSeconds)).toBeLessThan(60);
        }

        // A second Generate, from the same Teacher and from another, writes
        // nothing and shows the request already waiting, with its tests.
        await sameSummary.getByRole("button", { name: "Generate" }).click();
        await expect(sameSummary.getByText(WAITING)).toBeVisible();
        await otherSummary.getByRole("checkbox", { name: /Major Test 2/ }).uncheck();
        await otherSummary.getByRole("button", { name: "Generate" }).click();
        await expect(otherSummary.getByText(WAITING)).toBeVisible();
        for (const name of [/Mock Test 1/, /Full Syllabus Test 1/, /Major Test 2/]) {
          await expect(otherSummary.getByRole("checkbox", { name })).toBeChecked();
        }
        expect(await readInsightRequests(pool, ids.studentIds.bhavya)).toHaveLength(1);

        // The waiting state survives a reload.
        await page.reload();
        await expect(summary.getByText(WAITING)).toBeVisible();
        await expect(summary.getByRole("button", { name: "Generate" })).toHaveCount(0);

        // Once the generator claims it, a reload shows it being written.
        await markInsightRequestRunning(pool, row.requestKey);
        await page.reload();
        await expect(summary.getByText(WRITING)).toBeVisible();
        await expect(summary.getByText(LEAVE)).toBeVisible();
        await expect(summary.getByRole("button", { name: "Generate" })).toHaveCount(0);

        await otherContext.close();
      });

      test("shows no Generate to a Program Manager, Program Admin or Admin, and the create route refuses them", async ({
        pmPage,
        programAdminPage,
        adminPage,
      }) => {
        for (const viewer of [pmPage, programAdminPage, adminPage]) {
          await answerTestPicker(viewer, 200, { tests: PICKER_TESTS });
          await viewer.goto(studentUrl("esha"));
          const summary = viewer.getByRole("region", { name: "Summary" });
          await expect(summary.getByRole("checkbox", { name: /Mock Test 1/ })).toBeChecked();
          await expect(summary.getByRole("button", { name: "Generate" })).toHaveCount(0);

          const response = await viewer.request.post(`/api/ai-test-insights/students/${ids.studentIds.esha}/requests`, {
            data: { selectedTestIds: ["T9"] },
          });
          expect(response.status()).toBe(403);
        }
        expect(await readInsightRequests(pool, ids.studentIds.esha)).toHaveLength(0);
      });

      test("shows a viewer a request in progress", async ({ pmPage }) => {
        // Chirag's fixture request is running.
        await answerTestPicker(pmPage, 200, { tests: PICKER_TESTS });
        await pmPage.goto(studentUrl("chirag"));

        const summary = pmPage.getByRole("region", { name: "Summary" });
        await expect(summary.getByText(WRITING)).toBeVisible();
        await expect(summary.getByRole("button", { name: "Generate" })).toHaveCount(0);
      });
    });

    // A request that ended without a Summary (#561): the reason in plain
    // words, and "Try again", which sends the same tests again.
    test.describe("No Summary", () => {
      const WAITING = "Waiting to start. This can take about 2 minutes if the server was asleep.";
      const NO_SUMMARY = "No Summary could be made";
      const NO_CATEGORY = "This student has no category on record. Add it in Edit Student, then try again.";
      const INTERRUPTED = "The run was interrupted.";
      const GENERAL = "Something went wrong while writing the Summary.";

      test("says why after every reload, and Try again makes one new request with the same tests", async ({
        page,
        pmPage,
      }) => {
        // Divya's fixture request failed with a code the table does not hold.
        // The picker stays usable under it: the Teacher picks tests and Generates.
        await signInAs(page, AI_TEST_INSIGHTS_PERSONAS.teacher);
        await answerTestPicker(page, 200, { tests: PICKER_TESTS });
        await page.goto(studentUrl("divya"));
        const summary = page.getByRole("region", { name: "Summary" });
        const tryAgain = summary.getByRole("button", { name: "Try again" });
        await expect(summary.getByText(GENERAL, { exact: true })).toBeVisible();
        await summary.getByRole("checkbox", { name: /Full Syllabus Test 1/ }).uncheck();
        await summary.getByRole("button", { name: "Generate" }).click();
        await expect(summary.getByText(WAITING)).toBeVisible();
        const fixtureRows = await readInsightRequests(pool, ids.studentIds.divya);
        const first = fixtureRows[fixtureRows.length - 1];
        expect(first).toMatchObject({ state: "queued", selectedTestIds: ["T9", "T4"] });

        // No data, for a Student with no category.
        await endInsightRequestWithoutSummary(pool, first.requestKey, "no_data", "missing_category_for_cutoff");
        await page.reload();
        await expect(summary.getByText(NO_SUMMARY, { exact: true })).toBeVisible();
        await expect(summary.getByText(NO_CATEGORY, { exact: true })).toBeVisible();
        const endedFirst = (await readInsightRequests(pool, ids.studentIds.divya)).find(
          (row) => row.requestKey === first.requestKey,
        );
        expect(endedFirst).toMatchObject({ state: "no_data", outcomeCode: "missing_category_for_cutoff" });

        // Try again: no confirmation, one new queued row with the same tests,
        // and the earlier row left as it was.
        await tryAgain.click();
        await expect(summary.getByText(WAITING)).toBeVisible();
        await expect(tryAgain).toHaveCount(0);
        const afterFirstTry = await readInsightRequests(pool, ids.studentIds.divya);
        expect(afterFirstTry).toHaveLength(fixtureRows.length + 1);
        expect(afterFirstTry.find((row) => row.requestKey === first.requestKey)).toEqual(endedFirst);
        const second = afterFirstTry[afterFirstTry.length - 1];
        expect(second.requestKey).not.toBe(first.requestKey);
        expect(second).toMatchObject({ state: "queued", outcomeCode: null, selectedTestIds: ["T9", "T4"] });

        // Failed, interrupted.
        await endInsightRequestWithoutSummary(pool, second.requestKey, "failed", "interrupted");
        await page.reload();
        await expect(summary.getByText(INTERRUPTED, { exact: true })).toBeVisible();
        await expect(summary.getByText(NO_SUMMARY, { exact: true })).toHaveCount(0);
        await expect(tryAgain).toBeVisible();

        // Failed, with a code the table does not hold.
        await tryAgain.click();
        await expect(summary.getByText(WAITING)).toBeVisible();
        const afterSecondTry = await readInsightRequests(pool, ids.studentIds.divya);
        expect(afterSecondTry).toHaveLength(fixtureRows.length + 2);
        const third = afterSecondTry[afterSecondTry.length - 1];
        expect(third).toMatchObject({ state: "queued", selectedTestIds: ["T9", "T4"] });
        await endInsightRequestWithoutSummary(pool, third.requestKey, "failed", "llm_quota_exhausted");
        await page.reload();
        await expect(summary.getByText(GENERAL, { exact: true })).toBeVisible();
        await expect(summary.getByText(INTERRUPTED, { exact: true })).toHaveCount(0);
        await expect(tryAgain).toBeVisible();

        // A viewer, in a browser of their own, sees the reason and no Try again.
        await answerTestPicker(pmPage, 200, { tests: PICKER_TESTS });
        await pmPage.goto(studentUrl("divya"));
        const viewerSummary = pmPage.getByRole("region", { name: "Summary" });
        await expect(viewerSummary.getByText(GENERAL, { exact: true })).toBeVisible();
        await expect(viewerSummary.getByRole("button", { name: "Try again" })).toHaveCount(0);
        await expect(viewerSummary.getByRole("button", { name: "Generate" })).toHaveCount(0);
      });
    });

    // Delivery to AI Mentorship Guide (#562): after the row is written the
    // LMS wakes the generator and enqueues the request. The fake generator
    // stands in for it; Esha has no request, and each test removes the ones it
    // made.
    test.describe("Delivery to AI Mentorship Guide", () => {
      const WAITING = "Waiting to start. This can take about 2 minutes if the server was asleep.";
      const GENERAL = "Something went wrong while writing the Summary.";
      // The fake's settings, written by hand (fake-ai-mentorship-guide.json).
      const BEARER = "Bearer e2e-fake-ai-test-insights-enqueue-secret";
      const BODY = '{"environment":"staging"}';

      test.beforeEach(async () => {
        await resetFakeAiMentorshipGuide();
      });

      test.afterEach(async () => {
        await resetFakeAiMentorshipGuide();
        await removeInsightRequestsMadeBySpecs(pool, ids.studentIds.esha);
      });

      test("wakes the generator and enqueues the request once, with the secret and the environment, and it stays queued", async ({
        page,
      }) => {
        const summary = await generateForEsha(page);
        await expect(summary.getByText(WAITING)).toBeVisible();

        const rows = await readInsightRequests(pool, ids.studentIds.esha);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ state: "queued", outcomeCode: null, finishedAt: null });
        expect(await fakeAiMentorshipGuideCalls()).toEqual([
          { kind: "wake", requestKey: null, authorization: null, body: "", status: 202 },
          { kind: "enqueue", requestKey: rows[0].requestKey, authorization: BEARER, body: BODY, status: 202 },
        ]);
      });

      test("keeps the request queued and waiting while the generator is asleep, after a reload too", async ({ page }) => {
        await steerFakeAiMentorshipGuide({ enqueue: "asleep" });

        const summary = await generateForEsha(page);
        await expect(summary.getByText(WAITING)).toBeVisible();
        const rows = await readInsightRequests(pool, ids.studentIds.esha);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ state: "queued", outcomeCode: null });
        const enqueues = (await fakeAiMentorshipGuideCalls()).filter((call) => call.kind === "enqueue");
        expect(enqueues).toEqual([
          { kind: "enqueue", requestKey: rows[0].requestKey, authorization: BEARER, body: BODY, status: 503 },
        ]);

        await page.reload();
        await expect(summary.getByText(WAITING)).toBeVisible();
        await expect(summary.getByRole("button", { name: "Generate" })).toHaveCount(0);
        expect(await readInsightRequests(pool, ids.studentIds.esha)).toEqual(rows);
      });

      test("marks a request the generator rejects failed, and the card offers Try again", async ({ page }) => {
        await steerFakeAiMentorshipGuide({ enqueue: "reject", status: 422 });

        const summary = await generateForEsha(page);
        await expect(summary.getByText(GENERAL, { exact: true })).toBeVisible();
        await expect(summary.getByRole("button", { name: "Try again" })).toBeVisible();
        await expect(summary.getByText(WAITING)).toHaveCount(0);

        const nowSeconds = Date.now() / 1000;
        const rows = await readInsightRequests(pool, ids.studentIds.esha);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ state: "failed", outcomeCode: "enqueue_rejected" });
        expect(Math.abs((rows[0].finishedAt as number) - nowSeconds)).toBeLessThan(60);
        expect(Math.abs(rows[0].updatedAt - nowSeconds)).toBeLessThan(60);

        await page.reload();
        await expect(summary.getByText(GENERAL, { exact: true })).toBeVisible();
        await expect(summary.getByRole("button", { name: "Try again" })).toBeVisible();
      });

      // The page follows a request by itself (#563): it polls every 10
      // seconds while the request is queued or running, and a Teacher's poll
      // re-delivers a request whose first enqueue call was missed.
      test.describe("Following a request", () => {
        const WRITING = "Writing the Summary. This usually takes about 4 minutes.";
        const NO_SUMMARY = "No Summary could be made";
        const NO_CATEGORY = "This student has no category on record. Add it in Edit Student, then try again.";
        const INTERRUPTED = "The run was interrupted.";
        // Up to two 10-second polls.
        const POLLED = { timeout: 25_000 };

        const enqueueCalls = async () => (await fakeAiMentorshipGuideCalls()).filter((call) => call.kind === "enqueue");
        const statusPath = (requestKey: string) =>
          `/api/ai-test-insights/students/${ids.studentIds.esha}/requests/${requestKey}`;

        test("re-delivers a request the asleep generator missed, on a Teacher's poll only, and the page moves to writing", async ({
          page,
          pmPage,
        }) => {
          test.slow();
          await steerFakeAiMentorshipGuide({ enqueue: "asleep" });
          const summary = await generateForEsha(page);
          await expect(summary.getByText(WAITING)).toBeVisible();
          const [request] = await readInsightRequests(pool, ids.studentIds.esha);
          expect(await enqueueCalls()).toHaveLength(1);

          // The generator wakes. The Teacher leaves; the request was last
          // touched over 30 seconds ago (back-dated, so as not to wait).
          await steerFakeAiMentorshipGuide({ enqueue: "accept", run: "hold" });
          await page.goto("about:blank");
          await backdateInsightRequestUpdate(pool, request.requestKey, 60);

          // A viewer's poll never re-delivers.
          await answerTestPicker(pmPage, 200, { tests: PICKER_TESTS });
          const viewerPoll = pmPage.waitForResponse(
            (response) => new URL(response.url()).pathname === statusPath(request.requestKey),
            POLLED,
          );
          await pmPage.goto(studentUrl("esha"));
          await expect(pmPage.getByRole("region", { name: "Summary" }).getByText(WAITING)).toBeVisible();
          expect((await viewerPoll).status()).toBe(200);
          expect(await enqueueCalls()).toHaveLength(1);
          await pmPage.goto("about:blank");

          // The Teacher's page polls, re-delivers once, and the generator
          // claims the request: waiting, then writing, with no reload.
          await page.goto(studentUrl("esha"));
          await expect(summary.getByText(WAITING)).toBeVisible();
          await expect(summary.getByText(WRITING)).toBeVisible(POLLED);
          await expect(summary.getByText(WAITING)).toHaveCount(0);
          expect(await enqueueCalls()).toEqual([
            { kind: "enqueue", requestKey: request.requestKey, authorization: BEARER, body: BODY, status: 503 },
            { kind: "enqueue", requestKey: request.requestKey, authorization: BEARER, body: BODY, status: 202 },
          ]);
          const nowSeconds = Date.now() / 1000;
          const [claimed] = await readInsightRequests(pool, ids.studentIds.esha);
          expect(claimed).toMatchObject({ requestKey: request.requestKey, state: "running", outcomeCode: null });
          expect(Math.abs((claimed.startedAt as number) - nowSeconds)).toBeLessThan(60);
          expect(Math.abs(claimed.updatedAt - nowSeconds)).toBeLessThan(60);

          // Running survives a reload.
          await page.reload();
          await expect(summary.getByText(WRITING)).toBeVisible();
          await expect(summary.getByRole("button", { name: "Generate" })).toHaveCount(0);
        });

        test("shows why a request ended without a Summary, and Try again, with no reload", async ({ page }) => {
          test.slow();
          await steerFakeAiMentorshipGuide({ enqueue: "accept", run: "hold" });
          const summary = await generateForEsha(page);
          const tryAgain = summary.getByRole("button", { name: "Try again" });
          await expect(summary.getByText(WRITING)).toBeVisible(POLLED);
          const [first] = await readInsightRequests(pool, ids.studentIds.esha);
          expect(first.state).toBe("running");

          // The generator ends it with no data.
          await endFakeAiMentorshipGuideRequest(first.requestKey, {
            state: "no_data",
            outcomeCode: "missing_category_for_cutoff",
          });
          await expect(summary.getByText(NO_SUMMARY, { exact: true })).toBeVisible(POLLED);
          await expect(summary.getByText(NO_CATEGORY, { exact: true })).toBeVisible();
          await expect(tryAgain).toBeVisible();
          await expect(summary.getByText(WRITING)).toHaveCount(0);

          // Try again, and this time the generator fails it as soon as it starts.
          await steerFakeAiMentorshipGuide({ enqueue: "accept", run: "failed", outcomeCode: "interrupted" });
          await tryAgain.click();
          await expect(summary.getByText(INTERRUPTED, { exact: true })).toBeVisible(POLLED);
          await expect(tryAgain).toBeVisible();
          await expect(summary.getByText(NO_SUMMARY, { exact: true })).toHaveCount(0);

          const nowSeconds = Date.now() / 1000;
          const rows = await readInsightRequests(pool, ids.studentIds.esha);
          expect(rows).toHaveLength(2);
          expect(rows[0]).toMatchObject({ state: "no_data", outcomeCode: "missing_category_for_cutoff" });
          expect(rows[1]).toMatchObject({ state: "failed", outcomeCode: "interrupted", selectedTestIds: ["T9", "T7", "T4"] });
          for (const row of rows) {
            expect(Math.abs((row.finishedAt as number) - nowSeconds)).toBeLessThan(90);
            expect(Math.abs((row.startedAt as number) - nowSeconds)).toBeLessThan(90);
          }
        });
      });

      // A stalled request (#566): one still queued or running 20 minutes after
      // it was made reads as failed with timed_out. A read leaves the row as
      // it is; the next Generate ("Try again") closes it. Requests are
      // back-dated, so as not to wait 20 minutes.
      test.describe("A request that stalled", () => {
        const WRITING = "Writing the Summary. This usually takes about 4 minutes.";
        const TIMED_OUT = "The Summary took too long and was stopped.";
        // Up to two 10-second polls.
        const POLLED = { timeout: 25_000 };
        const statusPath = (requestKey: string) =>
          `/api/ai-test-insights/students/${ids.studentIds.esha}/requests/${requestKey}`;

        test("shows a request 20 minutes old as failed with Try again, after a reload too, and Try again closes it and makes one new request", async ({
          page,
        }) => {
          test.slow();
          await steerFakeAiMentorshipGuide({ enqueue: "accept", run: "hold" });
          const summary = await generateForEsha(page);
          const tryAgain = summary.getByRole("button", { name: "Try again" });
          await expect(summary.getByText(WRITING)).toBeVisible(POLLED);
          const [stalled] = await readInsightRequests(pool, ids.studentIds.esha);
          expect(stalled).toMatchObject({ state: "running", selectedTestIds: ["T9", "T7", "T4"] });

          // The page is still following it: the next poll reads it as failed,
          // and the card stops polling.
          await backdateInsightRequest(pool, stalled.requestKey, 20);
          await expect(summary.getByText(TIMED_OUT, { exact: true })).toBeVisible(POLLED);
          await expect(tryAgain).toBeVisible();
          await expect(summary.getByText(WRITING)).toHaveCount(0);
          let polls = 0;
          page.on("request", (request) => {
            if (new URL(request.url()).pathname === statusPath(stalled.requestKey)) polls += 1;
          });
          await page.waitForTimeout(12_000);
          expect(polls).toBe(0);

          // A reload shows the same, and no read changed the row.
          await page.reload();
          await expect(summary.getByText(TIMED_OUT, { exact: true })).toBeVisible();
          await expect(tryAgain).toBeVisible();
          expect(await readInsightRequests(pool, ids.studentIds.esha)).toEqual([
            expect.objectContaining({ requestKey: stalled.requestKey, state: "running", outcomeCode: null, finishedAt: null }),
          ]);

          // Try again: the stalled row ends failed with timed_out, and exactly
          // one new row is made with the same tests.
          await steerFakeAiMentorshipGuide({ enqueue: "accept" });
          await tryAgain.click();
          await expect(summary.getByText("Waiting to start. This can take about 2 minutes if the server was asleep.")).toBeVisible();
          await expect(tryAgain).toHaveCount(0);
          const nowSeconds = Date.now() / 1000;
          const rows = await readInsightRequests(pool, ids.studentIds.esha);
          expect(rows).toHaveLength(2);
          expect(rows[0]).toMatchObject({ requestKey: stalled.requestKey, state: "failed", outcomeCode: "timed_out" });
          expect(Math.abs((rows[0].finishedAt as number) - nowSeconds)).toBeLessThan(60);
          expect(Math.abs(rows[0].updatedAt - nowSeconds)).toBeLessThan(60);
          expect(rows[1].requestKey).not.toBe(stalled.requestKey);
          expect(rows[1]).toMatchObject({ state: "queued", outcomeCode: null, selectedTestIds: ["T9", "T7", "T4"] });
        });

        test("re-delivers nothing on a Teacher's poll of a stalled queued request", async ({ page }) => {
          await steerFakeAiMentorshipGuide({ enqueue: "asleep" });
          const summary = await generateForEsha(page);
          await expect(summary.getByText("Waiting to start. This can take about 2 minutes if the server was asleep.")).toBeVisible();
          const [stalled] = await readInsightRequests(pool, ids.studentIds.esha);
          await page.goto("about:blank");
          // Last touched long enough ago for a re-delivery, and made 20 minutes ago.
          await backdateInsightRequestUpdate(pool, stalled.requestKey, 60);
          await backdateInsightRequest(pool, stalled.requestKey, 20);
          await resetFakeAiMentorshipGuide();

          const response = await page.request.get(statusPath(stalled.requestKey));

          expect(response.status()).toBe(200);
          expect((await response.json()).request).toMatchObject({
            requestKey: stalled.requestKey,
            state: "failed",
            outcomeCode: "timed_out",
          });
          expect(await fakeAiMentorshipGuideCalls()).toEqual([]);
          const [row] = await readInsightRequests(pool, ids.studentIds.esha);
          expect(row).toMatchObject({ state: "queued", outcomeCode: null, finishedAt: null });
        });

        test("shows the Summary when the generator finishes a stalled request nobody retried", async ({ page }) => {
          test.slow();
          await steerFakeAiMentorshipGuide({ enqueue: "accept", run: "hold" });
          const summary = await generateForEsha(page);
          await expect(summary.getByText(WRITING)).toBeVisible(POLLED);
          const [stalled] = await readInsightRequests(pool, ids.studentIds.esha);
          await backdateInsightRequest(pool, stalled.requestKey, 20);
          await page.reload();
          await expect(summary.getByText(TIMED_OUT, { exact: true })).toBeVisible();

          // The generator finishes it late; nobody pressed Try again.
          await endFakeAiMentorshipGuideRequest(stalled.requestKey, { state: "completed" });
          await page.reload();
          const text = summary.getByRole("article", { name: "Summary text" });
          await expect(text.getByRole("heading", { name: "Where the student stands" })).toBeVisible();
          await expect(summary.getByText(TIMED_OUT, { exact: true })).toHaveCount(0);
          await expect(summary.getByRole("link", { name: "Download PDF" })).toBeVisible();
          const rows = await readInsightRequests(pool, ids.studentIds.esha);
          expect(rows).toHaveLength(1);
          expect(rows[0]).toMatchObject({ requestKey: stalled.requestKey, state: "completed", outcomeCode: null });
        });
      });

      // A finished request (#564): the card reads the Summary text from
      // the fake's object store through the summary route and shows it
      // formatted, with the tests it was made from, who asked and when.
      // "Download PDF" (#565) saves the fixed PDF the fake "uploaded".
      test.describe("Summary", () => {
        // Up to two 10-second polls.
        const POLLED = { timeout: 25_000 };
        // The fixed Test Insight's headings and table, written by hand
        // (fake-ai-test-insight.json).
        const TABLE_ROWS = [
          "Subject Mock Test 1 Major Test 2",
          "Physics 62 48",
          "Chemistry 51 50",
          "Mathematics 70 66",
        ];

        const enqueueOrWakeCalls = async () => (await fakeAiMentorshipGuideCalls()).length;
        const summaryRoute = (requestKey: string) =>
          `/api/ai-test-insights/students/${ids.studentIds.esha}/requests/${requestKey}/summary`;

        /**
         * Downloads the PDF through the card's "Download PDF" link (#565) and
         * checks it holds the fixed PDF bytes, saved under `fileName`.
         */
        async function expectFixedPdfDownload(page: Page, summary: ReturnType<Page["getByRole"]>, fileName: string) {
          const [download] = await Promise.all([
            page.waitForEvent("download"),
            summary.getByRole("link", { name: "Download PDF" }).click(),
          ]);
          expect(download.suggestedFilename()).toBe(fileName);
          const bytes = await readFile((await download.path())!);
          expect(bytes.equals(Buffer.from(FAKE_TEST_INSIGHT.pdf, "latin1"))).toBe(true);
        }

        /** Checks the card shows the fixed Test Insight as formatted text. */
        async function expectFixedText(summary: ReturnType<Page["getByRole"]>, options?: { timeout: number }) {
          const text = summary.getByRole("article", { name: "Summary text" });
          await expect(text.getByRole("heading", { name: "Where the student stands" })).toBeVisible(options);
          await expect(text.getByRole("heading", { name: "Next steps" })).toBeVisible();
          await expect(text.getByRole("listitem").first()).toHaveText("Physics rose from 48 to 62 across the two tests.");
          const rows = await text.getByRole("table").getByRole("row").allInnerTexts();
          expect(rows.map((row) => row.split(/\s+/).join(" ").trim())).toEqual(TABLE_ROWS);
        }

        test("shows the finished Summary by itself, and again after a reload without waking the generator", async ({
          page,
        }) => {
          test.slow();
          await steerFakeAiMentorshipGuide({ enqueue: "accept", run: "complete" });
          const summary = await generateForEsha(page);

          // The fake completes it; the page shows it with no reload.
          await expectFixedText(summary, POLLED);
          await expect(
            summary.getByText("Made from: Mock Test 1, Full Syllabus Test 1, Major Test 2", { exact: true }),
          ).toBeVisible();
          await expect(summary.getByRole("button", { name: "Generate" })).toBeVisible();

          // The fake wrote what AI Mentorship Guide writes.
          const [request] = await readInsightRequests(pool, ids.studentIds.esha);
          expect(request).toMatchObject({ state: "completed", outcomeCode: null, selectedTestIds: ["T9", "T7", "T4"] });
          const item = await readInsightRequestItem(pool, request.requestKey);
          expect(item).not.toBeNull();
          const folder = `acad-mentorship/staging/items/${item!.itemId}`;
          expect(item).toMatchObject({ studentId: ids.studentIds.esha, status: "completed", sessionStatus: "completed" });
          expect(item!.files).toEqual([
            {
              fileKind: "report",
              logicalPath: "output/final-report.md",
              s3Key: `${folder}/output/final-report.md`,
              mimeType: "text/markdown",
              byteSize: Buffer.byteLength(FAKE_TEST_INSIGHT.markdown),
            },
            {
              fileKind: "report_pdf",
              logicalPath: "output/report.pdf",
              s3Key: `${folder}/output/report.pdf`,
              mimeType: "application/pdf",
              byteSize: Buffer.byteLength(FAKE_TEST_INSIGHT.pdf),
            },
          ]);
          const response = await page.request.get(summaryRoute(request.requestKey));
          expect(response.status()).toBe(200);
          expect(await response.json()).toEqual({ markdown: FAKE_TEST_INSIGHT.markdown });

          // Who asked and when: the request's time, set to a known moment
          // (05:30 UTC is 11:00 in India).
          await pool.query(
            `UPDATE ai_test_insight_requests SET requested_at = '2026-11-27 05:30:00' WHERE request_key = $1`,
            [request.requestKey],
          );
          const callsBefore = await enqueueOrWakeCalls();
          await page.reload();
          await expectFixedText(summary);
          await expect(
            summary.getByText("Made from: Mock Test 1, Full Syllabus Test 1, Major Test 2", { exact: true }),
          ).toBeVisible();
          await expect(
            summary.getByText("Asked for by E2E ATI Teacher on 27 Nov 2026, 11:00", { exact: true }),
          ).toBeVisible();

          // The PDF the generator made, named by the Student's id and the
          // request's date, never the Student's name.
          await expectFixedPdfDownload(page, summary, `ai-summary-${ids.studentIds.esha}-2026-11-27.pdf`);
          expect(await enqueueOrWakeCalls()).toBe(callsBefore);
        });

        // Review finding 2 (#573): a PDF route answer that is not a redirect
        // keeps the Student page and says so, with Retry.
        test("keeps the Student page when the PDF cannot be read, and Retry downloads it once it can", async ({ page }) => {
          test.slow();
          await steerFakeAiMentorshipGuide({ enqueue: "accept", run: "complete" });
          const summary = await generateForEsha(page);
          await expectFixedText(summary, POLLED);
          const [request] = await readInsightRequests(pool, ids.studentIds.esha);
          const studentPage = page.url();
          // The PDF's key now lies outside the Item's folder: the route answers 502.
          const moveKey = (sql: string) =>
            pool.query(
              `UPDATE acad_mentorship_inference_item_files f SET s3_key = ${sql}
               FROM ai_test_insight_requests r
               WHERE r.request_key = $1 AND f.item_id = r.inference_item_id AND f.file_kind = 'report_pdf'`,
              [request.requestKey],
            );
          await moveKey(`'elsewhere/' || f.s3_key`);

          await summary.getByRole("link", { name: "Download PDF" }).click();

          const alert = summary.getByRole("alert");
          await expect(alert).toHaveText(/The PDF could not be downloaded\. Please try again\./);
          expect(page.url()).toBe(studentPage);
          await expectFixedText(summary);

          // Back in the folder: drop the 10-character "elsewhere/".
          await moveKey("substring(f.s3_key from 11)");
          const [download] = await Promise.all([
            page.waitForEvent("download"),
            alert.getByRole("button", { name: "Retry" }).click(),
          ]);
          expect(download.suggestedFilename()).toMatch(new RegExp(`^ai-summary-${ids.studentIds.esha}-\\d{4}-\\d{2}-\\d{2}\\.pdf$`));
          const bytes = await readFile((await download.path())!);
          expect(bytes.equals(Buffer.from(FAKE_TEST_INSIGHT.pdf, "latin1"))).toBe(true);
          await expect(summary.getByRole("alert")).toHaveCount(0);
          expect(page.url()).toBe(studentPage);
        });

        test("shows a Program Manager, Program Admin and Admin the Summary and its PDF, with no Generate", async ({
          browser,
          pmPage,
          programAdminPage,
          adminPage,
        }) => {
          test.slow();
          await steerFakeAiMentorshipGuide({ enqueue: "accept", run: "complete" });
          // The Teacher asks in a browser of their own: adminPage is the test's `page`.
          const teacherContext = await browser.newContext();
          const teacherSummary = await generateForEsha(await teacherContext.newPage());
          await expectFixedText(teacherSummary, POLLED);
          await teacherContext.close();
          // 20:30 UTC on 27 Nov is 28 Nov in India.
          const [request] = await readInsightRequests(pool, ids.studentIds.esha);
          await pool.query(
            `UPDATE ai_test_insight_requests SET requested_at = '2026-11-27 20:30:00' WHERE request_key = $1`,
            [request.requestKey],
          );
          const callsBefore = await enqueueOrWakeCalls();

          for (const viewer of [pmPage, programAdminPage, adminPage]) {
            await answerTestPicker(viewer, 200, { tests: PICKER_TESTS });
            await viewer.goto(studentUrl("esha"));
            const summary = viewer.getByRole("region", { name: "Summary" });
            await expectFixedText(summary);
            await expect(
              summary.getByText("Made from: Mock Test 1, Full Syllabus Test 1, Major Test 2", { exact: true }),
            ).toBeVisible();
            await expect(summary.getByText(/^Asked for by E2E ATI Teacher on /)).toBeVisible();
            await expect(summary.getByRole("button", { name: "Generate" })).toHaveCount(0);
            // The ticked tests are the Summary's tests, which reads "Generate again" for a Teacher (#567).
            for (const name of [/Mock Test 1/, /Full Syllabus Test 1/, /Major Test 2/]) {
              await expect(summary.getByRole("checkbox", { name })).toBeChecked();
            }
            await expect(summary.getByRole("button", { name: "Generate again" })).toHaveCount(0);
            await expectFixedPdfDownload(viewer, summary, `ai-summary-${ids.studentIds.esha}-2026-11-28.pdf`);
          }
          expect(await enqueueOrWakeCalls()).toBe(callsBefore);
        });

        // The same tests again (#567): the existing Summary comes back at
        // once, and "Generate again" asks to confirm before a new request.
        test("shows the existing Summary for the same tests with no new row, and Generate again makes exactly one", async ({
          page,
        }) => {
          test.slow();
          const EXISTS = "A Summary for these tests already exists";
          const CONFIRM =
            "This keeps the earlier Summary and writes a new one for these tests. It takes about 4 minutes.";
          await steerFakeAiMentorshipGuide({ enqueue: "accept", run: "complete" });
          // A second tab of the same Teacher, opened before the first Generate: it shows no request.
          await signInAs(page, AI_TEST_INSIGHTS_PERSONAS.teacher);
          const staleTab = await page.context().newPage();
          await answerTestPicker(staleTab, 200, { tests: PICKER_TESTS });
          await staleTab.goto(studentUrl("esha"));
          const staleSummary = staleTab.getByRole("region", { name: "Summary" });
          await expect(staleSummary.getByRole("checkbox", { name: /Mock Test 1/ })).toBeChecked();

          const summary = await generateForEsha(page);
          await expectFixedText(summary, POLLED);
          // The ticked tests are the shown Summary's tests.
          await expect(summary.getByRole("button", { name: "Generate again" })).toBeVisible();
          await expect(summary.getByRole("button", { name: "Generate", exact: true })).toHaveCount(0);
          const [earlier] = await readInsightRequests(pool, ids.studentIds.esha);
          expect(earlier).toMatchObject({ state: "completed", selectedTestIds: ["T9", "T7", "T4"] });
          const callsBefore = await enqueueOrWakeCalls();

          // Generate for the same tests in the stale tab: the existing Summary, no new row, no call.
          await staleSummary.getByRole("button", { name: "Generate", exact: true }).click();
          await expect(staleSummary.getByText(EXISTS, { exact: true })).toBeVisible();
          await expectFixedText(staleSummary);
          await expect(staleSummary.getByRole("button", { name: "Generate again" })).toBeVisible();
          expect(await readInsightRequests(pool, ids.studentIds.esha)).toEqual([earlier]);
          expect(await enqueueOrWakeCalls()).toBe(callsBefore);

          // Generate again asks first; Cancel sends nothing.
          await steerFakeAiMentorshipGuide({ enqueue: "accept" });
          await staleSummary.getByRole("button", { name: "Generate again" }).click();
          const confirmation = staleTab.getByRole("dialog", { name: "Generate again?" });
          await expect(confirmation.getByText(CONFIRM, { exact: true })).toBeVisible();
          await confirmation.getByRole("button", { name: "Cancel" }).click();
          await expect(confirmation).toHaveCount(0);
          expect(await readInsightRequests(pool, ids.studentIds.esha)).toEqual([earlier]);
          expect(await enqueueOrWakeCalls()).toBe(callsBefore);

          // Confirm makes exactly one new request and leaves the earlier one completed.
          await staleSummary.getByRole("button", { name: "Generate again" }).click();
          await confirmation.getByRole("button", { name: "Generate again" }).click();
          await expect(
            staleSummary.getByText("Waiting to start. This can take about 2 minutes if the server was asleep."),
          ).toBeVisible();
          await expect(staleSummary.getByText(EXISTS, { exact: true })).toHaveCount(0);
          const rows = await readInsightRequests(pool, ids.studentIds.esha);
          expect(rows).toHaveLength(2);
          expect(rows[0]).toEqual(earlier);
          expect(rows[1]).toMatchObject({ state: "queued", selectedTestIds: ["T9", "T7", "T4"] });
          expect(rows[1].requestKey).not.toBe(earlier.requestKey);
        });

        // Review finding 1 (#573): "Generate again" made a request that
        // stalled, and an earlier Summary of the same tests exists. Try
        // again closes the stalled request and makes a new one; it never
        // answers with the earlier Summary.
        test("Try again after a stalled Generate again closes it and makes one new request", async ({ page }) => {
          test.slow();
          await steerFakeAiMentorshipGuide({ enqueue: "accept", run: "complete" });
          const summary = await generateForEsha(page);
          await expectFixedText(summary, POLLED);
          // Made well before the stalled one, so the stalled one stays the latest.
          await backdateInsightRequest(pool, (await readInsightRequests(pool, ids.studentIds.esha))[0].requestKey, 40);
          const [earlier] = await readInsightRequests(pool, ids.studentIds.esha);

          await steerFakeAiMentorshipGuide({ enqueue: "asleep" });
          await summary.getByRole("button", { name: "Generate again" }).click();
          await page.getByRole("dialog", { name: "Generate again?" }).getByRole("button", { name: "Generate again" }).click();
          await expect(
            summary.getByText("Waiting to start. This can take about 2 minutes if the server was asleep."),
          ).toBeVisible();
          const stalled = (await readInsightRequests(pool, ids.studentIds.esha))[1];
          await page.goto("about:blank");
          await backdateInsightRequest(pool, stalled.requestKey, 20);
          await answerTestPicker(page, 200, { tests: PICKER_TESTS });
          await page.goto(studentUrl("esha"));
          await expect(summary.getByText("The Summary took too long and was stopped.", { exact: true })).toBeVisible();

          await steerFakeAiMentorshipGuide({ enqueue: "accept" });
          await summary.getByRole("button", { name: "Try again" }).click();

          await expect(
            summary.getByText("Waiting to start. This can take about 2 minutes if the server was asleep."),
          ).toBeVisible();
          await expect(summary.getByText("A Summary for these tests already exists", { exact: true })).toHaveCount(0);
          const rows = await readInsightRequests(pool, ids.studentIds.esha);
          expect(rows).toHaveLength(3);
          expect(rows[0]).toEqual(earlier);
          expect(rows[1]).toMatchObject({ requestKey: stalled.requestKey, state: "failed", outcomeCode: "timed_out" });
          expect(rows[2]).toMatchObject({ state: "queued", outcomeCode: null, selectedTestIds: ["T9", "T7", "T4"] });
        });

        test("makes a new request for a different set of tests with no confirmation", async ({ page }) => {
          test.slow();
          await steerFakeAiMentorshipGuide({ enqueue: "accept", run: "complete" });
          const summary = await generateForEsha(page);
          await expectFixedText(summary, POLLED);

          await steerFakeAiMentorshipGuide({ enqueue: "accept" });
          await summary.getByRole("checkbox", { name: /Full Syllabus Test 1/ }).uncheck();
          await summary.getByRole("button", { name: "Generate", exact: true }).click();
          await expect(
            summary.getByText("Waiting to start. This can take about 2 minutes if the server was asleep."),
          ).toBeVisible();
          await expect(page.getByRole("dialog")).toHaveCount(0);
          const rows = await readInsightRequests(pool, ids.studentIds.esha);
          expect(rows.map((row) => [row.state, row.selectedTestIds])).toEqual([
            ["completed", ["T9", "T7", "T4"]],
            ["queued", ["T9", "T4"]],
          ]);
        });

        // The picker lists tests by their newest sitting, so after a re-sit the
        // same tests can come in another order than they were stored (a stale
        // tab sends them with no confirmation). Postgres still finds the
        // existing Summary: no new row, no call.
        test("answers existing for the same tests sent in another order, with no new row", async ({ page }) => {
          test.slow();
          await steerFakeAiMentorshipGuide({ enqueue: "accept", run: "complete" });
          await signInAs(page, AI_TEST_INSIGHTS_PERSONAS.teacher);
          await answerTestPicker(page, 200, { tests: PICKER_TESTS });
          await page.goto(studentUrl("esha"));
          const summary = page.getByRole("region", { name: "Summary" });
          await summary.getByRole("checkbox", { name: /Full Syllabus Test 1/ }).uncheck();
          await summary.getByRole("button", { name: "Generate", exact: true }).click();
          await expectFixedText(summary, POLLED);
          const [earlier] = await readInsightRequests(pool, ids.studentIds.esha);
          expect(earlier).toMatchObject({ state: "completed", selectedTestIds: ["T9", "T4"] });
          await steerFakeAiMentorshipGuide({ enqueue: "accept" });
          const callsBefore = await enqueueOrWakeCalls();

          const response = await page.request.post(`/api/ai-test-insights/students/${ids.studentIds.esha}/requests`, {
            data: { selectedTestIds: ["T4", "T9"] },
          });

          expect(response.status()).toBe(200);
          expect(await response.json()).toMatchObject({
            outcome: "existing",
            request: { requestKey: earlier.requestKey, selectedTestIds: ["T9", "T4"] },
          });
          expect(await readInsightRequests(pool, ids.studentIds.esha)).toEqual([earlier]);
          expect(await enqueueOrWakeCalls()).toBe(callsBefore);
        });

        // "View Summary" in History (#577): every Test Insight in the
        // timeline opens in place through part 1's summary and PDF routes, so
        // generating again no longer hides an earlier Summary.
        test.describe("From History", () => {
          const CONCERN = "Loses marks on rotational motion [e2e-577]";
          const ACTIONS = "Two torque worksheets a week [e2e-577]";
          const sessionsRoute = () => `/api/ai-test-insights/students/${ids.studentIds.esha}/sessions`;
          const history = (page: Page) => page.getByRole("region", { name: "History" });
          /** The History entry (list item) that holds `text`. */
          const entryWith = (page: Page, text: string) =>
            history(page).getByRole("listitem").filter({ hasText: text });
          const setRequestedAt = (requestKey: string, at: string) =>
            pool.query(`UPDATE ai_test_insight_requests SET requested_at = $2 WHERE request_key = $1`, [requestKey, at]);

          /**
           * Counts the page's answered reads of one request's summary route and
           * status route from now on. `next dev` mounts each effect twice and
           * aborts the first fetch, so only finished requests count.
           */
          function countRequestReads(page: Page, requestKey: string) {
            const reads = { summary: 0, status: 0 };
            const base = `/api/ai-test-insights/students/${ids.studentIds.esha}/requests/${requestKey}`;
            page.on("requestfinished", (request) => {
              const path = new URL(request.url()).pathname;
              if (path === `${base}/summary`) reads.summary += 1;
              if (path === base) reads.status += 1;
            });
            return reads;
          }

          // Sessions first: a submitted session holds its linked request.
          test.afterEach(async () => {
            await removeInsightSessionsMadeBySpecs(pool, [ids.studentIds.esha]);
          });

          test("reads and downloads a Test Insight no session records, and still does after Generate again", async ({
            page,
          }) => {
            test.slow();
            await steerFakeAiMentorshipGuide({ enqueue: "accept", run: "complete" });
            const summary = await generateForEsha(page);
            await expectFixedText(summary, POLLED);
            const [earlier] = await readInsightRequests(pool, ids.studentIds.esha);
            // 05:30 UTC is 11:00 on 20 Nov 2026 in India.
            await setRequestedAt(earlier.requestKey, "2026-11-20 05:30:00");
            await page.reload();
            await expectFixedText(summary);
            expect(await historyEntries(page)).toEqual([
              ["Summary of 20 Nov 2026", "Made from: Mock Test 1, Full Syllabus Test 1, Major Test 2", "Asked for by E2E ATI Teacher on 20 Nov 2026, 11:00"],
            ]);

            // Nothing is read before it is opened; opening reads the text once and polls nothing.
            const reads = countRequestReads(page, earlier.requestKey);
            const callsBefore = await enqueueOrWakeCalls();
            const entry = entryWith(page, "Summary of 20 Nov 2026");
            await expect(entry.getByRole("article")).toHaveCount(0);
            expect(reads).toEqual({ summary: 0, status: 0 });
            await entry.getByRole("button", { name: "View Summary" }).click();
            await expectFixedText(entry);
            await expect(entry.getByText("Made from: Mock Test 1, Full Syllabus Test 1, Major Test 2", { exact: true })).toBeVisible();
            await expectFixedPdfDownload(page, entry, `ai-summary-${ids.studentIds.esha}-2026-11-20.pdf`);
            await entry.getByRole("button", { name: "Hide Summary" }).click();
            await expect(entry.getByRole("article")).toHaveCount(0);
            expect(reads).toEqual({ summary: 1, status: 0 });
            expect(await enqueueOrWakeCalls()).toBe(callsBefore);

            // Generate again: the card shows the new Summary, and the earlier one stays readable in History.
            await steerFakeAiMentorshipGuide({ enqueue: "accept", run: "complete" });
            await summary.getByRole("button", { name: "Generate again" }).click();
            await page.getByRole("dialog", { name: "Generate again?" }).getByRole("button", { name: "Generate again" }).click();
            await expect(history(page).getByRole("listitem")).toHaveCount(2, POLLED);
            const rows = await readInsightRequests(pool, ids.studentIds.esha);
            expect(rows.map((row) => row.state)).toEqual(["completed", "completed"]);
            await entry.getByRole("button", { name: "View Summary" }).click();
            await expectFixedText(entry);
            await expectFixedPdfDownload(page, entry, `ai-summary-${ids.studentIds.esha}-2026-11-20.pdf`);
          });

          test("never shows, counts or reuses a Blended Learning request of the same Student", async ({ page }) => {
            await steerFakeAiMentorshipGuide({ enqueue: "accept", run: "complete" });
            const summary = await generateForEsha(page);
            await expectFixedText(summary, POLLED);
            const [blended] = await readInsightRequests(pool, ids.studentIds.esha);
            await pool.query(`UPDATE ai_test_insight_requests SET source = 'blended_learning' WHERE request_key = $1`, [
              blended.requestKey,
            ]);

            await page.reload();
            await expect(summary.getByRole("button", { name: "Generate", exact: true })).toBeVisible();
            expect(await historyEntries(page)).toEqual([]);
            const route = `/api/ai-test-insights/students/${ids.studentIds.esha}/requests`;
            for (const path of ["", "/summary", "/pdf"]) {
              expect((await page.request.get(`${route}/${blended.requestKey}${path}`)).status()).toBe(404);
            }
            const again = await page.request.post(route, { data: { selectedTestIds: blended.selectedTestIds } });
            expect(again.status()).toBe(201);
          });

          test("reads and downloads the Test Insight a submitted session records, for the Teacher and a viewer", async ({
            page,
            pmPage,
          }) => {
            test.slow();
            await steerFakeAiMentorshipGuide({ enqueue: "accept", run: "complete" });
            const summary = await generateForEsha(page);
            await expectFixedText(summary, POLLED);
            const [request] = await readInsightRequests(pool, ids.studentIds.esha);
            // 05:30 UTC is 11:00 on 27 Nov 2026 in India.
            await setRequestedAt(request.requestKey, "2026-11-27 05:30:00");
            const notes = { sessionDate: "2026-11-20", areasOfConcern: CONCERN, immediateActions: ACTIONS, otherNotes: null };
            const draft = await page.request.put(`${sessionsRoute()}/draft`, { data: { ...notes, expectedRevision: 0 } });
            expect(draft.status()).toBe(200);
            const saved = (await draft.json()) as { draftId: number; revision: number };
            const submitted = await page.request.post(sessionsRoute(), {
              data: { ...notes, draftId: saved.draftId, expectedRevision: saved.revision, openRequestKey: request.requestKey },
            });
            expect(submitted.status()).toBe(201);
            const callsBefore = await enqueueOrWakeCalls();

            for (const viewer of [page, pmPage]) {
              await answerTestPicker(viewer, 200, { tests: PICKER_TESTS });
              await viewer.goto(studentUrl("esha"));
              // The Test Insight shows once, inside the session.
              await expect(history(viewer).getByRole("listitem")).toHaveCount(1);
              const entry = entryWith(viewer, "Notes by E2E ATI Teacher");
              await expect(entry.getByText("Summary of 27 Nov 2026", { exact: true })).toBeVisible();
              await entry.getByRole("button", { name: "View Summary" }).click();
              await expectFixedText(entry);
              await expect(entry.getByText("Asked for by E2E ATI Teacher on 27 Nov 2026, 11:00", { exact: true })).toBeVisible();
              await expectFixedPdfDownload(viewer, entry, `ai-summary-${ids.studentIds.esha}-2026-11-27.pdf`);
            }
            expect(await enqueueOrWakeCalls()).toBe(callsBefore);
          });
        });
      });

      // The notes copy (#579): a new request carries the Student's latest
      // submitted Session Notes of this academic year, written with the row
      // and never changed. Esha has no seeded sessions; each test removes the
      // ones it added, before the requests go.
      test.describe("Notes copy", () => {
        // Up to two 10-second polls.
        const POLLED = { timeout: 25_000 };
        const editRoute = (sessionId: number) => `/api/ai-test-insights/students/${ids.studentIds.esha}/sessions/${sessionId}`;

        test.afterEach(async () => {
          await removeInsightSessionsMadeBySpecs(pool, [ids.studentIds.esha]);
        });

        test("is empty when the Student's only submitted notes are last year's, beside a draft", async ({ page }) => {
          await addInsightSessions(pool, ids, "esha", AI_TEST_INSIGHTS_NOTES_COPY.lastYearAndDraft.sessions);

          const summary = await generateForEsha(page);
          await expect(summary.getByText(WAITING)).toBeVisible();

          const rows = await readInsightRequests(pool, ids.studentIds.esha);
          expect(rows).toHaveLength(1);
          expect(rows[0].notesSnapshot).toEqual([]);
        });

        test("holds the five newest submitted this year by any Teacher, the generator completes it, and a later edit leaves it", async ({
          page,
        }) => {
          test.slow();
          const notesCopy = AI_TEST_INSIGHTS_NOTES_COPY.sixThisYear;
          // The second declared session is the Teacher's earlier one of 20 Nov.
          const [, teachersSessionId] = await addInsightSessions(pool, ids, "esha", notesCopy.sessions);
          await steerFakeAiMentorshipGuide({ enqueue: "accept", run: "complete" });

          const summary = await generateForEsha(page);
          await expect(summary.getByRole("article", { name: "Summary text" })).toBeVisible(POLLED);

          const [request] = await readInsightRequests(pool, ids.studentIds.esha);
          expect(request).toMatchObject({ state: "completed", outcomeCode: null });
          expect(request.notesSnapshot).toEqual(notesCopy.copy);

          // The author edits one of the copied sessions: the stored copy stays.
          const edited = await page.request.patch(editRoute(teachersSessionId), {
            data: {
              sessionDate: "2026-11-21",
              areasOfConcern: "Edited concern [e2e-579]",
              immediateActions: "Edited action [e2e-579]",
              otherNotes: "Edited other [e2e-579]",
              expectedRevision: 1,
            },
          });
          expect(edited.status()).toBe(200);
          expect(await edited.json()).toEqual({ revision: 2 });
          expect(await readInsightRequests(pool, ids.studentIds.esha)).toEqual([request]);
        });

        test("ends a request whose copy is malformed failed with invalid_request in the fake generator, with no Item", async ({
          page,
        }) => {
          const summary = await generateForEsha(page);
          await expect(summary.getByText(WAITING)).toBeVisible();
          const [queued] = await readInsightRequests(pool, ids.studentIds.esha);
          expect(queued.notesSnapshot).toEqual([]);

          // `session_date` as a number, which AI Mentorship Guide refuses.
          await setInsightRequestNotesCopy(pool, queued.requestKey, [
            { session_date: 20261120, areas_of_concern: "Concern [e2e-579]", immediate_actions: "Action [e2e-579]", other_notes: null },
          ]);
          await endFakeAiMentorshipGuideRequest(queued.requestKey, { state: "completed" });

          const [ended] = await readInsightRequests(pool, ids.studentIds.esha);
          expect(ended).toMatchObject({ state: "failed", outcomeCode: "invalid_request" });
          expect(await readInsightRequestItem(pool, queued.requestKey)).toBeNull();
        });
      });
    });

    // Session Notes (#574): a Teacher's private draft, saved by itself about
    // a second after typing stops. Bhavya and Esha have no seeded sessions.
    // History (#576): every submitted Insight Session and every completed
    // Test Insight no session records, newest first, for everyone who can
    // open the page.
    test.describe("History", () => {
      test("shows Asha's declared entries in the declared order to the author, a second Teacher and each viewer role", async ({
        browser,
        pmPage,
        programAdminPage,
        adminPage,
      }) => {
        // The Teacher signs in in a browser of their own: `adminPage` is the test's `page`.
        const teacherContext = await browser.newContext();
        const page = await signInAs(await teacherContext.newPage(), AI_TEST_INSIGHTS_PERSONAS.teacher);
        const secondContext = await browser.newContext();
        const secondTeacher = await signInAs(await secondContext.newPage(), AI_TEST_INSIGHTS_PERSONAS.seatedTeacher);
        for (const viewer of [page, secondTeacher, pmPage, programAdminPage, adminPage]) {
          await answerTestPicker(viewer, 200, { tests: PICKER_TESTS });
          await viewer.goto(studentUrl("asha"));
          expect(await historyEntries(viewer)).toEqual(AI_TEST_INSIGHTS_ASHA_HISTORY);
        }
        await expectAdmin(adminPage);
        await secondContext.close();
        await teacherContext.close();
      });

      test("puts History below Session Notes for a Teacher and below the Summary card for a viewer", async ({
        page,
        programAdminPage,
      }) => {
        await signInAs(page, AI_TEST_INSIGHTS_PERSONAS.teacher);
        for (const [viewer, sections] of [
          [page, ["Summary", "Session Notes", "History"]],
          [programAdminPage, ["Summary", "History"]],
        ] as const) {
          await viewer.goto(studentUrl("asha"));
          await expect(viewer.getByRole("region", { name: "History" })).toBeVisible();
          const regions = await viewer
            .getByRole("main")
            .getByRole("region")
            .evaluateAll((all) => all.map((region) => region.getAttribute("aria-label")));
          expect(regions).toEqual(["Student", "Performance", ...sections]);
        }
      });

      test("says so for a Student with no entry", async ({ adminPage }) => {
        await adminPage.goto(studentUrl("bhavya"));

        await expect(
          adminPage.getByRole("region", { name: "History" }).getByText("No Insight Sessions or Summaries yet.", { exact: true }),
        ).toBeVisible();
      });

      test("keeps the Summary card working when the sessions route fails, and Retry loads the timeline", async ({
        adminPage,
      }) => {
        let failures = 0;
        await adminPage.route("**/api/ai-test-insights/students/*/sessions*", async (route) => {
          if (route.request().method() === "GET" && failures === 0) {
            failures += 1;
            await route.fulfill({ status: 500, json: { error: "Session Notes could not be loaded" } });
            return;
          }
          await route.continue();
        });
        await answerTestPicker(adminPage, 200, { tests: PICKER_TESTS });
        await adminPage.goto(studentUrl("asha"));

        const history = adminPage.getByRole("region", { name: "History" });
        await expect(history.getByRole("alert")).toContainText("History could not be loaded.");
        const summary = adminPage.getByRole("region", { name: "Summary" });
        await expect(summary.getByText("Writing the Summary. This usually takes about 4 minutes.")).toBeVisible();
        await expect(summary.getByRole("checkbox")).toHaveCount(PICKER_TESTS.length);
        expect(await studentCard(adminPage)).toEqual({
          ...AI_TEST_INSIGHTS_CARDS.asha,
          fields: AI_TEST_INSIGHTS_CARDS.asha.fields.map(([label, value]) =>
            label === "Newest test" ? [label, "Mock Test 1 · 2 Nov 2026"] : [label, value],
          ),
        });

        await history.getByRole("button", { name: "Retry" }).click();
        expect(await historyEntries(adminPage)).toEqual(AI_TEST_INSIGHTS_ASHA_HISTORY);
      });

      test("answers 404 from the sessions route to a Teacher of another School", async ({ page }) => {
        await signInAs(page, AI_TEST_INSIGHTS_PERSONAS.otherSchoolTeacher);

        const response = await page.request.get(`/api/ai-test-insights/students/${ids.studentIds.asha}/sessions`);

        expect(response.status()).toBe(404);
      });
    });

    test.describe("Session Notes", () => {
      const CONCERN = "Loses marks on rotational motion [e2e-574]";
      const ACTIONS = "Two torque worksheets a week [e2e-574]";
      const sessionsRoute = (key: string) => `/api/ai-test-insights/students/${ids.studentIds[key]}/sessions`;
      const draftRoute = (key: string) => `${sessionsRoute(key)}/draft`;
      const draftBody = (overrides: Record<string, unknown> = {}) => ({
        sessionDate: "2026-11-20",
        areasOfConcern: CONCERN,
        immediateActions: ACTIONS,
        otherNotes: null,
        expectedRevision: 0,
        ...overrides,
      });
      const submitBody = (overrides: Record<string, unknown> = {}) => draftBody({ openRequestKey: null, ...overrides });
      /** Today in India by the test's own clock, `YYYY-MM-DD`. */
      const todayInIndia = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
      const notesOf = (page: Page) => page.getByRole("region", { name: "Session Notes" });

      test.afterEach(async () => {
        await removeInsightSessionsMadeBySpecs(pool, [ids.studentIds.bhavya, ids.studentIds.esha, ids.studentIds.divya]);
      });

      test("saves a Teacher's typing as one draft row with no audit row, and the form holds it after leaving", async ({
        page,
      }) => {
        await signInAs(page, AI_TEST_INSIGHTS_PERSONAS.teacher);
        await page.goto(studentUrl("bhavya"));
        const notes = notesOf(page);
        await expect(notes.getByLabel("Date of conversation")).toHaveValue(todayInIndia());

        await notes.getByLabel("Areas of concern").fill(CONCERN);
        await notes.getByLabel("Immediate actions").fill(ACTIONS);
        await expect(notes.getByText("Saved", { exact: true })).toBeVisible();

        await expect
          .poll(async () => (await readInsightSessions(pool, ids.studentIds.bhavya)).map((row) => row.immediateActions))
          .toEqual([ACTIONS]);
        const [row] = await readInsightSessions(pool, ids.studentIds.bhavya);
        expect(row).toMatchObject({
          state: "draft",
          authorUserId: ids.personaUserIds[AI_TEST_INSIGHTS_PERSONAS.teacher.email],
          schoolId: ids.schoolId,
          programId: PROGRAM_IDS.COE,
          academicYear: CURRENT_ACADEMIC_YEAR,
          sessionDate: todayInIndia(),
          areasOfConcern: CONCERN,
          immediateActions: ACTIONS,
          otherNotes: null,
          insightRequestId: null,
          submittedAt: null,
        });
        const nowSeconds = Date.now() / 1000;
        for (const time of [row.insertedAt, row.updatedAt]) expect(Math.abs(time - nowSeconds)).toBeLessThan(60);
        expect(await readSessionNoteAudits(pool, ids.studentIds.bhavya)).toEqual([]);

        await page.goto(`/school/${AI_TEST_INSIGHTS_SCHOOL.code}`);
        await page.goto(studentUrl("bhavya"));
        await expect(notes.getByLabel("Areas of concern")).toHaveValue(CONCERN);
        await expect(notes.getByLabel("Immediate actions")).toHaveValue(ACTIONS);
        await expect(notes.getByLabel("Other notes (optional)")).toHaveValue("");
      });

      test("shows a second Teacher of the School a blank form, and the history route gives only the author the draft", async ({
        page,
        browser,
      }) => {
        await signInAs(page, AI_TEST_INSIGHTS_PERSONAS.teacher);
        expect((await page.request.put(draftRoute("bhavya"), { data: draftBody() })).status()).toBe(200);

        const otherContext = await browser.newContext();
        const otherPage = await signInAs(await otherContext.newPage(), AI_TEST_INSIGHTS_PERSONAS.seatedTeacher);
        await otherPage.goto(studentUrl("bhavya"));
        const notes = notesOf(otherPage);
        await expect(notes.getByLabel("Date of conversation")).toHaveValue(todayInIndia());
        await expect(notes.getByLabel("Areas of concern")).toHaveValue("");
        await expect(notes.getByLabel("Immediate actions")).toHaveValue("");
        const othersRead = await otherPage.request.get(sessionsRoute("bhavya"));
        expect(await othersRead.json()).toEqual({ timeline: [], draft: null, notesAccess: "write" });
        await otherContext.close();

        const ownRead = await page.request.get(sessionsRoute("bhavya"));
        expect(ownRead.headers()["cache-control"]).toBe("no-store");
        expect(await ownRead.json()).toEqual({
          timeline: [],
          draft: {
            draftId: (await readInsightSessions(pool, ids.studentIds.bhavya))[0].id,
            revision: 1,
            sessionDate: "2026-11-20",
            areasOfConcern: CONCERN,
            immediateActions: ACTIONS,
            otherNotes: null,
          },
          notesAccess: "write",
        });
      });

      test("shows a Program Manager, Program Admin, Admin and read_only Teacher no form, and the draft route refuses them", async ({
        pmPage,
        programAdminPage,
        adminPage,
        browser,
      }) => {
        // The Teacher signs in in a browser of their own: `adminPage` is the test's own page.
        const teacherContext = await browser.newContext();
        const teacherPage = await signInAs(await teacherContext.newPage(), AI_TEST_INSIGHTS_PERSONAS.teacher);
        expect((await teacherPage.request.put(draftRoute("bhavya"), { data: draftBody() })).status()).toBe(200);
        await teacherContext.close();
        const readOnlyContext = await browser.newContext();
        const readOnlyPage = await signInAs(await readOnlyContext.newPage(), AI_TEST_INSIGHTS_PERSONAS.readOnlyTeacher);

        const viewers = { "Program Manager": pmPage, "Program Admin": programAdminPage, Admin: adminPage, "read_only Teacher": readOnlyPage };
        for (const [role, viewer] of Object.entries(viewers)) {
          await test.step(role, async () => {
            await viewer.goto(studentUrl("bhavya"));
            await expect(viewer.getByRole("region", { name: "Summary" })).toBeVisible();
            await expect(notesOf(viewer)).toHaveCount(0);

            const read = await viewer.request.get(sessionsRoute("bhavya"));
            expect(await read.json()).toEqual({ timeline: [], draft: null, notesAccess: "read" });
            const write = await viewer.request.put(draftRoute("bhavya"), {
              data: draftBody({ areasOfConcern: "Viewer text", expectedRevision: 1 }),
            });
            expect(write.status()).toBe(403);
            const submit = await viewer.request.post(sessionsRoute("bhavya"), { data: submitBody({ expectedRevision: 1 }) });
            expect(submit.status()).toBe(403);
          });
        }
        await readOnlyContext.close();

        const rows = await readInsightSessions(pool, ids.studentIds.bhavya);
        expect(rows.map((row) => [row.state, row.areasOfConcern, row.revision])).toEqual([["draft", CONCERN, 1]]);
        expect(await readSessionNoteAudits(pool, ids.studentIds.bhavya)).toEqual([]);
      });

      test("leaves no row when a Teacher opens and leaves a blank form", async ({ page }) => {
        await signInAs(page, AI_TEST_INSIGHTS_PERSONAS.teacher);
        await page.goto(studentUrl("esha"));
        await expect(notesOf(page).getByLabel("Areas of concern")).toHaveValue("");
        // Longer than the autosave pause.
        await page.waitForTimeout(2_500);
        await page.goto(`/school/${AI_TEST_INSIGHTS_SCHOOL.code}`);

        expect(await readInsightSessions(pool, ids.studentIds.esha)).toEqual([]);
      });

      test("refuses a second tab's older save with 409, says so, and keeps the newer text", async ({ page }) => {
        await signInAs(page, AI_TEST_INSIGHTS_PERSONAS.teacher);
        const olderTab = await page.context().newPage();
        await page.goto(studentUrl("bhavya"));
        await olderTab.goto(studentUrl("bhavya"));
        await expect(notesOf(olderTab).getByLabel("Areas of concern")).toHaveValue("");

        await notesOf(page).getByLabel("Areas of concern").fill(CONCERN);
        await expect(notesOf(page).getByText("Saved", { exact: true })).toBeVisible();

        const refused = olderTab.waitForResponse(
          (response) => response.url().endsWith(draftRoute("bhavya")) && response.request().method() === "PUT",
        );
        await notesOf(olderTab).getByLabel("Areas of concern").fill("Older tab text [e2e-574]");
        const response = await refused;
        expect(response.status()).toBe(409);
        expect(await response.json()).toEqual({
          error: "These notes were changed in another tab.",
          code: "stale",
          currentRevision: 1,
        });
        const alert = notesOf(olderTab).getByRole("alert");
        await expect(alert).toContainText("These notes were changed in another tab.");
        await expect(notesOf(olderTab).getByLabel("Areas of concern")).toHaveValue("Older tab text [e2e-574]");
        expect((await readInsightSessions(pool, ids.studentIds.bhavya)).map((row) => [row.areasOfConcern, row.revision])).toEqual([
          [CONCERN, 1],
        ]);

        await alert.getByRole("button", { name: "Reload notes" }).click();
        await expect(notesOf(olderTab).getByLabel("Areas of concern")).toHaveValue(CONCERN);
      });

      test("keeps typing left less than a second before the Back link as a draft, and asks before leaving a failed save", async ({
        page,
      }) => {
        const TYPED = "Typed just before Back [fix580]";
        const backToTab = new RegExp(`/school/${AI_TEST_INSIGHTS_SCHOOL.code}\\?tab=ai_test_insights$`);
        await signInAs(page, AI_TEST_INSIGHTS_PERSONAS.teacher);
        await page.goto(studentUrl("bhavya"));
        const notes = notesOf(page);
        const back = page.getByRole("link", { name: "Back to Test Insights" });

        await notes.getByLabel("Areas of concern").fill(TYPED);
        await back.click();
        await expect(page).toHaveURL(backToTab);
        expect((await readInsightSessions(pool, ids.studentIds.bhavya)).map((row) => [row.state, row.areasOfConcern])).toEqual([
          ["draft", TYPED],
        ]);

        // Every draft save now fails.
        await page.route(`**${draftRoute("bhavya")}*`, (route) => route.fulfill({ status: 500, json: { error: "failed" } }));
        await page.goto(studentUrl("bhavya"));
        await expect(notes.getByLabel("Areas of concern")).toHaveValue(TYPED);
        await notes.getByLabel("Immediate actions").fill(ACTIONS);
        await expect(notes.getByRole("alert")).toContainText("These notes could not be saved.");
        const questions: string[] = [];
        page.once("dialog", (dialog) => {
          questions.push(dialog.message());
          void dialog.dismiss();
        });
        await back.click();
        await expect.poll(() => questions).toEqual(["Your Session Notes are not saved. Leave this page anyway?"]);
        await expect(page).toHaveURL(new RegExp(`/ai-test-insights/students/${ids.studentIds.bhavya}$`));
        await expect(notes.getByLabel("Immediate actions")).toHaveValue(ACTIONS);

        page.once("dialog", (dialog) => void dialog.accept());
        await back.click();
        await expect(page).toHaveURL(backToTab);
      });

      test("refuses a tab still holding a submitted draft, so the next draft is never overwritten or submitted twice", async ({
        page,
      }) => {
        const NEXT_CONCERN = "Next conversation: optics [fix580]";
        const notes = notesOf(page);
        await signInAs(page, AI_TEST_INSIGHTS_PERSONAS.teacher);
        await page.goto(studentUrl("bhavya"));
        await notes.getByLabel("Areas of concern").fill(CONCERN);
        await notes.getByLabel("Immediate actions").fill(ACTIONS);
        await expect(notes.getByText("Saved", { exact: true })).toBeVisible();
        // Tabs 2 and 3 open draft A at revision 1, as tab 1 saved it.
        const tabs = [await page.context().newPage(), await page.context().newPage()];
        for (const tab of tabs) {
          await tab.goto(studentUrl("bhavya"));
          await expect(notesOf(tab).getByLabel("Immediate actions")).toHaveValue(ACTIONS);
        }
        const [autosaveTab, submitTab] = tabs;

        // Tab 1 submits A and starts draft B, also at revision 1.
        await notes.getByRole("button", { name: "Submit" }).click();
        await expect(notes.getByLabel("Areas of concern")).toHaveValue("");
        await notes.getByLabel("Areas of concern").fill(NEXT_CONCERN);
        await expect(notes.getByText("Saved", { exact: true })).toBeVisible();
        const [submittedA, draftB] = await readInsightSessions(pool, ids.studentIds.bhavya);
        expect([draftB.state, draftB.areasOfConcern, draftB.revision]).toEqual(["draft", NEXT_CONCERN, 1]);

        // Tab 2's autosave of A is refused.
        const refusedSave = autosaveTab.waitForResponse(
          (response) => response.url().endsWith(draftRoute("bhavya")) && response.request().method() === "PUT",
        );
        await notesOf(autosaveTab).getByLabel("Other notes (optional)").fill("Stale tab text [fix580]");
        expect((await refusedSave).status()).toBe(409);
        await expect(notesOf(autosaveTab).getByRole("alert")).toContainText("These notes were changed in another tab.");

        // Tab 3's Submit of A, unchanged so it saves nothing first, is refused.
        const refusedSubmit = submitTab.waitForResponse(
          (response) => response.url().endsWith(sessionsRoute("bhavya")) && response.request().method() === "POST",
        );
        await notesOf(submitTab).getByRole("button", { name: "Submit" }).click();
        expect((await refusedSubmit).status()).toBe(409);
        await expect(notesOf(submitTab).getByRole("alert")).toContainText("These notes were changed in another tab.");

        expect(await readInsightSessions(pool, ids.studentIds.bhavya)).toEqual([submittedA, draftB]);
        expect((await readSessionNoteAudits(pool, ids.studentIds.bhavya)).map((audit) => audit.action)).toEqual(["submitted"]);
        for (const tab of tabs) await tab.close();
      });

      test("answers 404 to a Teacher of another School and to a seat-confined Teacher outside their centre, and 403 to a PMU user", async ({
        browser,
      }) => {
        const asks = [
          { persona: AI_TEST_INSIGHTS_PERSONAS.otherSchoolTeacher, key: "bhavya", status: 404 },
          { persona: AI_TEST_INSIGHTS_PERSONAS.seatedTeacher, key: "divya", status: 404 },
          { persona: AI_TEST_INSIGHTS_PERSONAS.pmuManager, key: "bhavya", status: 403 },
        ];
        for (const { persona, key, status } of asks) {
          const context = await browser.newContext();
          const asker = await signInAs(await context.newPage(), persona);
          await expectNotFound(asker, studentUrl(key));
          expect((await asker.request.get(sessionsRoute(key))).status()).toBe(status);
          expect((await asker.request.put(draftRoute(key), { data: draftBody() })).status()).toBe(status);
          const submit = await asker.request.post(sessionsRoute(key), { data: submitBody({ expectedRevision: 1 }) });
          expect(submit.status()).toBe(status);
          await context.close();
        }
        expect(await readInsightSessions(pool, ids.studentIds.bhavya)).toEqual([]);
        expect(
          (await readInsightSessions(pool, ids.studentIds.divya)).map((row) => [row.state, row.areasOfConcern]),
        ).toEqual([["draft", "E2E concern"]]);
        expect(await readSessionNoteAudits(pool, ids.studentIds.divya)).toEqual([]);
      });

      // Submit (#575): the draft becomes an Insight Session linked to the
      // completed request the Summary card shows, if any.
      test.describe("Submit", () => {
        const LINKED_NONE = "No Summary is open, so these notes won't be linked to one.";
        const VISIBLE_TO = "Submitted notes are visible to staff with access to this School and are used for the next Summary.";
        // Up to two 10-second polls.
        const POLLED = { timeout: 25_000 };

        test.beforeEach(async () => {
          await resetFakeAiMentorshipGuide();
        });

        // Sessions first: a submitted session holds its linked request.
        test.afterEach(async () => {
          await removeInsightSessionsMadeBySpecs(pool, [ids.studentIds.bhavya, ids.studentIds.esha]);
          await resetFakeAiMentorshipGuide();
          await removeInsightRequestsMadeBySpecs(pool, ids.studentIds.esha);
        });

        const requestIdOf = async (requestKey: string) =>
          Number(
            (await pool.query<{ id: string }>(`SELECT id FROM ai_test_insight_requests WHERE request_key = $1`, [requestKey]))
              .rows[0].id,
          );
        const cardValue = (page: Page, label: string) =>
          page.getByRole("region", { name: "Student" }).locator(`dt:text-is('${label}') + dd`);

        test("links the Summary the card shows, writes one submitted audit row, blanks the form, and the counts move", async ({
          browser,
          pmPage,
          programAdminPage,
          adminPage,
        }) => {
          test.slow();
          await steerFakeAiMentorshipGuide({ enqueue: "accept", run: "complete" });
          // The Teacher works in a browser of their own: `adminPage` is the test's `page`.
          const teacherContext = await browser.newContext();
          const page = await teacherContext.newPage();
          const summary = await generateForEsha(page);
          await expect(summary.getByRole("link", { name: "Download PDF" })).toBeVisible(POLLED);
          const [request] = await readInsightRequests(pool, ids.studentIds.esha);
          expect(request.state).toBe("completed");
          // 05:30 UTC is 11:00 on 27 Nov 2026 in India.
          await pool.query(`UPDATE ai_test_insight_requests SET requested_at = '2026-11-27 05:30:00' WHERE request_key = $1`, [
            request.requestKey,
          ]);
          await page.reload();

          const notes = notesOf(page);
          await expect(notes.getByText("Linked to the Summary of 27 Nov 2026", { exact: true })).toBeVisible();
          await expect(notes.getByText(VISIBLE_TO, { exact: true })).toBeVisible();
          await expect(cardValue(page, "Insight Sessions completed")).toHaveText("0");
          await notes.getByLabel("Date of conversation").fill("2026-11-20");
          await notes.getByLabel("Areas of concern").fill(`  ${CONCERN}  `);
          await notes.getByLabel("Immediate actions").fill(`\n${ACTIONS}\n`);
          await notes.getByLabel("Other notes (optional)").fill("   ");
          // Before the submit the Summary is a History entry of its own.
          const ESHA_AI_SUMMARY = [
            "Summary of 27 Nov 2026",
            "Made from: Mock Test 1, Full Syllabus Test 1, Major Test 2",
            "Asked for by E2E ATI Teacher on 27 Nov 2026, 11:00",
          ];
          expect(await historyEntries(page)).toEqual([ESHA_AI_SUMMARY]);
          await notes.getByRole("button", { name: "Submit" }).click();

          // The form is blank again, dated today, and the Student card moves with no reload.
          await expect(notes.getByLabel("Areas of concern")).toHaveValue("");
          await expect(notes.getByLabel("Immediate actions")).toHaveValue("");
          await expect(notes.getByLabel("Date of conversation")).toHaveValue(todayInIndia());
          await expect(cardValue(page, "Insight Sessions completed")).toHaveText("1");
          await expect(cardValue(page, "Last Insight Session")).toHaveText("20 Nov 2026");

          // The session joins History with no reload, with the Summary it
          // records inside it and not on its own; the second Teacher and each
          // viewer role see it once they open the page.
          const ESHA_HISTORY = [
            [
              "20 Nov 2026",
              "Notes by E2E ATI Teacher",
              "Areas of concern",
              CONCERN,
              "Immediate actions",
              ACTIONS,
              ...ESHA_AI_SUMMARY,
            ],
          ];
          await expect(page.getByRole("region", { name: "History" }).getByText("20 Nov 2026", { exact: true })).toBeVisible();
          expect(await historyEntries(page)).toEqual(ESHA_HISTORY);
          const secondContext = await browser.newContext();
          const secondTeacher = await signInAs(await secondContext.newPage(), AI_TEST_INSIGHTS_PERSONAS.seatedTeacher);
          for (const viewer of [secondTeacher, pmPage, programAdminPage, adminPage]) {
            await answerTestPicker(viewer, 200, { tests: PICKER_TESTS });
            await viewer.goto(studentUrl("esha"));
            expect(await historyEntries(viewer)).toEqual(ESHA_HISTORY);
          }
          await expectAdmin(adminPage);
          await secondContext.close();

          const [row] = await readInsightSessions(pool, ids.studentIds.esha);
          const teacherUserId = ids.personaUserIds[AI_TEST_INSIGHTS_PERSONAS.teacher.email];
          expect(row).toMatchObject({
            state: "submitted",
            authorUserId: teacherUserId,
            schoolId: ids.schoolId,
            programId: PROGRAM_IDS.COE,
            academicYear: CURRENT_ACADEMIC_YEAR,
            sessionDate: "2026-11-20",
            areasOfConcern: CONCERN,
            immediateActions: ACTIONS,
            otherNotes: null,
            insightRequestId: await requestIdOf(request.requestKey),
          });
          const nowSeconds = Date.now() / 1000;
          expect(Math.abs((row.submittedAt as number) - nowSeconds)).toBeLessThan(60);
          expect(Math.abs(row.updatedAt - nowSeconds)).toBeLessThan(60);
          const audits = await readSessionNoteAudits(pool, ids.studentIds.esha);
          expect(audits.map(({ sessionId, actorUserId, action, revision }) => ({ sessionId, actorUserId, action, revision }))).toEqual([
            { sessionId: row.id, actorUserId: teacherUserId, action: "submitted", revision: row.revision },
          ]);
          expect(Math.abs(audits[0].occurredAt - nowSeconds)).toBeLessThan(60);

          // A new draft can start.
          await notes.getByLabel("Areas of concern").fill("Next conversation [e2e-575]");
          await expect(notes.getByText("Saved", { exact: true })).toBeVisible();
          expect((await readInsightSessions(pool, ids.studentIds.esha)).map((r) => [r.state, r.areasOfConcern])).toEqual([
            ["submitted", CONCERN],
            ["draft", "Next conversation [e2e-575]"],
          ]);

          // The Student's row on the Tab shows the same numbers.
          await page.goto(`/school/${AI_TEST_INSIGHTS_SCHOOL.code}`);
          const rows = await listedRows(page);
          expect(rows.find(([name]) => name === "Esha Ekka")).toEqual(["Esha Ekka", "E2E-ATI-ESHA", "11", "1", "1", "20 Nov 2026"]);
          await teacherContext.close();
        });

        test("links nothing with no request, or when the latest request failed, and the route refuses that key", async ({
          page,
        }) => {
          await signInAs(page, AI_TEST_INSIGHTS_PERSONAS.teacher);
          await page.goto(studentUrl("bhavya"));
          await expect(notesOf(page).getByText(LINKED_NONE, { exact: true })).toBeVisible();
          await notesOf(page).getByLabel("Areas of concern").fill(CONCERN);
          await notesOf(page).getByLabel("Immediate actions").fill(ACTIONS);
          await notesOf(page).getByRole("button", { name: "Submit" }).click();
          await expect(notesOf(page).getByLabel("Areas of concern")).toHaveValue("");
          expect((await readInsightSessions(pool, ids.studentIds.bhavya)).map((r) => [r.state, r.insightRequestId])).toEqual([
            ["submitted", null],
          ]);

          await steerFakeAiMentorshipGuide({ enqueue: "reject", status: 422 });
          const summary = await generateForEsha(page);
          await expect(summary.getByRole("button", { name: "Try again" })).toBeVisible();
          const [failed] = await readInsightRequests(pool, ids.studentIds.esha);
          expect(failed.state).toBe("failed");
          const notes = notesOf(page);
          await expect(notes.getByText(LINKED_NONE, { exact: true })).toBeVisible();
          await notes.getByLabel("Areas of concern").fill(CONCERN);
          await notes.getByLabel("Immediate actions").fill(ACTIONS);
          await expect
            .poll(async () => (await readInsightSessions(pool, ids.studentIds.esha)).map((r) => r.immediateActions))
            .toEqual([ACTIONS]);
          const [draft] = await readInsightSessions(pool, ids.studentIds.esha);

          const refused = await page.request.post(sessionsRoute("esha"), {
            data: submitBody({ draftId: draft.id, expectedRevision: draft.revision, openRequestKey: failed.requestKey }),
          });
          expect(refused.status()).toBe(422);
          expect(await refused.json()).toMatchObject({ field: "openRequestKey" });
          expect(await readInsightSessions(pool, ids.studentIds.esha)).toEqual([draft]);
          expect(await readSessionNoteAudits(pool, ids.studentIds.esha)).toEqual([]);

          await notes.getByRole("button", { name: "Submit" }).click();
          await expect(notes.getByLabel("Areas of concern")).toHaveValue("");
          expect((await readInsightSessions(pool, ids.studentIds.esha)).map((r) => [r.state, r.insightRequestId])).toEqual([
            ["submitted", null],
          ]);
        });

        test("keeps Submit off with a required field blank or a future date, and the route answers 422 and changes no row", async ({
          page,
        }) => {
          await signInAs(page, AI_TEST_INSIGHTS_PERSONAS.teacher);
          await page.goto(studentUrl("bhavya"));
          const notes = notesOf(page);
          const submit = notes.getByRole("button", { name: "Submit" });
          await notes.getByLabel("Areas of concern").fill(CONCERN);
          await expect(notes.getByText("Saved", { exact: true })).toBeVisible();
          await expect(submit).toBeDisabled();

          await notes.getByLabel("Immediate actions").fill(ACTIONS);
          await expect(submit).toBeEnabled();
          const tomorrow = new Date(`${todayInIndia()}T00:00:00Z`);
          tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
          await notes.getByLabel("Date of conversation").fill(tomorrow.toISOString().slice(0, 10));
          await expect(submit).toBeDisabled();
          await expect(notes.getByText("Date of conversation can't be after today.", { exact: true })).toBeVisible();
          // A draft may hold a future date; only a submit refuses it.
          await expect
            .poll(async () => (await readInsightSessions(pool, ids.studentIds.bhavya)).map((r) => r.sessionDate))
            .toEqual([tomorrow.toISOString().slice(0, 10)]);
          const [draft] = await readInsightSessions(pool, ids.studentIds.bhavya);

          const refusals = [
            { body: submitBody({ draftId: draft.id, expectedRevision: draft.revision, areasOfConcern: "  " }), field: "areasOfConcern" },
            { body: submitBody({ draftId: draft.id, expectedRevision: draft.revision, immediateActions: "" }), field: "immediateActions" },
            {
              body: submitBody({
                draftId: draft.id,
                expectedRevision: draft.revision,
                sessionDate: tomorrow.toISOString().slice(0, 10),
              }),
              field: "sessionDate",
            },
          ];
          for (const { body, field } of refusals) {
            const response = await page.request.post(sessionsRoute("bhavya"), { data: body });
            expect(response.status()).toBe(422);
            expect(await response.json()).toMatchObject({ field });
          }
          expect(await readInsightSessions(pool, ids.studentIds.bhavya)).toEqual([draft]);
          expect(await readSessionNoteAudits(pool, ids.studentIds.bhavya)).toEqual([]);
        });

        test("downloads the PDF while Session Notes are unsaved, without prompting or leaving, and keeps the page on a failed PDF", async ({
          page,
        }) => {
          test.slow();
          await steerFakeAiMentorshipGuide({ enqueue: "accept", run: "complete" });
          const summary = await generateForEsha(page);
          await expect(summary.getByRole("link", { name: "Download PDF" })).toBeVisible(POLLED);
          const [request] = await readInsightRequests(pool, ids.studentIds.esha);
          const notes = notesOf(page);
          const concern = notes.getByLabel("Areas of concern");
          const studentPage = page.url();

          const dialogs: string[] = [];
          page.on("dialog", (dialog) => {
            dialogs.push(`${dialog.type()}: ${dialog.message()}`);
            void dialog.dismiss();
          });

          // Type Session Notes and click "Download PDF" at once (before the 1 s autosave).
          const typed = "Unsaved notes before PDF download [fix580b]";
          await concern.fill(typed);
          const [download] = await Promise.all([
            page.waitForEvent("download"),
            summary.getByRole("link", { name: "Download PDF" }).click(),
          ]);
          expect(download.suggestedFilename()).toMatch(
            new RegExp(`^ai-summary-${ids.studentIds.esha}-\\d{4}-\\d{2}-\\d{2}\\.pdf$`),
          );
          const bytes = await readFile((await download.path())!);
          expect(bytes.equals(Buffer.from(FAKE_TEST_INSIGHT.pdf, "latin1"))).toBe(true);
          expect(dialogs).toEqual([]);
          expect(page.url()).toBe(studentPage);
          await expect(concern).toHaveValue(typed);

          // Move the PDF outside the Item's folder (502) and hold an over-limit draft that cannot autosave.
          await pool.query(
            `UPDATE acad_mentorship_inference_item_files f SET s3_key = 'elsewhere/' || f.s3_key
             FROM ai_test_insight_requests r
             WHERE r.request_key = $1 AND f.item_id = r.inference_item_id AND f.file_kind = 'report_pdf'`,
            [request.requestKey],
          );
          const overLimit = `Unsaved over-limit notes on failed PDF [fix580b] ${"x".repeat(2000)}`;
          await concern.fill(overLimit);
          await summary.getByRole("link", { name: "Download PDF" }).click();

          const alert = summary.getByRole("alert");
          await expect(alert).toHaveText(/The PDF could not be downloaded\. Please try again\./);
          await expect(alert.getByRole("button", { name: "Retry" })).toBeVisible();
          expect(dialogs).toEqual([]);
          expect(page.url()).toBe(studentPage);
          await expect(concern).toHaveValue(overLimit);
        });
      });
      // Edit (#578): only the author corrects submitted notes, each saved
      // change is audited, and an older copy overwrites nothing. Bhavya has no
      // seeded row; each test submits or adds its own.
      test.describe("Edit", () => {
        const EDITED_CONCERN = "Loses marks on rolling motion [e2e-578]";
        const EDITED_OTHER = "Parents called on Friday [e2e-578]";
        const SPEC_REQUEST = "spec-578-bhavya-completed";
        const sessionRoute = (key: string, sessionId: number) => `${sessionsRoute(key)}/${sessionId}`;
        const editBody = (overrides: Record<string, unknown> = {}) => ({
          sessionDate: "2026-11-20",
          areasOfConcern: CONCERN,
          immediateActions: ACTIONS,
          otherNotes: null,
          expectedRevision: 2,
          ...overrides,
        });
        const historyOf = (page: Page) => page.getByRole("region", { name: "History" });
        const cardValue = (page: Page, label: string) =>
          page.getByRole("region", { name: "Student" }).locator(`dt:text-is('${label}') + dd`);
        /** Today as the Student page writes it (`3 Sep 2026`, never "Sept"), from the test's own clock. */
        const todayShown = () => {
          const [year, month, day] = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()).split("-");
          const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
          return `${Number(day)} ${months[Number(month) - 1]} ${year}`;
        };
        const teacherUserId = () => ids.personaUserIds[AI_TEST_INSIGHTS_PERSONAS.teacher.email];

        /** Saves a draft for the Student and submits it as `page`'s Teacher: the session at revision 2. */
        async function submitFor(page: Page, key: string, openRequestKey: string | null = null): Promise<number> {
          const saved = await page.request.put(draftRoute(key), { data: draftBody() });
          expect(saved.status()).toBe(200);
          const { draftId } = (await saved.json()) as { draftId: number };
          const submitted = await page.request.post(sessionsRoute(key), {
            data: submitBody({ draftId, expectedRevision: 1, openRequestKey }),
          });
          expect(submitted.status()).toBe(201);
          return ((await submitted.json()) as { sessionId: number }).sessionId;
        }

        // Sessions first: a submitted session holds its linked request.
        test.afterEach(async () => {
          await removeInsightSessionsMadeBySpecs(pool, [ids.studentIds.bhavya, ids.studentIds.divya]);
          await removeInsightRequestsMadeBySpecs(pool, ids.studentIds.bhavya);
        });

        test("shows Edit only to the author; a saved change is audited once and keeps submitted_at and the link", async ({
          browser,
          pmPage,
          programAdminPage,
          adminPage,
        }) => {
          // 05:00 UTC is 10:30 on 14 Nov 2026 in India.
          const requestId = await addCompletedInsightRequest(pool, {
            requestKey: SPEC_REQUEST,
            studentId: ids.studentIds.bhavya,
            schoolId: ids.schoolId,
            requestedByUserId: teacherUserId(),
            requestedAt: "2026-11-14 05:00:00",
          });
          const teacherContext = await browser.newContext();
          const teacher = await signInAs(await teacherContext.newPage(), AI_TEST_INSIGHTS_PERSONAS.teacher);
          const sessionId = await submitFor(teacher, "bhavya", SPEC_REQUEST);
          const [before] = await readInsightSessions(pool, ids.studentIds.bhavya);
          expect(before).toMatchObject({ id: sessionId, state: "submitted", revision: 2, insightRequestId: requestId });

          // A second Teacher and every viewer role see the entry with no Edit, and the edit route refuses them.
          const secondContext = await browser.newContext();
          const secondTeacher = await signInAs(await secondContext.newPage(), AI_TEST_INSIGHTS_PERSONAS.seatedTeacher);
          const readOnlyContext = await browser.newContext();
          const readOnly = await signInAs(await readOnlyContext.newPage(), AI_TEST_INSIGHTS_PERSONAS.readOnlyTeacher);
          const others = {
            "second Teacher": secondTeacher,
            "Program Manager": pmPage,
            "Program Admin": programAdminPage,
            Admin: adminPage,
            "read_only Teacher": readOnly,
          };
          for (const [who, other] of Object.entries(others)) {
            await test.step(who, async () => {
              await other.goto(studentUrl("bhavya"));
              await expect(historyOf(other).getByText("Notes by E2E ATI Teacher", { exact: true })).toBeVisible();
              await expect(historyOf(other).getByRole("button", { name: "Edit" })).toHaveCount(0);
              const refused = await other.request.patch(sessionRoute("bhavya", sessionId), {
                data: editBody({ areasOfConcern: `${who} text [e2e-578]` }),
              });
              expect(refused.status()).toBe(403);
            });
          }
          await secondContext.close();
          await readOnlyContext.close();
          expect(await readInsightSessions(pool, ids.studentIds.bhavya)).toEqual([before]);

          // The author edits in place.
          await answerTestPicker(teacher, 200, { tests: PICKER_TESTS });
          await teacher.goto(studentUrl("bhavya"));
          const history = historyOf(teacher);
          await history.getByRole("button", { name: "Edit" }).click();
          await expect(history.getByLabel("Date of conversation")).toHaveValue("2026-11-20");
          await expect(history.getByLabel("Areas of concern")).toHaveValue(CONCERN);
          await expect(history.getByLabel("Immediate actions")).toHaveValue(ACTIONS);
          await expect(history.getByLabel("Other notes (optional)")).toHaveValue("");
          await history.getByLabel("Areas of concern").fill(`  ${EDITED_CONCERN}  `);
          await history.getByLabel("Other notes (optional)").fill(`\n${EDITED_OTHER} `);
          await history.getByRole("button", { name: "Save changes" }).click();

          await expect(history.getByText(`Edited on ${todayShown()}`, { exact: true })).toBeVisible();
          expect(await historyEntries(teacher)).toEqual([
            [
              "20 Nov 2026",
              "Notes by E2E ATI Teacher",
              `Edited on ${todayShown()}`,
              "Areas of concern",
              EDITED_CONCERN,
              "Immediate actions",
              ACTIONS,
              "Other notes",
              EDITED_OTHER,
              "Summary of 14 Nov 2026",
              "Made from: Mock Test 1",
              "Asked for by E2E ATI Teacher on 14 Nov 2026, 10:30",
            ],
          ]);
          const [after] = await readInsightSessions(pool, ids.studentIds.bhavya);
          expect(after).toEqual({
            ...before,
            areasOfConcern: EDITED_CONCERN,
            otherNotes: EDITED_OTHER,
            revision: 3,
            updatedAt: after.updatedAt,
          });
          expect(Math.abs(after.updatedAt - Date.now() / 1000)).toBeLessThan(60);
          const audits = await readSessionNoteAudits(pool, ids.studentIds.bhavya);
          expect(audits.map(({ sessionId: id, actorUserId, action, revision }) => ({ id, actorUserId, action, revision }))).toEqual([
            { id: sessionId, actorUserId: teacherUserId(), action: "submitted", revision: 2 },
            { id: sessionId, actorUserId: teacherUserId(), action: "submitted_edited", revision: 3 },
          ]);
          expect(Math.abs(audits[1].occurredAt - Date.now() / 1000)).toBeLessThan(60);
          await teacherContext.close();
        });

        test("adds no audit row and keeps the revision when nothing changed", async ({ page }) => {
          await signInAs(page, AI_TEST_INSIGHTS_PERSONAS.teacher);
          const sessionId = await submitFor(page, "bhavya");
          const [before] = await readInsightSessions(pool, ids.studentIds.bhavya);

          await page.goto(studentUrl("bhavya"));
          const history = historyOf(page);
          await history.getByRole("button", { name: "Edit" }).click();
          const saved = page.waitForResponse(
            (response) => response.url().endsWith(sessionRoute("bhavya", sessionId)) && response.request().method() === "PATCH",
          );
          await history.getByRole("button", { name: "Save changes" }).click();
          expect(await (await saved).json()).toEqual({ revision: 2 });
          await expect(history.getByRole("button", { name: "Save changes" })).toHaveCount(0);

          // The same notes with spaces around them are no change either.
          const spaced = await page.request.patch(sessionRoute("bhavya", sessionId), {
            data: editBody({ areasOfConcern: `  ${CONCERN}\n`, otherNotes: "  " }),
          });
          expect(spaced.status()).toBe(200);
          expect(await spaced.json()).toEqual({ revision: 2 });

          expect(await readInsightSessions(pool, ids.studentIds.bhavya)).toEqual([before]);
          expect((await readSessionNoteAudits(pool, ids.studentIds.bhavya)).map((audit) => audit.action)).toEqual(["submitted"]);
          const [entry] = await historyEntries(page);
          expect(entry.filter((line) => line.startsWith("Edited on"))).toEqual([]);
        });

        test("refuses an older copy with 409, keeps the newer text, adds no audit row, and the older tab says so", async ({
          page,
        }) => {
          await signInAs(page, AI_TEST_INSIGHTS_PERSONAS.teacher);
          const sessionId = await submitFor(page, "bhavya");
          await page.goto(studentUrl("bhavya"));
          const history = historyOf(page);
          await history.getByRole("button", { name: "Edit" }).click();

          // Another tab saves first.
          const newer = await page.request.patch(sessionRoute("bhavya", sessionId), {
            data: editBody({ areasOfConcern: EDITED_CONCERN }),
          });
          expect(await newer.json()).toEqual({ revision: 3 });
          const older = await page.request.patch(sessionRoute("bhavya", sessionId), {
            data: editBody({ areasOfConcern: "Older copy [e2e-578]" }),
          });
          expect(older.status()).toBe(409);
          expect(await older.json()).toEqual({
            error: "These notes were changed in another tab.",
            code: "stale",
            currentRevision: 3,
          });

          await history.getByLabel("Immediate actions").fill("Typed in the older tab [e2e-578]");
          await history.getByRole("button", { name: "Save changes" }).click();
          const alert = history.getByRole("alert");
          await expect(alert).toContainText("These notes were changed in another tab.");
          await expect(history.getByLabel("Immediate actions")).toHaveValue("Typed in the older tab [e2e-578]");
          await expect(history.getByRole("button", { name: "Save changes" })).toBeDisabled();

          const [row] = await readInsightSessions(pool, ids.studentIds.bhavya);
          expect([row.areasOfConcern, row.immediateActions, row.revision]).toEqual([EDITED_CONCERN, ACTIONS, 3]);
          expect((await readSessionNoteAudits(pool, ids.studentIds.bhavya)).map((audit) => [audit.action, audit.revision])).toEqual([
            ["submitted", 2],
            ["submitted_edited", 3],
          ]);

          await alert.getByRole("button", { name: "Reload notes" }).click();
          await expect(history.getByText(EDITED_CONCERN, { exact: true })).toBeVisible();
          await expect(history.getByLabel("Immediate actions")).toHaveCount(0);
        });

        test("answers 404 to a Teacher of another School and to a seat-confined Teacher outside their centre, even as author", async ({
          browser,
        }) => {
          const otherSchoolTeacher = AI_TEST_INSIGHTS_PERSONAS.otherSchoolTeacher;
          const seatedTeacher = AI_TEST_INSIGHTS_PERSONAS.seatedTeacher;
          const asks = [
            { persona: otherSchoolTeacher, key: "bhavya" },
            { persona: seatedTeacher, key: "divya" },
          ];
          for (const { persona, key } of asks) {
            const sessionId = await addSubmittedInsightSession(pool, {
              studentId: ids.studentIds[key],
              schoolId: ids.schoolId,
              authorUserId: ids.personaUserIds[persona.email],
              sessionDate: "2026-11-20",
              areasOfConcern: CONCERN,
              immediateActions: ACTIONS,
            });
            const context = await browser.newContext();
            const asker = await signInAs(await context.newPage(), persona);
            const response = await asker.request.patch(sessionRoute(key, sessionId), {
              data: editBody({ areasOfConcern: EDITED_CONCERN }),
            });
            expect(response.status()).toBe(404);
            await context.close();
            const rows = (await readInsightSessions(pool, ids.studentIds[key])).filter((row) => row.id === sessionId);
            expect(rows.map((row) => [row.areasOfConcern, row.revision])).toEqual([[CONCERN, 2]]);
            expect((await readSessionNoteAudits(pool, ids.studentIds[key])).filter((audit) => audit.sessionId === sessionId)).toEqual(
              [],
            );
          }
        });

        test("asks before the Back link leaves an edit with unsaved changes, and keeps them on No", async ({ page }) => {
          const TYPED = "Correction not saved yet [fix580]";
          await signInAs(page, AI_TEST_INSIGHTS_PERSONAS.teacher);
          await submitFor(page, "bhavya");
          await page.goto(studentUrl("bhavya"));
          const history = historyOf(page);
          await history.getByRole("button", { name: "Edit" }).click();
          await history.getByLabel("Areas of concern").fill(TYPED);

          const questions: string[] = [];
          page.once("dialog", (dialog) => {
            questions.push(dialog.message());
            void dialog.dismiss();
          });
          await page.getByRole("link", { name: "Back to Test Insights" }).click();
          await expect.poll(() => questions).toEqual(["Your Session Notes are not saved. Leave this page anyway?"]);
          await expect(page).toHaveURL(new RegExp(`/ai-test-insights/students/${ids.studentIds.bhavya}$`));
          await expect(history.getByLabel("Areas of concern")).toHaveValue(TYPED);

          // Put back as opened, the edit holds nothing to lose: Back leaves with no question.
          await history.getByRole("button", { name: "Cancel" }).click();
          await page.getByRole("link", { name: "Back to Test Insights" }).click();
          await expect(page).toHaveURL(new RegExp(`/school/${AI_TEST_INSIGHTS_SCHOOL.code}\\?tab=ai_test_insights$`));
          expect(questions).toHaveLength(1);
          expect((await readInsightSessions(pool, ids.studentIds.bhavya)).map((row) => row.areasOfConcern)).toEqual([CONCERN]);
        });

        test("moves the Student card's last Insight Session date when the newest session's date changes", async ({ page }) => {
          await signInAs(page, AI_TEST_INSIGHTS_PERSONAS.teacher);
          await submitFor(page, "bhavya");
          await page.goto(studentUrl("bhavya"));
          await expect(cardValue(page, "Insight Sessions completed")).toHaveText("1");
          await expect(cardValue(page, "Last Insight Session")).toHaveText("20 Nov 2026");

          const history = historyOf(page);
          await history.getByRole("button", { name: "Edit" }).click();
          await history.getByLabel("Date of conversation").fill("2026-11-24");
          await history.getByRole("button", { name: "Save changes" }).click();

          await expect(cardValue(page, "Last Insight Session")).toHaveText("24 Nov 2026");
          await expect(cardValue(page, "Insight Sessions completed")).toHaveText("1");
          await expect(history.getByRole("heading", { name: "24 Nov 2026", level: 3 })).toBeVisible();
          expect((await readInsightSessions(pool, ids.studentIds.bhavya)).map((row) => [row.sessionDate, row.revision])).toEqual([
            ["2026-11-24", 3],
          ]);
        });
      });
    });

    test("answers 404 from the test picker route to a Teacher of another School", async ({ page }) => {
      await signInAs(page, AI_TEST_INSIGHTS_PERSONAS.otherSchoolTeacher);

      const response = await page.request.get(`/api/ai-test-insights/students/${ids.studentIds.asha}/tests`);

      expect(response.status()).toBe(404);
    });

    test("shows the page to a Teacher, Program Manager, Program Admin and Admin", async ({
      browser,
      adminPage,
      pmPage,
      programAdminPage,
    }) => {
      // The Teacher signs in in a browser of their own: `adminPage` is the test's `page`.
      const teacherContext = await browser.newContext();
      const page = await signInAs(await teacherContext.newPage(), AI_TEST_INSIGHTS_PERSONAS.teacher);
      for (const viewer of [page, pmPage, programAdminPage, adminPage]) {
        await viewer.goto(studentUrl("chirag"));
        expect(await studentCard(viewer)).toEqual(AI_TEST_INSIGHTS_CARDS.chirag);
      }
      await expectAdmin(adminPage);
      await teacherContext.close();
    });

    test("is not found for a Teacher of another School, either way round", async ({ page, browser }) => {
      await signInAs(page, AI_TEST_INSIGHTS_PERSONAS.otherSchoolTeacher);
      await expectNotFound(page, studentUrl("asha"));

      // The second Teacher signs in in a browser of their own: the first
      // page's session refresh can re-set its cookie after a switch.
      const teacherContext = await browser.newContext();
      const teacherPage = await signInAs(await teacherContext.newPage(), AI_TEST_INSIGHTS_PERSONAS.teacher);
      await expectNotFound(teacherPage, studentUrl("other"));
      await teacherContext.close();
    });

    test("keeps a seat-confined Teacher to Students of their own centre", async ({ page }) => {
      await signInAs(page, AI_TEST_INSIGHTS_PERSONAS.seatedTeacher);

      await page.goto(studentUrl("asha"));
      expect(await studentCard(page)).toEqual(AI_TEST_INSIGHTS_CARDS.asha);
      // Divya is listed only by the Nodal centre of the same School.
      await expectNotFound(page, studentUrl("divya"));
      await expectNotFound(page, studentUrl("divya", ids.nodalCentreId));
    });

    test("is not found for every Student no centre lists, and for a bad or unknown id", async ({ adminPage }) => {
      for (const key of AI_TEST_INSIGHTS_NOT_LISTED_KEYS) {
        await expectNotFound(adminPage, studentUrl(key));
      }
      await expectNotFound(adminPage, "/ai-test-insights/students/abc");
      await expectNotFound(adminPage, "/ai-test-insights/students/999999999");
    });

    test("is not found for a PMU user", async ({ page }) => {
      await signInAs(page, AI_TEST_INSIGHTS_PERSONAS.pmuManager);

      await expectNotFound(page, studentUrl("asha"));
    });
  });
});
