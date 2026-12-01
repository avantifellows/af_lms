// NVS Monthly Tests (#517, ADR 0014): which Papers form each Monthly Test, and
// its name. Server-only (Postgres). A Paper belongs to a Monthly Test when its
// `session` row is a System-wide Mandated Test for Grade 11 or 12 in the NVS
// auth group, switched on, and starts in the current academic year; Papers
// are grouped by the IST calendar month they start in, and the Monthly Test is
// named after that month. This is the only module that knows the rule, so a
// future PMU calendar can replace it behind the same functions:
// `getNvsTestSets()` (Test Attendance) and `readNvsPapers()` (each Paper
// session, for the NVS Performance tab's Paper catalogue, #553).
//
// Checked on production, 20 Nov 2026: the rule finds exactly the switched-on
// Papers of the PMU Firestore list it replaces (60 Papers, July to November),
// each in the same month.

import { CURRENT_ACADEMIC_YEAR } from "@/lib/constants";
import { query } from "@/lib/db";
import { dbIstTimestampToUtcIso } from "@/lib/quiz-session-time";
import type { NvsPaperSession } from "@/types/nvs-performance";
import { TEST_ATTENDANCE_GRADES, type TestSet } from "@/types/test-attendance";

/** `session.meta_data.group` of NVS sessions. */
const NVS_AUTH_GROUP = "EnableStudents";
/** `session.meta_data.test_purpose` of a System-wide Mandated Test. */
const MANDATED_TEST_PURPOSE = "system_wide_mandated";

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/**
 * The academic year "2026-2027" as IST wall-clock bounds: 1 Apr 2026 (in) to
 * 1 Apr 2027 (out). `session.start_time` holds IST wall clock, so the bounds
 * are compared as wall clock too.
 */
export function academicYearBounds(academicYear: string = CURRENT_ACADEMIC_YEAR): { from: string; to: string } {
  const match = /^(\d{4})-(\d{4})$/.exec(academicYear);
  if (!match || Number(match[2]) !== Number(match[1]) + 1) {
    throw new Error(`Unexpected academic year: ${academicYear}`);
  }
  return { from: `${match[1]}-04-01 00:00:00`, to: `${match[2]}-04-01 00:00:00` };
}

interface PaperRow {
  platform_id: string;
  /** IST calendar month the Paper starts in, `YYYY-MM`. */
  month: string;
}

/**
 * Groups Papers (already ordered by start time) into Monthly Tests, one per
 * start month, oldest first. A quiz id goes to the month of its earliest row.
 */
export function testSetsFrom(rows: PaperRow[]): TestSet[] {
  const byMonth = new Map<string, string[]>();
  const seen = new Set<string>();
  for (const row of rows) {
    const quizId = row.platform_id.trim();
    if (!quizId || seen.has(quizId)) continue;
    seen.add(quizId);
    const list = byMonth.get(row.month) ?? [];
    list.push(quizId);
    byMonth.set(row.month, list);
  }
  return [...byMonth]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, quizIds]) => ({ label: MONTH_NAMES[Number(month.slice(5, 7)) - 1], quizIds }));
}

/**
 * The Monthly Test rule as SQL, from `FROM session` on, with its parameters:
 * switched-on System-wide Mandated Test sessions for Grade 11 and 12 in the
 * NVS auth group, with a quiz id, starting in the current academic year, in
 * start-time order. The one copy every reader here uses.
 */
/** What makes a `session` row an NVS Paper, binding $1–$3 (see NVS_PAPER_PARAMS). */
const NVS_PAPER_WHERE = `meta_data->>'test_purpose' = $1
        AND meta_data->>'group' = $2
        AND meta_data->>'grade' = ANY($3::text[])`;
const NVS_PAPER_PARAMS = [MANDATED_TEST_PURPOSE, NVS_AUTH_GROUP, TEST_ATTENDANCE_GRADES.map(String)];

function monthlyTestPapersSql(): { from: string; params: unknown[] } {
  const { from, to } = academicYearBounds();
  return {
    from: `FROM session
      WHERE ${NVS_PAPER_WHERE}
        AND is_active = true
        AND start_time >= $4::timestamp
        AND start_time < $5::timestamp
        AND COALESCE(btrim(platform_id), '') <> ''
      ORDER BY start_time, platform_id`,
    params: [...NVS_PAPER_PARAMS, from, to],
  };
}

/**
 * Which of these sessions (by `session.session_id`, the key BigQuery's
 * `session_id` and the combined-report routes use) are NVS Monthly Test
 * Papers. The Monthly Test rule without its on/off, quiz id and academic-year
 * parts, so a switched-off Paper or an earlier year's still counts: callers
 * use it to keep NVS Papers away from viewers who may not see NVS results
 * (#607). Throws when the `session` read fails.
 */
export async function nvsMonthlyTestSessionKeys(sessionKeys: string[]): Promise<Set<string>> {
  const keys = [...new Set(sessionKeys.filter(Boolean))];
  if (keys.length === 0) return new Set();
  const rows = await query<{ session_id: string }>(
    `SELECT session_id FROM session
      WHERE ${NVS_PAPER_WHERE}
        AND session_id = ANY($4::text[])`,
    [...NVS_PAPER_PARAMS, keys],
  );
  return new Set(rows.map((row) => row.session_id));
}

/**
 * The NVS Monthly Tests of the current academic year as `{label, quizIds}`,
 * oldest month first. Throws when the `session` read fails.
 */
export async function getNvsTestSets(): Promise<TestSet[]> {
  const { from, params } = monthlyTestPapersSql();
  const rows = await query<PaperRow>(
    `SELECT platform_id,
            to_char(start_time, 'YYYY-MM') AS month
       ${from}`,
    params,
  );
  return testSetsFrom(rows);
}

interface PaperSessionRow {
  session_id: string;
  session_key: string | null;
  platform_id: string;
  name: string | null;
  grade: string;
  month: string;
  start_time: string | null;
  end_time: string | null;
  cms_test_id: string | null;
  cms_source_id: string | null;
}

/** `session.start_time`/`end_time` hold IST wall clock; null when missing or unreadable. */
function istToUtc(value: string | null): string | null {
  if (!value) return null;
  try {
    return dbIstTimestampToUtcIso(value) || null;
  } catch {
    return null;
  }
}

/**
 * The CMS test a session was made from: a numeric id as stored, or the id in a
 * stored CMS test link (`…/tests/<id>?…`, as the year's NVS Papers hold it).
 */
function cmsTestIdOf(row: PaperSessionRow): string | null {
  for (const value of [row.cms_test_id, row.cms_source_id]) {
    const text = value?.trim() ?? "";
    if (/^\d+$/.test(text)) return text;
    const linked = /\/tests\/([A-Za-z0-9]+)(?:[?#/]|$)/.exec(text);
    if (linked) return linked[1];
  }
  return null;
}

/**
 * Every session of the current academic year's NVS Monthly Test Papers, under
 * the same rule as `getNvsTestSets()`, in start-time order: quiz id, session
 * id and key (`session_id`), name, grade, IST start month, opening and closing
 * time (UTC ISO) and CMS test id. The Paper Series rule
 * (`src/lib/nvs-paper-series.ts`) builds the Paper catalogue from these.
 * Throws when the `session` read fails.
 */
export async function readNvsPapers(): Promise<NvsPaperSession[]> {
  const { from, params } = monthlyTestPapersSql();
  const rows = await query<PaperSessionRow>(
    `SELECT id::text AS session_id,
            session_id AS session_key,
            platform_id,
            name,
            meta_data->>'grade' AS grade,
            to_char(start_time, 'YYYY-MM') AS month,
            start_time::text AS start_time,
            end_time::text AS end_time,
            meta_data->>'cms_test_id' AS cms_test_id,
            meta_data->>'cms_source_id' AS cms_source_id
       ${from}`,
    params,
  );
  return rows.map((row) => ({
    quizId: row.platform_id.trim(),
    sessionId: row.session_id,
    sessionKey: row.session_key?.trim() || null,
    name: row.name ?? "",
    grade: Number(row.grade),
    month: row.month,
    opensAt: istToUtc(row.start_time),
    closesAt: istToUtc(row.end_time),
    cmsTestId: cmsTestIdOf(row),
  }));
}
