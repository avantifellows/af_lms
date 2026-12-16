import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("./upload", () => ({
  PHOTO_ACCEPT: "image/jpeg",
  uploadPhoto: vi.fn().mockResolvedValue(1),
  canShareFiles: vi.fn().mockReturnValue(true),
  sharePhotos: vi.fn().mockResolvedValue(undefined),
}));

// The metadata strip has its own tests; here the file passes through as is.
vi.mock("./strip-metadata", () => ({ stripFile: vi.fn(async (f: File) => f) }));

import CommsPhotosPanel from "./CommsPhotosPanel";
import { sharePhotos, uploadPhoto } from "./upload";

const overview = (canEdit = true) => ({
  place: { id: 70, name: "Centre Test" },
  canEdit,
  students: [
    { id: 501, student_id: "S501", name: "Asha", portrait_count: 1, media_consent: false },
    { id: 502, student_id: "S502", name: "Bilal", portrait_count: 0, media_consent: true },
  ],
  events: [{ id: 3, name: "Diwali", held_on: "2026-11-14", description: "Lamps", photo_count: 1 }],
});

const photo = { id: 11, variant: "colour", description: null, url: "https://s/o.jpg", preview_url: "https://s/p.jpg", uploaded_by: "t@x" };

const PLACE = { kind: "centre" as const, id: 70 };
const BASE = "/api/comms-photos/places/centre/70";
let routes: Record<string, unknown>;
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  const key = `${init?.method ?? "GET"} ${url}`;
  const body = key in routes ? routes[key] : {};
  if (body instanceof Error) return new Response(JSON.stringify({ error: body.message }), { status: 422 });
  return new Response(JSON.stringify(body), { status: 200 });
});

beforeEach(() => {
  routes = {
    [`GET ${BASE}`]: overview(),
    [`GET ${BASE}/students/501`]: { portraits: [photo], replaces_elsewhere: ["bnw"] },
    "GET /api/comms-photos/events/3": {
      photos: [{ ...photo, id: 21, variant: null, tagged_student_ids: [501], missing_consent_student_ids: [501], consent_status: "missing" }],
      students: [
        { id: 501, student_id: "S501", name: "Asha", media_consent: false, taggable: true },
        { id: 502, student_id: "S502", name: "Bilal", media_consent: true, taggable: true },
      ],
    },
    "POST /api/comms-photos/events": { id: 3 },
  };
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockClear();
  vi.mocked(uploadPhoto).mockReset().mockResolvedValue(1);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("CommsPhotosPanel — portraits", () => {
  it("lists students, filters them, and flags missing consent", async () => {
    render(<CommsPhotosPanel place={PLACE} />);
    expect(await screen.findByText("Asha")).toBeInTheDocument();
    // Only students with a portrait get a card; the search filters the cards.
    expect(screen.queryByText("Bilal")).not.toBeInTheDocument();
    const search = screen.getByPlaceholderText("Search by name or Student ID");
    fireEvent.change(search, { target: { value: "nobody" } });
    expect(screen.queryByText("Asha")).not.toBeInTheDocument();
    expect(screen.getByText("No matching students")).toBeInTheDocument();
    fireEvent.change(search, { target: { value: "" } });
    fireEvent.click(screen.getByText("Asha"));
    expect(await screen.findByAltText("Colour portrait")).toHaveAttribute("src", "https://s/p.jpg");
    expect(screen.getByText("No media consent recorded")).toBeInTheDocument();
  });

  it("adds a portrait for a student who has none, from Add portrait", async () => {
    routes[`GET ${BASE}/students/502`] = { portraits: [], replaces_elsewhere: [] };
    render(<CommsPhotosPanel place={PLACE} />);
    fireEvent.click(await screen.findByText("Add portrait"));
    expect(screen.getByText("No portrait yet (1)")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Bilal"));
    expect(await screen.findByRole("heading", { name: "Bilal" })).toBeInTheDocument();
    expect((await screen.findAllByText("Upload")).length).toBe(3);
  });

  it("uploads a portrait on this page and warns when it replaces one filed elsewhere", async () => {
    render(<CommsPhotosPanel place={PLACE} />);
    fireEvent.click(await screen.findByText("Asha"));
    await screen.findByAltText("Colour portrait");
    expect(screen.getByText(/replaces this student's portrait on file elsewhere/)).toBeInTheDocument();
    const file = new File(["x"], "b.jpg", { type: "image/jpeg" });
    const inputs = document.querySelectorAll('input[type="file"]');
    fireEvent.change(inputs[1], { target: { files: [file] } });
    await waitFor(() =>
      expect(uploadPhoto).toHaveBeenCalledWith(file, { kind: "student_portrait", place: PLACE, studentId: 501, variant: "bnw" }),
    );
  });

  it("shows why a delete failed", async () => {
    routes["DELETE /api/comms-photos/11"] = new Error("Photo not found");
    render(<CommsPhotosPanel place={PLACE} />);
    fireEvent.click(await screen.findByText("Asha"));
    fireEvent.click(await screen.findByText("Delete"));
    fireEvent.click(screen.getByText("Confirm"));
    expect(await screen.findByText("Photo not found")).toBeInTheDocument();
  });

  it("deletes a portrait after confirming", async () => {
    routes["DELETE /api/comms-photos/11"] = { deleted: true };
    render(<CommsPhotosPanel place={PLACE} />);
    fireEvent.click(await screen.findByText("Asha"));
    fireEvent.click(await screen.findByText("Delete"));
    fireEvent.click(screen.getByText("Confirm"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/comms-photos/11", expect.objectContaining({ method: "DELETE" })));
  });

  it("shows no upload controls to view-only users", async () => {
    routes[`GET ${BASE}`] = overview(false);
    render(<CommsPhotosPanel place={PLACE} />);
    fireEvent.click(await screen.findByText("Asha"));
    await screen.findByAltText("Colour portrait");
    expect(screen.queryByText("Replace")).not.toBeInTheDocument();
    // Variants with no photo aren't shown to viewers.
    expect(screen.queryByText("No photo")).not.toBeInTheDocument();
    // Viewers can't search up students who have no portrait.
    fireEvent.change(screen.getByPlaceholderText("Search by name or Student ID"), { target: { value: "S502" } });
    expect(screen.getByText("No matching students")).toBeInTheDocument();
  });

  it("shows the error when the School can't be loaded", async () => {
    routes[`GET ${BASE}`] = new Error("School not found");
    render(<CommsPhotosPanel place={PLACE} />);
    expect(await screen.findByText("School not found")).toBeInTheDocument();
  });
});

describe("CommsPhotosPanel — events", () => {
  async function openEvents() {
    render(<CommsPhotosPanel place={PLACE} />);
    fireEvent.click(await screen.findByText(/^Centre events/));
  }

  it("creates an event", async () => {
    await openEvents();
    fireEvent.click(screen.getByText("New event"));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Sports day" } });
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/comms-photos/events",
        expect.objectContaining({ method: "POST", body: JSON.stringify({ placeKind: "centre", placeId: 70, name: "Sports day", heldOn: null, description: null }) }),
      ),
    );
  });

  it("opens an event, uploads photos, and offers Share to Discord", async () => {
    await openEvents();
    fireEvent.click(screen.getByText("Diwali"));
    expect(await screen.findByText("Asha")).toBeInTheDocument(); // tagged student's name
    expect(screen.getByText("No media consent recorded")).toBeInTheDocument();
    const files = [new File(["a"], "a.jpg", { type: "image/jpeg" }), new File(["b"], "b.jpg", { type: "image/jpeg" })];
    vi.mocked(uploadPhoto).mockResolvedValueOnce(31).mockResolvedValueOnce(32);
    // After upload the event holds both photos.
    const after = { ...(routes["GET /api/comms-photos/events/3"] as object), photos: [31, 32].map((id) => ({ ...photo, id, variant: null, tagged_student_ids: [] })) };
    routes["GET /api/comms-photos/events/3"] = after;
    fireEvent.change(screen.getByLabelText("Add photos"), { target: { files } });
    await waitFor(() => expect(uploadPhoto).toHaveBeenCalledTimes(2));
    fireEvent.click(await screen.findByText("Share to Discord"));
    expect(sharePhotos).toHaveBeenCalledWith(files, "Diwali (2026-11-14) Centre Test");
    // Untagged photos say their consent is unknown.
    expect(screen.getAllByText("Not tagged: consent unknown")).toHaveLength(2);
  });

  it("shares only photos still in the event, and reports each failed upload", async () => {
    await openEvents();
    fireEvent.click(screen.getByText("Diwali"));
    await screen.findByText("Tag students");
    const files = ["a", "b", "c"].map((n) => new File([n], `${n}.jpg`, { type: "image/jpeg" }));
    vi.mocked(uploadPhoto).mockResolvedValueOnce(31).mockRejectedValueOnce(new Error("Too big")).mockResolvedValueOnce(33);
    // Photo 33 was deleted by someone else before the reload.
    routes["GET /api/comms-photos/events/3"] = { photos: [{ ...photo, id: 31, variant: null, tagged_student_ids: [] }], students: [] };
    fireEvent.change(screen.getByLabelText("Add photos"), { target: { files } });
    expect(await screen.findByText("2 of 3 photos saved.")).toBeInTheDocument();
    expect(screen.getByText("b.jpg: Too big")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Share to Discord"));
    expect(vi.mocked(sharePhotos).mock.lastCall?.[0]).toEqual([files[0]]);
  });

  it("tags students in a photo", async () => {
    routes["PUT /api/comms-photos/21/students"] = { updated: true };
    await openEvents();
    fireEvent.click(screen.getByText("Diwali"));
    fireEvent.click(await screen.findByText("Tag students"));
    fireEvent.click(screen.getByRole("checkbox", { name: /Bilal/ }));
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/comms-photos/21/students",
        expect.objectContaining({ method: "PUT", body: JSON.stringify({ studentIds: [501, 502] }) }),
      ),
    );
  });

  it("edits and deletes an event", async () => {
    routes["PATCH /api/comms-photos/events/3"] = { updated: true };
    routes["DELETE /api/comms-photos/events/3"] = { deleted: true };
    await openEvents();
    fireEvent.click(screen.getByText("Diwali"));
    fireEvent.click(await screen.findByText("Edit"));
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/comms-photos/events/3", expect.objectContaining({ method: "PATCH" })));
    fireEvent.click(await screen.findByText("Delete event"));
    fireEvent.click(screen.getByText("Confirm"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/comms-photos/events/3", expect.objectContaining({ method: "DELETE" })));
  });
});
