"use client";

import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Student } from "@/components/StudentTable";
import { ACTIVE_REGISTRATION_MODE, APPROVED_REGISTRATION_MODE } from "@/lib/registration-mode";
import {
  blankedRequiredDetails,
  GRADE_10_PERCENTAGE_FIELDS,
  storedG10Board,
} from "@/lib/required-details";
import { CATEGORY_OPTIONS, storedCategory } from "@/lib/student-addition-fields";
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
// Changes: Parents Phone Number, Grade and Primary Exam preparing for by design,
// because the first changes the Student's login and the other two their Batch.
const SAVED_WHEN_PICKED: ReadonlySet<string> = new Set<EditStudentFieldName>([
  "gender",
  "physically_handicapped",
  "category",
  "board_stream",
  "annual_family_income",
  "g10_board",
]);
const SAVED_WHEN_LEFT = [
  "first_name",
  "date_of_birth",
  "father_name",
  ...GRADE_10_PERCENTAGE_FIELDS,
] as const;

// Saved together, whichever of the two changed: the `PWD-` prefix of the stored
// Category follows CWSN, and DB Service refuses one without the other.
const CWSN_AND_CATEGORY = ["physically_handicapped", "category"] as const;

/** The details a detail is saved with, itself included. */
function savedTogether(name: EditStudentFieldName): readonly EditStudentFieldName[] {
  return CWSN_AND_CATEGORY.some((field) => field === name) ? CWSN_AND_CATEGORY : [name];
}

// The fields an error can be shown under.
const FIELDS_WITH_ERRORS: ReadonlySet<string> = new Set<EditStudentFieldName>([
  ...SAVED_WHEN_LEFT,
  "gender",
  "physically_handicapped",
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
  changes: DetailChanges;
  /** What to show under which field; empty when no field was named. */
  fieldErrors: Record<string, string>;
  /** Null when the server never answered. */
  reason: string | null;
}

function sameRefusal(a: Refusal, b: Refusal) {
  return a.reason === b.reason && JSON.stringify(a.changes) === JSON.stringify(b.changes);
}

/** What the footer says about saving. */
export type SaveNote =
  | { kind: "idle" | "saving" | "saved" | "waiting" | "held" | "unanswered" }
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

/** The form's values for a Student as stored, with nothing filled in for a blank. */
function nvsFormData(student: Student): EditStudentFormData {
  return {
    ...initialFormData(student),
    // The stored answer only: a `PWD-` Category does not answer CWSN.
    physically_handicapped: student.physically_handicapped ?? null,
    // The stored short form, not CBSE / Others; "Others" names no board.
    g10_board: storedG10Board(student.g10_board) ?? "",
  };
}

function isCategoryOption(category: string) {
  return CATEGORY_OPTIONS.some((option) => option === category);
}

const HELD_CWSN = "Choose a Category from the list to save your CWSN answer with it.";

/**
 * Whether CWSN has an answer that cannot be saved yet: the Category it must be
 * saved with is blank, or an old value DB Service no longer accepts.
 */
function holdsCwsn(saved: Student, form: EditStudentFormData) {
  return (
    !isCategoryOption(form.category) &&
    form.physically_handicapped !== nvsFormData(saved).physically_handicapped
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
  const [formData, setFormData, formRef] = useLatestState(() => nvsFormData(student));
  const [refusals, setRefusals, refusalsRef] = useLatestState<Refusal[]>([]);
  const [anySaved, setAnySaved] = useState(false);
  // Waiting to close, with every field locked.
  const [closing, setClosing, closingRef] = useLatestState(false);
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
      refusalsRef.current.filter(({ changes, fieldErrors }) =>
        isEmpty(fieldErrors) ? !(name in changes) : !(name in fieldErrors),
      ),
    );

  /** Takes away the error under a field whose refused value is already gone. */
  const dismissFieldError = (name: EditStudentFieldName) =>
    setRefusals(refusalsRef.current.filter(({ fieldErrors }) => !(name in fieldErrors)));

  const queue = useSaveQueue(
    async (
      { changes, payload }: { changes: DetailChanges; payload: Record<string, unknown> },
      later,
    ) => {
      const result = await patchStudent(student.student_pk_id, payload);
      if (result.ok) {
        setSaved({ ...savedRef.current, ...payload });
        setAnySaved(true);
        onSave();
        return true;
      }
      // Changed again since: the newer value has its own save and its own answer,
      // also for the half of a pair that kept its value.
      const superseding = later();
      const stillStands = (name: string) =>
        name in changes &&
        formRef.current[name as EditStudentFieldName] === changes[name as EditStudentFieldName] &&
        !superseding.some((save) => name in save.changes);
      if (Object.keys(changes).some(stillStands)) {
        refuse({
          changes,
          fieldErrors: Object.fromEntries(
            Object.entries(result.fieldErrors).filter(
              ([name]) =>
                FIELDS_WITH_ERRORS.has(name) ||
                (approvedPhoneBackfill && ["pen_number", "g10_roll_no"].includes(name)),
            ),
          ),
          reason: result.unanswered ? null : result.error,
        });
      }
      // Back to the board stored by now. Its Grade 10 Roll no can rule out every
      // other board, and the list has no way to choose none.
      if ("g10_board" in result.fieldErrors && stillStands("g10_board")) {
        const { g10_board } = nvsFormData(savedRef.current);
        setFormData({ ...formRef.current, g10_board });
      }
      return false;
    },
  );

  // The refusals on screen when the latest press or key began. Pressing a button
  // leaves the field being typed in, and with no connection that save can fail
  // before the press is a click: too late to have been read. Nor has one been read
  // while the footer still says "Saving…".
  const seenRef = useRef<Refusal[]>([]);
  const { saving } = queue;
  useEffect(() => {
    if (saving) return;
    const noteSeen = () => {
      seenRef.current = refusalsRef.current;
    };
    document.addEventListener("pointerdown", noteSeen, true);
    document.addEventListener("keydown", noteSeen, true);
    return () => {
      document.removeEventListener("pointerdown", noteSeen, true);
      document.removeEventListener("keydown", noteSeen, true);
    };
  }, [saving, refusalsRef]);

  /** What is stored once every save asked for so far is accepted. */
  const expectedValues = (): EditStudentFormData =>
    Object.assign(
      nvsFormData(savedRef.current),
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
        changes,
        fieldErrors: problem,
        reason: Object.values(problem)[0],
      });
      return false;
    }
    return queue.add({ changes, payload: studentEditPayload(changes, form, programId) });
  };

  const saveIfChanged = (name: EditStudentFieldName) => {
    const details = savedTogether(name);
    const form = formRef.current;
    const expected = expectedValues();
    if (details.every((detail) => sameValue(form[detail], expected[detail]))) return;
    // Held in the form until the Category is picked, which sends both.
    if (details === CWSN_AND_CATEGORY && !isCategoryOption(form.category)) return;
    void saveDetails(Object.fromEntries(details.map((detail) => [detail, form[detail]])));
  };

  const saveTypedDetail = (name: EditStudentFieldName) => {
    // Already refused as it stands; asking again would get the same answer.
    if (!refusedFields().includes(name)) saveIfChanged(name);
  };

  const setDetail = (name: EditStudentFieldName, value: string) => {
    const next =
      name === "physically_handicapped"
        ? value === "true"
        : normalizeTypedValue(name, value, formRef.current.g10_board);
    setFormData({ ...formRef.current, [name]: next });
    savedTogether(name).forEach(forgetRefusals);
    if (savesWhenPicked(name)) saveIfChanged(name);
  };

  const handleChange: EditStudentForm["handleChange"] = (e) =>
    setDetail(e.target.name as EditStudentFieldName, e.target.value);

  const handleBlur: EditStudentForm["handleBlur"] = (e) => {
    const name = SAVED_WHEN_LEFT.find((field) => field === e.target.name);
    if (name) saveTypedDetail(name);
  };

  /**
   * Closes the form once `canClose` says so. The fields are locked until then: a
   * value typed meanwhile would miss these saves and be lost. When the form stays
   * open, the focus goes to a refused field, or back to where it was.
   */
  const closeWhen = async (canClose: () => Promise<boolean>) => {
    if (closingRef.current) return;
    const focused = document.activeElement;
    setClosing(true);
    const close = await canClose();
    if (!openRef.current) return;
    // Drawn at once, as a locked field takes no focus.
    flushSync(() => setClosing(false));
    if (close) {
      onClose();
      return;
    }
    const [firstRefused] = refusedFields();
    if (firstRefused) focusField(firstRefused);
    else if (focused instanceof HTMLElement) focused.focus();
  };

  /** Save Changes: sends whatever is still unsaved. Answers whether all of it was saved. */
  const saveEverything = async (): Promise<boolean> => {
    // Enter gets here without the field being left.
    SAVED_WHEN_LEFT.forEach(saveTypedDetail);
    await queue.idle();
    if (!openRef.current || refusedFields().length > 0) return false;

    const pending = changesFrom(nvsFormData(savedRef.current), formRef.current);
    const held = holdsCwsn(savedRef.current, formRef.current);
    if (held) delete pending.physically_handicapped;
    const done = isEmpty(pending) || (await saveDetails(pending));
    if (!held) return done;
    // Closing would lose the answer, so it stays open and asks for the Category.
    const { physically_handicapped, category } = formRef.current;
    refuse({
      changes: { physically_handicapped, category },
      fieldErrors: { category: HELD_CWSN },
      reason: HELD_CWSN,
    });
    return false;
  };

  /**
   * Close, the ✕, Escape and a click outside: waits for the saves under way, and
   * stays open when that brings up a refusal the user has not seen. Pressed
   * again, it closes: they have been told.
   */
  const requestClose = () =>
    closeWhen(async () => {
      const seen = seenRef.current;
      // Escape gets here without the field being left.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      await queue.idle();
      seenRef.current = refusalsRef.current;
      return refusalsRef.current.every((refusal) => seen.some((s) => sameRefusal(s, refusal)));
    });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void closeWhen(saveEverything);
  };

  const fieldErrors: Record<string, string> = Object.assign(
    {},
    ...refusals.map((refusal) => refusal.fieldErrors),
  );

  const categoryHint = (): string | null => {
    const { category, physically_handicapped: cwsn } = formData;
    if (cwsn === null) return "Answer CWSN first.";
    if (holdsCwsn(saved, formData)) return HELD_CWSN;
    return cwsn && isCategoryOption(category)
      ? `Saved as ${storedCategory(category, cwsn)} because CWSN is Yes.`
      : null;
  };

  const saveNote = (): SaveNote => {
    if (saving) return { kind: "saving" };
    const refusal = refusals.at(-1);
    if (refusal) {
      return refusal.reason === null
        ? { kind: "unanswered" }
        : { kind: "refused", reason: refusal.reason };
    }
    if (holdsCwsn(saved, formData)) return { kind: "held" };
    const unsaved = Object.keys(changesFrom(nvsFormData(saved), formData));
    const waiting = unsaved.some(
      (name) =>
        !savesWhenPicked(name) && !SAVED_WHEN_LEFT.some((field) => field === name),
    );
    if (waiting) return { kind: "waiting" };
    // Anything else unsaved is still being typed, and saves when its field is left.
    return { kind: anySaved && unsaved.length === 0 ? "saved" : "idle" };
  };

  return {
    /** The Student as last saved. */
    student: saved,
    formData,
    fieldErrors,
    approvedPhoneBackfill,
    isPhoneRegistrationStudent,
    setDetail,
    dismissFieldError,
    handleChange,
    handleBlur,
    handleSubmit,
    requestClose,
    closing,
    /** What to say under Category about its tie to CWSN, if anything. */
    categoryHint: categoryHint(),
    saveNote: saveNote(),
  };
}
