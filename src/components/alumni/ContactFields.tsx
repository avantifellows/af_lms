"use client";

import { Lock, Phone } from "lucide-react";
import { FormLabel, Input } from "@/components/ui";
import {
  CONTACT_FIELDS, changedContact, contactError, contactFieldId, sameContact, type Contact, type ContactKey,
} from "@/lib/alumni/contact-fields";

// Phone, WhatsApp and email, editable on the alumni form (they're on the
// student's user record; the save sends them through the DB Service). A phone
// that is the student's login can't be changed here.

/** Errors for the changed contact fields, keyed like the form's errors. */
export function contactErrors(typed: Contact, onRecord: Contact): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const [key, value] of Object.entries(changedContact(typed, onRecord)) as [ContactKey, string][]) {
    const error = contactError(key, value);
    if (error) errors[contactFieldId(key)] = error;
  }
  return errors;
}

const INPUT_TYPE: Record<ContactKey, { type: string; inputMode: "tel" | "email"; placeholder: string }> = {
  phone: { type: "tel", inputMode: "tel", placeholder: "10-digit mobile" },
  whatsapp_phone: { type: "tel", inputMode: "tel", placeholder: "10-digit mobile" },
  email: { type: "email", inputMode: "email", placeholder: "name@example.com" },
};

interface Props {
  /** The contact on record, as the form shows it. */
  onRecord: Contact;
  typed: Contact;
  errors: Record<string, string>;
  canEdit: boolean;
  phoneLocked?: boolean;
  onChange: (key: ContactKey, value: string) => void;
}

export default function ContactFields({ onRecord, typed, errors, canEdit, phoneLocked, onChange }: Props) {
  return (
    <section className="rounded-xl border border-border bg-bg-card p-4">
      <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-text-primary">
        <Phone className="h-4 w-4 text-text-muted" aria-hidden /> Contact details
        <span className="font-normal text-text-muted">· saved on the student&apos;s profile</span>
      </h3>
      <div className="grid gap-3 sm:grid-cols-3">
        {CONTACT_FIELDS.map(({ key, label }) => (
          <ContactField
            key={key}
            field={key}
            label={label}
            was={onRecord[key] ?? ""}
            typed={typed[key]}
            error={errors[contactFieldId(key)]}
            canEdit={canEdit}
            locked={!canEdit || (key === "phone" && Boolean(phoneLocked))}
            onChange={(value) => onChange(key, value)}
          />
        ))}
      </div>
    </section>
  );
}

/** Blue ring for a change, red for an error, grey when it can't be edited. */
function inputTone(locked: boolean, error: string | undefined, changed: boolean): string | undefined {
  if (locked) return "cursor-not-allowed bg-bg-card-alt text-text-muted";
  if (error) return "ring-2 ring-danger";
  return changed ? "ring-2 ring-blue-700" : undefined;
}

function ContactField({ field, label, was, typed, error, canEdit, locked, onChange }: {
  field: ContactKey;
  label: string;
  was: string;
  typed: string | undefined;
  error: string | undefined;
  canEdit: boolean;
  locked: boolean;
  onChange: (value: string) => void;
}) {
  const id = `f-${contactFieldId(field)}`;
  // "+91 98123-45678" over 9812345678 is the same number: not a change.
  const changed = typed !== undefined && !sameContact(field, typed, was);
  const lockNote = locked && canEdit;
  return (
    <div id={`${id}-wrap`}>
      <FormLabel htmlFor={id}>
        {label}
        {changed && (
          <span className="ml-1.5 rounded bg-blue-700 px-1.5 py-px text-[10px] font-bold normal-case text-white">
            <span className="sr-only">, </span>changed
          </span>
        )}
      </FormLabel>
      <Input
        id={id}
        {...INPUT_TYPE[field]}
        value={typed ?? was}
        maxLength={200}
        readOnly={locked}
        aria-invalid={Boolean(error)}
        aria-describedby={error || lockNote ? `${id}-note` : undefined}
        className={inputTone(locked, error, changed)}
        onChange={(e) => onChange(e.target.value)}
      />
      {error && <p id={`${id}-note`} className="mt-1 text-xs text-danger">{error}</p>}
      {!error && lockNote && (
        <p id={`${id}-note`} className="mt-1 flex items-center gap-1 text-xs text-text-muted">
          <Lock className="h-3 w-3" aria-hidden /> This is the student&apos;s login number, so it can&apos;t be changed here.
        </p>
      )}
      {!error && changed && was && <p className="mt-1 text-xs text-text-muted">Was {was} — kept in history.</p>}
    </div>
  );
}
