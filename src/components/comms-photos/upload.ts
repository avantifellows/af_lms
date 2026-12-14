// Browser side of a centre photo upload (lms-photos): a ~400px JPEG preview
// made here (so the server needs no image library), presigned PUTs straight to
// S3 for the original and the preview, then the record call.

export const PHOTO_ACCEPT = "image/jpeg,image/png,image/webp,image/heic";
const PREVIEW_EDGE = 400;

type Place = { kind: "school" | "centre"; id: number };

// The page a photo is uploaded on decides where it is filed (the server works
// it out; an event photo is filed where its event is).
export type PhotoTarget =
  | { kind: "student_portrait"; place: Place; studentId: number; variant: string }
  | { kind: "event"; place: Place; eventId: number };

async function readJson(res: Response): Promise<Record<string, unknown>> {
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

async function errorOf(res: Response, fallback: string): Promise<Error> {
  const body = await readJson(res);
  return new Error(typeof body.error === "string" ? body.error : fallback);
}

// The image's size and a small JPEG preview; nulls when the browser can't
// decode it (HEIC on most browsers): the photo still uploads, without preview.
async function makePreview(
  file: Blob,
): Promise<{ preview: Blob | null; width: number | null; height: number | null }> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, PREVIEW_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const preview = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8));
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return { preview, ...size };
  } catch {
    return { preview: null, width: null, height: null };
  }
}

async function put(url: string, body: Blob, contentType: string): Promise<void> {
  const res = await fetch(url, { method: "PUT", body, headers: { "Content-Type": contentType } });
  if (!res.ok) throw new Error("The upload didn't finish. Try again.");
}

export async function uploadPhoto(
  file: File,
  target: PhotoTarget,
  details: { description?: string; takenOn?: string } = {},
): Promise<number> {
  const issued = await fetch("/api/comms-photos/upload-url", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ placeKind: target.place.kind, placeId: target.place.id, mimeType: file.type, byteSize: file.size }),
  });
  if (!issued.ok) throw await errorOf(issued, "Couldn't start the upload.");
  const { fileId, uploadUrl, previewUploadUrl } = (await issued.json()) as {
    fileId: string;
    uploadUrl: string;
    previewUploadUrl: string;
  };
  const { preview, width, height } = await makePreview(file);
  await put(uploadUrl, file, file.type);
  if (preview) await put(previewUploadUrl, preview, "image/jpeg");

  const recorded = await fetch("/api/comms-photos", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...(target.kind === "event"
        ? { kind: target.kind, eventId: target.eventId }
        : { kind: target.kind, studentId: target.studentId, variant: target.variant }),
      placeKind: target.place.kind,
      placeId: target.place.id,
      fileId,
      mimeType: file.type,
      width,
      height,
      ...details,
    }),
  });
  if (!recorded.ok) throw await errorOf(recorded, "Couldn't save the photo.");
  return Number((await recorded.json()).id);
}

// Whether this browser can hand photo files to the phone's share sheet
// (Discord, WhatsApp…). Desktop browsers mostly can't; the button then hides.
export function canShareFiles(files: File[]): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.canShare === "function" &&
    files.length > 0 &&
    navigator.canShare({ files })
  );
}

export async function sharePhotos(files: File[], text: string): Promise<void> {
  try {
    await navigator.share({ files, text });
  } catch (err) {
    if ((err as Error)?.name !== "AbortError") throw err;
  }
}
