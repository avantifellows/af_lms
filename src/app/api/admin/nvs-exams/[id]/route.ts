import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";

import { requireAdmin } from "@/lib/admin-guard";
import { authOptions } from "@/lib/auth";
import { LATEST_EXAM_YEAR } from "@/lib/competitive-exams";
import { getTodayIST } from "@/lib/curriculum-date-helpers";
import { updateExamOccurrenceRegistrationWindow } from "@/lib/db-service-exam-occurrences";
import { withTransaction } from "@/lib/db";
import { nvsExamAdminRow } from "@/lib/exam-data";
import { lockNvsExam, saveNvsExamSwitches, type NvsExam } from "@/lib/nvs-exam-list";
import {
  isRegistrationDate,
  isValidRegistrationWindow,
  nvsExamSwitchesAfter,
  type NvsExamAdminChange,
  type NvsExamWindow,
} from "@/lib/nvs-exam-rules";
import type { NvsExamAdminChangeResponse } from "@/types/exam-data";

const NO_STORE = { "Cache-Control": "no-store" };

const fail = (status: number, error: string) => NextResponse.json({ error }, { status, headers: NO_STORE });

const sameKeys = (body: object, keys: string[]) =>
  Object.keys(body).length === keys.length && keys.every((key) => key in body);

const isDateOrNull = (value: unknown): value is string | null =>
  value === null || (typeof value === "string" && isRegistrationDate(value));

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

/** The id and change a request asks for, or the 400 to answer. */
async function readRequest(
  request: Request,
  rawId: string,
): Promise<{ id: number; change: NvsExamAdminChange } | { response: NextResponse }> {
  const id = Number(rawId);
  if (!/^\d+$/.test(rawId) || !Number.isSafeInteger(id) || id <= 0) return { response: fail(400, "Invalid NVS Exam id") };
  const change = parseChange(await request.json().catch(() => null));
  if (!change) return { response: fail(400, "Send one change: opensOn and closesOn, visible, or inToRecord") };
  if (change.kind === "dates" && !isValidRegistrationWindow(change)) {
    return { response: fail(400, "Closes cannot be before Opens") };
  }
  return { id, change };
}

/** How a change ended. */
type ChangeOutcome =
  | { kind: "saved"; exam: NvsExam }
  | { kind: "not_found" }
  | { kind: "refused" }
  | { kind: "dates_failed" }
  /** The DB Service stored the dates; the config row was not written. */
  | { kind: "dates_saved_only" };

/** Sends the new dates to the DB Service. False when it refused or failed. */
async function saveDates(occurrenceId: number, dates: NvsExamWindow): Promise<boolean> {
  try {
    await updateExamOccurrenceRegistrationWindow(occurrenceId, {
      registration_start_date: dates.opensOn,
      registration_end_date: dates.closesOn,
    });
    return true;
  } catch (error) {
    // Error message only.
    console.error("NVS Exam dates save failed:", error instanceof Error ? error.message : "unknown error");
    return false;
  }
}

/**
 * Makes one change in one transaction that holds the exam's config row
 * (`FOR UPDATE`) from the read to the commit, so the switches are worked out
 * from what is stored now and two Admins' changes to one exam never undo each
 * other. Dates go to the DB Service before the config row is written; if that
 * write then fails, the dates are still saved, and the outcome says so.
 */
async function applyChange(id: number, change: NvsExamAdminChange, email: string, today: string): Promise<ChangeOutcome> {
  let datesSaved = false;
  try {
    return await withTransaction(async (client): Promise<ChangeOutcome> => {
      const exam = await lockNvsExam(client, id, LATEST_EXAM_YEAR);
      if (!exam) return { kind: "not_found" };
      const switches = nvsExamSwitchesAfter(exam, change, today);
      if (!switches) return { kind: "refused" };
      const dates = change.kind === "dates" ? { opensOn: change.opensOn, closesOn: change.closesOn } : {};
      if (change.kind === "dates") {
        if (!(await saveDates(exam.occurrenceId, change))) return { kind: "dates_failed" };
        datesSaved = true;
      }
      await saveNvsExamSwitches(client, id, switches, email);
      return { kind: "saved", exam: { ...exam, ...dates, ...switches } };
    });
  } catch (error) {
    if (!datesSaved) throw error;
    // Error message only.
    console.error("NVS Exam change failed after its dates were saved:", error instanceof Error ? error.message : "unknown error");
    return { kind: "dates_saved_only" };
  }
}

function answer(outcome: ChangeOutcome, today: string): NextResponse {
  switch (outcome.kind) {
    case "saved":
      return NextResponse.json({ exam: nvsExamAdminRow(outcome.exam, today) } satisfies NvsExamAdminChangeResponse, {
        headers: NO_STORE,
      });
    case "not_found":
      return fail(404, "NVS Exam not found");
    case "refused":
      return fail(409, "In To record can only change for a visible exam whose registration has opened");
    case "dates_failed":
      return fail(502, "Couldn't save the dates");
    case "dates_saved_only":
      return NextResponse.json(
        { error: "The dates were saved, but In To record was not updated. Please save the dates again.", datesSaved: true },
        { status: 500, headers: NO_STORE },
      );
  }
}

// One Admin change to an NVS Exam (#613, PRD §7): its registration dates, its
// visibility to Schools, or its *In To record* switch. `admin` only, and not a
// read-only admin; gated before any data read. Dates live on the shared
// `exam_occurrence` and go through the DB Service first; `visible`,
// `to_record_off` and `updated_by` are written to the LMS-owned
// `lms_nvs_exam_config` only once that has succeeded, under a lock on the row.
// Answers the changed exam as stored, worked out from that locked read: no
// second read can fail after the change is saved.
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await requireAdmin(await getServerSession(authOptions), { forWrite: true });
  if (!access.ok) return fail(access.status, access.error);

  const parsed = await readRequest(request, (await params).id);
  if ("response" in parsed) return parsed.response;

  const today = getTodayIST();
  try {
    return answer(await applyChange(parsed.id, parsed.change, access.email, today), today);
  } catch (error) {
    // Error message only.
    console.error("NVS Exam change failed:", error instanceof Error ? error.message : "unknown error");
    return fail(500, "Failed to change the NVS Exam");
  }
}
