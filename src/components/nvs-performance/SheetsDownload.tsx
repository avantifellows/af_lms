"use client";

// An NVS Performance download button (#553, PF-J3): the button, the names of
// the sheets the file holds beside it, and a line when the file could not be
// made. The file itself is built by the caller (from the rules' sheets). While
// the file is being made the button is busy ("Downloading…") and a second
// click is ignored. A note (why the button is off, say) can sit under it.
import { useRef, useState, type ReactNode } from "react";

import { Button } from "@/components/ui";

export default function SheetsDownload({
  label,
  sheetNames,
  onDownload,
  disabled = false,
  note,
}: {
  label: string;
  sheetNames: string[];
  /** Builds and saves the file; rejects when it cannot be made. */
  onDownload: () => Promise<void>;
  disabled?: boolean;
  /** A line under the button, e.g. why it is off. */
  note?: ReactNode;
}) {
  const [failed, setFailed] = useState(false);
  const [downloading, setDownloading] = useState(false);
  // State lands on the next render; the ref stops a second click in the same tick.
  const inFlight = useRef(false);
  const download = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setDownloading(true);
    setFailed(false);
    try {
      await onDownload();
    } catch {
      setFailed(true);
    } finally {
      inFlight.current = false;
      setDownloading(false);
    }
  };
  return (
    <div className="space-y-1 text-right">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <span className="text-xs text-text-muted">{sheetNames.join(" · ")}</span>
        <Button
          variant="secondary"
          disabled={disabled || downloading}
          aria-busy={downloading || undefined}
          onClick={() => void download()}
        >
          {downloading ? "Downloading…" : label}
        </Button>
      </div>
      {note}
      {failed && (
        <p role="alert" className="text-sm text-danger">
          Couldn&apos;t download this list. Please try again.
        </p>
      )}
    </div>
  );
}
