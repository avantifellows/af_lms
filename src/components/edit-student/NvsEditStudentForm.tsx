"use client";

import { useImperativeHandle, type Ref } from "react";
import { Button, FormSection } from "@/components/ui";
import type { Grade, Student } from "@/components/StudentTable";
import type { G10Board } from "@/lib/g10-boards";
import { missingRequiredDetails, requiredDetailsApply } from "@/lib/required-details";
import {
  ANNUAL_FAMILY_INCOME_OPTIONS,
  BOARD_STREAM_OPTIONS,
  CATEGORY_OPTIONS,
  STUDENT_ADDITION_GENDER_OPTIONS,
} from "@/lib/student-addition-fields";
import {
  DateOfBirthField,
  G10BoardField,
  gradeOptions,
  IdentifierBackfillSection,
  LastUpdated,
  LockedIdentitySection,
  sectionHeadingClassName,
  SelectField,
  PRIMARY_EXAM_OPTIONS,
  TextField,
} from "./EditStudentFields";
import type { EditStudentFieldName, EditStudentFormOptions } from "./use-edit-student-form";
import { useNvsEditStudentForm, type SaveNote } from "./use-nvs-edit-student-form";

// Schools fill these in on phones, so there every field is 44px tall, the style
// guide's minimum. Set here, not on the shared fields: the centre form's stay.
const tappableOnPhone =
  "max-sm:[&_select]:min-h-[44px] max-sm:[&_input]:min-h-[44px]";

const CWSN_OPTIONS = [
  { value: "true", label: "Yes" },
  { value: "false", label: "No" },
] as const;

function RequiredDetailsBanner({ student }: { student: Student }) {
  if (!requiredDetailsApply(student)) return null;
  const missing = missingRequiredDetails(student);
  if (missing.length === 0) {
    return (
      <p className="rounded-lg border border-success/30 bg-success-bg p-3 text-sm text-success">
        Every required detail is filled.
      </p>
    );
  }
  const one = missing.length === 1;
  return (
    <p className="rounded-lg border border-danger/30 bg-danger-bg p-3 text-sm text-danger">
      {`${missing.length} required ${one ? "detail is" : "details are"} missing: ${missing
        .map(({ label }) => label)
        .join(", ")}. Fill ${one ? "it" : "them"} in here; each change saves on its own.`}
    </p>
  );
}

const SAVE_NOTES = {
  idle: ["Changes save automatically as you fill them in.", "text-text-muted"],
  saving: ["Saving…", "text-text-muted"],
  saved: ["✓ All changes saved", "text-success"],
  // So the footer never calls it safe to close over a Grade that is not saved.
  waiting: ["Press Save Changes to save your other changes.", "text-text-muted"],
  held: ["CWSN is not saved yet: choose a Category.", "text-text-muted"],
  unanswered: ["Not saved. Check your connection and try again.", "text-danger"],
} as const;

function SaveFooter({
  note,
  blocked,
  closing,
  onClose,
}: {
  note: SaveNote;
  blocked: boolean;
  closing: boolean;
  onClose: () => void;
}) {
  const [text, color] =
    note.kind === "refused" ? [`Not saved: ${note.reason}`, "text-danger"] : SAVE_NOTES[note.kind];
  return (
    <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border px-6 py-4">
      <p role="status" className={`w-full text-sm sm:mr-auto sm:w-auto ${color}`}>
        {text}
      </p>
      <Button type="button" variant="secondary" onClick={onClose}>
        Close
      </Button>
      {/* Open while a detail is saving: pressing it leaves the field, which
          starts that save, and it waits for the save before closing. */}
      <Button type="submit" disabled={blocked || closing}>
        {closing ? "Saving..." : "Save Changes"}
      </Button>
    </div>
  );
}

/** What the modal around the form can ask of it. */
export interface NvsEditStudentFormHandle {
  /** Closes the form, unless a save under way fails: then it stays open and says so. */
  requestClose: () => void;
}

/**
 * Edit Student under the JNV NVS Program (#645). Uniform sizes, documents, exam
 * registrations and contact and household details are collected for physical
 * centres only (#431, #433, #434), so this is the whole form: no tab strip.
 */
export function NvsEditStudentForm({
  grades,
  g10Boards = [],
  ref,
  ...options
}: EditStudentFormOptions & {
  grades: Grade[];
  g10Boards?: G10Board[];
  ref?: Ref<NvsEditStudentFormHandle>;
}) {
  const form = useNvsEditStudentForm(options);
  useImperativeHandle(ref, () => ({ requestClose: form.requestClose }));
  const { student } = form;
  // Read from the last saved Student, not from what is being typed: the banner and
  // the marks say what the card says, and change when a save does.
  const missingKeys = new Set(missingRequiredDetails(student).map(({ key }) => key));
  const field = (name: EditStudentFieldName) => ({
    form,
    name,
    // The form edits the whole name in one field, stored as the first name.
    missing: missingKeys.has(name === "first_name" ? "student_name" : name),
  });

  return (
    <form
      noValidate
      onSubmit={form.handleSubmit}
      onKeyDown={(event) => {
        // Enter on a dropdown would submit the form, which closes it.
        if (event.key === "Enter" && event.target instanceof HTMLSelectElement) event.preventDefault();
      }}
      className={`flex min-h-0 flex-1 flex-col ${tappableOnPhone}`}
    >
      <div className="flex-1 overflow-y-auto px-6 py-5">
        <fieldset disabled={form.closing} className="min-w-0 space-y-5">
          <RequiredDetailsBanner student={student} />

          <FormSection>
            <h3 className={sectionHeadingClassName}>Student Details</h3>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <TextField {...field("first_name")} label="Student Name" />
              <DateOfBirthField form={form} missing={missingKeys.has("date_of_birth")} />
              <SelectField
                {...field("gender")}
                label="Gender"
                options={STUDENT_ADDITION_GENDER_OPTIONS}
                keepAnswered
              />
              <SelectField
                {...field("physically_handicapped")}
                label="Children with Special Needs (CWSN)"
                options={CWSN_OPTIONS}
                keepAnswered
              />
              <SelectField
                {...field("category")}
                label="Category"
                options={CATEGORY_OPTIONS}
                keepAnswered
                disabled={form.formData.physically_handicapped === null}
                hint={form.categoryHint}
              />
              <TextField {...field("phone")} label="Parents Phone Number" inputMode="tel" />
              <TextField {...field("father_name")} label="Father Name" />
              {/* Asked of every NVS Student, phone-registered ones included: HQ
                  approved it on its own, ahead of PEN and Grade 10 Roll no. */}
              <SelectField
                {...field("annual_family_income")}
                label="Yearly / Annual Family Income"
                options={ANNUAL_FAMILY_INCOME_OPTIONS}
                keepAnswered
              />
            </div>
          </FormSection>

          <FormSection>
            <h3 className={sectionHeadingClassName}>Academic</h3>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <SelectField
                {...field("grade")}
                label="Grade"
                options={gradeOptions(grades)}
                keepAnswered
              />
              <SelectField
                {...field("stream")}
                label="Primary Exam preparing for"
                options={PRIMARY_EXAM_OPTIONS}
                keepAnswered
              />
              <SelectField
                {...field("board_stream")}
                label="Board Stream"
                options={BOARD_STREAM_OPTIONS}
                keepAnswered
              />
              <div className="md:col-span-full">
                <G10BoardField
                  form={form}
                  missing={missingKeys.has("g10_board")}
                  boards={g10Boards}
                  onPick={(code) => form.setDetail("g10_board", code)}
                  onSearch={() => form.dismissFieldError("g10_board")}
                />
              </div>
              <TextField
                {...field("percentage_in_grade_10_math")}
                label="Grade 10 % in Maths"
                inputMode="numeric"
              />
              <TextField
                {...field("percentage_in_grade_10_science")}
                label="Grade 10 % in Science"
                inputMode="numeric"
              />
            </div>
          </FormSection>

          <IdentifierBackfillSection form={form} />
          <LockedIdentitySection form={form} />
          <LastUpdated updatedAt={student.updated_at} />
        </fieldset>
      </div>

      <SaveFooter
        note={form.saveNote}
        blocked={Object.keys(form.fieldErrors).length > 0}
        closing={form.closing}
        onClose={form.requestClose}
      />
    </form>
  );
}
