import { NextResponse } from "next/server";

import { loadListedStudents } from "@/lib/exam-data";
import { getFeatureAccess } from "@/lib/permissions";
import { authorizeJnvSchoolFeature } from "@/lib/test-attendance-gate";

const refuse = (error: string) => ({
  authorized: false as const,
  response: NextResponse.json({ error }, { status: 403 }),
});

/**
 * The one gate for every Exam Data Tab route (#613), run before any data
 * read, in this order: signed in (401), School exists (404), School access +
 * `exam_data` view (403), School is JNV (403 for every role, Admin included),
 * then, for a write, `exam_data` edit (403 for a read-only account), and last
 * the School's roster has a listed Student (Grade 12, current JNV NVS batch,
 * not dropped out: 403 otherwise, Admin included). That last check is the
 * School page's rule for showing the tab, so a physical CoE/Nodal centre's
 * JNV School, whose roster has no NVS Student, is refused like any School
 * without the tab (QA-09). Hiding the tab is not the gate. An authorized
 * answer carries the listed Students, so the route does not read the roster again.
 */
export async function authorizeExamData(udise: string, { requireEdit = false }: { requireEdit?: boolean } = {}) {
  const auth = await authorizeJnvSchoolFeature(udise, "exam_data");
  if (!auth.authorized) return auth;
  if (requireEdit && !getFeatureAccess(auth.permission ?? null, "exam_data").canEdit) {
    return refuse("Read-only access cannot perform this action");
  }
  const listed = await loadListedStudents(auth.school.id);
  if (!listed) return refuse("Access denied");
  return { ...auth, listed };
}
