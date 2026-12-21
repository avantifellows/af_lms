"use client";

import { useEffect, useRef, useState } from "react";
import type { Student } from "@/components/StudentTable";
import {
  CBSE_BOARD,
  digitsOnly,
  g10BoardChoice,
  isValidRegistrationPhone,
  parentNameCharactersOnly,
  rollCharactersOnly,
  typedGrade10Percentage,
  STUDENT_DOB_MAX,
  STUDENT_DOB_MIN,
} from "@/lib/student-addition-fields";
import {
  ACTIVE_REGISTRATION_MODE,
  APPROVED_REGISTRATION_MODE,
  type RegistrationMode,
} from "@/lib/registration-mode";
import {
  GRADE_10_PERCENTAGE_ERROR,
  GRADE_10_PERCENTAGE_FIELDS,
  grade10Percentage,
} from "@/lib/required-details";

function formatDateForInput(dateString: string | null): string {
  if (!dateString) return "";
  try {
    const date = new Date(dateString);
    if (Number.isNaN(date.getTime())) return "";
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      })
        .formatToParts(date)
        .map(({ type, value }) => [type, value]),
    );
    const { year, month, day } = parts;
    return `${year}-${month}-${day}`;
  } catch {
    return "";
  }
}

function legacyPwdCategory(category: string | null) {
  if (!category?.startsWith("PWD-")) return { category: category || "", pwd: false };
  const value = category.replace("PWD-", "");
  return {
    category: value === "General" || value === "Gen" ? "Gen" : value === "EWS" ? "Gen-EWS" : value,
    pwd: true,
  };
}

export function fullName(student: Student) {
  return [student.first_name, student.last_name].filter(Boolean).join(" ").trim();
}

function textValue(value: string | null | undefined) {
  return value || "";
}

function editGender(gender: string | null) {
  return gender === "Others" ? "Other" : textValue(gender);
}

/** The form's values for a Student as stored. */
export function initialFormData(student: Student) {
  const legacyCategory = legacyPwdCategory(student.category);
  return {
    first_name: fullName(student),
    phone: textValue(student.phone),
    gender: editGender(student.gender),
    date_of_birth: formatDateForInput(student.date_of_birth),
    category: legacyCategory.category,
    // Null, for "not answered", is only ever set by the JNV NVS form.
    physically_handicapped: Boolean(
      student.physically_handicapped ?? legacyCategory.pwd,
    ) as boolean | null,
    stream: textValue(student.stream),
    board_stream: textValue(student.board_stream),
    father_name: textValue(student.father_name),
    annual_family_income: textValue(student.annual_family_income),
    g10_board: g10BoardChoice(student.g10_board),
    pen_number: textValue(student.pen_number),
    g10_roll_no: textValue(student.g10_roll_no),
    // Edited on the JNV NVS form only. A stored value that is not a whole number
    // from 0 to 100 counts as missing, so it shows as empty.
    percentage_in_grade_10_math: grade10Percentage(student.percentage_in_grade_10_math) ?? "",
    percentage_in_grade_10_science: grade10Percentage(student.percentage_in_grade_10_science) ?? "",
    grade: textValue(student.grade?.toString()),
    tshirt_size: textValue(student.tshirt_size),
    track_pant_size: textValue(student.track_pant_size),
    email: textValue(student.email),
    whatsapp_phone: textValue(student.whatsapp_phone),
    address: textValue(student.address),
    city: textValue(student.city),
    district: textValue(student.district),
    state: textValue(student.state),
    pincode: textValue(student.pincode),
    father_phone: textValue(student.father_phone),
    father_profession: textValue(student.father_profession),
    father_education_level: textValue(student.father_education_level),
    mother_name: textValue(student.mother_name),
    mother_phone: textValue(student.mother_phone),
    mother_profession: textValue(student.mother_profession),
    mother_education_level: textValue(student.mother_education_level),
    guardian_name: textValue(student.guardian_name),
    guardian_relation: textValue(student.guardian_relation),
    guardian_phone: textValue(student.guardian_phone),
    guardian_profession: textValue(student.guardian_profession),
    guardian_education_level: textValue(student.guardian_education_level),
    monthly_family_income: textValue(student.monthly_family_income),
  };
}

export type EditStudentFormData = ReturnType<typeof initialFormData>;
export type EditStudentFieldName = keyof EditStudentFormData;

// Typed the same way as the Student's own phone and Father Name, which have
// filtered as you type since before these fields existed.
const CONTACT_PHONE_FIELDS = new Set([
  "whatsapp_phone",
  "father_phone",
  "mother_phone",
  "guardian_phone",
]);
// Any script and the dots, apostrophes and hyphens real names carry, so
// editing a stored "सीता" or "K. Geetha" never strips it.
const NAME_FIELDS = new Set(["father_name", "mother_name", "guardian_name"]);
const PERCENTAGE_FIELDS: ReadonlySet<string> = new Set(GRADE_10_PERCENTAGE_FIELDS);

// What each field accepts as it is typed, so a stray space or a +91 never
// reaches Save. The rules match what the server would refuse anyway.
export function normalizeTypedValue(name: string, value: string, g10Board: string): string {
  // The Student's own phone keeps its whole digit sequence, so validation can
  // reject a leading-zero or overlong number instead of silently turning it
  // into a different one.
  if (name === "phone") return digitsOnly(value);
  if (name === "pen_number") return digitsOnly(value).slice(0, 11);
  if (name === "g10_roll_no") {
    return g10Board === CBSE_BOARD
      ? digitsOnly(value).replace(/^0+/, "").slice(0, 8)
      : rollCharactersOnly(value).slice(0, 10);
  }
  // Same reasoning as the Student's own phone: keep every digit typed. A
  // pasted "+91 98765 43210" is twelve digits, and truncating it to ten would
  // save a different, perfectly valid-looking number instead of failing.
  if (CONTACT_PHONE_FIELDS.has(name)) return digitsOnly(value);
  if (name === "pincode") return digitsOnly(value);
  if (PERCENTAGE_FIELDS.has(name)) return typedGrade10Percentage(value);
  if (NAME_FIELDS.has(name)) return parentNameCharactersOnly(value);
  return value;
}

interface EditCheckContext {
  student: Student;
  isPhoneRegistrationStudent: boolean;
  approvedPhoneBackfill: boolean;
}

/**
 * The first thing wrong with a set of changes, as field → error, or null when
 * they can be sent. `formData` is the whole form with those changes in it.
 */
// fallow-ignore-next-line complexity
export function findEditProblem(
  changed: Partial<EditStudentFormData>,
  formData: EditStudentFormData,
  { student, isPhoneRegistrationStudent, approvedPhoneBackfill }: EditCheckContext,
): Record<string, string> | null {
  if ("first_name" in changed && formData.first_name.includes(".")) {
    return { first_name: "Student Name should not contain '.'" };
  }

  if (
    "phone" in changed &&
    !isValidRegistrationPhone(
      formData.phone,
      isPhoneRegistrationStudent ? "phone" : "approved",
    )
  ) {
    return {
      phone: isPhoneRegistrationStudent
        ? "Parents Phone Number must be exactly 10 digits and start with 6-9"
        : "Parents Phone Number must be exactly 10 digits and cannot start with zero",
    };
  }

  if (
    "date_of_birth" in changed &&
    (formData.date_of_birth < STUDENT_DOB_MIN || formData.date_of_birth > STUDENT_DOB_MAX)
  ) {
    return { date_of_birth: "Date of Birth must be between 2000 and 2015" };
  }

  if (approvedPhoneBackfill) {
    if ("pen_number" in changed && student.pen_number) {
      return { pen_number: "PEN can only be filled once and is already set" };
    }
    if ("g10_roll_no" in changed && student.g10_roll_no) {
      return { g10_roll_no: "Grade 10 Roll no can only be filled once and is already set" };
    }
    const backfillSubmitted =
      "pen_number" in changed ||
      "g10_roll_no" in changed ||
      "annual_family_income" in changed;
    const hasIdentifier =
      hasStoredIdentifier(student) ||
      Boolean(formData.pen_number.trim() || formData.g10_roll_no.trim());
    if (backfillSubmitted && !hasIdentifier) {
      return {
        pen_number: "PEN or Grade 10 Roll no is required for phone-cohort backfill",
        g10_roll_no: "PEN or Grade 10 Roll no is required for phone-cohort backfill",
      };
    }
  }

  for (const field of GRADE_10_PERCENTAGE_FIELDS) {
    if (field in changed && grade10Percentage(formData[field]) === null) {
      return { [field]: GRADE_10_PERCENTAGE_ERROR };
    }
  }

  if ("grade" in changed && !["11", "12"].includes(formData.grade)) {
    return { grade: "Grade must be 11 or 12" };
  }
  return null;
}

export function hasStoredIdentifier(student: Student) {
  return Boolean(student.pen_number?.trim() || student.g10_roll_no?.trim());
}

/** The PATCH body for a set of changes: only what changed, plus the Program. */
export function studentEditPayload(
  changed: Partial<EditStudentFormData>,
  formData: EditStudentFormData,
  programId: number | null,
): Record<string, unknown> {
  const payload: Record<string, unknown> = { ...changed };
  if ("first_name" in changed) payload.last_name = "";
  if ("grade" in changed) payload.grade = formData.grade ? Number(formData.grade) : undefined;
  if ("category" in changed || "physically_handicapped" in changed) {
    payload.category = formData.category;
    payload.physically_handicapped = formData.physically_handicapped;
  }
  // The program the student is being edited under — the roster's selected
  // program, the same one the Edit button was gated on. The API authorizes
  // the edit against it and passes it to the DB service for enrollment
  // context. Never send student.program_id here: for mixed-program students
  // it is the roster's tiebreak pick and may differ from the acting program.
  if (programId != null) payload.program_id = Number(programId);
  return payload;
}

const NO_RECORD_ID_ERROR = "Cannot update student: missing student record ID";

export type StudentEditResult =
  | { ok: true }
  | {
      ok: false;
      error: string;
      fieldErrors: Record<string, string>;
      /** Set when the request got no answer; `error` is then the browser's wording. */
      unanswered?: true;
    };

/** Sends one edit. Never rejects: a network failure is a refusal like any other. */
export async function patchStudent(
  studentPkId: string | null,
  payload: Record<string, unknown>,
): Promise<StudentEditResult> {
  if (!studentPkId) return { ok: false, error: NO_RECORD_ID_ERROR, fieldErrors: {} };
  try {
    const response = await fetch(`/api/student/${studentPkId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (response.ok) return { ok: true };
    const data = await response.json().catch(() => ({}));
    return {
      ok: false,
      error: data.error || "Failed to update student",
      fieldErrors: data.field_errors ?? {},
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "An error occurred",
      fieldErrors: {},
      unanswered: true,
    };
  }
}

export function editFieldInputId(name: string) {
  return `edit-student-${name}`;
}

export const ERROR_BANNER_ID = "edit-student-error-banner";

export interface EditStudentFormOptions {
  student: Student;
  onClose: () => void;
  onSave: () => void;
  /**
   * The program the roster is scoped to — the same program the per-row Edit
   * gate authorized. Must NOT fall back to student.program_id: for
   * mixed-program students that is the roster's tiebreak pick and can differ
   * from the program the user is acting under.
   */
  programId?: number | null;
  /** Server-inferred Phone Registration Mode cohort membership. */
  isPhoneRegistrationStudent?: boolean;
  /** Code-controlled mode, injectable in tests while defaulting to the active mode. */
  registrationMode?: RegistrationMode;
}

/**
 * What the shared fields need from a form: the physical-centre one below, or
 * the JNV NVS one in `use-nvs-edit-student-form.ts` (#645).
 */
export interface EditStudentForm {
  student: Student;
  formData: EditStudentFormData;
  fieldErrors: Record<string, string>;
  approvedPhoneBackfill: boolean;
  isPhoneRegistrationStudent: boolean;
  handleChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => void;
  /** Set by the NVS form, which saves a typed detail when its field is left. */
  handleBlur?: (e: React.FocusEvent<HTMLInputElement>) => void;
}

/**
 * The physical-centre form's values and its Save Changes: every change is held
 * until then and sent as one request.
 */
export function useEditStudentForm({
  student,
  onClose,
  onSave,
  programId = null,
  isPhoneRegistrationStudent = false,
  registrationMode = ACTIVE_REGISTRATION_MODE,
}: EditStudentFormOptions) {
  const initialData = initialFormData(student);
  const approvedPhoneBackfill =
    isPhoneRegistrationStudent && registrationMode === APPROVED_REGISTRATION_MODE;
  const [formData, setFormData] = useState(initialData);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Set by Save and spent on the first error it produces. Without it, typing
  // in another field after a failed save (which clears the banner) re-ran
  // this and pulled focus back to the field that failed.
  const focusErrorAfterSubmitRef = useRef(false);
  // Save sits in a fixed footer while the errors sit in the scrolling body, so
  // on a form this long a failed save would otherwise leave the reason
  // thousands of pixels out of view and look like Save doing nothing.
  useEffect(() => {
    if (!focusErrorAfterSubmitRef.current) return;
    const [firstFieldError] = Object.keys(fieldErrors);
    if (!firstFieldError && !error) return;
    focusErrorAfterSubmitRef.current = false;
    // A field the form doesn't render (or a locked one the server named) has
    // no input to land on, so the banner speaks for it instead.
    const target =
      (firstFieldError && document.getElementById(editFieldInputId(firstFieldError))) ||
      document.getElementById(ERROR_BANNER_ID);
    target?.scrollIntoView?.({ block: "center" });
    target?.focus?.();
  }, [error, fieldErrors]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    focusErrorAfterSubmitRef.current = true;
    setError("");
    setFieldErrors({});

    if (!student.student_pk_id) {
      setError(NO_RECORD_ID_ERROR);
      return;
    }

    const changed: Partial<EditStudentFormData> = Object.fromEntries(
      Object.entries(formData).filter(([field, value]) =>
        value !== initialData[field as EditStudentFieldName]
      ),
    );

    if (Object.keys(changed).length === 0) {
      setError("No changes to save");
      return;
    }

    const problem = findEditProblem(changed, formData, {
      student,
      isPhoneRegistrationStudent,
      approvedPhoneBackfill,
    });
    if (problem?.phone) {
      setError(problem.phone);
      return;
    }
    if (problem) {
      setFieldErrors(problem);
      return;
    }

    setLoading(true);
    const result = await patchStudent(
      student.student_pk_id,
      studentEditPayload(changed, formData, programId),
    );
    setLoading(false);
    if (!result.ok) {
      setFieldErrors(result.fieldErrors);
      setError(result.error);
      return;
    }
    onSave();
    onClose();
  };

  const handleChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ) => {
    const { name, value, type } = e.target;
    if (type === "checkbox") {
      setFormData((prev) => ({
        ...prev,
        [name]: (e.target as HTMLInputElement).checked,
      }));
      return;
    }
    setFormData((prev) => ({
      ...prev,
      [name]: normalizeTypedValue(name, value, formData.g10_board),
    }));
    setError("");
    setFieldErrors((prev) => {
      if (!prev[name]) return prev;
      const next = { ...prev };
      delete next[name];
      return next;
    });
  };

  return {
    student,
    formData,
    fieldErrors,
    error,
    loading,
    approvedPhoneBackfill,
    isPhoneRegistrationStudent,
    handleChange,
    handleSubmit,
  };
}
