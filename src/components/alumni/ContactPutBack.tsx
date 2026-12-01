"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Loader2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui";
import type { Issue } from "@/lib/alumni/checks";
import type { Values } from "@/lib/alumni/fields";
import {
  contactChangesInNote, contactFromProfile, sameContact, type Contact, type ContactChange,
} from "@/lib/alumni/contact-fields";

// "Put back" for a contact change in the history: restore doesn't touch the
// phone / WhatsApp / email (they're on the user record), so a version whose
// note says "Contact: WhatsApp 96… → 97…" offers to save 96… again. It goes through
// the normal alumni save with only that contact field, so the server runs the
// same checks (login phone, someone else's number, changed meanwhile) and
// writes a new history row.

interface Props {
  notes: string;
  alumniId: string;
  /** The record as it is now, and its version (the save sends them back unchanged). */
  alumni: Values;
  version: string;
  profile: Values;
  phoneLocked?: boolean;
  canEdit: boolean;
  /** The form has changes not saved yet: putting back reloads it, so they'd be lost. */
  unsaved?: boolean;
  onDone: () => void;
}

type Outcome = { ok: true } | { ok: false; error: string; warnings?: Issue[] };

async function putBack(
  alumniId: string,
  record: { alumni: Values; version: string; contact: Contact },
  change: ContactChange,
  confirmed: string[],
): Promise<Outcome> {
  try {
    const r = await fetch(`/api/alumni/${encodeURIComponent(alumniId)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        values: record.alumni,
        version: record.version,
        confirmed,
        contact: { [change.key]: change.before },
        contactBefore: record.contact,
      }),
    });
    const body = await r.json();
    if (r.ok) return { ok: true };
    const fieldError = Object.values((body?.fieldErrors ?? {}) as Record<string, string>)[0];
    return { ok: false, error: fieldError || body?.error || "Couldn't put it back.", warnings: body?.warnings };
  } catch {
    return { ok: false, error: "Couldn't put it back. Check your connection and try again." };
  }
}

/** Asked first when the form has unsaved changes (the server ignores this id). */
const UNSAVED: Issue = {
  id: "unsaved-form", level: "warning", field: "", fields: [], message: "Your unsaved changes in the form will be lost.",
};

export default function ContactPutBack({ notes, alumniId, alumni, version, profile, phoneLocked, canEdit, unsaved, onDone }: Props) {
  const changes = contactChangesInNote(notes);
  if (!changes.length) return null;
  const record = { alumni, version, contact: contactFromProfile(profile) };
  return (
    <ul aria-label="Contact details changed in this version" className="space-y-1.5 rounded-lg border border-border px-3 py-2 text-xs">
      {changes.map((c) => (
        <PutBackRow
          key={c.key}
          change={c}
          now={record.contact[c.key] ?? ""}
          locked={!canEdit || (c.key === "phone" && Boolean(phoneLocked))}
          firstAsk={unsaved ? [UNSAVED] : null}
          onPutBack={(confirmed) => putBack(alumniId, record, c, confirmed)}
          onDone={onDone}
        />
      ))}
    </ul>
  );
}

function PutBackRow({ change, now, locked, firstAsk, onPutBack, onDone }: {
  change: ContactChange;
  now: string;
  locked: boolean;
  /** Asked before anything is sent (unsaved form changes). */
  firstAsk: Issue[] | null;
  onPutBack: (confirmed: string[]) => Promise<Outcome>;
  onDone: () => void;
}) {
  /** Warnings the server asked to confirm (a number another student has, say). */
  const [asking, setAsking] = useState<Issue[] | null>(null);
  const [busy, setBusy] = useState(false);
  const isBack = sameContact(change.key, now, change.before);

  const send = async (confirmed: string[]) => {
    setBusy(true);
    const result = await onPutBack(confirmed);
    setBusy(false);
    if (result.ok) {
      toast.success(`${change.label} put back to ${change.before}`);
      onDone();
    } else if (result.warnings?.length) setAsking(result.warnings);
    else toast.error(result.error);
  };

  return (
    <li className="flex flex-wrap items-center gap-2">
      <span>
        <span className="font-medium text-text-secondary">{change.label}:</span>{" "}
        <span className="text-text-muted line-through">{change.before}</span> → <span className="font-semibold">{change.after}</span>
      </span>
      {isBack && <span className="text-text-muted">· it&apos;s {change.before} now</span>}
      {!isBack && !locked && !asking && (
        <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => (firstAsk ? setAsking(firstAsk) : send([]))}>
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <RotateCcw className="h-3.5 w-3.5" aria-hidden />}
          Put back {change.before}
        </Button>
      )}
      {asking && (
        <span className="flex flex-wrap items-center gap-2 text-warning-text">
          {asking.map((w) => w.message).join(" ")}
          <Button type="button" size="sm" disabled={busy} onClick={() => send(asking.map((w) => w.id))}>
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />} Yes, put back
          </Button>
          <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => setAsking(null)}>
            Cancel
          </Button>
        </span>
      )}
    </li>
  );
}
