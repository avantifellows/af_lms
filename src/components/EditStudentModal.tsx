"use client";

import { useRef, useState } from "react";
import { type Grade } from "./StudentTable";
import { Modal, Button, FormSection } from "@/components/ui";
import { UploadDocumentForm } from "@/components/documents/UploadDocumentForm";
import { DocumentsList } from "@/components/documents/DocumentsList";
import { ExamsTab } from "@/components/exams/ExamsTab";
import {
  ANNUAL_FAMILY_INCOME_OPTIONS,
  BOARD_STREAM_OPTIONS,
  EDUCATION_LEVEL_OPTIONS,
  MONTHLY_FAMILY_INCOME_OPTIONS,
  CATEGORY_OPTIONS,
  G10_BOARD_OPTIONS,
  STUDENT_ADDITION_GENDER_OPTIONS,
} from "@/lib/student-addition-fields";
import type { G10Board } from "@/lib/g10-boards";
import { ACTIVE_REGISTRATION_MODE, PHONE_REGISTRATION_MODE } from "@/lib/registration-mode";
import { trackPantSizeOptions, tshirtSizeOptions } from "@/lib/uniform-sizes";
import { PMU_PROGRAM_ID } from "@/lib/constants";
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
  type SelectOptions,
} from "./edit-student/EditStudentFields";
import { NvsEditStudentForm, type NvsEditStudentFormHandle } from "./edit-student/NvsEditStudentForm";
import {
  fullName,
  useEditStudentForm,
  type EditStudentFieldName,
  type EditStudentFormOptions,
} from "./edit-student/use-edit-student-form";

export interface Batch {
  id: number;
  name: string;
  batch_id: string;
  program_id: number;
  group_id: string;
  metadata: { stream?: string; grade?: number } | null;
}

interface EditStudentModalProps extends EditStudentFormOptions {
  isOpen: boolean;
  grades: Grade[];
  /** The G10 Board list, for JNV NVS; physical centres offer CBSE / Others. */
  g10Boards?: G10Board[];
  batches?: Batch[];
  nvsStreams?: string[];
}

/**
 * Edit Student: one modal shell around two forms. JNV NVS has its own (#645);
 * every other program gets the physical-centre one, with its Documents and
 * Exams tabs.
 */
export default function EditStudentModal({
  student,
  isOpen,
  onClose,
  onSave,
  grades,
  g10Boards,
  programId = null,
  isPhoneRegistrationStudent,
  registrationMode,
}: EditStudentModalProps) {
  const studentName = fullName(student);
  const isNvs = programId != null && Number(programId) === PMU_PROGRAM_ID;

  const formProps = {
    student,
    onClose,
    onSave,
    grades,
    programId,
    isPhoneRegistrationStudent,
    registrationMode,
  };

  // The NVS form saves on its own, so it decides when closing loses nothing.
  const nvsForm = useRef<NvsEditStudentFormHandle>(null);
  const close = isNvs ? () => nvsForm.current?.requestClose() : onClose;

  return (
    <Modal
      open={isOpen}
      onClose={close}
      // So the Data completeness numbers a School just changed stay in view.
      keepScrollOnClose={isNvs}
      className="flex max-h-[90vh] max-w-4xl flex-col overflow-hidden p-0"
    >
      <div className="flex items-start justify-between border-b border-border px-6 py-4">
        <div>
          <h2 className="text-xl font-semibold text-text-primary">Edit Student</h2>
          {studentName && <p className="mt-0.5 text-sm text-text-muted">{studentName}</p>}
        </div>
        <Button variant="icon" onClick={close} aria-label="Close edit modal">
          <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </Button>
      </div>

      {isNvs ? (
        <NvsEditStudentForm ref={nvsForm} {...formProps} g10Boards={g10Boards} />
      ) : (
        <CentreEditStudentForm {...formProps} />
      )}
    </Modal>
  );
}

function CentreEditStudentForm({
  grades,
  ...options
}: EditStudentFormOptions & { grades: Grade[] }) {
  const {
    student,
    onClose,
    onSave,
    isPhoneRegistrationStudent = false,
    registrationMode = ACTIVE_REGISTRATION_MODE,
  } = options;
  const form = useEditStudentForm(options);
  const phoneMode = registrationMode === PHONE_REGISTRATION_MODE;
  const [activeTab, setActiveTab] = useState<"details" | "exams" | "documents">(
    "details",
  );
  const [documentsRefresh, setDocumentsRefresh] = useState(0);

  const studentName = fullName(student);
  const studentPkId = (() => {
    const raw = student.student_pk_id;
    if (!raw || !/^\d+$/.test(raw)) return null;
    const n = Number.parseInt(raw, 10);
    return Number.isFinite(n) && n > 0 ? n : null;
  })();

  const textField = (
    name: EditStudentFieldName,
    label: string,
    inputMode?: "text" | "numeric" | "tel",
  ) => <TextField form={form} name={name} label={label} inputMode={inputMode} />;

  const selectField = (name: EditStudentFieldName, label: string, options: SelectOptions) => (
    <SelectField form={form} name={name} label={label} options={options} />
  );

  return (
    <>
      <div role="tablist" aria-label="Edit student sections" className="flex border-b border-border px-6">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "details"}
          onClick={() => setActiveTab("details")}
          className={`min-h-[48px] px-4 py-3 text-sm font-bold uppercase tracking-wide transition-colors ${
            activeTab === "details"
              ? "border-b-2 border-accent text-text-primary"
              : "text-text-muted hover:text-text-primary"
          }`}
        >
          Details
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "documents"}
          onClick={() => setActiveTab("documents")}
          disabled={studentPkId === null}
          className={`min-h-[48px] px-4 py-3 text-sm font-bold uppercase tracking-wide transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
            activeTab === "documents"
              ? "border-b-2 border-accent text-text-primary"
              : "text-text-muted hover:text-text-primary"
          }`}
        >
          Documents
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "exams"}
          onClick={() => setActiveTab("exams")}
          disabled={studentPkId === null}
          className={`min-h-[48px] px-4 py-3 text-sm font-bold uppercase tracking-wide transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
            activeTab === "exams"
              ? "border-b-2 border-accent text-text-primary"
              : "text-text-muted hover:text-text-primary"
          }`}
        >
          Exams
        </button>
      </div>

      {/* A Student with no record id has nothing to hang exams or documents
          on; both tabs are disabled in that case, so the form is what shows. */}
      {activeTab === "documents" && studentPkId !== null ? (
        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
          <UploadDocumentForm
            studentId={studentPkId}
            studentName={studentName || "this student"}
            onUploaded={() => {
              setDocumentsRefresh((n) => n + 1);
              onSave();
            }}
          />
          <div>
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-text-muted">
              Uploaded Documents
            </h3>
            <DocumentsList
              studentId={studentPkId}
              refreshNonce={documentsRefresh}
              onChanged={onSave}
            />
          </div>
        </div>
      ) : activeTab === "exams" && studentPkId !== null ? (
        <ExamsTab
          studentId={studentPkId}
          boardStream={student.board_stream}
          onSaved={onSave}
        />
      ) : (
        <form noValidate onSubmit={form.handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
            <FormErrorBanner error={form.error} />

            <FormSection>
              <h3 className={sectionHeadingClassName}>Student Details</h3>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                {textField("first_name", "Student Name")}
                <DateOfBirthField form={form} />
                {selectField("gender", "Gender", STUDENT_ADDITION_GENDER_OPTIONS)}
                {selectField("category", "Category", CATEGORY_OPTIONS)}
                <CwsnCheckbox form={form} />
                {textField("phone", "Parents Phone Number", "tel")}
              </div>
            </FormSection>

            <FormSection>
              <h3 className={sectionHeadingClassName}>Academic</h3>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                {selectField("grade", "Grade", gradeOptions(grades))}
                {selectField("stream", "Primary Exam preparing for", PRIMARY_EXAM_OPTIONS)}
                {selectField("board_stream", "Board Stream", BOARD_STREAM_OPTIONS)}
                {selectField("g10_board", "G10 board", G10_BOARD_OPTIONS)}
              </div>
            </FormSection>

            {/* Contact and household details are collected for physical
                centres only (#431); JNV NVS PMU did not ask for them, and the
                API refuses them under that program. */}
            <FormSection>
              <h3 className={sectionHeadingClassName}>Contact &amp; Address</h3>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                {textField("email", "Email")}
                {textField("whatsapp_phone", "WhatsApp Number", "tel")}
                {textField("address", "Address")}
                {textField("city", "City")}
                {textField("district", "District")}
                {textField("state", "State")}
                {textField("pincode", "Pincode", "numeric")}
              </div>
            </FormSection>

            <FormSection>
              <h3 className={sectionHeadingClassName}>Father</h3>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {textField("father_name", "Father Name")}
                {textField("father_phone", "Father Phone", "tel")}
                {textField("father_profession", "Father Profession")}
                {selectField(
                  "father_education_level",
                  "Father Education Level",
                  EDUCATION_LEVEL_OPTIONS,
                )}
              </div>
            </FormSection>

            <FormSection>
              <h3 className={sectionHeadingClassName}>Mother</h3>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {textField("mother_name", "Mother Name")}
                {textField("mother_phone", "Mother Phone", "tel")}
                {textField("mother_profession", "Mother Profession")}
                {selectField(
                  "mother_education_level",
                  "Mother Education Level",
                  EDUCATION_LEVEL_OPTIONS,
                )}
              </div>
            </FormSection>

            <FormSection>
              <h3 className={sectionHeadingClassName}>Guardian</h3>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {textField("guardian_name", "Guardian Name")}
                {textField("guardian_relation", "Guardian Relation")}
                {textField("guardian_phone", "Guardian Phone", "tel")}
                {textField("guardian_profession", "Guardian Profession")}
                {selectField(
                  "guardian_education_level",
                  "Guardian Education Level",
                  EDUCATION_LEVEL_OPTIONS,
                )}
              </div>
            </FormSection>

            <FormSection>
              <h3 className={sectionHeadingClassName}>Socio-economic</h3>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {(!phoneMode || !isPhoneRegistrationStudent) && selectField(
                  "annual_family_income",
                  "Yearly / Annual Family Income",
                  ANNUAL_FAMILY_INCOME_OPTIONS,
                )}
                {selectField(
                  "monthly_family_income",
                  "Monthly Family Income",
                  MONTHLY_FAMILY_INCOME_OPTIONS,
                )}
              </div>
            </FormSection>

            <FormSection>
              <h3 className={sectionHeadingClassName}>Uniform Size</h3>
              <p className="mb-4 text-xs text-text-muted">
                Collected for vendor orders. Leave blank until the size is known; clearing a
                size removes it.
              </p>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {selectField("tshirt_size", "T-shirt Size", tshirtSizeOptions())}
                {selectField("track_pant_size", "Track Pant Size", trackPantSizeOptions())}
              </div>
            </FormSection>

            <IdentifierBackfillSection form={form} />
            <LockedIdentitySection form={form} />
            <LastUpdated updatedAt={student.updated_at} />
          </div>

          <SaveCancelFooter loading={form.loading} onClose={onClose} />
        </form>
      )}
    </>
  );
}
