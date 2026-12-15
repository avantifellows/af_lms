"use client";

import { FormSection } from "@/components/ui";
import type { Grade, Student } from "@/components/StudentTable";
import { missingRequiredDetails, requiredDetailsApply } from "@/lib/required-details";
import {
  ANNUAL_FAMILY_INCOME_OPTIONS,
  BOARD_STREAM_OPTIONS,
  CATEGORY_OPTIONS,
  G10_BOARD_OPTIONS,
  STUDENT_ADDITION_GENDER_OPTIONS,
} from "@/lib/student-addition-fields";
import {
  CwsnCheckbox,
  DateOfBirthField,
  FormErrorBanner,
  gradeOptions,
  IdentifierBackfillSection,
  LastUpdated,
  LockedIdentitySection,
  SaveCancelFooter,
  sectionHeadingClassName,
  SelectField,
  PRIMARY_EXAM_OPTIONS,
  TextField,
} from "./EditStudentFields";
import {
  useEditStudentForm,
  type EditStudentFieldName,
  type EditStudentFormOptions,
} from "./use-edit-student-form";

// Schools fill these in on phones, so there every field is 44px tall, the style
// guide's minimum. Set here, not on the shared fields: the centre form's stay.
const tappableOnPhone =
  "max-sm:[&_select]:min-h-[44px] max-sm:[&_input:not([type=checkbox])]:min-h-[44px]";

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

/**
 * Edit Student under the JNV NVS Program (#645). Uniform sizes, documents, exam
 * registrations and contact and household details are collected for physical
 * centres only (#431, #433, #434), so this is the whole form: no tab strip.
 */
export function NvsEditStudentForm({
  grades,
  ...options
}: EditStudentFormOptions & { grades: Grade[] }) {
  const { student, onClose } = options;
  const form = useEditStudentForm(options);
  // Read from the saved Student, not from what is being typed: the banner and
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
      className={`flex min-h-0 flex-1 flex-col ${tappableOnPhone}`}
    >
      <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
        <RequiredDetailsBanner student={student} />
        <FormErrorBanner form={form} />

        <FormSection>
          <h3 className={sectionHeadingClassName}>Student Details</h3>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <TextField {...field("first_name")} label="Student Name" />
            <DateOfBirthField form={form} missing={missingKeys.has("date_of_birth")} />
            <SelectField
              {...field("gender")}
              label="Gender"
              options={STUDENT_ADDITION_GENDER_OPTIONS}
            />
            <CwsnCheckbox form={form} missing={missingKeys.has("physically_handicapped")} />
            <SelectField {...field("category")} label="Category" options={CATEGORY_OPTIONS} />
            <TextField {...field("phone")} label="Parents Phone Number" inputMode="tel" />
            <TextField {...field("father_name")} label="Father Name" />
            {/* Asked of every NVS Student, phone-registered ones included: HQ
                approved it on its own, ahead of PEN and Grade 10 Roll no. */}
            <SelectField
              {...field("annual_family_income")}
              label="Yearly / Annual Family Income"
              options={ANNUAL_FAMILY_INCOME_OPTIONS}
            />
          </div>
        </FormSection>

        <FormSection>
          <h3 className={sectionHeadingClassName}>Academic</h3>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <SelectField {...field("grade")} label="Grade" options={gradeOptions(grades)} />
            <SelectField
              {...field("stream")}
              label="Primary Exam preparing for"
              options={PRIMARY_EXAM_OPTIONS}
            />
            <SelectField
              {...field("board_stream")}
              label="Board Stream"
              options={BOARD_STREAM_OPTIONS}
            />
            <div className="md:col-span-full">
              <SelectField
                {...field("g10_board")}
                label="G10 board"
                options={G10_BOARD_OPTIONS}
              />
            </div>
          </div>
        </FormSection>

        <IdentifierBackfillSection form={form} />
        <LockedIdentitySection form={form} />
        <LastUpdated updatedAt={student.updated_at} />
      </div>

      <SaveCancelFooter form={form} onClose={onClose} />
    </form>
  );
}
