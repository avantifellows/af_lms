// The tiles of the NVS Performance tab (#553): the whole-school month's
// (PF-B1) and a Paper's (PF-B2), each with a line per ticked Compare option
// (PF-B3). Every figure comes from the rules module; these components only
// format.
import { Card } from "@/components/ui";
import { COMPARE_OPTIONS, type CompareKey } from "@/components/nvs-performance/CompareControl";
import {
  comparisonMonthTiles,
  comparisonPaperTiles,
  durationText,
  monthName,
  percentText,
  previousMonthTiles,
  previousPaperTiles,
  type NvsComparisonTiles,
  type NvsGradeFilter,
  type NvsMonthTiles,
  type NvsPaperTiles,
  type NvsPreviousMonth,
  type NvsPreviousSitting,
  type NvsReportFigures,
} from "@/lib/nvs-performance-rules";
import type { NvsPerformanceResponse } from "@/types/nvs-performance";

/** A comparison group's figures: All JNVs or JNVs in our region (a Paper's carry no Attempted share). */
type GroupFigures = NvsReportFigures & Partial<Pick<NvsComparisonTiles, "attempted">>;

/**
 * One Compare line under every tile: another sitting's tiles, why there are
 * none, or a comparison group's figures (null = "Comparison not available yet").
 */
export type TileComparison<T> =
  | { label: string; tiles: T }
  | { label: string; none: string }
  | { label: string; group: GroupFigures | null };

/** Compare → Previous on the whole-school tiles: last month with results, or "No earlier month". */
export function previousMonthComparison(previous: NvsPreviousMonth | null): TileComparison<NvsMonthTiles> {
  return previous == null
    ? { label: "Previous", none: "No earlier month" }
    : { label: `Previous (${monthName(previous.month)})`, tiles: previous.tiles };
}

/** Compare → Previous on a Paper's tiles: its previous sitting, or "First sitting". */
export function previousSittingComparison(previous: NvsPreviousSitting | null): TileComparison<NvsPaperTiles> {
  return previous == null
    ? { label: "Previous", none: "First sitting" }
    : { label: `Previous (${monthName(previous.month)})`, tiles: previous.tiles };
}

/** A comparison group's line (All JNVs / JNVs in our region), or none for this tile and placement. */
function groupComparison(key: CompareKey, figures: GroupFigures | null): TileComparison<never> {
  const label = COMPARE_OPTIONS.find((option) => option.key === key)!.label;
  return { label, group: figures };
}

/** The whole-school tiles' Compare lines, in the control's order. */
export function monthComparisons(
  compare: ReadonlySet<CompareKey>,
  data: Pick<NvsPerformanceResponse, "papers" | "enrolled" | "results" | "comparisons" | "region">,
  month: string,
  grade: NvsGradeFilter,
): TileComparison<NvsMonthTiles>[] {
  const lines: TileComparison<NvsMonthTiles>[] = [];
  if (compare.has("previous")) lines.push(previousMonthComparison(previousMonthTiles(data, month, grade)));
  if (compare.has("allJnvs")) lines.push(groupComparison("allJnvs", comparisonMonthTiles(data, month, grade, "all")));
  if (compare.has("region")) lines.push(groupComparison("region", comparisonMonthTiles(data, month, grade, "region")));
  return lines;
}

/** A Paper's tiles' Compare lines, in the control's order. */
export function paperComparisons(
  compare: ReadonlySet<CompareKey>,
  data: Pick<NvsPerformanceResponse, "papers" | "results" | "comparisons" | "region">,
  paperKey: string,
): TileComparison<NvsPaperTiles>[] {
  const lines: TileComparison<NvsPaperTiles>[] = [];
  if (compare.has("previous")) lines.push(previousSittingComparison(previousPaperTiles(data, paperKey)));
  if (compare.has("allJnvs")) lines.push(groupComparison("allJnvs", comparisonPaperTiles(data, paperKey, "all")));
  if (compare.has("region")) lines.push(groupComparison("region", comparisonPaperTiles(data, paperKey, "region")));
  return lines;
}

interface TileSpec<T> {
  name: string;
  value: (tiles: T) => string;
  note?: (tiles: T) => string;
  /** A comparison group's figure on this tile; no group line when absent. */
  group?: (figures: GroupFigures) => string;
}

const FIGURE_TILES: TileSpec<NvsReportFigures>[] = [
  { name: "Average score", value: (tiles) => percentText(tiles.score), group: (figures) => percentText(figures.score) },
  { name: "Accuracy", value: (tiles) => percentText(tiles.accuracy), group: (figures) => percentText(figures.accuracy) },
  { name: "Attempt rate", value: (tiles) => percentText(tiles.attemptRate), group: (figures) => percentText(figures.attemptRate) },
  { name: "Time spent", value: (tiles) => durationText(tiles.timeSpent), group: (figures) => durationText(figures.timeSpent) },
];

const MONTH_TILES: TileSpec<NvsMonthTiles>[] = [
  {
    name: "Attempted",
    value: (tiles) => percentText(tiles.base === 0 ? null : tiles.attempted / tiles.base),
    note: (tiles) => `${tiles.attempted} of ${tiles.base} enrolled`,
    // A group's Attempted is a percentage only ("89% attempted", PF-B3).
    group: (figures) => `${percentText(figures.attempted ?? null)} attempted`,
  },
  ...FIGURE_TILES,
];

/** A Paper's tiles: the same five, Attempted a plain count ("29") with no group line (PF-B2). */
const PAPER_TILES: TileSpec<NvsPaperTiles>[] = [{ name: "Attempted", value: (tiles) => String(tiles.attempted) }, ...FIGURE_TILES];

function comparisonText<T>(spec: TileSpec<T>, comparison: TileComparison<T>): string | null {
  if ("group" in comparison) {
    if (!spec.group) return null;
    return `${comparison.label}: ${comparison.group == null ? "Comparison not available yet" : spec.group(comparison.group)}`;
  }
  if ("none" in comparison) return `${comparison.label}: ${comparison.none}`;
  const value = spec.value(comparison.tiles);
  const note = spec.note?.(comparison.tiles);
  return `${comparison.label}: ${note ? `${value} · ${note}` : value}`;
}

function Tiles<T>({ specs, tiles, comparisons }: { specs: TileSpec<T>[]; tiles: T; comparisons: TileComparison<T>[] }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {specs.map((spec) => (
        <section key={spec.name} aria-label={spec.name}>
          <Card elevation="sm" className="h-full p-4">
            <p className="text-xs font-medium uppercase tracking-wide text-text-muted">{spec.name}</p>
            {/* Numbers in font-mono (style guide). */}
            <p className="mt-1 font-mono text-2xl font-bold text-text-primary">{spec.value(tiles)}</p>
            {spec.note && <p className="font-mono text-xs text-text-secondary">{spec.note(tiles)}</p>}
            {comparisons.map((comparison) => {
              const text = comparisonText(spec, comparison);
              return (
                text && (
                  <p key={comparison.label} className="mt-1 text-xs text-text-muted">
                    {text}
                  </p>
                )
              );
            })}
          </Card>
        </section>
      ))}
    </div>
  );
}

export default function MonthTiles({ tiles, comparisons = [] }: { tiles: NvsMonthTiles; comparisons?: TileComparison<NvsMonthTiles>[] }) {
  return <Tiles specs={MONTH_TILES} tiles={tiles} comparisons={comparisons} />;
}

export function PaperTiles({ tiles, comparisons = [] }: { tiles: NvsPaperTiles; comparisons?: TileComparison<NvsPaperTiles>[] }) {
  return <Tiles specs={PAPER_TILES} tiles={tiles} comparisons={comparisons} />;
}
