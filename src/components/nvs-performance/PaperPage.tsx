"use client";

// A Paper's page on the NVS Performance tab (#553, PF-C2, PF-D1, PF-D2,
// PF-B2, PF-B3, PF-D0, PF-D3–PF-D6): reached from By paper's Open. Its header
// (name, questions, marks, months held), a strip of only its Paper Series'
// sittings (no All year, no Grade filter), the Paper's tiles (Compare →
// Previous sitting adds its previous sitting, or "First sitting"), the existing combined
// student reports card (one per underlying session), then where marks were
// lost: Chapters to focus on and the subjects → chapters → questions table,
// from its month's detail, with "Download for teachers" (built in the
// browser from that loaded data), and the students who sat it (PF-E). Every
// figure comes from the rules module; this component only formats. View state
// lives in the tab, not the URL.
import CombinedReportPanel from "@/components/performance/CombinedReportPanel";
import type { MonthDetailStatus } from "@/components/nvs-performance/ByPaperTable";
import CompareControl, { type CompareKey } from "@/components/nvs-performance/CompareControl";
import { PaperTiles, paperComparisons } from "@/components/nvs-performance/MonthTiles";
import PaperBreakdown from "@/components/nvs-performance/PaperBreakdown";
import StudentsList from "@/components/nvs-performance/StudentsList";
import { Button } from "@/components/ui";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { PMU_PROGRAM_ID, PROGRAM_ID_TO_LABEL } from "@/lib/constants";
import { downloadNvsWorkbook } from "@/lib/nvs-performance-export";
import {
  monthName,
  paperBreakdown,
  paperHeader,
  paperSittings,
  paperStudentRows,
  paperTiles,
} from "@/lib/nvs-performance-rules";
import type { NvsMonthResponse, NvsPerformanceResponse } from "@/types/nvs-performance";

/** The program the combined reports narrow the roster to. */
const NVS_PROGRAM = PROGRAM_ID_TO_LABEL[PMU_PROGRAM_ID];

/** "October", "October and November", "July, August and September". */
function monthsText(months: string[]): string {
  const names = months.map(monthName);
  return names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function headerLine(header: ReturnType<typeof paperHeader>): string {
  const parts: string[] = [];
  if (header.questions != null) parts.push(`${header.questions} questions`);
  if (header.maxMarks != null) parts.push(`${header.maxMarks} marks`);
  if (header.monthsHeld.length > 0) parts.push(`held in ${monthsText(header.monthsHeld)}`);
  return parts.join(" · ");
}

export default function PaperPage({
  data,
  paperKey,
  schoolUdise,
  schoolCode,
  detail,
  detailStatus,
  compare,
  onCompareChange,
  onRetryDetail,
  onPick,
  onBack,
}: {
  data: NvsPerformanceResponse;
  paperKey: string;
  schoolUdise: string;
  /** For the download's file name. */
  schoolCode: string;
  /** The Paper's month's chapter and question detail, once loaded. */
  detail: NvsMonthResponse | null;
  detailStatus: MonthDetailStatus;
  /** The ticked Compare options (shared with the whole-school view). */
  compare: ReadonlySet<CompareKey>;
  onCompareChange: (next: ReadonlySet<CompareKey>) => void;
  onRetryDetail: () => void;
  /** Switches to another sitting's Paper. */
  onPick: (paperKey: string) => void;
  onBack: () => void;
}) {
  const paper = data.papers.find((candidate) => candidate.key === paperKey);
  const header = paperHeader(data, paperKey);
  const sittings = paperSittings(data.papers, paperKey);
  // The combined-report routes find a session by its `session_id`; a session without one has no card.
  const sessions = (paper?.sessions ?? []).filter((session) => session.sessionKey);

  return (
    <div className="space-y-4">
      <Button variant="secondary" onClick={onBack}>
        ← Back to whole school
      </Button>
      <div className="space-y-1">
        <h3 className="text-base font-bold text-text-primary">{header.label}</h3>
        <p className="text-sm text-text-secondary">{headerLine(header)}</p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <SegmentedControl
          label="Sittings"
          wrap
          options={sittings.map((sitting) => ({ value: sitting.key, label: monthName(sitting.month) }))}
          value={paperKey}
          onChange={onPick}
        />
        <CompareControl value={compare} onChange={onCompareChange} previousLabel="Previous sitting" />
      </div>
      <PaperTiles
        tiles={paperTiles(data, paperKey)}
        comparisons={paperComparisons(compare, data, paperKey)}
      />
      {paper &&
        sessions.map((session) => (
          <section key={session.sessionKey} aria-label={`Combined student reports · ${session.name}`} className="space-y-1">
            <p className="text-xs text-text-muted">{session.name}</p>
            <CombinedReportPanel
              schoolUdise={schoolUdise}
              sessionId={session.sessionKey!}
              testName={session.name}
              grade={paper.grade}
              program={NVS_PROGRAM}
            />
          </section>
        ))}
      {detail ? (
        <PaperBreakdown
          key={`breakdown-${paperKey}`}
          breakdown={paperBreakdown(data, detail, paperKey)}
          onDownload={(sheets) => downloadNvsWorkbook(sheets, schoolCode, paperKey)}
        />
      ) : detailStatus === "failed" ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-text-primary">
          <span>Couldn&apos;t load chapter results. Please try again.</span>
          <Button variant="secondary" onClick={onRetryDetail}>
            Retry
          </Button>
        </div>
      ) : (
        <p className="py-4 text-center text-sm text-text-muted">Loading chapters and questions…</p>
      )}
      <StudentsList
        key={`students-${paperKey}`}
        rows={paperStudentRows(data, paperKey)}
        placement="paper"
        data={data}
        detail={detail}
        detailStatus={detailStatus}
        onRetryDetail={onRetryDetail}
        onDownload={(sheets, listName) => downloadNvsWorkbook(sheets, schoolCode, `${paperKey}-students-${listName}`)}
      />
    </div>
  );
}
