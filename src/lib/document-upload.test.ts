// @vitest-environment node
import { describe, it, expect } from "vitest";
import { readDocumentPages } from "./document-upload";

function formWithFile(file: Blob, name = "file.pdf"): FormData {
  const form = new FormData();
  form.set("page_1", file, name);
  return form;
}

describe("readDocumentPages", () => {
  it("accepts a file with an empty MIME type when its bytes start with %PDF- and stores it as application/pdf", async () => {
    const pdfBytes = new Blob(["%PDF-1.7\n1 0 obj\n"], { type: "" });
    const result = await readDocumentPages(formWithFile(pdfBytes, "confirm.pdf"));

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.pages).toHaveLength(1);
      expect(result.pages[0].mimeType).toBe("application/pdf");
      expect(result.pages[0].pageNumber).toBe(1);
    }
  });

  it("refuses a non-PDF file with an empty MIME type", async () => {
    const textBytes = new Blob(["not a pdf at all"], { type: "" });
    const result = await readDocumentPages(formWithFile(textBytes, "fake.pdf"));

    expect(result).toEqual({
      ok: false,
      error: "Unsupported MIME type: application/octet-stream",
    });
  });

  it("refuses a file with a non-PDF MIME type even if its bytes start with %PDF-", async () => {
    const disguised = new Blob(["%PDF-1.4"], { type: "text/plain" });
    const result = await readDocumentPages(formWithFile(disguised, "file.txt"));

    expect(result).toEqual({
      ok: false,
      error: "Unsupported MIME type: text/plain",
    });
  });

  it("refuses a truncated %PDF header without the hyphen when MIME type is empty", async () => {
    const shortBytes = new Blob(["%PDF"], { type: "" });
    const result = await readDocumentPages(formWithFile(shortBytes, "short.pdf"));

    expect(result).toEqual({
      ok: false,
      error: "Unsupported MIME type: application/octet-stream",
    });
  });
});
