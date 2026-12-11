import { LATEST_EXAM_YEAR } from "@/lib/competitive-exams";
import { CURRENT_ACADEMIC_YEAR } from "@/lib/constants";
import { listNvsExams } from "@/lib/nvs-exam-list";
import { compareNvsExams, isInToRecord, nvsExamName } from "@/lib/nvs-exam-rules";
import type { ExamDataResponse } from "@/types/exam-data";

// Exam Data loader (#613): the Exam Data Tab's read model. Server-only.

/** The tab's read model for `today` (IST date). Visible NVS Exams only, in list order. */
export async function loadExamData({ canEdit, today }: { canEdit: boolean; today: string }): Promise<ExamDataResponse> {
  const exams = (await listNvsExams(LATEST_EXAM_YEAR))
    .filter((exam) => exam.visible)
    .sort(compareNvsExams)
    .map((exam) => ({
      id: exam.id,
      name: nvsExamName(exam.examName, exam.session),
      examPreparingFor: exam.examPreparingFor,
      opensOn: exam.opensOn,
      closesOn: exam.closesOn,
      inToRecord: isInToRecord(exam, today),
    }));
  return { examYear: LATEST_EXAM_YEAR, academicYear: CURRENT_ACADEMIC_YEAR, today, canEdit, exams };
}
