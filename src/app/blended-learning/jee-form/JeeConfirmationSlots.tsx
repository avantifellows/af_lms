"use client";

import { useRef } from "react";
import { ExternalLink, FileText, Image as ImageIcon, Upload } from "lucide-react";

import { Button } from "@/components/ui";
import { JEE_FORM_EXAM, type JeeFormView } from "@/lib/blended-learning-jee-form-input";
import {
  ACK_FILE_ACCEPT,
  ACK_PDF_MIME,
  formatAcknowledgementDate,
  useAcknowledgementSlotControls,
  type PickedAckFile,
} from "@/lib/exam-acknowledgement-file";
import { acknowledgementSlots, type ExamAcknowledgement } from "@/lib/exam-acknowledgements";

// Per-session exam acknowledgement slots on the Blended Learning JEE Form tab.
// One file per session (photo or PDF); uploads and removals go directly to
// `/api/blended-learning/students/[id]/jee-form/confirmation?session=N` without
// waiting for the form Save button. Uploads from teachers (Exams tab) and from
// Mentors look identical.

function confirmationHref(studentId: number, session: number): string {
  return `/api/blended-learning/students/${studentId}/jee-form/confirmation?session=${session}`;
}

type SlotMutationResult =
  | { ok: true; form: JeeFormView | null; acknowledgement?: ExamAcknowledgement }
  | { ok: false; error: string };

async function postSessionFile(
  studentId: number,
  session: number,
  picked: PickedAckFile,
): Promise<SlotMutationResult> {
  const body = new FormData();
  body.set("page_1", picked.blob, picked.name);
  try {
    const res = await fetch(confirmationHref(studentId, session), { method: "POST", body });
    const data = (await res.json().catch(() => ({}))) as {
      acknowledgement?: ExamAcknowledgement;
      form?: JeeFormView | null;
      error?: string;
    };
    if (!res.ok) return { ok: false, error: data.error || `Upload failed (${res.status})` };
    return { ok: true, form: data.form ?? null, acknowledgement: data.acknowledgement };
  } catch {
    return { ok: false, error: "Network error — please try again." };
  }
}

async function deleteSessionFile(studentId: number, session: number): Promise<SlotMutationResult> {
  try {
    const res = await fetch(confirmationHref(studentId, session), { method: "DELETE" });
    if (res.status === 404) return { ok: true, form: null };
    const data = (await res.json().catch(() => ({}))) as { form?: JeeFormView | null; error?: string };
    if (!res.ok) return { ok: false, error: data.error || `Could not remove (${res.status})` };
    return { ok: true, form: data.form ?? null };
  } catch {
    return { ok: false, error: "Network error — please try again." };
  }
}

function StoredLine({
  studentId,
  session,
  acknowledgement,
}: {
  studentId: number;
  session: number;
  acknowledgement: ExamAcknowledgement;
}) {
  const isPdf = acknowledgement.pages[0]?.mime_type === ACK_PDF_MIME;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
      <a
        href={confirmationHref(studentId, session)}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex min-h-11 items-center gap-1.5 font-bold text-accent underline-offset-2 hover:text-accent-hover hover:underline sm:min-h-0"
      >
        {isPdf ? (
          <FileText aria-hidden="true" className="h-4 w-4 shrink-0" />
        ) : (
          <ImageIcon aria-hidden="true" className="h-4 w-4 shrink-0" />
        )}
        View
        <ExternalLink aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
      </a>
      <span className="min-w-0 break-all font-mono text-xs text-text-muted">
        {formatAcknowledgementDate(acknowledgement.uploaded_at)} · {acknowledgement.uploaded_by}
      </span>
    </div>
  );
}

function StoredSlotActions({
  session,
  busy,
  confirmRemove,
  onReplace,
  onRequestRemove,
  onConfirmRemove,
  onKeep,
}: {
  session: number;
  busy: boolean;
  confirmRemove: boolean;
  onReplace: () => void;
  onRequestRemove: () => void;
  onConfirmRemove: () => void;
  onKeep: () => void;
}) {
  if (confirmRemove) {
    return (
      <div className="flex flex-wrap items-center gap-1">
        <Button
          type="button"
          variant="danger-ghost"
          size="sm"
          disabled={busy}
          onClick={onConfirmRemove}
          aria-label={`Confirm removing Session ${session} confirmation page`}
        >
          {busy ? "Removing…" : "Confirm remove"}
        </Button>
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onKeep}>
          Keep
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-1">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={busy}
        onClick={onReplace}
        aria-label={`Replace Session ${session} confirmation page`}
      >
        Replace
      </Button>
      <Button
        type="button"
        variant="danger-ghost"
        size="sm"
        disabled={busy}
        onClick={onRequestRemove}
        aria-label={`Remove Session ${session} confirmation page`}
      >
        Remove
      </Button>
    </div>
  );
}

function PickedControls({
  session,
  pickedName,
  replacesCurrent,
  busy,
  onUpload,
  onCancel,
}: {
  session: number;
  pickedName: string;
  replacesCurrent: boolean;
  busy: boolean;
  onUpload: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-2">
      <span className="min-w-0 break-all text-xs text-text-muted">
        {pickedName}
        {replacesCurrent ? " · replaces the current one" : ""}
      </span>
      <Button
        type="button"
        variant="primary"
        size="sm"
        disabled={busy}
        onClick={onUpload}
        aria-label={`Upload Session ${session} confirmation page`}
      >
        {busy ? "Uploading…" : "Upload"}
      </Button>
      <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}

function useSessionSlotState({
  studentId,
  session,
  onFormUpdated,
}: {
  studentId: number;
  session: number;
  onFormUpdated?: (form: JeeFormView) => void;
}) {
  return useAcknowledgementSlotControls({
    performUpload: async (picked) => {
      const result = await postSessionFile(studentId, session, picked);
      if (!result.ok) return result;
      if (result.form) onFormUpdated?.(result.form);
      return { ok: true };
    },
    performRemove: async () => {
      const result = await deleteSessionFile(studentId, session);
      if (!result.ok) return result;
      if (result.form) onFormUpdated?.(result.form);
      return { ok: true };
    },
  });
}

function SessionSlot({
  studentId,
  session,
  acknowledgement,
  canEdit,
  onFormUpdated,
}: {
  studentId: number;
  session: number;
  acknowledgement: ExamAcknowledgement | undefined;
  canEdit: boolean;
  onFormUpdated?: (form: JeeFormView) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const state = useSessionSlotState({ studentId, session, onFormUpdated });
  const showStored = Boolean(acknowledgement && !state.picked);

  return (
    <div
      className="rounded-lg border border-border bg-bg-card-alt px-3 py-2"
      data-testid={`jee-ack-slot-${session}`}
    >
      {canEdit && (
        <input
          ref={inputRef}
          type="file"
          accept={ACK_FILE_ACCEPT}
          className="hidden"
          onChange={(event) => void state.onPick(event)}
          aria-label={`Choose Session ${session} confirmation page`}
        />
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-bold text-text-secondary">Session {session}</span>
        {canEdit && showStored && (
          <StoredSlotActions
            session={session}
            busy={state.busy}
            confirmRemove={state.confirmRemove}
            onReplace={() => inputRef.current?.click()}
            onRequestRemove={() => state.setConfirmRemove(true)}
            onConfirmRemove={() => void state.remove()}
            onKeep={() => state.setConfirmRemove(false)}
          />
        )}
      </div>

      {showStored && acknowledgement && (
        <StoredLine studentId={studentId} session={session} acknowledgement={acknowledgement} />
      )}

      {!acknowledgement && !state.picked && (
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <span className="text-sm text-text-secondary">Not uploaded</span>
          {canEdit && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => inputRef.current?.click()}
              aria-label={`Upload Session ${session} confirmation page`}
            >
              <Upload aria-hidden="true" className="mr-1.5 h-4 w-4" />
              Upload photo or PDF
            </Button>
          )}
        </div>
      )}

      {state.picked && (
        <PickedControls
          session={session}
          pickedName={state.picked.name}
          replacesCurrent={Boolean(acknowledgement)}
          busy={state.busy}
          onUpload={() => void state.upload()}
          onCancel={() => state.setPicked(null)}
        />
      )}

      {state.error && (
        <p role="alert" className="mt-1.5 text-xs text-danger">
          {state.error}
        </p>
      )}
    </div>
  );
}

export function JeeConfirmationSlots({
  studentId,
  sessionsApplied,
  acknowledgements,
  canEdit,
  onFormUpdated,
  emptyHint,
}: {
  studentId: number;
  sessionsApplied: number[];
  acknowledgements: ExamAcknowledgement[];
  canEdit: boolean;
  onFormUpdated?: (form: JeeFormView) => void;
  emptyHint?: string;
}) {
  const slots = acknowledgementSlots(JEE_FORM_EXAM.examName, sessionsApplied).filter(
    (session): session is number => session !== null,
  );

  if (slots.length === 0) {
    return (
      <p className="text-sm text-text-secondary">
        {emptyHint ?? "Not uploaded"}
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {slots.map((session) => (
        <SessionSlot
          key={session}
          studentId={studentId}
          session={session}
          acknowledgement={acknowledgements.find((ack) => ack.exam_session === session)}
          canEdit={canEdit}
          onFormUpdated={onFormUpdated}
        />
      ))}
    </div>
  );
}
