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

// #632: the Exam Data Tab stores "did not apply" rows in `student_exam_record`
// too. The physical Exams tab, the roster's exam tags and the tab's password
// and acknowledgement routes must read them as if they did not exist.
test.describe("Exams tab — a not-applied row is not a registration", () => {
  const APPLIED_NUMBER = "E2E-632-ADV";
  let appliedId: number;
  let notAppliedId: number;

  async function clearRecords() {
    const pool = getTestPool();
    try {
      await pool.query(`DELETE FROM student_exam_record WHERE student_id = $1`, [STUDENT_ID]);
    } finally {
      await pool.end();
    }
  }

  test.beforeAll(async () => {
    await clearRecords();
    const pool = getTestPool();
    try {
      const insert = `INSERT INTO student_exam_record
           (student_id, exam_id, exam_year, application_number, application_password,
            application_status, not_applied_reason, inserted_at, updated_at)
         SELECT $1, e.id, $2, $3, $4, $5, $6, NOW(), NOW()
         FROM exam e WHERE e.name = $7 ORDER BY e.id LIMIT 1
         RETURNING id`;
      // An applied JEE Advanced registration, the control.
      const applied = await pool.query<{ id: string }>(insert, [
        STUDENT_ID, LATEST_EXAM_YEAR, APPLIED_NUMBER, null, "applied", null, "JEE Advanced",
      ]);
      // A CUET row the Exam Data Tab marked not applied. It still holds a
      // legacy password, so a read that missed the status would reveal it.
      const notApplied = await pool.query<{ id: string }>(insert, [
        STUDENT_ID, LATEST_EXAM_YEAR, null, "e2e-left-over", "not_applied", "Not interested", "CUET",
      ]);
      appliedId = Number(applied.rows[0].id);
      notAppliedId = Number(notApplied.rows[0].id);
    } finally {
      await pool.end();
    }
  });

  test.afterAll(clearRecords);

  test("shows only the applied row on the roster card and the Exams tab", async ({ adminPage }) => {
    await adminPage.goto(`/school/${SCHOOL_CODE}?tab=enrollment`);

    const studentCard = adminPage
      .locator("div")
      .filter({ has: adminPage.getByRole("heading", { level: 3, name: STUDENT_FULL_NAME }) })
      .filter({ has: adminPage.getByRole("button", { name: "Edit", exact: true }) })
      .last();
    await expect(studentCard).toBeVisible();
    await expect(studentCard.getByText("JEE Advanced", { exact: true })).toBeVisible();
    await expect(studentCard.getByText("CUET", { exact: true })).toHaveCount(0);

    await studentCard.getByRole("button", { name: "Edit", exact: true }).click();
    const dialog = adminPage.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("tab", { name: "Exams" }).click();
    await expect(dialog.getByRole("heading", { name: "JEE Advanced" })).toBeVisible();
    await expect(dialog.getByLabel("Application number").first()).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "CUET" })).toHaveCount(0);
  });

  test("answers a password reveal or an acknowledgement on the not-applied row as for a row that is not the Student's", async ({
    adminPage,
  }) => {
    const base = `/api/students/${STUDENT_ID}/exam-records`;

    const reveal = await adminPage.request.post(`${base}/${notAppliedId}/password`);
    expect(reveal.status()).toBe(404);
    expect(await reveal.json()).toEqual({ error: "No password stored" });

    // The same empty upload passes the registration check on the applied row
    // (and fails later, on the missing file), but not on the not-applied one.
    const upload = { multipart: { exam_session: "" } };
    const onApplied = await adminPage.request.post(`${base}/${appliedId}/acknowledgement`, upload);
    expect(onApplied.status()).toBe(400);
    const onNotApplied = await adminPage.request.post(
      `${base}/${notAppliedId}/acknowledgement`,
      upload,
    );
    expect(onNotApplied.status()).toBe(404);
    expect(await onNotApplied.json()).toEqual({ error: "Exam registration not found" });
  });
});
