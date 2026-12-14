import { NextResponse } from "next/server";
import { withSessionRead } from "@/lib/performance-session-request";
import { getTestDeepDiveFromDynamo } from "@/lib/dynamodb";
import { getStudentTimeSpentData, type StudentTimeSpent } from "@/lib/bigquery";
import type { TestDeepDiveData } from "@/types/quiz";

// Time spent comes from BigQuery, not the DynamoDB report doc, for every program:
// Student Results' time column and the full-test report's subject times.
// A failed lookup must not block the scores, so it degrades to "no times".
// Time spent is optional detail; a slow BigQuery must not hold back the scores.
const TIME_SPENT_TIMEOUT_MS = 5000;

async function lookupTimeSpent(
  ...args: Parameters<typeof getStudentTimeSpentData>
): Promise<Map<string, StudentTimeSpent>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      getStudentTimeSpentData(...args),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timed out")), TIME_SPENT_TIMEOUT_MS);
      }),
    ]);
  } catch (error) {
    // Message only — never the student rows or ids.
    console.error(
      "Test deep dive time-spent lookup failed:",
      error instanceof Error ? error.message : "unknown error"
    );
    return new Map();
  } finally {
    clearTimeout(timer);
  }
}

function withTimeSpent(
  data: TestDeepDiveData,
  times: Map<string, StudentTimeSpent>
): TestDeepDiveData {
  return {
    ...data,
    students: data.students.map((s) => {
      const t = s.enrollment_user_id ? times.get(s.enrollment_user_id) : undefined;
      return {
        ...s,
        time_spent_seconds: t?.overall ?? null,
        subject_scores: s.subject_scores.map((ss) => ({
          ...ss,
          time_spent_seconds: t?.bySection.get(ss.subject.toLowerCase()) ?? null,
        })),
      };
    }),
  };
}

export const GET = withSessionRead(
  "Test deep dive",
  "Failed to fetch test deep dive data",
  async ({ auth, programFilter, grade, sessionId, stream }, udise) => {
    const [data, times] = await Promise.all([
      getTestDeepDiveFromDynamo(auth.school.id, auth.school.name, grade, sessionId, programFilter, stream),
      lookupTimeSpent(udise, grade, sessionId, programFilter, stream),
    ]);
    if (!data) {
      return NextResponse.json(
        { error: "No results available for this test yet. Please check back in a few hours." },
        { status: 404 }
      );
    }
    return NextResponse.json(withTimeSpent(data, times));
  },
);
