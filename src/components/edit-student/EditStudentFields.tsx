"use client";

import { Button, FormSection } from "@/components/ui";
import { G10BoardCombobox } from "@/components/enrollment/G10BoardCombobox";
import type { Grade } from "@/components/StudentTable";
import type { G10Board } from "@/lib/g10-boards";
import { CBSE_BOARD, STUDENT_DOB_MAX, STUDENT_DOB_MIN } from "@/lib/student-addition-fields";
import {
  editFieldInputId,
  ERROR_BANNER_ID,
  type EditStudentFieldName,
  type EditStudentForm,
} from "./use-edit-student-form";

// The fields and sections both Edit Student forms are built from: the
// physical-centre one in EditStudentModal and the JNV NVS one. `missing` is
// only ever set by the NVS form, so a centre's fields carry no marks.

const baseInputClassName =
  "mt-1 block w-full rounded-lg border-2 bg-bg-input px-3 py-2 text-sm text-text-primary focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20 disabled:cursor-not-allowed disabled:bg-bg-card-alt disabled:text-text-muted transition-colors";
const inputClassName = `${baseInputClassName} border-border`;
const missingInputClassName = `${baseInputClassName} border-danger`;
const labelClassName = "block text-sm font-medium text-text-secondary";
export const sectionHeadingClassName = "mb-4 text-sm font-semibold text-text-primary";
const errorClassName = "mt-1 text-xs text-danger";

export type SelectOptions =
  | readonly string[]
  | ReadonlyArray<{ value: string; label: string }>;

export const PRIMARY_EXAM_OPTIONS = [
  { value: "engineering", label: "Engineering" },
  { value: "medical", label: "Medical" },
  { value: "ca", label: "CA" },
  { value: "clat", label: "CLAT" },
  { value: "nda", label: "NDA" },
] as const;

/** Edit Student moves a Student between Grades 11 and 12 only. */
export function gradeOptions(grades: Grade[]) {
  return grades
    .filter((grade) => grade.number === 11 || grade.number === 12)
    .map((grade) => ({ value: String(grade.number), label: `Grade ${grade.number}` }));
}

interface FieldProps {
  form: EditStudentForm;
  name: EditStudentFieldName;
  label: string;
  /** An empty Required Detail: a red tag after the label and a red border. */
  missing?: boolean;
}

// Beside the label rather than inside it, so a field keeps its plain name and
// is described as missing.
function MissingTag({ name }: { name: EditStudentFieldName }) {
  return (
    <span id={`${editFieldInputId(name)}-missing`} className="text-xs font-semibold text-danger">
      Missing
    </span>
  );
}

function missingInputProps(
  name: EditStudentFieldName,
  missing: boolean,
  /** What else under the field describes it, by the end of that element's id. */
  alsoDescribedBy: "hint" | "error" | false = false,
) {
  const describedBy = [missing && "missing", alsoDescribedBy]
    .filter(Boolean)
    .map((suffix) => `${editFieldInputId(name)}-${suffix}`);
  return {
    className: missing ? missingInputClassName : inputClassName,
    "aria-describedby": describedBy.join(" ") || undefined,
  };
}

function FieldLabel({ name, label, missing }: Omit<FieldProps, "form">) {
  const element = (
    <label className={labelClassName} htmlFor={editFieldInputId(name)}>
      {label}
    </label>
  );
  if (!missing) return element;
  return (
    <div className="flex flex-wrap items-center gap-x-2">
      {element}
      <MissingTag name={name} />
    </div>
  );
}

function FieldError({ form, name, id }: Pick<FieldProps, "form" | "name"> & { id?: string }) {
  const message = form.fieldErrors[name];
  return message ? (
    <p id={id} className={errorClassName}>
      {message}
    </p>
  ) : null;
}

export function TextField({
  form,
  name,
  label,
  missing = false,
  inputMode,
}: FieldProps & { inputMode?: "text" | "numeric" | "tel" }) {
  return (
    <div>
      <FieldLabel name={name} label={label} missing={missing} />
      <input
        type="text"
        id={editFieldInputId(name)}
        name={name}
        inputMode={inputMode}
        value={String(form.formData[name] ?? "")}
        onChange={form.handleChange}
        onBlur={form.handleBlur}
        {...missingInputProps(name, missing)}
      />
      <FieldError form={form} name={name} />
      {name === "phone" && form.isPhoneRegistrationStudent && (
        <p className="mt-1 text-xs text-text-muted">
          Changing this phone also changes the Student ID. Portal login switches to the new number immediately.
        </p>
      )}
    </div>
  );
}

export function DateOfBirthField({ form, missing = false }: Pick<FieldProps, "form" | "missing">) {
  return (
    <div>
      <FieldLabel name="date_of_birth" label="Date of Birth" missing={missing} />
      <input
        type="date"
        id={editFieldInputId("date_of_birth")}
        name="date_of_birth"
        min={STUDENT_DOB_MIN}
        max={STUDENT_DOB_MAX}
        value={form.formData.date_of_birth}
        onChange={form.handleChange}
        onBlur={form.handleBlur}
        {...missingInputProps("date_of_birth", missing)}
      />
      <FieldError form={form} name="date_of_birth" />
    </div>
  );
}

export function SelectField({
  form,
  name,
  label,
  options,
  missing = false,
  keepAnswered = false,
  disabled = false,
  hint,
}: FieldProps & {
  options: SelectOptions;
  /** An answer can be changed but not taken back: no "Select..." once there is one. */
  keepAnswered?: boolean;
  disabled?: boolean;
  /** Shown under the field, unless it has an error to show there. */
  hint?: string | null;
}) {
  const shownHint = form.fieldErrors[name] ? null : hint;
  const current = String(form.formData[name] ?? "");
  const choices = options.map((option) =>
    typeof option === "string" ? { value: option, label: option } : option,
  );
  // A stored value the list no longer offers stays selectable.
  if (current && !choices.some(({ value }) => value === current)) {
    choices.unshift({ value: current, label: current });
  }

  return (
    <div>
      <FieldLabel name={name} label={label} missing={missing} />
      <select
        id={editFieldInputId(name)}
        name={name}
        value={current}
        disabled={disabled}
        onChange={form.handleChange}
        {...missingInputProps(name, missing, shownHint ? "hint" : false)}
      >
        {!(keepAnswered && current) && <option value="">Select...</option>}
        {choices.map(({ value, label: text }) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
      <FieldError form={form} name={name} />
      {shownHint && (
        <p id={`${editFieldInputId(name)}-hint`} className="mt-1 text-xs text-text-muted">
          {shownHint}
        </p>
      )}
    </div>
  );
}

/** JNV NVS only: physical centres choose between CBSE and Others (#645). */
export function G10BoardField({
  form,
  missing = false,
  boards,
  onPick,
  onSearch,
}: Pick<FieldProps, "form" | "missing"> & {
  boards: readonly G10Board[];
  onPick: (code: string) => void;
  onSearch: () => void;
}) {
  const refused = Boolean(form.fieldErrors.g10_board);
  return (
    <div>
      <FieldLabel name="g10_board" label="G10 board" missing={missing} />
      <G10BoardCombobox
        id={editFieldInputId("g10_board")}
        boards={boards}
        value={form.formData.g10_board}
        onPick={onPick}
        onSearch={onSearch}
        {...missingInputProps("g10_board", missing, refused && "error")}
        aria-invalid={refused || undefined}
      />
      <FieldError form={form} name="g10_board" id={`${editFieldInputId("g10_board")}-error`} />
    </div>
  );
}

/** Physical centres only: JNV NVS asks CWSN as a Yes / No choice (#645). */
export function CwsnCheckbox({ form }: Pick<FieldProps, "form">) {
  return (
    <label className="flex w-fit cursor-pointer items-center gap-2 mt-6">
      <input
        type="checkbox"
        name="physically_handicapped"
        checked={form.formData.physically_handicapped === true}
        onChange={form.handleChange}
        className="h-4 w-4 rounded border-2 border-border text-accent focus:ring-accent/20"
      />
      <span className={labelClassName}>Children with Special Needs (CWSN)</span>
    </label>
  );
}

export function FormErrorBanner({ error }: { error: string }) {
  if (!error) return null;
  return (
    <div
      id={ERROR_BANNER_ID}
      role="alert"
      tabIndex={-1}
      className="rounded-lg border border-danger/30 bg-danger-bg p-3 text-sm text-danger"
    >
      {error}
    </div>
  );
}

/** Approved mode only: a phone-registered Student's PEN and Grade 10 Roll no. */
export function IdentifierBackfillSection({ form }: { form: EditStudentForm }) {
  const { student, formData, approvedPhoneBackfill } = form;
  if (!approvedPhoneBackfill) return null;
  const isCbse = formData.g10_board === CBSE_BOARD;
  return (
    <FormSection>
      <h3 className={sectionHeadingClassName}>Post-approval identifier backfill</h3>
      <p className="mb-4 text-xs text-text-muted">
        PEN and Grade 10 Roll no can each be filled once; once saved, they are locked.
      </p>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div>
          <FieldLabel name="pen_number" label="PEN" />
          <input
            type="text"
            id={editFieldInputId("pen_number")}
            name="pen_number"
            inputMode="numeric"
            maxLength={11}
            value={formData.pen_number}
            disabled={Boolean(student.pen_number)}
            onChange={form.handleChange}
            className={inputClassName}
          />
          <FieldError form={form} name="pen_number" />
        </div>
        <div>
          <FieldLabel name="g10_roll_no" label="Grade 10 Roll no" />
          <input
            type="text"
            id={editFieldInputId("g10_roll_no")}
            name="g10_roll_no"
            inputMode={isCbse ? "numeric" : "text"}
            maxLength={isCbse ? 8 : 10}
            value={formData.g10_roll_no}
            disabled={Boolean(student.g10_roll_no)}
            onChange={form.handleChange}
            className={inputClassName}
          />
          <FieldError form={form} name="g10_roll_no" />
        </div>
      </div>
    </FormSection>
  );
}

function LockedField({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div>
      <label className={labelClassName}>{label}</label>
      <input type="text" value={value || "—"} disabled className={inputClassName} />
    </div>
  );
}

export function LockedIdentitySection({ form }: { form: EditStudentForm }) {
  const { student, approvedPhoneBackfill } = form;
  return (
    <FormSection>
      <h3 className={sectionHeadingClassName}>Locked Identity</h3>
      <p className="mb-4 text-xs text-text-muted">
        These are fixed identifiers and can&apos;t be edited here. Ask the program
        team if one is wrong.
      </p>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
        <LockedField label="Student ID" value={student.student_id} />
        {!approvedPhoneBackfill && <LockedField label="PEN" value={student.pen_number} />}
        <LockedField label="APAAR ID" value={student.apaar_id} />
        {!approvedPhoneBackfill && (
          <LockedField label="Grade 10 Roll no" value={student.g10_roll_no} />
        )}
        <LockedField label="Program" value={student.program_name} />
      </div>
    </FormSection>
  );
}

export function LastUpdated({ updatedAt }: { updatedAt: string | null }) {
  if (!updatedAt) return null;
  return (
    <p className="text-right text-xs text-text-muted">
      Last updated: {new Date(updatedAt).toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })}
    </p>
  );
}

export function SaveCancelFooter({
  loading,
  onClose,
}: {
  loading: boolean;
  onClose: () => void;
}) {
  return (
    <div className="flex justify-end gap-3 border-t border-border px-6 py-4">
      <Button type="button" variant="secondary" onClick={onClose}>
        Cancel
      </Button>
      <Button type="submit" disabled={loading}>
        {loading ? "Saving..." : "Save Changes"}
      </Button>
    </div>
  );
}
