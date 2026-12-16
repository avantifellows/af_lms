"use client";

import { useEffect, useMemo, useRef, useState, type InputHTMLAttributes } from "react";
import { X } from "lucide-react";

import { Button, FormSection, Input, Modal, Select, baseInputClasses } from "@/components/ui";
import { activeBoardCodes, type G10Board } from "@/lib/g10-boards";
import {
  ANNUAL_FAMILY_INCOME_OPTIONS,
  BOARD_STREAM_OPTIONS,
  CATEGORY_OPTIONS,
  CBSE_BOARD,
  G10_ROLL_MAX_LENGTH,
  G10_ROLL_MIN_LENGTH,
  STUDENT_ADDITION_GENDER_OPTIONS,
  STREAM_OPTIONS,
  STUDENT_DOB_MAX,
  STUDENT_DOB_MIN,
  digitsOnly,
  formatStudentAdditionExistingMatch,
  lettersAndSpacesOnly,
  rollCharactersOnly,
  typedGrade10Percentage,
  validateStudentAdditionInput,
} from "@/lib/student-addition-fields";
import { deriveLmsEnrollmentPeriod } from "@/lib/lms-enrollment-date";
import {
  ACTIVE_REGISTRATION_MODE,
  PHONE_REGISTRATION_MODE,
  type RegistrationMode,
} from "@/lib/registration-mode";
import { G10BoardCombobox } from "./G10BoardCombobox";

interface AddStudentModalProps {
  open: boolean;
  schoolUdise: string;
  schoolCode: string;
  /** The G10 Board list to pick from. */
  g10Boards?: G10Board[];
  onClose: () => void;
  onCreated: (studentId: string | null, penNumber: string | null) => void;
  registrationMode?: RegistrationMode;
}

// Every field of the form and its label, in form order. Not the Bulk Upload
// columns: Add Student also asks for both Grade 10 % and, in Phone Registration
// Mode, for Annual Family Income (#645).
const FIELD_LABELS = {
  student_name: "Student Name",
  date_of_birth: "Date of Birth",
  grade: "Grade",
  gender: "Gender",
  physically_handicapped: "CWSN",
  category: "Category",
  pen_number: "PEN",
  g10_board: "G10 board",
  percentage_in_grade_10_math: "Grade 10 % in Maths",
  percentage_in_grade_10_science: "Grade 10 % in Science",
  g10_roll_no: "Grade 10 Roll no",
  board_stream: "Board Stream",
  stream: "Primary Exam preparing for",
  father_name: "Father Name",
  phone: "Parents Phone Number",
  annual_family_income: "Yearly / Annual Family Income",
} as const;

type FieldName = keyof typeof FIELD_LABELS;
type FormValues = Record<FieldName, string>;

const FIELD_NAMES = Object.keys(FIELD_LABELS) as FieldName[];
const initialForm = Object.fromEntries(FIELD_NAMES.map((name) => [name, ""])) as FormValues;

const labelClassName = "block text-sm font-medium text-text-secondary";

/** What is sent: Phone Registration Mode refuses PEN and Grade 10 Roll no, even blank. */
function fieldsForRegistrationMode(
  form: FormValues,
  registrationMode: RegistrationMode,
): Partial<FormValues> {
  const fields: Partial<FormValues> = { ...form };
  if (registrationMode === PHONE_REGISTRATION_MODE) {
    delete fields.pen_number;
    delete fields.g10_roll_no;
  }
  return fields;
}

const NAMED_FIELDS = 3;

/** Why the Student cannot be added yet: the first fields at fault, then how many more. */
function StillNeeded({ labels }: { labels: string[] }) {
  if (labels.length === 0) return null;
  const more = labels.length - NAMED_FIELDS;
  return (
    <p className="w-full text-xs text-text-muted sm:mr-auto sm:w-auto">
      {`Fill in or correct: ${labels.slice(0, NAMED_FIELDS).join(", ")}${more > 0 ? ` and ${more} more` : ""}`}
    </p>
  );
}

// fallow-ignore-next-line complexity
export default function AddStudentModal({
  open,
  schoolUdise,
  schoolCode,
  g10Boards = [],
  onClose,
  onCreated,
  registrationMode = ACTIVE_REGISTRATION_MODE,
}: AddStudentModalProps) {
  const phoneMode = registrationMode === PHONE_REGISTRATION_MODE;
  const [form, setForm] = useState(initialForm);
  const [touched, setTouched] = useState<Partial<Record<FieldName, boolean>>>({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [serviceFieldErrors, setServiceFieldErrors] = useState<Record<string, string>>({});
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const submittedFields = useMemo(
    () => fieldsForRegistrationMode(form, registrationMode),
    [form, registrationMode],
  );

  const validation = useMemo(
    () => validateStudentAdditionInput(submittedFields, {
      academicYear: deriveLmsEnrollmentPeriod().academic_year,
      mode: registrationMode,
      addStudent: { activeG10BoardCodes: activeBoardCodes(g10Boards) },
    }),
    [submittedFields, registrationMode, g10Boards],
  );
  const canSubmit = validation.ok && !submitting;
  const fieldsAtFault = [
    ...FIELD_NAMES.filter((name) => validation.fieldErrors[name]).map((name) => FIELD_LABELS[name]),
    // The one check that is about two fields at once.
    ...(validation.rowErrors.length > 0 ? ["PEN or Grade 10 Roll no"] : []),
  ];

  useEffect(() => {
    if (!open) {
      setForm(initialForm);
      setTouched({});
      setError(null);
      setServiceFieldErrors({});
      setSubmitting(false);
    }
  }, [open]);

  useEffect(() => {
    if (error) scrollContainerRef.current?.scrollTo?.({ top: 0, behavior: "smooth" });
  }, [error]);

  const setField = (name: FieldName, value: string) => {
    setForm((prev) => {
      const next = { ...prev, [name]: value };
      // Keep the complete digit sequence so validation can reject leading-zero
      // and overlength phone numbers instead of turning them into another
      // valid-looking number.
      if (name === "phone") next.phone = digitsOnly(value);
      if (name === "pen_number") next.pen_number = digitsOnly(value).slice(0, 11);
      if (name === "percentage_in_grade_10_math" || name === "percentage_in_grade_10_science") {
        next[name] = typedGrade10Percentage(value);
      }
      if (name === "father_name") next.father_name = lettersAndSpacesOnly(value);
      if (name === "g10_roll_no") {
        next.g10_roll_no = prev.g10_board === CBSE_BOARD
          ? digitsOnly(value).replace(/^0+/, "").slice(0, 8)
          : rollCharactersOnly(value).slice(0, G10_ROLL_MAX_LENGTH);
      }
      return next;
    });
    setTouched((prev) => ({
      ...prev,
      [name]: true,
      ...(name === "g10_board" && value === CBSE_BOARD && form.g10_roll_no ? { g10_roll_no: true } : {}),
    }));
    setError(null);
    setServiceFieldErrors({});
  };

  const touchField = (name: FieldName) => {
    setTouched((prev) => ({ ...prev, [name]: true }));
    const normalizedName = validation.row.student_name;
    if (name === "student_name" && normalizedName && !form.student_name.includes(".")) {
      setForm((prev) => ({ ...prev, student_name: normalizedName }));
    }
  };

  const fieldError = (name: FieldName) =>
    serviceFieldErrors[name] ?? (touched[name] ? validation.fieldErrors[name] : undefined);

  const identityError = !phoneMode && (touched.pen_number || touched.g10_roll_no)
    ? validation.rowErrors[0]
    : undefined;

  const errorClassName = "border-danger focus:border-danger focus:ring-danger/20";
  const renderLabel = (label: string, required = false) => (
    <>
      {label}
      {required && (
        <span aria-hidden="true" className="text-danger">
          {" *"}
        </span>
      )}
    </>
  );
  const renderConditionalLabel = (label: string) => (
    <>
      {label}
      <span aria-hidden="true" className="text-accent">
        {" #"}
      </span>
    </>
  );

  const inputField = (
    name: FieldName,
    type = "text",
    inputMode?: "text" | "numeric" | "tel",
    required = false,
    inputProps: InputHTMLAttributes<HTMLInputElement> = {},
    conditional = false,
    helpText?: string,
  ) => {
    const label = FIELD_LABELS[name];
    const errorText = fieldError(name);
    const errorId = `${name}-error`;
    const helpId = `${name}-help`;
    return (
      <div>
        <label htmlFor={name} className={labelClassName}>
          {conditional ? renderConditionalLabel(label) : renderLabel(label, required)}
        </label>
        <Input
          id={name}
          name={name}
          aria-label={label}
          type={type}
          inputMode={inputMode}
          value={form[name]}
          onChange={(event) => setField(name, event.target.value)}
          onBlur={() => touchField(name)}
          aria-invalid={errorText ? true : undefined}
          aria-describedby={[helpText && helpId, errorText && errorId].filter(Boolean).join(" ") || undefined}
          className={errorText ? errorClassName : ""}
          {...inputProps}
        />
        {helpText && (
          <p id={helpId} className="mt-1 text-xs text-text-muted">
            {helpText}
          </p>
        )}
        {errorText && (
          <p id={errorId} className="mt-1 text-xs text-danger">
            {errorText}
          </p>
        )}
      </div>
    );
  };

  // Every choice on this form is a Required Detail. `lockedHint` says what has to
  // be answered before this one can be.
  const selectField = (name: FieldName, options: readonly string[], lockedHint?: string) => {
    const label = FIELD_LABELS[name];
    const errorText = fieldError(name);
    const errorId = `${name}-error`;
    const hintId = `${name}-hint`;
    return (
      <div>
        <label htmlFor={name} className={labelClassName}>{renderLabel(label, true)}</label>
        <Select
          id={name}
          name={name}
          aria-label={label}
          value={form[name]}
          disabled={Boolean(lockedHint)}
          onChange={(event) => setField(name, event.target.value)}
          onBlur={() => touchField(name)}
          aria-invalid={errorText ? true : undefined}
          aria-describedby={[lockedHint && hintId, errorText && errorId].filter(Boolean).join(" ") || undefined}
          className={`w-full ${errorText ? errorClassName : ""}`}
        >
          <option value="">Select...</option>
          {options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </Select>
        {lockedHint && (
          <p id={hintId} className="mt-1 text-xs text-text-muted">
            {lockedHint}
          </p>
        )}
        {errorText && (
          <p id={errorId} className="mt-1 text-xs text-danger">
            {errorText}
          </p>
        )}
      </div>
    );
  };

  const g10BoardField = () => {
    const errorText = fieldError("g10_board");
    const errorId = "g10_board-error";
    return (
      <div
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) touchField("g10_board");
        }}
      >
        <label htmlFor="g10_board" className={labelClassName}>
          {renderLabel(FIELD_LABELS.g10_board, true)}
        </label>
        <G10BoardCombobox
          id="g10_board"
          boards={g10Boards}
          value={form.g10_board}
          onPick={(code) => setField("g10_board", code)}
          aria-invalid={errorText ? true : undefined}
          aria-describedby={errorText ? errorId : undefined}
          className={`w-full min-h-[44px] ${baseInputClasses} ${errorText ? errorClassName : ""}`}
        />
        {errorText && (
          <p id={errorId} className="mt-1 text-xs text-danger">
            {errorText}
          </p>
        )}
      </div>
    );
  };

  const g10RollField = () => {
    const isCbseBoard = form.g10_board === CBSE_BOARD;
    const errorText = fieldError("g10_roll_no");
    const errorId = "g10_roll_no-error";
    const helpId = "g10_roll_no-help";
    return (
      <div>
        <label htmlFor="g10_roll_no" className={labelClassName}>
          {renderConditionalLabel(FIELD_LABELS.g10_roll_no)}
        </label>
        <Input
          id="g10_roll_no"
          name="g10_roll_no"
          aria-label={FIELD_LABELS.g10_roll_no}
          type="text"
          inputMode={isCbseBoard ? "numeric" : "text"}
          minLength={isCbseBoard ? 8 : G10_ROLL_MIN_LENGTH}
          maxLength={isCbseBoard ? 8 : G10_ROLL_MAX_LENGTH}
          disabled={!form.g10_board}
          value={form.g10_roll_no}
          onChange={(event) => setField("g10_roll_no", event.target.value)}
          onBlur={() => touchField("g10_roll_no")}
          aria-invalid={errorText ? true : undefined}
          aria-describedby={errorText ? `${helpId} ${errorId}` : helpId}
          className={errorText ? errorClassName : ""}
        />
        <p id={helpId} className="mt-1 text-xs text-text-muted">
          {isCbseBoard
            ? "CBSE: enter exactly 8 digits."
            : `Enter ${G10_ROLL_MIN_LENGTH} to ${G10_ROLL_MAX_LENGTH} characters.`}
        </p>
        {errorText && (
          <p id={errorId} className="mt-1 text-xs text-danger">
            {errorText}
          </p>
        )}
      </div>
    );
  };

  const phoneAsStudentId = form.phone.trim()
    ? `Parent phone number will be the Student ID: ${form.phone.trim()}`
    : "Parent phone number will be the Student ID.";

  // Outside Phone Registration Mode, where PEN and Grade 10 Roll no decide it.
  const identityMessage = (() => {
    if (validation.generatedStudentId) {
      return `Student ID will be ${validation.generatedStudentId}`;
    }
    if (form.pen_number.trim() && !form.g10_roll_no.trim()) {
      return "PEN-only: no Student ID will be generated.";
    }
    return "Student ID is generated as G12 passing year + Grade 10 Roll no.";
  })();

  // fallow-ignore-next-line complexity
  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!validation.ok) {
      setError([...Object.values(validation.fieldErrors), ...validation.rowErrors][0] ?? "Check the form fields");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch(`/api/school/${encodeURIComponent(schoolUdise)}/students`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(submittedFields),
      });
      const body = await response.json();
      const result = body.results?.[0];
      if (result?.status === "already_exists") {
        setError(formatStudentAdditionExistingMatch(
          result.existing_match,
          schoolCode,
          registrationMode,
          form.phone,
        ));
        return;
      }
      if (result?.status === "rejected") {
        const fieldErrors = result.field_errors ?? {};
        setServiceFieldErrors(fieldErrors);
        if (result.existing_match) {
          setError(formatStudentAdditionExistingMatch(
            result.existing_match,
            schoolCode,
            registrationMode,
            form.phone,
          ));
          return;
        }
        setError([...(result.row_errors ?? []), ...Object.values(fieldErrors)][0] || "Student was rejected");
        return;
      }
      if (!response.ok) {
        const rejected = body.results?.[0];
        const fieldErrors = body.field_errors ?? rejected?.field_errors ?? {};
        setServiceFieldErrors(fieldErrors);
        throw new Error(
          Object.values(fieldErrors)[0] as string ||
          body.row_errors?.[0] ||
          rejected?.row_errors?.[0] ||
          body.error ||
          "Failed to add student",
        );
      }

      if (result?.status === "created") {
        onCreated(
          result.generated_student_id ?? result.normalized?.student_id ?? null,
          form.pen_number.trim() || null,
        );
        onClose();
      } else {
        setError("Student was not created");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add student");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    // fallow-ignore-next-line code-duplication
    <Modal open={open} onClose={onClose} className="flex max-h-[92vh] max-w-4xl flex-col overflow-hidden p-0">
      <div className="flex items-start justify-between border-b border-border px-6 py-4">
        <div>
          <h2 className="text-xl font-semibold text-text-primary">Add Student</h2>
        </div>
        <Button type="button" variant="icon" onClick={onClose} aria-label="Close add student">
          <X className="h-5 w-5" aria-hidden="true" />
        </Button>
      </div>

      <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
        <div ref={scrollContainerRef} className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {error && (
            <div className="rounded-lg border border-danger/30 bg-danger-bg p-3 text-sm text-danger">
              {error}
            </div>
          )}

          <FormSection>
            <h3 className="text-sm font-semibold text-text-primary">Student Details</h3>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {inputField("student_name", "text", "text", true)}
              {inputField("date_of_birth", "date", undefined, true, {
                min: STUDENT_DOB_MIN,
                max: STUDENT_DOB_MAX,
              })}
              {selectField("grade", ["11", "12"])}
              {selectField("gender", STUDENT_ADDITION_GENDER_OPTIONS)}
              {selectField("physically_handicapped", ["Yes", "No"])}
              {selectField(
                "category",
                CATEGORY_OPTIONS,
                form.physically_handicapped ? undefined : "Answer CWSN first.",
              )}
              {!phoneMode && inputField("pen_number", "text", "numeric", false, { maxLength: 11 }, true)}
            </div>
          </FormSection>

          <FormSection>
            <h3 className="text-sm font-semibold text-text-primary">Grade 10 Info</h3>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="md:col-span-full">{g10BoardField()}</div>
              {inputField("percentage_in_grade_10_math", "text", "numeric", true)}
              {inputField("percentage_in_grade_10_science", "text", "numeric", true)}
              {!phoneMode && g10RollField()}
              {!phoneMode && (
                <div className="rounded-md border border-accent/30 bg-accent/10 px-3 py-2 text-sm font-medium text-text-primary">
                  {identityMessage}
                </div>
              )}
            </div>
            {identityError && (
              <p className="text-xs text-danger">
                {identityError}
              </p>
            )}
          </FormSection>

          <FormSection>
            <h3 className="text-sm font-semibold text-text-primary">Stream</h3>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {selectField("board_stream", BOARD_STREAM_OPTIONS)}
              {selectField("stream", STREAM_OPTIONS)}
            </div>
          </FormSection>

          <FormSection>
            <h3 className="text-sm font-semibold text-text-primary">Family Details</h3>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {inputField("father_name")}
              {inputField("phone", "text", "tel", true, {}, false, phoneMode ? phoneAsStudentId : undefined)}
              {selectField("annual_family_income", ANNUAL_FAMILY_INCOME_OPTIONS)}
            </div>
          </FormSection>

          <p className="text-xs text-text-muted">
            <span className="text-danger">*</span> Mandatory fields.
            {!phoneMode && (
              <>{" "}<span className="text-accent">#</span> Either PEN or Grade 10 Roll no is compulsory.</>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border px-6 py-4">
          <StillNeeded labels={fieldsAtFault} />
          <Button type="button" variant="secondary" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" disabled={!canSubmit}>
            {submitting ? "Adding..." : "Add Student"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
