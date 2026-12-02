"use client";

// The header of a Test Attendance student list: its title, the list filter
// buttons and Download. Shared by the month page and the All year page so the
// two lists look and behave the same. A Download that fails says so here.

import { useState } from "react";

import { Button } from "@/components/ui";
import { PillButtons } from "@/components/ui/PillButtons";

interface StudentListHeaderProps<Value extends string> {
  title: string;
  options: readonly { value: Value; label: string }[];
  value: Value;
  onChange: (value: Value) => void;
  /** Downloads the list as it is on screen; rejects when the file cannot be made. */
  onDownload: () => Promise<void>;
}

export default function StudentListHeader<Value extends string>({
  title,
  options,
  value,
  onChange,
  onDownload,
}: StudentListHeaderProps<Value>) {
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
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-bold text-text-primary">{title}</h3>
        <div className="flex flex-wrap items-center gap-3">
          <PillButtons label="Show Students" options={options} value={value} onChange={onChange} />
          <Button variant="secondary" onClick={() => void download()}>
            Download
          </Button>
        </div>
      </div>
      {failed && (
        <p role="alert" className="text-sm text-danger">
          Couldn&apos;t download this list. Please try again.
        </p>
      )}
    </div>
  );
}
