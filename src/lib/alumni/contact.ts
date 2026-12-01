import { query } from "@/lib/db";
import { getDbServiceConfig } from "@/lib/db-service-config";
import { getPhoneRegistrationStudentFacts, isPhoneRegistrationStudent } from "@/lib/student-addition-access";
import type { Issue } from "./checks";
import { CONTACT_FIELDS, changedContact, contactError, contactFieldId, type Contact, type ContactKey } from "./contact-fields";
import type { EntryContext } from "./entry";

// Saving the student's phone, WhatsApp and email from the alumni form (the
// alumni team collects them on calls). They live on the `user` record, so
// they go to the DB Service's user update — `PATCH {DB_SERVICE_URL}/user/:id`
// with only the changed fields — never Postgres directly. Filling a blank is
// a plain save; replacing a value, or a phone another person already has, is
// a warning the person confirms. A phone that is the student's login (NVS
// phone registration) is never changed here. The change is written into that
// call's alumni history note ("Phone: old → new"), so the old value is kept.

export interface ContactChange {
  key: ContactKey;
  label: string;
  before: string;
  after: string;
}

export type PreparedContact =
  | { ok: true; changes: ContactChange[]; warnings: Issue[] }
  | { ok: false; status: number; error: string; fieldErrors?: Record<string, string> };

const LABEL = new Map(CONTACT_FIELDS.map((f) => [f.key, f.label]));

/** The contact on record when the form opened (the profile it was sent). */
const contactOnForm = (context: EntryContext): Contact =>
  Object.fromEntries(CONTACT_FIELDS.map((f) => [f.key, context.profile[f.profile] ?? ""]));

async function loadUserContact(userId: string): Promise<Contact | null> {
  const [row] = await query<Record<ContactKey, string | null>>(
    `SELECT phone, whatsapp_phone, email FROM "user" WHERE id = $1`,
    [userId],
  );
  return row ? Object.fromEntries(CONTACT_FIELDS.map((f) => [f.key, row[f.key] ?? ""])) : null;
}

/** Does someone else already have this phone (as phone or WhatsApp)? */
async function phoneTaken(value: string, userId: string): Promise<boolean> {
  const [row] = await query<{ taken: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM "user" WHERE (phone = $1 OR whatsapp_phone = $1) AND id <> $2) AS taken`,
    [value, userId],
  );
  return Boolean(row?.taken);
}

const issue = (key: ContactKey, id: string, message: string): Issue => ({
  id,
  level: "warning",
  field: contactFieldId(key),
  fields: [contactFieldId(key)],
  message,
});

/**
 * Is this student's phone their login? Their AF ID is their phone number
 * (NVS phone registration), so changing the phone would lock them out.
 */
async function phoneIsLogin(studentId: string): Promise<boolean> {
  const facts = await getPhoneRegistrationStudentFacts(studentId);
  return facts.student_id_matches_phone || isPhoneRegistrationStudent(facts);
}

/** The form data plus whether its phone is locked (the student's login). */
export async function withContactLock<T extends EntryContext>(context: T): Promise<T & { phoneLocked: boolean }> {
  return { ...context, phoneLocked: await phoneIsLogin(context.ids.studentId) };
}

/** Errors for the typed values (format, the login phone). */
async function contactErrors(context: EntryContext, changed: Contact): Promise<Record<string, string>> {
  const errors: Record<string, string> = {};
  for (const [key, value] of Object.entries(changed) as [ContactKey, string][]) {
    const error = contactError(key, value);
    if (error) errors[contactFieldId(key)] = error;
  }
  if (changed.phone !== undefined && !errors[contactFieldId("phone")]) {
    if (await phoneIsLogin(context.ids.studentId)) {
      errors[contactFieldId("phone")] = "This number is the student's login, so it can't be changed here.";
    }
  }
  return errors;
}

/** Replacing a value, or a phone someone else has: each is confirmed first. */
async function contactWarnings(changes: ContactChange[], userId: string): Promise<Issue[]> {
  const warnings: Issue[] = [];
  for (const c of changes) {
    if (c.before) warnings.push(issue(c.key, `contact-replace-${c.key}`, `Replace ${c.label} ${c.before} with ${c.after}?`));
    if (c.key !== "email" && (await phoneTaken(c.after, userId))) {
      warnings.push(issue(c.key, `contact-taken-${c.key}`, `${c.after} is already the number of another student. Save it here too?`));
    }
  }
  return warnings;
}

/**
 * Checks the contact fields the person changed (`typed`, raw from the form):
 * format, the login phone, and that no one changed them since the form
 * opened. Returns the changes and the warnings still to confirm.
 */
export async function prepareContact(context: EntryContext, typed: Contact, confirmed: string[]): Promise<PreparedContact> {
  const onForm = contactOnForm(context);
  const changed = changedContact(typed, onForm);
  if (!Object.keys(changed).length) return { ok: true, changes: [], warnings: [] };

  const fieldErrors = await contactErrors(context, changed);
  if (Object.keys(fieldErrors).length) return { ok: false, status: 400, error: "Some fields need fixing.", fieldErrors };

  const userId = context.ids.enrollmentUserId;
  const now = await loadUserContact(userId);
  if (!now) return { ok: false, status: 404, error: "No such student." };
  const stale = Object.keys(changed).some((key) => (now[key as ContactKey] ?? "") !== (onForm[key as ContactKey] ?? ""));
  if (stale) {
    return { ok: false, status: 409, error: "Someone changed this student's contact details after you opened it. Reload to see them, then try again." };
  }

  const changes = (Object.entries(changed) as [ContactKey, string][]).map(([key, after]) => ({
    key, label: LABEL.get(key)!, before: onForm[key] ?? "", after,
  }));
  const warnings = (await contactWarnings(changes, userId)).filter((w) => !confirmed.includes(w.id));
  return { ok: true, changes, warnings };
}

/** "Phone: 9812345678 → 9798765432; Email: (blank) → a@b.in" — for the call's history note. */
export const contactNote = (changes: ContactChange[]) =>
  changes.map((c) => `${c.label}: ${c.before || "(blank)"} → ${c.after}`).join("; ");

/** Saves the changes on the user record through the DB Service. */
export async function writeContact(userId: string, changes: ContactChange[]): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const dbService = getDbServiceConfig();
  if (!dbService) return { ok: false, status: 503, error: "DB Service is not configured." };
  const response = await fetch(`${dbService.baseUrl}/user/${userId}`, {
    method: "PATCH",
    headers: dbService.headers,
    body: JSON.stringify(Object.fromEntries(changes.map((c) => [c.key, c.after]))),
  });
  if (response.ok) return { ok: true };
  console.error("[alumni/contact] DB service error:", response.status, (await response.text()).slice(0, 500));
  return { ok: false, status: 502, error: `Couldn't save the contact details — the DB Service answered ${response.status}.` };
}
