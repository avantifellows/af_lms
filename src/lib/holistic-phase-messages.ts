// Shared by the server (the Mentor write scope) and the Mentor screen, which
// recognises these refusals to stop saving. Keep it free of server-only imports.
export const HOLISTIC_PHASE_CLOSED_ERROR =
  "This Phase is closed. Notes can be added or changed only in the Active Phase.";

export const HOLISTIC_PHASE_REPLACED_ERROR =
  "This Phase was replaced. Notes can be added or changed only in the current Phase.";

// Returned (409) when an Admin confirms opening a Phase after the Phase that
// would close has changed, and recognised by Phase Setup, which then reloads.
export const HOLISTIC_CLOSING_PHASE_CHANGED_ERROR =
  "The Open Phases for this Grade changed while you were confirming, so nothing was opened. The Plan below is now up to date. Check it, then open the Phase again if you still want to.";

// Returned (409) when an Admin confirms replacing a Phase whose target is no
// longer its Grade's Active Phase (#614). Asking to confirm again would not help.
const REPLACE_TARGET_NOT_ACTIVE_SUFFIX =
  "is no longer the Active Phase, so this draft cannot replace it";

export function holisticReplaceTargetNotActiveError(phaseNumber: number): string {
  return `Phase ${phaseNumber} ${REPLACE_TARGET_NOT_ACTIVE_SUFFIX}`;
}

export function isHolisticReplaceTargetNotActiveError(error: string): boolean {
  return error.endsWith(REPLACE_TARGET_NOT_ACTIVE_SUFFIX);
}

// Returned (409) when a Replace confirmation named a Phase that does not match
// the draft's target (#614).
export const HOLISTIC_REPLACE_CONFIRMATION_STALE_ERROR =
  "The Phase being replaced changed while you were confirming, so nothing was replaced. The Plan below is now up to date. Check it, then replace again if you still want to.";

// Returned (409) when an Admin prepares a second Replacement Draft for a Phase (#614).
export const HOLISTIC_REPLACEMENT_ALREADY_EXISTS_ERROR =
  "A Replacement Draft already exists for this Phase";

// Waiting-draft and live-replacement refusals (#614).
export const HOLISTIC_WAITING_DRAFT_LOCK_ERROR =
  "Delete the waiting Replacement Draft before returning this Phase to Locked";

export const HOLISTIC_WAITING_DRAFT_GRADE_ERROR =
  "Delete the waiting Replacement Draft before changing this Phase's Grade";

export const HOLISTIC_WAITING_DRAFT_UNDO_ERROR =
  "Delete the waiting Replacement Draft first";

// Returned (422) when the waiting Replacement Draft was live before (undone)
// and therefore cannot be deleted (#614).
export const HOLISTIC_UNDONE_DRAFT_LOCK_ERROR =
  "A Replacement Draft that was live before is waiting on this Phase and cannot be deleted, so this Phase cannot return to Locked";

export const HOLISTIC_UNDONE_DRAFT_UNDO_ERROR =
  "A Replacement Draft that was live before is waiting on this Phase and cannot be deleted, so this replacement cannot be undone";

export const HOLISTIC_UNDONE_DRAFT_GRADE_ERROR =
  "A Replacement Draft that was live before is waiting on this Phase and cannot be deleted, so this Phase's Grade cannot be changed";

export const HOLISTIC_REPLACEMENT_LOCK_ERROR =
  "A replacement Phase cannot return to Locked; use Undo replacement instead";
