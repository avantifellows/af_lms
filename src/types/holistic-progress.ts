import type { HolisticChallengeCategoryCode } from "@/lib/holistic-challenge-categories";

export type HolisticProgress = "pending" | "completed" | "skipped" | "no_active_phase";

// Progress dropdown values: assigned-Mentee progress, or the Unassigned Student list.
export type HolisticProgressFilter = HolisticProgress | "unassigned";

export type HolisticProgressCoverage = { eligible: number; assigned: number; unassigned: number };

export type HolisticPhaseAvailability = "active" | "closed" | "locked" | "archived";

export type HolisticProgressPhaseOption = {
  id: number;
  number: number;
  title: string;
  grade: 11 | 12;
  state: "open" | "locked" | "archived";
};

export type HolisticAssignedProgressRow = {
  studentId: number;
  studentName: string;
  externalStudentId: string | null;
  grade: 11 | 12;
  schoolName: string;
  schoolCode: string;
  mentorName: string;
  mentorEmail: string | null;
  phaseId: number | null;
  phaseNumber: number | null;
  phaseTitle: string | null;
  /** "closed": opened, but a later Phase of the Grade is now Active; "archived": replaced (#614). */
  phaseState: HolisticPhaseAvailability | null;
  progress: HolisticProgress;
  completedAt: string | null;
  notesAuthor: string | null;
  notesAuthorEmail: string | null;
  notesLastEditedAt: string | null;
  answers: Array<{ position: number; question: string; answer: string }>;
  // Submitted Notes only, catalogue order; empty for drafts, no Notes or Notes without Challenge Categories.
  challengeCategories: HolisticChallengeCategoryCode[];
};

export type HolisticUnassignedProgressRow = {
  progress: "unassigned";
  studentId: number;
  studentName: string;
  externalStudentId: string | null;
  grade: 11 | 12;
  schoolName: string;
  schoolCode: string;
  activePhaseId: number | null;
};

export type HolisticProgressRow = HolisticAssignedProgressRow | HolisticUnassignedProgressRow;
