// Lossless removal of camera metadata from a photo before it is stored.
// Used by scripts/import-student-photographs.ts, which uploads original files
// (the Documents tab re-encodes in the browser, which drops metadata anyway).
//
// JPEG: drop APP1 (EXIF, XMP), APP13 (Photoshop/IPTC) and COM segments; keep
// everything else, including APP2 (ICC colour profile) and the image data.
// PNG: drop eXIf and the text/time chunks; keep the rest, including iCCP.
// Pixels are untouched. A JPEG whose EXIF says it is rotated (orientation != 1)
// is refused: without the tag it would display sideways.

export class ImageMetadataError extends Error {}

function exifOrientation(app1: Buffer): number {
  // app1 = segment payload after the length bytes: "Exif\0\0" + TIFF.
  if (app1.length < 14 || app1.toString("latin1", 0, 6) !== "Exif\0\0") return 1;
  const t = app1.subarray(6);
  const le = t.toString("latin1", 0, 2) === "II";
  const u16 = (o: number) => (le ? t.readUInt16LE(o) : t.readUInt16BE(o));
  const u32 = (o: number) => (le ? t.readUInt32LE(o) : t.readUInt32BE(o));
  const ifd = u32(4);
  if (ifd + 2 > t.length) return 1;
  const n = u16(ifd);
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > t.length) break;
    if (u16(e) === 0x0112) return u16(e + 8);
  }
  return 1;
}

function stripJpeg(buf: Buffer): Buffer {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) throw new ImageMetadataError("not a JPEG");
  const out: Buffer[] = [buf.subarray(0, 2)];
  let i = 2;
  while (i < buf.length) {
    if (buf[i] !== 0xff) throw new ImageMetadataError(`bad JPEG marker at byte ${i}`);
    const marker = buf[i + 1];
    if (marker === 0xff) { i += 1; continue; } // fill byte
    if (marker === 0xda || marker === 0xd9) { out.push(buf.subarray(i)); return Buffer.concat(out); }
    if (marker >= 0xd0 && marker <= 0xd7) { out.push(buf.subarray(i, i + 2)); i += 2; continue; }
    const len = buf.readUInt16BE(i + 2);
    const end = i + 2 + len;
    if (len < 2 || end > buf.length) throw new ImageMetadataError(`truncated JPEG segment at byte ${i}`);
    if (marker === 0xe1) {
      const orientation = exifOrientation(buf.subarray(i + 4, end));
      if (orientation !== 1) throw new ImageMetadataError(`EXIF orientation ${orientation}: re-export the photo upright`);
    }
    if (marker !== 0xe1 && marker !== 0xed && marker !== 0xfe) out.push(buf.subarray(i, end));
    i = end;
  }
  throw new ImageMetadataError("JPEG has no image data");
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_DROP = new Set(["eXIf", "tEXt", "zTXt", "iTXt", "tIME"]);

function stripPng(buf: Buffer): Buffer {
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) throw new ImageMetadataError("not a PNG");
  const out: Buffer[] = [PNG_SIGNATURE];
  let i = 8;
  while (i + 12 <= buf.length) {
    const len = buf.readUInt32BE(i);
    const type = buf.toString("latin1", i + 4, i + 8);
    const end = i + 12 + len;
    if (end > buf.length) throw new ImageMetadataError(`truncated PNG chunk ${type}`);
    if (!PNG_DROP.has(type)) out.push(buf.subarray(i, end));
    i = end;
    if (type === "IEND") return Buffer.concat(out);
  }
  throw new ImageMetadataError("PNG has no IEND chunk");
}

export function stripImageMetadata(buf: Buffer, mimeType: string): Buffer {
  if (mimeType === "image/jpeg") return stripJpeg(buf);
  if (mimeType === "image/png") return stripPng(buf);
  throw new ImageMetadataError(`cannot strip ${mimeType}`);
}
