import type { Browser, Locator, Page } from "@playwright/test";

import { test, expect, signInAs } from "../fixtures/auth";
import { getTestPool } from "../helpers/db";
import {
  EXAM_DATA_MANAGER,
  EXAM_DATA_PMU,
  EXAM_DATA_SCHOOL_CODE,
  removeExamDataFixture,
  seedExamDataFixture,
  type ExamDataStudentKey,
} from "../helpers/exam-data-fixtures";
import { TEST_USERS } from "../helpers/test-users";

// NVS Exams admin journey (#613, slice #644): an Admin changes the year's NVS
// Exam list on /admin/nvs-exams (dates, Add exam, Hide, the In To record
// switch), against real SQL and the DB Service stub (which follows
// db-service#915 for `exam_occurrence`). After each change the stored
// `exam_occurrence` and `lms_nvs_exam_config` rows are checked by SQL, and the
// PMU Govt School User's Exam Data Tab shows the change on its next load. It
// reuses the recording journey's JNV School fixture (#643), which opens NEET,
// CLAT and JEE Mains Session 1 and 2 from today − 5 to today + 10 (IST). A PMU
// Manager cannot open the admin screen. Everything the journey changed is put
// back, and the year's list must then be exactly what it was before.

const STUB = "http://localhost:3902";
const ADMIN = TEST_USERS.admin.email;
/** A competitive exam in the e2e `exam` table that is not on the seeded list: the one Add exam puts there. */
const ADDED_EXAM = "KEAM";

/** One NVS Exam's stored config and occurrence, as the assertions spell it out by hand. */
interface StoredExam {
  opens: string | null;
  closes: string | null;
  exam_preparing_for: string | null;
  visible: boolean;
  to_record_off: boolean;
  updated_by: string | null;
}

/** Every column of the year's list that the journey may touch, to compare before and after. */
interface ListRow extends StoredExam {
  config_id: string;
  occurrence_id: string;
  exam: string;
  exam_session: number | null;
  config_updated_at: string;
  occurrence_updated_at: string;
}

const LIST_SQL = `
  SELECT c.id AS config_id, eo.id AS occurrence_id, e.name AS exam, eo.exam_session,
         eo.registration_start_date::text AS opens, eo.registration_end_date::text AS closes,
         c.exam_preparing_for, c.visible, c.to_record_off, c.updated_by,
         c.updated_at::text AS config_updated_at, eo.updated_at::text AS occurrence_updated_at
    FROM lms_nvs_exam_config c
    JOIN exam_occurrence eo ON eo.id = c.exam_occurrence_id
    JOIN exam e ON e.id = eo.exam_id
   WHERE eo.year = 2027
   ORDER BY c.id`;

test.describe("NVS Exams admin: changes reach the School's Exam Data tab", () => {
  test.describe.configure({ mode: "serial" });
  const pool = getTestPool();
  let studentIds: Record<ExamDataStudentKey, number>;
  /** The year's list as seeded, before the fixture or the journey changed anything. */
  let listBefore: ListRow[];

  test.beforeAll(async () => {
    listBefore = (await pool.query<ListRow>(LIST_SQL)).rows;
    const added = await pool.query(
      `SELECT 1 FROM exam_occurrence eo JOIN exam e ON e.id = eo.exam_id WHERE e.name = $1 AND eo.year = 2027`,
      [ADDED_EXAM],
    );
    expect(added.rows, `${ADDED_EXAM} 2027 must not exist before the journey adds it`).toEqual([]);
    studentIds = await seedExamDataFixture(pool);
    // Two saved Exam Applications for NEET, the exam the Admin hides.
    await pool.query(
      `INSERT INTO student_exam_record (student_id, exam_id, exam_year, application_status, application_number, not_applied_reason, inserted_at, updated_at)
       SELECT s.student_id, e.id, 2027, s.status, s.number, s.reason, now() AT TIME ZONE 'UTC', now() AT TIME ZONE 'UTC'
         FROM (VALUES ($1::bigint, 'applied', 'E2E-ADMIN-NEET-01', NULL), ($2::bigint, 'not_applied', NULL, 'Not interested'))
              AS s(student_id, status, number, reason)
         JOIN exam e ON e.name = 'NEET'`,
      [studentIds.asha, studentIds.bhavna],
    );
  });

  test.afterAll(async () => {
    // Put back the list as seeded: the added exam removed, the rows the journey changed restored.
    await pool.query(
      `DELETE FROM lms_nvs_exam_config c USING exam_occurrence eo, exam e
        WHERE c.exam_occurrence_id = eo.id AND eo.exam_id = e.id AND e.name = $1 AND eo.year = 2027`,
      [ADDED_EXAM],
    );
    await pool.query(
      `DELETE FROM exam_occurrence eo USING exam e WHERE eo.exam_id = e.id AND e.name = $1 AND eo.year = 2027`,
      [ADDED_EXAM],
    );
    await removeExamDataFixture(pool);
    for (const row of listBefore ?? []) {
      await pool.query(
        `UPDATE lms_nvs_exam_config SET visible = $2, to_record_off = $3, updated_by = $4, updated_at = $5::timestamp WHERE id = $1`,
        [row.config_id, row.visible, row.to_record_off, row.updated_by, row.config_updated_at],
      );
      await pool.query(
        `UPDATE exam_occurrence SET registration_start_date = $2::date, registration_end_date = $3::date, updated_at = $4::timestamp WHERE id = $1`,
        [row.occurrence_id, row.opens, row.closes, row.occurrence_updated_at],
      );
    }
    const listAfter = (await pool.query<ListRow>(LIST_SQL)).rows;
    const leftovers = await pool.query(
      `SELECT (SELECT count(*) FROM "user" WHERE email LIKE 'e2e-exam-data-%@test.local')
            + (SELECT count(*) FROM user_permission WHERE email LIKE 'e2e-exam-data-%@test.local')
            + (SELECT count(*) FROM student_exam_record WHERE student_id = ANY($1))
            + (SELECT count(*) FROM exam_occurrence eo JOIN exam e ON e.id = eo.exam_id WHERE e.name = $2 AND eo.year = 2027) AS n`,
      [Object.values(studentIds ?? {}), ADDED_EXAM],
    );
    await pool.end();
    expect(listAfter).toEqual(listBefore);
    expect(Number(leftovers.rows[0].n)).toBe(0);
  });

  /** An IST calendar date `days` from today, the day the server works with. */
  const istDay = async (days: number): Promise<string> =>
    (await pool.query<{ day: string }>(`SELECT ((now() AT TIME ZONE 'Asia/Kolkata')::date + $1::int)::text AS day`, [days]))
      .rows[0].day;

  const storedExam = async (exam: string, session: number | null = null): Promise<StoredExam> => {
    const { rows } = await pool.query<StoredExam>(
      `SELECT eo.registration_start_date::text AS opens, eo.registration_end_date::text AS closes,
              c.exam_preparing_for, c.visible, c.to_record_off, c.updated_by
         FROM lms_nvs_exam_config c
         JOIN exam_occurrence eo ON eo.id = c.exam_occurrence_id
         JOIN exam e ON e.id = eo.exam_id
        WHERE e.name = $1 AND eo.year = 2027 AND eo.exam_session IS NOT DISTINCT FROM $2::int`,
      [exam, session],
    );
    expect(rows, `one NVS Exam ${exam}`).toHaveLength(1);
    return rows[0];
  };

  const stubCalls = async () =>
    ((await (await fetch(`${STUB}/__requests`)).json()) as Array<{ method: string; path: string; body: unknown }>).filter(
      (call) => call.path.startsWith("/api/exam_occurrence"),
    );

  /** Waits for the admin screen's next write and answers its HTTP status. */
  const nextAdminSave = (page: Page, method: "PATCH" | "POST") =>
    page
      .waitForResponse((response) => response.url().includes("/api/admin/nvs-exams") && response.request().method() === method)
      .then((response) => response.status());

  const adminRow = (page: Page, exam: string): Locator =>
    page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: exam, exact: true }) });

  /** Opens a fresh page as the PMU Govt School User on the School's Exam Data Tab. */
  const openSchoolTab = async (browser: Browser): Promise<Page> => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await signInAs(page, EXAM_DATA_PMU);
    await page.goto(`/school/${EXAM_DATA_SCHOOL_CODE}`);
    await page.getByRole("tablist", { name: "School sections" }).getByRole("tab", { name: "Exam Data" }).click();
    await expect(page.getByRole("region", { name: "To record" })).toBeVisible();
    return page;
  };

  /** Reloads the School page (the tab's next load) and opens the Exam Data Tab again. */
  const reloadSchoolTab = async (page: Page) => {
    await page.reload();
    await page.getByRole("tablist", { name: "School sections" }).getByRole("tab", { name: "Exam Data" }).click();
    await expect(page.getByRole("region", { name: "To record" })).toBeVisible();
  };

  const datesNotAnnounced = (page: Page) =>
    page.getByRole("region", { name: "Dates not announced yet" }).locator("p");

  test("an Admin dates, adds, hides and switches off NVS Exams, and the School's tab shows each change on its next load", async ({
    adminPage,
    browser,
  }) => {
    const school = await openSchoolTab(browser);
    const toRecord = school.getByRole("region", { name: "To record" });
    // As seeded, with the fixture's four open windows.
    await expect(datesNotAnnounced(school)).toHaveText(
      "JEE Advanced, MHT CET, KCET, WBJEE, GUJCET, CA, NDA, CUET, NEST, NIFTEE, NCHMJEE",
    );
    for (const exam of ["NEET", "CLAT"]) {
      await expect(toRecord.getByRole("button", { name: `Record for ${exam}`, exact: true })).toBeVisible();
    }

    // The Admin reaches the screen from its /admin card.
    await adminPage.goto("/admin");
    await adminPage.getByRole("link", { name: /NVS Exams/ }).click();
    await expect(adminPage).toHaveURL(/\/admin\/nvs-exams$/);
    await expect(adminPage.getByRole("heading", { level: 1 })).toHaveText("NVS Exams 2026-27");
    await fetch(`${STUB}/__requests`, { method: "DELETE" });

    // 1. NDA: Opens today − 3, Closes today + 20, so it is open and In To record by itself.
    const ndaOpens = await istDay(-3);
    const ndaCloses = await istDay(20);
    const nda = adminRow(adminPage, "NDA");
    // A date saves when its input is left (QA-06), not on each change.
    let save = nextAdminSave(adminPage, "PATCH");
    await nda.getByLabel("Opens for NDA").fill(ndaOpens);
    await nda.getByLabel("Opens for NDA").blur();
    expect(await save).toBe(200);
    save = nextAdminSave(adminPage, "PATCH");
    await nda.getByLabel("Closes for NDA").fill(ndaCloses);
    await nda.getByLabel("Closes for NDA").blur();
    expect(await save).toBe(200);
    await expect(nda.getByRole("cell").nth(3)).toContainText("Open now · closes");
    await expect(nda.getByRole("switch", { name: "In To record for NDA" })).toHaveAttribute("aria-checked", "true");
    expect(await storedExam("NDA")).toEqual({
      opens: ndaOpens,
      closes: ndaCloses,
      exam_preparing_for: "NDA",
      visible: true,
      to_record_off: false,
      updated_by: ADMIN,
    });
    const occurrenceId = async (exam: string) =>
      Number(
        (
          await pool.query<{ id: string }>(
            `SELECT eo.id FROM exam_occurrence eo JOIN exam e ON e.id = eo.exam_id WHERE e.name = $1 AND eo.year = 2027`,
            [exam],
          )
        ).rows[0].id,
      );
    const ndaOccurrence = await occurrenceId("NDA");
    expect(await stubCalls()).toEqual([
      { method: "PATCH", path: `/api/exam_occurrence/${ndaOccurrence}`, body: { registration_start_date: ndaOpens, registration_end_date: null } },
      { method: "PATCH", path: `/api/exam_occurrence/${ndaOccurrence}`, body: { registration_start_date: ndaOpens, registration_end_date: ndaCloses } },
    ]);

    await reloadSchoolTab(school);
    // NDA closes last of the open exams, so its card comes last, green, 20 days left.
    const ndaCard = toRecord.getByRole("listitem").last();
    await expect(ndaCard).toContainText("NDA");
    await expect(ndaCard).toContainText("Open · 20 days left");
    await expect(ndaCard).toHaveAttribute("data-tone", "green");
    await expect(ndaCard.getByRole("button", { name: "Record for NDA", exact: true })).toBeVisible();
    await expect(datesNotAnnounced(school)).toHaveText(
      "JEE Advanced, MHT CET, KCET, WBJEE, GUJCET, CA, CUET, NEST, NIFTEE, NCHMJEE",
    );

    // 2. Add exam: KEAM for Engineering, opening today + 4 and closing today + 25.
    const keamOpens = await istDay(4);
    const keamCloses = await istDay(25);
    await fetch(`${STUB}/__requests`, { method: "DELETE" });
    const addExam = adminPage.getByRole("region", { name: "Add exam" });
    await addExam.getByLabel("Exam", { exact: true }).selectOption({ label: ADDED_EXAM });
    await addExam.getByLabel("Exam Preparing For").selectOption("Engineering");
    await addExam.getByLabel("Opens").fill(keamOpens);
    await addExam.getByLabel("Closes").fill(keamCloses);
    save = nextAdminSave(adminPage, "POST");
    await addExam.getByRole("button", { name: "Add exam" }).click();
    expect(await save).toBe(201);
    const keam = adminRow(adminPage, ADDED_EXAM);
    await expect(keam.getByRole("cell").nth(3)).toContainText("Opening soon ·");
    await expect(keam.getByRole("switch", { name: `In To record for ${ADDED_EXAM}` })).toBeDisabled();
    await expect(keam).toContainText("Turns on by itself");
    await expect(keam).toContainText("Visible");
    expect(await storedExam(ADDED_EXAM)).toEqual({
      opens: keamOpens,
      closes: keamCloses,
      exam_preparing_for: "Engineering",
      visible: true,
      to_record_off: false,
      updated_by: ADMIN,
    });
    const keamExamId = Number((await pool.query<{ id: string }>(`SELECT id FROM exam WHERE name = $1`, [ADDED_EXAM])).rows[0].id);
    expect(await stubCalls()).toEqual([
      {
        method: "POST",
        path: "/api/exam_occurrence",
        body: { exam_id: keamExamId, year: 2027, exam_session: null, registration_start_date: keamOpens, registration_end_date: keamCloses },
      },
    ]);
    // It is no longer offered.
    await expect(addExam.getByLabel("Exam", { exact: true }).getByRole("option", { name: ADDED_EXAM, exact: true })).toHaveCount(0);

    await reloadSchoolTab(school);
    const openingSoon = school.getByRole("region", { name: "Opening soon" });
    await expect(openingSoon.getByRole("listitem")).toHaveCount(1);
    await expect(openingSoon.getByRole("listitem")).toContainText(ADDED_EXAM);
    await expect(openingSoon.getByRole("button")).toHaveCount(0);
    await expect(school.getByRole("button", { name: `Record for ${ADDED_EXAM}` })).toHaveCount(0);

    // 3. Hide NEET: its saved Exam Applications stay in the database.
    const neet = adminRow(adminPage, "NEET");
    save = nextAdminSave(adminPage, "PATCH");
    await neet.getByRole("button", { name: "Hide" }).click();
    expect(await save).toBe(200);
    await expect(neet.getByRole("button", { name: "Make visible" })).toBeVisible();
    await expect(neet.getByRole("cell").last()).toContainText("Hidden");
    await expect(neet.getByRole("switch", { name: "In To record for NEET" })).toHaveAttribute("aria-checked", "false");
    await expect(neet.getByRole("switch", { name: "In To record for NEET" })).toBeDisabled();
    const neetBefore = await storedExam("NEET");
    expect(neetBefore).toEqual({
      opens: await istDay(-5),
      closes: await istDay(10),
      exam_preparing_for: "Medical",
      visible: false,
      to_record_off: false,
      updated_by: ADMIN,
    });
    const neetApplications = await pool.query(
      `SELECT ser.student_id::int AS student, ser.application_status, ser.application_number, ser.not_applied_reason
         FROM student_exam_record ser JOIN exam e ON e.id = ser.exam_id
        WHERE e.name = 'NEET' AND ser.exam_year = 2027 AND ser.student_id = ANY($1)
        ORDER BY ser.student_id`,
      [[studentIds.asha, studentIds.bhavna]],
    );
    expect(neetApplications.rows).toEqual([
      { student: studentIds.asha, application_status: "applied", application_number: "E2E-ADMIN-NEET-01", not_applied_reason: null },
      { student: studentIds.bhavna, application_status: "not_applied", application_number: null, not_applied_reason: "Not interested" },
    ]);

    await reloadSchoolTab(school);
    // NEET is in no section of the overview.
    for (const section of ["To record", "Opening soon", "Dates not announced yet"]) {
      await expect(school.getByRole("region", { name: section })).not.toContainText("NEET");
    }
    await expect(school.getByRole("region", { name: "Other exams" })).toHaveCount(0);
    // Nor in Asha's Other exams applied, though her NEET row is still stored.
    await school.getByRole("button", { name: "Record for CLAT", exact: true }).click();
    const ashaRow = school.getByRole("table", { name: "Students" }).getByRole("row").filter({ hasText: "Asha Rao" });
    await expect(ashaRow.getByRole("cell").nth(5)).toHaveText("None");

    // 4. CLAT, open, switched out of To record by the Admin.
    const clat = adminRow(adminPage, "CLAT");
    save = nextAdminSave(adminPage, "PATCH");
    await clat.getByRole("switch", { name: "In To record for CLAT" }).click();
    expect(await save).toBe(200);
    await expect(clat.getByRole("switch", { name: "In To record for CLAT" })).toHaveAttribute("aria-checked", "false");
    await expect(clat.getByRole("switch", { name: "In To record for CLAT" })).toBeEnabled();
    expect(await storedExam("CLAT")).toEqual({
      opens: await istDay(-5),
      closes: await istDay(10),
      exam_preparing_for: "CLAT",
      visible: true,
      to_record_off: true,
      updated_by: ADMIN,
    });

    await reloadSchoolTab(school);
    await expect(toRecord.getByRole("button", { name: "Record for CLAT", exact: true })).toHaveCount(0);
    const otherExams = school.getByRole("region", { name: "Other exams" });
    await expect(otherExams.getByRole("listitem")).toHaveCount(1);
    await expect(otherExams.getByRole("listitem")).toContainText("closes");
    await expect(otherExams.getByRole("listitem")).toContainText("you can still record or correct entries");
    // Still recordable: Farhan Not applied saves.
    await otherExams.getByRole("button", { name: "CLAT", exact: true }).click();
    await expect(school.getByRole("region", { name: "Recording for" }).getByRole("heading", { name: "CLAT" })).toBeVisible();
    const recorded = school
      .waitForResponse((response) => response.url().endsWith("/exam-data/applications") && response.request().method() === "POST")
      .then((response) => response.status());
    await school
      .getByRole("table", { name: "Students" })
      .getByRole("row")
      .filter({ hasText: "Farhan Ali" })
      .getByRole("button", { name: "Not applied", exact: true })
      .click();
    expect(await recorded).toBe(200);
    const farhan = await pool.query(
      `SELECT e.name AS exam, ser.exam_year, ser.application_status FROM student_exam_record ser JOIN exam e ON e.id = ser.exam_id
        WHERE ser.student_id = $1`,
      [studentIds.farhan],
    );
    expect(farhan.rows).toEqual([{ exam: "CLAT", exam_year: 2027, application_status: "not_applied" }]);
    await school.context().close();
  });

  test("a PMU Manager cannot open the admin screen or change an NVS Exam", async ({ page }) => {
    await signInAs(page, EXAM_DATA_MANAGER);
    // The page sends them away (to /dashboard, which may send them on to their School).
    await page.goto("/admin/nvs-exams");
    expect(new URL(page.url()).pathname).not.toBe("/admin/nvs-exams");
    await expect(page.getByRole("heading", { name: /NVS Exams/ })).toHaveCount(0);

    expect((await page.request.get("/api/admin/nvs-exams")).status()).toBe(403);
    const ndaConfig = await pool.query<{ id: string }>(
      `SELECT c.id FROM lms_nvs_exam_config c JOIN exam_occurrence eo ON eo.id = c.exam_occurrence_id JOIN exam e ON e.id = eo.exam_id
        WHERE e.name = 'NDA' AND eo.year = 2027`,
    );
    const patch = await page.request.patch(`/api/admin/nvs-exams/${ndaConfig.rows[0].id}`, { data: { visible: false } });
    expect(patch.status()).toBe(403);
    expect((await storedExam("NDA")).visible).toBe(true);
  });

  test("the DB Service stub refuses what db-service#915 refuses for an exam_occurrence", async () => {
    // The admin routes check these before calling, so the journey never hits them; checked here directly.
    const call = (method: string, path: string, body: unknown) =>
      fetch(`${STUB}/api${path}`, {
        method,
        headers: { Authorization: "Bearer e2e-db-service-token", "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }).then(async (response) => [response.status, await response.json()]);
    const nda = await pool.query<{ id: string; exam_id: string }>(
      `SELECT eo.id, eo.exam_id FROM exam_occurrence eo JOIN exam e ON e.id = eo.exam_id WHERE e.name = 'NDA' AND eo.year = 2027`,
    );
    const id = Number(nda.rows[0].id);
    const examId = Number(nda.rows[0].exam_id);
    const stored = { opens: await istDay(-3), closes: await istDay(20) };

    expect(await call("PATCH", `/exam_occurrence/${id}`, { registration_end_date: "2026-10-31", registration_start_date: "2026-11-01" })).toEqual([
      422,
      { errors: { registration_end_date: ["cannot be earlier than registration_start_date"] } },
    ]);
    expect(await call("PATCH", `/exam_occurrence/${id}`, { exam_occurrence: { registration_end_date: "2026-11-31" } })).toEqual([
      422,
      { errors: { registration_end_date: ["is invalid"] } },
    ]);
    expect(await call("POST", "/exam_occurrence", { exam_id: examId, year: 2027 })).toEqual([
      422,
      { errors: { exam_id: ["already has an occurrence for this year and session"] } },
    ]);
    expect(await call("POST", "/exam_occurrence", { exam_session: 1 })).toEqual([
      422,
      { errors: { exam_id: ["can't be blank"], year: ["can't be blank"] } },
    ]);
    const unchanged = await pool.query(
      `SELECT registration_start_date::text AS opens, registration_end_date::text AS closes FROM exam_occurrence WHERE id = $1`,
      [id],
    );
    expect(unchanged.rows).toEqual([stored]);

    // null clears a date.
    expect(await call("PATCH", `/exam_occurrence/${id}`, { registration_start_date: null, registration_end_date: null })).toEqual([
      200,
      { id, exam_id: examId, year: 2027, exam_session: null, registration_start_date: null, registration_end_date: null, session_date: null },
    ]);
  });

  // QA-06: Chromium reports a date typed key by key as a change per key, with
  // partial years (`0002-…`, `0020-…`, `0202-…`) and, over a stored date, a
  // blank on the way. Only the whole date, once the input is left, may be saved.
  test("an Admin types dates with the keyboard: only whole dates are saved, once each, and a stored date is never cleared on the way", async ({
    adminPage,
  }) => {
    await adminPage.goto("/admin/nvs-exams");
    await expect(adminPage.getByRole("heading", { level: 1 })).toHaveText("NVS Exams 2026-27");
    type Part = "day" | "month" | "year";
    /** The keys that type `YYYY-MM-DD` into a date input whose parts come in `order`. */
    const keysFor = (date: string, order: Part[]) => {
      const [year, month, day] = date.split("-");
      return order.map((part) => ({ year, month, day })[part]).join("");
    };
    // The order the browser's date input takes its parts in follows the
    // browser's locale (day, month, year in headless Chromium here, though
    // `navigator.language` may say en-US). Found by typing a probe date into
    // Add exam's Opens, which saves nothing, and then emptied.
    const probe = adminPage.getByRole("region", { name: "Add exam" }).getByLabel("Opens");
    let partOrder: Part[] | undefined;
    for (const order of [["day", "month", "year"], ["month", "day", "year"], ["year", "month", "day"]] as Part[][]) {
      await probe.fill("");
      await probe.focus();
      await probe.pressSequentially(keysFor("2027-12-31", order));
      if ((await probe.inputValue()) === "2027-12-31") {
        partOrder = order;
        break;
      }
    }
    await probe.fill("");
    expect(partOrder, "the date input's part order").toBeDefined();
    /**
     * Types `YYYY-MM-DD` into a date input key by key, from its first part,
     * then tabs out of it. Tab can first move between the input's own parts,
     * so it is pressed until the input is left (at most once per part, plus one).
     */
    const typeDate = async (input: Locator, date: string) => {
      await input.focus();
      await input.pressSequentially(keysFor(date, partOrder!), { delay: 30 });
      await expect(input).toHaveValue(date);
      for (let presses = 0; presses < 4 && (await input.evaluate((element) => element === document.activeElement)); presses++) {
        await adminPage.keyboard.press("Tab");
      }
      await expect(input).not.toBeFocused();
    };
    const datePatches = async () => (await stubCalls()).filter((call) => call.method === "PATCH");

    // 1. NEST has no dates: type Opens, then Closes.
    const nestOpens = await istDay(30);
    const nestCloses = await istDay(60);
    const nest = adminRow(adminPage, "NEST");
    const nestOccurrence = Number(
      (
        await pool.query<{ id: string }>(
          `SELECT eo.id FROM exam_occurrence eo JOIN exam e ON e.id = eo.exam_id WHERE e.name = 'NEST' AND eo.year = 2027`,
        )
      ).rows[0].id,
    );
    expect((await storedExam("NEST")).opens).toBeNull();
    await fetch(`${STUB}/__requests`, { method: "DELETE" });
    let save = nextAdminSave(adminPage, "PATCH");
    await typeDate(nest.getByLabel("Opens for NEST"), nestOpens);
    expect(await save).toBe(200);
    save = nextAdminSave(adminPage, "PATCH");
    await typeDate(nest.getByLabel("Closes for NEST"), nestCloses);
    expect(await save).toBe(200);
    await expect(nest.getByRole("cell").nth(3)).toContainText("Opening soon ·");
    await expect(nest.getByRole("alert")).toHaveCount(0);
    // One PATCH per typed date, each with whole dates only.
    expect(await datePatches()).toEqual([
      { method: "PATCH", path: `/api/exam_occurrence/${nestOccurrence}`, body: { registration_start_date: nestOpens, registration_end_date: null } },
      { method: "PATCH", path: `/api/exam_occurrence/${nestOccurrence}`, body: { registration_start_date: nestOpens, registration_end_date: nestCloses } },
    ]);
    expect(await storedExam("NEST")).toMatchObject({ opens: nestOpens, closes: nestCloses, visible: true });

    // 2. CLAT is open with stored dates: type a new Closes over the stored one.
    const clat = adminRow(adminPage, "CLAT");
    const clatBefore = await storedExam("CLAT");
    expect(clatBefore.closes).not.toBeNull();
    const clatCloses = await istDay(15);
    await fetch(`${STUB}/__requests`, { method: "DELETE" });
    save = nextAdminSave(adminPage, "PATCH");
    await typeDate(clat.getByLabel("Closes for CLAT"), clatCloses);
    expect(await save).toBe(200);
    await expect(clat.getByRole("alert")).toHaveCount(0);
    const clatOccurrence = Number(
      (
        await pool.query<{ id: string }>(
          `SELECT eo.id FROM exam_occurrence eo JOIN exam e ON e.id = eo.exam_id WHERE e.name = 'CLAT' AND eo.year = 2027`,
        )
      ).rows[0].id,
    );
    // Never a cleared (null) Closes or a partial year on the way.
    expect(await datePatches()).toEqual([
      {
        method: "PATCH",
        path: `/api/exam_occurrence/${clatOccurrence}`,
        body: { registration_start_date: clatBefore.opens, registration_end_date: clatCloses },
      },
    ]);
    expect(await storedExam("CLAT")).toEqual({ ...clatBefore, closes: clatCloses });

    // 3. A Closes before CLAT's Opens, typed key by key: flagged, never sent.
    const tooEarly = await istDay(-10);
    await fetch(`${STUB}/__requests`, { method: "DELETE" });
    await typeDate(clat.getByLabel("Closes for CLAT"), tooEarly);
    await expect(clat.getByRole("alert")).toHaveText("Closes is before Opens. Not saved.");
    expect(await datePatches()).toEqual([]);
    expect(await storedExam("CLAT")).toEqual({ ...clatBefore, closes: clatCloses });
  });
});
