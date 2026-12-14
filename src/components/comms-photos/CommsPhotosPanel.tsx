"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { Badge, Button, Input } from "@/components/ui";
import { PHOTO_ACCEPT, canShareFiles, sharePhotos, uploadPhoto } from "./upload";

// Centre photos for one School or centre (lms-photos v1): student portraits and
// events. Used by the School and Centre pages' Photos tab and by /photos/[kind]/[id].
// Every photo of a student with no Media Consent Form recorded is flagged; no
// photo is hidden for it.

type Student = { id: number; student_id: string | null; name: string; portrait_count: number; media_consent: boolean };
type PhotoEvent = { id: number; name: string; held_on: string | null; description: string | null; photo_count: number };
export type PhotoPlace = { kind: "school" | "centre"; id: number };
type Overview = { place: { id: number; name: string }; canEdit: boolean; students: Student[]; events: PhotoEvent[] };
const placeUrl = (place: PhotoPlace) => `/api/comms-photos/places/${place.kind}/${place.id}`;
type Photo = {
  id: number;
  variant: string | null;
  description: string | null;
  url: string;
  preview_url: string | null;
  uploaded_by: string;
  tagged_student_ids?: number[];
  missing_consent_student_ids?: number[];
};

const VARIANTS = [
  { id: "colour", label: "Colour" },
  { id: "bnw", label: "Black & white" },
  { id: "cutout", label: "Cutout" },
] as const;

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: "no-store", ...init });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof body.error === "string" ? body.error : "Something went wrong");
  return body as T;
}

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export default function CommsPhotosPanel({ place }: { place: PhotoPlace }) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"portraits" | "events">("portraits");

  const load = useCallback(async () => {
    try {
      setOverview(await api<Overview>(placeUrl(place)));
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, [place]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const body = await api<Overview>(placeUrl(place));
        if (!cancelled) setOverview(body);
      } catch (err) {
        if (!cancelled) setError((err as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [place]);

  if (error) return <p className="text-sm text-danger">{error}</p>;
  if (!overview) return <p className="text-sm text-text-muted">Loading photos…</p>;

  return (
    <div className="space-y-4">
      <div className="flex gap-2" role="tablist">
        {(["portraits", "events"] as const).map((t) => (
          <Button key={t} variant={tab === t ? "primary" : "secondary"} size="sm" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>
            {t === "portraits" ? "Student portraits" : "Centre events"}
          </Button>
        ))}
      </div>
      {tab === "portraits" ? (
        <Portraits place={place} overview={overview} onChanged={load} />
      ) : (
        <Events place={place} overview={overview} onChanged={load} />
      )}
    </div>
  );
}

function ConsentBadge({ missing }: { missing: boolean }) {
  return missing ? <Badge variant="warning">No media consent recorded</Badge> : null;
}

function DeleteButton({ onConfirm, label = "Delete" }: { onConfirm: () => Promise<void>; label?: string }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!asking) {
    return (
      <span className="flex flex-wrap items-center gap-1">
        <Button variant="danger-ghost" size="sm" onClick={() => setAsking(true)}>{label}</Button>
        {error && <span className="text-xs text-danger">{error}</span>}
      </span>
    );
  }
  return (
    <span className="flex gap-1">
      <Button
        variant="danger"
        size="sm"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await onConfirm();
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
            setAsking(false);
          }
        }}
      >
        Confirm
      </Button>
      <Button variant="ghost" size="sm" onClick={() => setAsking(false)}>Cancel</Button>
    </span>
  );
}

// --- Portraits -----------------------------------------------------------------

function Portraits({ place, overview, onChanged }: { place: PhotoPlace; overview: Overview; onChanged: () => Promise<void> }) {
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Student | null>(null);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return overview.students.filter(
      (s) => !q || s.name.toLowerCase().includes(q) || (s.student_id ?? "").toLowerCase().includes(q),
    );
  }, [overview.students, search]);

  return (
    <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <div className="space-y-2">
        <Input placeholder="Search by name or Student ID" value={search} onChange={(e) => setSearch(e.target.value)} />
        <ul className="max-h-[60vh] divide-y divide-border overflow-y-auto rounded-lg border border-border">
          {shown.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => setSelected(s)}
                className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-hover-bg ${selected?.id === s.id ? "bg-hover-bg" : ""}`}
              >
                <span>
                  {s.name || "Unnamed"} <span className="text-text-muted">{s.student_id}</span>
                </span>
                <span className="text-xs text-text-muted">{s.portrait_count}/3</span>
              </button>
            </li>
          ))}
          {shown.length === 0 && <li className="px-3 py-2 text-sm text-text-muted">No students</li>}
        </ul>
      </div>
      {selected ? (
        <StudentPortraits key={selected.id} place={place} student={selected} canEdit={overview.canEdit} onChanged={onChanged} />
      ) : (
        <p className="text-sm text-text-muted">Pick a student to see or upload their portraits.</p>
      )}
    </div>
  );
}

function StudentPortraits({
  place,
  student,
  canEdit,
  onChanged,
}: {
  place: PhotoPlace;
  student: Student;
  canEdit: boolean;
  onChanged: () => Promise<void>;
}) {
  const [portraits, setPortraits] = useState<Photo[] | null>(null);
  const [elsewhere, setElsewhere] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const body = await api<{ portraits: Photo[]; replaces_elsewhere: string[] }>(
      `${placeUrl(place)}/students/${student.id}`,
    );
    setPortraits(body.portraits);
    setElsewhere(body.replaces_elsewhere ?? []);
  }, [place, student.id]);

  useEffect(() => {
    load().catch((err) => setError((err as Error).message));
  }, [load]);

  async function upload(variant: string, file: File) {
    setBusy(variant);
    setError(null);
    try {
      await uploadPhoto(file, { kind: "student_portrait", place, studentId: student.id, variant });
      await Promise.all([load(), onChanged()]);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function remove(id: number) {
    setError(null);
    try {
      await api(`/api/comms-photos/${id}`, { method: "DELETE" });
      await Promise.all([load(), onChanged()]);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">{student.name || "Unnamed"}</h3>
        <span className="text-sm text-text-muted">{student.student_id}</span>
        <ConsentBadge missing={!student.media_consent} />
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
      {!portraits ? (
        !error && <p className="text-sm text-text-muted">Loading…</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-3">
          {VARIANTS.map((v) => {
            const photo = portraits.find((p) => p.variant === v.id);
            return (
              <div key={v.id} className="space-y-2 rounded-lg border border-border p-2">
                <div className="text-sm font-medium">{v.label}</div>
                {photo ? (
                  <a href={photo.url} target="_blank" rel="noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element -- short-lived S3 link */}
                    <img src={photo.preview_url ?? photo.url} alt={`${v.label} portrait`} className="aspect-[3/4] w-full rounded object-cover" />
                  </a>
                ) : (
                  <div className="flex aspect-[3/4] items-center justify-center rounded bg-bg-card-alt text-xs text-text-muted">No photo</div>
                )}
                {canEdit && !photo && elsewhere.includes(v.id) && (
                  <p className="text-xs text-text-muted">Uploading replaces this student&apos;s portrait on file elsewhere.</p>
                )}
                {canEdit && (
                  <div className="flex flex-wrap gap-1">
                    <label className="cursor-pointer text-sm text-accent">
                      {busy === v.id ? "Uploading…" : photo ? "Replace" : "Upload"}
                      <input
                        type="file"
                        accept={PHOTO_ACCEPT}
                        className="hidden"
                        disabled={busy !== null}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = "";
                          if (file) void upload(v.id, file);
                        }}
                      />
                    </label>
                    {photo && <DeleteButton onConfirm={() => remove(photo.id)} />}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// --- Events --------------------------------------------------------------------

function Events({ place, overview, onChanged }: { place: PhotoPlace; overview: Overview; onChanged: () => Promise<void> }) {
  const [openId, setOpenId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const open = overview.events.find((e) => e.id === openId) ?? null;

  if (open) {
    return (
      <EventDetail
        key={open.id}
        place={place}
        event={open}
        overview={overview}
        onBack={() => setOpenId(null)}
        onChanged={onChanged}
        onDeleted={async () => {
          setOpenId(null);
          await onChanged();
        }}
      />
    );
  }

  return (
    <div className="space-y-3">
      {overview.canEdit &&
        (creating ? (
          <EventForm
            onCancel={() => setCreating(false)}
            onSave={async (fields) => {
              const { id } = await api<{ id: number }>("/api/comms-photos/events", jsonInit("POST", { placeKind: place.kind, placeId: place.id, ...fields }));
              setCreating(false);
              await onChanged();
              setOpenId(id);
            }}
          />
        ) : (
          <Button size="sm" onClick={() => setCreating(true)}>New event</Button>
        ))}
      <ul className="divide-y divide-border rounded-lg border border-border">
        {overview.events.map((e) => (
          <li key={e.id}>
            <button type="button" onClick={() => setOpenId(e.id)} className="flex w-full justify-between px-3 py-2 text-left text-sm hover:bg-hover-bg">
              <span>
                {e.name} <span className="text-text-muted">{e.held_on ?? ""}</span>
              </span>
              <span className="text-xs text-text-muted">{e.photo_count} photos</span>
            </button>
          </li>
        ))}
        {overview.events.length === 0 && <li className="px-3 py-2 text-sm text-text-muted">No events yet</li>}
      </ul>
    </div>
  );
}

type EventFields = { name: string; heldOn: string | null; description: string | null };

function EventForm({
  initial,
  onSave,
  onCancel,
}: {
  initial?: PhotoEvent;
  onSave: (fields: EventFields) => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [heldOn, setHeldOn] = useState(initial?.held_on ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="space-y-2 rounded-lg border border-border p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await onSave({ name, heldOn: heldOn || null, description: description || null });
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <Input placeholder="Event name, e.g. Diwali celebration" value={name} onChange={(e) => setName(e.target.value)} required />
      <Input type="date" value={heldOn} onChange={(e) => setHeldOn(e.target.value)} aria-label="Event date" />
      <Input placeholder="Description (optional)" value={description} onChange={(e) => setDescription(e.target.value)} />
      {error && <p className="text-sm text-danger">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy}>Save</Button>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

function EventDetail({
  place,
  event,
  overview,
  onBack,
  onChanged,
  onDeleted,
}: {
  place: PhotoPlace;
  event: PhotoEvent;
  overview: Overview;
  onBack: () => void;
  onChanged: () => Promise<void>;
  onDeleted: () => Promise<void>;
}) {
  const [photos, setPhotos] = useState<Photo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tagging, setTagging] = useState<Photo | null>(null);
  const names = useMemo(() => new Map(overview.students.map((s) => [s.id, s.name || s.student_id || `#${s.id}`])), [overview.students]);

  const load = useCallback(async () => {
    const body = await api<{ photos: Photo[] }>(`/api/comms-photos/events/${event.id}`);
    setPhotos(body.photos);
  }, [event.id]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const body = await api<{ photos: Photo[] }>(`/api/comms-photos/events/${event.id}`);
        if (!cancelled) setPhotos(body.photos);
      } catch (err) {
        if (!cancelled) setError((err as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [event.id]);

  const refresh = () => Promise.all([load(), onChanged()]).then(() => undefined);

  return (
    <div className="space-y-3">
      <Button variant="ghost" size="sm" onClick={onBack}>← All events</Button>
      <EventHeader event={event} canEdit={overview.canEdit} onChanged={onChanged} onDeleted={onDeleted} />
      {overview.canEdit && <AddEventPhotos event={event} place={place} placeName={overview.place.name} onUploaded={refresh} />}
      {error && <p className="text-sm text-danger">{error}</p>}
      {!photos ? (
        <p className="text-sm text-text-muted">Loading…</p>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {photos.map((p) => (
            <EventPhotoTile key={p.id} photo={p} names={names} canEdit={overview.canEdit} onTag={() => setTagging(p)} onDeleted={refresh} />
          ))}
          {photos.length === 0 && <p className="text-sm text-text-muted">No photos yet</p>}
        </div>
      )}
      {tagging && (
        <TagStudents
          photo={tagging}
          students={overview.students}
          onClose={() => setTagging(null)}
          onSaved={async () => {
            setTagging(null);
            await load();
          }}
        />
      )}
    </div>
  );
}

function EventHeader({
  event,
  canEdit,
  onChanged,
  onDeleted,
}: {
  event: PhotoEvent;
  canEdit: boolean;
  onChanged: () => Promise<void>;
  onDeleted: () => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <EventForm
        initial={event}
        onCancel={() => setEditing(false)}
        onSave={async (fields) => {
          await api(`/api/comms-photos/events/${event.id}`, jsonInit("PATCH", fields));
          setEditing(false);
          await onChanged();
        }}
      />
    );
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">{event.name}</h3>
        <span className="text-sm text-text-muted">{event.held_on}</span>
        {canEdit && (
          <>
            <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>Edit</Button>
            <DeleteButton
              label="Delete event"
              onConfirm={async () => {
                await api(`/api/comms-photos/events/${event.id}`, { method: "DELETE" });
                await onDeleted();
              }}
            />
          </>
        )}
      </div>
      {event.description && <p className="text-sm">{event.description}</p>}
    </>
  );
}

// Upload many photos to an event, then offer the phone's share sheet so the
// uploader can post them to #field-photos as themselves (centres only).
function AddEventPhotos({
  event,
  place,
  placeName,
  onUploaded,
}: {
  event: PhotoEvent;
  place: PhotoPlace;
  placeName: string;
  onUploaded: () => Promise<void>;
}) {
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [justUploaded, setJustUploaded] = useState<File[]>([]);

  async function uploadAll(files: File[]) {
    setError(null);
    const done: File[] = [];
    for (const [i, file] of files.entries()) {
      setProgress(`Uploading ${i + 1} of ${files.length}…`);
      try {
        await uploadPhoto(file, { kind: "event", place, eventId: event.id });
        done.push(file);
      } catch (err) {
        setError(`${file.name}: ${(err as Error).message}`);
      }
    }
    setProgress(null);
    setJustUploaded(done);
    await onUploaded();
  }

  const shareText = [event.name, event.held_on && `(${event.held_on})`, placeName].filter(Boolean).join(" ");

  return (
    <div className="space-y-2">
      <label className="inline-block cursor-pointer rounded-lg border border-border px-3 py-2 text-sm text-accent">
        {progress ?? "Add photos"}
        <input
          type="file"
          multiple
          accept={PHOTO_ACCEPT}
          className="hidden"
          aria-label="Add photos"
          disabled={progress !== null}
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = "";
            if (files.length) void uploadAll(files);
          }}
        />
      </label>
      {canShareFiles(justUploaded) && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-info-bg p-2 text-sm">
          <span>{justUploaded.length} photos saved. Post them to #field-photos as yourself:</span>
          <Button size="sm" onClick={() => sharePhotos(justUploaded, shareText).catch((err) => setError((err as Error).message))}>
            Share to Discord
          </Button>
        </div>
      )}
      {error && <p className="text-sm text-danger">{error}</p>}
    </div>
  );
}

function EventPhotoTile({
  photo,
  names,
  canEdit,
  onTag,
  onDeleted,
}: {
  photo: Photo;
  names: Map<number, string>;
  canEdit: boolean;
  onTag: () => void;
  onDeleted: () => Promise<void>;
}) {
  const tagged = photo.tagged_student_ids ?? [];
  return (
    <div className="space-y-1 rounded-lg border border-border p-2">
      <a href={photo.url} target="_blank" rel="noreferrer">
        {/* eslint-disable-next-line @next/next/no-img-element -- short-lived S3 link */}
        <img src={photo.preview_url ?? photo.url} alt="Event photo" className="aspect-square w-full rounded object-cover" />
      </a>
      {tagged.length > 0 && <p className="text-xs text-text-muted">{tagged.map((id) => names.get(id) ?? `#${id}`).join(", ")}</p>}
      <ConsentBadge missing={(photo.missing_consent_student_ids ?? []).length > 0} />
      {canEdit && (
        <div className="flex flex-wrap gap-1">
          <Button variant="ghost" size="sm" onClick={onTag}>Tag students</Button>
          <DeleteButton
            onConfirm={async () => {
              await api(`/api/comms-photos/${photo.id}`, { method: "DELETE" });
              await onDeleted();
            }}
          />
        </div>
      )}
    </div>
  );
}

function TagStudents({
  photo,
  students,
  onClose,
  onSaved,
}: {
  photo: Photo;
  students: Student[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [chosen, setChosen] = useState<Set<number>>(new Set(photo.tagged_student_ids ?? []));
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const q = search.trim().toLowerCase();
  const shown = students.filter((s) => !q || s.name.toLowerCase().includes(q) || (s.student_id ?? "").toLowerCase().includes(q));
  return (
    <div className="space-y-2 rounded-lg border border-border p-3">
      <div className="text-sm font-medium">Who is in this photo?</div>
      <Input placeholder="Search students" value={search} onChange={(e) => setSearch(e.target.value)} />
      <ul className="max-h-64 overflow-y-auto text-sm">
        {shown.map((s) => (
          <li key={s.id}>
            <label className="flex items-center gap-2 py-1">
              <input
                type="checkbox"
                checked={chosen.has(s.id)}
                onChange={(e) => {
                  const next = new Set(chosen);
                  if (e.target.checked) next.add(s.id);
                  else next.delete(s.id);
                  setChosen(next);
                }}
              />
              {s.name || "Unnamed"} <span className="text-text-muted">{s.student_id}</span>
              {!s.media_consent && <span className="text-xs text-warning-text">no media consent</span>}
            </label>
          </li>
        ))}
      </ul>
      {error && <p className="text-sm text-danger">{error}</p>}
      <div className="flex gap-2">
        <Button
          size="sm"
          onClick={async () => {
            try {
              await api(`/api/comms-photos/${photo.id}/students`, jsonInit("PUT", { studentIds: [...chosen] }));
              await onSaved();
            } catch (err) {
              setError((err as Error).message);
            }
          }}
        >
          Save
        </Button>
        <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
      </div>
    </div>
  );
}
