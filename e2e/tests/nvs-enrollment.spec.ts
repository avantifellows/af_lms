import { test, expect, signInAs } from "../fixtures/auth";
import { getTestPool } from "../helpers/db";
import {
  TEST_ATTENDANCE_PMU,
  TEST_ATTENDANCE_SCHOOL_CODE,
  removeTestAttendanceFixture,
  seedTestAttendanceFixture,
} from "../helpers/test-attendance-fixtures";

// NVS Enrollment tab (#645). The e2e dump has no JNV School with a listed NVS
// Student, so this reuses the Test Attendance fixture (two NVS Students at JNV
// Bhavnagar, 14042, and a PMU Govt School User there) and fills one Student's
// details by SQL. Mocked SQL in the unit tests cannot prove the roster reads
// the Grade 10 % columns; this does.
test.describe("NVS Enrollment tab", () => {
  const pool = getTestPool();

  test.beforeAll(async () => {
    await seedTestAttendanceFixture(pool);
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
    test(`Edit Student lists and marks the details the card is missing (${device})`, async ({ page }) => {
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

      await income.selectOption("Rs. 1,00,000-2,00,000");
      await expect(income).toHaveValue("Rs. 1,00,000-2,00,000");
      await expect(modal.getByRole("button", { name: "Save Changes" })).toBeInViewport();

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
});
