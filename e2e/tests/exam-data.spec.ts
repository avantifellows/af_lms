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

    await tabs.getByRole("tab", { name: "Exam Data" }).click();
    const exams = page.getByRole("list", { name: "NVS Exams" }).getByRole("listitem");
    await expect(exams).toHaveText(SEEDED_NVS_EXAMS.map((name) => new RegExp(`^${name}\\s*Dates not set$`)));
    await expect(page.getByText("Couldn't load Exam Data")).toHaveCount(0);

    await teacherPage.goto(`/school/${TEST_ATTENDANCE_SCHOOL_CODE}`);
    const teacherTabs = teacherPage.getByRole("tablist", { name: "School sections" });
    await expect(teacherTabs.getByRole("tab", { name: "Performance" })).toBeVisible();
    await expect(teacherTabs.getByRole("tab", { name: "Exam Data" })).toHaveCount(0);
  });
});
