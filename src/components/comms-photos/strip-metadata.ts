// Removes what a phone writes inside a photo (location, date and time, phone
// model) before upload, without re-encoding: the pixels and the colour profile
// are kept byte for byte (lms-photos, Pritam 16 Dec 2026).
//
// - JPEG: drops APP1 (Exif, XMP) and APP13 (IPTC) segments, and the MPF index
//   with the extra images phones append after the photo (an HDR gain map, a
//   depth map), which carry their own metadata. The one Exif value that changes
//   how the photo looks, its rotation, is written back as a minimal Exif block
//   (after JFIF's APP0, which must come first).
// - PNG: drops eXIf and text chunks (tEXt, zTXt, iTXt hold XMP).
// - WebP: drops the EXIF and XMP chunks and clears their flags.
// - Anything else (HEIC) is returned unchanged.

const JPEG_SOI = 0xffd8;

export function stripMetadata(bytes: Uint8Array, mimeType: string): Uint8Array {
  try {
    if (mimeType === "image/jpeg") return stripJpeg(bytes);
    if (mimeType === "image/png") return stripPng(bytes);
    if (mimeType === "image/webp") return stripWebp(bytes);
  } catch {
    // A file we can't parse goes up as it is; the server still checks its type.
  }
  return bytes;
}

export async function stripFile(file: File): Promise<File> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const stripped = stripMetadata(bytes, file.type);
  if (stripped === bytes) return file;
  return new File([stripped as BlobPart], file.name, { type: file.type, lastModified: file.lastModified });
}

// --- JPEG ----------------------------------------------------------------------

function u16(b: Uint8Array, at: number, little = false): number {
  return little ? b[at] | (b[at + 1] << 8) : (b[at] << 8) | b[at + 1];
}

function u32(b: Uint8Array, at: number, little: boolean): number {
  return little
    ? (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0
    : ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
}

// The Exif Orientation (1–8) in an APP1 payload, or null.
export function exifOrientation(payload: Uint8Array): number | null {
  if (payload.length < 14 || String.fromCharCode(...payload.subarray(0, 4)) !== "Exif") return null;
  const tiff = 6;
  const little = payload[tiff] === 0x49;
  const ifd = tiff + u32(payload, tiff + 4, little);
  if (ifd + 2 > payload.length) return null;
  const count = u16(payload, ifd, little);
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > payload.length) return null;
    if (u16(payload, entry, little) === 0x0112) {
      const value = u16(payload, entry + 8, little);
      return value >= 1 && value <= 8 ? value : null;
    }
  }
  return null;
}

// An APP1 segment holding only the Orientation tag (big-endian TIFF).
function orientationSegment(orientation: number): Uint8Array {
  const payload = [
    0x45, 0x78, 0x69, 0x66, 0x00, 0x00, // "Exif\0\0"
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, // TIFF header, IFD0 at 8
    0x00, 0x01, // one entry
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00, // Orientation, SHORT, 1
    0x00, 0x00, 0x00, 0x00, // no next IFD
  ];
  const length = payload.length + 2;
  return Uint8Array.from([0xff, 0xe1, length >> 8, length & 0xff, ...payload]);
}

// Splits the header (SOI up to the scan) into segments, dropping metadata.
// null when the bytes aren't a well-formed JPEG header.
function jpegHeader(b: Uint8Array): { kept: Uint8Array[]; orientation: number | null; changed: boolean; scanAt: number } | null {
  const kept: Uint8Array[] = [b.subarray(0, 2)];
  let orientation: number | null = null;
  let changed = false;
  let at = 2;
  while (at + 4 <= b.length && b[at + 1] !== 0xda) {
    if (b[at] !== 0xff) return null;
    const end = at + 2 + u16(b, at + 2);
    if (end <= at + 3 || end > b.length) return null;
    const segment = b.subarray(at, end);
    if (isMetadataSegment(segment)) {
      changed = true;
      if (segment[1] === 0xe1) orientation = orientation ?? exifOrientation(segment.subarray(4));
    } else {
      kept.push(segment);
    }
    at = end;
  }
  return { kept, orientation, changed, scanAt: at };
}

// APP1 (Exif, XMP), APP13 (IPTC) and the APP2 MPF index of appended images.
function isMetadataSegment(segment: Uint8Array): boolean {
  const marker = segment[1];
  if (marker === 0xe1 || marker === 0xed) return true;
  return marker === 0xe2 && String.fromCharCode(...segment.subarray(4, 8)) === "MPF\0";
}

// Where the photo ends: the first EOI after the scan (entropy-coded data never
// holds FF D9). Anything after it is an appended image with its own metadata.
function jpegEnd(b: Uint8Array, from: number): number {
  for (let i = from; i + 1 < b.length; i++) if (b[i] === 0xff && b[i + 1] === 0xd9) return i + 2;
  return b.length;
}

function stripJpeg(b: Uint8Array): Uint8Array {
  if (u16(b, 0) !== JPEG_SOI) return b;
  const header = jpegHeader(b);
  if (!header) return b;
  const end = jpegEnd(b, header.scanAt);
  if (!header.changed && end === b.length) return b;
  const { kept, orientation } = header;
  if (orientation && orientation !== 1) {
    // JFIF's APP0 must stay first.
    kept.splice(kept[1]?.[1] === 0xe0 ? 2 : 1, 0, orientationSegment(orientation));
  }
  kept.push(b.subarray(header.scanAt, end));
  return concat(kept);
}

// --- PNG -----------------------------------------------------------------------

const PNG_DROP = new Set(["eXIf", "tEXt", "zTXt", "iTXt"]);

function stripPng(b: Uint8Array): Uint8Array {
  if (b.length < 8 || b[0] !== 0x89 || b[1] !== 0x50) return b;
  const kept: Uint8Array[] = [b.subarray(0, 8)];
  let at = 8;
  let changed = false;
  while (at + 12 <= b.length) {
    const length = u32(b, at, false);
    const type = String.fromCharCode(...b.subarray(at + 4, at + 8));
    const end = at + 12 + length;
    if (end > b.length) return b;
    if (PNG_DROP.has(type)) changed = true;
    else kept.push(b.subarray(at, end));
    at = end;
    if (type === "IEND") break;
  }
  return changed ? concat(kept) : b;
}

// --- WebP ----------------------------------------------------------------------

function stripWebp(b: Uint8Array): Uint8Array {
  if (b.length < 12 || String.fromCharCode(...b.subarray(0, 4)) !== "RIFF" || String.fromCharCode(...b.subarray(8, 12)) !== "WEBP") {
    return b;
  }
  const kept: Uint8Array[] = [];
  let at = 12;
  let changed = false;
  while (at + 8 <= b.length) {
    const type = String.fromCharCode(...b.subarray(at, at + 4));
    const size = u32(b, at + 4, true);
    const end = at + 8 + size + (size % 2);
    if (at + 8 + size > b.length) return b;
    if (type === "EXIF" || type === "XMP ") {
      changed = true;
    } else if (type === "VP8X") {
      const chunk = b.slice(at, Math.min(end, b.length));
      chunk[8] &= ~(0x08 | 0x04); // clear the EXIF and XMP flags
      kept.push(chunk);
    } else {
      kept.push(b.subarray(at, Math.min(end, b.length)));
    }
    at = end;
  }
  if (!changed) return b;
  const body = concat(kept);
  const out = new Uint8Array(12 + body.length);
  out.set(b.subarray(0, 12));
  out.set(body, 12);
  const riffSize = out.length - 8;
  out[4] = riffSize & 0xff;
  out[5] = (riffSize >> 8) & 0xff;
  out[6] = (riffSize >> 16) & 0xff;
  out[7] = (riffSize >> 24) & 0xff;
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
