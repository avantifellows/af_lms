"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import {
  AlertTriangle, BookOpen, Briefcase, CheckCircle2, ChevronDown, Compass, GraduationCap, Info, Loader2, RotateCcw, Sparkles, X,
} from "lucide-react";
import { Badge, Button, Card, FormLabel, Input, Select } from "@/components/ui";
import HistoryPanel, { HistoryButton, formatDate, restoreVersion, useJourney, type JourneyEntry } from "./AlumniHistory";
import Initials from "./Initials";
import ReferencePicker from "./ReferencePicker";
import ContactFields, { contactErrors } from "./ContactFields";
import ContactPutBack from "./ContactPutBack";
import {
  ALUMNI_SECTIONS, ENUMS, PROFILE_GROUPS, isFieldShown, isFieldStale,
  type FieldDef, type SectionDef, type Values,
} from "@/lib/alumni/fields";
import { needsConfirm, type Issue } from "@/lib/alumni/checks";
import { CONTACT_FIELDS, contactFieldId, contactFromProfile, replaceWarnings, type Contact, type ContactKey } from "@/lib/alumni/contact-fields";
import { MAX_REMARK_DETAILS, REMARK_OPTIONS, remarkNote, type Remark, type SavedRemark } from "@/lib/alumni/remarks";
import { allowedDegrees, isDegreeCompatible } from "@/lib/alumni/compat";
import {
  MAX_YEAR, MIN_YEAR, answerLabel, checkContext, degreeMismatchMessage, isClearWarning, reviewSave, staysAfterClear,
} from "@/lib/alumni/validation";

interface EntryContext {
  kind: "new" | "edit";
  ids: { enrollmentUserId: string; studentId: string; alumniId: string };
  name: string;
  afid: string;
  program: string;
  school: string;
  cohortYear: string;
  profile: Values;
  alumni: Values;
  codeNames: Record<string, string>;
  /** The record's version; sent back on save so another person's save isn't overwritten. */
  version: string;
  /** The phone is the student's login (it can't be changed here). */
  phoneLocked?: boolean;
  /** The latest call remark in their history. */
  lastRemark?: SavedRemark;
}

interface SavedEntry {
  action: "inserted" | "updated";
  alumniId: string;
  changed: string[];
  notCleared: string[];
  /** Saved answers this save cleared. */
  cleared?: string[];
  /** The record's version after this save. */
  version: string;
  /** The call remark saved with it. */
  remark?: string;
}

/**
 * Which record the form is for. Alumni are not Students (ADR 0008): an
 * existing alumnus is addressed by alumni.id; a pass-out not yet added, by
 * user.id.
 */
export type AlumniEntryRef = { kind: "alumnus" | "pass-out"; id: string };

function entryUrl(ref: AlumniEntryRef): string {
  const id = encodeURIComponent(ref.id);
  return ref.kind === "alumnus" ? `/api/alumni/${id}` : `/api/alumni/pass-out/${id}`;
}

interface Props {
  entry: AlumniEntryRef;
  /** Called after a successful save (e.g. to refresh the student lists). */
  onSaved?: () => void;
  /** False for view-only access (read_only): the form shows, but there's no Save. */
  canEdit?: boolean;
  /** Told when the form gets (or loses) answers not saved yet. */
  onDirtyChange?: (dirty: boolean) => void;
}

const SECTION_ICONS: Record<string, React.ReactNode> = {
  status: <Compass className="h-4 w-4" aria-hidden />,
  ug: <GraduationCap className="h-4 w-4" aria-hidden />,
  pg: <BookOpen className="h-4 w-4" aria-hidden />,
  work: <Briefcase className="h-4 w-4" aria-hidden />,
  more: <Sparkles className="h-4 w-4" aria-hidden />,
};

/** Statuses that mean the student took a gap year. */
const GAP_STATUS_FIELDS = ["ug_status", "current_status"];

/** Loads the form data from `url`; bumping `version` reloads it (after a save). */
function useEntry(url: string, version: number) {
  const [context, setContext] = useState<EntryContext | null>(null);
  const [values, setValues] = useState<Values>({});
  const [names, setNames] = useState<Record<string, string>>({});
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(url);
        const body = await res.json();
        if (cancelled) return;
        if (!res.ok) throw new Error(body?.error || "Couldn't load this student.");
        setContext(body);
        setValues(body.alumni ?? {});
        setNames(body.codeNames ?? {});
      } catch (err) {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : "Couldn't load this student.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [url, version]);

  return { context, values, setValues, names, setNames, loadError };
}

/** The same review the server runs, live — unusual answers show under their field while typing. */
function useReview(values: Values, context: EntryContext | null) {
  const review = useMemo(
    () => (context ? reviewSave(values, context.alumni, checkContext(context.profile), context.kind === "edit") : null),
    [values, context],
  );
  const warningsByField = useMemo(() => {
    const map: Record<string, Issue[]> = {};
    for (const w of review?.warnings ?? []) (map[w.field] ??= []).push(w);
    return map;
  }, [review]);
  return { review, warningsByField };
}

type SaveOutcome =
  | { kind: "saved"; entry: SavedEntry }
  | { kind: "confirm"; warnings: Issue[] }
  | { kind: "failed"; error: string; fieldErrors: Record<string, string>; contactSaved?: Contact };

/** Sends the answers; the server re-checks everything and saves through the DB Service. */
async function postSave(
  url: string,
  values: Values,
  confirmed: string[],
  version: string,
  remark: Remark,
  contact: { typed: Contact; before: Contact },
): Promise<SaveOutcome> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        values, confirmed, version,
        ...(Object.keys(contact.typed).length ? { contact: contact.typed, contactBefore: contact.before } : {}),
        ...(remark.option ? { remark } : {}),
      }),
    });
    const body = await res.json();
    if (res.status === 409 && body?.warnings) return { kind: "confirm", warnings: body.warnings };
    if (!res.ok) {
      return { kind: "failed", error: body?.error || "Couldn't save. Try again.", fieldErrors: body?.fieldErrors ?? {}, contactSaved: body?.contactSaved };
    }
    return { kind: "saved", entry: body as SavedEntry };
  } catch {
    return { kind: "failed", error: "Couldn't save. Check your connection and try again.", fieldErrors: {} };
  }
}

function savedToast(name: string, entry: SavedEntry) {
  if (!entry.changed.length && !entry.cleared?.length && !entry.notCleared.length && entry.remark) {
    toast.success(`Remark saved — ${name || "student"}`, { description: entry.remark, duration: 8000 });
    return;
  }
  const fields = entry.changed.length || !entry.cleared?.length ? `${entry.changed.length} field${entry.changed.length === 1 ? "" : "s"} written.` : "";
  const cleared = entry.cleared?.length ? `Cleared: ${entry.cleared.join(", ")}.` : "";
  const kept = entry.notCleared.length ? `Kept on record (blank in form): ${entry.notCleared.join(", ")}.` : "";
  toast.success(`${entry.action === "inserted" ? "Added to" : "Updated in"} the alumni table — ${name || "student"}`, {
    description: [`alumni_id ${entry.alumniId}${fields ? ` · ${fields}` : ""}`, cleared, entry.remark && `Remark: ${entry.remark}.`, kept].filter(Boolean).join(" "),
    duration: 8000,
  });
}

/**
 * The answers after one change. A Gap Year status means they took a gap year,
 * so "Took a gap year?" is filled in for them (with a short notice).
 */
function withAnswer(values: Values, column: string, value: string): Values {
  const next = { ...values, [column]: value };
  if (GAP_STATUS_FIELDS.includes(column) && value === "Gap Year" && !values.did_you_take_a_gap_year) {
    next.did_you_take_a_gap_year = "Yes";
    toast.info('"Took a gap year?" set to Yes', { duration: 3000 });
  }
  return next;
}

/** Every warning confirmed so far in this save, plus the ones just confirmed (so the dialog can't loop). */
const withConfirmed = (confirmed: string[], issues: Issue[]) => [...new Set([...confirmed, ...issues.map((w) => w.id)])];

/** Removes one key from a record, returning the same object when it wasn't there. */
const without = (record: Record<string, string>, key: string) => {
  if (!record[key]) return record;
  const next = { ...record };
  delete next[key];
  return next;
};

/** Save state: field errors, unsaved changes, saving, and the unusual answers waiting for "yes, save anyway". */
function useSaveFlow() {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [formError, setFormError] = useState("");
  /** Unusual answers waiting for "yes, save anyway". */
  const [confirming, setConfirming] = useState<Issue[] | null>(null);
  /** Warning ids already confirmed for the save in progress. */
  const [confirmed, setConfirmed] = useState<string[]>([]);
  /**
   * The version our last save produced, and the loaded record it was saved
   * over. It counts only until the reload brings a new record in: from then on
   * that record's version is the one to send (someone may have saved since).
   */
  const [lastSave, setLastSave] = useState<{ version: string; over: EntryContext } | null>(null);

  return {
    errors, dirty, saving, justSaved, formError, confirming, confirmed, setConfirming,
    /** The version to send: our own last save's until the reload lands, else the one loaded. */
    versionFor: (loaded: EntryContext) => (lastSave?.over === loaded ? lastSave.version : loaded.version),
    /** Back to a clean form (after a restore reloads the record). */
    reset() {
      setErrors({});
      setDirty(false);
      setJustSaved(false);
      setFormError("");
      setConfirming(null);
      setConfirmed([]);
      setLastSave(null);
    },
    /** Close the confirm dialog; its confirmations don't carry over. */
    cancel() {
      setConfirming(null);
      setConfirmed([]);
    },
    /** A field changed: clear its error, mark the form unsaved, forget earlier confirmations. */
    edited(column: string) {
      setConfirmed([]);
      setErrors((prev) => without(prev, column));
      setDirty(true);
      setJustSaved(false);
      setFormError("");
    },
    /** The local review ran: show its errors. */
    reviewed(fieldErrors: Record<string, string>) {
      setErrors(fieldErrors);
      setFormError("");
    },
    start(ids: string[]) {
      setSaving(true);
      setFormError("");
      setConfirmed(ids);
    },
    /** Applies the server's answer to a save over `over`; returns the saved entry, or null if it wasn't saved. */
    finish(outcome: SaveOutcome, over: EntryContext): SavedEntry | null {
      setSaving(false);
      if (outcome.kind === "confirm") {
        setConfirming(outcome.warnings);
        return null;
      }
      if (outcome.kind === "failed") {
        // Close the confirm dialog, or it hides the error.
        setConfirming(null);
        setErrors(outcome.fieldErrors);
        setFormError(outcome.error);
        return null;
      }
      setConfirming(null);
      setConfirmed([]);
      setDirty(false);
      setJustSaved(true);
      setLastSave({ version: outcome.entry.version, over });
      return outcome.entry;
    },
  };
}

export default function AlumniForm({ entry, onSaved, canEdit = true, onDirtyChange }: Props) {
  /** Becomes the new alumnus once a pass-out is saved. */
  const [ref, setRef] = useState(entry);
  /** Bumped after a save to reload the record from the database. */
  const [version, setVersion] = useState(0);
  const url = entryUrl(ref);
  const { context, values, setValues, names, setNames, loadError } = useEntry(url, version);
  const { review, warningsByField } = useReview(values, context);
  const flow = useSaveFlow();
  const { errors, dirty, saving, justSaved, formError, confirming, confirmed } = flow;
  const remark = useCallRemark();
  const contact = useContactEdit(flow.edited);
  const history = useHistoryView(context, version);
  useReportDirty(dirty, onDirtyChange);

  const visibleSections = useMemo(
    () => ALUMNI_SECTIONS.filter((s) => s.fields.some((f) => isFieldShown(s, f, values))),
    [values],
  );

  if (loadError) {
    return (
      <div className="flex items-start gap-2 rounded-lg bg-danger-bg p-4 text-sm text-danger">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {loadError}
      </div>
    );
  }
  if (!context || !review) return <FormSkeleton />;

  const setValue = (column: string, value: string) => {
    setValues(withAnswer(values, column, value));
    flow.edited(column);
  };

  const submit = async (ids: string[]) => {
    flow.start(ids);
    const outcome = await postSave(url, values, ids, flow.versionFor(context), remark.sending, contact.sending(context.profile));
    contact.after(outcome);
    const saved = flow.finish(outcome, context);
    if (!saved) return;
    remark.reset();
    contact.clear();
    // Reload what's now in the database, as the alumnus (a saved pass-out now is one).
    setRef({ kind: "alumnus", id: saved.alumniId });
    setVersion((v) => v + 1);
    onSaved?.();
    savedToast(context.name, saved);
  };

  const save = () => {
    // Same review the server runs — catch problems without a round trip.
    const onRecord = contact.onRecord(context.profile);
    const fieldErrors = withContactErrors(withRemarkError(review.errors, remark.sending), contact.typed, onRecord);
    // Replacing a phone / WhatsApp / email is asked here too, so a clear and a replace are one confirm.
    const warnings = [...review.warnings, ...replaceWarnings(contact.typed, onRecord)];
    flow.reviewed(fieldErrors);
    runStep(nextStep({ errors: fieldErrors, warnings }), { fix: scrollToField, confirm: flow.setConfirming, send: () => submit([]) });
  };

  /** After a restore: the record reloads, so typed changes, errors and the remark go. */
  const reload = () => {
    history.select(null);
    flow.reset();
    remark.reset();
    contact.clear();
    setVersion((v) => v + 1);
    onSaved?.();
  };

  if (history.preview) {
    return <VersionView context={context} history={history} preview={history.preview} canEdit={canEdit} unsaved={dirty} onRestored={reload} />;
  }

  return (
    <div className="space-y-5">
      <FormHeader
        context={context}
        actions={<HistoryButton count={history.count} onClick={history.show} />}
      />

      <EditNote kind={context.kind} />

      <ContactFields
        onRecord={contact.onRecord(context.profile)}
        typed={contact.typed}
        errors={errors}
        canEdit={canEdit}
        phoneLocked={context.phoneLocked}
        onChange={contact.set}
      />

      <ProfileSummary profile={context.profile} />

      {visibleSections.map((section, i) => (
        <FormSectionBlock
          key={section.id}
          step={i + 1}
          section={section}
          values={values}
          previous={context.alumni}
          names={names}
          previousNames={context.codeNames}
          errors={errors}
          warnings={warningsByField}
          onValue={setValue}
          onName={(column, name) => setNames((prev) => ({ ...prev, [column]: name }))}
        />
      ))}

      <RemarkBlock
        remark={remark.changed}
        saved={context.lastRemark}
        isNew={context.kind === "new"}
        canEdit={canEdit}
        error={errors.remark}
        onChange={(next) => {
          remark.set(next);
          flow.edited("remark");
        }}
      />

      <SaveBar canEdit={canEdit}>
        <Button type="button" onClick={save} disabled={saving} className="min-w-[140px]">
          <SaveLabel saving={saving} kind={context.kind} />
        </Button>
        <SaveStatus
          errorCount={Object.keys(errors).length}
          formError={formError}
          dirty={dirty}
          justSaved={justSaved}
          pendingWarnings={needsConfirm(review.warnings).length}
        />
      </SaveBar>

      {confirming && (
        <ConfirmDialog
          issues={confirming}
          {...clearsIn(confirming, context)}
          saving={saving}
          onCancel={flow.cancel}
          onConfirm={() => submit(withConfirmed(confirmed, confirming))}
        />
      )}

      {history.panel}
    </div>
  );
}

const NO_REMARK: Remark = { option: "", details: "" };

/**
 * This call's remark. The box starts empty for every call; the last saved
 * remark is shown beside it (RemarkBlock), and "Same as last call" copies it in.
 */
function useCallRemark() {
  const [changed, set] = useState<Remark | null>(null);
  return { changed, set, sending: changed ?? NO_REMARK, reset: () => set(null) };
}

/**
 * What happened on this call (saved with the call's history row, not on the
 * alumni record). The last saved remark shows above the box, as text: nothing
 * is saved again unless the person picks a remark or "Same as last call".
 */
function RemarkBlock({
  remark: changed, saved, isNew, canEdit, error, onChange,
}: {
  remark: Remark | null;
  saved?: SavedRemark;
  isNew: boolean;
  canEdit: boolean;
  error?: string;
  onChange: (r: Remark) => void;
}) {
  if (!canEdit) return null; // a remark is part of a save
  const remark = changed ?? NO_REMARK;
  const option = REMARK_OPTIONS.find((o) => o.label === remark.option);
  return (
    <section className="rounded-xl border border-border bg-bg-card px-4 py-3">
      {saved && <LastRemark saved={saved} onSame={() => onChange({ option: saved.option, details: saved.details })} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <FormLabel htmlFor="f-remark">Call remark</FormLabel>
          <Select
            id="f-remark"
            value={remark.option}
            onChange={(e) => onChange({ option: e.target.value, details: "" })}
            aria-invalid={!!error && !option?.details}
          >
            <option value="">— No remark —</option>
            {REMARK_OPTIONS.map((o) => (
              <option key={o.label} value={o.label}>{o.label}</option>
            ))}
          </Select>
          {option?.hint && <p className="mt-1.5 text-xs text-text-muted">{option.hint}</p>}
        </div>
        {option?.details && (
          <div>
            <FormLabel htmlFor="f-remark-details">{option.details.required ? "Remark" : "Details"}</FormLabel>
            <Input
              id="f-remark-details"
              value={remark.details}
              maxLength={MAX_REMARK_DETAILS}
              placeholder={option.details.placeholder}
              onChange={(e) => onChange({ option: remark.option, details: e.target.value })}
              aria-invalid={!!error}
            />
          </div>
        )}
      </div>
      {error ? (
        <p className="mt-1.5 flex items-start gap-1 text-xs text-danger">
          <AlertTriangle className="mt-px h-3 w-3 shrink-0" aria-hidden /> {error}
        </p>
      ) : (
        <p className="mt-1.5 text-xs text-text-muted">
          Saved in this alumnus&apos;s history with today&apos;s call.
          {!isNew && " You can save a remark even if nothing else changed."}
        </p>
      )}
    </section>
  );
}

/** The last call's remark, as text, with a button to record the same outcome for this call. */
function LastRemark({ saved, onSame }: { saved: SavedRemark; onSame: () => void }) {
  const text = saved.details ? `${saved.option}: ${saved.details}` : saved.option;
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-bg-card-alt px-3 py-2 text-sm">
      <p className="text-text-secondary">
        <span className="font-semibold text-text-primary">Last remark:</span> {text}
        <span className="text-text-muted"> · {formatDate(saved.on)}{saved.by && ` · ${saved.by}`}</span>
      </p>
      <button type="button" onClick={onSame} className="text-xs font-semibold text-accent hover:underline">
        Same as last call
      </button>
    </div>
  );
}

/** After the local review: fix a field first, confirm unusual answers, or send. */
function nextStep(review: { errors: Record<string, string>; warnings: Issue[] }):
  | { kind: "fix"; field: string }
  | { kind: "confirm"; warnings: Issue[] }
  | { kind: "send" } {
  const firstError = Object.keys(review.errors)[0];
  if (firstError) return { kind: "fix", field: firstError };
  const toConfirm = needsConfirm(review.warnings);
  return toConfirm.length ? { kind: "confirm", warnings: toConfirm } : { kind: "send" };
}

/** Does what the step says: scroll to the field to fix, ask to confirm, or send. */
function runStep(
  step: ReturnType<typeof nextStep>,
  on: { fix: (field: string) => void; confirm: (warnings: Issue[]) => void; send: () => void },
) {
  if (step.kind === "fix") on.fix(step.field);
  else if (step.kind === "confirm") on.confirm(step.warnings);
  else on.send();
}

function scrollToField(column: string) {
  document.getElementById(`f-${column}`)?.scrollIntoView?.({ behavior: "smooth", block: "center" });
}

/** For an existing record: what saving writes, and that a cleared answer is asked about first. */
function EditNote({ kind }: { kind: EntryContext["kind"] }) {
  if (kind !== "edit") return null;
  return (
    <p className="flex items-start gap-2 rounded-lg bg-info-bg px-3 py-2 text-xs text-text-secondary">
      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-text-muted" aria-hidden />
      Saving writes the fields you fill in or change. Clearing a saved answer removes it once you confirm (the old
      value stays in History). Phone, WhatsApp and email can&apos;t be left blank.
    </p>
  );
}

function FormHeader({ context, actions }: { context: EntryContext; actions?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-start gap-4">
      <Initials name={context.name || "?"} size="lg" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-xl font-extrabold text-text-primary">{context.name || "(no name)"}</h2>
          <Badge variant={context.kind === "new" ? "danger" : "default"}>
            {context.kind === "new" ? "New alumni entry" : "Edit alumni record"}
          </Badge>
        </div>
        <p className="mt-0.5 text-sm text-text-secondary">
          {[context.program, context.school].filter(Boolean).join(" · ")}
          {context.cohortYear && ` · cohort ${context.cohortYear}`}
        </p>
        <div className="mt-2 flex flex-wrap gap-1.5 font-mono text-[11px]">
          <IdChip label="AFID" value={context.afid} />
          <IdChip label="enrollment_user_id" value={context.ids.enrollmentUserId} />
          <IdChip label="student.id" value={context.ids.studentId} />
          {context.kind === "edit" && <IdChip label="alumni_id" value={context.ids.alumniId} />}
        </div>
      </div>
      {actions && <div className="shrink-0">{actions}</div>}
    </header>
  );
}

/** The review's field errors, plus the remark's when it has one (Other needs its text). */
function withRemarkError(errors: Record<string, string>, remark: Remark): Record<string, string> {
  const note = remarkNote(remark);
  return "error" in note ? { ...errors, remark: note.error } : errors;
}

/** The errors so far, plus the changed contact fields' (a bad phone or email). */
const withContactErrors = (errors: Record<string, string>, typed: Contact, profile: Values) => ({
  ...errors, ...contactErrors(typed, profile),
});

/**
 * Phone / WhatsApp / email as typed this call (untouched ones aren't in
 * `typed`). `saved`: values a failed save still wrote (the contact went
 * through, the rest didn't) — on record now, though the form hasn't reloaded.
 */
function useContactEdit(edited: (field: string) => void) {
  const [typed, setTyped] = useState<Contact>({});
  const [saved, setSaved] = useState<Contact>({});
  const onRecord = (profile: Values): Contact => ({ ...contactFromProfile(profile), ...saved });
  return {
    typed,
    onRecord,
    set(key: ContactKey, value: string) {
      setTyped((prev) => ({ ...prev, [key]: value }));
      edited(contactFieldId(key));
    },
    /** What a save sends: the typed values, and the ones the person saw (the server checks nobody changed them). */
    sending: (profile: Values) => ({ typed, before: onRecord(profile) }),
    /** A failed save that still wrote the contact: take it as on record, so a retry doesn't send it again. */
    after(outcome: SaveOutcome) {
      const written = outcome.kind === "failed" ? outcome.contactSaved : undefined;
      if (!written) return;
      setSaved((prev) => ({ ...prev, ...written }));
      setTyped((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => !(key in written))));
    },
    clear() {
      setTyped({});
      setSaved({});
    },
  };
}

/** Tells the parent (a popup) when the form gets or loses answers not saved yet. */
function useReportDirty(dirty: boolean, onDirtyChange: ((dirty: boolean) => void) | undefined) {
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
}

/** The form showing a version picked in the history (read-only), with the panel still open. */
function VersionView({ context, history, preview, canEdit, unsaved, onRestored }: {
  context: EntryContext;
  history: ReturnType<typeof useHistoryView>;
  /** The version picked. */
  preview: JourneyEntry;
  canEdit: boolean;
  unsaved: boolean;
  onRestored: () => void;
}) {
  return (
    <div className="space-y-5">
      <FormHeader context={context} actions={<HistoryButton count={history.count} onClick={history.show} />} />
      <VersionPreview
        key={preview.id}
        entry={preview}
        alumniId={context.ids.alumniId}
        version={context.version}
        canEdit={canEdit}
        unsaved={unsaved}
        onRestored={onRestored}
        onBack={() => history.select(null)}
        contact={
          <ContactPutBack
            notes={preview.notes}
            alumniId={context.ids.alumniId}
            alumni={context.alumni}
            version={context.version}
            profile={context.profile}
            phoneLocked={context.phoneLocked}
            canEdit={canEdit}
            unsaved={unsaved}
            onDone={onRestored}
          />
        }
      />
      {history.panel}
    </div>
  );
}

/**
 * Version history: the panel on the right, and the version picked there,
 * which the form shows in place of the current record. Closing the panel
 * goes back to the current record.
 */
function useHistoryView(context: EntryContext | null, reloadKey: number) {
  const alumniId = context?.kind === "edit" ? context.ids.alumniId : null;
  const journey = useJourney(alumniId, reloadKey);
  const [open, setOpen] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const preview = journey?.entries.find((e) => e.id === previewId) ?? null;
  const select = (entry: JourneyEntry | null) => {
    setPreviewId(entry?.id ?? null);
    // On a phone the panel covers the whole screen: close it to show the version (History reopens it).
    if (entry && !window.matchMedia?.("(min-width: 640px)").matches) setOpen(false);
  };
  const close = () => {
    setOpen(false);
    setPreviewId(null);
  };
  return {
    journey,
    preview,
    select,
    /** Versions so far, or null while the history loads (or is off). */
    count: journey ? journey.entries.length : null,
    show: () => setOpen(true),
    panel: open && journey ? <HistoryPanel journey={journey} selectedId={previewId} onSelect={select} onClose={close} /> : null,
  };
}

const noop = () => {};

/** One version of the record, read-only, with the fields it changed highlighted; it can be restored from here. */
function VersionPreview({
  entry, alumniId, version, canEdit, unsaved, onRestored, onBack, contact,
}: {
  entry: JourneyEntry;
  alumniId: string;
  version: string;
  canEdit: boolean;
  /** The form has changes not saved yet: a restore discards them. */
  unsaved: boolean;
  onRestored: () => void;
  onBack: () => void;
  /** Put back the contact details this version's note says changed (restore doesn't touch them). */
  contact?: ReactNode;
}) {
  const [confirming, setConfirming] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const sections = ALUMNI_SECTIONS.filter((s) => s.fields.some((f) => isFieldShown(s, f, entry.values)));
  const changed = entry.changes.map((c) => c.column);

  const restore = async () => {
    setRestoring(true);
    const result = await restoreVersion(alumniId, entry, version);
    setRestoring(false);
    if ("error" in result) {
      toast.error(result.error);
      return;
    }
    toast.success(`Restored the record of ${formatDate(entry.reportedOn)}`, { description: `Changed: ${result.changed.join(", ")}` });
    onRestored();
  };

  return (
    <>
      <p className="flex items-start gap-2 rounded-lg bg-info-bg px-3 py-2 text-sm text-text-secondary">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-info" aria-hidden />
        <span>
          Viewing the record as it was on <strong>{formatDate(entry.reportedOn)}</strong>
          {entry.notes && <> · “{entry.notes}”</>}. Read-only
          {changed.length > 0 && "; highlighted fields changed in this version"}.
        </span>
      </p>
      {entry.changes.length > 0 && (
        // As text too: a cleared field, or one in a section not shown, has no box to highlight.
        <ul aria-label="Changed in this version" className="space-y-0.5 rounded-lg border border-border px-3 py-2 text-xs">
          {entry.changes.map((c) => (
            <li key={c.column}>
              <span className="font-medium text-text-secondary">{c.label}:</span>{" "}
              <span className="text-text-muted line-through">{c.before || "blank"}</span> → <span className="font-semibold">{c.after || "blank"}</span>
            </li>
          ))}
        </ul>
      )}
      {contact}
      <fieldset disabled className="min-w-0 space-y-5">
        {sections.map((section, i) => (
          <FormSectionBlock
            key={section.id}
            step={i + 1}
            section={section}
            values={entry.values}
            previous={entry.values}
            names={entry.names}
            errors={{}}
            warnings={{}}
            highlight={changed}
            onValue={noop}
            onName={noop}
          />
        ))}
      </fieldset>
      <SaveBar canEdit>
        <Button type="button" variant="secondary" onClick={onBack} disabled={restoring}>
          Back to current
        </Button>
        {canEdit && !entry.matchesCurrent && !confirming && (
          <Button type="button" onClick={() => setConfirming(true)}>
            <RotateCcw className="h-4 w-4" aria-hidden /> Restore this version
          </Button>
        )}
        {confirming && (
          <span className="flex flex-wrap items-center gap-2 text-sm text-warning-text">
            Put the record back to this version? Newer versions stay in the history.
            {unsaved && <strong> Your unsaved changes in the form will be lost.</strong>}
            <Button type="button" size="sm" onClick={restore} disabled={restoring}>
              {restoring && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />} Restore
            </Button>
            <Button type="button" variant="secondary" size="sm" onClick={() => setConfirming(false)} disabled={restoring}>
              Cancel
            </Button>
          </span>
        )}
        {entry.matchesCurrent && <span className="text-sm text-text-muted">The record already matches this version.</span>}
      </SaveBar>
    </>
  );
}

/** The sticky bar under the form: Save and its status, or a view-only note. */
function SaveBar({ canEdit, children }: { canEdit: boolean; children: ReactNode }) {
  return (
    <div className="sticky bottom-0 z-10 -mx-6 -mb-6 flex flex-wrap items-center gap-3 rounded-b-xl border-t border-border bg-bg-card/95 px-6 py-4 backdrop-blur">
      {canEdit ? (
        children
      ) : (
        <span className="flex items-center gap-1.5 text-sm text-text-muted">
          <Info className="h-4 w-4" aria-hidden /> View only: your access can&apos;t save alumni changes.
        </span>
      )}
    </div>
  );
}

function SaveLabel({ saving, kind }: { saving: boolean; kind: EntryContext["kind"] }) {
  if (!saving) return <>{kind === "edit" ? "Save changes" : "Save"}</>;
  return (
    <>
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Saving…
    </>
  );
}

/** One line next to Save: what needs fixing, what's unsaved, or that it saved. */
function SaveStatus({
  errorCount, formError, dirty, justSaved, pendingWarnings,
}: { errorCount: number; formError: string; dirty: boolean; justSaved: boolean; pendingWarnings: number }) {
  if (errorCount > 0) {
    return (
      <span className="flex items-center gap-1 text-sm text-danger">
        <AlertTriangle className="h-4 w-4" aria-hidden /> {errorCount} {errorCount === 1 ? "field needs" : "fields need"} fixing.
      </span>
    );
  }
  if (formError) return <span className="text-sm text-danger">{formError}</span>;
  if (dirty) {
    return (
      <span className="text-sm text-text-muted">
        Unsaved changes{pendingWarnings > 0 && ` · ${pendingWarnings} answer${pendingWarnings === 1 ? "" : "s"} to confirm`}
      </span>
    );
  }
  if (!justSaved) return null;
  return (
    <span className="inline-flex items-center gap-1 text-sm font-medium text-success">
      <CheckCircle2 className="h-4 w-4" aria-hidden /> Saved to the alumni table
    </span>
  );
}

function IdChip({ label, value }: { label: string; value: string }) {
  return (
    <span className="rounded-md bg-bg-card-alt px-1.5 py-0.5 text-text-muted">
      {label} <span className="font-semibold text-text-primary">{value || "—"}</span>
    </span>
  );
}

function FormSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading student">
      <div className="flex items-center gap-4">
        <div className="animate-pulse rounded-full bg-bg-card-alt h-12 w-12 " />
        <div className="flex-1 space-y-2">
          <div className="animate-pulse rounded-lg bg-bg-card-alt h-5 w-1/3" />
          <div className="animate-pulse rounded-lg bg-bg-card-alt h-3 w-1/2" />
        </div>
      </div>
      <div className="animate-pulse rounded-lg bg-bg-card-alt h-10 w-full" />
      <div className="animate-pulse rounded-lg bg-bg-card-alt h-48 w-full" />
    </div>
  );
}

/** "These answers look unusual — save anyway?" Each one is listed with its reason. */
type SavedAnswer = { column: string; label: string; old: string };

/**
 * The answers a save will clear, and the saved ones that go with them but
 * stay (a cleared college's branch), with what's on record now (names for
 * college/branch).
 */
function clearsIn(issues: Issue[], context: EntryContext): { clears: SavedAnswer[]; stays: SavedAnswer[] } {
  const saved = (column: string) => ({ column, label: answerLabel(column), old: context.codeNames[column] || context.alumni[column] || "" });
  const columns = issues.filter(isClearWarning).flatMap((i) => i.fields);
  return { clears: columns.map(saved), stays: staysAfterClear(columns, context.alumni).map(saved) };
}

/**
 * Confirms a save: unusual answers, and answers it will clear. Clearing has
 * its own wording, names each answer and its saved value, and starts on "Go
 * back", so pressing Enter twice can't clear anything.
 */
function ConfirmDialog({ issues, clears, stays, saving, onCancel, onConfirm }: {
  issues: Issue[];
  clears: SavedAnswer[];
  /** Saved answers that go with a cleared one but stay on record. */
  stays: SavedAnswer[];
  saving: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const confirmRef = useRef<HTMLButtonElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const clearing = clears.length > 0;
  const unusual = issues.filter((i) => !isClearWarning(i));
  useEffect(() => {
    (clearing ? backRef : confirmRef).current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel, clearing]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm" onClick={onCancel}>
      <Card
        elevation="xl"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        className="w-full max-w-lg p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-warning-bg text-warning-text">
            <AlertTriangle className="h-5 w-5" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <h3 id="confirm-title" className="text-lg font-extrabold text-text-primary">{dialogText(clears.length, unusual.length).title}</h3>
            <p className="mt-0.5 text-sm text-text-secondary">{dialogText(clears.length, unusual.length).note}</p>
          </div>
          <button type="button" onClick={onCancel} className="rounded p-1 text-text-muted hover:bg-hover-bg" aria-label="Close">
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
        {clearing && (
          <ul className="mt-4 space-y-2" aria-label="Answers to clear">
            {clears.map((c) => (
              <li key={c.column} className="rounded-lg border border-danger/30 bg-danger-bg px-3 py-2 text-sm text-text-primary">
                <span className="font-semibold">{c.label}:</span> {c.old} <span className="text-text-muted">→ blank</span>
              </li>
            ))}
          </ul>
        )}
        {clearing && stays.length > 0 && (
          <p className="mt-2 text-sm text-text-secondary">
            Stays on record: {stays.map((c) => `${c.label}: ${c.old}`).join("; ")}. Blank {stays.length === 1 ? "it" : "them"} too if wrong.
          </p>
        )}
        {unusual.length > 0 && (
          <ul className="mt-4 space-y-2">
            {clearing && <li className="text-sm font-semibold text-text-primary">{unusualTitle(unusual.length)}:</li>}
            {unusual.map((w) => (
              <li key={w.id} className="rounded-lg border border-warning-border/30 bg-warning-bg px-3 py-2 text-sm text-text-primary">
                {w.message}
              </li>
            ))}
          </ul>
        )}
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button ref={backRef} type="button" variant="secondary" onClick={onCancel}>{clearing ? "Go back" : "Go back and fix"}</Button>
          <Button ref={confirmRef} type="button" variant={clearing ? "danger" : "primary"} onClick={onConfirm} disabled={saving}>
            {saving ? "Saving…" : clearing ? "Clear and save" : "Yes, it's correct — save"}
          </Button>
        </div>
      </Card>
    </div>
  );
}

const unusualTitle = (n: number) => (n === 1 ? "This answer looks unusual" : `${n} answers look unusual`);

/** The confirm dialog's heading and line under it: about the clears when there are any. */
function dialogText(clears: number, unusual: number): { title: string; note: string } {
  if (!clears) return { title: unusualTitle(unusual), note: "They're possible, so you can still save — please check them first." };
  if (clears === 1) return { title: "Clear this saved answer?", note: "Saving removes it from the record. The old value stays in History." };
  return { title: `Clear ${clears} saved answers?`, note: "Saving removes them from the record. The old values stay in History." };
}

/** The profile, minus the contact fields (editable above it). */
const CONTACT_PROFILE = new Set(CONTACT_FIELDS.map((f) => f.profile));
const SUMMARY_GROUPS = PROFILE_GROUPS.map((g) => ({ ...g, fields: g.fields.filter(([column]) => !CONTACT_PROFILE.has(column)) }));

function ProfileSummary({ profile }: { profile: Values }) {
  return (
    <details className="group rounded-xl border border-border bg-bg-card-alt/40">
      <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-sm font-bold text-text-primary">
        <span>Profile <span className="font-normal text-text-muted">· from LMS, read-only</span></span>
        <ChevronDown className="h-4 w-4 text-text-muted transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="grid gap-4 border-t border-border p-4 sm:grid-cols-3">
        {SUMMARY_GROUPS.map((group) => (
          <div key={group.title}>
            <p className="mb-1 text-xs font-bold uppercase tracking-wide text-text-muted">{group.title}</p>
            <dl className="space-y-1 text-xs">
              {group.fields.map(([column, label]) => (
                <div key={column}>
                  <dt className="text-text-muted">{label}</dt>
                  <dd className={profile[column] ? "text-text-primary" : "text-text-muted/60"}>{profile[column] || "—"}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
    </details>
  );
}

interface SectionProps {
  step: number;
  section: SectionDef;
  values: Values;
  /** Values on record when the form opened. */
  previous: Values;
  names: Record<string, string>;
  /** College/branch names for the values on record. */
  previousNames?: Record<string, string>;
  errors: Record<string, string>;
  warnings: Record<string, Issue[]>;
  /** Fields to mark (a version's changes, in version history). */
  highlight?: readonly string[];
  onValue: (column: string, value: string) => void;
  onName: (column: string, name: string) => void;
}

/** One form section with its fields; bulk edit (BulkEditPanel) uses it too. */
export function FormSectionBlock({ step, section, values, previous, names, previousNames, errors, warnings, highlight, onValue, onName }: SectionProps) {
  const fields = section.fields.filter((f) => isFieldShown(section, f, values));
  const body = (
    <div className="grid gap-x-4 gap-y-5 sm:grid-cols-2">
      {fields.map((field) => {
        const value = values[field.column] ?? "";
        const degree = degreeInfo(field.column, value, values, previous, names);
        return (
          <FieldControl
            key={field.column}
            field={field}
            value={value}
            name={names[field.column] ?? ""}
            error={errors[field.column] ?? degree?.mismatch}
            warnings={warnings[field.column]}
            hint={degree?.hint ?? field.hint}
            options={degree?.options}
            stale={isFieldStale(section, field, values)}
            highlighted={highlight?.includes(field.column)}
            onRecord={!!value && value === (previous[field.column] ?? "")}
            saved={previous[field.column] ?? ""}
            savedName={previousNames?.[field.column] ?? ""}
            onValue={(v) => onValue(field.column, v)}
            onName={(n) => onName(field.column, n)}
          />
        );
      })}
    </div>
  );

  const heading = (
    <span className="flex items-center gap-2.5">
      <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-brand-coral-bg text-accent">{SECTION_ICONS[section.id]}</span>
      <span className="text-[15px] font-bold text-text-primary">{section.title}</span>
      <span className="text-xs font-semibold text-text-muted">Step {step}</span>
    </span>
  );

  if (section.collapsed) {
    const hasValue = fields.some((f) => values[f.column] || highlight?.includes(f.column));
    return (
      <details className="group rounded-xl border border-border" open={hasValue}>
        <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3">
          {heading}
          <ChevronDown className="h-4 w-4 text-text-muted transition-transform group-open:rotate-180" aria-hidden />
        </summary>
        <div className="border-t border-border p-4">{body}</div>
      </details>
    );
  }

  return (
    <section className="rounded-xl border border-border bg-bg-card p-4 shadow-sm sm:p-5">
      {heading}
      {section.description && <p className="mt-1.5 text-xs text-text-muted">{section.description}</p>}
      <div className="mt-4">{body}</div>
    </section>
  );
}

/** For a degree field: the options that fit the chosen branch, and a live mismatch message. */
function degreeInfo(column: string, value: string, values: Values, previous: Values, names: Record<string, string>) {
  if (column !== "degree_ug" && column !== "degree_pg") return null;
  const level = column === "degree_ug" ? "ug" : "pg";
  const branchColumn = `branch_id_${level}`;
  const branch = values[branchColumn] ?? "";
  const allowed = allowedDegrees(level, branch);
  if (!allowed) return null;
  const options = (ENUMS[column] ?? []).filter((d) => allowed.includes(d));
  const hint = `Showing degrees that fit ${names[branchColumn] || branch}.`;
  if (isDegreeCompatible(level, branch, value)) return { options, hint };
  // A mismatched pair already on record may stay (validation allows it) — note it, don't block.
  const onRecord = branch === (previous[branchColumn] ?? "") && value === (previous[column] ?? "");
  return onRecord
    ? { options, hint: "The degree on record doesn't fit this branch — fix it if you know the right one." }
    : { options, hint, mismatch: degreeMismatchMessage(level, branch) };
}

interface FieldProps {
  field: FieldDef;
  value: string;
  name: string;
  error?: string;
  /** Unusual answers to show under this field. */
  warnings?: Issue[];
  hint?: string;
  /** Overrides the field's full option list (e.g. degrees filtered by branch). */
  options?: readonly string[];
  stale: boolean;
  /** Changed in the version being viewed (version history). */
  highlighted?: boolean;
  /** The value is what's already saved in the database. */
  onRecord: boolean;
  /** The value on record (and its college/branch name), for undoing a change. */
  saved: string;
  savedName: string;
  onValue: (value: string) => void;
  onName: (name: string) => void;
}

function FieldControl(props: FieldProps) {
  const { field, error, warnings } = props;
  const id = `f-${field.column}`;
  const wide = field.type === "college" || field.type === "branch" || field.label.length > 40;
  const live = (warnings ?? []).filter((w) => !w.onRecord);
  const noted = (warnings ?? []).filter((w) => w.onRecord);
  const ring = error
    ? "rounded-lg ring-2 ring-danger"
    : props.highlighted
      ? "rounded-lg ring-2 ring-blue-700"
      : live.length ? "rounded-lg ring-2 ring-warning-border/50" : "";

  return (
    <div className={wide ? "sm:col-span-2" : ""}>
      <FormLabel htmlFor={id}>
        {field.label}
        {props.highlighted && (
          <span className="ml-1.5 rounded bg-blue-700 px-1.5 py-px text-[10px] font-bold normal-case text-white">changed</span>
        )}
      </FormLabel>
      <div className={ring}>
        <FieldInput {...props} id={id} />
      </div>
      <FieldNotes {...props} live={live} noted={noted} />
    </div>
  );
}

/** The control itself: college/branch search, a dropdown, or a text/number box. */
function FieldInput({ field, id, value, name, error, options, onValue, onName }: FieldProps & { id: string }) {
  if (field.type === "college" || field.type === "branch") {
    return (
      <ReferencePicker
        kind={field.type}
        id={id}
        code={value}
        name={name}
        onChange={(code, newName) => {
          onValue(code);
          onName(newName);
        }}
      />
    );
  }
  if (field.type === "enum") {
    return <EnumSelect column={field.column} id={id} value={value} error={error} options={options} onValue={onValue} />;
  }
  return (
    <Input
      id={id}
      {...inputProps(field.type)}
      value={value}
      onChange={(e) => onValue(e.target.value)}
      aria-invalid={!!error}
    />
  );
}

/** Text box settings by field type: years and numbers get a numeric keypad and limits. */
function inputProps(type: FieldDef["type"]) {
  if (type === "year") {
    return { type: "number", inputMode: "numeric" as const, min: MIN_YEAR, max: MAX_YEAR, step: 1, placeholder: "e.g. 2025" };
  }
  if (type === "number") return { type: "number", inputMode: "numeric" as const, min: 0 };
  return { type: "text" };
}

/** A dropdown; a value on record that isn't in the list stays selectable, labelled why. */
function EnumSelect({
  column, id, value, error, options, onValue,
}: { column: string; id: string; value: string; error?: string; options?: readonly string[]; onValue: (v: string) => void }) {
  const all = ENUMS[column] ?? [];
  const list = options ?? all;
  const offListLabel = all.includes(value) ? "doesn't fit the branch" : "current value, not in list";
  return (
    <Select id={id} value={value} onChange={(e) => onValue(e.target.value)} aria-invalid={!!error}>
      <option value="">—</option>
      {list.map((o) => (
        <option key={o} value={o}>{o}</option>
      ))}
      {value && !list.includes(value) && <option value={value}>{value} ({offListLabel})</option>}
    </Select>
  );
}

/** Messages under a field: its error, unusual-answer warnings, notes on old records, a hint, or a stale value. */
function FieldNotes({
  error, hint, stale, onRecord, saved, savedName, onValue, onName, live, noted,
}: FieldProps & { live: Issue[]; noted: Issue[] }) {
  return (
    <>
      {error && (
        <p className="mt-1.5 flex items-start gap-1 text-xs text-danger">
          <AlertTriangle className="mt-px h-3 w-3 shrink-0" aria-hidden /> {error}
        </p>
      )}
      {!error && live.map((w) => (
        <p key={w.id} className="mt-1.5 flex items-start gap-1 text-xs text-warning-text">
          <AlertTriangle className="mt-px h-3 w-3 shrink-0" aria-hidden /> {w.message} You&apos;ll be asked to confirm.
        </p>
      ))}
      {!error && noted.map((w) => (
        <p key={w.id} className="mt-1.5 flex items-start gap-1 text-xs text-text-muted">
          <Info className="mt-px h-3 w-3 shrink-0" aria-hidden /> On record: {w.message}
        </p>
      ))}
      {!error && !live.length && hint && <p className="mt-1.5 text-xs text-text-muted">{hint}</p>}
      {stale && (
        <p className="mt-1.5 flex items-center gap-1 text-xs text-warning-text">
          <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden />
          {onRecord ? (
            <>Doesn&apos;t match the answers above. It stays on record unless you clear it.</>
          ) : (
            <>
              Doesn&apos;t match the answers above.
              {/* Drops the typed change: back to the saved value (which a save keeps), or blank when none. */}
              <button type="button" className="font-bold underline" onClick={() => { onValue(saved); onName(savedName); }}>
                {saved ? "Undo change" : "Clear"}
              </button>
            </>
          )}
        </p>
      )}
    </>
  );
}
