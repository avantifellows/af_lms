import ExcelJS from "exceljs";
import type { Locator, Page } from "@playwright/test";

import { test, expect, signInAs } from "../fixtures/auth";
import { getTestPool } from "../helpers/db";
import {
  EXAM_DATA_PMU,
  EXAM_DATA_SCHOOL_CODE,
  EXAM_DATA_SCHOOL_UDISE,
  EXAM_DATA_VIEWER,
  removeExamDataFixture,
  seedExamDataFixture,
  type ExamDataStudentKey,
} from "../helpers/exam-data-fixtures";

// Exam Data Tab recording journey (#613, slice #643): a PMU Govt School User
// records Exam Applications through the tab, against real SQL and the DB
// Service stub (which follows db-service#915); every step is checked on the
// stored `student_exam_record` rows. A read-only account then sees what was
// recorded and cannot change it. The two tests share the recorded rows, so
// they run in order.

const STUB = "http://localhost:3902";

/** One stored `student_exam_record` row, as the assertions spell it out by hand. */
interface StoredRow {
  exam: string;
  exam_year: number;
  application_status: string;
  application_number: string | null;
  not_applied_reason: string | null;
  sessions_applied: number[] | null;
  session_not_applied: Record<string, { reason: string | null }> | null;
}

test.describe("Exam Data tab: recording", () => {
  test.describe.configure({ mode: "serial" });
  const pool = getTestPool();
  let studentIds: Record<ExamDataStudentKey, number>;

  test.beforeAll(async () => {
    studentIds = await seedExamDataFixture(pool);
  });

  test.afterAll(async () => {
    await removeExamDataFixture(pool);
    const leftovers = await pool.query(
      `SELECT (SELECT count(*) FROM "user" WHERE email LIKE 'e2e-exam-data-%@test.local')
            + (SELECT count(*) FROM user_permission WHERE email LIKE 'e2e-exam-data-%@test.local')
            + (SELECT count(*) FROM student_exam_record WHERE student_id = ANY($1))
            + (SELECT count(*) FROM student_exam_record_history WHERE student_id = ANY($1)) AS n`,
      [Object.values(studentIds ?? {})],
    );
    await pool.end();
    expect(Number(leftovers.rows[0].n)).toBe(0);
  });

  const storedRows = async (key: ExamDataStudentKey): Promise<StoredRow[]> => {
    const { rows } = await pool.query<StoredRow>(
      `SELECT e.name AS exam, ser.exam_year, ser.application_status, ser.application_number,
              ser.not_applied_reason, ser.sessions_applied, ser.session_not_applied
         FROM student_exam_record ser JOIN exam e ON e.id = ser.exam_id
        WHERE ser.student_id = $1
        ORDER BY ser.id`,
      [studentIds[key]],
    );
    return rows;
  };

  const examRecordCalls = async () =>
    ((await (await fetch(`${STUB}/__requests`)).json()) as Array<{ path: string }>).filter((call) =>
      call.path.startsWith("/api/student-exam-record"),
    );

  /** Waits for the next save the tab sends and answers its HTTP status. */
  const nextSave = (page: Page) =>
    page
      .waitForResponse((response) => response.url().endsWith("/exam-data/applications") && response.request().method() === "POST")
      .then((response) => response.status());

  const openTab = async (page: Page) => {
    await page.goto(`/school/${EXAM_DATA_SCHOOL_CODE}`);
    await page.getByRole("tablist", { name: "School sections" }).getByRole("tab", { name: "Exam Data" }).click();
  };

  const pickExam = async (page: Page, button: string) => {
    const changeExam = page.getByRole("region", { name: "Recording for" }).getByRole("button", { name: "Change exam" });
    if (await changeExam.isVisible()) await changeExam.click();
    await page.getByRole("button", { name: button, exact: true }).click();
    await expect(page.getByRole("region", { name: "Recording for" })).toBeVisible();
  };

  const rowOf = (page: Page, name: string): Locator =>
    page.getByRole("table", { name: "Students" }).getByRole("row").filter({ hasText: name });

  /** Clicks a status button in the Student's row and answers the save's status. */
  const choose = async (page: Page, name: string, status: "Applied" | "Not applied") => {
    const save = nextSave(page);
    await rowOf(page, name).getByRole("group", { name: `Status for ${name}` }).getByRole("button", { name: status, exact: true }).click();
    return save;
  };

  /** Types into the Student's field, presses Enter and answers the save's status. */
  const enter = async (page: Page, label: string, text: string) => {
    const save = nextSave(page);
    const field = page.getByRole("textbox", { name: label });
    await field.fill(text);
    await field.press("Enter");
    return save;
  };

  test("a PMU Govt School User records Applied, Not applied, both JEE Mains sessions and a clear, and downloads the list", async ({ page }) => {
    const pmu = EXAM_DATA_PMU.email;
    await signInAs(page, EXAM_DATA_PMU);
    await openTab(page);
    const toRecord = page.getByRole("region", { name: "To record" });
    for (const exam of ["NEET", "CLAT", "JEE Mains Session 1", "JEE Mains Session 2"]) {
      await expect(toRecord.getByRole("button", { name: `Record for ${exam}`, exact: true })).toBeVisible();
    }

    // NEET: Asha Applied with a number.
    await pickExam(page, "Record for NEET");
    await expect(page.getByRole("table", { name: "Students" }).getByRole("row")).toHaveCount(7);
    await rowOf(page, "Asha Rao").getByRole("button", { name: "Applied", exact: true }).click();
    await expect(rowOf(page, "Asha Rao")).toHaveAttribute("data-draft", "true");
    expect(await storedRows("asha")).toEqual([]);
    expect(await enter(page, "Application number for Asha Rao", "E2E-NEET-0001")).toBe(200);
    await expect(rowOf(page, "Asha Rao").getByRole("cell").nth(3)).toContainText("Saved");
    expect(await storedRows("asha")).toEqual([
      { exam: "NEET", exam_year: 2027, application_status: "applied", application_number: "E2E-NEET-0001", not_applied_reason: null, sessions_applied: null, session_not_applied: null },
    ]);

    // NEET: Farhan trying Asha's NEET number (other case, stray spaces) is refused and nothing is sent or stored.
    await fetch(`${STUB}/__requests`, { method: "DELETE" });
    await rowOf(page, "Farhan Ali").getByRole("button", { name: "Applied", exact: true }).click();
    expect(await enter(page, "Application number for Farhan Ali", "  e2e-neet-0001 ")).toBe(409);
    await expect(rowOf(page, "Farhan Ali")).toContainText("Not saved: already used by Asha Rao");
    await expect(rowOf(page, "Farhan Ali")).toHaveAttribute("data-draft", "true");
    expect(await examRecordCalls()).toEqual([]);
    expect(await storedRows("farhan")).toEqual([]);
    await rowOf(page, "Farhan Ali").getByRole("button", { name: "Clear entry for Farhan Ali" }).click();

    // NEET: Bhavna Not applied (saved on the click), then the reason.
    expect(await choose(page, "Bhavna Patel", "Not applied")).toBe(200);
    expect(await storedRows("bhavna")).toEqual([
      { exam: "NEET", exam_year: 2027, application_status: "not_applied", application_number: null, not_applied_reason: null, sessions_applied: null, session_not_applied: null },
    ]);
    expect(await enter(page, "Reason not applied for Bhavna Patel", "  Preparing for the state exam ")).toBe(200);
    await expect(rowOf(page, "Bhavna Patel").getByRole("cell").nth(4)).toContainText("Saved");
    expect(await storedRows("bhavna")).toEqual([
      { exam: "NEET", exam_year: 2027, application_status: "not_applied", application_number: null, not_applied_reason: "Preparing for the state exam", sessions_applied: null, session_not_applied: null },
    ]);

    // CLAT: Asha's NEET number again (other case, stray spaces) is refused and nothing is sent or stored.
    await pickExam(page, "Record for CLAT");
    await fetch(`${STUB}/__requests`, { method: "DELETE" });
    await rowOf(page, "Asha Rao").getByRole("button", { name: "Applied", exact: true }).click();
    expect(await enter(page, "Application number for Asha Rao", "  e2e-neet-0001 ")).toBe(409);
    await expect(rowOf(page, "Asha Rao")).toContainText("Not saved: already used for NEET");
    await expect(rowOf(page, "Asha Rao")).toHaveAttribute("data-draft", "true");
    expect(await examRecordCalls()).toEqual([]);
    expect(await storedRows("asha")).toEqual([
      { exam: "NEET", exam_year: 2027, application_status: "applied", application_number: "E2E-NEET-0001", not_applied_reason: null, sessions_applied: null, session_not_applied: null },
    ]);

    // JEE Mains Session 1: Chetan Applied with a number.
    await pickExam(page, "Record for JEE Mains Session 1");
    await rowOf(page, "Chetan Singh").getByRole("button", { name: "Applied", exact: true }).click();
    expect(await enter(page, "Application number for Chetan Singh", "E2E-JEE-0003")).toBe(200);
    expect(await storedRows("chetan")).toEqual([
      { exam: "JEE Mains", exam_year: 2027, application_status: "applied", application_number: "E2E-JEE-0003", not_applied_reason: null, sessions_applied: [1], session_not_applied: null },
    ]);

    // JEE Mains Session 2: Chetan Applied saves at once with the number Session 1 holds, displayed read-only.
    await pickExam(page, "Record for JEE Mains Session 2");
    expect(await choose(page, "Chetan Singh", "Applied")).toBe(200);
    await expect(rowOf(page, "Chetan Singh").getByRole("cell").nth(3)).toContainText("E2E-JEE-0003");
    await expect(rowOf(page, "Chetan Singh").getByRole("cell").nth(3)).toContainText("From Session 1 — edit in Session 1");
    await expect(rowOf(page, "Chetan Singh").getByRole("textbox", { name: "Application number for Chetan Singh" })).toHaveCount(0);
    expect(await storedRows("chetan")).toEqual([
      { exam: "JEE Mains", exam_year: 2027, application_status: "applied", application_number: "E2E-JEE-0003", not_applied_reason: null, sessions_applied: [1, 2], session_not_applied: null },
    ]);

    // JEE Mains Session 2: Divya (no Student ID) Not applied, with a reason.
    await expect(rowOf(page, "Divya Nair").getByRole("cell").nth(0)).toContainText("APAAR 910000000004");
    expect(await choose(page, "Divya Nair", "Not applied")).toBe(200);
    expect(await enter(page, "Reason not applied for Divya Nair", "Exam centre too far")).toBe(200);
    expect(await storedRows("divya")).toEqual([
      { exam: "JEE Mains", exam_year: 2027, application_status: "not_applied", application_number: null, not_applied_reason: null, sessions_applied: null, session_not_applied: { "2": { reason: "Exam centre too far" } } },
    ]);

    // JEE Mains Session 1: Divya Applied with her own number; Session 2 stays Not applied on the same row.
    await pickExam(page, "Record for JEE Mains Session 1");
    await rowOf(page, "Divya Nair").getByRole("button", { name: "Applied", exact: true }).click();
    expect(await enter(page, "Application number for Divya Nair", "E2E-JEE-0004")).toBe(200);
    expect(await storedRows("divya")).toEqual([
      { exam: "JEE Mains", exam_year: 2027, application_status: "applied", application_number: "E2E-JEE-0004", not_applied_reason: null, sessions_applied: [1], session_not_applied: { "2": { reason: "Exam centre too far" } } },
    ]);

    // NEET: clearing Bhavna's entry deletes her row.
    await pickExam(page, "Record for NEET");
    const clear = nextSave(page);
    await rowOf(page, "Bhavna Patel").getByRole("button", { name: "Clear entry for Bhavna Patel" }).click();
    expect(await clear).toBe(200);
    await expect(rowOf(page, "Bhavna Patel")).toHaveAttribute("data-status", "not_recorded");
    expect(await storedRows("bhavna")).toEqual([]);

    // Nobody else got a row.
    for (const key of ["farhan", "gita"] as const) expect(await storedRows(key)).toEqual([]);

    // Every history row the saves wrote is the PMU user's, from this tab.
    const history = await pool.query<{ student: string; action: string; source: string | null; actor_email: string | null }>(
      `SELECT h.student_id::text AS student, h.action, h.source, h.actor_email
         FROM student_exam_record_history h
        WHERE h.student_id = ANY($1)
        ORDER BY h.id`,
      [Object.values(studentIds)],
    );
    const nameOf = Object.fromEntries(Object.entries(studentIds).map(([key, id]) => [String(id), key]));
    expect(history.rows.map((row) => [nameOf[row.student], row.action, row.source, row.actor_email])).toEqual([
      ["asha", "created", "nvs_exam_data", pmu],
      ["bhavna", "created", "nvs_exam_data", pmu],
      ["bhavna", "updated", "nvs_exam_data", pmu],
      ["chetan", "created", "nvs_exam_data", pmu],
      ["chetan", "updated", "nvs_exam_data", pmu],
      ["divya", "created", "nvs_exam_data", pmu],
      ["divya", "updated", "nvs_exam_data", pmu],
      ["divya", "updated", "nvs_exam_data", pmu],
      ["bhavna", "deleted", "nvs_exam_data", pmu],
    ]);

    // Download JEE Mains Session 2's list and read it back: every Student, as recorded.
    await pickExam(page, "Record for JEE Mains Session 2");
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Download this list" }).click(),
    ]);
    expect(download.suggestedFilename()).toBe(`exam-data-${EXAM_DATA_SCHOOL_UDISE}-jee-mains-session-2.xlsx`);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(await download.path());
    const sheet = workbook.worksheets[0];
    const rows: string[][] = [];
    sheet.eachRow((row) => rows.push((row.values as unknown[]).slice(1).map((value) => (value == null ? "" : String(value)))));
    const pad = (row: string[]) => [...row, ...Array(11 - row.length).fill("")];
    expect(rows.map(pad)).toEqual([
      ["Student Name", "Student ID", "APAAR ID", "Category", "Gender", "Exam Preparing For", "Exam", "Status", "Application number", "Reason not applied", "Other exams applied"],
      ["Asha Rao", "E2E-ED-01", "910000000001", "Gen", "Female", "Medical", "JEE Mains Session 2", "Not recorded", "", "", "NEET"],
      ["Bhavna Patel", "E2E-ED-02", "", "OBC", "Female", "Medical", "JEE Mains Session 2", "Not recorded", "", "", ""],
      ["Chetan Singh", "E2E-ED-03", "910000000003", "SC", "Male", "Engineering", "JEE Mains Session 2", "Applied", "E2E-JEE-0003", "", "JEE Mains Session 1"],
      ["Divya Nair", "", "910000000004", "ST", "Female", "Engineering", "JEE Mains Session 2", "Not applied", "", "Exam centre too far", "JEE Mains Session 1"],
      ["Farhan Ali", "E2E-ED-05", "910000000005", "Gen", "Male", "CLAT", "JEE Mains Session 2", "Not recorded", "", "", ""],
      ["Gita Verma", "E2E-ED-06", "", "", "Female", "Not set", "JEE Mains Session 2", "Not recorded", "", "", ""],
    ]);
  });

  test("a read-only account sees what was recorded as text and cannot change it", async ({ page }) => {
    await signInAs(page, EXAM_DATA_VIEWER);
    await openTab(page);
    await pickExam(page, "View NEET");
    const table = page.getByRole("table", { name: "Students" });
    await expect(table.getByRole("row")).toHaveCount(7);
    // No toggle, inputs or × anywhere in the list.
    await expect(table.getByRole("button")).toHaveCount(0);
    await expect(table.getByRole("textbox")).toHaveCount(0);
    const asha = rowOf(page, "Asha Rao").getByRole("cell");
    await expect(asha.nth(2)).toHaveText("Applied");
    await expect(asha.nth(3)).toHaveText("E2E-NEET-0001");
    await expect(asha.nth(4)).toHaveText("—");

    await pickExam(page, "View JEE Mains Session 2");
    const divya = rowOf(page, "Divya Nair").getByRole("cell");
    await expect(divya.nth(2)).toHaveText("Not applied");
    await expect(divya.nth(3)).toHaveText("—");
    await expect(divya.nth(4)).toHaveText("Exam centre too far");
    const chetan = rowOf(page, "Chetan Singh").getByRole("cell");
    await expect(chetan.nth(2)).toHaveText("Applied");
    await expect(chetan.nth(3)).toHaveText("E2E-JEE-0003");
    await expect(table.getByRole("button")).toHaveCount(0);
    await expect(table.getByRole("textbox")).toHaveCount(0);

    // The API refuses a write from this account, and nothing changes.
    const neet = await pool.query<{ id: string }>(
      `SELECT c.id FROM lms_nvs_exam_config c
         JOIN exam_occurrence eo ON eo.id = c.exam_occurrence_id JOIN exam e ON e.id = eo.exam_id
        WHERE e.name = 'NEET' AND eo.year = 2027`,
    );
    const response = await page.request.post(`/api/school/${EXAM_DATA_SCHOOL_CODE}/exam-data/applications`, {
      data: { studentId: studentIds.asha, examId: Number(neet.rows[0].id), status: "not_recorded" },
    });
    expect(response.status()).toBe(403);
    expect(await storedRows("asha")).toEqual([
      { exam: "NEET", exam_year: 2027, application_status: "applied", application_number: "E2E-NEET-0001", not_applied_reason: null, sessions_applied: null, session_not_applied: null },
    ]);
  });
});
