import { describe, expect, it } from "vitest";

import { exifOrientation, stripMetadata } from "./strip-metadata";

const seg = (marker: number, payload: number[]) => {
  const len = payload.length + 2;
  return [0xff, marker, len >> 8, len & 0xff, ...payload];
};
const ascii = (t: string) => [...t].map((c) => c.charCodeAt(0));

// Exif with Orientation=6 and a GPS-looking tag, big-endian.
const exif = [
  ...ascii("Exif"), 0, 0,
  0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8,
  0, 2,
  0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0,
  0x88, 0x25, 0, 4, 0, 0, 0, 1, 0, 0, 0, 0x99,
  0, 0, 0, 0,
];
const icc = seg(0xe2, [...ascii("ICC_PROFILE"), 0, 1, 1, 9, 9, 9]);
const quant = seg(0xdb, [0, 1, 2, 3]);
const scan = [0xff, 0xda, 0, 4, 1, 2, 0x11, 0x22, 0xff, 0xd9];

function jpeg(...segments: number[][]) {
  return Uint8Array.from([0xff, 0xd8, ...segments.flat(), ...scan]);
}

describe("stripMetadata", () => {
  it("drops Exif, XMP and IPTC from a JPEG, keeping ICC, tables and image data byte for byte", () => {
    const xmp = seg(0xe1, [...ascii("http://ns.adobe.com/xap/1.0/"), 0, ...ascii("<gps/>")]);
    const iptc = seg(0xed, ascii("Photoshop 3.0"));
    const out = stripMetadata(jpeg(seg(0xe1, exif), xmp, iptc, icc, quant), "image/jpeg");
    const text = String.fromCharCode(...out);
    expect(text).not.toContain("<gps/>");
    expect(text).not.toContain("Photoshop");
    expect(text).toContain("ICC_PROFILE");
    expect([...out.slice(-scan.length)]).toEqual(scan);
    // The rotation survives as a minimal Exif block with no GPS tag.
    const app1 = out.indexOf(0xe1, 2);
    expect(exifOrientation(out.subarray(app1 + 3, out.length))).toBe(6);
    expect(text).not.toContain(String.fromCharCode(0x88, 0x25));
  });

  it("returns the same bytes when there is nothing to strip or the file is unknown", () => {
    const clean = jpeg(icc, quant);
    expect(stripMetadata(clean, "image/jpeg")).toBe(clean);
    const heic = Uint8Array.from([1, 2, 3]);
    expect(stripMetadata(heic, "image/heic")).toBe(heic);
    const broken = Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff]);
    expect(stripMetadata(broken, "image/jpeg")).toBe(broken);
  });

  it("drops text and eXIf chunks from a PNG", () => {
    const chunk = (type: string, data: number[]) => [0, 0, 0, data.length, ...ascii(type), ...data, 0, 0, 0, 0];
    const png = Uint8Array.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      ...chunk("IHDR", [1, 2]),
      ...chunk("tEXt", ascii("Loc")),
      ...chunk("eXIf", [9]),
      ...chunk("IDAT", [7, 7]),
      ...chunk("IEND", []),
    ]);
    const text = String.fromCharCode(...stripMetadata(png, "image/png"));
    expect(text).not.toContain("tEXt");
    expect(text).not.toContain("eXIf");
    expect(text).toContain("IDAT");
  });

  it("drops EXIF and XMP chunks from a WebP and fixes the sizes", () => {
    const chunk = (type: string, data: number[]) => [...ascii(type), data.length, 0, 0, 0, ...data];
    const body = [...ascii("WEBP"), ...chunk("VP8X", [0x0c, 0, 0, 0, 0, 0, 0, 0, 0, 0]), ...chunk("VP8 ", [5, 5]), ...chunk("EXIF", [1, 2]), ...chunk("XMP ", [3, 4])];
    const webp = Uint8Array.from([...ascii("RIFF"), body.length, 0, 0, 0, ...body]);
    const out = stripMetadata(webp, "image/webp");
    const text = String.fromCharCode(...out);
    expect(text).not.toContain("EXIF");
    expect(text).not.toContain("XMP ");
    expect(out[4] | (out[5] << 8)).toBe(out.length - 8);
    expect(out[20] & 0x0c).toBe(0);
  });

  it("keeps JFIF's APP0 first, and drops the MPF index and appended images", () => {
    const app0 = seg(0xe0, [...ascii("JFIF"), 0, 1, 1]);
    const mpf = seg(0xe2, [...ascii("MPF"), 0, 1, 2]);
    const appended = [0xff, 0xd8, ...seg(0xe1, ascii("Exif\0\0GPS")), 0xff, 0xd9];
    const out = stripMetadata(Uint8Array.from([...jpeg(app0, seg(0xe1, exif), mpf, quant), ...appended]), "image/jpeg");
    expect([out[2], out[3]]).toEqual([0xff, 0xe0]);
    expect(out[2 + app0.length + 1]).toBe(0xe1);
    const text = String.fromCharCode(...out);
    expect(text).not.toContain("MPF");
    expect(text).not.toContain("GPS");
    expect([...out.slice(-scan.length)]).toEqual(scan);
  });
});
