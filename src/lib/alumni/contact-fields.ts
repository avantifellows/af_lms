// The student's contact details the alumni team can fill in or correct from
// the alumni form: phone, WhatsApp and email on their `user` record (not
// alumni answers). Shared by the form (browser) and the save (server); no
// server imports here.

export type ContactKey = "phone" | "whatsapp_phone" | "email";

export const CONTACT_FIELDS: readonly { key: ContactKey; label: string; profile: string }[] = [
  { key: "phone", label: "Phone", profile: "user_phone" },
  { key: "whatsapp_phone", label: "WhatsApp", profile: "user_whatsapp_phone" },
  { key: "email", label: "Email", profile: "user_email" },
];

export type Contact = Partial<Record<ContactKey, string>>;

/** The form field id (and error key) for a contact field. */
export const contactFieldId = (key: ContactKey) => `contact_${key}`;

/**
 * A mobile number as stored: 10 digits. Spaces, dashes, brackets and a
 * leading +91 / 91 / 0 are dropped; anything else is returned as typed (and
 * then fails the check).
 */
export function normalizePhone(raw: string): string {
  const digits = raw.trim().replace(/[\s\-().]/g, "").replace(/^\+91(?=\d{10}$)/, "").replace(/^91(?=\d{10}$)/, "").replace(/^0(?=\d{10}$)/, "");
  return digits;
}

const MOBILE = /^[6-9]\d{9}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const normalizeContact = (key: ContactKey, raw: string) =>
  key === "email" ? raw.trim().toLowerCase() : normalizePhone(raw);

/** Why this value can't be saved, or null. A blank is never saved (it would erase what's there). */
export function contactError(key: ContactKey, value: string): string | null {
  if (!value) return "Can't be left blank once there's a value — type the new one.";
  if (key === "email") return EMAIL.test(value) ? null : "Enter a valid email address.";
  return MOBILE.test(value) ? null : "Enter a 10-digit mobile number.";
}

/**
 * The contact fields the person changed: normalized new values that differ
 * from what was on record (`before`). Blanks are left out when nothing was on
 * record; a cleared field that had a value is kept, so its error shows.
 */
export function changedContact(typed: Contact, before: Contact): Contact {
  const changed: Contact = {};
  for (const { key } of CONTACT_FIELDS) {
    if (typed[key] === undefined) continue;
    const value = normalizeContact(key, typed[key]!);
    const was = (before[key] ?? "").trim();
    if (value === was || (!value && !was)) continue;
    changed[key] = value;
  }
  return changed;
}

export interface NotedContactChange {
  key: ContactKey;
  label: string;
  before: string;
  after: string;
}

const LABEL_KEY = new Map(CONTACT_FIELDS.map((f) => [f.label, f.key]));
const NOTE_PART = /\b(Phone|WhatsApp|Email): ([^\s;]+) → ([^\s;]+)/g;

/**
 * The contact changes written in a history note ("WhatsApp: 96… → 97…"),
 * one per field, leaving out ones that were blank before (putting a blank
 * back would erase the value).
 */
export function contactChangesInNote(notes: string): NotedContactChange[] {
  const found = new Map<ContactKey, NotedContactChange>();
  for (const [, label, before, after] of notes.matchAll(NOTE_PART)) {
    const key = LABEL_KEY.get(label)!;
    if (before !== "(blank)" && !found.has(key)) found.set(key, { key, label, before, after });
  }
  return [...found.values()];
}
