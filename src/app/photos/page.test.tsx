import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const redirect = vi.fn((url: string) => {
  throw new Error(`redirect:${url}`);
});
vi.mock("next/navigation", () => ({ redirect: (u: string) => redirect(u), notFound: () => { throw new Error("notFound"); } }));
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/permissions", () => ({ getCommsPhotosPermission: vi.fn() }));
vi.mock("@/lib/comms-photos-service", () => ({ photoPlaces: vi.fn() }));
vi.mock("@/lib/comms-photos-access", () => ({ resolveCommsPhotosAccess: vi.fn(), reachablePlaces: vi.fn() }));
vi.mock("@/components/comms-photos/CommsPhotosPanel", () => ({
  default: ({ place }: { place: { kind: string; id: number } }) => <div>panel {place.kind} {place.id}</div>,
}));

import { getServerSession } from "next-auth";
import { getCommsPhotosPermission } from "@/lib/permissions";
import { photoPlaces } from "@/lib/comms-photos-service";
import { reachablePlaces, resolveCommsPhotosAccess } from "@/lib/comms-photos-access";
import PhotosHomePage from "./page";
import PlacePhotosPage from "./[kind]/[id]/page";

const PLACES = [
  { kind: "school", id: 7, name: "JNV A" },
  { kind: "centre", id: 70, name: "Centre B" },
];

beforeEach(() => {
  redirect.mockClear();
  vi.mocked(getServerSession).mockResolvedValue({ user: { email: "c@avantifellows.org" }, expires: "" });
  vi.mocked(getCommsPhotosPermission).mockResolvedValue({ role: "comms" } as never);
});

describe("/photos", () => {
  it("sends a signed-out visitor home", async () => {
    vi.mocked(getServerSession).mockResolvedValue(null);
    await expect(PhotosHomePage()).rejects.toThrow("redirect:/");
  });

  it("lists the Schools, with no Home link for comms", async () => {
    vi.mocked(photoPlaces).mockResolvedValue({ status: 200, body: { places: PLACES, canEdit: true } });
    render(await PhotosHomePage());
    expect(screen.getByText("JNV A")).toBeInTheDocument();
    expect(screen.queryByText("Home")).not.toBeInTheDocument();
  });

  it("goes straight to a user's only School", async () => {
    vi.mocked(getCommsPhotosPermission).mockResolvedValue({ role: "teacher" } as never);
    vi.mocked(photoPlaces).mockResolvedValue({ status: 200, body: { places: [PLACES[1]], canEdit: true } });
    await expect(PhotosHomePage()).rejects.toThrow("redirect:/photos/centre/70");
  });

  it("explains when the user has no photo access", async () => {
    vi.mocked(photoPlaces).mockResolvedValue({ status: 403, body: { error: "Forbidden" } });
    render(await PhotosHomePage());
    expect(screen.getByText(/does not have access to centre photos/)).toBeInTheDocument();
  });

  it("explains seat access when there are no places", async () => {
    vi.mocked(photoPlaces).mockResolvedValue({ status: 200, body: { places: [], canEdit: true } });
    render(await PhotosHomePage());
    expect(screen.getByText(/reached through a centre seat/)).toBeInTheDocument();
  });
});

describe("/photos/[kind]/[id]", () => {
  const params = Promise.resolve({ kind: "centre", id: "70" });

  it("shows the School's photos when reachable", async () => {
    vi.mocked(resolveCommsPhotosAccess).mockResolvedValue({
      ok: true,
      place: { kind: "centre", id: 70, name: "Centre B" },
      reach: { all: true },
    } as never);
    render(await PlacePhotosPage({ params }));
    expect(screen.getByText("panel centre 70")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Centre B" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "All schools" })).toBeInTheDocument();
  });

  it("has no back arrow for a user with one place (/photos would send them straight back)", async () => {
    vi.mocked(resolveCommsPhotosAccess).mockResolvedValue({
      ok: true,
      place: { kind: "centre", id: 70, name: "Centre B" },
      reach: { all: false },
    } as never);
    vi.mocked(reachablePlaces).mockResolvedValue([{ kind: "centre", id: 70, name: "Centre B", school_id: 7 }]);
    render(await PlacePhotosPage({ params }));
    expect(screen.queryByRole("link", { name: "All schools" })).not.toBeInTheDocument();
  });

  it("is not found when out of reach", async () => {
    vi.mocked(resolveCommsPhotosAccess).mockResolvedValue({ ok: false, status: 404, error: "School not found" });
    await expect(PlacePhotosPage({ params })).rejects.toThrow("notFound");
  });

  it("sends a signed-out visitor home", async () => {
    vi.mocked(getServerSession).mockResolvedValue(null);
    await expect(PlacePhotosPage({ params })).rejects.toThrow("redirect:/");
  });

  it("is not found for an unknown kind", async () => {
    await expect(PlacePhotosPage({ params: Promise.resolve({ kind: "district", id: "1" }) })).rejects.toThrow("notFound");
  });
});
