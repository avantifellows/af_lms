import { test, expect, signInAs } from "../fixtures/auth";
import { getTestPool } from "../helpers/db";
import {
  TEST_ATTENDANCE_PMU,
  TEST_ATTENDANCE_SCHOOL_CODE,
  removeTestAttendanceFixture,
  seedTestAttendanceFixture,
} from "../helpers/test-attendance-fixtures";

// The year's NVS Exams in list order, as the lms_nvs_exam_config fixture
// migration seeds them on a fresh reset: all visible, no registration dates.
// Written by hand from the PRD's seed table and list order.
const SEEDED_NVS_EXAMS = [
  "JEE Mains Session 1",
  "JEE Mains Session 2",
  "JEE Advanced",
  "MHT CET",
  "KCET",
  "WBJEE",
  "GUJCET",
  "NEET",
  "CA",
  "CLAT",
  "NDA",
  "CUET",
  "NEST",
  "NIFTEE",
  "NCHMJEE",
];

// Exam Data Tab (#613): NVS Schools only. Reuses the Test Attendance fixture:
// JNV Bhavnagar (14042) with a listed Grade 12 NVS Student and a PMU Govt
// School User for that School. The e2e teacher opens the same School page
// without the tab.
test.describe("Exam Data tab", () => {
  const pool = getTestPool();

  test.beforeAll(async () => {
    await seedTestAttendanceFixture(pool);
  });

  test.afterAll(async () => {
    await removeTestAttendanceFixture(pool);
    await pool.end();
  });

  test("a PMU Govt School User opens it on their JNV School and sees the seeded NVS Exams", async ({ page, teacherPage }) => {
    await signInAs(page, TEST_ATTENDANCE_PMU);
    await page.goto(`/school/${TEST_ATTENDANCE_SCHOOL_CODE}`);

    const tabs = page.getByRole("tablist", { name: "School sections" });
    await expect(tabs.getByRole("tab", { name: "Exam Data" })).toBeVisible();
    expect(await tabs.getByRole("tab").allTextContents()).toEqual([
      "Enrollment",
      "Performance",
      "Test Attendance",
      "Exam Data",
    ]);

    // No dates are seeded, so the overview has one section naming every exam.
    await tabs.getByRole("tab", { name: "Exam Data" }).click();
    await expect(page.getByRole("region", { name: "Dates not announced yet" })).toContainText(SEEDED_NVS_EXAMS.join(", "));
    for (const section of ["To record", "Opening soon", "Other exams"]) {
      await expect(page.getByRole("region", { name: section })).toHaveCount(0);
    }
    await expect(page.getByText("Couldn't load Exam Data")).toHaveCount(0);

    await teacherPage.goto(`/school/${TEST_ATTENDANCE_SCHOOL_CODE}`);
    const teacherTabs = teacherPage.getByRole("tablist", { name: "School sections" });
    await expect(teacherTabs.getByRole("tab", { name: "Performance" })).toBeVisible();
    await expect(teacherTabs.getByRole("tab", { name: "Exam Data" })).toHaveCount(0);
  });

  test("the overview sorts dated exams into its sections and fits a phone-width screen", async ({ page }) => {
    // Registration windows as day offsets from today (IST), the day the server works with.
    const windows: Array<{ exam: string; session: number | null; opens: number; closes: number; switchedOff?: boolean }> = [
      { exam: "CLAT", session: null, opens: -10, closes: 20 },
      { exam: "NEET", session: null, opens: -10, closes: 3 },
      { exam: "JEE Mains", session: 1, opens: -40, closes: -5 },
      { exam: "CA", session: null, opens: 5, closes: 30 },
      { exam: "NDA", session: null, opens: -40, closes: -10, switchedOff: true },
    ];
    const occurrence = `SELECT eo.id FROM exam_occurrence eo JOIN exam e ON e.id = eo.exam_id
                         WHERE e.name = $1 AND eo.year = 2027 AND eo.exam_session IS NOT DISTINCT FROM $2::int`;
    const istToday = `(now() AT TIME ZONE 'Asia/Kolkata')::date`;
    const before = await pool.query<{ id: string; opens: string | null; closes: string | null; to_record_off: boolean }>(
      `SELECT eo.id, eo.registration_start_date::text AS opens, eo.registration_end_date::text AS closes, c.to_record_off
         FROM lms_nvs_exam_config c JOIN exam_occurrence eo ON eo.id = c.exam_occurrence_id`,
    );

    try {
      for (const { exam, session, opens, closes, switchedOff } of windows) {
        await pool.query(
          `UPDATE exam_occurrence
              SET registration_start_date = ${istToday} + $3::int, registration_end_date = ${istToday} + $4::int
            WHERE id = (${occurrence})`,
          [exam, session, opens, closes],
        );
        if (switchedOff) {
          await pool.query(`UPDATE lms_nvs_exam_config SET to_record_off = true WHERE exam_occurrence_id = (${occurrence})`, [
            exam,
            session,
          ]);
        }
      }

      await page.setViewportSize({ width: 360, height: 740 });
      await signInAs(page, TEST_ATTENDANCE_PMU);
      await page.goto(`/school/${TEST_ATTENDANCE_SCHOOL_CODE}`);
      await page.getByRole("tablist", { name: "School sections" }).getByRole("tab", { name: "Exam Data" }).click();

      // Open ones closing soonest first, then the closed one.
      await expect(page.getByRole("region", { name: "To record" }).getByRole("listitem")).toHaveText([
        /^NEET.*Closes in 3 days$/,
        /^CLAT.*Open · 20 days left$/,
        /^JEE Mains Session 1.*Registration closed · finish recording$/,
      ]);
      const openingSoon = page.getByRole("region", { name: "Opening soon" });
      await expect(openingSoon.getByRole("listitem")).toHaveText([/^CAOpens .* · Closes .*$/]);
      await expect(openingSoon).toContainText("You can record these once registration opens");
      await expect(page.getByRole("region", { name: "Other exams" }).getByRole("listitem")).toHaveText([
        /^NDA\s*closed .* · you can still record or correct entries$/,
      ]);
      const undated = SEEDED_NVS_EXAMS.filter(
        (name) => !["CLAT", "NEET", "JEE Mains Session 1", "CA", "NDA"].includes(name),
      );
      await expect(page.getByRole("region", { name: "Dates not announced yet" })).toContainText(undated.join(", "));

      // Nothing pushes the page wider than the phone.
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
      ).toBeLessThanOrEqual(0);
    } finally {
      // Put every NVS Exam's window and switch back as they were.
      for (const row of before.rows) {
        await pool.query(
          `UPDATE exam_occurrence SET registration_start_date = $2::date, registration_end_date = $3::date WHERE id = $1`,
          [row.id, row.opens, row.closes],
        );
        await pool.query(`UPDATE lms_nvs_exam_config SET to_record_off = $2 WHERE exam_occurrence_id = $1`, [
          row.id,
          row.to_record_off,
        ]);
      }
    }
  });
});
