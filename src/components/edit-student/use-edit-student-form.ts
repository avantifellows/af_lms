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
  STUDENT_DOB_MAX,
  STUDENT_DOB_MIN,
} from "@/lib/student-addition-fields";
import {
  ACTIVE_REGISTRATION_MODE,
  APPROVED_REGISTRATION_MODE,
  type RegistrationMode,
} from "@/lib/registration-mode";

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

function initialFormData(student: Student) {
  const legacyCategory = legacyPwdCategory(student.category);
  return {
    first_name: fullName(student),
    phone: textValue(student.phone),
    gender: editGender(student.gender),
    date_of_birth: formatDateForInput(student.date_of_birth),
    category: legacyCategory.category,
    physically_handicapped: Boolean(student.physically_handicapped ?? legacyCategory.pwd),
    stream: textValue(student.stream),
    board_stream: textValue(student.board_stream),
    father_name: textValue(student.father_name),
    annual_family_income: textValue(student.annual_family_income),
    g10_board: g10BoardChoice(student.g10_board),
    pen_number: textValue(student.pen_number),
    g10_roll_no: textValue(student.g10_roll_no),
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

// What each field accepts as it is typed, so a stray space or a +91 never
// reaches Save. The rules match what the server would refuse anyway.
function normalizeTypedValue(name: string, value: string, g10Board: string): string {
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
  if (NAME_FIELDS.has(name)) return parentNameCharactersOnly(value);
  return value;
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
 * Edit Student's values, validation and Save Changes, shared by the
 * physical-centre form and the JNV NVS one (#645). Each form decides which
 * fields it shows; a field it leaves out never changes, so it is never sent.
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
      (firstFieldError && document.getElementById(`edit-student-${firstFieldError}`)) ||
      document.getElementById(ERROR_BANNER_ID);
    target?.scrollIntoView?.({ block: "center" });
    target?.focus?.();
  }, [error, fieldErrors]);

  // fallow-ignore-next-line complexity
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    focusErrorAfterSubmitRef.current = true;
    setError("");
    setFieldErrors({});
    setLoading(true);

    if (!student.student_pk_id) {
      setError("Cannot update student: missing student record ID");
      setLoading(false);
      return;
    }

    const changed = Object.fromEntries(
      Object.entries(formData).filter(([field, value]) =>
        value !== initialData[field as keyof typeof initialData]
      ),
    );

    if (Object.keys(changed).length === 0) {
      setError("No changes to save");
      setLoading(false);
      return;
    }

    if ("first_name" in changed && formData.first_name.includes(".")) {
      setFieldErrors({ first_name: "Student Name should not contain '.'" });
      setLoading(false);
      return;
    }

    if (
      "phone" in changed &&
      !isValidRegistrationPhone(
        formData.phone,
        isPhoneRegistrationStudent ? "phone" : "approved",
      )
    ) {
      setError(
        isPhoneRegistrationStudent
          ? "Parents Phone Number must be exactly 10 digits and start with 6-9"
          : "Parents Phone Number must be exactly 10 digits and cannot start with zero",
      );
      setLoading(false);
      return;
    }

    if (
      "date_of_birth" in changed &&
      (formData.date_of_birth < STUDENT_DOB_MIN || formData.date_of_birth > STUDENT_DOB_MAX)
    ) {
      setFieldErrors({ date_of_birth: "Date of Birth must be between 2000 and 2015" });
      setLoading(false);
      return;
    }

    if (approvedPhoneBackfill) {
      if ("pen_number" in changed && student.pen_number) {
        setFieldErrors({ pen_number: "PEN can only be filled once and is already set" });
        setLoading(false);
        return;
      }
      if ("g10_roll_no" in changed && student.g10_roll_no) {
        setFieldErrors({
          g10_roll_no: "Grade 10 Roll no can only be filled once and is already set",
        });
        setLoading(false);
        return;
      }
      const backfillSubmitted =
        "pen_number" in changed ||
        "g10_roll_no" in changed ||
        "annual_family_income" in changed;
      const hasIdentifier =
        Boolean(student.pen_number?.trim() || student.g10_roll_no?.trim()) ||
        Boolean(formData.pen_number.trim() || formData.g10_roll_no.trim());
      if (backfillSubmitted && !hasIdentifier) {
        setFieldErrors({
          pen_number: "PEN or Grade 10 Roll no is required for phone-cohort backfill",
          g10_roll_no: "PEN or Grade 10 Roll no is required for phone-cohort backfill",
        });
        setLoading(false);
        return;
      }
    }

    if ("grade" in changed && !["11", "12"].includes(formData.grade)) {
      setFieldErrors({ grade: "Grade must be 11 or 12" });
      setLoading(false);
      return;
    }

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

    try {
      const response = await fetch(`/api/student/${student.student_pk_id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        setFieldErrors(data.field_errors ?? {});
        throw new Error(data.error || "Failed to update student");
      }

      onSave();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setLoading(false);
    }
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

export type EditStudentForm = ReturnType<typeof useEditStudentForm>;
export type EditStudentFieldName = keyof EditStudentForm["formData"];
