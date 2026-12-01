"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Loader2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui";
import type { Issue } from "@/lib/alumni/checks";
import type { Values } from "@/lib/alumni/fields";
import { CONTACT_FIELDS, contactChangesInNote, type NotedContactChange } from "@/lib/alumni/contact-fields";

// "Put back" for a contact change in the history: restore doesn't touch the
// phone / WhatsApp / email (they're on the user record), so a version whose
// note says "WhatsApp: 96… → 97…" offers to save 96… again. It goes through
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
  onDone: () => void;
}

type Outcome = { ok: true } | { ok: false; error: string; warnings?: Issue[] };

async function putBack(alumniId: string, alumni: Values, version: string, change: NotedContactChange, confirmed: string[]): Promise<Outcome> {
  try {
    const r = await fetch(`/api/alumni/${encodeURIComponent(alumniId)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ values: alumni, version, confirmed, contact: { [change.key]: change.before } }),
    });
    const body = await r.json();
    if (r.ok) return { ok: true };
    const fieldError = Object.values((body?.fieldErrors ?? {}) as Record<string, string>)[0];
    return { ok: false, error: fieldError || body?.error || "Couldn't put it back.", warnings: body?.warnings };
  } catch {
    return { ok: false, error: "Couldn't put it back. Check your connection and try again." };
  }
}

const profileColumn = new Map(CONTACT_FIELDS.map((f) => [f.key, f.profile]));

export default function ContactPutBack({ notes, alumniId, alumni, version, profile, phoneLocked, canEdit, onDone }: Props) {
  const changes = contactChangesInNote(notes);
  if (!changes.length) return null;
  return (
    <ul aria-label="Contact details changed in this version" className="space-y-1.5 rounded-lg border border-border px-3 py-2 text-xs">
      {changes.map((c) => (
        <PutBackRow
          key={c.key}
          change={c}
          now={profile[profileColumn.get(c.key)!] ?? ""}
          locked={!canEdit || (c.key === "phone" && Boolean(phoneLocked))}
          onPutBack={(confirmed) => putBack(alumniId, alumni, version, c, confirmed)}
          onDone={onDone}
        />
      ))}
    </ul>
  );
}

function PutBackRow({ change, now, locked, onPutBack, onDone }: {
  change: NotedContactChange;
  now: string;
  locked: boolean;
  onPutBack: (confirmed: string[]) => Promise<Outcome>;
  onDone: () => void;
}) {
  /** Warnings the server asked to confirm (a number another student has, say). */
  const [asking, setAsking] = useState<Issue[] | null>(null);
  const [busy, setBusy] = useState(false);
  const isBack = now === change.before;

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
        <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => send([])}>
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
