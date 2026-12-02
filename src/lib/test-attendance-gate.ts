import { NextResponse } from "next/server";

import { authorizeSchoolAccess } from "@/lib/api-auth";
import type { Feature } from "@/lib/permissions";

/**
 * The gate shape of the NVS School tabs (Test Attendance #517, NVS
 * Performance #553), run before any data read, in this order: signed in
 * (401), School exists (404), School access + the feature's view (403),
 * School is JNV (403 for every role, Admin included). Hiding a tab is not
 * the gate.
 */
export async function authorizeJnvSchoolFeature(udise: string, feature: Feature) {
  const auth = await authorizeSchoolAccess(udise, { feature });
  if (!auth.authorized) return auth;
  if (auth.school.af_school_category !== "JNV") {
    return {
      authorized: false as const,
      response: NextResponse.json({ error: "Access denied" }, { status: 403 }),
    };
  }
  return auth;
}

/**
 * The one gate for every Test Attendance route (#517), with `test_attendance`
 * view. Used by the read route; Download builds its file in the browser from
 * that response, so it needs no gate of its own.
 */
export function authorizeTestAttendance(udise: string) {
  return authorizeJnvSchoolFeature(udise, "test_attendance");
}
