import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";

import { requireAdmin } from "@/lib/admin-guard";
import { authOptions } from "@/lib/auth";
import { LATEST_EXAM_YEAR } from "@/lib/competitive-exams";
import { getTodayIST, isDateString } from "@/lib/curriculum-date-helpers";
import { updateExamOccurrenceRegistrationWindow } from "@/lib/db-service-exam-occurrences";
import { loadNvsExamAdminList } from "@/lib/exam-data";
import { getNvsExam, saveNvsExamSwitches } from "@/lib/nvs-exam-list";
import { isValidRegistrationWindow, nvsExamSwitchesAfter, type NvsExamAdminChange } from "@/lib/nvs-exam-rules";

const NO_STORE = { "Cache-Control": "no-store" };

const fail = (status: number, error: string) => NextResponse.json({ error }, { status, headers: NO_STORE });

const sameKeys = (body: object, keys: string[]) =>
  Object.keys(body).length === keys.length && keys.every((key) => key in body);

const isDateOrNull = (value: unknown): value is string | null =>
  value === null || (typeof value === "string" && isDateString(value));

/** The one change the body asks for: `{ opensOn, closesOn }`, `{ visible }` or `{ inToRecord }`. Else null. */
function parseChange(body: unknown): NvsExamAdminChange | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const fields = body as Record<string, unknown>;
  if (sameKeys(fields, ["opensOn", "closesOn"]) && isDateOrNull(fields.opensOn) && isDateOrNull(fields.closesOn)) {
    return { kind: "dates", opensOn: fields.opensOn, closesOn: fields.closesOn };
  }
  if (sameKeys(fields, ["visible"]) && typeof fields.visible === "boolean") {
    return { kind: "visible", visible: fields.visible };
  }
  if (sameKeys(fields, ["inToRecord"]) && typeof fields.inToRecord === "boolean") {
    return { kind: "inToRecord", inToRecord: fields.inToRecord };
  }
  return null;
}

// One Admin change to an NVS Exam (#613, PRD §7): its registration dates, its
// visibility to Schools, or its *In To record* switch. `admin` only, and not a
// read-only admin; gated before any data read. Dates live on the shared
// `exam_occurrence` and go through the DB Service first; `visible`,
// `to_record_off` and `updated_by` are written to the LMS-owned
// `lms_nvs_exam_config` only once that has succeeded. Answers the whole list,
// read fresh, so the screen's row and summary are current.
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await requireAdmin(await getServerSession(authOptions), { forWrite: true });
  if (!access.ok) return fail(access.status, access.error);

  const { id: rawId } = await params;
  const id = Number(rawId);
  if (!/^\d+$/.test(rawId) || !Number.isSafeInteger(id) || id <= 0) return fail(400, "Invalid NVS Exam id");

  let change: NvsExamAdminChange | null;
  try {
    change = parseChange(await request.json());
  } catch {
    change = null;
  }
  if (!change) return fail(400, "Send one change: opensOn and closesOn, visible, or inToRecord");
  if (change.kind === "dates" && !isValidRegistrationWindow(change)) {
    return fail(400, "Closes cannot be before Opens");
  }

  try {
    const exam = await getNvsExam(id, LATEST_EXAM_YEAR);
    if (!exam) return fail(404, "NVS Exam not found");

    const today = getTodayIST();
    const switches = nvsExamSwitchesAfter(exam, change, today);
    if (!switches) return fail(409, "In To record can only change for a visible exam whose registration has opened");

    if (change.kind === "dates") {
      try {
        await updateExamOccurrenceRegistrationWindow(exam.occurrenceId, {
          registration_start_date: change.opensOn,
          registration_end_date: change.closesOn,
        });
      } catch (error) {
        // Error message only.
        console.error("NVS Exam dates save failed:", error instanceof Error ? error.message : "unknown error");
        return fail(502, "Couldn't save the dates");
      }
    }

    await saveNvsExamSwitches(id, switches, access.email);
    return NextResponse.json(await loadNvsExamAdminList(today), { headers: NO_STORE });
  } catch (error) {
    // Error message only.
    console.error("NVS Exam change failed:", error instanceof Error ? error.message : "unknown error");
    return fail(500, "Failed to change the NVS Exam");
  }
}
