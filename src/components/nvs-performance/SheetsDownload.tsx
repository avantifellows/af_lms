"use client";

// An NVS Performance download button (#553, PF-J3): the button, the names of
// the sheets the file holds beside it, and a line when the file could not be
// made. The file itself is built by the caller (from the rules' sheets).
import { useState } from "react";

import { Button } from "@/components/ui";

export default function SheetsDownload({
  label,
  sheetNames,
  onDownload,
  disabled = false,
}: {
  label: string;
  sheetNames: string[];
  /** Builds and saves the file; rejects when it cannot be made. */
  onDownload: () => Promise<void>;
  disabled?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const download = async () => {
    setFailed(false);
    try {
      await onDownload();
    } catch {
      setFailed(true);
    }
  };
  return (
    <div className="space-y-1 text-right">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <span className="text-xs text-text-muted">{sheetNames.join(" · ")}</span>
        <Button variant="secondary" disabled={disabled} onClick={() => void download()}>
          {label}
        </Button>
      </div>
      {failed && (
        <p role="alert" className="text-sm text-danger">
          Couldn&apos;t download this list. Please try again.
        </p>
      )}
    </div>
  );
}
