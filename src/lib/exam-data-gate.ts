import { NextResponse } from "next/server";

import { authorizeSchoolAccess } from "@/lib/api-auth";

/**
 * The one gate for every Exam Data Tab route (#613), run before any data
 * read, in this order: signed in (401), School exists (404), School access +
 * `exam_data` view (403), School is JNV (403 for every role, Admin included).
 * Hiding the tab is not the gate.
 */
export async function authorizeExamData(udise: string) {
  const auth = await authorizeSchoolAccess(udise, { feature: "exam_data" });
  if (!auth.authorized) return auth;
  if (auth.school.af_school_category !== "JNV") {
    return {
      authorized: false as const,
      response: NextResponse.json({ error: "Access denied" }, { status: 403 }),
    };
  }
  return auth;
}
