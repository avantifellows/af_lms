"use client";

import { Lock, Phone } from "lucide-react";
import { FormLabel, Input } from "@/components/ui";
import type { Values } from "@/lib/alumni/fields";
import {
  CONTACT_FIELDS, changedContact, contactError, contactFieldId, type Contact, type ContactKey,
} from "@/lib/alumni/contact-fields";

// Phone, WhatsApp and email, editable on the alumni form (they're on the
// student's user record; the save sends them through the DB Service). A phone
// that is the student's login can't be changed here.

/** The contact on record when the form loaded. */
const contactOnRecord = (profile: Values): Contact =>
  Object.fromEntries(CONTACT_FIELDS.map((f) => [f.key, profile[f.profile] ?? ""]));

/** Errors for the changed contact fields, keyed like the form's errors. */
export function contactErrors(typed: Contact, profile: Values): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const [key, value] of Object.entries(changedContact(typed, contactOnRecord(profile))) as [ContactKey, string][]) {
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
  profile: Values;
  typed: Contact;
  errors: Record<string, string>;
  canEdit: boolean;
  phoneLocked?: boolean;
  onChange: (key: ContactKey, value: string) => void;
}

export default function ContactFields({ profile, typed, errors, canEdit, phoneLocked, onChange }: Props) {
  const onRecord = contactOnRecord(profile);
  return (
    <section className="rounded-xl border border-border bg-bg-card p-4">
      <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-text-primary">
        <Phone className="h-4 w-4 text-text-muted" aria-hidden /> Contact details
        <span className="font-normal text-text-muted">· saved on the student&apos;s profile</span>
      </h3>
      <div className="grid gap-3 sm:grid-cols-3">
        {CONTACT_FIELDS.map(({ key, label }) => {
          const id = `f-${contactFieldId(key)}`;
          const locked = !canEdit || (key === "phone" && phoneLocked);
          const value = typed[key] ?? onRecord[key] ?? "";
          const changed = typed[key] !== undefined && typed[key]!.trim() !== (onRecord[key] ?? "");
          const error = errors[contactFieldId(key)];
          return (
            <div key={key} id={`${id}-wrap`}>
              <FormLabel htmlFor={id}>
                {label}
                {changed && <span className="ml-1.5 rounded bg-blue-700 px-1.5 py-px text-[10px] font-bold normal-case text-white">changed</span>}
              </FormLabel>
              <Input
                id={id}
                {...INPUT_TYPE[key]}
                value={value}
                maxLength={200}
                readOnly={locked}
                aria-invalid={Boolean(error)}
                aria-describedby={error || (locked && canEdit) ? `${id}-note` : undefined}
                className={locked ? "cursor-not-allowed bg-bg-card-alt text-text-muted" : changed ? "ring-2 ring-blue-700" : undefined}
                onChange={(e) => onChange(key, e.target.value)}
              />
              {error && <p id={`${id}-note`} className="mt-1 text-xs text-danger">{error}</p>}
              {!error && locked && canEdit && (
                <p id={`${id}-note`} className="mt-1 flex items-center gap-1 text-xs text-text-muted">
                  <Lock className="h-3 w-3" aria-hidden /> This is the student&apos;s login number, so it can&apos;t be changed here.
                </p>
              )}
              {!error && changed && onRecord[key] && (
                <p className="mt-1 text-xs text-text-muted">Was {onRecord[key]} — kept in history.</p>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
