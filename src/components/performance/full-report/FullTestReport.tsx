"use client";

import { useState, type ReactNode } from "react";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { isNvsProgram } from "@/lib/constants";
import type { ChapterTestReportData } from "@/types/question-analytics";
import { useJsonFetch } from "../chapter-report/useJsonFetch";
import { sessionParams } from "../chapter-report/format";
import Fetched from "./Fetched";
import AcademicLevelsTab from "./AcademicLevelsTab";
import ComparisonTab from "./ComparisonTab";
import QuestionsTab from "./QuestionsTab";

type Tab = "class" | "levels" | "questions" | "comparison";

const TABS: { value: Tab; label: string }[] = [
  { value: "class", label: "Class Performance" },
  { value: "levels", label: "Academic Levels" },
  { value: "questions", label: "Questions to Revise" },
  { value: "comparison", label: "Comparison" },
];

interface Props {
  schoolUdise: string;
  grade: number;
  sessionId: string;
  program?: string;
  stream?: string;
  /** Class Performance: the general test report (stats, subjects, chapters,
   *  Student Results), passed in so it stays one component. */
  classPerformance: ReactNode;
}

/** The question-level report (shared with the chapter-test report): questions and centres. */
function QuestionReport({
  schoolUdise,
  grade,
  sessionId,
  program,
  stream,
  children,
}: Omit<Props, "classPerformance"> & { children: (data: ChapterTestReportData, sessionQuery: string) => ReactNode }) {
  const query = sessionParams(grade, sessionId, program, stream);
  const state = useJsonFetch<ChapterTestReportData>(
    `/api/quiz-analytics/${schoolUdise}/chapter-test-report?${query}`,
    "Failed to fetch the test report",
  );
  return (
    <Fetched state={state} loading="Loading the test report...">
      {(data) => children(data, query)}
    </Fetched>
  );
}

/**
 * A full test, in four tabs (Poojita's AIAT report, in LMS style): Class
 * Performance (the general report), Academic Levels, Questions to Revise and
 * Comparison. JNV NVS has neither Academic Levels (decided with Deepansh,
 * 11 Dec 2026: not needed for NVS) nor Comparison (500+ JNVs sit each test). A tab
 * mounts when first opened and stays mounted, so switching back doesn't
 * refetch; Academic Levels has its own fetch, the last two share one.
 */
export default function FullTestReport({ classPerformance, ...scope }: Props) {
  const nvs = isNvsProgram(scope.program);
  const tabs = nvs ? TABS.filter((t) => t.value !== "comparison" && t.value !== "levels") : TABS;
  const [tab, setTab] = useState<Tab>("class");
  const [opened, setOpened] = useState<Set<Tab>>(new Set(["class"]));
  const open = (t: Tab) => {
    setTab(t);
    setOpened((prev) => new Set(prev).add(t));
  };

  const panel = (t: Tab, content: ReactNode) =>
    opened.has(t) ? (
      <div key={t} hidden={tab !== t}>
        {content}
      </div>
    ) : null;

  return (
    <div className="space-y-6">
      <div className="overflow-x-auto">
        <SegmentedControl label="Report" hideLabel options={tabs} value={tab} onChange={open} />
      </div>
      {panel("class", classPerformance)}
      {panel("levels", <AcademicLevelsTab {...scope} />)}
      {/* One fetch for the two question-level tabs, started when the first opens. */}
      {(opened.has("questions") || opened.has("comparison")) && (
        <div hidden={tab !== "questions" && tab !== "comparison"}>
          <QuestionReport {...scope}>
            {(data, query) => (
              <>
                {panel(
                  "questions",
                  <QuestionsTab
                    questions={data.questions}
                    schoolUdise={scope.schoolUdise}
                    // Question text only for a physical centre's new-CMS tests, as in
                    // the chapter-test report; NVS tests are old-CMS.
                    sessionQuery={!nvs && data.test.cms_test_id && /^\d+$/.test(data.test.cms_test_id) ? query : null}
                  />,
                )}
                {panel("comparison", <ComparisonTab data={data} />)}
              </>
            )}
          </QuestionReport>
        </div>
      )}
    </div>
  );
}
