import { test, expect, signInAs } from "../fixtures/auth";
import { CURRENT_ACADEMIC_YEAR } from "../../src/lib/constants";
import { getTestPool } from "../helpers/db";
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
    // The edit route finds a Student's School by this record, which every
    // enrolled Student has and the shared fixture leaves out. The fixture's
    // clean-up takes it away again.
    await pool.query(
      `INSERT INTO enrollment_record (user_id, group_id, group_type, academic_year, is_current, start_date, inserted_at, updated_at)
       SELECT st.user_id, sc.id, 'school', $2, true, DATE '2026-04-01', (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC')
         FROM student st, school sc
        WHERE st.student_id IN ('E2E-TA-11', 'E2E-TA-12') AND sc.code = $1`,
      [TEST_ATTENDANCE_SCHOOL_CODE, CURRENT_ACADEMIC_YEAR],
    );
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
