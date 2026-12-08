import { query } from "@/lib/db";
import { getDbServiceConfig } from "@/lib/db-service-config";
import type { Issue } from "./checks";
import {
  CONTACT_FIELDS, changedContact, contactError, contactFieldId, sameContact,
  type Contact, type ContactChange, type ContactKey,
} from "./contact-fields";
import type { EntryContext } from "./entry";
import { forgetAlumniTables } from "./table";

// Saving the student's phone, WhatsApp and email from the alumni form (the
// alumni team collects them on calls). They live on the `user` record, so
// they go to the DB Service's user update — `PATCH {DB_SERVICE_URL}/user/:id`
// with only the changed fields — never Postgres directly. Filling a blank is
// a plain save; replacing a value, or a phone another person already has, is
// a warning the person confirms. A phone that is the student's login (their
// AF ID is their phone) is never changed here. The change is written into
// that call's alumni history note ("Contact: Phone old → new"), so the old
// value is kept.

/** What the form sends: the values as typed, and the ones it showed (to catch someone else's change meanwhile). */
export interface ContactEdit {
  typed: Contact;
  /** The contact as the person saw it; required when anything is typed. */
  before?: Contact;
}

export type PreparedContact =
  | { ok: true; changes: ContactChange[]; warnings: Issue[] }
  | { ok: false; status: number; error: string; fieldErrors?: Record<string, string> };

const LABEL = new Map(CONTACT_FIELDS.map((f) => [f.key, f.label]));

/** The user's contact as stored now (untrimmed; compared with `sameContact`). */
async function loadUserContact(userId: string): Promise<Contact | null> {
  const [row] = await query<Record<ContactKey, string | null>>(
    `SELECT phone, whatsapp_phone, email FROM "user" WHERE id = $1`,
    [userId],
  );
  return row ? Object.fromEntries(CONTACT_FIELDS.map((f) => [f.key, row[f.key] ?? ""])) : null;
}

/**
 * Does someone else already have this phone (as phone or WhatsApp)? Two
 * EXISTS, not one OR, so the phone check uses its index.
 */
async function phoneTaken(value: string, userId: string): Promise<boolean> {
  const [row] = await query<{ taken: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM "user" WHERE phone = $1 AND id <> $2)
         OR EXISTS (SELECT 1 FROM "user" WHERE whatsapp_phone = $1 AND id <> $2) AS taken`,
    [value, userId],
  );
  return Boolean(row?.taken);
}

/**
 * Is this student's phone their login? Their AF ID is their phone number
 * (NVS phone registration), so changing the phone would lock them out.
 */
async function phoneIsLogin(studentId: string): Promise<boolean> {
  const [row] = await query<{ login: boolean }>(
    `SELECT regexp_replace(COALESCE(s.student_id, ''), '[^0-9]', '', 'g') =
              regexp_replace(COALESCE(u.phone, ''), '[^0-9]', '', 'g')
            AND regexp_replace(COALESCE(u.phone, ''), '[^0-9]', '', 'g') ~ '^[6-9][0-9]{9}$' AS login
     FROM student s JOIN "user" u ON u.id = s.user_id
     WHERE s.id = $1`,
    [studentId],
  );
  return row?.login === true;
}

/** The form data plus whether its phone is locked (the student's login). */
export async function withContactLock<T extends EntryContext>(context: T): Promise<T & { phoneLocked: boolean }> {
  return { ...context, phoneLocked: await phoneIsLogin(context.ids.studentId) };
}

const issue = (key: ContactKey, id: string, message: string): Issue => ({
  id,
  level: "warning",
  field: contactFieldId(key),
  fields: [contactFieldId(key)],
  message,
});

/** Errors for the typed values (format, the login phone). */
async function contactErrors(context: EntryContext, changed: Contact): Promise<Record<string, string>> {
  const errors: Record<string, string> = {};
  for (const [key, value] of Object.entries(changed) as [ContactKey, string][]) {
    const error = contactError(key, value);
    if (error) errors[contactFieldId(key)] = error;
  }
  if (changed.phone !== undefined && !errors[contactFieldId("phone")] && (await phoneIsLogin(context.ids.studentId))) {
    errors[contactFieldId("phone")] = "This number is the student's login, so it can't be changed here.";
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

const STALE = "Someone changed this student's contact details after you opened it. Reload to see them, then try again.";

/**
 * Checks the contact fields the person changed: format, the login phone, and
 * that the values on record are still the ones they saw (`edit.before`).
 * Returns the changes and the warnings still to confirm.
 */
export async function prepareContact(context: EntryContext, edit: ContactEdit, confirmed: string[]): Promise<PreparedContact> {
  const seen = edit.before ?? {};
  const changed = changedContact(edit.typed, seen);
  if (!Object.keys(changed).length) return { ok: true, changes: [], warnings: [] };
  if (!edit.before) return { ok: false, status: 409, error: STALE };

  const fieldErrors = await contactErrors(context, changed);
  if (Object.keys(fieldErrors).length) return { ok: false, status: 400, error: "Some fields need fixing.", fieldErrors };

  const userId = context.ids.enrollmentUserId;
  const now = await loadUserContact(userId);
  if (!now) return { ok: false, status: 404, error: "No such student." };
  const keys = Object.keys(changed) as ContactKey[];
  if (keys.some((key) => !sameContact(key, now[key], seen[key]))) return { ok: false, status: 409, error: STALE };

  const changes = keys.map((key) => ({ key, label: LABEL.get(key)!, before: (now[key] ?? "").trim(), after: changed[key]! }));
  const warnings = (await contactWarnings(changes, userId)).filter((w) => !confirmed.includes(w.id));
  return { ok: true, changes, warnings };
}

/** The DB Service's reason for refusing, from its `{ errors: { field: [...] } }` body. */
function refusal(body: string): string {
  try {
    const errors = (JSON.parse(body) as { errors?: Record<string, string[] | string> }).errors ?? {};
    return Object.entries(errors).map(([field, why]) => `${field} ${[why].flat().join(", ")}`).join("; ");
  } catch {
    return "";
  }
}

/** Saves the changes on the user record through the DB Service. */
export async function writeContact(userId: string, changes: ContactChange[]): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const dbService = getDbServiceConfig();
  if (!dbService) return { ok: false, status: 503, error: "DB Service is not configured." };
  const response = await fetch(`${dbService.baseUrl}/user/${userId}`, {
    method: "PATCH",
    headers: dbService.headers,
    body: JSON.stringify(Object.fromEntries(changes.map((c) => [c.key, c.after]))),
  });
  if (response.ok) {
    forgetAlumniTables(); // the table shows phones; its stamp misses a contact saved without answers
    return { ok: true };
  }
  const text = await response.text();
  console.error("[alumni/contact] DB service error:", response.status, text.slice(0, 500));
  const why = refusal(text);
  return {
    ok: false,
    status: 502,
    error: `Couldn't save the contact details — the DB Service answered ${response.status}${why ? ` (${why})` : ""}.`,
  };
}
