"use client";

// The whole-school month's By paper table (#553, PF-C1): one row per Paper
// held for the grade that month. Every figure comes from the rules module;
// this component only formats. Chapter counts need the month's detail, which
// loads separately: "…" while it loads, "Couldn't load" when it failed. A Paper with results here has an Open
// button to its Paper's page (PF-C2).
import { Button, Card } from "@/components/ui";
import SortableTable, { AccuracyHelp, SortHelp, type SortableColumn } from "@/components/nvs-performance/SortableTable";
import { durationText, percentText, type NvsByPaperRow } from "@/lib/nvs-performance-rules";

/** How the month's chapter detail is doing. */
export type MonthDetailStatus = "loading" | "failed" | "loaded";

const STATUS_MESSAGE: Record<NvsByPaperRow["status"], string | null> = {
  results: null,
  no_attempts: "No students attempted",
  closed_no_results: "No students attempted",
  awaiting_results: "Results arrive after the test closes",
};

/** Only a Paper with results here has figures; the others sort to the bottom. */
const withResults = (row: NvsByPaperRow) => row.status === "results";
const valueOf = (row: NvsByPaperRow, value: number | null) => (withResults(row) ? value : null);

/**
 * "1 of 3"; "…" while the month's detail loads; "Couldn't load" on a Paper
 * with results when it failed (so it never reads as "—", a Paper with no
 * chapter level); else "—".
 */
function chaptersText(row: NvsByPaperRow, detail: MonthDetailStatus): string {
  if (row.chapters) return `${row.chapters.toFocusOn} of ${row.chapters.total}`;
  if (detail === "loading") return "…";
  return detail === "failed" && withResults(row) ? "Couldn't load" : "—";
}

const struggledText = (row: NvsByPaperRow) => `${row.struggled} of ${row.attempted}`;

function OpenButton({ row, onOpen }: { row: NvsByPaperRow; onOpen: (paperKey: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(row.paperKey)}
      className="inline-flex min-h-[44px] items-center font-sans text-sm font-medium text-accent underline hover:opacity-80"
    >
      Open
    </button>
  );
}

export default function ByPaperTable({
  rows,
  detail,
  onRetryDetail,
  onOpen,
}: {
  rows: NvsByPaperRow[];
  detail: MonthDetailStatus;
  onRetryDetail: () => void;
  /** Opens a Paper's page. */
  onOpen: (paperKey: string) => void;
}) {
  const columns: SortableColumn<NvsByPaperRow>[] = [
    { key: "paper", header: "Paper", rowHeader: true, defaultDirection: "ascending", sortValue: (row) => row.label, cell: (row) => row.label },
    { key: "attempted", header: "Attempted", sortValue: (row) => valueOf(row, row.attempted), cell: (row) => row.attempted },
    { key: "score", header: "Avg score", sortValue: (row) => valueOf(row, row.score), cell: (row) => percentText(row.score) },
    { key: "accuracy", header: "Accuracy", sortValue: (row) => valueOf(row, row.accuracy), cell: (row) => percentText(row.accuracy) },
    { key: "attemptRate", header: "Attempt rate", sortValue: (row) => valueOf(row, row.attemptRate), cell: (row) => percentText(row.attemptRate) },
    { key: "time", header: "Avg time", sortValue: (row) => valueOf(row, row.timeSpent), cell: (row) => durationText(row.timeSpent) },
    {
      key: "chapters",
      header: "Chapters to focus on",
      sortValue: (row) => valueOf(row, row.chapters?.toFocusOn ?? null),
      cell: (row) => chaptersText(row, detail),
    },
    { key: "struggled", header: "Students who struggled", sortValue: (row) => valueOf(row, row.struggled), cell: struggledText },
    { key: "open", header: "Paper's page", cell: (row) => <OpenButton row={row} onOpen={onOpen} /> },
  ];

  return (
    <Card elevation="sm" className="space-y-3 p-4">
      <h3 className="text-sm font-bold text-text-primary">By paper</h3>
      {rows.length === 0 ? (
        <p className="py-4 text-center text-sm text-text-muted">No papers for this grade this month.</p>
      ) : (
        <SortableTable
          label="By paper"
          columns={columns}
          rows={rows}
          rowKey={(row) => row.paperKey}
          rowMessage={(row) => STATUS_MESSAGE[row.status]}
          howToRead={
            <>
              <p><strong>Attempted</strong>: students at this school who opened the paper, submitted or not.</p>
              <p><strong>Avg score</strong>: the average of each student&apos;s marks ÷ the paper&apos;s maximum marks; negative marks count.</p>
              <AccuracyHelp />
              <p><strong>Avg time</strong>: the average time students spent on the paper.</p>
              <p><strong>Chapters to focus on</strong>: chapters whose school average score is under 20%, of the paper&apos;s chapters. A paper whose questions carry no chapter shows —; &quot;Couldn&apos;t load&quot; means the chapter results didn&apos;t load (Retry below the table).</p>
              <p><strong>Students who struggled</strong>: students who opened the paper and scored 0 or less, submitted or not, of those who attempted it.</p>
              <SortHelp />
            </>
          }
          card={(row) => {
            const message = STATUS_MESSAGE[row.status];
            return (
              <>
                <p className="text-sm font-medium text-text-primary">{row.label}</p>
                {message ? (
                  <p className="text-sm text-text-muted">{message}</p>
                ) : (
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-text-secondary">
                    {columns
                      .filter((column) => !column.rowHeader && column.sortValue)
                      .map((column) => (
                        <div key={column.key} className="flex justify-between gap-2">
                          <dt>{column.header}</dt>
                          <dd className="font-mono text-text-primary">{column.cell(row)}</dd>
                        </div>
                      ))}
                  </dl>
                )}
                {withResults(row) && <OpenButton row={row} onOpen={onOpen} />}
              </>
            );
          }}
        />
      )}
      {detail === "failed" && (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-text-primary">
          <span>Couldn&apos;t load chapter results. Please try again.</span>
          <Button variant="secondary" onClick={onRetryDetail}>
            Retry
          </Button>
        </div>
      )}
    </Card>
  );
}
