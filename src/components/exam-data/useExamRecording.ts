// Recording on the Exam Data Tab (#613): the saves an edit account makes and
// the drafts that exist only in this browser. A client hook: used only by the
// tab's client components. One save is one POST to the
// write endpoint; its answer (the Student's entries read fresh) replaces what
// the tab holds for that Student, so tiles and cards are recomputed without
// any reload or polling.
import { useCallback, useState } from "react";

import type {
  ExamApplicationSaveRequest,
  ExamApplicationSaveResponse,
  ExamDataStudent,
} from "@/types/exam-data";

/**
 * A row where the user chose Applied and no valid number is saved for what
 * the field holds. It shows as Applied, counts as Not recorded, and never
 * reaches the server: the server keeps the last saved entry until a save
 * succeeds.
 */
export type DuplicateProblem = { usedFor: string } | { usedBy: string };

export interface ExamDraft {
  /** What the number field holds. */
  number: string;
  /** Why it is not saved: nothing typed, the save failed, or the number is already used (for another exam or by another student). */
  problem: "missing" | "failed" | DuplicateProblem;
}

/** What the browser alone knows about one Student's row for one NVS Exam. */
export interface RowState {
  draft?: ExamDraft;
  saving?: boolean;
  /** Error shown in the Status cell when a Not applied, reason or clear save fails or is refused. */
  error?: string;
}

/** One row's state and the saves its controls make. */
export interface RowRecording {
  state: RowState;
  chooseApplied: () => void;
  chooseNotApplied: () => void;
  /** The number field was left (blur or Enter) holding `text`. */
  saveNumber: (text: string) => void;
  /** The reason field was left (blur or Enter) holding `text`. */
  saveReason: (text: string) => void;
  clear: () => void;
}

export interface ExamRecordingState {
  /** Whether this Student's row for this NVS Exam is a draft. */
  isDraft: (examId: number, student: ExamDataStudent) => boolean;
  /**
   * Whether that draft still needs an application number: none typed, or one
   * already used for another exam. A draft whose save failed (a server or
   * network error, the number itself fine) does not: its row says to try again.
   */
  needsNumber: (examId: number, student: ExamDataStudent) => boolean;
  forRow: (examId: number, student: ExamDataStudent) => RowRecording;
}

const GENERIC_SAVE_ERROR = "Couldn't save. Please try again.";
const PROTECTED_RECORD_ERROR = "This entry has extra exam details from another screen and can't be cleared here";

type SaveOutcome =
  | { ok: true }
  | { ok: false; duplicate?: DuplicateProblem; protectedMessage?: string };

const rowKey = (examId: number, studentId: number) => `${examId}:${studentId}`;

const EMPTY_DRAFT: ExamDraft = { number: "", problem: "missing" };

export function useExamRecording({
  schoolUdise,
  onSaved,
  reloadStudent,
}: {
  schoolUdise: string;
  /** A save succeeded: the Student's entries as the server now holds them. */
  onSaved: (student: ExamApplicationSaveResponse["student"]) => void;
  /** A save failed: nothing is assumed saved, so read the Student's entries again. */
  reloadStudent: (studentId: number) => void;
}): ExamRecordingState {
  const [rows, setRows] = useState<Record<string, RowState>>({});

  const send = useCallback(
    async (request: ExamApplicationSaveRequest): Promise<SaveOutcome> => {
      try {
        const response = await fetch(`/api/school/${encodeURIComponent(schoolUdise)}/exam-data/applications`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(request),
        });
        if (response.ok) {
          onSaved(((await response.json()) as ExamApplicationSaveResponse).student);
          return { ok: true };
        }
        if (response.status === 409) {
          const refusal = (await response.json().catch(() => null)) as {
            code?: string;
            error?: string;
            usedFor?: string;
            usedBy?: string;
          } | null;
          if (refusal?.code === "duplicate_application_number") {
            const duplicate: DuplicateProblem = refusal.usedBy
              ? { usedBy: refusal.usedBy }
              : { usedFor: refusal.usedFor || "another exam" };
            return { ok: false, duplicate };
          }
          if (refusal?.code === "protected_exam_record") {
            return { ok: false, protectedMessage: refusal.error || PROTECTED_RECORD_ERROR };
          }
        }
        return { ok: false };
      } catch {
        return { ok: false };
      }
    },
    [schoolUdise, onSaved],
  );

  const forRow = (examId: number, student: ExamDataStudent): RowRecording => {
    const key = rowKey(examId, student.id);
    const state = rows[key] ?? {};
    const entry = student.applications[examId];
    const set = (next: RowState) => setRows((previous) => ({ ...previous, [key]: next }));

    /** One save. A refusal leaves the row as `onRefused` says; anything but a known 409 refusal also reloads the Student. */
    const save = async (
      request: Omit<ExamApplicationSaveRequest, "studentId" | "examId">,
      onRefused: (outcome: Extract<SaveOutcome, { ok: false }>) => RowState,
    ) => {
      set({ ...state, saving: true, error: undefined });
      const outcome = await send({ studentId: student.id, examId, ...request });
      if (outcome.ok) {
        set({});
        return;
      }
      set(onRefused(outcome));
      if (outcome.duplicate == null && outcome.protectedMessage == null) reloadStudent(student.id);
    };

    return {
      state,
      chooseApplied: () => {
        if (state.draft || entry?.status === "applied") return;
        // JEE Mains: the other session already holds the number both share, so
        // Applied saves at once. No number is sent: the server uses the row's.
        const shared = student.sharedNumbers[examId];
        if (shared) {
          void save({ status: "applied" }, ({ duplicate }) => ({
            draft: { number: shared, problem: duplicate ?? "failed" },
          }));
          return;
        }
        // Otherwise Applied is saved only with a number: until then the row is a draft.
        set({ draft: EMPTY_DRAFT });
      },
      chooseNotApplied: () => {
        if (entry?.status === "not_applied") {
          // Already what the server holds: only the draft or prior error, if any, goes.
          if (state.draft || state.error) set({});
          return;
        }
        void save({ status: "not_applied" }, ({ protectedMessage }) => ({
          error: protectedMessage ?? GENERIC_SAVE_ERROR,
        }));
      },
      saveNumber: (text) => {
        const number = text.trim();
        if (!number) {
          set({ draft: EMPTY_DRAFT });
          return;
        }
        if (!state.draft && entry?.status === "applied" && entry.applicationNumber === number) return;
        // A number already refused as a duplicate is not sent again unchanged.
        if (state.draft && typeof state.draft.problem === "object" && state.draft.number === number) return;
        void save({ status: "applied", applicationNumber: number }, ({ duplicate }) => ({
          draft: { number, problem: duplicate ?? "failed" },
        }));
      },
      saveReason: (text) => {
        const reason = text.trim() || null;
        if (entry?.status !== "not_applied" || (entry.reason ?? null) === reason) return;
        void save({ status: "not_applied", reason }, ({ protectedMessage }) => ({
          error: protectedMessage ?? GENERIC_SAVE_ERROR,
        }));
      },
      clear: () => {
        if (!entry) {
          // Nothing is saved: only the draft goes.
          set({});
          return;
        }
        void save({ status: "not_recorded" }, ({ protectedMessage }) => ({
          draft: state.draft,
          error: protectedMessage ?? GENERIC_SAVE_ERROR,
        }));
      },
    };
  };

  return {
    isDraft: (examId, student) => rows[rowKey(examId, student.id)]?.draft != null,
    needsNumber: (examId, student) => {
      const draft = rows[rowKey(examId, student.id)]?.draft;
      return draft != null && draft.problem !== "failed";
    },
    forRow,
  };
}
