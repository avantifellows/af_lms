import { NextResponse } from "next/server";
import { withSessionRead } from "@/lib/performance-session-request";
import { getStudentQuestionLevelData } from "@/lib/bigquery";
import type { StudentQuestionLevelData } from "@/types/quiz";

export const GET = withSessionRead(
  "Student questions",
  "Failed to fetch student question-level data",
  async ({ programFilter, grade, sessionId, stream }, udise) => {
    const questions = await getStudentQuestionLevelData(udise, grade, sessionId, programFilter, stream);
    return NextResponse.json<StudentQuestionLevelData>({ questions });
  },
);
