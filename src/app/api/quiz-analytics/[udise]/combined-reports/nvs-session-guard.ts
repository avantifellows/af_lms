import { NextResponse } from "next/server";
import { hasNvsStudentsInSession } from "@/lib/nvs-performance-warehouse";
import { refuseNvsMonthlyTestSession } from "@/lib/performance-session-pin";

/**
 * Tightened JNV NVS guard for combined-report routes (#607, PR #610 item 16):
 * for a caller who `hidesNvs` (teacher, Program Manager or program admin at a
 * JNV School), refuse both NVS Monthly Test sessions (Postgres rule) and any
 * non-monthly session at this School that JNV NVS students sat in the warehouse
 * (e.g. practice, optional or mock tests). Combined reports cover the whole
 * session and cannot be filtered row by row. Fails closed (refusal when `udise`
 * or `sessionId` is missing/blank; 502 when a lookup fails). Returns null with
 * no lookup when `hideNvs` is false.
 */
export async function refuseNvsCombinedReportSession(
  hideNvs: boolean,
  udise: string | null | undefined,
  sessionId: string | null | undefined,
  status: 403 | 404 = 403,
): Promise<NextResponse | null> {
  if (!hideNvs) return null;
  const refusal = () =>
    NextResponse.json(
      { error: status === 404 ? "Not found" : "Access denied" },
      { status },
    );
  const canonicalUdise = udise?.trim();
  const trimmedSessionId = sessionId?.trim();
  if (!canonicalUdise || !trimmedSessionId) return refusal();
  const monthlyRefusal = await refuseNvsMonthlyTestSession(hideNvs, trimmedSessionId, status);
  if (monthlyRefusal) return monthlyRefusal;
  let hasNvs: boolean;
  try {
    hasNvs = await hasNvsStudentsInSession(canonicalUdise, trimmedSessionId);
  } catch (error) {
    console.error(
      "NVS session student lookup failed:",
      error instanceof Error ? error.message : "unknown error",
    );
    return NextResponse.json(
      { error: "Failed to check the test's program" },
      { status: 502 },
    );
  }
  return hasNvs ? refusal() : null;
}
