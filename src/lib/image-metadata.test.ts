import { describe, expect, it } from "vitest";
import { ImageMetadataError, stripImageMetadata } from "./image-metadata";

// Minimal, structurally valid files built by hand: enough for the segment and
// chunk walkers, which never decode pixels.

function seg(marker: number, payload: Buffer): Buffer {
  const head = Buffer.alloc(4);
  head[0] = 0xff;
  head[1] = marker;
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, payload]);
}

// "Exif\0\0" + little-endian TIFF with one IFD0 entry: Orientation = value.
function exifPayload(orientation: number): Buffer {
  const tiff = Buffer.alloc(8 + 2 + 12 + 4);
  tiff.write("II", 0, "latin1");
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8);
  tiff.writeUInt16LE(0x0112, 10); // Orientation
  tiff.writeUInt16LE(3, 12); // SHORT
  tiff.writeUInt32LE(1, 14);
  tiff.writeUInt16LE(orientation, 18);
  return Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff, Buffer.from("GPS-LAT-LONG", "latin1")]);
}

const SCAN = Buffer.from([0xff, 0xda, 0x00, 0x04, 0x01, 0x02, 0x11, 0x22, 0x33, 0xff, 0xd9]);

function jpeg(orientation = 1): Buffer {
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    seg(0xe0, Buffer.from("JFIF\0\x01\x01", "latin1")),
    seg(0xe1, exifPayload(orientation)),
    seg(0xe1, Buffer.from("http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>", "latin1")),
    seg(0xe2, Buffer.from("ICC_PROFILE\0colour", "latin1")),
    seg(0xed, Buffer.from("Photoshop 3.0\0IPTC", "latin1")),
    seg(0xfe, Buffer.from("camera comment", "latin1")),
    seg(0xdb, Buffer.from([0x00, 0x01, 0x02])),
    SCAN,
  ]);
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  return Buffer.concat([len, Buffer.from(type, "latin1"), data, Buffer.alloc(4)]);
}

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function png(): Buffer {
  return Buffer.concat([
    PNG_SIG,
    chunk("IHDR", Buffer.alloc(13)),
    chunk("iCCP", Buffer.from("icc\0\0data", "latin1")),
    chunk("eXIf", Buffer.from("GPS-LAT-LONG", "latin1")),
    chunk("tEXt", Buffer.from("Author\0someone", "latin1")),
    chunk("iTXt", Buffer.from("XML:com.adobe.xmp\0\0\0\0\0<x/>", "latin1")),
    chunk("tIME", Buffer.alloc(7)),
    chunk("IDAT", Buffer.from([1, 2, 3, 4])),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

describe("stripImageMetadata — JPEG", () => {
  it("drops EXIF, XMP, IPTC and comments; keeps JFIF, ICC, tables and the scan", () => {
    const out = stripImageMetadata(jpeg(), "image/jpeg");
    const text = out.toString("latin1");
    expect(text).not.toContain("Exif");
    expect(text).not.toContain("GPS-LAT-LONG");
    expect(text).not.toContain("xmpmeta");
    expect(text).not.toContain("IPTC");
    expect(text).not.toContain("camera comment");
    expect(text).toContain("JFIF");
    expect(text).toContain("ICC_PROFILE");
    expect(out.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
    expect(out.subarray(out.length - SCAN.length)).toEqual(SCAN);
  });

  it("is idempotent", () => {
    const once = stripImageMetadata(jpeg(), "image/jpeg");
    expect(stripImageMetadata(once, "image/jpeg")).toEqual(once);
  });

  it("refuses a photo whose EXIF says it is rotated", () => {
    expect(() => stripImageMetadata(jpeg(6), "image/jpeg")).toThrow(/orientation 6/);
  });

  it("refuses a file that is not a JPEG, or is cut short", () => {
    expect(() => stripImageMetadata(png(), "image/jpeg")).toThrow(ImageMetadataError);
    expect(() => stripImageMetadata(jpeg().subarray(0, 30), "image/jpeg")).toThrow(ImageMetadataError);
  });
});

describe("stripImageMetadata — PNG", () => {
  it("drops eXIf, text and time chunks; keeps IHDR, iCCP, IDAT, IEND", () => {
    const out = stripImageMetadata(png(), "image/png");
    const text = out.toString("latin1");
    for (const gone of ["eXIf", "tEXt", "iTXt", "tIME", "GPS-LAT-LONG"]) expect(text).not.toContain(gone);
    for (const kept of ["IHDR", "iCCP", "IDAT", "IEND"]) expect(text).toContain(kept);
    expect(out.subarray(0, 8)).toEqual(PNG_SIG);
  });

  it("refuses a PNG with no IEND", () => {
    expect(() => stripImageMetadata(png().subarray(0, 60), "image/png")).toThrow(ImageMetadataError);
  });
});

it("refuses other formats", () => {
  expect(() => stripImageMetadata(Buffer.alloc(10), "image/webp")).toThrow(/cannot strip/);
});
