import { NextResponse } from "next/server";
import { hasNvsStudentsInSession, isSessionOnlyForProgram } from "@/lib/bigquery";
import { hidesNvs } from "@/lib/performance-program";
import type { UserPermission } from "@/lib/permissions";
import { nvsMonthlyTestSessionKeys } from "@/lib/test-set-list";
import {
  PMU_PROGRAM_ID,
  PROGRAM_ID_TO_LABEL,
  isPmuRole,
} from "@/lib/constants";

function sessionRefusal(status: 403 | 404, code?: string): NextResponse {
  return NextResponse.json(
    status === 404
      ? { error: "Not found" }
      : code
        ? { error: "Access denied", code }
        : { error: "Access denied" },
    { status },
  );
}

function lookupFailure(label: string, error: unknown): NextResponse {
  // Message only — never the session's rows.
  console.error(label, error instanceof Error ? error.message : "unknown error");
  return NextResponse.json(
    { error: "Failed to check the test's program" },
    { status: 502 },
  );
}

// The session-level half of the PMU Performance pin (ADR 0007).
// `resolvePerformanceProgram` only checks the `program` a caller names; routes
// keyed by a test session (or a combined-report job, which carries its
// session) must also check that the session itself is a JNV NVS test at this
// School, or a PMU caller at a mixed JNV School could name a CoE session and
// reach its reports. Returns the refusal to send, or null when the caller may
// proceed. Other roles always get null without a warehouse lookup.
//
// `status` lets job-keyed routes keep their "not found in scope" 404; routes
// keyed by a caller-supplied session answer 403 like the program pin.
export async function refuseOutsidePmuSession(
  permission: { role: string } | null | undefined,
  udise: string,
  sessionId: string,
  status: 403 | 404 = 403,
): Promise<NextResponse | null> {
  if (!permission || !isPmuRole(permission.role)) return null;
  const allowed = await isSessionOnlyForProgram(
    udise,
    sessionId,
    PROGRAM_ID_TO_LABEL[PMU_PROGRAM_ID],
  );
  return allowed ? null : sessionRefusal(status);
}

// For routes that read a caller-named session's scores (deep dive, question
// level): the same 403 refusal, but a failed warehouse lookup answers 502
// (fails closed) here instead of reaching the route's own catch, whose 500
// means "the data read failed". Other roles still get null with no lookup.
export async function refusePmuSessionOr502(
  permission: { role: string } | null | undefined,
  udise: string,
  sessionId: string,
  status: 403 | 404 = 403,
): Promise<NextResponse | null> {
  try {
    return await refuseOutsidePmuSession(permission, udise, sessionId, status);
  } catch (error) {
    return lookupFailure("PMU session pin lookup failed:", error);
  }
}

// The session-level half of the JNV NVS exclusion (#607): for a caller who
// `hidesNvs` (see performance-program.ts), a session that is an NVS Monthly
// Test Paper (the ADR 0014 session rule, `nvsMonthlyTestSessionKeys`) is
// refused as a whole, since its reports (and a combined report's whole-session
// links) can't be filtered row by row. 403 by default; job-keyed routes pass
// 404 to keep their "not found in scope" answer. A failed lookup answers 502
// (fails closed). Returns null, with no lookup, when the caller doesn't hide
// NVS.
export async function refuseNvsMonthlyTestSession(
  hideNvs: boolean,
  sessionId: string,
  status: 403 | 404 = 403,
): Promise<NextResponse | null> {
  if (!hideNvs) return null;
  let nvs: Set<string>;
  try {
    nvs = await nvsMonthlyTestSessionKeys([sessionId]);
  } catch (error) {
    return lookupFailure("NVS Monthly Test session lookup failed:", error);
  }
  return nvs.has(sessionId) ? sessionRefusal(status) : null;
}

async function refuseNonMonthlyNvsSession(
  udise: string,
  sessionId: string,
  status: 403 | 404,
): Promise<NextResponse | null> {
  let hasNvs: boolean;
  try {
    hasNvs = await hasNvsStudentsInSession(udise, sessionId);
  } catch (error) {
    return lookupFailure("NVS session student lookup failed:", error);
  }
  // Distinguish shared-session refusal on 403 so CombinedReportPanel can show
  // a neutral notice instead of a red error; 404 job routes stay opaque.
  return hasNvs ? sessionRefusal(status, "nvs_shared_session") : null;
}

export interface CombinedReportSessionAuth {
  permission?: UserPermission | null;
  school: { udise_code?: string | null; af_school_category?: string | null };
}

/**
 * Combined-report session guard (ADR 0007 + #607):
 * - PMU roles may only access JNV NVS sessions at this School.
 * - Callers who `hidesNvs` (teacher, Program Manager or program admin at a JNV
 *   School) are refused both NVS Monthly Test sessions (Postgres rule) and any
 *   non-monthly session JNV NVS students sat in BigQuery, because combined
 *   reports cover the whole session and cannot be filtered row by row.
 *
 * Uses canonical `auth.school.udise_code` for both warehouse checks and fails
 * closed (403/404 when `udise_code` or `sessionId` is missing/blank; 502 when
 * a lookup fails). Returns null with no lookups for all other callers.
 */
export async function refuseCombinedReportSession(
  auth: CombinedReportSessionAuth,
  sessionId: string | null | undefined,
  status: 403 | 404 = 403,
): Promise<NextResponse | null> {
  const isPmu = Boolean(auth.permission && isPmuRole(auth.permission.role));
  const hideNvs = hidesNvs(auth.permission, auth.school);
  if (!isPmu && !hideNvs) return null;

  const canonicalUdise = auth.school.udise_code?.trim();
  const trimmedSessionId = sessionId?.trim();
  if (!canonicalUdise || !trimmedSessionId) return sessionRefusal(status);

  if (isPmu) {
    return refusePmuSessionOr502(auth.permission, canonicalUdise, trimmedSessionId, status);
  }
  return (
    (await refuseNvsMonthlyTestSession(true, trimmedSessionId, status)) ??
    (await refuseNonMonthlyNvsSession(canonicalUdise, trimmedSessionId, status))
  );
}
