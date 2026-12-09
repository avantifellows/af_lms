// The student's contact details the alumni team can fill in or correct from
// the alumni form: phone, WhatsApp and email on their `user` record (not
// alumni answers). Shared by the form (browser) and the save (server); no
// server imports here.

import type { Issue } from "./checks";

export type ContactKey = "phone" | "whatsapp_phone" | "email";

export const CONTACT_FIELDS: readonly { key: ContactKey; label: string; profile: string }[] = [
  { key: "phone", label: "Phone", profile: "user_phone" },
  { key: "whatsapp_phone", label: "WhatsApp", profile: "user_whatsapp_phone" },
  { key: "email", label: "Email", profile: "user_email" },
];

export type Contact = Partial<Record<ContactKey, string>>;

/** The form field id (and error key) for a contact field. */
export const contactFieldId = (key: ContactKey) => `contact_${key}`;

/** The contact on record in a form profile (`user_phone`, …). */
export const contactFromProfile = (profile: Record<string, string>): Contact =>
  Object.fromEntries(CONTACT_FIELDS.map((f) => [f.key, profile[f.profile] ?? ""]));

/**
 * A mobile number as stored: 10 digits. Spaces, dashes, brackets, dots and a
 * leading +91 / 91 / 0 are dropped; anything else is kept as typed (and then
 * fails the check).
 */
export function normalizePhone(raw: string): string {
  return raw.trim().replace(/[\s\-().]/g, "").replace(/^(\+91|91|0)(?=\d{10}$)/, "");
}

const MOBILE = /^[6-9]\d{9}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** How a value is compared and saved: phones as 10 digits, emails trimmed and lowercased. */
const normalizeContact = (key: ContactKey, raw: string) =>
  key === "email" ? raw.trim().toLowerCase() : normalizePhone(raw);

/** Do two values mean the same (`+91 98123 45678` and `9812345678`)? */
export const sameContact = (key: ContactKey, a: string | undefined, b: string | undefined) =>
  normalizeContact(key, a ?? "") === normalizeContact(key, b ?? "");

/** Why this value can't be saved, or null. A blank is never saved (it would erase what's there). */
export function contactError(key: ContactKey, value: string): string | null {
  if (!value) return "Can't be left blank once there's a value — type the new one.";
  if (key === "email") return EMAIL.test(value) ? null : "Enter a valid email address.";
  return MOBILE.test(value) ? null : "Enter a 10-digit mobile number.";
}

/**
 * The contact fields the person changed: normalized new values that mean
 * something else than what they saw on record (`before`). Blanks are left out
 * when nothing was on record; a cleared field that had a value is kept, so its
 * error shows.
 */
export function changedContact(typed: Contact, before: Contact): Contact {
  const changed: Contact = {};
  for (const { key } of CONTACT_FIELDS) {
    if (typed[key] === undefined) continue;
    const value = normalizeContact(key, typed[key]!);
    const was = normalizeContact(key, before[key] ?? "");
    if (value === was || (!value && !was)) continue;
    changed[key] = value;
  }
  return changed;
}

/** One contact field changed: the value on record before, and the new (normalized) one. */
export interface ContactChange {
  key: ContactKey;
  label: string;
  before: string;
  after: string;
}

/**
 * Replacing a value on record is confirmed first. The form asks before it
 * sends (in the same dialog as any other confirm), the save checks again.
 */
export function replaceWarning(c: ContactChange): Issue | null {
  if (!c.before) return null;
  const field = contactFieldId(c.key);
  return { id: `contact-replace-${c.key}`, level: "warning", field, fields: [field], message: `Replace ${c.label} ${c.before} with ${c.after}?` };
}

/** The replace warnings for what's typed, against what the person saw on record. */
export function replaceWarnings(typed: Contact, before: Contact): Issue[] {
  const changed = changedContact(typed, before);
  return CONTACT_FIELDS.flatMap(({ key, label }) => {
    const after = changed[key];
    const warning = after ? replaceWarning({ key, label, before: (before[key] ?? "").trim(), after }) : null;
    return warning ? [warning] : [];
  });
}

// The history note for contact changes, after the call's remark (" · "):
//   "Contact: Phone 9812345678 → 9798765432; Email (blank) → a@b.in"
// Values have no spaces (old ones are written normalized), so the note reads
// back; a remark can't contain " · " (remarks.ts), so it can't fake one.
const NOTE_START = "Contact: ";
const NOTE_PART = /\b(Phone|WhatsApp|Email) ([^\s;]+) → ([^\s;]+)/g;
const BLANK = "(blank)";

const noteValue = (key: ContactKey, value: string) => normalizeContact(key, value).replace(/\s+/g, "") || BLANK;

export const contactNote = (changes: ContactChange[]) =>
  NOTE_START + changes.map((c) => `${c.label} ${noteValue(c.key, c.before)} → ${c.after}`).join("; ");

const LABEL_KEY = new Map(CONTACT_FIELDS.map((f) => [f.label, f.key]));

/** The contact part of a history note, if it has one. */
function contactPart(notes: string): string {
  if (notes.startsWith(NOTE_START)) return notes.slice(NOTE_START.length);
  const at = notes.indexOf(` · ${NOTE_START}`);
  return at < 0 ? "" : notes.slice(at + 3 + NOTE_START.length);
}

/**
 * The contact changes written in a history note, one per field, leaving out
 * ones that were blank before (putting a blank back would erase the value).
 */
export function contactChangesInNote(notes: string): ContactChange[] {
  const found = new Map<ContactKey, ContactChange>();
  for (const [, label, before, after] of contactPart(notes).matchAll(NOTE_PART)) {
    const key = LABEL_KEY.get(label)!;
    if (before !== BLANK && !found.has(key)) found.set(key, { key, label, before, after });
  }
  return [...found.values()];
}
