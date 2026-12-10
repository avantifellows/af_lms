import { NextResponse } from "next/server";
import { withSessionRead } from "@/lib/performance-session-request";
import { getTestQuestionLevelData } from "@/lib/bigquery";
import type { TestQuestionLevelData } from "@/types/quiz";

export const GET = withSessionRead(
  "Test questions",
  "Failed to fetch question-level data",
  async ({ programFilter, grade, sessionId, stream }, udise) => {
    const questions = await getTestQuestionLevelData(udise, grade, sessionId, programFilter, stream);
    return NextResponse.json<TestQuestionLevelData>({ questions });
  },
);
