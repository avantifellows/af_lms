import { test, expect } from "../fixtures/auth";
import { getTestPool } from "../helpers/db";
import { TEST_USERS } from "../helpers/test-users";
import { LATEST_EXAM_YEAR } from "../../src/lib/competitive-exams";

// JNV Bundi (14061) has an active physical CoE Centre and JNV CoE Student
// "Aaditya Raj Dhawan" (student PK 307125, also used by intervention-flag-deep-link).
const SCHOOL_CODE = "14061";
const STUDENT_ID = 307125;
const STUDENT_FULL_NAME = "Aaditya Raj Dhawan";

test.describe("Exams tab — year, history, and year-change warning", () => {
  test.beforeAll(async () => {
    const pool = getTestPool();
    try {
      await pool.query(
        `DELETE FROM lms_student_documents WHERE student_id = $1 AND document_type = 'exam_acknowledgement'`,
        [STUDENT_ID],
      );
      await pool.query(`DELETE FROM student_exam_record WHERE student_id = $1`, [STUDENT_ID]);
    } finally {
      await pool.end();
    }
  });

  test.afterAll(async () => {
    const pool = getTestPool();
    try {
      await pool.query(
        `DELETE FROM lms_student_documents WHERE student_id = $1 AND document_type = 'exam_acknowledgement'`,
        [STUDENT_ID],
      );
      await pool.query(`DELETE FROM student_exam_record WHERE student_id = $1`, [STUDENT_ID]);
    } finally {
      await pool.end();
    }
  });

  test("saves a new exam with auto-filled year, shows it in History, and warns on year change", async ({
    adminPage,
  }) => {
    await adminPage.goto(`/school/${SCHOOL_CODE}?tab=enrollment`);

    // Open Edit Student → Exams tab for Aaditya Raj Dhawan.
    const studentCard = adminPage
      .locator("div")
      .filter({ has: adminPage.getByRole("heading", { level: 3, name: STUDENT_FULL_NAME }) })
      .filter({ has: adminPage.getByRole("button", { name: "Edit", exact: true }) })
      .last();
    await expect(studentCard).toBeVisible();
    await studentCard.getByRole("button", { name: "Edit", exact: true }).click();

    const dialog = adminPage.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("tab", { name: "Exams" }).click();
    await expect(dialog.getByLabel("Add exam")).toBeVisible();

    // Add JEE Mains if not already opened by Board Stream.
    const jeeHeading = dialog.getByRole("heading", { name: "JEE Mains" });
    if ((await jeeHeading.count()) === 0) {
      await dialog.getByLabel("Add exam").selectOption({ label: "JEE Mains" });
    }
    await expect(jeeHeading).toBeVisible();

    // Auto-filled with LATEST_EXAM_YEAR (2027).
    const yearSelect = dialog.getByLabel("Exam year");
    await expect(yearSelect).toHaveValue(String(LATEST_EXAM_YEAR));

    const appNumber = `E2E-JEE-${Date.now()}`;
    await dialog.getByLabel("Application number").fill(appNumber);
    await dialog.getByLabel("Session 1").check();

    await dialog.getByRole("button", { name: "Save Exams" }).click();
    await expect(dialog.getByText("Exam details saved.")).toBeVisible();

    // History section starts collapsed and shows the save with "Exams tab" and the actor.
    const historySection = dialog.getByTestId("exam-history-section");
    await expect(historySection).toBeVisible();
    const historyToggle = historySection.getByRole("button", { name: /History/ });
    await expect(historyToggle).toHaveAttribute("aria-expanded", "false");

    await historyToggle.click();
    await expect(historyToggle).toHaveAttribute("aria-expanded", "true");
    const historyList = historySection.getByTestId("exam-history-list");
    await expect(historyList).toContainText("Added JEE Mains registration");
    await expect(historyList).toContainText(`Exam year: ${LATEST_EXAM_YEAR}`);
    await expect(historyList).toContainText(`Application number: ${appNumber}`);
    await expect(historyList).toContainText("Exams tab");
    await expect(historyList).toContainText(TEST_USERS.admin.email);

    // Seed a linked Session 1 acknowledgement in Postgres (e2e has no S3) so
    // we can verify the year-change warning and DB Service stub retirement.
    const pool = getTestPool();
    let recordId: number;
    try {
      const recRes = await pool.query<{ id: string | number }>(
        `SELECT id FROM student_exam_record WHERE student_id = $1 AND application_number = $2 LIMIT 1`,
        [STUDENT_ID, appNumber],
      );
      recordId = Number(recRes.rows[0].id);
      await pool.query(
        `INSERT INTO lms_student_documents
           (student_id, document_type, pages, metadata, student_exam_record_id, exam_session, uploaded_by)
         VALUES ($1, 'exam_acknowledgement', $2::jsonb, '{}'::jsonb, $3, 1, $4)`,
        [
          STUDENT_ID,
          JSON.stringify([
            {
              s3_key: `lms-documents/students/${STUDENT_ID}/exam_acknowledgement/e2e/page-1.pdf`,
              page_number: 1,
              mime_type: "application/pdf",
              byte_size: 1234,
            },
          ]),
          recordId,
          TEST_USERS.admin.email,
        ],
      );
    } finally {
      await pool.end();
    }

    // Reopen the Exams tab so it loads the seeded acknowledgement.
    await dialog.getByRole("tab", { name: "Details" }).click();
    await dialog.getByRole("tab", { name: "Exams" }).click();
    const slot = dialog.getByTestId(`ack-slot-${recordId}-1`);
    await expect(slot.getByRole("link", { name: /Open JEE Mains session 1 exam acknowledgement/ })).toBeVisible();

    // Changing the set year warns that the acknowledgement will be removed.
    const priorYear = String(LATEST_EXAM_YEAR - 1);
    await dialog.getByLabel("Exam year").selectOption(priorYear);
    await expect(dialog.getByRole("status")).toContainText(
      "Saving will also remove: JEE Mains session 1 exam acknowledgement.",
    );

    // Saving retires the acknowledgement and records both events in History.
    await dialog.getByRole("button", { name: "Save Exams" }).click();
    await expect(dialog.getByText("Exam details saved.")).toBeVisible();
    await expect(
      slot.getByRole("button", { name: /Upload JEE Mains session 1 exam acknowledgement/ }),
    ).toBeVisible();

    const reopenedHistory = dialog.getByTestId("exam-history-section");
    await reopenedHistory.getByRole("button", { name: /History/ }).click();
    const updatedList = reopenedHistory.getByTestId("exam-history-list");
    await expect(updatedList).toContainText(`Exam year: ${LATEST_EXAM_YEAR} → ${priorYear}`);
    await expect(updatedList).toContainText(
      "JEE Mains: Session 1 acknowledgement removed because the exam year changed",
    );
  });
});
