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
      "Test Attendance",
      "Performance",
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
    await expect(teacherTabs.getByRole("tab", { name: "Enrollment" })).toBeVisible();
    // Since #610 a teacher has no Performance tab on a School whose roster is NVS only.
    await expect(teacherTabs.getByRole("tab", { name: "Performance" })).toHaveCount(0);
    await expect(teacherTabs.getByRole("tab", { name: "Exam Data" })).toHaveCount(0);
  });

  // QA-09: every CoE/Nodal physical centre sits at a JNV School, so "is JNV"
  // is not the gate. JNV Bundi (14061) has an active physical CoE Centre and
  // JNV CoE Students, and no listed Grade 12 NVS Student: no tab, and both
  // Exam Data routes refuse even an Admin.
  test("an Admin gets no Exam Data at a physical JNV CoE School: no tab, and 403 from its read and save routes", async ({ adminPage }) => {
    const { rows } = await pool.query<{ udise_code: string; af_school_category: string }>(
      `SELECT udise_code, af_school_category FROM school WHERE code = '14061'`,
    );
    expect(rows).toEqual([{ udise_code: expect.any(String), af_school_category: "JNV" }]);
    const udise = rows[0].udise_code;

    await adminPage.goto("/school/14061");
    const tabs = adminPage.getByRole("tablist", { name: "School sections" });
    await expect(tabs.getByRole("tab", { name: "Enrollment" })).toBeVisible();
    await expect(tabs.getByRole("tab", { name: "Exam Data" })).toHaveCount(0);

    const read = await adminPage.request.get(`/api/school/${udise}/exam-data`);
    expect(read.status()).toBe(403);
    expect(await read.json()).toEqual({ error: "Access denied" });

    const recordsBefore = await pool.query(`SELECT count(*)::int AS n FROM student_exam_record`);
    const save = await adminPage.request.post(`/api/school/${udise}/exam-data/applications`, {
      data: { studentId: 1, examId: 1, status: "not_applied" },
    });
    expect(save.status()).toBe(403);
    expect(await save.json()).toEqual({ error: "Access denied" });
    expect((await pool.query(`SELECT count(*)::int AS n FROM student_exam_record`)).rows).toEqual(recordsBefore.rows);
  });

  test("the overview sorts dated exams into its sections, shows recording progress, and a picked exam lists the Student with what is saved", async ({ page }) => {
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

    // Uday Twelve (E2E-TA-12, Medical) is the School's one listed Student:
    // Applied for NEET, Not applied for CLAT, nothing for JEE Mains.
    const examRecordIds: string[] = [];
    const saveEntry = async (exam: string, status: "applied" | "not_applied", number: string | null, reason: string | null) => {
      const inserted = await pool.query<{ id: string }>(
        `INSERT INTO student_exam_record
           (student_id, exam_id, exam_year, application_number, application_status, not_applied_reason, inserted_at, updated_at)
         SELECT s.id, e.id, 2027, $2, $3, $4, NOW(), NOW()
           FROM student s, exam e
          WHERE s.student_id = 'E2E-TA-12' AND e.name = $1
          ORDER BY e.id LIMIT 1
         RETURNING id`,
        [exam, number, status, reason],
      );
      examRecordIds.push(inserted.rows[0].id);
    };
    const pageOverflow = () =>
      page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

    try {
      await saveEntry("NEET", "applied", "E2E-NEET-12", null);
      await saveEntry("CLAT", "not_applied", null, "Prefers medicine");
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

      // Open ones closing soonest first, then the closed one; each with its recording progress.
      await expect(page.getByRole("region", { name: "To record" }).getByRole("listitem")).toHaveText([
        /^NEET.*Closes in 3 days\s*1 of 1 recorded.*Record for NEET$/,
        /^CLAT.*Open · 20 days left\s*1 of 1 recorded.*Record for CLAT$/,
        /^JEE Mains Session 1.*Registration closed · finish recording\s*0 of 1 recorded.*Record for JEE Mains Session 1$/,
      ]);
      await expect(page.getByRole("img", { name: "NEET: 1 applied, 0 not applied, 0 not recorded, of 1" })).toBeVisible();
      await expect(page.getByRole("img", { name: "CLAT: 0 applied, 1 not applied, 0 not recorded, of 1" })).toBeVisible();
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
      expect(await pageOverflow()).toBeLessThanOrEqual(0);

      // Pick NEET: the bar, the tiles and the Student with the saved entry. Nothing is recorded here:
      // the recording journey has its own spec.
      await page.getByRole("button", { name: "Record for NEET" }).click();
      const bar = page.getByRole("region", { name: "Recording for" });
      await expect(bar.getByRole("heading", { name: "NEET" })).toBeVisible();
      await expect(bar).toContainText(/Registration is open · closes .* \(3 days left\)/);
      await expect(page.getByRole("region", { name: "To record" })).toHaveCount(0);
      await expect(page.getByRole("region", { name: "Grade 12 students" })).toContainText("1 in Medical");
      await expect(page.getByRole("region", { name: "Applied", exact: true })).toContainText("1 of 1 in Medical applied");
      await expect(page.getByRole("region", { name: "Not recorded" })).toContainText("0 of 1 in Medical not recorded");
      const table = page.getByRole("table", { name: "Students" });
      await expect(table.getByRole("row")).toHaveCount(2);
      // An account that can edit sees the entry in the toggle and the number input.
      const studentRow = table.getByRole("row").nth(1);
      const studentCells = studentRow.getByRole("cell");
      await expect(studentCells.nth(0)).toHaveText(/^Uday Twelve\s*E2E-TA-12$/);
      await expect(studentCells.nth(1)).toHaveText("Medical");
      await expect(studentRow).toHaveAttribute("data-status", "applied");
      await expect(studentRow.getByRole("button", { name: "Applied", exact: true })).toHaveAttribute("aria-pressed", "true");
      await expect(studentRow.getByRole("button", { name: "Not applied" })).toHaveAttribute("aria-pressed", "false");
      await expect(studentCells.nth(3).getByRole("textbox", { name: "Application number for Uday Twelve" })).toHaveValue("E2E-NEET-12");
      await expect(studentCells.nth(3)).toContainText("Saved");
      await expect(studentCells.nth(4)).toHaveText("—");
      await expect(studentCells.nth(5)).toHaveText("None");

      // On the phone the table scrolls sideways inside its card; the page does not.
      const tableBox = () =>
        table.evaluate((element) => {
          const box = element.parentElement!;
          return { scrolls: box.scrollWidth > box.clientWidth, overflowX: getComputedStyle(box).overflowX };
        });
      expect(await tableBox()).toEqual({ scrolls: true, overflowX: "auto" });
      expect(await pageOverflow()).toBeLessThanOrEqual(0);
      // The same on a small laptop.
      await page.setViewportSize({ width: 1024, height: 768 });
      expect((await tableBox()).overflowX).toBe("auto");
      expect(await pageOverflow()).toBeLessThanOrEqual(0);
      await page.setViewportSize({ width: 360, height: 740 });

      // The list's controls work on the phone (#639): status with counts, Exam Preparing For, search, download.
      const statusFilter = page.getByRole("group", { name: "Status", exact: true });
      const streamFilter = page.getByRole("group", { name: "Exam Preparing For", exact: true });
      const search = page.getByRole("searchbox", { name: "Search students" });
      await expect(statusFilter.getByRole("button")).toHaveText(["All 1", "Not recorded 0", "Applied 1", "Not applied 0"]);
      await statusFilter.getByRole("button", { name: "Not recorded 0" }).click();
      await expect(page.getByText("No students match these filters")).toBeVisible();
      await expect(table).toHaveCount(0);
      await statusFilter.getByRole("button", { name: "Applied 1" }).click();
      await streamFilter.getByRole("button", { name: "Medical" }).click();
      await search.fill("e2e-ta-12");
      await expect(table.getByRole("row")).toHaveCount(2);
      const download = page.waitForEvent("download");
      await page.getByRole("button", { name: "Download this list" }).click();
      expect((await download).suggestedFilename()).toMatch(/^exam-data-\d+-neet\.xlsx$/);
      // A filter that leaves nobody; none of the controls widens the page.
      await streamFilter.getByRole("button", { name: "NDA" }).click();
      await expect(statusFilter.getByRole("button")).toHaveText(["All 0", "Not recorded 0", "Applied 0", "Not applied 0"]);
      await expect(page.getByText("No students match these filters")).toBeVisible();
      expect(await pageOverflow()).toBeLessThanOrEqual(0);

      // Change exam returns to the overview and clears those filters: CLAT lists the Student again,
      // with the Not applied entry and NEET as another exam applied.
      await bar.getByRole("button", { name: "Change exam" }).click();
      await expect(page.getByRole("region", { name: "Recording for" })).toHaveCount(0);
      await page.getByRole("button", { name: "Record for CLAT" }).click();
      await expect(page.getByRole("region", { name: "Recording for" }).getByRole("heading", { name: "CLAT" })).toBeVisible();
      await expect(studentRow).toHaveAttribute("data-status", "not_applied");
      await expect(studentRow.getByRole("button", { name: "Not applied" })).toHaveAttribute("aria-pressed", "true");
      await expect(studentCells.nth(3)).toHaveText("—");
      await expect(studentCells.nth(4).getByRole("textbox", { name: "Reason not applied for Uday Twelve" })).toHaveValue("Prefers medicine");
      await expect(studentCells.nth(4)).toContainText("Saved");
      await expect(studentCells.nth(5)).toHaveText("NEET");
      // A closed exam can still be opened from Other exams.
      await page.getByRole("button", { name: "Change exam" }).click();
      await page.getByRole("region", { name: "Other exams" }).getByRole("button", { name: "NDA" }).click();
      await expect(page.getByRole("region", { name: "Recording for" })).toContainText(/Registration closed on .*You can still record or correct entries/);
      await expect(studentRow).toHaveAttribute("data-status", "not_recorded");
      await expect(studentRow.getByRole("button", { pressed: true })).toHaveCount(0);
      await expect(studentCells.nth(3)).toHaveText("—");
      await expect(studentCells.nth(4)).toHaveText("—");
    } finally {
      if (examRecordIds.length > 0) {
        await pool.query(`DELETE FROM student_exam_record WHERE id = ANY($1::bigint[])`, [examRecordIds]);
      }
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
