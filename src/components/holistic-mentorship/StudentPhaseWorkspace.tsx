"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Archive, ArrowLeft, BookOpen, CloudCheck, CloudOff, EyeOff, History, Lock, Pencil,
  RefreshCw, Save, Send, Sparkles, type LucideIcon,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useEffectEvent, useId, useMemo, useRef, useState } from "react";

import type { HolisticProfileRegeneration, HolisticStudentPhaseDetail } from "@/lib/holistic-student-phase";
import { PROGRAM_IDS } from "@/lib/constants";
import {
  HOLISTIC_PHASE_CLOSED_ERROR,
  HOLISTIC_PHASE_REPLACED_ERROR,
} from "@/lib/holistic-phase-messages";
import {
  groupHolisticChallengeCategories, HOLISTIC_CHALLENGE_CATEGORIES, HOLISTIC_CHALLENGE_CATEGORY_GROUPS,
  holisticChallengeCategoryGroupsMessage, placeHolisticChallengeCategories, toggleHolisticChallengeCategory,
  validateHolisticChallengeCategories, type HolisticChallengeCategoryCode, type HolisticChallengeCategoryGroup,
} from "@/lib/holistic-challenge-categories";
import { HOLISTIC_ANSWER_MAX_LENGTH } from "@/lib/holistic-answer-limit";
import { appendDictation } from "@/lib/holistic-dictation-text";
import { HOLISTIC_FOLLOW_UP_QUESTIONS, type HolisticFollowUpQuestionKey } from "@/lib/holistic-follow-up-questions";
import { holisticStudentPhaseHref, type HolisticStudentPhaseSource } from "@/lib/holistic-links";
import { Button } from "@/components/ui/Button";
import { Badge, type BadgeVariant } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { Modal } from "@/components/ui/Modal";
import GuidancePreview from "./GuidancePreview";
import { DictationMicButton, DictationSaveHint, DictationStatus } from "./DictationMicButton";
import {
  DICTATION_OFF, dictationBusy, dictationHoldsClip, positivePhaseId, useDictationRecorder,
  useSharedDictationAvailability,
  type DictationAvailability, type DictationRecorder, type SharedDictationAvailability,
} from "./useDictationRecorder";

type NotesEditorProps = {
  studentId: number;
  phaseId: number;
  phaseRevision: number;
  mappingId: number;
  notesRevision: number;
  schoolCode: string;
  academicYear: string;
  programId: number;
  editable: boolean;
  phaseClosed: boolean;
  phaseReplaced: boolean;
  isPhaseReplaced: () => boolean;
  replacedHref: string | null;
  showReplacedAlert: boolean;
  questions: Array<{ questionId: number; text: string }>;
  notes: null | {
    state: "draft" | "submitted";
    revision: number;
    authorName?: string | null;
    answers?: Array<{ questionId: number; answer: string }>;
    challengeCategories?: HolisticChallengeCategoryCode[];
  };
  timestampNotes: OpenSelectedPhase["notes"];
  onNotesSaved: (submitted: boolean) => void;
  /** A save was refused because the Phase closed; called once, before the page refreshes. */
  onClosedWhileWriting: () => void;
  /** A write was refused because the Phase was replaced (#614); freezes both sections without refreshing. */
  onReplacedWhileWriting: (currentPhaseId: number | null) => void;
  refresh: PhaseRefreshCoordinator;
  unacceptedTracker: ReplacedUnacceptedTracker;
  dictation: SharedDictationAvailability;
};
type NotesEditorStatus = "idle" | "saving" | "saved" | "failed";
// Answers and Challenge Categories autosave, hydrate and submit together.
type NotesValue = {
  answers: Record<number, string>;
  challengeCategories: HolisticChallengeCategoryCode[];
};
type CategoryGroup = (typeof HOLISTIC_CHALLENGE_CATEGORY_GROUPS)[number];
type OpenSelectedPhase = Extract<HolisticStudentPhaseDetail["selectedPhase"], { guidanceMarkdown: string }>;
type PhaseNavigationItem = HolisticStudentPhaseDetail["phases"][number];
type BrowserNavigation = EventTarget & {
  traverseTo: (key: string) => { committed: Promise<unknown> };
};
type BrowserNavigateEvent = Event & {
  navigationType: string;
  destination: { key: string };
};
type NotesSnapshot = Pick<NotesEditorProps, "notes" | "notesRevision">;
type NotesRouter = ReturnType<typeof useRouter>;
type BeforeNotesNavigation = () => boolean | Promise<boolean>;
type PhaseSection = "notes" | "follow_up";
type PhaseRefreshState = {
  busy: Record<PhaseSection, boolean>;
  owed: boolean;
  probeInFlight: boolean;
  generation: number;
};
type PhaseRefreshCoordinator = {
  setSectionBusy: (section: PhaseSection, busy: boolean) => void;
  resetSectionBusy: (section: PhaseSection) => void;
  isAnySectionBusy: () => boolean;
  requestRefresh: () => void;
  finishSectionAndRefresh: (caller: PhaseSection) => void;
};
type ReplacedUnacceptedTracker = {
  setSectionUnaccepted: (section: PhaseSection, unaccepted: boolean) => void;
  hasUnaccepted: () => boolean;
};
const NOTES_REFRESH_URLS = "holistic-notes-refresh-urls";
const SUBMIT_BLANK_ANSWER_ERROR = "Answer every Question before submitting";
const SAVE_BLANK_ANSWER_ERROR = "Answer every Question before saving";
const REPLACED_LEAVE_CONFIRM =
  "Leave this page? What you typed here was not saved and will be gone.";
const PROFILE_STATUS_POLL_MS = 2_000;

function anySectionBusy(busy: Record<PhaseSection, boolean>) {
  return busy.notes || busy.follow_up;
}

function flushOwedPhaseRefresh(state: PhaseRefreshState, isPhaseReplaced: () => boolean, router: NotesRouter) {
  if (!state.owed || anySectionBusy(state.busy)) return;
  state.owed = false;
  state.probeInFlight = false;
  state.generation += 1;
  if (!isPhaseReplaced()) router.refresh();
}

function applyProbeRefresh(
  state: PhaseRefreshState,
  phaseStillOpen: boolean,
  isPhaseReplaced: () => boolean,
  router: NotesRouter,
) {
  if (isPhaseReplaced()) {
    state.owed = false;
    return;
  }
  if (!phaseStillOpen || !state.owed) return;
  state.owed = false;
  router.refresh();
}

function finishPhaseRefreshProbe(
  state: PhaseRefreshState,
  probeGen: number,
  phaseStillOpen: boolean,
  isPhaseReplaced: () => boolean,
  router: NotesRouter,
) {
  if (state.generation !== probeGen) return;
  state.probeInFlight = false;
  applyProbeRefresh(state, phaseStillOpen, isPhaseReplaced, router);
}

function startPhaseRefreshProbe(
  state: PhaseRefreshState,
  phaseApiUrl: string,
  isPhaseReplaced: () => boolean,
  routerRef: React.RefObject<NotesRouter>,
) {
  if (state.probeInFlight) return;
  state.probeInFlight = true;
  const probeGen = state.generation;
  void fetch(phaseApiUrl, { cache: "no-store" })
    .then((response) => finishPhaseRefreshProbe(state, probeGen, response.status === 200, isPhaseReplaced, routerRef.current))
    .catch(() => finishPhaseRefreshProbe(state, probeGen, false, isPhaseReplaced, routerRef.current));
}

function requestPhaseRefresh(
  state: PhaseRefreshState,
  phaseApiUrl: string,
  isPhaseReplaced: () => boolean,
  routerRef: React.RefObject<NotesRouter>,
) {
  if (isPhaseReplaced()) {
    state.owed = false;
    state.probeInFlight = false;
    state.generation += 1;
    return;
  }
  if (anySectionBusy(state.busy)) {
    state.owed = true;
    startPhaseRefreshProbe(state, phaseApiUrl, isPhaseReplaced, routerRef);
    return;
  }
  state.owed = false;
  state.probeInFlight = false;
  state.generation += 1;
  routerRef.current.refresh();
}

// One coordinator decides when the page may call router.refresh() (#614).
// After an Admin replaces a Phase, a refresh redirects the Mentor away, so when
// either section holds unsaved text or an in-flight write we probe the Phase
// JSON route first: 200 refreshes immediately (ordinary use); 401/403/404 or
// failure keeps the refresh owed until both sections are clean, unless frozen.
function usePhaseRefreshCoordinator(
  isPhaseReplaced: () => boolean,
  phaseKey: string,
  phaseApiUrl: string,
  router: NotesRouter,
): PhaseRefreshCoordinator {
  const stateRef = useRef<PhaseRefreshState>({
    busy: { notes: false, follow_up: false },
    owed: false,
    probeInFlight: false,
    generation: 0,
  });
  const prevPhaseKeyRef = useRef(phaseKey);
  const routerRef = useRef(router);

  useEffect(() => {
    routerRef.current = router;
  });

  useEffect(() => {
    if (prevPhaseKeyRef.current === phaseKey) return;
    prevPhaseKeyRef.current = phaseKey;
    stateRef.current.owed = false;
    stateRef.current.probeInFlight = false;
    stateRef.current.generation += 1;
  }, [phaseKey]);

  useEffect(() => {
    const state = stateRef.current;
    return () => {
      state.probeInFlight = false;
      state.generation += 1;
    };
  }, []);

  const setSectionBusy = useCallback((section: PhaseSection, busy: boolean) => {
    stateRef.current.busy[section] = busy;
    if (!busy) flushOwedPhaseRefresh(stateRef.current, isPhaseReplaced, routerRef.current);
  }, [isPhaseReplaced]);

  const resetSectionBusy = useCallback((section: PhaseSection) => {
    stateRef.current.busy[section] = false;
  }, []);

  const isAnySectionBusy = useCallback(() => anySectionBusy(stateRef.current.busy), []);

  const requestRefresh = useCallback(() => {
    requestPhaseRefresh(stateRef.current, phaseApiUrl, isPhaseReplaced, routerRef);
  }, [isPhaseReplaced, phaseApiUrl]);

  const finishSectionAndRefresh = useCallback((caller: PhaseSection) => {
    stateRef.current.busy[caller] = false;
    requestPhaseRefresh(stateRef.current, phaseApiUrl, isPhaseReplaced, routerRef);
  }, [isPhaseReplaced, phaseApiUrl]);

  return useMemo(() => ({
    setSectionBusy, resetSectionBusy, isAnySectionBusy, requestRefresh, finishSectionAndRefresh,
  }), [setSectionBusy, resetSectionBusy, isAnySectionBusy, requestRefresh, finishSectionAndRefresh]);
}

function useReplacedUnacceptedTracker(phaseKey: string): ReplacedUnacceptedTracker {
  const unacceptedRef = useRef<Record<PhaseSection, boolean>>({ notes: false, follow_up: false });
  const prevPhaseKeyRef = useRef(phaseKey);

  useEffect(() => {
    if (prevPhaseKeyRef.current === phaseKey) return;
    prevPhaseKeyRef.current = phaseKey;
    unacceptedRef.current = { notes: false, follow_up: false };
  }, [phaseKey]);

  const setSectionUnaccepted = useCallback((section: PhaseSection, unaccepted: boolean) => {
    unacceptedRef.current[section] = unaccepted;
  }, []);

  const hasUnaccepted = useCallback(() => anySectionBusy(unacceptedRef.current), []);

  return useMemo(() => ({ setSectionUnaccepted, hasUnaccepted }), [setSectionUnaccepted, hasUnaccepted]);
}

function useSyncSectionBusy(refresh: PhaseRefreshCoordinator, section: PhaseSection, busy: boolean) {
  useEffect(() => {
    refresh.setSectionBusy(section, busy);
  }, [busy, refresh, section]);
  useEffect(() => () => refresh.resetSectionBusy(section), [refresh, section]);
}

function useSyncSectionUnaccepted(
  tracker: ReplacedUnacceptedTracker,
  section: PhaseSection,
  unaccepted: boolean,
) {
  useEffect(() => {
    tracker.setSectionUnaccepted(section, unaccepted);
  }, [section, tracker, unaccepted]);
  useEffect(() => () => tracker.setSectionUnaccepted(section, false), [section, tracker]);
}

function browserNavigation() {
  return (window as typeof window & { navigation?: BrowserNavigation }).navigation ?? null;
}

function notesRefreshUrls() {
  try {
    const value = JSON.parse(window.sessionStorage.getItem(NOTES_REFRESH_URLS) ?? "[]");
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function markCurrentNotesForRefresh() {
  try {
    const urls = new Set(notesRefreshUrls());
    urls.add(window.location.href);
    window.sessionStorage.setItem(NOTES_REFRESH_URLS, JSON.stringify([...urls]));
  } catch {
    // The navigation guard still protects the write when session storage is unavailable.
  }
}

function notesRefreshPending() {
  return notesRefreshUrls().includes(window.location.href);
}

function clearCurrentNotesRefresh() {
  try {
    const urls = notesRefreshUrls().filter((url) => url !== window.location.href);
    if (urls.length) window.sessionStorage.setItem(NOTES_REFRESH_URLS, JSON.stringify(urls));
    else window.sessionStorage.removeItem(NOTES_REFRESH_URLS);
  } catch {
    // Nothing else needs cleanup when session storage is unavailable.
  }
}


function initialEditorState(props: NotesEditorProps) {
  if (!props.notes) {
    return { notesState: "draft" as const, status: "idle" as const, revision: props.notesRevision };
  }
  return {
    notesState: props.notes.state,
    status: props.notes.state === "draft" ? "saved" as const : "idle" as const,
    revision: props.notes.revision,
  };
}

function canAutosaveNotes(editable: boolean, notesState: "draft" | "submitted") {
  return editable && notesState === "draft";
}

function canEditSubmittedNotes(editable: boolean, notesState: "draft" | "submitted") {
  return editable && notesState === "submitted";
}

function enabledUnlessDisabled(enabled: boolean, disabled: boolean) {
  return enabled && !disabled;
}

function initialNotesRevision(props: NotesEditorProps) {
  return props.notes ? props.notes.revision : props.notesRevision;
}

function hasLocalNotesWork(valueChanged: boolean, status: NotesEditorStatus) {
  return valueChanged || ["saving", "failed"].includes(status);
}

function needsDraftNavigationGuard({ finalWriting, canAutosave, valueChanged, status }: {
  finalWriting: boolean;
  canAutosave: boolean;
  valueChanged: boolean;
  status: NotesEditorStatus;
}) {
  if (finalWriting) return true;
  if (!canAutosave) return false;
  return hasLocalNotesWork(valueChanged, status);
}

// A frozen form keeps nothing that can still be saved, so leaving is never held,
// even while a Submit's draft save it froze under is still in flight.
function notesGuardNeeded(closedWhileWriting: boolean, submittedEditDirty: boolean, draftNeedsGuard: boolean) {
  return !closedWhileWriting && (submittedEditDirty || draftNeedsGuard);
}

function shouldShowNotesInputs(canAutosave: boolean, editingSubmitted: boolean) {
  return canAutosave || editingSubmitted;
}

function hasBlankAnswer(questions: NotesEditorProps["questions"], answers: Record<number, string>) {
  return questions.some(({ questionId }) => !answers[questionId]?.trim());
}

function firstBlankQuestion(questions: NotesEditorProps["questions"], answers: Record<number, string>) {
  return questions.find(({ questionId }) => !answers[questionId]?.trim())?.questionId ?? null;
}

// Submit / Edit notes need both groups; names the groups still empty.
function missingCategoryGroups(codes: HolisticChallengeCategoryCode[]): HolisticChallengeCategoryGroup[] {
  const result = validateHolisticChallengeCategories(codes, { final: true });
  return result.ok ? [] : result.emptyGroups ?? [];
}

function selectedOpenPhase(detail: HolisticStudentPhaseDetail): OpenSelectedPhase | null {
  const selected = detail.selectedPhase;
  if ("locked" in selected && !selected.locked && "guidanceMarkdown" in selected) return selected;
  return null;
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" }).format(new Date(value));
}

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(new Date(value));
}

class NotesRequestError extends Error {
  constructor(message: string, readonly status: number, readonly currentPhaseId: number | null = null) {
    super(message);
  }
}

function notesApiUrl(props: DictationRouteScope) {
  return `/api/holistic-mentorship/students/${props.studentId}/phases/${props.phaseId}?${new URLSearchParams({
    school_code: props.schoolCode,
    academic_year: props.academicYear,
    program_id: String(props.programId),
  })}`;
}

type DictationRouteScope = Pick<NotesEditorProps, "studentId" | "phaseId" | "schoolCode" | "academicYear" | "programId">;

const DICTATION_TOO_LONG = "Not added: the answer would go over 10,000 characters.";

// Saving waits for a clip still recording or transcribing, so its words are
// not lost. While it waits, the save button is described by this hint id.
function dictationSaveHintId(recorder: DictationRecorder, id: string) {
  return dictationBusy(recorder.state) ? id : undefined;
}

// A save drops a failed clip still waiting for Retry, so its one confirm says
// so; the clip is dropped only after the Mentor agrees.
function finalWriteQuestion(action: string, recorder: DictationRecorder) {
  return dictationHoldsClip(recorder.state)
    ? `A recording hasn't been transcribed. ${action} without it?`
    : `${action}?`;
}

// The recorder the answer boxes offer, or none when Dictation is off or stopped
// because the Phase closed.
function enabledDictation(availability: DictationAvailability, recorder: DictationRecorder, stopped: boolean) {
  return availability.enabled && !stopped ? recorder : null;
}

function dictationApiUrl(props: DictationRouteScope) {
  return `/api/holistic-mentorship/students/${props.studentId}/phases/${props.phaseId}/dictation?${
    new URLSearchParams({
      school_code: props.schoolCode,
      academic_year: props.academicYear,
      program_id: String(props.programId),
    })}`;
}

function useNotesMutation(props: NotesEditorProps, revisionRef: React.MutableRefObject<number>) {
  const apiUrl = notesApiUrl(props);
  return useCallback(async (
    action: "draft" | "submit" | "edit",
    value: NotesValue,
    confirmed = false
  ) => {
    const response = await fetch(apiUrl, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action,
        expected_revision: revisionRef.current,
        expected_mapping_id: props.mappingId,
        expected_phase_revision: props.phaseRevision,
        confirmed,
        answers: props.questions.map(({ questionId }) => ({
          question_id: questionId,
          answer: value.answers[questionId] ?? "",
        })),
        challenge_categories: value.challengeCategories,
      }),
    });
    const result = await response.json().catch(() => ({})) as {
      revision?: number;
      error?: string;
      currentPhaseId?: number | null;
    };
    if (!response.ok) {
      throw new NotesRequestError(
        result.error || "Could not save Notes",
        response.status,
        positivePhaseId(result.currentPhaseId),
      );
    }
    revisionRef.current = result.revision ?? revisionRef.current;
  }, [apiUrl, props.mappingId, props.phaseRevision, props.questions, revisionRef]);
}

function snapshotValue(questions: NotesEditorProps["questions"], snapshot: Pick<NotesSnapshot, "notes">): NotesValue {
  return {
    answers: Object.fromEntries(questions.map(({ questionId }) => [
      questionId,
      snapshot.notes?.answers?.find((answer) => answer.questionId === questionId)?.answer ?? "",
    ])),
    challengeCategories: snapshot.notes?.challengeCategories ?? [],
  };
}

function snapshotEditorState(snapshot: NotesSnapshot) {
  if (!snapshot.notes) return { notesState: "draft" as const, status: "idle" as const };
  return {
    notesState: snapshot.notes.state,
    status: snapshot.notes.state === "draft" ? "saved" as const : "idle" as const,
  };
}

function shouldHydrateNotes({ serverRevision, acceptedRevision, authoritative, busy }: {
  serverRevision: number;
  acceptedRevision: number;
  authoritative: boolean;
  busy: boolean;
}) {
  if (serverRevision < acceptedRevision) return false;
  if (!authoritative && serverRevision === acceptedRevision) return null;
  return !busy;
}

function clickedNavigationAnchor(event: MouseEvent) {
  const modified = [event.metaKey, event.ctrlKey, event.shiftKey, event.altKey].some(Boolean);
  if (event.defaultPrevented || event.button !== 0 || modified) return null;
  const anchor = (event.target as Element | null)?.closest<HTMLAnchorElement>("a") ?? null;
  if (!anchor || anchor.target === "_blank" || anchor.hasAttribute("download")) return null;
  return anchor;
}

function followNavigationAnchor(anchor: HTMLAnchorElement, router: NotesRouter) {
  const target = new URL(anchor.href, window.location.href);
  if (target.origin === window.location.origin && !target.pathname.startsWith("/api/")) {
    router.push(`${target.pathname}${target.search}${target.hash}`);
    return;
  }
  window.location.assign(target.href);
}

const alwaysGuard = () => true;

function guardedNavigationAnchor(event: MouseEvent, shouldGuard: () => boolean) {
  return shouldGuard() ? clickedNavigationAnchor(event) : null;
}

function useBeforeUnloadWarning(active: boolean, shouldWarn: () => boolean = alwaysGuard) {
  const shouldWarnRef = useRef(shouldWarn);
  useEffect(() => { shouldWarnRef.current = shouldWarn; });
  useEffect(() => {
    if (!active) return;
    const handleUnload = (event: BeforeUnloadEvent) => {
      if (!shouldWarnRef.current()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleUnload);
    return () => window.removeEventListener("beforeunload", handleUnload);
  }, [active]);
}

function useNotesNavigationGuard({
  beforeNavigation, guardNeeded, shouldGuard = alwaysGuard, draftEditor, router,
}: {
  beforeNavigation: BeforeNotesNavigation;
  guardNeeded: boolean;
  shouldGuard?: () => boolean;
  draftEditor: boolean;
  router: NotesRouter;
}) {
  const historyGuardInFlight = useRef(false);
  const replayingHistory = useRef(false);
  const guardNeededRef = useRef(guardNeeded);
  const shouldGuardRef = useRef(shouldGuard);
  const beforeNavigationRef = useRef(beforeNavigation);
  const draftEditorRef = useRef(draftEditor);

  useEffect(() => {
    guardNeededRef.current = guardNeeded;
    shouldGuardRef.current = shouldGuard;
    beforeNavigationRef.current = beforeNavigation;
    draftEditorRef.current = draftEditor;
  }, [beforeNavigation, draftEditor, guardNeeded, shouldGuard]);

  useEffect(() => {
    const navigation = browserNavigation();
    if (!navigation) return;
    const handleHistoryNavigation = (rawEvent: Event) => {
      const event = rawEvent as BrowserNavigateEvent;
      const cannotGuard = [replayingHistory.current, !guardNeededRef.current, !shouldGuardRef.current(),
        !event.cancelable, !event.destination.key].some(Boolean);
      if (event.navigationType !== "traverse" || cannotGuard) return;
      event.preventDefault();
      if (historyGuardInFlight.current) return;
      historyGuardInFlight.current = true;
      const finishGuard = (allowed: boolean) => {
        if (!allowed) {
          historyGuardInFlight.current = false;
          return;
        }
        if (draftEditorRef.current) markCurrentNotesForRefresh();
        replayingHistory.current = true;
        window.setTimeout(() => {
          try {
            void navigation.traverseTo(event.destination.key).committed.then(() => {
              router.refresh();
            }).catch(() => undefined).finally(() => {
              replayingHistory.current = false;
              historyGuardInFlight.current = false;
            });
          } catch {
            replayingHistory.current = false;
            historyGuardInFlight.current = false;
          }
        }, 0);
      };
      const decision = beforeNavigationRef.current();
      if (typeof decision === "boolean") finishGuard(decision);
      else void decision.then(finishGuard).catch(() => finishGuard(false));
    };
    navigation.addEventListener("navigate", handleHistoryNavigation);
    return () => navigation.removeEventListener("navigate", handleHistoryNavigation);
  }, [router]);

  useEffect(() => {
    if (!guardNeeded) return;
    const handleClick = (event: MouseEvent) => {
      const anchor = guardedNavigationAnchor(event, shouldGuardRef.current);
      if (!anchor) return;
      event.preventDefault();
      event.stopPropagation();
      void Promise.resolve(beforeNavigation()).then((allowed) => {
        if (!allowed) return;
        if (draftEditorRef.current) markCurrentNotesForRefresh();
        followNavigationAnchor(anchor, router);
      });
    };
    document.addEventListener("click", handleClick, true);
    return () => {
      document.removeEventListener("click", handleClick, true);
    };
  }, [beforeNavigation, guardNeeded, router]);

  useBeforeUnloadWarning(guardNeeded, shouldGuard);
}

// Single page-level leave guard while frozen as replaced (#614): prompts once
// on any in-app navigation (tabs, back link, notice link, browser Back) and
// warns on tab close/reload whenever either section holds unaccepted text.
function useReplacedLeaveGuard(replaced: boolean, hasUnaccepted: () => boolean, router: NotesRouter) {
  const confirmLeave = useCallback(() => window.confirm(REPLACED_LEAVE_CONFIRM), []);
  useNotesNavigationGuard({
    beforeNavigation: confirmLeave,
    guardNeeded: replaced,
    shouldGuard: hasUnaccepted,
    draftEditor: false,
    router,
  });
}

type NotesRefusalKind =
  | { kind: "closed" }
  | { kind: "replaced"; currentPhaseId: number | null }
  | null;

function classifyNotesRefusal(caught: unknown): NotesRefusalKind {
  if (!(caught instanceof NotesRequestError) || caught.status !== 422) return null;
  if (caught.message === HOLISTIC_PHASE_CLOSED_ERROR) return { kind: "closed" };
  if (caught.message === HOLISTIC_PHASE_REPLACED_ERROR) {
    return { kind: "replaced", currentPhaseId: caught.currentPhaseId };
  }
  return null;
}

function useNotesFreezeLatch(
  props: Pick<NotesEditorProps, "phaseReplaced" | "isPhaseReplaced" | "onReplacedWhileWriting">,
) {
  // Latched when the server refuses a save because the Phase closed (#536) or
  // was replaced (#614) after this form was loaded. It is set where the save
  // fails, not read back from the error text, which the next keystroke clears.
  const [closedWhileWriting, setClosedWhileWriting] = useState(false);
  const [replacedWhileWriting, setReplacedWhileWriting] = useState(false);
  // The same latch, readable at once by callbacks still in flight (a draft save,
  // Submit's flush, a clip's words) before React renders the frozen form.
  const frozenRef = useRef(false);
  useEffect(() => {
    if (props.phaseReplaced) frozenRef.current = true;
  }, [props.phaseReplaced]);
  const { onReplacedWhileWriting, isPhaseReplaced } = props;
  const freeze = useCallback(() => {
    // A late "closed" reply after the Phase is already frozen as replaced must not refresh (#614).
    if (isPhaseReplaced()) return;
    frozenRef.current = true;
    setClosedWhileWriting(true);
  }, [isPhaseReplaced]);
  const freezeReplaced = useCallback((currentPhaseId: number | null) => {
    frozenRef.current = true;
    setReplacedWhileWriting(true);
    onReplacedWhileWriting(currentPhaseId);
  }, [onReplacedWhileWriting]);
  return { closedWhileWriting, replacedWhileWriting, frozenRef, freeze, freezeReplaced };
}

function useNotesEditorState(props: NotesEditorProps) {
  const initialValue = snapshotValue(props.questions, props);
  const initialEditor = initialEditorState(props);
  const [value, setValue] = useState<NotesValue>(initialValue);
  const [savedValue, setSavedValue] = useState<NotesValue>(initialValue);
  const [notesState, setNotesState] = useState(initialEditor.notesState);
  const [editingSubmitted, setEditingSubmitted] = useState(false);
  const [status, setStatus] = useState<NotesEditorStatus>(initialEditor.status);
  const [error, setError] = useState("");
  const [validationError, setValidationError] = useState("");
  const [missingCategories, setMissingCategories] = useState<HolisticChallengeCategoryGroup[]>([]);
  const [success, setSuccess] = useState("");
  const [conflict, setConflict] = useState(false);
  const [finalWriting, setFinalWriting] = useState(false);
  const { closedWhileWriting, replacedWhileWriting, frozenRef, freeze, freezeReplaced } = useNotesFreezeLatch(props);
  const failSave = useCallback((caught: unknown, fallback: string) => {
    const requestError = caught instanceof NotesRequestError ? caught : null;
    setStatus("failed");
    setError(requestError?.message ?? fallback);
    setConflict(requestError?.status === 409);
    const refusal = classifyNotesRefusal(caught);
    if (refusal?.kind === "closed") freeze();
    else if (refusal?.kind === "replaced") freezeReplaced(refusal.currentPhaseId);
  }, [freeze, freezeReplaced]);

  return {
    // markClosedWhileWriting / markReplacedWhileWriting: Dictation was refused
    // because the Phase closed or was replaced. Nothing failed to save, but the
    // form freezes exactly as after a refused save.
    initialValue, closedWhileWriting, replacedWhileWriting, frozenRef, failSave,
    markClosedWhileWriting: freeze, markReplacedWhileWriting: freezeReplaced,
    initialRevision: initialEditor.revision,
    value, setValue, savedValue, setSavedValue, notesState, setNotesState,
    editingSubmitted, setEditingSubmitted, status, setStatus, error, setError,
    validationError, setValidationError, missingCategories, setMissingCategories,
    success, setSuccess, conflict, setConflict, finalWriting, setFinalWriting,
  };
}

type NotesEditorState = ReturnType<typeof useNotesEditorState>;

function useNotesEditorRefs(
  props: NotesEditorProps,
  state: Pick<NotesEditorState, "initialValue" | "initialRevision">
) {
  const savedRef = useRef(JSON.stringify(state.initialValue));
  const queuedRef = useRef<NotesValue | null>(null);
  const inFlightRef = useRef<Promise<boolean> | null>(null);
  const autosaveTimerRef = useRef<number | null>(null);
  const textareasRef = useRef<Record<number, HTMLTextAreaElement | null>>({});
  const categoryFieldsetsRef = useRef<Partial<Record<HolisticChallengeCategoryGroup, HTMLFieldSetElement | null>>>({});
  const hydratedServerRevisionRef = useRef(initialNotesRevision(props));
  const mutationRevisionRef = useRef(state.initialRevision);
  const setTextarea = useCallback((questionId: number, element: HTMLTextAreaElement | null) => {
    textareasRef.current[questionId] = element;
  }, []);
  const setCategoryFieldset = useCallback(
    (group: HolisticChallengeCategoryGroup, element: HTMLFieldSetElement | null) => {
      categoryFieldsetsRef.current[group] = element;
    },
    [],
  );
  return {
    savedRef, queuedRef, inFlightRef, autosaveTimerRef, textareasRef, categoryFieldsetsRef,
    hydratedServerRevisionRef, mutationRevisionRef, setTextarea, setCategoryFieldset,
  };
}

type NotesEditorRefs = ReturnType<typeof useNotesEditorRefs>;

function isHydrationReloadBlocked({
  replaced, localDirty, finalWriting, refs, refresh,
}: {
  replaced: boolean;
  localDirty: boolean;
  finalWriting: boolean;
  refs: Pick<NotesEditorRefs, "inFlightRef" | "queuedRef">;
  refresh: PhaseRefreshCoordinator;
}) {
  return [
    replaced,
    localDirty,
    finalWriting,
    refs.inFlightRef.current !== null,
    refs.queuedRef.current !== null,
    refresh.isAnySectionBusy(),
  ].some(Boolean);
}

function useNotesHydration({ props, apiUrl, state, refs, localDirty }: {
  props: NotesEditorProps;
  apiUrl: string;
  state: NotesEditorState;
  refs: NotesEditorRefs;
  localDirty: boolean;
}) {
  const {
    setValue, setSavedValue, setNotesState, setStatus, setEditingSubmitted,
    setError, setValidationError, setMissingCategories, setConflict, finalWriting, notesState, status,
    replacedWhileWriting,
  } = state;
  const {
    hydratedServerRevisionRef, mutationRevisionRef, savedRef, queuedRef,
  } = refs;
  // Block hydration only when replaced (#614); leave the closed-while-writing path unchanged.
  const replaced = replacedWhileWriting || props.phaseReplaced;
  const hydrateServerNotes = useEffectEvent((snapshot: NotesSnapshot, authoritative = false) => {
    const serverRevision = snapshot.notes?.revision ?? snapshot.notesRevision;
    const acceptedRevision = Math.max(hydratedServerRevisionRef.current, mutationRevisionRef.current);
    const decision = shouldHydrateNotes({
      serverRevision,
      acceptedRevision,
      authoritative,
      busy: localDirty || finalWriting || replaced || props.isPhaseReplaced(),
    });
    if (decision !== true) return decision === null;
    const nextValue = snapshotValue(props.questions, snapshot);
    const nextEditor = snapshotEditorState(snapshot);
    hydratedServerRevisionRef.current = serverRevision;
    mutationRevisionRef.current = serverRevision;
    savedRef.current = JSON.stringify(nextValue);
    queuedRef.current = null;
    setValue(nextValue);
    setSavedValue(nextValue);
    setNotesState(nextEditor.notesState);
    setStatus(nextEditor.status);
    setEditingSubmitted(false);
    setError("");
    setValidationError("");
    setMissingCategories([]);
    setConflict(false);
    return true;
  });

  useEffect(() => {
    hydrateServerNotes({ notes: props.notes, notesRevision: props.notesRevision });
  }, [finalWriting, localDirty, props.notes, props.notesRevision]);

  const checkPhaseReplaced = useEffectEvent(props.isPhaseReplaced);
  const reloadBlocked = useEffectEvent(() => isHydrationReloadBlocked({
    replaced: props.isPhaseReplaced(), localDirty, finalWriting, refs, refresh: props.refresh,
  }));
  useEffect(() => {
    if (!notesRefreshPending()) return;
    const controller = new AbortController();
    void fetch(apiUrl, { cache: "no-store", signal: controller.signal })
      .then((response) => {
        if (checkPhaseReplaced()) return null;
        if (response.ok) return response.json();
        if ([401, 403, 404].includes(response.status) && !reloadBlocked()) {
          clearCurrentNotesRefresh();
          window.location.reload();
        }
        return null;
      })
      .then((detail: HolisticStudentPhaseDetail | null) => {
        if (!detail || controller.signal.aborted || checkPhaseReplaced()) return;
        const selected = selectedOpenPhase(detail);
        if (!selected || selected.phaseId !== props.phaseId) return;
        if (hydrateServerNotes({ notes: selected.notes, notesRevision: selected.notesRevision }, true)) {
          if (selected.notes?.state === "draft") markCurrentNotesForRefresh();
          else clearCurrentNotesRefresh();
        }
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [apiUrl, props.phaseId]);

  useEffect(() => {
    if (notesState === "draft" && status === "saved") markCurrentNotesForRefresh();
    if (notesState === "submitted") clearCurrentNotesRefresh();
  }, [notesState, status]);
}

function useNotesDraftAutosave({ state, refs, mutate, canAutosave, autosaveEnabled, isPhaseReplaced }: {
  state: NotesEditorState;
  refs: NotesEditorRefs;
  mutate: ReturnType<typeof useNotesMutation>;
  canAutosave: boolean;
  autosaveEnabled: boolean;
  isPhaseReplaced: () => boolean;
}) {
  const { value: notesValue, status, setStatus, setError, setConflict, setSavedValue, failSave, frozenRef } = state;
  const { queuedRef, inFlightRef, autosaveTimerRef, savedRef } = refs;
  const pump = useCallback(() => {
    if (inFlightRef.current) return inFlightRef.current;
    const work = (async () => {
      while (queuedRef.current) {
        // Frozen while a save was in flight: what was queued behind it is never sent.
        if (frozenRef.current || isPhaseReplaced()) {
          queuedRef.current = null;
          return false;
        }
        const value = queuedRef.current;
        queuedRef.current = null;
        setStatus("saving");
        setError("");
        setConflict(false);
        try {
          await mutate("draft", value);
          if (!isPhaseReplaced()) markCurrentNotesForRefresh();
          savedRef.current = JSON.stringify(value);
          setSavedValue(value);
        } catch (caught) {
          failSave(caught, "Could not save Notes");
          return false;
        }
      }
      setStatus("saved");
      return true;
    })().finally(() => { inFlightRef.current = null; });
    inFlightRef.current = work;
    return work;
  }, [failSave, frozenRef, inFlightRef, isPhaseReplaced, mutate, queuedRef, savedRef, setConflict, setError,
    setSavedValue, setStatus]);

  const cancelAutosaveTimer = useCallback(() => {
    if (autosaveTimerRef.current === null) return;
    window.clearTimeout(autosaveTimerRef.current);
    autosaveTimerRef.current = null;
  }, [autosaveTimerRef]);

  const flushDraft = useCallback(async () => {
    cancelAutosaveTimer();
    if (!canAutosave) return true;
    if (JSON.stringify(notesValue) !== savedRef.current || status === "failed") queuedRef.current = notesValue;
    while (queuedRef.current || inFlightRef.current) {
      if (!(await pump())) return false;
    }
    return true;
  }, [notesValue, canAutosave, cancelAutosaveTimer, inFlightRef, pump, queuedRef, savedRef, status]);

  useEffect(() => {
    if (!autosaveEnabled || JSON.stringify(notesValue) === savedRef.current) return;
    autosaveTimerRef.current = window.setTimeout(() => {
      autosaveTimerRef.current = null;
      queuedRef.current = notesValue;
      void pump();
    }, 750);
    return cancelAutosaveTimer;
  }, [notesValue, autosaveEnabled, autosaveTimerRef, cancelAutosaveTimer, pump, queuedRef, savedRef]);

  return flushDraft;
}

// The Post-Session Notes recorder. The words land at the end of the box's
// value as it is when they arrive, through the same handler typing uses, so
// autosave and saving are unchanged.
function useNotesDictation(
  props: NotesEditorProps,
  answers: NotesValue["answers"],
  updateAnswer: (questionId: number, answer: string) => void,
  phase: {
    stopped: boolean;
    frozenRef: React.RefObject<boolean>;
    isPhaseReplaced: () => boolean;
    onPhaseClosed: () => void;
    onPhaseReplaced: (currentPhaseId: number | null) => void;
  }
) {
  const applyDictation = (target: string, text: string) => {
    // Words that arrive once the form is frozen (even before it re-renders) or the
    // page shows the Phase closed are dropped, like every late word after discard().
    if (phase.stopped || phase.frozenRef.current || phase.isPhaseReplaced()) return null;
    const questionId = Number(target);
    const appended = appendDictation(answers[questionId] ?? "", text);
    if (!appended.ok) return DICTATION_TOO_LONG;
    updateAnswer(questionId, appended.value);
    return null;
  };
  const recorder = useDictationRecorder({
    url: dictationApiUrl(props),
    kind: "post_session",
    remainingSeconds: props.dictation.remainingSeconds,
    onRemainingSeconds: props.dictation.onRemainingSeconds,
    busyKind: props.dictation.busyKind,
    onBusy: props.dictation.onBusy,
    onText: applyDictation,
    onPhaseClosed: phase.onPhaseClosed,
    onPhaseReplaced: phase.onPhaseReplaced,
  });
  useDictationDroppedWhenClosed(phase.stopped, recorder);
  return recorder;
}

// A form frozen because its Phase closed (#536) has ended, as if the Mentor had
// left it (#500): a recording stops and releases the mic without uploading, a
// failed clip is dropped, and words of a clip still in flight are ignored (the
// server refuses a Closed Phase's clips anyway), so the read-only text is what
// was on screen when the form froze.
function useDictationDroppedWhenClosed(closed: boolean, recorder: DictationRecorder) {
  const { discard } = recorder;
  useEffect(() => {
    if (closed) discard();
  }, [closed, discard]);
}

function hasUnacceptedNotes({ closedWhileWriting, replacedLocally, phaseReplaced, editingSubmitted, notesState }: {
  closedWhileWriting: boolean;
  replacedLocally: boolean;
  phaseReplaced: boolean;
  editingSubmitted: boolean;
  notesState: "draft" | "submitted";
}) {
  if (closedWhileWriting || replacedLocally) return true;
  return phaseReplaced && (editingSubmitted || notesState === "draft");
}

// Only prompt on leave after a replaced freeze when what is on screen differs
// from what the server last accepted (#614); a saved draft with no new typing
// (or a refused dictation clip alone) has no unaccepted text to lose.
function hasReplacedUnacceptedNotes({
  replaced, closedWhileWriting, unacceptedNotes, valueChanged,
}: {
  replaced: boolean;
  closedWhileWriting: boolean;
  unacceptedNotes: boolean;
  valueChanged: boolean;
}) {
  return [replaced, !closedWhileWriting, unacceptedNotes, valueChanged].every(Boolean);
}

function isNotesSectionBusy(
  valueChanged: boolean,
  state: Pick<NotesEditorState, "finalWriting" | "status">,
  dictation: DictationRecorder,
) {
  return [
    valueChanged,
    state.finalWriting,
    hasLocalNotesWork(false, state.status),
    dictationHoldsClip(dictation.state),
  ].some(Boolean);
}

function useNotesFinalWrites({ props, state, refs, mutate, flushDraft, dictation }: {
  props: NotesEditorProps;
  state: NotesEditorState;
  refs: NotesEditorRefs;
  mutate: ReturnType<typeof useNotesMutation>;
  flushDraft: () => Promise<boolean>;
  dictation: DictationRecorder;
}) {
  const {
    value, setSavedValue, setNotesState, setEditingSubmitted, setStatus,
    setValidationError, setMissingCategories, setSuccess, setFinalWriting, failSave,
  } = state;
  const { savedRef, textareasRef, categoryFieldsetsRef } = refs;

  const focusFirstBlank = () => {
    const questionId = firstBlankQuestion(props.questions, value.answers);
    if (questionId !== null) textareasRef.current[questionId]?.focus();
  };
  // Answers first, then Challenge Categories: the same order as the server.
  const validateFinalWrite = (blankAnswerError: string) => {
    if (hasBlankAnswer(props.questions, value.answers)) {
      setValidationError(blankAnswerError);
      focusFirstBlank();
      return false;
    }
    setValidationError("");
    const missing = missingCategoryGroups(value.challengeCategories);
    setMissingCategories(missing);
    if (missing.length === 0) return true;
    categoryFieldsetsRef.current[missing[0]]?.querySelector("input")?.focus();
    return false;
  };
  const runFinalWrite = async (
    action: "submit" | "edit",
    onSuccess: () => void,
    fallbackError: string,
  ) => {
    dictation.discard();
    setStatus("saving");
    setSuccess("");
    props.refresh.setSectionBusy("notes", true);
    try {
      await mutate(action, value, true);
      savedRef.current = JSON.stringify(value);
      setSavedValue(value);
      onSuccess();
      setStatus("saved");
      props.refresh.finishSectionAndRefresh("notes");
    } catch (caught) {
      failSave(caught, fallbackError);
    } finally {
      setFinalWriting(false);
    }
  };
  const submit = async () => {
    if (!validateFinalWrite(SUBMIT_BLANK_ANSWER_ERROR)) return;
    setFinalWriting(true);
    // Re-checked after the flush: the form may have frozen while it waited.
    if (!(await flushDraft()) || state.frozenRef.current || props.isPhaseReplaced()
      || !window.confirm(finalWriteQuestion("Submit these Post-Session Notes", dictation))) {
      setFinalWriting(false);
      return;
    }
    await runFinalWrite("submit", () => {
      setNotesState("submitted");
      setSuccess("Notes submitted. Phase completed.");
      props.onNotesSaved(true);
    }, "Could not submit Notes");
  };
  const saveCorrection = async () => {
    if (!validateFinalWrite(SAVE_BLANK_ANSWER_ERROR)) return;
    setFinalWriting(true);
    if (!window.confirm(finalWriteQuestion("Save changes to submitted Notes", dictation))) {
      setFinalWriting(false);
      return;
    }
    await runFinalWrite("edit", () => {
      setEditingSubmitted(false);
      setSuccess("Submitted Notes updated.");
      props.onNotesSaved(false);
    }, "Could not save Notes");
  };
  return { submit, saveCorrection };
}

function useNotesEditorGuard({
  props, state, router, valueChanged, canAutosave, editable, editing, closedWhileWriting, replaced,
  frozenWhileWriting, flushDraft,
}: {
  props: NotesEditorProps;
  state: NotesEditorState;
  router: NotesRouter;
  valueChanged: boolean;
  canAutosave: boolean;
  editable: boolean;
  editing: boolean;
  closedWhileWriting: boolean;
  replaced: boolean;
  frozenWhileWriting: boolean;
  flushDraft: () => Promise<boolean>;
}) {
  const {
    setValue, savedValue, notesState, editingSubmitted, setEditingSubmitted,
    status, setStatus, setError, setValidationError, setMissingCategories, setSuccess, setConflict, finalWriting,
  } = state;
  const submittedEditDirty = editing && valueChanged;
  const draftNeedsGuard = needsDraftNavigationGuard({ finalWriting, canAutosave, valueChanged, status });
  const unacceptedNotes = hasUnacceptedNotes({
    closedWhileWriting, replacedLocally: state.replacedWhileWriting,
    phaseReplaced: props.phaseReplaced, editingSubmitted, notesState,
  });
  const replacedUnaccepted = hasReplacedUnacceptedNotes({
    replaced, closedWhileWriting, unacceptedNotes, valueChanged,
  });
  useSyncSectionUnaccepted(props.unacceptedTracker, "notes", replacedUnaccepted);
  const discardSubmittedChanges = useCallback(() => {
    if (!window.confirm("Discard unsaved Notes changes?")) return false;
    setValue(savedValue);
    setEditingSubmitted(false);
    setStatus("idle");
    setError("");
    setValidationError("");
    setMissingCategories([]);
    setSuccess("");
    setConflict(false);
    return true;
  }, [savedValue, setValue, setConflict, setEditingSubmitted, setError, setMissingCategories, setStatus,
    setSuccess, setValidationError]);
  const beforeNavigation = useCallback((): boolean | Promise<boolean> => {
    if (frozenWhileWriting) return true;
    if (finalWriting) return false;
    if (submittedEditDirty) return discardSubmittedChanges();
    return draftNeedsGuard ? flushDraft() : true;
  }, [discardSubmittedChanges, draftNeedsGuard, finalWriting, flushDraft, frozenWhileWriting, submittedEditDirty]);

  const guardNeeded = notesGuardNeeded(frozenWhileWriting, submittedEditDirty, draftNeedsGuard);
  useNotesNavigationGuard({
    beforeNavigation, guardNeeded, draftEditor: canAutosave, router,
  });
  return { unacceptedNotes, discardSubmittedChanges, canEdit: canEditSubmittedNotes(editable, notesState) };
}

function useNotesEditHandlers({ props, state, valueChanged, discardSubmittedChanges, dictation }: {
  props: NotesEditorProps;
  state: NotesEditorState;
  valueChanged: boolean;
  discardSubmittedChanges: () => boolean;
  dictation: DictationRecorder;
}) {
  const {
    value, setValue, setEditingSubmitted, setStatus, setError, validationError, setValidationError,
    missingCategories, setMissingCategories, setSuccess,
  } = state;
  const updateAnswer = (questionId: number, answer: string) => {
    const nextAnswers = { ...value.answers, [questionId]: answer };
    setValue({ ...value, answers: nextAnswers });
    setError("");
    if (validationError && !hasBlankAnswer(props.questions, nextAnswers)) setValidationError("");
    setSuccess("");
  };
  const beginCorrection = () => {
    setEditingSubmitted(true);
    setStatus("idle");
    setValidationError("");
    setMissingCategories([]);
    setSuccess("");
  };
  // A recording, or a failed clip waiting for Retry, is dropped only once the Mentor agrees.
  const cancelCorrection = () => {
    if (valueChanged || dictationHoldsClip(dictation.state)) {
      if (discardSubmittedChanges()) dictation.discard();
      return;
    }
    dictation.discard();
    setEditingSubmitted(false);
    setStatus("idle");
    setMissingCategories([]);
  };
  const toggleCategory = (code: HolisticChallengeCategoryCode) => {
    const challengeCategories = toggleHolisticChallengeCategory(value.challengeCategories, code);
    setValue({ ...value, challengeCategories });
    setError("");
    if (missingCategories.length) setMissingCategories(missingCategoryGroups(challengeCategories));
    setSuccess("");
  };
  return { updateAnswer, beginCorrection, cancelCorrection, toggleCategory };
}

function useNotesEditorCore(props: NotesEditorProps, router: NotesRouter) {
  const state = useNotesEditorState(props);
  const valueChanged = JSON.stringify(state.value) !== JSON.stringify(state.savedValue);
  const refs = useNotesEditorRefs(props, state);
  const mutate = useNotesMutation(props, refs.mutationRevisionRef);
  // Once the Phase has closed or been replaced under this form nothing can be
  // saved again: the form stops being editable, which stops autosave, Retry and
  // the navigation guard, and what was typed stays on screen, read-only, to copy.
  const replaced = state.replacedWhileWriting || props.phaseReplaced;
  const closed = useClosedWhileWriting(state.closedWhileWriting, replaced, props, state.editingSubmitted, router);
  const canAutosave = canAutosaveNotes(closed.editable, state.notesState);
  const autosaveEnabled = enabledUnlessDisabled(canAutosave, state.finalWriting);
  useNotesHydration({ props, apiUrl: notesApiUrl(props), state, refs, localDirty: hasLocalNotesWork(valueChanged, state.status) });
  const flushDraft = useNotesDraftAutosave({
    state, refs, mutate, canAutosave, autosaveEnabled, isPhaseReplaced: props.isPhaseReplaced,
  });
  return { state, refs, mutate, valueChanged, replaced, closed, canAutosave, autosaveEnabled, flushDraft };
}

function usePostSessionNotesEditor(props: NotesEditorProps) {
  const router = useRouter();
  const { state, refs, mutate, valueChanged, replaced, closed, canAutosave, autosaveEnabled, flushDraft } =
    useNotesEditorCore(props, router);
  const guard = useNotesEditorGuard({
    props, state, router, valueChanged, canAutosave,
    editable: closed.editable, editing: closed.editing,
    closedWhileWriting: closed.closedWhileWriting, replaced,
    frozenWhileWriting: closed.frozenWhileWriting, flushDraft,
  });
  const updateAnswerRef = useRef<(questionId: number, answer: string) => void>(() => {});
  const dictation = useNotesDictation(props, state.value.answers, (id, ans) => updateAnswerRef.current(id, ans), {
    stopped: closed.dictationStopped,
    frozenRef: state.frozenRef,
    isPhaseReplaced: props.isPhaseReplaced,
    onPhaseClosed: state.markClosedWhileWriting,
    onPhaseReplaced: state.markReplacedWhileWriting,
  });
  useSyncSectionBusy(props.refresh, "notes", isNotesSectionBusy(valueChanged, state, dictation));
  const handlers = useNotesEditHandlers({
    props, state, valueChanged, discardSubmittedChanges: guard.discardSubmittedChanges, dictation,
  });
  useEffect(() => { updateAnswerRef.current = handlers.updateAnswer; });
  const finalWrites = useNotesFinalWrites({ props, state, refs, mutate, flushDraft, dictation });
  return { state, refs, replaced, closed, canAutosave, autosaveEnabled, flushDraft, guard, dictation, handlers, finalWrites };
}

function PostSessionNotesEditor(props: NotesEditorProps) {
  const errorId = useId();
  const {
    state, refs, replaced, closed, canAutosave, autosaveEnabled, flushDraft, guard, dictation, handlers, finalWrites,
  } = usePostSessionNotesEditor(props);
  const { value, notesState, editingSubmitted, status, error, validationError, missingCategories, success, conflict, finalWriting } = state;
  const showInputs = shouldShowNotesInputs(canAutosave, closed.editing);
  const validationErrorId = `${errorId}-answers`;
  const categoryErrorId = `${errorId}-categories`;
  return <>
    <NotesHead showInputs={showInputs} completed={notesState === "submitted" && !closed.editing}
      draftMode={canAutosave} status={status} error={error} timestampNotes={props.timestampNotes}
      phaseClosed={props.phaseClosed} closedWhileWriting={closed.closedWhileWriting}
      unacceptedNotes={guard.unacceptedNotes} showReplacedAlert={replaced && props.showReplacedAlert}
      replacedHref={props.replacedHref} canEdit={guard.canEdit} onEdit={handlers.beginCorrection} />
    <NotesEditorContent
      showInputs={showInputs}
      editable={<EditableNotesForm questions={props.questions} value={value}
        validationError={validationError} validationErrorId={validationErrorId}
        missingCategories={missingCategories} categoryErrorId={categoryErrorId}
        disabled={finalWriting} onAnswerChange={handlers.updateAnswer} onCategoryToggle={handlers.toggleCategory}
        dictation={enabledDictation(props.dictation, dictation, closed.dictationStopped)}
        onTextarea={refs.setTextarea}
        onCategoryFieldset={refs.setCategoryFieldset}
        actions={<NotesEditorActions status={status} error={error} validationError={validationError}
          validationErrorId={validationErrorId} categoryError={holisticChallengeCategoryGroupsMessage(missingCategories)}
          categoryErrorId={categoryErrorId} canRetry={enabledUnlessDisabled(autosaveEnabled, conflict)}
          editingSubmitted={editingSubmitted} disabled={finalWriting}
          saveHintId={dictationSaveHintId(dictation, `${errorId}-dictating`)} onRetry={() => { void flushDraft(); }}
          onSaveCorrection={finalWrites.saveCorrection} onCancelCorrection={handlers.cancelCorrection}
          onSubmit={finalWrites.submit} />} />}
      submitted={<><SubmittedNotesView questions={props.questions} value={value}
          submitted={notesState === "submitted"} />
        {success && <p role="status" className="text-sm font-medium text-success">{success}</p>}</>}
    />
  </>;
}

// Once the server has refused a save because the Phase closed (#536) or was
// replaced (#614), the form is neither editable nor being edited. In the closed
// case the page data refreshes once so the tabs and Follow-up section catch up;
// in the replaced case we do NOT refresh, because the server would redirect and
// discard what the Mentor typed.
function useClosedWhileWriting(
  closed: boolean,
  replaced: boolean,
  props: NotesEditorProps,
  editingSubmitted: boolean,
  router: ReturnType<typeof useRouter>
) {
  const refreshPage = useEffectEvent(() => {
    if (props.isPhaseReplaced()) return;
    // First, so the refreshed data cannot rebuild this editor (see useNotesDefinitionPinnedOnRefusal).
    props.onClosedWhileWriting();
    router.refresh();
  });
  useEffect(() => {
    if (closed) refreshPage();
  }, [closed]);
  const frozen = closed || replaced;
  return {
    closedWhileWriting: closed,
    frozenWhileWriting: frozen,
    editable: props.editable && !frozen,
    editing: editingSubmitted && !frozen,
    // The page may show the Phase closed before this form has written anything
    // (a refresh): #536 leaves the form as it is, but Dictation stops there too.
    dictationStopped: frozen || props.phaseClosed,
  };
}

function ClosedWhileWritingAlert() {
  return <div role="alert" className="flex w-full items-start gap-3 rounded-md bg-danger-bg p-3 text-sm text-text-primary">
    <Lock aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
    <p>
      <strong>This Phase was closed while you were writing.</strong>{" "}
      Nothing more can be saved or submitted here. Copy anything you need from below, then open the current Phase.
    </p>
  </div>;
}

function ReplacedWhileWritingAlert({ href }: { href: string | null }) {
  return <div role="alert" className="flex w-full items-start gap-3 rounded-md bg-danger-bg p-3 text-sm text-text-primary">
    <Archive aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
    <p>
      <strong>This Phase was replaced while you were writing.</strong>{" "}
      Nothing more can be saved here. Copy anything you need, then{" "}
      {href
        ? <Link href={href} className="font-semibold text-accent underline hover:opacity-80">open the current Phase</Link>
        : "open the current Phase"}.
    </p>
  </div>;
}

function NotesHeadSubtitle({ showInputs, timestampNotes, unacceptedNotes, phaseClosed }: {
  showInputs: boolean;
  timestampNotes: OpenSelectedPhase["notes"];
  unacceptedNotes: boolean;
  phaseClosed: boolean;
}) {
  if (showInputs) {
    return <p className="mt-1 text-sm text-text-muted">
      All answers and a Challenge Category in each group are required before submission.
    </p>;
  }
  if (!timestampNotes || unacceptedNotes) return null;
  return <NotesTimestamp notes={timestampNotes} phaseClosed={phaseClosed} />;
}

function NotesHeadAlert({ closedWhileWriting, showReplacedAlert, replacedHref }: {
  closedWhileWriting: boolean;
  showReplacedAlert: boolean;
  replacedHref: string | null;
}) {
  if (closedWhileWriting) return <ClosedWhileWritingAlert />;
  if (showReplacedAlert) return <ReplacedWhileWritingAlert href={replacedHref} />;
  return null;
}

function NotesHead({
  showInputs, completed, draftMode, status, error, timestampNotes, phaseClosed, closedWhileWriting,
  unacceptedNotes, showReplacedAlert, replacedHref, canEdit, onEdit,
}: {
  phaseClosed: boolean;
  closedWhileWriting: boolean;
  unacceptedNotes: boolean;
  showReplacedAlert: boolean;
  replacedHref: string | null;
  showInputs: boolean;
  completed: boolean;
  draftMode: boolean;
  status: NotesEditorStatus;
  error: string;
  timestampNotes: OpenSelectedPhase["notes"];
  canEdit: boolean;
  onEdit: () => void;
}) {
  return <><div className="flex flex-col items-start justify-between gap-3 sm:flex-row">
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="notes-heading" className="text-base font-bold uppercase text-text-primary">Post-Session Notes</h2>
        {completed && !unacceptedNotes && <Badge variant="success">Completed</Badge>}
      </div>
      {/* After a refusal the text below is what was typed, saved or not: no badge or timestamp vouches for it. */}
      <NotesHeadSubtitle showInputs={showInputs} timestampNotes={timestampNotes}
        unacceptedNotes={unacceptedNotes} phaseClosed={phaseClosed} />
    </div>
    {draftMode && <NotesSaveState status={status} error={error} />}
    {completed && canEdit && <Button type="button" variant="secondary" className="shrink-0" onClick={onEdit}>
      <Pencil aria-hidden="true" className="h-4 w-4" />
      Edit Notes
    </Button>}
  </div>
  <NotesHeadAlert closedWhileWriting={closedWhileWriting} showReplacedAlert={showReplacedAlert}
    replacedHref={replacedHref} /></>;
}

function NotesSaveState({ status, error }: { status: NotesEditorStatus; error: string }) {
  if (status === "idle") return null;
  return <span role="status" className={`inline-flex shrink-0 items-center gap-1.5 text-xs ${
    status === "failed" ? "text-danger" : "text-text-muted"}`}>
    {status === "saved" && <CloudCheck aria-hidden="true" className="h-4 w-4" />}
    {status === "failed" && <CloudOff aria-hidden="true" className="h-4 w-4" />}
    {status === "saving" ? "Saving" : status === "saved" ? "Saved" : error}
  </span>;
}

function NotesEditorContent({ showInputs, editable, submitted }: {
  showInputs: boolean;
  editable: ReactNode;
  submitted: ReactNode;
}) {
  return showInputs ? editable : submitted;
}

function SubmittedNotesView({ questions, value, submitted }: {
  questions: NotesEditorProps["questions"];
  value: NotesValue;
  submitted: boolean;
}) {
  return <>
    {questions.map((question) => <div key={question.questionId}>
      <h3 className="text-sm font-semibold text-text-primary">{question.text}</h3>
      <blockquote className="mt-2 whitespace-pre-wrap border-l-2 border-info bg-bg-card-alt p-3 text-sm text-text-primary">
        {value.answers[question.questionId] || "Not submitted"}
      </blockquote>
    </div>)}
    {(submitted || value.challengeCategories.length > 0) &&
      <SubmittedChallengeCategories codes={value.challengeCategories} />}
  </>;
}

// The one grouped display for every read surface: the Mentor submitted view,
// the Admin/PM read-only view, and Notes-based Student Context.
function SubmittedChallengeCategories({ codes, headingLevel = 3 }: {
  codes: HolisticChallengeCategoryCode[];
  headingLevel?: 3 | 4;
}) {
  const headingId = useId();
  const grouped = groupHolisticChallengeCategories(codes);
  const Heading = headingLevel === 4 ? "h4" : "h3";
  return <section aria-labelledby={headingId}>
    <Heading id={headingId} className="text-sm font-semibold text-text-primary">Challenge Categories</Heading>
    {codes.length === 0
      ? <p className="mt-2 text-sm text-text-muted">Categories not recorded</p>
      : <div className="mt-2 grid gap-3 sm:grid-cols-2">
          {HOLISTIC_CHALLENGE_CATEGORY_GROUPS.map(({ group, label }) => <div key={group}>
            <p id={`${headingId}-${group}`} className="text-xs font-semibold uppercase text-text-muted">{label}</p>
            <ul aria-labelledby={`${headingId}-${group}`} className="mt-1 flex flex-wrap gap-1.5">
              {grouped[group].length === 0
                ? <li className="text-sm text-text-muted">None</li>
                : grouped[group].map((category) => <li key={category.code}
                    className="rounded-md border border-border bg-bg-card-alt px-2 py-0.5 text-sm text-text-primary">
                    {category.label}
                  </li>)}
            </ul>
          </div>)}
        </div>}
  </section>;
}

function ChallengeCategoryFieldset({ group, selected, invalid, errorId, disabled, onToggle, onFieldset }: {
  group: CategoryGroup;
  selected: HolisticChallengeCategoryCode[];
  invalid: boolean;
  errorId: string;
  disabled: boolean;
  onToggle: (code: HolisticChallengeCategoryCode) => void;
  onFieldset: (group: HolisticChallengeCategoryGroup, element: HTMLFieldSetElement | null) => void;
}) {
  return <fieldset ref={(element) => onFieldset(group.group, element)} disabled={disabled}
    aria-invalid={invalid} aria-describedby={invalid ? errorId : undefined}
    className={`rounded-md border p-3 ${invalid ? "border-danger" : "border-border"}`}>
    <legend className="px-1 text-xs font-semibold uppercase text-text-muted">
      {group.label} Challenge Categories <span aria-hidden="true" className="text-accent">*</span>
    </legend>
    <div className="grid gap-1 sm:grid-cols-2">
      {HOLISTIC_CHALLENGE_CATEGORIES.filter((category) => category.group === group.group).map((category) =>
        <label key={category.code} className="flex min-h-9 items-center gap-2 text-sm text-text-primary">
          <input type="checkbox" checked={selected.includes(category.code)}
            onChange={() => onToggle(category.code)} className="h-4 w-4 accent-[var(--color-accent)]" />
          {category.label}
        </label>)}
    </div>
  </fieldset>;
}

// The Category groups shown above `questionId`; `null` gives the unplaced groups.
function categoryGroupsPlacedAt(
  placement: ReturnType<typeof placeHolisticChallengeCategories>,
  questionId: number | null,
) {
  return HOLISTIC_CHALLENGE_CATEGORY_GROUPS.filter(({ group }) => placement[group] === questionId);
}

// `children` (the placed Category groups) render above the Question, so they are ticked first.
function NotesAnswerField({ question, answer, validationError, validationErrorId, disabled, onTextarea,
  onAnswerChange, dictation, children }: {
  question: NotesEditorProps["questions"][number];
  answer: string | undefined;
  validationError: string;
  validationErrorId: string;
  disabled: boolean;
  onTextarea: (questionId: number, element: HTMLTextAreaElement | null) => void;
  onAnswerChange: (questionId: number, answer: string) => void;
  dictation: DictationRecorder | null;
  children: ReactNode;
}) {
  const counterId = useId();
  const invalid = Boolean(validationError && !answer?.trim());
  const counted = showsAnswerCounter(answer ?? "");
  return <div className="space-y-3">
    {children}
    <div className="space-y-1">
      <label className="block space-y-1 text-sm font-semibold text-text-secondary">
        {question.text} <span aria-hidden="true" className="text-accent">*</span>
        <span className="sr-only">required</span>
        <textarea ref={(element) => onTextarea(question.questionId, element)} aria-label={question.text}
        aria-invalid={invalid}
        aria-describedby={describedBy(invalid && validationErrorId, counted && counterId)} rows={4}
        disabled={disabled}
        value={answer ?? ""}
        onChange={(event) => onAnswerChange(question.questionId, event.target.value)}
        className="w-full resize-y rounded-md border border-border bg-bg-card p-3 font-normal text-text-primary focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20" />
      </label>
      <AnswerCounter id={counterId} answer={answer ?? ""} />
      {dictation && <>
        <DictationMicButton question={question.text} target={String(question.questionId)}
          recorder={dictation} disabled={disabled} />
        <DictationStatus target={String(question.questionId)} recorder={dictation} />
      </>}
    </div>
  </div>;
}

const ANSWER_COUNTER_THRESHOLD = 9_000;

function showsAnswerCounter(answer: string) {
  return answer.length >= ANSWER_COUNTER_THRESHOLD;
}

function describedBy(...ids: Array<string | false>) {
  return ids.filter(Boolean).join(" ") || undefined;
}

// Shown near the limit in every editable answer box. Not a live region: screen
// readers hear it with the box's description, not on each keystroke.
function AnswerCounter({ id, answer }: { id: string; answer: string }) {
  if (!showsAnswerCounter(answer)) return null;
  const over = answer.length > HOLISTIC_ANSWER_MAX_LENGTH;
  return <p id={id} className={`text-right text-xs ${over ? "text-danger" : "text-text-muted"}`}>
    {`${answer.length.toLocaleString("en-US")} / ${HOLISTIC_ANSWER_MAX_LENGTH.toLocaleString("en-US")}`}
  </p>;
}

// `actions` renders below the fields: the Notes errors and Submit/Save controls.
function EditableNotesForm({ questions, value, validationError, validationErrorId, missingCategories,
  categoryErrorId, disabled, onAnswerChange, onCategoryToggle, onTextarea, onCategoryFieldset, dictation,
  actions }: {
  questions: NotesEditorProps["questions"];
  value: NotesValue;
  validationError: string;
  validationErrorId: string;
  missingCategories: HolisticChallengeCategoryGroup[];
  categoryErrorId: string;
  disabled: boolean;
  onAnswerChange: (questionId: number, answer: string) => void;
  onCategoryToggle: (code: HolisticChallengeCategoryCode) => void;
  onTextarea: (questionId: number, element: HTMLTextAreaElement | null) => void;
  onCategoryFieldset: (group: HolisticChallengeCategoryGroup, element: HTMLFieldSetElement | null) => void;
  dictation: DictationRecorder | null;
  actions: ReactNode;
}) {
  const placement = placeHolisticChallengeCategories(questions);
  const fieldset = (group: CategoryGroup) => <ChallengeCategoryFieldset key={group.group} group={group}
    selected={value.challengeCategories} invalid={missingCategories.includes(group.group)}
    errorId={categoryErrorId} disabled={disabled} onToggle={onCategoryToggle} onFieldset={onCategoryFieldset} />;
  const unplaced = categoryGroupsPlacedAt(placement, null);
  return <>
    {questions.map((question) => <NotesAnswerField key={question.questionId} question={question}
      answer={value.answers[question.questionId]} validationError={validationError}
      validationErrorId={validationErrorId} disabled={disabled} onTextarea={onTextarea}
      onAnswerChange={onAnswerChange} dictation={dictation}>
      {categoryGroupsPlacedAt(placement, question.questionId).map(fieldset)}
    </NotesAnswerField>)}
    {unplaced.length > 0 && <div className="space-y-3">
      <h3 className="text-sm font-semibold text-text-secondary">Challenge Categories</h3>
      {unplaced.map(fieldset)}
    </div>}
    {actions}
  </>;
}

function NotesEditorActions({ status, error, validationError, validationErrorId, categoryError,
  categoryErrorId, canRetry, editingSubmitted, onRetry, onSaveCorrection,
  disabled, saveHintId, onCancelCorrection, onSubmit }: {
  status: NotesEditorStatus;
  error: string;
  validationError: string;
  validationErrorId: string;
  categoryError: string;
  categoryErrorId: string;
  canRetry: boolean;
  editingSubmitted: boolean;
  disabled: boolean;
  /** Set while this form's Dictation clip is still recording or transcribing: Submit and Save Changes wait. */
  saveHintId: string | undefined;
  onRetry: () => void;
  onSaveCorrection: () => Promise<void>;
  onCancelCorrection: () => void;
  onSubmit: () => Promise<void>;
}) {
  const busy = disabled || status === "saving" || Boolean(saveHintId);
  // The hint sits outside the live region, so it isn't announced each time a recording starts.
  return <div className="space-y-1">
    <div className="flex min-h-11 flex-wrap items-center justify-end gap-3" aria-live="polite">
      <NotesEditorAlert id={validationErrorId} message={validationError} />
      <NotesEditorAlert id={categoryErrorId} message={categoryError} />
      {status === "failed" && <NotesSaveFailure error={error} showError={editingSubmitted} canRetry={canRetry}
        disabled={disabled} onRetry={onRetry} />}
      {editingSubmitted
        ? <><Button type="button" variant="ghost" disabled={disabled} onClick={onCancelCorrection}>Cancel</Button>
            <Button type="button" onClick={() => void onSaveCorrection()} disabled={busy} aria-describedby={saveHintId}>
              <Save aria-hidden="true" className="h-4 w-4" />
              Save Changes
            </Button></>
        : <Button type="button" onClick={() => void onSubmit()} disabled={busy} aria-describedby={saveHintId}>
            <Send aria-hidden="true" className="h-4 w-4" />
            Submit Notes
          </Button>}
    </div>
    <DictationSaveHint id={saveHintId} className="block text-right" />
  </div>;
}

function NotesEditorAlert({ id, message }: { id: string; message: string }) {
  if (!message) return null;
  return <span id={id} role="alert" className="text-sm text-danger">
    {message}
  </span>;
}

// Correction mode shows the save error inline; draft mode shows it in the save state.
function NotesSaveFailure({ error, showError, canRetry, disabled, onRetry }: {
  error: string;
  showError: boolean;
  canRetry: boolean;
  disabled: boolean;
  onRetry: () => void;
}) {
  return <>
    {showError && <span className="text-sm text-danger">{error}</span>}
    {canRetry && <Button type="button" variant="secondary" className="text-xs" disabled={disabled} onClick={onRetry}>Retry</Button>}
  </>;
}

type PhaseStage = "Completed" | "Open" | "Skipped" | "Closed" | "Archived" | "Locked";

function isArchivedPhase(phase: PhaseNavigationItem | HolisticStudentPhaseDetail["selectedPhase"]): boolean {
  return "archived" in phase && phase.archived === true;
}

function phaseNumberLabel(phase: PhaseNavigationItem | HolisticStudentPhaseDetail["selectedPhase"]): string {
  return isArchivedPhase(phase) ? `Phase ${phase.number} (archived)` : `Phase ${phase.number}`;
}

function phaseTabKey(phase: Pick<PhaseNavigationItem, "phaseId" | "number">) {
  return phase.phaseId ?? `placeholder-${phase.number}`;
}

// A Closed or Archived Phase without submitted Notes can no longer be worked on,
// so it shows Closed or Archived rather than Open or Skipped; Completed stays Completed.
function phaseStage(phase: PhaseNavigationItem): PhaseStage {
  if (phase.phaseId === null || ("locked" in phase && phase.locked)) return "Locked";
  if (phase.progress === "completed") return "Completed";
  if (isArchivedPhase(phase)) return "Archived";
  if (phase.closed) return "Closed";
  return phase.progress === "skipped" ? "Skipped" : "Open";
}

function PhaseStatusBadge({ stage }: { stage: PhaseStage }) {
  const variant: Record<PhaseStage, BadgeVariant> = {
    Completed: "success",
    Open: "info",
    Skipped: "warning",
    Closed: "default",
    Archived: "default",
    Locked: "default",
  };
  return <Badge variant={variant[stage]} className="mt-1 gap-1 px-2 py-0.5">
    {stage === "Locked" && <Lock aria-hidden="true" className="h-3 w-3" />}
    {stage}
  </Badge>;
}

export default function StudentPhaseWorkspace({
  detail,
  schoolCode,
  academicYear,
  programId = PROGRAM_IDS.COE,
  source,
  returnQuery,
  backHref,
  canRegenerateProfile = true,
  viewerRole = "admin",
  dictation = DICTATION_OFF,
}: {
  detail: HolisticStudentPhaseDetail;
  schoolCode: string;
  academicYear: string;
  programId?: number;
  source?: HolisticStudentPhaseSource;
  /** The coverage view (Centre, filters) Phase links keep for the back link. */
  returnQuery?: string;
  backHref?: string;
  canRegenerateProfile?: boolean;
  viewerRole?: string;
  /** Dictation for the editing Mentor; the page sends it off for read-only viewers. */
  dictation?: DictationAvailability;
}) {
  const [completedPhaseIds, setCompletedPhaseIds] = useState<Set<number>>(() => new Set());
  if (detail.readOnly) {
    return <AdminReadOnlyWorkspace detail={detail} schoolCode={schoolCode}
      academicYear={academicYear} programId={programId}
      source={source} returnQuery={returnQuery} backHref={backHref}
      canRegenerateProfile={canRegenerateProfile} viewerRole={viewerRole} />;
  }
  // Teachers never receive Archived Phases from the server; defend here too (#614).
  const phases = detail.phases
    .filter((phase) => !isArchivedPhase(phase))
    .map((phase) =>
      phase.phaseId !== null && "locked" in phase && !phase.locked && completedPhaseIds.has(phase.phaseId)
        ? { ...phase, progress: "completed" as const, draftSaved: false }
        : phase
    );
  const selectedArchived = isArchivedPhase(detail.selectedPhase);
  const selected = selectedArchived ? null : selectedOpenPhase(detail);
  const visibleSelected = selected && completedPhaseIds.has(selected.phaseId)
    ? { ...selected, progress: "completed" as const, draftSaved: false }
    : selected;
  return (
    <div className="space-y-6">
      <StudentIdentity student={detail.student} backHref={backHref} />
      <PhaseNavigation studentId={detail.student.id} phases={phases}
        selectedPhaseId={detail.selectedPhase.phaseId} schoolCode={schoolCode}
        academicYear={academicYear} programId={programId} source={source}
        returnQuery={returnQuery} />
      <InactivePhasePanels studentId={detail.student.id} phases={phases}
        selectedPhaseId={detail.selectedPhase.phaseId} />
      {!selectedArchived && <SelectedPhaseContent phase={visibleSelected} studentId={detail.student.id}
        selectedPhase={detail.selectedPhase}
        activePhaseNumber={activePhaseNumberOf(phases)}
        readOnly={detail.readOnly} schoolCode={schoolCode}
        academicYear={academicYear} programId={programId}
        source={source} returnQuery={returnQuery} backHref={backHref}
        dictation={dictation}
        onSubmitted={(phaseId) => setCompletedPhaseIds((current) => new Set(current).add(phaseId))} />}
    </div>
  );
}

function AdminReadOnlyWorkspace({ detail, schoolCode, academicYear, programId, source, returnQuery,
  backHref, canRegenerateProfile, viewerRole }: {
  detail: HolisticStudentPhaseDetail;
  schoolCode: string;
  academicYear: string;
  programId: number;
  source?: HolisticStudentPhaseSource;
  returnQuery?: string;
  backHref?: string;
  canRegenerateProfile: boolean;
  viewerRole: string;
}) {
  // Even a read-only Teacher never sees Archived Phases (#614).
  const isTeacher = viewerRole === "teacher";
  const phases = isTeacher
    ? detail.phases.filter((phase) => !isArchivedPhase(phase))
    : detail.phases;
  const hideSelected = isTeacher && isArchivedPhase(detail.selectedPhase);
  return (
    <div className="space-y-6">
      <AdminStudentHeader student={detail.student} source={source}
        backHref={backHref} viewerRole={viewerRole} />
      <InactivePhasePanels studentId={detail.student.id} phases={phases}
        selectedPhaseId={detail.selectedPhase.phaseId} />
      <Card elevation="sm" className="overflow-hidden">
        <PhaseNavigation readOnly studentId={detail.student.id} phases={phases}
          selectedPhaseId={detail.selectedPhase.phaseId} schoolCode={schoolCode}
          academicYear={academicYear} programId={programId} source={source}
          returnQuery={returnQuery} />
        {!hideSelected && <AdminSelectedPhase phase={selectedOpenPhase(detail)} selectedPhase={detail.selectedPhase}
          studentId={detail.student.id} schoolCode={schoolCode}
          academicYear={academicYear} programId={programId}
          canRegenerateProfile={canRegenerateProfile} />}
      </Card>
    </div>
  );
}

function studentInitials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join("").toUpperCase();
}

function StudentIdentity({ student, backHref }: {
  student: HolisticStudentPhaseDetail["student"];
  backHref?: string;
}) {
  return <header className="flex items-center gap-4">
    {backHref && <Link href={backHref} aria-label="Back to Holistic Mentorship"
      className="grid h-11 w-11 shrink-0 place-items-center rounded-lg border border-border bg-bg-card text-text-primary shadow-sm hover:bg-hover-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50">
      <ArrowLeft aria-hidden="true" className="h-5 w-5" />
    </Link>}
    <span aria-hidden="true"
      className="grid h-[46px] w-[46px] shrink-0 place-items-center rounded-full bg-info-bg font-extrabold text-info">
      {studentInitials(student.name)}
    </span>
    <h1 className="text-2xl font-bold uppercase text-text-primary">{student.name}</h1>
  </header>;
}

function readOnlyViewerLabel(role: string) {
  if (role === "program_manager") return "Program Manager";
  if (role === "program_admin") return "Program Admin";
  return "Admin";
}

function AdminStudentHeader({ student, source, backHref, viewerRole }: {
  student: HolisticStudentPhaseDetail["student"];
  source?: HolisticStudentPhaseSource;
  backHref?: string;
  viewerRole: string;
}) {
  return <header className="flex items-center gap-4">
    {backHref && <Link href={backHref} aria-label={source === "school" || source === "school-progress"
      ? "Back to Assignment Coverage"
      : "Back to Students and Progress"}
      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-border bg-bg-card text-text-primary shadow-sm hover:bg-hover-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50">
      <ArrowLeft aria-hidden="true" className="h-5 w-5" />
    </Link>}
    <div>
      <h1 className="text-2xl font-bold text-text-primary">{student.name}</h1>
      <p className="text-sm text-text-muted">{readOnlyViewerLabel(viewerRole)} read-only view</p>
    </div>
  </header>;
}

function phaseTabId(studentId: number, phase: Pick<PhaseNavigationItem, "phaseId" | "number">) {
  return `holistic-phase-tab-${studentId}-${phase.phaseId ?? `placeholder-${phase.number}`}`;
}

function phasePanelId(studentId: number, phase: Pick<PhaseNavigationItem, "phaseId" | "number">) {
  return `holistic-phase-panel-${studentId}-${phase.phaseId ?? `placeholder-${phase.number}`}`;
}

function InactivePhasePanels({ studentId, phases, selectedPhaseId }: {
  studentId: number;
  phases: HolisticStudentPhaseDetail["phases"];
  selectedPhaseId: number | null;
}) {
  return <>{phases.filter((phase) =>
    phase.phaseId !== null && "locked" in phase && !phase.locked && phase.phaseId !== selectedPhaseId
  ).map((phase) => <div key={phase.phaseId} id={phasePanelId(studentId, phase)} role="tabpanel"
    aria-labelledby={phaseTabId(studentId, phase)} hidden />)}</>;
}

function PhaseNavigation({ studentId, phases, selectedPhaseId, schoolCode, academicYear, programId, source,
  returnQuery, readOnly = false }: {
  studentId: number;
  phases: HolisticStudentPhaseDetail["phases"];
  selectedPhaseId: number | null;
  schoolCode: string;
  academicYear: string;
  programId: number;
  source?: HolisticStudentPhaseSource;
  returnQuery?: string;
  readOnly?: boolean;
}) {
  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (!new Set(["ArrowLeft", "ArrowRight", "Home", "End"]).has(event.key)) return;
    const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
      '[role="tab"]:not([aria-disabled="true"])'
    ));
    if (!tabs.length) return;
    const current = tabs.findIndex((tab) => tab === document.activeElement);
    const start = current < 0 ? Math.max(0, tabs.findIndex((tab) => tab.getAttribute("aria-selected") === "true")) : current;
    const next = event.key === "Home" ? 0
      : event.key === "End" ? tabs.length - 1
        : event.key === "ArrowRight" ? (start + 1) % tabs.length
          : (start - 1 + tabs.length) % tabs.length;
    event.preventDefault();
    tabs[next].focus();
    tabs[next].click();
  };
  return <nav role="tablist" aria-label="Holistic Phases" onKeyDown={onKeyDown}
    className="flex overflow-x-auto border-b border-border">
    {phases.map((phase) => <PhaseTab key={phaseTabKey(phase)} phase={phase}
      current={phase.phaseId === selectedPhaseId} studentId={studentId}
      link={{ schoolCode, academicYear, programId, source, returnQuery }} admin={readOnly} />)}
  </nav>;
}

const ADMIN_PHASE_STAGE_TEXT: Record<PhaseStage, string> = {
  Completed: "text-success",
  Open: "text-info",
  Skipped: "text-warning-text",
  Closed: "text-text-muted",
  Archived: "text-text-muted",
  Locked: "text-text-muted",
};

type PhaseTabProps = {
  phase: PhaseNavigationItem;
  current: boolean;
  studentId: number;
  /** Everything a Phase link keeps besides the Student and Phase. */
  link: Omit<Parameters<typeof holisticStudentPhaseHref>[0], "studentId" | "phaseId">;
  admin: boolean;
};

function PhaseTab(props: PhaseTabProps) {
  const phase = props.phase;
  if (phase.phaseId === null || ("locked" in phase && phase.locked)) {
    return <LockedPhaseTab {...props} />;
  }
  return <OpenPhaseTab {...props} phase={phase} />;
}

function LockedPhaseTab({ phase, studentId, admin }: PhaseTabProps) {
  const className = admin
    ? "border-b-2 border-transparent"
    : "border-b-[3px] border-transparent bg-bg-card-alt";
  return <button id={phaseTabId(studentId, phase)} type="button" role="tab"
    aria-disabled="true" aria-selected="false" tabIndex={-1} disabled
    className={`min-h-[70px] min-w-[9.5rem] flex-1 shrink-0 px-3 py-2 text-left opacity-60 ${className}`}>
    <span className={`block text-sm text-text-muted ${admin ? "font-semibold" : "font-bold"}`}>
      Phase {phase.number}
    </span>
    {admin ? <span className="mt-1 flex items-center gap-1 text-xs font-medium text-text-muted">
      <Lock aria-hidden="true" className="h-3 w-3" /> Locked
    </span> : <PhaseStatusBadge stage="Locked" />}
  </button>;
}

function OpenPhaseTab({ phase, current, studentId, link, admin }:
  PhaseTabProps & { phase: PhaseNavigationItem & { phaseId: number } }) {
  const stage = phaseStage(phase);
  const label = phaseNumberLabel(phase);
  const className = admin
    ? `border-b-2 ${current ? "border-accent" : "border-transparent hover:bg-hover-bg"}`
    : `border-b-[3px] ${current
      ? "border-accent bg-bg-card text-text-primary"
      : "border-transparent text-text-muted hover:bg-accent/5"}`;
  return <Link href={holisticStudentPhaseHref({ ...link, studentId, phaseId: phase.phaseId })}
    id={phaseTabId(studentId, phase)} role="tab" aria-selected={current} tabIndex={current ? 0 : -1}
    aria-controls={phasePanelId(studentId, phase)}
    aria-label={`${label} - ${phase.title} - ${stage}`}
    className={`min-h-[70px] min-w-[9.5rem] flex-1 shrink-0 px-3 py-2 text-left ${className}`}>
    <span className={`block text-sm ${admin ? "font-semibold" : "font-bold"} ${
      admin ? (current ? "text-text-primary" : "text-text-muted") : ""
    }`}>{label}</span>
    {admin
      ? <span className={`mt-1 block text-xs font-medium ${ADMIN_PHASE_STAGE_TEXT[stage]}`}>{stage}</span>
      : <PhaseStatusBadge stage={stage} />}
  </Link>;
}

function LockedPhasePanel({ studentId, selectedPhase, bordered = false }: {
  studentId: number;
  selectedPhase: HolisticStudentPhaseDetail["selectedPhase"];
  bordered?: boolean;
}) {
  return <p id={phasePanelId(studentId, selectedPhase)} role="tabpanel"
    aria-labelledby={phaseTabId(studentId, selectedPhase)} tabIndex={0}
    className={`${bordered ? "border-y border-border" : ""} py-10 text-center text-sm text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`}>
    This Phase is locked.
  </p>;
}

function replacedPhaseHref(params: {
  currentPhaseId: number | null;
  studentId: number;
  schoolCode: string;
  academicYear: string;
  programId: number;
  source?: HolisticStudentPhaseSource;
  returnQuery?: string;
  backHref?: string;
}): string | null {
  if (params.currentPhaseId !== null) {
    return holisticStudentPhaseHref({
      studentId: params.studentId,
      phaseId: params.currentPhaseId,
      schoolCode: params.schoolCode,
      academicYear: params.academicYear,
      programId: params.programId,
      source: params.source,
      returnQuery: params.returnQuery,
    });
  }
  return params.backHref ?? null;
}

type ReplacedPhaseRecord = {
  phaseId: number;
  mappingId: number | null;
  currentPhaseId: number | null;
};

// Lifted above both sections (#614): unlike Closed, a replaced refusal must
// not refresh the page, so one refusal freezes both Post-Session and Follow-up.
// The ref lets in-flight responses in either section see the freeze right away,
// even before React re-renders.
function usePhaseReplacedState(phase: OpenSelectedPhase | null) {
  const [replacedState, setReplacedState] = useState<ReplacedPhaseRecord | null>(null);
  const replacedRef = useRef<ReplacedPhaseRecord | null>(null);
  const phaseId = phase?.phaseId ?? null;
  const mappingId = phase?.mappingId ?? null;
  const markReplacedWhileWriting = useCallback((currentPhaseId: number | null) => {
    if (phaseId === null) return;
    const next = { phaseId, mappingId, currentPhaseId };
    replacedRef.current = next;
    setReplacedState(next);
  }, [mappingId, phaseId]);
  const isPhaseReplaced = useCallback(() => {
    if (phaseId === null) return false;
    const current = replacedRef.current;
    return current !== null && current.phaseId === phaseId && current.mappingId === mappingId;
  }, [mappingId, phaseId]);
  const replaced = phaseId !== null && replacedState?.phaseId === phaseId && replacedState.mappingId === mappingId
    ? replacedState
    : null;
  return { replaced, markReplacedWhileWriting, isPhaseReplaced };
}

function followUpApiUrl(props: DictationRouteScope) {
  return `/api/holistic-mentorship/students/${props.studentId}/phases/${props.phaseId}/follow-up-notes?${
    new URLSearchParams({
      school_code: props.schoolCode,
      academic_year: props.academicYear,
      program_id: String(props.programId),
    })}`;
}

function PreparationCards({ phase, mobilePanel }: {
  phase: OpenSelectedPhase;
  mobilePanel: "context" | "guidance";
}) {
  return <div className="grid gap-4 lg:grid-cols-2">
    <Card elevation="sm"
      className={`${mobilePanel === "context" ? "block" : "hidden"} p-4 lg:block lg:max-h-[32rem] lg:overflow-y-auto`}>
      <StudentContext context={phase.context} />
    </Card>
    <Card elevation="sm"
      className={`${mobilePanel === "guidance" ? "block" : "hidden"} p-4 lg:block lg:max-h-[32rem] lg:overflow-y-auto`}>
      <section aria-labelledby="guidance-heading">
        <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
          <h2 id="guidance-heading" className="text-sm font-bold uppercase text-text-primary">Phase Guidance</h2>
          <Badge variant="danger" className="shrink-0 gap-1">
            <BookOpen aria-hidden="true" className="h-3 w-3" />
            Mentor guide
          </Badge>
        </div>
        <div className="pt-4">
          <GuidancePreview markdown={phase.guidanceMarkdown} />
        </div>
      </section>
    </Card>
  </div>;
}

type SelectedPhaseContentProps = {
  activePhaseNumber: number | null;
  phase: OpenSelectedPhase | null;
  selectedPhase: HolisticStudentPhaseDetail["selectedPhase"];
  studentId: number;
  readOnly: boolean;
  schoolCode: string;
  academicYear: string;
  programId: number;
  source?: HolisticStudentPhaseSource;
  returnQuery?: string;
  backHref?: string;
  dictation: DictationAvailability;
  onSubmitted: (phaseId: number) => void;
};

function PhasePreparationSection({ phase }: { phase: OpenSelectedPhase }) {
  const [mobilePanel, setMobilePanel] = useState<"context" | "guidance">("context");
  return <>
    <PreparationSwitch mobilePanel={mobilePanel} onSelect={setMobilePanel} />
    <PreparationCards phase={phase} mobilePanel={mobilePanel} />
  </>;
}

type SelectedPhaseLinkScope = {
  studentId: number;
  schoolCode: string;
  academicYear: string;
  programId: number;
  source?: HolisticStudentPhaseSource;
  returnQuery?: string;
  backHref?: string;
};

function OpenSelectedPhasePanel({
  phase, activePhaseNumber, readOnly, scope, dictation, onSubmitted, tabId, panelId,
}: {
  phase: OpenSelectedPhase;
  activePhaseNumber: number | null;
  readOnly: boolean;
  scope: SelectedPhaseLinkScope;
  dictation: DictationAvailability;
  onSubmitted: (phaseId: number) => void;
  tabId: string;
  panelId: string;
}) {
  const router = useRouter();
  // Post-Session Notes and Follow-up Notes spend the same daily Dictation time.
  const sharedDictation = useSharedDictationAvailability(dictation);
  const { replaced, markReplacedWhileWriting, isPhaseReplaced } = usePhaseReplacedState(phase);
  const phaseKey = `${phase.phaseId}-${phase.mappingId}`;
  const routeScope = {
    studentId: scope.studentId, phaseId: phase.phaseId,
    schoolCode: scope.schoolCode, academicYear: scope.academicYear, programId: scope.programId,
  };
  const refresh = usePhaseRefreshCoordinator(isPhaseReplaced, phaseKey, notesApiUrl(routeScope), router);
  const unacceptedTracker = useReplacedUnacceptedTracker(phaseKey);
  const [followUpModalOpen, setFollowUpModalOpen] = useState(false);
  useReplacedLeaveGuard(replaced !== null, unacceptedTracker.hasUnaccepted, router);
  const { notesPhase: pinnedNotesPhase, pinNotesDefinition } = useNotesDefinitionPinnedOnRefusal(phase);
  const replacedHref = replaced
    ? replacedPhaseHref({ ...scope, currentPhaseId: replaced.currentPhaseId })
    : null;
  const notesPhase = pinnedNotesPhase ?? phase;
  return <section id={panelId} role="tabpanel" aria-labelledby={tabId} tabIndex={0}
    className="space-y-6 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
    <PhaseHeading phase={phase} />
    {phase.closed && <ClosedPhaseNotice activePhaseNumber={activePhaseNumber} />}
    <PhasePreparationSection phase={phase} />
    <div className="flex items-center gap-3 text-xs font-extrabold uppercase text-text-muted">
      <span aria-hidden="true" className="flex-1 border-t border-dashed border-border" />
      After the conversation
      <span aria-hidden="true" className="flex-1 border-t border-dashed border-border" />
    </div>
    <PostSessionNotes key={`${notesPhase.phaseId}-${notesPhase.mappingId}-${notesPhase.revision}`}
      phase={notesPhase} scope={routeScope} readOnly={readOnly}
      dictation={sharedDictation} phaseReplaced={replaced !== null} isPhaseReplaced={isPhaseReplaced}
      replacedHref={replacedHref} showReplacedAlert={!followUpModalOpen}
      refresh={refresh} unacceptedTracker={unacceptedTracker}
      onSubmitted={() => onSubmitted(phase.phaseId)} onClosedWhileWriting={pinNotesDefinition}
      onReplacedWhileWriting={markReplacedWhileWriting} />
    <MentorFollowUpNotes key={phaseKey} phase={phase}
      apiUrl={followUpApiUrl(routeScope)} dictation={sharedDictation} dictationUrl={dictationApiUrl(routeScope)}
      replaced={replaced !== null} isPhaseReplaced={isPhaseReplaced} replacedHref={replacedHref}
      refresh={refresh} unacceptedTracker={unacceptedTracker}
      onPhaseReplaced={markReplacedWhileWriting} onModalOpenChange={setFollowUpModalOpen} />
  </section>;
}

function SelectedPhaseContent(props: SelectedPhaseContentProps) {
  const {
    phase, selectedPhase, activePhaseNumber, readOnly, dictation, onSubmitted,
    studentId, schoolCode, academicYear, programId, source, returnQuery, backHref,
  } = props;
  if (!phase) return <LockedPhasePanel bordered studentId={studentId} selectedPhase={selectedPhase} />;
  return <OpenSelectedPhasePanel phase={phase} activePhaseNumber={activePhaseNumber} readOnly={readOnly}
    scope={{ studentId, schoolCode, academicYear, programId, source, returnQuery, backHref }}
    dictation={dictation} onSubmitted={onSubmitted}
    tabId={phaseTabId(studentId, selectedPhase)} panelId={phasePanelId(studentId, selectedPhase)} />;
}

// A refused save refreshes the page data (useClosedWhileWriting). If an Admin had
// also changed the Phase's definition since the form loaded, its new revision
// would rebuild the Notes editor and discard what the Mentor typed. So from the
// refusal on, the Notes editor keeps the revision and Questions it was loaded
// with; everything else about the Phase (Closed, its Notes) comes from the refresh.
function useNotesDefinitionPinnedOnRefusal(phase: OpenSelectedPhase | null) {
  const [pinned, setPinned] = useState<
    Pick<OpenSelectedPhase, "phaseId" | "mappingId" | "revision" | "questions"> | null
  >(null);
  const pinNotesDefinition = useCallback(() => {
    if (!phase) return;
    setPinned({ phaseId: phase.phaseId, mappingId: phase.mappingId, revision: phase.revision, questions: phase.questions });
  }, [phase]);
  const applies = !!phase && pinned?.phaseId === phase.phaseId && pinned.mappingId === phase.mappingId;
  const notesPhase = applies ? { ...phase, revision: pinned.revision, questions: pinned.questions } : phase;
  return { notesPhase, pinNotesDefinition };
}

// Mentor tabs never say "Active", so name the Phase that takes Notes. A Grade
// with no Active Phase this year (nothing Open yet) gets the short form.
function activePhaseNumberOf(phases: HolisticStudentPhaseDetail["phases"]): number | null {
  const active = phases.find((phase) => "active" in phase && phase.active);
  return active ? active.number : null;
}

function ClosedPhaseNotice({ activePhaseNumber }: { activePhaseNumber: number | null }) {
  return <div role="note" className="flex items-start gap-3 rounded-md bg-warning-bg p-3 text-sm text-text-secondary">
    <Lock aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-text-muted" />
    <p>
      <strong className="text-text-primary">This Phase is closed.</strong>{" "}
      {activePhaseNumber === null
        ? "You can read its Notes, but they can no longer be added or changed."
        : `You can read its Notes. Notes can be added or changed only in Phase ${activePhaseNumber}.`}
    </p>
  </div>;
}

function PreparationSwitch({ mobilePanel, onSelect }: {
  mobilePanel: "context" | "guidance";
  onSelect: (panel: "context" | "guidance") => void;
}) {
  return <div role="group" aria-label="Preparation panel"
    className="grid grid-cols-2 rounded-md border border-border bg-bg-card-alt p-1 lg:hidden">
    <button type="button" aria-pressed={mobilePanel === "context"}
      className={`min-h-11 rounded px-3 text-sm font-bold ${mobilePanel === "context" ? "bg-bg-card text-accent shadow-sm" : "text-text-muted"}`}
      onClick={() => onSelect("context")}>Student Context</button>
    <button type="button" aria-pressed={mobilePanel === "guidance"}
      className={`min-h-11 rounded px-3 text-sm font-bold ${mobilePanel === "guidance" ? "bg-bg-card text-accent shadow-sm" : "text-text-muted"}`}
      onClick={() => onSelect("guidance")}>Phase Guidance</button>
  </div>;
}

function ArchivedPhaseNotice() {
  return <div role="note" className="flex items-start gap-3 rounded-md bg-info-bg p-3 text-sm text-text-secondary">
    <Archive aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-text-muted" />
    <p>
      <strong className="text-text-primary">This Phase is archived.</strong>{" "}
      It was replaced by a newer Phase, and Mentors no longer see it.
    </p>
  </div>;
}

function canShowProfileRegeneration(canRegenerateProfile: boolean, phase: OpenSelectedPhase) {
  if (!canRegenerateProfile || isArchivedPhase(phase)) return false;
  return phase.context.canRegenerateProfile !== false && contextSourceIsProfile(phase.context);
}

function AdminPreparationCards({ phase, mobilePanel, studentId, schoolCode, academicYear, programId,
  showRegeneration }: {
  phase: OpenSelectedPhase;
  mobilePanel: "context" | "guidance";
  studentId: number;
  schoolCode: string;
  academicYear: string;
  programId: number;
  showRegeneration: boolean;
}) {
  return <div className="grid gap-4 lg:grid-cols-2">
    <Card elevation="sm"
      className={`${mobilePanel === "context" ? "block" : "hidden"} p-4 lg:block lg:max-h-[30rem] lg:overflow-y-auto`}>
      <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
        <h3 className="text-base font-semibold text-text-primary">Student Context</h3>
        <AdminContextSourceBadge context={phase.context} />
      </div>
      {showRegeneration && <AdminProfileRegeneration
        studentId={studentId} schoolCode={schoolCode} academicYear={academicYear} programId={programId}
        initial={phase.context.regeneration ?? null}
      />}
      <AdminContextBlocks context={phase.context} />
    </Card>
    <Card elevation="sm"
      className={`${mobilePanel === "guidance" ? "block" : "hidden"} p-4 lg:block lg:max-h-[30rem] lg:overflow-y-auto`}>
      <div className="border-b border-border pb-3">
        <h3 className="text-base font-semibold text-text-primary">Phase Guidance</h3>
      </div>
      <div className="pt-4">
        <GuidancePreview markdown={phase.guidanceMarkdown} />
      </div>
    </Card>
  </div>;
}

function AdminSelectedPhase({ phase, selectedPhase, studentId, schoolCode, academicYear, programId,
  canRegenerateProfile }: {
  phase: OpenSelectedPhase | null;
  selectedPhase: HolisticStudentPhaseDetail["selectedPhase"];
  studentId: number;
  schoolCode: string;
  academicYear: string;
  programId: number;
  canRegenerateProfile: boolean;
}) {
  const [mobilePanel, setMobilePanel] = useState<"context" | "guidance">("context");
  const tabId = phaseTabId(studentId, selectedPhase);
  const panelId = phasePanelId(studentId, selectedPhase);
  if (!phase) return <LockedPhasePanel studentId={studentId} selectedPhase={selectedPhase} />;
  return <section id={panelId} role="tabpanel" aria-labelledby={tabId} tabIndex={0}
    className="space-y-5 p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:p-5">
    <AdminPhaseContextHead phase={phase} />
    {isArchivedPhase(phase) && <ArchivedPhaseNotice />}
    <PreparationSwitch mobilePanel={mobilePanel} onSelect={setMobilePanel} />
    <AdminPreparationCards phase={phase} mobilePanel={mobilePanel} studentId={studentId}
      schoolCode={schoolCode} academicYear={academicYear} programId={programId}
      showRegeneration={canShowProfileRegeneration(canRegenerateProfile, phase)} />
    <AdminNotesPanel phase={phase} />
    <FollowUpNotesSection notes={phase.followUpNotes} />
  </section>;
}

function contextSourceIsProfile(context: OpenSelectedPhase["context"]) {
  if ("missing" in context) return context.missing === "Profile unavailable";
  return context.label === "Student Profile";
}

function AdminPhaseContextHead({ phase }: {
  phase: OpenSelectedPhase;
}) {
  const archived = isArchivedPhase(phase);
  const profileSource = contextSourceIsProfile(phase.context);
  const progressLabel = phase.progress === "completed" ? "Completed"
    : phase.progress === "skipped" ? "Skipped" : "Pending";
  const availability = archived ? "Archived" : phase.closed ? "Closed" : "Active";
  return <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
    <div>
      <h2 id="phase-heading" className="text-xl font-semibold text-text-primary">
        {phaseNumberLabel(phase)} - {phase.title}
      </h2>
      <p className="mt-0.5 text-sm text-text-muted">
        {profileSource
          ? `${archived ? "Archived Phase - " : phase.closed ? "Closed Phase - " : ""}Student Profile context`
          : `${availability} Phase - ${progressLabel}`}
      </p>
    </div>
  </div>;
}

function regenerationVariant(state: HolisticProfileRegeneration["state"]) {
  if (state === "completed") return "success" as const;
  if (state === "failed") return "danger" as const;
  return "info" as const;
}

function profileFailureMessage(errorCode: string | null) {
  const messages: Record<string, string> = {
    no_questionnaire_submission: "This Student has not submitted the profile questionnaire.",
    malformed_source_id: "The questionnaire response could not be matched to this Student.",
    user_not_found: "The questionnaire response could not be matched to this Student.",
    student_not_found: "The questionnaire response could not be matched to this Student.",
    ambiguous_student: "The questionnaire response matches more than one Student.",
    test_record: "The available questionnaire response is marked as a test response.",
    form_not_approved: "The submitted questionnaire is not an approved Profile questionnaire.",
    form_grade_mismatch: "The submitted questionnaire does not match the Student's entry Grade.",
    journey_source_conflict: "The questionnaire does not match the Student's existing Profile journey.",
    program_ineligible: "This Student is not eligible for the Holistic Mentorship Program.",
    school_missing_or_ambiguous: "The Student's School details must be corrected before a Profile can be generated.",
    grade_ineligible: "This Student's Grade is not eligible for a Profile.",
    dropout: "This Student is marked as a dropout and is not eligible for a Profile.",
    eligibility_inconsistent: "The Student's eligibility details must be corrected before a Profile can be generated.",
    prompt_configuration_not_found: "The active Profile configuration is unavailable.",
    privacy_erased: "A Profile cannot be generated because this Student's Holistic Mentorship data was deleted.",
    enqueue_rejected: "Profile regeneration could not be started. Please try again.",
  };
  return errorCode && messages[errorCode]
    ? messages[errorCode]
    : "Profile regeneration failed. Please try again.";
}

function ProfileRegenerationStatus({ regeneration }: {
  regeneration: HolisticProfileRegeneration | null;
}) {
  if (!regeneration) return null;
  return <div className="mt-3 space-y-2">
    <p className="text-sm text-text-secondary">
      Regeneration status:{" "}
      <Badge variant={regenerationVariant(regeneration.state)}>
        {regeneration.state}
      </Badge>
    </p>
    {regeneration.state === "failed" && <p role="alert" className="text-sm text-danger">
      {profileFailureMessage(regeneration.errorCode)}
    </p>}
  </div>;
}

type ProfileStatusPayload = { regeneration?: HolisticProfileRegeneration | null };
type QueueRegenerationResult = {
  regeneration: HolisticProfileRegeneration | null;
  message: { error: boolean; text: string };
  refresh: boolean;
};

type QueueRegenerationBody = {
  error?: string;
  requestKey?: string;
  state?: HolisticProfileRegeneration["state"];
  delivery?: "ambiguous";
} | null;

function rejectedRegeneration(response: Response, body: QueueRegenerationBody): QueueRegenerationResult {
  return {
    regeneration: null,
    message: { error: true, text: body?.error || `Unable to queue regeneration (${response.status})` },
    refresh: true,
  };
}

function regenerationQueuedText(delivery: "ambiguous" | undefined) {
  return delivery === "ambiguous"
    ? "Regeneration queued. Delivery is not yet confirmed."
    : "Regeneration queued.";
}

function acceptedRegeneration(body: QueueRegenerationBody, requestKey: string): QueueRegenerationResult {
  const data = body ?? {};
  return {
    regeneration: {
      requestKey: data.requestKey ?? requestKey,
      state: data.state ?? "queued",
      errorCode: null,
    },
    message: {
      error: false,
      text: regenerationQueuedText(data.delivery),
    },
    refresh: false,
  };
}

async function queueProfileRegeneration(
  studentId: number,
  programId: number,
  requestKey: string,
): Promise<QueueRegenerationResult> {
  try {
    const response = await fetch(
      `/api/holistic-mentorship/profiles/${studentId}?program_id=${programId}`,
      {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ request_key: requestKey, force: true }),
      },
    );
    const body = await response.json().catch(() => null) as QueueRegenerationBody;
    return response.ok
      ? acceptedRegeneration(body, requestKey)
      : rejectedRegeneration(response, body);
  } catch {
    return {
      regeneration: { requestKey, state: "queued", errorCode: null },
      message: { error: true, text: "Could not confirm regeneration. Status will refresh automatically." },
      refresh: true,
    };
  }
}

function AdminProfileRegeneration({ studentId, schoolCode, academicYear, programId, initial }: {
  studentId: number;
  schoolCode: string;
  academicYear: string;
  programId: number;
  initial: HolisticProfileRegeneration | null;
}) {
  const router = useRouter();
  const [regeneration, setRegeneration] = useState(initial);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const [pollRetry, setPollRetry] = useState(0);
  const apiUrl = `/api/holistic-mentorship/profiles/${studentId}?${new URLSearchParams({
    academic_year: academicYear,
    program_id: String(programId),
    school_code: schoolCode,
  })}`;

  const loadStatus = useCallback(async () => {
    const response = await fetch(apiUrl, { cache: "no-store" });
    const body = await response.json().catch(() => null) as ProfileStatusPayload | null;
    if (!response.ok || !body) throw new Error(`Unable to refresh Profile status (${response.status})`);
    const next = body.regeneration ?? null;
    setRegeneration(next);
    if (next?.state === "completed") router.refresh();
    return next;
  }, [apiUrl, router]);

  useEffect(() => {
    setRegeneration(initial);
  }, [initial]);

  useEffect(() => {
    if (!regeneration || !["queued", "running"].includes(regeneration.state)) return;
    const timer = window.setTimeout(() => {
      void loadStatus().catch(() => {
        setMessage({
          error: true,
          text: "Could not refresh Profile status. Retrying automatically.",
        });
        setPollRetry((value) => value + 1);
      });
    }, PROFILE_STATUS_POLL_MS);
    return () => window.clearTimeout(timer);
  }, [loadStatus, pollRetry, regeneration]);

  const requestRegeneration = async () => {
    if (!window.confirm("Request Profile regeneration?")) return;
    setSubmitting(true);
    setMessage(null);
    const requestKey = regeneration?.state === "queued"
      ? regeneration.requestKey
      : crypto.randomUUID();
    try {
      const result = await queueProfileRegeneration(
        studentId,
        programId,
        requestKey,
      );
      setMessage(result.message);
      if (result.regeneration) setRegeneration(result.regeneration);
      if (result.refresh) await loadStatus().catch(() => undefined);
    } finally {
      setSubmitting(false);
    }
  };

  const pending = regeneration && ["queued", "running"].includes(regeneration.state);
  return <div className="border-b border-border py-3">
    <ProfileRegenerationStatus regeneration={regeneration} />
    {!pending && <Button type="button" variant="secondary" className="mt-3"
      disabled={submitting} aria-busy={submitting} onClick={() => void requestRegeneration()}>
      <RefreshCw aria-hidden="true" className="h-4 w-4" />
      Request Profile regeneration
    </Button>}
    {message && <p role={message.error ? "alert" : "status"}
      className={`text-sm ${message.error ? "text-danger" : "text-success"}`}>
      {message.text}
    </p>}
  </div>;
}

function AdminContextSourceBadge({ context }: { context: OpenSelectedPhase["context"] }) {
  const label = "missing" in context
    ? (context.missing === "Profile unavailable" ? "Student Profile" : null)
    : context.label.startsWith("From Phase") ? context.label.split(" - ")[0] : context.label;
  return label ? <Badge variant="info" className="shrink-0">{label}</Badge> : null;
}

function AdminContextBlocks({ context }: { context: OpenSelectedPhase["context"] }) {
  if ("missing" in context) return <p className="pt-4 text-sm text-text-muted">{context.missing}</p>;
  return <div className="space-y-4 pt-4">
    {context.label && <div>
      <h4 className="text-sm font-semibold text-success">{context.label}</h4>
      {context.lastUpdatedAt && <p className="mt-1 text-sm text-text-primary">
        Last updated <span className="font-mono">{formatDate(context.lastUpdatedAt)}</span>
      </p>}
    </div>}
    {context.items.map((item, index) => <div key={`${item.label}-${index}`}>
      <h4 className="text-sm font-semibold text-success">{item.label}</h4>
      <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-text-primary">{item.content}</p>
    </div>)}
    {context.challengeCategories &&
      <SubmittedChallengeCategories codes={context.challengeCategories} headingLevel={4} />}
  </div>;
}

function AdminArchivedQuestions({ questions }: { questions: OpenSelectedPhase["questions"] }) {
  return <div className="mt-4 space-y-2">
    <h4 className="text-sm font-semibold text-text-primary">Questions</h4>
    <ol className="list-decimal space-y-1 pl-5 text-sm text-text-secondary">
      {questions.map((question) => <li key={question.questionId}>{question.text}</li>)}
    </ol>
  </div>;
}

function AdminNotesPanel({ phase }: { phase: OpenSelectedPhase }) {
  const submitted = phase.notes?.state === "submitted" ? phase.notes : null;
  const archived = isArchivedPhase(phase);
  return <Card elevation="sm" className="p-4 sm:p-5">
    <h3 className="text-base font-semibold text-text-primary">Post-Session Notes</h3>
    <p className="mt-1 text-sm text-text-muted">
      Submitted Notes are visible here. Draft answers are never shown to Admins.
    </p>
    {submitted
      ? <AdminSubmittedNotes notes={submitted} questions={phase.questions} closed={phase.closed} archived={archived} />
      : archived
        ? <>
            <AdminInfoAlert icon={Archive} title="Archived without Notes">
              This Phase was archived before the Mentor submitted Notes. Notes can no longer be added to it.
            </AdminInfoAlert>
            {phase.questions.length > 0 && <AdminArchivedQuestions questions={phase.questions} />}
          </>
        : phase.closed
          ? <AdminInfoAlert icon={Lock} title="Closed without Notes">
              This Phase closed before the Mentor submitted Notes. Notes can no longer be added to it.
            </AdminInfoAlert>
          : <AdminInfoAlert icon={EyeOff} title="Pending">
              Submitted Notes will appear here after the Mentor completes this Phase.
            </AdminInfoAlert>}
  </Card>;
}

const FOLLOW_UP_QUESTION_TEXT = new Map<string, string>(
  HOLISTIC_FOLLOW_UP_QUESTIONS.map(({ key, text }) => [key, text])
);

type FollowUpDraft = Record<HolisticFollowUpQuestionKey, string>;

const EMPTY_FOLLOW_UP_DRAFT = Object.fromEntries(
  HOLISTIC_FOLLOW_UP_QUESTIONS.map(({ key }) => [key, ""])
) as FollowUpDraft;

const FOLLOW_UP_ANSWER_TOO_LONG =
  `Keep this answer to ${HOLISTIC_ANSWER_MAX_LENGTH.toLocaleString("en-US")} characters or fewer`;

const FOLLOW_UP_MAYBE_SAVED =
  "This note may have saved. Check the Follow-up Notes list before trying again.";

// Latched when the pop-up learns the Phase closed, so a closed and reopened
// pop-up takes no new note or clip before the refreshed page arrives. It holds
// only for the page data in hand at the refusal: every server render brings a
// new followUpNotes array, client re-renders pass the same one through, so once
// newer data arrives its `closed` decides (an Admin may have made the Phase
// Active again by returning the newer, unused Phase to Locked).
function useFollowUpClosedLatch(serverData: OpenSelectedPhase["followUpNotes"], phaseClosed: boolean) {
  const serverDataRef = useRef(serverData);
  useEffect(() => { serverDataRef.current = serverData; });
  const [closedWithData, setClosedWithData] = useState<typeof serverData | null>(null);
  const closed = phaseClosed || closedWithData === serverData;
  const markClosed = () => setClosedWithData(serverDataRef.current);
  return { closed, markClosed };
}

// A Closed or Replaced Phase takes no new Follow-up Notes, even with submitted Notes.
function followUpBlockedReason(
  replaced: boolean,
  closed: boolean,
  progress: OpenSelectedPhase["progress"],
): string | null {
  if (replaced) return "This Phase was replaced";
  if (closed) return "This Phase is closed";
  return progress === "completed" ? null : "Submit Post-Session Notes first";
}

function MentorFollowUpNotes({
  phase, apiUrl, dictation, dictationUrl, replaced, isPhaseReplaced, replacedHref, refresh,
  unacceptedTracker, onPhaseReplaced, onModalOpenChange,
}: {
  phase: OpenSelectedPhase;
  apiUrl: string;
  dictation: SharedDictationAvailability;
  dictationUrl: string;
  replaced: boolean;
  isPhaseReplaced: () => boolean;
  replacedHref: string | null;
  refresh: PhaseRefreshCoordinator;
  unacceptedTracker: ReplacedUnacceptedTracker;
  onPhaseReplaced: (currentPhaseId: number | null) => void;
  onModalOpenChange: (open: boolean) => void;
}) {
  const hintId = useId();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    onModalOpenChange(open);
    return () => onModalOpenChange(false);
  }, [onModalOpenChange, open]);
  const { closed, markClosed } = useFollowUpClosedLatch(phase.followUpNotes, phase.closed);
  const blocked = followUpBlockedReason(replaced, closed, phase.progress);
  const canAdd = blocked === null;
  return <>
    <FollowUpNotesSection notes={phase.followUpNotes} action={<div className="flex items-center gap-2">
      {!canAdd && <span id={hintId} className="text-xs text-text-muted">{blocked}</span>}
      <Button type="button" variant="secondary" size="sm" disabled={!canAdd}
        aria-describedby={canAdd ? undefined : hintId} onClick={() => setOpen(true)}>Add notes</Button>
    </div>} />
    <AddFollowUpNoteModal open={open} apiUrl={apiUrl} dictation={dictation} dictationUrl={dictationUrl}
      closed={closed} replaced={replaced} isPhaseReplaced={isPhaseReplaced} replacedHref={replacedHref}
      refresh={refresh} unacceptedTracker={unacceptedTracker}
      onPhaseClosed={markClosed} onPhaseReplaced={onPhaseReplaced} onClose={() => setOpen(false)} />
  </>;
}

const FOLLOW_UP_PHASE_CLOSED =
  "This Phase was closed while you were writing. This follow-up note was not saved. Copy anything you need, then close this window.";

type FollowUpSaveOutcome =
  | { kind: "ok" }
  | { kind: "maybe_saved" }
  | { kind: "closed" }
  | { kind: "replaced"; currentPhaseId: number | null }
  | { kind: "error"; message: string };

type FollowUpReplyBody = { error?: string; currentPhaseId?: number | null };

function classifyFollowUp422(result: FollowUpReplyBody): FollowUpSaveOutcome | null {
  if (result.error === HOLISTIC_PHASE_CLOSED_ERROR) return { kind: "closed" };
  if (result.error === HOLISTIC_PHASE_REPLACED_ERROR) {
    return { kind: "replaced", currentPhaseId: positivePhaseId(result.currentPhaseId) };
  }
  return null;
}

function classifyFollowUpReply(response: Response | null, result: FollowUpReplyBody): FollowUpSaveOutcome {
  if (!response || response.status >= 500) return { kind: "maybe_saved" };
  const refusal = response.status === 422 ? classifyFollowUp422(result) : null;
  if (refusal) return refusal;
  if (!response.ok) return { kind: "error", message: result.error || "Could not save follow-up notes" };
  return { kind: "ok" };
}

async function postFollowUpNote(apiUrl: string, draft: FollowUpDraft): Promise<FollowUpSaveOutcome> {
  const response = await fetch(apiUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ answers: draft }),
  }).catch(() => null);
  const result = (await response?.json().catch(() => ({})) ?? {}) as FollowUpReplyBody;
  return classifyFollowUpReply(response, result);
}

function isFollowUpAnswerTooLong(answer: string) {
  return answer.length > HOLISTIC_ANSWER_MAX_LENGTH;
}

function followUpSaveDisabled(state: {
  draft: FollowUpDraft;
  saving: boolean;
  phaseClosed: boolean;
  frozenReplaced: boolean;
  dictating: boolean;
}) {
  const answers = Object.values(state.draft);
  const hasAnswer = answers.some((answer) => answer.trim());
  const hasTooLongAnswer = answers.some(isFollowUpAnswerTooLong);
  return !hasAnswer || hasTooLongAnswer || state.saving || state.phaseClosed || state.frozenReplaced || state.dictating;
}

function FollowUpQuestionField({
  fieldId, questionKey, text, value, readOnly, dictationEnabled, dictationDisabled, recorder, onChange,
}: {
  fieldId: string;
  questionKey: HolisticFollowUpQuestionKey;
  text: string;
  value: string;
  readOnly: boolean;
  dictationEnabled: boolean;
  dictationDisabled: boolean;
  recorder: DictationRecorder;
  onChange: (value: string) => void;
}) {
  const tooLong = isFollowUpAnswerTooLong(value);
  const counterId = `${fieldId}-${questionKey}-counter`;
  return <div>
    <label htmlFor={`${fieldId}-${questionKey}`} className="text-sm font-semibold text-text-primary">{text}</label>
    {/* readOnly, not disabled, so text stays selectable while a save is in flight. */}
    <textarea id={`${fieldId}-${questionKey}`} rows={3}
      value={value} readOnly={readOnly} aria-invalid={tooLong || undefined}
      aria-describedby={describedBy(tooLong && `${fieldId}-${questionKey}-error`,
        showsAnswerCounter(value) && counterId)}
      onChange={(event) => onChange(event.target.value)}
      className={`mt-1 w-full rounded-md border bg-bg-card p-2 text-sm text-text-primary ${
        tooLong ? "border-danger" : "border-border"}`} />
    <AnswerCounter id={counterId} answer={value} />
    {tooLong && <p id={`${fieldId}-${questionKey}-error`} className="mt-1 text-sm text-danger">
      {FOLLOW_UP_ANSWER_TOO_LONG}
    </p>}
    {dictationEnabled && <div className="mt-1 space-y-1">
      <DictationMicButton question={text} target={questionKey} recorder={recorder} disabled={dictationDisabled} />
      <DictationStatus target={questionKey} recorder={recorder} />
    </div>}
  </div>;
}

type AddFollowUpModalProps = {
  open: boolean;
  apiUrl: string;
  dictation: SharedDictationAvailability;
  dictationUrl: string;
  /** The page knows the Phase is closed (refreshed data, or this pop-up's own refusal). */
  closed: boolean;
  /** Either section on the page was refused because the Phase was replaced (#614). */
  replaced: boolean;
  isPhaseReplaced: () => boolean;
  replacedHref: string | null;
  refresh: PhaseRefreshCoordinator;
  unacceptedTracker: ReplacedUnacceptedTracker;
  onPhaseClosed: () => void;
  onPhaseReplaced: (currentPhaseId: number | null) => void;
  onClose: () => void;
};

function useFollowUpFreezeState(
  props: Pick<AddFollowUpModalProps, "closed" | "replaced" | "isPhaseReplaced" | "onPhaseClosed" | "onPhaseReplaced">,
  setError: React.Dispatch<React.SetStateAction<string>>,
  router: NotesRouter,
) {
  // The Phase closed or was replaced while this note was being written: nothing
  // can be saved, and the text stays here read-only so the Mentor can copy it.
  const [phaseClosed, setPhaseClosed] = useState(false);
  const [phaseReplaced, setPhaseReplaced] = useState(false);
  const frozenRef = useRef(false);
  useEffect(() => {
    if (props.closed || props.replaced) frozenRef.current = true;
  }, [props.closed, props.replaced]);

  function closeForPhase() {
    // A late "closed" reply after the Phase froze as replaced must not refresh (#614).
    if (props.isPhaseReplaced()) return;
    frozenRef.current = true;
    setError(FOLLOW_UP_PHASE_CLOSED);
    setPhaseClosed(true);
    props.onPhaseClosed();
    router.refresh();
  }

  function replaceForPhase(currentPhaseId: number | null) {
    frozenRef.current = true;
    setError((current) => (current === FOLLOW_UP_MAYBE_SAVED ? current : ""));
    setPhaseReplaced(true);
    props.onPhaseReplaced(currentPhaseId);
  }

  function resetFreeze() {
    frozenRef.current = false;
    setPhaseClosed(false);
    setPhaseReplaced(false);
  }

  return {
    phaseClosed,
    frozenReplaced: phaseReplaced || props.replaced,
    frozenRef,
    closeForPhase,
    replaceForPhase,
    resetFreeze,
  };
}

function isFollowUpSectionBusy(open: boolean, hasAnyText: boolean, saving: boolean, recorder: DictationRecorder) {
  return open && [hasAnyText, saving, dictationHoldsClip(recorder.state)].some(Boolean);
}

function hasReplacedUnacceptedFollowUp(open: boolean, frozenReplaced: boolean, hasAnyText: boolean) {
  return [open, frozenReplaced, hasAnyText].every(Boolean);
}

function useFollowUpModalController(props: AddFollowUpModalProps) {
  const router = useRouter();
  const [draft, setDraft] = useState<FollowUpDraft>(EMPTY_FOLLOW_UP_DRAFT);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const freeze = useFollowUpFreezeState(props, setError, router);
  const hasAnyText = Object.values(draft).some(Boolean);
  useSyncSectionUnaccepted(
    props.unacceptedTracker,
    "follow_up",
    hasReplacedUnacceptedFollowUp(props.open, freeze.frozenReplaced, hasAnyText),
  );
  // The Phase closed or was replaced under this note (its Save or a clip was refused):
  // the text stays read-only for copying, and the recorder is dropped as when the modal closes.
  // Once the page shows the Phase closed (a refresh) the text stays editable, as
  // before, and Save is answered by the server, but no recording goes on.
  const dictationStopped = freeze.phaseClosed || props.closed || freeze.frozenReplaced;
  // The words land at the end of the box as it is when they arrive, through
  // the same setDraft path typing uses.
  const applyDictation = (target: string, text: string) => {
    if (dictationStopped || freeze.frozenRef.current || props.isPhaseReplaced()) return null;
    const key = target as HolisticFollowUpQuestionKey;
    const appended = appendDictation(draft[key], text);
    if (!appended.ok) return DICTATION_TOO_LONG;
    setDraft((current) => ({ ...current, [key]: appended.value }));
    return null;
  };
  const recorder = useDictationRecorder({
    url: props.dictationUrl,
    kind: "follow_up",
    remainingSeconds: props.dictation.remainingSeconds,
    onRemainingSeconds: props.dictation.onRemainingSeconds,
    busyKind: props.dictation.busyKind,
    onBusy: props.dictation.onBusy,
    onText: applyDictation,
    onPhaseClosed: freeze.closeForPhase,
    onPhaseReplaced: freeze.replaceForPhase,
  });
  useDictationDroppedWhenClosed(dictationStopped, recorder);
  useSyncSectionBusy(props.refresh, "follow_up", isFollowUpSectionBusy(props.open, hasAnyText, saving, recorder));

  function close() {
    recorder.discard();
    freeze.resetFreeze();
    setDraft(EMPTY_FOLLOW_UP_DRAFT);
    setError("");
    props.onClose();
  }

  function requestClose() {
    if (saving) return;
    if ((hasAnyText || dictationHoldsClip(recorder.state)) && !window.confirm("Discard this follow-up note?")) return;
    close();
  }

  function applySaveOutcome(outcome: FollowUpSaveOutcome) {
    // No response (or a 5xx) means the note may have committed; show the
    // refreshed list instead of inviting a blind retry that would duplicate it.
    if (outcome.kind === "maybe_saved") {
      setError(FOLLOW_UP_MAYBE_SAVED);
      props.refresh.requestRefresh();
      return;
    }
    if (outcome.kind === "closed") { freeze.closeForPhase(); return; }
    if (outcome.kind === "replaced") { freeze.replaceForPhase(outcome.currentPhaseId); return; }
    if (outcome.kind === "error") { setError(outcome.message); return; }
    // The page froze as replaced while this save was in flight: keep the modal
    // open with the typed text and never refresh, which would redirect (#614).
    if (props.isPhaseReplaced()) return;
    close();
    props.refresh.finishSectionAndRefresh("follow_up");
  }

  async function save() {
    if (dictationHoldsClip(recorder.state) && !window.confirm(finalWriteQuestion("Save", recorder))) return;
    recorder.discard();
    setError("");
    setSaving(true);
    props.refresh.setSectionBusy("follow_up", true);
    const outcome = await postFollowUpNote(props.apiUrl, draft);
    setSaving(false);
    applySaveOutcome(outcome);
  }

  return {
    draft, setDraft, error, saving, recorder, dictationStopped, requestClose, save,
    phaseClosed: freeze.phaseClosed,
    frozenReplaced: freeze.frozenReplaced,
  };
}

// The modal owns its own Dictation recorder; closing it (after the Mentor
// agrees, when it holds a clip) or leaving the page drops any recording and
// ignores a transcription still in flight. Save waits until the recording's
// words have arrived, and asks before dropping a failed clip.
function AddFollowUpNoteModal(props: AddFollowUpModalProps) {
  const headingId = useId();
  const fieldId = useId();
  const {
    draft, setDraft, error, saving, recorder, dictationStopped, requestClose, save,
    phaseClosed, frozenReplaced,
  } = useFollowUpModalController(props);
  // A saved Follow-up Note can't be edited, so a clip's words would be lost for good.
  const dictating = dictationBusy(recorder.state);
  const saveHintId = dictationSaveHintId(recorder, `${fieldId}-dictating`);
  const fieldsReadOnly = saving || phaseClosed || frozenReplaced;
  const saveDisabled = followUpSaveDisabled({ draft, saving, phaseClosed, frozenReplaced, dictating });

  return <Modal open={props.open} onClose={requestClose} aria-labelledby={headingId} className="max-w-2xl p-5">
    <h2 id={headingId} className="text-lg font-semibold text-text-primary">Add follow-up notes</h2>
    <p className="mt-1 text-sm text-text-muted">Follow-up notes can&apos;t be edited after saving.</p>
    <div className="mt-4 space-y-4">
      {HOLISTIC_FOLLOW_UP_QUESTIONS.map(({ key, text }) => <FollowUpQuestionField key={key}
        fieldId={fieldId} questionKey={key} text={text} value={draft[key]}
        readOnly={fieldsReadOnly} dictationEnabled={props.dictation.enabled}
        dictationDisabled={saving || dictationStopped} recorder={recorder}
        onChange={(next) => setDraft((current) => ({ ...current, [key]: next }))} />)}
    </div>
    {error && <p role={frozenReplaced ? undefined : "alert"} className="mt-4 text-sm text-danger">{error}</p>}
    {frozenReplaced && <div className="mt-4"><ReplacedWhileWritingAlert href={props.replacedHref} /></div>}
    <div className="mt-5 flex items-center justify-end gap-2">
      <DictationSaveHint id={saveHintId} />
      <Button type="button" variant="secondary" onClick={requestClose}>Cancel</Button>
      <Button type="button" disabled={saveDisabled} aria-describedby={saveHintId} onClick={() => void save()}>
        Save
      </Button>
    </div>
  </Modal>;
}

function FollowUpNotesSection({ notes, action }: {
  notes: OpenSelectedPhase["followUpNotes"];
  action?: ReactNode;
}) {
  const headingId = useId();
  return <Card elevation="sm" className="p-4 sm:p-5">
    <section aria-labelledby={headingId}>
      <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
        <h3 id={headingId} className="text-base font-semibold text-text-primary">Follow-up Notes</h3>
        {action}
      </div>
      {notes.length
        ? <div className="mt-4 space-y-4">
            {notes.map((note) => <FollowUpNoteCard key={note.id} note={note} />)}
          </div>
        : <p className="mt-4 text-sm text-text-muted">No follow-up notes yet</p>}
    </section>
  </Card>;
}

function FollowUpNoteCard({ note }: { note: OpenSelectedPhase["followUpNotes"][number] }) {
  return <article className="rounded-md border border-border p-3">
    <p className="text-sm text-text-muted">
      {note.authorName} · <span className="font-mono">{formatDateTime(note.submittedAt)}</span>
    </p>
    <div className="mt-3 space-y-3">
      {note.answers.map((answer) => <div key={answer.key}>
        <h4 className="text-sm font-semibold text-success">{FOLLOW_UP_QUESTION_TEXT.get(answer.key)}</h4>
        <blockquote className="mt-2 whitespace-pre-wrap border-l-2 border-info bg-bg-card-alt p-3 text-sm text-text-primary">
          {answer.answer}
        </blockquote>
      </div>)}
    </div>
  </article>;
}

function AdminSubmittedNotes({ notes, questions, closed, archived = false }: {
  notes: NonNullable<OpenSelectedPhase["notes"]>;
  questions: OpenSelectedPhase["questions"];
  closed: boolean;
  archived?: boolean;
}) {
  const questionText = new Map(questions.map((question) => [question.questionId, question.text]));
  const submittedAt = notes.firstSubmittedAt ?? notes.lastEditedAt;
  return <>
    <p className="mt-4 text-sm text-text-muted">
      {notes.authorName ? `Submitted by ${notes.authorName} on ` : "Submitted on "}
      <span className="font-mono">{formatDateTime(submittedAt)}</span>
    </p>
    <div className="mt-4 space-y-4">
      {(notes.answers ?? []).map((answer) => <div key={answer.questionId}>
        <h4 className="text-sm font-semibold text-success">
          {questionText.get(answer.questionId) ?? answer.question}
        </h4>
        <blockquote className="mt-2 whitespace-pre-wrap border-l-2 border-info bg-bg-card-alt p-3 text-sm text-text-primary">
          {answer.answer}
        </blockquote>
      </div>)}
      <SubmittedChallengeCategories codes={notes.challengeCategories ?? []} headingLevel={4} />
    </div>
    {archived
      ? <AdminInfoAlert icon={Archive} title="Archived Phase">
          Notes in an Archived Phase cannot be changed, by the Mentor or anyone else.
        </AdminInfoAlert>
      : closed
        ? <AdminInfoAlert icon={Lock} title="Closed Phase">
            Notes in a Closed Phase cannot be changed, by the Mentor or anyone else.
          </AdminInfoAlert>
        : <AdminInfoAlert icon={Lock} title="Read-only for Admins">
            Only the author while currently assigned can edit submitted Notes.
          </AdminInfoAlert>}
  </>;
}

function AdminInfoAlert({ icon: Icon, title, children }: {
  icon: LucideIcon;
  title: string;
  children: ReactNode;
}) {
  return <div className="mt-4 flex items-start gap-3 rounded-md bg-info-bg p-3 text-sm text-text-secondary">
    <Icon aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-text-muted" />
    <div>
      <p className="font-semibold text-text-primary">{title}</p>
      <p>{children}</p>
    </div>
  </div>;
}

function PhaseHeading({ phase }: { phase: OpenSelectedPhase }) {
  return <section aria-labelledby="phase-heading">
    <h2 id="phase-heading" className="text-xl font-semibold text-text-primary">Phase {phase.number} - {phase.title}</h2>
    {!phase.closed && <p className="mt-1 text-sm text-text-muted">
      Prep material stays read-only. Complete Notes after the offline conversation.
    </p>}
  </section>;
}

function ContextSourceBadge({ context }: { context: OpenSelectedPhase["context"] }) {
  if ("missing" in context) {
    return context.missing === "Profile unavailable"
      ? <Badge variant="warning" className="shrink-0">Student Profile unavailable</Badge>
      : <Badge variant="default" className="shrink-0">No source available</Badge>;
  }
  const icons = { "Student Profile": Sparkles, "Historical notes": Archive } as const;
  const Icon = context.label in icons ? icons[context.label as keyof typeof icons] : History;
  return <Badge variant="info" className="shrink-0 gap-1">
    <Icon aria-hidden="true" className="h-3 w-3" />
    {context.label}
  </Badge>;
}

function StudentContext({ context }: { context: OpenSelectedPhase["context"] }) {
  return <section aria-labelledby="context-heading">
    <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
      <h2 id="context-heading" className="text-sm font-bold uppercase text-text-primary">Student Context</h2>
      <ContextSourceBadge context={context} />
    </div>
    {contextSourceIsProfile(context) && <ProfileRegenerationStatus
      regeneration={context.regeneration ?? null}
    />}
    <StudentContextBody context={context} />
  </section>;
}

function StudentContextBody({ context }: { context: OpenSelectedPhase["context"] }) {
  if ("missing" in context) return <p className="pt-4 text-sm text-text-muted">{context.missing}</p>;
  return <div className="space-y-4 pt-4">
    <dl className="space-y-4">
      {context.items.map((item, index) => <div key={`${item.label}-${index}`}>
        <dt className="text-sm font-semibold text-success">{item.label}</dt>
        <dd className="mt-1 whitespace-pre-wrap text-sm leading-6 text-text-primary">{item.content}</dd>
      </div>)}
    </dl>
    {context.challengeCategories && <SubmittedChallengeCategories codes={context.challengeCategories} />}
    {context.lastUpdatedAt && <p className="font-mono text-xs text-text-muted">
      Last updated {formatDate(context.lastUpdatedAt)}
    </p>}
  </div>;
}

function PostSessionNotes({
  phase, scope, readOnly, dictation, phaseReplaced, isPhaseReplaced, replacedHref, showReplacedAlert,
  refresh, unacceptedTracker, onSubmitted, onClosedWhileWriting, onReplacedWhileWriting,
}: {
  phase: OpenSelectedPhase;
  scope: DictationRouteScope;
  readOnly: boolean;
  dictation: SharedDictationAvailability;
  phaseReplaced: boolean;
  isPhaseReplaced: () => boolean;
  replacedHref: string | null;
  showReplacedAlert: boolean;
  refresh: PhaseRefreshCoordinator;
  unacceptedTracker: ReplacedUnacceptedTracker;
  onSubmitted: () => void;
  onClosedWhileWriting: () => void;
  onReplacedWhileWriting: (currentPhaseId: number | null) => void;
}) {
  const [visibleNotesOverride, setVisibleNotes] = useState<OpenSelectedPhase["notes"] | undefined>();
  const visibleNotes = visibleNotesOverride === undefined ? phase.notes : visibleNotesOverride;
  const { studentId, schoolCode, academicYear, programId } = scope;
  const apiUrl = `/api/holistic-mentorship/students/${studentId}/phases/${phase.phaseId}?${new URLSearchParams({
    school_code: schoolCode,
    academic_year: academicYear,
    program_id: String(programId),
  })}`;

  const refreshNotesMetadata = useCallback((submitted: boolean) => {
    if (submitted) onSubmitted();
    if (isPhaseReplaced()) return;
    void fetch(apiUrl, { cache: "no-store" })
      .then((response) => response.ok ? response.json() : null)
      .then((detail: HolisticStudentPhaseDetail | null) => {
        if (!detail || isPhaseReplaced()) return;
        const selected = selectedOpenPhase(detail);
        if (selected?.phaseId === phase.phaseId) setVisibleNotes(selected.notes);
      })
      .catch(() => undefined);
  }, [apiUrl, isPhaseReplaced, onSubmitted, phase.phaseId]);

  return <section aria-labelledby="notes-heading">
    <Card elevation="sm" className="space-y-4 p-4 sm:p-5">
      <PostSessionNotesEditor key={`${phase.phaseId}-${phase.mappingId}-${phase.revision}`}
        studentId={studentId} phaseId={phase.phaseId} phaseRevision={phase.revision}
        mappingId={phase.mappingId!} notesRevision={phase.notesRevision} schoolCode={schoolCode}
        academicYear={academicYear} programId={programId}
        editable={!readOnly && phase.canEditNotes} phaseClosed={phase.closed}
        phaseReplaced={phaseReplaced} isPhaseReplaced={isPhaseReplaced}
        replacedHref={replacedHref} showReplacedAlert={showReplacedAlert}
        refresh={refresh} unacceptedTracker={unacceptedTracker}
        questions={phase.questions} notes={phase.notes} timestampNotes={visibleNotes}
        onNotesSaved={refreshNotesMetadata} onClosedWhileWriting={onClosedWhileWriting}
        onReplacedWhileWriting={onReplacedWhileWriting} dictation={dictation} />
    </Card>
  </section>;
}

function NotesTimestamp({ notes, phaseClosed = false }: {
  notes: NonNullable<OpenSelectedPhase["notes"]>;
  phaseClosed?: boolean;
}) {
  const submitted = notes.firstSubmittedAt
    ? `${notes.authorName ? `Submitted by ${notes.authorName} on ` : "Submitted "}${formatDate(notes.firstSubmittedAt)}`
    : phaseClosed ? "Draft, not submitted before this Phase closed" : "Draft saved";
  return <p className="mt-1 font-mono text-xs text-text-muted">{submitted}{` | Last edited ${formatDate(notes.lastEditedAt)}`}</p>;
}
