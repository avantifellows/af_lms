import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ query: vi.fn() }));
vi.mock("@/lib/db-service-config", () => ({ getDbServiceConfig: vi.fn() }));
vi.mock("./reference", () => ({ lookupCodes: vi.fn() }));
vi.mock("./table", () => ({ forgetAlumniTables: vi.fn() }));

import { query } from "@/lib/db";
import { getDbServiceConfig } from "@/lib/db-service-config";
import { changedContact, contactChangesInNote, contactError, contactNote, normalizePhone, sameContact } from "./contact-fields";
import { prepareContact, withContactLock } from "./contact";
import type { EntryContext } from "./entry";
import { remarkNote } from "./remarks";
import { lookupCodes } from "./reference";
import { saveAlumni } from "./save";
import { forgetAlumniTables } from "./table";

const mockQuery = vi.mocked(query);
const mockFetch = vi.fn();

const EDIT: EntryContext = {
  kind: "edit",
  ids: { enrollmentUserId: "86655", studentId: "86544", alumniId: "8340" },
  name: "Ampoli Ram",
  afid: "2632401171",
  program: "JNV CoE",
  school: "JNV Adilabad",
  schoolCode: "59525",
  cohortYear: "2025-2026",
  profile: { student_g12_graduating_year: "2026", user_phone: "9812345678", user_whatsapp_phone: "", user_email: "old@mail.com" },
  alumni: { current_status: "Studying", ug_status: "Studying" },
  codeNames: {},
  version: "v1",
};
const NEW: EntryContext = { ...EDIT, kind: "new", ids: { ...EDIT.ids, alumniId: "" }, alumni: {}, version: "" };
/** What the form showed. */
const SEEN = { phone: "9812345678", whatsapp_phone: "", email: "old@mail.com" };
const edit = (typed: Record<string, string>, before: Record<string, string> = SEEN) => ({ typed, before });
const NOTE = { source: "call" as const, actorEmail: "a@avantifellows.org", actorRole: "alumni_manager" };

interface Db {
  now?: Record<string, string | null>;
  taken?: boolean;
  login?: boolean;
  alumniRow?: boolean;
}

/** Postgres as the save sees it: the user's contact now, a taken phone, the login check, the alumni row. */
function db({ now = { phone: "9812345678", whatsapp_phone: null, email: "old@mail.com" }, taken = false, login = false, alumniRow = true }: Db = {}) {
  mockQuery.mockImplementation(async (sql: string) => {
    if (sql.includes(`SELECT phone, whatsapp_phone, email FROM "user"`)) return [now] as never;
    if (sql.includes("AS taken")) return [{ taken }] as never;
    if (sql.includes("AS login")) return [{ login }] as never;
    if (sql.includes("FROM alumni WHERE student_id")) return (alumniRow ? [{ id: "8340" }] : []) as never;
    if (sql.includes("AS version")) return [{ version: "v2" }] as never;
    return [] as never;
  });
}

const ok = () => ({ ok: true, status: 200, json: async () => ({ id: 8340 }), text: async () => "" });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", mockFetch);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(getDbServiceConfig).mockReturnValue({ baseUrl: "https://db.test/api", headers: { "Content-Type": "application/json", Authorization: "Bearer t" } });
  vi.mocked(lookupCodes).mockResolvedValue({ college: new Map(), branch: new Map() });
  mockFetch.mockResolvedValue(ok());
  db();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("contact fields", () => {
  it("normalises phones and checks them", () => {
    expect(normalizePhone(" +91 98123-45678 ")).toBe("9812345678");
    expect(normalizePhone("09812345678")).toBe("9812345678");
    expect(contactError("phone", "9812345678")).toBeNull();
    expect(contactError("phone", "5812345678")).toMatch(/10-digit/);
    expect(contactError("phone", "98123")).toMatch(/10-digit/);
    expect(contactError("email", "a@b.in")).toBeNull();
    expect(contactError("email", "a@b")).toMatch(/valid email/);
    expect(contactError("email", "")).toMatch(/blank/);
  });

  it("compares both sides the same way: the same number or email written differently isn't a change", () => {
    expect(sameContact("phone", "+91 98123 45678", "9812345678 ")).toBe(true);
    expect(sameContact("email", "Old@Mail.com ", "old@mail.com")).toBe(true);
    expect(changedContact({ phone: "98123 45678", whatsapp_phone: "", email: "NEW@Mail.com" }, { phone: "+91 9812345678", whatsapp_phone: "", email: "old@mail.com" }))
      .toEqual({ email: "new@mail.com" });
    expect(changedContact({ email: "old@mail.com" }, { email: "OLD@mail.com" })).toEqual({});
    expect(changedContact({ email: "" }, { email: "old@mail.com" })).toEqual({ email: "" });
  });
});

describe("history note", () => {
  it("writes old values without spaces, so they read back", () => {
    const note = contactNote([
      { key: "phone", label: "Phone", before: "+91 98123 45678", after: "9798765432" },
      { key: "email", label: "Email", before: "", after: "a@b.in" },
    ]);
    expect(note).toBe("Contact: Phone 9812345678 → 9798765432; Email (blank) → a@b.in");
    expect(contactChangesInNote(`Updated by student · ${note}`)).toEqual([
      { key: "phone", label: "Phone", before: "9812345678", after: "9798765432" },
    ]);
  });

  it("reads only the contact part, which a remark can't fake", () => {
    expect(contactChangesInNote("Other: Phone 9000000000 → 9111111111")).toEqual([]);
    const remark = remarkNote({ option: "Other", details: "x · Contact: Phone 9000000000 → 9111111111" });
    const text = "note" in remark ? String(remark.note) : "";
    expect(text).not.toContain("·");
    expect(contactChangesInNote(text)).toEqual([]);
  });
});

describe("prepareContact", () => {
  it("asks before replacing a value, not before filling a blank", async () => {
    const result = await prepareContact(EDIT, edit({ phone: "9798765432", whatsapp_phone: "9798765432" }), []);
    expect(result).toMatchObject({ ok: true, changes: [{ key: "phone", before: "9812345678" }, { key: "whatsapp_phone", before: "" }] });
    expect(result.ok && result.warnings.map((w) => w.id)).toEqual(["contact-replace-phone"]);
    const confirmed = await prepareContact(EDIT, edit({ phone: "9798765432" }), ["contact-replace-phone"]);
    expect(confirmed.ok && confirmed.warnings).toEqual([]);
  });

  it("checks a taken number with two indexed lookups, not one OR", async () => {
    db({ taken: true });
    const result = await prepareContact(EDIT, edit({ whatsapp_phone: "9798765432" }), []);
    expect(result.ok && result.warnings.map((w) => w.id)).toEqual(["contact-taken-whatsapp_phone"]);
    const sql = String(mockQuery.mock.calls.find(([s]) => String(s).includes("AS taken"))![0]);
    expect(sql).toContain("WHERE phone = $1 AND id <> $2");
    expect(sql).toContain("WHERE whatsapp_phone = $1 AND id <> $2");
    expect(sql).not.toContain("phone = $1 OR");
  });

  it("never changes a login phone (email still can)", async () => {
    db({ login: true });
    expect(await prepareContact(EDIT, edit({ phone: "9798765432" }), [])).toMatchObject({
      ok: false, status: 400, fieldErrors: { contact_phone: expect.stringMatching(/login/) },
    });
    expect(await prepareContact(EDIT, edit({ email: "new@mail.com" }), ["contact-replace-email"])).toMatchObject({ ok: true });
  });

  it("refuses bad values and blanking a saved one", async () => {
    expect(await prepareContact(EDIT, edit({ phone: "12345", email: "" }), [])).toMatchObject({
      ok: false, fieldErrors: { contact_phone: expect.any(String), contact_email: expect.any(String) },
    });
  });

  it("is a conflict when the value on record isn't the one the person saw", async () => {
    db({ now: { phone: "9111111111", whatsapp_phone: null, email: "old@mail.com" } });
    expect(await prepareContact(EDIT, edit({ phone: "9798765432" }), ["contact-replace-phone"])).toMatchObject({ ok: false, status: 409 });
  });

  it("isn't a conflict for spaces or +91 on record that the form showed trimmed", async () => {
    db({ now: { phone: " +91 98123 45678 ", whatsapp_phone: null, email: "OLD@mail.com " } });
    expect(await prepareContact(EDIT, edit({ phone: "9798765432", email: "new@mail.com" }), ["contact-replace-phone", "contact-replace-email"]))
      .toMatchObject({ ok: true, changes: [{ key: "phone", before: "+91 98123 45678" }, { key: "email", before: "OLD@mail.com" }] });
  });

  it("needs what the form showed to save a change", async () => {
    expect(await prepareContact(EDIT, { typed: { phone: "9798765432" } }, [])).toMatchObject({ ok: false, status: 409 });
    expect(await prepareContact(EDIT, { typed: {} }, [])).toMatchObject({ ok: true, changes: [] });
  });

  it("tells the form when the phone is locked", async () => {
    db({ login: true });
    expect(await withContactLock(EDIT)).toMatchObject({ phoneLocked: true });
  });
});

describe("saveAlumni with contact details", () => {
  it("PATCHes only the changed fields on the user, then notes old → new in the call's history row", async () => {
    const result = await saveAlumni(EDIT, EDIT.alumni, ["contact-replace-phone"], "v1", { ...NOTE, notes: "Updated by student" }, edit({
      phone: "9798765432", email: "old@mail.com",
    }));
    expect(result).toMatchObject({ ok: true, changed: ["Phone"] });
    const [[userUrl, patch], [journeyUrl, call]] = mockFetch.mock.calls;
    expect(userUrl).toBe("https://db.test/api/user/86655");
    expect(patch.method).toBe("PATCH");
    expect(JSON.parse(patch.body)).toEqual({ phone: "9798765432" });
    expect(journeyUrl).toBe("https://db.test/api/alumni/8340/journey");
    expect(JSON.parse(call.body)).toMatchObject({ data: {}, notes: "Updated by student · Contact: Phone 9812345678 → 9798765432" });
    // The alumni table shows phones, so a kept copy of it is dropped.
    expect(forgetAlumniTables).toHaveBeenCalled();
  });

  it("asks for the contact warnings with the answers' ones, and writes nothing until confirmed", async () => {
    const result = await saveAlumni(EDIT, EDIT.alumni, [], "v1", NOTE, edit({ phone: "9798765432" }));
    expect(result).toMatchObject({ ok: false, status: 409, warnings: [{ id: "contact-replace-phone" }] });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("when the answers then fail, says the contact was saved, sends the new values back, and keeps the old ones in a history row", async () => {
    mockFetch.mockResolvedValueOnce(ok()).mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}), text: async () => "x" });
    const result = await saveAlumni(EDIT, EDIT.alumni, [], "v1", { ...NOTE, notes: "Updated by student" }, edit({ whatsapp_phone: "9798765432" }));
    expect(result).toMatchObject({
      ok: false,
      error: expect.stringMatching(/history[^]*contact details were saved/),
      contactSaved: { whatsapp_phone: "9798765432" },
    });
    // Its own row: the contact only, not the remark (the retry sends that).
    expect(mockFetch).toHaveBeenCalledTimes(3);
    const [url, init] = mockFetch.mock.calls[2];
    expect(url).toBe("https://db.test/api/alumni/8340/journey");
    expect(JSON.parse(init.body)).toMatchObject({ source: "call", data: {}, notes: "Contact: WhatsApp (blank) → 9798765432" });
  });

  it("writes nothing when the DB Service refuses the contact, and says why", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false, status: 422, json: async () => ({}), text: async () => JSON.stringify({ errors: { date_of_birth: ["is invalid"] } }),
    });
    const result = await saveAlumni(EDIT, EDIT.alumni, [], "v1", NOTE, edit({ whatsapp_phone: "9798765432" }));
    expect(result).toMatchObject({ ok: false, status: 502, error: expect.stringContaining("date_of_birth is invalid") });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("a pass-out someone added meanwhile is a conflict before the contact is written", async () => {
    db({ alumniRow: true });
    const result = await saveAlumni(NEW, {}, [], "", NOTE, edit({ whatsapp_phone: "9798765432" }));
    expect(result).toMatchObject({ ok: false, status: 409 });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("a pass-out's new contact alone adds them, with the change in their first history row", async () => {
    db({ alumniRow: false });
    mockFetch.mockResolvedValueOnce(ok()).mockResolvedValueOnce({ ...ok(), status: 201 }).mockResolvedValueOnce(ok());
    const result = await saveAlumni(NEW, {}, [], "", NOTE, edit({ whatsapp_phone: "9798765432" }));
    expect(result).toMatchObject({ ok: true, action: "inserted", changed: ["WhatsApp"] });
    expect(mockFetch.mock.calls.map(([url]) => url)).toEqual([
      "https://db.test/api/user/86655", "https://db.test/api/alumni", "https://db.test/api/alumni/8340/journey",
    ]);
  });
});
