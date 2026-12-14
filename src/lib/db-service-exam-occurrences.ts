// Writes to `exam_occurrence`, which the DB Service owns (db-service#915).
// Reads of the same table go through Postgres (`@/lib/nvs-exam-list`), per the
// reads-vs-writes split. Shaped like `@/lib/db-service-exam-records`.

/** An occurrence's registration window, as the DB Service takes it: `YYYY-MM-DD`, null clears. */
export interface ExamOccurrenceRegistrationWindow {
  registration_start_date: string | null;
  registration_end_date: string | null;
}

/** Thrown on a non-2xx; carries the status only, never the response body. */
export class DbServiceExamOccurrenceError extends Error {
  readonly status: number;
  constructor(what: string, status: number) {
    super(`${what} failed (${status})`);
    this.name = "DbServiceExamOccurrenceError";
    this.status = status;
  }
}

function dbServiceUrl(): string {
  const url = process.env.DB_SERVICE_URL;
  if (!url) throw new Error("DB_SERVICE_URL is not set");
  return url;
}

function authHeaders(): HeadersInit {
  const token = process.env.DB_SERVICE_TOKEN;
  if (!token) throw new Error("DB_SERVICE_TOKEN is not set");
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    accept: "application/json",
  };
}

/** A new occurrence, as the DB Service's `POST /exam_occurrence` takes it. */
export interface ExamOccurrenceCreate extends ExamOccurrenceRegistrationWindow {
  exam_id: number;
  year: number;
  /** Null for an exam that does not run in sessions. */
  exam_session: number | null;
}

/**
 * Creates an occurrence and answers its id. The DB Service refuses a second
 * occurrence for the same exam, year and session, and Closes before Opens
 * (422).
 */
export async function createExamOccurrence(occurrence: ExamOccurrenceCreate): Promise<number> {
  const res = await fetch(`${dbServiceUrl()}/exam_occurrence`, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({
      exam_id: occurrence.exam_id,
      year: occurrence.year,
      exam_session: occurrence.exam_session,
      registration_start_date: occurrence.registration_start_date,
      registration_end_date: occurrence.registration_end_date,
    }),
  });
  if (!res.ok) {
    await res.body?.cancel();
    throw new DbServiceExamOccurrenceError("createExamOccurrence", res.status);
  }
  const { id } = (await res.json()) as { id: number };
  if (!Number.isSafeInteger(id)) throw new Error("createExamOccurrence answered no id");
  return id;
}

/**
 * Sets an occurrence's registration window. A date left out (undefined) is
 * not sent, so the stored one is kept; null clears it. The DB Service refuses
 * Closes before Opens (422).
 */
export async function updateExamOccurrenceRegistrationWindow(
  occurrenceId: number,
  window: Partial<ExamOccurrenceRegistrationWindow>,
): Promise<void> {
  const body: Partial<ExamOccurrenceRegistrationWindow> = {};
  if (window.registration_start_date !== undefined) body.registration_start_date = window.registration_start_date;
  if (window.registration_end_date !== undefined) body.registration_end_date = window.registration_end_date;
  const res = await fetch(`${dbServiceUrl()}/exam_occurrence/${occurrenceId}`, {
    method: "PATCH",
    headers: authHeaders(),
    body: JSON.stringify(body),
  });
  await res.body?.cancel();
  if (!res.ok) throw new DbServiceExamOccurrenceError("updateExamOccurrenceRegistrationWindow", res.status);
}
