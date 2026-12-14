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

/**
 * Sets an occurrence's registration window. Both dates are always sent, so
 * the stored window is exactly the one given. The DB Service refuses Closes
 * before Opens (422).
 */
export async function updateExamOccurrenceRegistrationWindow(
  occurrenceId: number,
  window: ExamOccurrenceRegistrationWindow,
): Promise<void> {
  const res = await fetch(`${dbServiceUrl()}/exam_occurrence/${occurrenceId}`, {
    method: "PATCH",
    headers: authHeaders(),
    body: JSON.stringify({
      registration_start_date: window.registration_start_date,
      registration_end_date: window.registration_end_date,
    }),
  });
  await res.body?.cancel();
  if (!res.ok) throw new DbServiceExamOccurrenceError("updateExamOccurrenceRegistrationWindow", res.status);
}
