"use client";

import { Archive, ArrowDown, ArrowUp, Copy, Eye, EyeOff, FilePenLine, History, Lock, Milestone, MoreVertical, Plus, RefreshCw, Save, Snowflake, Trash2, TriangleAlert, Undo2 } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";

import { Button, Input } from "@/components/ui";
import { CURRENT_ACADEMIC_YEAR, PROGRAM_IDS } from "@/lib/constants";
import {
  HOLISTIC_CHALLENGE_CATEGORY_GROUPS, placeHolisticChallengeCategories,
} from "@/lib/holistic-challenge-categories";
import {
  HOLISTIC_CLOSING_PHASE_CHANGED_ERROR,
  HOLISTIC_REPLACE_CONFIRMATION_STALE_ERROR,
  HOLISTIC_REPLACEMENT_ALREADY_EXISTS_ERROR,
  HOLISTIC_UNDONE_DRAFT_GRADE_ERROR,
  HOLISTIC_UNDONE_DRAFT_LOCK_ERROR,
  HOLISTIC_UNDONE_DRAFT_UNDO_ERROR,
  HOLISTIC_WAITING_DRAFT_GRADE_ERROR,
  HOLISTIC_WAITING_DRAFT_LOCK_ERROR,
  HOLISTIC_WAITING_DRAFT_UNDO_ERROR,
  isHolisticReplaceTargetNotActiveError,
} from "@/lib/holistic-phase-messages";
import {
  HOLISTIC_PHASES_PER_GRADE,
  holisticGradeFullError,
  isHolisticPhaseInSequence,
  type HolisticPhaseState,
} from "@/lib/holistic-phase-number";
import GuidanceEditor from "./GuidanceEditor";

type Question = { id?: number; text: string };
type Phase = {
  id: number;
  number: number;
  grade: 11 | 12;
  title: string;
  state: HolisticPhaseState;
  replacesPhaseId?: number | null;
  archivedAt?: string | null;
  archivedBy?: string | null;
  guidanceMarkdown: string;
  revision: number;
  frozen: boolean;
  everOpened: boolean;
  used: boolean;
  active: boolean;
  questions: Question[];
};
type Plan = { id: number; academicYear: string; editable: boolean; phases: Phase[] };
type PreparingReplacement = {
  id: number;
  number: number;
  title: string;
  revision: number;
  blockedReason?: string;
};
type Draft = {
  id?: number;
  revision?: number;
  grade: 11 | 12;
  title: string;
  guidanceMarkdown: string;
  questions: Question[];
  everOpened?: boolean;
  preparingReplacementFor?: PreparingReplacement;
  copyOnlyReason?: string;
};

const [start] = CURRENT_ACADEMIC_YEAR.split("-").map(Number);
const PRIOR_ACADEMIC_YEAR = `${start - 1}-${start}`;
const GRADES = [11, 12] as const;
const emptyDraft = (grade: 11 | 12): Draft => ({ grade, title: "", guidanceMarkdown: "", questions: [{ text: "" }] });
const emptyReplacementDraft = (target: Phase): Draft => ({
  grade: target.grade,
  title: "",
  guidanceMarkdown: "",
  questions: [{ text: "" }],
  preparingReplacementFor: { id: target.id, number: target.number, title: target.title, revision: target.revision },
});

function inSequencePhases(phases: Phase[]): Phase[] {
  return phases.filter((phase) => isHolisticPhaseInSequence(phase.state));
}

// Grades that cannot take one more Phase. Only Phases in the sequence count (#614);
// a saved Phase does not count against its own Grade.
function fullGrades(phases: Phase[], exceptPhaseId?: number): Array<11 | 12> {
  const inSequence = inSequencePhases(phases);
  return GRADES.filter((grade) =>
    inSequence.filter((phase) => phase.grade === grade && phase.id !== exceptPhaseId).length >= HOLISTIC_PHASES_PER_GRADE
  );
}

// The Phase the list shows first: Grade 11's first in-sequence Phase, else Grade 12's,
// falling back to non-sequence Phases only if none are in the sequence (#614).
function firstListedPhase(phases: Phase[]): Phase | undefined {
  const inSequence = inSequencePhases(phases);
  return inSequence.find((phase) => phase.grade === 11)
    ?? inSequence[0]
    ?? phases.find((phase) => phase.grade === 11)
    ?? phases[0];
}

// The Phase just before (-1) or after (1) this one within its own Grade, among
// Phases in the sequence only (#614).
function gradeNeighbour(phases: Phase[], phase: Phase, offset: -1 | 1): Phase | undefined {
  const sameGrade = phases.filter(
    (item) => isHolisticPhaseInSequence(item.state) && item.grade === phase.grade,
  );
  const index = sameGrade.findIndex((item) => item.id === phase.id);
  return index >= 0 ? sameGrade[index + offset] : undefined;
}

function waitingDraftFor(plan: Plan | null | undefined, phaseId: number): Phase | undefined {
  return plan?.phases.find((item) => item.state === "replacement_draft" && item.replacesPhaseId === phaseId);
}

function replacementTargetOf(plan: Plan | null | undefined, phase: Phase): Phase | undefined {
  return phase.replacesPhaseId != null
    ? plan?.phases.find((item) => item.id === phase.replacesPhaseId)
    : undefined;
}

function draftWasLive(phase: Phase | undefined): boolean {
  return !!phase && phase.state === "replacement_draft" && (phase.everOpened || phase.used || phase.frozen);
}

function draftTargetIsActive(plan: Plan | null | undefined, draftPhase: Phase): boolean {
  const target = replacementTargetOf(plan, draftPhase);
  return !!target && target.state === "open" && target.active;
}

function isLiveReplacement(phase: Phase | undefined): boolean {
  return !!phase && phase.state === "open" && phase.replacesPhaseId != null;
}

function formatArchivedDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(parsed);
}

function formatArchivedMeta(phase: Phase): string {
  const when = formatArchivedDate(phase.archivedAt);
  if (phase.archivedBy && when) return `Archived by ${phase.archivedBy} on ${when}`;
  if (phase.archivedBy) return `Archived by ${phase.archivedBy}`;
  if (when) return `Archived on ${when}`;
  return "Archived";
}

function phaseIsMutable(phase: Phase | undefined, editable: boolean) {
  return !!phase && editable && phase.state === "locked" && !phase.everOpened && !phase.used && !phase.frozen;
}

function draftPayload(draft: Draft) {
  return {
    grade: draft.grade,
    title: draft.title,
    guidance_markdown: draft.guidanceMarkdown,
    questions: draft.questions,
  };
}

async function persistDraft(
  draft: Draft,
  academicYear: string,
  confirmed: boolean,
  request: (method: string, payload: Record<string, unknown>, reload?: boolean) => Promise<Record<string, unknown> | false>
) {
  if (draft.id) {
    return request("PATCH", {
      action: "update",
      phase_id: draft.id,
      expected_revision: draft.revision,
      confirmed,
      ...draftPayload(draft),
    }, false);
  }
  if (draft.preparingReplacementFor) {
    return request("POST", {
      action: "prepare_replacement",
      phase_id: draft.preparingReplacementFor.id,
      expected_revision: draft.preparingReplacementFor.revision,
      title: draft.title,
      guidance_markdown: draft.guidanceMarkdown,
      questions: draft.questions,
    }, false);
  }
  return request("POST", { action: "add", academic_year: academicYear, ...draftPayload(draft) }, false);
}

// Disabled action buttons point at these alerts for their reasons.
const OPEN_BLOCKED_ALERT_ID = "holistic-phase-open-blocked";
const WAITING_DRAFT_ALERT_ID = "holistic-phase-waiting-draft";
const REPLACE_BLOCKED_ALERT_ID = "holistic-phase-replace-blocked";
const REPLACE_DIRTY_NOTE_ID = "holistic-phase-replace-dirty";
const DELETE_DRAFT_BLOCKED_ID = "holistic-phase-delete-draft-blocked";
const PREPARE_BLOCKED_ALERT_ID = "holistic-phase-prepare-blocked";
const COPY_ONLY_ALERT_ID = "holistic-phase-copy-only";
const UNDO_USED_ALERT_ID = "holistic-phase-undo-used";

type OpenImpact = { closing: { id: number; number: number; menteesWithoutNotes: number; unsubmittedDrafts: number } | null };
type ReplaceImpact = {
  programName: string;
  archiving: {
    id: number;
    number: number;
    title: string;
    submittedNotes: number;
    unsubmittedDrafts: number;
    followUpNotes: number;
  };
};

// Opening a Phase closes the Grade's Active Phase for Mentors (#536).
function activePhaseOfGrade(plan: Plan | null | undefined, phase: Phase) {
  return plan?.phases.find((item) => item.active && item.grade === phase.grade && item.id !== phase.id);
}

// A later Open Phase of the same Grade blocks opening an earlier one.
function laterOpenPhaseOfGrade(plan: Plan | null | undefined, phase: Phase) {
  return plan?.phases.findLast((item) =>
    item.grade === phase.grade && item.state === "open" && item.number > phase.number);
}

// The Phase that becomes Active again when this Active Phase returns to Locked.
function previousOpenPhaseOfGrade(plan: Plan | null | undefined, phase: Phase) {
  return plan?.phases.findLast((item) =>
    item.grade === phase.grade && item.state === "open" && item.number < phase.number);
}

async function fetchOpenImpact(phaseId: number, programId: number): Promise<OpenImpact | null> {
  try {
    const params = new URLSearchParams({ program_id: String(programId), open_impact_phase_id: String(phaseId) });
    const response = await fetch(`/api/holistic-mentorship/phase-plans?${params}`, { cache: "no-store" });
    if (!response.ok) return null;
    return ((await response.json()).impact ?? null) as OpenImpact | null;
  } catch {
    return null;
  }
}

function pendingMenteesLine(closingNumber: number, counts: NonNullable<OpenImpact["closing"]> | undefined) {
  if (!counts) return `Check Students & Progress for Mentees still pending in Phase ${closingNumber}.`;
  if (counts.menteesWithoutNotes === 0) {
    return `No assigned Mentee is missing Notes in Phase ${closingNumber}.`;
  }
  const mentees = counts.menteesWithoutNotes === 1 ? "1 assigned Mentee has" : `${counts.menteesWithoutNotes} assigned Mentees have`;
  const drafts = counts.unsubmittedDrafts > 0 ? ` (${counts.unsubmittedDrafts} with an unsubmitted draft)` : "";
  return `${mentees} no submitted Notes in Phase ${closingNumber}${drafts}. Their Notes cannot be added after this.`;
}

// The server's answer decides which Phase closes: this screen's copy of the Plan
// can be stale when another Admin has opened a Phase since it loaded. The local
// copy is the fallback only when the counts could not be read.
function openPhasePrompt(phase: Phase, localClosing: Phase | undefined, impact: OpenImpact | null) {
  const closingNumber = impact ? impact.closing?.number : localClosing?.number;
  if (closingNumber === undefined) return `Open Phase ${phase.number}?`;
  return [
    `Open Phase ${phase.number}?`,
    `Phase ${closingNumber} will close for Grade ${phase.grade}. Mentors will still be able to read its Notes, but not add or change them.`,
    pendingMenteesLine(closingNumber, impact?.closing ?? undefined),
  ].join("\n\n");
}

function returnToLockedPrompt(phase: Phase, plan: Plan | null | undefined) {
  const previous = phase.active ? previousOpenPhaseOfGrade(plan, phase) : undefined;
  if (!previous) return `Return to Locked Phase ${phase.number}?`;
  return [
    `Return to Locked Phase ${phase.number}?`,
    `Phase ${previous.number} will become the Active Phase for Grade ${phase.grade} again, and Mentors will be able to add and change Notes in it.`,
  ].join("\n\n");
}

type ReplaceImpactResult =
  | { ok: true; impact: ReplaceImpact }
  | { ok: false; stale: boolean };

async function fetchReplaceImpact(draftPhaseId: number, programId: number): Promise<ReplaceImpactResult> {
  try {
    const params = new URLSearchParams({ program_id: String(programId), replace_impact_phase_id: String(draftPhaseId) });
    const response = await fetch(`/api/holistic-mentorship/phase-plans?${params}`, { cache: "no-store" });
    if (response.status === 404 || response.status === 409) {
      return { ok: false, stale: true };
    }
    if (!response.ok) return { ok: false, stale: false };
    const impact = ((await response.json()).impact ?? null) as ReplaceImpact | null;
    return impact ? { ok: true, impact } : { ok: false, stale: true };
  } catch {
    return { ok: false, stale: false };
  }
}

function pluralCount(count: number, singular: string, plural: string) {
  return count === 1 ? `1 ${singular}` : `${count} ${plural}`;
}

function replacePhasePrompt(draftPhase: Phase, impact: ReplaceImpact) {
  const { programName, archiving } = impact;
  const submitted = pluralCount(archiving.submittedNotes, "Student with submitted Notes", "Students with submitted Notes");
  const drafts = pluralCount(archiving.unsubmittedDrafts, "unsubmitted draft", "unsubmitted drafts");
  const followUps = pluralCount(archiving.followUpNotes, "Follow-up Note", "Follow-up Notes");
  return [
    `Replace Phase ${archiving.number} in ${programName} now?`,
    `Phase ${archiving.number} - ${archiving.title} will be archived, and "${draftPhase.title}" will go live as Phase ${archiving.number} for Grade ${draftPhase.grade}.`,
    `Being archived: ${submitted}, ${drafts}, and ${followUps}. Mentors will no longer see any of it.`,
  ].join("\n\n");
}

function undoReplacementPrompt(phase: Phase, replacedPhase: Phase | undefined) {
  const oldLabel = replacedPhase
    ? `Phase ${replacedPhase.number} - ${replacedPhase.title}`
    : `the previous Phase ${phase.number}`;
  return [
    `Undo replacement of Phase ${phase.number}?`,
    `${oldLabel} will become the Active Phase for Grade ${phase.grade} again, with its Notes and drafts writable as before. "${phase.title}" will return to a Replacement Draft.`,
  ].join("\n\n");
}

const CLOSING_CHANGED_RELOAD_FAILED =
  "The Open Phases for this Grade changed while you were confirming, so nothing was opened. The Plan could not be reloaded. Reload the page before trying again.";

const REPLACE_STALE_RELOAD_FAILED =
  "The Phase being replaced changed while you were confirming, so nothing was replaced. The Plan could not be reloaded. Reload the page before trying again.";

function refusalMessage(status: number, data: { error?: string; currentRevision?: number }) {
  if (status !== 409 || data.currentRevision === undefined) {
    return data.error ?? "Could not save the Plan";
  }
  return `${data.error}. Reload to review revision ${data.currentRevision}; your unsaved text is preserved.`;
}

function hasTypedUnsavedDraft(draft: Draft | null, selectedPhase: Phase | undefined): boolean {
  if (!draft) return false;
  if (selectedPhase) return draftIsDirty(draft, selectedPhase);
  return draft.title !== "" ||
    draft.guidanceMarkdown !== "" ||
    draft.questions.length > 1 ||
    draft.questions.some((question) => question.text !== "");
}

function applyPlanEditability(plan: Plan | null, canEdit: boolean): Plan | null {
  return plan && !canEdit ? { ...plan, editable: false } : plan;
}

function resolveLoadedDraft(
  nextPlan: Plan | null,
  selectPhaseId: number | undefined,
  preserveDraft?: (nextPlan: Plan | null) => Draft | null,
): Draft | null {
  const preserved = preserveDraft ? preserveDraft(nextPlan) : null;
  if (preserved) return preserved;
  const keep = selectPhaseId ? nextPlan?.phases.find((phase) => phase.id === selectPhaseId) : undefined;
  return keep ? draftFromPhase(keep) : null;
}

function isStaleDraftUpdate(payload: Record<string, unknown>, status: number, isDraft: boolean) {
  return isDraft && payload.action === "update" && (status === 409 || status === 404);
}

function stateConflictForFailure(
  method: string,
  payload: Record<string, unknown>,
  status: number,
  errorText: string,
  isSelectedDraft: boolean,
): { errorMessage: string; reloadFailedMessage: string } | null {
  if (errorText === HOLISTIC_CLOSING_PHASE_CHANGED_ERROR) {
    return { errorMessage: HOLISTIC_CLOSING_PHASE_CHANGED_ERROR, reloadFailedMessage: CLOSING_CHANGED_RELOAD_FAILED };
  }
  if (errorText === HOLISTIC_REPLACE_CONFIRMATION_STALE_ERROR) {
    return { errorMessage: HOLISTIC_REPLACE_CONFIRMATION_STALE_ERROR, reloadFailedMessage: REPLACE_STALE_RELOAD_FAILED };
  }
  const reloadFailedMessage = `${errorText}. The Plan could not be reloaded. Reload the page before trying again.`;
  if (isHolisticReplaceTargetNotActiveError(errorText)) {
    return { errorMessage: errorText, reloadFailedMessage };
  }
  const action = payload.action;
  const isReplacementMutation = action === "undo_replacement" || action === "replace" ||
    (method === "DELETE" && isSelectedDraft);
  if (!isReplacementMutation) return null;
  const errorMessage = status === 409 ? `${errorText}. The Plan below is now up to date.` : errorText;
  return { errorMessage, reloadFailedMessage };
}

function isBlockedFromSave(draft: Draft | null): draft is null {
  return !draft || !!draft.preparingReplacementFor?.blockedReason || !!draft.copyOnlyReason;
}

function deletePhasePrompt(phase: Phase): string {
  return phase.state === "replacement_draft"
    ? `Delete this Replacement Draft for Phase ${phase.number}?`
    : `Delete Phase ${phase.number}?`;
}

function nextSelectionAfterDelete(phase: Phase): number | undefined {
  return phase.state === "replacement_draft" ? phase.replacesPhaseId ?? undefined : undefined;
}

function savedPhaseIdFrom(draft: Draft, saved: Record<string, unknown>): number | undefined {
  if (draft.id) return draft.id;
  return typeof saved.id === "number" ? saved.id : undefined;
}
function draftMatchesSavedPhase(currentDraft: Draft | null, phase: Phase): boolean {
  return !!currentDraft &&
    !currentDraft.preparingReplacementFor &&
    currentDraft.id === phase.id &&
    !draftIsDirty(currentDraft, phase);
}

function resolveStaleDraftSave(
  nextPlan: Plan | null,
  phaseId: number,
  unsaved: Draft,
): { draft: Draft; message: string } {
  const reloadedPhase = nextPlan?.phases.find((phase) => phase.id === phaseId);
  if (!reloadedPhase) {
    const message = "This Replacement Draft was deleted before your save. Copy any text you need, then discard this form.";
    return { draft: { ...unsaved, id: undefined, revision: undefined, copyOnlyReason: message }, message };
  }
  if (!isDefinitionReadOnly(nextPlan, reloadedPhase)) {
    const message = reloadedPhase.state === "replacement_draft"
      ? "This Replacement Draft changed before your save. Your unsaved text is still here; review and save again."
      : "This draft is now live and no longer a Replacement Draft. Your unsaved text is still here; review and save again if you still want to update it.";
    return {
      draft: { ...unsaved, revision: reloadedPhase.revision, everOpened: reloadedPhase.everOpened, copyOnlyReason: undefined },
      message,
    };
  }
  const message = reloadedPhase.state === "archived"
    ? "This Phase was archived before your save and is now read-only. Copy any text you need, then discard these edits."
    : "This draft is now live and read-only because a Mentor has saved Notes. Copy any text you need, then discard these edits.";
  return {
    draft: { ...unsaved, revision: reloadedPhase.revision, everOpened: reloadedPhase.everOpened, copyOnlyReason: message },
    message,
  };
}

function isOpenActiveTarget(phase: Phase | undefined): phase is Phase {
  return Boolean(phase && phase.state === "open" && phase.active);
}

type PreparingTarget = NonNullable<Draft["preparingReplacementFor"]>;

function updatedTargetMeta(targetInfo: PreparingTarget, freshTarget: Phase | undefined) {
  if (!freshTarget) return targetInfo;
  return { ...targetInfo, number: freshTarget.number, title: freshTarget.title, revision: freshTarget.revision };
}

function blockedPrepareResult(
  unsaved: Draft,
  targetInfo: PreparingTarget,
  freshTarget: Phase | undefined,
  existingDraft: Phase | undefined,
  errorText: string,
): { draft: Draft; message: string } {
  const meta = updatedTargetMeta(targetInfo, freshTarget);
  const blockedReason = existingDraft
    ? `${HOLISTIC_REPLACEMENT_ALREADY_EXISTS_ERROR}. Copy any text you need, then discard this form to open the existing draft.`
    : `Phase ${meta.number} is no longer the Active Phase, so this draft cannot be saved. Copy any text you need, then discard this form.`;
  return {
    draft: { ...unsaved, preparingReplacementFor: { ...meta, blockedReason } },
    message: existingDraft ? HOLISTIC_REPLACEMENT_ALREADY_EXISTS_ERROR : errorText,
  };
}

function resolvePrepareConflict(
  nextPlan: Plan | null,
  targetInfo: PreparingTarget,
  unsaved: Draft,
  errorText: string,
): { draft: Draft; message: string } {
  const freshTarget = nextPlan?.phases.find((phase) => phase.id === targetInfo.id);
  const existingDraft = freshTarget ? waitingDraftFor(nextPlan, freshTarget.id) : undefined;
  if (isOpenActiveTarget(freshTarget) && !existingDraft) {
    return {
      draft: {
        ...unsaved,
        preparingReplacementFor: {
          id: freshTarget.id,
          number: freshTarget.number,
          title: freshTarget.title,
          revision: freshTarget.revision,
        },
      },
      message: `Phase ${freshTarget.number} changed while you were writing. Your draft is still here; save again when ready.`,
    };
  }
  return blockedPrepareResult(unsaved, targetInfo, freshTarget, existingDraft, errorText);
}

function confirmPreviouslyOpenedPhase(phase: Phase | null | undefined) {
  // A Replacement Draft never triggers this prompt, even after it was live and undone (#614).
  if (!phase?.everOpened || phase.state === "replacement_draft") return true;
  return window.confirm("Save changes to this previously opened Phase?");
}

function selectedDraftPhase(plan: Plan | null | undefined, draft: Draft | null) {
  if (!draft?.id) return undefined;
  return plan?.phases.find((phase) => phase.id === draft.id);
}

function isDefinitionReadOnly(plan: Plan | null | undefined, selectedPhase: Phase | undefined) {
  if (!plan?.editable) return true;
  if (!selectedPhase) return false;
  return selectedPhase.state === "archived" || selectedPhase.frozen || selectedPhase.used;
}

function normalizedQuestions(questions: Question[]) {
  return questions.map((question) => ({ id: question.id ?? null, text: question.text }));
}

function draftIsDirty(draft: Draft, phase: Phase | undefined) {
  if (!phase) return true;
  return draft.grade !== phase.grade ||
    draft.title !== phase.title ||
    draft.guidanceMarkdown !== phase.guidanceMarkdown ||
    JSON.stringify(normalizedQuestions(draft.questions)) !== JSON.stringify(normalizedQuestions(phase.questions));
}

function draftFromPhase(phase: Phase): Draft {
  return {
    id: phase.id,
    revision: phase.revision,
    grade: phase.grade,
    title: phase.title,
    guidanceMarkdown: phase.guidanceMarkdown,
    questions: phase.questions.map((question) => ({ ...question })),
    everOpened: phase.everOpened,
  };
}

async function fetchPhasePlan(year: string, programId: number) {
  const params = new URLSearchParams({
    academic_year: year,
    program_id: String(programId),
  });
  const response = await fetch(`/api/holistic-mentorship/phase-plans?${params}`);
  const body = await response.json();
  return {
    plan: (body.plan ?? null) as Plan | null,
    error: response.ok ? "" : body.error ?? "Could not load the Plan",
  };
}

async function priorPlanCanBeCopied(
  plan: Plan | null,
  year: string,
  programId: number,
) {
  if (plan || year !== CURRENT_ACADEMIC_YEAR) return false;
  const prior = await fetchPhasePlan(PRIOR_ACADEMIC_YEAR, programId);
  return !prior.error && prior.plan !== null;
}

export default function PhasePlanSetup({
  academicYear = CURRENT_ACADEMIC_YEAR,
  programId = PROGRAM_IDS.COE,
  canEdit = true,
}: {
  academicYear?: string;
  programId?: number;
  canEdit?: boolean;
}) {
  const [plan, setPlan] = useState<Plan | null | undefined>();
  const [canCopyPriorPlan, setCanCopyPriorPlan] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const draftRef = useRef<Draft | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const loadId = useRef(0);
  const selectedPhase = selectedDraftPhase(plan, draft);
  const definitionReadOnly = isDefinitionReadOnly(plan, selectedPhase);

  const updateDraft = useCallback((next: Draft | null) => {
    draftRef.current = next;
    setDraft(next);
  }, []);

  const load = useCallback(async (
    year = academicYear,
    selectPhaseId?: number,
    preserveDraft?: (nextPlan: Plan | null) => Draft | null,
  ): Promise<Plan | null | false> => {
    const requestId = ++loadId.current;
    setPlan(undefined);
    setCanCopyPriorPlan(false);
    updateDraft(null);
    setMessage("");
    try {
      const loaded = await fetchPhasePlan(year, programId);
      const nextPlan = applyPlanEditability(loaded.plan, canEdit);
      const canCopy = canEdit && await priorPlanCanBeCopied(nextPlan, year, programId);
      if (requestId !== loadId.current) return false;
      setMessage(loaded.error);
      setCanCopyPriorPlan(canCopy);
      setPlan(nextPlan);
      const nextDraft = resolveLoadedDraft(nextPlan, selectPhaseId, preserveDraft);
      if (nextDraft) updateDraft(nextDraft);
      return loaded.error ? false : nextPlan;
    } catch {
      if (requestId !== loadId.current) return false;
      setMessage("Could not load the Plan");
      setCanCopyPriorPlan(false);
      setPlan(null);
      return false;
    }
  }, [academicYear, canEdit, programId, updateDraft]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const first = plan && !draft ? firstListedPhase(plan.phases) : undefined;
    if (first) updateDraft(draftFromPhase(first));
  }, [plan, draft, updateDraft]);

  async function request(method: string, payload: Record<string, unknown>, reload = true) {
    setBusy(true);
    setMessage("");
    try {
      const result = await fetch("/api/holistic-mentorship/phase-plans", {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, program_id: programId }),
      });
      const data = await result.json();
      if (!result.ok) {
        await handleRequestFailure(method, payload, result.status, data);
        return false;
      }
      if (reload) await load();
      return (data ?? {}) as Record<string, unknown>;
    } catch {
      setMessage("Could not save the Plan");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleRequestFailure(
    method: string,
    payload: Record<string, unknown>,
    status: number,
    data: { error?: string; currentRevision?: number },
  ) {
    const errorText = data.error ?? "Could not save the Plan";
    const isDraft = selectedPhase?.state === "replacement_draft";
    if (payload.action === "prepare_replacement") {
      await handlePrepareRefusal(status, errorText);
      return;
    }
    if (isStaleDraftUpdate(payload, status, isDraft)) {
      await handleStaleDraftSave(Number(payload.phase_id), errorText);
      return;
    }
    const conflict = stateConflictForFailure(method, payload, status, errorText, isDraft);
    if (conflict) {
      await showPlanAfterStateConflict(Number(payload.phase_id), conflict.errorMessage, conflict.reloadFailedMessage);
      return;
    }
    setMessage(refusalMessage(status, data));
  }

  async function reloadPreservingDraft(
    unsaved: Draft,
    selectId: number | undefined,
    errorText: string,
    resolve: (nextPlan: Plan | null) => { draft: Draft; message: string },
  ) {
    const previousPlan = plan;
    let nextMessage = errorText;
    const reloaded = await load(academicYear, selectId, (nextPlan) => {
      const resolved = resolve(nextPlan);
      nextMessage = resolved.message;
      return resolved.draft;
    });
    if (reloaded === false) {
      if (previousPlan) setPlan(previousPlan);
      updateDraft(unsaved);
      setMessage(`${errorText}. The Plan could not be reloaded. Copy your text or reload the page before trying again.`);
      return;
    }
    setMessage(nextMessage);
  }

  // When preparing a replacement is refused because the target changed, a draft now
  // waits on it, or the target is no longer Active, reload the Plan while keeping
  // the Admin's typed text in the editor so it is never lost or stuck (#614).
  async function handlePrepareRefusal(status: number, errorText: string) {
    const targetConflict = status === 409 || status === 404 ||
      errorText === "Only a Grade's Active Phase can be replaced";
    const targetInfo = draft?.preparingReplacementFor;
    if (!targetConflict || !draft || !targetInfo) {
      setMessage(errorText);
      return;
    }
    const unsaved = draft;
    await reloadPreservingDraft(unsaved, undefined, errorText, (nextPlan) =>
      resolvePrepareConflict(nextPlan, targetInfo, unsaved, errorText));
  }

  // Another Admin edited, replaced with, or deleted this Replacement Draft before Save:
  // reload the Plan so labels reflect reality and preserve the typed text (#614).
  async function handleStaleDraftSave(phaseId: number, errorText: string) {
    const unsaved = draftRef.current;
    if (!unsaved) {
      setMessage(errorText);
      return;
    }
    await reloadPreservingDraft(unsaved, phaseId, errorText, (nextPlan) =>
      resolveStaleDraftSave(nextPlan, phaseId, unsaved));
  }

  // Another Admin changed the Grade's Active Phase or a Mentor saved Notes while
  // this Admin was acting: reload the Plan so the screen shows the truth, preserve
  // unsaved edits when the Phase is still editable, and keep the refusal visible.
  // If the reload fails, do not claim the Plan is up to date.
  async function showPlanAfterStateConflict(
    phaseId: number,
    errorMessage: string,
    reloadFailedMessage: string,
  ) {
    const unsaved = draft?.id === phaseId && draftIsDirty(draft, selectedPhase) ? draft : null;
    const reloaded = await load(academicYear, phaseId, (nextPlan) => {
      if (!unsaved) return null;
      const reloadedPhase = nextPlan?.phases.find((phase) => phase.id === phaseId);
      return reloadedPhase && !isDefinitionReadOnly(nextPlan, reloadedPhase)
        ? { ...unsaved, revision: reloadedPhase.revision }
        : null;
    });
    setMessage(reloaded !== false ? errorMessage : reloadFailedMessage);
  }

  async function create(copy: boolean) {
    await request("POST", {
      action: "create",
      academic_year: CURRENT_ACADEMIC_YEAR,
      ...(copy ? { copy_from_academic_year: PRIOR_ACADEMIC_YEAR } : {}),
    });
  }

  function confirmDiscardUnsaved() {
    if (!hasTypedUnsavedDraft(draft, selectedPhase)) return true;
    return window.confirm("Discard your unsaved changes?");
  }

  function edit(phase: Phase) {
    if (draft?.id === phase.id && !draft.preparingReplacementFor) return;
    if (!confirmDiscardUnsaved()) return;
    updateDraft(draftFromPhase(phase));
    setMessage("");
  }

  function startReplacement(target: Phase) {
    if (!confirmDiscardUnsaved()) return;
    updateDraft(emptyReplacementDraft(target));
    setMessage("");
  }

  function startNewPhase(grade: 11 | 12) {
    if (!confirmDiscardUnsaved()) return;
    updateDraft(emptyDraft(grade));
    setMessage("");
  }

  async function save() {
    if (isBlockedFromSave(draft)) return;
    if (!confirmPreviouslyOpenedPhase(selectedPhase)) return;
    const confirmed = !!selectedPhase?.everOpened && selectedPhase.state !== "replacement_draft";
    const saved = await persistDraft(draft, academicYear, confirmed, request);
    if (!saved) return;
    await load(academicYear, savedPhaseIdFrom(draft, saved));
  }

  function discard() {
    const target = draft?.preparingReplacementFor
      ? plan?.phases.find((phase) => phase.id === draft.preparingReplacementFor?.id)
      : undefined;
    const shown = selectedPhase ?? target ?? firstListedPhase(plan?.phases ?? []);
    updateDraft(shown ? draftFromPhase(shown) : null);
    setMessage("");
  }

  async function changeState(phase: Phase) {
    const next = phase.state === "locked" ? "open" : "locked";
    let prompt = returnToLockedPrompt(phase, plan);
    // What the Admin is told will close goes back with the open, so the server
    // can refuse it if another Admin has changed that in between. It is the Phase
    // the prompt named: the server's answer, or this screen's copy when the
    // counts could not be read.
    let expectedClosing: { expected_closing_phase_id: number | null } | undefined;
    if (next === "open") {
      const closing = activePhaseOfGrade(plan, phase);
      setBusy(true);
      const impact = await fetchOpenImpact(phase.id, programId);
      setBusy(false);
      prompt = openPhasePrompt(phase, closing, impact);
      expectedClosing = { expected_closing_phase_id: (impact ? impact.closing?.id : closing?.id) ?? null };
    }
    if (!window.confirm(prompt)) return;
    const changed = await request("PATCH", {
      action: "state", phase_id: phase.id, expected_revision: phase.revision, state: next, confirmed: true,
      ...expectedClosing,
    }, false);
    if (changed) await load(academicYear, phase.id);
  }

  function hasCleanDraftFor(phase: Phase, blockedMessage: string) {
    if (draftMatchesSavedPhase(draftRef.current, phase)) return true;
    setMessage(blockedMessage);
    return false;
  }

  async function handleStaleReplaceImpact(draftPhase: Phase) {
    const reloaded = await load(academicYear, draftPhase.id);
    if (reloaded === false) {
      setMessage("This Replacement Draft changed, and the Plan could not be reloaded. Reload the page before trying again.");
      return;
    }
    const stillExists = reloaded?.phases.some((phase) => phase.id === draftPhase.id);
    if (!stillExists && draftPhase.replacesPhaseId != null) {
      const target = reloaded?.phases.find((phase) => phase.id === draftPhase.replacesPhaseId);
      if (target) updateDraft(draftFromPhase(target));
    }
    setMessage("This Replacement Draft changed. The Plan below is now up to date.");
  }

  async function replaceWithDraft(draftPhase: Phase) {
    const dirtyMessage = "Save or discard your changes before replacing";
    setBusy(true);
    setMessage("");
    const result = await fetchReplaceImpact(draftPhase.id, programId);
    if (!result.ok) {
      if (result.stale) await handleStaleReplaceImpact(draftPhase);
      else setMessage("Could not check the Phase being replaced. Please try again.");
      setBusy(false);
      return;
    }
    setBusy(false);
    if (!hasCleanDraftFor(draftPhase, dirtyMessage)) return;
    if (!window.confirm(replacePhasePrompt(draftPhase, result.impact))) return;
    if (!hasCleanDraftFor(draftPhase, dirtyMessage)) return;
    const replaced = await request("PATCH", {
      action: "replace",
      phase_id: draftPhase.id,
      expected_revision: draftPhase.revision,
      expected_archiving_phase_id: result.impact.archiving.id,
      confirmed: true,
    }, false);
    if (replaced) await load(academicYear, draftPhase.id);
  }

  async function undoReplacement(phase: Phase) {
    const dirtyMessage = "Save or discard your changes before undoing the replacement";
    if (!hasCleanDraftFor(phase, dirtyMessage)) return;
    const replacedPhase = replacementTargetOf(plan, phase);
    if (!window.confirm(undoReplacementPrompt(phase, replacedPhase))) return;
    if (!hasCleanDraftFor(phase, dirtyMessage)) return;
    const undone = await request("PATCH", {
      action: "undo_replacement",
      phase_id: phase.id,
      expected_revision: phase.revision,
      confirmed: true,
    }, false);
    if (undone) await load(academicYear, phase.replacesPhaseId ?? undefined);
  }

  function guardDraftRemoval(phase: Phase) {
    if (phase.state !== "replacement_draft") return true;
    return hasCleanDraftFor(phase, "Save or discard your changes before deleting the draft");
  }

  async function remove(phase: Phase) {
    if (!guardDraftRemoval(phase)) return;
    if (!window.confirm(deletePhasePrompt(phase))) return;
    if (!guardDraftRemoval(phase)) return;
    const deleted = await request("DELETE", { phase_id: phase.id, expected_revision: phase.revision }, false);
    if (deleted) await load(academicYear, nextSelectionAfterDelete(phase));
  }

  // Swaps the Phase with its neighbour in the same Grade among in-sequence Phases only;
  // Archived Phases and Replacement Drafts are excluded from the reorder body (#614).
  async function move(moved: Phase, offset: -1 | 1) {
    if (!plan) return;
    const inSequence = inSequencePhases(plan.phases);
    const neighbour = gradeNeighbour(inSequence, moved, offset);
    if (!neighbour) return;
    const reordered = inSequence.map((phase) =>
      phase.id === moved.id ? neighbour : phase.id === neighbour.id ? moved : phase
    );
    const saved = await request("PATCH", {
      action: "reorder",
      academic_year: academicYear,
      phases: reordered.map((phase) => ({ id: phase.id, expected_revision: phase.revision })),
    }, false);
    if (saved) await load(academicYear, moved.id);
  }

  if (plan === undefined) return <p role="status" className="py-12 text-center text-sm text-text-muted">Loading Phase Plan...</p>;

  return (
    <section className="space-y-5" aria-label="Phase Setup">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-text-primary">Phase Setup</h2>
        {plan?.editable && <AddPhaseButton phases={plan.phases} busy={busy} onAdd={startNewPhase} />}
      </div>
      {message && <p role="alert" className="rounded-md bg-danger-bg p-3 text-sm text-danger">{message}</p>}
      <PlanContent plan={plan ?? null} academicYear={academicYear} draft={draft} selectedPhase={selectedPhase}
        definitionReadOnly={definitionReadOnly} busy={busy} canCopyPriorPlan={canCopyPriorPlan} canEdit={canEdit}
        onCreate={create} onEdit={edit} onMove={move} onRemove={remove} onDraftChange={updateDraft}
        onChangeState={changeState} onPrepareReplacement={startReplacement} onReplace={replaceWithDraft}
        onUndoReplacement={undoReplacement} onSave={save} onDiscard={discard} />
    </section>
  );
}

function AddPhaseButton({ phases, busy, onAdd }: {
  phases: Phase[];
  busy: boolean;
  onAdd: (grade: 11 | 12) => void;
}) {
  const noteId = useId();
  const full = fullGrades(phases);
  const openGrade = GRADES.find((grade) => !full.includes(grade));
  return <div className="flex flex-wrap items-center gap-3">
    {!openGrade && <p id={noteId} className="text-xs text-text-muted">Each Grade already has {HOLISTIC_PHASES_PER_GRADE} Phases.</p>}
    <Button type="button" onClick={() => openGrade && onAdd(openGrade)} disabled={busy || !openGrade}
      aria-describedby={openGrade ? undefined : noteId}>
      <Plus className="h-4 w-4" aria-hidden="true" /> Add Phase
    </Button>
  </div>;
}

type PhaseMutationHandlers = {
  onMove: (phase: Phase, offset: -1 | 1) => Promise<void>;
  onRemove: (phase: Phase) => Promise<void>;
  onChangeState: (phase: Phase) => Promise<void>;
  onPrepareReplacement: (phase: Phase) => void;
  onReplace: (draftPhase: Phase) => Promise<void>;
  onUndoReplacement: (phase: Phase) => Promise<void>;
};

type PhaseEditorHandlers = PhaseMutationHandlers & {
  onSave: () => Promise<void>;
  onDiscard: () => void;
};

type PlanContentProps = PhaseEditorHandlers & {
  plan: Plan | null;
  academicYear: string;
  draft: Draft | null;
  selectedPhase: Phase | undefined;
  definitionReadOnly: boolean;
  busy: boolean;
  canCopyPriorPlan: boolean;
  canEdit: boolean;
  onCreate: (copy: boolean) => Promise<void>;
  onEdit: (phase: Phase) => void;
  onDraftChange: (draft: Draft) => void;
};

function PlanContent(props: PlanContentProps) {
  if (!props.plan) {
    return <MissingPlan academicYear={props.academicYear} busy={props.busy}
      canCopyPriorPlan={props.canCopyPriorPlan} canEdit={props.canEdit} onCreate={props.onCreate} />;
  }
  return <ConfiguredPlan {...props} plan={props.plan} />;
}

function MissingPlan({ academicYear, busy, canCopyPriorPlan, canEdit, onCreate }: {
  academicYear: string;
  busy: boolean;
  canCopyPriorPlan: boolean;
  canEdit: boolean;
  onCreate: (copy: boolean) => Promise<void>;
}) {
  if (academicYear !== CURRENT_ACADEMIC_YEAR) {
    return <p className="py-12 text-center text-sm text-text-muted">No prior-year Plan.</p>;
  }
  if (!canEdit) {
    return <p className="py-12 text-center text-sm text-text-muted">No Phase Plan for this Academic Year.</p>;
  }
  return <div className="flex min-h-72 flex-col items-center justify-center gap-3 border border-dashed border-border p-6 text-center">
    <Milestone aria-hidden="true" className="h-8 w-8 text-text-muted" />
    <p className="text-base font-semibold text-text-primary">Create the {CURRENT_ACADEMIC_YEAR} Phase Plan</p>
    <p className="text-sm text-text-muted">{canCopyPriorPlan
      ? "Start with no Phases, or copy last year's definitions into new Locked Phases."
      : "Start with no Phases and add them from this workspace."}</p>
    <div className="flex flex-wrap justify-center gap-2">
      <Button type="button" variant="secondary" onClick={() => void onCreate(false)} disabled={busy}>Start blank</Button>
      {canCopyPriorPlan && <Button type="button" onClick={() => void onCreate(true)} disabled={busy}>
        <Copy aria-hidden="true" className="h-4 w-4" /> Copy previous year
      </Button>}
    </div>
  </div>;
}

function ConfiguredPlan(props: PlanContentProps & { plan: Plan }) {
  return <div className="grid gap-5 lg:grid-cols-[minmax(15rem,0.7fr)_minmax(24rem,1.6fr)]">
    <aside className="min-w-0 rounded-md border border-border bg-bg-card-alt">
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-3">
        <h3 className="text-xs font-extrabold uppercase tracking-wide text-text-secondary">{props.plan.academicYear} Phase Plan</h3>
        {!props.plan.editable && <Lock aria-hidden="true" className="h-4 w-4 text-text-muted" />}
      </div>
      <nav aria-label="Ordered Phase Plan">
        {props.plan.phases.length === 0 && <p className="py-10 text-center text-sm text-text-muted">No Phases configured.</p>}
        {props.plan.phases.length > 0 && GRADES.map((grade) => <PhaseListGroup key={grade} grade={grade}
          phases={props.plan.phases.filter((phase) => phase.grade === grade)}
          selectedId={props.draft?.id} onEdit={props.onEdit} />)}
      </nav>
    </aside>
    {props.draft
      ? <PhaseEditor draft={props.draft} plan={props.plan} selectedPhase={props.selectedPhase}
          definitionReadOnly={props.definitionReadOnly} busy={props.busy} onChange={props.onDraftChange}
          onChangeState={props.onChangeState} onPrepareReplacement={props.onPrepareReplacement}
          onReplace={props.onReplace} onUndoReplacement={props.onUndoReplacement}
          onSave={props.onSave} onDiscard={props.onDiscard}
          onMove={props.onMove} onRemove={props.onRemove} />
      : <p className="py-12 text-center text-sm text-text-muted">Select a Phase or add one.</p>}
  </div>;
}

function PhaseListGroup({ grade, phases, selectedId, onEdit }: {
  grade: 11 | 12;
  phases: Phase[];
  selectedId: number | undefined;
  onEdit: (phase: Phase) => void;
}) {
  const sequence = inSequencePhases(phases);
  const drafts = phases.filter((phase) => phase.state === "replacement_draft");
  const archived = phases.filter((phase) => phase.state === "archived");
  const draftByTarget = new Map<number, Phase>();
  for (const draft of drafts) {
    if (draft.replacesPhaseId != null) draftByTarget.set(draft.replacesPhaseId, draft);
  }
  const sequenceIds = new Set(sequence.map((phase) => phase.id));
  const orphanDrafts = drafts.filter((draft) => draft.replacesPhaseId == null || !sequenceIds.has(draft.replacesPhaseId));
  return <section aria-label={`Grade ${grade} Phases`} className="border-b border-border last:border-b-0">
    <h4 className="px-3 pb-1 pt-3 text-[11px] font-extrabold uppercase tracking-wide text-text-muted">Grade {grade}</h4>
    {phases.length === 0 && <p className="px-3 pb-3 text-sm text-text-muted">No Grade {grade} Phases yet.</p>}
    {sequence.map((phase) => {
      const waitingDraft = draftByTarget.get(phase.id);
      return <div key={phase.id}>
        <PhaseListItem phase={phase} selected={selectedId === phase.id} onEdit={onEdit} />
        {waitingDraft && <PhaseListItem phase={waitingDraft} selected={selectedId === waitingDraft.id} onEdit={onEdit} />}
      </div>;
    })}
    {orphanDrafts.map((draft) => <PhaseListItem key={draft.id} phase={draft} selected={selectedId === draft.id} onEdit={onEdit} />)}
    {archived.length > 0 && <div className="border-t border-border/60 pt-2">
      <h5 className="px-3 pb-1 text-[10px] font-extrabold uppercase tracking-wide text-text-muted">Archived</h5>
      {archived.map((phase) => <PhaseListItem key={phase.id} phase={phase} selected={selectedId === phase.id} onEdit={onEdit} />)}
    </div>}
  </section>;
}

function PhaseListItem({ phase, selected, onEdit }: {
  phase: Phase;
  selected: boolean;
  onEdit: (phase: Phase) => void;
}) {
  const isDraft = phase.state === "replacement_draft";
  const isArchived = phase.state === "archived";
  return <button type="button" aria-pressed={selected} aria-current={selected} onClick={() => onEdit(phase)}
    className={`grid w-full min-w-0 grid-cols-[1.75rem_minmax(0,1fr)] items-center gap-2 border-l-4 py-2 pr-2.5 text-left transition-colors hover:bg-accent/5 ${
      isDraft ? "pl-5" : "pl-2.5"
    } ${
      selected ? "border-accent bg-bg-card" : isDraft ? "border-warning-border/50 bg-warning-bg/50" : "border-transparent"
    }`}>
    <span className={`text-center text-xs font-extrabold ${selected ? "text-accent" : "text-text-muted"}`}>{phase.number}</span>
    <span className="min-w-0">
      <span className="block truncate text-sm font-semibold text-text-primary">{phase.title || "Untitled Phase"}</span>
      <PhaseListStatus phase={phase} />
      {isArchived && <span className="block break-words font-mono text-[10px] text-text-muted">
        {formatArchivedMeta(phase)}
      </span>}
    </span>
  </button>;
}

function PhaseListStatus({ phase }: { phase: Phase }) {
  if (phase.state === "archived") {
    return <span className="inline-flex items-center gap-1 text-[11px] font-bold text-text-muted">
      <Archive aria-hidden="true" className="h-3 w-3" />Archived
    </span>;
  }
  if (phase.state === "replacement_draft") {
    return <span className="inline-flex items-center gap-1 text-[11px] font-bold text-warning-text">
      <FilePenLine aria-hidden="true" className="h-3 w-3 shrink-0" />Replacement draft, not visible to Mentors
    </span>;
  }
  if (phase.active) {
    return <span className="inline-flex items-center gap-1 text-[11px] font-bold text-success">
      <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-success" />Active
    </span>;
  }
  if (phase.state === "locked") {
    return <span className="inline-flex items-center gap-1 text-[11px] font-bold text-text-muted">
      <Lock aria-hidden="true" className="h-3 w-3" />Locked
    </span>;
  }
  return <span className="text-[11px] font-bold text-text-muted">Closed</span>;
}

// An opened Phase that is no longer the Grade's Active one is Closed: Mentors
// read its Notes but cannot add or change them.
function phaseStatusLabel(phase: Phase) {
  if (phase.state === "archived") return "Archived";
  if (phase.state === "replacement_draft") return "Replacement draft, not visible to Mentors";
  return phase.active ? "Active" : phase.state === "open" ? "Closed" : "Locked";
}

function gradeLockReason(draft: Draft, phase: Phase | undefined, waitingDraft: Phase | undefined): string | null {
  if (draft.preparingReplacementFor || phase?.state === "replacement_draft") {
    return "Grade is fixed to the Phase being replaced.";
  }
  if (waitingDraft) {
    return draftWasLive(waitingDraft)
      ? HOLISTIC_UNDONE_DRAFT_GRADE_ERROR
      : HOLISTIC_WAITING_DRAFT_GRADE_ERROR;
  }
  if (isLiveReplacement(phase)) {
    return "A replacement Phase cannot change Grade.";
  }
  if (phase?.state === "open") {
    return "Return this Phase to Locked to change its Grade.";
  }
  return null;
}

function InlineAlert({ tone, icon, title, copy, id }: {
  id?: string;
  tone: "info" | "warning";
  icon: React.ReactNode;
  title: string;
  copy: string;
}) {
  return <div id={id} className={`flex items-start gap-3 rounded-md p-3 text-sm ${tone === "warning" ? "bg-warning-bg" : "bg-info-bg"}`}>
    <span aria-hidden="true" className="mt-0.5 shrink-0 text-text-muted">{icon}</span>
    <p className="min-w-0 break-words text-text-secondary"><strong className="text-text-primary">{title}</strong> {copy}</p>
  </div>;
}

type PhaseEditorProps = PhaseEditorHandlers & {
  draft: Draft;
  plan: Plan;
  selectedPhase: Phase | undefined;
  definitionReadOnly: boolean;
  busy: boolean;
  onChange: (draft: Draft) => void;
};

function saveBlockedReasonId(draft: Draft): string | undefined {
  if (draft.copyOnlyReason) return COPY_ONLY_ALERT_ID;
  if (draft.preparingReplacementFor?.blockedReason) return PREPARE_BLOCKED_ALERT_ID;
  return undefined;
}

function derivePhaseEditorState(draft: Draft, plan: Plan, phase: Phase | undefined) {
  const waitingDraft = phase ? waitingDraftFor(plan, phase.id) : undefined;
  const copyOnly = !!draft.copyOnlyReason;
  return {
    dirty: draftIsDirty(draft, phase),
    lockReason: gradeLockReason(draft, phase, waitingDraft),
    saveLabel: draft.preparingReplacementFor || phase?.state === "replacement_draft" ? "Save draft" : "Save Phase",
    copyOnly,
    showFooter: plan.editable && (phase?.state !== "archived" || copyOnly),
    blockedGrades: fullGrades(plan.phases, draft.id).filter((grade) => grade !== phase?.grade),
  };
}

function PhaseEditor({ draft, plan, selectedPhase, definitionReadOnly, busy, onChange, onChangeState, onPrepareReplacement, onReplace, onUndoReplacement, onSave, onDiscard, onMove, onRemove }: PhaseEditorProps) {
  const phase = selectedPhase;
  const view = derivePhaseEditorState(draft, plan, phase);
  return <article className="min-w-0 rounded-md border border-border bg-bg-card">
    <PhaseEditorHeader draft={draft} phase={phase} plan={plan} dirty={view.dirty} busy={busy}
      onChangeState={onChangeState} onPrepareReplacement={onPrepareReplacement}
      onReplace={onReplace} onUndoReplacement={onUndoReplacement}
      onMove={onMove} onRemove={onRemove} />
    <div className="space-y-5 px-4 py-4">
      <PhaseEditorAlerts draft={draft} phase={phase} plan={plan} dirty={view.dirty} />
      <PhaseDefinition draft={draft} readOnly={definitionReadOnly} copyOnly={view.copyOnly} gradeLockReason={view.lockReason}
        onChange={onChange} blockedGrades={view.blockedGrades} />
      <section>
        <h4 className="mb-3 text-xs font-extrabold uppercase tracking-wide text-text-secondary">Phase Guidance</h4>
        <GuidanceEditor value={draft.guidanceMarkdown} readOnly={definitionReadOnly || view.copyOnly}
          onChange={(guidanceMarkdown) => onChange({ ...draft, guidanceMarkdown })} />
      </section>
      <QuestionsEditor draft={draft} readOnly={definitionReadOnly} copyOnly={view.copyOnly} onChange={onChange} />
    </div>
    <PhaseEditorFooter editable={view.showFooter} dirty={view.dirty} readOnly={definitionReadOnly} copyOnly={view.copyOnly}
      saveLabel={view.saveLabel} saveDisabledReasonId={saveBlockedReasonId(draft)}
      busy={busy} onSave={onSave} onDiscard={onDiscard} />
  </article>;
}

function unsavedEditorTitle(draft: Draft): string {
  if (draft.copyOnlyReason) return "Deleted Replacement Draft";
  return draft.preparingReplacementFor
    ? `New Replacement Draft for Phase ${draft.preparingReplacementFor.number}`
    : "New Phase";
}

function phaseEditorTitle(phase: Phase | undefined, draft: Draft): string {
  if (!phase) return unsavedEditorTitle(draft);
  const suffix = phase.state === "archived" ? " (archived)" : "";
  return `Phase ${phase.number}${suffix} - ${phase.title || "Untitled Phase"}`;
}

function phaseEditorStatus(phase: Phase | undefined, draft: Draft): string {
  if (!phase) {
    return draft.preparingReplacementFor ? " - Replacement draft, not visible to Mentors" : "";
  }
  const started = phase.used && phase.state !== "archived" ? " - Started" : "";
  return ` - ${phaseStatusLabel(phase)}${started}`;
}

type PhaseEditorHeaderProps = PhaseMutationHandlers & {
  draft: Draft;
  phase: Phase | undefined;
  plan: Plan;
  dirty: boolean;
  busy: boolean;
};

function PhaseEditorHeaderActions({ phase, plan, dirty, busy, onChangeState, onPrepareReplacement, onReplace, onUndoReplacement, onMove, onRemove }: Omit<PhaseEditorHeaderProps, "draft" | "phase"> & { phase: Phase }) {
  if (phase.state === "replacement_draft") {
    return <ReplacementDraftActions phase={phase} plan={plan} dirty={dirty} busy={busy}
      onReplace={onReplace} onRemove={onRemove} />;
  }
  return <PhaseLifecycleActions phase={phase} plan={plan} busy={busy}
    onChangeState={onChangeState} onPrepareReplacement={onPrepareReplacement}
    onUndoReplacement={onUndoReplacement} onMove={onMove} onRemove={onRemove} />;
}

function PhaseEditorHeader(props: PhaseEditorHeaderProps) {
  const { draft, phase, plan } = props;
  const showActions = plan.editable && phase && phase.state !== "archived";
  return <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-4">
    <div className="min-w-0">
      <h3 className="break-words text-base font-semibold text-text-primary">{phaseEditorTitle(phase, draft)}</h3>
      <p className="text-sm text-text-muted">Grade {draft.grade}{phaseEditorStatus(phase, draft)}</p>
    </div>
    {showActions && <PhaseEditorHeaderActions {...props} phase={phase} />}
  </div>;
}

function waitingDraftAlertCopy(phase: Phase, waitingDraft: Phase): string {
  if (phase.used || phase.frozen) {
    return "A Replacement Draft is waiting on this Phase. Select it in the list to edit it or replace this Phase";
  }
  if (isLiveReplacement(phase)) {
    return draftWasLive(waitingDraft) ? HOLISTIC_UNDONE_DRAFT_UNDO_ERROR : HOLISTIC_WAITING_DRAFT_UNDO_ERROR;
  }
  return draftWasLive(waitingDraft) ? HOLISTIC_UNDONE_DRAFT_LOCK_ERROR : HOLISTIC_WAITING_DRAFT_LOCK_ERROR;
}

function PreparingReplacementAlert({ preparing }: { preparing: PreparingReplacement }) {
  if (preparing.blockedReason) {
    return <InlineAlert id={PREPARE_BLOCKED_ALERT_ID} tone="warning"
      icon={<TriangleAlert className="h-4 w-4" />} title="Cannot save this replacement draft."
      copy={preparing.blockedReason} />;
  }
  return <InlineAlert tone="info" icon={<FilePenLine className="h-4 w-4" />}
    title="Replacement draft, not visible to Mentors."
    copy={`Preparing a replacement for Phase ${preparing.number} - ${preparing.title}. Nothing is stored until you save this draft.`} />;
}

function SavedDraftAlerts({ phase, plan, dirty }: { phase: Phase; plan: Plan; dirty: boolean }) {
  const draftTarget = replacementTargetOf(plan, phase);
  const targetActive = draftTargetIsActive(plan, phase);
  const targetNumber = draftTarget?.number ?? phase.number;
  return <>
    {targetActive
      ? <InlineAlert tone="info" icon={<FilePenLine className="h-4 w-4" />}
          title="Replacement draft, not visible to Mentors."
          copy={`Replaces Phase ${targetNumber} - ${draftTarget?.title ?? ""} when you choose Replace.`} />
      : <InlineAlert id={REPLACE_BLOCKED_ALERT_ID} tone="warning"
          icon={<TriangleAlert className="h-4 w-4" />} title="This draft can no longer go live."
          copy={`Phase ${targetNumber} is no longer the Active Phase for Grade ${phase.grade}, so this draft cannot replace it.`} />}
    {targetActive && dirty && <InlineAlert id={REPLACE_DIRTY_NOTE_ID} tone="warning"
      icon={<Save className="h-4 w-4" />} title="Unsaved draft edits."
      copy="Save or discard your changes before replacing the Active Phase." />}
    {draftWasLive(phase) && <InlineAlert id={DELETE_DRAFT_BLOCKED_ID} tone="info"
      icon={<Lock className="h-4 w-4" />} title="Cannot be deleted."
      copy="This Replacement Draft was live before and cannot be deleted. You can still edit it and use it again." />}
  </>;
}

function SequencePhaseAlerts({ phase, plan }: { phase: Phase; plan: Plan }) {
  if (!plan.editable) return null;
  if (phase.state === "locked") {
    const blockedBy = laterOpenPhaseOfGrade(plan, phase);
    if (!blockedBy) return null;
    return <InlineAlert id={OPEN_BLOCKED_ALERT_ID} tone="warning" icon={<Lock className="h-4 w-4" />} title="This Phase cannot be opened."
      copy={`This Phase cannot be opened while Phase ${blockedBy.number}, a later Phase for Grade ${blockedBy.grade}, is Open. To run it now, add a new Phase after Phase ${blockedBy.number}.`} />;
  }
  const waitingDraft = waitingDraftFor(plan, phase.id);
  return <>
    {waitingDraft && <InlineAlert id={WAITING_DRAFT_ALERT_ID} tone="warning"
      icon={<FilePenLine className="h-4 w-4" />} title="Replacement Draft waiting."
      copy={`${waitingDraftAlertCopy(phase, waitingDraft)}.`} />}
    {!phase.active && <InlineAlert tone="info" icon={<Lock className="h-4 w-4" />} title="Closed for Mentors."
      copy={`A later Phase is Active for Grade ${phase.grade}. Mentors can read this Phase's Notes but cannot add or change them.`} />}
    {!phase.used && <InlineAlert tone="warning" icon={<Eye className="h-4 w-4" />}
      title="Mentors can see this Phase." copy="Saved Guidance and Question changes are visible immediately in the selected Program." />}
  </>;
}

function StateSpecificAlerts({ draft, phase, plan, dirty }: {
  draft: Draft;
  phase: Phase | undefined;
  plan: Plan;
  dirty: boolean;
}) {
  if (!phase) {
    return draft.preparingReplacementFor
      ? <PreparingReplacementAlert preparing={draft.preparingReplacementFor} />
      : null;
  }
  if (phase.state === "archived") {
    return <InlineAlert tone="info" icon={<Archive className="h-4 w-4" />} title="Archived Phase."
      copy={`${formatArchivedMeta(phase)}. Mentors no longer see this Phase, and its definition is read-only.`} />;
  }
  if (phase.state === "replacement_draft") {
    return plan.editable ? <SavedDraftAlerts phase={phase} plan={plan} dirty={dirty} /> : null;
  }
  return <SequencePhaseAlerts phase={phase} plan={plan} />;
}

function FrozenPhaseAlert({ phase }: { phase: Phase | undefined }) {
  if (!phase || phase.state === "archived") return null;
  const lockedByUse = phase.used || phase.frozen;
  if (!lockedByUse) return null;
  const activeReplacement = isLiveReplacement(phase) && phase.active;
  const copy = activeReplacement
    ? "A Mentor has saved Notes in this Phase, so the replacement can no longer be undone. Title, Grade, Guidance, Questions, and position are now read-only."
    : "A Mentor has saved Notes for this Phase. Title, Grade, Guidance, Questions, and position are now read-only.";
  return <InlineAlert id={activeReplacement ? UNDO_USED_ALERT_ID : undefined} tone="info"
    icon={<Snowflake className="h-4 w-4" />} title="Definition frozen." copy={copy} />;
}

function PhaseEditorAlerts({ draft, phase, plan, dirty }: {
  draft: Draft;
  phase: Phase | undefined;
  plan: Plan;
  dirty: boolean;
}) {
  return <>
    {draft.copyOnlyReason && <InlineAlert id={COPY_ONLY_ALERT_ID} tone="warning"
      icon={<TriangleAlert className="h-4 w-4" />} title="Cannot save your draft changes."
      copy={draft.copyOnlyReason} />}
    <StateSpecificAlerts draft={draft} phase={phase} plan={plan} dirty={dirty} />
    <FrozenPhaseAlert phase={phase} />
    {!plan.editable && <InlineAlert tone="info" icon={<History className="h-4 w-4" />} title="Historical Phase Plan."
      copy="Prior Academic Year definitions and state are read-only." />}
  </>;
}

function GradeOptionButton({ grade, selected, blocked, onSelect }: {
  grade: 11 | 12;
  selected: boolean;
  blocked: boolean;
  onSelect: () => void;
}) {
  const opacity = blocked ? "opacity-50 " : "";
  const style = selected ? "bg-bg-card text-accent shadow-sm" : "text-text-secondary";
  return <button type="button" aria-pressed={selected} onClick={onSelect} disabled={blocked}
    className={`min-h-9 rounded px-3 text-sm font-semibold transition-colors ${opacity}${style}`}>
    Grade {grade}
  </button>;
}

function GradeSelector({ draft, readOnly, lockReason, blockedGrades, onChange }: {
  draft: Draft;
  readOnly: boolean;
  lockReason: string | null;
  blockedGrades: Array<11 | 12>;
  onChange: (draft: Draft) => void;
}) {
  const hintId = useId();
  const gradeHintId = useId();
  const disabled = readOnly || lockReason !== null;
  const blocked = disabled ? [] : blockedGrades.filter((grade) => grade !== draft.grade);
  const showLockHint = !readOnly && lockReason !== null;
  return <fieldset disabled={disabled} aria-describedby={showLockHint ? gradeHintId : undefined}>
    <legend className="text-[11px] font-extrabold uppercase tracking-wide text-text-muted">Grade</legend>
    <div role="group" aria-label="Grade" aria-describedby={blocked.length ? hintId : undefined}
      className="mt-1 inline-flex rounded-md border border-border bg-bg-card-alt p-1">
      {GRADES.map((grade) => <GradeOptionButton key={grade} grade={grade}
        selected={draft.grade === grade} blocked={blocked.includes(grade)}
        onSelect={() => onChange({ ...draft, grade })} />)}
    </div>
    {blocked.length > 0 && <p id={hintId} className="mt-1 text-xs text-text-muted">
      {blocked.map((grade) => `${holisticGradeFullError(grade)}.`).join(" ")}
    </p>}
    {showLockHint && <p id={gradeHintId} className="mt-1 max-w-72 text-xs text-text-muted">
      {lockReason}
    </p>}
  </fieldset>;
}

// `blockedGrades`: full Grades this Phase is not already saved in.
function PhaseDefinition({ draft, readOnly, copyOnly, gradeLockReason: lockReason, onChange, blockedGrades }: {
  draft: Draft;
  readOnly: boolean;
  copyOnly: boolean;
  gradeLockReason: string | null;
  onChange: (draft: Draft) => void;
  blockedGrades: Array<11 | 12>;
}) {
  return <section>
    <h4 className="mb-3 text-xs font-extrabold uppercase tracking-wide text-text-secondary">Definition</h4>
    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
      <label className="text-[11px] font-extrabold uppercase tracking-wide text-text-muted">Phase title
        <Input className="mt-1 font-normal normal-case tracking-normal" aria-label="Title" maxLength={120}
          value={draft.title} disabled={readOnly && !copyOnly} readOnly={copyOnly}
          onChange={(event) => !copyOnly && onChange({ ...draft, title: event.target.value })} />
      </label>
      <GradeSelector draft={draft} readOnly={readOnly || copyOnly} lockReason={lockReason}
        blockedGrades={blockedGrades} onChange={onChange} />
    </div>
  </section>;
}

function QuestionsEditor({ draft, readOnly, copyOnly, onChange }: {
  draft: Draft;
  readOnly: boolean;
  copyOnly: boolean;
  onChange: (draft: Draft) => void;
}) {
  const placement = placeHolisticChallengeCategories(
    draft.questions.map((question, index) => ({ questionId: index, text: question.text }))
  );
  const locked = readOnly || copyOnly;
  return <section>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h4 className="text-xs font-extrabold uppercase tracking-wide text-text-secondary">Post-Session Questions</h4>
      {!locked && <Button type="button" variant="secondary" className="text-xs"
        onClick={() => onChange({ ...draft, questions: [...draft.questions, { text: "" }] })}>
        <Plus className="h-4 w-4" /> Add Question
      </Button>}
    </div>
    <fieldset className="space-y-2" disabled={readOnly && !copyOnly}>
      <legend className="sr-only">Questions</legend>
      {draft.questions.map((question, index) => <QuestionEditorRow key={question.id ? `saved-${question.id}` : `new-${index}`}
        draft={draft} index={index} question={question} copyOnly={copyOnly} onChange={onChange}
        hint={challengeCategoryHint(placement, index)} />)}
      {draft.questions.length === 0 && <InlineAlert tone="warning" icon={<TriangleAlert className="h-4 w-4" />}
        title="No Questions yet." copy="Add at least one Question before Opening this Phase." />}
    </fieldset>
  </section>;
}

function challengeCategoryHint(placement: ReturnType<typeof placeHolisticChallengeCategories>, index: number) {
  const placed = HOLISTIC_CHALLENGE_CATEGORY_GROUPS.find(({ group }) => placement[group] === index);
  return placed ? `${placed.label} Challenge Categories appear above this question` : null;
}

function QuestionEditorRow({ draft, question, index, copyOnly, onChange, hint }: {
  draft: Draft;
  question: Question;
  index: number;
  copyOnly: boolean;
  onChange: (draft: Draft) => void;
  hint: string | null;
}) {
  const hintId = useId();
  return <div className="grid grid-cols-[1.5rem_minmax(0,1fr)_repeat(3,2.75rem)] items-center gap-x-2 gap-y-1">
    <span aria-hidden="true" className="text-center text-xs font-extrabold text-text-muted">{index + 1}</span>
    <Input className="min-w-0" aria-label={`Question ${index + 1}`} value={question.text} readOnly={copyOnly}
      aria-describedby={hint ? hintId : undefined}
      onChange={(event) => !copyOnly && onChange(updateQuestion(draft, index, event.target.value))} />
    <Button type="button" variant="icon" title="Move Question up" aria-label={`Move Question ${index + 1} up`}
      disabled={copyOnly || index === 0} onClick={() => onChange(moveQuestion(draft, index, -1))}>
      <ArrowUp className="h-4 w-4" />
    </Button>
    <Button type="button" variant="icon" title="Move Question down" aria-label={`Move Question ${index + 1} down`}
      disabled={copyOnly || index === draft.questions.length - 1} onClick={() => onChange(moveQuestion(draft, index, 1))}>
      <ArrowDown className="h-4 w-4" />
    </Button>
    <Button type="button" variant="icon" title="Remove Question" aria-label={`Remove Question ${index + 1}`}
      disabled={copyOnly || draft.questions.length === 1} onClick={() => onChange(removeQuestion(draft, index))}>
      <Trash2 className="h-4 w-4" />
    </Button>
    {hint && <p id={hintId} className="col-span-4 col-start-2 text-xs text-text-muted">{hint}</p>}
  </div>;
}

function canDiscardEditor(input: { dirty: boolean; readOnly: boolean; copyOnly: boolean; busy: boolean }) {
  if (input.busy) return false;
  return input.copyOnly || (!input.readOnly && input.dirty);
}

function canSaveEditor(input: {
  dirty: boolean;
  readOnly: boolean;
  copyOnly: boolean;
  busy: boolean;
  saveDisabledReasonId?: string;
}) {
  if (input.busy || input.readOnly || input.copyOnly) return false;
  return input.dirty && !input.saveDisabledReasonId;
}

function editorFooterState(input: {
  dirty: boolean;
  readOnly: boolean;
  copyOnly: boolean;
  busy: boolean;
  saveDisabledReasonId?: string;
}) {
  return {
    showUnsaved: input.dirty && (!input.readOnly || input.copyOnly),
    canDiscard: canDiscardEditor(input),
    canSave: canSaveEditor(input),
  };
}

function PhaseEditorFooter(props: {
  editable: boolean;
  dirty: boolean;
  readOnly: boolean;
  copyOnly: boolean;
  saveLabel: string;
  saveDisabledReasonId?: string;
  busy: boolean;
  onSave: () => Promise<void>;
  onDiscard: () => void;
}) {
  if (!props.editable) return null;
  const state = editorFooterState(props);
  return <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-4 py-4">
    {state.showUnsaved && <p role="status" className="mr-auto text-xs font-semibold text-warning-text">Unsaved changes</p>}
    <Button type="button" variant="secondary" onClick={props.onDiscard} disabled={!state.canDiscard}>Discard</Button>
    <Button type="button" onClick={() => void props.onSave()}
      aria-describedby={props.saveDisabledReasonId}
      disabled={!state.canSave}>
      <Save aria-hidden="true" className="h-4 w-4" /> {props.saveLabel}
    </Button>
  </footer>;
}

function ReplacementDraftActions({ phase, plan, dirty, busy, onReplace, onRemove }: {
  phase: Phase;
  plan: Plan;
  dirty: boolean;
  busy: boolean;
  onReplace: (draftPhase: Phase) => Promise<void>;
  onRemove: (phase: Phase) => Promise<void>;
}) {
  const targetActive = draftTargetIsActive(plan, phase);
  const wasLive = draftWasLive(phase);
  const replaceDescribedBy = !targetActive
    ? REPLACE_BLOCKED_ALERT_ID
    : dirty
      ? REPLACE_DIRTY_NOTE_ID
      : undefined;
  return <div className="flex flex-wrap items-center gap-2">
    <Button type="button" variant="primary" onClick={() => void onReplace(phase)}
      aria-describedby={replaceDescribedBy}
      disabled={busy || dirty || !targetActive}>
      <RefreshCw aria-hidden="true" className="h-4 w-4" /> Replace Phase {phase.number} now
    </Button>
    <Button type="button" variant="danger-ghost" onClick={() => void onRemove(phase)}
      aria-describedby={wasLive ? DELETE_DRAFT_BLOCKED_ID : undefined}
      disabled={busy || wasLive}>
      <Trash2 aria-hidden="true" className="h-4 w-4" /> Delete draft
    </Button>
  </div>;
}

function OpenPhaseButton({ phase, plan, busy, onChangeState }: {
  phase: Phase;
  plan: Plan;
  busy: boolean;
  onChangeState: (phase: Phase) => Promise<void>;
}) {
  const blocked = !!laterOpenPhaseOfGrade(plan, phase);
  return <Button type="button" variant="primary"
    onClick={() => void onChangeState(phase)}
    aria-describedby={blocked ? OPEN_BLOCKED_ALERT_ID : undefined}
    disabled={busy || phase.frozen || phase.used || blocked}>
    <Eye aria-hidden="true" className="h-4 w-4" /> Open Phase
  </Button>;
}

function UndoReplacementButton({ phase, busy, waitingDraft, onUndoReplacement }: {
  phase: Phase;
  busy: boolean;
  waitingDraft: Phase | undefined;
  onUndoReplacement: (phase: Phase) => Promise<void>;
}) {
  if (!phase.active) return null;
  const lockedByUse = phase.frozen || phase.used;
  const describedBy = lockedByUse
    ? UNDO_USED_ALERT_ID
    : waitingDraft
      ? WAITING_DRAFT_ALERT_ID
      : undefined;
  return <Button type="button" variant="secondary"
    onClick={() => void onUndoReplacement(phase)}
    aria-describedby={describedBy}
    disabled={busy || lockedByUse || !!waitingDraft}>
    <Undo2 aria-hidden="true" className="h-4 w-4" /> Undo replacement
  </Button>;
}

function ReturnToLockedButton({ phase, busy, waitingDraft, onChangeState }: {
  phase: Phase;
  busy: boolean;
  waitingDraft: Phase | undefined;
  onChangeState: (phase: Phase) => Promise<void>;
}) {
  const lockedByUse = phase.frozen || phase.used;
  const blockedByDraft = !!waitingDraft && !lockedByUse;
  return <Button type="button" variant="secondary"
    onClick={() => void onChangeState(phase)}
    aria-describedby={blockedByDraft ? WAITING_DRAFT_ALERT_ID : undefined}
    disabled={busy || lockedByUse || !!waitingDraft}>
    <EyeOff aria-hidden="true" className="h-4 w-4" /> Return to Locked
  </Button>;
}

function OpenPhaseLifecycleButton({ phase, busy, waitingDraft, onChangeState, onUndoReplacement }: {
  phase: Phase;
  busy: boolean;
  waitingDraft: Phase | undefined;
  onChangeState: (phase: Phase) => Promise<void>;
  onUndoReplacement: (phase: Phase) => Promise<void>;
}) {
  return isLiveReplacement(phase)
    ? <UndoReplacementButton phase={phase} busy={busy} waitingDraft={waitingDraft} onUndoReplacement={onUndoReplacement} />
    : <ReturnToLockedButton phase={phase} busy={busy} waitingDraft={waitingDraft} onChangeState={onChangeState} />;
}

function PhaseLifecycleActions({ phase, plan, busy, onChangeState, onPrepareReplacement, onUndoReplacement, onMove, onRemove }: Omit<PhaseMutationHandlers, "onReplace"> & {
  phase: Phase;
  plan: Plan;
  busy: boolean;
}) {
  const menuRef = useRef<HTMLDetailsElement>(null);
  const mutable = phaseIsMutable(phase, plan.editable);
  const canMoveUp = mutable && phaseIsMutable(gradeNeighbour(plan.phases, phase, -1), plan.editable);
  const canMoveDown = mutable && phaseIsMutable(gradeNeighbour(plan.phases, phase, 1), plan.editable);
  const waitingDraft = waitingDraftFor(plan, phase.id);
  const showPrepare = phase.state === "open" && phase.active && !waitingDraft;
  return <div className="flex flex-wrap items-center gap-2">
    {showPrepare && <Button type="button" variant="secondary" onClick={() => onPrepareReplacement(phase)} disabled={busy}>
      <FilePenLine aria-hidden="true" className="h-4 w-4" /> Prepare a replacement
    </Button>}
    {phase.state === "locked"
      ? <OpenPhaseButton phase={phase} plan={plan} busy={busy} onChangeState={onChangeState} />
      : <OpenPhaseLifecycleButton phase={phase} busy={busy} waitingDraft={waitingDraft}
          onChangeState={onChangeState} onUndoReplacement={onUndoReplacement} />}
    {mutable && <PhaseActionMenu menuRef={menuRef} phase={phase} busy={busy}
      canMoveUp={canMoveUp} canMoveDown={canMoveDown} onMove={onMove} onRemove={onRemove} />}
  </div>;
}

function PhaseActionMenu({ menuRef, phase, busy, canMoveUp, canMoveDown, onMove, onRemove }: {
  menuRef: React.RefObject<HTMLDetailsElement | null>;
  phase: Phase;
  busy: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMove: (phase: Phase, offset: -1 | 1) => Promise<void>;
  onRemove: (phase: Phase) => Promise<void>;
}) {
  const closeMenu = () => { if (menuRef.current) menuRef.current.open = false; };
  return <details ref={menuRef} className="relative">
      <summary aria-label="More Phase actions" title="More Phase actions"
        className="inline-flex min-h-11 min-w-11 cursor-pointer list-none items-center justify-center rounded-md p-2 text-text-muted hover:bg-hover-bg hover:text-text-primary [&::-webkit-details-marker]:hidden">
        <MoreVertical aria-hidden="true" className="h-4 w-4" />
      </summary>
      <div className="absolute right-0 z-10 mt-1 w-44 rounded-md border border-border bg-bg-card p-1 shadow-lg">
        <button type="button" className="flex w-full items-center gap-2 rounded px-3 py-2 text-left text-sm text-text-primary hover:bg-hover-bg disabled:opacity-50"
          aria-label={`Move Phase ${phase.number} up`} disabled={!canMoveUp || busy}
          onClick={() => { closeMenu(); void onMove(phase, -1); }}>
          <ArrowUp aria-hidden="true" className="h-4 w-4" /> Move up
        </button>
        <button type="button" className="flex w-full items-center gap-2 rounded px-3 py-2 text-left text-sm text-text-primary hover:bg-hover-bg disabled:opacity-50"
          aria-label={`Move Phase ${phase.number} down`} disabled={!canMoveDown || busy}
          onClick={() => { closeMenu(); void onMove(phase, 1); }}>
          <ArrowDown aria-hidden="true" className="h-4 w-4" /> Move down
        </button>
        <button type="button" className="flex w-full items-center gap-2 rounded px-3 py-2 text-left text-sm text-danger hover:bg-danger-bg disabled:opacity-50"
          aria-label={`Delete Phase ${phase.number}`} disabled={busy}
          onClick={() => { closeMenu(); void onRemove(phase); }}>
          <Trash2 aria-hidden="true" className="h-4 w-4" /> Delete Phase
        </button>
      </div>
    </details>;
}

function updateQuestion(draft: Draft, index: number, text: string): Draft {
  return {
    ...draft,
    questions: draft.questions.map((question, questionIndex) => questionIndex === index ? { ...question, text } : question),
  };
}

function removeQuestion(draft: Draft, index: number): Draft {
  return { ...draft, questions: draft.questions.filter((_, questionIndex) => questionIndex !== index) };
}

function moveQuestion(draft: Draft, index: number, offset: -1 | 1): Draft {
  const questions = [...draft.questions];
  [questions[index], questions[index + offset]] = [questions[index + offset], questions[index]];
  return { ...draft, questions };
}
