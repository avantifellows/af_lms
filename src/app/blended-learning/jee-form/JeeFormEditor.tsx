"use client";

import { Flag } from "lucide-react";
import { useId, useState, type FormEvent } from "react";

import { Button } from "@/components/ui";
import { baseInputClasses } from "@/components/ui/styles";
import {
  JEE_APPLICATION_NUMBER_MAX_LENGTH,
  JEE_FORM_DETAILS_MAX_LENGTH,
  JEE_FORM_EXAM,
  JEE_FORM_REASONS,
  JEE_FORM_SESSIONS,
  JEE_FORM_STATUS_LABEL,
  acknowledgementsRetiredByJeeSave,
  validateJeeForm,
  type JeeFormFieldErrors,
  type JeeFormReason,
  type JeeFormStatus,
  type JeeFormUpdate,
  type JeeFormView,
} from "@/lib/blended-learning-jee-form-input";

import { FieldError, GrowingTextarea, LABEL_CLASSES, Optional, SegmentedChoice } from "../students/[id]/log/formParts";
import { JeeConfirmationSlots } from "./JeeConfirmationSlots";
import { JeePasswordField } from "./JeePassword";

// The JEE form's Filled / Not filled form, opened in a JEE Form tab row.
// Filled takes the application number, the session(s) applied for (Session
// 1, Session 2 or both, as on the Exams tab; pre-filled from the exam
// record) and the exam-portal password (required until one is saved, then
// optional to replace), and ticks the "JEE Form Filling (Reminder)" Action
// Item; Not filled takes one or more reasons (details required for Other) and
// flags the program team. Confirmation pages are uploaded per saved session
// independently of Save, via `JeeConfirmationSlots`.

const STATUS_OPTIONS = (Object.keys(JEE_FORM_STATUS_LABEL) as JeeFormStatus[]).map((value) => ({
  value,
  label: JEE_FORM_STATUS_LABEL[value],
}));

type Draft = {
  status: JeeFormStatus | null;
  applicationNumber: string;
  password: string;
  // A saved password is being replaced (its field is open).
  replacePassword: boolean;
  // Sorted session numbers (Filled only).
  sessions: number[];
  reasons: JeeFormReason[];
  details: string;
};

function draftFrom(current: JeeFormUpdate | null, sessionsApplied: number[]): Draft {
  return {
    status: current?.status ?? null,
    applicationNumber: current?.applicationNumber ?? "",
    password: "",
    replacePassword: false,
    sessions: sessionsApplied.filter((session) => JEE_FORM_SESSIONS.includes(session)),
    reasons: current?.reasons ?? [],
    details: current?.details ?? "",
  };
}

type FieldsProps = {
  draft: Draft;
  change: (next: Partial<Draft>) => void;
  fieldErrors: JeeFormFieldErrors;
};

// "Sessions applied", worded and laid out as on the Exams tab; at least one.
function SessionChoices({ draft, change, fieldErrors }: FieldsProps) {
  function toggle(session: number) {
    const sessions = draft.sessions.includes(session)
      ? draft.sessions.filter((value) => value !== session)
      : [...draft.sessions, session].sort((a, b) => a - b);
    change({ sessions });
  }
  return (
    <fieldset className="min-w-0" aria-invalid={Boolean(fieldErrors.sessions)}>
      <legend className={LABEL_CLASSES}>Sessions applied</legend>
      <div className="flex flex-wrap gap-x-6">
        {JEE_FORM_SESSIONS.map((session) => (
          <label key={session} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-text-primary">
            <input
              type="checkbox"
              name="sessions"
              value={session}
              checked={draft.sessions.includes(session)}
              onChange={() => toggle(session)}
              className="h-5 w-5 shrink-0 accent-accent"
            />
            Session {session}
          </label>
        ))}
      </div>
      <FieldError message={fieldErrors.sessions} />
    </fieldset>
  );
}

function FilledFields({
  draft,
  change,
  fieldErrors,
  studentId,
  form,
  onFormUpdated,
}: FieldsProps & {
  studentId: number;
  form: JeeFormView;
  onFormUpdated: (next: JeeFormView) => void;
}) {
  const numberId = useId();
  const openReminder = form.reminderItems.find((item) => item.status === "open")?.text ?? null;
  return (
    <div className="space-y-4">
      <div>
        <label htmlFor={numberId} className={LABEL_CLASSES}>
          Application number
        </label>
        <input
          id={numberId}
          value={draft.applicationNumber}
          onChange={(event) => change({ applicationNumber: event.target.value })}
          maxLength={JEE_APPLICATION_NUMBER_MAX_LENGTH}
          autoComplete="off"
          inputMode="numeric"
          required
          aria-invalid={Boolean(fieldErrors.applicationNumber)}
          className={`block w-full max-w-sm bg-bg-input font-mono ${baseInputClasses}`}
        />
        <FieldError message={fieldErrors.applicationNumber} />
      </div>
      <SessionChoices draft={draft} change={change} fieldErrors={fieldErrors} />
      <JeePasswordField
        studentId={studentId}
        passwordSaved={form.passwordSaved}
        value={draft.password}
        replacing={draft.replacePassword}
        error={fieldErrors.password}
        onChange={(password) => change({ password })}
        onReplace={(replacePassword) => change({ replacePassword, password: "" })}
      />
      {form.acknowledgementsAvailable && (
        <div className="space-y-2">
          <p className={LABEL_CLASSES}>
            Confirmation pages <Optional />
          </p>
          <JeeConfirmationSlots
            studentId={studentId}
            sessionsApplied={form.sessionsApplied}
            acknowledgements={form.acknowledgements}
            canEdit
            onFormUpdated={onFormUpdated}
            emptyHint="Save the form with a session ticked to upload its confirmation page."
          />
          <p className="text-xs text-text-muted">Photo (JPEG, PNG, WebP, HEIC up to 10 MB) or PDF (up to 5 MB), one per session.</p>
        </div>
      )}
      {openReminder !== null && (
        <p className="text-sm text-text-secondary">Saving ticks the student&apos;s “{openReminder}” action item.</p>
      )}
    </div>
  );
}

function ReasonChoices({ draft, change, fieldErrors }: FieldsProps) {
  function toggle(reason: JeeFormReason) {
    const reasons = draft.reasons.includes(reason)
      ? draft.reasons.filter((value) => value !== reason)
      : [...draft.reasons, reason];
    change({ reasons });
  }
  return (
    <fieldset className="min-w-0">
      <legend className={LABEL_CLASSES}>Why hasn&apos;t it been filled?</legend>
      <p className="-mt-0.5 mb-2 text-xs text-text-muted">Choose all that apply.</p>
      <div className="grid gap-x-4 sm:grid-cols-2">
        {JEE_FORM_REASONS.map((reason) => (
          <label key={reason.value} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-text-primary">
            <input
              type="checkbox"
              name="reasons"
              value={reason.value}
              checked={draft.reasons.includes(reason.value)}
              onChange={() => toggle(reason.value)}
              className="h-5 w-5 shrink-0 accent-accent"
            />
            {reason.label}
          </label>
        ))}
      </div>
      <FieldError message={fieldErrors.reasons} />
    </fieldset>
  );
}

function NotFilledFields({ draft, change, fieldErrors }: FieldsProps) {
  const detailsId = useId();
  const otherChosen = draft.reasons.includes("other");
  return (
    <div className="space-y-4">
      <ReasonChoices draft={draft} change={change} fieldErrors={fieldErrors} />
      <div>
        <label htmlFor={detailsId} className={LABEL_CLASSES}>
          Details {!otherChosen && <Optional />}
        </label>
        <GrowingTextarea
          id={detailsId}
          value={draft.details}
          onChange={(event) => change({ details: event.target.value })}
          maxLength={JEE_FORM_DETAILS_MAX_LENGTH}
          required={otherChosen}
          aria-invalid={Boolean(fieldErrors.details)}
          placeholder={otherChosen ? "What is the other reason?" : "Anything the program team should know"}
          className="bg-bg-input"
        />
        <FieldError message={fieldErrors.details} />
      </div>
      <p className="flex items-center gap-2 text-sm text-text-secondary">
        <Flag aria-hidden="true" className="h-4 w-4 shrink-0 text-warning-text" />
        Saving flags this to the program team.
      </p>
    </div>
  );
}

function formBody(draft: Draft): FormData {
  const body = new FormData();
  body.set("status", draft.status ?? "");
  if (draft.status === "filled") {
    body.set("applicationNumber", draft.applicationNumber);
    // Blank keeps the saved password, so it isn't sent.
    if (draft.password.trim()) body.set("password", draft.password);
    for (const session of draft.sessions) body.append("sessions", String(session));
  } else {
    for (const reason of draft.reasons) body.append("reasons", reason);
    body.set("details", draft.details);
  }
  return body;
}

type SaveOutcome = { ok: true; form: JeeFormView } | { ok: false; error?: string; fieldErrors?: JeeFormFieldErrors };

async function postJeeForm(studentId: number, draft: Draft): Promise<SaveOutcome> {
  try {
    const response = await fetch(`/api/blended-learning/students/${studentId}/jee-form`, {
      method: "POST",
      body: formBody(draft),
    });
    const data = (await response.json().catch(() => ({}))) as {
      form?: JeeFormView;
      error?: string;
      fieldErrors?: JeeFormFieldErrors;
    };
    if (response.ok && data.form) return { ok: true, form: data.form };
    if (data.fieldErrors) return { ok: false, fieldErrors: data.fieldErrors };
    return { ok: false, error: data.error ?? "Couldn't save. Try again." };
  } catch {
    return { ok: false, error: "Couldn't save. Check your connection and try again." };
  }
}

function FormActions({ show, saving, onCancel }: { show: boolean; saving: boolean; onCancel: () => void }) {
  return (
    <div className="flex flex-wrap gap-3">
      {show && (
        <Button type="submit" size="md" disabled={saving} className="px-5">
          {saving ? "Saving…" : "Save"}
        </Button>
      )}
      <Button type="button" variant="secondary" size="md" disabled={saving} onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}

// The form, prefilled from what is saved. `onSaved` gets the Student's form
// as the server now reads it.
export function JeeFormEditor({
  studentId,
  form,
  onCancel,
  onSaved,
  onFormUpdated,
}: {
  studentId: number;
  form: JeeFormView;
  onCancel: () => void;
  onSaved: (form: JeeFormView) => void;
  onFormUpdated: (form: JeeFormView) => void;
}) {
  const [draft, setDraft] = useState(() => draftFrom(form.current, form.sessionsApplied));
  const [fieldErrors, setFieldErrors] = useState<JeeFormFieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const name = useId();

  function change(next: Partial<Draft>) {
    setDraft((value) => ({ ...value, ...next }));
    setFieldErrors((value) => {
      const kept = { ...value };
      for (const key of Object.keys(next)) delete kept[key as keyof JeeFormFieldErrors];
      return kept;
    });
    setError(null);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const validated = validateJeeForm(draft, { requirePassword: !form.passwordSaved });
    if (!validated.ok) {
      setFieldErrors(validated.fieldErrors);
      return;
    }
    setSaving(true);
    setError(null);
    const outcome = await postJeeForm(studentId, draft);
    setSaving(false);
    if (outcome.ok) onSaved(outcome.form);
    else if (outcome.fieldErrors) setFieldErrors(outcome.fieldErrors);
    else setError(outcome.error ?? null);
  }

  const retiredBySave = acknowledgementsRetiredByJeeSave(form, draft);
  return (
    <form onSubmit={save} noValidate className="space-y-5" aria-label={`${JEE_FORM_EXAM.label} form status`}>
      <SegmentedChoice
        legend="Has the student filled the form?"
        name={name}
        options={STATUS_OPTIONS}
        value={draft.status}
        onChange={(status) => change({ status })}
        error={fieldErrors.status}
      />
      {draft.status === null && form.acknowledgementsAvailable && form.acknowledgements.length > 0 && (
        <div className="space-y-2">
          <p className={LABEL_CLASSES}>Confirmation pages</p>
          <JeeConfirmationSlots
            studentId={studentId}
            sessionsApplied={form.sessionsApplied}
            acknowledgements={form.acknowledgements}
            canEdit
            onFormUpdated={onFormUpdated}
          />
        </div>
      )}
      {draft.status === "filled" && (
        <FilledFields
          draft={draft}
          change={change}
          fieldErrors={fieldErrors}
          studentId={studentId}
          form={form}
          onFormUpdated={onFormUpdated}
        />
      )}
      {draft.status === "not_filled" && <NotFilledFields draft={draft} change={change} fieldErrors={fieldErrors} />}
      {retiredBySave.length > 0 && (
        <div
          role="status"
          data-testid="jee-retire-warning"
          className="rounded-lg border border-warning-border bg-warning-bg px-3 py-2 text-sm text-warning-text"
        >
          Saving will also remove: {retiredBySave.join(", ")}.
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <FormActions show={draft.status !== null} saving={saving} onCancel={onCancel} />
    </form>
  );
}
