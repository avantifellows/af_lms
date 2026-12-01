"use client";

import { useEffect, useRef, useState } from "react";
import { downscaleImage } from "@/lib/image-resize";

// Client-side file validation, photo downscaling, and shared slot state for
// exam acknowledgement slots. Limits and MIME types match the server's
// `src/lib/document-upload.ts`. Shared by the Exams tab
// (`ExamAcknowledgementSlot`) and the Blended Learning JEE form
// (`JeeConfirmationSlots`).

const MAX_ACK_PHOTO_BYTES = 10 * 1024 * 1024;
const MAX_ACK_PDF_BYTES = 5 * 1024 * 1024;
const ACK_PHOTO_MIMES: readonly string[] = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
];
export const ACK_PDF_MIME = "application/pdf";
export const ACK_FILE_ACCEPT = [...ACK_PHOTO_MIMES, ACK_PDF_MIME, ".pdf"].join(",");

export interface PickedAckFile {
  blob: Blob;
  /** The chosen file's own name, shown before the upload. */
  name: string;
}

type PickAckResult = { ok: true; picked: PickedAckFile } | { ok: false; error: string };

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(0)} MB`;
}

function validatePdf(file: File): PickAckResult {
  if (file.size > MAX_ACK_PDF_BYTES) {
    return { ok: false, error: `PDF too large. Max ${formatMb(MAX_ACK_PDF_BYTES)}.` };
  }
  return { ok: true, picked: { blob: file, name: file.name } };
}

async function processPhoto(file: File): Promise<PickAckResult> {
  if (!ACK_PHOTO_MIMES.includes(file.type)) {
    return { ok: false, error: "Choose a photo (JPEG, PNG, WebP, HEIC) or a PDF." };
  }
  if (file.size > MAX_ACK_PHOTO_BYTES) {
    return { ok: false, error: `Photo too large. Max ${formatMb(MAX_ACK_PHOTO_BYTES)}.` };
  }
  try {
    return { ok: true, picked: { blob: await downscaleImage(file), name: file.name } };
  } catch {
    return {
      ok: false,
      error:
        file.type === "image/heic"
          ? "This phone may not support HEIC in the browser. Try sharing the photo as JPEG."
          : "Could not process this image.",
    };
  }
}

/** Turn the chosen file into what the upload sends, or say why it can't. */
async function pickAcknowledgementFile(file: File): Promise<PickAckResult> {
  const isPdf = file.type === ACK_PDF_MIME || (file.type === "" && /\.pdf$/i.test(file.name));
  return isPdf ? validatePdf(file) : processPhoto(file);
}

/** Format an acknowledgement upload timestamp in IST ("01 Dec 2026"). */
export function formatAcknowledgementDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
}

/**
 * Shared client state for an exam acknowledgement upload/remove slot:
 * file picker validation + downscaling, busy flag, remove confirmation, error.
 */
export function useAcknowledgementSlotControls({
  performUpload,
  performRemove,
}: {
  performUpload: (picked: PickedAckFile) => Promise<{ ok: true } | { ok: false; error: string }>;
  performRemove: () => Promise<{ ok: true } | { ok: false; error: string }>;
}) {
  const mounted = useRef(true);
  const [picked, setPicked] = useState<PickedAckFile | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function onPick(event: React.ChangeEvent<HTMLInputElement>) {
    const list = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (list.length === 0) return;
    if (list.length > 1) {
      setError("Choose one file: a photo or a PDF.");
      return;
    }
    setError(null);
    const result = await pickAcknowledgementFile(list[0]);
    if (!mounted.current) return;
    if (result.ok) setPicked(result.picked);
    else setError(result.error);
  }

  async function upload() {
    if (!picked) return;
    setBusy(true);
    setError(null);
    const result = await performUpload(picked);
    if (!mounted.current) return;
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setPicked(null);
  }

  async function remove() {
    setBusy(true);
    setError(null);
    const result = await performRemove();
    if (!mounted.current) return;
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setConfirmRemove(false);
  }

  return {
    picked,
    setPicked,
    busy,
    confirmRemove,
    setConfirmRemove,
    error,
    onPick,
    upload,
    remove,
  };
}
