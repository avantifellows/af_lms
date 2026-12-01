import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/lib/image-resize", () => ({
  downscaleImage: vi.fn(),
}));

import { downscaleImage } from "@/lib/image-resize";
import { ExamAcknowledgementSlot } from "./ExamAcknowledgementSlot";
import type { ExamAcknowledgement } from "@/lib/exam-acknowledgements";

const mockDownscale = vi.mocked(downscaleImage);

const STORED_ACK: ExamAcknowledgement = {
  id: 501,
  exam_session: 1,
  pages: [{ page_number: 1, mime_type: "image/jpeg" }],
  uploaded_by: "teacher@avantifellows.org",
  uploaded_at: "2026-12-01T06:30:00.000Z",
};

function makeSizedFile(name: string, type: string, size: number): File {
  const file = new File(["x"], name, { type });
  Object.defineProperty(file, "size", { value: size });
  return file;
}

describe("ExamAcknowledgementSlot", () => {
  let mockFetch: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    mockFetch = vi.fn();
    vi.stubGlobal("fetch", mockFetch);
    mockDownscale.mockReset();
    mockDownscale.mockImplementation(async (file) => file);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function renderSlot(acknowledgement?: ExamAcknowledgement, onChange = vi.fn()) {
    render(
      <ExamAcknowledgementSlot
        studentId={7}
        recordId={10}
        examName="JEE Mains"
        session={1}
        acknowledgement={acknowledgement}
        onChange={onChange}
      />,
    );
    return { onChange };
  }

  it("rejects oversized PDFs, unsupported files, oversized photos, and multi-file picks", async () => {
    renderSlot();
    const input = screen.getByLabelText("Choose JEE Mains session 1 exam acknowledgement file");

    // Multi-file selection
    fireEvent.change(input, {
      target: {
        files: [
          new File(["a"], "a.pdf", { type: "application/pdf" }),
          new File(["b"], "b.pdf", { type: "application/pdf" }),
        ],
      },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Choose one file: a photo or a PDF.",
    );

    // Oversized PDF (with empty MIME inferred from .pdf extension)
    fireEvent.change(input, {
      target: { files: [makeSizedFile("big.pdf", "", 6 * 1024 * 1024)] },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("PDF too large. Max 5 MB.");

    // Unsupported MIME
    fireEvent.change(input, {
      target: { files: [new File(["hi"], "note.txt", { type: "text/plain" })] },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Choose a photo (JPEG, PNG, WebP, HEIC) or a PDF.",
    );

    // Oversized photo
    fireEvent.change(input, {
      target: { files: [makeSizedFile("huge.jpg", "image/jpeg", 11 * 1024 * 1024)] },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Photo too large. Max 10 MB.");
  });

  it("downscales photos and reports HEIC vs generic image processing failures", async () => {
    renderSlot();
    const input = screen.getByLabelText("Choose JEE Mains session 1 exam acknowledgement file");

    // HEIC decode failure
    mockDownscale.mockRejectedValueOnce(new Error("decode failed"));
    fireEvent.change(input, {
      target: { files: [new File(["img"], "shot.heic", { type: "image/heic" })] },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(/not support HEIC/i);

    // Generic JPEG decode failure
    mockDownscale.mockRejectedValueOnce(new Error("decode failed"));
    fireEvent.change(input, {
      target: { files: [new File(["img"], "bad.jpg", { type: "image/jpeg" })] },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not process this image.");

    // Valid JPEG succeeds
    const resized = new Blob(["small"], { type: "image/jpeg" });
    mockDownscale.mockResolvedValueOnce(resized);
    fireEvent.change(input, {
      target: { files: [new File(["img"], "ok.jpg", { type: "image/jpeg" })] },
    });
    expect(await screen.findByText("ok.jpg")).toBeInTheDocument();
  });

  it("surfaces upload server and network errors, and handles remove errors and Keep", async () => {
    const user = userEvent.setup();
    const { onChange } = renderSlot(STORED_ACK);
    const input = screen.getByLabelText("Choose JEE Mains session 1 exam acknowledgement file");

    // Pick a replacement PDF and fail with HTTP 409, then network error
    fireEvent.change(input, {
      target: { files: [new File(["%PDF-1.4"], "ack.pdf", { type: "application/pdf" })] },
    });
    expect(await screen.findByText(/replaces the current one/)).toBeInTheDocument();

    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "Changed while uploading" }), { status: 409 }),
    );
    await user.click(screen.getByRole("button", { name: /Save JEE Mains/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Changed while uploading");

    mockFetch.mockRejectedValueOnce(new Error("offline"));
    await user.click(screen.getByRole("button", { name: /Save JEE Mains/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Network error — please try again.");

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    // Open remove confirmation and cancel with Keep
    await user.click(screen.getByRole("button", { name: /Remove JEE Mains/ }));
    await user.click(screen.getByRole("button", { name: "Keep" }));
    expect(screen.queryByRole("button", { name: /Confirm removing/ })).not.toBeInTheDocument();

    // Remove failure (502), then network error, then 404 (treated as already removed)
    await user.click(screen.getByRole("button", { name: /Remove JEE Mains/ }));
    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "Upstream error" }), { status: 502 }),
    );
    await user.click(screen.getByRole("button", { name: /Confirm removing/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Upstream error");

    mockFetch.mockRejectedValueOnce(new Error("offline"));
    await user.click(screen.getByRole("button", { name: /Confirm removing/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Network error — please try again.");

    mockFetch.mockResolvedValueOnce(new Response(null, { status: 404 }));
    await user.click(screen.getByRole("button", { name: /Confirm removing/ }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(null));
  });
});
