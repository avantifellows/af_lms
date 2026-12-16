"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { Badge, Button, Card, FormLabel, Input, Modal } from "@/components/ui";
import type { ButtonVariant } from "@/components/ui";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { PHOTO_ACCEPT, canShareFiles, sharePhotos, uploadPhoto } from "./upload";
import { stripFile } from "./strip-metadata";

// Centre photos for one School or centre (lms-photos v1): student portraits and
// events. Used by the School and Centre pages' Photos tab and by /photos/[kind]/[id].
// Every photo of a student with no Media Consent Form recorded is flagged; no
// photo is hidden for it.

type Student = {
  id: number;
  student_id: string | null;
  name: string;
  portrait_count: number;
  media_consent: boolean;
  variants?: string[];
  cover_url?: string | null;
};
type PhotoEvent = {
  id: number;
  name: string;
  held_on: string | null;
  description: string | null;
  photo_count: number;
  cover_url?: string | null;
};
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
  consent_status?: "ok" | "missing" | "unknown";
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
            {t === "portraits"
              ? `Student portraits (${overview.students.filter((s) => s.portrait_count > 0).length})`
              : `Centre events (${overview.events.length})`}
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

// A file picker that looks like the LMS's other buttons.
function FileButton({
  label,
  ariaLabel,
  multiple = false,
  disabled = false,
  variant = "secondary",
  onFiles,
}: {
  label: string;
  ariaLabel?: string;
  multiple?: boolean;
  disabled?: boolean;
  variant?: ButtonVariant;
  onFiles: (files: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button type="button" size="sm" variant={variant} disabled={disabled} onClick={() => input.current?.click()}>
        {label}
      </Button>
      <input
        ref={input}
        type="file"
        multiple={multiple}
        accept={PHOTO_ACCEPT}
        className="hidden"
        aria-label={ariaLabel ?? label}
        disabled={disabled}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          if (files.length) onFiles(files);
        }}
      />
    </>
  );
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

// The cards shown: students with a portrait, narrowed by the search and the
// "no media consent" filter (which turns itself off once nobody is missing it).
function usePortraitCards(students: Student[], search: string, noConsentOnly: boolean) {
  const withPortraits = useMemo(() => students.filter((s) => s.portrait_count > 0), [students]);
  const missingConsent = withPortraits.filter((s) => !s.media_consent).length;
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    const consentFilter = noConsentOnly && missingConsent > 0;
    return withPortraits.filter(
      (s) => (!consentFilter || !s.media_consent) && (!q || s.name.toLowerCase().includes(q) || (s.student_id ?? "").toLowerCase().includes(q)),
    );
  }, [withPortraits, search, noConsentOnly, missingConsent]);
  return { withPortraits, missingConsent, shown };
}

function Portraits({ place, overview, onChanged }: { place: PhotoPlace; overview: Overview; onChanged: () => Promise<void> }) {
  const [search, setSearch] = useState("");
  const [noConsentOnly, setNoConsentOnly] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [picking, setPicking] = useState(false);
  const { withPortraits, missingConsent, shown } = usePortraitCards(overview.students, search, noConsentOnly);
  const searching = search.trim() !== "";
  const selected = overview.students.find((s) => s.id === selectedId) ?? null;

  return (
    <div className="space-y-4">
      <PortraitsToolbar
        search={search}
        onSearch={setSearch}
        canEdit={overview.canEdit}
        onAdd={() => setPicking(true)}
        missingConsent={missingConsent}
        noConsentOnly={noConsentOnly}
        onNoConsentOnly={setNoConsentOnly}
        total={withPortraits.length}
      />
      {shown.length === 0 ? (
        <EmptyState
          title={searching ? "No matching students" : "No portraits yet"}
          hint={!searching && overview.canEdit ? "Use Add portrait to pick a student." : undefined}
        />
      ) : (
        <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 2xl:grid-cols-8">
          {shown.map((s) => (
            <li key={s.id}>
              <StudentCard student={s} onOpen={() => setSelectedId(s.id)} />
            </li>
          ))}
        </ul>
      )}
      <Modal open={picking} onClose={() => setPicking(false)} className="max-w-xl p-6">
        {picking && (
          <StudentPicker
            students={overview.students}
            onCancel={() => setPicking(false)}
            onPick={(id) => {
              setPicking(false);
              setSelectedId(id);
            }}
          />
        )}
      </Modal>
      <Modal open={selected !== null} onClose={() => setSelectedId(null)} className="max-w-4xl p-6">
        {selected && (
          <>
            <StudentPortraits key={selected.id} place={place} student={selected} canEdit={overview.canEdit} onChanged={onChanged} />
            <div className="mt-6 flex justify-end">
              <Button variant="secondary" onClick={() => setSelectedId(null)}>Close</Button>
            </div>
          </>
        )}
      </Modal>
    </div>
  );
}

function PortraitsToolbar({
  search,
  onSearch,
  canEdit,
  onAdd,
  missingConsent,
  noConsentOnly,
  onNoConsentOnly,
  total,
}: {
  search: string;
  onSearch: (value: string) => void;
  canEdit: boolean;
  onAdd: () => void;
  missingConsent: number;
  noConsentOnly: boolean;
  onNoConsentOnly: (value: boolean) => void;
  total: number;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div className="w-full sm:w-96">
        <Input placeholder="Search by name or Student ID" value={search} onChange={(e) => onSearch(e.target.value)} />
      </div>
      {canEdit && <Button size="sm" onClick={onAdd}>Add portrait</Button>}
      {missingConsent > 0 && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={noConsentOnly} onChange={(e) => onNoConsentOnly(e.target.checked)} />
          Only students with no media consent ({missingConsent})
        </label>
      )}
      <span className="text-sm text-text-muted sm:ml-auto">
        {total} {total === 1 ? "student has" : "students have"} portraits
      </span>
    </div>
  );
}

// Pick the student to add a portrait for: by default those with none yet.
function StudentPicker({
  students,
  onPick,
  onCancel,
}: {
  students: Student[];
  onPick: (id: number) => void;
  onCancel: () => void;
}) {
  const without = students.filter((s) => s.portrait_count === 0);
  const [which, setWhich] = useState<"without" | "with">(without.length > 0 ? "without" : "with");
  const [search, setSearch] = useState("");
  const q = search.trim().toLowerCase();
  const pool = which === "without" ? without : students.filter((s) => s.portrait_count > 0);
  const matches = pool.filter((s) => !q || s.name.toLowerCase().includes(q) || (s.student_id ?? "").toLowerCase().includes(q));
  return (
    <div className="space-y-3">
      <h2 className="text-lg font-bold uppercase tracking-wide text-text-primary">Add a portrait</h2>
      <SegmentedControl
        label="Students"
        hideLabel
        value={which}
        onChange={setWhich}
        options={[
          { value: "without", label: `No portrait yet (${without.length})` },
          { value: "with", label: `Has portraits (${students.length - without.length})` },
        ]}
      />
      <Input autoFocus placeholder="Search by name or Student ID" value={search} onChange={(e) => setSearch(e.target.value)} />
      <ul className="max-h-[50vh] divide-y divide-border overflow-y-auto rounded-lg border border-border">
        {matches.slice(0, 100).map((s) => (
          <li key={s.id}>
            <button
              type="button"
              onClick={() => onPick(s.id)}
              className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-hover-bg"
            >
              <span>
                {s.name || "Unnamed"} <span className="font-mono text-xs text-text-muted">{s.student_id}</span>
              </span>
              {!s.media_consent && <Badge variant="warning">No consent</Badge>}
            </button>
          </li>
        ))}
        {matches.length === 0 && <li className="px-3 py-2 text-sm text-text-muted">No matching students</li>}
        {matches.length > 100 && <li className="px-3 py-2 text-xs text-text-muted">Showing 100 of {matches.length}. Search to narrow down.</li>}
      </ul>
      <div className="mt-6 flex justify-end">
        <Button variant="secondary" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join("") || "?"
  );
}

function StudentCard({ student, onOpen }: { student: Student; onOpen: () => void }) {
  const have = new Set(student.variants ?? []);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group block w-full overflow-hidden rounded-lg border border-border bg-bg-card text-left shadow-sm transition hover:border-accent hover:shadow-md"
    >
      <div className="relative aspect-[3/4] bg-bg-card-alt">
        {student.cover_url ? (
          // eslint-disable-next-line @next/next/no-img-element -- short-lived S3 link
          <img src={student.cover_url} alt="" loading="lazy" className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full items-center justify-center text-2xl font-semibold text-text-muted">{initials(student.name)}</div>
        )}
        {!student.media_consent && (
          <span className="absolute left-2 top-2 rounded-lg bg-bg-card/95 shadow-sm">
            <Badge variant="warning">No consent</Badge>
          </span>
        )}
      </div>
      <div className="space-y-1 p-3">
        <div className="truncate text-sm font-bold text-text-primary">{student.name || "Unnamed"}</div>
        <div className="flex items-center justify-between gap-1">
          <span className="truncate font-mono text-xs text-text-muted">{student.student_id}</span>
          <span className="flex gap-1" aria-label={`${have.size} of 3 portraits`}>
            {VARIANTS.filter((v) => have.has(v.id)).map((v) => (
              <span key={v.id} title={v.label} className="rounded bg-bg-card-alt px-1 text-[10px] font-bold uppercase tracking-wide text-text-secondary">
                {v.id === "colour" ? "Colour" : v.id === "bnw" ? "B&W" : "Cutout"}
              </span>
            ))}
          </span>
        </div>
      </div>
    </button>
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
      // The portrait this screen shows: if someone replaced it meanwhile, the
      // server refuses (409) rather than silently replacing theirs.
      // A portrait filed elsewhere isn't shown here (the warning covers it), so
      // there is nothing to compare: send no id then.
      const showing = portraits?.find((p) => p.variant === variant)?.id ?? null;
      const check = showing === null && elsewhere.includes(variant) ? {} : { replacesPhotoId: showing };
      await uploadPhoto(file, { kind: "student_portrait", place, studentId: student.id, variant, ...check });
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
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 border-b border-border pb-4 pr-16">
        <h2 className="text-lg font-bold uppercase tracking-wide text-text-primary">{student.name || "Unnamed"}</h2>
        <span className="font-mono text-xs text-text-muted">{student.student_id}</span>
        <ConsentBadge missing={!student.media_consent} />
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
      {!portraits ? (
        !error && <p className="text-sm text-text-muted">Loading…</p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-3">
          {VARIANTS.map((v) => {
            const photo = portraits.find((p) => p.variant === v.id);
            if (!photo && !canEdit) return null;
            return (
              <Card key={v.id} elevation="sm" className="space-y-3 p-3">
                <div className="text-xs font-bold uppercase tracking-wide text-text-muted">{v.label}</div>
                {photo ? (
                  <a href={photo.url} target="_blank" rel="noreferrer" className="block">
                    {/* eslint-disable-next-line @next/next/no-img-element -- short-lived S3 link */}
                    <img src={photo.preview_url ?? photo.url} alt={`${v.label} portrait`} className="aspect-[3/4] w-full rounded-lg object-cover" />
                  </a>
                ) : (
                  <div className="flex aspect-[3/4] items-center justify-center rounded-lg border border-dashed border-border bg-bg-card-alt text-xs font-bold uppercase tracking-wide text-text-muted">
                    No photo
                  </div>
                )}
                {canEdit && !photo && elsewhere.includes(v.id) && (
                  <p className="text-xs text-text-muted">Uploading replaces this student&apos;s portrait on file elsewhere.</p>
                )}
                {canEdit && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <FileButton
                      label={busy === v.id ? "Uploading…" : photo ? "Replace" : "Upload"}
                      ariaLabel={`${photo ? "Replace" : "Upload"} ${v.label} portrait`}
                      variant={photo ? "secondary" : "primary"}
                      disabled={busy !== null}
                      onFiles={([file]) => void upload(v.id, file)}
                    />
                    {photo && <DeleteButton onConfirm={() => remove(photo.id)} />}
                  </div>
                )}
              </Card>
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
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-text-secondary">Photos from events held at this {place.kind === "centre" ? "centre" : "School"}.</p>
        {overview.canEdit && <Button size="sm" onClick={() => setCreating(true)}>New event</Button>}
      </div>
      {overview.events.length === 0 ? (
        <EmptyState
          title="No events yet"
          hint={overview.canEdit ? "Create an event, then add its photos." : undefined}
          action={overview.canEdit ? <Button size="sm" onClick={() => setCreating(true)}>New event</Button> : undefined}
        />
      ) : (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
          {overview.events.map((e) => (
            <li key={e.id}>
              <button
                type="button"
                onClick={() => setOpenId(e.id)}
                className="block w-full overflow-hidden rounded-lg border border-border bg-bg-card text-left shadow-sm transition hover:border-accent hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <div className="aspect-[4/3] bg-bg-card-alt">
                  {e.cover_url ? (
                    // eslint-disable-next-line @next/next/no-img-element -- short-lived S3 link
                    <img src={e.cover_url} alt="" loading="lazy" className="h-full w-full object-cover" />
                  ) : (
                    <div className="flex h-full items-center justify-center text-xs font-bold uppercase tracking-wide text-text-muted">No photos yet</div>
                  )}
                </div>
                <div className="space-y-1 p-3">
                  <div className="truncate text-sm font-bold text-text-primary">{e.name}</div>
                  <div className="flex justify-between font-mono text-xs text-text-muted">
                    <span>{formatDate(e.held_on) ?? "No date"}</span>
                    <span>
                      {e.photo_count} {e.photo_count === 1 ? "photo" : "photos"}
                    </span>
                  </div>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
      <Modal open={creating} onClose={() => setCreating(false)} className="max-w-md">
        {creating && (
          <EventForm
            title="New event"
            onCancel={() => setCreating(false)}
            onSave={async (fields) => {
              const { id } = await api<{ id: number }>("/api/comms-photos/events", jsonInit("POST", { placeKind: place.kind, placeId: place.id, ...fields }));
              setCreating(false);
              await onChanged();
              setOpenId(id);
            }}
          />
        )}
      </Modal>
    </div>
  );
}

function formatDate(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border px-4 py-10 text-center">
      <div className="text-xs font-bold uppercase tracking-wide text-text-muted">{title}</div>
      {hint && <p className="text-sm text-text-secondary">{hint}</p>}
      {action}
    </div>
  );
}

type EventFields = { name: string; heldOn: string | null; description: string | null };

function EventForm({
  title,
  initial,
  onSave,
  onCancel,
}: {
  title: string;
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
      className="p-6"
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
      <h2 className="text-lg font-bold uppercase tracking-wide text-text-primary">{title}</h2>
      <div className="mt-4 space-y-4">
        <div>
          <FormLabel htmlFor="event-name">Name</FormLabel>
          <Input id="event-name" placeholder="e.g. Diwali celebration" value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
        <div>
          <FormLabel htmlFor="event-date">Date</FormLabel>
          <Input id="event-date" type="date" value={heldOn} onChange={(e) => setHeldOn(e.target.value)} aria-label="Event date" />
        </div>
        <div>
          <FormLabel htmlFor="event-description">Description (optional)</FormLabel>
          <Input id="event-description" placeholder="Description (optional)" value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        {error && <p className="text-sm text-danger">{error}</p>}
      </div>
      <div className="mt-6 flex justify-end gap-3">
        <Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button>
        <Button type="submit" disabled={busy}>Save</Button>
      </div>
    </form>
  );
}

// The event's photos, loaded on open; reload() after an upload, tag or delete.
type TagStudent = { id: number; student_id: string | null; name: string; media_consent: boolean; taggable: boolean };
type EventBody = { photos: Photo[]; students?: TagStudent[] };

function useEventPhotos(eventId: number) {
  const [photos, setPhotos] = useState<Photo[] | null>(null);
  const [students, setStudents] = useState<TagStudent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const apply = useCallback((body: EventBody) => {
    setPhotos(body.photos);
    setStudents(body.students ?? []);
  }, []);
  const reload = useCallback(async () => {
    apply(await api<EventBody>(`/api/comms-photos/events/${eventId}`));
  }, [eventId, apply]);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const body = await api<EventBody>(`/api/comms-photos/events/${eventId}`);
        if (!cancelled) apply(body);
      } catch (err) {
        if (!cancelled) setError((err as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [eventId, apply]);
  return { photos, students, error, reload };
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
  const { photos, students, error, reload } = useEventPhotos(event.id);
  const [tagging, setTagging] = useState<Photo | null>(null);
  const [editing, setEditing] = useState(false);
  const names = useMemo(
    () => new Map([...overview.students, ...students].map((s) => [s.id, s.name || s.student_id || `#${s.id}`])),
    [overview.students, students],
  );
  const refresh = () => Promise.all([reload(), onChanged()]).then(() => undefined);
  const photoIds = useMemo(() => new Set((photos ?? []).map((p) => p.id)), [photos]);

  return (
    <div className="space-y-4">
      <Button variant="secondary" size="sm" onClick={onBack}>← All events</Button>
      <Card className="p-6">
        <EventSummary event={event}>
          {overview.canEdit && (
            <div className="flex flex-wrap items-center gap-2">
              <AddEventPhotos event={event} place={place} placeName={overview.place.name} photoIds={photoIds} onUploaded={refresh} />
              <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>Edit</Button>
              <DeleteButton
                label="Delete event"
                onConfirm={async () => {
                  await api(`/api/comms-photos/events/${event.id}`, { method: "DELETE" });
                  await onDeleted();
                }}
              />
            </div>
          )}
        </EventSummary>
        <div className="pt-4">
          {error && <p className="text-sm text-danger">{error}</p>}
          <EventPhotoGrid photos={photos} loading={!photos && !error} names={names} canEdit={overview.canEdit} onTag={setTagging} onDeleted={refresh} />
        </div>
      </Card>
      <Modal open={editing} onClose={() => setEditing(false)} className="max-w-md">
        {editing && (
          <EventForm
            title="Edit event"
            initial={event}
            onCancel={() => setEditing(false)}
            onSave={async (fields) => {
              await api(`/api/comms-photos/events/${event.id}`, jsonInit("PATCH", fields));
              setEditing(false);
              await onChanged();
            }}
          />
        )}
      </Modal>
      <Modal open={tagging !== null} onClose={() => setTagging(null)} className="max-w-md">
        {tagging && (
          <TagStudents
            photo={tagging}
            students={students}
            onClose={() => setTagging(null)}
            onSaved={async () => {
              setTagging(null);
              await reload();
            }}
          />
        )}
      </Modal>
    </div>
  );
}

function EventSummary({ event, children }: { event: PhotoEvent; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
      <div className="space-y-1">
        <h2 className="text-lg font-bold uppercase tracking-wide text-text-primary">{event.name}</h2>
        <div className="font-mono text-xs text-text-muted">
          {formatDate(event.held_on) ?? "No date"} · {event.photo_count} {event.photo_count === 1 ? "photo" : "photos"}
        </div>
        {event.description && <p className="text-sm text-text-secondary">{event.description}</p>}
      </div>
      {children}
    </div>
  );
}

function EventPhotoGrid({
  photos,
  loading,
  names,
  canEdit,
  onTag,
  onDeleted,
}: {
  photos: Photo[] | null;
  loading: boolean;
  names: Map<number, string>;
  canEdit: boolean;
  onTag: (photo: Photo) => void;
  onDeleted: () => Promise<void>;
}) {
  if (loading) return <p className="text-sm text-text-muted">Loading…</p>;
  if (!photos) return null;
  if (photos.length === 0) {
    return <EmptyState title="No photos yet" hint={canEdit ? "Use Add photos to upload this event's photos." : undefined} />;
  }
  return (
    <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 2xl:grid-cols-6">
      {photos.map((p) => (
        <li key={p.id}>
          <EventPhotoTile photo={p} names={names} canEdit={canEdit} onTag={() => onTag(p)} onDeleted={onDeleted} />
        </li>
      ))}
    </ul>
  );
}

// Upload many photos to an event, then offer the phone's share sheet so the
// uploader can post them to #field-photos as themselves (centres only).
function AddEventPhotos({
  event,
  place,
  placeName,
  photoIds,
  onUploaded,
}: {
  event: PhotoEvent;
  place: PhotoPlace;
  placeName: string;
  /** The event's photos now: a photo deleted after upload is not shared. */
  photoIds: Set<number>;
  onUploaded: () => Promise<void>;
}) {
  const [progress, setProgress] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [saved, setSaved] = useState<{ id: number; file: File }[]>([]);
  const [summary, setSummary] = useState<string | null>(null);
  const shareable = saved.filter((u) => photoIds.has(u.id)).map((u) => u.file);

  async function uploadAll(files: File[]) {
    setErrors([]);
    setSummary(null);
    const done: { id: number; file: File }[] = [];
    const failed: string[] = [];
    for (const [i, file] of files.entries()) {
      setProgress(`Uploading ${i + 1} of ${files.length}…`);
      try {
        // The cleaned file is what is stored and what is shared.
        const clean = await stripFile(file);
        const id = await uploadPhoto(clean, { kind: "event", place, eventId: event.id });
        done.push({ id, file: clean });
      } catch (err) {
        failed.push(`${file.name}: ${(err as Error).message}`);
      }
    }
    setProgress(null);
    setSaved(done);
    setErrors(failed);
    if (failed.length > 0) setSummary(`${done.length} of ${files.length} photos saved.`);
    await onUploaded();
  }

  const shareText = [event.name, event.held_on && `(${event.held_on})`, placeName].filter(Boolean).join(" ");

  return (
    <>
      <FileButton
        label={progress ?? "Add photos"}
        ariaLabel="Add photos"
        multiple
        variant="primary"
        disabled={progress !== null}
        onFiles={(files) => void uploadAll(files)}
      />
      {canShareFiles(shareable) && (
        <div className="flex w-full flex-wrap items-center gap-2 rounded-lg border border-border bg-bg-card-alt p-3 text-sm">
          <span>{shareable.length} photos saved. Post them to #field-photos as yourself:</span>
          <Button size="sm" onClick={() => sharePhotos(shareable, shareText).catch((err) => setErrors([(err as Error).message]))}>
            Share to Discord
          </Button>
        </div>
      )}
      {(summary || errors.length > 0) && (
        <div className="w-full space-y-1 text-sm text-danger" role="alert">
          {summary && <p className="font-bold">{summary}</p>}
          {errors.length > 0 && (
            <ul className="list-disc pl-5">
              {errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </>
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
  const consent = photo.consent_status ?? "unknown";
  return (
    <Card elevation="sm" className="overflow-hidden">
      <a href={photo.url} target="_blank" rel="noreferrer" className="relative block">
        {/* eslint-disable-next-line @next/next/no-img-element -- short-lived S3 link */}
        <img src={photo.preview_url ?? photo.url} alt="Event photo" className="aspect-square w-full object-cover" />
        {consent !== "ok" && (
          <span className="absolute left-2 top-2 rounded-lg bg-bg-card/95 shadow-sm">
            {consent === "missing" ? (
              <ConsentBadge missing />
            ) : (
              // Nobody tagged yet, so nobody's consent has been checked.
              <Badge variant="warning">Not tagged: consent unknown</Badge>
            )}
          </span>
        )}
      </a>
      <div className="space-y-2 p-3">
        <p className="min-h-[1rem] truncate text-xs text-text-muted">
          {tagged.length > 0 ? tagged.map((id) => names.get(id) ?? `#${id}`).join(", ") : "No students tagged"}
        </p>
        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" onClick={onTag}>Tag students</Button>
            <DeleteButton
              onConfirm={async () => {
                await api(`/api/comms-photos/${photo.id}`, { method: "DELETE" });
                await onDeleted();
              }}
            />
          </div>
        )}
      </div>
    </Card>
  );
}

function TagStudents({
  photo,
  students,
  onClose,
  onSaved,
}: {
  photo: Photo;
  students: TagStudent[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const tagged = useMemo(() => new Set(photo.tagged_student_ids ?? []), [photo.tagged_student_ids]);
  const [chosen, setChosen] = useState<Set<number>>(tagged);
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const q = search.trim().toLowerCase();
  // Students this user may tag here, plus anyone already tagged (who can be
  // untagged even if they have left the roster or are at another centre).
  const shown = students.filter(
    (s) => (s.taggable || tagged.has(s.id)) && (!q || s.name.toLowerCase().includes(q) || (s.student_id ?? "").toLowerCase().includes(q)),
  );
  return (
    <div className="p-6">
      <h2 className="text-lg font-bold uppercase tracking-wide text-text-primary">Who is in this photo?</h2>
      <div className="mt-4 space-y-3">
        <Input placeholder="Search students" value={search} onChange={(e) => setSearch(e.target.value)} />
        <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-lg border border-border text-sm">
          {shown.map((s) => (
            <li key={s.id}>
              <label className="flex min-h-[44px] cursor-pointer items-center gap-3 px-3 py-2 hover:bg-hover-bg">
                <input
                  type="checkbox"
                  checked={chosen.has(s.id)}
                  disabled={!s.taggable && !chosen.has(s.id)}
                  onChange={(e) => {
                    const next = new Set(chosen);
                    if (e.target.checked) next.add(s.id);
                    else next.delete(s.id);
                    setChosen(next);
                  }}
                />
                <span className="flex-1">
                  {s.name || "Unnamed"} <span className="font-mono text-xs text-text-muted">{s.student_id}</span>
                  {!s.taggable && <span className="block text-xs text-text-muted">Not on this roster: can be untagged only</span>}
                </span>
                {!s.media_consent && <Badge variant="warning">No consent</Badge>}
              </label>
            </li>
          ))}
        </ul>
        {error && <p className="text-sm text-danger">{error}</p>}
      </div>
      <div className="mt-6 flex justify-end gap-3">
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button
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
      </div>
    </div>
  );
}
