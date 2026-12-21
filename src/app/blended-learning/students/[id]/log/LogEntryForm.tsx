"use client";

import Link from "next/link";
import { useCallback, useId, useState, type Dispatch, type FormEvent, type ReactNode, type SetStateAction } from "react";

import { Button, Card } from "@/components/ui";
import { isInsightRequestInProgress, type InsightRequestView } from "@/lib/ai-test-insights-shared";
import type { OpenActionItem } from "@/lib/blended-learning-mentee-detail";
import type { MenteeGroup } from "@/lib/blended-learning-talk-to-first";

import { ACTION_ITEM_ROW_CLASSES, ActionItemMeta, OwnerPill } from "../ActionItemMeta";
import { JeeTabLink } from "../JeeFormStatusLine";
import {
  buildEntryPayload,
  initialEntryValues,
  missingFields,
  photosPending,
  postEntry,
  toggled,
  unshownFieldError,
  type EntryFormValues,
  type FieldErrors,
  type Kind,
  type ReviewDraft,
  type ScreenerAsk,
} from "./logEntryPayload";
import type { PickedPhoto } from "./PhotoPicker";
import { RecordingCard, type PendingDraft } from "./RecordingCard";
import { SavedConfirmation } from "./SavedConfirmation";
import { savedEntry, type Saved, type SavedEntry } from "./savedSummary";
import { SessionDetailsCard, type ChangeValues } from "./SessionDetailsCard";
import { TestInsightCard, type TestInsightCardState } from "./TestInsightCard";
import { WriteUpCard } from "./WriteUpCard";

// Log a Conversation or an Attempt for one Mentee, as three cards: Session
// details, Recording and Write-up, with a sticky save bar. One column on
// mobile with the last-conversation and Open Action Items panels on top; they
// sit beside the form from 1024 px. Only a Conversation adds Action Items or
// ticks earlier ones done, attaches photos and raises Mentor Flags. Instead of
// typing the write-up, a Conversation's Call Recording can be uploaded to
// start a Conversation Draft. The draft's progress then shows in the Recording
// card, with the write-up held until it is ready; the page refreshes and the
// form opens prefilled from it, and saving turns the draft into this
// Conversation. After saving, a confirmation shows what was saved and what
// the Student list now says.

export type { ReviewDraft };

// Owner pill, text and where it is from, as on the detail page.
function OpenItemText({ item }: { item: OpenActionItem }) {
  return (
    <span className={`${ACTION_ITEM_ROW_CLASSES} min-w-0 flex-1`}>
      <OwnerPill owner={item.owner} />
      <span className="min-w-0 break-words">
        {item.text}
        <ActionItemMeta agreedOn={item.agreedOn} source={item.source} />
      </span>
    </span>
  );
}

// The "JEE Form Filling (Reminder)" item has no tick box: it is ticked by
// recording the JEE form as Filled, so it links to the JEE Form tab instead.
function OpenItemRow({
  item,
  studentId,
  canTick,
  disabled,
  ticked,
  onToggle,
}: {
  item: OpenActionItem;
  studentId: number;
  canTick: boolean;
  disabled: boolean;
  ticked: Set<number>;
  onToggle: (id: number) => void;
}) {
  if (item.jeeReminder) {
    return (
      <div className="py-1 pl-8">
        <OpenItemText item={item} />
        <div className="pl-[4.625rem]">
          <JeeTabLink studentId={studentId}>Fill in JEE tab</JeeTabLink>
        </div>
      </div>
    );
  }
  if (!canTick) {
    return (
      <div className="py-1">
        <OpenItemText item={item} />
      </div>
    );
  }
  return (
    <label className={`flex min-h-11 items-start gap-3 py-1 ${disabled ? "cursor-default opacity-55" : "cursor-pointer"}`}>
      <input
        type="checkbox"
        checked={ticked.has(item.id)}
        disabled={disabled}
        onChange={() => onToggle(item.id)}
        className="mt-0.5 h-5 w-5 shrink-0 accent-accent disabled:cursor-not-allowed"
      />
      <OpenItemText item={item} />
    </label>
  );
}

type OpenItemsProps = {
  studentId: number;
  items: OpenActionItem[];
  canTick: boolean;
  disabled: boolean;
  ticked: Set<number>;
  onToggle: (id: number) => void;
};

function OpenActionItemsPanel({ items, canTick, ...rest }: OpenItemsProps) {
  return (
    <section aria-label="Open Action Items">
      <Card elevation="sm" className="space-y-2 p-4">
        <h3 className="text-xs font-bold uppercase tracking-wide text-text-muted">Open Action Items</h3>
        <p className="text-xs text-text-secondary">
          {canTick
            ? "Tick what's done. Ticked items are removed when you save."
            : "Only a conversation can tick these done."}
        </p>
        <ul className="space-y-1">
          {items.map((item) => (
            <li key={item.id} className="break-words text-sm text-text-primary">
              <OpenItemRow item={item} canTick={canTick} {...rest} />
            </li>
          ))}
        </ul>
      </Card>
    </section>
  );
}

function SidePanels({
  lastConversationPanel,
  openActionItems,
  ...panel
}: Omit<OpenItemsProps, "items"> & { lastConversationPanel: ReactNode; openActionItems: OpenActionItem[] }) {
  return (
    <div className="min-w-0 space-y-4 lg:sticky lg:top-4 lg:order-2">
      {lastConversationPanel}
      {openActionItems.length > 0 && <OpenActionItemsPanel items={openActionItems} {...panel} />}
    </div>
  );
}

function title(kind: Kind, draft: ReviewDraft | null, name: string): string {
  if (draft) return `Review the draft for ${name}`;
  return kind === "conversation" ? "Log a conversation" : "Log an attempt";
}

function LogHeading({ heading, subtitle }: { heading: string; subtitle: string }) {
  return (
    <div>
      <h1 className="break-words text-2xl font-bold text-text-primary sm:text-3xl">{heading}</h1>
      {subtitle && <p className="mt-1 text-sm text-text-secondary">{subtitle}</p>}
    </div>
  );
}

// Saving the entry: the error to show and whether a save is in flight. A
// failure's field errors replace the form's; a success goes to `onSaved`.
function useEntrySave(
  studentId: number,
  setFieldErrors: (fieldErrors: FieldErrors) => void,
  onSaved: (saved: Saved) => void
) {
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(entry: SavedEntry, body: Record<string, unknown>) {
    setSaving(true);
    setError(null);
    const outcome = await postEntry(studentId, body);
    setSaving(false);
    if (outcome.ok) {
      onSaved({ entry, mentee: outcome.mentee });
      return;
    }
    if (outcome.fieldErrors) setFieldErrors(outcome.fieldErrors);
    setError(outcome.error);
  }

  return { error, setError, saving, save };
}

function submitLabel(saving: boolean, kind: Kind, drafting: boolean): string {
  if (drafting) return "Drafting…";
  if (saving) return "Saving…";
  return kind === "conversation" ? "Save conversation" : "Log attempt";
}

// What the save bar says on its left: the save's error, or what is missing.
function SaveBarMessage({ error, hint, hintId }: { error: string | null; hint: string | null; hintId: string }) {
  if (error) {
    return (
      <p role="alert" className="rounded-lg bg-danger-bg px-3 py-2 text-sm text-danger">
        {error}
      </p>
    );
  }
  if (!hint) return null;
  return (
    <p id={hintId} className="text-sm text-text-secondary">
      {hint}
    </p>
  );
}

// Sticky at the bottom: Cancel back to the Mentee, and Save, disabled until
// the required fields are filled in, which it lists.
function SaveBar({
  studentId,
  error,
  saving,
  kind,
  drafting,
  insightGenerating,
  missing,
}: {
  studentId: number;
  error: string | null;
  saving: boolean;
  kind: Kind;
  drafting: boolean;
  insightGenerating: boolean;
  missing: string[];
}) {
  const hintId = useId();
  const hint = missing.length > 0 && !drafting && !insightGenerating ? `To save, fill in: ${missing.join(", ")}.` : null;
  return (
    <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-end gap-x-3 gap-y-2 border-t border-border bg-bg pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
      <div className="mr-auto min-w-0 basis-full sm:basis-0 sm:grow">
        <SaveBarMessage error={error} hint={hint} hintId={hintId} />
      </div>
      <Link
        href={`/blended-learning/students/${studentId}`}
        className="inline-flex min-h-11 items-center justify-center rounded-lg px-3 text-sm font-bold text-text-secondary hover:bg-hover-bg hover:text-text-primary"
      >
        Cancel
      </Link>
      <Button
        type="submit"
        disabled={saving || drafting || insightGenerating || missing.length > 0}
        aria-describedby={hint && !error ? hintId : undefined}
      >
        {submitLabel(saving, kind, drafting)}
      </Button>
    </div>
  );
}

// A Conversation waits for its draft to be drafted; an Attempt can still be
// saved.
function waitsForDraft(kind: Kind, pendingDraft: PendingDraft | null): boolean {
  return kind === "conversation" && pendingDraft?.state === "transcribing";
}

export type LogTestInsightInitial =
  | { available: true; request: InsightRequestView | null; previous: InsightRequestView | null }
  | { available: false };

function initialInsightState(testInsight?: LogTestInsightInitial): TestInsightCardState {
  if (!testInsight || !testInsight.available) return { generating: false, attachableRequestKey: null };
  const { request, previous } = testInsight;
  if (isInsightRequestInProgress(request)) return { generating: true, attachableRequestKey: null };
  if (request?.state === "completed") return { generating: false, attachableRequestKey: request.requestKey };
  if (request && (request.state === "failed" || request.state === "no_data") && previous) {
    return { generating: false, attachableRequestKey: previous.requestKey };
  }
  return { generating: false, attachableRequestKey: null };
}

type LogEntryFormProps = {
  studentId: number;
  name: string;
  firstName: string;
  // Under the title: the Mentee's name, grade and program.
  subtitle?: string;
  today: string;
  // The Mentee's Student list group as the form opened, so the saved
  // confirmation can say whether the save moved them; null when unknown.
  listGroup?: MenteeGroup | null;
  lastConversationPanel: ReactNode;
  // Open Action Items from earlier Conversations; a Conversation can tick them.
  openActionItems: OpenActionItem[];
  // A Mentee has at most one open Conversation Draft, so no second upload.
  hasOpenDraft: boolean;
  // Whether to ask "Was the screener form used?" and its two questions.
  screener?: ScreenerAsk;
  // A ready Conversation Draft to review and save as this Conversation.
  draft?: ReviewDraft | null;
  // An open draft that isn't ready yet; its progress shows in the form.
  pendingDraft?: PendingDraft | null;
  canManageDraft?: boolean;
  // Optional Test Insight card state loaded by the page on the server; omitted or
  // `{ available: false }` hides the card.
  testInsight?: LogTestInsightInitial;
  // The saved confirmation's "Back to students": the Mentor's own list
  // (default the landing; a team lead's My Students tab).
  studentsHref?: string;
};

function EntryForm({
  props,
  values,
  change,
  setValues,
  onSaved,
}: {
  props: LogEntryFormProps;
  values: EntryFormValues;
  change: ChangeValues;
  setValues: Dispatch<SetStateAction<EntryFormValues>>;
  onSaved: (saved: Saved) => void;
}) {
  const { studentId, draft = null, pendingDraft = null, testInsight } = props;
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [insightState, setInsightState] = useState<TestInsightCardState>(() => initialInsightState(testInsight));
  const handleInsightState = useCallback((next: TestInsightCardState) => {
    setInsightState((current) =>
      current.generating === next.generating && current.attachableRequestKey === next.attachableRequestKey
        ? current
        : next
    );
  }, []);
  // `screenerFeedback` means the Student's feedback was given meanwhile (by
  // another save): the questions go, and saving again records only the tick.
  // A refused save also has the Test Insight card read its state again: it may
  // be why, and what was typed stays for the next Save.
  const [refusedSaves, setRefusedSaves] = useState(0);
  const failed = (errors: FieldErrors) => {
    setFieldErrors(errors);
    setRefusedSaves((count) => count + 1);
    if (errors.screenerFeedback) change(() => ({ screenerFeedbackDue: false }));
  };
  const { error, setError, saving, save } = useEntrySave(studentId, failed, onSaved);
  const { kind } = values;
  const drafting = waitsForDraft(kind, pendingDraft);
  const insightGenerating = insightState.generating;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (insightGenerating) return;
    if (photosPending(kind, photos)) {
      setError("Wait for the photos to finish uploading, or remove the ones that failed.");
      return;
    }
    void save(
      savedEntry(values, photos),
      buildEntryPayload(
        values,
        photos,
        draft?.id ?? null,
        testInsight?.available ? insightState.attachableRequestKey : undefined
      )
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-8">
      <SidePanels
        studentId={studentId}
        lastConversationPanel={props.lastConversationPanel}
        openActionItems={props.openActionItems}
        canTick={kind === "conversation"}
        disabled={insightGenerating}
        ticked={values.ticked}
        onToggle={(id) => change(({ ticked }) => ({ ticked: toggled(ticked, id) }))}
      />
      <div className="min-w-0 space-y-4 lg:order-1">
        {testInsight?.available && (
          <TestInsightCard
            studentId={studentId}
            kind={kind}
            initialRequest={testInsight.request}
            initialPrevious={testInsight.previous}
            saving={saving}
            refusedSaves={refusedSaves}
            onStateChange={handleInsightState}
          />
        )}
        <form aria-label="Log a Conversation or Attempt" noValidate onSubmit={submit} className="min-w-0 space-y-4">
          <fieldset
            disabled={insightGenerating}
            className={`min-w-0 space-y-4 border-0 p-0 ${insightGenerating ? "pointer-events-none opacity-55" : ""}`}
          >
            <SessionDetailsCard
              reviewing={draft !== null}
              today={props.today}
              values={values}
              change={change}
              fieldErrors={fieldErrors}
              onKindChange={(next) => {
                setValues((current) => ({ ...current, kind: next }));
                setFieldErrors({});
                setError(null);
              }}
            />
            {kind === "conversation" && (
              <>
                <RecordingCard
                  studentId={studentId}
                  firstName={props.firstName}
                  reviewing={draft !== null}
                  hasOpenDraft={props.hasOpenDraft}
                  pendingDraft={pendingDraft}
                  canManageDraft={props.canManageDraft ?? false}
                  values={values}
                  change={change}
                />
                <WriteUpCard
                  studentId={studentId}
                  reviewing={draft !== null}
                  drafting={pendingDraft?.state === "transcribing"}
                  disabled={insightGenerating}
                  values={values}
                  change={change}
                  photos={photos}
                  setPhotos={setPhotos}
                  fieldErrors={fieldErrors}
                  setFieldErrors={setFieldErrors}
                />
              </>
            )}
          </fieldset>
          <SaveBar
            studentId={studentId}
            error={error ?? unshownFieldError(fieldErrors, values)}
            saving={saving}
            kind={kind}
            drafting={drafting}
            insightGenerating={insightGenerating}
            missing={missingFields(values)}
          />
        </form>
      </div>
    </div>
  );
}

export function LogEntryForm(props: LogEntryFormProps) {
  const { name, draft = null } = props;
  const [values, setValues] = useState(() => initialEntryValues(draft, props.today, props.screener));
  const [saved, setSaved] = useState<Saved | null>(null);
  const change: ChangeValues = (update) => setValues((current) => ({ ...current, ...update(current) }));

  return (
    <div className="space-y-5">
      <LogHeading heading={title(values.kind, draft, name)} subtitle={props.subtitle ?? ""} />
      {saved ? (
        <SavedConfirmation
          saved={saved}
          studentId={props.studentId}
          firstName={props.firstName}
          groupBefore={props.listGroup ?? null}
          studentsHref={props.studentsHref}
        />
      ) : (
        <EntryForm props={props} values={values} change={change} setValues={setValues} onSaved={setSaved} />
      )}
    </div>
  );
}
