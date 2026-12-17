"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Download, Plus, Upload } from "lucide-react";
import StudentTable, {
  type Grade,
  type Student,
  type StudentTableHandle,
} from "@/components/StudentTable";
import EnrollmentStatsCards, {
  type ProgramStats,
} from "./EnrollmentStatsCards";
import {
  buildProgramStats,
  studentDroppedFromProgram,
  studentHasCurrentProgram,
  studentInProgram,
} from "@/lib/enrollment-stats";
import {
  formatExamPreparingFor,
  matchesStreamFilter,
  matchesStudentSearch,
  NO_STREAM,
  streamFilterOptions,
} from "@/lib/stream-rules";
import {
  buildDataCompleteness,
  filterLabelFor,
  studentMatchesCompletenessFilter,
  type CompletenessFilterKey,
  type DocumentTypesByStudentId,
} from "@/lib/data-completeness";
import {
  buildNvsDataCompleteness,
  studentMatchesRequiredDetailsFilter,
} from "@/lib/required-details";
import DataCompletenessTable from "./DataCompletenessTable";
import NvsDataCompleteness from "./NvsDataCompleteness";
import type { Batch } from "@/components/EditStudentModal";
import { PROGRAM_IDS } from "@/lib/constants";
import {
  ACTIVE_REGISTRATION_MODE,
  PHONE_REGISTRATION_MODE,
  type RegistrationMode,
} from "@/lib/registration-mode";
import { Button, Modal } from "@/components/ui";
import type { G10Board } from "@/lib/g10-boards";
import type { InterventionFlag } from "@/lib/intervention-flag-types";
import AddStudentModal from "./AddStudentModal";
import InterventionFlagModal from "./InterventionFlagModal";
import BulkStudentUploadModal from "./BulkStudentUploadModal";

// NVS Schools fill details in on phones, so there its filters and actions are
// 44px tall, the style guide's minimum. Physical centres keep today's sizes.
const TAPPABLE_ON_PHONE =
  "max-sm:[&_button]:min-h-[44px] max-sm:[&_input]:min-h-[44px] max-sm:[&_select]:min-h-[44px]";

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} ${res.status}`);
  return (await res.json()) as T;
}

function groupFlagsByStudent(flags: InterventionFlag[]) {
  const byStudent = new Map<string, InterventionFlag[]>();
  for (const flag of flags) {
    const list = byStudent.get(flag.student_pk_id) ?? [];
    list.push(flag);
    byStudent.set(flag.student_pk_id, list);
  }
  return byStudent;
}

/** `?flag=<id>` as a flag id, or null when absent or not a positive integer. */
function parseFlagParam(raw: string | null): number | null {
  if (!raw || !/^\d+$/.test(raw)) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * The Student and programme card a `?flag=<id>` deep link opens: the flag must
 * be in the loaded flags and its Student on a non-NVS card (the JNV NVS card
 * hides flags), otherwise null.
 */
function findFlagDeepLinkTarget(
  flagId: number,
  flagsByStudent: Map<string, InterventionFlag[]>,
  programs: ProgramStats[],
  students: Student[],
): { programId: number; student: Student } | null {
  const flag = [...flagsByStudent.values()].flat().find((f) => f.id === flagId);
  if (!flag) return null;
  for (const student of students) {
    if (student.student_pk_id !== flag.student_pk_id) continue;
    const program = programs.find(
      (p) => p.id !== PROGRAM_IDS.NVS && studentInProgram(student, p.id),
    );
    if (program) return { programId: program.id, student };
  }
  return null;
}

interface EnrollmentActionsProps {
  showAddStudent: boolean;
  showDownloadList: boolean;
  onBulkUpload: () => void;
  onDownloadList: () => void;
  onAddStudent: () => void;
}

/**
 * The roster action buttons, always as one group in one order (Bulk Upload,
 * Download List, Add Student) so filters, search text and the count line
 * can't reflow them.
 */
function EnrollmentActions({
  showAddStudent,
  showDownloadList,
  onBulkUpload,
  onDownloadList,
  onAddStudent,
}: EnrollmentActionsProps) {
  if (!showAddStudent && !showDownloadList) return null;
  return (
    <div
      role="group"
      aria-label="Student actions"
      className="ml-auto flex flex-wrap items-center gap-3 sm:gap-4"
    >
      {showAddStudent && (
        <Button type="button" size="sm" variant="secondary" onClick={onBulkUpload}>
          <Upload className="h-4 w-4" aria-hidden="true" />
          Bulk Upload
        </Button>
      )}
      {showDownloadList && (
        <Button type="button" size="sm" variant="secondary" onClick={onDownloadList}>
          <Download className="h-4 w-4" aria-hidden="true" />
          Download List
        </Button>
      )}
      {showAddStudent && (
        <Button type="button" size="sm" onClick={onAddStudent}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add Student
        </Button>
      )}
    </div>
  );
}

interface Props {
  programs: ProgramStats[];
  activeStudents: Student[];
  dropoutStudents: Student[];
  canEdit: boolean;
  canEditStudent: boolean;
  canDropoutStudent?: boolean;
  dropoutProgramIds?: number[];
  canAddStudent: boolean;
  /** NVS Download List; defaults to canAddStudent (PMU roles keep it when read_only). */
  canDownloadList?: boolean;
  userProgramIds: number[] | null;
  isAdmin: boolean;
  grades: Grade[];
  /** The G10 Board list, for JNV NVS. */
  g10Boards?: G10Board[];
  batches: Batch[];
  nvsStreams: string[];
  /** School UDISE used by the student write and export routes. */
  schoolUdise: string;
  /** School code/UDISE used to fetch document status and intervention flags. */
  schoolCode: string;
  /**
   * The roster's exam-registration read failed, so `exam_records` is absent
   * everywhere and means nothing. The completeness table's Exams row says so
   * instead of counting every expected Student as unregistered (#468).
   */
  examRecordsFailed?: boolean;
  /** Code-controlled Registration Mode; defaults to the active mode. */
  registrationMode?: RegistrationMode;
}

// fallow-ignore-next-line complexity
export default function EnrollmentTabContent({
  programs,
  activeStudents,
  dropoutStudents,
  canEdit,
  canEditStudent,
  canDropoutStudent = false,
  dropoutProgramIds,
  canAddStudent,
  canDownloadList = canAddStudent,
  userProgramIds,
  isAdmin,
  grades,
  g10Boards,
  batches,
  nvsStreams,
  schoolUdise,
  schoolCode,
  examRecordsFailed = false,
  registrationMode = ACTIVE_REGISTRATION_MODE,
}: Props) {
  const phoneMode = registrationMode === PHONE_REGISTRATION_MODE;
  const router = useRouter();
  const [selectedId, setSelectedId] = useState<number | null>(
    programs[0]?.id ?? null,
  );
  const [selectedGrade, setSelectedGrade] = useState<string>("all");
  const [selectedStream, setSelectedStream] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [createdStudentId, setCreatedStudentId] = useState<string | null>(null);
  const [createdPenNumber, setCreatedPenNumber] = useState<string | null>(null);
  const [createdOpen, setCreatedOpen] = useState(false);
  const selectedProgramId = programs.some(
    (program) => program.id === selectedId,
  )
    ? selectedId
    : (programs[0]?.id ?? null);

  // Intervention flags mirror students access (lib/intervention-flags): anyone
  // on this tab can see students, so they see flags; changing them needs
  // students edit. The API enforces the same rule.
  // The JNV NVS card hides flags entirely (UI only; the API is unchanged).
  const canUseInterventionFlags = selectedProgramId !== PROGRAM_IDS.NVS;
  const canEditInterventionFlags = canUseInterventionFlags && canEdit;

  // Which Data completeness view this Program gets: JNV NVS counts its 13
  // Required Details (#645); every other Program gets the physical-centre table
  // (#468), whose documents and exam registrations NVS does not collect
  // (#433, #434).
  const isNvsSelected = selectedProgramId === PROGRAM_IDS.NVS;
  const showCompleteness = selectedProgramId != null && !isNvsSelected;

  // Document types on file for the whole School, in one read (#468). null until
  // it lands, so the Documents row says it is loading rather than reporting
  // every Student as missing everything.
  const [documents, setDocuments] = useState<DocumentTypesByStudentId | null>(
    null,
  );
  const [documentsError, setDocumentsError] = useState(false);
  // Bumped after a save/upload in the roster so the documents are read again
  // and the table updates without a full page reload.
  const [documentsReloadKey, setDocumentsReloadKey] = useState(0);

  useEffect(() => {
    if (!showCompleteness) return;
    let cancelled = false;
    fetchJson<{ documents: DocumentTypesByStudentId }>(
      `/api/schools/${encodeURIComponent(schoolCode)}/document-status`,
    )
      .then((data) => {
        if (cancelled) return;
        setDocuments(data.documents ?? {});
        setDocumentsError(false);
      })
      .catch(() => {
        if (cancelled) return;
        // `documents` is left alone deliberately. Null (nothing read yet)
        // keeps the Documents row pending rather than counting every Student
        // as missing all seven, and a populated map survives a failed refetch
        // after an upload instead of blanking a table the PM is reading.
        setDocumentsError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [schoolCode, documentsReloadKey, showCompleteness]);

  // Intervention flags for the school, keyed by student_pk_id (newest first).
  const [flagsByStudent, setFlagsByStudent] = useState<
    Map<string, InterventionFlag[]>
  >(new Map());
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const [flagStudent, setFlagStudent] = useState<Student | null>(null);
  const [flagsLoaded, setFlagsLoaded] = useState(false);
  const flagsUrl = `/api/schools/${encodeURIComponent(schoolCode)}/intervention-flags`;

  // `?flag=<id>` (the Visit Summary School page links here) opens that flag's
  // Student once the flags load. Consumed once, so closing the dialog or a
  // later reload never reopens it; an id not in the loaded flags is ignored.
  const searchParams = useSearchParams();
  const hasFlagParam = searchParams.has("flag");
  const [deepLinkFlagId, setDeepLinkFlagId] = useState(() =>
    parseFlagParam(searchParams.get("flag")),
  );
  // Once consumed (or when the id isn't a valid flag id), drop `flag` from the
  // URL. SchoolTabs remounts this tab on every return to it, and a `flag` left
  // in the URL would reopen the dialog each time. Written with the history API,
  // like SchoolTabs' tab switch: no server round trip, no scroll jump, and
  // every other param (tab, grade, …) is kept as it stands now.
  useEffect(() => {
    if (deepLinkFlagId != null || !hasFlagParam) return;
    const params = new URLSearchParams(window.location.search);
    if (!params.has("flag")) return;
    params.delete("flag");
    const qs = params.toString();
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`,
    );
  }, [deepLinkFlagId, hasFlagParam]);
  if (deepLinkFlagId != null && flagsLoaded) {
    setDeepLinkFlagId(null);
    const target = findFlagDeepLinkTarget(deepLinkFlagId, flagsByStudent, programs, [
      ...activeStudents,
      ...dropoutStudents,
    ]);
    if (target) {
      setSelectedId(target.programId);
      setFlagStudent(target.student);
    }
  }

  useEffect(() => {
    if (!canUseInterventionFlags) return;
    let cancelled = false;
    fetchJson<{ flags: InterventionFlag[] }>(flagsUrl)
      .then((data) => {
        if (cancelled) return;
        setFlagsByStudent(groupFlagsByStudent(data.flags ?? []));
        setFlagsLoaded(true);
      })
      // A failed fetch leaves the roster usable, just without flag markers.
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [canUseInterventionFlags, flagsUrl]);

  // Called by the flag dialog after a write (or a 409) and awaited, so the
  // dialog only leaves its saving state once it shows the refreshed flag.
  const reloadFlags = useCallback(async () => {
    try {
      const data = await fetchJson<{ flags: InterventionFlag[] }>(flagsUrl);
      setFlagsByStudent(groupFlagsByStudent(data.flags ?? []));
    } catch {
      // Keep the current flags; the next page load refetches.
    }
  }, [flagsUrl]);

  const openFlagStudentIds = useMemo(() => {
    const ids = new Set<string>();
    for (const [id, flags] of flagsByStudent) {
      if (flags.some((flag) => flag.status === "open")) ids.add(id);
    }
    return ids;
  }, [flagsByStudent]);

  const filteredActive = useMemo(() => {
    if (selectedProgramId == null) return [];
    return activeStudents.filter((s) =>
      studentHasCurrentProgram(s, selectedProgramId),
    );
  }, [activeStudents, selectedProgramId]);

  const filteredDropouts = useMemo(() => {
    if (selectedProgramId == null) return [];
    return dropoutStudents.filter((s) =>
      studentDroppedFromProgram(s, selectedProgramId),
    );
  }, [dropoutStudents, selectedProgramId]);

  // Roster search is NVS-only; it narrows the table, the filter dropdown counts,
  // the Data completeness section, "Showing X of Y" and Download List but not the
  // program-card counts.
  const rosterSearch = isNvsSelected ? searchQuery : "";

  // JNV NVS: a dropdown counts only the Students its own options can lead to,
  // those the other filters leave (#645). Other Programs count everyone.
  const gradeCounted = useMemo(
    () =>
      isNvsSelected
        ? filteredActive.filter(
            (s) =>
              matchesStreamFilter(s.stream, selectedStream) &&
              matchesStudentSearch(s, rosterSearch),
          )
        : filteredActive,
    [filteredActive, isNvsSelected, selectedStream, rosterSearch],
  );
  const streamCounted = useMemo(
    () =>
      isNvsSelected
        ? filteredActive.filter(
            (s) =>
              (selectedGrade === "all" || s.grade === Number(selectedGrade)) &&
              matchesStudentSearch(s, rosterSearch),
          )
        : filteredActive,
    [filteredActive, isNvsSelected, selectedGrade, rosterSearch],
  );

  // Grades present in the selected program's active students, for the filter
  // dropdown. The pills + table both react to the selected grade. Every grade
  // stays listed at a count of 0, so the selected one never disappears.
  const gradeOptions = useMemo(() => {
    const counts = new Map<number, number>();
    for (const s of filteredActive) {
      if (s.grade != null) counts.set(s.grade, 0);
    }
    for (const s of gradeCounted) {
      if (s.grade != null) counts.set(s.grade, (counts.get(s.grade) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([grade, count]) => ({ grade, count }))
      .sort((a, b) => a.grade - b.grade);
  }, [filteredActive, gradeCounted]);

  // NVS speaks "Exam Preparing For": the same stream filter, formatted labels.
  const streamOptions = useMemo(() => {
    const { options, noStreamCount } = streamFilterOptions(filteredActive);
    const hasNoStream = noStreamCount > 0;
    if (!isNvsSelected) return { options, hasNoStream, noStreamCount };
    const countOf = (value: string) =>
      streamCounted.filter((s) => matchesStreamFilter(s.stream, value)).length;
    return {
      options: options
        .map(({ value }) => ({
          value,
          label: formatExamPreparingFor(value),
          count: countOf(value),
        }))
        .sort((a, b) => a.label.localeCompare(b.label)),
      hasNoStream,
      noStreamCount: countOf(NO_STREAM),
    };
  }, [filteredActive, isNvsSelected, streamCounted]);

  // Recompute the program pills scoped to the selected grade so every number
  // (total, gender, category) corresponds to the applied program + grade.
  const scopedPrograms = useMemo(() => {
    const scopedActive = activeStudents.filter(
      (student) =>
        (selectedGrade === "all" || student.grade === Number(selectedGrade)) &&
        matchesStreamFilter(student.stream, selectedStream),
    );
    return programs.map((p) => buildProgramStats(scopedActive, p.id));
  }, [programs, activeStudents, selectedGrade, selectedStream]);

  // Active students of the selected program after the grade, stream, and
  // roster search filters. Drives the flag count and the "Showing X of Y" hint.
  const gradeStreamActive = useMemo(
    () =>
      filteredActive.filter(
        (student) =>
          (selectedGrade === "all" ||
            student.grade === Number(selectedGrade)) &&
          matchesStreamFilter(student.stream, selectedStream) &&
          matchesStudentSearch(student, rosterSearch),
      ),
    [filteredActive, selectedGrade, selectedStream, rosterSearch],
  );
  const flaggedCount = gradeStreamActive.filter(
    (s) => s.student_pk_id && openFlagStudentIds.has(s.student_pk_id),
  ).length;
  const flagFilterOn = canUseInterventionFlags && flaggedOnly;

  // Data completeness counts `gradeStreamActive` — the Students the grade,
  // stream and (NVS) search filters leave — so tapping a chip narrows the roster
  // without rewriting the numbers above it.
  const completeness = useMemo(
    () => buildDataCompleteness(gradeStreamActive, documents),
    [gradeStreamActive, documents],
  );
  const nvsCompleteness = useMemo(
    () => (isNvsSelected ? buildNvsDataCompleteness(gradeStreamActive) : null),
    [isNvsSelected, gradeStreamActive],
  );
  const scopeNoun =
    selectedGrade === "all" ? "students" : `Grade ${selectedGrade} students`;

  const [completenessFilter, setCompletenessFilter] =
    useState<CompletenessFilterKey | null>(null);
  // The same rule as the counts on screen, so a chip opens what it counted.
  const matchesCompletenessFilter = useCallback(
    (student: Student, filter: CompletenessFilterKey) =>
      isNvsSelected
        ? studentMatchesRequiredDetailsFilter(student, filter)
        : studentMatchesCompletenessFilter(student, filter, documents),
    [isNvsSelected, documents],
  );

  // Keyed on `group_user_id`, the roster's own row key, not `student_pk_id`:
  // the roster LEFT JOINs `student`, so a row without a Student record still
  // shows on a card and is still counted by the chips. Keying on the record id
  // would count such a Student and then fail to list them.
  const completenessMatchIds = useMemo(() => {
    if (!completenessFilter) return null;
    const ids = new Set<string>();
    for (const student of gradeStreamActive) {
      if (matchesCompletenessFilter(student, completenessFilter)) {
        ids.add(student.group_user_id);
      }
    }
    return ids;
  }, [completenessFilter, gradeStreamActive, matchesCompletenessFilter]);

  const completenessCount = completenessMatchIds?.size ?? 0;

  // JNV NVS: a filter also clears when refreshed roster data (a save, an upload)
  // leaves it matching nobody, or takes the Program away. Only new data is
  // checked: typing a search may take the count to 0 and back.
  const [checkedRoster, setCheckedRoster] = useState({ activeStudents, isNvsSelected });
  if (
    checkedRoster.activeStudents !== activeStudents ||
    checkedRoster.isNvsSelected !== isNvsSelected
  ) {
    setCheckedRoster({ activeStudents, isNvsSelected });
    const programChanged = checkedRoster.isNvsSelected !== isNvsSelected;
    if (programChanged || (isNvsSelected && completenessCount === 0)) {
      setCompletenessFilter(null);
    }
  }

  // A filter is kept across a grade or stream change only while it still
  // matches someone; otherwise it clears itself, rather than leaving an empty
  // roster under a chip that is no longer on the table.
  const filterSurviving = (
    filter: CompletenessFilterKey | null,
    grade: string,
    stream: string,
  ): CompletenessFilterKey | null => {
    if (!filter) return null;
    const stillMatches = filteredActive.some(
      (student) =>
        (grade === "all" || student.grade === Number(grade)) &&
        matchesStreamFilter(student.stream, stream) &&
        matchesStudentSearch(student, rosterSearch) &&
        matchesCompletenessFilter(student, filter),
    );
    return stillMatches ? filter : null;
  };

  const changeGrade = (grade: string) => {
    setSelectedGrade(grade);
    setCompletenessFilter((filter) =>
      filterSurviving(filter, grade, selectedStream),
    );
  };

  const changeStream = (stream: string) => {
    setSelectedStream(stream);
    setCompletenessFilter((filter) =>
      filterSurviving(filter, selectedGrade, stream),
    );
  };

  const studentTable = useRef<StudentTableHandle>(null);
  // The chips count the active roster, so a JNV NVS chip opens the list it
  // narrows. The physical-centre table leaves the Dropout list open.
  const changeNvsFilter = (filter: CompletenessFilterKey | null) => {
    setCompletenessFilter(filter);
    if (filter) studentTable.current?.showActive();
  };

  const visibleActiveCount = gradeStreamActive.filter(
    (student) =>
      (!flagFilterOn ||
        (student.student_pk_id != null &&
          openFlagStudentIds.has(student.student_pk_id))) &&
      (completenessMatchIds == null ||
        completenessMatchIds.has(student.group_user_id)),
  ).length;
  const activeFilteredCount = visibleActiveCount;

  const showAddStudent = canAddStudent && selectedProgramId === PROGRAM_IDS.NVS;
  const showDownloadList = canDownloadList && selectedProgramId === PROGRAM_IDS.NVS;
  const showFilteredCount =
    selectedGrade !== "all" ||
    selectedStream !== "all" ||
    rosterSearch.trim() !== "" ||
    flagFilterOn ||
    completenessFilter != null;

  // NVS only. Carries every filter on screen, so the sheet holds the same list.
  // A form post keeps the search text (a name, a phone number) out of the web
  // address; the answer is a file, so the page stays where it is.
  const downloadList = () => {
    const filters: Record<string, string> = {};
    if (selectedGrade !== "all") filters.grade = selectedGrade;
    if (selectedStream !== "all") filters.stream = selectedStream;
    const search = rosterSearch.trim();
    if (search) filters.search = search;
    if (completenessFilter) filters.missing = completenessFilter;

    const form = document.createElement("form");
    form.method = "post";
    form.action = `/api/school/${encodeURIComponent(schoolUdise)}/students/export`;
    form.hidden = true;
    for (const [name, value] of Object.entries(filters)) {
      const input = document.createElement("input");
      input.type = "hidden";
      input.name = name;
      input.value = value;
      form.append(input);
    }
    document.body.append(form);
    form.submit();
    form.remove();
  };

  const closeCreatedModal = () => {
    setCreatedOpen(false);
    setCreatedStudentId(null);
    setCreatedPenNumber(null);
  };

  const handleAddAnother = () => {
    closeCreatedModal();
    setAddOpen(true);
  };

  const handleStudentCreated = (
    studentId: string | null,
    penNumber: string | null,
  ) => {
    setAddOpen(false);
    setCreatedStudentId(studentId);
    setCreatedPenNumber(penNumber);
    setCreatedOpen(true);
    router.refresh();
  };

  return (
    <>
      <Modal open={createdOpen} onClose={closeCreatedModal} className="p-0">
        <div className="border-b border-border px-5 py-4">
          <h2 className="text-lg font-semibold text-text-primary">
            {createdStudentId
              ? `Student successfully added with ${createdStudentId}`
              : "Student successfully added"}
          </h2>
        </div>
        <div className="px-5 py-4">
          <p className="text-sm text-text-secondary">
            {phoneMode
              ? "Parent phone number is the Student ID. Portal login remains Student ID + Date of Birth; enter the phone number as the Student ID."
              : createdStudentId && createdPenNumber
                ? "Student can login using either Student ID or PEN + DoB"
                : createdStudentId
                  ? "Student can login using their Student ID + DoB"
                  : "Student can login using their PEN + DoB"}
          </p>
        </div>
        <div className="flex justify-end gap-3 border-t border-border px-5 py-4">
          <Button type="button" variant="secondary" onClick={closeCreatedModal}>
            Close
          </Button>
          <Button type="button" onClick={handleAddAnother}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add another student
          </Button>
        </div>
      </Modal>
      {/* Filters, then the actions group pushed right (wrapping to its own
          line when both don't fit) — placed above the summary so it's clear the
          pills react to them. The count has its own reserved line below, so
          neither filters nor search text can reflow the actions. */}
      <div
        className={`flex flex-wrap items-center gap-3 sm:gap-4 ${isNvsSelected ? TAPPABLE_ON_PHONE : ""}`.trim()}
      >
        <div className="flex min-w-0 flex-wrap items-center gap-3 sm:gap-4">
          <label
            htmlFor="gradeFilter"
            className="text-sm font-medium text-gray-700"
          >
            Filter by Grade:
          </label>
          <select
            id="gradeFilter"
            value={selectedGrade}
            onChange={(e) => changeGrade(e.target.value)}
            className="rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-900 bg-white focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent/20"
          >
            <option value="all">All Grades ({gradeCounted.length})</option>
            {gradeOptions.map(({ grade, count }) => (
              <option key={grade} value={grade}>
                Grade {grade} ({count})
              </option>
            ))}
          </select>
          <label
            htmlFor="streamFilter"
            className="text-sm font-medium text-gray-700"
          >
            {isNvsSelected ? "Filter by Exam Preparing For:" : "Filter by Stream:"}
          </label>
          <select
            id="streamFilter"
            value={selectedStream}
            onChange={(event) => changeStream(event.target.value)}
            className="rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent/20"
          >
            <option value="all">All Streams ({streamCounted.length})</option>
            {streamOptions.options.map(({ value, label, count }) => (
              <option key={value} value={value}>
                {label} ({count})
              </option>
            ))}
            {streamOptions.hasNoStream && (
              <option value={NO_STREAM}>
                {isNvsSelected ? "Not set" : "No stream"} ({streamOptions.noStreamCount})
              </option>
            )}
          </select>
          {isNvsSelected && (
            <input
              type="search"
              aria-label="Search students"
              placeholder="Search name, Student ID, PEN, APAAR ID, phone"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent/20 sm:w-80"
            />
          )}
          {canUseInterventionFlags && (
            <label className="flex items-center gap-2 text-sm font-medium text-gray-700">
              <input
                type="checkbox"
                checked={flaggedOnly}
                onChange={(event) => setFlaggedOnly(event.target.checked)}
                className="h-4 w-4 rounded border-gray-300 text-accent focus:ring-accent/20"
              />
              Needs intervention only ({flaggedCount})
            </label>
          )}
        </div>
        <EnrollmentActions
          showAddStudent={showAddStudent}
          showDownloadList={showDownloadList}
          onBulkUpload={() => setBulkOpen(true)}
          onDownloadList={downloadList}
          onAddStudent={() => setAddOpen(true)}
        />
      </div>
      {/* Always rendered at one line's height so the cards and table below
          don't shift when a filter or search starts or clears. */}
      <p
        data-testid="enrollment-filtered-count"
        aria-live="polite"
        className="mb-4 mt-2 min-h-5 text-sm text-gray-500"
      >
        {showFilteredCount &&
          `Showing ${activeFilteredCount} of ${filteredActive.length} students`}
      </p>

      {selectedProgramId != null && (
        <EnrollmentStatsCards
          programs={scopedPrograms}
          selectedId={selectedProgramId}
          onSelect={(id) => {
            setSelectedId(id);
            setSelectedGrade("all");
            setSelectedStream("all");
            setSearchQuery("");
            setCompletenessFilter(null);
          }}
        />
      )}

      {showCompleteness && (
        <DataCompletenessTable
          completeness={completeness}
          activeFilter={completenessFilter}
          onFilterChange={setCompletenessFilter}
          activeFilterLabel={filterLabelFor(completeness, completenessFilter)}
          filteredCount={completenessCount}
          scopeNoun={scopeNoun}
          documentsError={documentsError}
          examsError={examRecordsFailed}
        />
      )}

      {nvsCompleteness && (
        <NvsDataCompleteness
          completeness={nvsCompleteness}
          activeFilter={completenessFilter}
          onFilterChange={changeNvsFilter}
          filteredCount={completenessCount}
          scopeNoun={scopeNoun}
        />
      )}

      <StudentTable
        ref={studentTable}
        students={filteredActive}
        dropoutStudents={filteredDropouts}
        canEdit={canEdit}
        canEditStudent={canEditStudent}
        canDropoutStudent={canDropoutStudent}
        selectedProgramId={selectedProgramId}
        dropoutProgramIds={dropoutProgramIds}
        userProgramIds={userProgramIds}
        isAdmin={isAdmin}
        grades={grades}
        g10Boards={g10Boards}
        batches={batches}
        nvsStreams={nvsStreams}
        selectedGrade={selectedGrade}
        onGradeChange={setSelectedGrade}
        selectedStream={selectedStream}
        searchQuery={rosterSearch}
        hideGradeFilterUI
        onDataChanged={() => setDocumentsReloadKey((k) => k + 1)}
        openFlagStudentIds={canUseInterventionFlags ? openFlagStudentIds : undefined}
        onOpenInterventionFlag={canUseInterventionFlags ? setFlagStudent : undefined}
        canRaiseInterventionFlag={canEditInterventionFlags}
        flaggedOnly={flagFilterOn}
        restrictToGroupUserIds={completenessMatchIds}
      />

      {flagStudent?.student_pk_id && (
        <InterventionFlagModal
          open
          onClose={() => setFlagStudent(null)}
          onChanged={reloadFlags}
          canEdit={canEditInterventionFlags}
          schoolCode={schoolCode}
          studentPkId={flagStudent.student_pk_id}
          studentName={
            [flagStudent.first_name, flagStudent.last_name]
              .filter(Boolean)
              .join(" ") || "Student"
          }
          flags={flagsByStudent.get(flagStudent.student_pk_id) ?? []}
        />
      )}

      <AddStudentModal
        open={addOpen}
        schoolUdise={schoolUdise}
        schoolCode={schoolCode}
        g10Boards={g10Boards}
        registrationMode={registrationMode}
        onClose={() => setAddOpen(false)}
        onCreated={handleStudentCreated}
      />
      <BulkStudentUploadModal
        open={bulkOpen}
        schoolUdise={schoolUdise}
        schoolCode={schoolCode}
        registrationMode={registrationMode}
        onClose={() => setBulkOpen(false)}
        onUploaded={() => router.refresh()}
      />
    </>
  );
}
