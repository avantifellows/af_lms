"use client";

import { useEffect, useRef, useState } from "react";
import { ACTIVE_REGISTRATION_MODE, APPROVED_REGISTRATION_MODE } from "@/lib/registration-mode";
import { blankedRequiredDetails } from "@/lib/required-details";
import {
  editFieldInputId,
  findEditProblem,
  hasStoredIdentifier,
  initialFormData,
  normalizeTypedValue,
  patchStudent,
  studentEditPayload,
  type EditStudentFieldName,
  type EditStudentForm,
  type EditStudentFormData,
  type EditStudentFormOptions,
} from "./use-edit-student-form";
import { useSaveQueue } from "./use-save-queue";

// How each detail saves (#645). A detail in neither list waits for Save
// Changes: Parents Phone Number and Grade by design, because one changes the
// Student's login and the other their Batch.
const SAVED_WHEN_PICKED: ReadonlySet<string> = new Set<EditStudentFieldName>([
  "gender",
  "stream",
  "board_stream",
  "annual_family_income",
]);
const SAVED_WHEN_LEFT = ["first_name", "date_of_birth", "father_name"] as const;

// The fields an error can be shown under. CWSN is not one: its tick box has no
// place for an error, so a refusal naming it is told in the footer alone.
const FIELDS_WITH_ERRORS: ReadonlySet<string> = new Set<EditStudentFieldName>([
  ...SAVED_WHEN_LEFT,
  "gender",
  "category",
  "phone",
  "annual_family_income",
  "grade",
  "stream",
  "board_stream",
  "g10_board",
]);

/** Details sent in one request: one of them, or a pair that is saved together. */
type DetailChanges = Partial<EditStudentFormData>;

/** Changes that were not saved: refused by a check here or by the server. */
interface Refusal {
  details: string[];
  /** What to show under which field; empty when no field was named. */
  fieldErrors: Record<string, string>;
  reason: string;
}

/** What the footer says about saving. */
export type SaveNote =
  | { kind: "idle" | "saving" | "saved" | "waiting" }
  | { kind: "refused"; reason: string };

/** State that code running after an `await` can read as it is now. */
function useLatestState<T>(initial: T | (() => T)) {
  const [value, setValue] = useState(initial);
  const latest = useRef(value);
  const set = (next: T) => {
    latest.current = next;
    setValue(() => next);
  };
  return [value, set, latest] as const;
}

function sameValue(a: unknown, b: unknown) {
  if (typeof a !== "string" || typeof b !== "string") return a === b;
  // Stored names have single spaces, so spacing alone is not a change.
  return a.trim().replace(/\s+/g, " ") === b.trim().replace(/\s+/g, " ");
}

/** The details whose value differs from `from`. */
function changesFrom(from: EditStudentFormData, to: EditStudentFormData): DetailChanges {
  return Object.fromEntries(
    Object.entries(to).filter(
      ([name, value]) => !sameValue(value, from[name as EditStudentFieldName]),
    ),
  );
}

function isEmpty(record: object) {
  return Object.keys(record).length === 0;
}

function focusField(name: string) {
  const input = document.getElementById(editFieldInputId(name));
  input?.scrollIntoView?.({ block: "center" });
  input?.focus();
}

/**
 * Edit Student's values and saving under JNV NVS (#645): each detail is saved
 * on its own, one request at a time. To make another detail save on its own,
 * add it to a list above, or call `saveDetails` with every detail that must
 * travel together.
 */
export function useNvsEditStudentForm({
  student,
  onClose,
  onSave,
  programId = null,
  isPhoneRegistrationStudent = false,
  registrationMode = ACTIVE_REGISTRATION_MODE,
}: EditStudentFormOptions) {
  // The Student as last saved. The roster refreshes behind the modal, but the
  // row this was opened from does not, so the form keeps its own copy.
  const [saved, setSaved, savedRef] = useLatestState(student);
  const [formData, setFormData, formRef] = useLatestState(() => initialFormData(student));
  const [refusals, setRefusals, refusalsRef] = useLatestState<Refusal[]>([]);
  const [anySaved, setAnySaved] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const openRef = useRef(true);
  useEffect(() => {
    openRef.current = true;
    return () => {
      openRef.current = false;
    };
  }, []);

  const approvedPhoneBackfill =
    isPhoneRegistrationStudent && registrationMode === APPROVED_REGISTRATION_MODE;

  // Approved mode takes a phone-registered Student's income only once they have
  // a PEN or Grade 10 Roll no. Until then it waits, to be saved with the first.
  const incomeWaits = approvedPhoneBackfill && !hasStoredIdentifier(saved);
  const savesWhenPicked = (name: string) =>
    SAVED_WHEN_PICKED.has(name) && !(incomeWaits && name === "annual_family_income");

  const refuse = (refusal: Refusal) => setRefusals([...refusalsRef.current, refusal]);
  const refusedFields = () => refusalsRef.current.flatMap((r) => Object.keys(r.fieldErrors));

  /** An edited detail is no longer the refused value, so its error goes. */
  const forgetRefusals = (name: string) =>
    setRefusals(
      refusalsRef.current.filter(({ details, fieldErrors }) =>
        isEmpty(fieldErrors) ? !details.includes(name) : !(name in fieldErrors),
      ),
    );

  const queue = useSaveQueue(
    async ({ changes, payload }: { changes: DetailChanges; payload: Record<string, unknown> }) => {
      const result = await patchStudent(student.student_pk_id, payload);
      if (result.ok) {
        setSaved({ ...savedRef.current, ...payload });
        setAnySaved(true);
        onSave();
        return true;
      }
      // Changed again since: the newer value has its own save and its own answer.
      const stillShown = Object.entries(changes).some(
        ([name, value]) => formRef.current[name as EditStudentFieldName] === value,
      );
      if (stillShown) {
        refuse({
          details: Object.keys(changes),
          fieldErrors: Object.fromEntries(
            Object.entries(result.fieldErrors).filter(
              ([name]) =>
                FIELDS_WITH_ERRORS.has(name) ||
                (approvedPhoneBackfill && ["pen_number", "g10_roll_no"].includes(name)),
            ),
          ),
          reason: result.error,
        });
      }
      return false;
    },
  );

  /** What is stored once every save asked for so far is accepted. */
  const expectedValues = (): EditStudentFormData =>
    Object.assign(
      initialFormData(savedRef.current),
      ...queue.unanswered().map(({ changes }) => changes),
    );

  /**
   * Sends these details in one request, or refuses them here when one is wrong.
   * Answers whether they were saved.
   */
  const saveDetails = async (changes: DetailChanges): Promise<boolean> => {
    Object.keys(changes).forEach(forgetRefusals);
    const form = { ...formRef.current, ...changes };
    const blanked = blankedRequiredDetails(changes);
    const problem = isEmpty(blanked)
      ? findEditProblem(changes, form, {
          student: savedRef.current,
          isPhoneRegistrationStudent,
          approvedPhoneBackfill,
        })
      : blanked;
    if (problem) {
      refuse({
        details: Object.keys(changes),
        fieldErrors: problem,
        reason: Object.values(problem)[0],
      });
      return false;
    }
    return queue.add({ changes, payload: studentEditPayload(changes, form, programId) });
  };

  const saveIfChanged = (name: EditStudentFieldName) => {
    const value = formRef.current[name];
    if (sameValue(value, expectedValues()[name])) return;
    void saveDetails({ [name]: value });
  };

  const saveTypedDetail = (name: EditStudentFieldName) => {
    // Already refused as it stands; asking again would get the same answer.
    if (!refusedFields().includes(name)) saveIfChanged(name);
  };

  const handleChange: EditStudentForm["handleChange"] = (e) => {
    const { type, value } = e.target;
    const name = e.target.name as EditStudentFieldName;
    const next =
      type === "checkbox"
        ? (e.target as HTMLInputElement).checked
        : normalizeTypedValue(name, value, formRef.current.g10_board);
    setFormData({ ...formRef.current, [name]: next });
    forgetRefusals(name);
    if (savesWhenPicked(name)) saveIfChanged(name);
  };

  const handleBlur: EditStudentForm["handleBlur"] = (e) => {
    const name = SAVED_WHEN_LEFT.find((field) => field === e.target.name);
    if (name) saveTypedDetail(name);
  };

  /** Save Changes: sends whatever is still unsaved, then closes. */
  const saveChangesAndClose = async () => {
    // Enter gets here without the field being left.
    SAVED_WHEN_LEFT.forEach(saveTypedDetail);
    await queue.idle();
    if (!openRef.current) return;

    if (refusedFields().length === 0) {
      const pending = changesFrom(initialFormData(savedRef.current), formRef.current);
      const done = isEmpty(pending) || (await saveDetails(pending));
      if (!openRef.current) return;
      if (done) {
        onClose();
        return;
      }
    }
    const [firstRefused] = refusedFields();
    if (firstRefused) focusField(firstRefused);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    await saveChangesAndClose();
    setSubmitting(false);
  };

  const fieldErrors: Record<string, string> = Object.assign(
    {},
    ...refusals.map((refusal) => refusal.fieldErrors),
  );

  const saveNote = (): SaveNote => {
    if (queue.saving) return { kind: "saving" };
    const refusal = refusals.at(-1);
    if (refusal) return { kind: "refused", reason: refusal.reason };
    const waiting = Object.keys(changesFrom(initialFormData(saved), formData)).some(
      (name) =>
        !savesWhenPicked(name) && !SAVED_WHEN_LEFT.some((field) => field === name),
    );
    if (waiting) return { kind: "waiting" };
    return { kind: anySaved ? "saved" : "idle" };
  };

  return {
    /** The Student as last saved. */
    student: saved,
    formData,
    fieldErrors,
    approvedPhoneBackfill,
    isPhoneRegistrationStudent,
    handleChange,
    handleBlur,
    handleSubmit,
    submitting,
    saveNote: saveNote(),
  };
}
