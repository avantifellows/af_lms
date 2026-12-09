// The document types staff can pick in the Documents tab's upload form. The
// DB Service does not restrict `document_type` (any string of 1–64 characters),
// so this list is the LMS's own rule, not a copy of one in db-service.

export const DOCUMENT_TYPES = [
  { value: "student_undertaking", label: "Signed undertaking - Student" },
  { value: "parent_undertaking", label: "Signed undertaking - Parent" },
  { value: "income_certificate", label: "Income Certificate" },
  { value: "caste_certificate", label: "Caste Certificate" },
  { value: "media_consent_form", label: "Media Consent Form" },
  { value: "wise_research_consent", label: "WISE Research Consent" },
  { value: "student_photograph", label: "Student Photograph" },
] as const;

export type DocumentType = (typeof DOCUMENT_TYPES)[number]["value"];

const VALUE_SET: ReadonlySet<string> = new Set(DOCUMENT_TYPES.map((t) => t.value));

export function isValidDocumentType(s: string): s is DocumentType {
  return VALUE_SET.has(s);
}

export function labelFor(type: DocumentType): string {
  return DOCUMENT_TYPES.find((t) => t.value === type)?.label ?? type;
}

// Types other flows store in `lms_student_documents` without offering them in
// the upload picker, and outside the Documents completeness count: the Blended
// Learning JEE form's confirmation page, and the Communications team's portraits
// (scripts/import-student-photographs.ts).
const OTHER_DOCUMENT_TYPE_LABELS: Readonly<Record<string, string>> = {
  jee_main_confirmation: "JEE Main confirmation page",
  comms_portrait: "Communications portrait",
};

/** The Documents list's label for any stored type; unknown types show as stored. */
export function documentTypeLabel(type: string): string {
  if (isValidDocumentType(type)) return labelFor(type);
  return OTHER_DOCUMENT_TYPE_LABELS[type] ?? type;
}
