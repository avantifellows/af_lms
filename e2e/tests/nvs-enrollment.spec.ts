import ExcelJS from "exceljs";
import type { Locator, Page } from "@playwright/test";

import { test, expect, signInAs } from "../fixtures/auth";
import { getTestPool } from "../helpers/db";
import {
  enrolAtNvsSchool,
  removeNvsEnrollmentFixture,
  seedNvsEnrollmentFixture,
} from "../helpers/nvs-enrollment-fixtures";
import {
  TEST_ATTENDANCE_PMU,
  TEST_ATTENDANCE_SCHOOL_CODE,
  removeTestAttendanceFixture,
  seedTestAttendanceFixture,
} from "../helpers/test-attendance-fixtures";

// e2e/helpers/db-service-stub.mjs, where a spec reads what the app sent.
const DB_SERVICE_STUB = "http://localhost:3902";

// NVS Enrollment tab (#645). The e2e dump has no JNV School with a listed NVS
// Student, so this reuses the Test Attendance fixture (two NVS Students at JNV
// Bhavnagar, 14042, and a PMU Govt School User there) and fills one Student's
// details by SQL. Mocked SQL in the unit tests cannot prove the roster reads
// the Grade 10 % columns; this does.
test.describe("NVS Enrollment tab", () => {
  const pool = getTestPool();

  test.beforeAll(async () => {
    await seedTestAttendanceFixture(pool);
    await enrolAtNvsSchool(pool, ["E2E-TA-11", "E2E-TA-12"]);
    // Grade 11 "Tara Eleven": every Required Detail but CWSN and Grade 10 %
    // in Science, with a state-board G10 board and a stored Grade 10 % in Maths.
    await pool.query(
      `UPDATE "user"
          SET gender = 'Female', date_of_birth = DATE '2009-05-15', phone = '9000065301'
        WHERE email = 'e2e-test-attendance-11@test.local'`,
    );
    await pool.query(
      `UPDATE student
          SET category = 'OBC', physically_handicapped = NULL, annual_family_income = '1 - 3 Lakhs',
              board_stream = 'PCM', g10_board = 'RBSE',
              percentage_in_grade_10_math = '87', percentage_in_grade_10_science = NULL
        WHERE student_id = 'E2E-TA-11'`,
    );
    // Grade 12 "Uday Twelve": every Required Detail but Annual Family Income.
    await pool.query(
      `UPDATE "user"
          SET gender = 'Male', date_of_birth = DATE '2008-03-02', phone = '9000065302'
        WHERE email = 'e2e-test-attendance-12@test.local'`,
    );
    await pool.query(
      `UPDATE student
          SET category = 'SC', physically_handicapped = FALSE, annual_family_income = NULL,
              board_stream = 'PCB', g10_board = 'CBSE',
              percentage_in_grade_10_math = '64', percentage_in_grade_10_science = '100'
        WHERE student_id = 'E2E-TA-12'`,
    );
  });

  test.afterAll(async () => {
    await removeTestAttendanceFixture(pool);
  });

  test("a Grade 11 card names its missing Required Details and shows the stored Grade 10 %", async ({ page }) => {
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await page.goto(`/school/${TEST_ATTENDANCE_SCHOOL_CODE}`);
    await expect(page.getByRole("tab", { name: "Enrollment" })).toHaveAttribute("aria-selected", "true");

    // The Student card: the card box around Tara's name heading.
    const card = page.locator("div.overflow-hidden").filter({ has: page.getByRole("heading", { name: "Tara Eleven" }) });
    await expect(card.getByText("2 details missing")).toBeVisible();
    await expect(card.getByText("Missing: CWSN, Grade 10 % in Science")).toBeVisible();

    // The value under a field's label; exact, as the "Missing:" line repeats labels.
    const fieldValue = (label: string) =>
      card.getByText(label, { exact: true }).locator("xpath=following-sibling::*[1]");
    await card.getByRole("button", { name: "Expand" }).click();
    await expect(fieldValue("Grade 10 % in Maths")).toHaveText("87");
    await expect(fieldValue("Grade 10 % in Science")).toHaveText("Missing");
    await expect(fieldValue("G10 board")).toHaveText("RBSE");
  });

  // A phone as well as the desktop: Schools fill these in on phones.
  for (const [device, viewport] of [
    ["desktop", { width: 1280, height: 900 }],
    ["phone", { width: 375, height: 812 }],
  ] as const) {
    test(`Data completeness counts the gaps and a chip narrows the cards (${device})`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await signInAs(page, TEST_ATTENDANCE_PMU);
      await page.goto(`/school/${TEST_ATTENDANCE_SCHOOL_CODE}`);

      const section = page.getByTestId("data-completeness");
      const tara = page.getByRole("heading", { name: "Tara Eleven" });
      const uday = page.getByRole("heading", { name: "Uday Twelve" });
      await expect(section.getByText("0 of 2 students have every detail (0%)")).toBeVisible();
      await expect(section.getByRole("button", { name: "1 of 2 students missing Annual Family Income" })).toBeVisible();
      await expect(section.getByRole("button", { name: "1 of 2 students missing Grade 10 % in Science" })).toBeVisible();
      await expect(tara).toBeVisible();
      await expect(uday).toBeVisible();

      const cwsn = section.getByRole("button", { name: "1 of 2 students missing CWSN" });
      await cwsn.click();
      await expect(section.getByTestId("completeness-filter-bar")).toContainText("1 of 2 students");
      await expect(tara).toBeVisible();
      await expect(uday).toBeHidden();

      if (device === "phone") {
        // Tappable (44px, the style guide's minimum) and no sideways scroll.
        for (const button of await section.getByRole("button").all()) {
          expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
      }

      await section.getByRole("button", { name: "Clear" }).click();
      await expect(uday).toBeVisible();
    });
  }

  for (const [device, viewport] of [
    ["desktop", { width: 1280, height: 900 }],
    ["phone", { width: 375, height: 812 }],
  ] as const) {
    test(`Edit Student saves a missing detail as it is filled, and the card follows (${device})`, async ({ page }) => {
      // Both runs start from the same gap: the test itself fills it.
      await pool.query(
        `UPDATE student SET annual_family_income = NULL, father_name = NULL WHERE student_id = 'E2E-TA-12'`,
      );
      await page.setViewportSize(viewport);
      await signInAs(page, TEST_ATTENDANCE_PMU);
      await page.goto(`/school/${TEST_ATTENDANCE_SCHOOL_CODE}`);

      const card = page.locator("div.overflow-hidden").filter({ has: page.getByRole("heading", { name: "Uday Twelve" }) });
      await expect(card.getByText("Missing: Annual Family Income")).toBeVisible();
      await card.getByRole("button", { name: "Edit" }).click();

      const modal = page.getByRole("dialog");
      await expect(
        modal.getByText(
          "1 required detail is missing: Annual Family Income. Fill it in here; each change saves on its own.",
        ),
      ).toBeVisible();
      const income = modal.getByLabel("Yearly / Annual Family Income");
      await expect(income).toHaveAccessibleDescription("Missing");
      await expect(modal.getByText("Missing", { exact: true })).toHaveCount(1);

      const note = modal.getByRole("status");
      await expect(note).toHaveText("Changes save automatically as you fill them in.");
      await income.selectOption("Rs. 1,00,000-2,00,000");
      await expect(note).toHaveText("✓ All changes saved");
      await expect(modal.getByText("Every required detail is filled.")).toBeVisible();
      await expect(modal.getByText("Missing", { exact: true })).toHaveCount(0);
      // The card behind the open form is read again from the database.
      await expect(card.getByText("Missing: Annual Family Income")).toHaveCount(0);

      // A typed detail saves when its field is left.
      await modal.getByLabel("Father Name").fill("K. Suresh");
      await modal.getByLabel("Gender").focus();
      await expect
        .poll(async () => {
          const { rows } = await pool.query(
            `SELECT father_name, annual_family_income FROM student WHERE student_id = 'E2E-TA-12'`,
          );
          return rows[0];
        })
        .toEqual({ father_name: "K. Suresh", annual_family_income: "Rs. 1,00,000-2,00,000" });
      await expect(note).toBeInViewport();
      await expect(modal.getByRole("button", { name: "Close", exact: true })).toBeInViewport();
      await expect(modal.getByRole("button", { name: "Save Changes" })).toBeInViewport();
      await page.screenshot({ path: test.info().outputPath(`edit-student-${device}.png`) });

      if (device === "phone") {
        // Every field is tappable (44px) and fits the screen: no sideways scroll.
        for (const field of await modal.locator("select, input:enabled:not([type=checkbox])").all()) {
          const box = await field.boundingBox();
          expect(box?.height).toBeGreaterThanOrEqual(44);
          expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
      }
    });
  }

  for (const [device, viewport] of [
    ["desktop", { width: 1280, height: 900 }],
    ["phone", { width: 375, height: 812 }],
  ] as const) {
    test(`CWSN is answered before Category and the two are stored as a pair (${device})`, async ({ page }) => {
      const store = (category: string, cwsn: boolean | null) =>
        pool.query(
          `UPDATE student SET category = $1, physically_handicapped = $2 WHERE student_id = 'E2E-TA-11'`,
          [category, cwsn],
        );
      const stored = async () => {
        const { rows } = await pool.query(
          `SELECT category, physically_handicapped FROM student WHERE student_id = 'E2E-TA-11'`,
        );
        return rows[0];
      };
      await store("PWD-EWS", null);
      await page.setViewportSize(viewport);
      await signInAs(page, TEST_ATTENDANCE_PMU);
      await page.goto(`/school/${TEST_ATTENDANCE_SCHOOL_CODE}`);

      const card = page.locator("div.overflow-hidden").filter({ has: page.getByRole("heading", { name: "Tara Eleven" }) });
      await card.getByRole("button", { name: "Edit" }).click();
      const modal = page.getByRole("dialog");
      const cwsn = modal.getByLabel("Children with Special Needs (CWSN)");
      const category = modal.getByLabel("Category");
      await expect(cwsn).toHaveValue("");
      await expect(category).toBeDisabled();
      await expect(category).toHaveAccessibleDescription("Answer CWSN first.");
      await category.scrollIntoViewIfNeeded();
      await page.screenshot({ path: test.info().outputPath(`cwsn-unanswered-${device}.png`) });

      await cwsn.selectOption("No");
      await expect(modal.getByRole("status")).toHaveText("✓ All changes saved");
      expect(await stored()).toEqual({ category: "Gen-EWS", physically_handicapped: false });
      // The card behind the open form is read again from the database.
      await expect(card.getByText("Missing: Grade 10 % in Science")).toBeVisible();

      await cwsn.selectOption("Yes");
      await expect.poll(stored).toEqual({ category: "PWD-EWS", physically_handicapped: true });
      await category.selectOption("SC");
      await expect.poll(stored).toEqual({ category: "PWD-SC", physically_handicapped: true });
      await expect(modal.getByText("Saved as PWD-SC because CWSN is Yes.")).toBeVisible();
      await page.screenshot({ path: test.info().outputPath(`cwsn-answered-${device}.png`) });

      // As the other tests expect to find Tara.
      await store("OBC", null);
    });
  }

  for (const [device, viewport] of [
    ["desktop", { width: 1280, height: 900 }],
    ["phone", { width: 375, height: 812 }],
  ] as const) {
    test(`Grade 10 % is typed in Edit Student, stored, and read back on the card (${device})`, async ({ page }) => {
      const store = (math: string | null, science: string | null) =>
        pool.query(
          `UPDATE student SET percentage_in_grade_10_math = $1, percentage_in_grade_10_science = $2 WHERE student_id = 'E2E-TA-11'`,
          [math, science],
        );
      const stored = async () => {
        const { rows } = await pool.query(
          `SELECT percentage_in_grade_10_math AS math, percentage_in_grade_10_science AS science FROM student WHERE student_id = 'E2E-TA-11'`,
        );
        return rows[0];
      };
      await store("85.5", null);
      await page.setViewportSize(viewport);
      await signInAs(page, TEST_ATTENDANCE_PMU);
      await page.goto(`/school/${TEST_ATTENDANCE_SCHOOL_CODE}`);

      const card = page.locator("div.overflow-hidden").filter({ has: page.getByRole("heading", { name: "Tara Eleven" }) });
      await expect(card.getByText("Missing: CWSN, Grade 10 % in Maths, Grade 10 % in Science")).toBeVisible();
      await card.getByRole("button", { name: "Edit" }).click();
      const modal = page.getByRole("dialog");
      const note = modal.getByRole("status");
      const maths = modal.getByLabel("Grade 10 % in Maths");
      const science = modal.getByLabel("Grade 10 % in Science");
      await expect(maths).toHaveValue("");
      await expect(maths).toHaveAccessibleDescription("Missing");

      await maths.pressSequentially("-6a4");
      await expect(maths).toHaveValue("64");
      await science.focus();
      await expect(note).toHaveText("✓ All changes saved");
      expect(await stored()).toEqual({ math: "64", science: null });

      await science.pressSequentially("101");
      await maths.focus();
      await expect(modal.getByText("Enter a whole number from 0 to 100", { exact: true })).toBeVisible();
      await expect(modal.getByRole("button", { name: "Save Changes" })).toBeDisabled();
      expect(await stored()).toEqual({ math: "64", science: null });
      await page.screenshot({ path: test.info().outputPath(`grade-10-percentage-${device}.png`) });

      await science.fill("100");
      await maths.focus();
      await expect.poll(stored).toEqual({ math: "64", science: "100" });
      // The card behind the open form is read again from the database.
      await expect(card.getByText("Missing: CWSN", { exact: true })).toBeVisible();
      await modal.getByRole("button", { name: "Close", exact: true }).click();
      await card.getByRole("button", { name: "Expand" }).click();
      const fieldValue = (label: string) =>
        card.getByText(label, { exact: true }).locator("xpath=following-sibling::*[1]");
      await expect(fieldValue("Grade 10 % in Maths")).toHaveText("64");
      await expect(fieldValue("Grade 10 % in Science")).toHaveText("100");

      // As the other tests expect to find Tara.
      await store("87", null);
    });
  }

  for (const [device, viewport] of [
    ["desktop", { width: 1280, height: 900 }],
    ["phone", { width: 375, height: 812 }],
  ] as const) {
    test(`G10 board is searched in the stored board list (${device})`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await signInAs(page, TEST_ATTENDANCE_PMU);
      await page.goto(`/school/${TEST_ATTENDANCE_SCHOOL_CODE}`);

      const card = page.locator("div.overflow-hidden").filter({ has: page.getByRole("heading", { name: "Tara Eleven" }) });
      await card.getByRole("button", { name: "Edit" }).click();
      const modal = page.getByRole("dialog");
      const board = modal.getByRole("combobox", { name: "G10 board" });
      await expect(board).toHaveValue("Board of Secondary Education, Rajasthan (RBSE)");

      await board.click();
      const list = modal.getByRole("listbox", { name: "G10 boards" });
      await expect(list.getByRole("option")).toHaveCount(43);
      // The chosen board is scrolled to, and typing replaces its name.
      await expect(list.getByRole("option", { selected: true })).toBeInViewport();
      await page.screenshot({ path: test.info().outputPath(`g10-board-open-${device}.png`) });
      await page.keyboard.type("ICSE");
      await expect(board).toHaveValue("ICSE");
      const cisce = list
        .getByRole("group", { name: "National boards" })
        .getByRole("option", { name: "Council for the Indian School Certificate Examinations (CISCE)" });
      await expect(cisce).toBeInViewport({ ratio: 1 });
      await expect(list.getByRole("option")).toHaveCount(1);
      await page.screenshot({ path: test.info().outputPath(`g10-board-search-${device}.png`) });

      const clear = modal.getByRole("button", { name: "Clear search" });
      if (device === "phone") {
        // The field is too narrow for the chosen board's name, so it is below too.
        await expect(modal.getByText("Board of Secondary Education, Rajasthan (RBSE)", { exact: true })).toBeVisible();
        for (const target of [board, cisce, clear]) {
          const box = await target.boundingBox();
          expect(box?.height).toBeGreaterThanOrEqual(44);
          expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
      }

      // Nothing was picked, so nothing is saved.
      await clear.click();
      await expect(board).toHaveValue("Board of Secondary Education, Rajasthan (RBSE)");
      await page.keyboard.press("Escape");
      await expect(list).toBeHidden();
      await expect(modal.getByRole("status")).toHaveText("Changes save automatically as you fill them in.");
    });
  }

  for (const [device, viewport] of [
    ["desktop", { width: 1280, height: 900 }],
    ["phone", { width: 375, height: 812 }],
  ] as const) {
    test(`Add Student asks for all 13 details and sends them (${device})`, async ({ page }) => {
      await fetch(`${DB_SERVICE_STUB}/__requests`, { method: "DELETE" });
      await page.setViewportSize(viewport);
      await signInAs(page, TEST_ATTENDANCE_PMU);
      await page.goto(`/school/${TEST_ATTENDANCE_SCHOOL_CODE}`);
      await page.getByRole("button", { name: "Add Student" }).click();

      const modal = page.getByRole("dialog");
      const field = (name: string) => modal.getByLabel(name, { exact: true });
      const submit = modal.getByRole("button", { name: "Add Student", exact: true });
      const board = modal.getByRole("combobox", { name: "G10 board" });
      await expect(submit).toBeDisabled();
      await expect(
        modal.getByText("Fill in or correct: Student Name, Date of Birth, Grade and 10 more"),
      ).toBeVisible();
      await expect(field("Category")).toBeDisabled();
      await expect(field("Category")).toHaveAccessibleDescription("Answer CWSN first.");
      await page.screenshot({ path: test.info().outputPath(`add-student-empty-${device}.png`) });

      await field("Student Name").fill("Nisha New");
      await field("Date of Birth").fill("2010-01-02");
      await field("Grade").selectOption("11");
      await field("Gender").selectOption("Female");
      await field("CWSN").selectOption("Yes");
      await field("Category").selectOption("Gen-EWS");
      // By an older short form, from the stored board list.
      await board.click();
      await page.keyboard.type("BSER");
      const rbse = modal.getByRole("option", { name: "Board of Secondary Education, Rajasthan (RBSE)" });
      await expect(rbse).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: test.info().outputPath(`add-student-board-${device}.png`) });
      await rbse.click();
      await field("Grade 10 % in Maths").fill("101");
      await field("Grade 10 % in Science").fill("100");
      await field("Board Stream").selectOption("PCM");
      await field("Primary Exam preparing for").selectOption("Engineering");
      await field("Parents Phone Number").fill("9000065399");
      await field("Yearly / Annual Family Income").selectOption("Less than Rs. 1,00,000");

      await expect(modal.getByText("Enter a whole number from 0 to 100", { exact: true })).toBeVisible();
      await expect(modal.getByText("Fill in or correct: Grade 10 % in Maths", { exact: true })).toBeVisible();
      await expect(submit).toBeDisabled();
      if (device === "phone") {
        for (const control of await modal.locator("input, select, button").all()) {
          const box = await control.boundingBox();
          expect(box!.x).toBeGreaterThanOrEqual(0);
          expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
        }
        for (const control of await modal.locator("input, select").all()) {
          expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
      }
      await field("Grade 10 % in Maths").scrollIntoViewIfNeeded();
      await page.screenshot({ path: test.info().outputPath(`add-student-filled-${device}.png`) });

      await field("Grade 10 % in Maths").fill("64");
      await submit.click();
      await expect(
        page.getByRole("heading", { name: "Student successfully added with 9000065399" }),
      ).toBeVisible();

      const requests: Array<{ path: string; body: { rows: unknown[] } }> = await (
        await fetch(`${DB_SERVICE_STUB}/__requests`)
      ).json();
      const created = requests.filter(({ path }) => path === "/api/lms/students/bulk-create-with-enrollments");
      expect(created.map(({ body }) => body.rows)).toEqual([
        [
          {
            row_number: 1,
            grade: 11,
            student_name: "Nisha New",
            date_of_birth: "2010-01-02",
            gender: "Female",
            category: "PWD-EWS",
            physically_handicapped: true,
            g10_board: "RBSE",
            percentage_in_grade_10_math: "64",
            percentage_in_grade_10_science: "100",
            board_stream: "PCM",
            stream: "engineering",
            father_name: "",
            phone: "9000065399",
            annual_family_income: "Less than Rs. 1,00,000",
            student_id: "9000065399",
          },
        ],
      ]);
    });
  }
});

// The whole tab in one sitting (#663), on its own roster
// (e2e/helpers/nvs-enrollment-fixtures.ts). Expected numbers, counted by hand:
//
//   Grade 11  Asha Pillai    Engineering  nothing missing
//             Bharat Rao     Engineering  CWSN, G10 board, Grade 10 % in Maths
//             Chitra Rao     Medical      Annual Family Income, G10 board
//   Grade 12  Dev Rao        Engineering  CWSN, Grade 10 % in Science
//             Esha Pillai    Medical      Parents Phone Number, CWSN
//   Grade 10  Farhan Khan    Engineering  everything blank, not counted
//   Dropout   Gita Sen       Medical      everything blank, not counted
//
//   5 counted, 1 complete (20%), 4 incomplete. 5 x 13 = 65 details, 9 missing:
//   56 filled, 86%. CWSN 3, G10 board 2; Parents Phone Number, Annual Family
//   Income, Grade 10 % in Maths and in Science 1 each; the other 7 complete.
//
//   The journey fills Bharat's three, one at a time:
//     CWSN                 57 of 65, 88%; CWSN 2
//     G10 board            58 of 65, 89%; G10 board 1
//     Grade 10 % in Maths  59 of 65, 91%; 2 complete (40%), 3 incomplete
//
//   Then Engineering and "rao" leave Bharat (complete) and Dev: 1 of 2 (50%).
test.describe("NVS Enrollment journey", () => {
  const pool = getTestPool();

  // The journey changes Bharat, so each run starts from a fresh roster.
  test.beforeEach(async () => {
    await seedNvsEnrollmentFixture(pool);
  });

  test.afterAll(async () => {
    await removeNvsEnrollmentFixture(pool);
  });

  /** Nothing scrolls the page sideways, and every control in `root` is reachable. */
  const expectFitsScreen = async (page: Page, root: Locator) => {
    const width = page.viewportSize()!.width;
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    for (const control of await root.locator("button:visible, select:visible, input:visible").all()) {
      const box = (await control.boundingBox())!;
      const name = await control.evaluate((el) => el.getAttribute("aria-label") || el.id || el.textContent);
      expect(box.x, `${name} starts on screen`).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, `${name} ends on screen`).toBeLessThanOrEqual(width);
      // On a phone every control is tappable: 44px, the style guide's minimum.
      if (width < 640) expect(box.height, `${name} is tappable`).toBeGreaterThanOrEqual(44);
    }
  };

  for (const [device, viewport] of [
    ["desktop", { width: 1280, height: 900 }],
    ["phone", { width: 375, height: 812 }],
  ] as const) {
    test(`a School finds, fills and downloads its missing details (${device})`, async ({ page }) => {
      await fetch(`${DB_SERVICE_STUB}/__requests`, { method: "DELETE" });
      await page.setViewportSize(viewport);
      await signInAs(page, TEST_ATTENDANCE_PMU);
      await page.goto(`/school/${TEST_ATTENDANCE_SCHOOL_CODE}`);

      const main = page.getByRole("main");
      const section = page.getByTestId("data-completeness");
      const info = section.getByTestId("completeness-row-info").getByRole("button");
      const incomplete = section.getByRole("button", { name: /^Incomplete: / });
      const names = page.locator("div.overflow-hidden h3");
      const cardOf = (name: string) =>
        page.locator("div.overflow-hidden").filter({ has: page.getByRole("heading", { name }) });
      const shot = (name: string) =>
        page.screenshot({ path: test.info().outputPath(`journey-${name}-${device}.png`), fullPage: true });

      // 1. What is missing, and for whom.
      await expect(section.getByText("1 of 5 students have every detail (20%)")).toBeVisible();
      await expect(incomplete).toHaveText("Incomplete4");
      await expect(info).toHaveText([
        "Info86%",
        "CWSN3",
        "G10 board2",
        "Parents Phone Number1",
        "Annual Family Income1",
        "Grade 10 % in Maths1",
        "Grade 10 % in Science1",
      ]);
      await expect(section.getByText("✓ 7 complete")).toBeVisible();
      await expect(names).toHaveText([
        "Farhan Khan",
        "Asha Pillai",
        "Bharat Rao",
        "Chitra Rao",
        "Dev Rao",
        "Esha Pillai",
      ]);
      await expect(cardOf("Asha Pillai").getByText(/missing/i)).toHaveCount(0);
      await expect(cardOf("Farhan Khan").getByText(/missing/i)).toHaveCount(0);
      await expect(cardOf("Esha Pillai").getByText("Missing: Parents Phone Number, CWSN")).toBeVisible();
      await expectFitsScreen(page, main);
      await shot("tab");

      await page.getByRole("button", { name: "Dropout (1)" }).click();
      await expect(names).toHaveText(["Gita Sen"]);
      await expect(cardOf("Gita Sen").getByText(/missing/i)).toHaveCount(0);
      await page.getByRole("button", { name: "Active (6)" }).click();

      // 2. A chip narrows the list to the Students it counted.
      await section.getByRole("button", { name: "3 of 5 students missing CWSN" }).click();
      const bar = section.getByTestId("completeness-filter-bar");
      await expect(bar).toContainText("Missing CWSN");
      await expect(bar).toContainText("3 of 5 students");
      await expect(names).toHaveText(["Bharat Rao", "Dev Rao", "Esha Pillai"]);
      await expectFitsScreen(page, main);
      await bar.getByRole("button", { name: "Clear" }).click();
      await expect(names).toHaveCount(6);

      // 3. Fill Bharat's three; the card and the counts follow behind the form.
      const bharat = cardOf("Bharat Rao");
      await expect(bharat.getByText("3 details missing")).toBeVisible();
      await bharat.getByRole("button", { name: "Edit" }).click();
      const modal = page.getByRole("dialog");
      const note = modal.getByRole("status");
      await expect(
        modal.getByText("3 required details are missing: CWSN, G10 board, Grade 10 % in Maths."),
      ).toBeVisible();
      await expectFitsScreen(page, modal);

      await modal.getByLabel("Children with Special Needs (CWSN)").selectOption("No");
      await expect(note).toHaveText("✓ All changes saved");
      await expect(bharat.getByText("Missing: G10 board, Grade 10 % in Maths")).toBeVisible();
      await expect(bharat.getByText("2 details missing")).toBeVisible();
      await expect(info.nth(0)).toHaveText("Info88%");
      await expect(info.nth(1)).toHaveText("CWSN2");

      // By an older short form: Haryana's board was HBSE.
      await modal.getByRole("combobox", { name: "G10 board" }).click();
      await page.keyboard.type("HBSE");
      await expectFitsScreen(page, modal);
      await modal.getByRole("option", { name: "Board of School Education Haryana (BSEH)" }).click();
      await expect(bharat.getByText("Missing: Grade 10 % in Maths")).toBeVisible();
      await expect(bharat.getByText("1 detail missing")).toBeVisible();
      await expect(note).toHaveText("✓ All changes saved");
      await expect(info.nth(0)).toHaveText("Info89%");
      await expect(section.getByRole("button", { name: "1 of 5 students missing G10 board", includeHidden: true })).toBeVisible();

      await modal.getByLabel("Grade 10 % in Maths").pressSequentially("64");
      await page.keyboard.press("Tab");
      await expect(bharat.getByText(/missing/i)).toHaveCount(0);
      await expect(section.getByText("2 of 5 students have every detail (40%)")).toBeVisible();
      await expect(info).toHaveText([
        "Info91%",
        "CWSN2",
        "Parents Phone Number1",
        "Annual Family Income1",
        "G10 board1",
        "Grade 10 % in Science1",
      ]);
      await expect(section.getByText("✓ 8 complete")).toBeVisible();
      await expect(modal.getByText("Every required detail is filled.")).toBeVisible();
      await expect(note).toHaveText("✓ All changes saved");
      await expectFitsScreen(page, modal);
      await page.screenshot({ path: test.info().outputPath(`journey-edit-${device}.png`) });
      await modal.getByRole("button", { name: "Close", exact: true }).click();
      await expect(modal).toBeHidden();

      const { rows: stored } = await pool.query(
        `SELECT category, physically_handicapped, g10_board, percentage_in_grade_10_math, percentage_in_grade_10_science
           FROM student WHERE student_id = 'E2E-NE-2'`,
      );
      expect(stored).toEqual([
        {
          category: "OBC",
          physically_handicapped: false,
          g10_board: "BSEH",
          percentage_in_grade_10_math: "64",
          percentage_in_grade_10_science: "78",
        },
      ]);
      const requests: Array<{ method: string; path: string; body: Record<string, unknown> }> = await (
        await fetch(`${DB_SERVICE_STUB}/__requests`)
      ).json();
      // One request per detail, each carrying nothing else of Bharat's; CWSN and
      // Category always travel as a pair.
      const envelope = { program_id: 64, school: expect.objectContaining({ code: "14042" }) };
      const details = [
        { physically_handicapped: false, category: "OBC" },
        { g10_board: "BSEH" },
        { percentage_in_grade_10_math: "64" },
      ];
      expect(requests).toEqual(
        details.map((detail) => ({
          method: "PATCH",
          path: expect.stringMatching(/^\/api\/lms\/students\/\d+\/update-with-enrollments$/),
          body: expect.objectContaining({ ...envelope, ...detail }),
        })),
      );
      const sentDetails = requests.map(({ body }) =>
        Object.keys(body).filter((key) => details.some((detail) => Object.hasOwn(detail, key))).sort(),
      );
      expect(sentDetails).toEqual([
        ["category", "physically_handicapped"],
        ["g10_board"],
        ["percentage_in_grade_10_math"],
      ]);

      // 4. Download exactly what a filter and a search leave on screen.
      await page.getByLabel("Filter by Exam Preparing For:").selectOption({ label: "Engineering (4)" });
      await page.getByRole("searchbox", { name: "Search students" }).fill("rao");
      await expect(names).toHaveText(["Bharat Rao", "Dev Rao"]);
      await expect(page.getByTestId("enrollment-filtered-count")).toHaveText("Showing 2 of 6 students");
      await expect(section.getByText("1 of 2 students have every detail (50%)")).toBeVisible();
      await expectFitsScreen(page, main);
      await shot("filtered");
      const onScreen = page.url();
      const [download, request] = await Promise.all([
        page.waitForEvent("download"),
        page.waitForRequest(/\/students\/export/),
        page.getByRole("button", { name: "Download List" }).click(),
      ]);
      expect(download.suggestedFilename()).toBe("nvs-students-14042.xlsx");
      // The search text can be a name or a phone number: it stays out of the
      // address, which browser history, the downloads list and server logs keep.
      expect(new URL(request.url()).search).toBe("");
      expect(new URL(download.url()).search).toBe("");
      expect(request.postData()).toBe("stream=engineering&search=rao");
      // The page stays as it was, in the same tab.
      expect(page.url()).toBe(onScreen);
      expect(page.context().pages()).toHaveLength(1);
      await expect(names).toHaveText(["Bharat Rao", "Dev Rao"]);
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.readFile((await download.path())!);
      expect(sheetRows(workbook, "Active")).toEqual([
        [
          "Grade", "Student Name", "Date of Birth", "Gender", "Category", "CWSN", "PEN Number", "G10 board",
          "Grade 10 Roll no", "Board Stream", "Primary Exam preparing for", "Father Name", "Parents Phone Number",
          "Yearly / Annual Family Income", "APAAR ID", "Student ID", "Grade 10 % in Maths", "Grade 10 % in Science",
          "Missing details",
        ],
        [
          11, "Bharat Rao", "2010-02-12", "Male", "OBC", "No", "", "Board of School Education Haryana (BSEH)",
          "", "PCM", "Engineering", "", "9000066302",
          "Rs. 1,00,000-2,00,000", "", "E2E-NE-2", 64, 78,
          "",
        ],
        [
          12, "Dev Rao", "2009-04-14", "Male", "OBC", "", "", "Board of Secondary Education, Rajasthan (RBSE)",
          "", "PCM", "Engineering", "", "9000066304",
          "Rs. 1,00,000-2,00,000", "", "E2E-NE-4", 72, "",
          "CWSN, Grade 10 % in Science",
        ],
      ]);
      expect(sheetRows(workbook, "Dropout").slice(1)).toEqual([
        [12, "Gita Sen", "", "", "", "", "", "", "", "", "Medical", "", "", "", "", "E2E-NE-7", "", "", ""],
      ]);
    });
  }

  for (const [device, viewport] of [
    ["desktop", { width: 1280, height: 900 }],
    ["phone", { width: 375, height: 812 }],
  ] as const) {
    test(`closing Edit Student after the last missing detail keeps the page in place (${device})`, async ({ page }) => {
      // Esha, the last card of the whole list, is the only one missing CWSN.
      await pool.query(
        `UPDATE student SET physically_handicapped = FALSE WHERE student_id IN ('E2E-NE-2', 'E2E-NE-4')`,
      );
      await page.setViewportSize(viewport);
      await signInAs(page, TEST_ATTENDANCE_PMU);
      await page.goto(`/school/${TEST_ATTENDANCE_SCHOOL_CODE}`);
      const section = page.getByTestId("data-completeness");
      const edit = page.getByRole("button", { name: "Edit", exact: true, includeHidden: true });
      await section.getByRole("button", { name: "1 of 5 students missing CWSN" }).click();
      await expect(page.locator("div.overflow-hidden h3")).toHaveText(["Esha Pillai"]);

      await edit.click();
      const modal = page.getByRole("dialog");
      await modal.getByLabel("Children with Special Needs (CWSN)").selectOption("No");
      await expect(modal.getByRole("status")).toHaveText("✓ All changes saved");
      // Nobody is missing it now, so the whole list is back behind the form.
      await expect(edit).toHaveCount(6);
      const scrolledTo = () => page.evaluate(() => Math.round(window.scrollY));
      const before = await scrolledTo();

      await modal.getByRole("button", { name: "Close", exact: true }).click();
      await expect(modal).toBeHidden();
      await expect(edit.last()).toBeFocused();
      expect(await scrolledTo()).toBe(before);
      // On a phone the section is a screen above the cards either way.
      if (device === "desktop") {
        await expect(section.getByText("1 of 5 students have every detail (20%)")).toBeInViewport();
      }
    });

    test(`Enter on a dropdown keeps Edit Student open, and a lost connection loses nothing (${device})`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await signInAs(page, TEST_ATTENDANCE_PMU);
      await page.goto(`/school/${TEST_ATTENDANCE_SCHOOL_CODE}`);
      const card = page.locator("div.overflow-hidden").filter({ has: page.getByRole("heading", { name: "Bharat Rao" }) });
      await card.getByRole("button", { name: "Edit" }).click();
      const modal = page.getByRole("dialog");
      const note = modal.getByRole("status");
      const father = modal.getByLabel("Father Name");

      await modal.getByLabel("Gender").focus();
      await page.keyboard.press("Enter");
      // Time to close, if it were going to.
      await page.waitForTimeout(500);
      await expect(modal).toBeVisible();

      // The connection drops while the save is under way.
      let drop!: () => void;
      const dropped = new Promise<void>((resolve) => (drop = resolve));
      await page.route("**/api/student/*", async (route) => {
        await dropped;
        await route.abort();
      });
      await father.fill("K. Suresh");
      await father.press("Enter");
      await expect(note).toHaveText("Saving…");
      await expect(father).toBeDisabled();
      await expect(modal.getByRole("combobox", { name: "G10 board" })).toBeDisabled();
      drop();
      await expect(note).toHaveText("Not saved. Check your connection and try again.");
      await expect(father).toBeFocused();
      await expect(father).toHaveValue("K. Suresh");

      // Back again: leaving the form saves it, and waits for the answer.
      await page.unroute("**/api/student/*");
      await page.keyboard.press("Escape");
      await expect(modal).toBeHidden();
      const { rows } = await pool.query(`SELECT father_name FROM student WHERE student_id = 'E2E-NE-2'`);
      expect(rows).toEqual([{ father_name: "K. Suresh" }]);
    });
  }

  // JNV Bundi, with a JNV CoE Centre and its Students in the dump.
  test("a physical-centre School keeps its Data completeness table and Edit Student form", async ({ adminPage: page }) => {
    await page.goto("/school/14061");
    const section = page.getByTestId("data-completeness");
    await expect(section.getByTestId("completeness-row-info")).toBeVisible();
    await expect(section.getByTestId("completeness-row-documents")).toBeVisible();
    await expect(section.getByTestId("completeness-row-exams")).toBeVisible();
    await expect(section.getByText(/every detail|All 13 details/)).toHaveCount(0);

    const card = page.locator("div.overflow-hidden").filter({ has: page.getByRole("heading", { name: "Aaditya Raj Dhawan" }) });
    await expect(card.getByText(/missing/i)).toHaveCount(0);
    await card.getByRole("button", { name: "Edit" }).click();
    const modal = page.getByRole("dialog");
    await expect(modal.getByRole("checkbox")).toHaveCount(1);
    await expect(modal.getByLabel("G10 board").locator("option")).toHaveText(["Select...", "CBSE", "Others"]);
    await expect(modal.getByText(/required details? (is|are) missing/)).toHaveCount(0);
    await expect(modal.getByLabel("Grade 10 % in Maths")).toHaveCount(0);
    await expect(modal.getByRole("button", { name: "Cancel" })).toBeVisible();
  });
});

/** A sheet's rows as written, header first; a date as yyyy-mm-dd, blank as "". */
function sheetRows(workbook: ExcelJS.Workbook, name: string) {
  const sheet = workbook.getWorksheet(name)!;
  return Array.from({ length: sheet.rowCount }, (_, row) =>
    Array.from({ length: sheet.columnCount }, (_, column) => {
      const { value } = sheet.getRow(row + 1).getCell(column + 1);
      return value instanceof Date ? value.toISOString().slice(0, 10) : (value ?? "");
    }),
  );
}
