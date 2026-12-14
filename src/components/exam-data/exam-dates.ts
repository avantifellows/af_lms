// Date wording shared by the Exam Data Tab's overview and its picked-exam
// view (#613). Client-safe and pure.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * "2026-11-01" → "1 Nov 2026". The date is an IST calendar date already; no
 * time zone applies. The places that show dates hold only exams with both set.
 */
export function formatExamDate(date: string | null): string {
  if (date == null) return "not set";
  const [year, month, day] = date.split("-").map(Number);
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

/** "2026-11-28" → "28 Nov": the short form the `/admin/nvs-exams` screen's status and switch wording use. */
export function formatShortExamDate(date: string): string {
  const [, month, day] = date.split("-").map(Number);
  return `${day} ${MONTHS[month - 1]}`;
}
