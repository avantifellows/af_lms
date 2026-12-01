"use client";

import { useRef } from "react";
import { ExternalLink, FileText, Image as ImageIcon, Upload } from "lucide-react";
import { Button } from "@/components/ui";
import {
  ACK_FILE_ACCEPT,
  ACK_PDF_MIME,
  formatAcknowledgementDate,
  useAcknowledgementSlotControls,
  type PickedAckFile,
} from "@/lib/exam-acknowledgement-file";
import {
  acknowledgementLabel,
  type ExamAcknowledgement,
} from "@/lib/exam-acknowledgements";

interface ExamAcknowledgementSlotProps {
  studentId: number;
  recordId: number;
  examName: string;
  /** The sitting (JEE Mains Session 1 or 2), or null for an exam without sessions. */
  session: number | null;
  acknowledgement: ExamAcknowledgement | undefined;
  /** The slot's new acknowledgement after an upload, or null after a removal. */
  onChange: (acknowledgement: ExamAcknowledgement | null) => void;
}

async function postAcknowledgement(
  studentId: number,
  recordId: number,
  session: number | null,
  picked: PickedAckFile,
): Promise<{ ok: true; acknowledgement: ExamAcknowledgement } | { ok: false; error: string }> {
  const form = new FormData();
  if (session !== null) form.set("exam_session", String(session));
  form.set("page_1", picked.blob, picked.name);
  try {
    const res = await fetch(
      `/api/students/${studentId}/exam-records/${recordId}/acknowledgement`,
      { method: "POST", body: form },
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: data.error || `Upload failed (${res.status})` };
    }
    return { ok: true, acknowledgement: data as ExamAcknowledgement };
  } catch {
    return { ok: false, error: "Network error — please try again." };
  }
}

async function deleteAcknowledgement(
  studentId: number,
  recordId: number,
  documentId: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const res = await fetch(
      `/api/students/${studentId}/exam-records/${recordId}/acknowledgement?document_id=${documentId}`,
      { method: "DELETE" },
    );
    if (!res.ok && res.status !== 404) {
      const data = await res.json().catch(() => ({}));
      return { ok: false, error: data.error || `Could not remove (${res.status})` };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: "Network error — please try again." };
  }
}

function StoredActions({
  targetLabel,
  busy,
  confirmRemove,
  onReplace,
  onRequestRemove,
  onConfirmRemove,
  onKeep,
}: {
  targetLabel: string;
  busy: boolean;
  confirmRemove: boolean;
  onReplace: () => void;
  onRequestRemove: () => void;
  onConfirmRemove: () => void;
  onKeep: () => void;
}) {
  if (confirmRemove) {
    return (
      <div className="flex items-center gap-1">
        <Button
          variant="danger-ghost"
          size="sm"
          disabled={busy}
          onClick={onConfirmRemove}
          aria-label={`Confirm removing ${targetLabel}`}
        >
          {busy ? "Removing…" : "Confirm remove"}
        </Button>
        <Button variant="ghost" size="sm" onClick={onKeep}>
          Keep
        </Button>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-1">
      <Button
        variant="ghost"
        size="sm"
        disabled={busy}
        onClick={onReplace}
        aria-label={`Replace ${targetLabel}`}
      >
        Replace
      </Button>
      <Button
        variant="danger-ghost"
        size="sm"
        disabled={busy}
        onClick={onRequestRemove}
        aria-label={`Remove ${targetLabel}`}
      >
        Remove
      </Button>
    </div>
  );
}

function StoredAcknowledgementMeta({
  studentId,
  acknowledgement,
  targetLabel,
}: {
  studentId: number;
  acknowledgement: ExamAcknowledgement;
  targetLabel: string;
}) {
  const firstPage = acknowledgement.pages[0];
  const isPdf = firstPage?.mime_type === ACK_PDF_MIME;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      {isPdf ? (
        <FileText className="h-4 w-4 text-accent" aria-hidden="true" />
      ) : (
        <ImageIcon className="h-4 w-4 text-accent" aria-hidden="true" />
      )}
      <span className="font-mono text-xs text-text-muted">
        {formatAcknowledgementDate(acknowledgement.uploaded_at)} · {acknowledgement.uploaded_by}
      </span>
      <a
        href={`/api/students/${studentId}/documents/${acknowledgement.id}/page/${
          firstPage?.page_number ?? 1
        }`}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`Open ${targetLabel}`}
        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-border bg-bg-card px-2 text-xs font-bold text-accent hover:bg-hover-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
      >
        Open
        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
      </a>
    </div>
  );
}

function PickedFileControls({
  pickedName,
  replacesCurrent,
  targetLabel,
  busy,
  onUpload,
  onCancel,
}: {
  pickedName: string;
  replacesCurrent: boolean;
  targetLabel: string;
  busy: boolean;
  onUpload: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <span className="text-xs text-text-muted">
        {pickedName}
        {replacesCurrent ? " · replaces the current one" : ""}
      </span>
      <Button
        variant="primary"
        size="sm"
        disabled={busy}
        onClick={onUpload}
        aria-label={`Save ${targetLabel}`}
      >
        {busy ? "Uploading…" : "Upload"}
      </Button>
      <Button variant="ghost" size="sm" disabled={busy} onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}

function useAcknowledgementSlot({
  studentId,
  recordId,
  session,
  acknowledgement,
  onChange,
}: Pick<
  ExamAcknowledgementSlotProps,
  "studentId" | "recordId" | "session" | "acknowledgement" | "onChange"
>) {
  return useAcknowledgementSlotControls({
    performUpload: async (picked) => {
      const result = await postAcknowledgement(studentId, recordId, session, picked);
      if (!result.ok) return result;
      onChange(result.acknowledgement);
      return { ok: true };
    },
    performRemove: async () => {
      if (!acknowledgement) return { ok: true };
      const result = await deleteAcknowledgement(studentId, recordId, acknowledgement.id);
      if (!result.ok) return result;
      onChange(null);
      return { ok: true };
    },
  });
}

/**
 * One acknowledgement slot under an exam on the Exams tab: the stored file
 * (one photo or PDF) to open, Replace and Remove; or, when none is stored, an
 * upload. Uploads and removals take effect immediately — they
 * don't wait for Save Exams.
 */
export function ExamAcknowledgementSlot({
  studentId,
  recordId,
  examName,
  session,
  acknowledgement,
  onChange,
}: ExamAcknowledgementSlotProps) {
  const label = acknowledgementLabel(session);
  const targetLabel = `${examName} ${label.toLowerCase()}`;
  const inputRef = useRef<HTMLInputElement>(null);
  const {
    picked,
    setPicked,
    busy,
    confirmRemove,
    setConfirmRemove,
    error,
    onPick,
    upload,
    remove,
  } = useAcknowledgementSlot({ studentId, recordId, session, acknowledgement, onChange });

  const showStored = Boolean(acknowledgement && !picked);

  return (
    <div
      className="rounded-lg border border-border bg-bg-card-alt p-3"
      data-testid={`ack-slot-${recordId}-${session ?? "single"}`}
    >
      <input
        ref={inputRef}
        type="file"
        accept={ACK_FILE_ACCEPT}
        className="hidden"
        onChange={(event) => void onPick(event)}
        aria-label={`Choose ${targetLabel} file`}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium text-text-secondary">{label}</p>
        {showStored && (
          <StoredActions
            targetLabel={targetLabel}
            busy={busy}
            confirmRemove={confirmRemove}
            onReplace={() => inputRef.current?.click()}
            onRequestRemove={() => setConfirmRemove(true)}
            onConfirmRemove={() => void remove()}
            onKeep={() => setConfirmRemove(false)}
          />
        )}
      </div>

      {showStored && acknowledgement && (
        <StoredAcknowledgementMeta
          studentId={studentId}
          acknowledgement={acknowledgement}
          targetLabel={targetLabel}
        />
      )}

      {!acknowledgement && !picked && (
        <Button
          variant="ghost"
          size="sm"
          className="mt-2"
          onClick={() => inputRef.current?.click()}
          aria-label={`Upload ${targetLabel}`}
        >
          <Upload className="mr-1.5 h-4 w-4" aria-hidden="true" />
          Upload photo or PDF
        </Button>
      )}

      {picked && (
        <PickedFileControls
          pickedName={picked.name}
          replacesCurrent={Boolean(acknowledgement)}
          targetLabel={targetLabel}
          busy={busy}
          onUpload={() => void upload()}
          onCancel={() => setPicked(null)}
        />
      )}

      {error && (
        <p role="alert" className="mt-2 text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
